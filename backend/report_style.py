"""Print palette, type, page furniture and reusable report flowables."""
from pathlib import Path
import re
from xml.sax.saxutils import escape

import matplotlib
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Flowable, LongTable, Paragraph, Table

WIDTH, GAP, RADIUS = 490, 9, 12
PAPER, INK, MUTED = "#FFFFFF", "#37364B", "#59596C"
# Tint, text and plotted stroke. The tints stay out of the plot area.
LILAC = ("#ECE6F8", "#584778", "#8976C2")
SAGE = ("#E1F0E6", "#305E53", "#419787")
BLUE = ("#DFEDF9", "#365979", "#598DC5")
PEACH = ("#FCE7D6", "#844D32", "#C8784B")
ROSE = ("#F7E2E8", "#854760", "#CF7596")
PALETTE = (LILAC, SAGE, BLUE, PEACH, ROSE)
ACCENTS = dict(overview=LILAC, image=BLUE, calibration=SAGE, methods=PEACH,
               smart=ROSE, graphs=BLUE, stats=LILAC, analysis=SAGE,
               discovery=LILAC, comparison=SAGE, data=BLUE, history=PEACH, limitations=ROSE)
PLOT_STYLE = {"font.size": 10, "text.parse_math": False, "axes.edgecolor": "#C5CDD3",
              "axes.labelcolor": INK, "axes.labelpad": 7, "axes.grid": True,
              "axes.axisbelow": True, "grid.color": "#E7EBEF", "grid.linewidth": .65,
              "xtick.color": MUTED, "ytick.color": MUTED, "text.color": INK,
              "lines.solid_capstyle": "round", "figure.facecolor": "#FFFFFF"}
SANS, BOLD, SERIF, ITALIC = "Graphia", "GraphiaBold", "GraphiaBook", "GraphiaItalic"
for face, file in [(SANS, "DejaVuSans"), (BOLD, "DejaVuSans-Bold"),
                   (SERIF, "DejaVuSerif"), (ITALIC, "DejaVuSerif-Italic")]:
    path = Path(matplotlib.get_data_path()) / "fonts" / "ttf" / (file + ".ttf")
    pdfmetrics.registerFont(TTFont(face, str(path)))


def clean(value):
    text = re.sub(r"[\x00-\x1f]+", " ", str(value)).strip()
    return re.sub(r"(?i)(?:[a-z]:[\\/]|\\\\|file:/{2,}|/(?:users|home|var|tmp)/).*", "[path omitted]", text)


def paragraph(text, size=9, bold=False, color=INK, heading=False, *, face=None, after=None):
    style = ParagraphStyle("body", fontName=face or (BOLD if bold else SANS),
                           fontSize=size, leading=size*1.36, textColor=HexColor(color),
                           spaceBefore=7 if heading else 0,
                           spaceAfter=after if after is not None else (6 if size >= 9 else 0))
    return Paragraph(escape(clean(text)), style)


def rounded(canvas, x, y, w, h, fill, radius=RADIUS):
    canvas.setFillColor(HexColor(fill))
    canvas.roundRect(x, y, w, h, min(radius, w/2, h/2), fill=1, stroke=0)


def decorate(canvas, doc):
    canvas.saveState()
    canvas.setTitle("Flowing Graphia report")
    canvas.setAuthor("")
    w, h = A4
    canvas.setFillColor(HexColor(PAPER))
    canvas.rect(0, 0, w, h, stroke=0, fill=1)
    # Overlapping cubic profiles change phase and palette from sheet to sheet.
    phase = (doc.page-1) % len(PALETTE)
    lift = (0, 9, -5, 6, -3)[phase]
    for layer in range(3):
        offset = 13 * layer
        path = canvas.beginPath()
        path.moveTo(232 + offset, h+1)
        path.curveTo(340, h-5, 323+lift, h-70+offset, 442, h-47+offset)
        path.curveTo(512, h-34+offset-lift, 542, h-75+offset, w+1, h-56+offset)
        path.lineTo(w+1, h+1)
        path.close()
        canvas.setFillColor(HexColor(PALETTE[(phase + 2*layer) % 5][0]))
        canvas.drawPath(path, fill=1, stroke=0)
    canvas.setStrokeColor(HexColor("#FFFEFB"))
    canvas.setLineWidth(1.1)
    canvas.bezier(304, h+1, 402, h-80+lift, 486, h+18, w, h-36)
    canvas.setFillColor(HexColor(INK))
    canvas.setFont(ITALIC, 17)
    canvas.drawString(52, h-37, "Flowing Graphia")
    canvas.setFont(SANS, 8.5)
    canvas.setFillColor(HexColor(MUTED))
    canvas.drawString(53, h-52, "From curves to clarity.")
    canvas.setFont(SANS, 8)
    canvas.drawString(52, 28, "Flowing Graphia")
    canvas.setStrokeColor(HexColor(PALETTE[phase][0]))
    canvas.setLineWidth(2)
    canvas.bezier(130, 31, 231, 49, 338, 14, 466, 31)
    rounded(canvas, 477, 20, 66, 22, PALETTE[phase][0])
    canvas.setFont(BOLD, 8)
    canvas.setFillColor(HexColor(PALETTE[phase][1]))
    canvas.drawCentredString(510, 28, f"Page {doc.page}")
    canvas.restoreState()


class SectionTitle(Flowable):
    def __init__(self, number, label, accent):
        super().__init__()
        self.width, self.height = WIDTH, 39
        self.number, self.label, self.accent = number, label, accent

    def draw(self):
        c = self.canv
        rounded(c, 0, 8, 43, 23, self.accent[0])
        c.setFillColor(HexColor(self.accent[1]))
        c.setFont(BOLD, 10)
        c.drawCentredString(21.5, 16, f"{self.number:02}")
        c.setFont(SERIF, 15)
        c.setFillColor(HexColor(INK))
        c.drawString(53, 14, self.label)


def table(headers, rows, widths, accent, caption=None, *, compact=False):
    padding = 2 if compact else 3.5
    header_pad = 4 if compact else 6
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), HexColor(accent[0])),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [HexColor("#FFFFFF"), HexColor("#F5F4F1")]),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), padding), ("BOTTOMPADDING", (0, 0), (-1, -1), padding),
        ("TOPPADDING", (0, 0), (-1, 0), header_pad), ("BOTTOMPADDING", (0, 0), (-1, 0), header_pad),
    ]
    cells = [[paragraph(h, 8, True, accent[1]) for h in headers]]
    if caption:
        cells.insert(0, [paragraph(caption, 8, True, accent[1])] + [""] * (len(headers)-1))
        style.extend([("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 1), (-1, 1), HexColor(accent[0]))])
    cells.extend([paragraph(v, 8) for v in row] for row in rows)
    return LongTable(cells, colWidths=widths, repeatRows=2 if caption else 1, style=style,
                     cornerRadii=[10]*4, spaceAfter=GAP)


def card(content, width=WIDTH, fill="#FFFFFF", pad=12):
    style = [("BACKGROUND", (0, 0), (-1, -1), HexColor(fill))]
    style.extend((side + "PADDING", (0, 0), (-1, -1), pad)
                 for side in ("LEFT", "RIGHT", "TOP", "BOTTOM"))
    return Table([[content]], colWidths=[width], style=style, cornerRadii=[RADIUS]*4)


def strip(items, build):
    width = (WIDTH - GAP*(len(items)-1))/len(items)
    cells, widths = [], []
    for i, item in enumerate(items):
        if i:
            cells.append("")
            widths.append(GAP)
        cells.append(build(item, width))
        widths.append(width)
    style = [(side + "PADDING", (0, 0), (-1, -1), 0) for side in ("LEFT", "RIGHT", "TOP", "BOTTOM")]
    return Table([cells], colWidths=widths, style=style + [("VALIGN", (0,0), (-1,-1), "TOP")],
                 spaceAfter=GAP)


def metrics(items):
    def tile(item, width):
        name, value, accent = item
        value = clean(value)
        size = min(17, (width-22) / max(.1, pdfmetrics.stringWidth(value, SERIF, 1)))
        return card([paragraph(name, 8, True, accent[1], after=3),
                     paragraph(value, max(9, size), color=INK, face=SERIF, after=0)],
                    width, accent[0], 10)
    return strip(items, tile)


class SuitabilityBar(Flowable):
    def __init__(self, width, score, accent):
        super().__init__()
        self.width, self.height = width, 24
        self.score, self.accent = score, accent

    def draw(self):
        w = self.width - 54
        rounded(self.canv, 0, 9, w, 6, "#FFFFFF")
        if self.score:
            rounded(self.canv, 0, 9, w * self.score / 100, 6, self.accent[2])
        self.canv.setFillColor(HexColor(self.accent[1]))
        self.canv.setFont(BOLD, 9)
        self.canv.drawRightString(self.width, 9, f"{self.score}/100")


def insight_pair(items):
    def insight(item, width):
        method, score, reason, accent = item
        return card([paragraph(method, 10, True, accent[1], after=0),
                     SuitabilityBar(width-24, score, accent), paragraph(reason, 8.5)],
                    width, accent[0])
    return strip(items, insight)
