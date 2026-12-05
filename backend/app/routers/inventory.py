"""/api/items, /api/coding, /api/photos, /api/dashboard, /api/settings"""
from __future__ import annotations

import base64
import re
from typing import Any

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import Response

from .. import schemas
from ..config import get_settings
from ..deps import Ctx, admin, any_user, manager
from ..errors import DomainError
from ..services import inventory, reports, settings_service

router = APIRouter(prefix="/api", tags=["inventory"])


@router.get("/dashboard")
def dashboard(ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return reports.dashboard(ctx.db)


# --------------------------------------------------------------------------- items


@router.get("/items")
def list_items(ctx: Ctx = Depends(any_user), include_retired: bool = False) -> list[dict[str, Any]]:
    return inventory.inventory_rows(ctx.db, include_inactive=include_retired)


@router.post("/items")
def create_item(body: schemas.ItemIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.create_item(ctx.db, ctx.user, body.data())
    ctx.db.commit()
    return out


# must come before /items/{code} or "order" would be taken as an item code
@router.put("/items/order")
def reorder_items(body: schemas.CodeOrder, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.reorder_items(ctx.db, ctx.user, body.codes)
    ctx.db.commit()
    return out


@router.get("/items/{code}")
def get_item(code: str, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return inventory.item_history(ctx.db, code)


@router.put("/items/{code}")
def update_item(code: str, body: schemas.ItemIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    data = body.data()
    data.pop("item_code", None)  # codes are permanent; rename prefixes/categories instead
    out = inventory.update_item(ctx.db, ctx.user, code, data)
    ctx.db.commit()
    return out


@router.post("/items/{code}/retire")
def retire_item(code: str, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.set_active(ctx.db, ctx.user, code, False)
    ctx.db.commit()
    return out


@router.post("/items/{code}/move")
def move_item(code: str, body: schemas.MoveItemIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.move_item(ctx.db, ctx.user, code, body.other_code)
    ctx.db.commit()
    return out


@router.post("/items/{code}/restore")
def restore_item(code: str, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.set_active(ctx.db, ctx.user, code, True)
    ctx.db.commit()
    return out


# --------------------------------------------------------------------------- photos

_DATA_URL = re.compile(r"^data:image/[a-zA-Z0-9.+-]+;base64,(.+)$", re.S)


@router.post("/items/{code}/photo")
async def upload_photo(code: str, file: UploadFile = File(...), ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    limit = get_settings().max_photo_mb * 1024 * 1024
    raw = await file.read(limit + 1)
    if len(raw) > limit:
        raise DomainError(f"Image is too large (max {get_settings().max_photo_mb} MB).")
    out = inventory.save_photo(ctx.db, ctx.user, code, raw)
    ctx.db.commit()
    return out


@router.post("/items/{code}/photo-data")
def paste_photo(code: str, body: schemas.PhotoIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    """Ctrl+V paste / camera capture from the browser arrives as a data URL."""
    m = _DATA_URL.match(body.data_url)
    if not m:
        raise DomainError("Expected an image data URL.")
    try:
        raw = base64.b64decode(m.group(1), validate=False)
    except ValueError:
        raise DomainError("Image data is not valid base64.") from None
    out = inventory.save_photo(ctx.db, ctx.user, code, raw)
    ctx.db.commit()
    return out


@router.delete("/items/{code}/photo")
def delete_photo(code: str, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.delete_photo(ctx.db, ctx.user, code)
    ctx.db.commit()
    return out


@router.get("/photos/{filename}")
def get_photo(filename: str, ctx: Ctx = Depends(any_user)) -> Response:
    # Photos are behind login too (they can show lab layout / equipment).
    # File names are unique per upload, so the browser may cache them for a day.
    data = inventory.read_photo(filename)
    return Response(data, media_type="image/webp", headers={"Cache-Control": "private, max-age=86400"})


# --------------------------------------------------------------------------- item coding system


@router.get("/coding")
def coding(ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return inventory.coding_system(ctx.db)


@router.post("/coding/categories")
def add_category(body: schemas.CategoryIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.add_category(ctx.db, ctx.user, body.code, body.name)
    ctx.db.commit()
    return out


@router.put("/coding/categories/{code}")
def update_category(code: str, body: schemas.CategoryUpdate, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    cat = inventory.get_category(ctx.db, code)
    out = inventory.update_category(ctx.db, ctx.user, code, body.code or cat.code, body.name or cat.name)
    ctx.db.commit()
    return out


@router.delete("/coding/categories/{code}")
def delete_category(code: str, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.delete_category(ctx.db, ctx.user, code)
    ctx.db.commit()
    return out


@router.post("/coding/prefixes")
def add_prefix(body: schemas.PrefixIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.add_prefix(ctx.db, ctx.user, body.prefix, body.description)
    ctx.db.commit()
    return out


@router.put("/coding/prefixes/{prefix}")
def update_prefix(prefix: str, body: schemas.PrefixUpdate, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    pref = inventory.get_prefix(ctx.db, prefix)
    out = inventory.update_prefix(ctx.db, ctx.user, prefix, body.prefix or pref.prefix, body.description or pref.description)
    ctx.db.commit()
    return out


@router.delete("/coding/prefixes/{prefix}")
def delete_prefix(prefix: str, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = inventory.delete_prefix(ctx.db, ctx.user, prefix)
    ctx.db.commit()
    return out


# --------------------------------------------------------------------------- settings


@router.get("/settings")
def get_settings_route(ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return settings_service.get_all(ctx.db)


@router.put("/settings")
def put_settings(body: schemas.SettingsIn, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    data = body.data()
    if "units" in data:
        data["units"] = [u.strip().upper()[:20] for u in data["units"] if u and u.strip()] or settings_service.DEFAULTS["units"]
    out = settings_service.update(ctx.db, data)
    from ..services import audit

    audit.record(ctx.db, ctx.user, "settings.update", "settings", "", fields=sorted(data))
    ctx.db.commit()
    return out


__all__ = ["router", "Query"]
