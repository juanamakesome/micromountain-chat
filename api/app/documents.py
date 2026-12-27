import mimetypes
import re
import uuid
from pathlib import Path
from typing import Literal

import aiosqlite
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.auth import UserOut, get_current_user
from app.config import settings
from app.db import get_db, utc_now
from app.doc_convert import (
    MAX_DOC_IMPORT_CHARS,
    DocKind,
    ExportFormat,
    export_document,
    import_bytes_to_document,
)

router = APIRouter(prefix="/api/documents", tags=["documents"])

MAX_VERSIONS_PER_DOC = 50


class DocumentOut(BaseModel):
    id: str
    conversation_id: str | None
    project_id: str | None
    title: str
    kind: DocKind
    content: str
    source_filename: str | None
    version: int
    created_at: str
    updated_at: str


class DocumentSummaryOut(BaseModel):
    id: str
    conversation_id: str | None
    project_id: str | None
    title: str
    kind: DocKind
    source_filename: str | None
    version: int
    word_count: int
    created_at: str
    updated_at: str


class DocumentVersionOut(BaseModel):
    id: str
    document_id: str
    version: int
    title: str
    content: str
    author: Literal["user", "assistant", "import", "restore"]
    summary: str
    created_at: str


class DocumentCreate(BaseModel):
    title: str = Field(default="Untitled Document", min_length=1, max_length=200)
    kind: DocKind = "doc"
    content: str = Field(default="", max_length=MAX_DOC_IMPORT_CHARS)
    conversation_id: str | None = None
    project_id: str | None = None
    source_filename: str | None = Field(default=None, max_length=200)


class DocumentUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    content: str | None = Field(default=None, max_length=MAX_DOC_IMPORT_CHARS)
    conversation_id: str | None = None
    project_id: str | None = None
    save_version: bool = False
    summary: str = Field(default="", max_length=200)


def _row_to_doc(row: aiosqlite.Row) -> DocumentOut:
    return DocumentOut(
        id=row["id"],
        conversation_id=row["conversation_id"],
        project_id=row["project_id"],
        title=row["title"],
        kind=row["kind"],
        content=row["content"],
        source_filename=row["source_filename"],
        version=row["version"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _row_to_summary(row: aiosqlite.Row) -> DocumentSummaryOut:
    text = row["content"] or ""
    if row["kind"] == "doc":
        word_count = len(text.split())
    elif row["kind"] == "sheet":
        word_count = len(text.splitlines())
    else:
        word_count = 0
    return DocumentSummaryOut(
        id=row["id"],
        conversation_id=row["conversation_id"],
        project_id=row["project_id"],
        title=row["title"],
        kind=row["kind"],
        source_filename=row["source_filename"],
        version=row["version"],
        word_count=word_count,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _safe_download_stem(title: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "_", title.strip()).strip(" ._")
    return (cleaned or "document")[:100]


async def _validate_links(
    db: aiosqlite.Connection,
    user_id: str,
    conversation_id: str | None,
    project_id: str | None,
) -> tuple[str | None, str | None]:
    valid_conv = None
    valid_proj = None
    if conversation_id:
        cur = await db.execute(
            "SELECT id, project_id FROM conversations WHERE id = ? AND user_id = ?",
            (conversation_id, user_id),
        )
        row = await cur.fetchone()
        if row:
            valid_conv = row["id"]
            if not project_id and row["project_id"]:
                valid_proj = row["project_id"]
    if project_id:
        cur = await db.execute(
            "SELECT id FROM projects WHERE id = ? AND user_id = ?",
            (project_id, user_id),
        )
        row = await cur.fetchone()
        if row:
            valid_proj = row["id"]
    return valid_conv, valid_proj


async def record_document_version(
    db: aiosqlite.Connection,
    *,
    document_id: str,
    version: int,
    title: str,
    content: str,
    author: Literal["user", "assistant", "import", "restore"],
    summary: str = "",
    created_at: str | None = None,
) -> str:
    vid = str(uuid.uuid4())
    ts = created_at or utc_now()
    await db.execute(
        """
        INSERT INTO document_versions (
            id, document_id, version, title, content, author, summary, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (vid, document_id, version, title, content, author, summary, ts),
    )
    # Trim oldest snapshots beyond MAX_VERSIONS_PER_DOC
    await db.execute(
        """
        DELETE FROM document_versions
        WHERE document_id = ? AND id NOT IN (
            SELECT id FROM document_versions
            WHERE document_id = ?
            ORDER BY version DESC, created_at DESC
            LIMIT ?
        )
        """,
        (document_id, document_id, MAX_VERSIONS_PER_DOC),
    )
    return vid


@router.get("", response_model=list[DocumentSummaryOut])
async def list_documents(
    conversation_id: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    q: str | None = Query(default=None),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[DocumentSummaryOut]:
    clauses = ["user_id = ?"]
    params: list[object] = [user.id]

    if conversation_id:
        clauses.append("conversation_id = ?")
        params.append(conversation_id)
    if project_id:
        clauses.append("project_id = ?")
        params.append(project_id)
    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(title LIKE ? OR content LIKE ?)")
        params.extend([like, like])

    where = " AND ".join(clauses)
    cursor = await db.execute(
        f"SELECT * FROM documents WHERE {where} ORDER BY updated_at DESC LIMIT 100",
        params,
    )
    return [_row_to_summary(r) for r in await cursor.fetchall()]


@router.post("", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
async def create_document(
    body: DocumentCreate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> DocumentOut:
    conv_id, proj_id = await _validate_links(db, user.id, body.conversation_id, body.project_id)
    doc_id = str(uuid.uuid4())
    now = utc_now()
    default_titles = {
        "doc": "Untitled Document",
        "sheet": "Untitled Spreadsheet",
        "design": "Untitled Design",
    }
    default_title = default_titles.get(body.kind, "Untitled Document")
    title = body.title.strip() or default_title

    await db.execute(
        """
        INSERT INTO documents (
            id, user_id, conversation_id, project_id, title, kind,
            content, source_filename, version, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        """,
        (
            doc_id,
            user.id,
            conv_id,
            proj_id,
            title,
            body.kind,
            body.content,
            body.source_filename,
            now,
            now,
        ),
    )
    await record_document_version(
        db,
        document_id=doc_id,
        version=1,
        title=title,
        content=body.content,
        author="user",
        summary="Created document",
        created_at=now,
    )
    await db.commit()

    cur = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
    row = await cur.fetchone()
    assert row is not None
    return _row_to_doc(row)


@router.post("/import", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
async def import_document_file(
    file: UploadFile = File(...),
    conversation_id: str | None = Form(default=None),
    project_id: str | None = Form(default=None),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> DocumentOut:
    raw_name = Path(file.filename or "document.txt").name
    data = await file.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {settings.max_upload_bytes // (1024 * 1024)} MB limit",
        )
    if len(data) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File is empty")

    guessed, _ = mimetypes.guess_type(raw_name)
    raw_ct = file.content_type or guessed or "application/octet-stream"
    content_type = raw_ct.split(";")[0].strip()

    extracted_images: list[tuple[str, str, str, bytes]] = []

    def _collect_docx_image(blob: bytes, ext: str) -> str | None:
        if len(extracted_images) >= 20 or len(blob) > 10 * 1024 * 1024:
            return None
        fid = str(uuid.uuid4())
        mime = "image/jpeg" if ext == "jpg" else ("image/webp" if ext == "webp" else "image/png")
        extracted_images.append((fid, f"embedded-{len(extracted_images) + 1}.{ext}", mime, blob))
        return fid

    try:
        kind, content = import_bytes_to_document(
            raw_name, content_type, data, image_saver=_collect_docx_image
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not read {raw_name}: {exc}",
        ) from exc

    now = utc_now()
    if extracted_images:
        user_dir = settings.upload_path / user.id
        user_dir.mkdir(parents=True, exist_ok=True)
        for fid, fname, mime, blob in extracted_images:
            dest = user_dir / f"{fid}_{fname}"
            dest.write_bytes(blob)
            await db.execute(
                """
                INSERT INTO attachments (
                    id, user_id, filename, content_type, size_bytes,
                    storage_path, extracted_text, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
                """,
                (fid, user.id, fname, mime, len(blob), f"{user.id}/{fid}_{fname}", now),
            )

    stem = Path(raw_name).stem.strip() or "Imported Document"
    title = stem[:180]
    conv_id, proj_id = await _validate_links(db, user.id, conversation_id, project_id)
    doc_id = str(uuid.uuid4())

    await db.execute(
        """
        INSERT INTO documents (
            id, user_id, conversation_id, project_id, title, kind,
            content, source_filename, version, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        """,
        (doc_id, user.id, conv_id, proj_id, title, kind, content, raw_name[:180], now, now),
    )
    await record_document_version(
        db,
        document_id=doc_id,
        version=1,
        title=title,
        content=content,
        author="import",
        summary=f"Imported from {raw_name}",
        created_at=now,
    )
    await db.commit()

    cur = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
    row = await cur.fetchone()
    assert row is not None
    return _row_to_doc(row)


@router.post(
    "/from-attachment/{file_id}",
    response_model=DocumentOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_document_from_attachment(
    file_id: str,
    conversation_id: str | None = Query(default=None),
    project_id: str | None = Query(default=None),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> DocumentOut:
    cur = await db.execute(
        "SELECT * FROM attachments WHERE id = ? AND user_id = ?",
        (file_id, user.id),
    )
    att = await cur.fetchone()
    if not att:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found")

    full_path = (settings.upload_path / att["storage_path"]).resolve()
    uploads_root = settings.upload_path.resolve()
    if not full_path.is_relative_to(uploads_root) or not full_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File missing on disk")

    data = full_path.read_bytes()
    filename = att["filename"]
    try:
        kind, content = import_bytes_to_document(filename, att["content_type"], data)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not open {filename} for editing: {exc}",
        ) from exc

    title = (Path(filename).stem.strip() or filename)[:180]
    conv_id, proj_id = await _validate_links(db, user.id, conversation_id, project_id)
    doc_id = str(uuid.uuid4())
    now = utc_now()

    await db.execute(
        """
        INSERT INTO documents (
            id, user_id, conversation_id, project_id, title, kind,
            content, source_filename, version, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        """,
        (doc_id, user.id, conv_id, proj_id, title, kind, content, filename[:180], now, now),
    )
    await record_document_version(
        db,
        document_id=doc_id,
        version=1,
        title=title,
        content=content,
        author="import",
        summary=f"Opened from {filename}",
        created_at=now,
    )
    await db.commit()

    row_cur = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
    row = await row_cur.fetchone()
    assert row is not None
    return _row_to_doc(row)


@router.get("/{doc_id}", response_model=DocumentOut)
async def get_document(
    doc_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> DocumentOut:
    cur = await db.execute(
        "SELECT * FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return _row_to_doc(row)


@router.patch("/{doc_id}", response_model=DocumentOut)
async def update_document(
    doc_id: str,
    body: DocumentUpdate,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> DocumentOut:
    cur = await db.execute(
        "SELECT * FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    new_title = body.title.strip() if body.title is not None else row["title"]
    new_content = body.content if body.content is not None else row["content"]
    new_conv = row["conversation_id"]
    new_proj = row["project_id"]
    if body.conversation_id is not None or body.project_id is not None:
        v_conv, v_proj = await _validate_links(
            db,
            user.id,
            body.conversation_id if body.conversation_id is not None else row["conversation_id"],
            body.project_id if body.project_id is not None else row["project_id"],
        )
        new_conv = v_conv
        new_proj = v_proj

    changed = (new_title != row["title"]) or (new_content != row["content"])
    new_version = row["version"] + (1 if (body.save_version and changed) else 0)
    now = utc_now()

    await db.execute(
        """
        UPDATE documents
        SET title = ?, content = ?, conversation_id = ?, project_id = ?,
            version = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (new_title, new_content, new_conv, new_proj, new_version, now, doc_id, user.id),
    )
    if body.save_version and changed:
        await record_document_version(
            db,
            document_id=doc_id,
            version=new_version,
            title=new_title,
            content=new_content,
            author="user",
            summary=body.summary.strip() or "Manual edit",
            created_at=now,
        )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
    updated = await updated_cur.fetchone()
    assert updated is not None
    return _row_to_doc(updated)


@router.delete("/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(
    doc_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cur = await db.execute(
        "DELETE FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    )
    await db.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")


@router.get("/{doc_id}/versions", response_model=list[DocumentVersionOut])
async def list_document_versions(
    doc_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[DocumentVersionOut]:
    cur = await db.execute(
        "SELECT id FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    )
    if not await cur.fetchone():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    v_cur = await db.execute(
        """
        SELECT * FROM document_versions
        WHERE document_id = ?
        ORDER BY version DESC, created_at DESC
        LIMIT ?
        """,
        (doc_id, MAX_VERSIONS_PER_DOC),
    )
    rows = await v_cur.fetchall()
    return [
        DocumentVersionOut(
            id=r["id"],
            document_id=r["document_id"],
            version=r["version"],
            title=r["title"],
            content=r["content"],
            author=r["author"],
            summary=r["summary"],
            created_at=r["created_at"],
        )
        for r in rows
    ]


@router.post("/{doc_id}/versions/{version_id}/restore", response_model=DocumentOut)
async def restore_document_version(
    doc_id: str,
    version_id: str,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> DocumentOut:
    doc_cur = await db.execute(
        "SELECT * FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    )
    doc = await doc_cur.fetchone()
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    ver_cur = await db.execute(
        "SELECT * FROM document_versions WHERE id = ? AND document_id = ?",
        (version_id, doc_id),
    )
    ver = await ver_cur.fetchone()
    if not ver:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found")

    next_ver = doc["version"] + 1
    now = utc_now()
    await db.execute(
        """
        UPDATE documents
        SET title = ?, content = ?, version = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (ver["title"], ver["content"], next_ver, now, doc_id, user.id),
    )
    await record_document_version(
        db,
        document_id=doc_id,
        version=next_ver,
        title=ver["title"],
        content=ver["content"],
        author="restore",
        summary=f"Restored from v{ver['version']}",
        created_at=now,
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
    updated = await updated_cur.fetchone()
    assert updated is not None
    return _row_to_doc(updated)


@router.get("/{doc_id}/export")
async def export_document_file(
    doc_id: str,
    format: ExportFormat = Query(default="docx"),
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
) -> Response:
    cur = await db.execute(
        "SELECT * FROM documents WHERE id = ? AND user_id = ?",
        (doc_id, user.id),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    # Preload user-owned image attachment paths for safe DOCX/PDF image embedding
    att_cur = await db.execute(
        "SELECT id, storage_path FROM attachments WHERE user_id = ?",
        (user.id,),
    )
    uploads_root = settings.upload_path.resolve()
    att_map: dict[str, Path] = {}
    for att_row in await att_cur.fetchall():
        candidate = (settings.upload_path / att_row["storage_path"]).resolve()
        if candidate.is_relative_to(uploads_root) and candidate.is_file():
            att_map[att_row["id"]] = candidate

    payload, media_type, ext = export_document(
        title=row["title"],
        content=row["content"],
        kind=row["kind"],
        fmt=format,
        image_resolver=att_map.get,
    )
    filename = f"{_safe_download_stem(row['title'])}.{ext}"
    return Response(
        content=payload,
        media_type=media_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )
