from contextlib import closing
from decimal import Decimal, InvalidOperation

from psycopg2.extras import Json, RealDictCursor

from articulos_proveedor import clave_descripcion
from importar_compras_caja import COMPRAS, positivo
from leer_excel_planilla import unidad_clave
from precios_referencia import normalizar_precio


def decimal_opcional(valor):
    try:
        numero = Decimal(valor)
        return numero if numero.is_finite() else None
    except (InvalidOperation, TypeError):
        return None


def buscar_producto(cursor, decision, productos):
    if decision.producto_id:
        cursor.execute("SELECT id, nombre, unidad, activo FROM productos WHERE id = %s", (decision.producto_id,))
        producto = cursor.fetchone()
        if producto is None or not producto["activo"]:
            raise ValueError("El artículo elegido ya no está activo.")
        return producto
    nuevo = decision.nuevo_nombre.strip()
    unidad = decision.unidad.strip()
    clave = clave_descripcion(nuevo)
    anterior = productos.get(clave)
    if anterior:
        if anterior["nuevo_lote"] and unidad_clave(anterior["unidad"]) == unidad_clave(unidad):
            return anterior
        raise ValueError(f"Ya existe un artículo llamado «{anterior['nombre']}». Elegilo en el catálogo.")
    cursor.execute("INSERT INTO productos (nombre, unidad) VALUES (%s, %s) RETURNING id, nombre, unidad",
                   (nuevo, unidad))
    producto = dict(cursor.fetchone(), nuevo_lote=True)
    productos[clave] = producto
    return producto


def guardar_alias(cursor, producto_id, proveedor_id, descripcion):
    clave = clave_descripcion(descripcion)
    cursor.execute("""
        SELECT DISTINCT producto_id FROM articulos_proveedor
        WHERE proveedor_id = %s AND descripcion_clave = %s
    """, (proveedor_id, clave))
    relacionados = {f["producto_id"] for f in cursor.fetchall()}
    if relacionados - {producto_id}:
        raise ValueError(f"El nombre «{descripcion}» ya está asociado a otro artículo del proveedor.")
    if not relacionados:
        cursor.execute("""
            INSERT INTO articulos_proveedor (producto_id, proveedor_id, descripcion, descripcion_clave)
            VALUES (%s, %s, %s, %s)
        """, (producto_id, proveedor_id, descripcion, clave))


def actualizar_precio(cursor, producto_id):
    cursor.execute("""
        SELECT id_caja, fecha_precio, precio_unitario FROM compras_importadas_caja
        WHERE producto_id = %s AND tipo IN ('Compra', 'Compra a stock')
          AND moneda IN ('$', 'ARS') AND precio_unitario > 0 AND fecha_precio IS NOT NULL
        ORDER BY fecha_precio DESC, id_caja DESC LIMIT 1
    """, (producto_id,))
    candidato = cursor.fetchone()
    if not candidato:
        return "sin_precio"
    cursor.execute("""
        SELECT COUNT(DISTINCT precio_unitario) AS precios FROM compras_importadas_caja
        WHERE producto_id = %s AND tipo IN ('Compra', 'Compra a stock')
          AND moneda IN ('$', 'ARS') AND precio_unitario > 0 AND fecha_precio = %s
    """, (producto_id, candidato["fecha_precio"]))
    if cursor.fetchone()["precios"] > 1:
        return "empates"
    cursor.execute("""
        INSERT INTO precios_referencia_productos (producto_id, precio_unitario, id_caja_precio)
        VALUES (%s, %s, %s)
        ON CONFLICT (producto_id) DO UPDATE SET precio_unitario = EXCLUDED.precio_unitario,
            id_caja_precio = EXCLUDED.id_caja_precio, actualizado_en = CURRENT_TIMESTAMP
        WHERE (
            SELECT fecha_precio FROM compras_importadas_caja WHERE id_caja = precios_referencia_productos.id_caja_precio
        ) < %s OR (precios_referencia_productos.id_caja_precio IS NULL
            AND (precios_referencia_productos.actualizado_en AT TIME ZONE 'America/Argentina/Buenos_Aires')::date < %s)
    """, (producto_id, normalizar_precio(candidato["precio_unitario"]), candidato["id_caja"],
          candidato["fecha_precio"], candidato["fecha_precio"]))
    return "precios_actualizados" if cursor.rowcount else "precios_conservados"


def guardar(conectar, filas, decisiones, archivo, usuario_id):
    por_id = {f["id"]: f for f in filas}
    ids = [d.id_caja for d in decisiones]
    if len(set(ids)) != len(ids) or any(id_ not in por_id for id_ in ids):
        raise ValueError("Las filas seleccionadas no coinciden con el Excel.")
    resultado = dict(importadas=0, repetidas=0, articulos_nuevos=0, precios_actualizados=0,
                     precios_conservados=0, empates=0, sin_precio=0, catalogo_nuevo=[])
    with closing(conectar()) as db, db, db.cursor(cursor_factory=RealDictCursor) as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtext('100t-importar-compras-caja'))")
        productos = {}
        if any(d.nuevo_nombre for d in decisiones):
            cursor.execute("LOCK TABLE productos IN SHARE ROW EXCLUSIVE MODE")
            cursor.execute("SELECT id, nombre, unidad FROM productos ORDER BY id")
            productos = {clave_descripcion(p["nombre"]): dict(p, nuevo_lote=False) for p in cursor.fetchall()}
        afectados = set()
        for d in decisiones:
            fila = por_id[d.id_caja]
            cursor.execute("""
                SELECT c.origen, c.producto_id, c.proveedor_id, c.unidad, p.nombre AS producto_nombre
                FROM compras_importadas_caja c LEFT JOIN productos p ON p.id = c.producto_id
                WHERE c.id_caja = %s
            """, (d.id_caja,))
            existente = cursor.fetchone()
            origen = {k: v for k, v in fila.items() if k != "fila_excel"}
            if existente:
                if (existente["origen"] != origen or (d.producto_id and existente["producto_id"] != d.producto_id)
                    or (d.nuevo_nombre and clave_descripcion(existente["producto_nombre"] or "") != clave_descripcion(d.nuevo_nombre))
                    or (d.proveedor_id and existente["proveedor_id"] != d.proveedor_id)
                    or (d.unidad and unidad_clave(existente["unidad"]) != unidad_clave(d.unidad))):
                    raise ValueError(f"ID Caja {d.id_caja} ya guardado con otros datos. Revisá el renglón antes de continuar.")
                resultado["repetidas"] += 1
                if d.nuevo_nombre:
                    resultado["catalogo_nuevo"].append(dict(id=existente["producto_id"],
                        nombre=existente["producto_nombre"], unidad=existente["unidad"]))
                continue
            try:
                es_compra = fila["tipo"] in COMPRAS
                if es_compra and (fila["revisar"] or not all(positivo(fila[k]) for k in ("cantidad", "precio"))
                                  or not fila["moneda"] or not (fila["fecha_factura"] or fila["fecha"])):
                    raise ValueError("La compra necesita cantidad, precio, moneda y fecha válidos.")
                if es_compra and (not d.proveedor_id or not (d.producto_id or d.nuevo_nombre) or not d.unidad.strip()):
                    raise ValueError("Confirmá proveedor, artículo y unidad.")
                if d.proveedor_id:
                    cursor.execute("SELECT id FROM proveedores WHERE id = %s AND activo", (d.proveedor_id,))
                    if not cursor.fetchone():
                        raise ValueError("El proveedor elegido ya no está activo.")
                producto = buscar_producto(cursor, d, productos) if d.producto_id or d.nuevo_nombre else None
                producto_id = producto["id"] if producto else None
                if producto and es_compra and unidad_clave(producto["unidad"]) != unidad_clave(d.unidad):
                    raise ValueError("La unidad confirmada tiene que coincidir con la del artículo.")
                if d.alias.strip():
                    if not producto_id or not d.proveedor_id:
                        raise ValueError("Elegí un artículo y proveedor para guardar su descripción.")
                    guardar_alias(cursor, producto_id, d.proveedor_id, d.alias.strip())
                precio = normalizar_precio(fila["precio"]) if es_compra else decimal_opcional(fila["precio"])
                cursor.execute("""
                    INSERT INTO compras_importadas_caja (id_caja, producto_id, proveedor_id, unidad, fecha_precio,
                        tipo, moneda, precio_unitario, cantidad, origen, archivo, usuario_id)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """, (d.id_caja, producto_id, d.proveedor_id, d.unidad.strip() or None,
                      fila["fecha_factura"] or fila["fecha"] or None, fila["tipo"], fila["moneda"] or None,
                      precio, decimal_opcional(fila["cantidad"]), Json(origen), archivo, usuario_id))
                resultado["importadas"] += 1
                if es_compra and producto_id:
                    afectados.add(producto_id)
            except ValueError as error:
                raise ValueError(f"ID Caja {d.id_caja}. {error}") from error
        resultado["articulos_nuevos"] = sum(p["nuevo_lote"] for p in productos.values())
        resultado["catalogo_nuevo"].extend({k: p[k] for k in ("id", "nombre", "unidad")}
                                         for p in productos.values() if p["nuevo_lote"])
        for producto_id in sorted(afectados):
            cursor.execute("SELECT id FROM productos WHERE id = %s FOR UPDATE", (producto_id,))
            resultado[actualizar_precio(cursor, producto_id)] += 1
    return resultado
