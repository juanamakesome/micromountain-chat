import io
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
from app.doc_convert import (
    DOCX_MIME,
    XLSX_MIME,
    parse_docx_to_markdown,
    parse_xlsx_to_markdown,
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
    created_at: str


def _sanitize_filename(name: str | None) -> str:
    raw = Path(name or "upload.bin").name
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "_", raw).strip(" .")
    return (cleaned or "upload.bin")[:180]


def _extract_text(filename: str, content_type: str, data: bytes) -> str | None:
    ext = Path(filename).suffix.lower()
    if content_type == "application/pdf" or ext == ".pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            parts = [page.extract_text() or "" for page in reader.pages]
            text = "\n\n".join(p.strip() for p in parts if p.strip()).strip()
            return text[:MAX_EXTRACTED_CHARS] if text else None
        except Exception:
            return None

    if content_type == DOCX_MIME or ext == ".docx":
        try:
            text = parse_docx_to_markdown(data, max_chars=MAX_EXTRACTED_CHARS)
            return text if text else None
        except Exception:
            return None

    if content_type == XLSX_MIME or ext == ".xlsx":
        try:
            text = parse_xlsx_to_markdown(data, max_chars=MAX_EXTRACTED_CHARS)
            return text if text else None
        except Exception:
            return None

    if (
        content_type.startswith("text/")
        or content_type
        in (
            "application/json",
            "application/xml",
            "application/javascript",
        )
        or ext in TEXT_EXTENSIONS
    ):
        text = data.decode("utf-8", errors="replace").strip()
        return text[:MAX_EXTRACTED_CHARS] if text else None

    return None


def _row_to_attachment(row: aiosqlite.Row) -> AttachmentOut:
    return AttachmentOut(
        id=row["id"],
        filename=row["filename"],
        content_type=row["content_type"],
        size_bytes=row["size_bytes"],
        is_image=row["content_type"] in IMAGE_MIME_TYPES,
        has_text=bool(row["extracted_text"]),
        created_at=row["created_at"],
    )


@router.post("", response_model=AttachmentOut, status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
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

    extracted_text = _extract_text(filename, content_type, data)
    now = utc_now()
    rel_path = f"{user.id}/{file_id}_{filename}"

    await db.execute(
        """
        INSERT INTO attachments (
            id, user_id, filename, content_type, size_bytes,
            storage_path, extracted_text, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (file_id, user.id, filename, content_type, len(data), rel_path, extracted_text, now),
    )
    await db.commit()

    return AttachmentOut(
        id=file_id,
        filename=filename,
        content_type=content_type,
        size_bytes=len(data),
        is_image=content_type in IMAGE_MIME_TYPES,
        has_text=bool(extracted_text),
        created_at=now,
    )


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

    await db.execute("DELETE FROM attachments WHERE id = ? AND user_id = ?", (file_id, user.id))
    await db.commit()

    full_path = (settings.upload_path / row["storage_path"]).resolve()
    if full_path.is_relative_to(settings.upload_path.resolve()) and full_path.is_file():
        full_path.unlink(missing_ok=True)
