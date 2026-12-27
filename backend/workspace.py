"""Image-space guides and calibrated overlay geometry."""
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field, FiniteFloat

from .calibration import Calibration, calibrate
from .coordinates import decode
from .processing import read_preview


class Guide(BaseModel):
    axis: Literal["x", "y", "angle"]
    anchor: FiniteFloat = Field(default=0, ge=0)
    angle: FiniteFloat = Field(default=45, ge=-360, le=360)
    position: FiniteFloat = Field(ge=0)
    visible: bool = True


class Grid(BaseModel):
    visible: bool = False
    checker: bool = False
    snap: bool = False
    x: FiniteFloat = Field(default=1, gt=0)
    y: FiniteFloat = Field(default=1, gt=0)
    color: str = Field(default="#8976c2", pattern=r"^#[a-fA-F0-9]{6}$")


Marker = Literal["circle","square","diamond","triangle","cross","plus"]


class Preset(BaseModel):
    name: str = Field(min_length=1,max_length=40)
    marker: Marker
    color: str = Field(pattern=r"^#[a-fA-F0-9]{6}$")
    size: int = Field(ge=4,le=20)
    stroke: int = Field(ge=1,le=6)
    lines: bool
    markers: bool
    dashed: bool
    pattern: Literal["normal","dot","dash-dot"]


class Preferences(BaseModel):
    presets: list[Preset] = Field(default_factory=list,max_length=40)
    threshold: int = Field(ge=0,le=255)
    tolerance: int = Field(ge=0,le=442)
    spacing: int = Field(ge=1,le=100)
    minimum: int = Field(ge=1,le=500)
    similarity: FiniteFloat = Field(ge=.1,le=1)
    marker: Marker
    size: int = Field(ge=4,le=20)
    format: Literal["csv","tsv","txt","json","gnuplot"]
    precision: int = Field(ge=1,le=17)
    headers: bool
    visible: bool
    color: str = Field(pattern=r"^#[a-fA-F0-9]{6}$")
    x: FiniteFloat = Field(gt=0)
    y: FiniteFloat = Field(gt=0)
    # Extended Engauge-parity defaults (optional for backwards compatibility)
    curveColor: str = Field(default="#5b48a2", pattern=r"^#[a-fA-F0-9]{6}$")
    curveStroke: int = Field(default=2, ge=1, le=8)
    curvePattern: Literal["solid","dashed","dotted","dashdot"] = "solid"
    curveKind: Literal["function","relation"] = "function"
    coordMode: Literal["cartesian","floating","polar","bar"] = "cartesian"
    scaleX: Literal["linear","log","date","dms"] = "linear"
    scaleY: Literal["linear","log","date","dms"] = "linear"
    angleUnit: Literal["deg","rad"] = "deg"
    clockwise: bool = False
    checkerColor: str = Field(default="#d97706", pattern=r"^#[a-fA-F0-9]{6}$")
    checkerWidth: int = Field(default=2, ge=1, le=6)
    snapTolerance: int = Field(default=8, ge=2, le=24)
    defaultBackground: Literal["original","filtered","hidden"] = "original"
    canvasSurface: Literal["grid","light","dark"] = "grid"
    zoomStep: FiniteFloat = Field(default=1.2, ge=1.05, le=1.6)
    delimiter: Literal[",",";","\t"," "] = ","
    sampling: Literal["original","union","grid","interval"] = "original"
    interpolation: Literal["linear","cubic"] = "linear"
    headerUnits: bool = False
    combined: bool = False
    extrapolate: bool = False
    missing: Literal["NaN","","null","NA"] = "NaN"
    uiDensity: Literal["compact","default","comfortable"] = "default"
    reduceMotion: bool = False
    reportTheme: Literal["editorial","monochrome","technical"] = "editorial"


class Overlay(BaseModel):
    system: Calibration
    grid: Grid


def rotated_axes(mask):
    # Look for two long, near-orthogonal strokes that meet near their ends.
    h, w = mask.shape
    scale = min(1., 1600/max(h,w))
    if min(w,h)*scale < 12:
        raise ValueError("Image too narrow for reliable detection.")
    small = cv2.resize(mask,None,fx=scale,fy=scale,interpolation=cv2.INTER_AREA) if scale < 1 else mask
    length = max(12, int(min(small.shape)*.32))
    lines = cv2.HoughLinesP(small,1,np.pi/360,max(10,length//3),
                            minLineLength=length,maxLineGap=max(3,length//18))
    best = None
    if lines is not None:
        segments = lines[:80].reshape(-1,2,2).astype(float)/scale
        for a,b in segments:
            if a[0] > b[0]:
                a,b = b,a
            u = b-a
            if u[0] < .72*np.linalg.norm(u):
                continue
            for c,d in segments:
                if c[1] < d[1]:
                    c,d = d,c
                v = d-c
                if -v[1] < .72*np.linalg.norm(v):
                    continue
                cosine = abs(u@v)/(np.linalg.norm(u)*np.linalg.norm(v))
                if cosine > .12:
                    continue
                t,s = np.linalg.solve(np.column_stack((u,-v)),c-a)
                origin = a+t*u
                if max(abs(t),abs(s)) > .12 or not (0<=origin[0]<w and 0<=origin[1]<h):
                    continue
                score = np.linalg.norm(u)*np.linalg.norm(v)*(1-cosine-abs(t)-abs(s))
                if best is None or score>best[0]:
                    best = score, [origin.tolist(),b.tolist(),d.tolist()]
    if best is None:
        raise ValueError("No reliable Cartesian axis pair. Place references manually.")
    return best[1]


def detect_axes(data, settings=None):
    gray = cv2.cvtColor(read_preview(data), cv2.COLOR_RGB2GRAY)
    h, w = gray.shape
    _, mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    def candidate(horizontal):
        length = (w if horizontal else h) // 4
        kernel = (max(5, length | 1), 1)
        lines = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(
            cv2.MORPH_RECT, kernel if horizontal else kernel[::-1]))
        boxes = [cv2.boundingRect(c) for c in cv2.findContours(
            lines, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]]
        if horizontal:
            options = [(dx/w + .4*y/h, y+(dy-1)/2, x, x+dx-1)
                       for x,y,dx,dy in boxes if dx > 5*dy and y > h*.35]
        else:
            options = [(dy/h - .4*x/w, x+(dx-1)/2, y, y+dy-1)
                       for x,y,dx,dy in boxes if dy > 5*dx and x < w*.65]
        if not options:
            raise ValueError("No clear upright axes. Place references manually.")
        return max(options)[1:]
    try:
        y, left, right = candidate(True)
        x, top, bottom = candidate(False)
    except ValueError:
        return rotated_axes(mask)
    if not (left-w*.05 <= x < right and top < y <= bottom+h*.05):
        return rotated_axes(mask)
    return [[x,y], [right,y], [x,top]]


def ticks(low, high, step, origin=0, limit=250):
    first = np.ceil((low-origin)/step - 1e-10)
    last = np.floor((high-origin)/step + 1e-10)
    if not np.isfinite([first, last]).all() or last-first >= limit:
        raise ValueError(f"Increase the interval to use at most {limit} samples per axis.")
    return origin + (first + np.arange(max(0, int(last-first+1))))*step


def geometry(request, x_only=False):
    s, grid = request.system, request.grid
    t = calibrate(s)
    corners = np.array([[0,0], [s.width-1,0], [0,s.height-1], [s.width-1,s.height-1]])
    bounds = (corners-t.origin) @ t.matrix.T + t.offset
    low, high = bounds.min(axis=0), bounds.max(axis=0)
    result = dict(lines=[], axes=[], warnings=[], xs=[])
    if np.min(np.linalg.norm(np.diff([[p.x,p.y] for p in s.points], axis=0), axis=1)) < 10:
        result["warnings"].append("References are close together. Use more widely spaced ticks.")
    if t.polar_unit:
        radius = np.linalg.norm(bounds, axis=1).max()
        turn = 360 if s.unit == "deg" else np.pi*2
        if grid.visible:
            for r in ticks(0, radius, grid.x)[1:]:
                result["lines"].append([t.data_to_pixel((r,a)) for a in np.linspace(0,turn,121)])
            for angle in ticks(0, turn, grid.y):
                result["lines"].append([t.origin.tolist(), t.data_to_pixel((radius,angle))])
        for angle in np.arange(4)*turn/4:
            result["axes"].append([t.origin.tolist(), t.data_to_pixel((radius,angle))])
        return result
    inv = np.linalg.inv(t.matrix)
    directions = inv / np.linalg.norm(inv, axis=0)
    if abs(np.linalg.det(directions)) < .15:
        result["warnings"].append("Nearly parallel axes amplify positioning errors.")
    for i, step in enumerate([grid.x, grid.y]):
        def line(value):
            endpoints = np.array([low,high])
            endpoints[:,i] = value
            return ((endpoints-t.offset) @ inv.T + t.origin).tolist()
        base = 0.
        if not low[i] <= base <= high[i] or t.scales[i] in ("date","log"):
            base = t.offset[i]
            result["warnings"].append(f"{'XY'[i]} axis reference at {decode(base,t.scales[i]):.6g}.")
        result["axes"].append(line(base))
        if grid.visible and not (x_only and i):
            scale = t.scales[i]
            factor = np.log(10) if scale == "log" else 1
            try:
                values = ticks(low[i], high[i], step*factor)
            except ValueError as exc:
                if x_only:
                    raise
                result["warnings"].append(f"{'XY'[i]} grid: {exc}")
                continue
            result["lines"].extend(line(v) for v in values)
            if i == 0:
                result["xs"] = [decode(v, scale) for v in values]
    return result

class Measurement(BaseModel):
    system: str
    kind: Literal["distance","angle","area"]
    points: list[tuple[FiniteFloat,FiniteFloat]] = Field(min_length=2,max_length=200)
    visible: bool = True


class LayerRequest(BaseModel):
    system: Calibration
    guides: list[Guide] = Field(default_factory=list,max_length=100)
    measurements: list[Measurement] = Field(default_factory=list,max_length=100)
    grid: Grid = Grid()
    pixel: tuple[FiniteFloat,FiniteFloat] | None = None
    tolerance: FiniteFloat = Field(default=0,ge=0,le=10000)


def measurement_value(system, item):
    from .analysis import measures
    if system.mode=="polar" or "date" in (system.sx,system.sy) or "dms" in (system.sx,system.sy):
        raise ValueError("Use numeric Cartesian or scale-bar coordinates.")
    unit = system.xUnit.strip()
    if not unit or unit != system.yUnit.strip():
        raise ValueError("Enter identical physical X and Y units in Calibration.")
    transform = calibrate(system)
    coords = np.array([transform.pixel_to_data(p) for p in item.points])
    if len(coords) != len(np.unique(coords,axis=0)):
        raise ValueError("Use distinct vertices without repeating the first.")
    values = measures(coords,system,[])
    if item.kind=="distance" and len(coords)==2:
        result = values["Endpoint distance"]
    elif item.kind=="angle" and len(coords)==3:
        result,unit = values["Angle at second point (degrees)"], "degrees"
    elif item.kind=="area" and len(coords)>=3:
        # A crossing polygon has no unambiguous unsigned interior.
        ends = np.roll(coords,-1,axis=0)
        def side(a,b,c):
            v,w = b-a,c-a
            return v[0]*w[1]-v[1]*w[0]
        for i,(a,b) in enumerate(zip(coords,ends)):
            for j in range(i+2,len(coords)):
                if i==0 and j==len(coords)-1:
                    continue
                c,d = coords[j],ends[j]
                if np.any(np.maximum(np.minimum(a,b),np.minimum(c,d)) >
                          np.minimum(np.maximum(a,b),np.maximum(c,d))):
                    continue
                if side(a,b,c)*side(a,b,d)<=0 and side(c,d,a)*side(c,d,b)<=0:
                    raise ValueError("Polygon edges cross. Reorder the vertices.")
        result,unit = abs(values["Signed polygon area (close last to first)"]), unit+"²"
        if not result:
            raise ValueError("Polygon has zero area.")
    else:
        raise ValueError("Distance needs two vertices, angle three and area at least three.")
    return f"{result:.10g} {unit}"


def layer(request):
    s = request.system
    w,h = s.width,s.height
    if request.pixel is None:
        labels,errors = [],[]
        for item in request.measurements:
            try:
                labels.append(measurement_value(s,item))
                errors.append(False)
            except (ValueError, ArithmeticError, np.linalg.LinAlgError) as error:
                labels.append(str(error))
                errors.append(True)
        return dict(labels=labels, errors=errors)
    candidates = []
    for g in request.guides:
        if not g.visible:
            continue
        if g.axis=="angle":
            angle = np.deg2rad(g.angle)
            delta = np.array([np.cos(angle),np.sin(angle)])*np.hypot(w,h)
            center = np.array([g.anchor,g.position])
            candidates.append([center-delta,center+delta])
        elif g.axis=="x":
            candidates.append([[g.position,0],[g.position,h]])
        else:
            candidates.append([[0,g.position],[w,g.position]])
    if request.grid.visible:
        try:
            candidates.extend(geometry(request)["lines"])
        except (ValueError, ArithmeticError, np.linalg.LinAlgError):
            pass  # Calibration may still be in progress.
    point = np.array(request.pixel)
    if candidates:
        edges = np.vstack([np.stack([p[:-1],p[1:]],axis=1) for p in candidates])
        a = edges[:,0]
        v = edges[:,1]-a
        factor = np.sum((point-a)*v,axis=1)/np.maximum(np.sum(v*v,axis=1),1e-30)
        nearest = a+np.clip(factor,0,1)[:,None]*v
        dist = np.linalg.norm(nearest-point,axis=1)
        dist[(nearest<0).any(axis=1)|(nearest>=[w,h]).any(axis=1)] = np.inf
        if dist.min() <= request.tolerance:
            point = nearest[dist.argmin()]
    return point.tolist()

