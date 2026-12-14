"""Audit trail: who changed what, when. Written inside the same DB transaction
as the change itself, so a rolled-back action leaves no audit row either."""
from typing import Any

from sqlalchemy.orm import Session

from ..models import AuditLog, User


def record(
    db: Session,
    user: User | None,
    action: str,
    entity: str = "",
    entity_key: Any = "",
    **details: Any,
) -> None:
    db.add(
        AuditLog(
            user_id=user.id if user else None,
            username=user.username if user else "system",
            action=action,
            entity=entity,
            entity_key=str(entity_key or ""),
            details=_jsonable(details),
        )
    )


def _jsonable(value: Any) -> Any:
    """Decimals / dates -> JSON-friendly primitives."""
    from datetime import date, datetime
    from decimal import Decimal

    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value
