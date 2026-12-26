from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest
import pytest_asyncio

from app import auth, chat, config, crypto, providers
from app.db import init_db
from app.main import app


@pytest_asyncio.fixture
async def client(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[httpx.AsyncClient]:
    db_path = tmp_path / "test.db"
    uploads_dir = tmp_path / "uploads"
    monkeypatch.setattr(config.settings, "database_path", str(db_path))
    monkeypatch.setattr(config.settings, "uploads_dir", str(uploads_dir))
    monkeypatch.setattr(config.settings, "auth_mode", "local")
    monkeypatch.setattr(config.settings, "secret_key", "test-secret-key-for-pytest-only")
    monkeypatch.setattr(config.settings, "cookie_secure", False)
    monkeypatch.setattr(config.settings, "searxng_base_url", "")
    monkeypatch.setattr(config.settings, "allow_private_provider_ips", True)
    monkeypatch.setattr(config.settings, "default_provider_url", "")
    monkeypatch.setattr(crypto, "_cached_secret", None)
    providers.invalidate_seat_cache()
    chat.reset_guardrails()
    auth.reset_auth_rate_limits()

    await init_db()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


@pytest_asyncio.fixture
async def authed_client(client: httpx.AsyncClient) -> httpx.AsyncClient:
    resp = await client.post(
        "/api/auth/setup",
        json={
            "username": "alice",
            "display_name": "Alice",
            "password": "super-secret-password",
        },
    )
    assert resp.status_code == 201
    return client
