# MicroMountain Chat

A lean, local-first AI chat console built for self-hosted OpenAI-compatible inference engines (llama.cpp, vLLM, Ollama, LM Studio, or any OpenAI-compatible endpoint) — styled in the **Alpine Console** aesthetic with zero external font or cloud dependencies.

## Features

- **Streaming Chat (SSE)** — Coalesced Markdown streaming, syntax-highlighted code blocks, sandboxed HTML/SVG live preview, collapsible reasoning (`reasoning_content` & `<think>` tags) with live thinking timer, and `tok/s` telemetry
- **Admin-Managed Shared Engines & Failover** — Configure local or remote OpenAI-compatible engines with fallback URLs, live `/v1/models` + context/vision probing, a base system persona prompt, and automatic seat failover. Guests never see engine URLs, prompts, or API keys
- **Projects, Persistent Memories & Slash Prompts** — Organize chats by project with custom instructions, inline-editable global/project memories, reusable `/` prompt templates, and `Ctrl/Cmd+K` command palette
- **Context Window Guardrails & Token Meter** — Live context usage gauge with automatic history trimming, per-message edit-and-resend, regenerate, branch/fork, temporary incognito chats, and Markdown export
- **ChatGPT History Importer** — Self-serve `.zip` / `conversations.json` import with automatic deduplication
- **Side-by-Side Document, Spreadsheet & Design Canvas** — Co-edit Word docs (`.docx`), Excel/CSV spreadsheets (`.xlsx`/`.csv`), PDFs, and Canva-style promo graphics (`1:1`, `9:16`, `16:9`, flyer) with native AI tool calling, embedded images, background removal (`rembg` sidecar), optional local `/v1/images/generations` engine, Undo/Redo, visual version history, and multi-format export (`.docx`, `.xlsx`, `.pdf`, `.png`, `.csv`, `.md`, `.txt`)
- **File & Image Attachments** — Drag-and-drop or clipboard-paste screenshots (`Ctrl+V`), Office docs (`.docx`, `.xlsx`), text, code, and PDFs (extracted automatically) with vision support, one-click background cutout, and fullscreen image lightbox
- **Optional Web Search (SearXNG)** — One-shot Web Search toggle (auto-resets on send) plus autonomous model-driven `web_search` tool calling with collapsible source citations
- **Self-Contained Auth & Multi-User Controls** — Built-in `scrypt` + SHA-256 `HttpOnly` SQLite sessions, brute-force login throttling, cross-site origin protection, guest rate/concurrency/context guardrails (including hiding raw reasoning traces from guests so admin system prompts never leak), and admin account monitoring (pause/resume, password reset, force sign-out). Set `AUTH_MODE=none` for frictionless local dev

## Stack

- **Backend (`api/`):** FastAPI, Python 3.12+, aiosqlite (SQLite WAL), httpx, Pydantic v2
- **Frontend (`web/`):** Next.js 16 (App Router, standalone), React 19, TypeScript, Tailwind CSS v4
- **Deploy:** 3-container `docker-compose.yml` (`api` + `web` + `media` background-removal sidecar)

## Quick Start (Docker Compose)

```bash
cp .env.example .env
# Edit .env:
#   - Set SECRET_KEY (openssl rand -hex 32) or leave blank to auto-generate in ./data/.secret_key
#   - Set COOKIE_SECURE=true if serving behind HTTPS (Cloudflare Tunnel / Caddy)
#   - Optionally set DEFAULT_PROVIDER_NAME / DEFAULT_PROVIDER_URL / DEFAULT_PROVIDER_FALLBACK_URLS
#   - Optionally set SEARXNG_BASE_URL for web search

docker compose up -d --build
```

Open `http://localhost:3000` — on first visit you'll create your admin account, then configure your inference engine(s) in **Settings → Engines**.

> Only port `3000` (`web`) is published; Next.js proxies `/api/*` directly to the internal `api:8000` container.

## Local Development

```bash
# Backend
cd api
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000

# Frontend (new terminal)
cd web
npm install
npm run dev
```

Tip: set `AUTH_MODE=none` in `.env` during local development to skip the login screen.

## Testing

```bash
# Backend
cd api && pytest && ruff check app tests

# Frontend
cd web && npm run typecheck && npm test && npm run build
```

## Auth & Reverse Proxy Notes

- **`AUTH_MODE=local` (default):** Completely self-contained. Safe to expose directly behind Cloudflare Tunnel or Caddy HTTPS with zero external OAuth/OIDC plumbing. Set `COOKIE_SECURE=true` in `.env` when serving over HTTPS.
- **`AUTH_MODE=none`:** Disables login and auto-signs into a single local user. Use only on trusted LAN / Tailscale / local dev.

## License

MIT
