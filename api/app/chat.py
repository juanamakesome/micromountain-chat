import base64
import json
import time
import uuid
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from typing import Any, Literal

import aiosqlite
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user
from app.config import settings
from app.db import get_db, utc_now
from app.files import IMAGE_MIME_TYPES
from app.providers import get_accessible_provider, probe_provider_seat, provider_headers
from app.search import SearchSource, format_sources_for_prompt, search_searxng

router = APIRouter(prefix="/api/chat", tags=["chat"])

MAX_ACTIVE_MEMORIES = 20
ADMIN_MAX_HISTORY_MESSAGES = 60

# Lightweight in-memory hardware guardrails for non-admin users
_active_streams: dict[str, int] = defaultdict(int)
_rate_windows: dict[str, deque[float]] = defaultdict(deque)


def reset_guardrails() -> None:
    _active_streams.clear()
    _rate_windows.clear()


def get_active_stream_count(user_id: str) -> int:
    return _active_streams.get(user_id, 0)


def _check_guest_guardrails(user: UserOut) -> None:
    if user.is_admin:
        return
    if _active_streams[user.id] >= settings.guest_max_concurrent_streams:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Another response is already streaming. Wait for it to finish or press Stop.",
        )
    now = time.monotonic()
    window = _rate_windows[user.id]
    while window and now - window[0] >= 60.0:
        window.popleft()
    if len(window) >= settings.guest_rate_limit_per_min:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit reached. Please wait a moment before sending another message.",
        )
    window.append(now)


class EphemeralTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=50_000)


class ChatStreamRequest(BaseModel):
    conversation_id: str | None = None
    project_id: str | None = None
    content: str = Field(min_length=1, max_length=100_000)
    provider_id: str | None = None
    model: str | None = Field(default=None, max_length=200)
    attachment_ids: list[str] = Field(default_factory=list, max_length=10)
    web_search: bool = False
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    thinking: bool | None = None
    temporary: bool = False
    history: list[EphemeralTurn] = Field(default_factory=list, max_length=60)


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _make_title(prompt: str) -> str:
    first_line = prompt.strip().splitlines()[0].strip()
    if len(first_line) <= 60:
        return first_line or "New Chat"
    return first_line[:57].rstrip() + "..."


def _estimate_tokens(text: str | list[dict[str, Any]] | None) -> int:
    if not text:
        return 0
    if isinstance(text, str):
        return max(1, (len(text) + 3) // 4)
    total = 0
    for part in text:
        if isinstance(part, dict):
            if part.get("type") == "text":
                total += max(1, (len(str(part.get("text") or "")) + 3) // 4)
            elif part.get("type") == "image_url":
                total += 1024  # rough vision token budget per image
    return total


def _trim_history_to_budget(
    history_pairs: list[tuple[str, str]],
    *,
    budget_tokens: int,
) -> tuple[list[tuple[str, str]], int, int]:
    """Keep newest turns within budget_tokens; return (kept, trimmed_count, used_tokens)."""
    kept_rev: list[tuple[str, str]] = []
    used = 0
    for role, content in reversed(history_pairs):
        cost = _estimate_tokens(content) + 6
        if used + cost > budget_tokens and kept_rev:
            break
        if used + cost > budget_tokens and not kept_rev:
            # Always keep at least a truncated slice of the most recent turn if needed
            max_chars = max(200, (budget_tokens - 16) * 4)
            kept_rev.append((role, content[-max_chars:]))
            used += _estimate_tokens(content[-max_chars:]) + 6
            break
        kept_rev.append((role, content))
        used += cost
    kept_rev.reverse()
    trimmed = len(history_pairs) - len(kept_rev)
    return kept_rev, trimmed, used


async def _load_attachments(
    db: aiosqlite.Connection, user_id: str, attachment_ids: list[str]
) -> list[aiosqlite.Row]:
    if not attachment_ids:
        return []
    placeholders = ",".join("?" for _ in attachment_ids)
    cursor = await db.execute(
        f"SELECT * FROM attachments WHERE user_id = ? AND id IN ({placeholders})",
        [user_id, *attachment_ids],
    )
    rows = await cursor.fetchall()
    by_id = {r["id"]: r for r in rows}
    return [by_id[aid] for aid in attachment_ids if aid in by_id]


def _build_user_turn_content(
    text: str,
    attachments: list[aiosqlite.Row],
    sources: list[SearchSource],
) -> str | list[dict[str, Any]]:
    text_parts = [text]

    for att in attachments:
        if att["extracted_text"]:
            fname = att["filename"]
            extracted = att["extracted_text"]
            text_parts.append(f'<attached_file name="{fname}">\n{extracted}\n</attached_file>')

    if sources:
        text_parts.append(format_sources_for_prompt(sources))

    combined_text = "\n\n".join(text_parts)

    image_parts: list[dict[str, Any]] = []
    uploads_root = settings.upload_path.resolve()
    for att in attachments:
        if att["content_type"] not in IMAGE_MIME_TYPES:
            continue
        full_path = (settings.upload_path / att["storage_path"]).resolve()
        if not full_path.is_relative_to(uploads_root) or not full_path.is_file():
            continue
        b64 = base64.b64encode(full_path.read_bytes()).decode("ascii")
        image_parts.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:{att['content_type']};base64,{b64}"},
            }
        )

    if not image_parts:
        return combined_text

    return [{"type": "text", "text": combined_text}, *image_parts]


async def _build_system_prompt(
    db: aiosqlite.Connection,
    user_id: str,
    project_id: str | None,
    *,
    engine_prompt: str = "",
    include_memories: bool,
) -> str | None:
    sections: list[str] = []

    if engine_prompt.strip():
        sections.append(engine_prompt.strip())

    if project_id:
        cursor = await db.execute(
            "SELECT system_prompt FROM projects WHERE id = ? AND user_id = ?",
            (project_id, user_id),
        )
        proj = await cursor.fetchone()
        if proj and proj["system_prompt"].strip():
            sections.append(proj["system_prompt"].strip())

    if include_memories:
        if project_id:
            mem_cursor = await db.execute(
                """
                SELECT content FROM memories
                WHERE user_id = ? AND enabled = 1 AND (project_id = ? OR project_id IS NULL)
                ORDER BY CASE WHEN project_id IS NOT NULL THEN 0 ELSE 1 END, updated_at DESC
                LIMIT ?
                """,
                (user_id, project_id, MAX_ACTIVE_MEMORIES),
            )
        else:
            mem_cursor = await db.execute(
                """
                SELECT content FROM memories
                WHERE user_id = ? AND enabled = 1 AND project_id IS NULL
                ORDER BY updated_at DESC
                LIMIT ?
                """,
                (user_id, MAX_ACTIVE_MEMORIES),
            )
        memories = [
            r["content"].strip() for r in await mem_cursor.fetchall() if r["content"].strip()
        ]
        if memories:
            bullet_list = "\n".join(f"- {m}" for m in memories)
            sections.append(f"Persistent user context / memories:\n{bullet_list}")

    return "\n\n".join(sections) if sections else None


@router.post("/stream")
async def stream_chat(
    body: ChatStreamRequest,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> StreamingResponse:
    _check_guest_guardrails(user)
    now = utc_now()
    history_limit = (
        ADMIN_MAX_HISTORY_MESSAGES if user.is_admin else settings.guest_max_history_messages
    )

    conv_id: str | None = None
    conv_title = "Temporary Chat"
    project_id = body.project_id
    provider_id = body.provider_id
    model = body.model
    history_pairs: list[tuple[str, str]] = []
    user_msg_id = str(uuid.uuid4())

    if body.temporary:
        history_pairs = [(h.role, h.content) for h in body.history[-history_limit:]]
    else:
        # 1. Load or create persistent conversation
        if body.conversation_id:
            cursor = await db.execute(
                "SELECT * FROM conversations WHERE id = ? AND user_id = ?",
                (body.conversation_id, user.id),
            )
            conv = await cursor.fetchone()
            if not conv:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found"
                )
            conv_id = conv["id"]
            project_id = conv["project_id"]
            conv_title = conv["title"]
            provider_id = body.provider_id or conv["provider_id"]
            model = body.model or conv["model"]
        else:
            if project_id:
                p_cur = await db.execute(
                    "SELECT * FROM projects WHERE id = ? AND user_id = ?",
                    (project_id, user.id),
                )
                project = await p_cur.fetchone()
                if not project:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid project_id"
                    )
                provider_id = provider_id or project["default_provider_id"]
                model = model or project["default_model"]

            conv_id = str(uuid.uuid4())
            conv_title = _make_title(body.content)
            await db.execute(
                """
                INSERT INTO conversations (
                    id, user_id, project_id, title, provider_id, model, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (conv_id, user.id, project_id, conv_title, provider_id, model, now, now),
            )

    # 2. Resolve shared provider + live seat
    provider = await get_accessible_provider(db, user, provider_id)
    if not provider:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No enabled provider is available. Configure one in Settings -> Engines.",
        )

    seat = await probe_provider_seat(provider)
    base_url = (seat.active_url or provider["base_url"]).rstrip("/")

    # Ignore stale historical model IDs (e.g. "gpt-4o") when the live seat advertises models
    requested_model = (model or "").strip()
    live_models = seat.models or []
    if requested_model and live_models and requested_model not in live_models:
        requested_model = ""

    resolved_model = (
        requested_model
        or (seat.active_model or "").strip()
        or (provider["default_model"] or "").strip()
    )
    if not resolved_model:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provider is offline or returned no model ID. Check Settings -> Engines.",
        )

    attachments = await _load_attachments(db, user.id, body.attachment_ids)

    if not body.temporary:
        assert conv_id is not None
        hist_cur = await db.execute(
            """
            SELECT role, content FROM (
                SELECT role, content, created_at, rowid
                FROM messages
                WHERE conversation_id = ?
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?
            ) ORDER BY created_at ASC, rowid ASC
            """,
            (conv_id, history_limit),
        )
        history_pairs = [(r["role"], r["content"]) for r in await hist_cur.fetchall()]

        attachment_meta = [
            {
                "id": a["id"],
                "filename": a["filename"],
                "content_type": a["content_type"],
                "size_bytes": a["size_bytes"],
                "is_image": a["content_type"] in IMAGE_MIME_TYPES,
            }
            for a in attachments
        ]

        if conv_title == "New Chat" and len(history_pairs) == 0:
            conv_title = _make_title(body.content)

        await db.execute(
            """
            INSERT INTO messages (
                id, conversation_id, role, content, attachments_json, created_at
            )
            VALUES (?, ?, 'user', ?, ?, ?)
            """,
            (
                user_msg_id,
                conv_id,
                body.content,
                json.dumps(attachment_meta) if attachment_meta else None,
                now,
            ),
        )
        await db.execute(
            """
            UPDATE conversations
            SET title = ?, provider_id = ?, model = ?, updated_at = ?
            WHERE id = ?
            """,
            (conv_title, provider["id"], resolved_model, now, conv_id),
        )
        await db.commit()

    system_prompt = await _build_system_prompt(
        db,
        user.id,
        project_id,
        engine_prompt=provider["system_prompt"] or "",
        include_memories=not body.temporary,
    )
    req_headers = {
        **provider_headers(provider),
        "Content-Type": "application/json",
    }

    seat_ctx = seat.context_length or 32_768
    role_ctx_cap = (
        settings.admin_max_context_tokens if user.is_admin else settings.guest_max_context_tokens
    )
    output_reserve = 4096 if user.is_admin else settings.guest_max_output_tokens
    context_limit = max(2048, min(int(seat_ctx * 0.85), role_ctx_cap))

    _active_streams[user.id] += 1

    async def event_generator() -> AsyncIterator[str]:
        try:
            sources: list[SearchSource] = []
            if body.web_search and settings.searxng_enabled:
                sources = await search_searxng(body.content, limit=5)

            user_turn_content = _build_user_turn_content(body.content, attachments, sources)
            fixed_tokens = (
                _estimate_tokens(system_prompt) + _estimate_tokens(user_turn_content) + 32
            )
            history_budget = max(512, context_limit - output_reserve - fixed_tokens)
            kept_history, trimmed_messages, hist_tokens = _trim_history_to_budget(
                history_pairs, budget_tokens=history_budget
            )
            context_used_tokens = fixed_tokens + hist_tokens

            yield _sse(
                "meta",
                {
                    "conversation_id": conv_id,
                    "user_message_id": user_msg_id,
                    "provider_id": provider["id"],
                    "model": resolved_model,
                    "title": conv_title,
                    "temporary": body.temporary,
                    "context_used_tokens": context_used_tokens,
                    "context_limit_tokens": seat_ctx,
                    "trimmed_messages": trimmed_messages,
                },
            )

            if sources:
                yield _sse("sources", {"sources": [s.model_dump() for s in sources]})

            upstream_messages: list[dict[str, Any]] = []
            if system_prompt:
                upstream_messages.append({"role": "system", "content": system_prompt})
            for role, text in kept_history:
                upstream_messages.append({"role": role, "content": text})
            upstream_messages.append({"role": "user", "content": user_turn_content})

            payload: dict[str, Any] = {
                "model": resolved_model,
                "messages": upstream_messages,
                "stream": True,
                "stream_options": {"include_usage": True},
            }
            if body.temperature is not None:
                payload["temperature"] = body.temperature
            if body.thinking is not None:
                payload["chat_template_kwargs"] = {"enable_thinking": body.thinking}
            if not user.is_admin:
                payload["max_tokens"] = settings.guest_max_output_tokens

            content_chunks: list[str] = []
            thinking_chunks: list[str] = []
            stream_error: str | None = None

            t_start = time.perf_counter()
            t_first: float | None = None
            t_think_start: float | None = None
            t_think_end: float | None = None
            chunk_count = 0
            usage_tokens: int | None = None

            try:
                timeout = httpx.Timeout(connect=15.0, read=180.0, write=30.0, pool=15.0)
                async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
                    async with client.stream(
                        "POST",
                        f"{base_url}/chat/completions",
                        headers=req_headers,
                        json=payload,
                    ) as resp:
                        if resp.status_code >= 400:
                            raw_err = (await resp.aread()).decode("utf-8", errors="replace")[:400]
                            stream_error = f"Provider returned HTTP {resp.status_code}: {raw_err}"
                            yield _sse("error", {"message": stream_error})
                        else:
                            async for line in resp.aiter_lines():
                                if not line or not line.startswith("data:"):
                                    continue
                                data_str = line[5:].strip()
                                if not data_str or data_str == "[DONE]":
                                    continue
                                try:
                                    chunk = json.loads(data_str)
                                except json.JSONDecodeError:
                                    continue

                                usage = chunk.get("usage")
                                if isinstance(usage, dict) and isinstance(
                                    usage.get("completion_tokens"), int
                                ):
                                    usage_tokens = usage["completion_tokens"]

                                choices = chunk.get("choices") or []
                                if not choices:
                                    continue
                                delta = choices[0].get("delta") or {}

                                reasoning = delta.get("reasoning_content") or delta.get("reasoning")
                                if reasoning:
                                    t_now = time.perf_counter()
                                    if t_first is None:
                                        t_first = t_now
                                    if t_think_start is None:
                                        t_think_start = t_now
                                    t_think_end = t_now
                                    chunk_count += 1
                                    thinking_chunks.append(reasoning)
                                    yield _sse("thinking", {"text": reasoning})

                                token = delta.get("content")
                                if token:
                                    t_now = time.perf_counter()
                                    if t_first is None:
                                        t_first = t_now
                                    chunk_count += 1
                                    content_chunks.append(token)
                                    yield _sse("token", {"text": token})
            except httpx.HTTPError as exc:
                stream_error = f"Upstream connection failed: {exc}"
                yield _sse("error", {"message": stream_error})
            except Exception as exc:
                stream_error = f"Streaming error: {exc}"
                yield _sse("error", {"message": stream_error})

            t_end = time.perf_counter()
            full_content = "".join(content_chunks)
            full_thinking = "".join(thinking_chunks).strip() or None

            est_tokens = usage_tokens or max(
                chunk_count, (len(full_content) + len(full_thinking or "")) // 4
            )
            decode_sec = max(t_end - (t_first or t_start), 0.001)
            stats: dict[str, Any] = {
                "ttft_ms": int(((t_first or t_end) - t_start) * 1000),
                "duration_ms": int((t_end - t_start) * 1000),
                "thinking_ms": (
                    int((t_think_end - t_think_start) * 1000)
                    if (t_think_start is not None and t_think_end is not None)
                    else None
                ),
                "tokens": est_tokens,
                "tok_per_sec": round(est_tokens / decode_sec, 1) if est_tokens > 0 else None,
            }

            if (full_content or full_thinking) and not body.temporary and conv_id:
                asst_msg_id = str(uuid.uuid4())
                done_at = utc_now()
                async with aiosqlite.connect(settings.db_path) as save_db:
                    await save_db.execute("PRAGMA foreign_keys = ON")
                    await save_db.execute("PRAGMA busy_timeout = 5000")
                    await save_db.execute(
                        """
                        INSERT INTO messages (
                            id, conversation_id, role, content, thinking,
                            sources_json, stats_json, model, created_at
                        )
                        VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            asst_msg_id,
                            conv_id,
                            full_content,
                            full_thinking,
                            json.dumps([s.model_dump() for s in sources]) if sources else None,
                            json.dumps(stats),
                            resolved_model,
                            done_at,
                        ),
                    )
                    await save_db.execute(
                        "UPDATE conversations SET updated_at = ? WHERE id = ?",
                        (done_at, conv_id),
                    )
                    await save_db.commit()

                yield _sse(
                    "done",
                    {
                        "conversation_id": conv_id,
                        "message_id": asst_msg_id,
                        "title": conv_title,
                        "model": resolved_model,
                        "stats": stats,
                    },
                )
            elif not stream_error:
                yield _sse(
                    "done",
                    {
                        "conversation_id": conv_id,
                        "message_id": None,
                        "title": conv_title,
                        "model": resolved_model,
                        "stats": stats,
                    },
                )
        finally:
            _active_streams[user.id] = max(0, _active_streams[user.id] - 1)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
