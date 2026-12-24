"""Prepare a separate, full-resolution foreground mask for the selected region."""
import base64
from io import BytesIO
from typing import Literal

import cv2
import numpy as np
from PIL import Image
from pydantic import BaseModel, Field

from .images import validate_size

Box = tuple[int, int, int, int]
Location = tuple[int, int]
DEFAULT_MINIMUM = 8
SQUARED_BYTE = np.arange(256, dtype=np.float32) ** 2


class Settings(BaseModel):
    method: Literal["mask", "color", "segment", "match", "contours", "points"] = "color"
    roi: Box | None = None
    reference: Box | None = None
    seed: Location | None = None
    pick: Location | None = None
    color: str | None = Field(default=None, pattern="^#[a-fA-F0-9]{6}$")
    tolerance: int = Field(default=45, ge=0, le=442)
    threshold: int = Field(default=180, ge=0, le=255)
    light: bool = False
    grid: int = Field(default=0, ge=0, le=4096)
    noise: int = Field(default=0, ge=0, le=4)
    minimum: int = Field(default=DEFAULT_MINIMUM, ge=1, le=1000000)
    spacing: int = Field(default=8, ge=1, le=500)
    similarity: float = Field(default=.85, ge=.1, le=1)


def read_preview(data):
    with Image.open(BytesIO(data), formats=["PNG"]) as image:
        validate_size(*image.size)
        if image.mode in ("RGBA", "LA") or "transparency" in image.info:
            rgba = image.convert("RGBA")
            background = Image.new("RGB", image.size, "white")
            background.paste(rgba, mask=rgba.getchannel("A"))
            image = background
        if image.mode == "I;16":
            return cv2.cvtColor((np.asarray(image) >> 8).astype("uint8"), cv2.COLOR_GRAY2RGB)
        return np.asarray(image.convert("RGB"))


def checked_box(box, width, height):
    x, y, right, bottom = box or (0, 0, width, height)
    if not (0 <= x < right <= width and 0 <= y < bottom <= height):
        raise ValueError("Draw a nonempty rectangle inside the image.")
    return x, y, right, bottom


def remove_grid(mask, length):
    if length < 5:
        raise ValueError("Use a grid length of at least 5 pixels.")
    result = mask.copy()
    # Odd kernels keep the opening centered on the original line.
    length |= 1
    for shape, repair in [((1, length), (3, 1)), ((length, 1), (1, 3))]:
        lines = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones(shape, np.uint8),
                                 borderType=cv2.BORDER_CONSTANT, borderValue=0)
        # Thick horizontal/vertical runs can be tangents of the data curve.
        thick = cv2.morphologyEx(lines, cv2.MORPH_OPEN, np.ones(repair, np.uint8))
        result[lines > thick] = 0
        # Restore crossings perpendicular to the removed lines only.
        restored = cv2.morphologyEx(result, cv2.MORPH_CLOSE, np.ones(repair, np.uint8))
        result = cv2.bitwise_and(restored, mask)
    return result


def foreground(rgb, settings):
    if settings.color:
        target = tuple(bytes.fromhex(settings.color[1:]))
        delta = cv2.absdiff(rgb, (*target, 0))
        squared = cv2.transform(cv2.LUT(delta, SQUARED_BYTE), np.ones((1, 3), np.float32))
        mask = cv2.compare(squared, settings.tolerance ** 2, cv2.CMP_LE)
    else:
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        mode = cv2.THRESH_BINARY if settings.light else cv2.THRESH_BINARY_INV
        mask = cv2.threshold(gray, settings.threshold, 255, mode)[1]
    if settings.grid:
        mask = remove_grid(mask, settings.grid)
    if settings.noise:
        mask = cv2.medianBlur(mask, 2 * settings.noise + 1)
    return mask


def filter_components(mask, minimum, seed):
    # Count with a label image first, avoiding a statistics array per noise speck.
    count, labels = cv2.connectedComponents(mask, connectivity=8)
    sizes = np.bincount(labels.ravel(), minlength=count)
    keep = sizes >= minimum
    keep[0] = False
    if seed is not None:
        x, y = seed
        if not (0 <= x < mask.shape[1] and 0 <= y < mask.shape[0]):
            raise ValueError("Choose a segment inside the region.")
        label = labels[y, x]
        if not keep[label]:
            raise ValueError("Click a foreground segment or lower the minimum size.")
        return cv2.compare(labels, int(label), cv2.CMP_EQ)
    if np.count_nonzero(keep) > 10000:
        raise ValueError("Too many components. Increase minimum size or narrow the region.")
    return keep.astype(np.uint8)[labels] * 255


def preview_png(mask):
    encoded = cv2.imencode(".png", cv2.bitwise_not(mask))[1]
    return "data:image/png;base64," + base64.b64encode(encoded).decode("ascii")
