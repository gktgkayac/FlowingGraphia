"""Render a validated, in-memory project snapshot. No project or PDF files are written."""
from io import BytesIO
from typing import Literal

import matplotlib
matplotlib.use("Agg")
from matplotlib import dates, rc_context
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from matplotlib.ticker import FuncFormatter
import numpy as np
from PIL import Image as Raster
from pydantic import BaseModel, Field
from reportlab.lib.pagesizes import A4, landscape
from reportlab.platypus import SimpleDocTemplate, Image, PageBreak, KeepTogether, CondPageBreak

from .analysis import Analysis, analyze
from .calibration import calibrate
from .processing import read_preview
from .projects import validate_project
from .report_style import (
    ACCENTS, BLUE, ITALIC, LILAC, MUTED, PEACH, PLOT_STYLE, ROSE, SAGE, SERIF, WIDTH,
    SectionTitle, card, clean, decorate, insight_pair, make_decorator, metrics, paragraph,
    table, theme_accent,
)

Section = Literal["overview", "image", "calibration", "methods", "smart", "graphs", "stats",
                  "analysis", "discovery", "comparison", "data", "history", "limitations"]
METHODS = {"color": "Color-based extraction", "segment": "Segment Fill", "match": "Point Match",
           "contours": "Contour outlines", "points": "Contour centers", "manual": "Manual digitization",
           "linear": "Linear interpolation", "cubic": "Cubic spline", "polynomial": "Polynomial fit"}
GEOMETRY = {"Polyline length", "Secant slope", "Signed area (increasing X)"}


class ReportOptions(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    author: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=1600)
    sections: list[Section] = Field(min_length=1)
    pages: dict[str, list[str]] = Field(min_length=1)
    precision: int = Field(default=8, ge=1, le=17)
    full: bool = False
    units: dict[str, tuple[str, str]] = {}
    theme: Literal["editorial", "monochrome", "technical"] = "editorial"
    orientation: Literal["portrait", "landscape"] = "portrait"
    watermark: bool = False
    keyFindings: bool = False


def source_image(preview, grayscale=False):
    with Raster.fromarray(read_preview(preview)) as image:
        image.thumbnail((1800, 1800), Raster.Resampling.LANCZOS)
        if grayscale:
            image = image.convert("L")
        factor = min((WIDTH-24) / image.width, 410 / image.height)
        stream = BytesIO()
        image.save(stream, format="PNG")
        stream.seek(0)
        return Image(stream, width=image.width * factor, height=image.height * factor)


def method_text(curve):
    if curve.derived:
        d = curve.derived
        degree = f", degree {d.fit.degree}" if d.fit.method == "polynomial" else ""
        return (f"{METHODS.get(d.fit.method, d.fit.method)}{degree}, {d.fit.samples} samples "
                f"from {clean(d.source)} · order {d.options.order}, duplicate X {d.options.duplicates}")
    if curve.extraction:
        s = curve.extraction
        parts = [METHODS.get(s.method, s.method),
                 f"{s.color} ± {s.tolerance} RGB" if s.color else
                 f"{'light' if s.light else 'dark'} threshold {s.threshold}",
                 f"minimum {s.minimum} px²", f"denoise {s.noise}", f"grid {s.grid} px" if s.grid else "grid off"]
        if s.method not in ("match", "points"):
            parts.append(f"spacing {s.spacing} px")
        if s.method == "match":
            parts.append(f"similarity {s.similarity}")
        for label, value in [("region", s.roi), ("marker", s.reference), ("seed", s.seed)]:
            if value:
                parts.append(f"{label} {value}")
        return " · ".join(parts)
    return "Manual digitization" if curve.manual else "Method not recorded"


def axis_labels(system, units):
    if system.mode == "polar":
        return ["Radius" + (f" ({units[0]})" if units[0] else ""), f"Angle ({system.unit})"]
    return [name + (f" ({unit})" if unit else "") + (" · log" if scale == "log" else "")
            for name, scale, unit in zip(("X", "Y"), (system.sx, system.sy),
                                         [{"date": "UTC", "dms": "degrees"}.get(s, u)
                                          for s, u in zip((system.sx, system.sy), units)])]


def plot(system, series, units, theme="editorial"):
    polar = system.mode == "polar"
    labels = axis_labels(system, units)
    with rc_context(PLOT_STYLE):
        fig = Figure(figsize=(7.2, 4.3), layout="constrained")
        FigureCanvasAgg(fig)
        try:
            ax = fig.add_subplot(projection="polar" if polar else None)
            if polar:
                ax.set_theta_direction(-1 if system.clockwise else 1)
                ax.set_title(" · ".join(labels), pad=14)
                if system.unit == "rad":
                    ax.xaxis.set_major_formatter(FuncFormatter(lambda x, _: f"{x:.2f}"))
            else:
                ax.spines[["top", "right"]].set_visible(False)
                ax.set_xlabel(labels[0])
                ax.set_ylabel(labels[1])
                for axis, scale in [(ax.xaxis, system.sx), (ax.yaxis, system.sy)]:
                    if scale == "log":
                        (ax.set_xscale if axis == ax.xaxis else ax.set_yscale)("log")
                    if scale == "date":
                        locator = dates.AutoDateLocator(minticks=3, maxticks=6)
                        axis.set_major_locator(locator)
                        axis.set_major_formatter(dates.ConciseDateFormatter(locator))

            def xy(data):
                a, b = np.asarray(data, dtype=float).T
                if polar:
                    return (np.deg2rad(b) if system.unit == "deg" else b), a
                return a / 86400 if system.sx == "date" else a, b / 86400 if system.sy == "date" else b

            if theme == "monochrome":
                strokes = (("#E5E7EB", "#111315", "#111315"), ("#D1D5DB", "#374151", "#4B5563"), ("#F3F4F6", "#6B7280", "#6B7280"))
            elif theme == "technical":
                strokes = (("#E0F2FE", "#0369A1", "#0284C7"), ("#E2E8F0", "#0F172A", "#0F172A"), ("#CCFBF1", "#0F766E", "#0D9488"))
            else:
                strokes = (LILAC, ROSE, BLUE)
            for index, (curve, result, preview) in enumerate(series):
                tint, edge, stroke = strokes[index]
                marker = dict(marker={"circle": "o", "diamond": "D", "square": "s", "triangle":"^", "cross":"X", "plus":"P"}[curve.marker],
                              markersize=4.6, markeredgewidth=1, markeredgecolor=edge, markerfacecolor=tint)
                label = clean(curve.name)[:36]
                if curve.derived:
                    label += " · " + METHODS.get(curve.derived.fit.method, "derived")
                for i, segment in enumerate(np.split(np.asarray(result["values"]), curve.breaks)):
                    if not len(segment):
                        continue
                    line = "--" if curve.derived else "-" if curve.lines else "none"
                    ax.plot(*xy(segment), label=label if i == 0 else "_nolegend_", color=stroke,
                            linestyle=line, linewidth=1.45, zorder=3, **marker)
                if preview and preview["derived"]:
                    ax.plot(*xy(preview["derived"]), color=SAGE[2], linewidth=1.85, linestyle="--", zorder=4,
                            label=label + " · analysis preview")
                    # Keep the actual sample locations legible where a fit coincides with the trace.
                    ax.plot(*xy(result["values"]), linestyle="none", zorder=5, **marker)
            if polar:
                ax.set_rmin(0)
            ax.legend(loc="upper center", bbox_to_anchor=(.5, -.18), fontsize=9, frameon=False, handlelength=3)
            stream = BytesIO()
            fig.savefig(stream, format="png", dpi=160, metadata={"Software": None})
            stream.seek(0)
            return Image(stream, width=WIDTH-24, height=(WIDTH-24) * 4.3 / 7.2)
        finally:
            fig.clear()


def science_plot(result, *, screen_system=None):
    with rc_context(PLOT_STYLE):
        fig = Figure(figsize=(8, 5.2), layout="constrained")
        FigureCanvasAgg(fig)
        ax, lower = fig.subplots(2, sharex=True, height_ratios=[2, 1])
        ax.set_ylabel("Y")
        lower.set_xlabel("X")
        lower.axhline(0, color=MUTED, linewidth=.8)
        if "ranked" in result:
            x, y = np.asarray(result["points"]).T
            ax.scatter(x, y, color=MUTED, s=15, label="Original", zorder=5)
            lower.set_ylabel("Residual")
            colors = [SAGE[2], ROSE[2], BLUE[2], PEACH[2], LILAC[2], "#936342", "#326979"]
            if screen_system:
                colors = ["#13786d", "#a84267", "#345eae", "#b85e15", "#774baa", "#687a1c", "#326979"]
            for m, color in zip(result["ranked"], colors):
                ax.plot(*np.asarray(m["line"]).T, label=m["name"], color=color)
                lower.scatter(x, m["residuals"], color=color, s=12)
        else:
            lower.set_ylabel("Difference")
            for i, segment in enumerate(result["segments"]):
                x, u, v, d = np.asarray(segment).T
                ax.plot(x, u, color=LILAC[2], label=None if i else "Reference")
                ax.plot(x, v, "--", color=SAGE[2], label=None if i else "Comparison")
                ax.fill_between(x, u, v, color=ROSE[2], alpha=.24)
                lower.plot(x, d, color=BLUE[2])
            if result["intersections"]:
                ax.scatter(*np.asarray(result["intersections"]).T, color=ROSE[2],
                           label="Intersections", zorder=4)
        if screen_system:
            def label(name, unit):
                return f"{name} ({unit})" if unit else name
            ax.set_ylabel(label("Y", screen_system.yUnit), fontsize=12)
            lower.set_xlabel(label("X", screen_system.xUnit), fontsize=12)
            lower.set_ylabel(label(lower.get_ylabel(), screen_system.yUnit), fontsize=11)
            for panel in (ax, lower):
                panel.tick_params(labelsize=11)
                panel.grid(True, color="#e4e1ee", linewidth=.6)
                panel.set_axisbelow(True)
        ax.legend(loc="lower center", bbox_to_anchor=(.5, 1), ncol=4,
                  fontsize=11 if screen_system else 9, frameon=False)
        stream = BytesIO()
        fig.savefig(stream, format="png", dpi=140)
        fig.clear()
        return stream.getvalue()


def compute(curves, page, systems, precision):
    results = {}
    for curve in curves:
        if not curve.points:
            results[curve.id] = "Empty curve"
            continue
        try:
            base = Analysis(systems=systems, curves=[curve], precision=precision)
            original = analyze(base)
            preview = None
            if page.fit.method != "none" and curve.id == page.drawing.curves[page.drawing.active].id:
                options = {**page.fit.model_dump(), **page.options.model_dump(), "precision": precision}
                try:
                    preview = analyze(base.model_copy(update=options))
                except (ArithmeticError, ValueError) as error:
                    preview = {"warning": str(error), "derived": []}
            results[curve.id] = (curve, original, preview)
        except (ArithmeticError, ValueError, np.linalg.LinAlgError) as error:
            results[curve.id] = str(error)
    return results


def add_page(story, project, key, preview, meta, options):
    page = project.pages[key]
    selected = set(options.pages[key])
    curves = [c for c in page.drawing.curves if c.id in selected]
    if len(curves) != len(selected):
        raise ValueError("The curve selection is out of date.")
    systems = {s.id: s.model_copy(update={"width": meta["width"], "height": meta["height"]})
               for s in page.systems}
    sections = set(options.sections)
    results = compute(curves, page, systems, options.precision) if sections & {"graphs", "stats", "data", "analysis"} else {}
    def number(value):
        return format(value, f".{options.precision}g")

    def units(system):
        return tuple(clean(u)[:28] for u in options.units.get(system.id, (system.xUnit, system.yUnit)))

    section_number = 0
    accent = theme_accent("overview", options.theme)
    chunks: dict[str, list] = {}
    active_story = story

    class StoryProxy:
        def append(self, item):
            active_story.append(item)
        def extend(self, items):
            active_story.extend(items)

    story_out = story
    story = StoryProxy()

    def heading(key, label, reserve=120):
        nonlocal section_number, accent, active_story
        section_number += 1
        accent = theme_accent(key, options.theme)
        active_story = chunks.setdefault(key, [])
        active_story.extend([CondPageBreak(reserve), SectionTitle(section_number, label, accent, options.theme)])

    def text(message):
        story.append(paragraph(message))

    def rows(headers, data, widths):
        if data:
            story.append(table(headers, data, widths, accent, theme=options.theme))
        else:
            text("No curves selected on this page.")

    if "overview" in sections:
        heading("overview", "Project overview", 200)
        text(f"{project.name}  ·  {meta['format']}  ·  {meta['width']} × {meta['height']} pixels")
        story.append(metrics([("Coordinate systems", len(systems), LILAC),
                              ("Selected curves", len(curves), SAGE),
                              ("Stored points", sum(len(c.points) for c in curves), PEACH)], options.theme))
        rows(["Curve", "Coordinate system", "Points"], [
            (c.name, systems[c.system].name if c.system in systems else "Unavailable", len(c.points))
            for c in curves], [200, 205, 85])
    if "image" in sections:
        graphic = source_image(preview, grayscale=(options.theme == "monochrome"))
        heading("image", "Original image", graphic.drawHeight + 68)
        story.append(card(graphic))
    if "calibration" in sections:
        heading("calibration", "Calibration details", 160)
        for s in systems.values():
            story.append(CondPageBreak(95))
            try:
                calibrate(s)
                status = "Calibrated"
            except (ValueError, ArithmeticError, np.linalg.LinAlgError) as error:
                status = "Incomplete · " + str(error)
            details = (f"{s.unit}, {'clockwise' if s.clockwise else 'counterclockwise'}" if s.mode == "polar"
                       else f"X {s.sx}, Y {s.sy}")
            story.append(paragraph(f"{s.name} · {s.mode} · {details} · {status}", 9, True, accent[1]))
            if s.points:
                labels = axis_labels(s, units(s))
                if s.mode == "bar":
                    labels = ["Bar length", "—"]
                def reference(v):
                    try:
                        return number(float(v))
                    except ValueError:
                        return v
                rows(["Ref", "Pixel X", "Pixel Y", *labels], [
                    (p.slot + 1, number(p.x), number(p.y), reference(p.a), reference(p.b)) for p in s.points],
                    [36, 85, 85, 142, 142])
    if "methods" in sections:
        heading("methods", "Extraction methods and parameters")
        rows(["Curve", "Recorded source"], [(c.name, method_text(c)) for c in curves], [125, 365])
    if "smart" in sections:
        heading("smart", "Smart recommendations", 220)
        report = page.recommendation
        if not report:
            text("No recommendation is available for this image region.")
        else:
            text("Heuristic suitability scores (0–100). They do not measure extraction accuracy or statistical confidence.")
            text(f"Region: {report.roi or 'full image'} · Selected method: {METHODS.get(report.applied, 'not recorded')}")
            if report.manual:
                text("Manual review recommended. " + report.manual)
            cards = [(METHODS[r.method], r.score, r.reason, color)
                     for r, color in zip(report.ranked, (SAGE, LILAC, BLUE, ROSE))]
            for start in (0, 2):
                story.append(insight_pair(cards[start:start+2]))
    if "graphs" in sections:
        has_plot = any(isinstance(value, tuple) for value in results.values())
        heading("graphs", "Reconstructed graphs", 378 if has_plot else 95)
        if not curves:
            text("No curves selected.")
        for system in systems.values():
            group = [results[c.id] for c in curves if c.system == system.id and isinstance(results[c.id], tuple)]
            for i in range(0, len(group), 3):
                try:
                    graphic = plot(system, group[i:i+3], units(system), options.theme)
                    story.append(KeepTogether([paragraph(system.name, 10, True, accent[1]), card(graphic)]))
                except (ArithmeticError, ValueError, RuntimeError):
                    text(f"{system.name} · Graph unavailable for this axis range.")
        for curve in curves:
            if isinstance(results[curve.id], str):
                text(f"{curve.name} · {results[curve.id]}")
    for key_name, label in [("stats", "Descriptive statistics"), ("analysis", "Mathematical analysis")]:
        if key_name not in sections:
            continue
        heading(key_name, label, 180)
        if key_name == "stats":
            text("Population standard deviation. Dates use UTC seconds, DMS uses decimal degrees.")
        else:
            text("Length follows the stored path. Area uses trapezoids in increasing X order. Slope is the endpoint secant.")
        if not curves:
            text("No curves selected.")
        for curve in curves:
            item = results[curve.id]
            if isinstance(item, str):
                text(f"{curve.name} · {item}")
                continue
            _, original, fit = item
            story.append(CondPageBreak(262 if key_name == "stats" else 136))
            story.append(paragraph(curve.name + (" · derived curve" if curve.derived else ""), 10, True, accent[1], True))
            if key_name == "analysis":
                if curve.derived:
                    text(method_text(curve))
                if fit:
                    degree = f" · degree {page.fit.degree}" if page.fit.method == "polynomial" else ""
                    text(f"Explorer preview · {METHODS[page.fit.method]}{degree} · {page.fit.samples} samples · "
                         f"order {page.options.order} · duplicates {page.options.duplicates}")
                    if fit.get("warning"):
                        text(fit["warning"])
            derived = fit.get("derivedStats", {}) if fit else {}
            measures = [k for k in dict.fromkeys([*original["stats"], *derived])
                        if (k in GEOMETRY) == (key_name == "analysis")]
            if key_name == "stats" and not derived and "Y mean" in measures:
                highlights = ("Y min", "Y mean", "Y max")
                story.append(metrics([(k, original["stats"][k], tint)
                                      for k, tint in zip(highlights, (BLUE, LILAC, ROSE))], options.theme))
                measures = [k for k in measures if k not in highlights]
            if measures and key_name == "analysis" and not derived:
                story.append(metrics([(k, original["stats"][k], tint)
                                      for k, tint in zip(measures, (SAGE, PEACH, BLUE))], options.theme))
            elif measures:
                rows(["Measure", "Stored points"] + (["Preview"] if derived else []),
                     [[k, original["stats"].get(k, "—")] + ([derived.get(k, "—")] if derived else [])
                      for k in measures], [210, 140, 140] if derived else [250, 240])
            else:
                text("No applicable geometry for this series.")
    for kind, title in [("discovery", "Mathematical Model Discovery"),
                        ("comparison", "Comparative Curve Analysis")]:
        if kind not in sections:
            continue
        heading(kind, title)
        study = getattr(page, kind)
        if not study or not set(study.ids) <= selected:
            text("Run this analysis in Data Explorer and include all its source curves.")
            continue
        sources = [next(c for c in curves if c.id == cid) for cid in study.ids]
        result = study.result
        system = systems[sources[0].system]
        text(" / ".join(c.name for c in sources) + " · " + system.name)
        x_unit, y_unit = units(system)
        if x_unit or y_unit:
            text(f"X ({x_unit or 'unspecified'}) · Y ({y_unit or 'unspecified'})")
        def measures(values):
            def display(key, value):
                if value is None:
                    return "—"
                if key == "R²" and number(value) == "1":
                    if value < 1:
                        return str(value)
                    if values.get("RMSE"):
                        return "~1"
                return number(value)
            return "   ".join(f"{k} {display(k, v)}" for k, v in values.items())
        if kind == "discovery":
            text("Recommended model · " + (result["recommendation"] or "None"))
            for index, model in enumerate(result["ranked"], 1):
                text(f"{index}. {model['name']} · {model['equation']}")
                if wave := model.get("sinusoidal"):
                    xu, yu = x_unit or "X unit", y_unit or "Y units"
                    text(f"Amplitude {number(wave['amplitude'])} {yu} · Vertical offset {number(wave['offset'])} {yu}")
                    text(f"Angular frequency {number(wave['angular_frequency'])} rad/{xu} · "
                         f"Phase {number(wave['phase'])} rad · Phase shift {number(wave['phase_shift'])} {xu}")
                    text(f"Period {number(wave['period'])} {xu} · Frequency {number(wave['frequency'])} cycles/{xu}")
                text(measures(model["metrics"]))
                if model.get("residual_note"):
                    text(model["residual_note"])
                for warning in model.get("warnings", []):
                    text("Caution: " + warning)
            for name, reason in result["unavailable"].items():
                text(f"{name}: {reason}")
        else:
            text("Reference first, comparison second. Shared X intervals · " +
                 ", ".join(f"[{number(a)}, {number(b)}]" for a, b in result["ranges"]))
            text(measures(result["metrics"]))
            text(f"{len(result['intersections'])} isolated intersections and "
                 f"{len(result['overlaps'])} coincident intervals.")
        text(result["note"])
        if kind == "discovery" and not result["ranked"]:
            continue
        graphic = Image(BytesIO(science_plot(result)), width=WIDTH-24, height=(WIDTH-24)*.65)
        story.append(card(graphic))

    if "data" in sections:
        heading("data", "Extracted data", 322 if curves and not options.full else 165)
        if not curves:
            text("No curves selected.")
        for curve in curves:
            item = results[curve.id]
            calibrated = isinstance(item, tuple)
            story.append(CondPageBreak(114 if options.full else 96 + 18*min(10, len(curve.points))))
            system = systems.get(curve.system)
            count = len(curve.points)
            mode = "derived" if curve.derived else "stored"
            summary = " · First and last five points" if not options.full and count > 10 else ""
            story.append(paragraph(f"{curve.name} · {count} {mode} points{summary}", 9, True, accent[1], True))
            if not calibrated:
                text(item)
            if not count:
                continue
            labels = axis_labels(system, units(system)) if calibrated else []
            if calibrated and system.mode != "polar":
                for axis, scale in enumerate((system.sx, system.sy)):
                    if scale == "date":
                        labels[axis] += " seconds"
            indices = list(range(count))
            if not options.full and count > 10:
                indices = indices[:5] + indices[-5:]
            data = []
            for i in indices:
                values = item[1]["values"][i] if calibrated else []
                data.append([i+1, *map(number, curve.points[i]), *map(number, values)])
            for start in range(0, len(data), 300):
                story.append(table(["Point", "Pixel X", "Pixel Y", *labels], data[start:start+300],
                                   [52, 104, 104, 115, 115] if calibrated else [80, 205, 205],
                                   accent, curve.name if options.full and count > 25 else None, compact=True,
                                   theme=options.theme))
    if "history" in sections:
        heading("history", "Processing history", 140)
        text("Up to 50 recorded operations per surviving curve, in order. Earlier sessions may have no records.")
        rows(["Curve", "Recorded operation"], [(c.name, op) for c in curves for op in
             (c.operations or ["No recorded operations"])], [150, 340])
    if "limitations" in sections:
        heading("limitations", "Limitations", 90)
        text("Calibration and point placement affect all reconstructed values. Display precision is not a measurement uncertainty.")
        if any(not c.derived and not c.manual and not c.extraction for c in curves):
            text("Some extraction origins are unknown. Current filter settings cannot establish how earlier points were acquired.")
        if any(c.derived for c in curves) or page.fit.method != "none":
            text("Interpolations and fits are model outputs. They are not independent measurements.")
        if any(c.breaks for c in curves):
            text("Disconnected paths are kept separate. Gaps do not contribute to length.")

    # Emit sections in the exact order chosen by the user and renumber cleanly.
    ordered_num = 0
    seen_keys = set()
    for sec_key in options.sections:
        if sec_key in seen_keys or sec_key not in chunks:
            continue
        seen_keys.add(sec_key)
        ordered_num += 1
        for flowable in chunks[sec_key]:
            if isinstance(flowable, SectionTitle):
                flowable.number = ordered_num
            story_out.append(flowable)


def generate_pdf(raw, options):
    if not options.title.strip():
        raise ValueError("Enter a report title.")
    is_mono = options.theme == "monochrome"
    is_tech = options.theme == "technical"
    author_color = "#3A3F45" if is_mono else "#0284C7" if is_tech else SAGE[1]
    title_color = "#111315" if is_mono else "#0F172A" if is_tech else "#37364B"
    title_face = "GraphiaBold" if is_tech else SERIF
    title_align = 1 if is_mono else 0
    story = [paragraph(options.title, 24 if is_tech else 25, bold=is_tech, color=title_color, face=title_face, align=title_align)]
    if options.author.strip():
        story.append(paragraph(options.author, 11, color=author_color, face=ITALIC, align=title_align))
    if options.description.strip():
        story.append(paragraph(options.description, 10, color=MUTED, align=title_align))
    included = set()

    def render(project, key, preview, meta):
        if key not in options.pages:
            return
        if not included and options.keyFindings:
            page_obj = project.pages[key]
            sel_ids = set(options.pages[key])
            sel_curves = [c for c in page_obj.drawing.curves if c.id in sel_ids]
            total_pts = sum(len(c.points) for c in sel_curves)
            calibrated = any(len(s.points) >= 2 for s in page_obj.systems)
            densest = max(sel_curves, key=lambda c: len(c.points), default=None)
            findings = [
                f"{len(sel_curves)} curve(s) digitized totaling {total_pts} points"
                + (f" — densest series: {densest.name} ({len(densest.points)} pts)." if densest else "."),
                "Coordinate axes are calibrated for physical data units." if calibrated else "Coordinate axes are not yet calibrated (pixel values shown).",
                f"Compiled across {len(options.sections)} sections at {options.precision} significant digits.",
            ]
            story.append(paragraph("Key Findings", 10.5, True, author_color, True))
            for line in findings:
                story.append(paragraph("•  " + line, 9, color=MUTED, after=3))
        if included:
            story.append(PageBreak())
        included.add(key)
        add_page(story, project, key, preview, meta, options)

    validate_project(raw, on_page=render)
    if included != set(options.pages):
        raise ValueError("The selected source page is unavailable.")
    page_decorator = make_decorator(options.theme, watermark=options.watermark)
    size = landscape(A4) if options.orientation == "landscape" else A4
    with BytesIO() as output:
        document = SimpleDocTemplate(output, pagesize=size, leftMargin=46, rightMargin=46,
                                     topMargin=69, bottomMargin=52, pageCompression=1)
        document.build(story, onFirstPage=page_decorator, onLaterPages=page_decorator)
        return output.getvalue()
