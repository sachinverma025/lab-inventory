"""Database migrations (Alembic), run automatically at startup.

Why migrations instead of create_all()? When a future version adds a column,
existing installs upgrade in place without losing data. The migration scripts
live in app/migrations/versions/.
"""
from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config

from .config import get_settings

HERE = Path(__file__).resolve().parent


def alembic_config(url: str | None = None) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(HERE / "migrations"))
    # ConfigParser treats % specially; escape it for passwords like "p%40ss".
    cfg.set_main_option("sqlalchemy.url", (url or get_settings().resolved_database_url).replace("%", "%%"))
    return cfg


def upgrade_db(url: str | None = None) -> None:
    command.upgrade(alembic_config(url), "head")
