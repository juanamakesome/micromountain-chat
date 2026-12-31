from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "MicroMountain Chat"
    app_env: Literal["development", "production", "test"] = "development"

    # Auth: "local" = built-in username/password + cookie; "none" = single local user
    auth_mode: Literal["local", "none"] = "local"
    secret_key: str = ""
    cookie_secure: bool = False
    session_ttl_days: int = 30

    # Storage
    database_path: str = "./data/chat.db"
    uploads_dir: str = "./data/uploads"
    max_upload_bytes: int = 25 * 1024 * 1024  # 25 MB

    # Providers
    allow_private_provider_ips: bool = True
    default_provider_name: str = ""
    default_provider_url: str = ""
    default_provider_fallback_urls: str = ""

    # Context & guest hardware guardrails
    admin_max_context_tokens: int = 128_000
    guest_max_context_tokens: int = 24_000
    guest_max_concurrent_streams: int = 1
    guest_rate_limit_per_min: int = 15
    guest_search_limit_per_min: int = 10
    guest_max_history_messages: int = 80
    guest_max_output_tokens: int = 4096

    # Optional SearXNG web search
    searxng_base_url: str = ""

    # Optional MOBIUS-1 Flash guardrail/decision sidecar (/v1/systemone)
    guardrail_base_url: str = ""
    guardrail_injection_threshold: float = 0.5

    # Optional RAG sidecars (llama.cpp embed-server & rerank-server)
    embed_base_url: str = ""
    rerank_base_url: str = ""
    rag_inline_char_limit: int = 12_000
    rag_max_extract_chars: int = 1_500_000
    rag_chunk_chars: int = 1_800
    rag_chunk_overlap_chars: int = 260
    rag_top_k_admin: int = 8
    rag_top_k_guest: int = 5
    rag_min_rerank_score: float = -2.0

    # Optional media sidecar (background removal) & image generation server
    media_service_url: str = ""
    image_gen_base_url: str = ""
    image_gen_api_key: str = ""
    image_gen_model: str = ""

    # Optional ntfy webhook for instant access-request notifications
    ntfy_url: str = ""
    ntfy_token: str = ""

    # CORS
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    @property
    def db_path(self) -> Path:
        return Path(self.database_path)

    @property
    def upload_path(self) -> Path:
        return Path(self.uploads_dir)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def searxng_enabled(self) -> bool:
        return bool(self.searxng_base_url.strip())

    @property
    def guardrail_enabled(self) -> bool:
        return bool(self.guardrail_base_url.strip())

    @property
    def embed_enabled(self) -> bool:
        return bool(self.embed_base_url.strip())

    @property
    def rerank_enabled(self) -> bool:
        return bool(self.rerank_base_url.strip())


settings = Settings()
