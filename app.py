import base64
import datetime
import json
import os
import socket
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path
from typing import Any, Dict

APP_DIR = Path(__file__).resolve().parent
UI_DIR = APP_DIR / "ui"

# Ensure pythonw.exe (where stdout/stderr are None) never crashes on print/logging
_log_dir = APP_DIR / "data"
_log_dir.mkdir(parents=True, exist_ok=True)
_log_file = open(_log_dir / "app.log", "a", encoding="utf-8", buffering=1)
if sys.stdout is None:
    sys.stdout = _log_file
if sys.stderr is None:
    sys.stderr = _log_file

from bottle import BaseRequest, Bottle, request, response, static_file

# Allow image uploads larger than Bottle's 100 KB default memfile limit
BaseRequest.MEMFILE_MAX = 16 * 1024 * 1024

import db
import excel_io
import seed_data

api = Bottle()
_db_lock = threading.Lock()
_conn = db.get_conn()
db.init_db(_conn)
seed_data.seed_if_empty(_conn)

_window_ref: Any = None


def json_ok(data: Any, status: int = 200):
    response.status = status
    response.content_type = "application/json; charset=utf-8"
    return json.dumps({"ok": True, "data": data}, ensure_ascii=False)


def json_err(message: str, status: int = 400):
    response.status = status
    response.content_type = "application/json; charset=utf-8"
    return json.dumps({"ok": False, "error": message}, ensure_ascii=False)


@api.error(413)
def handle_413(_err):
    return json_err("Uploaded image is too large (max 16 MB).", 413)


@api.error(500)
def handle_500(err):
    msg = getattr(err, "body", None) or str(err) or "Internal server error"
    return json_err(str(msg), 500)


def _body() -> Dict[str, Any]:
    try:
        raw = request.body.read().decode("utf-8")
        return json.loads(raw) if raw else {}
    except Exception:
        return {}


@api.route("/")
def serve_index():
    return static_file("index.html", root=str(UI_DIR))


@api.route("/assets/<filepath:path>")
def serve_assets(filepath: str):
    return static_file(filepath, root=str(UI_DIR))


@api.route("/photos/<filepath:path>")
def serve_photos(filepath: str):
    return static_file(filepath, root=str(db.get_photos_dir()))


@api.get("/api/dashboard")
def route_dashboard():
    with _db_lock:
        return json_ok(db.get_dashboard_summary(_conn))


@api.get("/api/inventory")
def route_get_inventory():
    with _db_lock:
        return json_ok(db.get_inventory_rows(_conn))


@api.post("/api/inventory")
def route_create_item():
    payload = _body()
    with _db_lock:
        try:
            item = db.create_item(_conn, payload)
            return json_ok(item, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/inventory/<item_code>")
def route_update_item(item_code: str):
    payload = _body()
    with _db_lock:
        try:
            item = db.update_item(_conn, item_code, payload)
            return json_ok(item)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/inventory/<item_code>")
def route_delete_item(item_code: str):
    with _db_lock:
        try:
            db.deactivate_item(_conn, item_code)
            return json_ok({"deleted": item_code})
        except Exception as e:
            return json_err(str(e), 400)


_MIME_EXT_MAP = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/bmp": ".bmp",
}


@api.post("/api/inventory/<item_code>/photo")
def route_upload_item_photo(item_code: str):
    raw_bytes = b""
    ext = ".jpg"

    upload = request.files.get("photo")
    if upload is not None:
        raw_bytes = upload.file.read()
        ext = Path(upload.filename or "photo.jpg").suffix or ".jpg"
    else:
        payload = _body()
        data_url = str(payload.get("data_url") or "")
        filename = str(payload.get("filename") or "")
        if filename and Path(filename).suffix:
            ext = Path(filename).suffix
        if data_url.startswith("data:") and "," in data_url:
            header, b64_part = data_url.split(",", 1)
            mime = header[5:].split(";", 1)[0].strip().lower()
            ext = _MIME_EXT_MAP.get(mime, ext)
            try:
                raw_bytes = base64.b64decode(b64_part)
            except Exception:
                return json_err("Invalid base64 image data.", 400)
        elif payload.get("base64"):
            try:
                raw_bytes = base64.b64decode(str(payload["base64"]))
            except Exception:
                return json_err("Invalid base64 image data.", 400)

    if not raw_bytes:
        return json_err("Please select a valid image file.", 400)
    if len(raw_bytes) > 10 * 1024 * 1024:
        return json_err("Image is too large (max 10 MB).", 400)

    with _db_lock:
        try:
            item = db.save_item_photo(_conn, item_code, raw_bytes, ext)
            return json_ok(item)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/inventory/<item_code>/photo")
def route_delete_item_photo(item_code: str):
    with _db_lock:
        try:
            item = db.delete_item_photo(_conn, item_code)
            return json_ok(item)
        except Exception as e:
            return json_err(str(e), 400)


@api.get("/api/boms")
def route_list_boms():
    with _db_lock:
        return json_ok(db.list_boms(_conn))


@api.post("/api/boms")
def route_create_bom():
    payload = _body()
    with _db_lock:
        try:
            bom = db.create_bom(
                _conn,
                str(payload.get("name") or ""),
                str(payload.get("description") or ""),
                str(payload.get("clone_from") or ""),
            )
            return json_ok(bom, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/boms/<crpa>")
def route_update_bom(crpa: str):
    payload = _body()
    with _db_lock:
        try:
            bom = db.update_bom_meta(
                _conn,
                crpa,
                payload.get("name"),
                payload.get("description"),
            )
            return json_ok(bom)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/boms/<crpa>")
def route_delete_bom(crpa: str):
    with _db_lock:
        try:
            db.delete_bom(_conn, crpa)
            return json_ok({"deleted": crpa})
        except Exception as e:
            return json_err(str(e), 400)


@api.get("/api/bom/<crpa>")
def route_get_bom(crpa: str):
    with _db_lock:
        try:
            return json_ok(db.get_bom_for_crpa(_conn, crpa))
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/bom/<crpa>/plan")
def route_update_plan(crpa: str):
    payload = _body()
    try:
        qty = max(0, int(payload.get("planned_qty") or 0))
    except (ValueError, TypeError):
        return json_err("Planned quantity must be a whole number.", 400)
    with _db_lock:
        try:
            return json_ok(db.set_bom_plan(_conn, crpa, qty))
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/bom/<crpa>/items")
def route_set_bom_item(crpa: str):
    payload = _body()
    with _db_lock:
        try:
            item_code = str(payload.get("item_code") or "")
            qty = float(payload.get("qty_per_unit") or 0)
            return json_ok(db.set_bom_item(_conn, crpa, item_code, qty))
        except Exception as e:
            return json_err(str(e), 400)


@api.post("/api/bom/<crpa>/build")
def route_execute_build(crpa: str):
    payload = _body()
    with _db_lock:
        try:
            qty_built = int(payload.get("qty_built") or 0)
            built_by = str(payload.get("built_by") or "")
            notes = str(payload.get("notes") or "")
            allow_neg = bool(payload.get("allow_negative", False))
            res = db.execute_crpa_build(_conn, crpa, qty_built, built_by, notes, allow_neg)
            return json_ok(res, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.get("/api/build-logs")
def route_build_logs():
    with _db_lock:
        rows = [
            dict(r)
            for r in _conn.execute(
                """
                SELECT b.*,
                    (SELECT COUNT(*) FROM transactions t WHERE t.build_log_id = b.id) AS tx_count
                FROM build_logs b
                ORDER BY b.id DESC LIMIT 50
                """
            ).fetchall()
        ]
        return json_ok(rows)


@api.delete("/api/build-logs/<build_log_id:int>")
def route_delete_build_log(build_log_id: int):
    with _db_lock:
        try:
            res = db.delete_build_log(_conn, build_log_id)
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


@api.get("/api/shortages")
def route_shortages():
    with _db_lock:
        return json_ok(db.get_shortage_list(_conn))


@api.get("/api/transactions")
def route_get_transactions():
    tx_type = (request.query.get("type") or "").strip().upper()
    item_code = (request.query.get("item_code") or "").strip().upper()
    crpa = (request.query.get("crpa") or "").strip()
    search = (request.query.get("search") or "").strip().lower()
    with _db_lock:
        sql = """
            SELECT t.*, i.item_name, i.unit
            FROM transactions t
            LEFT JOIN items i ON i.item_code = t.item_code
            WHERE 1=1
        """
        params = []
        if tx_type in ("IN", "OUT"):
            sql += " AND t.tx_type = ?"
            params.append(tx_type)
        if item_code:
            sql += " AND t.item_code = ?"
            params.append(item_code)
        if crpa:
            sql += " AND t.crpa = ?"
            params.append(crpa)
        sql += " ORDER BY t.tx_date DESC, t.id DESC"
        rows = [dict(r) for r in _conn.execute(sql, params).fetchall()]
        if search:
            rows = [
                r
                for r in rows
                if search in (r["item_code"] or "").lower()
                or search in (r["item_name"] or "").lower()
                or search in (r["purpose"] or "").lower()
                or search in (r["party"] or "").lower()
                or search in (r["entered_by"] or "").lower()
            ]
        return json_ok(rows)


@api.post("/api/transactions")
def route_add_transaction():
    payload = _body()
    with _db_lock:
        try:
            tx = db.add_transaction(_conn, payload)
            return json_ok(tx, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/transactions/<tx_id:int>")
def route_delete_transaction(tx_id: int):
    with _db_lock:
        existing = _conn.execute("SELECT 1 FROM transactions WHERE id = ?", (tx_id,)).fetchone()
        if not existing:
            return json_err("Transaction not found.", 404)
        _conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
        _conn.commit()
        return json_ok({"deleted": tx_id})


@api.get("/api/coding")
def route_get_coding():
    with _db_lock:
        return json_ok(db.get_coding_system(_conn))


@api.post("/api/coding/category")
def route_add_category():
    payload = _body()
    with _db_lock:
        try:
            res = db.add_category(_conn, payload.get("code", ""), payload.get("name", ""))
            return json_ok(res, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/coding/category/<code>")
def route_update_category(code: str):
    payload = _body()
    with _db_lock:
        try:
            new_code = payload.get("code", code)
            name = payload.get("name", "")
            res = db.update_category(_conn, code, str(new_code or ""), str(name or ""))
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/coding/category/<code>")
def route_delete_category(code: str):
    with _db_lock:
        try:
            res = db.delete_category(_conn, code)
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


@api.post("/api/coding/prefix")
def route_add_prefix():
    payload = _body()
    with _db_lock:
        try:
            res = db.add_prefix(_conn, payload.get("prefix", ""), payload.get("description", ""))
            return json_ok(res, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/coding/prefix/<prefix>")
def route_update_prefix(prefix: str):
    payload = _body()
    with _db_lock:
        try:
            new_prefix = payload.get("prefix", prefix)
            description = payload.get("description", "")
            res = db.update_prefix(_conn, prefix, str(new_prefix or ""), str(description or ""))
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/coding/prefix/<prefix>")
def route_delete_prefix(prefix: str):
    with _db_lock:
        try:
            res = db.delete_prefix(_conn, prefix)
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


@api.get("/api/vendors")
def route_get_vendors():
    with _db_lock:
        rows = [dict(r) for r in _conn.execute("SELECT * FROM vendors ORDER BY vendor_id ASC").fetchall()]
        return json_ok(rows)


@api.post("/api/vendors")
def route_add_vendor():
    payload = _body()
    name = (payload.get("name") or "").strip()
    if not name:
        return json_err("Vendor / Company Name is required.", 400)
    with _db_lock:
        vid = (payload.get("vendor_id") or "").strip().upper()
        if not vid:
            cnt = _conn.execute("SELECT COUNT(*) AS c FROM vendors").fetchone()["c"]
            vid = f"VND-{cnt + 1:03d}"
            while _conn.execute("SELECT 1 FROM vendors WHERE vendor_id = ?", (vid,)).fetchone():
                cnt += 1
                vid = f"VND-{cnt + 1:03d}"
        now = datetime.datetime.now().isoformat(timespec="seconds")
        try:
            _conn.execute(
                """
                INSERT INTO vendors (vendor_id, name, contact_person, mobile, email, address, gstin, items_supplied, remarks, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    vid,
                    name,
                    (payload.get("contact_person") or "").strip(),
                    (payload.get("mobile") or "").strip(),
                    (payload.get("email") or "").strip(),
                    (payload.get("address") or "").strip(),
                    (payload.get("gstin") or "").strip(),
                    (payload.get("items_supplied") or "").strip(),
                    (payload.get("remarks") or "").strip(),
                    now,
                ),
            )
            _conn.commit()
            row = _conn.execute("SELECT * FROM vendors WHERE vendor_id = ?", (vid,)).fetchone()
            return json_ok(dict(row), 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.put("/api/vendors/<vendor_id>")
def route_update_vendor(vendor_id: str):
    payload = _body()
    with _db_lock:
        existing = _conn.execute("SELECT * FROM vendors WHERE vendor_id = ?", (vendor_id,)).fetchone()
        if not existing:
            return json_err("Vendor not found.", 404)
        _conn.execute(
            """
            UPDATE vendors SET
                name = ?, contact_person = ?, mobile = ?, email = ?,
                address = ?, gstin = ?, items_supplied = ?, remarks = ?
            WHERE vendor_id = ?
            """,
            (
                (payload.get("name", existing["name"]) or "").strip(),
                (payload.get("contact_person", existing["contact_person"]) or "").strip(),
                (payload.get("mobile", existing["mobile"]) or "").strip(),
                (payload.get("email", existing["email"]) or "").strip(),
                (payload.get("address", existing["address"]) or "").strip(),
                (payload.get("gstin", existing["gstin"]) or "").strip(),
                (payload.get("items_supplied", existing["items_supplied"]) or "").strip(),
                (payload.get("remarks", existing["remarks"]) or "").strip(),
                vendor_id,
            ),
        )
        _conn.commit()
        row = _conn.execute("SELECT * FROM vendors WHERE vendor_id = ?", (vendor_id,)).fetchone()
        return json_ok(dict(row))


@api.delete("/api/vendors/<vendor_id>")
def route_delete_vendor(vendor_id: str):
    with _db_lock:
        _conn.execute("DELETE FROM vendors WHERE vendor_id = ?", (vendor_id,))
        _conn.commit()
        return json_ok({"deleted": vendor_id})


@api.get("/api/purchase-orders")
def route_get_pos():
    with _db_lock:
        return json_ok(db.get_purchase_orders(_conn))


@api.post("/api/purchase-orders")
def route_create_po():
    payload = _body()
    with _db_lock:
        try:
            po = db.create_purchase_order(_conn, payload)
            return json_ok(po, 201)
        except Exception as e:
            return json_err(str(e), 400)


@api.post("/api/purchase-orders/<po_id:int>/receive")
def route_receive_po(po_id: int):
    payload = _body()
    with _db_lock:
        try:
            po = db.receive_purchase_order(_conn, po_id, str(payload.get("received_by") or ""))
            return json_ok(po)
        except Exception as e:
            return json_err(str(e), 400)


@api.post("/api/purchase-orders/<po_id:int>/cancel")
def route_cancel_po(po_id: int):
    with _db_lock:
        _conn.execute("UPDATE purchase_orders SET status = 'CANCELLED' WHERE po_id = ? AND status != 'RECEIVED'", (po_id,))
        _conn.commit()
        return json_ok({"cancelled": po_id})


@api.get("/api/settings")
def route_get_settings():
    with _db_lock:
        rows = {r["key"]: r["value"] for r in _conn.execute("SELECT key, value FROM settings").fetchall()}
        return json_ok(
            {
                "staff_users": json.loads(rows.get("staff_users", '["ADMIN","STAFF"]')),
                "active_user": rows.get("active_user", "ADMIN"),
                "lab_name": rows.get("lab_name", "ELECTRONICS LAB - CRPA INVENTORY"),
            }
        )


@api.put("/api/settings")
def route_update_settings():
    payload = _body()
    with _db_lock:
        if "staff_users" in payload and isinstance(payload["staff_users"], list):
            cleaned = [str(u).strip().upper() for u in payload["staff_users"] if str(u).strip()]
            _conn.execute(
                "INSERT INTO settings (key, value) VALUES ('staff_users', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (json.dumps(cleaned),),
            )
        if "active_user" in payload:
            _conn.execute(
                "INSERT INTO settings (key, value) VALUES ('active_user', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(payload["active_user"]).strip().upper(),),
            )
        if "lab_name" in payload:
            _conn.execute(
                "INSERT INTO settings (key, value) VALUES ('lab_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(payload["lab_name"]).strip(),),
            )
        _conn.commit()
        return route_get_settings()


def _pick_save_path(default_name: str, file_types: tuple) -> Path | None:
    if _window_ref is not None:
        try:
            import webview
            res = _window_ref.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename=default_name,
                file_types=file_types,
            )
            if res:
                return Path(res if isinstance(res, str) else res[0])
            return None
        except Exception:
            pass
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        ext = Path(default_name).suffix or ".xlsx"
        chosen = filedialog.asksaveasfilename(
            initialfile=default_name,
            defaultextension=ext,
            filetypes=[("Supported Files", f"*{ext}"), ("All Files", "*.*")],
        )
        root.destroy()
        return Path(chosen) if chosen else None
    except Exception:
        exports_dir = db.get_data_dir() / "exports"
        exports_dir.mkdir(parents=True, exist_ok=True)
        return exports_dir / default_name


def _pick_open_path(file_types: tuple) -> Path | None:
    if _window_ref is not None:
        try:
            import webview
            res = _window_ref.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=file_types,
            )
            if res:
                return Path(res if isinstance(res, str) else res[0])
            return None
        except Exception:
            pass
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        chosen = filedialog.askopenfilename(
            filetypes=[("Excel / CSV Files", "*.xlsx *.csv"), ("All Files", "*.*")],
        )
        root.destroy()
        return Path(chosen) if chosen else None
    except Exception:
        return None


@api.post("/api/export/xlsx")
def route_export_xlsx():
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M")
    out_path = _pick_save_path(
        f"CRPA_Lab_Inventory_{stamp}.xlsx",
        ("Excel Workbook (*.xlsx)",),
    )
    if out_path is None:
        return json_ok({"cancelled": True})
    if out_path.suffix.lower() != ".xlsx":
        out_path = out_path.with_suffix(".xlsx")
    with _db_lock:
        excel_io.export_full_xlsx(_conn, out_path)
    return json_ok({"cancelled": False, "path": str(out_path)})


@api.post("/api/export/csv")
def route_export_csv():
    payload = _body()
    kind = (payload.get("kind") or "inventory").lower()
    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M")
    out_path = _pick_save_path(f"CRPA_{kind}_{stamp}.csv", ("CSV Files (*.csv)",))
    if out_path is None:
        return json_ok({"cancelled": True})
    if out_path.suffix.lower() != ".csv":
        out_path = out_path.with_suffix(".csv")

    with _db_lock:
        if kind == "transactions":
            headers = [
                "Date", "Type (IN/OUT)", "Item Code", "Item Name", "Quantity", "Unit",
                "CRPA", "Unit Price", "Total Value", "Received From / Issued To", "Purpose / Remarks", "Entered By"
            ]
            rows = [
                [
                    db.format_date_dmy(r["tx_date"]), r["tx_type"], r["item_code"], r["item_name"] or "",
                    r["quantity"], r["unit"] or "", r["crpa"], r["unit_price"], r["total_value"],
                    r["party"], r["purpose"], r["entered_by"],
                ]
                for r in _conn.execute(
                    "SELECT t.*, i.item_name, i.unit FROM transactions t LEFT JOIN items i ON i.item_code = t.item_code ORDER BY t.tx_date DESC, t.id DESC"
                ).fetchall()
            ]
        elif kind == "shortages":
            headers = ["Sr", "Item Code", "Item Name", "Unit", "Current Stock", "Total Required", "Shortage", "Used In", "Unit Price", "Est Cost"]
            rows = [
                [s["sr"], s["item_code"], s["item_name"], s["unit"], s["current_stock"], s["total_required"], s["shortage"], s["used_in"], s["unit_price"], s["est_cost"]]
                for s in db.get_shortage_list(_conn)
            ]
        else:
            headers = [
                "Item Code", "Item Name", "Category", "Mfr Part No.", "Unit",
                "Opening Stock", "Total IN", "Total OUT", "Current Stock", "Minimum Stock",
                "Stock Status", "Lab Location", "Unit Price", "Remarks",
                "Qty per NR4", "Qty per NR4+4", "Qty per NR8", "Used In"
            ]
            rows = [
                [
                    x["item_code"], x["item_name"], x["category_name"], x["mfr_part_no"], x["unit"],
                    x["opening_stock"], x["total_in"], x["total_out"], x["current_stock"],
                    "" if x["min_stock"] is None else x["min_stock"],
                    x["stock_status"], x["lab_location"], x["unit_price"], x["remarks"],
                    x["qty_nr4"] or "", x["qty_nr4_4"] or "", x["qty_nr8"] or "", x["used_in"],
                ]
                for x in db.get_inventory_rows(_conn)
            ]
        excel_io.export_csv_table(headers, rows, out_path)
    return json_ok({"cancelled": False, "path": str(out_path)})


@api.post("/api/import")
def route_import():
    payload = _body()
    explicit_path = payload.get("path")
    file_path = Path(explicit_path) if explicit_path else _pick_open_path(("Excel / CSV Files (*.xlsx;*.csv)",))
    if file_path is None:
        return json_ok({"cancelled": True})
    if not file_path.exists():
        return json_err(f"File not found: {file_path}", 404)
    with _db_lock:
        try:
            stats = excel_io.import_rows_into_db(_conn, file_path)
            return json_ok({"cancelled": False, "path": str(file_path), **stats})
        except Exception as e:
            return json_err(str(e), 400)


@api.post("/api/backup")
def route_backup():
    with _db_lock:
        p = db.create_backup("manual", conn=_conn)
        return json_ok({"path": str(p)})


@api.get("/api/backups")
def route_list_backups():
    bdir = db.get_backup_dir()
    files = sorted(bdir.glob("lab_inventory_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
    return json_ok([{"name": p.name, "path": str(p), "size_kb": round(p.stat().st_size / 1024, 1)} for p in files])


@api.post("/api/backups/<name>/restore")
def route_restore_backup(name: str):
    with _db_lock:
        try:
            res = db.restore_backup(_conn, name)
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


@api.delete("/api/backups/<name>")
def route_delete_backup(name: str):
    with _db_lock:
        try:
            res = db.delete_backup(name)
            return json_ok(res)
        except Exception as e:
            return json_err(str(e), 400)


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _find_edge_or_chrome() -> str | None:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for p in candidates:
        if Path(p).exists():
            return p
    return None


def _launch_desktop_app_fallback() -> None:
    global _window_ref
    _window_ref = None
    port = _find_free_port()
    url = f"http://127.0.0.1:{port}/"
    srv = threading.Thread(
        target=lambda: api.run(host="127.0.0.1", port=port, quiet=True),
        daemon=True,
    )
    srv.start()

    browser_exe = _find_edge_or_chrome()
    if browser_exe:
        profile_dir = db.get_data_dir() / "edge_app_profile"
        profile_dir.mkdir(parents=True, exist_ok=True)
        proc = subprocess.Popen(
            [
                browser_exe,
                f"--app={url}",
                f"--user-data-dir={profile_dir}",
                "--window-size=1380,860",
                "--no-first-run",
            ]
        )
        proc.wait()
    else:
        webbrowser.open(url)
        srv.join()


def _ensure_window_visible() -> None:
    """Guarantee WinForms window is visible even if launched with SW_HIDE (e.g. WshShell.Run ..., 0)."""
    try:
        import ctypes
        from webview.platforms.winforms import BrowserView

        for form in list(BrowserView.instances.values()):
            hwnd = form.Handle.ToInt32()
            ctypes.windll.user32.ShowWindow(hwnd, 5)  # SW_SHOW
            ctypes.windll.user32.SetForegroundWindow(hwnd)
    except Exception:
        pass


def main():
    global _window_ref
    if "--server-only" in sys.argv:
        port = 8765
        for arg in sys.argv:
            if arg.startswith("--port="):
                port = int(arg.split("=", 1)[1])
        api.run(host="127.0.0.1", port=port, quiet=True)
        return

    if "--app-mode" in sys.argv:
        _launch_desktop_app_fallback()
        return

    loaded_event = threading.Event()
    try:
        import webview

        _window_ref = webview.create_window(
            "Electronics Lab — CRPA Inventory & BOM Manager",
            api,
            width=1380,
            height=860,
            min_size=(1060, 680),
            text_select=True,
        )
        _window_ref.events.shown += _ensure_window_visible
        _window_ref.events.loaded += lambda: loaded_event.set()
        webview.start(
            debug=("--debug" in sys.argv),
        )
    except Exception as exc:
        print(f"Desktop WebView error ({exc}); starting App Mode fallback...", file=sys.stderr)

    # If WebView2 failed silently without loading the UI, open standalone Edge App window
    if not loaded_event.is_set():
        print("WebView2 did not load; launching Edge App Mode window...", file=sys.stderr)
        _launch_desktop_app_fallback()


if __name__ == "__main__":
    main()
