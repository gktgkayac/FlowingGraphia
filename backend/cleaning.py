"""Full-resolution, source-relative cleaning. Never interpolate trace pixels."""
import base64

import cv2
import numpy as np
from pydantic import BaseModel, Field

from .processing import Box, Settings, checked_box, foreground, read_preview
from .recommendations import recommend


class Cleaning(BaseModel):
    roi: Box | None = None
    normalize: bool = False
    denoise: bool = False
    grid: bool = False
    specks: int = Field(0, ge=0, le=6)
    contrast: bool = False
    exclude: list[str] = Field(default_factory=list, max_length=8)


class CleanRequest(BaseModel):
    roi: Box | None = None
    cleaning: Cleaning | None = None


def repeated_lines(gray):
    # Only remove a uniform pale ink shared by at least four rows AND columns.
    ceiling = float(np.median(gray[::8, ::8])) - 24
    for level in np.argsort(np.bincount(gray.ravel(), minlength=256))[::-1][:32]:
        if not 125 <= level < ceiling:
            continue
        ink = gray == level
        rows, cols = (ink.mean(axis=i) > .45 for i in (1, 0))
        if all(np.count_nonzero(np.diff(np.r_[False, a].astype(int)) == 1) >= 4
               for a in (rows, cols)):
            return ink & (rows[:, None] | cols)
    return np.zeros_like(gray, bool)


def clean(rgb, options=None, roi=None):
    x, y, r, b = checked_box(options.roi if options else roi, *rgb.shape[1::-1])
    src = np.ascontiguousarray(rgb[y:b, x:r])
    if src.size > 3 * 8000000 or min(src.shape[:2]) < 16:
        raise ValueError("Select a region of at least 16 Ã— 16 and at most 8 megapixels.")
    report = recommend(src)
    m = report.metrics
    colors = report.colors[:int(m['Trace colors'])]
    gray = cv2.cvtColor(src, cv2.COLOR_RGB2GRAY)
    bg = int(np.median(gray))
    issues, warnings, applied = [], [], []
    target = np.zeros_like(gray)
    widths = []
    for color in colors:
        mask = foreground(src, Settings(color=color))
        target |= mask
        width = cv2.distanceTransform(mask, cv2.DIST_L2, 3)
        widths.append(round(float(np.percentile(width[mask > 0], 90))*2, 1) if mask.any() else 0)
    grid = repeated_lines(gray)
    median = cv2.medianBlur(gray, 3)
    flat = (gray > bg-35) & (median > bg-35)
    noise = float(np.median(cv2.absdiff(gray, median)[flat])) if flat.any() else 0
    # Estimate illumination from block medians, excluding sparse foreground.
    tiles = np.array([[np.median(t) for t in np.array_split(row, 10, axis=1)]
                      for row in np.array_split(gray, 10)], np.float32)
    spread = np.ptp(np.percentile(tiles, [5, 95]))
    red, green, blue = cv2.split(src)
    saturated = cv2.max(cv2.max(red, green), blue) - cv2.min(cv2.min(red, green), blue) > 55
    del red, green, blue
    other = saturated & (target == 0)
    candidates = []
    if colors and other.any():
        values, counts = np.unique(src[other], axis=0, return_counts=True)
        for i in counts.argsort()[::-1][:8]:
            if counts[i] < 30:
                break
            color = tuple(values[i].tolist())
            _, _, w, h = cv2.boundingRect(cv2.inRange(src, color, color))
            if w-1 < .15*(r-x) and h-1 < .2*(b-y):
                candidates.append('#'+values[i].tobytes().hex())
    if candidates:
        issues.append('Possible colored annotations')
    if noise >= 2:
        issues.append('Random background noise')
    if spread > 12:
        issues.append('Uneven illumination')
    if grid.any() or m['Grid strokes'] >= 5:
        issues.append('Grid or repeated lines')
        if not grid.any():
            warnings.append('Grid ink is ambiguous. Lines retained.')
    faint = 18 <= m['Contrast'] < 70
    if m['Contrast'] < 70:
        issues.append('Low contrast')
    # Isolated scan debris must also occur outside the trace bounding box.
    ink = ((gray < bg-48) | saturated) & ~grid
    _, labels, stats, centers = cv2.connectedComponentsWithStats(ink.astype('uint8'))
    sizes = stats[:, -1]
    tiny = (sizes <= 6) & (sizes > 0)
    tiny[0] = False
    # Keep antialiased edges, punctuation and nearby small marks intact.
    coherent = sizes > 6
    coherent[0] = False
    halo = cv2.dilate(coherent[labels].astype('uint8'), np.ones((11, 11), np.uint8)) > 0
    if tiny.sum() >= 12:
        issues.append('Isolated specks or small markers')
    safe = bool(colors and m['Continuity'] > 90 and bg > 175 and target.any())
    scattered = False
    if safe:
        _, core, st, _ = cv2.connectedComponentsWithStats(target)
        long = st[:, 4] >= max(20, st[1:, 4].max()*.1)
        long[0] = False
        yy, xx = np.where(long[core])
        safe = bool(xx.size and np.ptp(xx) > .45*gray.shape[1])
        if safe:
            scattered = all(np.sum(tiny & test) >= 4 for test in
                            (centers[:, 1] < yy.min(), centers[:, 1] > yy.max()))
    # A monotone point transform can improve a faint grayscale plot even
    # without a reliable color target. It does not change pixel positions.
    gray_boost = not colors and faint and bg > 175 and m['Continuity'] > 85 and noise < 2
    if options is None:
        options = Cleaning(roi=roi, grid=safe and grid.any(), normalize=safe and spread > 12,
                           denoise=safe and noise >= 2, contrast=gray_boost or (safe and faint),
                           specks=2 if scattered and noise >= 2 else 0)
    if not safe and not gray_boost and issues:
        warnings.append('Uncertain trace or marker structure. Automatic changes skipped.')
    if tiny.sum() >= 12 and not (options.specks and scattered):
        warnings.append('Small marks retained as possible data.')
    out = src.copy()
    if gray_boost and options.contrast:
        lut = np.arange(256, dtype=float)
        lut = np.clip(lut - np.maximum(bg-lut, 0)*.5, 0, 255).astype('uint8')
        out = cv2.LUT(src, lut)
        applied.append('Enhanced faint contrast')
    if safe:
        paper = flat & ~saturated & (target == 0) & ~grid & ~halo
        if options.denoise:
            smooth = cv2.medianBlur(src, 3)
            cv2.copyTo(smooth, paper.view(np.uint8), out)
            applied.append('Smoothed background')
        if options.normalize:
            light = cv2.resize(tiles, gray.shape[::-1])
            correction = np.clip(248-light, -7, 45)
            out[paper] = np.clip(out[paper]+correction[paper,None], 0, 255)
            applied.append('Balanced illumination')
        if options.contrast and faint:
            out[paper] = cv2.add(out, (18,18,18,0))[paper]
            applied.append('Brightened paper')
        fill = np.median(out[paper], axis=0) if paper.any() else np.median(src.reshape(-1,3), axis=0)
        if options.grid and grid.any():
            erase = grid & ~saturated & (target == 0) & ~halo
            out[erase] = fill
            applied.append(f'Cleared {erase.sum()} grid pixels')
        if options.specks and scattered:
            # Protect every recognized color, including disconnected dots.
            erase = (tiny & (sizes <= options.specks))[labels] & ~saturated & (target == 0) & ~halo
            out[erase] = fill
            if erase.any():
                applied.append(f'Cleared {erase.sum()} speck pixels')
        for color in candidates:
            if color in options.exclude:
                out[np.all(src == list(bytes.fromhex(color[1:])), axis=2)] = fill
                applied.append('Filtered '+color)
        for color in colors:
            s = Settings(color=color)
            if not np.array_equal(foreground(src, s), foreground(out, s)):
                out = src
                applied.clear()
                warnings.append('Trace coverage or structure changed. Reverted to original.')
                break
    if set(candidates) - set(options.exclude):
        warnings.append('Other colors may be data. Review before excluding.')
    result = rgb.copy()
    result[y:b, x:r] = out
    if np.array_equal(src, out):
        applied.clear()
    return result, dict(settings=options, issues=issues, improvements=applied, warnings=warnings,
                        candidates=candidates, colors=colors, widths=widths,
                        continuity=m['Continuity'], markers=m['Compact shapes'])


def clean_preview(data, settings):
    rgb, report = clean(read_preview(data), settings.cleaning, settings.roi)
    png = cv2.imencode('.png', cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))[1]
    return dict(report, processed='data:image/png;base64,'+base64.b64encode(png).decode())

