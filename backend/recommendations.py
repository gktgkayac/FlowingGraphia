"""Deterministic, region-specific suitability rules, not probability estimates."""
from hashlib import sha256
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field, FiniteFloat, model_validator

from .extraction import color_mask
from .processing import Box, Settings, checked_box, foreground, read_preview, filter_components

# Each row sums to 100. Features are clamped to [0,1] before weighting.
WEIGHTS = {
    "color": dict(separation=45, continuity=30, contrast=15, clean=10),
    "segment": dict(continuity=60, contrast=20, clean=15, monochrome=5),
    "match": dict(similarity=55, repeats=20, compact=10, contrast=10, clean=5),
    "contours": dict(compact=40, contrast=20, clean=15, isolation=15, varied=10),
}
MIN_SCORE = 55
MIN_CONTRAST = 18
MAX_NOISE = .24
MAX_EDGES = .32
MAX_COVERAGE = .55
MAX_COMPONENTS = 2000
GRID_COVERAGE = .60
MIN_GRID_STROKES = 4
MIN_COLOR_DISTANCE = 38
MAX_ANALYSIS = 2_000_000
MIN_NOISE_FOR_MEDIAN = .025
MIN_RETAINED_INK = .7
Method = Literal["color", "segment", "match", "contours"]


class Suggestion(BaseModel):
    method: Method
    score: int = Field(ge=0, le=100)
    reason: str
    settings: Settings
    requires: list[Literal["marker", "region", "color"]]


class Report(BaseModel):
    version: Literal[1] = 1
    fingerprint: str = Field(pattern="^[a-f0-9]{64}$")
    roi: Box | None
    metrics: dict[str, FiniteFloat] = Field(max_length=20)
    background: str = Field(pattern="^#[0-9a-f]{6}$")
    colors: list[str] = Field(max_length=5)
    ranked: list[Suggestion] = Field(min_length=4, max_length=4)
    manual: str | None
    applied: Literal["manual", "color", "segment", "match", "contours"] | None = None
    applied_settings: Settings | None = None

    @model_validator(mode="after")
    def validate_methods(self):
        if {item.method for item in self.ranked} != set(WEIGHTS):
            raise ValueError("Invalid recommendation methods.")
        for item in self.ranked:
            expected = ("contours", "points") if item.method == "contours" else (item.method,)
            if item.settings.method not in expected or item.settings.roi != self.roi:
                raise ValueError("Inconsistent recommendation settings.")
        return self


def fingerprint(rgb):
    return sha256(memoryview(rgb)).hexdigest()


def unit(value):
    return float(np.clip(value, 0, 1))


def palette(rgb):
    # Quantized bins for speed, actual source pixels for the picker.
    pixels = rgb.reshape(-1, 3)
    bins = (pixels >> 4).astype(np.int32) @ np.array([256, 16, 1], np.int32)
    counts = np.bincount(bins, minlength=4096)
    top = counts.argsort()[::-1][:32]
    colors = []
    for index in top:
        if counts[index] < max(4, len(pixels) * .00015) and colors:
            break
        sample = pixels[np.argmax(bins == index)].astype(float)
        if colors and (np.ptp(sample) < 32 or
                       min(np.linalg.norm(sample - c) for c in colors) < MIN_COLOR_DISTANCE):
            continue
        colors.append(sample)
        if len(colors) == 6:
            break
    background, *targets = colors
    distance = min(np.linalg.norm(targets[0] - c) for c in [background, *targets[1:]]) if targets else 0
    codes = ["#" + c.astype(np.uint8).tobytes().hex() for c in colors]
    return codes[0], codes[1:], float(distance)


def grid_lines(gray):
    # Detect long horizontal and vertical strokes even when Otsu excludes pale grid ink.
    delta = cv2.absdiff(gray, int(np.median(gray)))
    ink = delta > 12
    def runs(axis):
        dense = ink.mean(axis=axis) >= GRID_COVERAGE
        return int(np.count_nonzero(np.diff(np.r_[0, dense.astype(int)]) == 1))
    return runs(0) + runs(1)


def separate_grid_ink(gray, threshold, light):
    # A second split inside the foreground can isolate dark data from pale
    # grid ink before morphology cuts a one-pixel trace at every crossing.
    ink = gray[gray > threshold] if light else gray[gray <= threshold]
    if len(ink) < 16 or np.ptp(ink) < MIN_CONTRAST:
        return threshold
    split, _ = cv2.threshold(ink, 0, 255, cv2.THRESH_OTSU)
    low, high = ink[ink <= split], ink[ink > split]
    if min(len(low), len(high)) < max(8, len(ink) * .01):
        return threshold
    return (float(low.mean()) + float(high.mean())) / 2


def components(mask):
    # Avoid allocating a large stats table for unstructured noise.
    try:
        clean = filter_components(mask, 4, None)
    except ValueError:
        return 10001, 0., 0., 0., 0.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(clean)
    if count == 1:
        return 0, 0., 0., 0., 0.
    stats = stats[1:]
    x, y, w, h, area = stats.T
    fill = area / (w * h)
    aspect = np.minimum(w, h) / np.maximum(w, h)
    compact = (aspect > .48) & (fill > .32)
    # Long thin spans and sparse curved traces both indicate continuity.
    span = np.maximum(w / mask.shape[1], h / mask.shape[0])
    trace = np.clip(span / .45, 0, 1) * np.clip((1 - aspect * fill) / .75, 0, 1)
    continuity = float(np.average(trace, weights=area))
    ids = np.flatnonzero(compact)[:128]
    similarity = 0.
    if len(ids) >= 2:
        silhouettes = []
        for i in ids:
            cut = labels[y[i]:y[i]+h[i], x[i]:x[i]+w[i]] == i+1
            silhouettes.append(cv2.resize(cut.astype(np.float32), (16, 16), interpolation=cv2.INTER_AREA))
        shapes = np.stack(silhouettes)
        differences = np.abs(shapes - np.median(shapes, axis=0)).mean(axis=(1, 2))
        size = area[ids] / np.median(area[ids])
        similarity = float(np.mean((1 - differences) * np.minimum(size, 1 / size)) * compact.mean())
    return count-1, continuity, float(compact.mean()), similarity, float(np.median(area))


def trace_colors(region, background, palette_colors):
    """Prefer long, thin traces over text, borders and antialiased color variants."""
    bg = np.array(list(bytes.fromhex(background[1:])), dtype=float)
    targets = []
    for code in palette_colors:
        rgb = np.array(list(bytes.fromhex(code[1:])), dtype=float)
        delta = rgb - bg
        distance = np.linalg.norm(delta)
        if np.ptp(rgb) < 52 or distance < 65:
            continue
        mask = foreground(region, Settings(color=code, tolerance=40))
        # A frame can span the entire image but lives only on its edges.
        h, w = mask.shape
        margin = max(1, min(h, w) // 100)
        inner = mask[margin:h-margin, margin:w-margin]
        if not inner.size or cv2.countNonZero(inner) > .15 * inner.size:
            continue
        _, continuity, compact, _, _ = components(inner)
        if continuity < .55 or compact > .5:
            continue
        targets.append((continuity * distance, code, delta / distance))
    distinct = []
    for _, code, direction in sorted(targets, reverse=True):
        if not any(direction @ other > .99 for _, other in distinct):
            distinct.append((code, direction))
    return [code for code, _ in distinct]


def trace_preview(region, settings):
    """Inspect the actual pre-thinning mask without rendering a PNG or tracing paths."""
    try:
        mask = color_mask(region, settings)
    except ValueError:  # component limit, leave selection to the user
        return None
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if count <= 1 or count-1 > MAX_COMPONENTS:
        return None
    # Compare only isolated fragments shorter than one sampling interval.
    # Nearby dots/dashes, closed outlines and longer components are protected.
    isolated = np.zeros(count, bool)
    gap = settings.spacing
    for i, (x, y, w, h, area) in enumerate(stats[1:], 1):
        if max(w, h) >= gap or area < w*h:
            continue
        nearby = labels[max(0, y-gap):y+h+gap, max(0, x-gap):x+w+gap]
        isolated[i] = not np.any((nearby != 0) & (nearby != i))
    protected = (mask != 0) & ~isolated[labels]
    if not protected.any():
        return None
    return protected, int(isolated.sum()), count-1


def trace_settings(region, common, noise, *, preview, single_target):
    # Use the same area floor and sampling density as direct extraction.
    # Median component size can describe noise rather than the target stroke.
    settings = Settings(roi=common.roi, color=common.color)
    if not preview:
        return settings, ""
    baseline = trace_preview(region, settings)
    if baseline is None:
        return settings, " Check the target in Studio before tracing."
    protected, debris, count = baseline
    if debris and single_target:
        # Keep shared defaults when switching between several trace colors.
        # Otherwise try a tighter band based on the actual stroke's RGB spread.
        target = np.array(list(bytes.fromhex(settings.color[1:])), dtype=np.int32)
        delta = region[protected] - target
        spread = np.sqrt(np.max(np.sum(delta*delta, axis=1)))
        tolerance = int(np.ceil((spread + settings.tolerance)/2))
        trials = []
        if tolerance < settings.tolerance:
            trials.append(settings.model_copy(update={"tolerance": tolerance}))
        if noise > MIN_NOISE_FOR_MEDIAN:
            trials.append(settings.model_copy(update={"noise": 1}))
        for trial in trials:
            candidate = trace_preview(region, trial)
            # Exact support preserves coverage, continuity and every genuine
            # gap. A smaller component count alone could reward merged traces.
            if candidate is not None and candidate[1] < debris and np.array_equal(candidate[0], protected):
                settings = trial
                _, debris, count = candidate
    suffix = "component" if count == 1 else "components"
    return settings, f" Filtered mask: {count} {suffix}, {debris} isolated short marks."


def rank(metrics, colors, common, needs_region, manual, color_preview=None):
    m = metrics
    count = m["Components"]
    separation = m["Color separation"]
    continuity = m["Continuity"] / 100
    similarity = m["Marker similarity"] / 100
    compact = m["Compact shapes"] / 100
    features = dict(separation=unit(separation / 150), continuity=continuity,
                    contrast=unit(m["Contrast"] / 120), monochrome=float(not colors),
                    clean=unit(1 - m["Noise"] / (100 * MAX_NOISE)), similarity=similarity,
                    repeats=unit((count-1) / 3) * compact, compact=compact,
                    isolation=unit(1 - m["Foreground"] / 55), varied=1 - similarity)
    reasons = {
        "color": (f"{colors[0]} is {separation:.0f} RGB units from its nearest palette competitor."
                  if colors else "No distinct chromatic target. Pick a foreground color manually."),
        "segment": f"{continuity:.0%} trace continuity across {count} components. "
                   + ("Long connected spans favor tracing." if continuity >= .5 else "Short or fragmented spans limit tracing."),
        "match": f"{similarity:.0%} shape and size similarity among {count} components. "
                 + ("Repeated markers favor matching." if similarity >= .7 else "Weak evidence for repeated markers."),
        "contours": f"{compact:.0%} compact components, {m['Foreground']:.1f}% foreground. "
                    + ("Use isolated centers." if compact >= .5 else "Outlines may trace both sides of a stroke."),
    }
    ranked = []
    for method, weights in WEIGHTS.items():
        score = sum(weight * features[key] for key, weight in weights.items())
        requires = ["region"] if needs_region else []
        settings = common.model_copy()
        settings.method = method
        reason = reasons[method]
        if method == "color" and not colors:
            score = 0
            requires.append("color")
        if method == "color":
            settings = Settings(roi=common.roi, color=common.color)
            if color_preview:
                settings, summary = color_preview
                reason = f"{colors[0]} follows a long trace with {separation:.0f} RGB units of separation." + summary
        if method == "match":
            requires.append("marker")
            if count < 2 or similarity < .25:
                score *= .25
        if method == "contours" and compact >= .5:
            settings.method = "points"
        if manual:
            score *= .35 if count else 0
        if settings.grid:
            reason += f" Filter {m['Grid strokes']:.0f} long grid strokes."
        ranked.append(Suggestion(method=method, score=round(score), reason=reason,
                                 settings=settings, requires=requires))
    return sorted(ranked, key=lambda r: -r.score)


def recommend(rgb, roi=None):
    x, y, right, bottom = checked_box(roi, rgb.shape[1], rgb.shape[0])
    region = rgb[y:bottom, x:right]
    height, width = region.shape[:2]
    scale = min(1., (MAX_ANALYSIS / (width * height)) ** .5)
    if scale < 1:
        region = cv2.resize(region, (max(1, round(width*scale)), max(1, round(height*scale))),
                            interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(region, cv2.COLOR_RGB2GRAY)
    bg, colors, separation = palette(region)
    traces = trace_colors(region, bg, colors)
    if traces:
        colors = traces
        first = np.array(list(bytes.fromhex(colors[0][1:])), dtype=float)
        separation = min(np.linalg.norm(first - list(bytes.fromhex(c[1:])))
                         for c in [bg, *colors[1:]])
    threshold, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_OTSU)
    light = np.median(gray) <= threshold
    noise = float(np.mean(cv2.absdiff(gray, cv2.medianBlur(gray, 3)) > 24))
    edges = cv2.countNonZero(cv2.Canny(gray, 50, 130)) / gray.size
    lines = grid_lines(gray)
    grid = int(np.clip(min(width, height) * .28, 12, 1000)) if lines >= MIN_GRID_STROKES else 0
    if grid and not colors:
        threshold = separate_grid_ink(gray, threshold, light)
    settings = Settings(roi=roi, color=colors[0] if colors else None, threshold=int(threshold),
                        light=bool(light), tolerance=int(np.clip(separation * .28, 12, 85)),
                        spacing=int(np.clip(max(width, height)/100, 2, 80)), grid=grid)
    sampled = settings.model_copy(update={"grid": max(5, round(grid*scale)) if grid else 0})
    mask = foreground(region, sampled)
    count, continuity, compact, similarity, median_area = components(mask)
    coverage = cv2.countNonZero(mask) / mask.size
    # Estimate contrast against the background from the selected ink, not rare outliers.
    contrast = abs(float(np.median(gray[mask > 0])) - float(np.median(gray))) if coverage else 0.
    # Reject median filtering if it would erase fine strokes.
    if noise > MIN_NOISE_FOR_MEDIAN and median_area >= 12:
        retained = cv2.countNonZero(cv2.bitwise_and(mask, cv2.medianBlur(mask, 3)))
        settings.noise = int(retained >= MIN_RETAINED_INK * cv2.countNonZero(mask))
    settings.minimum = int(np.clip(median_area * .15 / scale**2, 3, 80))
    settings.similarity = round(.72 + .2 * similarity, 2)
    metrics = {"Trace colors": len(traces), "Contrast": round(contrast, 1), "Color separation": round(separation, 1),
               "Noise": round(100*noise, 2), "Edge density": round(100*edges, 2),
               "Grid strokes": lines, "Components": count, "Foreground": round(100*coverage, 2),
               "Continuity": round(100*continuity, 1), "Compact shapes": round(100*compact, 1),
               "Marker similarity": round(100*similarity, 1), "Analysis scale": round(scale*100, 1)}
    manual = None
    if noise >= MAX_NOISE or edges >= MAX_EDGES:
        manual = f"High noise ({noise:.1%}) or edge density ({edges:.1%}) makes automatic isolation unreliable."
    elif not count:
        manual = "No usable components remain. Check the image or choose another region."
    elif contrast < MIN_CONTRAST and separation < MIN_COLOR_DISTANCE:
        manual = f"Only {contrast:.0f} levels of foreground contrast. Inspect faint marks manually."
    elif coverage > MAX_COVERAGE or count > MAX_COMPONENTS:
        manual = f"Ambiguous foreground ({coverage:.1%}, {count} components). Narrow the region."
    needs_region = width * height > 8_000_000 or count > MAX_COMPONENTS or coverage > MAX_COVERAGE
    color_preview = None
    if traces:
        # Never compare downsampled masks with full-resolution area thresholds.
        color_preview = trace_settings(region, settings, noise,
                                       preview=scale == 1 and not manual and not needs_region,
                                       single_target=len(traces) == 1)
    ranked = rank(metrics, colors, settings, needs_region, manual, color_preview)
    if not manual and ranked[0].score < MIN_SCORE:
        manual = f"Best suitability is below {MIN_SCORE}. Verify the trace manually."
    return Report(fingerprint=fingerprint(rgb), roi=roi, metrics=metrics,
                  background=bg, colors=colors, ranked=ranked, manual=manual)


def analyze_preview(data, settings):
    return recommend(read_preview(data), settings.roi)
