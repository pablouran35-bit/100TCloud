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
    cursor.execute('ALTER TABLE precios_referencia_productos ADD COLUMN IF NOT EXISTS proveedor_precio_excel text')


def estado(cursor):
    cursor.execute("SELECT to_regclass('compras_importadas_caja')")
    hay_caja = cursor.fetchone()[0] is not None
    origen = """LEFT JOIN compras_importadas_caja c
                 ON c.id_caja = (to_jsonb(r)->>'id_caja_precio')::bigint
                 AND c.producto_id = p.id
                LEFT JOIN proveedores pv ON pv.id = c.proveedor_id""" if hay_caja else ""
    fecha_caja = 'c.fecha_precio' if hay_caja else 'NULL'
    proveedor_caja = "COALESCE(pv.nombre, NULLIF(c.origen->>'proveedor', ''))" if hay_caja else 'NULL'
    cursor.execute(f"""
        SELECT p.id, p.nombre, COALESCE(p.unidad, ''), p.activo, r.precio_unitario,
               COALESCE({fecha_caja}, CASE WHEN r.revision_precio_excel = r.actualizado_en THEN r.fecha_precio_excel END,
                   (r.actualizado_en AT TIME ZONE 'America/Argentina/Buenos_Aires')::date),
               COALESCE({proveedor_caja}, CASE WHEN r.revision_precio_excel = r.actualizado_en
                                             THEN to_jsonb(r)->>'proveedor_precio_excel' END),
               ({fecha_caja} IS NOT NULL OR (r.revision_precio_excel = r.actualizado_en
                                            AND r.fecha_precio_excel IS NOT NULL)) IS TRUE
        FROM productos p LEFT JOIN precios_referencia_productos r ON r.producto_id = p.id
        {origen}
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
            VALUES %s ON CONFLICT (clave) DO UPDATE SET producto_id=EXCLUDED.producto_id
        ''', aliases)


def proponer(filas, previo, elegir, revisar_exactos=False):
    productos, aliases = previo
    por_nombre = defaultdict(list)
    por_variante = defaultdict(set)
    for pid, nombre, _, activo, *_ in productos.values():
        if activo:
            por_nombre[clave(nombre)].append(pid)
            por_variante[normalizar(nombre)].add(pid)
    for nombre, pid in aliases.items():
        if productos[pid][3]:
            por_variante[normalizar(nombre)].add(pid)

    decisiones = []
    for fila in filas:
        nombre, unidad, fecha, precio, proveedor = fila
        k = clave(nombre)
        variante = normalizar(nombre)
        exactos = [aliases[k]] if k in aliases else por_nombre[k]
        if len(exactos) == 1:
            producto = productos[exactos[0]]
            if compatible(producto, unidad):
                mismo_dia = producto[4] is not None and fecha == producto[5]
                conflicto = mismo_dia and (precio != producto[4] or
                    (proveedor and producto[6] and proveedor.casefold() != producto[6].casefold()))
                if not conflicto and not revisar_exactos:
                    decisiones.append((fila, {'destino': producto[0]}))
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
        ids = list(dict.fromkeys([*exactos, *sorted(puntuaciones, key=lambda pid: (-puntuaciones[pid], pid))[:8]]))
        candidatos = [productos[pid] for pid in ids]
        destino = elegir(fila, candidatos) if candidatos or not unidad else {'destino': 'nuevo'}
        if destino is not None:
            decisiones.append((fila, destino))
    return decisiones


def compatible(producto, unidad):
    return bool(producto[3] and unidad and unidad_clave(producto[2]) == unidad_clave(unidad))


def validar_decision(destino, candidatos, unidad):
    if destino is None:
        return None
    if not isinstance(destino, dict):
        raise ValueError('Elegí una acción válida para el artículo.')
    pid = destino.get('destino')
    nombre = destino.get('nombre', '')
    if not isinstance(nombre, str) or len(nombre.strip()) > 240:
        raise ValueError('El nombre editado debe tener hasta 240 caracteres.')
    nombre = nombre.strip()
    if pid == 'nuevo' and unidad:
        return {'destino': pid, 'nombre': nombre}
    if type(pid) is int and any(p[0] == pid and compatible(p, unidad) for p in candidatos):
        return {'destino': pid, 'nombre': nombre, 'sobreescribir': True}
    raise ValueError('Elegí un artículo activo que tenga la misma unidad.')


def aplicar(decisiones, previo):
    productos, _ = previo
    nuevos = {}
    renombres = {}
    propuestas = {}
    origenes = []
    for (origen, unidad, fecha, precio, proveedor), decision in decisiones:
        pid = decision['destino']
        nombre = decision.get('nombre', '')
        if pid == 'nuevo':
            destino = nombre or origen
            if destino in nuevos:
                raise ValueError(f'El nombre «{destino}» se eligió para más de un artículo nuevo.')
            nuevos[destino] = unidad
        else:
            destino = pid
            if nombre and nombre != productos[pid][1]:
                anterior = renombres.setdefault(pid, nombre)
                if anterior != nombre:
                    raise ValueError(f'Se indicaron dos nombres distintos para el artículo #{pid}.')
        origenes.append((origen, destino))
        actual = propuestas.get(destino)
        nueva = (fecha, precio, proveedor, decision.get('sobreescribir', False))
        if actual is None or fecha > actual[0]:
            propuestas[destino] = nueva
        elif fecha == actual[0]:
            if precio != actual[1] or (proveedor and actual[2] and proveedor != actual[2]):
                raise ValueError(f'Hay datos distintos en la misma fecha para «{origen}». Revisá el Excel.')
            propuestas[destino] = (fecha, precio, proveedor or actual[2], nueva[3] or actual[3])

    nombres = defaultdict(set)
    for pid, articulo in productos.items():
        nombres[clave(renombres.get(pid, articulo[1]))].add(pid)
    for pid, nombre in renombres.items():
        if nombres[clave(nombre)] - {pid}:
            raise ValueError(f'Ya existe un artículo con el nombre «{nombre}».')
    for nombre in nuevos:
        if nombres[clave(nombre)]:
            raise ValueError(f'Ya existe «{nombre}». Poné un nombre distinto para crear un artículo nuevo.')
        nombres[clave(nombre)].add(nombre)

    with closing(conectar()) as db, db:
        with db.cursor() as cursor:
            preparar(cursor)
            if estado(cursor) != previo:
                raise ValueError('La base cambió durante la revisión. Volvé a abrir el Excel para comparar otra vez.')
            ids = dict(execute_values(cursor, """
                INSERT INTO productos(nombre, unidad, observaciones) VALUES %s RETURNING nombre, id
            """, [(n, u, 'Alta desde catálogo semanal de Caja.') for n, u in nuevos.items()],
                fetch=True)) if nuevos else {}
            for pid, nombre in renombres.items():
                cursor.execute('UPDATE productos SET nombre=%s WHERE id=%s', (nombre, pid))
            guardar_aliases(cursor, [
                (clave(origen), origen, ids[destino] if isinstance(destino, str) else destino)
                for origen, destino in origenes
            ])
            cambios = []
            empates = []
            for destino, propuesta in propuestas.items():
                if isinstance(destino, str):
                    fecha, precio, proveedor, _ = propuesta
                    cambios.append((ids[destino], precio, fecha, proveedor))
                    continue
                cambio, empate = actualizar_referencia(productos[destino], propuesta)
                if cambio:
                    cambios.append((destino, *cambio))
                if empate:
                    empates.append(productos[destino][1])
            if cambios:
                execute_values(cursor, """
                    INSERT INTO precios_referencia_productos
                        (producto_id, precio_unitario, fecha_precio_excel, proveedor_precio_excel,
                         actualizado_en, revision_precio_excel)
                    VALUES %s
                    ON CONFLICT (producto_id) DO UPDATE SET
                        precio_unitario=EXCLUDED.precio_unitario,
                        fecha_precio_excel=EXCLUDED.fecha_precio_excel,
                        proveedor_precio_excel=EXCLUDED.proveedor_precio_excel,
                        actualizado_en=EXCLUDED.actualizado_en,
                        revision_precio_excel=EXCLUDED.revision_precio_excel
                """, cambios, template='(%s, %s, %s, %s, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)')
    return len(nuevos), len(cambios), empates


def actualizar_referencia(actual, propuesta):
    fecha, precio, proveedor, sobrescribir = propuesta
    precio_actual, fecha_actual, proveedor_actual = actual[4:7]
    if precio_actual is None or fecha_actual is None or fecha > fecha_actual:
        return (precio, fecha, proveedor), False
    if fecha < fecha_actual:
        if sobrescribir and not actual[7] and proveedor and not proveedor_actual and precio == precio_actual:
            return (precio, fecha, proveedor), False
        return None, False
    if precio != precio_actual and not sobrescribir:
        return None, True
    if precio != precio_actual or (proveedor and proveedor != proveedor_actual):
        return (precio, fecha, proveedor), False
    return None, False
