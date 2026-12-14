"""Request bodies. Pydantic validates types and lengths before any service runs,
and the same models show up in the interactive API docs at /api/docs.

Numbers are accepted as str | float so that "12.5" typed in a form works too;
the services turn them into exact Decimals.
"""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

Num = float | int | str | None


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    def data(self) -> dict[str, Any]:
        """Only the fields the client actually sent (so PATCH doesn't blank others)."""
        return self.model_dump(exclude_unset=True)


# --------------------------------------------------------------------------- auth / users


class LoginIn(Body):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)


class SetupIn(Body):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)
    full_name: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=200)
    lab_name: str = Field(default="", max_length=120)
    seed_starter: bool = True  # starter CON/ELC/MEC/SCR item codes + NR4 / NR4+4 / NR8 BOMs
    setup_code: str = Field(default="", max_length=200)  # only checked when LABINV_SETUP_CODE is set


class UserCreate(Body):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)
    full_name: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=200)
    role: str = "operator"


class UserUpdate(Body):
    full_name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=200)
    role: str | None = None
    is_active: bool | None = None
    unlock: bool | None = None


class PasswordReset(Body):
    password: str = Field(max_length=256)


class PasswordChange(Body):
    current_password: str = Field(max_length=256)
    new_password: str = Field(max_length=256)


class ProfileUpdate(Body):
    full_name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=200)


# --------------------------------------------------------------------------- items / coding


class ItemIn(Body):
    item_code: str | None = Field(default=None, max_length=60)
    item_name: str | None = Field(default=None, max_length=200)
    category_code: str | None = Field(default=None, max_length=3)
    mfr_part_no: str | None = Field(default=None, max_length=120)
    unit: str | None = Field(default=None, max_length=20)
    opening_stock: Num = None
    min_stock: Num = None
    lab_location: str | None = Field(default=None, max_length=120)
    unit_price: Num = None
    remarks: str | None = Field(default=None, max_length=2000)
    bom_qtys: dict[str, Num] | None = None


class PhotoIn(Body):
    data_url: str = Field(max_length=20_000_000)  # "data:image/png;base64,..." (paste from clipboard)


class CategoryIn(Body):
    code: str = Field(max_length=3)
    name: str = Field(max_length=120)


class CategoryUpdate(Body):
    code: str | None = Field(default=None, max_length=3)
    name: str | None = Field(default=None, max_length=120)


class PrefixIn(Body):
    prefix: str = Field(max_length=40)
    description: str = Field(default="", max_length=200)


class PrefixUpdate(Body):
    prefix: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=200)


# --------------------------------------------------------------------------- stock / boms


class TransactionIn(Body):
    tx_date: str | None = Field(default=None, max_length=20)
    tx_type: str = Field(max_length=3)
    item_code: str = Field(max_length=60)
    quantity: Num
    project: str | None = Field(default=None, max_length=60)
    crpa: str | None = Field(default=None, max_length=60)
    unit_price: Num = None
    party: str | None = Field(default=None, max_length=200)
    purpose: str | None = Field(default=None, max_length=1000)
    vendor_id: int | None = None
    allow_negative: bool = False


class BomIn(Body):
    name: str = Field(max_length=60)
    description: str = Field(default="", max_length=200)
    clone_from: int | None = None


class BomUpdate(Body):
    name: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=200)
    planned_qty: int | None = Field(default=None, ge=0, le=1_000_000)


class BomLineIn(Body):
    item_code: str = Field(max_length=60)
    qty_per_unit: Num


class BomOrder(Body):
    ids: list[int]


class CodeOrder(Body):
    """Drag & drop: the codes of the rows the user sees, in their new order."""
    codes: list[str] = Field(min_length=1, max_length=5000)


class BuildIn(Body):
    qty: int = Field(ge=1, le=100_000)
    notes: str = Field(default="", max_length=1000)
    allow_negative: bool = False


class PlanIn(Body):
    plans: dict[int, int]  # {bom_id: planned_qty}


# --------------------------------------------------------------------------- purchasing


class VendorIn(Body):
    vendor_code: str | None = Field(default=None, max_length=30)
    name: str | None = Field(default=None, max_length=200)
    contact_person: str | None = Field(default=None, max_length=120)
    mobile: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=200)
    address: str | None = Field(default=None, max_length=1000)
    gstin: str | None = Field(default=None, max_length=30)
    items_supplied: str | None = Field(default=None, max_length=1000)
    remarks: str | None = Field(default=None, max_length=1000)


class POLineIn(Body):
    item_code: str = Field(max_length=60)
    qty_ordered: Num
    unit_price: Num = None


class POIn(Body):
    vendor_id: int | None = None
    status: str = "ORDERED"
    order_date: str | None = Field(default=None, max_length=20)
    expected_date: str | None = Field(default=None, max_length=20)
    notes: str = Field(default="", max_length=2000)
    lines: list[POLineIn] = Field(min_length=1, max_length=500)


class POUpdate(Body):
    vendor_id: int | None = None
    order_date: str | None = Field(default=None, max_length=20)
    expected_date: str | None = Field(default=None, max_length=20)
    notes: str | None = Field(default=None, max_length=2000)
    lines: list[POLineIn] | None = Field(default=None, max_length=500)


class ReceiveLine(Body):
    line_id: int
    qty: Num
    unit_price: Num = None
    allow_over: bool = False


class MoveItemIn(Body):
    other_code: str = Field(min_length=1, max_length=60)


class ReceiveIn(Body):
    received_date: str | None = Field(default=None, max_length=20)
    lines: list[ReceiveLine] | None = None


class FromShortagesIn(Body):
    vendor_id: int | None = None
    item_codes: list[str] | None = None
    expected_date: str | None = Field(default=None, max_length=20)
    notes: str = Field(default="", max_length=2000)


# --------------------------------------------------------------------------- settings


class SettingsIn(Body):
    lab_name: str | None = Field(default=None, max_length=120)
    currency_symbol: str | None = Field(default=None, max_length=8)
    units: list[str] | None = Field(default=None, max_length=50)
    allow_negative_stock: bool | None = None
    label_footer: str | None = Field(default=None, max_length=120)
