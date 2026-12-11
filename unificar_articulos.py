"""Comparación y unificación transaccional de artículos del catálogo."""
from collections import defaultdict
from contextlib import closing
from difflib import SequenceMatcher
from itertools import combinations
import re
import unicodedata

from psycopg2 import IntegrityError, errors, sql
from precios_referencia import consultar_referencias



def normalizar(texto):
    texto = ''.join(c for c in unicodedata.normalize('NFKD', texto.casefold())
                    if not unicodedata.combining(c))
    return ' '.join(re.findall(r'[^\W_]+', texto))


def pares_parecidos(productos):
    por_clave = defaultdict(list)
    nombres = {}
    for producto in productos:
        nombre = normalizar(producto['nombre'])
        nombres[producto['id']] = nombre
        claves = {('exacto', nombre)}
        claves.update(('palabra', palabra) for palabra in nombre.split() if len(palabra) >= 3)
        if len(nombre) >= 6:
            claves.update((('inicio', nombre[:3]), ('fin', nombre[-3:])))
        for clave in claves:
            por_clave[clave].append(producto['id'])

    pares = set()
    for ids in por_clave.values():
        pares.update(tuple(sorted(par)) for par in combinations(ids, 2))

    por_id = {p['id']: p for p in productos}
    resultado = []
    for a, b in sorted(pares):
        x, y = nombres[a], nombres[b]
        exacta = x == y
        if not exacta:
            if min(len(x), len(y)) < 5:
                continue
            comparador = SequenceMatcher(None, x, y, autojunk=False)
            if comparador.quick_ratio() < .84 or comparador.ratio() < .84:
                continue
        resultado.append({'a': por_id[a], 'b': por_id[b], 'exacta': exacta})
    return sorted(resultado, key=lambda p: (not p['exacta'], p['a']['nombre'].casefold(), p['b']['nombre'].casefold()))


def exigir_admin(cursor, usuario_id):
    cursor.execute("""
        SELECT 1 FROM usuarios u JOIN personas pe ON pe.id=u.persona_id
        JOIN usuario_rol ur ON ur.usuario_id=u.id JOIN roles r ON r.id=ur.rol_id
        WHERE u.id=%s AND pe.activo=TRUE AND UPPER(TRIM(r.nombre))='ADMINISTRADOR'
    """, (usuario_id,))
    if cursor.fetchone() is None:
        raise PermissionError('Solo un administrador puede unificar artículos.')


def comparar(conectar, usuario_id):
    with closing(conectar()) as db, db.cursor() as q:
        exigir_admin(q, usuario_id)
        filas = consultar_referencias(db, """
            SELECT p.id,p.nombre,p.unidad,p.activo,COALESCE(s.cantidad,0),
                   r.precio_unitario,{fecha_precio},{proveedor_precio}
            FROM productos p LEFT JOIN
              (SELECT producto_id, COUNT(*) AS cantidad FROM solicitudes GROUP BY producto_id) s
              ON s.producto_id=p.id
            LEFT JOIN precios_referencia_productos r ON r.producto_id=p.id {caja}
            ORDER BY p.id
        """)
        campos = ('id', 'nombre', 'unidad', 'activo', 'solicitudes', 'precio', 'fecha', 'proveedor')
        productos = [dict(zip(campos, fila)) for fila in filas]
    return pares_parecidos(productos)


def referencias_producto(q):
    # Incluye FK a productos y las relaciones antiguas que guardan producto_id.
    q.execute("""
        SELECT c.conname
        FROM pg_constraint c
        WHERE c.contype='f' AND c.confrelid='productos'::regclass
          AND (cardinality(c.conkey)<>1 OR c.confkey<>ARRAY[
              (SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')])
        LIMIT 1
    """)
    if q.fetchone():
        raise ValueError('Hay una relación compuesta de artículos que requiere revisión antes de unificar.')
    q.execute("""
        SELECT DISTINCT n.nspname, t.relname, a.attname,
            t.oid=to_regclass('precios_referencia_productos') AS es_precio,
            t.oid='solicitudes'::regclass AS es_solicitud
        FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
        JOIN pg_attribute a ON a.attrelid=t.oid
        WHERE t.relkind IN ('r','p') AND NOT t.relispartition
          AND a.attnum>0 AND NOT a.attisdropped
          AND (
            (n.nspname=current_schema() AND a.attname='producto_id')
            OR EXISTS (
              SELECT 1 FROM pg_constraint c
              WHERE c.contype='f' AND c.confrelid='productos'::regclass AND c.conrelid=t.oid
                AND c.conkey=ARRAY[a.attnum]
            )
          )
        ORDER BY 1,2,3
    """)
    return q.fetchall()


def mover_precio(db, q, conservar, borrar, tabla):
    q.execute(sql.SQL('SELECT producto_id FROM {} WHERE producto_id IN (%s,%s) FOR UPDATE').format(tabla),
              (conservar, borrar))
    ids = {fila[0] for fila in q.fetchall()}
    if borrar not in ids:
        return
    if conservar in ids:
        q.execute("SELECT to_regclass('compras_importadas_caja')")
        hay_caja = q.fetchone()[0] is not None
        union = """LEFT JOIN compras_importadas_caja c
                    ON c.id_caja=(to_jsonb(r)->>'id_caja_precio')::bigint
                   LEFT JOIN proveedores p ON p.id=c.proveedor_id""" if hay_caja else ''
        fecha_caja = 'c.fecha_precio' if hay_caja else 'NULL'
        proveedor_caja = "COALESCE(p.nombre, NULLIF(c.origen->>'proveedor',''))" if hay_caja else 'NULL'
        q.execute(f"""
            SELECT r.producto_id,
                   COALESCE({fecha_caja}, CASE WHEN to_jsonb(r)->>'revision_precio_excel' = to_jsonb(r)->>'actualizado_en'
                            THEN (to_jsonb(r)->>'fecha_precio_excel')::date END,
                            (r.actualizado_en AT TIME ZONE 'America/Argentina/Buenos_Aires')::date),
                   r.precio_unitario,
                   COALESCE({proveedor_caja}, CASE WHEN to_jsonb(r)->>'revision_precio_excel' = to_jsonb(r)->>'actualizado_en'
                            THEN to_jsonb(r)->>'proveedor_precio_excel' END)
            FROM precios_referencia_productos r {union} WHERE r.producto_id IN (%s,%s)
        """, (conservar, borrar))
        por_id = {fila[0]: fila[1:] for fila in q.fetchall()}
        fecha_conservar, precio_conservar, proveedor_conservar = por_id[conservar]
        fecha_borrar, precio_borrar, proveedor_borrar = por_id[borrar]
        reemplazar = fecha_borrar is not None and (fecha_conservar is None or fecha_borrar > fecha_conservar)
        reemplazar |= (fecha_borrar == fecha_conservar and precio_borrar == precio_conservar
                       and bool(proveedor_borrar) and not proveedor_conservar)
        descartar = conservar if reemplazar else borrar
        q.execute(sql.SQL('DELETE FROM {} WHERE producto_id=%s').format(tabla), (descartar,))
        if not reemplazar:
            return
    q.execute(sql.SQL('UPDATE {} SET producto_id=%s WHERE producto_id=%s').format(tabla), (conservar, borrar))


def unificar(conectar, usuario_id, conservar, borrar, unidad_confirmada=False):
    if conservar == borrar:
        raise ValueError('Elegí dos artículos distintos.')
    try:
        with closing(conectar()) as db, db, db.cursor() as q:
            q.execute("SET LOCAL lock_timeout = '6s'")
            exigir_admin(q, usuario_id)
            q.execute('SELECT id,nombre,unidad,activo FROM productos WHERE id IN (%s,%s) ORDER BY id FOR UPDATE',
                      (conservar, borrar))
            productos = {fila[0]: fila for fila in q.fetchall()}
            if len(productos) != 2:
                raise ValueError('Uno de los artículos ya no existe. Actualizá la comparación.')
            if not productos[conservar][3]:
                raise ValueError('Elegí un artículo activo como definitivo.')
            u1, u2 = (normalizar(productos[pid][2] or '') for pid in (conservar, borrar))
            if u1 != u2 and not unidad_confirmada:
                raise ValueError('Las unidades son distintas. Confirmá que las cantidades se pueden conservar.')
            referencias = referencias_producto(q)
            for esquema, nombre, _, _, _ in referencias:
                q.execute(sql.SQL('LOCK TABLE {} IN SHARE ROW EXCLUSIVE MODE').format(sql.Identifier(esquema, nombre)))
            solicitudes = 0
            for esquema, nombre, columna, es_precio, es_solicitud in referencias:
                tabla = sql.Identifier(esquema, nombre)
                if es_precio and columna == 'producto_id':
                    mover_precio(db, q, conservar, borrar, tabla)
                else:
                    campo = sql.Identifier(columna)
                    q.execute(sql.SQL('UPDATE {} SET {}=%s WHERE {}=%s').format(tabla, campo, campo),
                              (conservar, borrar))
                    if es_solicitud and columna == 'producto_id':
                        solicitudes = q.rowcount
            q.execute('DELETE FROM productos WHERE id=%s', (borrar,))
            if q.rowcount != 1:
                raise ValueError('El artículo duplicado ya no existe.')
            return {'conservado': conservar, 'borrado': borrar, 'solicitudes': solicitudes}
    except (IntegrityError, errors.UndefinedColumn, errors.UndefinedTable) as e:
        raise ValueError('Hay datos relacionados incompatibles con esta unificación. Se revirtió toda la operación.') from e
    except (errors.LockNotAvailable, errors.DeadlockDetected) as e:
        raise ValueError('Hay otra operación usando esos artículos. Volvé a intentar en unos segundos.') from e

