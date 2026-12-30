import io
import json
import uuid
import zipfile
from datetime import UTC, datetime
from typing import Any

import aiosqlite
import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel

from app.auth import UserOut, get_current_user
from app.db import get_db, utc_now
from app.doc_convert import validate_zip_uncompressed_size
from app.providers import get_accessible_provider, probe_provider_seat, provider_headers

router = APIRouter(prefix="/api/import", tags=["import"])

MAX_IMPORT_BYTES = 50 * 1024 * 1024  # 50 MB
MAX_IMPORT_UNCOMPRESSED_BYTES = 200 * 1024 * 1024  # 200 MB zip-bomb guard


class ImportResultOut(BaseModel):
    project_id: str
    imported_conversations: int
    imported_messages: int
    skipped_duplicates: int
    memories_added: int = 0


def _ts_to_iso(ts: float | int | None) -> str:
    if not ts:
        return utc_now()
    try:
        return datetime.fromtimestamp(float(ts), tz=UTC).isoformat()
    except Exception:
        return utc_now()


def _extract_content_text(content: Any) -> str:
    if not isinstance(content, dict):
        return ""
    ctype = content.get("content_type")
    if ctype in ("text", "multimodal_text"):
        parts = content.get("parts") or []
        return "\n".join(p for p in parts if isinstance(p, str) and p.strip()).strip()
    if ctype == "code":
        txt = content.get("text")
        return txt.strip() if isinstance(txt, str) else ""
    return ""


def linearize_chatgpt_conversation(conv: dict[str, Any]) -> list[dict[str, Any]]:
    mapping = conv.get("mapping") or {}
    curr = conv.get("current_node")
    chain: list[dict[str, Any]] = []
    seen: set[str] = set()

    while curr and curr in mapping and curr not in seen:
        seen.add(curr)
        node = mapping[curr]
        msg = node.get("message")
        if isinstance(msg, dict):
            author = (msg.get("author") or {}).get("role")
            meta = msg.get("metadata") or {}
            if author in ("user", "assistant") and not meta.get(
                "is_visually_hidden_from_conversation"
            ):
                text = _extract_content_text(msg.get("content"))
                if text:
                    chain.append(
                        {
                            "role": author,
                            "content": text,
                            "model": meta.get("model_slug") or "chatgpt",
                            "created_at": _ts_to_iso(
                                msg.get("create_time") or conv.get("create_time")
                            ),
                        }
                    )
        curr = node.get("parent")

    chain.reverse()
    return chain


def parse_chatgpt_export(filename: str, data: bytes) -> list[dict[str, Any]]:
    lower = filename.lower()
    convs: list[dict[str, Any]] = []
    if lower.endswith(".zip") or data[:2] == b"PK":
        try:
            validate_zip_uncompressed_size(data, max_bytes=MAX_IMPORT_UNCOMPRESSED_BYTES)
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                names = sorted(zf.namelist())
                json_names = [
                    n
                    for n in names
                    if n.endswith(".json")
                    and (
                        n.endswith("conversations.json")
                        or "/conversations-" in n
                        or n.startswith("conversations-")
                    )
                ]
                for name in json_names:
                    parsed = json.loads(zf.read(name))
                    if isinstance(parsed, list):
                        convs.extend(c for c in parsed if isinstance(c, dict))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(exc)
            ) from exc
        except zipfile.BadZipFile as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid ZIP archive"
            ) from exc
    else:
        try:
            parsed = json.loads(data.decode("utf-8"))
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="File must be a ChatGPT .zip export or conversations.json file",
            ) from exc
        if isinstance(parsed, list):
            convs.extend(c for c in parsed if isinstance(c, dict))
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="JSON file does not look like a ChatGPT conversations export",
            )

    if not convs:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No ChatGPT conversations found in the uploaded file",
        )
    return convs


async def _distill_user_memories(
    db: aiosqlite.Connection,
    user: UserOut,
    excerpts: list[str],
) -> int:
    if not excerpts:
        return 0
    provider = await get_accessible_provider(db, user, None)
    if not provider:
        return 0
    seat = await probe_provider_seat(provider)
    if not seat.online or not seat.active_url or not seat.active_model:
        return 0

    sample = "\n\n".join(excerpts[:60])[:32_000]
    payload = {
        "model": seat.active_model,
        "messages": [
            {
                "role": "system",
                "content": (
                    "Extract up to 12 concise, durable personal memory facts from these excerpts "
                    "(interests, work, goals, communication style). Ignore temporary bugs, "
                    "secrets, passwords, or addresses. "
                    'Return ONLY valid JSON: {"memories": ["User ..."]}.'
                ),
            },
            {"role": "user", "content": sample},
        ],
        "temperature": 0.2,
        "max_tokens": 1200,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    headers = {**provider_headers(provider), "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=90.0, follow_redirects=False) as client:
            resp = await client.post(
                f"{seat.active_url.rstrip('/')}/chat/completions",
                headers=headers,
                json=payload,
            )
            resp.raise_for_status()
            raw = resp.json()["choices"][0]["message"]["content"].strip()
    except Exception:
        return 0

    if raw.startswith("```"):
        raw = raw.split("\n", 1)[1].rsplit("```", 1)[0].strip()
    try:
        parsed = json.loads(raw)
        items = [m.strip() for m in parsed.get("memories", []) if isinstance(m, str) and m.strip()]
    except Exception:
        return 0

    cur = await db.execute(
        "SELECT content FROM memories WHERE user_id = ? AND project_id IS NULL",
        (user.id,),
    )
    existing = {r["content"].strip().lower() for r in await cur.fetchall()}
    now = utc_now()
    added = 0
    for mem in items[:12]:
        if mem.lower() in existing:
            continue
        await db.execute(
            """
            INSERT INTO memories (id, user_id, project_id, content, enabled, created_at, updated_at)
            VALUES (?, ?, NULL, ?, 1, ?, ?)
            """,
            (str(uuid.uuid4()), user.id, mem[:2000], now, now),
        )
        existing.add(mem.lower())
        added += 1
    return added


@router.post("/chatgpt", response_model=ImportResultOut)
async def import_chatgpt_export(
    file: UploadFile = File(...),
    distill_memories: bool = Form(default=False),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ImportResultOut:
    data = await file.read(MAX_IMPORT_BYTES + 1)
    if len(data) > MAX_IMPORT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Export file exceeds 50 MB limit",
        )
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File is empty")

    convs = parse_chatgpt_export(file.filename or "export.zip", data)
    now = utc_now()

    provider = await get_accessible_provider(db, user, None)
    provider_id = provider["id"] if provider else None

    proj_cur = await db.execute(
        "SELECT id FROM projects WHERE user_id = ? AND name = 'ChatGPT Archive'",
        (user.id,),
    )
    proj = await proj_cur.fetchone()
    if proj:
        project_id = proj["id"]
    else:
        project_id = str(uuid.uuid4())
        await db.execute(
            """
            INSERT INTO projects (
                id, user_id, name, description, system_prompt,
                default_provider_id, created_at, updated_at
            )
            VALUES (?, ?, 'ChatGPT Archive', 'Imported ChatGPT conversations', '', ?, ?, ?)
            """,
            (project_id, user.id, provider_id, now, now),
        )

    ex_cur = await db.execute(
        "SELECT title, created_at FROM conversations WHERE user_id = ? AND project_id = ?",
        (user.id, project_id),
    )
    existing_keys = {(r["title"], r["created_at"]) for r in await ex_cur.fetchall()}

    imported_convs = 0
    imported_msgs = 0
    skipped = 0
    excerpts: list[str] = []

    for conv in convs:
        msgs = linearize_chatgpt_conversation(conv)
        if not msgs:
            continue
        title = (conv.get("title") or "Untitled Chat").strip()[:200] or "Untitled Chat"
        created_at = _ts_to_iso(conv.get("create_time"))
        updated_at = _ts_to_iso(conv.get("update_time") or conv.get("create_time"))

        user_lines = [
            " ".join(m["content"].split())[:260]
            for m in msgs
            if m["role"] == "user" and len(m["content"].strip()) >= 12
        ]
        if user_lines:
            excerpts.append(f"[{created_at[:10]}] {title}\n- " + "\n- ".join(user_lines[:4]))

        if (title, created_at) in existing_keys:
            skipped += 1
            continue

        conv_id = str(uuid.uuid4())
        await db.execute(
            """
            INSERT INTO conversations (
                id, user_id, project_id, title, provider_id, model, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
            """,
            (conv_id, user.id, project_id, title, provider_id, created_at, updated_at),
        )
        for m in msgs:
            await db.execute(
                """
                INSERT INTO messages (
                    id, conversation_id, role, content, model, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    conv_id,
                    m["role"],
                    m["content"],
                    m["model"] if m["role"] == "assistant" else None,
                    m["created_at"],
                ),
            )
            imported_msgs += 1
        existing_keys.add((title, created_at))
        imported_convs += 1

    memories_added = 0
    if distill_memories and excerpts:
        excerpts.sort(reverse=True)
        memories_added = await _distill_user_memories(db, user, excerpts)

    await db.commit()
    return ImportResultOut(
        project_id=project_id,
        imported_conversations=imported_convs,
        imported_messages=imported_msgs,
        skipped_duplicates=skipped,
        memories_added=memories_added,
    )
