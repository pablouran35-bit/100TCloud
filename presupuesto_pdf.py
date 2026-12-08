"""Generación del pedido de presupuesto a partir de solicitudes de una planilla."""
from decimal import Decimal
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle

AZUL = colors.HexColor('#223C61')
GRIS = colors.HexColor('#647184')


def cantidad_texto(valor):
    texto = format(Decimal(str(valor)), 'f')
    if '.' in texto:
        texto = texto.rstrip('0').rstrip('.')
    return texto.replace('.', ',')


def nombre_pdf(planilla_id):
    return f'Pedido de presupuesto - Planilla {int(planilla_id)}.pdf'


def seleccionar(solicitudes, ids):
    elegidas = set(ids)
    if not elegidas or len(elegidas) != len(ids):
        raise ValueError('Marcá al menos un artículo, sin repetir filas.')
    filas = [s for s in solicitudes if s['id'] in elegidas]
    if len(filas) != len(elegidas):
        raise ValueError('Alguna solicitud cambió o ya no pertenece a la planilla. Volvé a abrirla.')
    return filas


def generar_pdf(planilla_id, obra, solicitudes):
    if not solicitudes:
        raise ValueError('Marcá al menos un artículo.')
    archivo = BytesIO()
    doc = SimpleDocTemplate(archivo, pagesize=A4, leftMargin=44, rightMargin=44,
                            topMargin=46, bottomMargin=52, title=nombre_pdf(planilla_id)[:-4],
                            author='100T Compras', pageCompression=1)
    titulo = ParagraphStyle('Titulo', fontName='Helvetica-Bold', fontSize=23, leading=28, textColor=AZUL)
    normal = ParagraphStyle('Normal', fontName='Helvetica', fontSize=10, leading=14,
                            textColor=colors.HexColor('#202938'), splitLongWords=True)
    detalle = ParagraphStyle('Detalle', parent=normal, textColor=GRIS)
    numeros = ParagraphStyle('Numeros', parent=normal, alignment=TA_RIGHT)
    cabecera = ParagraphStyle('Cabecera', parent=normal, fontName='Helvetica-Bold', textColor=colors.white)
    cabecera_num = ParagraphStyle('CabeceraNumero', parent=cabecera, alignment=TA_RIGHT)
    filas = [[Paragraph('Artículo', cabecera), Paragraph('Cantidad', cabecera_num), Paragraph('Unidad', cabecera)]]
    for solicitud in solicitudes:
        filas.append([Paragraph(escape(str(solicitud['producto'])), normal),
                      Paragraph(cantidad_texto(solicitud['cantidad']), numeros),
                      Paragraph(escape(str(solicitud.get('unidad') or 'Sin unidad')), normal)])
    tabla = LongTable(filas, colWidths=[doc.width - 180, 90, 90], repeatRows=1, hAlign='LEFT')
    tabla.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), AZUL),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F2F5F9')]),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 11),
        ('RIGHTPADDING', (0, 0), (-1, -1), 11),
        ('TOPPADDING', (0, 0), (-1, -1), 8),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ('LINEBELOW', (0, -1), (-1, -1), .5, colors.HexColor('#DCE3EE')),
    ]))

    def pie(canvas, documento):
        canvas.setStrokeColor(colors.HexColor('#DCE3EE'))
        canvas.line(44, 40, A4[0] - 44, 40)
        canvas.setFont('Helvetica', 9)
        canvas.setFillColor(GRIS)
        canvas.drawString(44, 25, f'100T Compras  |  Planilla {int(planilla_id)}')
        canvas.drawRightString(A4[0] - 44, 25, f'Página {documento.page}')

    doc.build([Paragraph('Pedido de presupuesto', titulo), Spacer(1, 6),
               Paragraph(f'Planilla {int(planilla_id)}  |  Obra: {escape(str(obra or "Sin identificar"))}', detalle),
               Spacer(1, 18), tabla], onFirstPage=pie, onLaterPages=pie)
    return archivo.getvalue()
