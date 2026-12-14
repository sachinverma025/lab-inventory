"""Items, the item-coding system (categories + prefixes) and stock maths.

Stock is never stored: current stock = opening stock + all IN - all OUT.
That is the same rule as the original app, and it means the ledger is always
the single source of truth (undoing a build simply deletes its OUT rows).
"""
from __future__ import annotations

import datetime as dt
import io
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, joinedload

from ..config import get_settings
from ..errors import Conflict, DomainError, NotFound
from ..models import Bom, BomItem, Category, Item, Prefix, Transaction, User
from ..storage import get_storage
from . import audit
from .common import (
    CATEGORY_RE,
    ITEM_CODE_RE,
    PREFIX_RE,
    ZERO,
    D,
    D_opt,
    clean,
    format_code,
    apply_order,
    money,
    next_line_order,
    num,
    stock_status,
)

# --------------------------------------------------------------------------- stock maths


def stock_totals(db: Session, item_ids: list[int] | None = None) -> dict[int, tuple[Decimal, Decimal]]:
    """{item_id: (total_in, total_out)} from the ledger, in one GROUP BY query."""
    q = select(
        Transaction.item_id,
        func.coalesce(func.sum(case((Transaction.tx_type == "IN", Transaction.quantity), else_=0)), 0),
        func.coalesce(func.sum(case((Transaction.tx_type == "OUT", Transaction.quantity), else_=0)), 0),
    ).group_by(Transaction.item_id)
    if item_ids is not None:
        if not item_ids:
            return {}
        q = q.where(Transaction.item_id.in_(item_ids))
    return {row[0]: (Decimal(str(row[1])), Decimal(str(row[2]))) for row in db.execute(q)}


def current_stock(db: Session, item: Item) -> Decimal:
    t_in, t_out = stock_totals(db, [item.id]).get(item.id, (ZERO, ZERO))
    return Decimal(item.opening_stock or 0) + t_in - t_out


def _bom_usage(db: Session) -> tuple[list[Bom], dict[int, dict[str, Decimal]]]:
    """All BOMs (in display order) and {item_id: {bom_name: qty_per_unit}}."""
    boms = list(db.scalars(select(Bom).order_by(Bom.sort_order, Bom.id)))
    names = {b.id: b.name for b in boms}
    usage: dict[int, dict[str, Decimal]] = {}
    for line in db.scalars(select(BomItem)):
        if line.bom_id in names:
            usage.setdefault(line.item_id, {})[names[line.bom_id]] = Decimal(line.qty_per_unit)
    return boms, usage


def photo_url(item: Item) -> str:
    return f"/api/photos/{item.photo_path}" if item.photo_path else ""


def inventory_rows(db: Session, include_inactive: bool = False, item_ids: list[int] | None = None) -> list[dict[str, Any]]:
    """The big inventory table: every item with live stock, status and BOM usage."""
    q = select(Item, Category).join(Category, Category.id == Item.category_id)
    if not include_inactive:
        q = q.where(Item.is_active.is_(True))
    if item_ids is not None:
        q = q.where(Item.id.in_(item_ids))
    q = q.order_by(Item.sort_order, Item.created_at, Item.item_code)
    rows = db.execute(q).all()

    totals = stock_totals(db, None if item_ids is None else item_ids)
    boms, usage = _bom_usage(db)
    planned = {b.name: int(b.planned_qty or 0) for b in boms}

    out: list[dict[str, Any]] = []
    for item, cat in rows:
        t_in, t_out = totals.get(item.id, (ZERO, ZERO))
        opening = Decimal(item.opening_stock or 0)
        current = opening + t_in - t_out
        min_s = None if item.min_stock is None else Decimal(item.min_stock)
        b_qtys = usage.get(item.id, {})
        used_in = [b.name for b in boms if b_qtys.get(b.name, ZERO) > 0]
        total_req = sum((planned[n] * b_qtys[n] for n in used_in), ZERO)
        shortage = max(ZERO, total_req - current)
        price = Decimal(item.unit_price or 0)
        out.append(
            {
                "id": item.id,
                "item_code": item.item_code,
                "item_name": item.item_name,
                "category_id": cat.id,
                "category_code": cat.code,
                "category_name": cat.name,
                "mfr_part_no": item.mfr_part_no,
                "unit": item.unit,
                "opening_stock": num(opening),
                "min_stock": num(min_s),
                "lab_location": item.lab_location,
                "unit_price": num(price),
                "remarks": item.remarks,
                "photo_path": item.photo_path,
                "photo_url": photo_url(item),
                "is_active": item.is_active,
                "sort_order": item.sort_order,
                "created_at": item.created_at.isoformat() if item.created_at else None,
                "total_in": num(t_in),
                "total_out": num(t_out),
                "current_stock": num(current),
                "stock_status": stock_status(current, min_s),
                "bom_qtys": {k: num(v) for k, v in b_qtys.items()},
                "used_in": ", ".join(used_in) if used_in else "-",
                "total_required": num(total_req),
                "shortage": num(shortage),
                "stock_value": money(max(current, ZERO) * price),
            }
        )
    return out


def item_row(db: Session, item: Item) -> dict[str, Any]:
    rows = inventory_rows(db, include_inactive=True, item_ids=[item.id])
    return rows[0]


# --------------------------------------------------------------------------- lookups


def get_item(db: Session, code_or_id: str | int, active_only: bool = False) -> Item:
    if isinstance(code_or_id, int):
        item = db.get(Item, code_or_id)
    else:
        item = db.scalar(select(Item).where(Item.item_code == clean(code_or_id).upper()))
    if not item or (active_only and not item.is_active):
        raise NotFound(f"Item '{code_or_id}' not found{' in active inventory' if active_only else ''}.")
    return item


def get_category(db: Session, code: str) -> Category:
    cat = db.scalar(select(Category).where(Category.code == clean(code).upper()))
    if not cat:
        raise NotFound(f"Category '{code}' not found.")
    return cat


def get_prefix(db: Session, prefix: str) -> Prefix:
    p = db.scalar(select(Prefix).where(Prefix.prefix == clean(prefix).upper()))
    if not p:
        raise NotFound(f"Prefix '{prefix}' not found.")
    return p


# --------------------------------------------------------------------------- coding system


def _max_used_seqs(db: Session) -> dict[str, int]:
    """Compute highest numeric suffix per prefix in a single query."""
    best: dict[str, int] = {}
    for code in db.scalars(select(Item.item_code)):
        if "-" not in code:
            continue
        pref, suffix = code.rsplit("-", 1)
        if suffix.isdigit():
            val = int(suffix)
            if val > best.get(pref, 0):
                best[pref] = val
    return best


def coding_system(db: Session) -> dict[str, Any]:
    cats = list(db.scalars(select(Category).order_by(Category.code)))
    item_counts = dict(
        db.execute(
            select(Item.category_id, func.count()).where(Item.is_active.is_(True)).group_by(Item.category_id)
        ).all()
    )
    used_seqs = _max_used_seqs(db)
    prefixes = []
    for p in db.scalars(select(Prefix).options(joinedload(Prefix.category)).order_by(Prefix.prefix)):
        seq = max(int(p.next_seq), used_seqs.get(p.prefix, 0) + 1)
        prefixes.append(
            {
                "id": p.id,
                "prefix": p.prefix,
                "cat_code": p.category.code,
                "category_name": p.category.name,
                "description": p.description,
                "next_seq": seq,
                "next_code": format_code(p.prefix, seq),
            }
        )
    return {
        "categories": [
            {"id": c.id, "code": c.code, "name": c.name, "item_count": int(item_counts.get(c.id, 0))} for c in cats
        ],
        "prefixes": prefixes,
    }


def add_category(db: Session, user: User | None, code: str, name: str) -> dict[str, Any]:
    code, name = clean(code).upper(), clean(name, 120)
    if not CATEGORY_RE.match(code):
        raise DomainError("Category code must be exactly 3 letters (e.g. CON, MEC).")
    if not name:
        raise DomainError("Category name is required.")
    if db.scalar(select(Category).where(Category.code == code)):
        raise Conflict(f"Category '{code}' already exists.")
    cat = Category(code=code, name=name)
    db.add(cat)
    db.flush()
    audit.record(db, user, "category.create", "category", code, name=name)
    return {"id": cat.id, "code": code, "name": name}


def _validate_prefix(db: Session, prefix: str) -> Category:
    if not PREFIX_RE.match(prefix):
        raise DomainError("Prefix must be in CAT-SUB format, letters/digits only (e.g. CON-JST).")
    cat = db.scalar(select(Category).where(Category.code == prefix[:3]))
    if not cat:
        raise DomainError(f"Category '{prefix[:3]}' does not exist. Add the category first.")
    return cat


def add_prefix(db: Session, user: User | None, prefix: str, description: str) -> dict[str, Any]:
    prefix, description = clean(prefix).upper(), clean(description, 200)
    cat = _validate_prefix(db, prefix)
    if not description:
        raise DomainError("Prefix description is required.")
    if db.scalar(select(Prefix).where(Prefix.prefix == prefix)):
        raise Conflict(f"Prefix '{prefix}' already exists.")
    db.add(Prefix(prefix=prefix, category_id=cat.id, description=description, next_seq=1))
    db.flush()
    audit.record(db, user, "prefix.create", "prefix", prefix, description=description)
    return next(p for p in coding_system(db)["prefixes"] if p["prefix"] == prefix)


def _rename_prefix(db: Session, pref: Prefix, new_prefix: str, description: str) -> list[tuple[str, str]]:
    """Rename a prefix and every item code that uses it. Returns the renamed (old, new) codes."""
    new_cat = _validate_prefix(db, new_prefix)
    if not description:
        raise DomainError("Prefix description is required.")
    old_prefix = pref.prefix
    pref.description = description
    pref.category_id = new_cat.id
    if new_prefix == old_prefix:
        return []
    if db.scalar(select(Prefix).where(Prefix.prefix == new_prefix)):
        raise Conflict(f"Prefix '{new_prefix}' already exists.")

    items = list(db.scalars(select(Item).where(Item.item_code.startswith(f"{old_prefix}-", autoescape=True))))
    pairs = [(it, it.item_code, f"{new_prefix}-{it.item_code[len(old_prefix) + 1:]}") for it in items]
    moving = {it.id for it, _, _ in pairs}
    for _, _, new_code in pairs:
        clash = db.scalar(select(Item).where(Item.item_code == new_code))
        if clash and clash.id not in moving:
            raise Conflict(f"Cannot rename prefix: item code '{new_code}' already exists.")

    pref.prefix = new_prefix
    # Two passes through a temporary name so codes can swap without hitting the UNIQUE index.
    for it, _, _ in pairs:
        it.item_code = f"__tmp__{it.id}"
    db.flush()
    for it, _, new_code in pairs:
        it.item_code = new_code
        it.category_id = new_cat.id  # items follow their prefix into the new category
    db.flush()
    return [(old_code, new_code) for _, old_code, new_code in pairs]


def update_prefix(db: Session, user: User | None, old_prefix: str, new_prefix: str, description: str) -> dict[str, Any]:
    pref = get_prefix(db, old_prefix)
    old = pref.prefix
    new = clean(new_prefix).upper() or old
    renamed = _rename_prefix(db, pref, new, clean(description, 200))
    audit.record(db, user, "prefix.update", "prefix", new, old=old, renamed_items=len(renamed))
    return next(p for p in coding_system(db)["prefixes"] if p["prefix"] == new)


def update_category(db: Session, user: User | None, old_code: str, new_code: str, name: str) -> dict[str, Any]:
    cat = get_category(db, old_code)
    old = cat.code
    new = clean(new_code).upper() or old
    name = clean(name, 120)
    if not CATEGORY_RE.match(new):
        raise DomainError("Category code must be exactly 3 letters (e.g. CON, MEC).")
    if not name:
        raise DomainError("Category name is required.")
    cat.name = name
    if new != old:
        if db.scalar(select(Category).where(Category.code == new)):
            raise Conflict(f"Category '{new}' already exists.")
        cat.code = new
        db.flush()
        # Prefixes like OLD-XYZ become NEW-XYZ (and their items are re-coded).
        for pref in list(db.scalars(select(Prefix).where(Prefix.category_id == cat.id))):
            if pref.prefix.startswith(f"{old}-"):
                _rename_prefix(db, pref, f"{new}-{pref.prefix.split('-', 1)[1]}", pref.description)
    db.flush()
    audit.record(db, user, "category.update", "category", new, old=old, name=name)
    return {"id": cat.id, "old_code": old, "code": new, "name": name}


def delete_prefix(db: Session, user: User | None, prefix: str) -> dict[str, Any]:
    pref = get_prefix(db, prefix)
    in_use = db.scalar(
        select(func.count()).select_from(Item).where(
            Item.is_active.is_(True), Item.item_code.startswith(f"{pref.prefix}-", autoescape=True)
        )
    )
    if in_use:
        raise DomainError(f"Cannot delete prefix '{pref.prefix}': {in_use} active item(s) use this prefix.")
    db.delete(pref)
    db.flush()
    audit.record(db, user, "prefix.delete", "prefix", pref.prefix)
    return {"deleted": pref.prefix}


def delete_category(db: Session, user: User | None, code: str) -> dict[str, Any]:
    cat = get_category(db, code)
    in_use = db.scalar(select(func.count()).select_from(Item).where(Item.category_id == cat.id, Item.is_active.is_(True)))
    if in_use:
        raise DomainError(f"Cannot delete category '{cat.code}': {in_use} active item(s) belong to this category.")
    retired = db.scalar(select(func.count()).select_from(Item).where(Item.category_id == cat.id))
    if retired:
        raise DomainError(
            f"Cannot delete category '{cat.code}': {retired} retired item(s) still belong to it "
            "(their history must be kept). Rename the category instead."
        )
    prefixes = list(db.scalars(select(Prefix).where(Prefix.category_id == cat.id)))
    for p in prefixes:
        db.delete(p)
    db.delete(cat)
    db.flush()
    audit.record(db, user, "category.delete", "category", cat.code, prefixes_deleted=len(prefixes))
    return {"deleted": cat.code, "prefixes_deleted": len(prefixes)}


# --------------------------------------------------------------------------- items


def _reserve_code(db: Session, raw_code: str) -> str:
    """Codes are never duplicated or reused, even after an item is retired."""
    code = clean(raw_code).upper()
    if not code:
        raise DomainError("Item Code is required.")
    if not ITEM_CODE_RE.match(code):
        raise DomainError("Item Code may only contain letters, digits and - _ . + /")
    if db.scalar(select(Item.id).where(Item.item_code == code)):
        raise Conflict(f"Item Code '{code}' already exists! Codes can never be duplicated or reused.")
    parts = code.split("-")
    if len(parts) == 3 and parts[2].isdigit():
        pref = db.scalar(select(Prefix).where(Prefix.prefix == f"{parts[0]}-{parts[1]}"))
        if pref and int(parts[2]) >= int(pref.next_seq):
            pref.next_seq = int(parts[2]) + 1
    return code


def _apply_item_fields(db: Session, item: Item, payload: dict[str, Any], creating: bool) -> None:
    def has(key: str) -> bool:
        return creating or key in payload

    if has("item_name"):
        name = clean(payload.get("item_name"), 200)
        if not name:
            raise DomainError("Item Name is required.")
        item.item_name = name
    if has("mfr_part_no"):
        item.mfr_part_no = clean(payload.get("mfr_part_no"), 120)
    if has("unit"):
        item.unit = clean(payload.get("unit"), 20).upper() or "PCS"
    if has("opening_stock"):
        item.opening_stock = D(payload.get("opening_stock"), "Opening Stock")
    if has("min_stock"):
        ms = D_opt(payload.get("min_stock"), "Minimum Stock")
        if ms is not None and ms < 0:
            raise DomainError("Minimum Stock can't be negative.")
        item.min_stock = ms
    if has("lab_location"):
        item.lab_location = clean(payload.get("lab_location"), 120)
    if has("unit_price"):
        price = D(payload.get("unit_price"), "Unit Price")
        if price < 0:
            raise DomainError("Unit Price can't be negative.")
        item.unit_price = price
    if has("remarks"):
        item.remarks = clean(payload.get("remarks"), 2000)


def _sync_bom_qtys(db: Session, item: Item, bom_qtys: dict[str, Any]) -> None:
    """Set this item's qty-per-unit in each named BOM (0 removes it)."""
    for bom_name, raw in (bom_qtys or {}).items():
        bom = db.scalar(select(Bom).where(func.lower(Bom.name) == clean(bom_name).lower()))
        if not bom:
            continue
        qty = D(raw, f"Qty per {bom_name}")
        if qty < 0:
            raise DomainError(f"Qty per {bom.name} can't be negative.")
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


def create_item(db: Session, user: User | None, payload: dict[str, Any]) -> dict[str, Any]:
    code = _reserve_code(db, payload.get("item_code", ""))
    cat_code = clean(payload.get("category_code")).upper() or (code.split("-")[0] if "-" in code else "")
    cat = db.scalar(select(Category).where(Category.code == cat_code))
    if not cat:
        raise DomainError(f"Unknown category code '{cat_code}'. Add it in Item Coding System first.")
    max_order = db.scalar(select(func.coalesce(func.max(Item.sort_order), 0))) or 0
    item = Item(item_code=code, category_id=cat.id, sort_order=int(max_order) + 1, is_active=True)
    _apply_item_fields(db, item, payload, creating=True)
    db.add(item)
    db.flush()
    _sync_bom_qtys(db, item, payload.get("bom_qtys") or {})
    audit.record(db, user, "item.create", "item", code, name=item.item_name)
    return item_row(db, item)


def update_item(db: Session, user: User | None, code: str, payload: dict[str, Any]) -> dict[str, Any]:
    item = get_item(db, code)
    if "category_code" in payload and clean(payload.get("category_code")):
        cat = db.scalar(select(Category).where(Category.code == clean(payload["category_code"]).upper()))
        if not cat:
            raise DomainError(f"Unknown category code '{payload['category_code']}'. Add it in Item Coding System first.")
        item.category_id = cat.id
    _apply_item_fields(db, item, payload, creating=False)
    db.flush()
    if "bom_qtys" in payload:
        _sync_bom_qtys(db, item, payload.get("bom_qtys") or {})
    audit.record(db, user, "item.update", "item", item.item_code, fields=sorted(k for k in payload if k != "bom_qtys"))
    return item_row(db, item)


def set_active(db: Session, user: User | None, code: str, active: bool) -> dict[str, Any]:
    """Retire (soft-delete) or bring back an item. Retired codes are never reused."""
    item = get_item(db, code)
    item.is_active = active
    db.flush()
    audit.record(db, user, "item.restore" if active else "item.retire", "item", item.item_code)
    return item_row(db, item)


def move_item(db: Session, user: User | None, code: str, other_code: str) -> dict[str, Any]:
    """Swap the list position of two items (the ▲/▼ buttons on Inventory Master).

    The page sends the neighbour the user actually sees, so moving works the
    same with or without filters. Older data can have duplicate sort_order
    values (default 0), so the whole list is first renumbered 1..n in its
    current order, which makes the swap always visible.
    """
    item = get_item(db, code)
    other = get_item(db, other_code)
    if item.id == other.id:
        raise DomainError("Pick a different item to swap places with.")
    every = list(db.scalars(select(Item).order_by(Item.sort_order, Item.created_at, Item.item_code)))
    if len({i.sort_order for i in every}) != len(every):
        for n, it in enumerate(every, start=1):
            it.sort_order = n
    item.sort_order, other.sort_order = other.sort_order, item.sort_order
    db.flush()
    audit.record(db, user, "item.move", "item", item.item_code, swapped_with=other.item_code)
    return item_row(db, item)


def reorder_items(db: Session, user: User | None, codes: list[str]) -> dict[str, Any]:
    """Drag & drop on Inventory Master: `codes` = the rows shown, in their new order."""
    every = list(db.scalars(select(Item).order_by(Item.sort_order, Item.created_at, Item.item_code)))
    by_code = {i.item_code.upper(): i for i in every}
    wanted = []
    for c in codes:
        it = by_code.get(str(c).strip().upper())
        if not it:
            raise NotFound(f"Item {c} not found.")
        wanted.append(it)
    if apply_order(every, wanted):
        db.flush()
        audit.record(db, user, "item.reorder", "item", "", count=len(wanted))
    return {"ok": True, "count": len(wanted)}


# --------------------------------------------------------------------------- photos

PHOTO_MAX_DIM = 1600


def save_photo(db: Session, user: User | None, code: str, raw: bytes) -> dict[str, Any]:
    """Validate an uploaded image with Pillow, shrink it and store it as WebP.

    Re-encoding (instead of saving the bytes as-is) strips EXIF/GPS metadata and
    guarantees the file really is an image, whatever its extension claimed.
    """
    from PIL import Image, ImageOps, UnidentifiedImageError

    item = get_item(db, code)
    settings = get_settings()
    if not raw:
        raise DomainError("Image data is empty.")
    if len(raw) > settings.max_photo_mb * 1024 * 1024:
        raise DomainError(f"Image is too large (max {settings.max_photo_mb} MB).")
    try:
        Image.MAX_IMAGE_PIXELS = 60_000_000  # refuse decompression bombs
        with Image.open(io.BytesIO(raw)) as img:
            if img.format not in {"JPEG", "PNG", "WEBP", "GIF", "BMP", "MPO"}:
                raise DomainError("Unsupported image format. Use JPG, PNG, WEBP, GIF or BMP.")
            img = ImageOps.exif_transpose(img)
            img.thumbnail((PHOTO_MAX_DIM, PHOTO_MAX_DIM))
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            buf = io.BytesIO()
            img.save(buf, format="WEBP", quality=85, method=4)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise DomainError("That file isn't a readable image.") from None

    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in item.item_code)
    stamp = dt.datetime.now().strftime("%Y%m%d%H%M%S%f")
    filename = f"{safe}_{stamp}.webp"
    get_storage().put(f"photos/{filename}", buf.getvalue(), "image/webp")

    old = item.photo_path
    item.photo_path = filename
    db.flush()
    audit.record(db, user, "item.photo", "item", item.item_code)
    if old and old != filename:
        remove_photo_file(old)
    return item_row(db, item)


def delete_photo(db: Session, user: User | None, code: str) -> dict[str, Any]:
    item = get_item(db, code)
    old = item.photo_path
    item.photo_path = ""
    db.flush()
    if old:
        remove_photo_file(old)
    audit.record(db, user, "item.photo_delete", "item", item.item_code)
    return item_row(db, item)


PHOTO_NAME_RE = re.compile(r"^[A-Za-z0-9_\-]{1,180}\.(webp|jpg|jpeg|png)$")


def remove_photo_file(filename: str) -> None:
    if not PHOTO_NAME_RE.match(filename or ""):
        return
    try:
        get_storage().delete(f"photos/{filename}")
    except Exception:  # an orphaned old photo is harmless; never fail the save over it
        pass


def read_photo(filename: str) -> bytes:
    if not PHOTO_NAME_RE.match(filename or ""):
        raise NotFound("Photo not found.")
    try:
        return get_storage().get(f"photos/{filename}")
    except NotFound:
        raise NotFound("Photo not found.") from None


# --------------------------------------------------------------------------- item history


def item_history(db: Session, code: str, limit: int = 200) -> dict[str, Any]:
    from .transactions import tx_dict

    item = get_item(db, code)
    txs = db.scalars(
        select(Transaction).where(Transaction.item_id == item.id).order_by(Transaction.tx_date.desc(), Transaction.id.desc()).limit(limit)
    ).all()
    lines = db.execute(
        select(Bom.name, BomItem.qty_per_unit).join(Bom, Bom.id == BomItem.bom_id).where(BomItem.item_id == item.id)
    ).all()
    return {
        "item": item_row(db, item),
        "transactions": [tx_dict(t) for t in txs],
        "boms": [{"name": n, "qty_per_unit": num(q)} for n, q in lines],
    }
