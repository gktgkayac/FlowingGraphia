"""Versioned, single-file library. Client names are labels, never filesystem paths."""
import asyncio
import base64
import csv
import io
import json
import os
from pathlib import Path
import re
import tempfile
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from PIL import Image
from pydantic import BaseModel, Field, ValidationError

from .calibration import Calibration, Point, REQUIRED, calibrate as build_transform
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
            curves = 0
            points = 0
            colors = []
            curve_list = []
            sparkline = []
            calibrated = False
            all_xy = []
            for p in item.pages.values():
                if any(len(s.points) >= REQUIRED[s.mode] for s in p.systems):
                    calibrated = True
                if p.drawing:
                    curves += len(p.drawing.curves)
                    for c in p.drawing.curves:
                        n_pts = len(c.points)
                        points += n_pts
                        if c.color and c.color not in colors and len(colors) < 5:
                            colors.append(c.color)
                        if len(curve_list) < 8:
                            curve_list.append({"name": c.name, "color": c.color, "points": n_pts})
                        if n_pts >= 2 and len(all_xy) < 3:
                            step = max(1, n_pts // 26)
                            sampled = c.points[::step]
                            if sampled[-1] != c.points[-1]:
                                sampled = [*sampled, c.points[-1]]
                            all_xy.append((c.color or "#4c3b99", sampled))
            if all_xy:
                try:
                    raw_src = base64.b64decode(item.source.encode(), validate=True)
                    with Image.open(io.BytesIO(raw_src)) as im:
                        iw, ih = im.size
                except Exception:
                    xs = [pt[0] for _, pts in all_xy for pt in pts]
                    ys = [pt[1] for _, pts in all_xy for pt in pts]
                    iw, ih = max(1.0, max(xs)), max(1.0, max(ys))
                for col, pts in all_xy:
                    norm = [[round(x / max(1, iw), 4), round(y / max(1, ih), 4)] for x, y in pts]
                    sparkline.append({"color": col, "pts": norm})
            st = path.stat()
            entries.append(dict(
                id=path.stem, name=item.name, filename=item.filename,
                modified=st.st_mtime, size=st.st_size, pages=len(item.pages),
                curves=curves, points=points, calibrated=calibrated,
                colors=colors, curveList=curve_list, sparkline=sparkline,
            ))
        except (OSError, ValueError, HTTPException):
            continue
    return sorted(entries, key=lambda item: -item["modified"])


def render_thumbnail(project: Project) -> bytes:
    raw = base64.b64decode(project.source.encode(), validate=True)
    png, _ = import_image(raw, project.filename, project.number)
    with Image.open(io.BytesIO(png)) as img:
        img.thumbnail((440, 280), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        return buf.getvalue()


@router.get("/{identifier}/thumbnail")
async def project_thumbnail(identifier: str):
    project = await checked(existing(identifier).read_bytes())
    try:
        async with decode_lock:
            png = await asyncio.to_thread(render_thumbnail, project)
    except Exception as error:
        raise HTTPException(400, "Could not generate project preview.") from error
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@router.post("/{identifier}/duplicate")
async def duplicate_project(identifier: str):
    from .sync import notify_project_event
    project = await checked(existing(identifier).read_bytes())
    base = project.name.strip()
    suffix = " copy"
    project.name = (base[: 120 - len(suffix)].rstrip() or "Project") + suffix
    res = write_project(project, uuid4().hex)
    notify_project_event("duplicated", res["id"], res["name"])
    return res


async def checked(raw):
    try:
        async with decode_lock:
            return await asyncio.to_thread(validate_project, raw)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


@router.post("")
async def save_project(request: Request, identifier: str | None = None):
    from .sync import notify_project_event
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
    res = write_project(project, identifier or uuid4().hex)
    notify_project_event("saved", res["id"], res["name"])
    return res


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


@router.get("/{identifier}/quick-export")
async def quick_export_project(identifier: str, fmt: Literal["csv", "json"] = "csv"):
    project = await checked(existing(identifier).read_bytes())
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", project.name).strip("_") or "project"
    exported_curves = []
    for page_key, page in project.pages.items():
        if not page.drawing:
            continue
        sys_map = {s.id: s for s in page.systems}
        for curve in page.drawing.curves:
            transform = None
            sys = sys_map.get(curve.system)
            if sys and len(sys.points) >= REQUIRED[sys.mode]:
                try:
                    transform = build_transform(sys.model_copy(update={"width": 16384, "height": 16384}))
                except Exception:
                    transform = None
            pts = []
            for px, py in curve.points:
                if transform is not None:
                    try:
                        dx, dy = transform.pixel_to_data((px, py))
                        pts.append([float(dx), float(dy)])
                        continue
                    except Exception:
                        pass
                pts.append([px, py])
            exported_curves.append({
                "page": int(page_key),
                "curve": curve.name,
                "color": curve.color,
                "calibrated": transform is not None,
                "points": pts,
            })

    if fmt == "json":
        body = json.dumps({"project": project.name, "filename": project.filename, "curves": exported_curves}, indent=2)
        return Response(
            body,
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}.json"'},
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["page", "curve", "x", "y", "calibrated"])
    for c in exported_curves:
        for x, y in c["points"]:
            writer.writerow([c["page"], c["curve"], x, y, "yes" if c["calibrated"] else "no"])
    return Response(
        buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.csv"'},
    )


@router.get("/{identifier}")
async def open_project(identifier: str, download: bool = False):
    project = await checked(existing(identifier).read_bytes())
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = 'attachment; filename="FlowingGraphia.fgp"'
    return Response(project.model_dump_json(), media_type="application/json", headers=headers)


@router.patch("/{identifier}")
async def rename_project(identifier: str, data: Name):
    from .sync import notify_project_event
    project = await checked(existing(identifier).read_bytes())
    if not data.name.strip():
        raise HTTPException(400, "Enter a project name.")
    project.name = data.name.strip()
    res = write_project(project, identifier)
    notify_project_event("renamed", res["id"], res["name"])
    return res


@router.delete("/{identifier}")
def delete_project(identifier: str):
    from .sync import notify_project_event
    existing(identifier).unlink()
    notify_project_event("deleted", identifier)
    return {"deleted": True}

class Replacement(BaseModel):
    page: Page
    before: tuple[int,int]
    after: tuple[int,int]


def _extract_pdf_figures_sync(raw: bytes, filename: str = "paper.pdf"):
    import pymupdf

    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("PDF file is empty or exceeds the 25 MiB limit.")
    try:
        doc = pymupdf.open(stream=raw, filetype="pdf")
    except Exception as exc:
        raise ValueError("Could not open PDF document.") from exc

    figures = []
    seen_xrefs = set()
    stem = re.sub(r"\.pdf$", "", Path(filename or "paper").name, flags=re.IGNORECASE).strip() or "Paper"
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]+', "_", stem)[:48]

    try:
        page_count = min(len(doc), 40)
        for p_idx in range(page_count):
            page = doc[p_idx]
            for img_info in page.get_images(full=True):
                xref = img_info[0]
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                try:
                    pix = pymupdf.Pixmap(doc, xref)
                    if pix.width < 120 or pix.height < 120:
                        continue
                    if pix.n - pix.alpha > 3:  # CMYK -> RGB
                        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
                    png_bytes = pix.tobytes("png")
                    if len(png_bytes) > MAX_BYTES:
                        continue
                    # Build a compact thumbnail for fast modal preview
                    im = Image.open(io.BytesIO(png_bytes)).convert("RGB")
                    thumb = im.copy()
                    thumb.thumbnail((360, 260))
                    tbuf = io.BytesIO()
                    thumb.save(tbuf, format="PNG", optimize=True)
                    figures.append({
                        "id": f"p{p_idx + 1}-x{xref}",
                        "page": p_idx + 1,
                        "width": pix.width,
                        "height": pix.height,
                        "kind": "embedded",
                        "suggestedName": f"{stem} — Fig p{p_idx + 1}.{len(figures) + 1}",
                        "thumbnail": "data:image/png;base64," + base64.b64encode(tbuf.getvalue()).decode("ascii"),
                        "source": base64.b64encode(png_bytes).decode("ascii"),
                    })
                    if len(figures) >= 24:
                        break
                except Exception:
                    continue
            if len(figures) >= 24:
                break

        # Fallback for vector-only PDFs: render pages as selectable figure sheets (up to 12 pages)
        if not figures and page_count > 0:
            for p_idx in range(min(page_count, 12)):
                page = doc[p_idx]
                pix = page.get_pixmap(dpi=144, alpha=False)
                png_bytes = pix.tobytes("png")
                im = Image.open(io.BytesIO(png_bytes)).convert("RGB")
                thumb = im.copy()
                thumb.thumbnail((360, 260))
                tbuf = io.BytesIO()
                thumb.save(tbuf, format="PNG", optimize=True)
                figures.append({
                    "id": f"page-{p_idx + 1}",
                    "page": p_idx + 1,
                    "width": pix.width,
                    "height": pix.height,
                    "kind": "page-render",
                    "suggestedName": f"{stem} — Page {p_idx + 1}",
                    "thumbnail": "data:image/png;base64," + base64.b64encode(tbuf.getvalue()).decode("ascii"),
                    "source": base64.b64encode(png_bytes).decode("ascii"),
                })
        return {"pages": len(doc), "figures": figures}
    finally:
        doc.close()


@router.post("/extract-pdf-figures")
async def extract_pdf_figures(request: Request, filename: str = "paper.pdf"):
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "PDF exceeds the 25 MiB limit.")
        raw.extend(chunk)
    try:
        async with decode_lock:
            return await asyncio.to_thread(_extract_pdf_figures_sync, bytes(raw), filename)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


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

