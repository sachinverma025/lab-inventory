"""FastAPI application: API routes + the built React app, one process, one port.

Run (dev):   uvicorn app.main:app --reload
Run (prod):  see Dockerfile / docker-compose.yml
"""
from __future__ import annotations

import logging
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .config import get_settings
from .database import session_scope
from .errors import DomainError
from .migrate import upgrade_db
from .routers import auth, data, inventory, purchasing, stock

log = logging.getLogger("labinv")

# Content-Security-Policy: only our own scripts/styles/images. This blocks the
# usual XSS payloads (inline <script>, scripts from other domains) even if one
# slipped into, say, an item name.
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
    "media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
)


def _auto_backup_loop(stop: threading.Event) -> None:
    """Take a snapshot every N hours (checked hourly). Runs in a daemon thread."""
    from .services import backup

    settings = get_settings()
    while not stop.wait(60 if not backup.list_backups() else 3600):
        try:
            last = backup.last_backup_time()
            import datetime as dt

            if last is None or dt.datetime.now() - last >= dt.timedelta(hours=settings.auto_backup_hours):
                with session_scope() as db:
                    if not backup.is_empty(db):
                        backup.create_backup(db, None, "auto")
                        log.info("automatic backup created")
        except Exception:  # never let a backup problem take the app down
            log.exception("automatic backup failed")


# Serverless (Vercel) start-up state. A function can't be trusted to run a
# start-up hook and keep running, so there we prepare lazily, on the first
# request, and try again on the next one if the database wasn't reachable.
_ready = False
_ready_lock = threading.Lock()


def _prepare_serverless() -> str | None:
    """Returns None when the app can serve, else a plain-English reason."""
    global _ready
    if _ready:
        return None
    problems = get_settings().setup_problems()
    if problems:
        return "Setup incomplete. In Vercel > Settings > Environment Variables: " + " | ".join(problems)
    with _ready_lock:
        if not _ready:
            try:
                upgrade_db()
            except Exception as exc:  # most often a wrong LABINV_DATABASE_URL / password
                log.exception("database migration failed")
                return f"Can't prepare the database ({type(exc).__name__}). Check LABINV_DATABASE_URL and the database password."
            _ready = True
    return None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    if settings.serverless:
        yield  # see _prepare_serverless(); no background thread on Vercel (Vercel Cron does backups)
        return
    upgrade_db()  # create / migrate tables (Alembic) before serving requests
    stop = threading.Event()
    if settings.auto_backup_hours > 0:
        threading.Thread(target=_auto_backup_loop, args=(stop,), daemon=True, name="auto-backup").start()
    yield
    stop.set()


app = FastAPI(
    title="Lab Inventory",
    version=__version__,
    lifespan=lifespan,
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
)


# --------------------------------------------------------------------------- errors -> JSON


@app.exception_handler(DomainError)
async def domain_error(_req: Request, exc: DomainError) -> JSONResponse:
    return JSONResponse({"detail": exc.message}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(_req: Request, exc: RequestValidationError) -> JSONResponse:
    first = exc.errors()[0] if exc.errors() else {}
    where = ".".join(str(p) for p in first.get("loc", []) if p not in ("body", "query"))
    msg = f"{where}: {first.get('msg', 'invalid value')}" if where else first.get("msg", "Invalid request.")
    return JSONResponse({"detail": msg, "errors": exc.errors()}, status_code=422)


@app.exception_handler(Exception)
async def unexpected(_req: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error", exc_info=exc)
    return JSONResponse({"detail": "Something went wrong on the server. Nothing was saved."}, status_code=500)


# --------------------------------------------------------------------------- serverless start-up


@app.middleware("http")
async def serverless_ready(request: Request, call_next):
    if get_settings().serverless and not request.url.path.startswith("/assets/"):
        from starlette.concurrency import run_in_threadpool

        problem = await run_in_threadpool(_prepare_serverless)
        if problem:
            if request.url.path.startswith("/api/"):
                return JSONResponse({"detail": problem}, status_code=503)
            return PlainTextResponse("Lab Inventory is not ready yet.\n\n" + problem, status_code=503)
    return await call_next(request)


# --------------------------------------------------------------------------- security headers


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    h = response.headers
    h.setdefault("X-Content-Type-Options", "nosniff")
    h.setdefault("X-Frame-Options", "DENY")
    h.setdefault("Referrer-Policy", "same-origin")
    h.setdefault("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
    if not request.url.path.startswith("/api/docs"):
        h.setdefault("Content-Security-Policy", CSP)
    if request.url.path.startswith("/api/"):
        h.setdefault("Cache-Control", "no-store")
    if get_settings().cookie_secure:
        h.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


# --------------------------------------------------------------------------- routes

for r in (auth.router, inventory.router, stock.router, purchasing.router, data.router):
    app.include_router(r)


@app.get("/api/health", tags=["meta"])
def health() -> dict[str, str]:
    # Handy after a deploy: shows which database and storage the app is using
    # (never any secrets).
    from .database import get_engine

    s = get_settings()
    return {
        "status": "ok",
        "version": __version__,
        "database": get_engine().dialect.name,
        "storage": s.storage_backend,
        "mode": "serverless" if s.serverless else "server",
    }


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
def api_not_found(rest: str) -> JSONResponse:
    return JSONResponse({"detail": "Not found."}, status_code=404)


# --------------------------------------------------------------------------- frontend (SPA)

_dist: Path = get_settings().frontend_dist
if (_dist / "index.html").is_file():
    if (_dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    # HEAD too, so uptime monitors that ping with HEAD get a 200.
    @app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def spa(path: str) -> FileResponse:
        # Real files (favicon, manifest...) are served as-is; every other path is
        # a client-side route, so send index.html and let React Router handle it.
        candidate = (_dist / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(_dist.resolve()):
            return FileResponse(candidate)
        return FileResponse(_dist / "index.html", headers={"Cache-Control": "no-cache"})
else:

    @app.get("/", include_in_schema=False)
    def no_frontend() -> JSONResponse:
        return JSONResponse(
            {"detail": "API is running. Build the UI with: cd frontend && npm install && npm run build"}
        )


__all__ = ["app", "StarletteHTTPException"]
