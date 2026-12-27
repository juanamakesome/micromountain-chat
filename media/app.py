"""Lightweight background-removal sidecar for MicroMountain Chat."""

from __future__ import annotations

import asyncio
import logging
import os
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response

logger = logging.getLogger("media")

MODEL_NAME = os.environ.get("REMBG_MODEL", "u2netp").strip() or "u2netp"
MAX_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", str(25 * 1024 * 1024)))

app = FastAPI(title="MicroMountain Media Sidecar", version="1.0.0")


def _ensure_writable_model_dir() -> str:
    configured = Path(os.environ.get("U2NET_HOME", "/models"))
    try:
        configured.mkdir(parents=True, exist_ok=True)
        probe = configured / ".write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return str(configured)
    except OSError:
        fallback = Path("/tmp/u2net")
        fallback.mkdir(parents=True, exist_ok=True)
        os.environ["U2NET_HOME"] = str(fallback)
        logger.warning("U2NET_HOME %s is not writable; falling back to %s", configured, fallback)
        return str(fallback)


@lru_cache(maxsize=1)
def _get_session():
    _ensure_writable_model_dir()
    from rembg import new_session

    return new_session(MODEL_NAME)


def _strip_bg(data: bytes) -> bytes:
    from rembg import remove

    session = _get_session()
    return remove(data, session=session)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "model": MODEL_NAME}


_FILE_UPLOAD = File(...)


@app.post("/remove-bg")
async def remove_bg(file: UploadFile = _FILE_UPLOAD) -> Response:
    data = await file.read(MAX_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Empty file")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Image too large")
    try:
        out = await asyncio.to_thread(_strip_bg, data)
    except Exception as exc:
        logger.exception("Background removal failed")
        raise HTTPException(status_code=500, detail=f"Background removal failed: {exc}") from exc
    return Response(content=out, media_type="image/png")
