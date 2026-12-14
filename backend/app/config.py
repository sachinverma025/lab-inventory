"""Application settings, read from environment variables (or a .env file).

Every setting has a safe default for local development, so `uvicorn app.main:app`
works out of the box with a SQLite file in ./data. In production you set
LABINV_DATABASE_URL to Postgres and LABINV_COOKIE_SECURE=true via docker-compose.

On Vercel (serverless) the app has no permanent disk, so it needs:
  * LABINV_DATABASE_URL          -> Supabase Postgres (transaction pooler, port 6543)
  * LABINV_SUPABASE_URL + LABINV_SUPABASE_SECRET_KEY -> photos & backups in Supabase Storage
Vercel sets the VERCEL=1 environment variable itself; we use it to switch on
serverless mode (no background thread, secure cookies, setup checks).
"""
import os
from functools import lru_cache
from pathlib import Path

from pydantic import AliasChoices, Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _on_vercel() -> bool:
    return bool(os.environ.get("VERCEL"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="LABINV_", env_file=".env", extra="ignore")

    # --- Storage -------------------------------------------------------------
    # Folder for photos, backups and (in SQLite mode) the database file.
    data_dir: Path = Path("data")
    # SQLAlchemy URL. Empty -> SQLite file inside data_dir.
    # Postgres example: postgresql+psycopg://labinv:secret@db:5432/labinv
    database_url: str = ""

    # Where photos and backups live: "local" (the data_dir folder) or "supabase"
    # (a private Supabase Storage bucket). Empty = supabase when its URL is set.
    storage: str = ""
    supabase_url: str = ""           # https://<project-ref>.supabase.co
    supabase_secret_key: str = ""    # Settings > API Keys > secret key (server-only!)
    supabase_bucket: str = "lab-inventory"

    # Serverless mode (Vercel): no background threads, no local disk.
    serverless: bool = Field(default_factory=_on_vercel)

    # --- Security ------------------------------------------------------------
    # Send cookies only over HTTPS. Turn ON whenever the app sits behind TLS.
    # Default: on in serverless mode (Vercel is always HTTPS), off otherwise.
    cookie_secure: bool = False
    session_hours: int = 12            # idle session lifetime (sliding)
    session_max_days: int = 14         # absolute lifetime, even if active
    # Extra origins allowed to send state-changing requests (comma separated),
    # e.g. "https://inventory.mylab.org". Same-origin is always allowed.
    allowed_origins: str = ""
    max_failed_logins: int = 8         # lock the account after N bad passwords
    lockout_minutes: int = 15
    # Optional one-time code for the first-run "create admin" page. When set,
    # nobody can claim a fresh public install without knowing it.
    setup_code: str = ""
    # Vercel Cron sends "Authorization: Bearer <CRON_SECRET>" to /api/cron/backup.
    cron_secret: str = Field(default="", validation_alias=AliasChoices("LABINV_CRON_SECRET", "CRON_SECRET"))

    # --- Limits ----------------------------------------------------------------
    max_photo_mb: int = 10
    max_import_mb: int = 25

    # --- Backups ---------------------------------------------------------------
    auto_backup_hours: int = 24        # 0 disables the automatic snapshot
    keep_backups: int = 30

    # --- Frontend --------------------------------------------------------------
    # Built React app (frontend/dist). Served at "/" when the folder exists.
    frontend_dist: Path = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return normalize_db_url(self.database_url)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(self.data_dir / 'lab_inventory.db').resolve()}"

    @model_validator(mode="after")
    def _serverless_defaults(self) -> "Settings":
        if self.serverless and "cookie_secure" not in self.model_fields_set:
            self.cookie_secure = True
        return self

    @property
    def storage_backend(self) -> str:
        if self.storage:
            return self.storage.strip().lower()
        return "supabase" if self.supabase_url else "local"

    def setup_problems(self) -> list[str]:
        """Plain-English list of what's missing for this environment (empty = OK)."""
        problems: list[str] = []
        if self.storage_backend not in {"local", "supabase"}:
            problems.append('LABINV_STORAGE must be "local" or "supabase".')
        if self.storage_backend == "supabase":
            if not self.supabase_url.startswith("https://"):
                problems.append("LABINV_SUPABASE_URL must look like https://<project-ref>.supabase.co")
            if not self.supabase_secret_key:
                problems.append("LABINV_SUPABASE_SECRET_KEY is not set (Supabase > Project Settings > API Keys > secret key).")
        if self.serverless:
            if not self.database_url:
                problems.append("LABINV_DATABASE_URL is not set (Supabase > Connect > Transaction pooler connection string).")
            elif self.database_url.startswith("sqlite"):
                problems.append("LABINV_DATABASE_URL must be a Postgres URL on Vercel; SQLite files are lost there.")
            if self.storage_backend != "supabase":
                problems.append("Photos and backups need Supabase Storage on Vercel: set LABINV_SUPABASE_URL and LABINV_SUPABASE_SECRET_KEY.")
        return problems

    @property
    def photos_dir(self) -> Path:
        p = self.data_dir / "photos"
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def backups_dir(self) -> Path:
        p = self.data_dir / "backups"
        p.mkdir(parents=True, exist_ok=True)
        return p


def normalize_db_url(url: str) -> str:
    """Accept the plain Postgres URL Supabase shows ("postgresql://..." or
    "postgres://...") and point SQLAlchemy at the psycopg 3 driver we ship."""
    url = url.strip()
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
