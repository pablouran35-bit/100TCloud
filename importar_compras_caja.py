from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from articulos_proveedor import clave_descripcion
from leer_excel_planilla import Libro, NS, normalizar, unidad_clave


CAMPOS = {
    "idcajafila": "id", "fecha": "fecha", "fechafc": "fecha_factura", "nofc": "factura",
    "proveedor": "proveedor", "obra": "obra", "noarea": "numero_area", "area": "area",
    "cantidad": "cantidad", "unidad": "unidad", "material": "material", "moneda": "moneda",
    "preciounitario": "precio", "totalpagadonetodedesc": "total", "rengloncajatalcual": "original",
    "tipo": "tipo", "nopedido": "pedido", "revisar": "revisar",
}
COMPRAS = {"Compra", "Compra a stock"}


def fecha_excel(valor, epoca):
    if not valor:
        return ""
    try:
        return date.fromisoformat(valor[:10]).isoformat()
    except ValueError:
        try:
            numero = Decimal(valor)
            return (epoca + timedelta(days=int(numero))).isoformat() if numero.is_finite() else ""
        except (InvalidOperation, ValueError, OverflowError):
            return ""


def positivo(valor):
    try:
        numero = Decimal(valor)
        return numero.is_finite() and numero > 0
    except (InvalidOperation, TypeError):
        return False


def leer_caja(contenido):
    libro = Libro(contenido)
    try:
        hoja = next((h for h in libro.hojas if h["nombre"].strip().casefold() == "compras"), None)
        if hoja is None:
            raise ValueError("El Excel necesita una hoja Compras del export de Caja 100T.")
        filas = iter(libro.filas(hoja))
        encabezado = next(filas, (0, {}))[1]
        columnas = {CAMPOS[clave]: col for col, celda in encabezado.items()
                    if (clave := normalizar(celda["valor"])) in CAMPOS}
        if set(CAMPOS.values()) - set(columnas):
            raise ValueError("La hoja Compras no tiene todos los encabezados del export de Caja 100T.")
        propiedades = libro.xml("xl/workbook.xml").find("m:workbookPr", NS)
        usa_1904 = propiedades is not None and propiedades.get("date1904") in {"1", "true"}
        epoca = date(1904, 1, 1) if usa_1904 else date(1899, 12, 30)
        movimientos = []
        ids = set()
        for numero, celdas in filas:
            fila = {campo: str(celdas.get(col, {}).get("valor") or "").strip()
                    for campo, col in columnas.items()}
            if not any(fila.values()):
                continue
            if not fila["id"].isascii() or not fila["id"].isdigit() or len(fila["id"]) > 18:
                raise ValueError(f"El ID Caja de la fila {numero} falta, es inválido o está repetido.")
            fila["id"] = str(int(fila["id"]))
            if fila["id"] == "0" or fila["id"] in ids:
                raise ValueError(f"El ID Caja de la fila {numero} falta, es inválido o está repetido.")
            ids.add(fila["id"])
            for campo in ("fecha", "fecha_factura"):
                fila[campo] = fecha_excel(fila[campo], epoca)
            fila["fila_excel"] = numero
            movimientos.append(fila)
        if not movimientos:
            raise ValueError("La hoja Compras está vacía.")
        return movimientos
    finally:
        libro.zip.close()


def preparar(movimientos, productos, proveedores, nombres):
    por_nombre = defaultdict(set)
    por_proveedor = defaultdict(set)
    por_alias = defaultdict(set)
    articulos = {p["id"]: p for p in productos}
    for p in productos:
        por_nombre[clave_descripcion(p["nombre"])].add(p["id"])
    for p in proveedores:
        por_proveedor[clave_descripcion(p["nombre"])].add(p["id"])
    for n in nombres:
        if n["producto_id"] in articulos:
            por_alias[n["proveedor_id"], n["descripcion_clave"]].add(n["producto_id"])

    for fila in movimientos:
        proveedores_posibles = por_proveedor[clave_descripcion(fila["proveedor"])]
        proveedor_id = next(iter(proveedores_posibles)) if len(proveedores_posibles) == 1 else None
        material = clave_descripcion(fila["material"])
        aliases = por_alias[proveedor_id, material] | por_alias[proveedor_id, clave_descripcion(fila["original"])]
        candidatos = aliases or por_nombre[material]
        producto_id = next(iter(candidatos)) if len(candidatos) == 1 else None
        unidad_catalogo = articulos[producto_id]["unidad"] if producto_id else ""
        motivos = []
        if fila["tipo"] not in COMPRAS:
            estado = "movimiento"
        elif fila["revisar"] or not all(positivo(fila[k]) for k in ("cantidad", "precio")) or not fila["unidad"]:
            estado = "revisar"
            motivos.append(fila["revisar"] or "Falta cantidad, unidad o precio válido.")
        else:
            estado = "candidata"
        if estado != "movimiento":
            if not proveedor_id:
                motivos.append("Confirmar proveedor en el catálogo.")
            if not producto_id:
                motivos.append("Hay varios artículos posibles." if candidatos else "Elegir un artículo del catálogo.")
            if producto_id and unidad_clave(fila["unidad"]) != unidad_clave(unidad_catalogo):
                motivos.append("Confirmar la unidad de compra.")
            if not fila["fecha"] or not fila["moneda"]:
                motivos.append("Falta fecha de Caja o moneda.")
        fila.update(estado=estado, motivos=motivos, proveedor_id=proveedor_id, producto_id=producto_id,
                    candidatos=sorted(candidatos), origen_sugerencia="Proveedor" if aliases else "Catálogo" if candidatos else "")
    return {"filas": movimientos, "productos": productos, "proveedores": proveedores}
