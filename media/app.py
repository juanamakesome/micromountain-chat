"""Lightweight background-removal sidecar for MicroMountain Chat."""

from __future__ import annotations

import asyncio
import os
from functools import lru_cache

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response

MODEL_NAME = os.environ.get("REMBG_MODEL", "u2netp").strip() or "u2netp"
MAX_BYTES = int(os.environ.get("MAX_UPLOAD_BYTES", str(25 * 1024 * 1024)))

app = FastAPI(title="MicroMountain Media Sidecar", version="1.0.0")


@lru_cache(maxsize=1)
def _get_session():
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
        raise HTTPException(status_code=400, detail=f"Background removal failed: {exc}") from exc
    return Response(content=out, media_type="image/png")
