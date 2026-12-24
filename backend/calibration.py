"""Build a transform from a JSON-compatible set of image references."""
import math
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field, FiniteFloat

from .coordinates import Transform, encode, number

Scale = Literal["linear", "log", "date", "dms"]
Value = str | FiniteFloat
REQUIRED = {"cartesian": 3, "floating": 4, "polar": 2, "bar": 2}


class Point(BaseModel):
    x: FiniteFloat
    y: FiniteFloat
    a: Value = ""
    b: Value = ""


class Calibration(BaseModel):
    name: str
    mode: Literal["cartesian", "floating", "polar", "bar"]
    sx: Scale = "linear"
    sy: Scale = "linear"
    unit: Literal["deg", "rad"] = "deg"
    clockwise: bool = False
    xUnit: str = Field(default="", max_length=28)
    yUnit: str = Field(default="", max_length=28)
    points: list[Point] = Field(max_length=4)
    width: int = Field(gt=0)
    height: int = Field(gt=0)


class QueryCalibration(BaseModel):
    system: Calibration
    pixel: tuple[FiniteFloat, FiniteFloat] | None = None
    data: tuple[Value, Value] | None = None


def independent(rows):
    # Normalize each row so changing units does not affect the angle test.
    lengths = np.hypot(rows[:, 0], rows[:, 1])
    if np.any(lengths == 0) or abs(np.linalg.det(rows / lengths[:, None])) < 1e-12:
        raise ValueError("Singular calibration. Avoid collinear points or parallel axes.")


def cartesian(system, pixels):
    scales = system.sx, system.sy
    data = np.array([[encode(p.a, system.sx), encode(p.b, system.sy)] for p in system.points])
    basis = pixels[1:] - pixels[0]
    delta = data[1:] - data[0]
    independent(basis)
    independent(delta.T)
    matrix = np.linalg.solve(basis, delta).T
    return Transform(pixels[0], data[0], matrix, scales)


def floating(system, pixels):
    # Each dual basis row measures distance along one axis ignoring the other.
    basis = np.array([pixels[1] - pixels[0], pixels[3] - pixels[2]])
    independent(basis)
    p, q, r, s = system.points
    x, x2 = encode(p.a, system.sx), encode(q.a, system.sx)
    y, y2 = encode(r.b, system.sy), encode(s.b, system.sy)
    if x == x2 or y == y2:
        raise ValueError("Each axis needs two distinct tick values.")
    matrix = np.linalg.solve(basis, np.diag([x2 - x, y2 - y])).T
    offset = np.array([x, y + matrix[1] @ (pixels[0] - pixels[2])])
    return Transform(pixels[0], offset, matrix, (system.sx, system.sy))


def radial_or_bar(system, pixels):
    end = system.points[1]
    length = number(end.a)
    if length <= 0:
        raise ValueError("Enter a positive radius or bar length.")
    dx, dy = pixels[1] - pixels[0]
    polar = system.mode == "polar"
    sign = 1 if polar and system.clockwise else -1
    matrix = np.array([[dx, dy], [-sign * dy, sign * dx]]) * (length / (dx*dx + dy*dy))
    if polar:
        angle = number(end.b)
        if system.unit == "deg":
            angle = math.radians(angle)
        c, s = math.cos(angle), math.sin(angle)
        matrix = np.array([[c, -s], [s, c]]) @ matrix
    return Transform(pixels[0], np.zeros(2), matrix, polar_unit=system.unit if polar else "")


def calibrate(system):
    if not system.name.strip():
        raise ValueError("Enter a coordinate system name.")
    pixels = np.array([(p.x, p.y) for p in system.points])
    for x, y in pixels:
        if not (0 <= x < system.width and 0 <= y < system.height):
            raise ValueError("Place references inside the image.")
    if len(set(map(tuple, pixels))) != len(pixels):
        raise ValueError("Duplicate pixel positions. Move one reference.")
    required = REQUIRED[system.mode]
    if len(pixels) != required:
        raise ValueError(f"Place {required} references ({len(pixels)} placed).")
    if system.mode == "cartesian":
        transform = cartesian(system, pixels)
    elif system.mode == "floating":
        transform = floating(system, pixels)
    else:
        transform = radial_or_bar(system, pixels)
    independent(transform.matrix)
    return transform


def evaluate(query):
    try:
        with np.errstate(over="raise", invalid="raise", divide="raise"):
            transform = calibrate(query.system)
            result = {"status": "Calibrated"}
            if query.pixel is not None:
                result["data"] = transform.pixel_to_data(query.pixel)
                result["labels"] = transform.labels(result["data"])
            if query.data is not None:
                result["pixel"] = transform.data_to_pixel(query.data)
            return result
    except (ValueError, OverflowError, FloatingPointError, np.linalg.LinAlgError) as error:
        return {"status": "Invalid", "error": str(error)}
