"""The stock ledger: IN / OUT movements."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session, joinedload

from ..errors import DomainError, NotFound
from ..models import Item, PurchaseOrder, PurchaseOrderItem, Transaction, User, Vendor
from . import audit
from .common import ZERO, D, clean, money, normalize_date, num, optional_date
from .inventory import current_stock, get_item, stock_totals


def lock_items(db: Session, item_ids: list[int]) -> None:
    """Serialize concurrent stock changes on the same items.

    Postgres: row locks (SELECT ... FOR UPDATE) - a second build of the same
    BOM waits until the first commits, then sees the reduced stock.
    SQLite: a no-op UPDATE grabs the database write lock up front, which has
    the same effect for a single-file database.
    """
    if not item_ids:
        return
    ids = sorted(set(item_ids))  # consistent order avoids deadlocks
    if db.get_bind().dialect.name == "postgresql":
        db.execute(select(Item.id).where(Item.id.in_(ids)).order_by(Item.id).with_for_update())
    else:
        db.execute(update(Item).where(Item.id.in_(ids)).values(sort_order=Item.sort_order))


def tx_dict(t: Transaction) -> dict[str, Any]:
    return {
        "id": t.id,
        "tx_date": t.tx_date.isoformat(),
        "tx_type": t.tx_type,
        "item_id": t.item_id,
        "item_code": t.item.item_code if t.item else "",
        "item_name": t.item.item_name if t.item else "",
        "unit": t.item.unit if t.item else "",
        "quantity": num(t.quantity),
        "project": t.project,
        "crpa": t.project,  # old name, kept so old exports/scripts still make sense
        "unit_price": num(t.unit_price),
        "total_value": money(t.total_value),
        "party": t.party,
        "purpose": t.purpose,
        "entered_by": t.entered_by,
        "user_id": t.user_id,
        "vendor_id": t.vendor_id,
        "po_id": t.po_id,
        "build_id": t.build_id,
        "created_at": t.created_at.isoformat() if t.created_at else None,
    }


def add_transaction(
    db: Session,
    user: User | None,
    payload: dict[str, Any],
    *,
    allow_negative: bool = False,
    entered_by: str | None = None,
    record_audit: bool = True,
    locked: bool = False,
    active_only: bool = True,
) -> Transaction:
    tx_type = clean(payload.get("tx_type")).upper()
    if tx_type not in ("IN", "OUT"):
        raise DomainError("Transaction type must be IN or OUT.")
    item = get_item(db, payload.get("item_code") or payload.get("item_id") or "", active_only=active_only)
    qty = D(payload.get("quantity"), "Quantity")
    if qty <= 0:
        raise DomainError("Quantity must be greater than 0.")
    price = D(payload.get("unit_price"), "Unit Price")
    if price < 0:
        raise DomainError("Unit Price can't be negative.")

    if tx_type == "OUT" and not allow_negative:
        if not locked:
            lock_items(db, [item.id])
        available = current_stock(db, item)
        if available < qty:
            raise DomainError(
                f"Only {num(available)} {item.unit} of {item.item_code} in stock, can't issue {num(qty)}. "
                "Ask a manager to allow negative stock if this is intended."
            )

    vendor_id = payload.get("vendor_id")
    if vendor_id and not db.get(Vendor, vendor_id):
        vendor_id = None
    tx = Transaction(
        tx_date=normalize_date(payload.get("tx_date")),
        tx_type=tx_type,
        item_id=item.id,
        quantity=qty,
        project=clean(payload.get("project", payload.get("crpa")), 60),
        unit_price=price,
        total_value=(qty * price).quantize(Decimal("0.01")),
        party=clean(payload.get("party"), 200),
        purpose=clean(payload.get("purpose"), 1000),
        entered_by=clean(entered_by if entered_by is not None else (user.display_name if user else ""), 120),
        user_id=user.id if user else None,
        vendor_id=vendor_id,
        po_id=payload.get("po_id"),
        po_line_id=payload.get("po_line_id"),
        build_id=payload.get("build_id"),
    )
    db.add(tx)
    # A purchase at a known price becomes the item's latest unit price (original behaviour).
    if tx_type == "IN" and price > 0:
        item.unit_price = price
    db.flush()
    if record_audit:
        audit.record(db, user, f"tx.{tx_type.lower()}", "item", item.item_code, qty=qty, tx_id=tx.id)
    return tx


def list_transactions(db: Session, filters: dict[str, Any]) -> dict[str, Any]:
    q = select(Transaction).join(Item, Item.id == Transaction.item_id)
    tx_type = clean(filters.get("type")).upper()
    if tx_type in ("IN", "OUT"):
        q = q.where(Transaction.tx_type == tx_type)
    if filters.get("item_code"):
        q = q.where(Item.item_code == clean(filters["item_code"]).upper())
    if filters.get("project"):
        q = q.where(Transaction.project == clean(filters["project"]))
    if filters.get("build_id"):
        q = q.where(Transaction.build_id == int(filters["build_id"]))
    if filters.get("po_id"):
        q = q.where(Transaction.po_id == int(filters["po_id"]))
    d_from = optional_date(filters.get("date_from"))
    d_to = optional_date(filters.get("date_to"))
    if d_from:
        q = q.where(Transaction.tx_date >= d_from)
    if d_to:
        q = q.where(Transaction.tx_date <= d_to)
    search = clean(filters.get("search"), 100).lower()
    if search:
        like = f"%{search}%"
        q = q.where(
            or_(
                func.lower(Item.item_code).like(like),
                func.lower(Item.item_name).like(like),
                func.lower(Transaction.purpose).like(like),
                func.lower(Transaction.party).like(like),
                func.lower(Transaction.entered_by).like(like),
                func.lower(Transaction.project).like(like),
            )
        )
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    limit = max(1, min(int(filters.get("limit") or 100), 1000))
    offset = max(0, int(filters.get("offset") or 0))
    rows = db.scalars(
        q.options(joinedload(Transaction.item))
        .order_by(Transaction.tx_date.desc(), Transaction.id.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return {"total": int(total), "limit": limit, "offset": offset, "rows": [tx_dict(t) for t in rows]}


def delete_transaction(db: Session, user: User | None, tx_id: int) -> dict[str, Any]:
    tx = db.get(Transaction, tx_id)
    if not tx:
        raise NotFound("Transaction not found.")
    if tx.build_id:
        raise DomainError(
            f"This entry belongs to 1-click build #{tx.build_id}. Undo the whole build instead, "
            "so the BOM history stays consistent."
        )
    if tx.tx_type == "IN" and tx.item:
        # Deleting a receipt must not leave stock negative behind people's backs.
        lock_items(db, [tx.item_id])
        if current_stock(db, tx.item) - Decimal(tx.quantity) < 0:
            raise DomainError(
                f"Deleting this IN entry would make {tx.item.item_code} stock negative "
                "(some of it was already issued)."
            )
    if tx.po_line_id:
        line = db.get(PurchaseOrderItem, tx.po_line_id)
        if line:
            line.qty_received = max(ZERO, Decimal(line.qty_received) - Decimal(tx.quantity))
            po = line.po
            from .purchasing import recompute_status

            recompute_status(po)
    info = tx_dict(tx)
    db.delete(tx)
    db.flush()
    audit.record(db, user, "tx.delete", "item", info["item_code"], tx=info)
    return {"deleted": tx_id}


def recent(db: Session, limit: int = 12) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(Transaction)
        .options(joinedload(Transaction.item))
        .order_by(Transaction.tx_date.desc(), Transaction.id.desc())
        .limit(limit)
    ).all()
    return [tx_dict(t) for t in rows]


def tx_stats(db: Session) -> dict[str, Any]:
    from sqlalchemy import case

    row = db.execute(
        select(
            func.coalesce(func.sum(case((Transaction.tx_type == "IN", 1), else_=0)), 0),
            func.coalesce(func.sum(case((Transaction.tx_type == "OUT", 1), else_=0)), 0),
            func.coalesce(func.sum(case((Transaction.tx_type == "IN", Transaction.total_value), else_=0)), 0),
        )
    ).one()
    return {"in_count": int(row[0]), "out_count": int(row[1]), "purchase_value": money(row[2])}


__all__ = ["add_transaction", "list_transactions", "delete_transaction", "tx_dict", "lock_items", "stock_totals", "PurchaseOrder"]
