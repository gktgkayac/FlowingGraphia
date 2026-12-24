"""Axis codecs and reversible transforms. Pixel Y increases downwards."""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
import re

import numpy as np

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def number(value):
    try:
        result = float(value)
    except (TypeError, ValueError):
        raise ValueError("Enter a numeric reference value.") from None
    if not math.isfinite(result):
        raise ValueError("Values must be finite.")
    return result


def encode(value, scale):
    if scale == "date" and isinstance(value, str):
        try:
            stamp = datetime.fromisoformat(value.strip())
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=timezone.utc)
            return (stamp - EPOCH).total_seconds()
        except ValueError:
            raise ValueError("Use an ISO date/time, e.g. 2025-01-31T12:30.") from None
    if scale == "dms" and isinstance(value, str):
        parts = re.sub(r"""[°:'"′″]""", " ", value.strip()).split()
        if len(parts) == 3:
            degrees, minutes, seconds = map(number, parts)
            if not (degrees.is_integer() and minutes.is_integer()
                    and 0 <= minutes < 60 and 0 <= seconds < 60):
                raise ValueError("Use whole degrees and minutes, with minutes and seconds below 60.")
            return math.copysign(abs(degrees) + minutes / 60 + seconds / 3600, degrees)
        if len(parts) != 1:
            raise ValueError("Use decimal degrees or D:M:S.")
        value = parts[0]
    result = number(value)
    if scale == "log":
        if result <= 0:
            raise ValueError("Logarithmic values must be positive.")
        return math.log(result)
    return result


def decode(value, scale):
    result = math.exp(value) if scale == "log" else float(value)
    if scale == "log" and result == 0:
        raise ValueError("Outside logarithmic range.")
    return number(result)


def display(value, scale):
    if scale == "date":
        return (EPOCH + timedelta(seconds=value)).isoformat().replace("+00:00", "Z")
    if scale == "dms":
        degrees, rest = divmod(round(abs(value) * 3600, 6), 3600)
        minutes, seconds = divmod(rest, 60)
        sign = "-" if value < 0 else ""
        return f"{sign}{int(degrees)}°{int(minutes)}′{seconds:.6f}″"
    return f"{value:.10g}"


@dataclass
class Transform:
    origin: np.ndarray
    offset: np.ndarray
    matrix: np.ndarray
    scales: tuple = ("linear", "linear")
    polar_unit: str = ""

    def pixel_to_data(self, pixel):
        values = self.offset + self.matrix @ (np.asarray(pixel) - self.origin)
        if self.polar_unit:
            x, y = values
            angle = math.atan2(y, x) % math.tau
            if min(angle, math.tau - angle) < 1e-15:
                angle = 0.0
            return [number(math.hypot(x, y)), math.degrees(angle) if self.polar_unit == "deg" else angle]
        return [decode(v, s) for v, s in zip(values, self.scales)]

    def data_to_pixel(self, data):
        if self.polar_unit:
            radius, angle = map(number, data)
            if radius < 0:
                raise ValueError("Radius cannot be negative.")
            if self.polar_unit == "deg":
                angle = math.radians(angle)
            values = radius * np.array([math.cos(angle), math.sin(angle)])
        else:
            values = np.array([encode(v, s) for v, s in zip(data, self.scales)])
        pixel = self.origin + np.linalg.solve(self.matrix, values - self.offset)
        return [number(v) for v in pixel]

    def labels(self, values):
        labels = [display(v, s) for v, s in zip(values, self.scales)]
        if self.polar_unit:
            labels[1] += "°" if self.polar_unit == "deg" else " rad"
        return labels
