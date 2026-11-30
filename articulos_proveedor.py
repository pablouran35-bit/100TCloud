from contextlib import closing
from collections.abc import Mapping
from unicodedata import normalize

from fastapi import APIRouter, Depends, HTTPException
from psycopg2.errors import ForeignKeyViolation, UniqueViolation
from psycopg2.extras import RealDictCursor
from pydantic import BaseModel, Field

import conexion
from administracion_api import requiere_administracion


router = APIRouter(prefix="/{articulo_id}/nombres-proveedor")


class NombreProveedor(BaseModel):
    proveedor_id: int = Field(gt=0)
    descripcion: str = Field(max_length=400)
    codigo: str | None = Field(default=None, max_length=120)


def clave_descripcion(valor):
    return " ".join(normalize("NFC", valor).split()).casefold()


def clave_codigo(valor):
    return normalize("NFC", valor.strip()).casefold()


def candidatos_confirmados(cursor, proveedor_id, descripcion, codigo=None):
    """Consulta vínculos manuales. Una descripción ambigua devuelve todos sus candidatos."""
    if codigo and codigo.strip():
        cursor.execute("""
            SELECT DISTINCT producto_id FROM articulos_proveedor
            WHERE proveedor_id = %s AND codigo_clave = %s ORDER BY producto_id
        """, (proveedor_id, clave_codigo(codigo)))
    else:
        cursor.execute("""
            SELECT DISTINCT producto_id FROM articulos_proveedor
            WHERE proveedor_id = %s AND descripcion_clave = %s ORDER BY producto_id
        """, (proveedor_id, clave_descripcion(descripcion)))
    return [fila["producto_id"] if isinstance(fila, Mapping) else fila[0] for fila in cursor.fetchall()]


@router.get("")
def listar(articulo_id: int, _identidad=Depends(requiere_administracion)):
    with closing(conexion.conectar()) as db, db.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("""
            SELECT ap.id, ap.proveedor_id, p.nombre AS proveedor, ap.descripcion, ap.codigo
            FROM articulos_proveedor ap JOIN proveedores p ON p.id = ap.proveedor_id
            WHERE ap.producto_id = %s ORDER BY p.nombre, ap.descripcion, ap.id
        """, (articulo_id,))
        nombres = cursor.fetchall()
        cursor.execute("""
            SELECT id, nombre, activo FROM proveedores ORDER BY NOT activo, nombre, id
        """)
        return {"nombres": nombres, "proveedores": cursor.fetchall()}


def guardar(articulo_id, datos, nombre_id=None):
    descripcion = datos.descripcion.strip()
    codigo = datos.codigo.strip() if datos.codigo and datos.codigo.strip() else None
    if not descripcion:
        raise HTTPException(422, "Ingresá la descripción que usa el proveedor.")
    valores = (datos.proveedor_id, descripcion, clave_descripcion(descripcion),
               codigo, clave_codigo(codigo) if codigo else None)
    try:
        with closing(conexion.conectar()) as db, db, db.cursor() as cursor:
            if nombre_id is None:
                cursor.execute("""
                    INSERT INTO articulos_proveedor
                        (proveedor_id, descripcion, descripcion_clave, codigo, codigo_clave, producto_id)
                    VALUES (%s, %s, %s, %s, %s, %s) RETURNING id
                """, (*valores, articulo_id))
            else:
                cursor.execute("""
                    UPDATE articulos_proveedor
                    SET proveedor_id = %s, descripcion = %s, descripcion_clave = %s,
                        codigo = %s, codigo_clave = %s
                    WHERE producto_id = %s AND id = %s RETURNING id
                """, (*valores, articulo_id, nombre_id))
            fila = cursor.fetchone()
            if fila is None:
                raise HTTPException(404, "No se encontró ese nombre para el artículo.")
            return {"id": fila[0]}
    except UniqueViolation as error:
        raise HTTPException(409, "Ya existe un vínculo con ese código o esa descripción sin código para el proveedor.") from error
    except ForeignKeyViolation as error:
        raise HTTPException(404, "El artículo o el proveedor ya no está disponible.") from error


@router.post("", status_code=201)
def crear(articulo_id: int, datos: NombreProveedor, _identidad=Depends(requiere_administracion)):
    return guardar(articulo_id, datos)


@router.put("/{nombre_id}")
def editar(articulo_id: int, nombre_id: int, datos: NombreProveedor,
           _identidad=Depends(requiere_administracion)):
    return guardar(articulo_id, datos, nombre_id)


@router.delete("/{nombre_id}")
def quitar(articulo_id: int, nombre_id: int, _identidad=Depends(requiere_administracion)):
    with closing(conexion.conectar()) as db, db, db.cursor() as cursor:
        cursor.execute("DELETE FROM articulos_proveedor WHERE producto_id = %s AND id = %s",
                       (articulo_id, nombre_id))
        if not cursor.rowcount:
            raise HTTPException(404, "No se encontró ese nombre para el artículo.")
    return {"eliminado": True}
