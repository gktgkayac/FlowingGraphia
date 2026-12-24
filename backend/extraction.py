"""Extract ordered pixel paths or independent marker centers from a preview."""
import cv2
import numpy as np

from .processing import DEFAULT_MINIMUM, checked_box, filter_components, foreground, preview_png, read_preview

MAX_POINTS = 5000


def reject_isolated_ink(mask):
    """Remove sub-stroke debris only when a long connected trace sets the scale."""
    # The user-selected minimum has already bounded the component count.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if count <= 2:
        return mask
    areas = stats[1:, cv2.CC_STAT_AREA]
    anchor = 1 + areas.argmax()
    x, y, w, h, area = map(int, stats[anchor])
    span = max(w, h)
    # Equal-weight fragments, marker fields and thick blobs are ambiguous.
    if (3*area < 2*int(areas.sum()) or span < max(mask.shape)/4 or
            span*span < 16*area):
        return mask

    # A thin open ribbon has two long sides. Its outer perimeter follows
    # bends better than a bounding box; add one pixel for contour centers.
    ribbon = (labels[y:y+h, x:x+w] == anchor).astype(np.uint8)
    contours, _ = cv2.findContours(ribbon, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if len(contours) != 1:  # enclosed regions are not evidence of an open line
        return mask
    stroke = 1 + 2*area / cv2.arcLength(contours[0], True)
    margin = int(np.ceil(1.5*stroke))
    keep = np.ones(count, np.uint8)
    keep[0] = 0
    for index, component in enumerate(stats[1:], 1):
        left, top, width, height, size = map(int, component)
        # Retain full-width dots, elongated dashes, and every larger trace.
        if (size > .6*stroke**2 or max(width, height) > 1.5*stroke or
                min(width, height) > .65*stroke):
            continue
        nearby = labels[max(0, top-margin):top+height+margin,
                        max(0, left-margin):left+width+margin]
        if np.any((nearby != 0) & (nearby != index)):
            continue
        if min(width, height) >= 3:
            patch = (nearby == index).astype(np.uint8)
            if len(cv2.findContours(patch, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)[0]) > 1:
                continue
        keep[index] = 0

    # Widely spaced dots or short dashes can be individually tiny. Protect
    # groups of three or more nearby candidates, including both ends of a
    # run. Only inspect labels here; no pixels are added between components.
    candidates = keep == 0
    candidates[0] = False
    radius = int(np.ceil(5*stroke))
    for index in np.flatnonzero(candidates):
        left, top, width, height = stats[index, :4]
        region = labels[max(0, top-radius):top+height+radius,
                        max(0, left-radius):left+width+radius]
        group = np.unique(region[candidates[region]])
        if len(group) >= 3:
            keep[group] = 1
    return keep[labels] * 255


def sample_path(path, spacing):
    if len(path) < 2:
        return path
    distances = np.linalg.norm(np.diff(path, axis=0), axis=1).cumsum()
    length = distances[-1]
    if not length:
        return path[:1]
    count = max(3 if np.array_equal(path[0], path[-1]) else 1, int(np.ceil(length / spacing)))
    if count > MAX_POINTS:
        raise ValueError("Increase sample spacing or select a smaller region.")
    # Select actual trace pixels at successive arc-length intervals.
    targets = np.linspace(0, length, count + 1)
    indices = np.searchsorted(np.r_[0, distances], targets)
    return path[np.unique(indices)]


def centerlines(mask):
    # Thin a padded copy, then build edges only for occupied skeleton pixels.
    if cv2.countNonZero(mask) > 3000000:
        raise ValueError("Too much foreground. Narrow the region or refine the filter.")
    if cv2.distanceTransform(mask, cv2.DIST_C, 3).max() > 128:
        raise ValueError("Foreground is too thick. Check threshold or choose a curve color.")
    thin = cv2.ximgproc.thinning(np.pad(mask, 1), thinningType=cv2.ximgproc.THINNING_GUOHALL)
    y, x = np.nonzero(thin)
    if len(x) > 180000:
        raise ValueError("Too many trace pixels. Select a smaller region.")
    nodes = np.full(thin.shape, -1, np.int32)
    nodes[y, x] = np.arange(len(x))
    edges = [set() for _ in x]
    for dx, dy in [(1, 0), (0, 1), (1, 1), (-1, 1)]:
        neighbor = nodes[y + dy, x + dx]
        valid = neighbor >= 0
        if dx and dy:
            valid &= (nodes[y, x + dx] < 0) & (nodes[y + dy, x] < 0)
        for i, j in zip(np.flatnonzero(valid).tolist(), neighbor[valid].tolist()):
            edges[i].add(j)
            edges[j].add(i)
    pixels = np.column_stack((x - 1, y - 1))
    junction = [len(e) != 2 for e in edges]
    # Walk each edge once, stopping at branches. Remaining edges form loops.
    for i, stop in enumerate(junction):
        if not edges[i]:
            yield pixels[[i]]
    for start in [i for i, stop in enumerate(junction) if stop] + list(range(len(edges))):
        while edges[start]:
            chain = [start]
            current = start
            while edges[current]:
                nxt = min(edges[current])
                edges[current].remove(nxt)
                edges[nxt].remove(current)
                chain.append(nxt)
                current = nxt
                if junction[current] or current == start:
                    break
            yield pixels[chain]


def marker_matches(mask, reference, similarity):
    if not reference:
        raise ValueError("Draw a rectangle around one marker with a small background margin.")
    x, y, right, bottom = checked_box(reference, mask.shape[1], mask.shape[0])
    patch = mask[y:bottom, x:right]
    h, w = patch.shape
    if min(w, h) < 3 or max(w, h) > 512 or patch.min() == patch.max():
        raise ValueError("Select a 3–512 px marker including both foreground and background.")
    if cv2.connectedComponents(patch)[0] != 2:
        raise ValueError("Select one isolated marker without adjacent features.")
    scores = cv2.matchTemplate(mask, patch, cv2.TM_CCOEFF_NORMED)
    peaks = cv2.dilate(scores, np.ones((h, w), np.uint8))
    locations = ((scores >= similarity - 1e-6) & (scores == peaks)).astype(np.uint8)
    count, _, _, centers = cv2.connectedComponentsWithStats(locations)
    if count > MAX_POINTS + 1:
        raise ValueError("Too many matches. Increase similarity or narrow the region.")
    m = cv2.moments(patch, binaryImage=True)
    return centers[1:] + [m["m10"] / m["m00"], m["m01"] / m["m00"]]


def split_markers(contours, region):
    """Identify complementary caps of a round marker cut by another ink."""
    circles = [cv2.minEnclosingCircle(c) for c in contours]
    radii = np.array([r for _, r in circles])
    fill = np.array([cv2.contourArea(c) for c in contours]) / (np.pi*radii**2)
    # Require a repeated, well sampled disk shape. Never combine intact dots.
    disks = radii[fill > .8]
    if len(disks) < 3:
        return {}
    radius = np.median(disks)
    if radius < 3 or np.count_nonzero(abs(disks-radius) <= .12*radius) <= len(contours)/2:
        return {}
    caps = np.flatnonzero((fill < .65) & (radii > .45*radius) & (radii <= 1.1*radius))
    centers = np.array([c for c, _ in circles])[caps]
    def neighbors(k):
        return np.flatnonzero(np.max(abs(centers-centers[k]), axis=1) < 2*radius)

    pairs = {}
    for k, i in enumerate(caps):
        if i in pairs:
            continue
        near = neighbors(k)
        if len(near) != 2 or near[0] != k:
            continue
        if len(neighbors(near[1])) != 2:
            continue
        j = caps[near[1]]
        hull = cv2.convexHull(np.vstack((contours[i], contours[j])))
        (x, y), r = cv2.minEnclosingCircle(hull)
        if abs(r-radius) > .1*radius or cv2.contourArea(hull) < .83*np.pi*r*r:
            continue
        # Look for contrasting ink on opposite sides of the disk center.
        if min(x, y, region.shape[1]-1-x, region.shape[0]-1-y) < r*.8:
            continue
        pixel = region[round(y), round(x)].astype(float)
        edges = np.array([contours[n][0, 0] for n in (i, j)])
        contrast = np.linalg.norm(pixel-region[edges[:, 1], edges[:, 0]], axis=1)
        if np.ptp(pixel) < 35 or contrast.min() < 65:
            continue
        angles = np.arange(24)*np.pi/12
        xx = np.rint(x+.75*r*np.cos(angles)).astype(int)
        yy = np.rint(y+.75*r*np.sin(angles)).astype(int)
        same = np.linalg.norm(region[yy, xx]-pixel, axis=1) < 15
        if not (same[:12] & same[12:]).any():
            continue
        pairs[i] = np.array([[x, y]])
        pairs[j] = None
    return pairs


def contour_paths(mask, points, region=None):
    contours = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]
    pairs = split_markers(contours, region) if points and region is not None else {}
    for index, contour in enumerate(contours):
        if index in pairs:
            if pairs[index] is not None:
                yield pairs[index]
            continue
        if points:
            moments = cv2.moments(contour)
            if moments["m00"]:
                yield np.array([[moments["m10"] / moments["m00"], moments["m01"] / moments["m00"]]])
            else:
                yield contour[:, 0].mean(axis=0, keepdims=True)
        else:
            yield np.vstack((contour[:, 0], contour[0]))


def crossing_pixels(region, mask, settings):
    """Recover only observed target-majority blends at thin transverse strokes."""
    h, w = mask.shape
    if min(h, w) < 9:
        return mask
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    if count <= 2:
        return mask
    # Require two long strokes facing each other, never two dots or short dashes.
    span = stats[:, 2:4].max(axis=1)
    width = stats[:, 4] / np.maximum(span, 1)
    trace = span >= 8*width
    trace[0] = False
    if trace.sum() < 2:
        return mask
    target = np.array(list(bytes.fromhex(settings.color[1:])), float)
    result = mask.copy()
    # Search from a real edge across one or two rejected pixels. All support
    # comes from the original mask, so recovered pixels cannot propagate.
    first = labels[4:-4, 4:-4]
    eligible = trace[first]
    for dx, dy in ((1, 0), (0, 1), (1, 1), (-1, 1)):
        ahead = labels[4+dy:h-4+dy, 4+dx:w-4+dx]
        boundary = eligible & (ahead == 0)
        # Respect the skeleton budget even for dense line fields.
        if np.count_nonzero(boundary) > 180000:
            return mask
        y, x = np.nonzero(boundary)
        y, x = y+4, x+4
        start = labels[y, x]
        for gap in (1, 2):
            end = labels[y+(gap+1)*dy, x+(gap+1)*dx]
            valid = (trace[end] & (start != end) &
                     (width[start] <= 2*width[end]) & (width[end] <= 2*width[start]) &
                     (labels[y-dy, x-dx] == start) &
                     (labels[y+(gap+2)*dy, x+(gap+2)*dx] == end))
            if not valid.any():
                continue
            # Both flanks must show the same distinct crossing ink.
            reach = np.maximum(2, np.rint(width[start[valid]]).astype(int))
            u, v = y[valid]+dy, x[valid]+dx
            inside = (u >= reach) & (u < h-reach) & (v >= reach) & (v < w-reach)
            u, v, reach = u[inside], v[inside], reach[inside]
            ink = region[u+reach*dx, v-reach*dy].astype(float)
            other = region[u-reach*dx, v+reach*dy]
            keep = (np.ptp(ink, axis=1) > 35) & (np.linalg.norm(ink-other, axis=1) < 8)
            # Each pixel must lie on the target side of the RGB mixture.
            vector = ink-target
            norm = np.maximum((vector**2).sum(axis=1), 1)
            for offset in range(gap):
                delta = region[u+offset*dy, v+offset*dx]-target
                fraction = (delta*vector).sum(axis=1)/norm
                error = np.linalg.norm(delta-fraction[:, None]*vector, axis=1)
                distance = np.linalg.norm(delta, axis=1)
                keep &= ((distance > settings.tolerance) & (distance <= 2*settings.tolerance) &
                         (fraction > 0) & (fraction < .5) & (error < 7))
            for offset in range(gap):
                result[u[keep]+offset*dy, v[keep]+offset*dx] = 255
    return result


def color_mask(region, settings):
    """Shared full-resolution foreground for Smart previews and Studio tracing."""
    mask = filter_components(foreground(region, settings), settings.minimum, None)
    # A lower explicit minimum asks to retain even very small marks.
    if settings.minimum >= DEFAULT_MINIMUM:
        mask = reject_isolated_ink(mask)
    if settings.color and settings.tolerance and not (settings.noise or settings.grid):
        mask = crossing_pixels(region, mask, settings)
    return mask


def extract(rgb, settings):
    height, width = rgb.shape[:2]
    if settings.pick:
        x, y = settings.pick
        if not (0 <= x < width and 0 <= y < height):
            raise ValueError("Pick a color inside the image.")
        return {"color": "#" + rgb[y, x].tobytes().hex()}
    x, y, right, bottom = checked_box(settings.roi, width, height)
    if (right - x) * (bottom - y) > 8000000:
        raise ValueError("Draw a region of at most 8 million pixels for processing.")
    method = settings.method
    if method == "color" and not settings.color:
        raise ValueError("Pick the curve color first.")
    region = rgb[y:bottom, x:right]
    if method == "color":
        mask = color_mask(region, settings)
    else:
        seed = None
        if method == "segment" and settings.seed:
            seed = (settings.seed[0] - x, settings.seed[1] - y)
        mask = filter_components(foreground(region, settings), settings.minimum, seed)
    result = {"processed": preview_png(mask), "box": [x, y, right, bottom], "paths": []}
    if method == "mask":
        return result
    area = cv2.countNonZero(mask)
    if not area:
        result["warning"] = "No foreground found. Check the color, threshold and minimum size."
        return result
    if area > mask.size * .7:
        result["warning"] = "Most of the region is foreground. Refine the filter before applying."
        return result
    if method == "match":
        ref = settings.reference
        if ref:
            ref = (ref[0]-x, ref[1]-y, ref[2]-x, ref[3]-y)
        centers = marker_matches(mask, ref, settings.similarity)
        paths = (c[None, :] for c in centers)
    elif method in ("points", "contours"):
        paths = contour_paths(mask, method == "points", region if settings.color else None)
    else:
        paths = centerlines(mask)
    total = 0
    for path in paths:
        sampled = sample_path(path, settings.spacing)
        total += len(sampled)
        if total > MAX_POINTS:
            raise ValueError("Over 5,000 points. Increase spacing or narrow the region.")
        result["paths"].append((sampled + [x, y]).tolist())
    result["count"] = total
    if method == "color" and len(result["paths"]) > 1:
        result["warning"] = "Separate paths retained. Check for gaps, dashes or fully covered crossings."
    if not total:
        result["warning"] = "No matches found. Adjust the selection or settings."
    return result


def process_preview(data, settings):
    return extract(read_preview(data), settings)
