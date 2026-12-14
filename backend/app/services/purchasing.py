"""Vendors and purchase orders.

PO lifecycle:  DRAFT -> ORDERED -> PARTIAL -> RECEIVED
                  \\________\\_______-> CANCELLED

Receiving writes one IN entry per received line (linked by po_line_id), so
stock, purchase value and the PO's progress all come from the same ledger.
The original app only allowed "receive everything at once"; partial deliveries
are normal in real labs, so here each line can be received in parts.
"""
from __future__ import annotations

import datetime as dt
import re
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from ..errors import Conflict, DomainError, NotFound
from ..models import PurchaseOrder, PurchaseOrderItem, Transaction, User, Vendor
from . import audit
from .common import ZERO, D, clean, money, normalize_date, num, optional_date
from .inventory import get_item
from .transactions import add_transaction, lock_items

# --------------------------------------------------------------------------- vendors

VENDOR_FIELDS = {
    "name": 200,
    "contact_person": 120,
    "mobile": 40,
    "email": 200,
    "address": 1000,
    "gstin": 30,
    "items_supplied": 1000,
    "remarks": 1000,
}


def vendor_dict(v: Vendor) -> dict[str, Any]:
    return {
        "id": v.id,
        "vendor_code": v.vendor_code,
        **{f: getattr(v, f) for f in VENDOR_FIELDS},
        "created_at": v.created_at.isoformat() if v.created_at else None,
    }


def list_vendors(db: Session) -> list[dict[str, Any]]:
    stats = {
        row[0]: (int(row[1]), money(row[2]))
        for row in db.execute(
            select(Transaction.vendor_id, func.count(), func.coalesce(func.sum(Transaction.total_value), 0))
            .where(Transaction.vendor_id.is_not(None), Transaction.tx_type == "IN")
            .group_by(Transaction.vendor_id)
        )
    }
    out = []
    for v in db.scalars(select(Vendor).order_by(Vendor.name)):
        d = vendor_dict(v)
        d["purchases"], d["purchase_value"] = stats.get(v.id, (0, 0.0))
        out.append(d)
    return out


def get_vendor(db: Session, vendor_id: int) -> Vendor:
    v = db.get(Vendor, vendor_id)
    if not v:
        raise NotFound(f"Vendor #{vendor_id} not found.")
    return v


def _next_vendor_code(db: Session) -> str:
    best = 0
    for code in db.scalars(select(Vendor.vendor_code)):
        m = re.fullmatch(r"VND-(\d+)", code or "")
        if m:
            best = max(best, int(m.group(1)))
    return f"VND-{best + 1:03d}"


def _apply_vendor(v: Vendor, payload: dict[str, Any]) -> None:
    for field, size in VENDOR_FIELDS.items():
        if field in payload and payload[field] is not None:
            setattr(v, field, clean(payload[field], size))
    if not v.name:
        raise DomainError("Vendor name is required.")
    if v.email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v.email):
        raise DomainError("Vendor email doesn't look valid.")
    v.gstin = (v.gstin or "").upper()


def create_vendor(db: Session, user: User | None, payload: dict[str, Any]) -> dict[str, Any]:
    code = clean(payload.get("vendor_code"), 30).upper() or _next_vendor_code(db)
    if db.scalar(select(Vendor).where(Vendor.vendor_code == code)):
        raise Conflict(f"Vendor code {code} already exists.")
    v = Vendor(vendor_code=code, name="")
    _apply_vendor(v, payload)
    db.add(v)
    db.flush()
    audit.record(db, user, "vendor.create", "vendor", code, name=v.name)
    return vendor_dict(v)


def update_vendor(db: Session, user: User | None, vendor_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    v = get_vendor(db, vendor_id)
    _apply_vendor(v, payload)
    db.flush()
    audit.record(db, user, "vendor.update", "vendor", v.vendor_code)
    return vendor_dict(v)


def delete_vendor(db: Session, user: User | None, vendor_id: int) -> dict[str, Any]:
    v = get_vendor(db, vendor_id)
    open_pos = db.scalar(
        select(func.count()).select_from(PurchaseOrder).where(
            PurchaseOrder.vendor_id == v.id, PurchaseOrder.status.in_(("DRAFT", "ORDERED", "PARTIAL"))
        )
    )
    if open_pos:
        raise DomainError(f"{v.name} has {open_pos} open purchase order(s). Close or cancel them first.")
    code = v.vendor_code
    db.delete(v)  # old transactions/POs keep the party name; vendor link becomes NULL
    db.flush()
    audit.record(db, user, "vendor.delete", "vendor", code)
    return {"deleted": code}


# --------------------------------------------------------------------------- purchase orders


def recompute_status(po: PurchaseOrder) -> None:
    """Derive ORDERED / PARTIAL / RECEIVED from what has actually arrived."""
    if po.status in ("DRAFT", "CANCELLED"):
        return
    lines = list(po.lines)
    received_any = any(Decimal(line.qty_received or 0) > 0 for line in lines)
    received_all = bool(lines) and all(Decimal(line.qty_received or 0) >= Decimal(line.qty_ordered) for line in lines)
    if received_all:
        po.status = "RECEIVED"
        po.received_date = po.received_date or dt.date.today()
    elif received_any:
        po.status = "PARTIAL"
        po.received_date = None
    else:
        po.status = "ORDERED"
        po.received_date = None


def po_dict(po: PurchaseOrder, with_lines: bool = True) -> dict[str, Any]:
    total = sum((Decimal(line.qty_ordered) * Decimal(line.unit_price or 0) for line in po.lines), ZERO)
    received_value = sum((Decimal(line.qty_received) * Decimal(line.unit_price or 0) for line in po.lines), ZERO)
    d: dict[str, Any] = {
        "id": po.id,
        "po_number": po.po_number,
        "vendor_id": po.vendor_id,
        "vendor_name": po.vendor.name if po.vendor else "",
        "vendor_code": po.vendor.vendor_code if po.vendor else "",
        "status": po.status,
        "order_date": po.order_date.isoformat() if po.order_date else None,
        "expected_date": po.expected_date.isoformat() if po.expected_date else None,
        "received_date": po.received_date.isoformat() if po.received_date else None,
        "notes": po.notes,
        "created_by": po.created_by,
        "created_at": po.created_at.isoformat() if po.created_at else None,
        "line_count": len(po.lines),
        "total_value": money(total),
        "received_value": money(received_value),
        "overdue": bool(
            po.expected_date and po.status in ("ORDERED", "PARTIAL") and po.expected_date < dt.date.today()
        ),
    }
    if with_lines:
        d["lines"] = [
            {
                "id": line.id,
                "item_id": line.item_id,
                "item_code": line.item.item_code,
                "item_name": line.item.item_name,
                "unit": line.item.unit,
                "qty_ordered": num(line.qty_ordered),
                "qty_received": num(line.qty_received),
                "qty_pending": num(max(ZERO, Decimal(line.qty_ordered) - Decimal(line.qty_received))),
                "unit_price": num(line.unit_price),
                "line_total": money(Decimal(line.qty_ordered) * Decimal(line.unit_price or 0)),
            }
            for line in po.lines
        ]
    return d


def list_pos(db: Session, status: str = "") -> list[dict[str, Any]]:
    q = select(PurchaseOrder).options(
        joinedload(PurchaseOrder.vendor),
        selectinload(PurchaseOrder.lines).joinedload(PurchaseOrderItem.item),
    ).order_by(PurchaseOrder.id.desc())
    status = clean(status).upper()
    if status == "OPEN":
        q = q.where(PurchaseOrder.status.in_(("DRAFT", "ORDERED", "PARTIAL")))
    elif status:
        q = q.where(PurchaseOrder.status == status)
    return [po_dict(po, with_lines=True) for po in db.scalars(q)]


def lock_po(db: Session, po_id: int) -> None:
    """Serialize receipts on one PO: a second receive waits here until the first commits.

    Postgres: SELECT ... FOR UPDATE on the PO row. SQLite needs nothing extra,
    every transaction already starts with BEGIN IMMEDIATE (see database.py).
    """
    if db.get_bind().dialect.name == "postgresql":
        db.execute(select(PurchaseOrder.id).where(PurchaseOrder.id == po_id).with_for_update())


def get_po(db: Session, po_id: int) -> PurchaseOrder:
    po = db.get(PurchaseOrder, po_id)
    if not po:
        raise NotFound(f"Purchase order #{po_id} not found.")
    return po


def _next_po_number(db: Session, on: dt.date) -> str:
    """PO-YYYYMM-NNN, same pattern as the original app."""
    stem = f"PO-{on:%Y%m}-"
    best = 0
    for number in db.scalars(select(PurchaseOrder.po_number).where(PurchaseOrder.po_number.like(f"{stem}%"))):
        m = re.fullmatch(re.escape(stem) + r"(\d+)", number)
        if m:
            best = max(best, int(m.group(1)))
    return f"{stem}{best + 1:03d}"


def _parse_lines(db: Session, raw_lines: Any) -> list[tuple[Any, Decimal, Decimal]]:
    if not isinstance(raw_lines, list) or not raw_lines:
        raise DomainError("Add at least one item to the purchase order.")
    merged: dict[int, list[Any]] = {}
    for idx, raw in enumerate(raw_lines, start=1):
        if not isinstance(raw, dict):
            raise DomainError(f"Line {idx} is invalid.")
        item = get_item(db, raw.get("item_code") or raw.get("item_id") or "", active_only=True)
        qty = D(raw.get("qty_ordered", raw.get("qty")), f"Line {idx} quantity")
        if qty <= 0:
            raise DomainError(f"Line {idx}: quantity must be greater than 0.")
        # Blank price -> use the item's price. An explicit 0 is kept (free sample).
        raw_price = raw.get("unit_price")
        blank_price = raw_price is None or (isinstance(raw_price, str) and raw_price.strip() in ("", "null"))
        price = D(raw_price, f"Line {idx} price")
        if price < 0:
            raise DomainError(f"Line {idx}: price can't be negative.")
        if item.id in merged:  # same item twice -> one line
            merged[item.id][1] += qty
            if not blank_price:
                merged[item.id][2] = price
        else:
            merged[item.id] = [item, qty, Decimal(item.unit_price or 0) if blank_price else price]
    return [tuple(v) for v in merged.values()]  # type: ignore[misc]


def _vendor_or_none(db: Session, vendor_id: Any) -> Vendor | None:
    if vendor_id in (None, "", 0, "0"):
        return None
    try:
        return get_vendor(db, int(vendor_id))
    except (TypeError, ValueError):
        raise DomainError("Invalid vendor.") from None


def create_po(db: Session, user: User | None, payload: dict[str, Any]) -> dict[str, Any]:
    vendor = _vendor_or_none(db, payload.get("vendor_id"))
    order_date = normalize_date(payload.get("order_date"))
    status = clean(payload.get("status") or "ORDERED").upper()
    if status not in ("DRAFT", "ORDERED"):
        raise DomainError("A new purchase order can start as DRAFT or ORDERED.")
    lines = _parse_lines(db, payload.get("lines") or payload.get("items"))

    # Number collisions (two people creating a PO at the same moment) are
    # retried inside a SAVEPOINT instead of failing the request.
    for _attempt in range(5):
        number = _next_po_number(db, order_date)
        try:
            with db.begin_nested():
                po = PurchaseOrder(
                    po_number=number,
                    vendor_id=vendor.id if vendor else None,
                    status=status,
                    order_date=order_date,
                    expected_date=optional_date(payload.get("expected_date")),
                    notes=clean(payload.get("notes"), 2000),
                    created_by=user.display_name if user else "system",
                )
                db.add(po)
                db.flush()
            break
        except IntegrityError:
            continue
    else:  # pragma: no cover - would need 5 simultaneous creators
        raise Conflict("Could not allocate a PO number, please retry.")

    for item, qty, price in lines:
        db.add(PurchaseOrderItem(po_id=po.id, item_id=item.id, qty_ordered=qty, unit_price=price))
    db.flush()
    db.refresh(po)
    audit.record(db, user, "po.create", "po", po.po_number, lines=len(lines), vendor=vendor.name if vendor else "")
    return po_dict(po)


def update_po(db: Session, user: User | None, po_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    """Edit header fields any time it's open; edit lines only before anything is received."""
    po = get_po(db, po_id)
    if po.status in ("RECEIVED", "CANCELLED"):
        raise DomainError(f"{po.po_number} is {po.status.lower()} and can't be edited.")
    if "vendor_id" in payload:
        vendor = _vendor_or_none(db, payload.get("vendor_id"))
        po.vendor_id = vendor.id if vendor else None
    if "expected_date" in payload:
        po.expected_date = optional_date(payload.get("expected_date"))
    if payload.get("order_date"):
        po.order_date = normalize_date(payload["order_date"])
    if "notes" in payload:
        po.notes = clean(payload.get("notes"), 2000)
    if payload.get("lines") is not None:
        if any(Decimal(line.qty_received) > 0 for line in po.lines):
            raise DomainError("Items were already received on this PO, so its lines can't be changed.")
        new_lines = _parse_lines(db, payload["lines"])
        for line in list(po.lines):
            db.delete(line)
        db.flush()
        for item, qty, price in new_lines:
            db.add(PurchaseOrderItem(po_id=po.id, item_id=item.id, qty_ordered=qty, unit_price=price))
    db.flush()
    db.refresh(po)
    audit.record(db, user, "po.update", "po", po.po_number)
    return po_dict(po)


def mark_ordered(db: Session, user: User | None, po_id: int) -> dict[str, Any]:
    po = get_po(db, po_id)
    if po.status != "DRAFT":
        raise DomainError(f"{po.po_number} is already {po.status.lower()}.")
    po.status = "ORDERED"
    db.flush()
    audit.record(db, user, "po.ordered", "po", po.po_number)
    return po_dict(po)


def receive_po(db: Session, user: User | None, po_id: int, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    """Receive some or all pending quantities. All IN entries go in one transaction.

    payload = {"received_date": "...", "lines": [{"line_id": 1, "qty": 5, "unit_price": 12.5}]}
    No "lines" -> receive everything that is still pending (original behaviour).
    """
    payload = payload or {}
    # Lock the PO row BEFORE reading it or its lines. Otherwise two people
    # receiving the same PO at once would both read qty_received from before the
    # other's commit and the delivery would be booked into stock twice.
    lock_po(db, po_id)
    po = get_po(db, po_id)
    if po.status not in ("ORDERED", "PARTIAL", "DRAFT"):
        raise DomainError(f"{po.po_number} is already {po.status.lower()}.")
    if po.status == "DRAFT":
        po.status = "ORDERED"  # receiving a draft implies it was ordered
    lock_items(db, [line.item_id for line in po.lines])
    rx_date = normalize_date(payload.get("received_date"))
    by_id = {line.id: line for line in po.lines}

    requested: list[tuple[PurchaseOrderItem, Decimal, Decimal]] = []
    if payload.get("lines"):
        for raw in payload["lines"]:
            line = by_id.get(int(raw.get("line_id") or 0))
            if not line:
                raise DomainError("A received line doesn't belong to this PO.")
            qty = D(raw.get("qty"), f"{line.item.item_code} quantity")
            if qty == 0:
                continue
            if qty < 0:
                raise DomainError("Received quantity can't be negative.")
            pending = Decimal(line.qty_ordered) - Decimal(line.qty_received)
            if qty > pending and not raw.get("allow_over"):
                raise DomainError(
                    f"{line.item.item_code}: only {num(pending)} pending on this PO, can't receive {num(qty)}."
                )
            price = D(raw.get("unit_price"), "Unit price") if raw.get("unit_price") not in (None, "") else Decimal(line.unit_price)
            requested.append((line, qty, price))
    else:
        for line in po.lines:
            pending = Decimal(line.qty_ordered) - Decimal(line.qty_received)
            if pending > 0:
                requested.append((line, pending, Decimal(line.unit_price)))
    if not requested:
        raise DomainError("Nothing to receive.")

    vendor_name = po.vendor.name if po.vendor else ""
    created = 0
    for line, qty, price in requested:
        add_transaction(
            db,
            user,
            {
                "tx_date": rx_date,
                "tx_type": "IN",
                "item_code": line.item.item_code,
                "quantity": qty,
                "project": "General",
                "unit_price": price,
                "party": vendor_name,
                "purpose": f"PO Received: {po.po_number}",
                "vendor_id": po.vendor_id,
                "po_id": po.id,
                "po_line_id": line.id,
            },
            record_audit=False,
            locked=True,
            active_only=False,
        )
        line.qty_received = Decimal(line.qty_received) + qty
        created += 1
    recompute_status(po)
    if po.status == "RECEIVED":
        po.received_date = rx_date
    db.flush()
    audit.record(db, user, "po.receive", "po", po.po_number, lines=created, status=po.status)
    return {**po_dict(po), "transactions_created": created}


def cancel_po(db: Session, user: User | None, po_id: int) -> dict[str, Any]:
    po = get_po(db, po_id)
    if po.status in ("RECEIVED", "CANCELLED"):
        raise DomainError(f"{po.po_number} is already {po.status.lower()}.")
    po.status = "CANCELLED"  # anything already received stays in stock
    db.flush()
    audit.record(db, user, "po.cancel", "po", po.po_number)
    return po_dict(po)


def delete_po(db: Session, user: User | None, po_id: int) -> dict[str, Any]:
    po = get_po(db, po_id)
    if any(Decimal(line.qty_received) > 0 for line in po.lines):
        raise DomainError(
            "Stock was received on this PO. Cancel it instead (or delete its IN entries first) so history stays correct."
        )
    number = po.po_number
    db.delete(po)
    db.flush()
    audit.record(db, user, "po.delete", "po", number)
    return {"deleted": number}


def po_from_shortages(db: Session, user: User | None, payload: dict[str, Any]) -> dict[str, Any]:
    """One click: turn the shortage list (or a chosen subset) into a draft PO for what is still to order."""
    from .boms import shortage_list, with_on_order

    wanted = {clean(c).upper() for c in (payload.get("item_codes") or []) if clean(c)}
    rows = with_on_order(db, shortage_list(db), pending_qty_by_item(db))
    # Only what's still missing: quantities already on an open PO aren't ordered twice.
    rows = [r for r in rows if r["still_to_order"] > 0 and (not wanted or r["item_code"] in wanted)]
    if not rows:
        raise DomainError("Nothing left to order: every shortage is already covered by an open PO.")
    return create_po(
        db,
        user,
        {
            "vendor_id": payload.get("vendor_id"),
            "status": "DRAFT",
            "order_date": payload.get("order_date"),
            "expected_date": payload.get("expected_date"),
            "notes": clean(payload.get("notes")) or "Created from shortage list",
            "lines": [{"item_code": r["item_code"], "qty_ordered": r["still_to_order"], "unit_price": r["unit_price"]} for r in rows],
        },
    )


def open_po_count(db: Session) -> int:
    return int(
        db.scalar(
            select(func.count()).select_from(PurchaseOrder).where(PurchaseOrder.status.in_(("DRAFT", "ORDERED", "PARTIAL")))
        )
        or 0
    )


def pending_qty_by_item(db: Session) -> dict[int, float]:
    """Quantity already on order (not yet received) per item - shown next to shortages."""
    out: dict[int, Decimal] = {}
    q = (
        select(PurchaseOrderItem)
        .join(PurchaseOrder, PurchaseOrder.id == PurchaseOrderItem.po_id)
        .where(PurchaseOrder.status.in_(("DRAFT", "ORDERED", "PARTIAL")))
    )
    for line in db.scalars(q):
        pending = Decimal(line.qty_ordered) - Decimal(line.qty_received)
        if pending > 0:
            out[line.item_id] = out.get(line.item_id, ZERO) + pending
    return {k: float(v) for k, v in out.items()}
