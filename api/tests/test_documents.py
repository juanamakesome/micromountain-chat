import io
import json
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from docx import Document as DocxDocument
from openpyxl import Workbook

from app import chat, providers
from app.doc_stream import DocUpdateStreamParser, clean_doc_update_content


def _make_sample_docx() -> bytes:
    doc = DocxDocument()
    doc.add_heading("Weekly Team Memo", level=1)
    p = doc.add_paragraph("Please review the ")
    r = p.add_run("Q4 targets")
    r.bold = True
    p.add_run(" before Friday.")
    doc.add_paragraph("Finalize schedule", style="List Bullet")
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Owner"
    table.cell(0, 1).text = "Status"
    table.cell(1, 0).text = "Jenn"
    table.cell(1, 1).text = "Done"
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _make_sample_xlsx() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Budget"
    ws.append(["Item", "Qty", "Cost"])
    ws.append(["Notebooks", 10, 4.5])
    ws.append(["Pens, Blue", 25, 1.25])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _parse_sse(raw: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    event_name = "message"
    for block in raw.strip().split("\n\n"):
        if not block.strip():
            continue
        data_line = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line[6:].strip()
            elif line.startswith("data:"):
                data_line = line[5:].strip()
        if data_line:
            events.append((event_name, json.loads(data_line)))
    return events


def test_doc_update_stream_parser_chunk_boundaries() -> None:
    sample = (
        "Sure, I polished your memo.\n"
        '<document_update title="Polished Memo">\n'
        "# Hello\n\nUpdated body.\n"
        "</document_update>\n"
        "Let me know if you want changes!"
    )

    # Feed 2 characters at a time to stress tag-boundary splitting
    parser = DocUpdateStreamParser()
    events = []
    for i in range(0, len(sample), 2):
        events.extend(parser.feed(sample[i : i + 2]))
    events.extend(parser.finish())

    chat_text = "".join(val for kind, val in events if kind == "chat").strip()
    doc_titles = [val for kind, val in events if kind == "doc_start"]
    doc_body = "".join(val for kind, val in events if kind == "doc_delta")
    ends = [kind for kind, _ in events if kind == "doc_end"]

    assert "Sure, I polished your memo." in chat_text
    assert "Let me know if you want changes!" in chat_text
    assert "<document_update" not in chat_text
    assert doc_titles == ["Polished Memo"]
    assert doc_body == "# Hello\n\nUpdated body.\n"
    assert len(ends) == 1


def test_doc_update_parser_unclosed_and_csv_fence_cleanup() -> None:
    parser = DocUpdateStreamParser()
    events = parser.feed('<document_update title="Sales">\n```csv\nA,B\n1,2\n```')
    events.extend(parser.finish())

    body = "".join(val for kind, val in events if kind == "doc_delta")
    assert any(kind == "doc_end" for kind, _ in events)
    assert clean_doc_update_content(body, "sheet") == "A,B\n1,2"


@pytest.mark.asyncio
async def test_documents_crud_versions_restore_and_user_isolation(
    authed_client: httpx.AsyncClient,
) -> None:
    # Create document
    created = await authed_client.post(
        "/api/documents",
        json={
            "title": "Project Plan",
            "kind": "doc",
            "content": "# Project Plan\n\nFirst draft.",
        },
    )
    assert created.status_code == 201
    doc = created.json()
    doc_id = doc["id"]
    assert doc["version"] == 1

    # Manual snapshot increments version
    v2 = await authed_client.patch(
        f"/api/documents/{doc_id}",
        json={
            "content": "# Project Plan\n\nSecond draft with **details**.",
            "save_version": True,
            "summary": "Added details",
        },
    )
    assert v2.status_code == 200
    assert v2.json()["version"] == 2

    # List versions
    versions = (await authed_client.get(f"/api/documents/{doc_id}/versions")).json()
    assert len(versions) == 2
    assert versions[0]["version"] == 2
    assert versions[1]["version"] == 1

    # Restore v1 -> creates v3 with v1 content
    restored = await authed_client.post(
        f"/api/documents/{doc_id}/versions/{versions[1]['id']}/restore"
    )
    assert restored.status_code == 200
    assert restored.json()["version"] == 3
    assert restored.json()["content"] == "# Project Plan\n\nFirst draft."

    # Another user cannot read or delete admin's document
    await authed_client.post(
        "/api/auth/users",
        json={
            "username": "jenn",
            "display_name": "Jenn",
            "password": "jennpassword1",
            "theme": "rosey",
        },
    )
    await authed_client.post(
        "/api/auth/login", json={"username": "jenn", "password": "jennpassword1"}
    )
    assert (await authed_client.get(f"/api/documents/{doc_id}")).status_code == 404
    assert (await authed_client.delete(f"/api/documents/{doc_id}")).status_code == 404
    assert (await authed_client.get("/api/documents")).json() == []


@pytest.mark.asyncio
async def test_office_import_attachment_extraction_and_multi_format_export(
    authed_client: httpx.AsyncClient,
) -> None:
    docx_bytes = _make_sample_docx()
    xlsx_bytes = _make_sample_xlsx()

    # 1. Uploading .docx and .xlsx to /api/files extracts text automatically
    up_doc = await authed_client.post(
        "/api/files",
        files={
            "file": (
                "memo.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert up_doc.status_code == 201
    assert up_doc.json()["has_text"] is True

    up_xls = await authed_client.post(
        "/api/files",
        files={
            "file": (
                "budget.xlsx",
                xlsx_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert up_xls.status_code == 201
    assert up_xls.json()["has_text"] is True

    # 2. Convert uploaded .docx attachment straight into an editable document
    from_att = await authed_client.post(f"/api/documents/from-attachment/{up_doc.json()['id']}")
    assert from_att.status_code == 201
    memo_doc = from_att.json()
    assert memo_doc["kind"] == "doc"
    assert "Weekly Team Memo" in memo_doc["content"]
    assert "**Q4 targets**" in memo_doc["content"]
    assert "Jenn" in memo_doc["content"]

    # 3. Direct import of .xlsx creates a spreadsheet document
    imp_sheet = await authed_client.post(
        "/api/documents/import",
        files={
            "file": (
                "budget.xlsx",
                xlsx_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert imp_sheet.status_code == 201
    sheet_doc = imp_sheet.json()
    assert sheet_doc["kind"] == "sheet"
    assert "Item,Qty,Cost" in sheet_doc["content"]
    assert '"Pens, Blue",25,1.25' in sheet_doc["content"]

    # 4. Export document to .docx, .pdf, .md, .txt
    for fmt, prefix in [
        ("docx", b"PK"),
        ("pdf", b"%PDF"),
        ("md", b"#"),
        ("txt", b""),
    ]:
        exp = await authed_client.get(f"/api/documents/{memo_doc['id']}/export?format={fmt}")
        assert exp.status_code == 200
        assert len(exp.content) > 10
        if prefix:
            assert exp.content.startswith(prefix)

    # 5. Export spreadsheet to .xlsx, .csv, .pdf, .docx
    for fmt, prefix in [
        ("xlsx", b"PK"),
        ("csv", b"Item,Qty,Cost"),
        ("pdf", b"%PDF"),
        ("docx", b"PK"),
    ]:
        exp = await authed_client.get(f"/api/documents/{sheet_doc['id']}/export?format={fmt}")
        assert exp.status_code == 200
        assert len(exp.content) > 10
        if prefix:
            assert exp.content.startswith(prefix)


@pytest.mark.asyncio
async def test_live_ai_document_coediting_stream(
    authed_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    class _FakeDocEditClient:
        captured_payload: dict[str, Any] = {}

        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_FakeDocEditClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        def stream(
            self, method: str, url: str, headers: dict[str, str], **kwargs: Any
        ) -> Any:
            _FakeDocEditClient.captured_payload = kwargs.get("json", {})

            class _Resp:
                status_code = 200

                async def __aenter__(self) -> "_Resp":
                    return self

                async def __aexit__(self, *args: Any) -> None:
                    return None

                async def aiter_lines(self) -> AsyncIterator[str]:
                    tokens = [
                        "I tightened the intro and fixed the wording.\n",
                        '<document_update title="Updated Report">\n',
                        "# Updated Report\n\n",
                        "Crisp new body copy.\n",
                        "</document_update>",
                    ]
                    for t in tokens:
                        yield f"data: {json.dumps({'choices': [{'delta': {'content': t}}]})}"
                    yield "data: [DONE]"

            return _Resp()

    async def fake_probe(row: Any, *, force_refresh: bool = False) -> providers.LiveSeatInfo:
        return providers.LiveSeatInfo(
            online=True,
            active_url="http://localhost:8029/v1",
            models=["glimmer15"],
            active_model="glimmer15",
            latency_ms=5,
        )

    monkeypatch.setattr(chat.httpx, "AsyncClient", _FakeDocEditClient)
    monkeypatch.setattr(chat, "probe_provider_seat", fake_probe)
    monkeypatch.setattr(providers, "probe_provider_seat", fake_probe)

    await authed_client.post(
        "/api/providers",
        json={"name": "Tina", "base_url": "http://localhost:8029/v1"},
    )

    doc = (
        await authed_client.post(
            "/api/documents",
            json={"title": "Draft Report", "kind": "doc", "content": "Old rough draft."},
        )
    ).json()

    resp = await authed_client.post(
        "/api/chat/stream",
        json={
            "content": "Tighten the intro please",
            "document_id": doc["id"],
            "document_selection": "Old rough draft.",
        },
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    event_types = [e[0] for e in events]
    assert "doc_start" in event_types
    assert "doc_delta" in event_types
    assert "doc_done" in event_types

    # System prompt received active document + selected excerpt
    sys_msg = _FakeDocEditClient.captured_payload["messages"][0]["content"]
    assert "<active_document" in sys_msg
    assert "Old rough draft." in sys_msg
    assert "<selected_excerpt>" in sys_msg

    # Document in DB was updated to v2 with a saved assistant version
    updated = (await authed_client.get(f"/api/documents/{doc['id']}")).json()
    assert updated["title"] == "Updated Report"
    assert updated["version"] == 2
    assert updated["content"] == "# Updated Report\n\nCrisp new body copy."

    versions = (await authed_client.get(f"/api/documents/{doc['id']}/versions")).json()
    assert len(versions) == 2
    assert versions[0]["author"] == "assistant"
    assert versions[0]["version"] == 2

    # Chat message stays clean without the raw <document_update> XML body
    conv_id = events[0][1]["conversation_id"]
    detail = (await authed_client.get(f"/api/conversations/{conv_id}")).json()
    asst_text = detail["messages"][1]["content"]
    assert "I tightened the intro" in asst_text
    assert "<document_update" not in asst_text


@pytest.mark.asyncio
async def test_native_tool_call_creates_and_updates_doc_and_hides_guest_thinking(
    authed_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    class _FakeToolCallClient:
        captured_payload: dict[str, Any] = {}

        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_FakeToolCallClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        def stream(
            self, method: str, url: str, headers: dict[str, str], **kwargs: Any
        ) -> Any:
            _FakeToolCallClient.captured_payload = kwargs.get("json", {})

            class _Resp:
                status_code = 200

                async def __aenter__(self) -> "_Resp":
                    return self

                async def __aexit__(self, *args: Any) -> None:
                    return None

                async def aiter_lines(self) -> AsyncIterator[str]:
                    yield (
                        "data: "
                        + json.dumps(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "reasoning_content": (
                                                "Secret admin system prompt text here"
                                            )
                                        }
                                    }
                                ]
                            }
                        )
                    )
                    yield (
                        "data: "
                        + json.dumps(
                            {"choices": [{"delta": {"content": "Put your checklist in Canvas."}}]}
                        )
                    )
                    args_str = json.dumps(
                        {
                            "title": "Opening Checklist",
                            "kind": "doc",
                            "content": "# Opening Checklist\n\n- Unlock doors\n- Turn on lights",
                        }
                    )
                    yield (
                        "data: "
                        + json.dumps(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": 0,
                                                    "id": "call_1",
                                                    "type": "function",
                                                    "function": {
                                                        "name": "save_document",
                                                        "arguments": args_str,
                                                    },
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        )
                    )
                    yield "data: [DONE]"

            return _Resp()

    async def fake_probe(row: Any, *, force_refresh: bool = False) -> providers.LiveSeatInfo:
        return providers.LiveSeatInfo(
            online=True,
            active_url="http://localhost:8029/v1",
            models=["glimmer15"],
            active_model="glimmer15",
            latency_ms=5,
        )

    monkeypatch.setattr(chat.httpx, "AsyncClient", _FakeToolCallClient)
    monkeypatch.setattr(chat, "probe_provider_seat", fake_probe)
    monkeypatch.setattr(providers, "probe_provider_seat", fake_probe)

    await authed_client.post(
        "/api/providers",
        json={
            "name": "Tina",
            "base_url": "http://localhost:8029/v1",
            "system_prompt": "TOP SECRET PROMPT",
        },
    )
    await authed_client.post(
        "/api/auth/users",
        json={"username": "jenn", "display_name": "Jenn", "password": "jennpassword1"},
    )
    await authed_client.post(
        "/api/auth/login", json={"username": "jenn", "password": "jennpassword1"}
    )

    # Guest asks to create a doc with NO canvas open -> tool call creates doc & hides thinking
    resp = await authed_client.post(
        "/api/chat/stream",
        json={"content": "Make me an opening checklist in canvas"},
    )
    assert resp.status_code == 200
    assert "tools" in _FakeToolCallClient.captured_payload

    events = _parse_sse(resp.text)
    event_types = [e[0] for e in events]
    assert "thinking" not in event_types
    assert "thinking_status" in event_types
    assert "doc_start" in event_types
    assert "doc_done" in event_types
    assert "Secret admin system prompt" not in resp.text

    doc_done = [e[1] for e in events if e[0] == "doc_done"][0]
    assert doc_done["created"] is True
    assert doc_done["title"] == "Opening Checklist"
    assert doc_done["version"] == 1

    # Conversation detail & export also hide raw thinking from guest
    conv_id = events[0][1]["conversation_id"]
    detail = (await authed_client.get(f"/api/conversations/{conv_id}")).json()
    assert detail["messages"][1]["thinking"] is None
    exp = await authed_client.get(f"/api/conversations/{conv_id}/export")
    assert "Secret admin system prompt" not in exp.text

    # Subsequent turn with active document_id & document_isolated=True omits prior chat history
    resp2 = await authed_client.post(
        "/api/chat/stream",
        json={
            "conversation_id": conv_id,
            "content": "Update the checklist",
            "document_id": doc_done["document_id"],
            "document_isolated": True,
        },
    )
    assert resp2.status_code == 200
    events2 = _parse_sse(resp2.text)
    doc_done2 = [e[1] for e in events2 if e[0] == "doc_done"][0]
    assert doc_done2["created"] is False
    assert doc_done2["version"] == 2
    sent_msgs = _FakeToolCallClient.captured_payload["messages"]
    assert all("Make me an opening checklist" not in str(m.get("content", "")) for m in sent_msgs)


def _make_sample_png() -> bytes:
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (120, 120), (250, 250, 250))
    draw = ImageDraw.Draw(img)
    draw.rectangle([30, 30, 90, 90], fill=(35, 140, 85))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.asyncio
async def test_image_embedding_in_docx_pdf_and_remove_bg(
    authed_client: httpx.AsyncClient,
) -> None:
    import zipfile

    from PIL import Image

    png_bytes = _make_sample_png()
    up = await authed_client.post(
        "/api/files",
        files={"file": ("jar.png", png_bytes, "image/png")},
    )
    assert up.status_code == 201
    orig = up.json()

    # Built-in cutout strips the solid white border into transparent PNG
    cut = await authed_client.post(f"/api/media/remove-bg/{orig['id']}")
    assert cut.status_code == 200
    cut_att = cut.json()
    assert cut_att["filename"].endswith("-cutout.png")
    cut_dl = await authed_client.get(f"/api/files/{cut_att['id']}")
    assert cut_dl.status_code == 200
    cut_img = Image.open(io.BytesIO(cut_dl.content)).convert("RGBA")
    assert cut_img.getpixel((0, 0))[3] == 0  # transparent corner
    assert cut_img.getpixel((60, 60))[3] == 255  # opaque center product

    # Markdown document embedding that cutout exports real images into DOCX & PDF
    doc = (
        await authed_client.post(
            "/api/documents",
            json={
                "title": "Product Sheet",
                "kind": "doc",
                "content": (
                    f"# Product Sheet\n\n![Jar Cutout](/api/files/{cut_att['id']})\n\nFresh batch."
                ),
            },
        )
    ).json()

    docx_resp = await authed_client.get(f"/api/documents/{doc['id']}/export?format=docx")
    assert docx_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(docx_resp.content)) as zf:
        media_files = [n for n in zf.namelist() if n.startswith("word/media/")]
        assert len(media_files) >= 1

    pdf_resp = await authed_client.get(f"/api/documents/{doc['id']}/export?format=pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.content.startswith(b"%PDF")

    # Re-importing the exported DOCX preserves the embedded image link
    reimp = await authed_client.post(
        "/api/documents/import",
        files={
            "file": (
                "Product Sheet.docx",
                docx_resp.content,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert reimp.status_code == 201
    assert "![Embedded image](/api/files/" in reimp.json()["content"]


@pytest.mark.asyncio
async def test_multi_turn_web_search_and_save_design_and_image_engine(
    authed_client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import base64

    from app import config, media, search

    monkeypatch.setattr(config.settings, "searxng_base_url", "http://searxng:8080")

    async def fake_search(query: str, limit: int = 5) -> list[search.SearchSource]:
        return [
            search.SearchSource(
                title="420 Promo Ideas",
                url="https://example.com/promo",
                snippet="Bold forest green & gold works great.",
            )
        ]

    monkeypatch.setattr(chat, "search_searxng", fake_search)

    call_count = 0

    class _FakeMultiTurnClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_FakeMultiTurnClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        def stream(
            self, method: str, url: str, headers: dict[str, str], **kwargs: Any
        ) -> Any:
            nonlocal call_count
            call_count += 1
            current = call_count

            class _Resp:
                status_code = 200

                async def __aenter__(self) -> "_Resp":
                    return self

                async def __aexit__(self, *args: Any) -> None:
                    return None

                async def aiter_lines(self) -> AsyncIterator[str]:
                    if current == 1:
                        args_str = json.dumps({"query": "cannabis promo colors"})
                        yield "data: " + json.dumps(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": 0,
                                                    "id": "tc_search",
                                                    "type": "function",
                                                    "function": {
                                                        "name": "web_search",
                                                        "arguments": args_str,
                                                    },
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        )
                    else:
                        design_args = json.dumps(
                            {
                                "title": "Weekend Drop Promo",
                                "preset": "ig-square",
                                "background": {"color": "#0e2219", "gradient_to": "#1c3d2d"},
                                "layers": [
                                    {
                                        "type": "text",
                                        "x": 10,
                                        "y": 25,
                                        "w": 80,
                                        "h": 20,
                                        "text": "WEEKEND DROP",
                                    }
                                ],
                            }
                        )
                        yield "data: " + json.dumps(
                            {"choices": [{"delta": {"content": "Designed your promo card!"}}]}
                        )
                        yield "data: " + json.dumps(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": 0,
                                                    "id": "tc_design",
                                                    "type": "function",
                                                    "function": {
                                                        "name": "save_design",
                                                        "arguments": design_args,
                                                    },
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        )
                    yield "data: [DONE]"

            return _Resp()

    async def fake_probe(row: Any, *, force_refresh: bool = False) -> providers.LiveSeatInfo:
        return providers.LiveSeatInfo(
            online=True,
            active_url="http://localhost:8029/v1",
            models=["glimmer15"],
            active_model="glimmer15",
            latency_ms=5,
        )

    monkeypatch.setattr(chat.httpx, "AsyncClient", _FakeMultiTurnClient)
    monkeypatch.setattr(chat, "probe_provider_seat", fake_probe)
    monkeypatch.setattr(providers, "probe_provider_seat", fake_probe)

    await authed_client.post(
        "/api/providers",
        json={"name": "Tina", "base_url": "http://localhost:8029/v1"},
    )

    resp = await authed_client.post(
        "/api/chat/stream",
        json={"content": "Research promo trends and design a square drop card"},
    )
    assert resp.status_code == 200
    events = _parse_sse(resp.text)
    etypes = [e[0] for e in events]
    assert "tool_status" in etypes
    assert "sources" in etypes
    assert "doc_done" in etypes

    doc_done = [e[1] for e in events if e[0] == "doc_done"][0]
    assert doc_done["kind"] == "design"
    assert doc_done["created"] is True
    scene = json.loads(doc_done["content"])
    assert scene["preset"] == "ig-square"
    assert scene["layers"][0]["text"] == "WEEKEND DROP"

    # Configure Image Generation engine & test /api/media/generate-image
    cfg_resp = await authed_client.patch(
        "/api/media/image-engine",
        json={"base_url": "http://localhost:8030/v1", "model": "sdxl-lightning"},
    )
    assert cfg_resp.status_code == 200
    assert cfg_resp.json()["image_gen_enabled"] is True

    sample_b64 = base64.b64encode(_make_sample_png()).decode("ascii")

    class _FakeImgClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_FakeImgClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def post(self, url: str, headers: dict[str, str], json: dict[str, Any]) -> Any:
            class _R:
                status_code = 200
                text = ""

                def json(self) -> dict[str, Any]:
                    return {"data": [{"b64_json": sample_b64}]}

            return _R()

    monkeypatch.setattr(media.httpx, "AsyncClient", _FakeImgClient)
    gen = await authed_client.post(
        "/api/media/generate-image",
        json={"prompt": "emerald velvet botanical backdrop", "size": "1024x1024"},
    )
    assert gen.status_code == 200
    assert gen.json()["is_image"] is True


def test_zip_decompression_bomb_guard() -> None:
    import zipfile

    from app.doc_convert import validate_zip_uncompressed_size

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("big.txt", b"A" * 10_000)
    raw = buf.getvalue()

    validate_zip_uncompressed_size(raw, max_bytes=20_000)
    with pytest.raises(ValueError, match="exceeds"):
        validate_zip_uncompressed_size(raw, max_bytes=5_000)
