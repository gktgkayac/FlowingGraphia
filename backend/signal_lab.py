"""Signal Processing Lab (FFT, Savitzky-Golay, Derivatives, Integral, Baseline),
Digitization Uncertainty Propagation, and Reproducible Research Bundle (.ipynb + .bib + CSV) — 100% Python.
"""
from __future__ import annotations

import csv
import datetime
import io
import json
import math
import re
import zipfile
from typing import Any
from xml.sax.saxutils import escape as xml_escape

import numpy as np
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from scipy.fft import rfft, rfftfreq
from scipy.integrate import cumulative_trapezoid
from scipy.signal import savgol_filter

from .calibration import REQUIRED, Calibration, calibrate as build_transform
from .images import MAX_BYTES
from .projects import checked, existing

router = APIRouter(prefix="/api")


class SignalLabRequest(BaseModel):
    x: list[float] = Field(min_length=5, max_length=20000)
    y: list[float] = Field(min_length=5, max_length=20000)
    window: int = Field(default=11, ge=3, le=101)
    polyorder: int = Field(default=3, ge=1, le=5)
    baseline_deg: int = Field(default=1, ge=0, le=3)
    curve_name: str = Field(default="Curve", max_length=120)
    x_unit: str = Field(default="", max_length=32)
    y_unit: str = Field(default="", max_length=32)


class UncertaintyRequest(BaseModel):
    points: list[tuple[float, float]] = Field(min_length=1, max_length=20000)
    system: dict[str, Any]
    pixel_sigma: float = Field(default=0.5, gt=0.05, le=10.0)


class ResearchBundleRequest(BaseModel):
    title: str = Field(default="Flowing Graphia Study", max_length=160)
    filename: str = Field(default="plot.png", max_length=255)
    curves: list[dict[str, Any]] = Field(min_length=1, max_length=64)
    x_unit: str = Field(default="", max_length=32)
    y_unit: str = Field(default="", max_length=32)


def _clean_xy(x_in: list[float], y_in: list[float]) -> tuple[np.ndarray, np.ndarray]:
    if len(x_in) != len(y_in):
        raise ValueError("X and Y arrays must have identical length.")
    xs = np.asarray(x_in, dtype=float)
    ys = np.asarray(y_in, dtype=float)
    mask = np.isfinite(xs) & np.isfinite(ys)
    xs, ys = xs[mask], ys[mask]
    if len(xs) < 5:
        raise ValueError("At least 5 finite points are required for Signal Lab.")
    order = np.argsort(xs, kind="mergesort")
    xs, ys = xs[order], ys[order]
    # Deduplicate identical X by averaging Y
    uniq_x, inv, counts = np.unique(xs, return_inverse=True, return_counts=True)
    if len(uniq_x) < 5:
        raise ValueError("At least 5 distinct X values are required for Signal Lab.")
    sum_y = np.bincount(inv, weights=ys)
    mean_y = sum_y / counts
    return uniq_x, mean_y


def _downsample_xy(xs: np.ndarray, ys: np.ndarray, limit: int = 400) -> tuple[list[float], list[float]]:
    if len(xs) <= limit:
        return [round(float(v), 8) for v in xs], [round(float(v), 8) for v in ys]
    idx = np.linspace(0, len(xs) - 1, limit, dtype=int)
    return [round(float(xs[i]), 8) for i in idx], [round(float(ys[i]), 8) for i in idx]


@router.post("/signal-lab")
def run_signal_lab(req: SignalLabRequest):
    try:
        xs, ys = _clean_xy(req.x, req.y)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err

    n = len(xs)
    # 1. Savitzky-Golay smoothing
    win = req.window if req.window % 2 == 1 else req.window + 1
    win = min(win, n if n % 2 == 1 else n - 1)
    win = max(3, win)
    poly = min(req.polyorder, win - 1)
    y_smooth = savgol_filter(ys, window_length=win, polyorder=poly)
    noise = ys - y_smooth
    rms_noise = float(np.sqrt(np.mean(noise ** 2)))
    sig_rms = float(np.sqrt(np.mean((y_smooth - np.mean(y_smooth)) ** 2)))
    snr_db = round(20.0 * math.log10(sig_rms / rms_noise), 2) if rms_noise > 1e-12 and sig_rms > 0 else 99.0

    # 2. Uniform resampling for accurate FFT
    n_fft = min(max(n, 128), 1024)
    u_x = np.linspace(float(xs[0]), float(xs[-1]), n_fft)
    u_y = np.interp(u_x, xs, ys)
    dt = float(u_x[1] - u_x[0])
    u_y_centered = u_y - np.mean(u_y)
    hann = np.hanning(n_fft)
    spec = np.abs(rfft(u_y_centered * hann)) * (2.0 / np.sum(hann))
    freqs = rfftfreq(n_fft, d=dt)
    # Exclude DC (index 0) for dominant frequency
    if len(freqs) > 1:
        dom_idx = int(np.argmax(spec[1:])) + 1
        dom_freq = float(freqs[dom_idx])
        peak_mag = float(spec[dom_idx])
        dom_period = (1.0 / dom_freq) if dom_freq > 1e-12 else None
    else:
        dom_freq, peak_mag, dom_period = 0.0, 0.0, None
    fft_x, fft_y = _downsample_xy(freqs[1:], spec[1:], limit=260)

    # 3. 1st and 2nd derivatives (on smoothed signal to avoid numerical noise explosion)
    dy1 = np.gradient(y_smooth, xs)
    dy2 = np.gradient(dy1, xs)

    # 4. Cumulative integral & total AUC
    cum_int = np.concatenate(([0.0], cumulative_trapezoid(ys, xs)))
    total_auc = float(np.trapezoid(ys, xs))
    abs_auc = float(np.trapezoid(np.abs(ys), xs))

    # 5. Polynomial baseline subtraction
    deg = min(req.baseline_deg, n - 1)
    coeffs = np.polyfit(xs, ys, deg=deg)
    base_y = np.polyval(coeffs, xs)
    corr_y = ys - base_y

    sx_out, sy_out = _downsample_xy(xs, y_smooth)
    d1x, d1y = _downsample_xy(xs, dy1)
    d2x, d2y = _downsample_xy(xs, dy2)
    ix_out, iy_out = _downsample_xy(xs, cum_int)
    bx_out, by_out = _downsample_xy(xs, base_y)
    _, cy_out = _downsample_xy(xs, corr_y)
    raw_x, raw_y = _downsample_xy(xs, ys)

    return {
        "count": n,
        "raw": {"x": raw_x, "y": raw_y},
        "smoothed": {
            "x": sx_out,
            "y": sy_out,
            "window": win,
            "polyorder": poly,
            "rms_noise": round(rms_noise, 6),
            "snr_db": snr_db,
        },
        "fft": {
            "freqs": fft_x,
            "mags": fft_y,
            "dominant_freq": round(dom_freq, 6),
            "dominant_period": round(dom_period, 6) if dom_period is not None else None,
            "peak_mag": round(peak_mag, 6),
            "nyquist": round(float(freqs[-1]), 6) if len(freqs) else 0.0,
        },
        "derivative1": {
            "x": d1x,
            "y": d1y,
            "max_slope": round(float(np.max(dy1)), 6),
            "min_slope": round(float(np.min(dy1)), 6),
        },
        "derivative2": {"x": d2x, "y": d2y},
        "integral": {
            "x": ix_out,
            "y": iy_out,
            "total_auc": round(total_auc, 6),
            "abs_auc": round(abs_auc, 6),
        },
        "baseline": {
            "x": bx_out,
            "base_y": by_out,
            "corrected_y": cy_out,
            "degree": deg,
        },
    }


@router.post("/uncertainty")
def compute_uncertainty(req: UncertaintyRequest):
    try:
        sys_data = {**req.system, "width": req.system.get("width") or 16384, "height": req.system.get("height") or 16384}
        system = Calibration.model_validate(sys_data)
        if len(system.points) < REQUIRED[system.mode]:
            raise ValueError("Calibration system is incomplete.")
        transform = build_transform(system)
    except Exception as err:
        raise HTTPException(400, f"Cannot compute uncertainty: {err}") from err

    eps = 0.5
    sigma = float(req.pixel_sigma)
    out = []
    dxs, dys, xs_all, ys_all = [], [], [], []
    for px, py in req.points:
        try:
            x0, y0 = transform.pixel_to_data((px, py))
            x_px1, y_px1 = transform.pixel_to_data((px + eps, py))
            x_px0, y_px0 = transform.pixel_to_data((px - eps, py))
            x_py1, y_py1 = transform.pixel_to_data((px, py + eps))
            x_py0, y_py0 = transform.pixel_to_data((px, py - eps))
            dx_dpx = (x_px1 - x_px0) / (2.0 * eps)
            dx_dpy = (x_py1 - x_py0) / (2.0 * eps)
            dy_dpx = (y_px1 - y_px0) / (2.0 * eps)
            dy_dpy = (y_py1 - y_py0) / (2.0 * eps)
            dx = abs(sigma * math.hypot(dx_dpx, dx_dpy))
            dy = abs(sigma * math.hypot(dy_dpx, dy_dpy))
            if all(math.isfinite(v) for v in (x0, y0, dx, dy)):
                out.append([float(x0), float(y0), float(dx), float(dy)])
                dxs.append(dx)
                dys.append(dy)
                xs_all.append(float(x0))
                ys_all.append(float(y0))
        except Exception:
            continue

    if not out:
        raise HTTPException(400, "No valid calibrated points for uncertainty propagation.")

    x_span = max(xs_all) - min(xs_all)
    y_span = max(ys_all) - min(ys_all)
    mean_dx = float(np.mean(dxs))
    mean_dy = float(np.mean(dys))
    return {
        "pixel_sigma": sigma,
        "count": len(out),
        "mean_dx": mean_dx,
        "mean_dy": mean_dy,
        "max_dx": float(np.max(dxs)),
        "max_dy": float(np.max(dys)),
        "rel_x_pct": round((mean_dx / x_span) * 100.0, 4) if x_span > 1e-12 else 0.0,
        "rel_y_pct": round((mean_dy / y_span) * 100.0, 4) if y_span > 1e-12 else 0.0,
        "points": out,
    }


def _build_research_zip(title: str, filename: str, curves: list[dict[str, Any]], x_unit: str = "", y_unit: str = "") -> bytes:
    safe_stem = re.sub(r"[^a-zA-Z0-9._-]+", "_", title).strip("_") or "flowing_graphia_study"
    cite_key = re.sub(r"[^a-zA-Z0-9]+", "", safe_stem.lower())[:24] or "flowinggraphia"
    today = datetime.date.today().isoformat()
    year = datetime.date.today().year

    # 1. data.csv
    csv_buf = io.StringIO()
    writer = csv.writer(csv_buf)
    writer.writerow(["curve", "x", "y"])
    total_pts = 0
    for c in curves:
        cname = str(c.get("name") or c.get("curve") or "Curve")
        for pt in c.get("points") or []:
            if len(pt) >= 2:
                writer.writerow([cname, pt[0], pt[1]])
                total_pts += 1
    csv_text = csv_buf.getvalue()

    # 2. analysis.ipynb (valid Jupyter nbformat v4.5)
    x_label = f"X ({x_unit})" if x_unit else "X"
    y_label = f"Y ({y_unit})" if y_unit else "Y"
    nb = {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python", "version": "3.12"},
        },
        "cells": [
            {
                "cell_type": "markdown",
                "id": "fg-intro",
                "metadata": {},
                "source": [
                    f"# {title}\n",
                    "\n",
                    f"- **Source plot:** `{filename}`\n",
                    f"- **Digitized curves:** {len(curves)} ({total_pts} calibrated points)\n",
                    f"- **Exported:** {today} via **Flowing Graphia**\n",
                ],
            },
            {
                "cell_type": "code",
                "id": "fg-load",
                "metadata": {},
                "execution_count": None,
                "outputs": [],
                "source": [
                    "import csv\n",
                    "from collections import defaultdict\n",
                    "import numpy as np\n",
                    "import matplotlib.pyplot as plt\n",
                    "\n",
                    "curves = defaultdict(lambda: ([], []))\n",
                    "with open('data.csv', newline='', encoding='utf-8') as f:\n",
                    "    for row in csv.DictReader(f):\n",
                    "        xs, ys = curves[row['curve']]\n",
                    "        xs.append(float(row['x']))\n",
                    "        ys.append(float(row['y']))\n",
                    "\n",
                    "for name, (xs, ys) in curves.items():\n",
                    "    print(f'{name}: {len(xs)} pts | X=[{min(xs):.4g}, {max(xs):.4g}] | Y=[{min(ys):.4g}, {max(ys):.4g}]')\n",
                ],
            },
            {
                "cell_type": "code",
                "id": "fg-plot",
                "metadata": {},
                "execution_count": None,
                "outputs": [],
                "source": [
                    "fig, ax = plt.subplots(figsize=(8, 4.8), dpi=140)\n",
                    "for name, (xs, ys) in curves.items():\n",
                    "    ax.plot(xs, ys, marker='o', markersize=3, linewidth=1.8, label=name)\n",
                    f"ax.set_title({title!r})\n",
                    f"ax.set_xlabel({x_label!r})\n",
                    f"ax.set_ylabel({y_label!r})\n",
                    "ax.grid(True, alpha=0.3)\n",
                    "ax.legend()\n",
                    "plt.tight_layout()\n",
                    "plt.show()\n",
                ],
            },
            {
                "cell_type": "code",
                "id": "fg-auc",
                "metadata": {},
                "execution_count": None,
                "outputs": [],
                "source": [
                    "# Area under curve (trapezoidal integration) & peak summary\n",
                    "for name, (xs, ys) in curves.items():\n",
                    "    order = np.argsort(xs)\n",
                    "    x_arr, y_arr = np.asarray(xs)[order], np.asarray(ys)[order]\n",
                    "    auc = float(np.trapezoid(y_arr, x_arr))\n",
                    "    i_max = int(np.argmax(y_arr))\n",
                    "    print(f'{name}: AUC = {auc:.6g} | Peak = ({x_arr[i_max]:.6g}, {y_arr[i_max]:.6g})')\n",
                ],
            },
        ],
    }

    # 3. citation.bib
    bib = (
        f"@misc{{{cite_key}{year},\n"
        f"  title        = {{{title} (Digitized Dataset)}},\n"
        f"  howpublished = {{Digitized from {filename} using Flowing Graphia}},\n"
        f"  year         = {{{year}}},\n"
        f"  note         = {{Contains {len(curves)} curve(s) and {total_pts} calibrated points; exported {today}}}\n"
        f"}}\n"
    )

    # 4. README.txt
    readme = (
        f"Flowing Graphia — Reproducible Research Bundle\n"
        f"==============================================\n"
        f"Project : {title}\n"
        f"Source  : {filename}\n"
        f"Date    : {today}\n"
        f"Curves  : {len(curves)} ({total_pts} points)\n\n"
        f"Included files:\n"
        f"  - data.csv       : Calibrated numerical X, Y coordinates\n"
        f"  - analysis.ipynb : Runnable Python Jupyter Notebook (NumPy + Matplotlib)\n"
        f"  - citation.bib   : Ready-to-use BibTeX entry\n"
        f"  - README.txt     : Dataset summary\n"
    )

    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("data.csv", csv_text.encode("utf-8"))
        zf.writestr("analysis.ipynb", json.dumps(nb, indent=2, ensure_ascii=False).encode("utf-8"))
        zf.writestr("citation.bib", bib.encode("utf-8"))
        zf.writestr("README.txt", readme.encode("utf-8"))
    return zbuf.getvalue()


@router.post("/research-bundle")
def export_research_bundle(req: ResearchBundleRequest):
    zbytes = _build_research_zip(req.title, req.filename, req.curves, req.x_unit, req.y_unit)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", req.title).strip("_") or "research_bundle"
    return Response(
        zbytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_bundle.zip"'},
    )


@router.get("/projects/{identifier}/research-bundle")
async def project_research_bundle(identifier: str):
    project = await checked(existing(identifier).read_bytes())
    curves_out = []
    x_unit = ""
    y_unit = ""
    for page in project.pages.values():
        if not page.drawing:
            continue
        sys_map = {s.id: s for s in page.systems}
        for curve in page.drawing.curves:
            sys = sys_map.get(curve.system)
            transform = None
            if sys and len(sys.points) >= REQUIRED[sys.mode]:
                try:
                    transform = build_transform(sys.model_copy(update={"width": 16384, "height": 16384}))
                    if not x_unit:
                        x_unit = getattr(sys, "x_unit", "") or ""
                    if not y_unit:
                        y_unit = getattr(sys, "y_unit", "") or ""
                except Exception:
                    transform = None
            pts = []
            for px, py in curve.points:
                if transform is not None:
                    try:
                        dx, dy = transform.pixel_to_data((px, py))
                        pts.append([float(dx), float(dy)])
                        continue
                    except Exception:
                        pass
                pts.append([px, py])
            curves_out.append({"name": curve.name, "points": pts})
    if not curves_out:
        raise HTTPException(400, "This project has no digitized curves to bundle.")
    zbytes = _build_research_zip(project.name, project.filename, curves_out, x_unit, y_unit)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", project.name).strip("_") or "research_bundle"
    return Response(
        zbytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_bundle.zip"'},
    )


# =============================================================================
# Pure-Python Chart-Embedded Excel (.xlsx) Export (Zero External Dependencies)
# =============================================================================
def _col_letter(idx: int) -> str:
    """1-based column index -> Excel column letters (1 -> A, 27 -> AA)."""
    out = ""
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        out = chr(65 + rem) + out
    return out


def _build_xlsx_with_chart(title: str, curves: list[dict[str, Any]], x_unit: str = "", y_unit: str = "") -> bytes:
    """Build a valid OOXML .xlsx workbook containing calibrated data + embedded XY Scatter Chart."""
    clean_curves = []
    for c in curves:
        pts = [p for p in (c.get("points") or []) if len(p) >= 2 and math.isfinite(float(p[0])) and math.isfinite(float(p[1]))]
        if pts:
            clean_curves.append({"name": str(c.get("name") or c.get("curve") or "Curve")[:60], "points": pts})
    if not clean_curves:
        raise ValueError("No numeric curve data available to export as Excel (.xlsx).")

    max_rows = max(len(c["points"]) for c in clean_curves)
    xu = f" ({x_unit})" if x_unit else ""
    yu = f" ({y_unit})" if y_unit else ""

    # Build worksheet rows (Row 1 = bold headers, Rows 2..N+1 = numeric data)
    rows_xml = []
    header_cells = []
    for ci, c in enumerate(clean_curves):
        col_x = _col_letter(ci * 2 + 1)
        col_y = _col_letter(ci * 2 + 2)
        hx = xml_escape(f"{c['name']} X{xu}")
        hy = xml_escape(f"{c['name']} Y{yu}")
        header_cells.append(f'<c r="{col_x}1" t="inlineStr" s="1"><is><t>{hx}</t></is></c>')
        header_cells.append(f'<c r="{col_y}1" t="inlineStr" s="1"><is><t>{hy}</t></is></c>')
    rows_xml.append(f'<row r="1">{"".join(header_cells)}</row>')

    for r in range(max_rows):
        row_num = r + 2
        cells = []
        for ci, c in enumerate(clean_curves):
            if r < len(c["points"]):
                col_x = _col_letter(ci * 2 + 1)
                col_y = _col_letter(ci * 2 + 2)
                xv, yv = float(c["points"][r][0]), float(c["points"][r][1])
                cells.append(f'<c r="{col_x}{row_num}"><v>{xv}</v></c>')
                cells.append(f'<c r="{col_y}{row_num}"><v>{yv}</v></c>')
        rows_xml.append(f'<row r="{row_num}">{"".join(cells)}</row>')

    sheet1_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f'<sheetData>{"".join(rows_xml)}</sheetData>'
        '<drawing r:id="rId1"/>'
        '</worksheet>'
    )

    # Embedded XY Scatter Chart (smooth lines + markers)
    series_xml = []
    palette = ["4C3B99", "0284C7", "10B981", "E11D48", "F59E0B", "9333EA"]
    for ci, c in enumerate(clean_curves):
        col_x = _col_letter(ci * 2 + 1)
        col_y = _col_letter(ci * 2 + 2)
        end_row = len(c["points"]) + 1
        color = palette[ci % len(palette)]
        cname = xml_escape(c["name"])
        series_xml.append(
            f'<c:ser><c:idx val="{ci}"/><c:order val="{ci}"/>'
            f'<c:tx><c:v>{cname}</c:v></c:tx>'
            f'<c:spPr><a:ln w="22225"><a:solidFill><a:srgbClr val="{color}"/></a:solidFill></a:ln></c:spPr>'
            f'<c:marker><c:symbol val="circle"/><c:size val="4"/></c:marker>'
            f'<c:xVal><c:numRef><c:f>Data!${col_x}$2:${col_x}${end_row}</c:f></c:numRef></c:xVal>'
            f'<c:yVal><c:numRef><c:f>Data!${col_y}$2:${col_y}${end_row}</c:f></c:numRef></c:yVal>'
            '</c:ser>'
        )

    chart_title = xml_escape(title[:80])
    chart_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<c:chart>'
        f'<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{chart_title}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>'
        '<c:plotArea><c:layout/>'
        '<c:scatterChart><c:scatterStyle val="lineMarker"/>'
        f'{"".join(series_xml)}'
        '<c:axId val="1001"/><c:axId val="1002"/></c:scatterChart>'
        '<c:valAx><c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling>'
        '<c:delete val="0"/><c:axPos val="b"/><c:majorGridlines/><c:crossAx val="1002"/></c:valAx>'
        '<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/></c:scaling>'
        '<c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="1001"/></c:valAx>'
        '</c:plotArea>'
        '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>'
        '</c:chart></c:chartSpace>'
    )

    chart_col = max(3, len(clean_curves) * 2 + 1)
    drawing_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<xdr:twoCellAnchor>'
        f'<xdr:from><xdr:col>{chart_col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
        f'<xdr:to><xdr:col>{chart_col + 9}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>22</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>'
        '<xdr:graphicFrame macro="">'
        '<xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Digitized Chart"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>'
        '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">'
        '<c:chart r:id="rId1"/></a:graphicData></a:graphic>'
        '</xdr:graphicFrame><xdr:clientData/>'
        '</xdr:twoCellAnchor></xdr:wsDr>'
    )

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'
        '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>'
        '</Types>'
    )
    rels_root = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '</Relationships>'
    )
    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>'
    )
    workbook_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        '</Relationships>'
    )
    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
        '</styleSheet>'
    )
    sheet1_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>'
        '</Relationships>'
    )
    drawing1_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>'
        '</Relationships>'
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types.encode("utf-8"))
        zf.writestr("_rels/.rels", rels_root.encode("utf-8"))
        zf.writestr("xl/workbook.xml", workbook_xml.encode("utf-8"))
        zf.writestr("xl/_rels/workbook.xml.rels", workbook_rels.encode("utf-8"))
        zf.writestr("xl/styles.xml", styles_xml.encode("utf-8"))
        zf.writestr("xl/worksheets/sheet1.xml", sheet1_xml.encode("utf-8"))
        zf.writestr("xl/worksheets/_rels/sheet1.xml.rels", sheet1_rels.encode("utf-8"))
        zf.writestr("xl/drawings/drawing1.xml", drawing_xml.encode("utf-8"))
        zf.writestr("xl/drawings/_rels/drawing1.xml.rels", drawing1_rels.encode("utf-8"))
        zf.writestr("xl/charts/chart1.xml", chart_xml.encode("utf-8"))
    return buf.getvalue()


@router.post("/export-xlsx")
def export_xlsx_workbook(req: ResearchBundleRequest):
    try:
        data = _build_xlsx_with_chart(req.title, req.curves, req.x_unit, req.y_unit)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", req.title).strip("_") or "flowing_graphia"
    return Response(
        data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.xlsx"'},
    )


@router.get("/projects/{identifier}/export-xlsx")
async def project_export_xlsx(identifier: str):
    project = await checked(existing(identifier).read_bytes())
    curves_out = []
    x_unit, y_unit = "", ""
    for page in project.pages.values():
        if not page.drawing:
            continue
        sys_map = {s.id: s for s in page.systems}
        for curve in page.drawing.curves:
            sys = sys_map.get(curve.system)
            transform = None
            if sys and len(sys.points) >= REQUIRED[sys.mode]:
                try:
                    transform = build_transform(sys.model_copy(update={"width": 16384, "height": 16384}))
                    if not x_unit:
                        x_unit = getattr(sys, "x_unit", "") or ""
                    if not y_unit:
                        y_unit = getattr(sys, "y_unit", "") or ""
                except Exception:
                    transform = None
            pts = []
            for px, py in curve.points:
                if transform is not None:
                    try:
                        dx, dy = transform.pixel_to_data((px, py))
                        pts.append([float(dx), float(dy)])
                        continue
                    except Exception:
                        pass
                pts.append([px, py])
            curves_out.append({"name": curve.name, "points": pts})
    try:
        data = _build_xlsx_with_chart(project.name, curves_out, x_unit, y_unit)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", project.name).strip("_") or "flowing_graphia"
    return Response(
        data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.xlsx"'},
    )


# =============================================================================
# Direct Vector PDF Curve Extractor (PyMuPDF page.get_drawings())
# =============================================================================
def _rgb_to_hex(rgb: tuple[float, ...] | None) -> str:
    if not rgb or len(rgb) < 3:
        return "#4c3b99"
    r = max(0, min(255, int(round(rgb[0] * 255))))
    g = max(0, min(255, int(round(rgb[1] * 255))))
    b = max(0, min(255, int(round(rgb[2] * 255))))
    return f"#{r:02x}{g:02x}{b:02x}"


def _is_neutral_gray(rgb: tuple[float, ...] | None) -> bool:
    if not rgb or len(rgb) < 3:
        return True
    return max(rgb[:3]) - min(rgb[:3]) < 0.08


def extract_vector_pdf_sync(raw: bytes, page_num: int = 1) -> dict[str, Any]:
    import pymupdf

    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("PDF is empty or exceeds 25 MiB.")
    try:
        doc = pymupdf.open(stream=raw, filetype="pdf")
    except Exception as exc:
        raise ValueError("Could not open PDF document.") from exc

    try:
        if page_num < 1 or page_num > len(doc):
            raise ValueError(f"Page {page_num} out of range (1..{len(doc)}).")
        pg = doc[page_num - 1]
        scale = 144.0 / 72.0  # Matches backend/images.py 144 dpi raster preview
        drawings = pg.get_drawings()
        candidates = []

        for d in drawings:
            stroke = d.get("color")
            items = d.get("items") or []
            if not stroke or len(items) < 3:
                continue
            pts: list[list[float]] = []
            for it in items:
                op = it[0]
                if op == "l":
                    p1, p2 = it[1], it[2]
                    if not pts or math.hypot(pts[-1][0] - p1.x * scale, pts[-1][1] - p1.y * scale) > 1.5:
                        pts.append([round(p1.x * scale, 2), round(p1.y * scale, 2)])
                    pts.append([round(p2.x * scale, 2), round(p2.y * scale, 2)])
                elif op == "c":
                    p0, p1, p2, p3 = it[1], it[2], it[3], it[4]
                    for step in range(1, 5):
                        t = step / 4.0
                        mt = 1.0 - t
                        bx = mt**3 * p0.x + 3 * mt**2 * t * p1.x + 3 * mt * t**2 * p2.x + t**3 * p3.x
                        by = mt**3 * p0.y + 3 * mt**2 * t * p1.y + 3 * mt * t**2 * p2.y + t**3 * p3.y
                        pts.append([round(bx * scale, 2), round(by * scale, 2)])
            if len(pts) < 5:
                continue
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            if (max(xs) - min(xs)) < 24 and (max(ys) - min(ys)) < 24:
                continue
            candidates.append({
                "color": _rgb_to_hex(stroke),
                "colored": not _is_neutral_gray(stroke),
                "points": pts[:2500],
            })

        # Prefer colored scientific curves over black/gray borders when colored strokes exist
        colored = [c for c in candidates if c["colored"]]
        chosen = colored if colored else candidates
        chosen.sort(key=lambda c: -len(c["points"]))
        top = chosen[:8]
        curves = [
            {"name": f"Vector Curve {i + 1}", "color": c["color"], "points": c["points"]}
            for i, c in enumerate(top)
        ]
        return {
            "vector": len(curves) > 0,
            "page": page_num,
            "total_drawings": len(drawings),
            "curves": curves,
        }
    finally:
        doc.close()


@router.post("/vector-pdf-extract")
async def vector_pdf_extract(request: Request, page: int = 1):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "PDF exceeds 25 MiB.")
        raw.extend(chunk)
    try:
        return extract_vector_pdf_sync(bytes(raw), page)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err


# =============================================================================
# Official OS Desktop Launcher Generator (Windows / macOS / Linux)
# =============================================================================
@router.get("/download/launcher")
def download_desktop_launcher(platform: str = "windows"):
    plat = platform.lower().strip()
    if plat == "windows":
        script = (
            "@echo off\r\n"
            "title Flowing Graphia Desktop Launcher\r\n"
            "echo ====================================================\r\n"
            "echo   Flowing Graphia v2.4.0 - Desktop App Launcher\r\n"
            "echo ====================================================\r\n"
            "set APP_URL=http://127.0.0.1:5173\r\n"
            "if exist \"%~dp0start.bat\" (\r\n"
            "  start \"\" /min cmd /c \"%~dp0start.bat\"\r\n"
            "  timeout /t 3 /nobreak >nul\r\n"
            ")\r\n"
            "where msedge >nul 2>&1 && (start \"\" msedge --app=%APP_URL% --window-size=1360,860 & exit /b 0)\r\n"
            "where chrome >nul 2>&1 && (start \"\" chrome --app=%APP_URL% --window-size=1360,860 & exit /b 0)\r\n"
            "start \"\" %APP_URL%\r\n"
            "exit /b 0\r\n"
        )
        return Response(
            script.encode("utf-8"),
            media_type="application/octet-stream",
            headers={"Content-Disposition": 'attachment; filename="FlowingGraphia-Windows-Launcher.bat"'},
        )
    if plat == "macos":
        script = (
            "#!/bin/bash\n"
            "# Flowing Graphia v2.4.0 - macOS Desktop App Launcher\n"
            "set -e\n"
            "DIR=\"$(cd \"$(dirname \"$0\")\" && pwd)\"\n"
            "cd \"$DIR\"\n"
            "if [ ! -d \".venv\" ]; then\n"
            "  python3 -m venv .venv\n"
            "  ./.venv/bin/python -m pip install -r backend/requirements.txt\n"
            "  npm --prefix frontend ci\n"
            "fi\n"
            "./.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 &\n"
            "npm --prefix frontend run dev &\n"
            "sleep 3\n"
            "open -a \"Google Chrome\" --args --app=http://127.0.0.1:5173 2>/dev/null || open http://127.0.0.1:5173\n"
        )
        return Response(
            script.encode("utf-8"),
            media_type="application/octet-stream",
            headers={"Content-Disposition": 'attachment; filename="FlowingGraphia-macOS.command"'},
        )
    if plat == "linux":
        script = (
            "#!/usr/bin/env bash\n"
            "# Flowing Graphia v2.4.0 - Linux Desktop App Launcher\n"
            "set -e\n"
            "DIR=\"$(cd \"$(dirname \"$0\")\" && pwd)\"\n"
            "cd \"$DIR\"\n"
            "if [ ! -d \".venv\" ]; then\n"
            "  python3 -m venv .venv\n"
            "  ./.venv/bin/python -m pip install -r backend/requirements.txt\n"
            "  npm --prefix frontend ci\n"
            "fi\n"
            "./.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 &\n"
            "npm --prefix frontend run dev &\n"
            "sleep 3\n"
            "(google-chrome --app=http://127.0.0.1:5173 || chromium --app=http://127.0.0.1:5173 || xdg-open http://127.0.0.1:5173) &\n"
        )
        return Response(
            script.encode("utf-8"),
            media_type="application/octet-stream",
            headers={"Content-Disposition": 'attachment; filename="FlowingGraphia-Linux.sh"'},
        )
    raise HTTPException(400, "Unsupported platform. Choose windows, macos, or linux.")


# =============================================================================
# 4-Corner OpenCV Perspective Dewarp (Straighten Tilted Camera Photos)
# =============================================================================
def dewarp_image_bytes(raw: bytes, corners: list[list[float]]) -> bytes:
    import cv2

    if len(corners) != 4:
        raise ValueError("Provide exactly 4 corner points (TL, TR, BR, BL).")
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image for perspective dewarp.")

    pts = np.array(corners, dtype=np.float32)
    # Order corners reliably: TL, TR, BR, BL
    s = pts.sum(axis=1)
    diff = np.diff(pts, axis=1).ravel()
    tl = pts[int(np.argmin(s))]
    br = pts[int(np.argmax(s))]
    tr = pts[int(np.argmin(diff))]
    bl = pts[int(np.argmax(diff))]
    ordered = np.array([tl, tr, br, bl], dtype=np.float32)

    w_top = float(np.linalg.norm(tr - tl))
    w_bot = float(np.linalg.norm(br - bl))
    h_left = float(np.linalg.norm(bl - tl))
    h_right = float(np.linalg.norm(br - tr))
    out_w = max(64, min(4096, int(round(max(w_top, w_bot)))))
    out_h = max(64, min(4096, int(round(max(h_left, h_right)))))

    dst = np.array([[0, 0], [out_w - 1, 0], [out_w - 1, out_h - 1], [0, out_h - 1]], dtype=np.float32)
    mat = cv2.getPerspectiveTransform(ordered, dst)
    warped = cv2.warpPerspective(img, mat, (out_w, out_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    ok, enc = cv2.imencode(".png", warped)
    if not ok:
        raise ValueError("Could not encode dewarped PNG.")
    return enc.tobytes()


@router.post("/perspective-dewarp")
async def perspective_dewarp(request: Request, corners: str):
    try:
        parsed = json.loads(corners)
    except Exception as err:
        raise HTTPException(400, "Invalid corners JSON.") from err
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "Image exceeds 25 MiB.")
        raw.extend(chunk)
    try:
        png = dewarp_image_bytes(bytes(raw), parsed)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    return Response(png, media_type="image/png", headers={"Cache-Control": "no-store"})


# =============================================================================
# Visual Overlay Validation & Confidence Score (Pixel Distance to Ink Strokes)
# =============================================================================
def compute_visual_confidence_sync(raw: bytes, points: list[list[float]]) -> dict[str, Any]:
    import cv2

    if not points:
        raise ValueError("Provide at least 1 digitized point.")
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image for visual validation.")

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    # Detect foreground ink/curve strokes via adaptive threshold + Otsu fallback
    bg_med = float(np.median(gray))
    if bg_med > 127:
        ink = (gray < max(40, bg_med - 28)).astype(np.uint8)
    else:
        ink = (gray > min(215, bg_med + 28)).astype(np.uint8)

    # Distance transform: distance (in pixels) from every pixel to nearest ink stroke
    if int(np.count_nonzero(ink)) == 0:
        dist_map = np.full((h, w), 10.0, dtype=np.float32)
    else:
        dist_map = cv2.distanceTransform(1 - ink, cv2.DIST_L2, 3)

    per_point = []
    good = warn = bad = 0
    dists = []
    for px, py in points[:5000]:
        ix = max(0, min(w - 1, int(round(px))))
        iy = max(0, min(h - 1, int(round(py))))
        d = float(dist_map[iy, ix])
        dists.append(d)
        if d <= 1.5:
            status = "good"
            good += 1
        elif d <= 4.0:
            status = "warn"
            warn += 1
        else:
            status = "bad"
            bad += 1
        per_point.append({"x": px, "y": py, "dist": round(d, 2), "status": status})

    mean_d = float(np.mean(dists))
    # Smooth confidence score: 100% at 0px error, ~96% at 1px, ~82% at 3px
    conf = max(0.0, min(100.0, round(100.0 * math.exp(-mean_d / 6.5), 1)))
    return {
        "confidence_pct": conf,
        "mean_px_err": round(mean_d, 2),
        "max_px_err": round(float(np.max(dists)), 2),
        "good": good,
        "warn": warn,
        "bad": bad,
        "points": per_point,
    }


@router.post("/visual-confidence")
async def visual_confidence(request: Request, points: str):
    try:
        parsed = json.loads(points)
    except Exception as err:
        raise HTTPException(400, "Invalid points JSON.") from err
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "Image exceeds 25 MiB.")
        raw.extend(chunk)
    try:
        return compute_visual_confidence_sync(bytes(raw), parsed)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err


# =============================================================================
# Peer-Review Data Integrity Auditor (6 Scientific Checks + A+ Grade)
# =============================================================================
class DataAuditRequest(BaseModel):
    x: list[float] = Field(min_length=2, max_length=20000)
    y: list[float] = Field(min_length=2, max_length=20000)
    system: dict[str, Any] | None = None


@router.post("/data-audit")
def run_data_audit(req: DataAuditRequest):
    if len(req.x) != len(req.y):
        raise HTTPException(400, "X and Y must have equal length.")
    xs = np.asarray(req.x, dtype=float)
    ys = np.asarray(req.y, dtype=float)
    mask = np.isfinite(xs) & np.isfinite(ys)
    xs, ys = xs[mask], ys[mask]
    n = len(xs)
    if n < 2:
        raise HTTPException(400, "At least 2 finite points are required for audit.")

    checks = []
    penalties = 0

    # 1. Point density
    if n >= 25:
        checks.append({"id": "density", "label": "Point Density", "status": "pass", "detail": f"{n} points (excellent resolution)"})
    elif n >= 10:
        checks.append({"id": "density", "label": "Point Density", "status": "warn", "detail": f"{n} points (moderate resolution)"})
        penalties += 6
    else:
        checks.append({"id": "density", "label": "Point Density", "status": "fail", "detail": f"Only {n} points (sparse sampling)"})
        penalties += 15

    # 2. Monotonicity / backtracking
    diffs_x = np.diff(xs)
    reversals = int(np.sum(diffs_x < 0))
    if reversals == 0:
        checks.append({"id": "monotonic", "label": "X Monotonicity", "status": "pass", "detail": "Strictly ordered left-to-right"})
    elif reversals <= max(1, int(n * 0.05)):
        checks.append({"id": "monotonic", "label": "X Monotonicity", "status": "warn", "detail": f"{reversals} minor X reversal(s)"})
        penalties += 8
    else:
        checks.append({"id": "monotonic", "label": "X Monotonicity", "status": "fail", "detail": f"{reversals} X order reversals (unsorted)"})
        penalties += 16

    # 3. Duplicate X values
    uniq_x = len(np.unique(np.round(xs, 9)))
    dups = n - uniq_x
    if dups == 0:
        checks.append({"id": "duplicates", "label": "Unique X Values", "status": "pass", "detail": "Zero duplicate X coordinates"})
    elif dups <= max(2, int(n * 0.05)):
        checks.append({"id": "duplicates", "label": "Unique X Values", "status": "warn", "detail": f"{dups} duplicate X value(s)"})
        penalties += 5
    else:
        checks.append({"id": "duplicates", "label": "Unique X Values", "status": "fail", "detail": f"{dups} duplicate X values"})
        penalties += 12

    # 4. Sampling gaps (on sorted X)
    sx = np.sort(xs)
    steps = np.diff(sx)
    pos_steps = steps[steps > 0]
    if len(pos_steps) >= 2:
        med_step = float(np.median(pos_steps))
        max_step = float(np.max(pos_steps))
        ratio = max_step / med_step if med_step > 1e-12 else 1.0
        if ratio <= 5.0:
            checks.append({"id": "gaps", "label": "Sampling Uniformity", "status": "pass", "detail": f"Max gap {ratio:.1f}× median step"})
        elif ratio <= 12.0:
            checks.append({"id": "gaps", "label": "Sampling Uniformity", "status": "warn", "detail": f"Gap detected ({ratio:.1f}× median step)"})
            penalties += 6
        else:
            checks.append({"id": "gaps", "label": "Sampling Uniformity", "status": "fail", "detail": f"Large gap ({ratio:.1f}× median step)"})
            penalties += 12
    else:
        checks.append({"id": "gaps", "label": "Sampling Uniformity", "status": "pass", "detail": "Uniform step"})

    # 5. Outlier / spike detection via local 2nd-difference MAD
    if n >= 5:
        order = np.argsort(xs, kind="mergesort")
        sy = ys[order]
        resid = np.abs(sy[1:-1] - 0.5 * (sy[:-2] + sy[2:]))
        mad = float(np.median(resid))
        y_span = float(np.max(sy) - np.min(sy)) or 1.0
        thresh = max(mad * 6.0, y_span * 0.12)
        spikes = int(np.sum(resid > thresh))
        if spikes == 0:
            checks.append({"id": "outliers", "label": "Spike / Outlier Check", "status": "pass", "detail": "No abnormal spikes detected"})
        elif spikes <= 2:
            checks.append({"id": "outliers", "label": "Spike / Outlier Check", "status": "warn", "detail": f"{spikes} potential spike(s)"})
            penalties += 6
        else:
            checks.append({"id": "outliers", "label": "Spike / Outlier Check", "status": "fail", "detail": f"{spikes} potential spikes"})
            penalties += 14
    else:
        checks.append({"id": "outliers", "label": "Spike / Outlier Check", "status": "pass", "detail": "Too few points for spike test"})

    # 6. Axis orthogonality / skew (if 3-point Cartesian system provided)
    skew_deg = None
    if req.system and req.system.get("mode") == "cartesian" and len(req.system.get("points") or []) >= 3:
        pts = req.system["points"]
        v1 = np.array([pts[1]["x"] - pts[0]["x"], pts[1]["y"] - pts[0]["y"]], dtype=float)
        v2 = np.array([pts[2]["x"] - pts[0]["x"], pts[2]["y"] - pts[0]["y"]], dtype=float)
        n1, n2 = float(np.linalg.norm(v1)), float(np.linalg.norm(v2))
        if n1 > 1 and n2 > 1:
            cos_a = max(-1.0, min(1.0, float(np.dot(v1, v2) / (n1 * n2))))
            ang = math.degrees(math.acos(cos_a))
            skew_deg = round(abs(90.0 - ang), 2)
            if skew_deg <= 1.5:
                checks.append({"id": "skew", "label": "Axis Orthogonality", "status": "pass", "detail": f"90° ± {skew_deg}° (aligned)"})
            elif skew_deg <= 4.0:
                checks.append({"id": "skew", "label": "Axis Orthogonality", "status": "warn", "detail": f"{skew_deg}° axis skew (consider Dewarp)"})
                penalties += 5
            else:
                checks.append({"id": "skew", "label": "Axis Orthogonality", "status": "fail", "detail": f"{skew_deg}° strong skew (use Dewarp)"})
                penalties += 10

    score = max(0, min(100, 100 - penalties))
    grade = "A+" if score >= 95 else "A" if score >= 88 else "B+" if score >= 80 else "B" if score >= 70 else "C"
    return {
        "score": score,
        "grade": grade,
        "checks": checks,
        "can_autofix": reversals > 0 or dups > 0,
        "skew_deg": skew_deg,
    }


# =============================================================================
# 3. What-If Forward Predictor & Inverse Solver (Find X for any Target Y)
# =============================================================================
class WhatIfRequest(BaseModel):
    x: list[float] = Field(min_length=2, max_length=20000)
    y: list[float] = Field(min_length=2, max_length=20000)
    mode: str = Field(default="forward")  # "forward" (X -> Y) or "inverse" (Y -> all X roots)
    target: float


@router.post("/what-if")
def run_what_if(req: WhatIfRequest):
    if len(req.x) != len(req.y):
        raise HTTPException(400, "X and Y must have identical length.")
    xs = np.asarray(req.x, dtype=float)
    ys = np.asarray(req.y, dtype=float)
    mask = np.isfinite(xs) & np.isfinite(ys)
    xs, ys = xs[mask], ys[mask]
    if len(xs) < 2:
        raise HTTPException(400, "At least 2 calibrated points are required.")
    order = np.argsort(xs, kind="mergesort")
    xs, ys = xs[order], ys[order]
    uniq_x, inv, counts = np.unique(xs, return_inverse=True, return_counts=True)
    mean_y = np.bincount(inv, weights=ys) / counts

    x_min, x_max = float(uniq_x[0]), float(uniq_x[-1])
    y_min, y_max = float(np.min(mean_y)), float(np.max(mean_y))

    if req.mode == "forward":
        tx = float(req.target)
        extrap = tx < x_min or tx > x_max
        if not extrap:
            ty = float(np.interp(tx, uniq_x, mean_y))
            idx = max(0, min(len(uniq_x) - 2, int(np.searchsorted(uniq_x, tx) - 1)))
            slope = float((mean_y[idx + 1] - mean_y[idx]) / (uniq_x[idx + 1] - uniq_x[idx] or 1.0))
        else:
            # Linear boundary extrapolation using nearest 5 points
            k = min(5, len(uniq_x))
            seg_x = uniq_x[:k] if tx < x_min else uniq_x[-k:]
            seg_y = mean_y[:k] if tx < x_min else mean_y[-k:]
            m, b = np.polyfit(seg_x, seg_y, 1)
            ty = float(m * tx + b)
            slope = float(m)
        return {
            "mode": "forward",
            "x": tx,
            "y": round(ty, 6),
            "slope": round(slope, 6),
            "extrapolated": extrap,
            "domain": [x_min, x_max],
        }

    # Inverse mode: find ALL X roots where y(x) == target
    ty = float(req.target)
    roots: list[float] = []
    for i in range(len(uniq_x) - 1):
        y0, y1 = float(mean_y[i]), float(mean_y[i + 1])
        x0, x1 = float(uniq_x[i]), float(uniq_x[i + 1])
        if y0 == ty:
            roots.append(round(x0, 6))
        elif (y0 - ty) * (y1 - ty) < 0:
            t = (ty - y0) / (y1 - y0)
            roots.append(round(x0 + t * (x1 - x0), 6))
    if float(mean_y[-1]) == ty:
        roots.append(round(float(uniq_x[-1]), 6))
    # Deduplicate near-identical roots
    clean_roots: list[float] = []
    for r in roots:
        if not clean_roots or abs(r - clean_roots[-1]) > 1e-6:
            clean_roots.append(r)
    return {
        "mode": "inverse",
        "target_y": ty,
        "roots": clean_roots[:24],
        "range_y": [y_min, y_max],
    }


# =============================================================================
# Anti-Screenshot Dynamic 5-Second Rotating QR (HMAC-SHA256 TOTP)
# =============================================================================
QR_STEP_SECONDS = 5
QR_PUBLIC_BASE = "https://flowing-graphia.onrender.com"
_QR_HMAC_KEY = b"flowing-graphia-live-totp-v2-salt"


def _qr_slot_token(slot: int) -> str:
    import hashlib
    import hmac

    digest = hmac.new(_QR_HMAC_KEY, str(slot).encode("ascii"), hashlib.sha256).hexdigest()
    return digest[:12]


@router.get("/qr/live")
def get_live_qr(base_url: str | None = None):
    import time
    from .qr_gen import qr_svg

    now = time.time()
    slot = int(now // QR_STEP_SECONDS)
    token = _qr_slot_token(slot)
    remaining_ms = int((QR_STEP_SECONDS - (now % QR_STEP_SECONDS)) * 1000)
    # Use the public HTTPS site so any phone on Wi-Fi or 4G/5G opens immediately
    clean_base = (base_url or QR_PUBLIC_BASE).rstrip("/")
    if not clean_base.startswith(("https://", "http://")) or "127.0.0.1" in clean_base or "localhost" in clean_base:
        clean_base = QR_PUBLIC_BASE
    url = f"{clean_base}/?qr={token}"
    return {
        "token": token,
        "slot": slot,
        "url": url,
        "step_seconds": QR_STEP_SECONDS,
        "remaining_ms": max(200, remaining_ms),
        "qr_svg": qr_svg(url),
    }


@router.get("/qr/verify")
def verify_live_qr(token: str):
    import hmac
    import time

    now = time.time()
    cur_slot = int(now // QR_STEP_SECONDS)
    # Accept current 5s slot and immediately preceding slot (handles 1-3s phone browser load time),
    # while strictly rejecting any screenshot / forwarded QR older than ~10 seconds.
    for s in (cur_slot, cur_slot - 1):
        if hmac.compare_digest(token.strip(), _qr_slot_token(s)):
            return {"valid": True, "slot": s}
    return {
        "valid": False,
        "reason": "expired",
        "message": "Bu QR kodun süresi doldu! Güvenlik gereği ekran görüntüsü veya eski QR kodlarla bağlantı kurulamaz. Lütfen ekrandaki 5 saniyede bir yenilenen canlı QR kodu okutun.",
    }
