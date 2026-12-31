import json
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime

import aiosqlite

from app.config import settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    disabled INTEGER NOT NULL DEFAULT 0,
    theme TEXT NOT NULL DEFAULT 'alpine',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS access_requests (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    who TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    claim_token_hash TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
    approved_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    requester_ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_access_requests_status
    ON access_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    fallback_urls_json TEXT NOT NULL DEFAULT '[]',
    api_key_enc TEXT,
    api_key_env TEXT,
    default_model TEXT,
    system_prompt TEXT NOT NULL DEFAULT '',
    admin_only INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    default_provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL,
    default_model TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT 'New Chat',
    provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL,
    model TEXT,
    color TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
    ON conversations(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    thinking TEXT,
    sources_json TEXT,
    attachments_json TEXT,
    stats_json TEXT,
    model TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation
    ON messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_id, project_id);

CREATE TABLE IF NOT EXISTS prompts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_prompts_user ON prompts(user_id);

CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    extracted_text TEXT,
    metadata_json TEXT,
    index_status TEXT NOT NULL DEFAULT 'none',
    chunk_count INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT,
    extracted_chars INTEGER NOT NULL DEFAULT 0,
    in_global_kb INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_user ON attachments(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS project_files (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, attachment_id)
);
CREATE INDEX IF NOT EXISTS idx_project_files_project ON project_files(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_files_attachment ON project_files(attachment_id);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    locator TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    token_count INTEGER NOT NULL DEFAULT 0,
    embedding BLOB,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_att
    ON knowledge_chunks(attachment_id, chunk_index ASC);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_user
    ON knowledge_chunks(user_id, attachment_id);

CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
    content,
    locator,
    filename,
    chunk_id UNINDEXED,
    user_id UNINDEXED,
    attachment_id UNINDEXED,
    tokenize='porter unicode61'
);

CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT 'Untitled Document',
    kind TEXT NOT NULL DEFAULT 'doc' CHECK (kind IN ('doc', 'sheet', 'design')),
    content TEXT NOT NULL DEFAULT '',
    source_filename TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_conv ON documents(conversation_id);

CREATE TABLE IF NOT EXISTS document_versions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT 'user'
        CHECK (author IN ('user', 'assistant', 'import', 'restore')),
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_document_versions_doc
    ON document_versions(document_id, version DESC);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


async def _migrate_schema_if_needed(db: aiosqlite.Connection) -> None:
    """Safely upgrade existing v2 DBs without losing data."""
    cursor = await db.execute("PRAGMA table_info(providers)")
    cols = {row[1] for row in await cursor.fetchall()}
    if cols and "user_id" in cols:
        await db.execute("PRAGMA foreign_keys = OFF")
        await db.executescript(
            """
            CREATE TABLE providers_new (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                base_url TEXT NOT NULL,
                fallback_urls_json TEXT NOT NULL DEFAULT '[]',
                api_key_enc TEXT,
                api_key_env TEXT,
                default_model TEXT,
                admin_only INTEGER NOT NULL DEFAULT 0,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO providers_new (
                id, name, base_url, api_key_enc, api_key_env,
                default_model, enabled, created_at, updated_at
            )
            SELECT id, name, base_url, api_key_enc, api_key_env,
                   default_model, enabled, created_at, updated_at
            FROM providers;
            DROP TABLE providers;
            ALTER TABLE providers_new RENAME TO providers;
            """
        )
        await db.execute("PRAGMA foreign_keys = ON")
    elif cols:
        if "fallback_urls_json" not in cols:
            await db.execute(
                "ALTER TABLE providers ADD COLUMN fallback_urls_json TEXT NOT NULL DEFAULT '[]'"
            )
        if "admin_only" not in cols:
            await db.execute(
                "ALTER TABLE providers ADD COLUMN admin_only INTEGER NOT NULL DEFAULT 0"
            )
        if "system_prompt" not in cols:
            await db.execute(
                "ALTER TABLE providers ADD COLUMN system_prompt TEXT NOT NULL DEFAULT ''"
            )

    msg_cur = await db.execute("PRAGMA table_info(messages)")
    msg_cols = {row[1] for row in await msg_cur.fetchall()}
    if msg_cols and "stats_json" not in msg_cols:
        await db.execute("ALTER TABLE messages ADD COLUMN stats_json TEXT")

    user_cur = await db.execute("PRAGMA table_info(users)")
    user_cols = {row[1] for row in await user_cur.fetchall()}
    if user_cols and "disabled" not in user_cols:
        await db.execute("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0")
    if user_cols and "theme" not in user_cols:
        await db.execute("ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'alpine'")

    conv_cur = await db.execute("PRAGMA table_info(conversations)")
    conv_cols = {row[1] for row in await conv_cur.fetchall()}
    if conv_cols and "color" not in conv_cols:
        await db.execute("ALTER TABLE conversations ADD COLUMN color TEXT")

    att_cur = await db.execute("PRAGMA table_info(attachments)")
    att_cols = {row[1] for row in await att_cur.fetchall()}
    if att_cols and "metadata_json" not in att_cols:
        await db.execute("ALTER TABLE attachments ADD COLUMN metadata_json TEXT")
    if att_cols and "index_status" not in att_cols:
        await db.execute(
            "ALTER TABLE attachments ADD COLUMN index_status TEXT NOT NULL DEFAULT 'none'"
        )
    if att_cols and "chunk_count" not in att_cols:
        await db.execute(
            "ALTER TABLE attachments ADD COLUMN chunk_count INTEGER NOT NULL DEFAULT 0"
        )
    if att_cols and "content_hash" not in att_cols:
        await db.execute("ALTER TABLE attachments ADD COLUMN content_hash TEXT")
    if att_cols and "extracted_chars" not in att_cols:
        await db.execute(
            "ALTER TABLE attachments ADD COLUMN extracted_chars INTEGER NOT NULL DEFAULT 0"
        )
    if att_cols and "in_global_kb" not in att_cols:
        await db.execute(
            "ALTER TABLE attachments ADD COLUMN in_global_kb INTEGER NOT NULL DEFAULT 0"
        )

    doc_sql_cur = await db.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'documents'"
    )
    doc_sql_row = await doc_sql_cur.fetchone()
    if doc_sql_row and doc_sql_row[0] and "'design'" not in doc_sql_row[0]:
        await db.execute("PRAGMA foreign_keys = OFF")
        await db.executescript(
            """
            CREATE TABLE documents_new (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
                project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
                title TEXT NOT NULL DEFAULT 'Untitled Document',
                kind TEXT NOT NULL DEFAULT 'doc' CHECK (kind IN ('doc', 'sheet', 'design')),
                content TEXT NOT NULL DEFAULT '',
                source_filename TEXT,
                version INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO documents_new
            SELECT id, user_id, conversation_id, project_id, title, kind,
                   content, source_filename, version, created_at, updated_at
            FROM documents;
            DROP TABLE documents;
            ALTER TABLE documents_new RENAME TO documents;
            CREATE INDEX IF NOT EXISTS idx_documents_user
                ON documents(user_id, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_documents_conv ON documents(conversation_id);
            """
        )
        await db.execute("PRAGMA foreign_keys = ON")


async def _maybe_seed_default_provider(db: aiosqlite.Connection) -> None:
    url = settings.default_provider_url.strip().rstrip("/")
    if not url:
        return
    cursor = await db.execute("SELECT COUNT(*) FROM providers")
    row = await cursor.fetchone()
    if row and row[0] > 0:
        return

    fallbacks = [
        u.strip().rstrip("/")
        for u in settings.default_provider_fallback_urls.split(",")
        if u.strip() and u.strip().rstrip("/") != url
    ]
    name = settings.default_provider_name.strip() or "Local AI"
    now = utc_now()
    await db.execute(
        """
        INSERT INTO providers (
            id, name, base_url, fallback_urls_json, admin_only, enabled, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, 0, 1, ?, ?)
        """,
        (str(uuid.uuid4()), name, url, json.dumps(fallbacks), now, now),
    )


async def init_db() -> None:
    db_path = settings.db_path
    db_path.parent.mkdir(parents=True, exist_ok=True)
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(db_path) as db:
        await db.execute("PRAGMA journal_mode = WAL")
        await db.execute("PRAGMA foreign_keys = ON")
        await db.execute("PRAGMA busy_timeout = 5000")
        await db.executescript(SCHEMA_SQL)
        await _migrate_schema_if_needed(db)
        await _maybe_seed_default_provider(db)
        await db.commit()


async def get_db() -> AsyncIterator[aiosqlite.Connection]:
    async with aiosqlite.connect(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        await db.execute("PRAGMA foreign_keys = ON")
        await db.execute("PRAGMA busy_timeout = 5000")
        yield db
