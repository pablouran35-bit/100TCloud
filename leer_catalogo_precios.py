from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from leer_excel_planilla import Libro, NS, normalizar, unidad_clave
from precios_referencia import normalizar_precio
from catalogo_semanal_web import clave


COLUMNAS = {
    'nombre': {'material', 'articulo', 'descripcion'},
    'unidad': {'unidad'},
    'fecha': {'fecha', 'ultfecha'},
    'precio': {'preciounitario', 'ultpreciounit', 'ultimopreciounitario'},
}

PROVEEDOR = {'proveedor', 'ultproveedor', 'ultimoproveedor', 'nombreproveedor'}


def fecha_excel(valor, usa_1904):
    if not valor:
        raise ValueError('falta la fecha')
    for formato in ('%Y-%m-%d', '%d/%m/%Y'):
        try:
            return datetime.strptime(valor, formato).date()
        except ValueError:
            pass
    try:
        numero = Decimal(valor)
        if not numero.is_finite() or not 0 < numero < 2957000:
            raise ValueError()
        dias = int(numero)
        if usa_1904:
            return date(1904, 1, 1) + timedelta(days=dias)
        origen = date(1899, 12, 30) if dias >= 60 else date(1899, 12, 31)
        return origen + timedelta(days=dias)
    except (InvalidOperation, OverflowError, TypeError, ValueError):
        raise ValueError('la fecha no es válida') from None


def leer_catalogo(archivo, previo):
    libro = Libro(archivo)
    try:
        hoja = next((h for h in libro.hojas if normalizar(h['nombre']) == 'ultimosprecios'),
                    next((h for h in libro.hojas if not h['oculta']), libro.hojas[0]))
        filas = libro.filas(hoja)
        propiedades = libro.xml('xl/workbook.xml').find('m:workbookPr', NS)
        usa_1904 = propiedades is not None and propiedades.get('date1904') in ('1', 'true')
    finally:
        libro.zip.close()

    cabecera = next(((numero, {campo: col for col, celda in celdas.items()
                               for campo, nombres in COLUMNAS.items()
                               if normalizar(celda['valor']) in nombres})
                     for numero, celdas in filas[:30]
                     if set(COLUMNAS) <= {campo for celda in celdas.values() for campo, nombres in COLUMNAS.items()
                                          if normalizar(celda['valor']) in nombres}), None)
    if cabecera is None:
        raise ValueError('El Excel debe incluir Material, Unidad, Fecha y Precio unitario.')
    fila_titulos, columnas = cabecera
    encabezado = next(c for n, c in filas if n == fila_titulos)
    proveedor_col = next((col for col, celda in encabezado.items()
                          if normalizar(celda['valor']) in PROVEEDOR), None)
    grupos = {}
    productos, aliases = previo
    for numero, celdas in filas:
        if numero <= fila_titulos:
            continue
        valores = {campo: celdas.get(col, {}).get('valor') for campo, col in columnas.items()}
        if all(valor is None or valor == '' for valor in valores.values()):
            continue
        nombre = valores['nombre']
        try:
            if not isinstance(nombre, str) or not nombre.strip():
                raise ValueError('falta el nombre del artículo')
            nombre = nombre.strip()
            unidad = (valores['unidad'] or '').strip()
            fecha = fecha_excel(valores['fecha'], usa_1904)
            valor_precio = valores['precio']
            celda = celdas.get(columnas['precio'], {})
            if valor_precio and celda.get('tipo') == 'n':
                numero_precio = Decimal(valor_precio)
                if numero_precio.is_finite() and abs(numero_precio) <= Decimal('99999999999999.99'):
                    centavos = numero_precio.quantize(Decimal('.01'))
                    if abs(numero_precio - centavos) <= Decimal('.00000001'):
                        valor_precio = str(centavos)
            precio = normalizar_precio(valor_precio)
            if precio is None:
                raise ValueError('falta el precio unitario')
        except (AttributeError, InvalidOperation, TypeError, ValueError) as error:
            raise ValueError(f'Fila {numero}: {error}.') from None
        proveedor = str(celdas.get(proveedor_col, {}).get('valor') or '').strip() or None
        if proveedor and len(proveedor) > 240:
            raise ValueError(f'Fila {numero}: el nombre del proveedor supera 240 caracteres.')
        k = clave(nombre)
        grupo = grupos.setdefault(k, [])
        if not grupo or fecha > grupo[0][2]:
            grupo[:] = [(nombre, unidad, fecha, precio, proveedor)]
        elif fecha == grupo[0][2]:
            grupo.append((nombre, unidad, fecha, precio, proveedor))

    resultado = []
    for k, grupo in grupos.items():
        unidad_base = productos[aliases[k]][2] if k in aliases else None
        compatibles = [f for f in grupo if unidad_base and unidad_clave(f[1]) == unidad_clave(unidad_base)]
        posibles = compatibles or grupo
        if len({(unidad_clave(f[1]), f[3]) for f in posibles}) > 1:
            raise ValueError(f'{grupo[0][0]} tiene distintas unidades o precios en la misma fecha. Revisá ese artículo en el Excel.')
        proveedores = {f[4] for f in posibles if f[4]}
        if len(proveedores) > 1:
            raise ValueError(f'{grupo[0][0]} tiene varios proveedores para el mismo precio y fecha.')
        resultado.append((*posibles[0][:4], next(iter(proveedores), None)))
    if not resultado:
        raise ValueError('El Excel no contiene precios para importar.')
    return resultado
