import json
import uuid
from typing import Any, Literal

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user
from app.db import get_db, utc_now

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    thinking: str | None = None
    sources: list[dict[str, Any]] = []
    attachments: list[dict[str, Any]] = []
    stats: dict[str, Any] | None = None
    model: str | None = None
    created_at: str


ConversationColor = Literal["rose", "mint", "lavender", "honey", "sea", "peach"]


class ConversationOut(BaseModel):
    id: str
    project_id: str | None = None
    title: str
    provider_id: str | None = None
    model: str | None = None
    color: ConversationColor | None = None
    created_at: str
    updated_at: str


class ConversationDetailOut(ConversationOut):
    messages: list[MessageOut] = []


class ConversationCreate(BaseModel):
    project_id: str | None = None
    title: str = Field(default="New Chat", min_length=1, max_length=200)
    provider_id: str | None = None
    model: str | None = Field(default=None, max_length=200)
    color: ConversationColor | None = None


class ConversationUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    project_id: str | None = None
    clear_project: bool = False
    provider_id: str | None = None
    model: str | None = Field(default=None, max_length=200)
    color: ConversationColor | None = None
    clear_color: bool = False


class ForkRequest(BaseModel):
    up_to_message_id: str


class TruncateRequest(BaseModel):
    from_message_id: str
    include_target: bool = True


_VALID_COLORS = {"rose", "mint", "lavender", "honey", "sea", "peach"}


def _row_to_conversation(row: aiosqlite.Row) -> ConversationOut:
    keys = row.keys()
    raw_color = row["color"] if "color" in keys else None
    color = raw_color if raw_color in _VALID_COLORS else None
    return ConversationOut(
        id=row["id"],
        project_id=row["project_id"],
        title=row["title"],
        provider_id=row["provider_id"],
        model=row["model"],
        color=color,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row_to_message(row: aiosqlite.Row, *, include_thinking: bool = True) -> MessageOut:
    sources = json.loads(row["sources_json"]) if row["sources_json"] else []
    attachments = json.loads(row["attachments_json"]) if row["attachments_json"] else []
    stats = json.loads(row["stats_json"]) if row["stats_json"] else None
    return MessageOut(
        id=row["id"],
        role=row["role"],
        content=row["content"],
        thinking=row["thinking"] if include_thinking else None,
        sources=sources,
        attachments=attachments,
        stats=stats,
        model=row["model"],
        created_at=row["created_at"],
    )


@router.get("", response_model=list[ConversationOut])
async def list_conversations(
    project_id: str | None = Query(default=None),
    q: str | None = Query(default=None),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ConversationOut]:
    clauses = ["user_id = ?"]
    params: list[Any] = [user.id]
    if project_id:
        clauses.append("project_id = ?")
        params.append(project_id)
    if q and q.strip():
        clauses.append("title LIKE ?")
        params.append(f"%{q.strip()}%")

    sql = (
        f"SELECT * FROM conversations WHERE {' AND '.join(clauses)} "
        "ORDER BY updated_at DESC LIMIT 200"
    )
    cursor = await db.execute(sql, params)
    return [_row_to_conversation(r) for r in await cursor.fetchall()]


@router.post("", response_model=ConversationOut, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    body: ConversationCreate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ConversationOut:
    provider_id = body.provider_id
    model = body.model

    if body.project_id:
        cursor = await db.execute(
            "SELECT * FROM projects WHERE id = ? AND user_id = ?",
            (body.project_id, user.id),
        )
        project = await cursor.fetchone()
        if not project:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid project_id"
            )
        if not provider_id:
            provider_id = project["default_provider_id"]
        if not model:
            model = project["default_model"]

    if provider_id:
        if user.is_admin:
            cursor = await db.execute(
                "SELECT id, default_model FROM providers WHERE id = ?",
                (provider_id,),
            )
        else:
            cursor = await db.execute(
                """
                SELECT id, default_model FROM providers
                WHERE id = ? AND enabled = 1 AND admin_only = 0
                """,
                (provider_id,),
            )
        prov = await cursor.fetchone()
        if not prov:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid provider_id"
            )
        if not model:
            model = prov["default_model"]

    conv_id = str(uuid.uuid4())
    now = utc_now()
    await db.execute(
        """
        INSERT INTO conversations (
            id, user_id, project_id, title, provider_id, model, color, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            conv_id,
            user.id,
            body.project_id,
            body.title.strip(),
            provider_id,
            model,
            body.color,
            now,
            now,
        ),
    )
    await db.commit()
    cursor = await db.execute("SELECT * FROM conversations WHERE id = ?", (conv_id,))
    row = await cursor.fetchone()
    assert row is not None
    return _row_to_conversation(row)


@router.get("/{conversation_id}", response_model=ConversationDetailOut)
async def get_conversation(
    conversation_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ConversationDetailOut:
    cursor = await db.execute(
        "SELECT * FROM conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user.id),
    )
    conv = await cursor.fetchone()
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    msg_cursor = await db.execute(
        "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC",
        (conversation_id,),
    )
    messages = [
        _row_to_message(r, include_thinking=user.is_admin) for r in await msg_cursor.fetchall()
    ]
    base = _row_to_conversation(conv)
    return ConversationDetailOut(**base.model_dump(), messages=messages)


@router.patch("/{conversation_id}", response_model=ConversationOut)
async def update_conversation(
    conversation_id: str,
    body: ConversationUpdate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ConversationOut:
    cursor = await db.execute(
        "SELECT * FROM conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user.id),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    if body.clear_project:
        project_id = None
    elif body.project_id is not None:
        if body.project_id:
            p_cur = await db.execute(
                "SELECT id FROM projects WHERE id = ? AND user_id = ?",
                (body.project_id, user.id),
            )
            if not await p_cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid project_id"
                )
            project_id = body.project_id
        else:
            project_id = None
    else:
        project_id = row["project_id"]

    provider_id = body.provider_id if body.provider_id is not None else row["provider_id"]
    if provider_id:
        if user.is_admin:
            prov_cur = await db.execute("SELECT id FROM providers WHERE id = ?", (provider_id,))
        else:
            prov_cur = await db.execute(
                "SELECT id FROM providers WHERE id = ? AND enabled = 1 AND admin_only = 0",
                (provider_id,),
            )
        if not await prov_cur.fetchone():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid provider_id"
            )

    title = body.title.strip() if body.title is not None else row["title"]
    model = (body.model.strip() or None) if body.model is not None else row["model"]
    existing_color = row["color"] if "color" in row.keys() else None
    if body.clear_color:
        color = None
    elif body.color is not None:
        color = body.color
    else:
        color = existing_color
    now = utc_now()

    await db.execute(
        """
        UPDATE conversations
        SET title = ?, project_id = ?, provider_id = ?, model = ?, color = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (title, project_id, provider_id, model, color, now, conversation_id, user.id),
    )
    await db.commit()
    cursor = await db.execute("SELECT * FROM conversations WHERE id = ?", (conversation_id,))
    updated = await cursor.fetchone()
    assert updated is not None
    return _row_to_conversation(updated)


@router.post("/{conversation_id}/fork", response_model=ConversationDetailOut)
async def fork_conversation(
    conversation_id: str,
    body: ForkRequest,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ConversationDetailOut:
    cursor = await db.execute(
        "SELECT * FROM conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user.id),
    )
    conv = await cursor.fetchone()
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    msg_cur = await db.execute(
        "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC",
        (conversation_id,),
    )
    all_msgs = await msg_cur.fetchall()
    cutoff_idx = next((i for i, m in enumerate(all_msgs) if m["id"] == body.up_to_message_id), None)
    if cutoff_idx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")

    kept = all_msgs[: cutoff_idx + 1]
    new_conv_id = str(uuid.uuid4())
    now = utc_now()
    base_title = conv["title"]
    branch_title = base_title if base_title.endswith("(branch)") else f"{base_title} (branch)"

    await db.execute(
        """
        INSERT INTO conversations (
            id, user_id, project_id, title, provider_id, model, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_conv_id,
            user.id,
            conv["project_id"],
            branch_title[:200],
            conv["provider_id"],
            conv["model"],
            now,
            now,
        ),
    )
    for m in kept:
        await db.execute(
            """
            INSERT INTO messages (
                id, conversation_id, role, content, thinking,
                sources_json, attachments_json, stats_json, model, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                new_conv_id,
                m["role"],
                m["content"],
                m["thinking"],
                m["sources_json"],
                m["attachments_json"],
                m["stats_json"],
                m["model"],
                m["created_at"],
            ),
        )
    await db.commit()
    return await get_conversation(new_conv_id, user=user, db=db)


@router.post("/{conversation_id}/truncate", response_model=ConversationDetailOut)
async def truncate_conversation(
    conversation_id: str,
    body: TruncateRequest,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ConversationDetailOut:
    cursor = await db.execute(
        "SELECT id FROM conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user.id),
    )
    if not await cursor.fetchone():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    msg_cur = await db.execute(
        "SELECT id FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC",
        (conversation_id,),
    )
    ids = [r["id"] for r in await msg_cur.fetchall()]
    idx = next((i for i, mid in enumerate(ids) if mid == body.from_message_id), None)
    if idx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")

    to_delete = ids[idx:] if body.include_target else ids[idx + 1 :]
    if to_delete:
        placeholders = ",".join("?" for _ in to_delete)
        await db.execute(
            f"DELETE FROM messages WHERE conversation_id = ? AND id IN ({placeholders})",
            [conversation_id, *to_delete],
        )
        await db.execute(
            "UPDATE conversations SET updated_at = ? WHERE id = ?",
            (utc_now(), conversation_id),
        )
        await db.commit()
    return await get_conversation(conversation_id, user=user, db=db)


@router.get("/{conversation_id}/export")
async def export_conversation_markdown(
    conversation_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> PlainTextResponse:
    detail = await get_conversation(conversation_id, user=user, db=db)
    lines = [f"# {detail.title}", ""]
    if detail.model:
        lines.append(f"_Model: `{detail.model}`_")
        lines.append("")
    for msg in detail.messages:
        who = "User" if msg.role == "user" else f"Assistant ({msg.model or 'AI'})"
        lines.append(f"## {who}")
        lines.append("")
        if msg.thinking:
            lines.append("<details><summary>Reasoning</summary>\n")
            lines.append(msg.thinking)
            lines.append("\n</details>\n")
        lines.append(msg.content)
        lines.append("")
    md = "\n".join(lines).strip() + "\n"
    return PlainTextResponse(
        content=md,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{detail.id[:8]}.md"'},
    )


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute(
        "DELETE FROM conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user.id),
    )
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
