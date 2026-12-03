"""Import data from the ORIGINAL desktop app (Bottle + SQLite), so nobody loses
their existing inventory when they move to this version.

Accepted uploads:
  * the old database file   data/lab_inventory.db   (items, stock, BOMs, POs...)
  * a .zip of the old "data" folder   (same, plus item photos)

What happens to old concepts:
  * NR4 / NR4+4 / NR8 columns on items -> real BOMs (exactly like the old app's
    own ensure_boms_synced migration did), if the file has no BOM tables yet.
  * old "staff users" (just names in a dropdown, no passwords) -> kept as the
    "Entered By" text on every old entry. They are NOT turned into logins;
    the admin invites real users from the Users page.
  * old item photos -> re-encoded to WebP like new uploads.
"""
from __future__ import annotations

import datetime as dt
import io
import re
import sqlite3
import tempfile
import zipfile
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..errors import DomainError
from ..models import (
    PO_STATUSES,
    Bom,
    BomItem,
    BuildLog,
    Category,
    Item,
    Prefix,
    PurchaseOrder,
    PurchaseOrderItem,
    Transaction,
    User,
    Vendor,
)
from . import audit, backup, settings_service
from .common import ZERO, normalize_date

LEGACY_BOM_COLUMNS = [("NR4", "NR4 CRPA Assembly", "qty_nr4"), ("NR4+4", "NR4+4 CRPA Assembly", "qty_nr4_4"), ("NR8", "NR8 CRPA Assembly", "qty_nr8")]
SQLITE_MAGIC = b"SQLite format 3\x00"


# --------------------------------------------------------------------------- reading the upload


def _extract(filename: str, raw: bytes, workdir: Path) -> tuple[Path, dict[str, bytes]]:
    """Return (path to the old .db file, {photo filename: bytes})."""
    photos: dict[str, bytes] = {}
    if raw[:16] == SQLITE_MAGIC:
        db_path = workdir / "legacy.db"
        db_path.write_bytes(raw)
        return db_path, photos
    if not zipfile.is_zipfile(io.BytesIO(raw)):
        raise DomainError("Upload the old lab_inventory.db file, or a .zip of the old 'data' folder.")
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        if sum(i.file_size for i in zf.infolist()) > backup.MAX_UNZIPPED:
            raise DomainError("Zip is too large once unpacked.")
        db_entries = [i for i in zf.infolist() if Path(i.filename).name == "lab_inventory.db"]
        if not db_entries:
            raise DomainError("No lab_inventory.db found inside the zip.")
        db_entry = min(db_entries, key=lambda i: len(i.filename))  # the top-most one, not a backup copy
        db_path = workdir / "legacy.db"
        db_path.write_bytes(zf.read(db_entry))
        # A WAL file next to it may hold the newest changes; keep it if present.
        wal = db_entry.filename + "-wal"
        if wal in zf.namelist():
            (workdir / "legacy.db-wal").write_bytes(zf.read(wal))
        for info in zf.infolist():
            parts = Path(info.filename).parts
            if len(parts) >= 2 and parts[-2] == "photos" and not info.is_dir():
                photos[parts[-1]] = zf.read(info)
    if db_path.read_bytes()[:16] != SQLITE_MAGIC:
        raise DomainError("lab_inventory.db inside the zip isn't a SQLite database.")
    return db_path, photos


def _rows(conn: sqlite3.Connection, table: str) -> list[dict[str, Any]]:
    exists = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
    if not exists:
        return []
    cur = conn.execute(f'SELECT * FROM "{table}"')  # table names come from our own constant list
    names = [d[0] for d in cur.description]
    return [dict(zip(names, r)) for r in cur.fetchall()]


def _dec(v: Any) -> Decimal:
    try:
        return Decimal(str(round(float(v or 0), 4)))
    except (TypeError, ValueError):
        return ZERO


def _date(v: Any, warn: list[str], ctx: str) -> dt.date | None:
    if v in (None, ""):
        return None
    try:
        return normalize_date(str(v))
    except DomainError:
        warn.append(f"{ctx}: unreadable date '{v}' replaced with today.")
        return dt.date.today()


def _datetime(v: Any) -> dt.datetime:
    try:
        return dt.datetime.fromisoformat(str(v)) if v else dt.datetime.now()
    except ValueError:
        return dt.datetime.now()


def _s(v: Any, n: int = 1000) -> str:
    return ("" if v is None else str(v)).strip()[:n]


# --------------------------------------------------------------------------- import


def import_legacy(db: Session, user: User | None, filename: str, raw: bytes, replace: bool = False) -> dict[str, Any]:
    if not raw:
        raise DomainError("The uploaded file is empty.")
    if not backup.is_empty(db):
        if not replace:
            raise DomainError(
                "This app already has inventory data. Tick 'replace existing data' to overwrite it "
                "(a backup is taken first), or import into a fresh install."
            )
        backup.create_backup(db, user, "pre_legacy_import")
        for model in reversed(backup.TABLES):
            if model.__tablename__ != "settings":
                db.execute(delete(model.__table__))
        db.flush()

    with tempfile.TemporaryDirectory() as tmp:
        db_path, photos = _extract(filename, raw, Path(tmp))
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        try:
            conn.execute("PRAGMA trusted_schema = OFF")  # an uploaded file must not run triggers/views code
            conn.execute("PRAGMA query_only = ON")
            src = {t: _rows(conn, t) for t in (
                "categories", "prefixes", "items", "vendors", "purchase_orders", "purchase_order_items",
                "transactions", "build_plans", "boms", "bom_items", "build_logs", "settings",
            )}
        except sqlite3.DatabaseError as exc:
            raise DomainError(f"Couldn't read the old database: {exc}") from None
        finally:
            conn.close()

    if not src["items"] and not src["categories"]:
        raise DomainError("The old database has no categories or items, nothing to import.")
    return _load(db, user, src, photos)


def _load(db: Session, user: User | None, src: dict[str, list[dict[str, Any]]], photos: dict[str, bytes]) -> dict[str, Any]:
    warn: list[str] = []
    counts: dict[str, int] = {}

    # Categories & prefixes ---------------------------------------------------
    cat_ids: dict[str, int] = {}

    def category(code: str, name: str = "") -> int:
        code = _s(code, 3).upper() or "GEN"
        if code not in cat_ids:
            c = Category(code=code, name=_s(name, 120) or code)
            db.add(c)
            db.flush()
            cat_ids[code] = c.id
        return cat_ids[code]

    for r in src["categories"]:
        category(r.get("code"), r.get("name"))
    for r in src["prefixes"]:
        db.add(
            Prefix(
                prefix=_s(r.get("prefix"), 40).upper(),
                category_id=category(r.get("cat_code")),
                description=_s(r.get("description"), 200),
                next_seq=max(1, int(r.get("next_seq") or 1)),
            )
        )
    db.flush()
    counts["categories"], counts["prefixes"] = len(cat_ids), len(src["prefixes"])

    # Items ----------------------------------------------------------------
    item_ids: dict[str, int] = {}
    item_photo: dict[int, str] = {}
    for r in src["items"]:
        code = _s(r.get("item_code"), 60).upper()
        if not code or code in item_ids:
            continue
        cat_code = _s(r.get("category_code")) or code.split("-")[0]
        it = Item(
            item_code=code,
            item_name=_s(r.get("item_name"), 200) or code,
            category_id=category(cat_code),
            mfr_part_no=_s(r.get("mfr_part_no"), 120),
            unit=_s(r.get("unit"), 20).upper() or "PCS",
            opening_stock=_dec(r.get("opening_stock")),
            min_stock=None if r.get("min_stock") in (None, "") else _dec(r.get("min_stock")),
            lab_location=_s(r.get("lab_location"), 120),
            unit_price=_dec(r.get("unit_price")),
            remarks=_s(r.get("remarks"), 2000),
            sort_order=int(r.get("sort_order") or 0),
            is_active=bool(int(r.get("is_active", 1) or 0)),
            created_at=_datetime(r.get("created_at")),
        )
        db.add(it)
        db.flush()
        item_ids[code] = it.id
        if r.get("photo_path"):
            item_photo[it.id] = Path(str(r["photo_path"])).name
    counts["items"] = len(item_ids)

    # Vendors --------------------------------------------------------------
    vendor_ids: dict[str, int] = {}
    for r in src["vendors"]:
        code = _s(r.get("vendor_id"), 30).upper()
        if not code or code in vendor_ids:
            continue
        v = Vendor(
            vendor_code=code,
            name=_s(r.get("name"), 200) or code,
            contact_person=_s(r.get("contact_person"), 120),
            mobile=_s(r.get("mobile"), 40),
            email=_s(r.get("email"), 200),
            address=_s(r.get("address")),
            gstin=_s(r.get("gstin"), 30).upper(),
            items_supplied=_s(r.get("items_supplied")),
            remarks=_s(r.get("remarks")),
            created_at=_datetime(r.get("created_at")),
        )
        db.add(v)
        db.flush()
        vendor_ids[code] = v.id
    counts["vendors"] = len(vendor_ids)

    # BOMs (new-style tables, or derived from the old NR4/NR4+4/NR8 columns) ---
    bom_ids: dict[int, int] = {}
    bom_by_name: dict[str, int] = {}
    if src["boms"]:
        for r in sorted(src["boms"], key=lambda r: (r.get("sort_order") or 0, r.get("bom_id") or 0)):
            name = _s(r.get("name"), 60)
            if not name or name.lower() in bom_by_name:
                continue
            b = Bom(name=name, description=_s(r.get("description"), 200), planned_qty=int(r.get("planned_qty") or 0),
                    sort_order=int(r.get("sort_order") or 0), created_at=_datetime(r.get("created_at")))
            db.add(b)
            db.flush()
            bom_ids[int(r["bom_id"])] = b.id
            bom_by_name[name.lower()] = b.id
        for r in src["bom_items"]:
            b_id = bom_ids.get(int(r.get("bom_id") or 0))
            i_id = item_ids.get(_s(r.get("item_code")).upper())
            q = _dec(r.get("qty_per_unit"))
            if b_id and i_id and q > 0:
                db.add(BomItem(bom_id=b_id, item_id=i_id, qty_per_unit=q))
    elif src["items"]:
        plans = {r.get("crpa"): int(r.get("planned_qty") or 0) for r in src["build_plans"]}
        for order, (name, desc, col) in enumerate(LEGACY_BOM_COLUMNS, start=1):
            b = Bom(name=name, description=desc, planned_qty=plans.get(name, 0), sort_order=order)
            db.add(b)
            db.flush()
            bom_by_name[name.lower()] = b.id
            for r in src["items"]:
                q = _dec(r.get(col))
                i_id = item_ids.get(_s(r.get("item_code")).upper())
                if i_id and q > 0:
                    db.add(BomItem(bom_id=b.id, item_id=i_id, qty_per_unit=q))
        warn.append("Old NR4 / NR4+4 / NR8 quantities were converted into BOMs.")
    db.flush()
    counts["boms"] = len(bom_by_name)

    build_ids: dict[int, int] = {}
    for r in src["build_logs"]:
        name = _s(r.get("crpa"), 60)
        bl = BuildLog(bom_id=bom_by_name.get(name.lower()), bom_name=name or "?", qty_built=int(r.get("qty_built") or 0),
                      built_by=_s(r.get("built_by"), 120), notes=_s(r.get("notes")), created_at=_datetime(r.get("created_at")))
        db.add(bl)
        db.flush()
        build_ids[int(r["id"])] = bl.id
    counts["build_logs"] = len(build_ids)

    # Purchase orders --------------------------------------------------------
    po_ids: dict[int, int] = {}
    line_for: dict[tuple[int, int], int] = {}
    for r in src["purchase_orders"]:
        status = _s(r.get("status")).upper()
        if status not in PO_STATUSES:
            status = "ORDERED"
        po = PurchaseOrder(
            po_number=_s(r.get("po_number"), 40),
            vendor_id=vendor_ids.get(_s(r.get("vendor_id")).upper()),
            status=status,
            order_date=_date(r.get("order_date"), warn, "PO") or dt.date.today(),
            expected_date=_date(r.get("expected_date"), warn, "PO"),
            received_date=_date(r.get("received_date"), warn, "PO"),
            notes=_s(r.get("notes"), 2000),
            created_by=_s(r.get("created_by"), 120),
            created_at=_datetime(r.get("created_at")),
        )
        db.add(po)
        db.flush()
        po_ids[int(r["po_id"])] = po.id
    for r in src["purchase_order_items"]:
        p_id = po_ids.get(int(r.get("po_id") or 0))
        i_id = item_ids.get(_s(r.get("item_code")).upper())
        q = _dec(r.get("qty_ordered"))
        if not (p_id and i_id and q > 0):
            continue
        line = PurchaseOrderItem(po_id=p_id, item_id=i_id, qty_ordered=q, unit_price=_dec(r.get("unit_price")),
                                 qty_received=_dec(r.get("qty_received")))
        db.add(line)
        db.flush()
        line_for.setdefault((p_id, i_id), line.id)
    counts["purchase_orders"] = len(po_ids)

    # Transactions (the ledger) -------------------------------------------------
    n_tx = 0
    for r in src["transactions"]:
        i_id = item_ids.get(_s(r.get("item_code")).upper())
        t_type = _s(r.get("tx_type")).upper()
        qty = _dec(r.get("quantity"))
        if not i_id or t_type not in ("IN", "OUT"):
            warn.append(f"Skipped transaction #{r.get('id')}: unknown item or type.")
            continue
        if qty <= 0:
            warn.append(f"Skipped transaction #{r.get('id')}: quantity was {qty}.")
            continue
        p_id = po_ids.get(int(r["po_id"])) if r.get("po_id") else None
        price = _dec(r.get("unit_price"))
        db.add(
            Transaction(
                tx_date=_date(r.get("tx_date"), warn, f"Transaction #{r.get('id')}") or dt.date.today(),
                tx_type=t_type,
                item_id=i_id,
                quantity=qty,
                project=_s(r.get("crpa"), 60),
                unit_price=price,
                total_value=_dec(r.get("total_value")) or (qty * price).quantize(Decimal("0.01")),
                party=_s(r.get("party"), 200),
                purpose=_s(r.get("purpose")),
                entered_by=_s(r.get("entered_by"), 120),
                vendor_id=vendor_ids.get(_s(r.get("vendor_id")).upper()),
                po_id=p_id,
                po_line_id=line_for.get((p_id, i_id)) if p_id else None,
                build_id=build_ids.get(int(r["build_log_id"])) if r.get("build_log_id") else None,
                created_at=_datetime(r.get("created_at")),
            )
        )
        n_tx += 1
    db.flush()
    counts["transactions"] = n_tx

    # Settings & photos ------------------------------------------------------
    old_settings = {r.get("key"): r.get("value") for r in src["settings"]}
    if old_settings.get("lab_name"):
        settings_service.update(db, {"lab_name": _s(old_settings["lab_name"], 120)})

    n_photos = 0
    if item_photo:
        from .inventory import save_photo

        by_id = {v: k for k, v in item_ids.items()}
        for i_id, fname in item_photo.items():
            content = photos.get(fname)
            if not content:
                continue
            try:
                save_photo(db, None, by_id[i_id], content)
                n_photos += 1
            except DomainError:
                warn.append(f"Photo for {by_id[i_id]} couldn't be read and was skipped.")
        missing = len(item_photo) - n_photos
        if missing and not photos:
            warn.append(f"{missing} item photo(s) weren't in the upload. Zip the whole old 'data' folder to bring photos too.")
    counts["photos"] = n_photos

    backup.fix_sequences(db)
    audit.record(db, user, "data.import_legacy", "file", "", counts=counts, warnings=len(warn))
    staff = []
    if old_settings.get("staff_users"):
        try:
            import json

            staff = [str(s) for s in json.loads(old_settings["staff_users"])][:50]
        except (ValueError, TypeError):
            staff = []
    return {"imported": counts, "warnings": warn[:100], "old_staff_names": staff}


__all__ = ["import_legacy", "re", "select", "get_settings"]
