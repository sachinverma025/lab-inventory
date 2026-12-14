"""Database migrations (Alembic), run automatically at startup.

Why migrations instead of create_all()? When a future version adds a column,
existing installs upgrade in place without losing data. The migration scripts
live in app/migrations/versions/.
"""
from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

from .config import get_settings

HERE = Path(__file__).resolve().parent


def alembic_config(url: str | None = None) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", str(HERE / "migrations"))
    # ConfigParser treats % specially; escape it for passwords like "p%40ss".
    cfg.set_main_option("sqlalchemy.url", (url or get_settings().resolved_database_url).replace("%", "%%"))
    return cfg


# Any fixed number: all app instances agree on it, so only one migrates at a time.
_MIGRATION_LOCK = 72_7274


def upgrade_db(url: str | None = None) -> None:
    url = url or get_settings().resolved_database_url
    cfg = alembic_config(url)
    if not url.startswith("postgresql"):
        command.upgrade(cfg, "head")
        return
    # On Vercel several cold-starting copies of the app can try to migrate at
    # the same moment. A transaction-scoped advisory lock makes them queue up;
    # the 2nd one then sees the schema is current and does nothing. (Works on
    # Supabase's transaction pooler too, unlike a session-level lock.)
    from .database import engine_options

    opts = {k: v for k, v in engine_options(url).items() if k != "pool_pre_ping"}
    opts["poolclass"] = NullPool
    engine = create_engine(url, **opts)
    try:
        with engine.begin() as conn:
            conn.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _MIGRATION_LOCK})
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "head")
            lock_down_public_api(conn)
    finally:
        engine.dispose()


def lock_down_public_api(conn) -> list[str]:
    """Turn on Row Level Security for every table in "public" on Supabase.

    Why: Supabase publishes the "public" schema through its Data API, where the
    "anon" and "authenticated" roles could read tables (users, sessions...)
    that have RLS off. This app never uses that API; it connects as the table
    owner, which RLS does not restrict. So RLS with no policies closes the
    API and changes nothing for the app. Plain Postgres (no "anon" role) is
    left alone. Returns the tables it changed.
    """
    if not conn.execute(text("SELECT 1 FROM pg_roles WHERE rolname = 'anon'")).first():
        return []
    tables = conn.execute(text(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity "
        "AND pg_get_userbyid(c.relowner) = current_user"
    )).scalars().all()
    for name in tables:
        # Names come from the catalog; quote them anyway.
        conn.execute(text(f'ALTER TABLE public."{name.replace(chr(34), chr(34) * 2)}" ENABLE ROW LEVEL SECURITY'))
    return list(tables)
