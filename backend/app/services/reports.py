"""Dashboard numbers. Same fields as the original dashboard, plus a few extras."""
from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from . import settings_service
from .boms import list_boms, shortage_list
from .inventory import inventory_rows
from .purchasing import open_po_count, pending_qty_by_item
from .transactions import recent, tx_stats


def dashboard(db: Session, items: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    items = inventory_rows(db) if items is None else items
    inv_by_id = {r["id"]: r for r in items}
    stats = tx_stats(db)
    alerts = [r for r in items if r["stock_status"] in ("OUT OF STOCK", "LOW STOCK")]
    # Out of stock first, then the lowest stock.
    alerts.sort(key=lambda r: (0 if r["stock_status"] == "OUT OF STOCK" else 1, r["current_stock"]))
    on_order = pending_qty_by_item(db)
    to_buy = shortage_list(db, items)  # planned builds + below-minimum items
    return {
        "lab_name": settings_service.get(db, "lab_name"),
        "registered_items": len(items),
        "in_stock_items": sum(1 for r in items if r["stock_status"] == "IN STOCK"),
        "low_stock_items": sum(1 for r in items if r["stock_status"] == "LOW STOCK"),
        "out_of_stock_items": sum(1 for r in items if r["stock_status"] == "OUT OF STOCK"),
        "total_in_tx": stats["in_count"],
        "total_out_tx": stats["out_count"],
        "total_purchase_value": stats["purchase_value"],
        "total_stock_value": round(sum(r["stock_value"] for r in items), 2),
        "items_to_buy": len(to_buy),
        "shortage_cost": round(sum(r["est_cost"] for r in to_buy), 2),
        "open_pos": open_po_count(db),
        "crpa_status": list_boms(db, inv=inv_by_id),
        "recent_transactions": recent(db, 12),
        "alerts": [
            {
                "item_code": r["item_code"],
                "item_name": r["item_name"],
                "current_stock": r["current_stock"],
                "min_stock": r["min_stock"],
                "unit": r["unit"],
                "stock_status": r["stock_status"],
                "lab_location": r["lab_location"],
                "on_order": on_order.get(r["id"], 0.0),
            }
            for r in alerts[:25]
        ],
    }
