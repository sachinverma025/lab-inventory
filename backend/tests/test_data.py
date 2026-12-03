"""Excel/CSV import-export and importing the OLD app's database."""
from __future__ import annotations

import io
import sqlite3
import zipfile
from pathlib import Path

from openpyxl import Workbook

from .conftest import ok

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def inv(c):
    return {x["item_code"]: x for x in ok(c.get("/api/items"))}


def _xlsx(sheets: dict[str, list[list]]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# Same layout as the ORIGINAL app's export (incl. its "Qty per NR4" columns).
OLD_STYLE = _xlsx({
    "Inventory": [
        ["Item Code", "Item Name", "Category", "Mfr Part No.", "Unit", "Opening Stock", "Total IN", "Total OUT", "Current Stock",
         "Minimum Stock", "Stock Status", "Lab Location", "Unit Price (Rs)", "Remarks", "Qty per NR4", "Qty per NR8"],
        ["CON-SMA-001", "SMA connector", "Connector", "SMA-F", "PCS", 10, 0, 0, 10, 2, "IN STOCK", "Rack A", 45, "", 4, 8],
        ["XYZ-ABC-001", "New category item", "Brand New Cat", "", "PCS", 1, "", "", "", "", "", "", 0, "", "", ""],
        ["bad code!", "Broken", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ],
    "Transactions": [
        ["Date", "Type (IN/OUT)", "Item Code", "Item Name", "Quantity", "Unit", "CRPA", "Unit Price (Rs)", "Total Value (Rs)",
         "Received From / Issued To", "Purpose / Remarks", "Entered By"],
        ["02-12-26", "IN", "CON-SMA-001", "", 5, "", "General", 50, 250, "RF Mart", "Bill 77", "RAHUL"],
        ["03-12-26", "OUT", "CON-SMA-001", "", 3, "", "NR4", 0, 0, "Assembly", "Batch 1", "RAHUL"],
        ["04-12-26", "OUT", "NOPE-001", "", 1, "", "", 0, 0, "", "", ""],
    ],
})


def test_import_dry_run_changes_nothing(admin):
    boms_before = ok(admin.get("/api/boms"))  # the NR4 / NR4+4 / NR8 presets from setup
    r = ok(admin.post("/api/import", files={"file": ("old.xlsx", OLD_STYLE, XLSX)}, data={"dry_run": "true"}))
    assert r["dry_run"] and r["items_added"] == 2 and r["transactions_added"] == 2
    assert len(r["errors"]) == 2  # 'bad code!' and unknown NOPE-001, reported not fatal
    assert inv(admin) == {}
    assert ok(admin.get("/api/boms")) == boms_before


def test_import_real_matches_original_format(admin):
    r = ok(admin.post("/api/import", files={"file": ("old.xlsx", OLD_STYLE, XLSX)}, data={"dry_run": "false"}))
    # NR4 / NR8 already exist as presets, so the old file's quantities land in them.
    assert r["items_added"] == 2 and not r["boms_created"]
    assert "XYZ" in r["categories_created"]
    i = inv(admin)["CON-SMA-001"]
    assert i["current_stock"] == 12 and i["unit_price"] == 50  # IN at 50 updates price, like the old app
    assert i["bom_qtys"] == {"NR4": 4, "NR8": 8}
    rows = ok(admin.get("/api/transactions?item_code=CON-SMA-001"))["rows"]
    assert {t["entered_by"] for t in rows} == {"RAHUL"}  # old names preserved
    # importing the same file again doesn't duplicate transactions
    r2 = ok(admin.post("/api/import", files={"file": ("old.xlsx", OLD_STYLE, XLSX)}, data={"dry_run": "false"}))
    assert r2["transactions_added"] == 0 and r2["transactions_skipped_duplicate"] == 2 and r2["items_updated"] == 2
    assert any("pre_import" in b["name"] for b in ok(admin.get("/api/backups"))["backups"])


def test_export_then_import_roundtrip(seeded, client):
    xlsx = seeded.get("/api/export/xlsx").content
    r = ok(seeded.post("/api/import", files={"file": ("export.xlsx", xlsx, XLSX)}, data={"dry_run": "true"}))
    assert r["items_updated"] == 4 and r["transactions_skipped_duplicate"] == 2 and not r["errors"]


def test_csv_export_neutralises_formulas(seeded):
    ok(seeded.post("/api/items", json={"item_code": "CON-GEN-005", "item_name": "=HYPERLINK(\"http://evil\",\"x\")"}))
    text = seeded.get("/api/export/csv/inventory").content.decode("utf-8-sig")
    assert "'=HYPERLINK" in text
    assert seeded.get("/api/export/csv/secrets").status_code == 400


def test_import_requires_manager_and_rejects_junk(seeded, make_user):
    op = make_user("operator")
    assert op.post("/api/import", files={"file": ("a.xlsx", OLD_STYLE, XLSX)}).status_code == 403
    r = seeded.post("/api/import", files={"file": ("a.xlsx", b"not a zip", XLSX)})
    assert r.status_code == 400
    r = seeded.post("/api/import", files={"file": ("a.txt", b"hello", "text/plain")})
    assert r.status_code == 400


def test_backup_download_and_upload_restore(seeded):
    b = ok(seeded.post("/api/backups"))
    raw = seeded.get(f"/api/backups/{b['name']}").content
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        data = zf.read("data.json").decode()
    assert "password" not in data and "token" not in data  # no credentials in backups
    ok(seeded.post("/api/items/CON-GEN-001/retire"))
    ok(seeded.post("/api/backups/upload-restore", files={"file": ("b.zip", raw, "application/zip")}))
    assert "CON-GEN-001" in inv(seeded)


# --------------------------------------------------------------------------- legacy (old app) import

OLD_SCHEMA = """
CREATE TABLE categories (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE prefixes (prefix TEXT PRIMARY KEY, cat_code TEXT NOT NULL, description TEXT NOT NULL, next_seq INTEGER NOT NULL DEFAULT 1);
CREATE TABLE items (item_code TEXT PRIMARY KEY, item_name TEXT NOT NULL, category_code TEXT NOT NULL, mfr_part_no TEXT DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'PCS', opening_stock REAL NOT NULL DEFAULT 0, min_stock REAL, lab_location TEXT DEFAULT '',
  unit_price REAL NOT NULL DEFAULT 0, remarks TEXT DEFAULT '', qty_nr4 REAL NOT NULL DEFAULT 0, qty_nr4_4 REAL NOT NULL DEFAULT 0,
  qty_nr8 REAL NOT NULL DEFAULT 0, photo_path TEXT DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE vendors (vendor_id TEXT PRIMARY KEY, name TEXT NOT NULL, contact_person TEXT DEFAULT '', mobile TEXT DEFAULT '',
  email TEXT DEFAULT '', address TEXT DEFAULT '', gstin TEXT DEFAULT '', items_supplied TEXT DEFAULT '', remarks TEXT DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE purchase_orders (po_id INTEGER PRIMARY KEY AUTOINCREMENT, po_number TEXT NOT NULL UNIQUE, vendor_id TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT', order_date TEXT NOT NULL, expected_date TEXT DEFAULT '', received_date TEXT DEFAULT '',
  notes TEXT DEFAULT '', created_by TEXT DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE purchase_order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, po_id INTEGER NOT NULL, item_code TEXT NOT NULL,
  qty_ordered REAL NOT NULL, unit_price REAL NOT NULL DEFAULT 0, qty_received REAL NOT NULL DEFAULT 0);
CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, tx_date TEXT NOT NULL, tx_type TEXT NOT NULL, item_code TEXT NOT NULL,
  quantity REAL NOT NULL, crpa TEXT DEFAULT '', unit_price REAL NOT NULL DEFAULT 0, total_value REAL NOT NULL DEFAULT 0,
  party TEXT DEFAULT '', purpose TEXT DEFAULT '', entered_by TEXT DEFAULT '', vendor_id TEXT DEFAULT '', po_id INTEGER,
  build_log_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE build_plans (crpa TEXT PRIMARY KEY, planned_qty INTEGER NOT NULL DEFAULT 0);
CREATE TABLE build_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, crpa TEXT NOT NULL, qty_built INTEGER NOT NULL,
  built_by TEXT DEFAULT '', notes TEXT DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def _old_db(path: Path, with_bom_tables: bool = False) -> bytes:
    conn = sqlite3.connect(path)
    conn.executescript(OLD_SCHEMA)
    if with_bom_tables:
        conn.executescript("""
        CREATE TABLE boms (bom_id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT DEFAULT '',
          planned_qty INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
        CREATE TABLE bom_items (id INTEGER PRIMARY KEY AUTOINCREMENT, bom_id INTEGER NOT NULL, item_code TEXT NOT NULL, qty_per_unit REAL NOT NULL);
        INSERT INTO boms VALUES (7, 'NR12', 'Twelve', 3, 1, '2026-01-01T10:00:00');
        INSERT INTO bom_items (bom_id, item_code, qty_per_unit) VALUES (7, 'CON-GEN-001', 12);
        """)
    now = "2026-01-05T09:00:00"
    conn.executescript(f"""
    INSERT INTO categories VALUES ('CON','Connector'), ('ELC','Electronic Component');
    INSERT INTO prefixes VALUES ('CON-GEN','CON','General connector', 3);
    INSERT INTO items VALUES ('CON-GEN-001','SMA female','CON','SMA-F','PCS',10,2,'Rack A',40.5,'',4,8,16,'CON-GEN-001_1.png',1,1,'{now}');
    INSERT INTO items VALUES ('CON-GEN-002','Retired thing','CON','','PCS',0,NULL,'',0,'',0,0,0,'',2,0,'{now}');
    INSERT INTO items VALUES ('ELC-GEN-001','LED','ELC','','PCS',100,10,'Bin 3',1,'',2,0,0,'',3,1,'{now}');
    INSERT INTO vendors VALUES ('VND-001','RF Mart','Amit','999','a@rf.in','Delhi','07AAAAA0000A1Z5','SMA','', '{now}');
    INSERT INTO purchase_orders VALUES (1,'PO-202601-001','VND-001','RECEIVED','2026-01-06','','2026-01-08','','ADMIN','{now}');
    INSERT INTO purchase_order_items (po_id,item_code,qty_ordered,unit_price,qty_received) VALUES (1,'CON-GEN-001',20,40.5,20);
    INSERT INTO build_plans VALUES ('NR4',2),('NR4+4',0),('NR8',1);
    INSERT INTO build_logs VALUES (1,'NR4',1,'RAHUL','first','{now}');
    INSERT INTO transactions (tx_date,tx_type,item_code,quantity,crpa,unit_price,total_value,party,purpose,entered_by,vendor_id,po_id,build_log_id,created_at)
      VALUES ('2026-01-08','IN','CON-GEN-001',20,'General',40.5,810,'RF Mart','PO Received: PO-202601-001','ADMIN','VND-001',1,NULL,'{now}'),
             ('2026-01-09','OUT','CON-GEN-001',4,'NR4',0,0,'','1-Click Build: 1x NR4','RAHUL','',NULL,1,'{now}'),
             ('2026-01-09','OUT','ELC-GEN-001',2,'NR4',0,0,'','1-Click Build: 1x NR4','RAHUL','',NULL,1,'{now}'),
             ('2026-01-10','OUT','ELC-GEN-001',0,'',0,0,'','zero qty junk','X','',NULL,NULL,'{now}');
    INSERT INTO settings VALUES ('lab_name','ELECTRONICS LAB - CRPA INVENTORY'), ('staff_users','["ADMIN","RAHUL","PRIYA"]');
    """)
    conn.commit()
    conn.close()
    return path.read_bytes()


def _png() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (20, 20), (10, 200, 10)).save(buf, format="PNG")
    return buf.getvalue()


def test_legacy_import_from_old_data_folder_zip(admin, tmp_path):
    raw_db = _old_db(tmp_path / "lab_inventory.db")
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as zf:
        zf.writestr("data/lab_inventory.db", raw_db)
        zf.writestr("data/photos/CON-GEN-001_1.png", _png())
        zf.writestr("data/backups/lab_inventory_auto_1.db", b"ignored")
    # fresh install already has starter categories: must ask for replace
    r = admin.post("/api/legacy-import", files={"file": ("data.zip", z.getvalue(), "application/zip")})
    assert r.status_code == 400 and "replace" in r.json()["detail"]
    res = ok(admin.post("/api/legacy-import", files={"file": ("data.zip", z.getvalue(), "application/zip")}, data={"replace": "true"}))
    assert res["imported"]["items"] == 3 and res["imported"]["transactions"] == 3 and res["imported"]["photos"] == 1
    assert res["old_staff_names"] == ["ADMIN", "RAHUL", "PRIYA"]
    assert any("quantity was 0" in w for w in res["warnings"])

    items = inv(admin)
    assert "CON-GEN-002" not in items  # retired stays retired
    sma = items["CON-GEN-001"]
    assert sma["current_stock"] == 26 and sma["unit_price"] == 40.5 and sma["photo_url"]
    assert sma["bom_qtys"] == {"NR4": 4, "NR4+4": 8, "NR8": 16}  # old columns -> real BOMs
    boms = {b["name"]: b for b in ok(admin.get("/api/boms"))}
    assert boms["NR4"]["planned_qty"] == 2 and boms["NR8"]["planned_qty"] == 1

    builds = ok(admin.get("/api/builds"))
    assert builds[0]["crpa"] == "NR4" and builds[0]["tx_count"] == 2 and builds[0]["built_by"] == "RAHUL"
    po = ok(admin.get("/api/purchase-orders"))[0]
    assert po["status"] == "RECEIVED" and po["vendor_name"] == "RF Mart"
    assert ok(admin.get("/api/auth/status"))["lab_name"] == "ELECTRONICS LAB - CRPA INVENTORY"
    coding = ok(admin.get("/api/coding"))
    assert next(p for p in coding["prefixes"] if p["prefix"] == "CON-GEN")["next_code"] == "CON-GEN-003"

    # the imported data keeps working: undo the old build, add new entries
    ok(admin.delete(f"/api/builds/{builds[0]['id']}"))
    assert inv(admin)["CON-GEN-001"]["current_stock"] == 30
    ok(admin.post("/api/transactions", json={"tx_type": "OUT", "item_code": "CON-GEN-001", "quantity": 1}))
    ok(admin.post("/api/vendors", json={"name": "Second vendor"}))
    assert {v["vendor_code"] for v in ok(admin.get("/api/vendors"))} == {"VND-001", "VND-002"}


def test_legacy_import_plain_db_with_bom_tables(admin, tmp_path):
    raw_db = _old_db(tmp_path / "lab_inventory.db", with_bom_tables=True)
    res = ok(admin.post("/api/legacy-import", files={"file": ("lab_inventory.db", raw_db, "application/octet-stream")},
                        data={"replace": "true"}))
    assert res["imported"]["boms"] == 1
    assert inv(admin)["CON-GEN-001"]["bom_qtys"] == {"NR12": 12}
    assert any("photo" in w for w in res["warnings"])  # photos weren't uploaded


def test_legacy_import_rejects_non_db(admin):
    r = admin.post("/api/legacy-import", files={"file": ("x.db", b"hello world", "application/octet-stream")}, data={"replace": "true"})
    assert r.status_code == 400
    assert ok(admin.get("/api/coding"))["categories"]  # nothing was wiped


def test_cli_import_legacy_and_create_admin(app_env, tmp_path, monkeypatch):
    from app import cli

    raw = _old_db(tmp_path / "lab_inventory.db")
    assert cli.main(["import-legacy", str(tmp_path / "lab_inventory.db")]) == 0
    monkeypatch.setattr("getpass.getpass", lambda prompt="": "Cli#Pass123")
    assert cli.main(["create-admin", "boss"]) == 0
    assert raw
