from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.auth import router as auth_router
from app.chat import router as chat_router
from app.config import settings
from app.conversations import router as conversations_router
from app.db import init_db
from app.documents import router as documents_router
from app.files import router as files_router
from app.imports import router as imports_router
from app.media import router as media_router
from app.memories import router as memories_router
from app.projects import router as projects_router
from app.prompts import router as prompts_router
from app.providers import router as providers_router

_STATE_CHANGING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    await init_db()
    yield


app = FastAPI(
    title=settings.app_name,
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_and_origin_middleware(request: Request, call_next) -> Response:
    # Defense-in-depth CSRF guard: reject cross-site browser mutations with mismatched Origin
    if request.method in _STATE_CHANGING_METHODS:
        origin = request.headers.get("origin")
        if origin:
            origin_host = (urlparse(origin).netloc or "").lower()
            allowed_hosts = {
                (request.headers.get("x-forwarded-host") or "").split(",")[0].strip().lower(),
                (request.headers.get("host") or "").strip().lower(),
                *{(urlparse(o).netloc or "").lower() for o in settings.cors_origin_list},
            }
            allowed_hosts.discard("")
            if origin_host and origin_host not in allowed_hosts:
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Cross-site request blocked"},
                )

    response: Response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    return response


app.include_router(auth_router)
app.include_router(providers_router)
app.include_router(projects_router)
app.include_router(prompts_router)
app.include_router(memories_router)
app.include_router(files_router)
app.include_router(media_router)
app.include_router(documents_router)
app.include_router(imports_router)
app.include_router(conversations_router)
app.include_router(chat_router)


@app.get("/health")
@app.get("/api/health")
async def health() -> dict[str, str]:
    return {
        "name": settings.app_name,
        "status": "ok",
        "version": "2.0.0",
        "env": settings.app_env,
    }
