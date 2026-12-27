import secrets
import time
import uuid
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from typing import Literal

import aiosqlite
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app.config import settings
from app.crypto import hash_password, hash_session_token, verify_password
from app.db import get_db, utc_now

SESSION_COOKIE_NAME = "mm_session"

# Brute-force protection on /api/auth/login: max 10 failed attempts / 5 min per IP
_LOGIN_WINDOW_SEC = 300.0
_LOGIN_MAX_FAILURES = 10
_failed_logins: dict[str, deque[float]] = defaultdict(deque)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def reset_auth_rate_limits() -> None:
    _failed_logins.clear()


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
    user: UserOut | None = None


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
    return AuthStatusOut(
        auth_mode=settings.auth_mode,
        needs_setup=needs_setup,
        searxng_enabled=settings.searxng_enabled,
        app_name=settings.app_name,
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
