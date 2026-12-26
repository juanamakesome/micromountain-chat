import uuid

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user
from app.db import get_db, utc_now

router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectOut(BaseModel):
    id: str
    name: str
    description: str
    system_prompt: str
    default_provider_id: str | None = None
    default_model: str | None = None
    created_at: str
    updated_at: str


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    system_prompt: str = Field(default="", max_length=20000)
    default_provider_id: str | None = None
    default_model: str | None = Field(default=None, max_length=200)


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    system_prompt: str | None = Field(default=None, max_length=20000)
    default_provider_id: str | None = None
    clear_default_provider: bool = False
    default_model: str | None = Field(default=None, max_length=200)


def _row_to_project(row: aiosqlite.Row) -> ProjectOut:
    return ProjectOut(
        id=row["id"],
        name=row["name"],
        description=row["description"],
        system_prompt=row["system_prompt"],
        default_provider_id=row["default_provider_id"],
        default_model=row["default_model"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


async def _verify_provider_access(
    db: aiosqlite.Connection, user: UserOut, provider_id: str | None
) -> str | None:
    if not provider_id:
        return None
    if user.is_admin:
        cursor = await db.execute("SELECT id FROM providers WHERE id = ?", (provider_id,))
    else:
        cursor = await db.execute(
            "SELECT id FROM providers WHERE id = ? AND enabled = 1 AND admin_only = 0",
            (provider_id,),
        )
    if not await cursor.fetchone():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid provider_id")
    return provider_id


@router.get("", response_model=list[ProjectOut])
async def list_projects(
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ProjectOut]:
    cursor = await db.execute(
        "SELECT * FROM projects WHERE user_id = ? ORDER BY name ASC",
        (user.id,),
    )
    return [_row_to_project(r) for r in await cursor.fetchall()]


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
async def create_provider_project(
    body: ProjectCreate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ProjectOut:
    provider_id = await _verify_provider_access(db, user, body.default_provider_id)
    project_id = str(uuid.uuid4())
    now = utc_now()
    default_model = (
        body.default_model.strip() if body.default_model and body.default_model.strip() else None
    )

    await db.execute(
        """
        INSERT INTO projects (
            id, user_id, name, description, system_prompt,
            default_provider_id, default_model, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            project_id,
            user.id,
            body.name.strip(),
            body.description.strip(),
            body.system_prompt,
            provider_id,
            default_model,
            now,
            now,
        ),
    )
    await db.commit()
    cursor = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
    row = await cursor.fetchone()
    assert row is not None
    return _row_to_project(row)


@router.patch("/{project_id}", response_model=ProjectOut)
async def update_project(
    project_id: str,
    body: ProjectUpdate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> ProjectOut:
    cursor = await db.execute(
        "SELECT * FROM projects WHERE id = ? AND user_id = ?",
        (project_id, user.id),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    if body.clear_default_provider:
        provider_id = None
    elif body.default_provider_id is not None:
        provider_id = await _verify_provider_access(db, user, body.default_provider_id or None)
    else:
        provider_id = row["default_provider_id"]

    name = body.name.strip() if body.name is not None else row["name"]
    description = body.description.strip() if body.description is not None else row["description"]
    system_prompt = body.system_prompt if body.system_prompt is not None else row["system_prompt"]
    default_model = (
        (body.default_model.strip() or None)
        if body.default_model is not None
        else row["default_model"]
    )
    now = utc_now()

    await db.execute(
        """
        UPDATE projects
        SET name = ?, description = ?, system_prompt = ?,
            default_provider_id = ?, default_model = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (name, description, system_prompt, provider_id, default_model, now, project_id, user.id),
    )
    await db.commit()
    cursor = await db.execute("SELECT * FROM projects WHERE id = ?", (project_id,))
    updated = await cursor.fetchone()
    assert updated is not None
    return _row_to_project(updated)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(
    project_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute(
        "DELETE FROM projects WHERE id = ? AND user_id = ?",
        (project_id, user.id),
    )
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
