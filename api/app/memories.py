import uuid

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user
from app.db import get_db, utc_now

router = APIRouter(prefix="/api/memories", tags=["memories"])


class MemoryOut(BaseModel):
    id: str
    project_id: str | None = None
    content: str
    enabled: bool
    created_at: str
    updated_at: str


class MemoryCreate(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    project_id: str | None = None
    enabled: bool = True


class MemoryUpdate(BaseModel):
    content: str | None = Field(default=None, min_length=1, max_length=2000)
    project_id: str | None = None
    clear_project: bool = False
    enabled: bool | None = None


def _row_to_memory(row: aiosqlite.Row) -> MemoryOut:
    return MemoryOut(
        id=row["id"],
        project_id=row["project_id"],
        content=row["content"],
        enabled=bool(row["enabled"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


async def _verify_project_ownership(
    db: aiosqlite.Connection, user_id: str, project_id: str | None
) -> str | None:
    if not project_id:
        return None
    cursor = await db.execute(
        "SELECT id FROM projects WHERE id = ? AND user_id = ?",
        (project_id, user_id),
    )
    if not await cursor.fetchone():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid project_id")
    return project_id


@router.get("", response_model=list[MemoryOut])
async def list_memories(
    project_id: str | None = Query(default=None),
    include_global: bool = Query(default=True),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[MemoryOut]:
    if project_id:
        if include_global:
            cursor = await db.execute(
                """
                SELECT * FROM memories
                WHERE user_id = ? AND (project_id = ? OR project_id IS NULL)
                ORDER BY created_at DESC
                """,
                (user.id, project_id),
            )
        else:
            cursor = await db.execute(
                """
                SELECT * FROM memories
                WHERE user_id = ? AND project_id = ?
                ORDER BY created_at DESC
                """,
                (user.id, project_id),
            )
    else:
        cursor = await db.execute(
            "SELECT * FROM memories WHERE user_id = ? ORDER BY created_at DESC",
            (user.id,),
        )
    return [_row_to_memory(r) for r in await cursor.fetchall()]


@router.post("", response_model=MemoryOut, status_code=status.HTTP_201_CREATED)
async def create_memory(
    body: MemoryCreate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> MemoryOut:
    project_id = await _verify_project_ownership(db, user.id, body.project_id)
    memory_id = str(uuid.uuid4())
    now = utc_now()
    await db.execute(
        """
        INSERT INTO memories (id, user_id, project_id, content, enabled, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (memory_id, user.id, project_id, body.content.strip(), 1 if body.enabled else 0, now, now),
    )
    await db.commit()
    cursor = await db.execute("SELECT * FROM memories WHERE id = ?", (memory_id,))
    row = await cursor.fetchone()
    assert row is not None
    return _row_to_memory(row)


@router.patch("/{memory_id}", response_model=MemoryOut)
async def update_memory(
    memory_id: str,
    body: MemoryUpdate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> MemoryOut:
    cursor = await db.execute(
        "SELECT * FROM memories WHERE id = ? AND user_id = ?",
        (memory_id, user.id),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found")

    if body.clear_project:
        project_id = None
    elif body.project_id is not None:
        project_id = await _verify_project_ownership(db, user.id, body.project_id or None)
    else:
        project_id = row["project_id"]

    content = body.content.strip() if body.content is not None else row["content"]
    enabled = (1 if body.enabled else 0) if body.enabled is not None else row["enabled"]
    now = utc_now()

    await db.execute(
        """
        UPDATE memories
        SET project_id = ?, content = ?, enabled = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (project_id, content, enabled, now, memory_id, user.id),
    )
    await db.commit()
    cursor = await db.execute("SELECT * FROM memories WHERE id = ?", (memory_id,))
    updated = await cursor.fetchone()
    assert updated is not None
    return _row_to_memory(updated)


@router.delete("/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_memory(
    memory_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute(
        "DELETE FROM memories WHERE id = ? AND user_id = ?",
        (memory_id, user.id),
    )
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory not found")
