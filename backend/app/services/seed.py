"""Starter data for a brand-new lab (same as the original app): item codes and the CRPA BOM presets."""
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Bom, Category, Prefix

CATEGORIES = [
    ("CON", "Connector"),
    ("ELC", "Electronic Component"),
    ("MEC", "Mechanical / Enclosure"),
    ("SCR", "Fastener & Screw"),
]
PREFIXES = [
    ("CON-GEN", "CON", "General connector"),
    ("ELC-GEN", "ELC", "General electronic component"),
    ("MEC-GEN", "MEC", "General mechanical part"),
    ("SCR-GEN", "SCR", "General screw / fastener"),
]


# Built-in CRPA BOM presets from the original app. They start empty: add parts on the BOM page.
BOM_PRESETS = [
    ("NR4", "NR4 CRPA Assembly"),
    ("NR4+4", "NR4+4 CRPA Assembly"),
    ("NR8", "NR8 CRPA Assembly"),
]


def seed_starter(db: Session) -> bool:
    """Add the starter categories/prefixes if the coding system is empty."""
    if db.scalar(select(Category.id).limit(1)) is not None:
        return False
    ids = {}
    for code, name in CATEGORIES:
        c = Category(code=code, name=name)
        db.add(c)
        db.flush()
        ids[code] = c.id
    for prefix, cat, desc in PREFIXES:
        db.add(Prefix(prefix=prefix, category_id=ids[cat], description=desc, next_seq=1))
    if db.scalar(select(Bom.id).limit(1)) is None:
        for order, (name, desc) in enumerate(BOM_PRESETS, start=1):
            db.add(Bom(name=name, description=desc, planned_qty=0, sort_order=order))
    db.flush()
    return True
