"""Small helpers shared by all services: numbers, dates, text cleanup."""
import datetime as dt
import re
from decimal import Decimal, InvalidOperation
from typing import Any

from ..errors import DomainError

ZERO = Decimal(0)


def D(value: Any, field: str = "value", default: Decimal | None = ZERO) -> Decimal:
    """Parse user input into a Decimal. Blank -> default. Garbage -> DomainError."""
    if value is None or (isinstance(value, str) and value.strip() in ("", "null")):
        if default is None:
            raise DomainError(f"{field} is required.")
        return default
    if isinstance(value, bool):
        raise DomainError(f"{field} must be a number.")
    try:
        d = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        raise DomainError(f"{field} must be a number.") from None
    if not d.is_finite():
        raise DomainError(f"{field} must be a finite number.")
    return d.quantize(Decimal("0.0001"))


def D_opt(value: Any, field: str = "value") -> Decimal | None:
    if value is None or (isinstance(value, str) and value.strip() in ("", "null")):
        return None
    return D(value, field)


def num(d: Decimal | float | int | None) -> float | None:
    """Decimal -> float for JSON (rounded to 4 places to hide binary noise)."""
    if d is None:
        return None
    return round(float(d), 4)


def money(d: Decimal | float | int | None) -> float:
    return round(float(d or 0), 2)


def clean(value: Any, max_len: int = 500) -> str:
    """Trim a free-text field and cap its length."""
    s = "" if value is None else str(value).strip()
    return s[:max_len]


def normalize_date(value: Any) -> dt.date:
    """Accept YYYY-MM-DD, DD-MM-YY, DD-MM-YYYY (with - or /). Blank -> today.

    Same rules as the original app, so dates typed or imported the old way
    keep working.
    """
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    s = clean(value, 40)
    if not s:
        return dt.date.today()
    cleaned = s.replace("/", "-")[:10]
    for fmt in ("%Y-%m-%d", "%d-%m-%y", "%d-%m-%Y"):
        try:
            return dt.datetime.strptime(cleaned, fmt).date()
        except ValueError:
            continue
    raise DomainError(f"Unrecognised date '{s}'. Use YYYY-MM-DD or DD-MM-YY.")


def optional_date(value: Any) -> dt.date | None:
    if value is None or clean(value) == "":
        return None
    return normalize_date(value)


def format_dmy(value: dt.date | str | None) -> str:
    """Date -> DD-MM-YY, the format the lab already uses in its registers."""
    if not value:
        return ""
    if isinstance(value, str):
        try:
            value = normalize_date(value)
        except DomainError:
            return value
    return value.strftime("%d-%m-%y")


ITEM_CODE_RE = re.compile(r"^[A-Z0-9][A-Z0-9\-_.+/]{0,59}$")
CATEGORY_RE = re.compile(r"^[A-Z]{3}$")
PREFIX_RE = re.compile(r"^[A-Z]{3}-[A-Z0-9]{1,20}$")


def format_code(prefix: str, seq: int) -> str:
    return f"{prefix}-{seq:03d}"


def stock_status(current: Decimal, min_stock: Decimal | None) -> str:
    if current <= 0:
        return "OUT OF STOCK"
    if min_stock is not None and min_stock > 0 and current <= min_stock:
        return "LOW STOCK"
    return "IN STOCK"
