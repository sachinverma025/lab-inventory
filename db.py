import csv
import datetime
import io
import json
import os
import shutil
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


DEFAULT_USERS = ["ADMIN", "STAFF"]


def get_app_dir() -> Path:
    return Path(__file__).resolve().parent


def get_data_dir() -> Path:
    data_dir = get_app_dir() / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


def get_db_path() -> Path:
    return get_data_dir() / "lab_inventory.db"


def get_backup_dir() -> Path:
    bdir = get_data_dir() / "backups"
    bdir.mkdir(parents=True, exist_ok=True)
    return bdir


def get_photos_dir() -> Path:
    pdir = get_data_dir() / "photos"
    pdir.mkdir(parents=True, exist_ok=True)
    return pdir


def get_conn(db_path: Optional[Path] = None) -> sqlite3.Connection:
    path = db_path or get_db_path()
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS categories (
            code TEXT PRIMARY KEY,
            name TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS prefixes (
            prefix TEXT PRIMARY KEY,
            cat_code TEXT NOT NULL,
            description TEXT NOT NULL,
            next_seq INTEGER NOT NULL DEFAULT 1,
            FOREIGN KEY (cat_code) REFERENCES categories(code)
        );

        CREATE TABLE IF NOT EXISTS items (
            item_code TEXT PRIMARY KEY,
            item_name TEXT NOT NULL,
            category_code TEXT NOT NULL,
            mfr_part_no TEXT DEFAULT '',
            unit TEXT NOT NULL DEFAULT 'PCS',
            opening_stock REAL NOT NULL DEFAULT 0,
            min_stock REAL,
            lab_location TEXT DEFAULT '',
            unit_price REAL NOT NULL DEFAULT 0,
            remarks TEXT DEFAULT '',
            qty_nr4 REAL NOT NULL DEFAULT 0,
            qty_nr4_4 REAL NOT NULL DEFAULT 0,
            qty_nr8 REAL NOT NULL DEFAULT 0,
            photo_path TEXT DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS vendors (
            vendor_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            contact_person TEXT DEFAULT '',
            mobile TEXT DEFAULT '',
            email TEXT DEFAULT '',
            address TEXT DEFAULT '',
            gstin TEXT DEFAULT '',
            items_supplied TEXT DEFAULT '',
            remarks TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS purchase_orders (
            po_id INTEGER PRIMARY KEY AUTOINCREMENT,
            po_number TEXT NOT NULL UNIQUE,
            vendor_id TEXT,
            status TEXT NOT NULL DEFAULT 'DRAFT',
            order_date TEXT NOT NULL,
            expected_date TEXT DEFAULT '',
            received_date TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            created_by TEXT DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY (vendor_id) REFERENCES vendors(vendor_id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS purchase_order_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            po_id INTEGER NOT NULL,
            item_code TEXT NOT NULL,
            qty_ordered REAL NOT NULL,
            unit_price REAL NOT NULL DEFAULT 0,
            qty_received REAL NOT NULL DEFAULT 0,
            FOREIGN KEY (po_id) REFERENCES purchase_orders(po_id) ON DELETE CASCADE,
            FOREIGN KEY (item_code) REFERENCES items(item_code)
        );

        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tx_date TEXT NOT NULL,
            tx_type TEXT NOT NULL CHECK (tx_type IN ('IN', 'OUT')),
            item_code TEXT NOT NULL,
            quantity REAL NOT NULL,
            crpa TEXT DEFAULT '',
            unit_price REAL NOT NULL DEFAULT 0,
            total_value REAL NOT NULL DEFAULT 0,
            party TEXT DEFAULT '',
            purpose TEXT DEFAULT '',
            entered_by TEXT DEFAULT '',
            vendor_id TEXT DEFAULT '',
            po_id INTEGER,
            build_log_id INTEGER,
            created_at TEXT NOT NULL,
            FOREIGN KEY (item_code) REFERENCES items(item_code)
        );

        CREATE TABLE IF NOT EXISTS build_plans (
            crpa TEXT PRIMARY KEY,
            planned_qty INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS boms (
            bom_id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            description TEXT DEFAULT '',
            planned_qty INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS bom_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bom_id INTEGER NOT NULL,
            item_code TEXT NOT NULL,
            qty_per_unit REAL NOT NULL,
            UNIQUE(bom_id, item_code),
            FOREIGN KEY (bom_id) REFERENCES boms(bom_id) ON DELETE CASCADE,
            FOREIGN KEY (item_code) REFERENCES items(item_code)
        );

        CREATE TABLE IF NOT EXISTS build_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            crpa TEXT NOT NULL,
            qty_built INTEGER NOT NULL,
            built_by TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )

    for crpa in ("NR4", "NR4+4", "NR8"):
        conn.execute(
            "INSERT OR IGNORE INTO build_plans (crpa, planned_qty) VALUES (?, 0)",
            (crpa,),
        )

    conn.execute(
        "INSERT OR IGNORE INTO settings (key, value) VALUES ('staff_users', ?)",
        (json.dumps(DEFAULT_USERS),),
    )
    conn.execute(
        "INSERT OR IGNORE INTO settings (key, value) VALUES ('active_user', ?)",
        ("ADMIN",),
    )
    conn.execute(
        "INSERT OR IGNORE INTO settings (key, value) VALUES ('lab_name', ?)",
        ("ELECTRONICS LAB - CRPA INVENTORY",),
    )
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(items)").fetchall()}
    if "photo_path" not in cols:
        conn.execute("ALTER TABLE items ADD COLUMN photo_path TEXT DEFAULT ''")
    conn.commit()
    ensure_boms_synced(conn)


def ensure_boms_synced(conn: sqlite3.Connection) -> None:
    """Seed/migrate default NR4, NR4+4, NR8 BOMs from legacy columns when boms table is empty."""
    existing_cnt = conn.execute("SELECT COUNT(*) AS c FROM boms").fetchone()["c"]
    if existing_cnt > 0:
        return

    now = datetime.datetime.now().isoformat(timespec="seconds")
    plans = {
        r["crpa"]: int(r["planned_qty"])
        for r in conn.execute("SELECT crpa, planned_qty FROM build_plans").fetchall()
    }
    defaults = [
        ("NR4", "NR4 CRPA Assembly", plans.get("NR4", 0), 1, "qty_nr4"),
        ("NR4+4", "NR4+4 CRPA Assembly", plans.get("NR4+4", 0), 2, "qty_nr4_4"),
        ("NR8", "NR8 CRPA Assembly", plans.get("NR8", 0), 3, "qty_nr8"),
    ]
    items_exist = conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"] > 0
    if not items_exist:
        return

    for name, desc, p_qty, s_ord, col in defaults:
        cur = conn.execute(
            "INSERT INTO boms (name, description, planned_qty, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
            (name, desc, p_qty, s_ord, now),
        )
        bom_id = cur.lastrowid
        rows = conn.execute(f"SELECT item_code, {col} AS q FROM items WHERE {col} > 0").fetchall()
        for r in rows:
            conn.execute(
                "INSERT OR IGNORE INTO bom_items (bom_id, item_code, qty_per_unit) VALUES (?, ?, ?)",
                (bom_id, r["item_code"], float(r["q"])),
            )
    conn.commit()


def create_backup(
    label: str = "auto",
    conn: Optional[sqlite3.Connection] = None,
    backup_dir: Optional[Path] = None,
) -> Path:
    bdir = backup_dir or get_backup_dir()
    bdir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    dest = bdir / f"lab_inventory_{label}_{stamp}.db"
    idx = 1
    while dest.exists():
        dest = bdir / f"lab_inventory_{label}_{stamp}_{idx}.db"
        idx += 1

    if conn is not None:
        conn.commit()
        dest_conn = sqlite3.connect(str(dest))
        try:
            conn.backup(dest_conn)
        finally:
            dest_conn.close()
    else:
        db_path = get_db_path()
        if not db_path.exists():
            raise FileNotFoundError("Database file does not exist yet.")
        src_conn = sqlite3.connect(str(db_path))
        dest_conn = sqlite3.connect(str(dest))
        try:
            src_conn.backup(dest_conn)
        finally:
            dest_conn.close()
            src_conn.close()

    # Keep last 25 backups
    backups = sorted(bdir.glob("lab_inventory_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in backups[25:]:
        try:
            old.unlink()
        except OSError:
            pass
    return dest


def _resolve_backup_path(name: str, backup_dir: Optional[Path] = None) -> Path:
    bdir = (backup_dir or get_backup_dir()).resolve()
    clean_name = Path(name).name
    if not clean_name or clean_name != name or not clean_name.endswith(".db"):
        raise ValueError("Invalid backup filename.")
    target = (bdir / clean_name).resolve()
    if target.parent != bdir or not target.is_file():
        raise FileNotFoundError(f"Backup '{clean_name}' not found.")
    return target


def restore_backup(
    conn: sqlite3.Connection,
    name: str,
    backup_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    bdir = backup_dir or get_backup_dir()
    src_path = _resolve_backup_path(name, bdir)

    src_conn = sqlite3.connect(str(src_path))
    try:
        chk = src_conn.execute("PRAGMA integrity_check;").fetchone()
        if not chk or chk[0] != "ok":
            raise ValueError(f"Backup '{src_path.name}' failed integrity check.")
        tables = {
            r[0]
            for r in src_conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        if not {"items", "categories", "boms"}.issubset(tables):
            raise ValueError(f"Backup '{src_path.name}' is not a valid CRPA inventory database.")

        # Save a safety snapshot before overwriting the live DB
        safety_path = create_backup("pre_restore", conn=conn, backup_dir=bdir)
        conn.commit()
        src_conn.backup(conn)
    finally:
        src_conn.close()

    init_db(conn)
    return {"restored": src_path.name, "safety_backup": safety_path.name}


def delete_backup(name: str, backup_dir: Optional[Path] = None) -> Dict[str, Any]:
    target = _resolve_backup_path(name, backup_dir)
    target.unlink()
    return {"deleted": target.name}


def compute_stock_status(current_stock: float, min_stock: Optional[float]) -> str:
    if current_stock <= 0:
        return "OUT OF STOCK"
    if min_stock is not None and min_stock > 0 and current_stock <= min_stock:
        return "LOW STOCK"
    return "IN STOCK"


def normalize_date_iso(value: Optional[str]) -> str:
    s = (value or "").strip()
    if not s:
        return datetime.date.today().isoformat()
    cleaned = s.replace("/", "-")
    for fmt in ("%Y-%m-%d", "%d-%m-%y", "%d-%m-%Y"):
        try:
            return datetime.datetime.strptime(cleaned[:10], fmt).date().isoformat()
        except ValueError:
            continue
    return s


def format_date_dmy(value: Optional[str]) -> str:
    s = (value or "").strip()
    if not s:
        return ""
    iso = normalize_date_iso(s)
    try:
        return datetime.date.fromisoformat(iso[:10]).strftime("%d-%m-%y")
    except ValueError:
        return s


def format_used_in(q4: float, q44: float, q8: float) -> str:
    parts = []
    if q4 > 0:
        parts.append("NR4")
    if q44 > 0:
        parts.append("NR4+4")
    if q8 > 0:
        parts.append("NR8")
    return ", ".join(parts) if parts else "-"


def format_code(prefix: str, seq: int) -> str:
    return f"{prefix}-{seq:03d}"


def get_inventory_rows(conn: sqlite3.Connection, include_inactive: bool = False) -> List[Dict[str, Any]]:
    ensure_boms_synced(conn)
    where_clause = "" if include_inactive else "WHERE i.is_active = 1"
    rows = conn.execute(
        f"""
        SELECT
            i.*,
            COALESCE(c.name, i.category_code) AS category_name,
            COALESCE(tx.total_in, 0) AS total_in,
            COALESCE(tx.total_out, 0) AS total_out
        FROM items i
        LEFT JOIN categories c ON c.code = i.category_code
        LEFT JOIN (
            SELECT
                item_code,
                SUM(CASE WHEN tx_type = 'IN' THEN quantity ELSE 0 END) AS total_in,
                SUM(CASE WHEN tx_type = 'OUT' THEN quantity ELSE 0 END) AS total_out
            FROM transactions
            GROUP BY item_code
        ) tx ON tx.item_code = i.item_code
        {where_clause}
        ORDER BY i.sort_order ASC, i.created_at ASC, i.item_code ASC
        """
    ).fetchall()

    boms = conn.execute(
        "SELECT bom_id, name, planned_qty FROM boms ORDER BY sort_order ASC, bom_id ASC"
    ).fetchall()
    bom_meta = {int(b["bom_id"]): (b["name"], int(b["planned_qty"] or 0)) for b in boms}

    bom_map: Dict[str, Dict[str, float]] = {}
    for br in conn.execute("SELECT bom_id, item_code, qty_per_unit FROM bom_items").fetchall():
        bname = bom_meta.get(int(br["bom_id"]), (None, 0))[0]
        if bname:
            bom_map.setdefault(br["item_code"], {})[bname] = float(br["qty_per_unit"])

    result: List[Dict[str, Any]] = []
    for r in rows:
        d = dict(r)
        opening = float(d["opening_stock"] or 0)
        t_in = float(d["total_in"] or 0)
        t_out = float(d["total_out"] or 0)
        current = opening + t_in - t_out
        min_s = float(d["min_stock"]) if d["min_stock"] is not None else None
        b_qtys = bom_map.get(d["item_code"], {})

        used_names = []
        total_req = 0.0
        for b in boms:
            bname = b["name"]
            q = float(b_qtys.get(bname, 0) or 0)
            if q > 0:
                used_names.append(bname)
                total_req += int(b["planned_qty"] or 0) * q

        shortage = max(0.0, total_req - current)
        unit_price = float(d["unit_price"] or 0)

        d["opening_stock"] = opening
        d["total_in"] = t_in
        d["total_out"] = t_out
        d["current_stock"] = current
        d["min_stock"] = min_s
        d["stock_status"] = compute_stock_status(current, min_s)
        d["bom_qtys"] = b_qtys
        d["qty_nr4"] = float(b_qtys.get("NR4", d.get("qty_nr4") or 0))
        d["qty_nr4_4"] = float(b_qtys.get("NR4+4", d.get("qty_nr4_4") or 0))
        d["qty_nr8"] = float(b_qtys.get("NR8", d.get("qty_nr8") or 0))
        d["used_in"] = ", ".join(used_names) if used_names else "-"
        d["total_required"] = total_req
        d["shortage"] = shortage
        d["stock_value"] = round(max(current, 0.0) * unit_price, 2)
        d["photo_path"] = d.get("photo_path") or ""
        d["photo_url"] = f"/photos/{d['photo_path']}" if d["photo_path"] else ""
        result.append(d)
    return result


def list_boms(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    ensure_boms_synced(conn)
    rows = conn.execute(
        "SELECT bom_id, name, description, planned_qty, sort_order, created_at FROM boms ORDER BY sort_order ASC, bom_id ASC"
    ).fetchall()
    out = []
    for r in rows:
        bom = get_bom_for_crpa(conn, r["name"])
        out.append(
            {
                "bom_id": r["bom_id"],
                "name": r["name"],
                "crpa": r["name"],
                "description": r["description"],
                "planned_qty": bom["planned_qty"],
                "bom_items": bom["total_bom_items"],
                "items_short": bom["items_short"],
                "max_buildable": bom["max_buildable"],
                "status": bom["status"],
            }
        )
    return out


def create_bom(
    conn: sqlite3.Connection,
    name: str,
    description: str = "",
    clone_from: str = "",
) -> Dict[str, Any]:
    ensure_boms_synced(conn)
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("BOM / Product name is required (e.g. NR12).")
    exists = conn.execute("SELECT 1 FROM boms WHERE LOWER(name) = LOWER(?)", (clean_name,)).fetchone()
    if exists:
        raise ValueError(f"BOM '{clean_name}' already exists.")

    max_ord = conn.execute("SELECT COALESCE(MAX(sort_order), 0) AS m FROM boms").fetchone()["m"]
    now = datetime.datetime.now().isoformat(timespec="seconds")
    cur = conn.execute(
        "INSERT INTO boms (name, description, planned_qty, sort_order, created_at) VALUES (?, ?, 0, ?, ?)",
        (clean_name, description.strip(), int(max_ord) + 1, now),
    )
    new_bom_id = cur.lastrowid

    if clone_from.strip():
        src = conn.execute("SELECT bom_id FROM boms WHERE name = ?", (clone_from.strip(),)).fetchone()
        if src:
            src_items = conn.execute(
                "SELECT item_code, qty_per_unit FROM bom_items WHERE bom_id = ?", (src["bom_id"],)
            ).fetchall()
            for si in src_items:
                conn.execute(
                    "INSERT INTO bom_items (bom_id, item_code, qty_per_unit) VALUES (?, ?, ?)",
                    (new_bom_id, si["item_code"], float(si["qty_per_unit"])),
                )

    conn.commit()
    return get_bom_for_crpa(conn, clean_name)


def update_bom_meta(conn: sqlite3.Connection, name: str, new_name: Optional[str] = None, description: Optional[str] = None) -> Dict[str, Any]:
    bom = conn.execute("SELECT * FROM boms WHERE name = ?", (name,)).fetchone()
    if not bom:
        raise ValueError(f"BOM '{name}' not found.")
    target_name = (new_name.strip() if new_name is not None and new_name.strip() else bom["name"])
    if target_name.lower() != bom["name"].lower():
        dup = conn.execute("SELECT 1 FROM boms WHERE LOWER(name) = LOWER(?) AND bom_id != ?", (target_name, bom["bom_id"])).fetchone()
        if dup:
            raise ValueError(f"BOM '{target_name}' already exists.")
    target_desc = bom["description"] if description is None else description.strip()
    conn.execute(
        "UPDATE boms SET name = ?, description = ? WHERE bom_id = ?",
        (target_name, target_desc, bom["bom_id"]),
    )
    conn.commit()
    return get_bom_for_crpa(conn, target_name)


def delete_bom(conn: sqlite3.Connection, name: str) -> None:
    bom = conn.execute("SELECT bom_id FROM boms WHERE name = ?", (name,)).fetchone()
    if not bom:
        raise ValueError(f"BOM '{name}' not found.")
    conn.execute("DELETE FROM boms WHERE bom_id = ?", (bom["bom_id"],))
    if name in ("NR4", "NR4+4", "NR8"):
        col = {"NR4": "qty_nr4", "NR4+4": "qty_nr4_4", "NR8": "qty_nr8"}[name]
        conn.execute(f"UPDATE items SET {col} = 0")
    conn.commit()


def set_bom_plan(conn: sqlite3.Connection, name: str, planned_qty: int) -> Dict[str, Any]:
    ensure_boms_synced(conn)
    bom = conn.execute("SELECT bom_id FROM boms WHERE name = ?", (name,)).fetchone()
    if not bom:
        raise ValueError(f"BOM '{name}' not found.")
    qty = max(0, int(planned_qty))
    conn.execute("UPDATE boms SET planned_qty = ? WHERE bom_id = ?", (qty, bom["bom_id"]))
    if name in ("NR4", "NR4+4", "NR8"):
        conn.execute(
            "INSERT INTO build_plans (crpa, planned_qty) VALUES (?, ?) ON CONFLICT(crpa) DO UPDATE SET planned_qty = excluded.planned_qty",
            (name, qty),
        )
    conn.commit()
    return get_bom_for_crpa(conn, name)


def set_bom_item(conn: sqlite3.Connection, bom_name: str, item_code: str, qty_per_unit: float) -> Dict[str, Any]:
    ensure_boms_synced(conn)
    bom = conn.execute("SELECT bom_id FROM boms WHERE name = ?", (bom_name,)).fetchone()
    if not bom:
        raise ValueError(f"BOM '{bom_name}' not found.")
    code = item_code.strip().upper()
    it = conn.execute("SELECT 1 FROM items WHERE item_code = ? AND is_active = 1", (code,)).fetchone()
    if not it:
        raise ValueError(f"Active item '{code}' not found.")

    qty = float(qty_per_unit or 0)
    if qty <= 0:
        conn.execute("DELETE FROM bom_items WHERE bom_id = ? AND item_code = ?", (bom["bom_id"], code))
    else:
        conn.execute(
            """
            INSERT INTO bom_items (bom_id, item_code, qty_per_unit) VALUES (?, ?, ?)
            ON CONFLICT(bom_id, item_code) DO UPDATE SET qty_per_unit = excluded.qty_per_unit
            """,
            (bom["bom_id"], code, qty),
        )

    if bom_name in ("NR4", "NR4+4", "NR8"):
        col = {"NR4": "qty_nr4", "NR4+4": "qty_nr4_4", "NR8": "qty_nr8"}[bom_name]
        conn.execute(f"UPDATE items SET {col} = ? WHERE item_code = ?", (max(0.0, qty), code))

    conn.commit()
    return get_bom_for_crpa(conn, bom_name)


def _sync_item_bom_map(conn: sqlite3.Connection, item_code: str, bom_qtys: Dict[str, Any]) -> None:
    ensure_boms_synced(conn)
    for b_name, raw_q in bom_qtys.items():
        bom = conn.execute("SELECT bom_id FROM boms WHERE name = ?", (b_name,)).fetchone()
        if not bom:
            continue
        q = float(raw_q or 0)
        if q <= 0:
            conn.execute("DELETE FROM bom_items WHERE bom_id = ? AND item_code = ?", (bom["bom_id"], item_code))
        else:
            conn.execute(
                """
                INSERT INTO bom_items (bom_id, item_code, qty_per_unit) VALUES (?, ?, ?)
                ON CONFLICT(bom_id, item_code) DO UPDATE SET qty_per_unit = excluded.qty_per_unit
                """,
                (bom["bom_id"], item_code, q),
            )
        if b_name in ("NR4", "NR4+4", "NR8"):
            col = {"NR4": "qty_nr4", "NR4+4": "qty_nr4_4", "NR8": "qty_nr8"}[b_name]
            conn.execute(f"UPDATE items SET {col} = ? WHERE item_code = ?", (max(0.0, q), item_code))


def get_bom_for_crpa(conn: sqlite3.Connection, crpa: str) -> Dict[str, Any]:
    ensure_boms_synced(conn)
    bom_row = conn.execute(
        "SELECT bom_id, name, description, planned_qty FROM boms WHERE name = ?", (crpa,)
    ).fetchone()
    if not bom_row:
        raise ValueError(f"BOM '{crpa}' not found.")
    planned_qty = int(bom_row["planned_qty"] or 0)

    inv_map = {x["item_code"]: x for x in get_inventory_rows(conn)}
    bi_rows = conn.execute(
        """
        SELECT bi.item_code, bi.qty_per_unit
        FROM bom_items bi
        JOIN items i ON i.item_code = bi.item_code
        WHERE bi.bom_id = ? AND bi.qty_per_unit > 0 AND i.is_active = 1
        ORDER BY i.sort_order ASC, i.created_at ASC, i.item_code ASC
        """,
        (bom_row["bom_id"],),
    ).fetchall()

    bom_items: List[Dict[str, Any]] = []
    max_can_make: Optional[int] = None
    items_short = 0

    for idx, br in enumerate(bi_rows, start=1):
        item = inv_map.get(br["item_code"])
        if not item:
            continue
        qty_per = float(br["qty_per_unit"])
        req_total = planned_qty * qty_per
        current = float(item["current_stock"])
        shortage = max(0.0, req_total - current)
        can_make = int(current // qty_per) if current > 0 and qty_per > 0 else 0
        if max_can_make is None or can_make < max_can_make:
            max_can_make = can_make
        status = "SHORT" if shortage > 0 else "OK"
        if shortage > 0:
            items_short += 1

        bom_items.append(
            {
                "sr": idx,
                "item_code": item["item_code"],
                "item_name": item["item_name"],
                "category_name": item["category_name"],
                "unit": item["unit"],
                "qty_per_unit": qty_per,
                "required_total": req_total,
                "current_stock": current,
                "shortage": shortage,
                "can_make": can_make,
                "status": status,
                "lab_location": item["lab_location"],
                "unit_price": item["unit_price"],
                "remarks": item["remarks"],
                "photo_url": item.get("photo_url", ""),
            }
        )

    if max_can_make is None:
        max_can_make = 0

    return {
        "bom_id": bom_row["bom_id"],
        "crpa": bom_row["name"],
        "name": bom_row["name"],
        "description": bom_row["description"],
        "planned_qty": planned_qty,
        "total_bom_items": len(bom_items),
        "items_short": items_short,
        "max_buildable": max_can_make,
        "status": "SHORTAGE" if items_short > 0 else "READY TO BUILD",
        "items": bom_items,
    }


def get_dashboard_summary(conn: sqlite3.Connection) -> Dict[str, Any]:
    inv = get_inventory_rows(conn)
    registered = len(inv)
    low_stock = sum(1 for x in inv if x["stock_status"] == "LOW STOCK")
    out_of_stock = sum(1 for x in inv if x["stock_status"] == "OUT OF STOCK")
    in_stock = registered - low_stock - out_of_stock
    items_to_buy = sum(1 for x in inv if x["shortage"] > 0)
    total_stock_value = round(sum(x["stock_value"] for x in inv), 2)

    tx_stats = conn.execute(
        """
        SELECT
            SUM(CASE WHEN tx_type = 'IN' THEN 1 ELSE 0 END) AS in_count,
            SUM(CASE WHEN tx_type = 'OUT' THEN 1 ELSE 0 END) AS out_count,
            SUM(CASE WHEN tx_type = 'IN' THEN total_value ELSE 0 END) AS total_purchase_value
        FROM transactions
        """
    ).fetchone()

    crpa_status = list_boms(conn)

    recent_tx = [
        dict(r)
        for r in conn.execute(
            """
            SELECT t.*, i.item_name, i.unit
            FROM transactions t
            LEFT JOIN items i ON i.item_code = t.item_code
            ORDER BY t.tx_date DESC, t.id DESC
            LIMIT 12
            """
        ).fetchall()
    ]

    alerts = [
        x
        for x in inv
        if x["stock_status"] in ("OUT OF STOCK", "LOW STOCK")
    ]
    alerts.sort(key=lambda x: (0 if x["stock_status"] == "OUT OF STOCK" else 1, x["current_stock"]))

    open_pos = conn.execute(
        "SELECT COUNT(*) AS cnt FROM purchase_orders WHERE status IN ('DRAFT', 'ORDERED')"
    ).fetchone()["cnt"]

    return {
        "registered_items": registered,
        "in_stock_items": in_stock,
        "low_stock_items": low_stock,
        "out_of_stock_items": out_of_stock,
        "total_in_tx": int(tx_stats["in_count"] or 0),
        "total_out_tx": int(tx_stats["out_count"] or 0),
        "total_purchase_value": round(float(tx_stats["total_purchase_value"] or 0), 2),
        "total_stock_value": total_stock_value,
        "items_to_buy": items_to_buy,
        "open_pos": int(open_pos or 0),
        "crpa_status": crpa_status,
        "recent_transactions": recent_tx,
        "alerts": alerts[:25],
    }


def get_shortage_list(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    inv = get_inventory_rows(conn)
    shortages = []
    idx = 0
    for item in inv:
        if item["shortage"] > 0:
            idx += 1
            shortages.append(
                {
                    "sr": idx,
                    "item_code": item["item_code"],
                    "item_name": item["item_name"],
                    "category_name": item["category_name"],
                    "unit": item["unit"],
                    "current_stock": item["current_stock"],
                    "total_required": item["total_required"],
                    "shortage": item["shortage"],
                    "used_in": item["used_in"],
                    "unit_price": item["unit_price"],
                    "est_cost": round(item["shortage"] * float(item["unit_price"] or 0), 2),
                }
            )
    return shortages


def get_coding_system(conn: sqlite3.Connection) -> Dict[str, Any]:
    cats = [
        dict(r)
        for r in conn.execute("SELECT code, name FROM categories ORDER BY code ASC").fetchall()
    ]
    prefixes = []
    for r in conn.execute(
        """
        SELECT p.prefix, p.cat_code, c.name AS category_name, p.description, p.next_seq
        FROM prefixes p
        LEFT JOIN categories c ON c.code = p.cat_code
        ORDER BY p.prefix ASC
        """
    ).fetchall():
        d = dict(r)
        # Verify against any existing items so next_seq is always > max used
        max_row = conn.execute(
            "SELECT item_code FROM items WHERE item_code LIKE ?",
            (f"{d['prefix']}-%",),
        ).fetchall()
        max_used = 0
        for ir in max_row:
            suffix = ir["item_code"].split("-")[-1]
            if suffix.isdigit():
                max_used = max(max_used, int(suffix))
        seq = max(int(d["next_seq"]), max_used + 1)
        d["next_seq"] = seq
        d["next_code"] = format_code(d["prefix"], seq)
        prefixes.append(d)
    return {"categories": cats, "prefixes": prefixes}


def add_category(conn: sqlite3.Connection, code: str, name: str) -> Dict[str, Any]:
    code = code.strip().upper()
    name = name.strip()
    if len(code) != 3 or not code.isalpha():
        raise ValueError("Category code must be exactly 3 letters (e.g. CON, MEC).")
    if not name:
        raise ValueError("Category name is required.")
    conn.execute("INSERT INTO categories (code, name) VALUES (?, ?)", (code, name))
    conn.commit()
    return {"code": code, "name": name}


def add_prefix(conn: sqlite3.Connection, prefix: str, description: str) -> Dict[str, Any]:
    prefix = prefix.strip().upper()
    description = description.strip()
    parts = prefix.split("-")
    if len(parts) != 2 or len(parts[0]) != 3 or not parts[0].isalpha() or not parts[1]:
        raise ValueError("Prefix must be in CAT-SUB format (e.g. CON-JST).")
    cat_code = parts[0]
    cat = conn.execute("SELECT code FROM categories WHERE code = ?", (cat_code,)).fetchone()
    if not cat:
        raise ValueError(f"Category '{cat_code}' does not exist. Add the category first.")
    conn.execute(
        "INSERT INTO prefixes (prefix, cat_code, description, next_seq) VALUES (?, ?, ?, 1)",
        (prefix, cat_code, description),
    )
    conn.commit()
    return {"prefix": prefix, "cat_code": cat_code, "description": description, "next_seq": 1, "next_code": format_code(prefix, 1)}


def _rename_item_code(
    conn: sqlite3.Connection,
    old_code: str,
    new_code: str,
    new_cat_code: Optional[str] = None,
) -> None:
    """Atomically rename an item_code across items and child tables while keeping FKs valid."""
    if old_code == new_code:
        if new_cat_code:
            conn.execute("UPDATE items SET category_code = ? WHERE item_code = ?", (new_cat_code, old_code))
        return
    if conn.execute("SELECT 1 FROM items WHERE item_code = ?", (new_code,)).fetchone():
        raise ValueError(f"Cannot rename '{old_code}' to '{new_code}': target item code already exists.")

    row = conn.execute("SELECT * FROM items WHERE item_code = ?", (old_code,)).fetchone()
    if not row:
        return
    cat_code = new_cat_code or row["category_code"]
    conn.execute(
        """
        INSERT INTO items (
            item_code, item_name, category_code, mfr_part_no, unit,
            opening_stock, min_stock, lab_location, unit_price, remarks,
            qty_nr4, qty_nr4_4, qty_nr8, photo_path, sort_order, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_code,
            row["item_name"],
            cat_code,
            row["mfr_part_no"],
            row["unit"],
            row["opening_stock"],
            row["min_stock"],
            row["lab_location"],
            row["unit_price"],
            row["remarks"],
            row["qty_nr4"],
            row["qty_nr4_4"],
            row["qty_nr8"],
            row["photo_path"] if "photo_path" in row.keys() else "",
            row["sort_order"],
            row["is_active"],
            row["created_at"],
        ),
    )
    conn.execute("UPDATE bom_items SET item_code = ? WHERE item_code = ?", (new_code, old_code))
    conn.execute("UPDATE transactions SET item_code = ? WHERE item_code = ?", (new_code, old_code))
    conn.execute("UPDATE purchase_order_items SET item_code = ? WHERE item_code = ?", (new_code, old_code))
    conn.execute("DELETE FROM items WHERE item_code = ?", (old_code,))


def _rename_prefix_internal(
    conn: sqlite3.Connection,
    old_prefix: str,
    new_prefix: str,
    description: str,
) -> None:
    old_row = conn.execute("SELECT * FROM prefixes WHERE prefix = ?", (old_prefix,)).fetchone()
    if not old_row:
        raise ValueError(f"Prefix '{old_prefix}' not found.")

    parts = new_prefix.split("-")
    if len(parts) != 2 or len(parts[0]) != 3 or not parts[0].isalpha() or not parts[1]:
        raise ValueError("Prefix must be in CAT-SUB format (e.g. CON-JST).")
    new_cat = parts[0]
    if not conn.execute("SELECT 1 FROM categories WHERE code = ?", (new_cat,)).fetchone():
        raise ValueError(f"Category '{new_cat}' does not exist.")
    if not description:
        raise ValueError("Prefix description is required.")

    if new_prefix == old_prefix:
        conn.execute(
            "UPDATE prefixes SET description = ?, cat_code = ? WHERE prefix = ?",
            (description, new_cat, old_prefix),
        )
        return

    if conn.execute("SELECT 1 FROM prefixes WHERE prefix = ?", (new_prefix,)).fetchone():
        raise ValueError(f"Prefix '{new_prefix}' already exists.")

    matching_items = conn.execute(
        "SELECT item_code FROM items WHERE item_code LIKE ?",
        (f"{old_prefix}-%",),
    ).fetchall()
    rename_pairs = [
        (r["item_code"], f"{new_prefix}-{r['item_code'][len(old_prefix) + 1:]}")
        for r in matching_items
    ]
    old_set = {old_c for old_c, _ in rename_pairs}
    for _, new_c in rename_pairs:
        if new_c not in old_set and conn.execute("SELECT 1 FROM items WHERE item_code = ?", (new_c,)).fetchone():
            raise ValueError(f"Cannot rename prefix: item code '{new_c}' already exists.")

    conn.execute(
        "INSERT INTO prefixes (prefix, cat_code, description, next_seq) VALUES (?, ?, ?, ?)",
        (new_prefix, new_cat, description, old_row["next_seq"]),
    )
    for old_c, new_c in rename_pairs:
        _rename_item_code(conn, old_c, new_c, new_cat)
    conn.execute("DELETE FROM prefixes WHERE prefix = ?", (old_prefix,))


def update_prefix(conn: sqlite3.Connection, old_prefix: str, new_prefix: str, description: str) -> Dict[str, Any]:
    old_p = old_prefix.strip().upper()
    new_p = new_prefix.strip().upper()
    desc = description.strip()
    _rename_prefix_internal(conn, old_p, new_p, desc)
    conn.commit()
    coding = get_coding_system(conn)
    return next(p for p in coding["prefixes"] if p["prefix"] == new_p)


def update_category(conn: sqlite3.Connection, old_code: str, new_code: str, name: str) -> Dict[str, Any]:
    old_c = old_code.strip().upper()
    new_c = new_code.strip().upper()
    clean_name = name.strip()
    if not conn.execute("SELECT 1 FROM categories WHERE code = ?", (old_c,)).fetchone():
        raise ValueError(f"Category '{old_c}' not found.")
    if len(new_c) != 3 or not new_c.isalpha():
        raise ValueError("Category code must be exactly 3 letters (e.g. CON, MEC).")
    if not clean_name:
        raise ValueError("Category name is required.")

    if new_c == old_c:
        conn.execute("UPDATE categories SET name = ? WHERE code = ?", (clean_name, old_c))
        conn.commit()
        return {"old_code": old_c, "code": new_c, "name": clean_name}

    if conn.execute("SELECT 1 FROM categories WHERE code = ?", (new_c,)).fetchone():
        raise ValueError(f"Category '{new_c}' already exists.")

    conn.execute("INSERT INTO categories (code, name) VALUES (?, ?)", (new_c, clean_name))
    conn.execute("UPDATE items SET category_code = ? WHERE category_code = ?", (new_c, old_c))

    old_prefixes = conn.execute(
        "SELECT prefix, description FROM prefixes WHERE cat_code = ?",
        (old_c,),
    ).fetchall()
    for pr in old_prefixes:
        old_p = pr["prefix"]
        if old_p.startswith(f"{old_c}-"):
            target_p = f"{new_c}-{old_p.split('-', 1)[1]}"
            _rename_prefix_internal(conn, old_p, target_p, pr["description"])
        else:
            conn.execute("UPDATE prefixes SET cat_code = ? WHERE prefix = ?", (new_c, old_p))

    conn.execute("DELETE FROM categories WHERE code = ?", (old_c,))
    conn.commit()
    return {"old_code": old_c, "code": new_c, "name": clean_name}


def delete_prefix(conn: sqlite3.Connection, prefix: str) -> Dict[str, Any]:
    pref = prefix.strip().upper()
    if not conn.execute("SELECT 1 FROM prefixes WHERE prefix = ?", (pref,)).fetchone():
        raise ValueError(f"Prefix '{pref}' not found.")
    in_use = conn.execute(
        "SELECT COUNT(*) AS c FROM items WHERE is_active = 1 AND item_code LIKE ?",
        (f"{pref}-%",),
    ).fetchone()["c"]
    if in_use > 0:
        raise ValueError(f"Cannot delete prefix '{pref}': {in_use} active item(s) use this prefix.")
    conn.execute("DELETE FROM prefixes WHERE prefix = ?", (pref,))
    conn.commit()
    return {"deleted": pref}


def delete_category(conn: sqlite3.Connection, code: str) -> Dict[str, Any]:
    cat_code = code.strip().upper()
    if not conn.execute("SELECT 1 FROM categories WHERE code = ?", (cat_code,)).fetchone():
        raise ValueError(f"Category '{cat_code}' not found.")
    in_use = conn.execute(
        "SELECT COUNT(*) AS c FROM items WHERE is_active = 1 AND category_code = ?",
        (cat_code,),
    ).fetchone()["c"]
    if in_use > 0:
        raise ValueError(f"Cannot delete category '{cat_code}': {in_use} active item(s) belong to this category.")
    pref_rows = conn.execute("SELECT prefix FROM prefixes WHERE cat_code = ?", (cat_code,)).fetchall()
    for pr in pref_rows:
        p_in_use = conn.execute(
            "SELECT COUNT(*) AS c FROM items WHERE is_active = 1 AND item_code LIKE ?",
            (f"{pr['prefix']}-%",),
        ).fetchone()["c"]
        if p_in_use > 0:
            raise ValueError(
                f"Cannot delete category '{cat_code}': prefix '{pr['prefix']}' is used by {p_in_use} active item(s)."
            )
    conn.execute("DELETE FROM prefixes WHERE cat_code = ?", (cat_code,))
    conn.execute("DELETE FROM categories WHERE code = ?", (cat_code,))
    conn.commit()
    return {"deleted": cat_code, "prefixes_deleted": len(pref_rows)}


def reserve_or_validate_item_code(conn: sqlite3.Connection, item_code: str) -> str:
    code = item_code.strip().upper()
    if not code:
        raise ValueError("Item Code is required.")
    exists = conn.execute("SELECT 1 FROM items WHERE item_code = ?", (code,)).fetchone()
    if exists:
        raise ValueError(f"Item Code '{code}' already exists! Codes can never be duplicated or reused.")
    parts = code.split("-")
    if len(parts) == 3 and parts[2].isdigit():
        prefix = f"{parts[0]}-{parts[1]}"
        seq = int(parts[2])
        pref_row = conn.execute("SELECT next_seq FROM prefixes WHERE prefix = ?", (prefix,)).fetchone()
        if pref_row and seq >= int(pref_row["next_seq"]):
            conn.execute("UPDATE prefixes SET next_seq = ? WHERE prefix = ?", (seq + 1, prefix))
    return code


def create_item(conn: sqlite3.Connection, payload: Dict[str, Any]) -> Dict[str, Any]:
    item_code = reserve_or_validate_item_code(conn, payload.get("item_code", ""))
    item_name = (payload.get("item_name") or "").strip()
    if not item_name:
        raise ValueError("Item Name is required.")

    cat_code = (payload.get("category_code") or "").strip().upper()
    if not cat_code:
        cat_code = item_code.split("-")[0] if "-" in item_code else "ELC"

    cat_exists = conn.execute("SELECT 1 FROM categories WHERE code = ?", (cat_code,)).fetchone()
    if not cat_exists:
        raise ValueError(f"Unknown category code '{cat_code}'. Add it in Item Coding System first.")

    max_order = conn.execute("SELECT COALESCE(MAX(sort_order), 0) AS m FROM items").fetchone()["m"]
    min_raw = payload.get("min_stock")
    min_stock = float(min_raw) if min_raw not in (None, "", "null") else None

    now = datetime.datetime.now().isoformat(timespec="seconds")
    conn.execute(
        """
        INSERT INTO items (
            item_code, item_name, category_code, mfr_part_no, unit,
            opening_stock, min_stock, lab_location, unit_price, remarks,
            qty_nr4, qty_nr4_4, qty_nr8, sort_order, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        """,
        (
            item_code,
            item_name,
            cat_code,
            (payload.get("mfr_part_no") or "").strip(),
            (payload.get("unit") or "PCS").strip(),
            float(payload.get("opening_stock") or 0),
            min_stock,
            (payload.get("lab_location") or "").strip(),
            float(payload.get("unit_price") or 0),
            (payload.get("remarks") or "").strip(),
            float(payload.get("qty_nr4") or 0),
            float(payload.get("qty_nr4_4") or 0),
            float(payload.get("qty_nr8") or 0),
            int(max_order) + 1,
            now,
        ),
    )
    bom_qtys = dict(payload.get("bom_qtys") or {})
    if "qty_nr4" in payload and "NR4" not in bom_qtys:
        bom_qtys["NR4"] = payload.get("qty_nr4") or 0
    if "qty_nr4_4" in payload and "NR4+4" not in bom_qtys:
        bom_qtys["NR4+4"] = payload.get("qty_nr4_4") or 0
    if "qty_nr8" in payload and "NR8" not in bom_qtys:
        bom_qtys["NR8"] = payload.get("qty_nr8") or 0
    if bom_qtys:
        _sync_item_bom_map(conn, item_code, bom_qtys)
    conn.commit()
    return next(x for x in get_inventory_rows(conn) if x["item_code"] == item_code)


def update_item(conn: sqlite3.Connection, item_code: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    existing = conn.execute("SELECT * FROM items WHERE item_code = ?", (item_code,)).fetchone()
    if not existing:
        raise ValueError(f"Item '{item_code}' not found.")

    min_raw = payload.get("min_stock", existing["min_stock"])
    min_stock = float(min_raw) if min_raw not in (None, "", "null") else None

    cat_code = (payload.get("category_code", existing["category_code"]) or existing["category_code"]).strip().upper()
    if not conn.execute("SELECT 1 FROM categories WHERE code = ?", (cat_code,)).fetchone():
        raise ValueError(f"Unknown category code '{cat_code}'. Add it in Item Coding System first.")

    conn.execute(
        """
        UPDATE items SET
            item_name = ?,
            category_code = ?,
            mfr_part_no = ?,
            unit = ?,
            opening_stock = ?,
            min_stock = ?,
            lab_location = ?,
            unit_price = ?,
            remarks = ?,
            qty_nr4 = ?,
            qty_nr4_4 = ?,
            qty_nr8 = ?
        WHERE item_code = ?
        """,
        (
            (payload.get("item_name", existing["item_name"]) or "").strip(),
            cat_code,
            (payload.get("mfr_part_no", existing["mfr_part_no"]) or "").strip(),
            (payload.get("unit", existing["unit"]) or "PCS").strip(),
            float(payload.get("opening_stock", existing["opening_stock"]) or 0),
            min_stock,
            (payload.get("lab_location", existing["lab_location"]) or "").strip(),
            float(payload.get("unit_price", existing["unit_price"]) or 0),
            (payload.get("remarks", existing["remarks"]) or "").strip(),
            float(payload.get("qty_nr4", existing["qty_nr4"]) or 0),
            float(payload.get("qty_nr4_4", existing["qty_nr4_4"]) or 0),
            float(payload.get("qty_nr8", existing["qty_nr8"]) or 0),
            item_code,
        ),
    )
    bom_qtys = dict(payload.get("bom_qtys") or {})
    if "qty_nr4" in payload and "NR4" not in bom_qtys:
        bom_qtys["NR4"] = payload.get("qty_nr4") or 0
    if "qty_nr4_4" in payload and "NR4+4" not in bom_qtys:
        bom_qtys["NR4+4"] = payload.get("qty_nr4_4") or 0
    if "qty_nr8" in payload and "NR8" not in bom_qtys:
        bom_qtys["NR8"] = payload.get("qty_nr8") or 0
    if bom_qtys:
        _sync_item_bom_map(conn, item_code, bom_qtys)
    conn.commit()
    return next(x for x in get_inventory_rows(conn) if x["item_code"] == item_code)


def deactivate_item(conn: sqlite3.Connection, item_code: str) -> None:
    """Soft-delete item so its code is permanently retired and never reused (Rule #4)."""
    existing = conn.execute("SELECT 1 FROM items WHERE item_code = ?", (item_code,)).fetchone()
    if not existing:
        raise ValueError(f"Item '{item_code}' not found.")
    conn.execute("UPDATE items SET is_active = 0 WHERE item_code = ?", (item_code,))
    conn.commit()


def _remove_photo_file(filename: str, photos_dir: Path) -> None:
    if not filename:
        return
    target = (photos_dir / filename).resolve()
    try:
        if target.parent == photos_dir.resolve() and target.is_file():
            target.unlink()
    except OSError:
        pass


def save_item_photo(
    conn: sqlite3.Connection,
    item_code: str,
    raw_bytes: bytes,
    ext: str = ".jpg",
    photos_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    existing = conn.execute("SELECT photo_path FROM items WHERE item_code = ?", (item_code,)).fetchone()
    if not existing:
        raise ValueError(f"Item '{item_code}' not found.")
    if not raw_bytes:
        raise ValueError("Image data is empty.")

    clean_ext = ext.lower().strip()
    if not clean_ext.startswith("."):
        clean_ext = "." + clean_ext
    if clean_ext not in {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}:
        raise ValueError("Unsupported image format. Use JPG, PNG, WEBP, GIF, or BMP.")

    pdir = photos_dir or get_photos_dir()
    pdir.mkdir(parents=True, exist_ok=True)
    safe_code = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in item_code)
    stamp = datetime.datetime.now().strftime("%Y%m%d%H%M%S%f")
    filename = f"{safe_code}_{stamp}{clean_ext}"
    (pdir / filename).write_bytes(raw_bytes)

    old_file = existing["photo_path"] or ""
    conn.execute("UPDATE items SET photo_path = ? WHERE item_code = ?", (filename, item_code))
    conn.commit()
    if old_file and old_file != filename:
        _remove_photo_file(old_file, pdir)

    return next(x for x in get_inventory_rows(conn) if x["item_code"] == item_code)


def delete_item_photo(
    conn: sqlite3.Connection,
    item_code: str,
    photos_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    existing = conn.execute("SELECT photo_path FROM items WHERE item_code = ?", (item_code,)).fetchone()
    if not existing:
        raise ValueError(f"Item '{item_code}' not found.")
    old_file = existing["photo_path"] or ""
    conn.execute("UPDATE items SET photo_path = '' WHERE item_code = ?", (item_code,))
    conn.commit()
    if old_file:
        _remove_photo_file(old_file, photos_dir or get_photos_dir())
    return next(x for x in get_inventory_rows(conn) if x["item_code"] == item_code)


def add_transaction(conn: sqlite3.Connection, payload: Dict[str, Any], auto_commit: bool = True) -> Dict[str, Any]:
    tx_type = (payload.get("tx_type") or "").strip().upper()
    if tx_type not in ("IN", "OUT"):
        raise ValueError("Transaction type must be IN or OUT.")

    item_code = (payload.get("item_code") or "").strip().upper()
    item = conn.execute("SELECT * FROM items WHERE item_code = ? AND is_active = 1", (item_code,)).fetchone()
    if not item:
        raise ValueError(f"Item '{item_code}' not found in active inventory.")

    qty = float(payload.get("quantity") or 0)
    if qty <= 0:
        raise ValueError("Quantity must be greater than 0.")

    tx_date = normalize_date_iso(payload.get("tx_date"))
    unit_price = float(payload.get("unit_price") or 0)
    total_value = round(qty * unit_price, 2)
    now = datetime.datetime.now().isoformat(timespec="seconds")

    cur = conn.execute(
        """
        INSERT INTO transactions (
            tx_date, tx_type, item_code, quantity, crpa,
            unit_price, total_value, party, purpose, entered_by,
            vendor_id, po_id, build_log_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            tx_date,
            tx_type,
            item_code,
            qty,
            (payload.get("crpa") or "").strip(),
            unit_price,
            total_value,
            (payload.get("party") or "").strip(),
            (payload.get("purpose") or "").strip(),
            (payload.get("entered_by") or "").strip(),
            (payload.get("vendor_id") or "").strip(),
            payload.get("po_id"),
            payload.get("build_log_id"),
            now,
        ),
    )

    if tx_type == "IN" and unit_price > 0:
        conn.execute("UPDATE items SET unit_price = ? WHERE item_code = ?", (unit_price, item_code))

    if auto_commit:
        conn.commit()

    tx_id = cur.lastrowid
    row = conn.execute(
        """
        SELECT t.*, i.item_name, i.unit
        FROM transactions t
        LEFT JOIN items i ON i.item_code = t.item_code
        WHERE t.id = ?
        """,
        (tx_id,),
    ).fetchone()
    return dict(row)


def execute_crpa_build(
    conn: sqlite3.Connection,
    crpa: str,
    qty_built: int,
    built_by: str,
    notes: str = "",
    allow_negative: bool = False,
) -> Dict[str, Any]:
    if qty_built <= 0:
        raise ValueError("Build quantity must be at least 1.")
    bom = get_bom_for_crpa(conn, crpa)
    if not bom["items"]:
        raise ValueError(f"No BOM items configured for {crpa}.")

    short_items = []
    for item in bom["items"]:
        needed = qty_built * item["qty_per_unit"]
        if item["current_stock"] < needed:
            short_items.append(
                {
                    "item_code": item["item_code"],
                    "item_name": item["item_name"],
                    "needed": needed,
                    "available": item["current_stock"],
                }
            )

    if short_items and not allow_negative:
        names = ", ".join(f"{x['item_code']} (need {x['needed']}, have {x['available']})" for x in short_items[:5])
        raise ValueError(f"Insufficient stock for {len(short_items)} item(s): {names}")

    now = datetime.datetime.now().isoformat(timespec="seconds")
    today = datetime.date.today().isoformat()
    purpose = f"1-Click Build: {qty_built}x {crpa}" + (f" - {notes.strip()}" if notes.strip() else "")

    cur = conn.execute(
        "INSERT INTO build_logs (crpa, qty_built, built_by, notes, created_at) VALUES (?, ?, ?, ?, ?)",
        (crpa, qty_built, built_by.strip(), notes.strip(), now),
    )
    build_log_id = cur.lastrowid

    created_count = 0
    for item in bom["items"]:
        deduct_qty = qty_built * item["qty_per_unit"]
        add_transaction(
            conn,
            {
                "tx_date": today,
                "tx_type": "OUT",
                "item_code": item["item_code"],
                "quantity": deduct_qty,
                "crpa": crpa,
                "unit_price": 0,
                "party": "",
                "purpose": purpose,
                "entered_by": built_by.strip(),
                "build_log_id": build_log_id,
            },
            auto_commit=False,
        )
        created_count += 1

    conn.commit()
    return {
        "build_log_id": build_log_id,
        "crpa": crpa,
        "qty_built": qty_built,
        "transactions_created": created_count,
        "short_items_warning": short_items,
    }


def delete_build_log(conn: sqlite3.Connection, build_log_id: int) -> Dict[str, Any]:
    """Undo/remove a 1-Click CRPA build and all OUT transactions created by it."""
    row = conn.execute("SELECT * FROM build_logs WHERE id = ?", (build_log_id,)).fetchone()
    if not row:
        raise ValueError(f"Build log #{build_log_id} not found.")
    tx_count = conn.execute(
        "SELECT COUNT(*) AS c FROM transactions WHERE build_log_id = ?",
        (build_log_id,),
    ).fetchone()["c"]
    conn.execute("DELETE FROM transactions WHERE build_log_id = ?", (build_log_id,))
    conn.execute("DELETE FROM build_logs WHERE id = ?", (build_log_id,))
    conn.commit()
    return {
        "deleted_build_log_id": build_log_id,
        "crpa": row["crpa"],
        "qty_built": int(row["qty_built"]),
        "transactions_deleted": int(tx_count),
    }


def get_purchase_orders(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    pos = conn.execute(
        """
        SELECT po.*, COALESCE(v.name, '') AS vendor_name
        FROM purchase_orders po
        LEFT JOIN vendors v ON v.vendor_id = po.vendor_id
        ORDER BY po.po_id DESC
        """
    ).fetchall()
    result = []
    for po in pos:
        d = dict(po)
        lines = [
            dict(r)
            for r in conn.execute(
                """
                SELECT poi.*, i.item_name, i.unit
                FROM purchase_order_items poi
                LEFT JOIN items i ON i.item_code = poi.item_code
                WHERE poi.po_id = ?
                ORDER BY poi.id ASC
                """,
                (d["po_id"],),
            ).fetchall()
        ]
        d["items"] = lines
        d["total_amount"] = round(sum(float(x["qty_ordered"]) * float(x["unit_price"]) for x in lines), 2)
        result.append(d)
    return result


def create_purchase_order(conn: sqlite3.Connection, payload: Dict[str, Any]) -> Dict[str, Any]:
    lines = payload.get("items") or []
    if not lines:
        raise ValueError("Purchase order must have at least one item.")

    today = datetime.date.today().isoformat()
    now = datetime.datetime.now().isoformat(timespec="seconds")
    seq = conn.execute("SELECT COALESCE(MAX(po_id), 0) + 1 AS n FROM purchase_orders").fetchone()["n"]
    po_number = (payload.get("po_number") or f"PO-{datetime.date.today().strftime('%Y%m')}-{seq:03d}").strip()
    vendor_id = (payload.get("vendor_id") or "").strip() or None
    status = (payload.get("status") or "ORDERED").strip().upper()
    if status not in ("DRAFT", "ORDERED"):
        status = "ORDERED"

    cur = conn.execute(
        """
        INSERT INTO purchase_orders (po_number, vendor_id, status, order_date, expected_date, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            po_number,
            vendor_id,
            status,
            (payload.get("order_date") or today).strip(),
            (payload.get("expected_date") or "").strip(),
            (payload.get("notes") or "").strip(),
            (payload.get("created_by") or "").strip(),
            now,
        ),
    )
    po_id = cur.lastrowid

    for line in lines:
        qty = float(line.get("qty_ordered") or 0)
        if qty <= 0:
            continue
        conn.execute(
            """
            INSERT INTO purchase_order_items (po_id, item_code, qty_ordered, unit_price, qty_received)
            VALUES (?, ?, ?, ?, 0)
            """,
            (po_id, line["item_code"].strip().upper(), qty, float(line.get("unit_price") or 0)),
        )

    conn.commit()
    return next(p for p in get_purchase_orders(conn) if p["po_id"] == po_id)


def receive_purchase_order(conn: sqlite3.Connection, po_id: int, received_by: str) -> Dict[str, Any]:
    po = conn.execute(
        """
        SELECT po.*, COALESCE(v.name, '') AS vendor_name
        FROM purchase_orders po
        LEFT JOIN vendors v ON v.vendor_id = po.vendor_id
        WHERE po.po_id = ?
        """,
        (po_id,),
    ).fetchone()
    if not po:
        raise ValueError("Purchase Order not found.")
    if po["status"] == "RECEIVED":
        raise ValueError("Purchase Order is already marked RECEIVED.")
    if po["status"] == "CANCELLED":
        raise ValueError("Cancelled Purchase Order cannot be received.")

    lines = conn.execute(
        "SELECT * FROM purchase_order_items WHERE po_id = ?", (po_id,)
    ).fetchall()
    today = datetime.date.today().isoformat()

    for line in lines:
        qty = float(line["qty_ordered"])
        if qty <= 0:
            continue
        add_transaction(
            conn,
            {
                "tx_date": today,
                "tx_type": "IN",
                "item_code": line["item_code"],
                "quantity": qty,
                "crpa": "General",
                "unit_price": float(line["unit_price"] or 0),
                "party": po["vendor_name"] or (po["vendor_id"] or ""),
                "purpose": f"PO Received: {po['po_number']}",
                "entered_by": received_by.strip(),
                "vendor_id": po["vendor_id"] or "",
                "po_id": po_id,
            },
            auto_commit=False,
        )
        conn.execute(
            "UPDATE purchase_order_items SET qty_received = ? WHERE id = ?",
            (qty, line["id"]),
        )

    conn.execute(
        "UPDATE purchase_orders SET status = 'RECEIVED', received_date = ? WHERE po_id = ?",
        (today, po_id),
    )
    conn.commit()
    return next(p for p in get_purchase_orders(conn) if p["po_id"] == po_id)
