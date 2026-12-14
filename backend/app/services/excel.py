"""Excel / CSV export and import.

Export produces the same sheets and column headers as the original app, so
people's existing Excel habits (and files) keep working. Import understands
both the original export and this app's export, and supports a dry run: the
whole import runs inside the request's transaction and is simply rolled back,
so the preview is exactly what a real import would do.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
from decimal import Decimal
from typing import Any, Iterable

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..errors import DomainError
from ..models import Bom, Category, Item, Transaction, User
from . import audit, settings_service
from .boms import all_bom_details, create_bom, find_bom_by_name, shortage_list
from .common import CATEGORY_RE, D, clean, format_dmy, normalize_date
from .inventory import coding_system, create_item, inventory_rows, update_item
from .purchasing import list_pos, list_vendors
from .reports import dashboard
from .transactions import add_transaction, list_transactions

INVENTORY_HEADERS = [
    "Item Code", "Item Name", "Category", "Mfr Part No.", "Unit", "Opening Stock", "Total IN", "Total OUT",
    "Current Stock", "Minimum Stock", "Stock Status", "Lab Location", "Unit Price (Rs)", "Remarks",
]
TX_HEADERS = [
    "Date", "Type (IN/OUT)", "Item Code", "Item Name", "Quantity", "Unit", "CRPA", "Unit Price (Rs)",
    "Total Value (Rs)", "Received From / Issued To", "Purpose / Remarks", "Entered By",
]
SHORTAGE_HEADERS = [
    "Sr", "Item Code", "Item Name", "Category", "Unit", "Current Stock", "Total Required", "BOM Shortage",
    "Used In", "Unit Price (Rs)", "Est. Cost (Rs)", "Minimum Stock", "Below Minimum By", "To Buy", "Reason",
]

# --------------------------------------------------------------------------- safety helpers

_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def _csv_safe(value: Any) -> Any:
    """Stop 'CSV injection': a cell like =HYPERLINK(...) must stay plain text in Excel."""
    if isinstance(value, str) and value.startswith(_FORMULA_START) and not _looks_numeric(value):
        return "'" + value
    return value


def _looks_numeric(s: str) -> bool:
    try:
        float(s)
        return True
    except ValueError:
        return False


# --------------------------------------------------------------------------- export


def _inventory_table(
    db: Session,
    items: list[dict[str, Any]] | None = None,
    bom_names: list[str] | None = None,
) -> list[list[Any]]:
    boms = (
        list(db.scalars(select(Bom.name).order_by(Bom.sort_order, Bom.id)))
        if bom_names is None
        else bom_names
    )
    items = inventory_rows(db) if items is None else items
    rows: list[list[Any]] = [INVENTORY_HEADERS + [f"Qty per {b}" for b in boms] + ["Used In", "Total Required", "Shortage (to buy)"]]
    for r in items:
        rows.append(
            [
                r["item_code"], r["item_name"], r["category_name"], r["mfr_part_no"], r["unit"], r["opening_stock"],
                r["total_in"], r["total_out"], r["current_stock"], r["min_stock"], r["stock_status"], r["lab_location"],
                r["unit_price"], r["remarks"],
                *[r["bom_qtys"].get(b, 0) for b in boms],
                r["used_in"], r["total_required"], r["shortage"],
            ]
        )
    return rows


def _tx_table(db: Session) -> list[list[Any]]:
    rows: list[list[Any]] = [TX_HEADERS]
    offset = 0
    while True:
        page = list_transactions(db, {"limit": 1000, "offset": offset})
        for t in page["rows"]:
            rows.append(
                [
                    format_dmy(t["tx_date"]), t["tx_type"], t["item_code"], t["item_name"], t["quantity"], t["unit"],
                    t["project"], t["unit_price"], t["total_value"], t["party"], t["purpose"], t["entered_by"],
                ]
            )
        offset += page["limit"]
        if offset >= page["total"]:
            break
    return rows


def _shortage_table(db: Session, items: list[dict[str, Any]] | None = None) -> list[list[Any]]:
    rows: list[list[Any]] = [SHORTAGE_HEADERS]
    for r in shortage_list(db, items):
        rows.append(
            [r["sr"], r["item_code"], r["item_name"], r["category_name"], r["unit"], r["current_stock"],
             r["total_required"], r["shortage"], r["used_in"], r["unit_price"], r["est_cost"],
             r["min_stock"], r["reorder_qty"], r["to_buy"], r["reason"]]
        )
    return rows


def _write_sheet(wb: Workbook, title: str, rows: list[list[Any]], header_row: int = 1) -> None:
    ws = wb.create_sheet(title=title[:31])
    for r in rows:
        ws.append([_xlsx_value(v) for v in r])
    if not rows:
        return
    head_fill = PatternFill("solid", fgColor="1F3A5F")
    for cell in ws[header_row]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = head_fill
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    if len(rows) > header_row:
        ws.auto_filter.ref = f"A{header_row}:{get_column_letter(ws.max_column)}{ws.max_row}"
    for idx in range(1, ws.max_column + 1):
        width = max((len(str(c.value)) for c in ws[get_column_letter(idx)] if c.value is not None), default=8)
        ws.column_dimensions[get_column_letter(idx)].width = min(max(10, width + 2), 48)


def _xlsx_value(v: Any) -> Any:
    # openpyxl turns a string starting with "=" into a formula; keep user text as text.
    if isinstance(v, str) and v.startswith("="):
        return "'" + v
    return v


def export_workbook(db: Session) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    items = inventory_rows(db)
    inv_by_id = {r["id"]: r for r in items}
    d = dashboard(db, items=items)
    bom_details = all_bom_details(db, inv=inv_by_id)
    cur = settings_service.get(db, "currency_symbol")
    _write_sheet(
        wb,
        "Dashboard",
        [
            ["Metric", "Value"],
            ["Lab", d["lab_name"]],
            ["Exported on", dt.datetime.now().strftime("%d-%m-%y %H:%M")],
            ["Registered Items", d["registered_items"]],
            ["In Stock", d["in_stock_items"]],
            ["Low Stock", d["low_stock_items"]],
            ["Out of Stock", d["out_of_stock_items"]],
            ["Total IN Entries", d["total_in_tx"]],
            ["Total OUT Entries", d["total_out_tx"]],
            [f"Total Purchase Value ({cur})", d["total_purchase_value"]],
            [f"Total Stock Value ({cur})", d["total_stock_value"]],
            ["Items to Buy", d["items_to_buy"]],
            ["Open POs", d["open_pos"]],
        ],
    )
    _write_sheet(wb, "Inventory", _inventory_table(db, items=items, bom_names=[b["name"] for b in bom_details]))

    for det in bom_details:
        rows: list[list[Any]] = [
            ["Sr", "Item Code", "Item Name", "Unit", "Qty per Unit", f"Required for {det['planned_qty']}",
             "Current Stock", "Shortage", "Can Make", "Status", "Lab Location"]
        ]
        for it in det["items"]:
            rows.append([it["sr"], it["item_code"], it["item_name"], it["unit"], it["qty_per_unit"], it["required_total"],
                         it["current_stock"], it["shortage"], it["can_make"], it["status"], it["lab_location"]])
        _write_sheet(wb, f"BOM - {det['name']}"[:31], rows)
    _write_sheet(wb, "Shortage List", _shortage_table(db, items=items))
    _write_sheet(wb, "Transactions", _tx_table(db))

    coding = coding_system(db)
    rows = [["Category Code", "Category Name", "Prefix", "Description", "Next Code"]]
    for c in coding["categories"]:
        prefs = [p for p in coding["prefixes"] if p["cat_code"] == c["code"]]
        if not prefs:
            rows.append([c["code"], c["name"], "", "", ""])
        for p in prefs:
            rows.append([c["code"], c["name"], p["prefix"], p["description"], p["next_code"]])
    _write_sheet(wb, "Item Coding", rows)

    vrows = [["Vendor ID", "Name", "Contact Person", "Mobile", "Email", "GSTIN", "Address", "Items Supplied", "Remarks"]]
    for v in list_vendors(db):
        vrows.append([v["vendor_code"], v["name"], v["contact_person"], v["mobile"], v["email"], v["gstin"], v["address"],
                      v["items_supplied"], v["remarks"]])
    _write_sheet(wb, "Vendors", vrows)

    prow = [["PO Number", "Vendor", "Status", "Order Date", "Expected", "Received", "Item Code", "Item Name",
             "Qty Ordered", "Qty Received", "Unit Price (Rs)", "Line Total (Rs)"]]
    for po in list_pos(db):
        for line in po["lines"]:
            prow.append([po["po_number"], po["vendor_name"], po["status"], format_dmy(po["order_date"]),
                         format_dmy(po["expected_date"]), format_dmy(po["received_date"]), line["item_code"],
                         line["item_name"], line["qty_ordered"], line["qty_received"], line["unit_price"], line["line_total"]])
    _write_sheet(wb, "Purchase Orders", prow)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def export_csv(db: Session, kind: str) -> bytes:
    tables = {"inventory": _inventory_table, "transactions": _tx_table, "shortages": _shortage_table}
    if kind not in tables:
        raise DomainError("Export kind must be inventory, transactions or shortages.")
    buf = io.StringIO()
    writer = csv.writer(buf)
    for row in tables[kind](db):
        writer.writerow([_csv_safe("" if v is None else v) for v in row])
    return buf.getvalue().encode("utf-8-sig")  # BOM so Excel opens ₹ and Hindi text correctly


# --------------------------------------------------------------------------- import


def _read_sheets(filename: str, raw: bytes) -> dict[str, list[list[str]]]:
    name = filename.lower()
    if name.endswith(".csv"):
        text = raw.decode("utf-8-sig", errors="replace")
        return {"CSV": [[c.strip() for c in row] for row in csv.reader(io.StringIO(text))]}
    if name.endswith(".xlsx"):
        try:
            wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        except Exception as exc:  # corrupt / not really xlsx
            raise DomainError(f"Could not read the Excel file: {exc}") from None
        out: dict[str, list[list[str]]] = {}
        for ws in wb.worksheets:
            rows = []
            for row in ws.iter_rows(values_only=True):
                rows.append([_cell_text(v) for v in row])
            out[ws.title] = rows
        wb.close()
        return out
    raise DomainError("Only .xlsx and .csv files can be imported.")


def _cell_text(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    s = str(v).strip()
    return s[1:] if s.startswith("'") and len(s) > 1 and s[1] in _FORMULA_START else s


def _col(headers: list[str], row: list[str], *prefixes: str, default: str = "") -> str:
    for idx, h in enumerate(headers):
        if any(h.startswith(p) for p in prefixes):
            return row[idx].strip() if idx < len(row) else default
    return default


def import_file(db: Session, user: User | None, filename: str, raw: bytes, dry_run: bool = False) -> dict[str, Any]:
    """Import items and transactions. Each row runs in its own SAVEPOINT, so one
    bad row is reported and skipped instead of aborting the whole file."""
    sheets = _read_sheets(filename, raw)
    report: dict[str, Any] = {
        "dry_run": dry_run,
        "items_added": 0,
        "items_updated": 0,
        "transactions_added": 0,
        "transactions_skipped_duplicate": 0,
        "boms_created": [],
        "categories_created": [],
        "errors": [],
    }

    def err(sheet: str, line: int, msg: str) -> None:
        if len(report["errors"]) < 200:
            report["errors"].append({"sheet": sheet, "row": line, "error": msg})

    for sheet_name, rows in sheets.items():
        i = 0
        while i < len(rows):
            row = [c.strip() for c in rows[i]]
            low = [c.lower() for c in row]
            # ---------------------------------------------------------------- inventory section
            if len(low) >= 2 and low[0] == "item code" and low[1] == "item name":
                headers = low
                bom_cols = [(idx, row[idx][len("qty per "):].strip()) for idx, h in enumerate(headers) if h.startswith("qty per ")]
                i += 1
                while i < len(rows):
                    r = [c.strip() for c in rows[i]]
                    code = (r[0] if r else "").upper()
                    if not code or code.lower() in ("date", "item coding system", "vendor id", "sr") or code.lower().startswith(("bom -", "shortage")):
                        break
                    i += 1
                    name = _col(headers, r, "item name")
                    if not name:
                        continue
                    try:
                        with db.begin_nested():
                            _import_item(db, user, code, name, headers, r, bom_cols, report)
                    except DomainError as exc:
                        err(sheet_name, i, f"{code}: {exc.message}")
                continue
            # ---------------------------------------------------------------- transactions section
            if len(low) >= 5 and low[0] == "date" and "type" in low[1] and low[2] == "item code":
                headers = low
                i += 1
                while i < len(rows):
                    r = [c.strip() for c in rows[i]]
                    if not r or not r[0]:
                        i += 1
                        continue
                    t_type = (r[1] if len(r) > 1 else "").upper()
                    t_code = (r[2] if len(r) > 2 else "").upper()
                    if t_type not in ("IN", "OUT") or not t_code:
                        break
                    i += 1
                    try:
                        with db.begin_nested():
                            _import_tx(db, user, headers, r, report)
                    except DomainError as exc:
                        err(sheet_name, i, f"{t_code}: {exc.message}")
                continue
            i += 1

    if not (report["items_added"] or report["items_updated"] or report["transactions_added"]
            or report["transactions_skipped_duplicate"] or report["errors"]):
        raise DomainError(
            "No inventory or transaction table found. The file needs a header row starting with "
            "'Item Code, Item Name' or 'Date, Type (IN/OUT), Item Code'."
        )
    if not dry_run:
        audit.record(db, user, "data.import", "file", filename, **{k: v for k, v in report.items() if k != "errors"},
                     error_count=len(report["errors"]))
    return report


def _import_item(db, user, code, name, headers, r, bom_cols, report) -> None:
    cat_code = code.split("-")[0] if "-" in code else ""
    if not CATEGORY_RE.match(cat_code):
        raise DomainError("Item code must start with a 3-letter category code, e.g. CON-GEN-001.")
    if not db.scalar(select(Category.id).where(Category.code == cat_code)):
        db.add(Category(code=cat_code, name=clean(_col(headers, r, "category"), 120) or cat_code))
        db.flush()
        report["categories_created"].append(cat_code)

    bom_qtys: dict[str, Any] = {}
    for idx, bom_name in bom_cols:
        raw = r[idx].strip() if idx < len(r) else ""
        if raw == "" or not bom_name:
            continue
        qty = D(raw, f"Qty per {bom_name}")
        if qty > 0 and not find_bom_by_name(db, bom_name):
            create_bom(db, user, bom_name)
            report["boms_created"].append(bom_name)
        bom_qtys[bom_name] = qty

    payload = {
        "item_code": code,
        "item_name": name,
        "category_code": cat_code,
        "mfr_part_no": _col(headers, r, "mfr part"),
        "unit": _col(headers, r, "unit", default="PCS") or "PCS",
        "opening_stock": _col(headers, r, "opening stock") or 0,
        "min_stock": _col(headers, r, "minimum stock", "min stock"),
        "lab_location": _col(headers, r, "lab location", "location"),
        "unit_price": _col(headers, r, "unit price") or 0,
        "remarks": _col(headers, r, "remarks"),
        "bom_qtys": bom_qtys,
    }
    if db.scalar(select(Item.id).where(Item.item_code == code)):
        update_item(db, user, code, {k: v for k, v in payload.items() if k not in ("item_code", "category_code")})
        report["items_updated"] += 1
    else:
        create_item(db, user, payload)
        report["items_added"] += 1


def _import_tx(db, user, headers, r, report) -> None:
    def by(prefixes: Iterable[str], idx: int) -> str:
        v = _col(headers, r, *prefixes, default="\x00")
        if v == "\x00":
            return r[idx].strip() if idx < len(r) else ""
        return v

    t_date = normalize_date(r[0])
    t_type = r[1].strip().upper()
    code = r[2].strip().upper()
    qty = D(by(["quantity", "qty"], 4), "Quantity")
    if qty <= 0:
        raise DomainError("Quantity must be greater than 0.")
    purpose = clean(by(["purpose"], 10), 1000)
    item_id = db.scalar(select(Item.id).where(Item.item_code == code))
    if item_id is None:
        raise DomainError("Unknown item code (add the item first, or include the Inventory sheet).")
    dup = db.scalar(
        select(func.count()).select_from(Transaction).where(
            Transaction.tx_date == t_date,
            Transaction.tx_type == t_type,
            Transaction.item_id == item_id,
            Transaction.quantity == qty,
            Transaction.purpose == purpose,
        )
    )
    if dup:
        report["transactions_skipped_duplicate"] += 1
        return
    entered = clean(by(["entered by"], 11), 120)
    add_transaction(
        db,
        user,
        {
            "tx_date": t_date,
            "tx_type": t_type,
            "item_code": code,
            "quantity": qty,
            "project": by(["crpa", "project"], 6),
            "unit_price": by(["unit price"], 7) or 0,
            "party": by(["received from", "party", "vendor"], 9),
            "purpose": purpose,
        },
        allow_negative=True,  # history is history: imported OUT rows are recorded as they happened
        entered_by=entered or None,
        record_audit=False,
    )
    report["transactions_added"] += 1


def template_workbook() -> bytes:
    """An empty, ready-to-fill import template."""
    wb = Workbook()
    wb.remove(wb.active)
    _write_sheet(wb, "Inventory", [INVENTORY_HEADERS, ["CON-GEN-001", "Example: 10k resistor", "Consumables", "", "PCS", 100,
                                                       "", "", "", 20, "", "Rack A1", 0.5, ""]])
    _write_sheet(wb, "Transactions", [TX_HEADERS, [dt.date.today().strftime("%d-%m-%y"), "IN", "CON-GEN-001", "", 50, "",
                                                   "General", 0.5, "", "Vendor name", "Purchase", ""]])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


__all__ = ["export_workbook", "export_csv", "import_file", "template_workbook", "Decimal"]
