"""Numerical analysis on calibrated copies. Source order and pixels stay intact."""
from typing import Literal

import numpy as np
from pydantic import Field
from scipy.interpolate import CubicSpline, interp1d

from .calibration import Calibration
from .digitization import Curve, DataOptions, FitOptions, check_pixel, mapping


class Dataset(DataOptions):
    systems: dict[str, Calibration]
    curves: list[Curve] = Field(min_length=1)


class Analysis(Dataset, FitOptions):
    curves: list[Curve] = Field(min_length=1, max_length=1)


def calibrated(curve, request):
    transform = mapping(curve, request.systems)
    if not curve.points:
        raise ValueError(f"{curve.name} has no points.")
    for point in curve.points:
        check_pixel(point, request.systems[curve.system])
    values = np.array([transform.pixel_to_data(pixel) for pixel in curve.points])
    return values, transform


def arrange(values, order, duplicates):
    indices = np.arange(len(values))
    if duplicates != "keep":
        xs, first, counts = np.unique(values[:, 0], return_index=True, return_counts=True)
        if len(first) != len(values):
            if duplicates == "reject":
                raise ValueError("Duplicate X values. Choose first or mean explicitly.")
            indices = np.sort(first)
            if duplicates == "mean":
                sums = np.bincount(np.searchsorted(xs, values[:, 0]), weights=values[:, 1])
                values = np.column_stack((xs, sums / counts))[np.argsort(first)]
            else:
                values = values[indices]
    if order != "original":
        rank = np.argsort(values[:, 0] if order == "asc" else -values[:, 0], kind="stable")
        values, indices = values[rank], indices[rank]
    return values, indices


def polynomial(x, y, degree):
    model, diagnostics = np.polynomial.Polynomial.fit(x, y, degree, full=True)
    if diagnostics[1] < degree + 1:
        raise ValueError("The polynomial fit is rank deficient. Lower the degree.")
    return model


def derive(values, request):
    x, y = values.T
    if len(x) < 2:
        raise ValueError("At least two distinct X values are required.")
    if len(np.unique(x)) != len(x):
        raise ValueError("Repeated X values. Choose first or mean before fitting.")
    if np.all(np.diff(x) < 0):
        x, y = x[::-1], y[::-1]
    if not np.all(np.diff(x) > 0):
        raise ValueError("X reverses direction. Sort scatter data by X before fitting.")
    grid = np.linspace(x[0], x[-1], request.samples)
    if request.method == "linear":
        model = interp1d(x, y, kind="linear", assume_sorted=True)
    elif request.method == "cubic":
        if len(x) < 4:
            raise ValueError("Use at least four distinct X values for a cubic spline.")
        model = CubicSpline(x, y)
    else:
        if len(x) <= request.degree:
            raise ValueError("Degree must be smaller than the number of distinct X values.")
        model = polynomial(x, y, request.degree)
    result = np.column_stack((grid, model(grid)))
    if not np.isfinite(result).all():
        raise ValueError("The result is outside the numerical range.")
    return result[::-1] if request.order == "desc" else result


def statistics(values, system, breaks):
    result = {}
    for name, axis in zip(("Radius", "Angle") if system.mode == "polar" else ("X", "Y"), values.T):
        for key, fn in [("min", np.min), ("max", np.max), ("mean", np.mean),
                        ("median", np.median), ("std", np.std)]:
            if name == "Angle" and key in ("mean", "median", "std"):
                continue
            result[f"{name} {key}"] = fn(axis)
    if len(values) < 2:
        return result
    coords = values
    if system.mode == "polar":
        r, theta = values.T
        if system.unit == "deg":
            theta = np.deg2rad(theta)
        coords = np.column_stack((r * np.cos(theta), r * np.sin(theta)))
    segments = np.split(coords, breaks)
    if "date" not in (system.sx, system.sy) and any(len(s) > 1 for s in segments):
        result["Polyline length"] = sum(np.linalg.norm(np.diff(s, axis=0), axis=1).sum() for s in segments)
    if system.mode != "polar" and not breaks and "date" not in (system.sx, system.sy):
        x, y = values.T
        dx = np.diff(x)
        if np.all(dx > 0) or np.all(dx < 0):
            result["Secant slope"] = (y[-1] - y[0]) / (x[-1] - x[0])
            result["Signed area (increasing X)"] = np.sum(np.abs(dx) * (y[1:] + y[:-1]) / 2)
    return result


def measures(values, system, breaks):
    """Geometry for a single path in commensurate Cartesian data units."""
    if breaks or system.mode == "polar" or "date" in (system.sx, system.sy) or len(values) < 2:
        return {}
    origin = values[0]
    result = {"Endpoint distance": np.linalg.norm(values[-1]-origin)}
    if len(values) >= 3:
        x, y = (values-origin).T
        result["Signed polygon area (close last to first)"] = (
            x[:-1] @ y[1:] - y[:-1] @ x[1:])/2
    if len(values) == 3:
        u, v = values[[0,2]]-values[1]
        if np.any(u) and np.any(v):
            result["Angle at second point (degrees)"] = np.degrees(
                np.arctan2(abs(u[0]*v[1]-u[1]*v[0]), u @ v))
    return result


AnalysisView = Literal["full", "indices", "data"]


def analyze(request, view: AnalysisView = "full"):
    curve = request.curves[0]
    raw, transform = calibrated(curve, request)
    system = request.systems[curve.system]
    order = "asc" if curve.kind == "function" and request.order == "original" and not curve.breaks else request.order
    values, indices = arrange(raw, order, request.duplicates)
    if view == "indices":
        return {"indices": indices.tolist()}
    # Reordering disconnected samples must not invent a connecting line or area.
    disconnected = bool(curve.breaks) and (request.order != "original" or len(raw) != len(values))
    breaks = [] if disconnected else curve.breaks
    fmt = lambda n: format(float(n), f".{request.precision}g")
    def summary(data, gaps):
        return {k: fmt(v) for k, v in statistics(data, system, gaps).items()}

    stats = summary(values, breaks)
    if disconnected:
        for name in ("Secant slope", "Signed area (increasing X)", "Polyline length"):
            stats.pop(name, None)
    result = {"indices": indices.tolist(), "values": values.tolist(), "breaks": breaks,
              "connect": curve.lines and not disconnected, "stats": stats, "derived": [], "warning": None}
    if not disconnected:
        result["measures"] = {k:fmt(v) for k,v in measures(values,system,breaks).items()}
    derived = None
    if request.method != "none":
        try:
            if system.mode == "polar" or curve.breaks:
                raise ValueError("Fit a single Cartesian path or scatter series.")
            dx = np.diff(raw[:, 0])
            if curve.lines and curve.kind == "relation" and np.any(dx > 0) and np.any(dx < 0):
                raise ValueError("This connected curve doubles back in X and is not a function.")
            derived = derive(values, request)
            result.update(derived=derived.tolist(), derivedStats=summary(derived, []))
        except ValueError as error:
            result["warning"] = str(error)

    if view == "full":
        combined = np.vstack((values, derived)) if derived is not None else values
        low, high = combined.min(axis=0), combined.max(axis=0)
        span = high - low
        normalized = (combined - low) / np.where(span == 0, 1, span)
        normalized[:, span == 0] = .5
        coords = normalized * [560, -224] + [48, 240]
        result.update(plot=coords[:len(values)].tolist(), fitPlot=coords[len(values):].tolist(),
                      limits=[list(map(fmt, low)), list(map(fmt, high))])
    result["labels"] = [[label if scale in ("date", "dms") else fmt(n)
                         for n, label, scale in zip(row, transform.labels(row), transform.scales)]
                        for row in values]
    if derived is not None:
        try:
            pixels = [transform.data_to_pixel(row) for row in derived]
            for pixel in pixels:
                check_pixel(pixel, system)
            result["pixels"] = pixels
        except (ArithmeticError, ValueError):
            result["warning"] = "Preview only. Derived points exceed the calibrated image or axis domain."
    return result
