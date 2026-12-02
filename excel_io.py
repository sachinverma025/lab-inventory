import csv
import datetime
import io
import sqlite3
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from xml.sax.saxutils import escape

import db


def _col_letter(idx: int) -> str:
    """1-based column index -> Excel column letters (A, B, ..., AA)."""
    res = ""
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        res = chr(65 + rem) + res
    return res


def _build_sheet_xml(rows: List[List[Any]]) -> str:
    parts = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        "<sheetData>",
    ]
    for r_idx, row in enumerate(rows, start=1):
        parts.append(f'<row r="{r_idx}">')
        for c_idx, val in enumerate(row, start=1):
            if val is None or val == "":
                continue
            ref = f"{_col_letter(c_idx)}{r_idx}"
            if isinstance(val, bool):
                parts.append(f'<c r="{ref}" t="b"><v>{1 if val else 0}</v></c>')
            elif isinstance(val, (int, float)):
                parts.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                text = escape(str(val))
                parts.append(f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{text}</t></is></c>')
        parts.append("</row>")
    parts.append("</sheetData></worksheet>")
    return "".join(parts)


def write_xlsx_workbook(sheets: List[Tuple[str, List[List[Any]]]], out_path: Path) -> None:
    """Write a clean multi-sheet .xlsx file using pure Python stdlib."""
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        content_types = [
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
            '<Default Extension="xml" ContentType="application/xml"/>',
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
        ]
        wb_sheets = []
        wb_rels = []

        for idx, (sheet_name, rows) in enumerate(sheets, start=1):
            safe_name = escape(sheet_name[:31].replace("/", "-").replace("\\", "-"))
            content_types.append(
                f'<Override PartName="/xl/worksheets/sheet{idx}.xml" '
                'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            )
            wb_sheets.append(f'<sheet name="{safe_name}" sheetId="{idx}" r:id="rId{idx}"/>')
            wb_rels.append(
                f'<Relationship Id="rId{idx}" '
                'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
                f'Target="worksheets/sheet{idx}.xml"/>'
            )
            zf.writestr(f"xl/worksheets/sheet{idx}.xml", _build_sheet_xml(rows))

        content_types.append("</Types>")
        zf.writestr("[Content_Types].xml", "".join(content_types))

        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>",
        )

        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f'<sheets>{"".join(wb_sheets)}</sheets>'
            "</workbook>",
        )

        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'{"".join(wb_rels)}'
            "</Relationships>",
        )


def export_full_xlsx(conn: sqlite3.Connection, out_path: Path) -> None:
    dash = db.get_dashboard_summary(conn)
    inv = db.get_inventory_rows(conn)
    shortages = db.get_shortage_list(conn)
    coding = db.get_coding_system(conn)
    vendors = [dict(r) for r in conn.execute("SELECT * FROM vendors ORDER BY vendor_id ASC").fetchall()]
    txs = [
        dict(r)
        for r in conn.execute(
            """
            SELECT t.*, i.item_name, i.unit
            FROM transactions t
            LEFT JOIN items i ON i.item_code = t.item_code
            ORDER BY t.tx_date ASC, t.id ASC
            """
        ).fetchall()
    ]

    dash_rows: List[List[Any]] = [
        ["ELECTRONICS LAB - INVENTORY & CRPA BOM DASHBOARD"],
        [],
        ["Registered Items", dash["registered_items"]],
        ["Low Stock Items", dash["low_stock_items"]],
        ["Out of Stock Items", dash["out_of_stock_items"]],
        ["Total IN Transactions", dash["total_in_tx"]],
        ["Total OUT Transactions", dash["total_out_tx"]],
        ["Total Purchase Value (Rs)", dash["total_purchase_value"]],
        ["Current Stock Value (Rs)", dash["total_stock_value"]],
        ["Items to buy (planned builds)", dash["items_to_buy"]],
        [],
        ["CRPA BUILD STATUS"],
        ["CRPA", "Planned Qty", "BOM Items", "Items Short", "Max Buildable (from stock)", "Status"],
    ]
    for c in dash["crpa_status"]:
        dash_rows.append([c["crpa"], c["planned_qty"], c["bom_items"], c["items_short"], c["max_buildable"], c["status"]])

    boms_list = db.list_boms(conn)
    bom_names = [b["name"] for b in boms_list]

    inv_rows: List[List[Any]] = [[
        "Item Code", "Item Name", "Category", "Mfr Part No.", "Unit",
        "Opening Stock", "Total IN", "Total OUT", "Current Stock", "Minimum Stock",
        "Stock Status", "Lab Location", "Unit Price (Rs)", "Remarks",
        *[f"Qty per {b}" for b in bom_names],
        "Used In", "Total Required", "Shortage (to buy)"
    ]]
    for x in inv:
        b_qtys = x.get("bom_qtys") or {}
        inv_rows.append([
            x["item_code"], x["item_name"], x["category_name"], x["mfr_part_no"], x["unit"],
            x["opening_stock"], x["total_in"], x["total_out"], x["current_stock"],
            "" if x["min_stock"] is None else x["min_stock"],
            x["stock_status"], x["lab_location"], x["unit_price"], x["remarks"],
            *[b_qtys.get(b, "") or "" for b in bom_names],
            x["used_in"], x["total_required"], x["shortage"],
        ])

    sheets: List[Tuple[str, List[List[Any]]]] = [
        ("Dashboard", dash_rows),
        ("Inventory", inv_rows),
    ]

    for crpa in bom_names:
        bom = db.get_bom_for_crpa(conn, crpa)
        b_rows: List[List[Any]] = [
            [f"BOM - {crpa} CRPA"],
            ["Planned Qty", bom["planned_qty"], "Max Buildable", bom["max_buildable"], "Status", bom["status"]],
            [],
            ["Sr", "Item Code", "Item Name", "Category", "Unit", f"Qty per 1 {crpa}", "Required (total)", "Current Stock", "Shortage", "Can make", "Status", "Remarks"],
        ]
        for b in bom["items"]:
            b_rows.append([
                b["sr"], b["item_code"], b["item_name"], b["category_name"], b["unit"],
                b["qty_per_unit"], b["required_total"], b["current_stock"], b["shortage"],
                b["can_make"], b["status"], b["remarks"],
            ])
        sheets.append((f"BOM - {crpa}", b_rows))

    short_rows: List[List[Any]] = [
        ["SHORTAGE / PURCHASE LIST (Combined CRPA Planned Qty)"],
        [],
        ["Sr", "Item Code", "Item Name", "Unit", "Current Stock", "Total Required", "Shortage (to buy)", "Used In", "Unit Price (Rs)", "Est Cost (Rs)"],
    ]
    for s in shortages:
        short_rows.append([
            s["sr"], s["item_code"], s["item_name"], s["unit"],
            s["current_stock"], s["total_required"], s["shortage"], s["used_in"],
            s["unit_price"], s["est_cost"],
        ])
    sheets.append(("Shortage List", short_rows))

    tx_rows: List[List[Any]] = [[
        "Date", "Type (IN/OUT)", "Item Code", "Item Name", "Quantity", "Unit",
        "CRPA", "Unit Price (Rs)", "Total Value (Rs)", "Received From / Issued To",
        "Purpose / Remarks", "Entered By"
    ]]
    for t in txs:
        tx_rows.append([
            db.format_date_dmy(t["tx_date"]), t["tx_type"], t["item_code"], t["item_name"] or "",
            t["quantity"], t["unit"] or "", t["crpa"], t["unit_price"], t["total_value"],
            t["party"], t["purpose"], t["entered_by"],
        ])
    sheets.append(("Transactions", tx_rows))

    coding_rows: List[List[Any]] = [
        ["ITEM CODING SYSTEM"],
        ["CAT", "Category Name", "", "PREFIX (CAT-SUB)", "Description", "NEXT CODE"],
    ]
    max_len = max(len(coding["categories"]), len(coding["prefixes"]))
    for i in range(max_len):
        cat = coding["categories"][i] if i < len(coding["categories"]) else None
        pref = coding["prefixes"][i] if i < len(coding["prefixes"]) else None
        coding_rows.append([
            cat["code"] if cat else "",
            cat["name"] if cat else "",
            "",
            pref["prefix"] if pref else "",
            pref["description"] if pref else "",
            pref["next_code"] if pref else "",
        ])
    sheets.append(("Item Coding", coding_rows))

    vendor_rows: List[List[Any]] = [[
        "Vendor ID", "Vendor / Company Name", "Contact Person", "Mobile",
        "Email", "Address", "GSTIN", "Items Supplied", "Remarks"
    ]]
    for v in vendors:
        vendor_rows.append([
            v["vendor_id"], v["name"], v["contact_person"], v["mobile"],
            v["email"], v["address"], v["gstin"], v["items_supplied"], v["remarks"],
        ])
    sheets.append(("Vendors", vendor_rows))

    write_xlsx_workbook(sheets, out_path)


def export_csv_table(headers: List[str], rows: List[List[Any]], out_path: Path) -> None:
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(headers)
        writer.writerows(rows)


def _col_ref_to_idx(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - 64)
    return max(idx - 1, 0)


def read_xlsx_sheets(path: Path) -> Dict[str, List[List[str]]]:
    """Read sheets from a .xlsx file into {sheet_name: [[cell_str, ...], ...]}."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path, "r") as zf:
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", ns):
                texts = [t.text or "" for t in si.findall(".//m:t", ns)]
                shared_strings.append("".join(texts))

        wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
        rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map: Dict[str, str] = {}
        for rel in rels_root:
            rid = rel.attrib.get("Id", "")
            target = rel.attrib.get("Target", "").lstrip("/")
            if not target.startswith("xl/"):
                target = "xl/" + target
            rel_map[rid] = target

        sheets_data: Dict[str, List[List[str]]] = {}
        for sheet_el in wb_root.findall(".//m:sheet", ns):
            name = sheet_el.attrib.get("name", "Sheet")
            rid = None
            for k, v in sheet_el.attrib.items():
                if k.endswith("id"):
                    rid = v
                    break
            target = rel_map.get(rid or "")
            if not target or target not in zf.namelist():
                continue

            s_root = ET.fromstring(zf.read(target))
            rows: List[List[str]] = []
            for row_el in s_root.findall(".//m:row", ns):
                row_vals: Dict[int, str] = {}
                max_col = -1
                for c_el in row_el.findall("m:c", ns):
                    ref = c_el.attrib.get("r", "")
                    c_idx = _col_ref_to_idx(ref) if ref else (max_col + 1)
                    max_col = max(max_col, c_idx)
                    ctype = c_el.attrib.get("t", "")
                    val = ""
                    if ctype == "s":
                        v_el = c_el.find("m:v", ns)
                        if v_el is not None and v_el.text is not None and v_el.text.isdigit():
                            s_i = int(v_el.text)
                            val = shared_strings[s_i] if s_i < len(shared_strings) else ""
                    elif ctype == "inlineStr":
                        texts = [t.text or "" for t in c_el.findall(".//m:t", ns)]
                        val = "".join(texts)
                    else:
                        v_el = c_el.find("m:v", ns)
                        if v_el is not None and v_el.text is not None:
                            val = v_el.text
                    row_vals[c_idx] = val
                if max_col >= 0:
                    rows.append([row_vals.get(i, "") for i in range(max_col + 1)])
            sheets_data[name] = rows
        return sheets_data


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        s = str(val).strip()
        if s == "":
            return default
        return float(s)
    except (ValueError, TypeError):
        return default


def _safe_opt_float(val: Any) -> Optional[float]:
    s = str(val).strip() if val is not None else ""
    if s == "":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def import_rows_into_db(conn: sqlite3.Connection, file_path: Path) -> Dict[str, Any]:
    """Import Inventory / Transactions from .csv or .xlsx (creating a safety backup first)."""
    db.create_backup("pre_import")
    ext = file_path.suffix.lower()

    if ext == ".csv":
        with open(file_path, "r", encoding="utf-8-sig", newline="") as f:
            raw_rows = list(csv.reader(f))
        sheets = {"CSV": raw_rows}
    elif ext == ".xlsx":
        sheets = read_xlsx_sheets(file_path)
    else:
        raise ValueError("Only .csv and .xlsx files are supported.")

    items_added = 0
    items_updated = 0
    tx_added = 0

    for _, rows in sheets.items():
        i = 0
        while i < len(rows):
            row = [c.strip() for c in rows[i]]
            # Detect Inventory header row
            if len(row) >= 2 and row[0].lower() == "item code" and row[1].lower() == "item name":
                headers = [h.lower() for h in row]
                i += 1
                while i < len(rows):
                    r = rows[i]
                    code = (r[0] if len(r) > 0 else "").strip().upper()
                    if not code or code.startswith("bom -") or code.startswith("shortage"):
                        break
                    # Stop if another section header begins
                    if code.lower() in ("date", "item coding system", "vendor id", "sr"):
                        break
                    if "-" not in code:
                        i += 1
                        continue

                    def col_val(prefix_list: List[str], default: str = "") -> str:
                        for idx_h, h in enumerate(headers):
                            if any(h.startswith(p) for p in prefix_list):
                                return r[idx_h].strip() if idx_h < len(r) else default
                        return default

                    name = col_val(["item name"])
                    if not name:
                        i += 1
                        continue
                    cat_code = code.split("-")[0]
                    conn.execute(
                        "INSERT OR IGNORE INTO categories (code, name) VALUES (?, ?)",
                        (cat_code, col_val(["category"], cat_code) or cat_code),
                    )
                    mfr = col_val(["mfr part"])
                    unit = col_val(["unit"], "PCS") or "PCS"
                    opening = _safe_float(col_val(["opening stock"]), 0.0)
                    min_s = _safe_opt_float(col_val(["minimum stock"]))
                    loc = col_val(["lab location"])
                    price = _safe_float(col_val(["unit price"]), 0.0)
                    remarks = col_val(["remarks"])
                    q4 = _safe_float(col_val(["qty per nr4"]), 0.0)
                    q44 = _safe_float(col_val(["qty per nr4+4"]), 0.0)
                    q8 = _safe_float(col_val(["qty per nr8"]), 0.0)

                    exists = conn.execute("SELECT 1 FROM items WHERE item_code = ?", (code,)).fetchone()
                    if exists:
                        db.update_item(
                            conn,
                            code,
                            {
                                "item_name": name,
                                "mfr_part_no": mfr,
                                "unit": unit,
                                "opening_stock": opening,
                                "min_stock": min_s,
                                "lab_location": loc,
                                "unit_price": price,
                                "remarks": remarks,
                                "qty_nr4": q4,
                                "qty_nr4_4": q44,
                                "qty_nr8": q8,
                            },
                        )
                        items_updated += 1
                    else:
                        db.create_item(
                            conn,
                            {
                                "item_code": code,
                                "item_name": name,
                                "category_code": cat_code,
                                "mfr_part_no": mfr,
                                "unit": unit,
                                "opening_stock": opening,
                                "min_stock": min_s,
                                "lab_location": loc,
                                "unit_price": price,
                                "remarks": remarks,
                                "qty_nr4": q4,
                                "qty_nr4_4": q44,
                                "qty_nr8": q8,
                            },
                        )
                        items_added += 1
                    i += 1
                continue

            # Detect Transactions header row
            if len(row) >= 5 and row[0].lower() == "date" and "type" in row[1].lower() and row[2].lower() == "item code":
                headers = [h.lower() for h in row]
                i += 1
                while i < len(rows):
                    r = rows[i]
                    if not r or not r[0].strip():
                        i += 1
                        continue
                    t_date = db.normalize_date_iso(r[0])
                    t_type = (r[1] if len(r) > 1 else "").strip().upper()
                    t_code = (r[2] if len(r) > 2 else "").strip().upper()
                    if t_type not in ("IN", "OUT") or not t_code:
                        break
                    qty = _safe_float(r[4] if len(r) > 4 else 0, 0.0)
                    crpa = (r[6] if len(r) > 6 else "").strip()
                    u_price = _safe_float(r[7] if len(r) > 7 else 0, 0.0)
                    party = (r[9] if len(r) > 9 else "").strip()
                    purpose = (r[10] if len(r) > 10 else "").strip()
                    entered_by = (r[11] if len(r) > 11 else "").strip()
                    if qty > 0:
                        dup = conn.execute(
                            """
                            SELECT 1 FROM transactions
                            WHERE tx_date = ? AND tx_type = ? AND item_code = ? AND quantity = ? AND purpose = ?
                            """,
                            (t_date, t_type, t_code, qty, purpose),
                        ).fetchone()
                        if not dup:
                            try:
                                db.add_transaction(
                                    conn,
                                    {
                                        "tx_date": t_date,
                                        "tx_type": t_type,
                                        "item_code": t_code,
                                        "quantity": qty,
                                        "crpa": crpa,
                                        "unit_price": u_price,
                                        "party": party,
                                        "purpose": purpose,
                                        "entered_by": entered_by,
                                    },
                                    auto_commit=False,
                                )
                                tx_added += 1
                            except ValueError:
                                pass
                    i += 1
                continue
            i += 1

    conn.commit()
    return {
        "items_added": items_added,
        "items_updated": items_updated,
        "transactions_added": tx_added,
    }
