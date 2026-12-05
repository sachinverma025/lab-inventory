"""/api/vendors, /api/purchase-orders"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from .. import schemas
from ..deps import Ctx, any_user, manager, operator
from ..errors import DomainError
from ..services import purchasing

router = APIRouter(prefix="/api", tags=["purchasing"])


@router.get("/vendors")
def list_vendors(ctx: Ctx = Depends(any_user)) -> list[dict[str, Any]]:
    return purchasing.list_vendors(ctx.db)


@router.post("/vendors")
def create_vendor(body: schemas.VendorIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.create_vendor(ctx.db, ctx.user, body.data())
    ctx.db.commit()
    return out


@router.put("/vendors/{vendor_id}")
def update_vendor(vendor_id: int, body: schemas.VendorIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    data = body.data()
    data.pop("vendor_code", None)
    out = purchasing.update_vendor(ctx.db, ctx.user, vendor_id, data)
    ctx.db.commit()
    return out


@router.delete("/vendors/{vendor_id}")
def delete_vendor(vendor_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.delete_vendor(ctx.db, ctx.user, vendor_id)
    ctx.db.commit()
    return out


@router.get("/purchase-orders")
def list_pos(ctx: Ctx = Depends(any_user), status: str = Query("", max_length=20)) -> list[dict[str, Any]]:
    return purchasing.list_pos(ctx.db, status)


@router.post("/purchase-orders")
def create_po(body: schemas.POIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.create_po(ctx.db, ctx.user, body.data())
    ctx.db.commit()
    return out


@router.post("/purchase-orders/from-shortages")
def po_from_shortages(body: schemas.FromShortagesIn, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.po_from_shortages(ctx.db, ctx.user, body.data())
    ctx.db.commit()
    return out


@router.get("/purchase-orders/{po_id}")
def get_po(po_id: int, ctx: Ctx = Depends(any_user)) -> dict[str, Any]:
    return purchasing.po_dict(purchasing.get_po(ctx.db, po_id))


@router.put("/purchase-orders/{po_id}")
def update_po(po_id: int, body: schemas.POUpdate, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.update_po(ctx.db, ctx.user, po_id, body.data())
    ctx.db.commit()
    return out


@router.post("/purchase-orders/{po_id}/order")
def mark_ordered(po_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.mark_ordered(ctx.db, ctx.user, po_id)
    ctx.db.commit()
    return out


@router.post("/purchase-orders/{po_id}/receive")
def receive(po_id: int, body: schemas.ReceiveIn | None = None, ctx: Ctx = Depends(operator)) -> dict[str, Any]:
    data = body.data() if body else {}
    # Receiving more than was ordered is an override, like negative stock: managers only.
    if any((line or {}).get("allow_over") for line in data.get("lines") or []) and not ctx.can("manager"):
        raise DomainError("Only a manager can receive more than the ordered quantity.", status_code=403)
    out = purchasing.receive_po(ctx.db, ctx.user, po_id, data)
    ctx.db.commit()  # every IN entry of this delivery commits together
    return out


@router.post("/purchase-orders/{po_id}/cancel")
def cancel(po_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.cancel_po(ctx.db, ctx.user, po_id)
    ctx.db.commit()
    return out


@router.delete("/purchase-orders/{po_id}")
def delete_po(po_id: int, ctx: Ctx = Depends(manager)) -> dict[str, Any]:
    out = purchasing.delete_po(ctx.db, ctx.user, po_id)
    ctx.db.commit()
    return out
