"""Versioned, single-file library. Client names are labels, never filesystem paths."""
import asyncio
import base64
import os
from pathlib import Path
import re
import tempfile
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, ValidationError

from .calibration import Calibration, Point, REQUIRED
from .analysis import DataOptions, FitOptions
from .digitization import Drawing
from .dig import convert_dig, write_dig
from .science import Model, Study, refresh
from .workspace import Guide, Grid, Measurement
from .images import import_image, MAX_BYTES
from .cleaning import Cleaning, clean
from .processing import Settings, checked_box, read_preview
from .recommendations import Report, fingerprint

ROOT = Path(__file__).resolve().parent.parent / ".flowing-graphia"
MAX_PROJECT = 48 * 1024 * 1024
router = APIRouter(prefix="/api/projects")
decode_lock = asyncio.Lock()


class Name(BaseModel):
    name: str = Field(min_length=1, max_length=100, pattern=r"^[^/\\:\x00-\x1f]+$")


class Reference(Point):
    slot: int = Field(ge=0, le=3)


class System(Calibration):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    points: list[Reference] = Field(max_length=4)
    width: int = Field(default=1, exclude=True)
    height: int = Field(default=1, exclude=True)


class Page(BaseModel):
    systems: list[System] = Field(min_length=1, max_length=200)
    active: int = Field(ge=0)
    drawing: Drawing = Drawing()
    cleaning: Cleaning | None = None
    filters: Settings | None = None
    options: DataOptions = DataOptions()
    fit: FitOptions = FitOptions()
    recommendation: Report | None = None
    modelSelection: list[Model] | None = Field(None, max_length=7)
    discovery: Study | None = None
    comparison: Study | None = None
    guides: list[Guide] = Field(default_factory=list, max_length=100)
    measurements: list[Measurement] = Field(default_factory=list,max_length=100)
    grid: Grid | None = None
    background: Literal["original", "filtered", "hidden"] = "original"


class Project(Name):
    version: Literal[1]
    filename: str = Field(min_length=1, max_length=255, pattern=r"^[^/\\:\x00-\x1f]+$")
    source: str
    number: int = Field(ge=1)
    pages: dict[str, Page] = Field(min_length=1, max_length=200)


def validate_project(raw, on_page=None):
    if len(raw) > MAX_PROJECT:
        raise ValueError("Project exceeds 48 MiB.")
    try:
        project = Project.model_validate_json(raw, extra="forbid", strict=True)
        source = base64.b64decode(project.source, validate=True)
    except (ValidationError, ValueError, RecursionError):
        raise ValueError("Malformed or unsupported Flowing Graphia project.") from None
    if not project.name.strip() or not 0 < len(source) <= MAX_BYTES or str(project.number) not in project.pages:
        raise ValueError("Invalid project name, source or active page.")
    for key, page in project.pages.items():
        if not re.fullmatch(r"[1-9][0-9]{0,5}", key):
            raise ValueError("Invalid page identifier.")
        preview, meta = import_image(source, project.filename, int(key))
        w, h = meta["width"], meta["height"]
        if any(g.position >= (w if g.axis == "x" else h) for g in page.guides):
            raise ValueError("Guide outside image.")
        if any(g.axis=="angle" and g.anchor>=w for g in page.guides):
            raise ValueError("Guide anchor outside image.")
        for m in page.measurements:
            if m.system not in {s.id for s in page.systems} or any(
                    not (0<=x<w and 0<=y<h) for x,y in m.points):
                raise ValueError("Invalid measurement reference or position.")
        drawing = page.drawing
        report = page.recommendation
        if page.cleaning:
            checked_box(page.cleaning.roi, w, h)
        if report:
            source = read_preview(preview)
            if page.cleaning:
                source = clean(source, page.cleaning)[0]
        if report and (report.roi != (page.filters.roi if page.filters else None)
                       or report.fingerprint != fingerprint(source)):
            page.recommendation = None
        if page.active >= len(page.systems) or drawing.active >= max(1, len(drawing.curves)):
            raise ValueError("Invalid system or curve selection.")
        for items in [page.systems, drawing.curves]:
            if len({item.id for item in items}) != len(items):
                raise ValueError("Duplicate object identifier.")
        for system in page.systems:
            slots = [p.slot for p in system.points]
            if slots != sorted(set(slots)) or any(i >= REQUIRED[system.mode] for i in slots):
                raise ValueError("Invalid reference slots.")
            if any(not (0 <= p.x < w and 0 <= p.y < h) for p in system.points):
                raise ValueError("Reference outside the source image.")
        for curve in drawing.curves:
            if not all(re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", v) for v in (curve.id, curve.system)):
                raise ValueError("Invalid curve identifier.")
            if any(not (0 <= x < w and 0 <= y < h) for x, y in curve.points):
                raise ValueError("Curve outside the source image.")
            if curve.breaks != sorted(set(curve.breaks)) or any(not 0 < i < len(curve.points) for i in curve.breaks):
                raise ValueError("Invalid path breaks.")
        if page.filters:
            checked_box(page.filters.roi, w, h)
            checked_box(page.filters.reference, w, h)
            if page.filters.seed and not (0 <= page.filters.seed[0] < w and 0 <= page.filters.seed[1] < h):
                raise ValueError("Invalid segment selection.")
        if page.discovery or page.comparison:
            refresh(page, w, h)
        if on_page is not None:
            on_page(project, key, preview, meta)
    return project


def location(identifier):
    if not re.fullmatch("[0-9a-f]{32}", identifier) or ROOT.is_symlink():
        raise HTTPException(400, "Invalid project location.")
    path = ROOT / (identifier + ".fgp")
    if path.is_symlink() or path.resolve().parent != ROOT.absolute():
        raise HTTPException(400, "Unsafe project location.")
    return path


def existing(identifier):
    path = location(identifier)
    if not path.is_file():
        raise HTTPException(404, "Project no longer exists.")
    if path.stat().st_size > MAX_PROJECT:
        raise HTTPException(400, "Project is too large.")
    return path


def write_project(project, identifier):
    path = location(identifier)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    payload = project.model_dump_json().encode()
    if len(payload) > MAX_PROJECT:
        raise ValueError("Project exceeds 48 MiB.")
    tmp = tempfile.NamedTemporaryFile(dir=ROOT, delete=False)
    try:
        with tmp:
            tmp.write(payload)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
    return {"id": identifier, "name": project.name}


@router.get("")
def library():
    entries = []
    if ROOT.is_symlink():
        raise HTTPException(400, "Unsafe project library.")
    for path in ROOT.glob("*.fgp"):
        try:
            path = existing(path.stem)
            item = Project.model_validate_json(path.read_bytes(), extra="forbid", strict=True)
            entries.append(dict(id=path.stem, name=item.name, filename=item.filename,
                                modified=path.stat().st_mtime))
        except (OSError, ValueError, HTTPException):
            continue
    return sorted(entries, key=lambda item: -item["modified"])


async def checked(raw):
    try:
        async with decode_lock:
            return await asyncio.to_thread(validate_project, raw)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@router.post("")
async def save_project(request: Request, identifier: str | None = None):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_PROJECT:
            raise HTTPException(413, "Project exceeds 48 MiB.")
        raw.extend(chunk)
    if raw.lstrip().startswith((b"<", b"\xef\xbb\xbf<")):
        try:
            raw = await asyncio.to_thread(convert_dig, bytes(raw))
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
    project = await checked(raw)
    if identifier is not None:
        existing(identifier)
    return write_project(project, identifier or uuid4().hex)


@router.get("/{identifier}/dig")
async def download_dig(identifier: str):
    project = await checked(existing(identifier).read_bytes())
    try:
        async with decode_lock:
            content = await asyncio.to_thread(write_dig,project)
    except (ValueError, ArithmeticError) as error:
        raise HTTPException(400,str(error)) from error
    return Response(content,media_type="application/octet-stream",
                    headers={"Content-Disposition":'attachment; filename="graph.dig"'})


@router.get("/{identifier}")
async def open_project(identifier: str, download: bool = False):
    project = await checked(existing(identifier).read_bytes())
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = 'attachment; filename="FlowingGraphia.fgp"'
    return Response(project.model_dump_json(), media_type="application/json", headers=headers)


@router.patch("/{identifier}")
async def rename_project(identifier: str, data: Name):
    project = await checked(existing(identifier).read_bytes())
    if not data.name.strip():
        raise HTTPException(400, "Enter a project name.")
    project.name = data.name.strip()
    return write_project(project, identifier)


@router.delete("/{identifier}")
def delete_project(identifier: str):
    existing(identifier).unlink()
    return {"deleted": True}

class Replacement(BaseModel):
    page: Page
    before: tuple[int,int]
    after: tuple[int,int]


@router.post("/remap/page")
def remap(request: Replacement):
    """Full-frame uniform resampling, with a common top-left origin."""
    w,h = request.before
    width,height = request.after
    if min(w,h,width,height)<2 or w*height != width*h:
        raise HTTPException(400,"Aspect ratios differ. Replace without preservation or align the originals.")
    factor = width/w
    page = request.page.model_copy(deep=True)
    def scale(points):
        return [(x*factor,y*factor) for x,y in points]
    for system in page.systems:
        for p in system.points:
            p.x *= factor
            p.y *= factor
    for c in page.drawing.curves:
        c.points = scale(c.points)
        c.extraction = None
        c.operations = [*c.operations[-49:], "Source replaced with confirmed uniform scaling"]
    for g in page.guides:
        g.position *= factor
        g.anchor *= factor
    for m in page.measurements:
        m.points = scale(m.points)
    page.background = "original"
    page.cleaning = page.filters = page.recommendation = page.discovery = page.comparison = None
    return page

