from fastapi import APIRouter, Depends, HTTPException
from decimal import Decimal
from uuid import UUID

import psycopg2
import conexion
import offlinecloud
from fastapi import Header
from pydantic import BaseModel, Field

from tareas_api import identidad_tareas
from planillas_api import _instante_operacion_offline
import comprascloud


router = APIRouter(prefix="/compras", tags=["Compras"])


class DatosAnterioresSolicitud(BaseModel):
    estado: str
    proveedor_id: int | None
    observaciones: str | None


class GestionSolicitud(BaseModel):
    estado: str
    proveedor_id: int | None = None
    observaciones: str | None = Field(
        default=None,
        max_length=4000
    )
    anterior: DatosAnterioresSolicitud | None = None


class RetiroMercaderia(BaseModel):
    cantidad: Decimal = Field(gt=0)
    retirada_anterior: Decimal = Field(ge=0)
    estado_anterior: str
    proveedor_id: int = Field(gt=0)
    observaciones: str | None = Field(default=None, max_length=4000)


@router.post("/planillas/{planilla_id}/solicitudes/{solicitud_id}/retiros")
def registrar_retiro(planilla_id: int, solicitud_id: int, datos: RetiroMercaderia,
                      identidad=Depends(identidad_tareas),
                      operacion_id: UUID = Header(alias="Idempotency-Key")):
    db = conexion.conectar()
    try:
        with db, db.cursor() as cursor:
            clave = str(operacion_id)
            usuario = identidad["usuario_id"]
            recurso = f"compras:retiro:{planilla_id}:{solicitud_id}"
            repetida = offlinecloud.iniciar_operacion(cursor, clave, usuario, recurso)
            if repetida is not None:
                return repetida
            cursor.execute("""
                SELECT registrar_retiro_mercaderia(%s, %s, %s, %s, %s, %s, %s, %s)
            """, (planilla_id, solicitud_id, datos.cantidad, datos.retirada_anterior,
                  datos.estado_anterior, datos.proveedor_id, usuario,
                  limpiar_observaciones(datos.observaciones)))
            resultado = {"estado": cursor.fetchone()[0], "mensaje": "Retiro registrado."}
            offlinecloud.finalizar_operacion(cursor, clave, resultado)
            return resultado
    except psycopg2.errors.InvalidParameterValue as error:
        raise HTTPException(422, error.diag.message_primary) from error
    finally:
        db.close()


class CambioEstadoSolicitud(BaseModel):
    estado: str = Field(
        min_length=1,
        max_length=100
    )
    estado_anterior: str = Field(
        min_length=1,
        max_length=100
    )


class GestionTarea(BaseModel):
    estado: str
    observaciones: str | None = Field(
        default=None,
        max_length=4000
    )


def limpiar_observaciones(valor):
    return valor.strip() if valor and valor.strip() else None


@router.get("/inicial")
def datos_iniciales(
    _identidad=Depends(identidad_tareas)
):
    return {
        "estados_solicitud":
            comprascloud.ESTADOS_SOLICITUD,

        "estados_tarea":
            comprascloud.ESTADOS_TAREA,

        "proveedores":
            comprascloud.obtener_proveedores_activos(),
    }


@router.get("/planillas")
def listar_planillas(
    _identidad=Depends(identidad_tareas)
):
    return comprascloud.listar_planillas_compra()


@router.get("/solicitudes-por-planilla")
def listar_solicitudes_por_planilla(_identidad=Depends(identidad_tareas)):
    return comprascloud.listar_solicitudes_por_planilla()


@router.get("/planillas/{planilla_id}")
def ver_planilla(
    planilla_id: int,
    _identidad=Depends(identidad_tareas)
):
    planilla = comprascloud.obtener_planilla_compra(
        planilla_id
    )

    if planilla is None:
        raise HTTPException(
            status_code=404,
            detail="No se encontró esa planilla."
        )

    return planilla


# ==========================================================
# DÍA DE COMPRAS
# ==========================================================

@router.get("/dia-compras")
def listar_dia_compras(
    solo_pendientes: bool = False,
    _identidad=Depends(identidad_tareas)
):
    """
    Devuelve todas las solicitudes correspondientes
    al Día de Compras.

    No filtra por estado de compra.
    Por lo tanto, también aparecen solicitudes:
    - PENDIENTE DE COMPRA
    - COMPRADO Y RETIRADO
    - COMPRADO A RETIRAR
    - ENTREGADO
    - etc.

    La fecha es determinada automáticamente por
    comprascloud.listar_solicitudes_dia_compras().
    """

    return comprascloud.listar_solicitudes_dia_compras(solo_pendientes)


@router.put(
    "/planillas/{planilla_id}/solicitudes/{solicitud_id}"
)
def gestionar_solicitud(
    planilla_id: int,
    solicitud_id: int,
    datos: GestionSolicitud,
    identidad=Depends(identidad_tareas),
    operacion_id: UUID | None = Header(
        default=None,
        alias="Idempotency-Key"
    ),
    fecha_cambio: str | None = Header(
        default=None,
        alias="X-Offline-Created-At"
    )
):
    """
    Gestión normal/online de una solicitud de compra.

    Este endpoint permite modificar:
    - estado
    - proveedor
    - observaciones

    NO es el endpoint utilizado para cambios de estado
    realizados offline.
    """

    estado = datos.estado.strip().upper()

    if estado not in comprascloud.ESTADOS_SOLICITUD:
        raise HTTPException(
            status_code=422,
            detail="Elegí un estado de compra válido."
        )

    try:
        actualizada = (
            comprascloud.actualizar_solicitud_compra(
                planilla_id,
                solicitud_id,
                estado,
                datos.proveedor_id,
                limpiar_observaciones(
                    datos.observaciones
                ),
                identidad["usuario_id"],
                str(operacion_id)
                if operacion_id
                else None,
                _instante_operacion_offline(
                    fecha_cambio
                ),
                anterior=datos.anterior.model_dump() if datos.anterior else None,
            )
        )

    except comprascloud.ConflictoEdicionSolicitud as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(
            status_code=422,
            detail=str(error)
        )

    if not actualizada:
        raise HTTPException(
            status_code=404,
            detail=(
                "No se encontró esa solicitud "
                "en la planilla."
            )
        )

    return {
        "mensaje":
            "Solicitud actualizada y guardada "
            "en el historial."
    }


@router.patch(
    "/planillas/{planilla_id}/solicitudes/{solicitud_id}/estado"
)
def cambiar_estado_solicitud(
    planilla_id: int,
    solicitud_id: int,
    datos: CambioEstadoSolicitud,
    identidad=Depends(identidad_tareas),
    operacion_id: UUID | None = Header(
        default=None,
        alias="Idempotency-Key"
    ),
    fecha_cambio: str | None = Header(
        default=None,
        alias="X-Offline-Created-At"
    )
):
    """
    Cambia SOLAMENTE el estado de una solicitud.

    Este endpoint es el utilizado por las operaciones
    que pueden haberse realizado mientras el dispositivo
    estaba sin conexión.

    El cliente debe enviar:

        estado
        estado_anterior

    Cloud compara estado_anterior con el estado real
    antes de aplicar el cambio.

    Si alguien modificó la solicitud mientras el dispositivo
    estaba offline, se devuelve HTTP 409 y NO se sobrescribe
    el estado actual de Cloud.
    """

    estado = datos.estado.strip().upper()
    estado_anterior = (
        datos.estado_anterior.strip().upper()
    )

    if estado not in comprascloud.ESTADOS_SOLICITUD:
        raise HTTPException(
            status_code=422,
            detail="Elegí un estado de compra válido."
        )

    if estado_anterior not in comprascloud.ESTADOS_SOLICITUD:
        raise HTTPException(
            status_code=422,
            detail=(
                "El estado anterior de la solicitud "
                "no es válido."
            )
        )

    try:
        actualizada = (
            comprascloud.actualizar_estado_solicitud_compra(
                planilla_id,
                solicitud_id,
                estado,
                estado_anterior,
                identidad["usuario_id"],
                str(operacion_id)
                if operacion_id
                else None,
                _instante_operacion_offline(
                    fecha_cambio
                ),
            )
        )

    except comprascloud.ConflictoSolicitudCompra as conflicto:
        raise HTTPException(
            status_code=409,
            detail={
                "tipo":
                    "CONFLICTO_SINCRONIZACION",

                "solicitud_id":
                    conflicto.solicitud_id,

                "estado_anterior":
                    conflicto.estado_anterior,

                "estado_cloud":
                    conflicto.estado_cloud,

                "mensaje": (
                    "La solicitud cambió en Cloud "
                    "mientras el dispositivo estaba "
                    "sin conexión."
                ),
            }
        )

    except ValueError as error:
        raise HTTPException(
            status_code=422,
            detail=str(error)
        )

    if not actualizada:
        raise HTTPException(
            status_code=404,
            detail=(
                "No se encontró esa solicitud "
                "en la planilla."
            )
        )

    return {
        "mensaje":
            "Estado de solicitud actualizado "
            "correctamente."
    }


@router.get("/tareas")
def listar_tareas(
    _identidad=Depends(identidad_tareas)
):
    return comprascloud.listar_tareas_compra()


@router.get("/tareas/{tarea_id}")
def ver_tarea(
    tarea_id: int,
    _identidad=Depends(identidad_tareas)
):
    tarea = comprascloud.obtener_tarea_compra(
        tarea_id
    )

    if tarea is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "La tarea ya no está pendiente "
                "o en proceso."
            )
        )

    return tarea


@router.put("/tareas/{tarea_id}")
def gestionar_tarea(
    tarea_id: int,
    datos: GestionTarea,
    identidad=Depends(identidad_tareas),
    operacion_id: UUID | None = Header(
        default=None,
        alias="Idempotency-Key"
    ),
    fecha_cambio: str | None = Header(
        default=None,
        alias="X-Offline-Created-At"
    )
):
    estado = datos.estado.strip().upper()

    if estado not in comprascloud.ESTADOS_TAREA:
        raise HTTPException(
            status_code=422,
            detail="Elegí un estado de tarea válido."
        )

    actualizada = (
        comprascloud.actualizar_tarea_compra(
            tarea_id,
            estado,
            limpiar_observaciones(
                datos.observaciones
            ),
            identidad["usuario_id"],
            str(operacion_id)
            if operacion_id
            else None,
            _instante_operacion_offline(
                fecha_cambio
            ),
        )
    )

    if not actualizada:
        raise HTTPException(
            status_code=404,
            detail=(
                "La tarea ya no está pendiente "
                "o en proceso."
            )
        )

    return {
        "mensaje":
            "Tarea actualizada y guardada "
            "en el historial."
    }

class SolicitudLote(BaseModel):
    id: int = Field(gt=0)
    estado_anterior: str
    proveedor_anterior: int | None = None

class GestionLote(BaseModel):
    estado: str = Field(min_length=1,max_length=100)
    proveedor_id: int | None = Field(default=None,gt=0)
    solicitudes: list[SolicitudLote] = Field(min_length=1,max_length=500)

@router.put('/planillas/{planilla_id}/lote')
def gestionar_lote(planilla_id: int, datos: GestionLote,
                  identidad=Depends(identidad_tareas),
                  operacion_id: UUID = Header(alias='Idempotency-Key')):
    import compras_lote
    try:
        return compras_lote.guardar(planilla_id,identidad['usuario_id'],datos.estado,
             datos.proveedor_id,[s.model_dump() for s in datos.solicitudes],str(operacion_id))
    except compras_lote.ConflictoLote as error:
        raise HTTPException(409,str(error))
    except ValueError as error:
        raise HTTPException(422,str(error))
    except Exception:
        raise HTTPException(500,'No se pudo completar el guardado. Reintentá el mismo cambio para verificar el resultado.')
