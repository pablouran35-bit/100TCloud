from base64 import b64decode
from binascii import Error as Base64Error
from contextlib import closing

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, ValidationError, model_validator
from psycopg2.errors import UniqueViolation
from psycopg2.extras import RealDictCursor
from starlette.concurrency import run_in_threadpool

import conexion
from guardar_compras_caja import guardar
from importar_compras_caja import leer_caja, preparar
from leer_excel_planilla import MAX_ARCHIVO
from planillas_api import exigir_administrador, identidad_actual


router = APIRouter(prefix="/importar-compras", tags=["Importar compras de Caja"])


class Decision(BaseModel):
    id_caja: str = Field(pattern=r"^[0-9]{1,18}$")
    proveedor_id: int | None = Field(default=None, gt=0)
    producto_id: int | None = Field(default=None, gt=0)
    nuevo_nombre: str = Field(default="", max_length=200)
    unidad: str = Field(default="", max_length=80)
    alias: str = Field(default="", max_length=400)

    @model_validator(mode="after")
    def validar_articulo(self):
        self.nuevo_nombre = self.nuevo_nombre.strip()
        if self.nuevo_nombre and (self.producto_id or not self.unidad.strip()):
            raise ValueError("Para un artículo nuevo indicá nombre y unidad, sin elegir otro artículo.")
        return self


class Confirmacion(BaseModel):
    archivo: str = Field(min_length=1, max_length=255)
    excel: str = Field(max_length=(MAX_ARCHIVO + 2) // 3 * 4)
    decisiones: list[Decision] = Field(min_length=1, max_length=10000)


def catalogos():
    with closing(conexion.conectar()) as db, db.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("SELECT id, nombre, unidad FROM productos WHERE activo ORDER BY nombre, id")
        productos = cursor.fetchall()
        cursor.execute("SELECT id, nombre FROM proveedores WHERE activo ORDER BY nombre, id")
        proveedores = cursor.fetchall()
        cursor.execute("SELECT to_regclass('articulos_proveedor') AS tabla")
        nombres = []
        if cursor.fetchone()["tabla"]:
            cursor.execute("SELECT producto_id, proveedor_id, descripcion_clave FROM articulos_proveedor")
            nombres = cursor.fetchall()
    return productos, proveedores, nombres


@router.post("/vista-previa")
async def vista_previa(request: Request, identidad=Depends(identidad_actual)):
    exigir_administrador(identidad)
    contenido = bytearray()
    async for parte in request.stream():
        if len(contenido) + len(parte) > MAX_ARCHIVO:
            raise HTTPException(413, "El archivo supera 8 MB.")
        contenido.extend(parte)
    try:
        filas = await run_in_threadpool(leer_caja, bytes(contenido))
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return await run_in_threadpool(lambda: preparar(filas, *catalogos()))


@router.post("/confirmar")
async def confirmar(request: Request, identidad=Depends(identidad_actual)):
    exigir_administrador(identidad)
    contenido = bytearray()
    async for parte in request.stream():
        if len(contenido) + len(parte) > 20 * 1024 * 1024:
            raise HTTPException(413, "El archivo y sus decisiones superan el tamaño permitido.")
        contenido.extend(parte)
    try:
        datos = Confirmacion.model_validate_json(bytes(contenido))
        excel = b64decode(datos.excel, validate=True)
    except (ValidationError, Base64Error, ValueError) as error:
        raise HTTPException(422, "Revisá el archivo y las filas seleccionadas.") from error
    try:
        filas = await run_in_threadpool(leer_caja, excel)
        return await run_in_threadpool(guardar, conexion.conectar, filas, datos.decisiones,
                                       datos.archivo, identidad["usuario_id"])
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except UniqueViolation as error:
        raise HTTPException(409, "El artículo o el nombre del proveedor fue agregado en otra operación. Revisá el catálogo.") from error
