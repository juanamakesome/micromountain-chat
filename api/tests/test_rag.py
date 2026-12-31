"""Tests for RAG chunking, Project Knowledge Base, hybrid retrieval, and chat integration."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock, patch

import aiosqlite
import httpx
import pytest
from httpx import AsyncClient

from app.config import settings
from app.rag import (
    chunk_sections,
    extract_document_sections,
    format_chunks_for_prompt,
    retrieve_chunks,
)


def test_markdown_section_extraction_and_chunking() -> None:
    md = (
        "# Alpine Handbook\n\n"
        "Introductory notes about the cabin.\n\n"
        "## Generator Startup\n\n"
        + ("Check oil level before turning the key. " * 60)
        + "\n\n## Solar Inverter\n\n"
        "The inverter switches automatically at 24.5V.\n"
    )
    full_text, sections = extract_document_sections(
        "handbook.md", "text/markdown", md.encode("utf-8"), text_extensions={".md"}
    )
    assert full_text is not None
    assert len(sections) == 3
    assert sections[1][0] == "Generator Startup"
    assert sections[2][0] == "Solar Inverter"

    drafts = chunk_sections(sections, chunk_chars=800, overlap_chars=120)
    assert len(drafts) >= 4
    assert any(d.locator == "Generator Startup" for d in drafts)
    assert any("24.5V" in d.content and d.locator == "Solar Inverter" for d in drafts)


@pytest.mark.asyncio
async def test_small_vs_large_upload_indexing_and_project_knowledge(
    client: AsyncClient,
) -> None:
    # Setup admin user
    r = await client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": "password123"},
    )
    assert r.status_code == 201

    # 1. Small file stays inline (not auto-indexed)
    small_resp = await client.post(
        "/api/files",
        files={"file": ("note.txt", b"Short memo about coffee.", "text/plain")},
    )
    assert small_resp.status_code == 201
    small_att = small_resp.json()
    assert small_att["index_status"] == "none"
    assert small_att["chunk_count"] == 0

    # 2. Large file (> rag_inline_char_limit) auto-indexes even without embed-server (FTS5)
    big_content = (
        "# Operations Manual\n\n"
        + ("Standard boiler inspection checklist line item.\n\n" * 350)
        + "## Emergency Valve\n\n"
        "The secret emergency shutoff code is ALPINE-7742 located behind panel B.\n"
    )
    assert len(big_content) > settings.rag_inline_char_limit
    big_resp = await client.post(
        "/api/files",
        files={"file": ("manual.md", big_content.encode("utf-8"), "text/markdown")},
    )
    assert big_resp.status_code == 201
    big_att = big_resp.json()
    assert big_att["index_status"] == "ready"
    assert big_att["chunk_count"] >= 5
    assert big_att["extracted_chars"] == len(big_content.strip())

    # 3. Project Knowledge upload force-indexes even small files
    proj_resp = await client.post(
        "/api/projects",
        json={"name": "Homelab", "description": "Infra docs", "system_prompt": ""},
    )
    assert proj_resp.status_code == 201
    proj_id = proj_resp.json()["id"]

    kb_resp = await client.post(
        f"/api/projects/{proj_id}/files",
        files={
            "file": (
                "network.md",
                b"# VLANs\n\nIoT devices live on VLAN 40 with gateway 10.40.0.1.\n",
                "text/markdown",
            )
        },
    )
    assert kb_resp.status_code == 201
    kb_att = kb_resp.json()
    assert kb_att["index_status"] == "ready"
    assert kb_att["chunk_count"] >= 1

    # List project files
    list_resp = await client.get(f"/api/projects/{proj_id}/files")
    assert list_resp.status_code == 200
    listed = list_resp.json()
    assert len(listed) == 1
    assert listed[0]["id"] == kb_att["id"]

    # Retrieve via FTS5 fallback (embed_base_url unset in test env)
    async with aiosqlite.connect(settings.db_path) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute("SELECT id FROM users WHERE username = 'admin'")
        user_id = (await cur.fetchone())["id"]

        chunks = await retrieve_chunks(
            db,
            user_id=user_id,
            query="What is the emergency shutoff code?",
            attachment_ids=[big_att["id"], kb_att["id"]],
            top_k=4,
            screen_guardrail=False,
        )
        assert chunks
        assert any("ALPINE-7742" in c.content for c in chunks)
        formatted = format_chunks_for_prompt(chunks)
        assert '<retrieved_context untrusted="true">' in formatted
        assert "manual.md" in formatted

        # Tenant isolation: another user_id gets zero results
        other_chunks = await retrieve_chunks(
            db,
            user_id="nonexistent-user",
            query="ALPINE-7742",
            attachment_ids=[big_att["id"]],
            top_k=4,
            screen_guardrail=False,
        )
        assert other_chunks == []

    # Remove project file
    del_resp = await client.delete(f"/api/projects/{proj_id}/files/{kb_att['id']}")
    assert del_resp.status_code == 204
    list_after = await client.get(f"/api/projects/{proj_id}/files")
    assert list_after.json() == []

    # 4. Global Knowledge Base upload, list, and remove
    gkb_up = await client.post(
        "/api/files/knowledge/global",
        files={
            "file": (
                "global_faq.md",
                b"# FAQ\n\nSupport hours are 9am-5pm CST.\n",
                "text/markdown",
            )
        },
    )
    assert gkb_up.status_code == 201
    gkb_att = gkb_up.json()
    assert gkb_att["index_status"] == "ready"
    gkb_list = await client.get("/api/files/knowledge/global")
    assert len(gkb_list.json()) == 1
    gkb_del = await client.delete(f"/api/files/knowledge/global/{gkb_att['id']}")
    assert gkb_del.status_code == 204
    assert (await client.get("/api/files/knowledge/global")).json() == []


@pytest.mark.asyncio
async def test_hybrid_dense_and_rerank_retrieval(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    await client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": "password123"},
    )
    proj_resp = await client.post("/api/projects", json={"name": "KB", "system_prompt": ""})
    proj_id = proj_resp.json()["id"]

    monkeypatch.setattr(settings, "embed_base_url", "http://fake-embed:8013")
    monkeypatch.setattr(settings, "rerank_base_url", "http://fake-rerank:8023")

    async def fake_embed(texts: list[str]) -> list[list[float]]:
        vecs: list[list[float]] = []
        for t in texts:
            low = t.lower()
            # Simple 3-dim semantic basis: [solar, coffee, networking]
            vecs.append(
                [
                    1.0 if "solar" in low or "battery" in low else 0.05,
                    1.0 if "espresso" in low or "coffee" in low else 0.05,
                    1.0 if "vlan" in low or "firewall" in low else 0.05,
                ]
            )
        return vecs

    async def fake_rerank_post(self: Any, url: str, **kwargs: Any) -> httpx.Response:
        docs = kwargs.get("json", {}).get("documents", [])
        # Score the solar/battery doc highest
        results = [
            {
                "index": i,
                "relevance_score": 4.2 if "LiFePO4" in d else -0.5,
            }
            for i, d in enumerate(docs)
        ]
        return httpx.Response(
            200,
            json={"results": results},
            request=httpx.Request("POST", url),
        )

    doc_text = (
        "# Cabin Power\n\n"
        "The solar array feeds a 48V LiFePO4 battery bank.\n\n"
        "# Espresso Machine\n\n"
        "Grind 18g of medium roast coffee beans.\n\n"
        "# Firewall Rules\n\n"
        "Allow VLAN 10 to reach port 8029.\n"
    )

    with patch("app.rag.embed_texts", new=AsyncMock(side_effect=fake_embed)):
        up = await client.post(
            f"/api/projects/{proj_id}/files",
            files={"file": ("cabin.md", doc_text.encode("utf-8"), "text/markdown")},
        )
        assert up.status_code == 201
        att_id = up.json()["id"]

        with patch.object(httpx.AsyncClient, "post", new=fake_rerank_post):
            async with aiosqlite.connect(settings.db_path) as db:
                db.row_factory = aiosqlite.Row
                cur = await db.execute("SELECT id FROM users WHERE username = 'admin'")
                user_id = (await cur.fetchone())["id"]

                hits = await retrieve_chunks(
                    db,
                    user_id=user_id,
                    query="Tell me about the solar battery setup",
                    attachment_ids=[att_id],
                    top_k=2,
                    screen_guardrail=False,
                )
                assert len(hits) >= 1
                assert "LiFePO4" in hits[0].content
                assert hits[0].score == pytest.approx(4.2)


@pytest.mark.asyncio
async def test_chat_stream_injects_project_knowledge_and_emits_sources(
    client: AsyncClient,
) -> None:
    await client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": "password123"},
    )
    prov = await client.post(
        "/api/providers",
        json={
            "name": "Local",
            "base_url": "http://127.0.0.1:9999/v1",
            "default_model": "test-model",
        },
    )
    assert prov.status_code == 201
    provider_id = prov.json()["id"]

    proj = await client.post("/api/projects", json={"name": "Docs", "system_prompt": ""})
    project_id = proj.json()["id"]

    kb = await client.post(
        f"/api/projects/{project_id}/files",
        files={
            "file": (
                "release_notes.md",
                b"# Version 3.2\n\nThe new telemetry port is 9443 over TLS.\n",
                "text/markdown",
            )
        },
    )
    assert kb.status_code == 201

    captured_payload: dict[str, Any] = {}

    class _FakeStreamResp:
        status_code = 200

        async def __aenter__(self) -> _FakeStreamResp:
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def aiter_lines(self):
            yield 'data: {"choices":[{"delta":{"content":"Telemetry uses port 9443."}}]}'
            yield "data: [DONE]"

    def fake_stream(self: Any, method: str, url: str, **kwargs: Any) -> _FakeStreamResp:
        captured_payload.update(kwargs.get("json", {}))
        return _FakeStreamResp()

    with (
        patch("app.chat.probe_provider_seat", new=AsyncMock()) as mock_probe,
        patch.object(httpx.AsyncClient, "stream", new=fake_stream),
    ):
        mock_probe.return_value = type(
            "Seat",
            (),
            {
                "online": True,
                "active_url": "http://127.0.0.1:9999/v1",
                "context_length": 32768,
                "models": ["test-model"],
                "active_model": "test-model",
            },
        )()

        resp = await client.post(
            "/api/chat/stream",
            json={
                "project_id": project_id,
                "provider_id": provider_id,
                "model": "test-model",
                "content": "What port does telemetry use?",
            },
        )
        assert resp.status_code == 200
        body_text = resp.text

    # Verify retrieved_context was injected into the user message
    user_msgs = [m for m in captured_payload["messages"] if m["role"] == "user"]
    assert user_msgs
    assert '<retrieved_context untrusted="true">' in str(user_msgs[-1]["content"])
    assert "9443" in str(user_msgs[-1]["content"])

    # Verify search_knowledge tool was exposed
    tool_names = [t["function"]["name"] for t in captured_payload.get("tools", [])]
    assert "search_knowledge" in tool_names

    # Verify knowledge source was emitted in SSE
    assert "event: sources" in body_text
    for line in body_text.splitlines():
        if line.startswith("data:") and '"release_notes.md"' in line:
            ev = json.loads(line[5:].strip())
            assert ev["sources"][0]["kind"] == "knowledge"
            assert ev["sources"][0]["title"] == "release_notes.md"
            break
    else:
        pytest.fail("Expected knowledge source SSE event for release_notes.md")
