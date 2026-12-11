import base64
import binascii
import hashlib
import json

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool

import catalogo_semanal_web as catalogo
from leer_catalogo_precios import leer_catalogo
from leer_excel_planilla import MAX_ARCHIVO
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
        revisar_exactos = paquete.get('revisar_exactos', False)
        if type(revisar_exactos) is not bool:
            raise ValueError('La opción de revisión no es válida.')
        revision = paquete.get('revision')
        if not isinstance(decisiones, dict):
            raise ValueError('Las decisiones no son válidas.')
    except (TypeError, ValueError, KeyError, binascii.Error) as exc:
        raise HTTPException(422, 'No se pudo leer el Excel o las decisiones.') from exc
    if not archivo or len(archivo) > MAX_ARCHIVO:
        raise HTTPException(413, 'Elegí un archivo Excel de hasta 8 MB.')
    return archivo, decisiones, revision, revisar_exactos


def revisar(archivo, decisiones=None, revision=None, revisar_exactos=False):
    previo = catalogo.snapshot()
    productos, aliases = previo
    digest = hashlib.sha256(archivo)
    digest.update(bytes([revisar_exactos]))
    digest.update(repr((sorted(productos.items()), sorted(aliases.items()))).encode())
    actual = digest.hexdigest()
    aplicar = decisiones is not None
    if aplicar and revision != actual:
        raise HTTPException(409, 'El Excel o la base cambiaron. Volvé a revisar el archivo.')
    filas = leer_catalogo(archivo, previo)
    dudas = []
    revisados = set()

    def resolver(fila, candidatos):
        nombre, unidad, fecha, precio, proveedor = fila
        clave = catalogo.clave(nombre)
        revisados.add(clave)
        if not aplicar:
            dudas.append({'clave': clave, 'nombre': nombre, 'unidad': unidad, 'fecha': fecha,
                          'precio': str(precio), 'proveedor': proveedor, 'puede_crear': bool(unidad),
                          'candidatos': [{'id': p[0], 'nombre': p[1], 'unidad': p[2],
                                          'precio': p[4], 'fecha': p[5], 'proveedor': p[6],
                                          'vinculable': catalogo.compatible(p, unidad)} for p in candidatos]})
            return None
        if clave not in decisiones:
            raise ValueError('Falta resolver una de las coincidencias.')
        return catalogo.validar_decision(decisiones[clave], candidatos, unidad)

    plan = catalogo.proponer(filas, previo, resolver, revisar_exactos)
    if not aplicar:
        return {'revision': actual, 'filas': len(filas), 'dudas': dudas,
                'altas_sin_coincidencia': sum(d['destino'] == 'nuevo' for _, d in plan)}
    if set(decisiones) != revisados:
        raise ValueError('Las decisiones no corresponden a esta revisión.')
    altas, precios, empates = catalogo.aplicar(plan, previo) if plan else (0, 0, [])
    return {'altas': altas, 'precios': precios, 'omitidas': len(filas) - len(plan), 'empates': empates}


@router.post('/importar/revisar')
async def revisar_excel(request: Request):
    archivo, _, _, revisar_exactos = await entrada(request)
    try:
        return await run_in_threadpool(revisar, archivo, revisar_exactos=revisar_exactos)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post('/importar/confirmar')
async def confirmar_excel(request: Request):
    archivo, decisiones, revision, revisar_exactos = await entrada(request)
    try:
        return await run_in_threadpool(revisar, archivo, decisiones, revision, revisar_exactos)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
