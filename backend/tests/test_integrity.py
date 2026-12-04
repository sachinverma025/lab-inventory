"""All-or-nothing writes and concurrent users (the original app's real bugs)."""
from __future__ import annotations

import threading

import pytest
from fastapi.testclient import TestClient

from .conftest import ADMIN, login, ok


def inv(c):
    return {x["item_code"]: x for x in ok(c.get("/api/items"))}


def test_build_with_shortage_writes_nothing(seeded):
    """Original bug: a build that failed half-way left some OUT rows behind."""
    bid = seeded.demo_bom_id
    before = {k: v["current_stock"] for k, v in inv(seeded).items()}
    r = seeded.post(f"/api/boms/{bid}/build", json={"qty": 3})  # CON-GEN-001 has 0
    assert r.status_code == 400 and "Insufficient stock" in r.json()["detail"]
    assert {k: v["current_stock"] for k, v in inv(seeded).items()} == before
    assert ok(seeded.get("/api/builds")) == []


def test_build_failure_midway_rolls_back(seeded, monkeypatch):
    """Simulate a crash after some OUT rows were written: nothing may persist."""
    from app.services import boms, transactions

    calls = {"n": 0}
    real = transactions.add_transaction

    def flaky(*a, **kw):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("disk full")
        return real(*a, **kw)

    monkeypatch.setattr(boms, "add_transaction", flaky)
    ok(seeded.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 50}))
    before = {k: v["current_stock"] for k, v in inv(seeded).items()}
    quiet = TestClient(seeded.app, raise_server_exceptions=False, cookies=seeded.cookies, headers=seeded.headers)
    r = quiet.post(f"/api/boms/{seeded.demo_bom_id}/build", json={"qty": 1})
    assert r.status_code == 500 and "Nothing was saved" in r.json()["detail"]
    monkeypatch.undo()
    assert {k: v["current_stock"] for k, v in inv(seeded).items()} == before
    assert ok(seeded.get("/api/builds")) == []


def test_po_partial_receive_and_delete_entry(seeded):
    v = ok(seeded.post("/api/vendors", json={"name": "Acme"}))
    po = ok(seeded.post("/api/purchase-orders", json={"vendor_id": v["id"], "lines": [
        {"item_code": "CON-GEN-001", "qty_ordered": 10, "unit_price": 5},
        {"item_code": "CON-GEN-002", "qty_ordered": 4, "unit_price": 2},
    ]}))
    l1, l2 = po["lines"]
    p = ok(seeded.post(f"/api/purchase-orders/{po['id']}/receive", json={"lines": [{"line_id": l1["id"], "qty": 6}]}))
    assert p["status"] == "PARTIAL" and p["lines"][0]["qty_pending"] == 4
    # can't receive more than pending
    r = seeded.post(f"/api/purchase-orders/{po['id']}/receive", json={"lines": [{"line_id": l1["id"], "qty": 5}]})
    assert r.status_code == 400
    # deleting PO with receipts is refused, cancel is allowed
    assert seeded.delete(f"/api/purchase-orders/{po['id']}").status_code == 400
    # deleting the IN entry rolls the PO back to ORDERED
    tx = ok(seeded.get(f"/api/transactions?po_id={po['id']}"))["rows"][0]
    ok(seeded.delete(f"/api/transactions/{tx['id']}"))
    assert ok(seeded.get(f"/api/purchase-orders/{po['id']}"))["status"] == "ORDERED"
    # receive the rest in one go
    p = ok(seeded.post(f"/api/purchase-orders/{po['id']}/receive", json={}))
    assert p["status"] == "RECEIVED" and p["transactions_created"] == 2
    assert inv(seeded)["CON-GEN-001"]["current_stock"] == 10
    assert ok(seeded.get("/api/dashboard"))["open_pos"] == 0


def test_po_receive_works_if_item_was_retired(seeded):
    po = ok(seeded.post("/api/purchase-orders", json={"lines": [{"item_code": "CON-GEN-001", "qty_ordered": 5, "unit_price": 10}]}))
    ok(seeded.post("/api/items/CON-GEN-001/retire"))
    rcv = ok(seeded.post(f"/api/purchase-orders/{po['id']}/receive", json={}))
    assert rcv["status"] == "RECEIVED" and rcv["transactions_created"] == 1
    retired = {x["item_code"]: x for x in ok(seeded.get("/api/items?include_retired=true"))}
    assert retired["CON-GEN-001"]["current_stock"] == 5


def test_po_from_shortages(seeded):
    ok(seeded.put(f"/api/boms/{seeded.demo_bom_id}", json={"planned_qty": 5}))
    shortages = ok(seeded.get("/api/shortages"))
    po = ok(seeded.post("/api/purchase-orders/from-shortages", json={}))
    assert po["status"] == "DRAFT"
    assert {l["item_code"]: l["qty_ordered"] for l in po["lines"]} == {s["item_code"]: s["still_to_order"] for s in shortages}
    after = {s["item_code"]: s["still_to_order"] for s in ok(seeded.get("/api/shortages"))}
    assert all(v == 0 for v in after.values())
    # Everything is on order now: a second click must not order it all again.
    assert seeded.post("/api/purchase-orders/from-shortages", json={}).status_code == 400


def test_shortage_list_combines_plan_and_minimum(seeded):
    rows = {s["item_code"]: s for s in ok(seeded.get("/api/shortages"))}
    # No builds planned yet: only items below their minimum show up.
    assert set(rows) == {"CON-GEN-001", "CON-GEN-002"}
    assert rows["CON-GEN-002"]["reorder_qty"] == 2 and rows["CON-GEN-002"]["to_buy"] == 2  # stock 3, min 5
    assert rows["CON-GEN-002"]["reason"] == "Below minimum"

    ok(seeded.put(f"/api/boms/{seeded.demo_bom_id}", json={"planned_qty": 5}))
    rows = {s["item_code"]: s for s in ok(seeded.get("/api/shortages"))}
    a = rows["CON-GEN-001"]  # stock 0, min 5, needs 2 x 5 = 10 for the plan
    assert a["shortage"] == 10 and a["to_buy"] == 15 and a["reason"] == "BOM plan + Below minimum"
    # ELC: stock 25, min 5, needs 20 -> no BOM shortage, but builds would leave 5: exactly the minimum
    assert "ELC-GEN-001" not in rows
    # MEC: stock 8, min 2, needs 5 -> leaves 3, fine
    assert "MEC-GEN-001" not in rows

    # Part of it already on order: only the rest is still to order, and a PO takes just that.
    ok(seeded.post("/api/purchase-orders", json={"status": "ORDERED", "lines": [{"item_code": "CON-GEN-001", "qty_ordered": 6, "unit_price": 1}]}))
    a = {s["item_code"]: s for s in ok(seeded.get("/api/shortages"))}["CON-GEN-001"]
    assert a["on_order"] == 6 and a["still_to_order"] == 9
    po = ok(seeded.post("/api/purchase-orders/from-shortages", json={"item_codes": ["CON-GEN-001"]}))
    assert [(l["item_code"], l["qty_ordered"]) for l in po["lines"]] == [("CON-GEN-001", 9)]
    assert ok(seeded.get("/api/dashboard"))["items_to_buy"] == 2


def test_deleting_in_entry_cannot_make_stock_negative(seeded):
    tx = ok(seeded.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 5}))
    ok(seeded.post("/api/transactions", json={"tx_type": "OUT", "item_code": "CON-GEN-001", "quantity": 4}))
    assert seeded.delete(f"/api/transactions/{tx['id']}").status_code == 400


def test_build_entries_cannot_be_deleted_one_by_one(seeded):
    ok(seeded.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 10}))
    b = ok(seeded.post(f"/api/boms/{seeded.demo_bom_id}/build", json={"qty": 1}))
    tx = ok(seeded.get(f"/api/transactions?build_id={b['build_log_id']}"))["rows"][0]
    r = seeded.delete(f"/api/transactions/{tx['id']}")
    assert r.status_code == 400 and "Undo the whole build" in r.json()["detail"]


def test_two_people_building_at_once_never_oversell(seeded):
    """Stock for exactly 5 builds; 8 people press Build at the same moment."""
    ok(seeded.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 10}))
    # stock: CON-GEN-001 10 (2/unit -> 5), ELC 25 (4/unit -> 6), MEC 8 (1/unit -> 8)
    bid = seeded.demo_bom_id
    results: list[int] = []
    lock = threading.Lock()

    def worker():
        c = login(TestClient(seeded.app), "admin", ADMIN["password"])
        r = c.post(f"/api/boms/{bid}/build", json={"qty": 1})
        with lock:
            results.append(r.status_code)
        c.close()

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(200) == 5, results
    assert inv(seeded)["CON-GEN-001"]["current_stock"] == 0


@pytest.mark.parametrize("n", [5])
def test_parallel_po_creation_gets_unique_numbers(seeded, n):
    numbers: list[str] = []
    lock = threading.Lock()

    def worker():
        c = login(TestClient(seeded.app), "admin", ADMIN["password"])
        r = c.post("/api/purchase-orders", json={"lines": [{"item_code": "CON-GEN-001", "qty_ordered": 1}]})
        with lock:
            numbers.append(r.json().get("po_number", r.text))
        c.close()

    threads = [threading.Thread(target=worker) for _ in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(set(numbers)) == n and all(x.startswith("PO-") for x in numbers), numbers
