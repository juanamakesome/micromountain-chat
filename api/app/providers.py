import ipaddress
import json
import os
import time
import uuid
from dataclasses import dataclass
from urllib.parse import urlparse

import aiosqlite
import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user, require_admin
from app.config import settings
from app.crypto import decrypt_secret, encrypt_secret
from app.db import get_db, utc_now

router = APIRouter(prefix="/api/providers", tags=["providers"])

_BLOCKED_HOSTS = {
    "169.254.169.254",
    "169.254.170.2",
    "metadata.google.internal",
    "metadata.goog",
    "fd00:ec2::254",
}

_STATUS_CACHE_TTL_SEC = 15.0


@dataclass
class LiveSeatInfo:
    online: bool
    active_url: str | None = None
    models: list[str] | None = None
    active_model: str | None = None
    context_length: int | None = None
    vision: bool = False
    latency_ms: int | None = None
    error: str | None = None


_seat_cache: dict[str, tuple[float, LiveSeatInfo]] = {}


def invalidate_seat_cache(provider_id: str | None = None) -> None:
    if provider_id is None:
        _seat_cache.clear()
    else:
        _seat_cache.pop(provider_id, None)


class ProviderLiveStatusOut(BaseModel):
    online: bool
    models: list[str] = []
    active_model: str | None = None
    context_length: int | None = None
    vision: bool = False
    latency_ms: int | None = None
    error: str | None = None


class ProviderOut(BaseModel):
    id: str
    name: str
    base_url: str | None = None
    fallback_urls: list[str] = []
    api_key_env: str | None = None
    has_api_key: bool = False
    default_model: str | None = None
    system_prompt: str = ""
    admin_only: bool = False
    enabled: bool = True
    created_at: str
    updated_at: str
    status: ProviderLiveStatusOut | None = None


class ProviderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=1, max_length=500)
    fallback_urls: list[str] = Field(default_factory=list, max_length=8)
    api_key: str | None = Field(default=None, max_length=500)
    api_key_env: str | None = Field(default=None, max_length=100)
    default_model: str | None = Field(default=None, max_length=200)
    system_prompt: str = Field(default="", max_length=20000)
    admin_only: bool = False
    enabled: bool = True


class ProviderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    base_url: str | None = Field(default=None, min_length=1, max_length=500)
    fallback_urls: list[str] | None = Field(default=None, max_length=8)
    api_key: str | None = Field(default=None, max_length=500)
    clear_api_key: bool = False
    api_key_env: str | None = Field(default=None, max_length=100)
    default_model: str | None = Field(default=None, max_length=200)
    system_prompt: str | None = Field(default=None, max_length=20000)
    admin_only: bool | None = None
    enabled: bool | None = None


class ProviderTestOut(BaseModel):
    ok: bool
    active_url: str | None = None
    latency_ms: int
    models: list[str] = []
    active_model: str | None = None
    context_length: int | None = None
    vision: bool = False
    error: str | None = None


def validate_provider_url(raw_url: str) -> str:
    url = raw_url.strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provider URL must be a valid http:// or https:// URL",
        )
    host = parsed.hostname.lower()
    if host in _BLOCKED_HOSTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provider URL targets a blocked metadata endpoint",
        )
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Link-local provider URLs are not allowed",
            )
        if not settings.allow_private_provider_ips and (ip.is_private or ip.is_loopback):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Private/loopback provider IPs are disabled",
            )
    except ValueError:
        if not settings.allow_private_provider_ips and host in (
            "localhost",
            "localhost.localdomain",
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Localhost provider URLs are disabled",
            ) from None
    return url


def _normalize_fallback_urls(raw_urls: list[str], primary: str) -> list[str]:
    out: list[str] = []
    seen = {primary}
    for raw in raw_urls:
        cleaned = raw.strip()
        if not cleaned:
            continue
        valid = validate_provider_url(cleaned)
        if valid not in seen:
            seen.add(valid)
            out.append(valid)
    return out


def _parse_fallback_urls(row: aiosqlite.Row) -> list[str]:
    try:
        parsed = json.loads(row["fallback_urls_json"] or "[]")
        return [str(u) for u in parsed if isinstance(u, str) and u.strip()]
    except Exception:
        return []


def resolve_provider_api_key(row: aiosqlite.Row) -> str | None:
    env_name = (row["api_key_env"] or "").strip()
    if env_name:
        env_val = os.environ.get(env_name, "").strip()
        if env_val:
            return env_val
    return decrypt_secret(row["api_key_enc"])


def provider_headers(row: aiosqlite.Row) -> dict[str, str]:
    headers = {"Accept": "application/json"}
    api_key = resolve_provider_api_key(row)
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    return headers


def _extract_model_metadata(
    items: list[dict], preferred_model: str | None
) -> tuple[list[str], str | None, int | None, bool]:
    models: list[str] = []
    meta_by_id: dict[str, dict] = {}
    for item in items:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        mid = str(item["id"])
        if mid not in meta_by_id:
            models.append(mid)
            meta_by_id[mid] = item

    active_model = None
    if preferred_model and preferred_model in meta_by_id:
        active_model = preferred_model
    elif models:
        active_model = models[0]
    elif preferred_model:
        active_model = preferred_model

    chosen = meta_by_id.get(active_model or "", {})
    context_length = None
    for candidate in (
        chosen.get("context_length"),
        chosen.get("context_window"),
        chosen.get("max_model_len"),
        (chosen.get("meta") or {}).get("n_ctx") if isinstance(chosen.get("meta"), dict) else None,
    ):
        if isinstance(candidate, int) and candidate > 0:
            context_length = candidate
            break

    modalities = chosen.get("modalities") if isinstance(chosen.get("modalities"), dict) else {}
    arch = chosen.get("architecture") if isinstance(chosen.get("architecture"), dict) else {}
    input_mods = (
        arch.get("input_modalities") if isinstance(arch.get("input_modalities"), list) else []
    )
    vision = bool(modalities.get("vision")) or ("image" in input_mods)

    return models, active_model, context_length, vision


async def probe_provider_seat(row: aiosqlite.Row, *, force_refresh: bool = False) -> LiveSeatInfo:
    provider_id = row["id"]
    now = time.monotonic()
    if not force_refresh and provider_id in _seat_cache:
        cached_at, cached_info = _seat_cache[provider_id]
        if now - cached_at < _STATUS_CACHE_TTL_SEC:
            return cached_info

    urls = [row["base_url"].rstrip("/"), *_parse_fallback_urls(row)]
    headers = provider_headers(row)
    last_error = "No endpoint responded"

    async with httpx.AsyncClient(timeout=3.0, follow_redirects=False) as client:
        for base in urls:
            t0 = time.perf_counter()
            try:
                resp = await client.get(f"{base}/models", headers=headers)
                resp.raise_for_status()
                payload = resp.json()
                latency_ms = int((time.perf_counter() - t0) * 1000)
                items = payload.get("data", []) if isinstance(payload, dict) else []
                models, active_model, ctx_len, vision = _extract_model_metadata(
                    items, row["default_model"]
                )
                info = LiveSeatInfo(
                    online=True,
                    active_url=base,
                    models=models,
                    active_model=active_model,
                    context_length=ctx_len,
                    vision=vision,
                    latency_ms=latency_ms,
                )
                _seat_cache[provider_id] = (now, info)
                return info
            except httpx.HTTPStatusError as exc:
                last_error = f"HTTP {exc.response.status_code} from {base}"
            except Exception as exc:
                last_error = str(exc) or f"Could not reach {base}"

    offline = LiveSeatInfo(online=False, models=[], error=last_error)
    _seat_cache[provider_id] = (now, offline)
    return offline


def _row_to_provider(
    row: aiosqlite.Row,
    *,
    is_admin: bool,
    live: LiveSeatInfo | None = None,
) -> ProviderOut:
    env_name = (row["api_key_env"] or "").strip() or None
    has_key = bool(row["api_key_enc"]) or bool(env_name and os.environ.get(env_name, "").strip())
    status_out = None
    if live is not None:
        status_out = ProviderLiveStatusOut(
            online=live.online,
            models=live.models or [],
            active_model=live.active_model,
            context_length=live.context_length,
            vision=live.vision,
            latency_ms=live.latency_ms,
            error=live.error if is_admin else None,
        )

    if not is_admin:
        # Never expose internal LAN IPs, fallback URLs, or API key config to guests
        return ProviderOut(
            id=row["id"],
            name=row["name"],
            base_url=None,
            fallback_urls=[],
            api_key_env=None,
            has_api_key=False,
            default_model=row["default_model"] or None,
            system_prompt="",
            admin_only=False,
            enabled=bool(row["enabled"]),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            status=status_out,
        )

    return ProviderOut(
        id=row["id"],
        name=row["name"],
        base_url=row["base_url"],
        fallback_urls=_parse_fallback_urls(row),
        api_key_env=env_name,
        has_api_key=has_key,
        default_model=row["default_model"] or None,
        system_prompt=row["system_prompt"] or "",
        admin_only=bool(row["admin_only"]),
        enabled=bool(row["enabled"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        status=status_out,
    )


async def get_accessible_provider(
    db: aiosqlite.Connection, user: UserOut, provider_id: str | None
) -> aiosqlite.Row | None:
    if provider_id:
        if user.is_admin:
            cur = await db.execute(
                "SELECT * FROM providers WHERE id = ? AND enabled = 1",
                (provider_id,),
            )
        else:
            cur = await db.execute(
                "SELECT * FROM providers WHERE id = ? AND enabled = 1 AND admin_only = 0",
                (provider_id,),
            )
        return await cur.fetchone()

    if user.is_admin:
        cur = await db.execute("SELECT * FROM providers WHERE enabled = 1 ORDER BY created_at ASC")
    else:
        cur = await db.execute(
            "SELECT * FROM providers WHERE enabled = 1 AND admin_only = 0 ORDER BY created_at ASC"
        )
    rows = await cur.fetchall()
    if not rows:
        return None
    for row in rows:
        info = await probe_provider_seat(row)
        if info.online:
            return row
    return rows[0]


@router.get("", response_model=list[ProviderOut])
async def list_providers(
    probe: bool = Query(default=True),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ProviderOut]:
    if user.is_admin:
        cursor = await db.execute("SELECT * FROM providers ORDER BY created_at ASC")
    else:
        cursor = await db.execute(
            "SELECT * FROM providers WHERE enabled = 1 AND admin_only = 0 ORDER BY created_at ASC"
        )
    rows = await cursor.fetchall()
    out: list[ProviderOut] = []
    for r in rows:
        live = await probe_provider_seat(r) if (probe and r["enabled"]) else None
        out.append(_row_to_provider(r, is_admin=user.is_admin, live=live))
    return out


@router.post("", response_model=ProviderOut, status_code=status.HTTP_201_CREATED)
async def create_provider(
    body: ProviderCreate,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> ProviderOut:
    base_url = validate_provider_url(body.base_url)
    fallbacks = _normalize_fallback_urls(body.fallback_urls, base_url)
    provider_id = str(uuid.uuid4())
    now = utc_now()
    api_key_enc = (
        encrypt_secret(body.api_key.strip()) if body.api_key and body.api_key.strip() else None
    )
    api_key_env = (
        body.api_key_env.strip() if body.api_key_env and body.api_key_env.strip() else None
    )
    default_model = (
        body.default_model.strip() if body.default_model and body.default_model.strip() else None
    )

    await db.execute(
        """
        INSERT INTO providers (
            id, name, base_url, fallback_urls_json, api_key_enc, api_key_env,
            default_model, system_prompt, admin_only, enabled, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            provider_id,
            body.name.strip(),
            base_url,
            json.dumps(fallbacks),
            api_key_enc,
            api_key_env,
            default_model,
            body.system_prompt.strip(),
            1 if body.admin_only else 0,
            1 if body.enabled else 0,
            now,
            now,
        ),
    )
    await db.commit()
    invalidate_seat_cache(provider_id)
    cursor = await db.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = await cursor.fetchone()
    assert row is not None
    return _row_to_provider(row, is_admin=True)


@router.patch("/{provider_id}", response_model=ProviderOut)
async def update_provider(
    provider_id: str,
    body: ProviderUpdate,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> ProviderOut:
    cursor = await db.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found")

    name = body.name.strip() if body.name is not None else row["name"]
    base_url = (
        validate_provider_url(body.base_url) if body.base_url is not None else row["base_url"]
    )
    if body.fallback_urls is not None:
        fallbacks = _normalize_fallback_urls(body.fallback_urls, base_url)
    else:
        fallbacks = _parse_fallback_urls(row)

    if body.clear_api_key:
        api_key_enc = None
    elif body.api_key is not None and body.api_key.strip():
        api_key_enc = encrypt_secret(body.api_key.strip())
    else:
        api_key_enc = row["api_key_enc"]

    api_key_env = (
        (body.api_key_env.strip() or None) if body.api_key_env is not None else row["api_key_env"]
    )
    default_model = (
        (body.default_model.strip() or None)
        if body.default_model is not None
        else row["default_model"]
    )
    system_prompt = (
        body.system_prompt.strip()
        if body.system_prompt is not None
        else (row["system_prompt"] or "")
    )
    admin_only = (1 if body.admin_only else 0) if body.admin_only is not None else row["admin_only"]
    enabled = (1 if body.enabled else 0) if body.enabled is not None else row["enabled"]
    now = utc_now()

    await db.execute(
        """
        UPDATE providers
        SET name = ?, base_url = ?, fallback_urls_json = ?, api_key_enc = ?, api_key_env = ?,
            default_model = ?, system_prompt = ?, admin_only = ?, enabled = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            name,
            base_url,
            json.dumps(fallbacks),
            api_key_enc,
            api_key_env,
            default_model,
            system_prompt,
            admin_only,
            enabled,
            now,
            provider_id,
        ),
    )
    await db.commit()
    invalidate_seat_cache(provider_id)
    cursor = await db.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    updated = await cursor.fetchone()
    assert updated is not None
    return _row_to_provider(updated, is_admin=True)


@router.delete("/{provider_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_provider(
    provider_id: str,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute("DELETE FROM providers WHERE id = ?", (provider_id,))
    await db.commit()
    invalidate_seat_cache(provider_id)
    if cursor.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found")


@router.post("/{provider_id}/test", response_model=ProviderTestOut)
async def test_provider(
    provider_id: str,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> ProviderTestOut:
    cursor = await db.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found")

    info = await probe_provider_seat(row, force_refresh=True)
    return ProviderTestOut(
        ok=info.online,
        active_url=info.active_url,
        latency_ms=info.latency_ms or 0,
        models=info.models or [],
        active_model=info.active_model,
        context_length=info.context_length,
        vision=info.vision,
        error=info.error,
    )


@router.get("/{provider_id}/models", response_model=list[str])
async def list_provider_models(
    provider_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[str]:
    row = await get_accessible_provider(db, user, provider_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Provider not found")
    info = await probe_provider_seat(row)
    if not info.online:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=info.error or "Provider is offline",
        )
    return info.models or []
