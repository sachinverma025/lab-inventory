"""The original app's 10 tests, ported to the new API, plus a few more."""
from __future__ import annotations

import io

from openpyxl import load_workbook

from .conftest import ok


def inv(c):
    return {x["item_code"]: x for x in ok(c.get("/api/items"))}


def boms_by_name(c):
    return {b["name"]: b for b in ok(c.get("/api/boms"))}


def test_clean_seed_and_dashboard_counts(seeded):
    dash = ok(seeded.get("/api/dashboard"))
    assert dash["registered_items"] == 4
    assert dash["low_stock_items"] == 1      # CON-GEN-002: 3 <= 5
    assert dash["out_of_stock_items"] == 1   # CON-GEN-001: 0
    assert dash["total_in_tx"] == 1
    assert dash["total_out_tx"] == 1
    assert dash["lab_name"] == "Test Lab"
    bom_map = {c["crpa"]: c for c in dash["crpa_status"]}
    assert bom_map["DEMO-A"]["bom_items"] == 3


def test_fresh_install_has_starter_codes_and_no_items(admin):
    coding = ok(admin.get("/api/coding"))
    assert {c["code"] for c in coding["categories"]} == {"CON", "ELC", "MEC", "SCR"}
    assert ok(admin.get("/api/items")) == []


def test_coding_rules_and_item_creation(seeded):
    gen = next(p for p in ok(seeded.get("/api/coding"))["prefixes"] if p["prefix"] == "CON-GEN")
    assert gen["next_code"] == "CON-GEN-003"
    created = ok(seeded.post("/api/items", json={"item_code": "CON-GEN-003", "item_name": "Demo C", "opening_stock": 10, "min_stock": 4}))
    assert created["current_stock"] == 10
    gen2 = next(p for p in ok(seeded.get("/api/coding"))["prefixes"] if p["prefix"] == "CON-GEN")
    assert gen2["next_code"] == "CON-GEN-004"
    # Retiring must NOT allow code reuse
    ok(seeded.post("/api/items/CON-GEN-003/retire"))
    r = seeded.post("/api/items", json={"item_code": "CON-GEN-003", "item_name": "Duplicate attempt"})
    assert r.status_code == 409
    assert "CON-GEN-003" not in inv(seeded)
    assert "CON-GEN-003" in {x["item_code"] for x in ok(seeded.get("/api/items?include_retired=true"))}


def test_plan_shortages_and_1click_build(seeded):
    bid = seeded.demo_bom_id
    ok(seeded.put(f"/api/boms/{bid}", json={"planned_qty": 2}))
    assert len(ok(seeded.get("/api/shortages"))) > 0
    before = ok(seeded.get("/api/dashboard"))["total_out_tx"]
    res = ok(seeded.post(f"/api/boms/{bid}/build", json={"qty": 1, "notes": "Test batch", "allow_negative": True}))
    assert res["transactions_created"] == 3
    assert ok(seeded.get("/api/dashboard"))["total_out_tx"] == before + 3
    txs = ok(seeded.get(f"/api/transactions?build_id={res['build_log_id']}"))["rows"]
    assert {t["purpose"] for t in txs} == {"1-Click Build: 1x DEMO-A - Test batch"}
    assert {t["entered_by"] for t in txs} == {"Lab Admin"}  # the logged-in user, not a dropdown


def test_po_lifecycle_and_xlsx_roundtrip(seeded):
    v = ok(seeded.post("/api/vendors", json={"name": "Demo Supplier"}))
    assert v["vendor_code"] == "VND-001"
    po = ok(seeded.post("/api/purchase-orders", json={"vendor_id": v["id"], "lines": [{"item_code": "CON-GEN-001", "qty_ordered": 25, "unit_price": 120}]}))
    assert po["po_number"].startswith("PO-") and po["status"] == "ORDERED"
    rcv = ok(seeded.post(f"/api/purchase-orders/{po['id']}/receive", json={}))
    assert rcv["status"] == "RECEIVED"
    i = inv(seeded)["CON-GEN-001"]
    assert i["current_stock"] == 25 and i["unit_price"] == 120
    tx = ok(seeded.get(f"/api/transactions?po_id={po['id']}"))["rows"][0]
    assert tx["party"] == "Demo Supplier" and tx["purpose"] == f"PO Received: {po['po_number']}"

    r = seeded.get("/api/export/xlsx")
    assert r.status_code == 200
    wb = load_workbook(io.BytesIO(r.content))
    assert {"Inventory", "BOM - DEMO-A", "Transactions", "Vendors", "Purchase Orders"} <= set(wb.sheetnames)
    assert wb["Inventory"].max_row == 5  # header + 4 items


def test_dynamic_bom_creation_clone_and_build(seeded):
    before = len(ok(seeded.get("/api/boms")))
    b = ok(seeded.post("/api/boms", json={"name": "DEMO-B", "description": "Cloned", "clone_from": seeded.demo_bom_id}))
    assert b["total_bom_items"] == 3
    b = ok(seeded.put(f"/api/boms/{b['id']}/items", json={"item_code": "CON-GEN-002", "qty_per_unit": 2}))
    assert b["total_bom_items"] == 4
    ok(seeded.put(f"/api/boms/{b['id']}", json={"planned_qty": 2}))
    assert "DEMO-B" in inv(seeded)["CON-GEN-002"]["used_in"]
    res = ok(seeded.post(f"/api/boms/{b['id']}/build", json={"qty": 1, "notes": "Proto", "allow_negative": True}))
    assert res["transactions_created"] == 4
    wb = load_workbook(io.BytesIO(seeded.get("/api/export/xlsx").content))
    assert "BOM - DEMO-B" in wb.sheetnames
    ok(seeded.delete(f"/api/boms/{b['id']}"))
    assert len(ok(seeded.get("/api/boms"))) == before
    assert len(inv(seeded)) == 4
    # the build log survives the BOM (name snapshot)
    assert any(x["crpa"] == "DEMO-B" for x in ok(seeded.get("/api/builds")))


def test_edit_category_prefix_and_undo_build(seeded):
    ok(seeded.put("/api/coding/categories/CON", json={"code": "CON", "name": "RF Connectors"}))
    assert inv(seeded)["CON-GEN-001"]["category_name"] == "RF Connectors"
    ok(seeded.put("/api/coding/categories/CON", json={"code": "CNT", "name": "RF Connectors"}))
    i2 = inv(seeded)
    assert "CON-GEN-001" not in i2 and i2["CNT-GEN-001"]["category_code"] == "CNT"
    ok(seeded.put("/api/coding/prefixes/CNT-GEN", json={"prefix": "ELC-TST", "description": "Moved Prefix"}))
    i3 = inv(seeded)
    assert i3["ELC-TST-001"]["category_code"] == "ELC"
    assert ok(seeded.put("/api/items/ELC-TST-001", json={"category_code": "CNT"}))["category_code"] == "CNT"

    before_out = ok(seeded.get("/api/dashboard"))["total_out_tx"]
    before_stock = {k: v["current_stock"] for k, v in inv(seeded).items()}
    res = ok(seeded.post(f"/api/boms/{seeded.demo_bom_id}/build", json={"qty": 1, "allow_negative": True}))
    assert ok(seeded.get("/api/dashboard"))["total_out_tx"] == before_out + 3
    undo = ok(seeded.delete(f"/api/builds/{res['build_log_id']}"))
    assert undo["transactions_deleted"] == 3
    assert ok(seeded.get("/api/dashboard"))["total_out_tx"] == before_out
    assert {k: v["current_stock"] for k, v in inv(seeded).items()} == before_stock


def _png(color=(200, 30, 30)) -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (40, 30), color).save(buf, format="PNG")
    return buf.getvalue()


def test_item_photo_save_rename_and_delete(seeded, app_env):
    photos = app_env / "data" / "photos"
    up = ok(seeded.post("/api/items/CON-GEN-001/photo", files={"file": ("a.png", _png(), "image/png")}))
    first = up["photo_path"]
    assert first.endswith(".webp") and (photos / first).exists()
    assert up["photo_url"] == f"/api/photos/{first}"
    assert seeded.get(up["photo_url"]).status_code == 200

    ok(seeded.put("/api/coding/prefixes/CON-GEN", json={"prefix": "CON-RFX", "description": "Renamed"}))
    assert inv(seeded)["CON-RFX-001"]["photo_path"] == first

    import base64

    data_url = "data:image/png;base64," + base64.b64encode(_png((0, 0, 255))).decode()
    up2 = ok(seeded.post("/api/items/CON-RFX-001/photo-data", json={"data_url": data_url}))
    second = up2["photo_path"]
    assert second != first and not (photos / first).exists() and (photos / second).exists()

    cleared = ok(seeded.delete("/api/items/CON-RFX-001/photo"))
    assert cleared["photo_path"] == "" and cleared["photo_url"] == ""
    assert not (photos / second).exists()


def test_photo_rejects_non_images_and_traversal(seeded):
    r = seeded.post("/api/items/CON-GEN-001/photo", files={"file": ("x.png", b"\x89PNG\r\n\x1a\nnot really", "image/png")})
    assert r.status_code == 400
    assert seeded.get("/api/photos/..%2Flab_inventory.db").status_code == 404
    assert seeded.get("/api/photos/../config.py").status_code == 404


def test_delete_category_and_prefix(seeded):
    assert seeded.delete("/api/coding/categories/CON").status_code == 400
    assert seeded.delete("/api/coding/prefixes/CON-GEN").status_code == 400
    ok(seeded.post("/api/coding/categories", json={"code": "TMP", "name": "Temporary"}))
    ok(seeded.post("/api/coding/prefixes", json={"prefix": "TMP-ONE", "description": "Temp"}))
    ok(seeded.delete("/api/coding/prefixes/TMP-ONE"))
    assert not any(p["prefix"] == "TMP-ONE" for p in ok(seeded.get("/api/coding"))["prefixes"])
    ok(seeded.post("/api/coding/prefixes", json={"prefix": "TMP-TWO", "description": "Temp 2"}))
    res = ok(seeded.delete("/api/coding/categories/TMP"))
    assert res == {"deleted": "TMP", "prefixes_deleted": 1}


def test_backup_restore_and_delete(seeded, app_env):
    b = ok(seeded.post("/api/backups"))
    ok(seeded.post("/api/items", json={"item_code": "CON-GEN-003", "item_name": "After Backup"}))
    assert len(inv(seeded)) == 5
    res = ok(seeded.post(f"/api/backups/{b['name']}/restore"))
    assert res["restored"]["items"] == 4
    assert len(inv(seeded)) == 4
    names = [x["name"] for x in ok(seeded.get("/api/backups"))["backups"]]
    assert any("pre_restore" in n for n in names)  # safety net taken first
    # still logged in: users are not part of backups
    assert seeded.get("/api/me").status_code == 200
    # new rows after restore get fresh ids (sequence fixed on Postgres)
    ok(seeded.post("/api/items", json={"item_code": "CON-GEN-003", "item_name": "After Restore"}))
    assert seeded.delete("/api/backups/..%2F..%2Fsecret.zip").status_code == 404
    # The client collapses "../" before sending, so this can land on the SPA fallback (index.html).
    # What matters is that the real file is never served.
    r = seeded.get("/api/backups/../../etc/passwd")
    assert r.status_code == 404 or "root:" not in r.text
    ok(seeded.delete(f"/api/backups/{b['name']}"))
    assert b["name"] not in [x["name"] for x in ok(seeded.get("/api/backups"))["backups"]]


def test_transaction_date_dmy_and_xlsx_roundtrip(seeded):
    tx = ok(seeded.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 5, "tx_date": "02-12-26", "purpose": "DMY Test"}))
    assert tx["tx_date"] == "2026-12-02"
    wb = load_workbook(io.BytesIO(seeded.get("/api/export/xlsx").content))
    dates = [row[0].value for row in wb["Transactions"].iter_rows(min_row=2)]
    assert "02-12-26" in dates


def test_out_beyond_stock_is_refused_without_override(seeded):
    r = seeded.post("/api/transactions", json={"tx_type": "OUT", "item_code": "CON-GEN-002", "quantity": 10})
    assert r.status_code == 400 and "Only 3" in r.json()["detail"]
    assert inv(seeded)["CON-GEN-002"]["current_stock"] == 3


def test_decimal_quantities_are_exact(seeded):
    ok(seeded.post("/api/items", json={"item_code": "MEC-GEN-002", "item_name": "Wire", "unit": "METER", "opening_stock": "0.3"}))
    for _ in range(3):
        ok(seeded.post("/api/transactions", json={"tx_type": "OUT", "item_code": "MEC-GEN-002", "quantity": "0.1"}))
    assert inv(seeded)["MEC-GEN-002"]["current_stock"] == 0  # not 5.55e-17 like float maths
    assert inv(seeded)["MEC-GEN-002"]["stock_status"] == "OUT OF STOCK"


def test_audit_log_records_changes(seeded):
    rows = ok(seeded.get("/api/audit?limit=500"))["rows"]
    actions = {r["action"] for r in rows}
    assert {"item.create", "bom.create", "tx.in", "tx.out", "auth.login"} <= actions
    assert all(r["username"] in ("admin", "system") for r in rows)


def test_move_item_up_and_down(seeded, make_user):
    def order():
        return [x["item_code"] for x in ok(seeded.get("/api/items"))]

    start = order()
    assert len(start) >= 3
    a, b, c = start[0], start[1], start[2]

    # ▲ on the 2nd row swaps it with the 1st
    ok(seeded.post(f"/api/items/{b}/move", json={"other_code": a}))
    assert order()[:3] == [b, a, c]
    # ▼ on (now) 2nd row swaps it with the 3rd
    ok(seeded.post(f"/api/items/{a}/move", json={"other_code": c}))
    assert order()[:3] == [b, c, a]
    # moves are kept and unique positions are used from now on
    orders = [x["sort_order"] for x in ok(seeded.get("/api/items"))]
    assert len(set(orders)) == len(orders)

    assert seeded.post(f"/api/items/{a}/move", json={"other_code": a}).status_code == 400
    assert seeded.post(f"/api/items/{a}/move", json={"other_code": "NOPE-XXX-999"}).status_code == 404
    op = make_user("operator")
    assert op.post(f"/api/items/{a}/move", json={"other_code": b}).status_code == 403
    assert order()[:3] == [b, c, a]


def test_drag_reorder_items_keeps_hidden_rows_in_place(seeded):
    def order():
        return [x["item_code"] for x in ok(seeded.get("/api/items"))]

    a, b, c = order()[:3]
    # full list: drag c to the top
    ok(seeded.put("/api/items/order", json={"codes": [c, a, b]}))
    assert order()[:3] == [c, a, b]
    # filtered view showing only c and b: swap them, a must not move
    ok(seeded.put("/api/items/order", json={"codes": [b, c]}))
    assert order()[:3] == [b, a, c]
    assert seeded.put("/api/items/order", json={"codes": [a, a]}).status_code == 400
    assert seeded.put("/api/items/order", json={"codes": ["NOPE-XXX-1"]}).status_code == 404


def test_drag_reorder_bom_lines(seeded, make_user):
    bid = seeded.demo_bom_id

    def lines(bom_id=bid):
        return [i["item_code"] for i in ok(seeded.get(f"/api/boms/{bom_id}"))["items"]]

    start = lines()
    assert len(start) == 3
    new = [start[2], start[0], start[1]]
    bom = ok(seeded.put(f"/api/boms/{bid}/order", json={"codes": new}))
    assert [i["item_code"] for i in bom["items"]] == new
    assert [i["sr"] for i in bom["items"]] == [1, 2, 3]
    # BOM order is per BOM: inventory order is unchanged
    inv_order = [x["item_code"] for x in ok(seeded.get("/api/items"))]
    assert [c for c in inv_order if c in start] == start

    # a newly added line goes to the end of a sorted BOM
    extra = ok(seeded.post("/api/items", json={"item_code": "CON-GEN-009", "item_name": "Extra", "opening_stock": 5}))
    ok(seeded.put(f"/api/boms/{bid}/items", json={"item_code": extra["item_code"], "qty_per_unit": 1}))
    assert lines() == new + [extra["item_code"]]

    # copying a BOM keeps its line order
    copy = ok(seeded.post("/api/boms", json={"name": "COPY-A", "clone_from": bid}))
    assert lines(copy["id"]) == new + [extra["item_code"]]

    assert seeded.put(f"/api/boms/{bid}/order", json={"codes": ["NOPE-XXX-1"]}).status_code == 404
    op = make_user("operator")
    assert op.put(f"/api/boms/{bid}/order", json={"codes": start}).status_code == 403
    assert lines() == new + [extra["item_code"]]


def test_dashboard_and_export_scan_inventory_once(seeded, monkeypatch):
    """Dashboard and full workbook export must compute inventory_rows only once per request."""
    from app.services import boms, excel, inventory, reports

    # Add a second BOM so per-BOM loops in export would fail if they re-scanned inventory.
    ok(seeded.post("/api/boms", json={"name": "DEMO-B", "clone_from": seeded.demo_bom_id}))

    calls = {"n": 0}
    real = inventory.inventory_rows

    def counted(*args, **kwargs):
        calls["n"] += 1
        return real(*args, **kwargs)

    for mod in (inventory, reports, boms, excel):
        monkeypatch.setattr(mod, "inventory_rows", counted)

    ok(seeded.get("/api/dashboard"))
    assert calls["n"] == 1

    calls["n"] = 0
    r = seeded.get("/api/export/xlsx")
    assert r.status_code == 200
    assert calls["n"] == 1
