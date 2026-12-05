"""/api/transactions, /api/boms, /api/builds, /api/shortages"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from .. import schemas
from ..deps import Ctx, any_user, manager, operator
from ..errors import DomainError
from ..services import boms, settings_service, transactions

router = APIRouter(prefix="/api", tags=["stock"])


def _negative_allowed(ctx: Ctx, requested: bool) -> bool:
    """Pushing stock below zero is a deliberate override.

    Managers/admins may do it per entry; operators only if the lab has switched
    on 'allow negative stock' in Settings.
    """
    if not requested:
        return False
    if ctx.can("manager") or settings_service.get(ctx.db, "allow_negative_stock"):
        return True
    raise DomainError("Only a manager can issue more than what's in stock.", status_code=403)


# --------------------------------------------------------------------------- transactions


@router.get("/transactions")
def list_transactions(
    ctx: Ctx = Depends(any_user),
    type: str = Query("", max_length=3),
    item_code: str = Query("", max_length=60),
    project: str = Query("", max_length=60),
    crpa: str = Query("", max_length=60),
    build_id: int | None = None,
    po_id: int | None = None,
    date_from: str = Query("", max_length=20),
    date_to: str = Query("", max_length=20),
    search: str = Query("", max_length=100),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    return transactions.list_transactions(
        ctx.db,
        {
            "type": type, "item_code": item_code, "project": project or crpa, "build_id": build_id, "po_id": po_id,
            "date_from": date_from, "date_to": date_to, "search": search, "limit": limit, "offset": offset,
        },
    )


@router.post("/transactions")
def add_transaction(body: schemas.TransactionIn, ctx: Ctx = Depends(operator)) -> dict[str, Any]:
    data = body.data()
    allow = _negative_allowed(ctx, data.pop("allow_negative", False))
    if data.get("crpa") and not data.get("project"):
        data["project"] = data.pop("crpa")
    data.pop("crpa", None)
    tx = transactions.add_transaction(ctx.db, ctx.user, data, allow_negative=allow)
    ctx.db.commit()
    return transactions.tx_dict(tx)


@router.delete("/transactions/{tx_id}")
def delete_transaction(tx_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = transactions.delete_transaction(ctx.db, ctx.user, tx_id)
    ctx.db.commit()
    return out


# --------------------------------------------------------------------------- BOMs


@router.get("/boms")
def list_boms(ctx: Ctx = Depends(any_user)) -> list[dict[str, Any]]:
    return boms.list_boms(ctx.db)


@router.post("/boms")
def create_bom(body: schemas.BomIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = boms.create_bom(ctx.db, ctx.user, body.name, body.description, body.clone_from)
    ctx.db.commit()
    return out


@router.put("/boms/{bom_id}/order")
def reorder_lines(bom_id: int, body: schemas.CodeOrder, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = boms.reorder_bom_lines(ctx.db, ctx.user, bom_id, body.codes)
    ctx.db.commit()
    return out


@router.put("/boms/order")
def reorder(body: schemas.BomOrder, ctx: Ctx = Depends(manager)) -> list[dict[str, Any]]:
    out = boms.reorder_boms(ctx.db, ctx.user, body.ids)
    ctx.db.commit()
    return out


@router.put("/boms/plan")
def set_plans(body: schemas.PlanIn, ctx: Ctx = Depends(manager)) -> list[dict[str, Any]]:
    """Set planned build quantities for several BOMs at once."""
    for bom_id, qty in body.plans.items():
        boms.update_bom(ctx.db, ctx.user, int(bom_id), {"planned_qty": qty})
    ctx.db.commit()
    return boms.list_boms(ctx.db)


@router.get("/boms/{bom_id}")
def get_bom(bom_id: int, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return boms.bom_detail(ctx.db, boms.get_bom(ctx.db, bom_id))


@router.put("/boms/{bom_id}")
def update_bom(bom_id: int, body: schemas.BomUpdate, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = boms.update_bom(ctx.db, ctx.user, bom_id, body.data())
    ctx.db.commit()
    return out


@router.delete("/boms/{bom_id}")
def delete_bom(bom_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = boms.delete_bom(ctx.db, ctx.user, bom_id)
    ctx.db.commit()
    return out


@router.put("/boms/{bom_id}/items")
def set_bom_item(bom_id: int, body: schemas.BomLineIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = boms.set_bom_item(ctx.db, ctx.user, bom_id, body.item_code, body.qty_per_unit)
    ctx.db.commit()
    return out


@router.post("/boms/{bom_id}/build")
def build(bom_id: int, body: schemas.BuildIn, ctx: Ctx = Depends(operator)) -> dict[str, Any]:
    out = boms.execute_build(
        ctx.db, ctx.user, bom_id, body.qty, body.notes, allow_negative=_negative_allowed(ctx, body.allow_negative)
    )
    ctx.db.commit()  # all OUT rows + the build log land together, or not at all
    return out


# --------------------------------------------------------------------------- builds & shortages


@router.get("/builds")
def build_logs(ctx: Ctx = Depends(any_user), bom_id: int | None = None, limit: int = Query(100, ge=1, le=1000)) -> list[dict[str, Any]]:
    return boms.build_logs(ctx.db, limit=limit, bom_id=bom_id)


@router.delete("/builds/{build_id}")
def undo_build(build_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = boms.undo_build(ctx.db, ctx.user, build_id)
    ctx.db.commit()
    return out


@router.get("/shortages")
def shortages(ctx: Ctx = Depends(any_user)) -> list[dict[str, Any]]:
    from ..services.purchasing import pending_qty_by_item

    return boms.with_on_order(ctx.db, boms.shortage_list(ctx.db), pending_qty_by_item(ctx.db))
