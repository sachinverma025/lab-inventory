"""Application settings, read from environment variables (or a .env file).

Every setting has a safe default for local development, so `uvicorn app.main:app`
works out of the box with a SQLite file in ./data. In production you set
LABINV_DATABASE_URL to Postgres and LABINV_COOKIE_SECURE=true via docker-compose.
"""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="LABINV_", env_file=".env", extra="ignore")

    # --- Storage -------------------------------------------------------------
    # Folder for photos, backups and (in SQLite mode) the database file.
    data_dir: Path = Path("data")
    # SQLAlchemy URL. Empty -> SQLite file inside data_dir.
    # Postgres example: postgresql+psycopg://labinv:secret@db:5432/labinv
    database_url: str = ""

    # --- Security ------------------------------------------------------------
    # Send cookies only over HTTPS. Turn ON whenever the app sits behind TLS.
    cookie_secure: bool = False
    session_hours: int = 12            # idle session lifetime (sliding)
    session_max_days: int = 14         # absolute lifetime, even if active
    # Extra origins allowed to send state-changing requests (comma separated),
    # e.g. "https://inventory.mylab.org". Same-origin is always allowed.
    allowed_origins: str = ""
    max_failed_logins: int = 8         # lock the account after N bad passwords
    lockout_minutes: int = 15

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
            return self.database_url
        self.data_dir.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(self.data_dir / 'lab_inventory.db').resolve()}"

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
