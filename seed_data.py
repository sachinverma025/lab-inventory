import sqlite3

import db

# Generic starter categories & prefixes for a fresh empty setup (no real inventory data)
CATEGORIES = [
    ("CON", "Connector"),
    ("ELC", "Electronic Component"),
    ("MEC", "Mechanical / Enclosure"),
    ("SCR", "Fastener & Screw"),
]

PREFIXES = [
    ("CON-GEN", "CON", "General connector", 1),
    ("ELC-GEN", "ELC", "General electronic component", 1),
    ("MEC-GEN", "MEC", "General mechanical part", 1),
    ("SCR-GEN", "SCR", "General screw / fastener", 1),
]

ITEMS = []
TRANSACTIONS = []


def seed_if_empty(conn: sqlite3.Connection) -> bool:
    cat_cnt = conn.execute("SELECT COUNT(*) AS c FROM categories").fetchone()["c"]
    item_cnt = conn.execute("SELECT COUNT(*) AS c FROM items").fetchone()["c"]
    if cat_cnt > 0 or item_cnt > 0:
        return False

    conn.executemany(
        "INSERT OR IGNORE INTO categories (code, name) VALUES (?, ?)",
        CATEGORIES,
    )
    conn.executemany(
        "INSERT OR IGNORE INTO prefixes (prefix, cat_code, description, next_seq) VALUES (?, ?, ?, ?)",
        PREFIXES,
    )
    conn.commit()
    db.ensure_boms_synced(conn)
    return True
