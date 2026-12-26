import re
import uuid

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user
from app.db import get_db, utc_now

router = APIRouter(prefix="/api/prompts", tags=["prompts"])


class PromptOut(BaseModel):
    id: str
    slug: str
    title: str
    content: str
    created_at: str
    updated_at: str


class PromptCreate(BaseModel):
    slug: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=1, max_length=100)
    content: str = Field(min_length=1, max_length=10_000)


class PromptUpdate(BaseModel):
    slug: str | None = Field(default=None, min_length=1, max_length=40)
    title: str | None = Field(default=None, min_length=1, max_length=100)
    content: str | None = Field(default=None, min_length=1, max_length=10_000)


def _normalize_slug(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9_-]+", "-", raw.strip().lstrip("/").lower()).strip("-")
    if not slug:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Slash command slug must contain letters or numbers",
        )
    return slug


def _row_to_prompt(row: aiosqlite.Row) -> PromptOut:
    return PromptOut(
        id=row["id"],
        slug=row["slug"],
        title=row["title"],
        content=row["content"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@router.get("", response_model=list[PromptOut])
async def list_prompts(
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[PromptOut]:
    cursor = await db.execute(
        "SELECT * FROM prompts WHERE user_id = ? ORDER BY slug ASC",
        (user.id,),
    )
    return [_row_to_prompt(r) for r in await cursor.fetchall()]


@router.post("", response_model=PromptOut, status_code=status.HTTP_201_CREATED)
async def create_prompt(
    body: PromptCreate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> PromptOut:
    slug = _normalize_slug(body.slug)
    prompt_id = str(uuid.uuid4())
    now = utc_now()
    try:
        await db.execute(
            """
            INSERT INTO prompts (id, user_id, slug, title, content, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (prompt_id, user.id, slug, body.title.strip(), body.content.strip(), now, now),
        )
        await db.commit()
    except aiosqlite.IntegrityError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Slash prompt '/{slug}' already exists",
        ) from exc
    cursor = await db.execute("SELECT * FROM prompts WHERE id = ?", (prompt_id,))
    row = await cursor.fetchone()
    assert row is not None
    return _row_to_prompt(row)


@router.patch("/{prompt_id}", response_model=PromptOut)
async def update_prompt(
    prompt_id: str,
    body: PromptUpdate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> PromptOut:
    cursor = await db.execute(
        "SELECT * FROM prompts WHERE id = ? AND user_id = ?",
        (prompt_id, user.id),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prompt not found")

    slug = _normalize_slug(body.slug) if body.slug is not None else row["slug"]
    title = body.title.strip() if body.title is not None else row["title"]
    content = body.content.strip() if body.content is not None else row["content"]
    now = utc_now()

    try:
        await db.execute(
            """
            UPDATE prompts SET slug = ?, title = ?, content = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (slug, title, content, now, prompt_id, user.id),
        )
        await db.commit()
    except aiosqlite.IntegrityError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Slash prompt '/{slug}' already exists",
        ) from exc
    cursor = await db.execute("SELECT * FROM prompts WHERE id = ?", (prompt_id,))
    updated = await cursor.fetchone()
    assert updated is not None
    return _row_to_prompt(updated)


@router.delete("/{prompt_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_prompt(
    prompt_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute(
        "DELETE FROM prompts WHERE id = ? AND user_id = ?",
        (prompt_id, user.id),
    )
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Prompt not found")
