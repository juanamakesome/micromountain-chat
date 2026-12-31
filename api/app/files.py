import mimetypes
import os
import re
import tempfile
import uuid
from pathlib import Path

import aiosqlite
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.auth import UserOut, get_current_user
from app.config import settings
from app.db import get_db, utc_now
from app.rag import (
    compute_content_hash,
    delete_attachment_chunks,
    extract_document_sections,
    index_attachment,
)

router = APIRouter(prefix="/api/files", tags=["files"])

MAX_EXTRACTED_CHARS = 50_000
IMAGE_MIME_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
TEXT_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".csv",
    ".tsv",
    ".json",
    ".yaml",
    ".yml",
    ".toml",
    ".ini",
    ".cfg",
    ".conf",
    ".env",
    ".log",
    ".xml",
    ".html",
    ".htm",
    ".css",
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".py",
    ".go",
    ".rs",
    ".java",
    ".c",
    ".h",
    ".cpp",
    ".hpp",
    ".sh",
    ".bash",
    ".zsh",
    ".ps1",
    ".sql",
    ".dockerfile",
}


class AttachmentOut(BaseModel):
    id: str
    filename: str
    content_type: str
    size_bytes: int
    is_image: bool
    has_text: bool
    index_status: str = "none"
    chunk_count: int = 0
    extracted_chars: int = 0
    created_at: str


def _sanitize_filename(name: str | None) -> str:
    raw = Path(name or "upload.bin").name
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "_", raw).strip(" .")
    return (cleaned or "upload.bin")[:180]


def _extract_text(filename: str, content_type: str, data: bytes) -> str | None:
    full_text, _ = extract_document_sections(
        filename,
        content_type,
        data,
        text_extensions=TEXT_EXTENSIONS,
        max_chars=MAX_EXTRACTED_CHARS,
    )
    return full_text


def _row_to_attachment(row: aiosqlite.Row) -> AttachmentOut:
    keys = row.keys()
    return AttachmentOut(
        id=row["id"],
        filename=row["filename"],
        content_type=row["content_type"],
        size_bytes=row["size_bytes"],
        is_image=row["content_type"] in IMAGE_MIME_TYPES,
        has_text=bool(row["extracted_text"]),
        index_status=(
            row["index_status"] if "index_status" in keys and row["index_status"] else "none"
        ),
        chunk_count=int(row["chunk_count"] or 0) if "chunk_count" in keys else 0,
        extracted_chars=int(row["extracted_chars"] or 0) if "extracted_chars" in keys else 0,
        created_at=row["created_at"],
    )


async def store_uploaded_file(
    db: aiosqlite.Connection,
    *,
    user: UserOut,
    file: UploadFile,
    force_index: bool = False,
) -> AttachmentOut:
    filename = _sanitize_filename(file.filename)
    data = await file.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {settings.max_upload_bytes // (1024 * 1024)} MB limit",
        )
    if len(data) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File is empty")

    guessed, _ = mimetypes.guess_type(filename)
    content_type = (
        (file.content_type or guessed or "application/octet-stream").split(";")[0].strip().lower()
    )
    if content_type == "application/octet-stream" and guessed:
        content_type = guessed

    file_id = str(uuid.uuid4())
    user_dir = settings.upload_path / user.id
    user_dir.mkdir(parents=True, exist_ok=True)
    dest = user_dir / f"{file_id}_{filename}"

    # Atomic write: temp file in destination directory -> os.replace
    fd, tmp_path = tempfile.mkstemp(dir=user_dir, prefix=".tmp_")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp_path, dest)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise

    full_text, sections = extract_document_sections(
        filename,
        content_type,
        data,
        text_extensions=TEXT_EXTENSIONS,
    )
    extracted_chars = len(full_text) if full_text else 0
    extracted_text = full_text[:MAX_EXTRACTED_CHARS] if full_text else None
    content_hash = compute_content_hash(data)
    now = utc_now()
    rel_path = f"{user.id}/{file_id}_{filename}"

    should_index = bool(sections) and (
        force_index or extracted_chars > settings.rag_inline_char_limit
    )
    initial_status = "indexing" if should_index else "none"

    await db.execute(
        """
        INSERT INTO attachments (
            id, user_id, filename, content_type, size_bytes,
            storage_path, extracted_text, index_status, chunk_count,
            content_hash, extracted_chars, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        """,
        (
            file_id,
            user.id,
            filename,
            content_type,
            len(data),
            rel_path,
            extracted_text,
            initial_status,
            content_hash,
            extracted_chars,
            now,
        ),
    )
    await db.commit()

    index_status = initial_status
    chunk_count = 0
    if should_index:
        try:
            index_status, chunk_count = await index_attachment(
                db,
                user_id=user.id,
                attachment_id=file_id,
                filename=filename,
                sections=sections,
            )
        except Exception:
            index_status = "failed"
            await db.execute(
                "UPDATE attachments SET index_status = 'failed' WHERE id = ?",
                (file_id,),
            )
            await db.commit()

    return AttachmentOut(
        id=file_id,
        filename=filename,
        content_type=content_type,
        size_bytes=len(data),
        is_image=content_type in IMAGE_MIME_TYPES,
        has_text=bool(extracted_text),
        index_status=index_status,
        chunk_count=chunk_count,
        extracted_chars=extracted_chars,
        created_at=now,
    )


@router.post("", response_model=AttachmentOut, status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> AttachmentOut:
    return await store_uploaded_file(db, user=user, file=file, force_index=False)


@router.get("", response_model=list[AttachmentOut])
async def list_files(
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[AttachmentOut]:
    cursor = await db.execute(
        "SELECT * FROM attachments WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
        (user.id,),
    )
    return [_row_to_attachment(r) for r in await cursor.fetchall()]


@router.get("/knowledge/global", response_model=list[AttachmentOut])
async def list_global_knowledge_files(
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[AttachmentOut]:
    cursor = await db.execute(
        """
        SELECT * FROM attachments
        WHERE user_id = ? AND in_global_kb = 1
        ORDER BY created_at DESC
        """,
        (user.id,),
    )
    return [_row_to_attachment(r) for r in await cursor.fetchall()]


@router.post(
    "/knowledge/global",
    response_model=AttachmentOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_global_knowledge_file(
    file: UploadFile = File(...),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> AttachmentOut:
    att = await store_uploaded_file(db, user=user, file=file, force_index=True)
    if not att.has_text:
        await delete_attachment_chunks(db, att.id)
        await db.execute("DELETE FROM attachments WHERE id = ? AND user_id = ?", (att.id, user.id))
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Could not extract searchable text from this file. "
                "Upload a PDF, DOCX, XLSX, Markdown, code, or text file."
            ),
        )
    await db.execute(
        "UPDATE attachments SET in_global_kb = 1 WHERE id = ? AND user_id = ?",
        (att.id, user.id),
    )
    await db.commit()
    return att


@router.delete("/knowledge/global/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_global_knowledge_file(
    file_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute(
        "UPDATE attachments SET in_global_kb = 0 WHERE id = ? AND user_id = ? AND in_global_kb = 1",
        (file_id, user.id),
    )
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="File not found in global knowledge base",
        )


@router.get("/{file_id}")
async def download_file(
    file_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> FileResponse:
    cursor = await db.execute(
        "SELECT * FROM attachments WHERE id = ? AND user_id = ?",
        (file_id, user.id),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    full_path = (settings.upload_path / row["storage_path"]).resolve()
    uploads_root = settings.upload_path.resolve()
    if not full_path.is_relative_to(uploads_root) or not full_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File missing on disk")

    is_image = row["content_type"] in IMAGE_MIME_TYPES
    disposition = "inline" if is_image else "attachment"
    return FileResponse(
        path=full_path,
        media_type=row["content_type"],
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'{disposition}; filename="{row["filename"]}"',
        },
    )


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_file(
    file_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute(
        "SELECT storage_path FROM attachments WHERE id = ? AND user_id = ?",
        (file_id, user.id),
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    await delete_attachment_chunks(db, file_id)
    await db.execute("DELETE FROM attachments WHERE id = ? AND user_id = ?", (file_id, user.id))
    await db.commit()

    full_path = (settings.upload_path / row["storage_path"]).resolve()
    if full_path.is_relative_to(settings.upload_path.resolve()) and full_path.is_file():
        full_path.unlink(missing_ok=True)
