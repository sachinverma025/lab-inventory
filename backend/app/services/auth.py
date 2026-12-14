"""Login, sessions and user management.

Design (why not JWT?): sessions are stored server-side, and the browser only
holds a random token in an httpOnly cookie. That means:
  * JavaScript (and any XSS) can't read the token,
  * an admin can log a user out instantly (disable user / reset password),
  * nothing secret has to be configured to get started.
Only the SHA-256 of the token is stored, so a leaked database dump can't be
used to log in either.
"""
from __future__ import annotations

import datetime as dt
import re
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..errors import Conflict, DomainError, NotFound
from ..models import ROLES, User, UserSession, utcnow
from ..security import (
    DUMMY_HASH,
    hash_password,
    hash_token,
    needs_rehash,
    new_token,
    validate_password_strength,
    verify_password,
)
from . import audit

USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,31}$")
ROLE_HELP = {
    "admin": "Everything, including users, backups and settings",
    "manager": "Manage items, BOMs, vendors, POs and imports; allow negative stock",
    "operator": "Issue / receive stock and run 1-click builds",
    "viewer": "Read-only",
}


class AuthError(DomainError):
    def __init__(self, message: str = "Invalid username or password.") -> None:
        super().__init__(message, status_code=401)


def user_dict(u: User) -> dict[str, Any]:
    return {
        "id": u.id,
        "username": u.username,
        "full_name": u.full_name,
        "display_name": u.display_name,
        "email": u.email,
        "role": u.role,
        "is_active": u.is_active,
        "must_change_password": u.must_change_password,
        "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
        "created_at": u.created_at.isoformat() if u.created_at else None,
        "locked": bool(u.locked_until and u.locked_until > utcnow()),
    }


def needs_setup(db: Session) -> bool:
    return (db.scalar(select(func.count()).select_from(User)) or 0) == 0


def _clean_username(raw: Any) -> str:
    name = ("" if raw is None else str(raw)).strip().lower()
    if not USERNAME_RE.match(name):
        raise DomainError("Username: 2-32 characters, lowercase letters, digits, dot, dash or underscore.")
    return name


def _check_role(role: Any) -> str:
    role = ("" if role is None else str(role)).strip().lower()
    if role not in ROLES:
        raise DomainError(f"Role must be one of: {', '.join(ROLES)}.")
    return role


def create_user(db: Session, actor: User | None, payload: dict[str, Any]) -> dict[str, Any]:
    username = _clean_username(payload.get("username"))
    if db.scalar(select(User.id).where(User.username == username)):
        raise Conflict(f"Username '{username}' is taken.")
    password = str(payload.get("password") or "")
    validate_password_strength(password, username)
    u = User(
        username=username,
        full_name=str(payload.get("full_name") or "").strip()[:120],
        email=str(payload.get("email") or "").strip()[:200],
        password_hash=hash_password(password),
        role=_check_role(payload.get("role") or "operator"),
        is_active=True,
        # A password the admin typed for someone else should be changed on first login.
        must_change_password=bool(payload.get("must_change_password", actor is not None)),
    )
    db.add(u)
    db.flush()
    audit.record(db, actor, "user.create", "user", username, role=u.role)
    return user_dict(u)


def setup_first_admin(db: Session, payload: dict[str, Any]) -> User:
    """First-run wizard: only works while there are no users at all."""
    if not needs_setup(db):
        raise DomainError("Setup is already complete.", status_code=409)
    data = create_user(db, None, {**payload, "role": "admin", "must_change_password": False})
    user = db.get(User, data["id"])
    assert user is not None
    return user


def _active_admins(db: Session) -> int:
    return int(db.scalar(select(func.count()).select_from(User).where(User.role == "admin", User.is_active.is_(True))) or 0)


def update_user(db: Session, actor: User, user_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    u = db.get(User, user_id)
    if not u:
        raise NotFound("User not found.")
    if "full_name" in payload:
        u.full_name = str(payload.get("full_name") or "").strip()[:120]
    if "email" in payload:
        u.email = str(payload.get("email") or "").strip()[:200]
    demoting = "role" in payload and _check_role(payload["role"]) != "admin" and u.role == "admin"
    disabling = "is_active" in payload and not payload["is_active"] and u.is_active and u.role == "admin"
    if (demoting or disabling) and _active_admins(db) <= 1:
        raise DomainError("You can't remove the last active admin.")
    if "role" in payload:
        u.role = _check_role(payload["role"])
    if "is_active" in payload:
        u.is_active = bool(payload["is_active"])
        if not u.is_active:
            revoke_sessions(db, u.id)
    if payload.get("unlock"):
        u.failed_logins, u.locked_until = 0, None
    db.flush()
    audit.record(db, actor, "user.update", "user", u.username, fields=sorted(payload))
    return user_dict(u)


def reset_password(db: Session, actor: User, user_id: int, new_password: str) -> dict[str, Any]:
    u = db.get(User, user_id)
    if not u:
        raise NotFound("User not found.")
    validate_password_strength(new_password, u.username)
    u.password_hash = hash_password(new_password)
    u.must_change_password = actor.id != u.id
    u.failed_logins, u.locked_until = 0, None
    revoke_sessions(db, u.id)
    db.flush()
    audit.record(db, actor, "user.reset_password", "user", u.username)
    return user_dict(u)


def change_own_password(db: Session, user: User, current: str, new: str, keep_session_id: int | None) -> None:
    if not verify_password(current, user.password_hash):
        raise DomainError("Current password is wrong.")
    if current == new:
        raise DomainError("New password must be different.")
    validate_password_strength(new, user.username)
    user.password_hash = hash_password(new)
    user.must_change_password = False
    # Log out every OTHER device: if the old password leaked, those sessions die now.
    q = delete(UserSession).where(UserSession.user_id == user.id)
    if keep_session_id:
        q = q.where(UserSession.id != keep_session_id)
    db.execute(q)
    db.flush()
    audit.record(db, user, "user.change_password", "user", user.username)


def update_profile(db: Session, user: User, payload: dict[str, Any]) -> dict[str, Any]:
    if "full_name" in payload:
        user.full_name = str(payload.get("full_name") or "").strip()[:120]
    if "email" in payload:
        user.email = str(payload.get("email") or "").strip()[:200]
    db.flush()
    return user_dict(user)


def delete_user(db: Session, actor: User, user_id: int) -> dict[str, Any]:
    u = db.get(User, user_id)
    if not u:
        raise NotFound("User not found.")
    if u.id == actor.id:
        raise DomainError("You can't delete your own account.")
    if u.role == "admin" and u.is_active and _active_admins(db) <= 1:
        raise DomainError("You can't remove the last active admin.")
    name = u.username
    db.delete(u)  # history keeps the "entered by" text; user links become NULL
    db.flush()
    audit.record(db, actor, "user.delete", "user", name)
    return {"deleted": name}


def list_users(db: Session) -> list[dict[str, Any]]:
    return [user_dict(u) for u in db.scalars(select(User).order_by(User.username))]


# --------------------------------------------------------------------------- sessions


def login(db: Session, username: str, password: str, user_agent: str = "", ip: str = "") -> tuple[User, str, UserSession]:
    settings = get_settings()
    name = ("" if username is None else str(username)).strip().lower()
    u = db.scalar(select(User).where(User.username == name))
    now = utcnow()
    if u is None:
        verify_password(password or "", DUMMY_HASH)  # same timing as a real check: no username probing
        raise AuthError()
    if u.locked_until and u.locked_until > now:
        mins = max(1, int((u.locked_until - now).total_seconds() // 60) + 1)
        raise AuthError(f"Too many wrong passwords. Try again in {mins} minute(s) or ask an admin to unlock you.")
    if not verify_password(password or "", u.password_hash):
        u.failed_logins = (u.failed_logins or 0) + 1
        if u.failed_logins >= settings.max_failed_logins:
            u.locked_until = now + dt.timedelta(minutes=settings.lockout_minutes)
            u.failed_logins = 0
        db.flush()
        raise AuthError()
    if not u.is_active:
        raise AuthError("This account is disabled. Ask an admin.")
    if needs_rehash(u.password_hash):
        u.password_hash = hash_password(password)
    u.failed_logins, u.locked_until, u.last_login_at = 0, None, now
    token = new_token()
    sess = UserSession(
        token_hash=hash_token(token),
        csrf_token=new_token(),
        user_id=u.id,
        created_at=now,
        last_seen_at=now,
        expires_at=now + dt.timedelta(hours=settings.session_hours),
        user_agent=(user_agent or "")[:300],
        ip_address=(ip or "")[:64],
    )
    db.add(sess)
    # Housekeeping: drop this user's expired sessions.
    db.execute(delete(UserSession).where(UserSession.user_id == u.id, UserSession.expires_at < now))
    db.flush()
    audit.record(db, u, "auth.login", "user", u.username, ip=ip)
    return u, token, sess


def session_from_token(db: Session, token: str | None) -> UserSession | None:
    """Look up a session and slide its expiry. Returns None when invalid/expired."""
    if not token:
        return None
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    if not sess:
        return None
    settings = get_settings()
    now = utcnow()
    absolute_end = sess.created_at + dt.timedelta(days=settings.session_max_days)
    if sess.expires_at < now or absolute_end < now or not sess.user.is_active:
        db.delete(sess)
        db.flush()
        return None
    if (now - sess.last_seen_at).total_seconds() > 60:  # don't write on every request
        sess.last_seen_at = now
        sess.expires_at = min(now + dt.timedelta(hours=settings.session_hours), absolute_end)
    return sess


def logout(db: Session, sess: UserSession) -> None:
    audit.record(db, sess.user, "auth.logout", "user", sess.user.username)
    db.delete(sess)
    db.flush()


def revoke_sessions(db: Session, user_id: int) -> None:
    db.execute(delete(UserSession).where(UserSession.user_id == user_id))


def list_sessions(db: Session, user: User, current_id: int | None) -> list[dict[str, Any]]:
    rows = db.scalars(select(UserSession).where(UserSession.user_id == user.id).order_by(UserSession.last_seen_at.desc()))
    return [
        {
            "id": s.id,
            "created_at": s.created_at.isoformat(),
            "last_seen_at": s.last_seen_at.isoformat(),
            "user_agent": s.user_agent,
            "ip_address": s.ip_address,
            "current": s.id == current_id,
        }
        for s in rows
    ]


def revoke_session(db: Session, user: User, session_id: int) -> None:
    s = db.get(UserSession, session_id)
    if not s or s.user_id != user.id:
        raise NotFound("Session not found.")
    db.delete(s)
    db.flush()
