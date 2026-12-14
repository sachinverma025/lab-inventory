"""Database engine + session handling.

One engine per process. Each HTTP request gets its own Session (unit of work):
the request either commits everything or nothing. This is the core fix for the
original app, where one shared connection could leave half-written builds behind.
"""
from collections.abc import Iterator
from contextlib import contextmanager

from typing import Any

from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool

from .config import get_settings


class Base(DeclarativeBase):
    pass


def engine_options(url: str) -> dict[str, Any]:
    """create_engine() options that suit this database and this way of running."""
    if url.startswith("sqlite"):
        return {"connect_args": {"check_same_thread": False, "timeout": 30}}
    opts: dict[str, Any] = {"pool_pre_ping": True}
    if url.startswith("postgresql+psycopg"):
        # Supabase's transaction pooler (port 6543) can't keep prepared
        # statements between transactions, so psycopg must never make them.
        opts["connect_args"] = {"prepare_threshold": None}
    if get_settings().serverless:
        # A Vercel function may be frozen between requests; don't keep idle
        # connections around. The Supabase pooler does the pooling instead.
        opts["poolclass"] = NullPool
        opts.pop("pool_pre_ping")
    return opts


def _make_engine(url: str) -> Engine:
    is_sqlite = url.startswith("sqlite")
    engine = create_engine(url, future=True, **engine_options(url))
    if is_sqlite:
        @event.listens_for(engine, "connect")
        def _sqlite_pragmas(dbapi_conn, _record):  # pragma: no cover - trivial
            # Let SQLAlchemy (not the sqlite3 module) decide when transactions
            # start, so SAVEPOINTs work (used by imports to skip bad rows).
            dbapi_conn.isolation_level = None
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys = ON")   # enforce FK constraints
            cur.execute("PRAGMA journal_mode = WAL")  # readers don't block the writer
            cur.execute("PRAGMA busy_timeout = 30000")
            cur.close()

        @event.listens_for(engine, "begin")
        def _sqlite_begin(conn):  # pragma: no cover - trivial
            # IMMEDIATE: take the write lock at the start of each transaction.
            # Otherwise two requests that both read-then-write can collide with
            # "database is locked". Requests are short, so queueing them is fine
            # for SQLite's intended use (one PC / small lab). Use Postgres for more.
            conn.exec_driver_sql("BEGIN IMMEDIATE")
    return engine


_engine: Engine | None = None
_SessionLocal: sessionmaker[Session] | None = None


def get_engine() -> Engine:
    global _engine, _SessionLocal
    if _engine is None:
        _engine = _make_engine(get_settings().resolved_database_url)
        _SessionLocal = sessionmaker(bind=_engine, autoflush=False, expire_on_commit=False)
    return _engine


def reset_engine(url: str | None = None) -> Engine:
    """Used by tests and the CLI to point the app at another database."""
    global _engine, _SessionLocal
    if _engine is not None:
        _engine.dispose()
    _engine = _make_engine(url or get_settings().resolved_database_url)
    _SessionLocal = sessionmaker(bind=_engine, autoflush=False, expire_on_commit=False)
    return _engine


def session_factory() -> sessionmaker[Session]:
    get_engine()
    assert _SessionLocal is not None
    return _SessionLocal


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one transaction per request.

    Routes call ``db.commit()`` explicitly once all their work succeeded, so a
    failed commit surfaces as an error *before* the response is sent. Anything
    not committed (an exception half-way through a 1-click build, say) is
    rolled back here, so the database never keeps a partial change.
    """
    db = session_factory()()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.rollback()  # no-op after a commit; discards anything left pending
        db.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    """Same unit-of-work pattern for scripts, the CLI and background jobs."""
    db = session_factory()()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def is_postgres(db: Session) -> bool:
    return db.get_bind().dialect.name == "postgresql"
