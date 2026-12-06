import base64
import binascii
import hashlib
import json

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool

import catalogo_semanal_web as catalogo
from leer_catalogo_precios import leer_catalogo
from leer_excel_planilla import MAX_ARCHIVO, unidad_clave
from precios_api import router

MAX_SOLICITUD = 4 * ((MAX_ARCHIVO + 2) // 3) + 1024 * 1024


async def entrada(request):
    datos = bytearray()
    async for parte in request.stream():
        if len(datos) + len(parte) > MAX_SOLICITUD:
            raise HTTPException(413, 'Elegí un archivo Excel de hasta 8 MB.')
        datos.extend(parte)
    try:
        paquete = json.loads(datos)
        archivo = base64.b64decode(paquete['excel'], validate=True)
        decisiones = paquete.get('decisiones', {})
        revision = paquete.get('revision')
        if not isinstance(decisiones, dict):
            raise ValueError('Las decisiones no son válidas.')
    except (TypeError, ValueError, KeyError, binascii.Error) as exc:
        raise HTTPException(422, 'No se pudo leer el Excel o las decisiones.') from exc
    if not archivo or len(archivo) > MAX_ARCHIVO:
        raise HTTPException(413, 'Elegí un archivo Excel de hasta 8 MB.')
    return archivo, decisiones, revision


def revisar(archivo, decisiones=None, revision=None):
    previo = catalogo.snapshot()
    productos, aliases = previo
    digest = hashlib.sha256(archivo)
    digest.update(repr((sorted(productos.items()), sorted(aliases.items()))).encode())
    actual = digest.hexdigest()
    aplicar = decisiones is not None
    if aplicar and revision != actual:
        raise HTTPException(409, 'El Excel o la base cambiaron. Volvé a revisar el archivo.')
    filas = leer_catalogo(archivo, previo)
    dudas = []
    revisados = set()

    def resolver(fila, candidatos, bloqueado=False):
        nombre, unidad, fecha, precio = fila
        clave = catalogo.clave(nombre)
        revisados.add(clave)
        ids = {p[0] for p in candidatos if unidad and unidad_clave(unidad) == unidad_clave(p[2])}
        if not aplicar:
            dudas.append({'clave': clave, 'nombre': nombre, 'unidad': unidad, 'fecha': fecha,
                          'precio': str(precio), 'puede_crear': bool(unidad and not bloqueado),
                          'candidatos': [{'id': p[0], 'nombre': p[1], 'unidad': p[2],
                                          'vinculable': not bloqueado and p[0] in ids} for p in candidatos]})
            return None
        if clave not in decisiones:
            raise ValueError('Falta resolver una de las coincidencias.')
        destino = decisiones[clave]
        if destino is None:
            return None
        if not bloqueado:
            if destino == 'nuevo' and unidad:
                return destino
            if type(destino) is int and destino in ids:
                return destino
        raise ValueError('El artículo elegido no es compatible con este precio.')

    plan = catalogo.proponer(filas, previo, resolver)
    if not aplicar:
        return {'revision': actual, 'filas': len(filas), 'dudas': dudas,
                'altas_sin_coincidencia': sum(pid == 'nuevo' for _, pid in plan)}
    if set(decisiones) != revisados:
        raise ValueError('Las decisiones no corresponden a esta revisión.')
    altas, precios, empates = catalogo.aplicar(plan, previo) if plan else (0, 0, [])
    return {'altas': altas, 'precios': precios, 'omitidas': len(filas) - len(plan), 'empates': empates}


@router.post('/importar/revisar')
async def revisar_excel(request: Request):
    archivo, _, _ = await entrada(request)
    try:
        return await run_in_threadpool(revisar, archivo)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post('/importar/confirmar')
async def confirmar_excel(request: Request):
    archivo, decisiones, revision = await entrada(request)
    try:
        return await run_in_threadpool(revisar, archivo, decisiones, revision)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
