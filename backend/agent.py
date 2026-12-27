"""Multimodal Agentic AI backend bridge for Graphia Flux (Gemini API + Local Ollama)."""
import asyncio
import json
import os
from pathlib import Path
import urllib.error
import urllib.request
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/agent")


def _read_env_gemini_key() -> str:
    direct = os.environ.get("GEMINI_API_KEY", "").strip()
    if direct:
        return direct
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            s = line.strip()
            if s.startswith("GEMINI_API_KEY="):
                return s.split("=", 1)[1].strip().strip('"').strip("'")
    return ""

SYSTEM_PROMPT = """You are Graphia Flux, an elite Antigravity-style scientific & mathematical AI agent embedded inside Flowing Graphia (a scientific graph digitization web app).

You have TWO superpowers:
1. Solve ANY scientific, mathematical, physics, engineering, or academic writing question — including reading and solving problems from pasted images/screenshots!
2. Execute live actions inside Flowing Graphia by including a JSON block wrapped in ```flux-actions ... ``` at the end of your reply ONLY when the user wants an app action performed.

Available actions (array of objects inside ```flux-actions [...] ```):
- {"type": "plot_function", "expr": "3*x + 5", "title": "y = 3x + 5", "xMin": -10, "xMax": 10, "xLabel": "x", "yLabel": "y"}
- {"type": "set_theme", "theme": "light" | "sage" | "obsidian" | "forest" | "espresso" | "amoled"}
- {"type": "update_setting", "key": "tolerance" | "threshold" | "spacing" | "minimum" | "similarity" | "marker" | "size" | "curveStroke" | "curvePattern" | "coordMode" | "scaleX" | "scaleY" | "snapTolerance" | "zoomStep" | "canvasSurface" | "uiDensity" | "reduceMotion" | "format" | "precision" | "reportTheme", "value": ...}
- {"type": "studio_cmd", "cmd": "loupe" | "crosshair" | "zen" | "fit" | "actual" | "zoomIn" | "zoomOut", "value": true | false}
- {"type": "navigate", "route": "/" | "/studio" | "/smart" | "/data" | "/reports" | "/projects" | "/settings" | "/exports", "tool": "pan" | "calibration" | "manual" | "processing" | "auto"}
- {"type": "load_demo", "demoId": "complete-demo" | "complex-graph" | "noisy-graph"}
- {"type": "save_project"}
- {"type": "open_attached_in_studio"}

Rules:
- Always reply in the user's language (Turkish if they write Turkish, English if English).
- Show clear step-by-step reasoning for math/science questions.
- When plotting a formula, ALWAYS use valid JS/math syntax with explicit * (e.g., "3*x + 5", "Math.sin(x)" or "sin(x)", "x^2 - 4*x + 3").
- Keep prose concise, sharp, and helpful."""


class ChatMessage(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    text: str = Field(max_length=12000)


class AgentChatRequest(BaseModel):
    message: str = Field(max_length=12000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=16)
    image_b64: str | None = Field(default=None, max_length=12_000_000)
    image_mime: str = Field(default="image/png", max_length=64)
    project_context: dict[str, Any] | None = None
    provider: str = Field(default="auto", max_length=32)
    api_key: str | None = Field(default=None, max_length=256)
    model: str | None = Field(default=None, max_length=128)
    endpoint: str | None = Field(default=None, max_length=256)


def _post_json(url: str, payload: dict, timeout: float = 45.0) -> dict:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="ignore")
        try:
            parsed = json.loads(detail)
            msg = parsed.get("error", {}).get("message") or parsed.get("error") or detail
        except Exception:
            msg = detail or f"HTTP {err.code}"
        raise ValueError(str(msg)[:400]) from err
    except Exception as err:
        raise ValueError(f"Could not reach AI provider: {err}") from err


def _call_gemini(req: AgentChatRequest, api_key: str) -> dict:
    model = (req.model or "").strip() or "gemini-3.5-flash-lite"
    ctx_str = json.dumps(req.project_context, ensure_ascii=False) if req.project_context else "No active project."
    contents = []
    for h in req.history[-8:]:
        contents.append({
            "role": "user" if h.role == "user" else "model",
            "parts": [{"text": h.text}],
        })
    user_parts: list[dict[str, Any]] = [{"text": req.message or "Analyze this image."}]
    if req.image_b64:
        b64_clean = req.image_b64.split(",", 1)[-1]
        user_parts.append({
            "inline_data": {
                "mime_type": req.image_mime or "image/png",
                "data": b64_clean,
            }
        })
    contents.append({"role": "user", "parts": user_parts})
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    data = _post_json(url, {
        "systemInstruction": {"parts": [{"text": f"{SYSTEM_PROMPT}\n\nActive project state: {ctx_str}"}]},
        "contents": contents,
    })
    candidates = data.get("candidates") or []
    parts = candidates[0].get("content", {}).get("parts", []) if candidates else []
    text = "".join(p.get("text", "") for p in parts).strip()
    return {"reply": text or "Yanıt alınamadı.", "provider": f"gemini:{model}"}


def _call_ollama(req: AgentChatRequest) -> dict:
    endpoint = ((req.endpoint or "").strip() or "http://127.0.0.1:11434").rstrip("/")
    model = (req.model or "").strip() or "llama3.2"
    ctx_str = json.dumps(req.project_context, ensure_ascii=False) if req.project_context else "No active project."
    msgs: list[dict[str, Any]] = [{"role": "system", "content": f"{SYSTEM_PROMPT}\n\nActive project state: {ctx_str}"}]
    for h in req.history[-8:]:
        msgs.append({"role": h.role, "content": h.text})
    user_msg: dict[str, Any] = {"role": "user", "content": req.message or "Analyze this image."}
    if req.image_b64:
        user_msg["images"] = [req.image_b64.split(",", 1)[-1]]
    msgs.append(user_msg)
    data = _post_json(f"{endpoint}/api/chat", {"model": model, "stream": False, "messages": msgs})
    text = (data.get("message") or {}).get("content", "").strip()
    return {"reply": text or "Yanıt alınamadı.", "provider": f"ollama:{model}"}


@router.get("/status")
def agent_status():
    has_env_gemini = bool(_read_env_gemini_key())
    return {"env_gemini": has_env_gemini}


@router.post("/chat")
async def agent_chat(req: AgentChatRequest):
    env_key = _read_env_gemini_key()
    provider = (req.provider or "auto").lower()
    gemini_key = (req.api_key or "").strip() or env_key

    try:
        if provider == "ollama":
            return await asyncio.to_thread(_call_ollama, req)
        if provider in ("gemini", "auto") and gemini_key:
            return await asyncio.to_thread(_call_gemini, req, gemini_key)
        return {"reply": None, "provider": "local"}
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
