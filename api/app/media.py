"""Media utilities: background removal (sidecar / rembg / smart fallback) and local image gen."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import re
import tempfile
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any, Literal

import aiosqlite
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user, require_admin
from app.config import settings
from app.crypto import decrypt_secret, encrypt_secret
from app.db import get_db, utc_now
from app.files import IMAGE_MIME_TYPES, AttachmentOut
from app.providers import validate_provider_url

router = APIRouter(prefix="/api/media", tags=["media"])

_KEY_IMG_URL = "image_gen_base_url"
_KEY_IMG_KEY = "image_gen_api_key_enc"
_KEY_IMG_MODEL = "image_gen_model"
_IMAGE_GEN_SEMAPHORE = asyncio.Semaphore(1)


class MediaStatusOut(BaseModel):
    bg_remove_enabled: bool
    bg_remove_mode: Literal["sidecar", "local_rembg", "basic"]
    image_gen_enabled: bool
    image_gen_base_url: str | None = None
    image_gen_model: str | None = None
    has_image_gen_api_key: bool = False


class ImageEngineUpdate(BaseModel):
    base_url: str = Field(default="", max_length=500)
    model: str = Field(default="", max_length=200)
    api_key: str | None = Field(default=None, max_length=500)
    clear_api_key: bool = False


class ImageEngineTestOut(BaseModel):
    ok: bool
    latency_ms: int
    models: list[str] = []
    error: str | None = None


class GenerateImageRequest(BaseModel):
    prompt: str = Field(min_length=2, max_length=2000)
    size: str = Field(default="1024x1024", max_length=32)


class EditImageRequest(BaseModel):
    image_id: str = Field(min_length=1, max_length=128)
    prompt: str = Field(min_length=2, max_length=2000)
    size: str | None = Field(default=None, max_length=32)


async def get_image_engine_config(db: aiosqlite.Connection) -> dict[str, Any]:
    cur = await db.execute(
        "SELECT key, value FROM app_settings WHERE key IN (?, ?, ?)",
        (_KEY_IMG_URL, _KEY_IMG_KEY, _KEY_IMG_MODEL),
    )
    rows = {r["key"]: r["value"] for r in await cur.fetchall()}

    base_url = (rows.get(_KEY_IMG_URL) or settings.image_gen_base_url or "").strip().rstrip("/")
    model = (rows.get(_KEY_IMG_MODEL) or settings.image_gen_model or "").strip()

    api_key = ""
    if rows.get(_KEY_IMG_KEY):
        try:
            api_key = decrypt_secret(rows[_KEY_IMG_KEY])
        except Exception:
            api_key = ""
    elif settings.image_gen_api_key.strip():
        api_key = settings.image_gen_api_key.strip()

    return {
        "base_url": base_url,
        "model": model,
        "api_key": api_key,
        "has_api_key": bool(api_key),
    }


def _detect_local_rembg() -> bool:
    try:
        import importlib.util

        return importlib.util.find_spec("rembg") is not None
    except Exception:
        return False


def _media_sidecar_url() -> str:
    return settings.media_service_url.strip().rstrip("/")


async def _check_sidecar_healthy(url: str) -> bool:
    if not url:
        return False
    try:
        async with httpx.AsyncClient(timeout=2.0, follow_redirects=False) as client:
            resp = await client.get(f"{url}/health")
            return resp.status_code == 200
    except Exception:
        return False


async def save_image_attachment(
    db: aiosqlite.Connection,
    *,
    user_id: str,
    filename: str,
    content_type: str,
    data: bytes,
    metadata: dict[str, Any] | None = None,
) -> AttachmentOut:
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "_", Path(filename).name).strip(" .")
    safe_name = (cleaned or "image.png")[:180]
    file_id = str(uuid.uuid4())
    user_dir = settings.upload_path / user_id
    user_dir.mkdir(parents=True, exist_ok=True)
    dest = user_dir / f"{file_id}_{safe_name}"

    fd, tmp_path = tempfile.mkstemp(dir=user_dir, prefix=".tmp_")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp_path, dest)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise

    now = utc_now()
    rel_path = f"{user_id}/{file_id}_{safe_name}"
    meta_json = json.dumps(metadata) if metadata else None
    await db.execute(
        """
        INSERT INTO attachments (
            id, user_id, filename, content_type, size_bytes,
            storage_path, extracted_text, metadata_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
        """,
        (file_id, user_id, safe_name, content_type, len(data), rel_path, meta_json, now),
    )
    await db.commit()
    return AttachmentOut(
        id=file_id,
        filename=safe_name,
        content_type=content_type,
        size_bytes=len(data),
        is_image=content_type in IMAGE_MIME_TYPES,
        has_text=False,
        created_at=now,
    )


def _basic_border_cutout(data: bytes) -> bytes:
    """Clean border-sampled flood-fill cutout fallback when neural rembg sidecar is absent."""
    from PIL import Image, ImageFilter

    img = Image.open(io.BytesIO(data)).convert("RGBA")
    w, h = img.size
    if w * h > 1_000_000:
        img.thumbnail((1000, 1000))
        w, h = img.size

    px = img.load()
    assert px is not None

    # Sample the 4 corners and mid-edges to estimate the background color
    samples = [
        px[0, 0][:3],
        px[w - 1, 0][:3],
        px[0, h - 1][:3],
        px[w - 1, h - 1][:3],
        px[w // 2, 0][:3],
        px[w // 2, h - 1][:3],
        px[0, h // 2][:3],
        px[w - 1, h // 2][:3],
    ]
    bg_r = sum(c[0] for c in samples) // len(samples)
    bg_g = sum(c[1] for c in samples) // len(samples)
    bg_b = sum(c[2] for c in samples) // len(samples)

    tol_sq = 48 * 48
    soft_sq = 66 * 66

    visited = bytearray(w * h)
    mask = Image.new("L", (w, h), 255)
    mpx = mask.load()
    assert mpx is not None

    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        q.append((x, 0))
        q.append((x, h - 1))
    for y in range(1, h - 1):
        q.append((0, y))
        q.append((w - 1, y))

    while q:
        x, y = q.popleft()
        idx = y * w + x
        if visited[idx]:
            continue
        visited[idx] = 1
        r, g, b, a = px[x, y]
        if a < 10:
            mpx[x, y] = 0
        else:
            dr = r - bg_r
            dg = g - bg_g
            db = b - bg_b
            dist_sq = dr * dr + dg * dg + db * db
            if dist_sq <= tol_sq:
                mpx[x, y] = 0
            elif dist_sq <= soft_sq:
                ratio = (dist_sq - tol_sq) / max(1, soft_sq - tol_sq)
                mpx[x, y] = int(255 * ratio)
                continue
            else:
                continue
        if x > 0 and not visited[idx - 1]:
            q.append((x - 1, y))
        if x + 1 < w and not visited[idx + 1]:
            q.append((x + 1, y))
        if y > 0 and not visited[idx - w]:
            q.append((x, y - 1))
        if y + 1 < h and not visited[idx + w]:
            q.append((x, y + 1))

    # Slight feather to avoid jagged edges
    mask = mask.filter(ImageFilter.GaussianBlur(radius=0.6))
    img.putalpha(mask)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def remove_background_attachment(
    db: aiosqlite.Connection,
    *,
    user_id: str,
    file_id: str,
) -> AttachmentOut:
    cur = await db.execute(
        "SELECT * FROM attachments WHERE id = ? AND user_id = ?",
        (file_id, user_id),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    if row["content_type"] not in IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Background removal only supports PNG, JPEG, WebP, or GIF images",
        )

    full_path = (settings.upload_path / row["storage_path"]).resolve()
    if not full_path.is_relative_to(settings.upload_path.resolve()) or not full_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image missing on disk")

    raw_bytes = full_path.read_bytes()
    out_png: bytes | None = None

    sidecar = _media_sidecar_url()
    if sidecar:
        try:
            async with httpx.AsyncClient(timeout=60.0, follow_redirects=False) as client:
                resp = await client.post(
                    f"{sidecar}/remove-bg",
                    files={"file": (row["filename"], raw_bytes, row["content_type"])},
                )
                if resp.status_code == 200 and resp.content:
                    out_png = resp.content
        except Exception:
            out_png = None

    if out_png is None and _detect_local_rembg():
        def _run_local_rembg(img_bytes: bytes) -> bytes:
            from rembg import remove

            return remove(img_bytes)

        out_png = await asyncio.to_thread(_run_local_rembg, raw_bytes)

    if out_png is None:
        from PIL import Image

        try:
            out_png = await asyncio.to_thread(_basic_border_cutout, raw_bytes)
        except Image.DecompressionBombError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Image dimensions exceed safety limit",
            ) from exc

    stem = Path(row["filename"]).stem or "image"
    return await save_image_attachment(
        db,
        user_id=user_id,
        filename=f"{stem}-cutout.png",
        content_type="image/png",
        data=out_png,
    )


def _normalize_image_size(size: str) -> str:
    allowed = {"512x512", "768x768", "1024x1024", "1024x1792", "1792x1024", "1280x720", "720x1280"}
    s = (size or "1024x1024").strip().lower()
    if s in allowed:
        return s
    if re.fullmatch(r"\d{3,4}x\d{3,4}", s):
        return s
    return "1024x1024"


async def generate_image_attachment(
    db: aiosqlite.Connection,
    *,
    user_id: str,
    prompt: str,
    size: str = "1024x1024",
) -> AttachmentOut:
    cfg = await get_image_engine_config(db)
    base_url = cfg["base_url"]
    if not base_url:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No Image Generation engine is configured yet (Settings -> Engines).",
        )

    endpoint = (
        base_url if base_url.endswith("/images/generations") else f"{base_url}/images/generations"
    )
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if cfg["api_key"]:
        headers["Authorization"] = f"Bearer {cfg['api_key']}"

    payload: dict[str, Any] = {
        "prompt": prompt.strip(),
        "n": 1,
        "size": _normalize_image_size(size),
        "response_format": "b64_json",
    }
    if cfg["model"]:
        payload["model"] = cfg["model"]

    try:
        async with _IMAGE_GEN_SEMAPHORE:
            async with httpx.AsyncClient(timeout=180.0, follow_redirects=False) as client:
                resp = await client.post(endpoint, headers=headers, json=payload)
                if resp.status_code >= 400:
                    detail = resp.text[:300]
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail=f"Image engine returned HTTP {resp.status_code}: {detail}",
                    )
                body = resp.json()
                items = body.get("data") or []
                if not items or not isinstance(items[0], dict):
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Image engine returned no image data",
                    )
                first = items[0]
                img_bytes: bytes | None = None
                if first.get("b64_json"):
                    img_bytes = base64.b64decode(first["b64_json"])
                elif first.get("url"):
                    img_url = str(first["url"])
                    validate_provider_url(img_url)
                    dl = await client.get(img_url)
                    if dl.status_code == 200:
                        img_bytes = dl.content
                if not img_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Could not decode generated image",
                    )
                if len(img_bytes) > settings.max_upload_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Generated image exceeds maximum allowed file size",
                    )
    except HTTPException:
        raise
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach image engine: {exc}",
        ) from exc

    norm_size = _normalize_image_size(size)
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", prompt.strip().lower()).strip("-")[:40] or "generated"
    return await save_image_attachment(
        db,
        user_id=user_id,
        filename=f"{slug}.png",
        content_type="image/png",
        data=img_bytes,
        metadata={
            "mode": "generate",
            "prompt": prompt.strip()[:1500],
            "size": norm_size,
        },
    )


async def edit_image_attachment(
    db: aiosqlite.Connection,
    *,
    user_id: str,
    image_id: str,
    prompt: str,
    size: str | None = None,
) -> AttachmentOut:
    cfg = await get_image_engine_config(db)
    base_url = cfg["base_url"]
    if not base_url:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No Image Generation engine is configured yet (Settings -> Engines).",
        )

    cur = await db.execute(
        "SELECT filename, content_type, storage_path FROM attachments WHERE id = ? AND user_id = ?",
        (image_id, user_id),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Source image not found")
    if row["content_type"] not in IMAGE_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Attachment is not an image"
        )

    src_path = (settings.upload_path / row["storage_path"]).resolve()
    root_path = settings.upload_path.resolve()
    if root_path not in src_path.parents or not src_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Source image file missing"
        )
    src_bytes = src_path.read_bytes()

    if base_url.endswith("/images/edits"):
        endpoint = base_url
    elif base_url.endswith("/images/generations"):
        endpoint = f"{base_url[:-len('/images/generations')]}/images/edits"
    else:
        endpoint = f"{base_url}/images/edits"

    headers: dict[str, str] = {}
    if cfg["api_key"]:
        headers["Authorization"] = f"Bearer {cfg['api_key']}"

    norm_size = _normalize_image_size(size) if size and size.strip() else None
    form_data: dict[str, str] = {
        "prompt": prompt.strip(),
        "n": "1",
        "output_format": "png",
    }
    if norm_size:
        form_data["size"] = norm_size
    if cfg["model"]:
        form_data["model"] = cfg["model"]

    try:
        async with _IMAGE_GEN_SEMAPHORE:
            async with httpx.AsyncClient(timeout=180.0, follow_redirects=False) as client:
                resp = await client.post(
                    endpoint,
                    headers=headers,
                    data=form_data,
                    files={"image": (row["filename"], src_bytes, row["content_type"])},
                )
                if resp.status_code >= 400:
                    detail = resp.text[:300]
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail=f"Image edit engine returned HTTP {resp.status_code}: {detail}",
                    )
                body = resp.json()
                items = body.get("data") or []
                if not items or not isinstance(items[0], dict):
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Image edit engine returned no image data",
                    )
                first = items[0]
                img_bytes: bytes | None = None
                if first.get("b64_json"):
                    img_bytes = base64.b64decode(first["b64_json"])
                elif first.get("url"):
                    img_url = str(first["url"])
                    validate_provider_url(img_url)
                    dl = await client.get(img_url)
                    if dl.status_code == 200:
                        img_bytes = dl.content
                if not img_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Could not decode edited image",
                    )
                if len(img_bytes) > settings.max_upload_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Edited image exceeds maximum allowed file size",
                    )
    except HTTPException:
        raise
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach image engine: {exc}",
        ) from exc

    slug = re.sub(r"[^a-zA-Z0-9]+", "-", prompt.strip().lower()).strip("-")[:36] or "edited"
    return await save_image_attachment(
        db,
        user_id=user_id,
        filename=f"{slug}-edit.png",
        content_type="image/png",
        data=img_bytes,
        metadata={
            "mode": "edit",
            "prompt": prompt.strip()[:1500],
            "source_image_id": image_id,
            "size": norm_size or "source",
        },
    )


@router.get("/status", response_model=MediaStatusOut)
async def media_status(
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> MediaStatusOut:
    cfg = await get_image_engine_config(db)
    sidecar = _media_sidecar_url()
    bg_mode: Literal["sidecar", "local_rembg", "basic"] = "basic"
    if sidecar and await _check_sidecar_healthy(sidecar):
        bg_mode = "sidecar"
    elif _detect_local_rembg():
        bg_mode = "local_rembg"

    return MediaStatusOut(
        bg_remove_enabled=True,
        bg_remove_mode=bg_mode,
        image_gen_enabled=bool(cfg["base_url"]),
        image_gen_base_url=cfg["base_url"] or None if user.is_admin else None,
        image_gen_model=cfg["model"] or None,
        has_image_gen_api_key=cfg["has_api_key"] if user.is_admin else False,
    )


@router.patch("/image-engine", response_model=MediaStatusOut)
async def update_image_engine(
    body: ImageEngineUpdate,
    admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> MediaStatusOut:
    url = body.base_url.strip().rstrip("/")
    if url:
        validate_provider_url(url)

    now = utc_now()
    updates: list[tuple[str, str]] = [
        (_KEY_IMG_URL, url),
        (_KEY_IMG_MODEL, body.model.strip()),
    ]
    if body.clear_api_key:
        updates.append((_KEY_IMG_KEY, ""))
    elif body.api_key is not None and body.api_key.strip():
        updates.append((_KEY_IMG_KEY, encrypt_secret(body.api_key.strip())))

    for key, val in updates:
        await db.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (key, val, now),
        )
    await db.commit()
    return await media_status(user=admin, db=db)


@router.post("/image-engine/test", response_model=ImageEngineTestOut)
async def test_image_engine(
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> ImageEngineTestOut:
    cfg = await get_image_engine_config(db)
    base_url = cfg["base_url"]
    if not base_url:
        return ImageEngineTestOut(ok=False, latency_ms=0, error="No image engine URL configured")

    headers: dict[str, str] = {}
    if cfg["api_key"]:
        headers["Authorization"] = f"Bearer {cfg['api_key']}"

    t0 = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=6.0, follow_redirects=False) as client:
            resp = await client.get(f"{base_url}/models", headers=headers)
            ms = int((time.perf_counter() - t0) * 1000)
            if resp.status_code == 200:
                data = resp.json()
                models = [
                    str(m["id"])
                    for m in (data.get("data") or [])
                    if isinstance(m, dict) and m.get("id")
                ]
                return ImageEngineTestOut(ok=True, latency_ms=ms, models=models)
            # Some image servers don't implement /models; try /health on origin
            root = re.sub(r"/v1/?$", "", base_url)
            h_resp = await client.get(f"{root}/health", headers=headers)
            ms = int((time.perf_counter() - t0) * 1000)
            if h_resp.status_code < 400:
                return ImageEngineTestOut(ok=True, latency_ms=ms)
            return ImageEngineTestOut(
                ok=False, latency_ms=ms, error=f"Server returned HTTP {resp.status_code}"
            )
    except Exception as exc:
        ms = int((time.perf_counter() - t0) * 1000)
        return ImageEngineTestOut(ok=False, latency_ms=ms, error=str(exc))


@router.post("/remove-bg/{file_id}", response_model=AttachmentOut)
async def remove_bg_endpoint(
    file_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> AttachmentOut:
    return await remove_background_attachment(db, user_id=user.id, file_id=file_id)


@router.post("/generate-image", response_model=AttachmentOut)
async def generate_image_endpoint(
    body: GenerateImageRequest,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> AttachmentOut:
    return await generate_image_attachment(
        db,
        user_id=user.id,
        prompt=body.prompt,
        size=body.size,
    )


@router.post("/edit-image", response_model=AttachmentOut)
async def edit_image_endpoint(
    body: EditImageRequest,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> AttachmentOut:
    return await edit_image_attachment(
        db,
        user_id=user.id,
        image_id=body.image_id,
        prompt=body.prompt,
        size=body.size,
    )
