import httpx
import pytest

from app import config, providers


@pytest.mark.asyncio
async def test_health(client: httpx.AsyncClient) -> None:
    resp = await client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_auth_setup_login_logout_and_family_users(client: httpx.AsyncClient) -> None:
    status_resp = await client.get("/api/auth/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["needs_setup"] is True
    assert status_resp.json()["user"] is None

    assert (await client.get("/api/providers?probe=false")).status_code == 401

    setup_resp = await client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": "password123"},
    )
    assert setup_resp.status_code == 201
    assert setup_resp.json()["is_admin"] is True

    dup = await client.post(
        "/api/auth/setup",
        json={"username": "evil", "password": "password123"},
    )
    assert dup.status_code == 409

    fam_resp = await client.post(
        "/api/auth/users",
        json={"username": "alex", "display_name": "Alex", "password": "familypassword"},
    )
    assert fam_resp.status_code == 201
    alex_id = fam_resp.json()["id"]

    assert (await client.post("/api/auth/logout")).status_code == 204
    assert (await client.get("/api/auth/me")).status_code == 401

    bad = await client.post("/api/auth/login", json={"username": "alex", "password": "wrong"})
    assert bad.status_code == 401

    ok = await client.post(
        "/api/auth/login", json={"username": "alex", "password": "familypassword"}
    )
    assert ok.status_code == 200
    assert (await client.get("/api/auth/users")).status_code == 403

    pw = await client.post(
        "/api/auth/password",
        json={"current_password": "familypassword", "new_password": "newfamilypassword"},
    )
    assert pw.status_code == 204

    await client.post("/api/auth/login", json={"username": "admin", "password": "password123"})
    assert (await client.delete(f"/api/auth/users/{alex_id}")).status_code == 204


@pytest.mark.asyncio
async def test_auth_mode_none_auto_provisions_local_user(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(config.settings, "auth_mode", "none")
    resp = await client.get("/api/auth/status")
    assert resp.status_code == 200
    data = resp.json()
    assert data["needs_setup"] is False
    assert data["user"]["username"] == "local"
    assert (await client.get("/api/providers?probe=false")).status_code == 200


@pytest.mark.asyncio
async def test_shared_providers_visibility_and_seat_failover(
    authed_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # SSRF metadata endpoint blocked
    bad_prov = await authed_client.post(
        "/api/providers",
        json={"name": "Bad", "base_url": "http://169.254.169.254/latest"},
    )
    assert bad_prov.status_code == 400

    # Admin creates a shared provider with fallback seat + an admin-only provider
    shared = (
        await authed_client.post(
            "/api/providers",
            json={
                "name": "Local AI",
                "base_url": "http://127.0.0.1:8029/v1/",
                "fallback_urls": ["http://127.0.0.1:8028/v1"],
                "admin_only": False,
            },
        )
    ).json()
    assert shared["base_url"] == "http://127.0.0.1:8029/v1"
    assert shared["fallback_urls"] == ["http://127.0.0.1:8028/v1"]

    admin_only = await authed_client.post(
        "/api/providers",
        json={
            "name": "Lab Experimental",
            "base_url": "http://127.0.0.1:8030/v1",
            "admin_only": True,
        },
    )
    assert admin_only.status_code == 201

    # Mock seat failover: primary (:8029) fails, fallback (:8028) succeeds with metadata
    class _FakeProbeResp:
        def __init__(self, status_code: int, body: dict) -> None:
            self.status_code = status_code
            self._body = body

        def raise_for_status(self) -> None:
            if self.status_code >= 400:
                raise httpx.HTTPStatusError("err", request=None, response=self)  # type: ignore[arg-type]

        def json(self) -> dict:
            return self._body

    class _FakeProbeClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self) -> "_FakeProbeClient":
            return self

        async def __aexit__(self, *args) -> None:
            return None

        async def get(self, url: str, headers: dict) -> _FakeProbeResp:
            if ":8029/" in url:
                raise httpx.ConnectError("connection refused")
            return _FakeProbeResp(
                200,
                {
                    "data": [
                        {
                            "id": "fallback-seat",
                            "context_length": 262144,
                            "modalities": {"vision": True},
                        }
                    ]
                },
            )

    monkeypatch.setattr(providers.httpx, "AsyncClient", _FakeProbeClient)

    test_res = (await authed_client.post(f"/api/providers/{shared['id']}/test")).json()
    assert test_res["ok"] is True
    assert test_res["active_url"] == "http://127.0.0.1:8028/v1"
    assert test_res["active_model"] == "fallback-seat"
    assert test_res["context_length"] == 262144
    assert test_res["vision"] is True

    # Create a non-admin guest user and sign in as them
    await authed_client.post(
        "/api/auth/users",
        json={"username": "guest", "display_name": "Guest", "password": "guestpassword"},
    )
    await authed_client.post(
        "/api/auth/login", json={"username": "guest", "password": "guestpassword"}
    )

    # Guest only sees shared provider, with internal URLs stripped
    guest_provs = (await authed_client.get("/api/providers")).json()
    assert len(guest_provs) == 1
    assert guest_provs[0]["name"] == "Local AI"
    assert guest_provs[0]["base_url"] is None
    assert guest_provs[0]["fallback_urls"] == []
    assert guest_provs[0]["status"]["online"] is True
    assert guest_provs[0]["status"]["active_model"] == "fallback-seat"

    # Guest cannot create, edit, delete, or test providers
    assert (
        await authed_client.post(
            "/api/providers",
            json={"name": "Hack", "base_url": "http://127.0.0.1:9999/v1"},
        )
    ).status_code == 403
    assert (await authed_client.delete(f"/api/providers/{shared['id']}")).status_code == 403


@pytest.mark.asyncio
async def test_projects_memories_files_and_conversations(authed_client: httpx.AsyncClient) -> None:
    prov = (
        await authed_client.post(
            "/api/providers",
            json={
                "name": "Local Ollama",
                "base_url": "http://127.0.0.1:11434/v1/",
                "api_key": "sk-secret-value",
                "default_model": "llama3.2:latest",
            },
        )
    ).json()
    assert prov["has_api_key"] is True
    assert "api_key" not in prov

    proj_resp = await authed_client.post(
        "/api/projects",
        json={
            "name": "Homelab",
            "system_prompt": "Be concise and practical.",
            "default_provider_id": prov["id"],
            "default_model": "llama3.2:latest",
        },
    )
    assert proj_resp.status_code == 201
    proj_id = proj_resp.json()["id"]

    m1 = await authed_client.post("/api/memories", json={"content": "User runs Proxmox & Docker"})
    m2 = await authed_client.post(
        "/api/memories", json={"content": "Main host is lab-01", "project_id": proj_id}
    )
    assert m1.status_code == 201 and m2.status_code == 201
    listed = await authed_client.get(f"/api/memories?project_id={proj_id}")
    assert len(listed.json()) == 2

    up = await authed_client.post(
        "/api/files",
        files={"file": ("notes.txt", b"hello homelab", "text/plain")},
    )
    assert up.status_code == 201
    file_id = up.json()["id"]
    assert up.json()["has_text"] is True

    dl = await authed_client.get(f"/api/files/{file_id}")
    assert dl.status_code == 200
    assert dl.content == b"hello homelab"
    assert dl.headers["x-content-type-options"] == "nosniff"

    assert (await authed_client.delete(f"/api/files/{file_id}")).status_code == 204
    assert (await authed_client.get(f"/api/files/{file_id}")).status_code == 404

    conv_resp = await authed_client.post("/api/conversations", json={"project_id": proj_id})
    assert conv_resp.status_code == 201
    conv = conv_resp.json()
    assert conv["provider_id"] == prov["id"]
    assert conv["model"] == "llama3.2:latest"
    assert conv["color"] is None

    colored = await authed_client.patch(
        f"/api/conversations/{conv['id']}", json={"color": "lavender"}
    )
    assert colored.status_code == 200
    assert colored.json()["color"] == "lavender"

    cleared = await authed_client.patch(
        f"/api/conversations/{conv['id']}", json={"clear_color": True}
    )
    assert cleared.status_code == 200
    assert cleared.json()["color"] is None


@pytest.mark.asyncio
async def test_security_headers_origin_guard_login_lockout_and_account_controls(
    authed_client: httpx.AsyncClient,
) -> None:
    # Security headers present on responses
    h = await authed_client.get("/health")
    assert h.headers["x-frame-options"] == "DENY"
    assert h.headers["x-content-type-options"] == "nosniff"
    assert h.headers["referrer-policy"] == "no-referrer"

    # Cross-site Origin blocked on state-changing requests
    csrf = await authed_client.post(
        "/api/memories",
        json={"content": "evil"},
        headers={"Origin": "https://evil.example.com"},
    )
    assert csrf.status_code == 403

    # Create a household user and check monitoring stats + pause/resume/reset
    created = (
        await authed_client.post(
            "/api/auth/users",
            json={"username": "sam", "display_name": "Sam", "password": "sampassword1"},
        )
    ).json()
    sam_id = created["id"]

    users = (await authed_client.get("/api/auth/users")).json()
    sam_row = next(u for u in users if u["id"] == sam_id)
    assert sam_row["conversations_count"] == 0
    assert sam_row["messages_24h"] == 0
    assert sam_row["disabled"] is False

    # Pause Sam's account -> login blocked with 403
    paused = await authed_client.patch(f"/api/auth/users/{sam_id}", json={"disabled": True})
    assert paused.status_code == 200 and paused.json()["disabled"] is True

    await authed_client.post("/api/auth/logout")
    blocked = await authed_client.post(
        "/api/auth/login", json={"username": "sam", "password": "sampassword1"}
    )
    assert blocked.status_code == 403

    # Re-enable + reset password as admin
    await authed_client.post(
        "/api/auth/login", json={"username": "alice", "password": "super-secret-password"}
    )
    reset = await authed_client.patch(
        f"/api/auth/users/{sam_id}",
        json={"disabled": False, "reset_password": "new-sam-password"},
    )
    assert reset.status_code == 200 and reset.json()["disabled"] is False
    assert (
        await authed_client.post(f"/api/auth/users/{sam_id}/revoke-sessions")
    ).status_code == 204

    # Brute-force login lockout after 10 failures from one IP
    await authed_client.post("/api/auth/logout")
    for _ in range(10):
        r = await authed_client.post(
            "/api/auth/login",
            json={"username": "sam", "password": "wrong-password"},
            headers={"X-Forwarded-For": "203.0.113.55"},
        )
        assert r.status_code == 401
    locked = await authed_client.post(
        "/api/auth/login",
        json={"username": "sam", "password": "new-sam-password"},
        headers={"X-Forwarded-For": "203.0.113.55"},
    )
    assert locked.status_code == 429


@pytest.mark.asyncio
async def test_user_theme_assignment_and_validation(
    authed_client: httpx.AsyncClient,
) -> None:
    me = (await authed_client.get("/api/auth/me")).json()
    assert me["theme"] == "alpine"

    created = await authed_client.post(
        "/api/auth/users",
        json={
            "username": "jenn",
            "display_name": "Rosey",
            "password": "jennpassword1",
            "theme": "rosey",
        },
    )
    assert created.status_code == 201
    jenn = created.json()
    assert jenn["theme"] == "rosey"

    # Toggle back and forth via admin PATCH
    to_alpine = await authed_client.patch(
        f"/api/auth/users/{jenn['id']}", json={"theme": "alpine"}
    )
    assert to_alpine.status_code == 200
    assert to_alpine.json()["theme"] == "alpine"

    to_rosey = await authed_client.patch(
        f"/api/auth/users/{jenn['id']}", json={"theme": "rosey"}
    )
    assert to_rosey.status_code == 200
    assert to_rosey.json()["theme"] == "rosey"

    # Reject unknown themes
    bad = await authed_client.patch(
        f"/api/auth/users/{jenn['id']}", json={"theme": "neon-cyber"}
    )
    assert bad.status_code == 422

    # Logging in as Jenn exposes her theme in /api/auth/status
    await authed_client.post(
        "/api/auth/login", json={"username": "jenn", "password": "jennpassword1"}
    )
    status_resp = await authed_client.get("/api/auth/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["user"]["theme"] == "rosey"
