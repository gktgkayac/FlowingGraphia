import hashlib
import json
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field

from .digitization import Curve
from .analysis import Dataset, calibrated
from .curve_comparison import compare, paths
from .model_fitting import MODELS, discover

Model = Literal["linear", "quadratic", "cubic", "exponential", "logarithmic", "power", "sinusoidal"]


class Settings(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=2)
    models: list[Model] = Field(default_factory=list, max_length=len(MODELS))


class Study(Settings):
    fingerprint: str
    result: dict


class Science(Dataset, Settings):
    curves: list[Curve] = Field(min_length=1, max_length=2)


def fingerprint(request, models):
    curves = request.curves
    system = request.systems[curves[0].system]
    source = [system.mode, system.sx, system.sy, system.width, system.height,
              [[p.x, p.y, p.a, p.b] for p in system.points], models, [c.model_dump(include={
        "id", "system", "points", "lines", "breaks"}) for c in curves]]
    if system.xUnit or system.yUnit:
        source.append([system.xUnit,system.yUnit])
    if any(c.kind == "function" for c in curves):
        source.append([c.kind for c in curves])
    return hashlib.sha256(json.dumps(source, sort_keys=True).encode()).hexdigest()


def run(request):
    curves = request.curves
    if request.ids != [c.id for c in curves] or len(set(request.ids)) != len(curves):
        raise ValueError("Select distinct curves.")
    system = request.systems.get(curves[0].system)
    if not system or any(c.system != curves[0].system for c in curves):
        raise ValueError("Select curves with the same calibration and units.")
    if system.mode == "polar" or "date" in (system.sx, system.sy):
        raise ValueError("Use numeric Cartesian coordinates. Polar and date axes are unsupported.")
    models = request.models
    if len(curves) == 1:
        if "models" not in request.model_fields_set:
            models = list(MODELS)
        if not models or len(set(models)) != len(models):
            raise ValueError("Select at least one model and select each family only once.")
    with np.errstate(over="raise", invalid="raise", divide="raise"):
        calibrated_curves = [calibrated(c, request) for c in curves]
        samples = [values for values, _ in calibrated_curves]
        if not all(np.isfinite(s).all() for s in samples):
            raise ValueError("Non-finite calibrated coordinates.")
        if len(curves) == 1:
            if curves[0].breaks:
                raise ValueError("Choose a single continuous path or scatter series.")
            dx = np.diff(samples[0][:, 0])
            if curves[0].kind == "relation" and curves[0].lines and np.any(dx > 0) and np.any(dx < 0):
                raise ValueError("The connected curve reverses direction in X.")
            resolution = 0.
            if system.sy == "linear" and curves[0].extraction and curves[0].extraction.method in ("color", "segment"):
                resolution = abs(calibrated_curves[0][1].matrix[1, 1])
            result = discover(samples[0], models, y_resolution=resolution)
        else:
            result = compare(*(paths(s, c) for s, c in zip(samples, curves)))
    json.dumps(result, allow_nan=False)
    return Study(ids=request.ids, models=models, fingerprint=fingerprint(request, models), result=result)


def refresh(page, width, height):
    curves = {c.id: c for c in page.drawing.curves}
    systems = {s.id: s.model_copy(update={"width": width, "height": height}) for s in page.systems}
    for key, count in [("discovery", 1), ("comparison", 2)]:
        saved = getattr(page, key)
        if not saved:
            continue
        setattr(page, key, None)
        if len(saved.ids) != count or not all(i in curves for i in saved.ids):
            continue
        try:
            request = Science(systems=systems, curves=[curves[i] for i in saved.ids],
                              ids=saved.ids, models=saved.models)
            if key == "discovery" and page.modelSelection is not None and saved.models != page.modelSelection:
                continue
            # Replay exactly the saved selection after validating the source.
            if request.curves[0].system in systems and fingerprint(request, saved.models) == saved.fingerprint:
                setattr(page, key, run(request))
        except (ValueError, ArithmeticError, np.linalg.LinAlgError):
            continue
