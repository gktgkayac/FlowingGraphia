import csv
import io
import json
from typing import Literal

import numpy as np
from pydantic import Field, FiniteFloat
from scipy.interpolate import interp1d, CubicSpline

from .analysis import Dataset, arrange, calibrated
from .curve_comparison import paths
from .workspace import Grid, Overlay, geometry, ticks


class Export(Dataset):
    format: Literal["csv", "tsv", "txt", "json", "gnuplot"] = "csv"
    sampling: Literal["original", "grid", "interval", "union"] = "original"
    interpolation: Literal["linear", "cubic"] = "linear"
    grid: Grid = Grid()
    step: FiniteFloat = Field(default=1, gt=0)
    start: FiniteFloat | None = None
    stop: FiniteFloat | None = None
    extrapolate: bool = False
    delimiter: Literal[",", ";", "\t", "|", " "] = ","
    headers: bool = True
    header_units: bool = False
    separator: Literal[" ", "\t", ",", ";"] = " "
    missing: Literal["NaN","?"] = "NaN"
    combined: bool = False
    unmatched: Literal["blank", "omit", "error"] = "blank"


def safe_cell(label):
    # Keep user-provided labels from becoming spreadsheet formulas.
    return "'" + label if label.lstrip().startswith(("=", "+", "-", "@")) else label


def resample(request, curve, system, raw, common):
    if system.mode == "polar":
        raise ValueError("Interpolation requires a Cartesian X axis.")
    segments = paths(raw, curve)
    if request.sampling == "grid":
        grid = request.grid.model_copy(update={"visible": True})
        x = np.asarray(geometry(Overlay(system=system, grid=grid), x_only=True)["xs"])
    elif request.sampling == "interval":
        start = request.start if request.start is not None else segments[0][0,0]
        stop = request.stop if request.stop is not None else segments[-1][-1,0]
        if stop <= start:
            raise ValueError("End X must exceed start X.")
        x = ticks(start, stop, request.step, start, 50000)
    else:
        x = common
    blocks = []
    for index, segment in enumerate(segments):
        u, v = segment.T
        left = -np.inf if request.extrapolate and index == 0 else u[0]
        right = np.inf if request.extrapolate and index == len(segments)-1 else u[-1]
        samples = x[(x >= left) & (x <= right)]
        if not len(samples):
            continue
        if request.interpolation == "cubic":
            if len(u) < 4:
                raise ValueError("Cubic interpolation needs four points per path.")
            fn = CubicSpline(u, v, extrapolate=request.extrapolate)
        else:
            fn = interp1d(u, v, fill_value="extrapolate", assume_sorted=True)
        blocks.append(np.column_stack((samples, fn(samples))))
    if not blocks:
        raise ValueError(f"No samples inside {curve.name}. Check range and spacing.")
    result = np.vstack(blocks)
    if not np.isfinite(result).all():
        raise ValueError("Interpolation outside numerical range.")
    sizes = [len(block) for block in blocks]
    if request.order == "desc":
        result = result[::-1]
        sizes.reverse()
    return result, np.cumsum(sizes[:-1]).tolist()


def export_text(request):
    tables = []
    sources = [(curve, calibrated(curve, request)[0]) for curve in request.curves]
    common = None
    if request.sampling == "union":
        if len({c.system for c, _ in sources}) > 1:
            raise ValueError("Shared X sampling requires one calibration.")
        common = np.unique(np.concatenate([v[:,0] for _,v in sources]))
        if len(common)*len(sources) > 2000000:
            raise ValueError("Too many shared samples.")
    for curve, raw in sources:
        system = request.systems[curve.system]
        if request.sampling == "original":
            order = "asc" if curve.kind == "function" and request.order == "original" and not curve.breaks else request.order
            values, _ = arrange(raw, order, request.duplicates)
        else:
            values, breaks = resample(request, curve, system, raw, common)
            curve = curve.model_copy(update={"breaks":breaks})
        axes = ["Radius", f"Angle ({system.unit})"] if system.mode == "polar" else [
            axis + {"date": " (UTC seconds)", "dms": " (degrees)"}.get(scale, "")
            for axis, scale in zip(("X", "Y"), (system.sx, system.sy))]
        if request.header_units and request.headers and request.format != "json":
            for i, unit in enumerate((system.xUnit, system.yUnit)):
                if unit and axes[i] in ("X", "Y", "Radius"):
                    axes[i] += f" ({unit})"
        tables.append((curve, system, axes, values.tolist()))

    def fmt(v):
        return format(v, f".{request.precision}g")

    output = io.StringIO(newline="")
    delimiter = "\t" if request.format == "tsv" else request.delimiter
    gnu = request.format == "gnuplot"
    writer = csv.writer(output, delimiter=request.separator if gnu else delimiter, lineterminator="\n")
    def header(names):
        if gnu:
            output.write("# " + " | ".join(" ".join(n.splitlines()) for n in names) + "\n")
        else:
            writer.writerow(list(map(safe_cell, names)))
    payload = []
    if request.combined:
        if gnu and any(c.breaks for c in request.curves):
            raise ValueError("Use separate Gnuplot blocks for disconnected paths.")
        if len({curve.system for curve, *_ in tables}) != 1:
            raise ValueError("Combined tables require the same coordinate system.")
        columns = []
        keys = {}
        for _, _, _, pairs in tables:
            column = dict(pairs)
            if len(column) != len(pairs):
                raise ValueError("Combined tables require unique X values. Choose first or mean.")
            columns.append(column)
            keys.update(column)
        if len(keys) * len(columns) > 2000000:
            raise ValueError("Combined table is too large. Export fewer curves.")
        if request.order != "original":
            keys = sorted(keys, reverse=request.order == "desc")
        _, system, axes, _ = tables[0]
        names = [axes[0] + " · " + system.name] + [
            f"{i+1} {c.name} · {axes[1]}" for i, (c, *_) in enumerate(tables)]
        if request.headers:
            header(names)
        rows = []
        for x in keys:
            row = [x] + [column.get(x) for column in columns]
            if None in row:
                if request.unmatched == "error":
                    raise ValueError("Curves contain unmatched X values.")
                if request.unmatched == "omit":
                    continue
            writer.writerow([(request.missing if gnu else "") if v is None else fmt(v) for v in row])
            rows.append([None if v is None else float(fmt(v)) for v in row])
        if not rows:
            raise ValueError("No matching X values.")
        payload = {"columns": names, "rows": rows, "system": system.model_dump()}
    else:
        for i, (curve, system, axes, pairs) in enumerate(tables):
            if i:
                writer.writerow([])
                if gnu:
                    writer.writerow([])
            if request.headers:
                header([f"{curve.name} · {system.name} · {axis}" for axis in axes])
            gaps = set(curve.breaks)
            if gnu and gaps and request.sampling=="original" and (request.order!="original" or
                                                                 request.duplicates!="keep"):
                raise ValueError("Keep the original order and duplicates for disconnected Gnuplot paths.")
            for index,row in enumerate(pairs):
                if gnu and index in gaps:
                    writer.writerow([])
                writer.writerow([fmt(v) for v in row])
            if request.format == "json":
                payload.append({"curve": curve.name, "system": system.model_dump(), "axes": axes,
                                "rows": [[float(fmt(v)) for v in row] for row in pairs]})
    return json.dumps(payload, ensure_ascii=False, allow_nan=False, indent=2) if request.format == "json" else output.getvalue()
