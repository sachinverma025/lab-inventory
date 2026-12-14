"""BOMs (any product/assembly, not just NR4 / NR4+4 / NR8) and 1-click builds."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..errors import Conflict, DomainError, NotFound
from ..models import Bom, BomItem, BuildLog, Item, Transaction, User
from . import audit
from .common import ZERO, D, apply_order, clean, next_line_order, num
from .inventory import get_item, inventory_rows
from .transactions import add_transaction, lock_items


def get_bom(db: Session, bom_id: int) -> Bom:
    bom = db.get(Bom, bom_id)
    if not bom:
        raise NotFound(f"BOM #{bom_id} not found.")
    return bom


def find_bom_by_name(db: Session, name: str) -> Bom | None:
    return db.scalar(select(Bom).where(func.lower(Bom.name) == clean(name).lower()))


def _validate_name(name: str) -> str:
    name = clean(name, 60)
    if not name:
        raise DomainError("BOM / Product name is required (e.g. NR12).")
    return name


def _all_bom_lines(db: Session) -> dict[int, list[tuple[BomItem, Item]]]:
    grouped: dict[int, list[tuple[BomItem, Item]]] = {}
    for line, item in db.execute(
        select(BomItem, Item)
        .join(Item, Item.id == BomItem.item_id)
        .order_by(BomItem.sort_order, Item.sort_order, Item.created_at, Item.item_code)
    ).all():
        grouped.setdefault(line.bom_id, []).append((line, item))
    return grouped


def bom_detail(
    db: Session,
    bom: Bom,
    inv: dict[int, dict[str, Any]] | None = None,
    lines: list[tuple[BomItem, Item]] | None = None,
) -> dict[str, Any]:
    """BOM with every component's live stock, shortage and 'can make' count."""
    if inv is None:
        inv = {r["id"]: r for r in inventory_rows(db)}
    planned = int(bom.planned_qty or 0)
    if lines is None:
        lines = db.execute(
            select(BomItem, Item)
            .join(Item, Item.id == BomItem.item_id)
            .where(BomItem.bom_id == bom.id)
            .order_by(BomItem.sort_order, Item.sort_order, Item.created_at, Item.item_code)
        ).all()

    items: list[dict[str, Any]] = []
    # Retired parts used to be silently skipped here, so a build didn't deduct
    # them and "can make" ignored them. Now they are reported and block builds.
    retired: list[dict[str, Any]] = []
    max_can_make: int | None = None
    items_short = 0
    items_blocking = 0  # parts without enough stock for even ONE unit
    for line, item in lines:
        if not item.is_active:
            retired.append(
                {"item_code": item.item_code, "item_name": item.item_name, "qty_per_unit": num(Decimal(line.qty_per_unit))}
            )
            continue
        row = inv.get(item.id)
        if not row:
            continue
        qty_per = Decimal(line.qty_per_unit)
        required = planned * qty_per
        current = Decimal(str(row["current_stock"]))
        shortage = max(ZERO, required - current)
        can_make = int(current // qty_per) if current > 0 and qty_per > 0 else 0
        max_can_make = can_make if max_can_make is None else min(max_can_make, can_make)
        if shortage > 0:
            items_short += 1
        if can_make == 0:
            items_blocking += 1
        items.append(
            {
                "sr": len(items) + 1,
                "line_id": line.id,
                "item_id": item.id,
                "item_code": item.item_code,
                "item_name": item.item_name,
                "category_name": row["category_name"],
                "unit": item.unit,
                "qty_per_unit": num(qty_per),
                "required_total": num(required),
                "current_stock": num(current),
                "shortage": num(shortage),
                "can_make": can_make,
                # SHORT = not enough for the planned qty; NOT ENOUGH = can't make even 1 unit.
                "status": "SHORT" if shortage > 0 else ("NOT ENOUGH" if can_make == 0 else "OK"),
                "lab_location": item.lab_location,
                "unit_price": row["unit_price"],
                "line_cost": round(float(qty_per) * float(row["unit_price"] or 0), 2),
                "remarks": item.remarks,
                "photo_url": row["photo_url"],
            }
        )
    return {
        "id": bom.id,
        "bom_id": bom.id,
        "name": bom.name,
        "crpa": bom.name,
        "description": bom.description,
        "planned_qty": planned,
        "sort_order": bom.sort_order,
        "total_bom_items": len(items),
        "bom_items": len(items),
        "items_short": items_short,
        "items_blocking": items_blocking,
        "max_buildable": 0 if retired else (max_can_make or 0),
        "unit_cost": round(sum(i["line_cost"] for i in items), 2),
        "status": _bom_status(retired, items, items_short, max_can_make),
        "retired_items": retired,
        "items": items,
    }


def _bom_status(retired: list, items: list, items_short: int, max_can_make: int | None) -> str:
    """READY TO BUILD only when at least one unit can really be built from stock right now."""
    if retired:
        return "RETIRED ITEMS"
    if not items:
        return "EMPTY"
    if items_short > 0:
        return "SHORTAGE"  # not enough for the planned quantity
    if not max_can_make:
        return "CAN'T BUILD"  # nothing planned, but some part is missing for even 1 unit
    return "READY TO BUILD"


def all_bom_details(db: Session, inv: dict[int, dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    if inv is None:
        inv = {r["id"]: r for r in inventory_rows(db)}
    lines_by_bom = _all_bom_lines(db)
    return [
        bom_detail(db, bom, inv, lines_by_bom.get(bom.id, []))
        for bom in db.scalars(select(Bom).order_by(Bom.sort_order, Bom.id))
    ]


def list_boms(db: Session, inv: dict[int, dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    out = []
    for d in all_bom_details(db, inv):
        d.pop("items")
        out.append(d)
    return out


def create_bom(db: Session, user: User | None, name: str, description: str = "", clone_from: int | None = None) -> dict[str, Any]:
    name = _validate_name(name)
    if find_bom_by_name(db, name):
        raise Conflict(f"BOM '{name}' already exists.")
    max_ord = db.scalar(select(func.coalesce(func.max(Bom.sort_order), 0))) or 0
    bom = Bom(name=name, description=clean(description, 200), planned_qty=0, sort_order=int(max_ord) + 1)
    db.add(bom)
    db.flush()
    if clone_from:
        src = get_bom(db, int(clone_from))
        for line in src.lines:
            db.add(BomItem(bom_id=bom.id, item_id=line.item_id, qty_per_unit=line.qty_per_unit, sort_order=line.sort_order))
        db.flush()
    audit.record(db, user, "bom.create", "bom", name, clone_from=clone_from)
    return bom_detail(db, bom)


def update_bom(db: Session, user: User | None, bom_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    bom = get_bom(db, bom_id)
    old = bom.name
    if payload.get("name") is not None and clean(payload["name"]):
        new_name = _validate_name(payload["name"])
        dup = find_bom_by_name(db, new_name)
        if dup and dup.id != bom.id:
            raise Conflict(f"BOM '{new_name}' already exists.")
        bom.name = new_name
    if payload.get("description") is not None:
        bom.description = clean(payload["description"], 200)
    if payload.get("planned_qty") is not None:
        try:
            bom.planned_qty = max(0, int(payload["planned_qty"]))
        except (TypeError, ValueError):
            raise DomainError("Planned quantity must be a whole number.") from None
    db.flush()
    audit.record(db, user, "bom.update", "bom", bom.name, old_name=old, planned_qty=bom.planned_qty)
    return bom_detail(db, bom)


def delete_bom(db: Session, user: User | None, bom_id: int) -> dict[str, Any]:
    bom = get_bom(db, bom_id)
    name = bom.name
    db.delete(bom)  # lines cascade; build logs keep their name snapshot
    db.flush()
    audit.record(db, user, "bom.delete", "bom", name)
    return {"deleted": name}


def set_bom_item(db: Session, user: User | None, bom_id: int, item_code: str, qty_per_unit: Any) -> dict[str, Any]:
    bom = get_bom(db, bom_id)
    qty = D(qty_per_unit, "Qty per unit")
    if qty < 0:
        raise DomainError("Qty per unit can't be negative.")
    # Retired items can't be added, but they can be removed (qty 0) from a BOM.
    item = get_item(db, item_code, active_only=qty > 0)
    line = db.scalar(select(BomItem).where(BomItem.bom_id == bom.id, BomItem.item_id == item.id))
    if qty == 0:
        if line:
            db.delete(line)
    elif line:
        line.qty_per_unit = qty
    else:
        top = db.scalar(select(func.max(BomItem.sort_order)).where(BomItem.bom_id == bom.id))
        db.add(BomItem(bom_id=bom.id, item_id=item.id, qty_per_unit=qty, sort_order=next_line_order(top)))
    db.flush()
    audit.record(db, user, "bom.line", "bom", bom.name, item=item.item_code, qty=qty)
    return bom_detail(db, bom)


def reorder_bom_lines(db: Session, user: User | None, bom_id: int, item_codes: list[str]) -> dict[str, Any]:
    """Drag & drop inside one BOM: `item_codes` = its lines in the new order."""
    bom = get_bom(db, bom_id)
    current = [
        line
        for line, _item in db.execute(
            select(BomItem, Item)
            .join(Item, Item.id == BomItem.item_id)
            .where(BomItem.bom_id == bom.id)
            .order_by(BomItem.sort_order, Item.sort_order, Item.created_at, Item.item_code)
        ).all()
    ]
    by_code = {line.item.item_code.upper(): line for line in current}
    wanted = []
    for c in item_codes:
        line = by_code.get(str(c).strip().upper())
        if not line:
            raise NotFound(f"{c} is not in BOM {bom.name}.")
        wanted.append(line)
    if apply_order(current, wanted):
        db.flush()
        audit.record(db, user, "bom.line_reorder", "bom", bom.name, count=len(wanted))
    return bom_detail(db, bom)


def reorder_boms(db: Session, user: User | None, ids: list[int]) -> list[dict[str, Any]]:
    for idx, bom_id in enumerate(ids, start=1):
        bom = db.get(Bom, int(bom_id))
        if bom:
            bom.sort_order = idx
    db.flush()
    audit.record(db, user, "bom.reorder", "bom", "", order=ids)
    return list_boms(db)


# --------------------------------------------------------------------------- 1-click build


def execute_build(
    db: Session,
    user: User | None,
    bom_id: int,
    qty_built: Any,
    notes: str = "",
    allow_negative: bool = False,
) -> dict[str, Any]:
    """Deduct one BOM's components for N built units, as ONE atomic change.

    Fix for the original bug: every OUT row is written in the caller's single
    transaction. If any line fails, the route's session is rolled back and no
    OUT entry is left behind.
    """
    try:
        qty_built = int(qty_built)
    except (TypeError, ValueError):
        raise DomainError("Build quantity must be a whole number.") from None
    if qty_built <= 0:
        raise DomainError("Build quantity must be at least 1.")
    bom = get_bom(db, bom_id)

    item_ids = [line.item_id for line in bom.lines]
    lock_items(db, item_ids)  # concurrent builds/issues of the same parts wait here
    detail = bom_detail(db, bom)
    if detail["retired_items"]:
        codes = ", ".join(r["item_code"] for r in detail["retired_items"])
        raise DomainError(
            f"{bom.name} uses retired item(s): {codes}. Restore them, or remove them from the BOM, before building."
        )
    if not detail["items"]:
        raise DomainError(f"No BOM items configured for {bom.name}.")

    short = []
    for it in detail["items"]:
        needed = Decimal(str(it["qty_per_unit"])) * qty_built
        available = Decimal(str(it["current_stock"]))
        if available < needed:
            short.append({"item_code": it["item_code"], "item_name": it["item_name"], "needed": num(needed), "available": num(available)})
    if short and not allow_negative:
        names = ", ".join(f"{s['item_code']} (need {s['needed']}, have {s['available']})" for s in short[:5])
        more = f" and {len(short) - 5} more" if len(short) > 5 else ""
        raise DomainError(f"Insufficient stock for {len(short)} item(s): {names}{more}")

    who = user.display_name if user else "system"
    notes = clean(notes, 1000)
    log = BuildLog(bom_id=bom.id, bom_name=bom.name, qty_built=qty_built, built_by=who, user_id=user.id if user else None, notes=notes)
    db.add(log)
    db.flush()

    purpose = f"1-Click Build: {qty_built}x {bom.name}" + (f" - {notes}" if notes else "")
    for it in detail["items"]:
        add_transaction(
            db,
            user,
            {
                "tx_type": "OUT",
                "item_code": it["item_code"],
                "quantity": Decimal(str(it["qty_per_unit"])) * qty_built,
                "project": bom.name,
                "unit_price": 0,
                "purpose": purpose,
                "build_id": log.id,
            },
            allow_negative=True,  # already checked above, under lock
            record_audit=False,
            locked=True,
        )
    audit.record(db, user, "build.create", "bom", bom.name, build_id=log.id, qty=qty_built, short=len(short))
    return {
        "build_log_id": log.id,
        "bom_id": bom.id,
        "crpa": bom.name,
        "qty_built": qty_built,
        "transactions_created": len(detail["items"]),
        "short_items_warning": short,
    }


def build_logs(db: Session, limit: int = 100, bom_id: int | None = None) -> list[dict[str, Any]]:
    counts = dict(
        db.execute(
            select(Transaction.build_id, func.count()).where(Transaction.build_id.is_not(None)).group_by(Transaction.build_id)
        ).all()
    )
    q = select(BuildLog).order_by(BuildLog.id.desc()).limit(limit)
    if bom_id:
        q = q.where(BuildLog.bom_id == bom_id)
    return [
        {
            "id": b.id,
            "bom_id": b.bom_id,
            "crpa": b.bom_name,
            "bom_name": b.bom_name,
            "qty_built": b.qty_built,
            "built_by": b.built_by,
            "notes": b.notes,
            "created_at": b.created_at.isoformat() if b.created_at else None,
            "tx_count": int(counts.get(b.id, 0)),
        }
        for b in db.scalars(q)
    ]


def undo_build(db: Session, user: User | None, build_id: int) -> dict[str, Any]:
    """Undo a build: delete the log and every OUT row it created, atomically."""
    log = db.get(BuildLog, build_id)
    if not log:
        raise NotFound(f"Build log #{build_id} not found.")
    removed = db.execute(delete(Transaction).where(Transaction.build_id == build_id)).rowcount or 0
    db.delete(log)
    db.flush()
    audit.record(db, user, "build.undo", "bom", log.bom_name, build_id=build_id, qty=log.qty_built)
    return {"deleted_build_log_id": build_id, "crpa": log.bom_name, "qty_built": int(log.qty_built), "transactions_deleted": int(removed)}


def shortage_list(db: Session, items: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """What to buy: planned BOM builds and minimum-stock levels, consolidated per item.

    shortage    = parts missing for the planned builds (same formula as the original app)
    reorder_qty = how far stock is below its minimum level right now
    to_buy      = enough to finish every planned build AND still have the minimum
                  left over afterwards: total_required + min_stock - current_stock
    An item is listed when to_buy > 0.
    """
    out = []
    for item in inventory_rows(db) if items is None else items:
        current = float(item["current_stock"])
        min_s = float(item["min_stock"] or 0)
        required = float(item["total_required"])
        to_buy = round(max(0.0, required + min_s - current), 4)
        if to_buy <= 0:
            continue
        reorder = round(max(0.0, min_s - current), 4)
        reasons = []
        if item["shortage"] > 0:
            reasons.append("BOM plan")
        if reorder > 0:
            reasons.append("Below minimum")
        if not reasons:  # builds would eat into the minimum
            reasons.append("Keeps minimum after builds")
        out.append(
            {
                "sr": len(out) + 1,
                "item_id": item["id"],
                "item_code": item["item_code"],
                "item_name": item["item_name"],
                "category_name": item["category_name"],
                "unit": item["unit"],
                "current_stock": item["current_stock"],
                "min_stock": item["min_stock"],
                "total_required": item["total_required"],
                "shortage": item["shortage"],
                "reorder_qty": reorder,
                "to_buy": to_buy,
                "reason": " + ".join(reasons),
                "used_in": item["used_in"],
                "unit_price": item["unit_price"],
                "est_cost": round(to_buy * float(item["unit_price"] or 0), 2),
                "lab_location": item["lab_location"],
            }
        )
    return out


def with_on_order(db: Session, rows: list[dict[str, Any]], on_order: dict[int, float]) -> list[dict[str, Any]]:
    """Add what's already on open POs, and what is still left to order after that."""
    for r in rows:
        r["on_order"] = on_order.get(r["item_id"], 0.0)
        r["still_to_order"] = max(0.0, round(r["to_buy"] - r["on_order"], 4))
    return rows
