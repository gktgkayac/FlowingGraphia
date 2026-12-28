import asyncio
import base64
import json
import os
from pathlib import Path
import re
from urllib.parse import quote

import cv2
import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from .images import MAX_BYTES, ImportProblem, import_image
from .calibration import QueryCalibration, evaluate
from .digitization import Edit, digitize
from .extraction import process_preview
from .processing import Settings
from .cleaning import CleanRequest, clean_preview
from .projects import router, decode_lock, MAX_PROJECT
from .agent import router as agent_router
from .sync import router as sync_router
from .signal_lab import router as signal_lab_router
from .analysis import Analysis, AnalysisView, analyze
from .exports import Export, export_text
from .recommendations import analyze_preview
from .science import Science, run
from .workspace import LayerRequest, Overlay, Preferences, geometry, detect_axes, layer

PUBLIC_MODE = os.getenv("PUBLIC_MODE", "").strip().lower() in {"1", "true", "yes"}

app = FastAPI(title="Flowing Graphia", docs_url=None, redoc_url=None)
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["*"] if PUBLIC_MODE else ["127.0.0.1", "localhost", "testserver"],
)


@app.middleware("http")
async def local_requests(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and not PUBLIC_MODE:
        lan_ok = bool(re.match(r"^http://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):(5173|8000)$", origin))
        if not lan_ok and origin != str(request.base_url).rstrip("/"):
            return Response("Use the local application.", status_code=403)
    if request.method=="POST" and request.headers.get("content-type","").startswith("application/json"):
        size = request.headers.get("content-length","")
        if not size.isdigit() or int(size)>MAX_PROJECT+1024*1024:
            return Response("JSON request too large or missing length.",status_code=413)
    return await call_next(request)


@app.post("/api/layer")
def workspace_layer(request: LayerRequest):
    return calculate(layer, request)


app.include_router(router)
app.include_router(agent_router)
app.include_router(sync_router)
app.include_router(signal_lab_router)


def report_filename(title):
    stem = title.strip().rstrip(" .")
    while stem.lower().endswith(".pdf"):
        stem = stem[:-4].rstrip(" .")
    safe = re.sub(r'[<>:"/\\|?*\x00-\x1f\x7f]', "_", stem).strip(" .") or "Untitled PDF"
    if re.match(r"^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)", safe, re.IGNORECASE):
        safe = "_" + safe
    safe = safe.encode("utf-8")[:251].decode("utf-8", "ignore").rstrip(" .")
    return safe + ".pdf"


def render_report(body):
    from .reporting import ReportOptions, generate_pdf
    try:
        payload = json.loads(body)
        options = ReportOptions.model_validate(payload["options"])
        raw = json.dumps(payload["project"], ensure_ascii=False).encode()
    except (ValueError, KeyError, TypeError) as error:
        raise ValueError("Check the title, sections, pages and report precision.") from error
    return generate_pdf(raw, options), report_filename(options.title)


@app.post("/api/reports")
async def report(request: Request):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_PROJECT + 1024 * 1024:
            raise HTTPException(413, "Report input exceeds the project limit.")
        body.extend(chunk)
    try:
        async with decode_lock:
            pdf, filename = await asyncio.to_thread(render_report, body)
    except (ValueError, ArithmeticError) as error:
        raise HTTPException(400, str(error)) from error
    return Response(pdf, media_type="application/pdf", headers={
        "Cache-Control": "no-store",
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(filename)}",
    })


def calculate(function, request):
    try:
        with np.errstate(over="raise", invalid="raise", divide="raise"):
            return function(request)
    except (ValueError, ArithmeticError, np.linalg.LinAlgError) as error:
        raise HTTPException(400, str(error)) from error


def study_preview(request):
    from .reporting import science_plot
    study = run(request)
    if study.result.get("ranked") == []:
        return {"study": study, "plot": None}
    png = science_plot(study.result, screen_system=request.systems[request.curves[0].system])
    return {"study": study, "plot": base64.b64encode(png).decode()}


@app.post("/api/science")
async def science(request: Science):
    async with decode_lock:
        return await asyncio.to_thread(calculate, study_preview, request)


@app.post("/api/analysis")
def analysis(request: Analysis, view: AnalysisView = "full"):
    return calculate(lambda data: analyze(data, view), request)


@app.post("/api/export")
def export(request: Export):
    return Response(calculate(export_text, request), media_type="text/plain")


@app.post("/api/digitization")
def manual_edit(request: Edit):
    return calculate(digitize, request)


@app.post("/api/calibration")
def calibration(query: QueryCalibration):
    return evaluate(query)


@app.get("/api/health")
@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/extraction")
@app.post("/api/recommendations")
@app.post("/api/clean")
@app.post("/api/axes")
async def process_image(request: Request, settings: str = Query(max_length=4096)):
    try:
        cleaning = request.url.path.endswith("/clean")
        options = (CleanRequest if cleaning else Settings).model_validate_json(settings)
    except ValidationError as error:
        raise HTTPException(400, "Check the extraction settings and selections.") from error
    # The full-resolution PNG may be larger than the compressed source.
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 100 * 1024 * 1024:
            raise HTTPException(413, "The decoded preview is too large.")
        data.extend(chunk)
    try:
        async with decode_lock:
            operation = analyze_preview if request.url.path.endswith("/recommendations") else process_preview
            if cleaning:
                operation = clean_preview
            elif request.url.path.endswith("/axes"):
                operation = detect_axes
            return await asyncio.to_thread(operation, data, options)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    except (cv2.error, OSError) as error:
        raise HTTPException(400, "Cannot process this image or region.") from error


@app.post("/api/preferences")
def validate_preferences(settings: Preferences):
    return settings


EXAMPLES_DIR = Path(__file__).resolve().parent.parent / "examples"
DEMO_PROJECTS = {
    "complete-demo": ("01_Complete_Demo", "Complete Demo", "Linear, quadratic & sinusoidal curves"),
    "complex-graph": ("02_Complex_Graph", "Complex Graph", "Overlapping exponential & log traces"),
    "noisy-graph": ("03_Noisy_Graph", "Noisy Scan", "Noisy plot with Auto Clean & sinusoid"),
}


@app.get("/api/examples")
def list_examples():
    return [
        {"id": key, "title": title, "summary": summary}
        for key, (folder, title, summary) in DEMO_PROJECTS.items()
        if (EXAMPLES_DIR / folder / "project.fgp").is_file()
    ]


@app.get("/api/examples/{demo_id}")
def read_example(demo_id: str):
    entry = DEMO_PROJECTS.get(demo_id)
    if not entry:
        raise HTTPException(404, "Demo project not found.")
    path = EXAMPLES_DIR / entry[0] / "project.fgp"
    if not path.is_file():
        raise HTTPException(404, "Demo project file is missing.")
    return Response(path.read_bytes(), media_type="application/json", headers={"Cache-Control": "no-store"})


@app.post("/api/overlay")
def overlay(request: Overlay):
    return calculate(geometry, request)


@app.post("/api/images/preview")
async def preview(request: Request, filename: str = Query(max_length=255), number: int = 1):
    too_large = HTTPException(413, "Choose a file no larger than 25 MiB.")
    if int(request.headers.get("content-length", 0)) > MAX_BYTES:
        raise too_large
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise too_large
        data.extend(chunk)
    try:
        async with decode_lock:
            png, metadata = await asyncio.to_thread(import_image, data, filename, number)
    except ImportProblem as error:
        raise HTTPException(400, str(error)) from error
    return Response(png, media_type="image/png", headers={
        "Cache-Control": "no-store", "X-Image-Metadata": json.dumps(metadata),
    })


# =============================================================================
# Single-Server Production Mode: Serve compiled frontend/dist via 100% Python
# =============================================================================
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
async def spa_fallback(full_path: str):
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(404, "API endpoint not found.")
    index_file = FRONTEND_DIST / "index.html"
    if not index_file.is_file():
        raise HTTPException(404, "Frontend build not found. Run npm run build in frontend/.")
    candidate = (FRONTEND_DIST / full_path).resolve()
    if full_path and candidate.is_file() and FRONTEND_DIST.resolve() in candidate.parents:
        return FileResponse(candidate)
    return FileResponse(index_file)
