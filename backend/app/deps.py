"""FastAPI dependencies: who is calling, are they allowed, is the request genuine."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from .config import get_settings
from .database import get_db
from .errors import DomainError
from .models import ROLES, User, UserSession
from .security import CSRF_HEADER, SESSION_COOKIE, tokens_equal
from .services import auth

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
RANK = {role: len(ROLES) - i for i, role in enumerate(ROLES)}  # admin=4 ... viewer=1


@dataclass
class Ctx:
    """Everything a route needs about the caller."""

    db: Session
    user: User
    session: UserSession

    def can(self, role: str) -> bool:
        return RANK.get(self.user.role, 0) >= RANK[role]


def check_origin(request: Request) -> None:
    """Reject cross-site state-changing requests (defence in depth next to CSRF tokens).

    Browsers always send Origin on cross-site POSTs, so a request whose Origin
    host differs from the host it was sent to came from another website.
    """
    origin = request.headers.get("origin")
    if not origin or request.method not in UNSAFE_METHODS:
        return
    allowed = {o.strip().rstrip("/") for o in get_settings().allowed_origins.split(",") if o.strip()}
    if origin.rstrip("/") in allowed:
        return
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
    if urlsplit(origin).netloc.lower() != host.split(",")[0].strip().lower():
        raise DomainError("Cross-site request blocked.", status_code=403)


def _ctx(request: Request, db: Session = Depends(get_db)) -> Ctx:
    check_origin(request)
    sess = auth.session_from_token(db, request.cookies.get(SESSION_COOKIE))
    if sess is None:
        db.commit()  # persist cleanup of an expired session
        raise DomainError("Please log in.", status_code=401)
    if request.method in UNSAFE_METHODS:
        sent = request.headers.get(CSRF_HEADER, "")
        if not sent or not tokens_equal(sent, sess.csrf_token):
            raise DomainError("Security token missing or expired. Refresh the page and try again.", status_code=403)
    if db.dirty:
        db.commit()  # persist the sliding session expiry, even for read-only requests
    user = sess.user
    # Until a temporary password is changed, only the password/profile routes work.
    if user.must_change_password and not request.url.path.startswith(("/api/auth/", "/api/me")):
        raise DomainError("Please change your temporary password first.", status_code=403)
    request.state.user = user
    return Ctx(db=db, user=user, session=sess)


def require(role: str) -> Callable[..., Ctx]:
    """Dependency factory: require('manager') lets managers and admins through."""
    if role not in RANK:
        raise ValueError(role)

    def dep(ctx: Ctx = Depends(_ctx)) -> Ctx:
        if not ctx.can(role):
            raise DomainError(f"You need the {role} role (or higher) to do this.", status_code=403)
        return ctx

    return dep


any_user = require("viewer")
operator = require("operator")
manager = require("manager")
admin = require("admin")
