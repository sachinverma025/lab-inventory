"""Key/value app settings (lab name, currency, unit list...)."""
import json
from typing import Any

from sqlalchemy.orm import Session

from ..models import Setting

DEFAULTS: dict[str, Any] = {
    "lab_name": "Electronics Lab",
    "currency_symbol": "₹",
    "units": ["PCS", "SHEET", "PACK", "METER", "SET", "ROLL", "KG", "BOX"],
    "allow_negative_stock": False,  # when False, OUT/builds can't push stock below 0 without override
    "label_footer": "",
}


def get_all(db: Session) -> dict[str, Any]:
    out = dict(DEFAULTS)
    for row in db.query(Setting).all():
        if row.key in DEFAULTS:
            try:
                out[row.key] = json.loads(row.value)
            except (ValueError, TypeError):
                out[row.key] = row.value
    return out


def get(db: Session, key: str) -> Any:
    return get_all(db)[key]


def update(db: Session, values: dict[str, Any]) -> dict[str, Any]:
    for key, value in values.items():
        if key not in DEFAULTS:
            continue
        row = db.get(Setting, key)
        encoded = json.dumps(value, ensure_ascii=False)
        if row:
            row.value = encoded
        else:
            db.add(Setting(key=key, value=encoded))
    db.flush()
    return get_all(db)
