"""/api/auth, /api/me, /api/users, /api/audit"""
from __future__ import annotations

import hmac
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import schemas
from ..config import get_settings
from ..database import get_db
from ..deps import Ctx, admin, any_user, check_origin
from ..errors import DomainError
from ..models import AuditLog
from ..security import CSRF_COOKIE, SESSION_COOKIE
from ..services import auth, settings_service
from ..services.auth import AuthError

router = APIRouter(prefix="/api", tags=["auth"])


def _set_cookies(response: Response, token: str, csrf: str) -> None:
    s = get_settings()
    max_age = s.session_max_days * 86400
    # httpOnly: page JavaScript can never read the session token.
    response.set_cookie(SESSION_COOKIE, token, max_age=max_age, httponly=True, secure=s.cookie_secure, samesite="lax", path="/")
    # Readable by our own JS so it can echo it in the X-CSRF-Token header.
    response.set_cookie(CSRF_COOKIE, csrf, max_age=max_age, httponly=False, secure=s.cookie_secure, samesite="strict", path="/")


def _clear_cookies(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")


def _client_ip(request: Request) -> str:
    # Behind a reverse proxy, uvicorn's --proxy-headers fills request.client from
    # X-Forwarded-For, but only for proxies listed in --forwarded-allow-ips.
    # Reading the header ourselves would let anyone fake their IP.
    return (request.client.host if request.client else "")[:64]


@router.get("/auth/status")
def status(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Public: lets the UI decide between the setup wizard, login page and app."""
    sess = auth.session_from_token(db, request.cookies.get(SESSION_COOKIE))
    db.commit()
    return {
        "needs_setup": auth.needs_setup(db),
        "setup_code_required": bool(get_settings().setup_code),
        "lab_name": settings_service.get(db, "lab_name"),
        "user": auth.user_dict(sess.user) if sess else None,
        "csrf_token": sess.csrf_token if sess else None,
    }


@router.post("/auth/setup")
def setup(body: schemas.SetupIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict[str, Any]:
    check_origin(request)
    data = body.data()
    code = get_settings().setup_code
    given = str(data.pop("setup_code", "") or "")
    if code and not hmac.compare_digest(given.strip().encode(), code.strip().encode()):
        raise DomainError("Wrong setup code. It's the LABINV_SETUP_CODE value set in Vercel.", status_code=403)
    lab_name = data.pop("lab_name", "")
    seed = data.pop("seed_starter", True)
    auth.setup_first_admin(db, data)
    if seed:
        from ..services.seed import seed_starter

        seed_starter(db)  # CON / ELC / MEC / SCR starter codes, like the old app
    if lab_name:
        settings_service.update(db, {"lab_name": lab_name})
    user, token, sess = auth.login(db, body.username, body.password, request.headers.get("user-agent", ""), _client_ip(request))
    db.commit()
    _set_cookies(response, token, sess.csrf_token)
    return {"user": auth.user_dict(user), "csrf_token": sess.csrf_token}


@router.post("/auth/login")
def login(body: schemas.LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict[str, Any]:
    check_origin(request)  # blocks "login CSRF" from other sites
    try:
        user, token, sess = auth.login(db, body.username, body.password, request.headers.get("user-agent", ""), _client_ip(request))
    except AuthError:
        db.commit()  # keep the failed-attempt counter / lockout even though login failed
        raise
    db.commit()
    _set_cookies(response, token, sess.csrf_token)
    return {"user": auth.user_dict(user), "csrf_token": sess.csrf_token}


@router.post("/auth/logout")
def logout(response: Response, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    auth.logout(ctx.db, ctx.session)
    ctx.db.commit()
    _clear_cookies(response)
    return {"ok": True}


# --------------------------------------------------------------------------- me


@router.get("/me")
def me(ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return {**auth.user_dict(ctx.user), "csrf_token": ctx.session.csrf_token}


@router.patch("/me")
def update_me(body: schemas.ProfileUpdate, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    out = auth.update_profile(ctx.db, ctx.user, body.data())
    ctx.db.commit()
    return out


@router.post("/me/password")
def change_password(body: schemas.PasswordChange, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    auth.change_own_password(ctx.db, ctx.user, body.current_password, body.new_password, ctx.session.id)
    ctx.db.commit()
    return {"ok": True}


@router.get("/me/sessions")
def my_sessions(ctx: Ctx = Depends(any_user)) -> list[dict[str, Any]]:
    return auth.list_sessions(ctx.db, ctx.user, ctx.session.id)


@router.delete("/me/sessions/{session_id}")
def revoke_my_session(session_id: int, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    auth.revoke_session(ctx.db, ctx.user, session_id)
    ctx.db.commit()
    return {"ok": True}


# --------------------------------------------------------------------------- users (admin)


@router.get("/users")
def list_users(ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    return {"users": auth.list_users(ctx.db), "roles": auth.ROLE_HELP}


@router.post("/users")
def create_user(body: schemas.UserCreate, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = auth.create_user(ctx.db, ctx.user, body.data())
    ctx.db.commit()
    return out


@router.patch("/users/{user_id}")
def update_user(user_id: int, body: schemas.UserUpdate, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = auth.update_user(ctx.db, ctx.user, user_id, body.data())
    ctx.db.commit()
    return out


@router.post("/users/{user_id}/password")
def reset_password(user_id: int, body: schemas.PasswordReset, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = auth.reset_password(ctx.db, ctx.user, user_id, body.password)
    ctx.db.commit()
    return out


@router.delete("/users/{user_id}")
def delete_user(user_id: int, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = auth.delete_user(ctx.db, ctx.user, user_id)
    ctx.db.commit()
    return out


# --------------------------------------------------------------------------- audit log (admin)


@router.get("/audit")
def audit_log(
    ctx: Ctx = Depends(admin),
    action: str = Query("", max_length=60),
    username: str = Query("", max_length=64),
    search: str = Query("", max_length=100),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    q = select(AuditLog)
    if action:
        q = q.where(AuditLog.action.like(f"{action}%"))
    if username:
        q = q.where(AuditLog.username == username.lower())
    if search:
        like = f"%{search.lower()}%"
        q = q.where(func.lower(AuditLog.entity_key).like(like) | func.lower(AuditLog.action).like(like))
    total = ctx.db.scalar(select(func.count()).select_from(q.subquery())) or 0
    rows = ctx.db.scalars(q.order_by(AuditLog.id.desc()).limit(limit).offset(offset))
    return {
        "total": int(total),
        "rows": [
            {
                "id": r.id,
                "at": r.at.isoformat(),
                "username": r.username,
                "action": r.action,
                "entity": r.entity,
                "entity_key": r.entity_key,
                "details": r.details,
            }
            for r in rows
        ],
    }
