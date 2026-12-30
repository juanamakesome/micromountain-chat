import logging
import secrets
import time
import uuid
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from typing import Literal

import aiosqlite
import httpx
from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field

from app.config import settings
from app.crypto import hash_password, hash_session_token, verify_password
from app.db import get_db, utc_now

logger = logging.getLogger(__name__)

SESSION_COOKIE_NAME = "mm_session"

# Brute-force protection on /api/auth/login: max 10 failed attempts / 5 min per IP
_LOGIN_WINDOW_SEC = 300.0
_LOGIN_MAX_FAILURES = 10
_failed_logins: dict[str, deque[float]] = defaultdict(deque)

# Spam protection on /api/auth/access-requests: max 3 requests / hour per IP, max 20 open pending
_ACCESS_REQ_WINDOW_SEC = 3600.0
_ACCESS_REQ_MAX_PER_IP = 3
_ACCESS_REQ_MAX_PENDING = 20
_ACCESS_CLAIM_TTL_HOURS = 24
_access_req_hits: dict[str, deque[float]] = defaultdict(deque)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def reset_auth_rate_limits() -> None:
    _failed_logins.clear()
    _access_req_hits.clear()


def _client_ip(request: Request) -> str:
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip and cf_ip.strip():
        return cf_ip.strip()
    xff = request.headers.get("x-forwarded-for")
    if xff and xff.strip():
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _check_login_rate_limit(ip: str) -> None:
    now = time.monotonic()
    q = _failed_logins[ip]
    while q and now - q[0] >= _LOGIN_WINDOW_SEC:
        q.popleft()
    if len(q) >= _LOGIN_MAX_FAILURES:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please wait a few minutes and try again.",
        )


def _record_login_failure(ip: str) -> None:
    _failed_logins[ip].append(time.monotonic())


def _clear_login_failures(ip: str) -> None:
    _failed_logins.pop(ip, None)


def _check_access_request_rate_limit(ip: str) -> None:
    now = time.monotonic()
    q = _access_req_hits[ip]
    while q and now - q[0] >= _ACCESS_REQ_WINDOW_SEC:
        q.popleft()
    if len(q) >= _ACCESS_REQ_MAX_PER_IP:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many access requests from this network. Please try again later.",
        )


def _record_access_request_hit(ip: str) -> None:
    _access_req_hits[ip].append(time.monotonic())


async def _send_ntfy_access_request(
    *,
    display_name: str,
    username: str,
    who: str,
    contact: str,
    note: str,
) -> None:
    url = settings.ntfy_url.strip()
    if not url:
        return
    lines = [f"Name: {display_name} (@{username})"]
    if who:
        lines.append(f"Who: {who}")
    if contact:
        lines.append(f"Contact: {contact}")
    if note:
        lines.append(f"Note: {note}")
    lines.append("Open Settings -> Account to approve or decline.")
    headers = {
        "Title": f"Access request: {display_name} (@{username})",
        "Tags": "bust_in_silhouette,bell",
        "Priority": "default",
    }
    if settings.ntfy_token.strip():
        headers["Authorization"] = f"Bearer {settings.ntfy_token.strip()}"
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            await client.post(url, content="\n".join(lines).encode("utf-8"), headers=headers)
    except Exception:
        logger.warning("Failed to send ntfy access request notification", exc_info=True)


ThemeName = Literal["alpine", "rosey"]


class UserOut(BaseModel):
    id: str
    username: str
    display_name: str
    is_admin: bool
    disabled: bool = False
    theme: ThemeName = "alpine"
    created_at: str


class AdminUserOut(UserOut):
    conversations_count: int = 0
    messages_total: int = 0
    messages_24h: int = 0
    active_sessions: int = 0
    active_streams: int = 0
    last_active_at: str | None = None


class AuthStatusOut(BaseModel):
    auth_mode: str
    needs_setup: bool
    searxng_enabled: bool
    app_name: str
    pending_requests_count: int = 0
    max_context_tokens: int = 24_000
    max_history_messages: int = 80
    user: UserOut | None = None


class AccessRequestCreate(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    display_name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=256)
    contact: str = Field(default="", max_length=160)
    who: str = Field(default="", max_length=160)
    note: str = Field(default="", max_length=400)
    website: str = Field(default="", max_length=200)  # hidden honeypot


class AccessRequestSubmittedOut(BaseModel):
    id: str
    username: str
    display_name: str
    status: Literal["pending"] = "pending"
    claim_token: str
    created_at: str


class AccessRequestStatusOut(BaseModel):
    status: Literal["pending", "approved", "declined", "unknown"]
    username: str | None = None
    display_name: str | None = None


class AccessRequestClaim(BaseModel):
    token: str = Field(min_length=10, max_length=256)


class AccessRequestApprove(BaseModel):
    theme: ThemeName = "alpine"


class AdminAccessRequestOut(BaseModel):
    id: str
    username: str
    display_name: str
    contact: str = ""
    who: str = ""
    note: str = ""
    status: Literal["pending", "approved", "declined"]
    created_at: str
    reviewed_at: str | None = None


class SetupRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    display_name: str = Field(default="", max_length=100)
    password: str = Field(min_length=8, max_length=256)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


class CreateUserRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    display_name: str = Field(default="", max_length=100)
    password: str = Field(min_length=8, max_length=256)
    is_admin: bool = False
    theme: ThemeName = "alpine"


class UpdateUserRequest(BaseModel):
    disabled: bool | None = None
    reset_password: str | None = Field(default=None, min_length=8, max_length=256)
    display_name: str | None = Field(default=None, min_length=1, max_length=100)
    theme: ThemeName | None = None


def _row_to_user(row: aiosqlite.Row) -> UserOut:
    keys = row.keys()
    raw_theme = row["theme"] if "theme" in keys and row["theme"] else "alpine"
    theme: ThemeName = "rosey" if raw_theme == "rosey" else "alpine"
    return UserOut(
        id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        is_admin=bool(row["is_admin"]),
        disabled=bool(row["disabled"]) if "disabled" in keys else False,
        theme=theme,
        created_at=row["created_at"],
    )


async def _ensure_local_user(db: aiosqlite.Connection) -> UserOut:
    cursor = await db.execute("SELECT * FROM users ORDER BY created_at ASC LIMIT 1")
    row = await cursor.fetchone()
    if row:
        return _row_to_user(row)

    user_id = str(uuid.uuid4())
    now = utc_now()
    await db.execute(
        """
        INSERT INTO users (
            id, username, display_name, password_hash, is_admin, disabled, created_at
        )
        VALUES (?, 'local', 'Local User', ?, 1, 0, ?)
        """,
        (user_id, hash_password(secrets.token_urlsafe(32)), now),
    )
    await db.commit()
    return UserOut(
        id=user_id,
        username="local",
        display_name="Local User",
        is_admin=True,
        disabled=False,
        created_at=now,
    )


async def _create_session(db: aiosqlite.Connection, user_id: str, response: Response) -> None:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hash_session_token(raw_token)
    now = datetime.now(UTC)
    expires = now + timedelta(days=settings.session_ttl_days)
    await db.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (token_hash, user_id, expires.isoformat(), now.isoformat()),
    )
    await db.commit()
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=settings.session_ttl_days * 86400,
        path="/",
    )


async def _resolve_session_user(
    db: aiosqlite.Connection, session_token: str | None
) -> UserOut | None:
    if settings.auth_mode == "none":
        return await _ensure_local_user(db)
    if not session_token:
        return None
    token_hash = hash_session_token(session_token)
    cursor = await db.execute(
        """
        SELECT u.*, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (token_hash,),
    )
    row = await cursor.fetchone()
    if not row:
        return None
    if bool(row["disabled"]):
        await db.execute("DELETE FROM sessions WHERE user_id = ?", (row["id"],))
        await db.commit()
        return None
    if datetime.fromisoformat(row["expires_at"]) <= datetime.now(UTC):
        await db.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
        await db.commit()
        return None
    return _row_to_user(row)


async def get_current_user(
    db: aiosqlite.Connection = Depends(get_db),
    mm_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> UserOut:
    user = await _resolve_session_user(db, mm_session)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    return user


async def require_admin(user: UserOut = Depends(get_current_user)) -> UserOut:
    if not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required",
        )
    return user


@router.get("/status", response_model=AuthStatusOut)
async def auth_status(
    db: aiosqlite.Connection = Depends(get_db),
    mm_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> AuthStatusOut:
    cursor = await db.execute("SELECT COUNT(*) AS cnt FROM users")
    row = await cursor.fetchone()
    user_count = row["cnt"] if row else 0
    needs_setup = settings.auth_mode == "local" and user_count == 0
    user = None if needs_setup else await _resolve_session_user(db, mm_session)
    pending_count = 0
    if user and user.is_admin:
        p_cur = await db.execute(
            "SELECT COUNT(*) AS cnt FROM access_requests WHERE status = 'pending'"
        )
        p_row = await p_cur.fetchone()
        pending_count = p_row["cnt"] if p_row else 0
    is_admin = bool(user and user.is_admin)
    return AuthStatusOut(
        auth_mode=settings.auth_mode,
        needs_setup=needs_setup,
        searxng_enabled=settings.searxng_enabled,
        app_name=settings.app_name,
        pending_requests_count=pending_count,
        max_context_tokens=(
            settings.admin_max_context_tokens if is_admin else settings.guest_max_context_tokens
        ),
        max_history_messages=(120 if is_admin else settings.guest_max_history_messages),
        user=user,
    )


@router.post("/setup", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def setup_admin(
    body: SetupRequest,
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
) -> UserOut:
    cursor = await db.execute("SELECT COUNT(*) AS cnt FROM users")
    row = await cursor.fetchone()
    if row and row["cnt"] > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Setup has already been completed",
        )

    user_id = str(uuid.uuid4())
    now = utc_now()
    display = body.display_name.strip() or body.username
    await db.execute(
        """
        INSERT INTO users (
            id, username, display_name, password_hash, is_admin, disabled, created_at
        )
        VALUES (?, ?, ?, ?, 1, 0, ?)
        """,
        (user_id, body.username, display, hash_password(body.password), now),
    )
    await _create_session(db, user_id, response)
    return UserOut(
        id=user_id,
        username=body.username,
        display_name=display,
        is_admin=True,
        disabled=False,
        created_at=now,
    )


@router.post("/login", response_model=UserOut)
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
) -> UserOut:
    ip = _client_ip(request)
    _check_login_rate_limit(ip)

    cursor = await db.execute("SELECT * FROM users WHERE username = ?", (body.username.strip(),))
    row = await cursor.fetchone()
    if not row or not verify_password(body.password, row["password_hash"]):
        _record_login_failure(ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )
    if bool(row["disabled"]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been paused by the administrator",
        )

    _clear_login_failures(ip)
    await _create_session(db, row["id"], response)
    return _row_to_user(row)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
    mm_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> None:
    if mm_session:
        await db.execute(
            "DELETE FROM sessions WHERE token_hash = ?",
            (hash_session_token(mm_session),),
        )
        await db.commit()
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")


@router.get("/me", response_model=UserOut)
async def me(user: UserOut = Depends(get_current_user)) -> UserOut:
    return user


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    body: ChangePasswordRequest,
    user: UserOut = Depends(get_current_user),
    db: aiosqlite.Connection = Depends(get_db),
    mm_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> None:
    cursor = await db.execute("SELECT password_hash FROM users WHERE id = ?", (user.id,))
    row = await cursor.fetchone()
    if not row or not verify_password(body.current_password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    await db.execute(
        "UPDATE users SET password_hash = ? WHERE id = ?",
        (hash_password(body.new_password), user.id),
    )
    # Revoke all other sessions on password change
    if mm_session:
        await db.execute(
            "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
            (user.id, hash_session_token(mm_session)),
        )
    else:
        await db.execute("DELETE FROM sessions WHERE user_id = ?", (user.id,))
    await db.commit()


@router.get("/users", response_model=list[AdminUserOut])
async def list_users(
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[AdminUserOut]:
    from app.chat import get_active_stream_count

    now_iso = datetime.now(UTC).isoformat()
    since_24h = (datetime.now(UTC) - timedelta(hours=24)).isoformat()

    cursor = await db.execute(
        """
        SELECT
            u.*,
            (SELECT COUNT(*) FROM conversations c WHERE c.user_id = u.id) AS conv_cnt,
            (
                SELECT COUNT(*) FROM messages m
                JOIN conversations c ON c.id = m.conversation_id
                WHERE c.user_id = u.id AND m.role = 'user'
            ) AS msg_total,
            (
                SELECT COUNT(*) FROM messages m
                JOIN conversations c ON c.id = m.conversation_id
                WHERE c.user_id = u.id AND m.role = 'user' AND m.created_at >= ?
            ) AS msg_24h,
            (
                SELECT COUNT(*) FROM sessions s
                WHERE s.user_id = u.id AND s.expires_at > ?
            ) AS sess_cnt,
            (
                SELECT MAX(c.updated_at) FROM conversations c WHERE c.user_id = u.id
            ) AS last_active
        FROM users u
        ORDER BY u.created_at ASC
        """,
        (since_24h, now_iso),
    )
    rows = await cursor.fetchall()
    return [
        AdminUserOut(
            **_row_to_user(r).model_dump(),
            conversations_count=r["conv_cnt"] or 0,
            messages_total=r["msg_total"] or 0,
            messages_24h=r["msg_24h"] or 0,
            active_sessions=r["sess_cnt"] or 0,
            active_streams=get_active_stream_count(r["id"]),
            last_active_at=r["last_active"],
        )
        for r in rows
    ]


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def create_user(
    body: CreateUserRequest,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> UserOut:
    user_id = str(uuid.uuid4())
    now = utc_now()
    display = body.display_name.strip() or body.username
    try:
        await db.execute(
            """
            INSERT INTO users (
                id, username, display_name, password_hash, is_admin, disabled, theme, created_at
            )
            VALUES (?, ?, ?, ?, ?, 0, ?, ?)
            """,
            (
                user_id,
                body.username,
                display,
                hash_password(body.password),
                1 if body.is_admin else 0,
                body.theme,
                now,
            ),
        )
        await db.commit()
    except aiosqlite.IntegrityError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username already exists",
        ) from exc
    return UserOut(
        id=user_id,
        username=body.username,
        display_name=display,
        is_admin=body.is_admin,
        disabled=False,
        theme=body.theme,
        created_at=now,
    )


@router.patch("/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: str,
    body: UpdateUserRequest,
    admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> UserOut:
    cursor = await db.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    if body.disabled is True and user_id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot pause your own admin account",
        )

    display_name = body.display_name.strip() if body.display_name else row["display_name"]
    disabled = (1 if body.disabled else 0) if body.disabled is not None else row["disabled"]
    pw_hash = (
        hash_password(body.reset_password)
        if body.reset_password is not None
        else row["password_hash"]
    )
    existing_theme = row["theme"] if "theme" in row.keys() and row["theme"] else "alpine"
    theme = body.theme if body.theme is not None else existing_theme

    await db.execute(
        """
        UPDATE users
        SET display_name = ?, disabled = ?, password_hash = ?, theme = ?
        WHERE id = ?
        """,
        (display_name, disabled, pw_hash, theme, user_id),
    )
    if body.disabled is True or body.reset_password is not None:
        await db.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    await db.commit()

    cursor = await db.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    updated = await cursor.fetchone()
    assert updated is not None
    return _row_to_user(updated)


@router.post("/users/{user_id}/revoke-sessions", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_user_sessions(
    user_id: str,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    cursor = await db.execute("SELECT id FROM users WHERE id = ?", (user_id,))
    if not await cursor.fetchone():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    await db.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    await db.commit()


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: str,
    admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    if user_id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot delete your own account",
        )
    cursor = await db.execute("DELETE FROM users WHERE id = ?", (user_id,))
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")


# --- Self-serve Access Requests (admin approval + optional ntfy ping) ---


def _is_claim_expired(reviewed_at: str | None) -> bool:
    if not reviewed_at:
        return False
    try:
        reviewed = datetime.fromisoformat(reviewed_at)
    except ValueError:
        return True
    return datetime.now(UTC) - reviewed > timedelta(hours=_ACCESS_CLAIM_TTL_HOURS)


@router.post(
    "/access-requests",
    response_model=AccessRequestSubmittedOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_access_request(
    body: AccessRequestCreate,
    request: Request,
    db: aiosqlite.Connection = Depends(get_db),
) -> AccessRequestSubmittedOut:
    if settings.auth_mode != "local":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Access requests are only available when local auth is enabled",
        )

    u_cur = await db.execute("SELECT COUNT(*) AS cnt FROM users")
    u_row = await u_cur.fetchone()
    if not u_row or u_row["cnt"] == 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Initial setup has not been completed yet",
        )

    # Silent honeypot: accept and discard bot submissions without touching DB or ntfy
    if body.website.strip():
        return AccessRequestSubmittedOut(
            id=str(uuid.uuid4()),
            username=body.username.strip(),
            display_name=body.display_name.strip() or body.username.strip(),
            status="pending",
            claim_token=secrets.token_urlsafe(32),
            created_at=utc_now(),
        )

    ip = _client_ip(request)
    _check_access_request_rate_limit(ip)

    p_cur = await db.execute(
        "SELECT COUNT(*) AS cnt FROM access_requests WHERE status = 'pending'"
    )
    p_row = await p_cur.fetchone()
    if p_row and p_row["cnt"] >= _ACCESS_REQ_MAX_PENDING:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Access request queue is full. Please contact the administrator directly.",
        )

    username = body.username.strip()
    display_name = body.display_name.strip() or username
    contact = body.contact.strip()
    who = body.who.strip()
    note = body.note.strip()

    exists_user = await db.execute("SELECT id FROM users WHERE username = ?", (username,))
    if await exists_user.fetchone():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That username is already taken or pending review",
        )
    exists_req = await db.execute(
        "SELECT id FROM access_requests WHERE username = ? AND status = 'pending'",
        (username,),
    )
    if await exists_req.fetchone():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That username is already taken or pending review",
        )

    req_id = str(uuid.uuid4())
    raw_token = secrets.token_urlsafe(32)
    now = utc_now()

    await db.execute(
        """
        INSERT INTO access_requests (
            id, username, display_name, password_hash, contact, who, note,
            claim_token_hash, status, requester_ip, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        """,
        (
            req_id,
            username,
            display_name,
            hash_password(body.password),
            contact,
            who,
            note,
            hash_session_token(raw_token),
            ip,
            now,
        ),
    )
    await db.commit()
    _record_access_request_hit(ip)

    await _send_ntfy_access_request(
        display_name=display_name,
        username=username,
        who=who,
        contact=contact,
        note=note,
    )

    return AccessRequestSubmittedOut(
        id=req_id,
        username=username,
        display_name=display_name,
        status="pending",
        claim_token=raw_token,
        created_at=now,
    )


@router.get("/access-requests/status", response_model=AccessRequestStatusOut)
async def access_request_status(
    token: str = Query(min_length=10, max_length=256),
    db: aiosqlite.Connection = Depends(get_db),
) -> AccessRequestStatusOut:
    cursor = await db.execute(
        """
        SELECT username, display_name, status, reviewed_at
        FROM access_requests
        WHERE claim_token_hash = ?
        """,
        (hash_session_token(token),),
    )
    row = await cursor.fetchone()
    if not row:
        return AccessRequestStatusOut(status="unknown")
    if row["status"] == "approved" and _is_claim_expired(row["reviewed_at"]):
        return AccessRequestStatusOut(status="unknown")
    return AccessRequestStatusOut(
        status=row["status"],
        username=row["username"],
        display_name=row["display_name"],
    )


@router.post("/access-requests/claim", response_model=UserOut)
async def claim_access_request(
    body: AccessRequestClaim,
    response: Response,
    db: aiosqlite.Connection = Depends(get_db),
) -> UserOut:
    token_hash = hash_session_token(body.token)
    cursor = await db.execute(
        """
        SELECT id, status, approved_user_id, reviewed_at
        FROM access_requests
        WHERE claim_token_hash = ?
        """,
        (token_hash,),
    )
    req_row = await cursor.fetchone()
    if (
        not req_row
        or req_row["status"] != "approved"
        or not req_row["approved_user_id"]
        or _is_claim_expired(req_row["reviewed_at"])
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Approval token is invalid or has expired. Please sign in normally.",
        )

    user_cur = await db.execute("SELECT * FROM users WHERE id = ?", (req_row["approved_user_id"],))
    user_row = await user_cur.fetchone()
    if not user_row or bool(user_row["disabled"]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is not active",
        )

    # One-time claim: invalidate token immediately
    await db.execute(
        "UPDATE access_requests SET claim_token_hash = NULL WHERE id = ?",
        (req_row["id"],),
    )
    await _create_session(db, user_row["id"], response)
    return _row_to_user(user_row)


@router.get("/access-requests", response_model=list[AdminAccessRequestOut])
async def list_access_requests(
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[AdminAccessRequestOut]:
    cursor = await db.execute(
        """
        SELECT id, username, display_name, contact, who, note, status, created_at, reviewed_at
        FROM access_requests
        WHERE status = 'pending'
        ORDER BY created_at DESC
        """
    )
    rows = await cursor.fetchall()
    return [
        AdminAccessRequestOut(
            id=r["id"],
            username=r["username"],
            display_name=r["display_name"],
            contact=r["contact"],
            who=r["who"],
            note=r["note"],
            status=r["status"],
            created_at=r["created_at"],
            reviewed_at=r["reviewed_at"],
        )
        for r in rows
    ]


@router.post("/access-requests/{request_id}/approve", response_model=UserOut)
async def approve_access_request(
    request_id: str,
    body: AccessRequestApprove,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> UserOut:
    cursor = await db.execute("SELECT * FROM access_requests WHERE id = ?", (request_id,))
    req_row = await cursor.fetchone()
    if not req_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    if req_row["status"] != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Request has already been reviewed",
        )

    user_id = str(uuid.uuid4())
    now = utc_now()
    try:
        await db.execute(
            """
            INSERT INTO users (
                id, username, display_name, password_hash, is_admin, disabled, theme, created_at
            )
            VALUES (?, ?, ?, ?, 0, 0, ?, ?)
            """,
            (
                user_id,
                req_row["username"],
                req_row["display_name"],
                req_row["password_hash"],
                body.theme,
                now,
            ),
        )
    except aiosqlite.IntegrityError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with that username already exists",
        ) from exc

    await db.execute(
        """
        UPDATE access_requests
        SET status = 'approved', approved_user_id = ?, reviewed_at = ?
        WHERE id = ?
        """,
        (user_id, now, request_id),
    )
    await db.commit()
    return UserOut(
        id=user_id,
        username=req_row["username"],
        display_name=req_row["display_name"],
        is_admin=False,
        disabled=False,
        theme=body.theme,
        created_at=now,
    )


@router.post("/access-requests/{request_id}/decline", status_code=status.HTTP_204_NO_CONTENT)
async def decline_access_request(
    request_id: str,
    _admin: UserOut = Depends(require_admin),
    db: aiosqlite.Connection = Depends(get_db),
) -> None:
    now = utc_now()
    cursor = await db.execute(
        """
        UPDATE access_requests
        SET status = 'declined', reviewed_at = ?
        WHERE id = ? AND status = 'pending'
        """,
        (now, request_id),
    )
    await db.commit()
    if cursor.rowcount == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Pending request not found"
        )
