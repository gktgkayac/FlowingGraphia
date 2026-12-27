"""Stateless edits. Only pixel positions enter the undo history."""
from typing import Literal
from uuid import uuid4

import numpy as np
from pydantic import BaseModel, Field, FiniteFloat

from .calibration import Calibration, Value, calibrate
from .extraction import MAX_POINTS
from .processing import Settings
from .workspace import Marker

LIMIT = 25
Pixel = tuple[FiniteFloat, FiniteFloat]
COLORS = ["#d52f62", "#007c85", "#315bd6", "#b15b00"]


class DataOptions(BaseModel):
    order: Literal["original", "asc", "desc"] = "original"
    duplicates: Literal["keep", "reject", "first", "mean"] = "keep"
    precision: int = Field(default=10, ge=1, le=17)


class FitOptions(BaseModel):
    method: Literal["none", "linear", "cubic", "polynomial"] = "none"
    degree: int = Field(default=2, ge=1, le=12)
    samples: int = Field(default=101, ge=2, le=5000)


class Derivation(BaseModel):
    source: str = Field(max_length=100)
    fit: FitOptions
    options: DataOptions


class Curve(BaseModel):
    id: str = Field(default_factory=lambda: uuid4().hex)
    name: str = Field(min_length=1, max_length=100)
    system: str
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    marker: Marker = "circle"
    visible: bool = True
    lines: bool = False
    kind: Literal["function", "relation"] = "relation"
    size: int = Field(default=10, ge=4, le=20)
    stroke: int = Field(default=2, ge=1, le=6)
    dashed: bool = False
    pattern: Literal["normal","dot","dash-dot"] = "normal"
    markers: bool = True
    points: list[Pixel] = []
    breaks: list[int] = []
    extraction: Settings | None = None
    derived: Derivation | None = None
    manual: bool = False
    operations: list[str] = Field(default_factory=list, max_length=50)


class Drawing(BaseModel):
    curves: list[Curve] = []
    active: int = Field(default=0, ge=0)


class History(BaseModel):
    current: Drawing = Drawing()
    past: list[Drawing] = Field(default_factory=list, max_length=LIMIT)
    future: list[Drawing] = Field(default_factory=list, max_length=LIMIT)


class Edit(BaseModel):
    systems: dict[str, Calibration]
    history: History = History()
    action: Literal["refresh", "create", "select", "duplicate", "deleteCurve", "update", "extract", "reorder",
                    "add", "move", "edit", "delete", "clear", "up", "down", "undo", "redo"]
    index: int = Field(default=0, ge=0)
    selected: list[int] = []
    pixel: Pixel | None = None
    axis: Literal[0, 1] = 0
    value: Value = ""
    changes: dict = {}
    marker: Marker = "circle"
    size: int = Field(default=10, ge=4, le=20)
    stroke: int | None = Field(default=None, ge=1, le=6)
    kind: Literal["function", "relation"] | None = None
    dashed: bool | None = None
    pattern: Literal["normal", "dot", "dash-dot"] | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    system: str = ""
    paths: list[list[Pixel]] = Field(default_factory=list, max_length=MAX_POINTS)
    replace_id: str | None = None
    confirmed: bool = False
    connect: bool = True
    extraction: Settings | None = None
    derived: Derivation | None = None


def mapping(curve, systems):
    if curve.system not in systems:
        raise ValueError("Choose a coordinate system. The previous one was removed.")
    return calibrate(systems[curve.system])


def check_pixel(point, system):
    x, y = point
    if not (0 <= x < system.width and 0 <= y < system.height):
        raise ValueError("Keep every point inside the image.")


def change_points(curve, request):
    points = curve.points
    selected = sorted(set(request.selected))
    action = request.action
    if action not in ("add", "clear") and (
            not selected or selected[0] < 0 or selected[-1] >= len(points)):
        raise ValueError("Select valid points first.")
    if action == "clear":
        points.clear()
        curve.breaks.clear()
        curve.extraction = curve.derived = None
        curve.manual = False
        return []
    if action == "delete":
        if curve.breaks:
            shifted = np.array(curve.breaks) - np.searchsorted(selected, curve.breaks)
            curve.breaks = np.unique(shifted[(shifted > 0) & (shifted < len(points) - len(selected))]).tolist()
        for i in reversed(selected):
            points.pop(i)
        return []
    if action in ("up", "down"):
        step = -1 if action == "up" else 1
        if selected[0] + step < 0 or selected[-1] + step >= len(points):
            return selected
        for i in selected if step < 0 else reversed(selected):
            points[i], points[i + step] = points[i + step], points[i]
        return [i + step for i in selected]

    transform = mapping(curve, request.systems)
    if action == "add":
        if not curve.visible or request.pixel is None:
            raise ValueError("Show the curve and click inside the image.")
        selected = [len(points)]
        if not points:
            curve.manual = True
            curve.extraction = curve.derived = None
        points.append(request.pixel)
    for i in selected:
        if action == "move":
            if request.pixel is None:
                raise ValueError("A pixel displacement is required.")
            dx, dy = request.pixel
            points[i] = (points[i][0] + dx, points[i][1] + dy)
        elif action == "edit":
            pair = transform.pixel_to_data(points[i])
            pair[request.axis] = request.value
            points[i] = tuple(transform.data_to_pixel(pair))
        check_pixel(points[i], request.systems[curve.system])
        transform.labels(transform.pixel_to_data(points[i]))
    return selected


def accept_extraction(drawing, request):
    paths = request.paths
    if not paths or not all(paths) or sum(map(len, paths)) > MAX_POINTS:
        raise ValueError("Preview between 1 and 5,000 points before applying.")
    if request.replace_id is not None:
        index = next((i for i, c in enumerate(drawing.curves) if c.id == request.replace_id), None)
        if index is None or not request.confirmed:
            raise ValueError("Confirm the target curve before replacing its points.")
        drawing.active = index
        curve = drawing.curves[index]
    else:
        apply_edit(drawing, request.model_copy(update={"action": "create"}))
        curve = drawing.curves[drawing.active]
    transform = mapping(curve, request.systems)
    if request.extraction and request.derived:
        raise ValueError("Choose a single data source.")
    curve.manual = False
    curve.extraction = request.extraction
    curve.derived = request.derived
    curve.points = []
    curve.breaks = []
    curve.visible = True
    curve.lines = request.connect
    for path in paths:
        if curve.points and request.connect:
            curve.breaks.append(len(curve.points))
        for pixel in path:
            check_pixel(pixel, request.systems[curve.system])
            transform.labels(transform.pixel_to_data(pixel))
            curve.points.append(pixel)
    return []


def apply_edit(drawing, request):
    curves = drawing.curves
    action = request.action
    if action == "extract":
        return accept_extraction(drawing, request)
    if action == "create":
        if request.system not in request.systems:
            raise ValueError("Choose a coordinate system first.")
        n = len(curves) + 1
        while any(c.name == f"Curve {n}" for c in curves):
            n += 1
        curves.append(Curve(
            name=f"Curve {n}",
            system=request.system,
            marker=request.marker,
            size=request.size,
            color=request.color or COLORS[len(curves) % len(COLORS)],
            stroke=request.stroke if request.stroke is not None else 2,
            kind=request.kind or "relation",
            dashed=request.dashed if request.dashed is not None else False,
            pattern=request.pattern or "normal",
        ))
        drawing.active = len(curves) - 1
        return []
    if action == "select":
        if request.index >= len(curves):
            raise ValueError("Unknown curve.")
        drawing.active = request.index
        return []
    if drawing.active >= len(curves):
        raise ValueError("Create a curve first.")
    curve = curves[drawing.active]
    if action == "reorder":
        if request.index >= len(curves):
            raise ValueError("Invalid curve position.")
        curves.insert(request.index, curves.pop(drawing.active))
        drawing.active = request.index
    elif action == "duplicate":
        copy = curve.model_copy(deep=True)
        copy.id = uuid4().hex
        copy.name = curve.name[:95] + " copy"
        copy.color = COLORS[len(curves) % len(COLORS)]
        curves.append(copy)
        drawing.active = len(curves) - 1
    elif action == "deleteCurve":
        curves.pop(drawing.active)
        drawing.active = max(0, drawing.active - 1)
    elif action == "update":
        changes = request.changes
        if changes.keys() - {"name", "color", "marker", "lines", "visible", "system",
                             "kind", "size", "stroke", "dashed", "markers", "pattern"}:
            raise ValueError("Unknown curve setting.")
        if "system" in changes and changes["system"] not in request.systems:
            raise ValueError("Unknown coordinate system.")
        try:
            updated = Curve.model_validate({**curve.model_dump(), **changes})
        except ValueError:
            raise ValueError("Check the curve name, marker and color.") from None
        updated.name = updated.name.strip()
        if not updated.name:
            raise ValueError("Enter a curve name.")
        curves[drawing.active] = updated
    else:
        return change_points(curve, request)
    return []


def draw_rows(drawing, systems):
    if not drawing.curves:
        return {"rows": []}
    if drawing.active >= len(drawing.curves):
        raise ValueError("Unknown active curve.")
    curve = drawing.curves[drawing.active]
    try:
        transform = mapping(curve, systems)
    except (ValueError, ArithmeticError, np.linalg.LinAlgError) as error:
        return {"rows": [], "warning": str(error)}
    rows = []
    for pixel in curve.points:
        try:
            check_pixel(pixel, systems[curve.system])
            data = transform.pixel_to_data(pixel)
            rows.append({"data": data, "labels": transform.labels(data)})
        except (ValueError, ArithmeticError):
            rows.append(None)
    if curve.kind == "function" and all(rows):
        xs = [row["data"][0] for row in rows]
        if len(set(xs)) != len(xs):
            return {"rows": rows, "warning": "Repeated X. Check for multiple Y values or use Relation."}
    return {"rows": rows}


def record_operation(curve, request):
    action = request.action
    if action == "extract":
        if request.extraction:
            action = "Automatic extraction · " + request.extraction.method
        elif request.derived:
            action = "Derived · " + request.derived.fit.method
        else:
            action = "Points loaded"
    elif action == "update":
        action = "Updated " + ", ".join(request.changes)
    else:
        action = {"reorder": "Curve reordered", "add": "Manual point added",
                  "create": "Curve created", "duplicate": "Curve duplicated",
                  "clear": "Points cleared", "up": "Moved up", "down": "Moved down",
                  "delete": "Points deleted", "edit": "Coordinates edited", "move": "Points moved"}[action]
    curve.operations = [*curve.operations[-49:], f"{action} · {len(curve.points)} points"]


def digitize(request):
    # Snapshots are immutable. Copy only the stack lists and the edited drawing.
    previous = request.history
    history = History(current=previous.current, past=previous.past, future=previous.future)
    selected = []
    if request.action in ("undo", "redo"):
        source, target = history.past, history.future
        if request.action == "redo":
            source, target = target, source
        if source:
            target.append(history.current)
            del target[:-LIMIT]
            history.current = source.pop()
    elif request.action != "refresh":
        drawing = history.current.model_copy(deep=True)
        selected = apply_edit(drawing, request)
        if request.action != "select" and drawing != history.current:
            if request.action != "deleteCurve":
                record_operation(drawing.curves[drawing.active], request)
            history.past.append(history.current)
            del history.past[:-LIMIT]
            history.future.clear()
        history.current = drawing
    return {"history": history, "selected": selected, **draw_rows(history.current, request.systems)}
