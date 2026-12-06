"""Identificadores de Caja y actualización localizada de precios de referencia."""
import unicodedata
from collections import defaultdict
from contextlib import closing
from difflib import SequenceMatcher

from psycopg2.extras import execute_values

from conexion import conectar
from leer_excel_planilla import normalizar, unidad_clave


def clave(nombre):
    return ' '.join(unicodedata.normalize('NFC', nombre).casefold().split())


def preparar(cursor):
    cursor.execute("SET LOCAL lock_timeout = '5s'")
    cursor.execute('LOCK TABLE productos, precios_referencia_productos IN SHARE ROW EXCLUSIVE MODE')


def estado(cursor):
    cursor.execute("""
        SELECT p.id, p.nombre, COALESCE(p.unidad, ''), p.activo, r.precio_unitario,
               CASE WHEN r.revision_precio_excel = r.actualizado_en THEN r.fecha_precio_excel
                    ELSE (r.actualizado_en AT TIME ZONE 'America/Argentina/Buenos_Aires')::date END
        FROM productos p LEFT JOIN precios_referencia_productos r ON r.producto_id = p.id
        ORDER BY p.id
    """)
    productos = {fila[0]: fila for fila in cursor.fetchall()}
    cursor.execute('SELECT clave, producto_id FROM identificadores_catalogo_caja')
    return productos, dict(cursor.fetchall())


def snapshot():
    with closing(conectar()) as db, db.cursor() as cursor:
        db.set_session(readonly=True, isolation_level='REPEATABLE READ')
        return estado(cursor)


def guardar_aliases(cursor, aliases):
    if aliases:
        execute_values(cursor, '''
            INSERT INTO identificadores_catalogo_caja(clave, nombre_origen, producto_id)
            VALUES %s ON CONFLICT (clave) DO NOTHING
        ''', aliases)


def proponer(filas, previo, elegir):
    productos, aliases = previo
    por_nombre = defaultdict(list)
    por_variante = defaultdict(set)
    for pid, nombre, _, activo, _, _ in productos.values():
        if activo:
            por_nombre[clave(nombre)].append(pid)
            por_variante[normalizar(nombre)].add(pid)
    for nombre, pid in aliases.items():
        if productos[pid][3]:
            por_variante[normalizar(nombre)].add(pid)

    decisiones = []
    for fila in filas:
        nombre, unidad, _, _ = fila
        k = clave(nombre)
        if k in aliases:
            pid = aliases[k]
            if not productos[pid][3] or not unidad or unidad_clave(productos[pid][2]) != unidad_clave(unidad):
                elegir(fila, [productos[pid]], bloqueado=True)
                continue
            decisiones.append((fila, pid))
            continue
        variante = normalizar(nombre)
        exactos = por_nombre[k]
        if len(exactos) == 1 and unidad and unidad_clave(productos[exactos[0]][2]) == unidad_clave(unidad):
            decisiones.append((fila, exactos[0]))
            continue
        puntuaciones = {}
        for otro, ids in por_variante.items():
            if otro == variante:
                nota = 1
            elif min(len(variante), len(otro)) >= 7:
                similitud = SequenceMatcher(None, variante, otro, autojunk=False)
                nota = similitud.ratio() if similitud.quick_ratio() >= .87 else 0
            else:
                nota = 0
            if nota >= .87:
                for pid in ids:
                    puntuaciones[pid] = max(nota, puntuaciones.get(pid, 0))
        candidatos = [productos[pid] for pid in sorted(puntuaciones, key=lambda pid: (-puntuaciones[pid], pid))[:8]]
        destino = elegir(fila, candidatos) if candidatos or not unidad else 'nuevo'
        if destino is not None:
            decisiones.append((fila, destino))
    return decisiones


def aplicar(decisiones, previo):
    productos, _ = previo
    nuevos = [(nombre, unidad, 'Alta desde catálogo semanal de Caja.')
              for (nombre, unidad, _, _), pid in decisiones if pid == 'nuevo']
    propuestas = {}
    conflictos = set()
    for (nombre, _, fecha, precio), pid in decisiones:
        destino = nombre if pid == 'nuevo' else pid
        anterior = propuestas.get(destino)
        if anterior is None or fecha > anterior[0]:
            propuestas[destino] = (fecha, precio)
            conflictos.discard(destino)
        elif fecha == anterior[0] and precio != anterior[1]:
            conflictos.add(destino)
    if conflictos:
        nombres = ', '.join(str(productos[d][1] if isinstance(d, int) else d) for d in conflictos)
        raise ValueError(f'Hay precios distintos en la misma fecha para {nombres}. Revisá el Excel.')

    with closing(conectar()) as db, db:
        with db.cursor() as cursor:
            preparar(cursor)
            if estado(cursor) != previo:
                raise ValueError('La base cambió durante la revisión. Volvé a abrir el Excel para comparar otra vez.')
            ids = dict(execute_values(cursor, '''
                INSERT INTO productos(nombre, unidad, observaciones) VALUES %s RETURNING nombre, id
            ''', nuevos, fetch=True)) if nuevos else {}
            guardar_aliases(cursor, [(clave(fila[0]), fila[0], ids[fila[0]] if pid == 'nuevo' else pid)
                                     for fila, pid in decisiones if clave(fila[0]) not in previo[1]])
            cambios = []
            empates = []
            for destino, (fecha, precio) in propuestas.items():
                if isinstance(destino, str):
                    cambios.append((ids[destino], precio, fecha))
                    continue
                actual = productos[destino]
                if actual[4] is None or fecha > actual[5]:
                    cambios.append((destino, precio, fecha))
                elif fecha == actual[5] and precio != actual[4]:
                    empates.append(actual[1])
            if cambios:
                execute_values(cursor, '''
                    INSERT INTO precios_referencia_productos
                        (producto_id, precio_unitario, fecha_precio_excel, actualizado_en, revision_precio_excel)
                    VALUES %s
                    ON CONFLICT (producto_id) DO UPDATE SET
                        precio_unitario=EXCLUDED.precio_unitario,
                        fecha_precio_excel=EXCLUDED.fecha_precio_excel,
                        actualizado_en=EXCLUDED.actualizado_en,
                        revision_precio_excel=EXCLUDED.revision_precio_excel
                ''', cambios, template='(%s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)')
    return len(nuevos), len(cambios), empates
