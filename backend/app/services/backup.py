"""Backups: a portable .zip snapshot of all inventory data + item photos.

Why JSON-in-a-zip and not a copy of the database file?
  * It works the same on SQLite and Postgres (you can move SQLite -> Postgres
    by restoring a backup).
  * It's human-readable and future-proof: new versions can still read it.
Users, passwords and login sessions are deliberately NOT included, so a backup
file never leaks credentials and restoring never locks anyone out.
"""
from __future__ import annotations

import datetime as dt
import io
import json
import re
import zipfile
from decimal import Decimal
from typing import Any

from sqlalchemy import Boolean, Date, DateTime, Numeric, delete, select, text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..errors import DomainError, NotFound
from ..storage import StoredFile, get_storage
from ..models import (
    Bom,
    BomItem,
    BuildLog,
    Category,
    Item,
    Prefix,
    PurchaseOrder,
    PurchaseOrderItem,
    Setting,
    Transaction,
    User,
    Vendor,
)
from . import audit

FORMAT = "lab-inventory-backup"
VERSION = 2
# Insert order respects foreign keys; delete order is the reverse.
TABLES = [Category, Prefix, Vendor, Item, Bom, BomItem, BuildLog, PurchaseOrder, PurchaseOrderItem, Transaction, Setting]
USER_FK_COLUMNS = {"user_id"}
NAME_RE = re.compile(r"^backup_\d{8}_\d{6}(_[a-z0-9_]{1,40})?\.zip$")
MAX_UNZIPPED = 2 * 1024**3  # refuse zip bombs


def _encode(v: Any) -> Any:
    if isinstance(v, Decimal):
        return str(v)
    if isinstance(v, (dt.date, dt.datetime)):
        return v.isoformat()
    return v


def _decode(col, v: Any) -> Any:
    if v is None:
        return None
    t = col.type
    if isinstance(t, DateTime):
        return dt.datetime.fromisoformat(v)
    if isinstance(t, Date):
        return dt.date.fromisoformat(v[:10])
    if isinstance(t, Numeric):
        return Decimal(str(v))
    if isinstance(t, Boolean):
        return bool(v)
    return v


def snapshot(db: Session) -> dict[str, Any]:
    data: dict[str, list[dict[str, Any]]] = {}
    for model in TABLES:
        table = model.__table__
        rows = db.execute(select(table)).mappings().all()
        data[table.name] = [{k: _encode(v) for k, v in row.items()} for row in rows]
    return {"format": FORMAT, "version": VERSION, "created_at": dt.datetime.now().isoformat(timespec="seconds"), "data": data}


def _safe_reason(reason: str) -> str:
    r = re.sub(r"[^a-z0-9_]+", "_", reason.lower()).strip("_")[:40]
    return f"_{r}" if r else ""


def create_backup(db: Session, user: User | None, reason: str = "manual") -> dict[str, Any]:
    """Build the zip in memory and hand it to storage (local folder or Supabase).

    In memory, because a Vercel function has no disk to keep it on. Lab data is
    small (photos are already shrunk to WebP), so this stays a few MB at most.
    """
    settings = get_settings()
    store = get_storage()
    existing = {f.name for f in store.list("backups")}
    name = f"backup_{dt.datetime.now():%Y%m%d_%H%M%S}{_safe_reason(reason)}.zip"
    n = 1
    while name in existing:  # two backups in the same second
        name = f"backup_{dt.datetime.now():%Y%m%d_%H%M%S}{_safe_reason(reason + str(n))}.zip"
        n += 1
    snap = snapshot(db)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("data.json", json.dumps(snap, ensure_ascii=False))
        photos = {row["photo_path"] for row in snap["data"]["items"] if row.get("photo_path")}
        for photo in sorted(photos):
            try:
                zf.writestr(f"photos/{photo}", store.get(f"photos/{photo}"))
            except (NotFound, ValueError):
                pass  # the item points at a photo that's gone; back up the rest
    data = buf.getvalue()
    store.put(f"backups/{name}", data, "application/zip")
    if user is not None or reason != "auto":
        audit.record(db, user, "backup.create", "backup", name)
    prune(settings.keep_backups)
    return {"name": name, "size": len(data), "created_at": dt.datetime.now().isoformat(timespec="seconds")}


def _info(f: StoredFile) -> dict[str, Any]:
    return {"name": f.name, "size": f.size, "created_at": f.modified.isoformat(timespec="seconds")}


def list_backups() -> list[dict[str, Any]]:
    files = [f for f in get_storage().list("backups") if NAME_RE.match(f.name)]
    return [_info(f) for f in sorted(files, key=lambda f: f.name, reverse=True)]


def _key(name: str) -> str:
    if not NAME_RE.match(name or ""):
        raise NotFound("Backup not found.")
    return f"backups/{name}"


def backup_bytes(name: str) -> bytes:
    try:
        return get_storage().get(_key(name))
    except NotFound:
        raise NotFound("Backup not found.") from None


def backup_download_url(name: str) -> str | None:
    """Signed link for Supabase; None means "stream backup_bytes() yourself"."""
    return get_storage().download_url(_key(name), name)


def delete_backup(db: Session, user: User | None, name: str) -> dict[str, Any]:
    if name not in {b["name"] for b in list_backups()}:
        raise NotFound("Backup not found.")
    get_storage().delete(_key(name))
    audit.record(db, user, "backup.delete", "backup", name)
    return {"deleted": name}


def prune(keep: int) -> None:
    if keep <= 0:
        return
    store = get_storage()
    for info in list_backups()[keep:]:
        try:
            store.delete(f"backups/{info['name']}")
        except Exception:  # pruning is housekeeping; never fail a backup over it
            pass


def last_backup_time() -> dt.datetime | None:
    items = list_backups()
    return dt.datetime.fromisoformat(items[0]["created_at"]) if items else None


# --------------------------------------------------------------------------- restore


def read_backup_bytes(raw: bytes) -> tuple[dict[str, Any], dict[str, bytes]]:
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise DomainError("That isn't a Lab Inventory backup (.zip) file.") from None
    with zf:
        if sum(i.file_size for i in zf.infolist()) > MAX_UNZIPPED:
            raise DomainError("Backup file is too large once unpacked.")
        try:
            snap = json.loads(zf.read("data.json"))
        except (KeyError, ValueError):
            raise DomainError("Backup is missing data.json or it is corrupt.") from None
        photos = {}
        for info in zf.infolist():
            m = re.fullmatch(r"photos/([A-Za-z0-9_\-]+\.(webp|jpg|jpeg|png))", info.filename)
            if m:
                photos[m.group(1)] = zf.read(info)
    if snap.get("format") != FORMAT or not isinstance(snap.get("data"), dict):
        raise DomainError("Unrecognised backup format.")
    if int(snap.get("version", 0)) > VERSION:
        raise DomainError("This backup was made by a newer version of the app. Please upgrade first.")
    return snap, photos


def restore_snapshot(db: Session, user: User | None, snap: dict[str, Any], photos: dict[str, bytes]) -> dict[str, Any]:
    """Replace ALL inventory data with the snapshot (users are kept)."""
    data = snap["data"]
    user_ids = set(db.scalars(select(User.id)))
    for model in reversed(TABLES):
        db.execute(delete(model.__table__))
    counts: dict[str, int] = {}
    for model in TABLES:
        table = model.__table__
        cols = {c.name: c for c in table.columns}
        rows = []
        for raw in data.get(table.name, []):
            row = {k: _decode(cols[k], v) for k, v in raw.items() if k in cols}
            for k in USER_FK_COLUMNS & row.keys():
                if row[k] not in user_ids:
                    row[k] = None  # backup came from another install
            rows.append(row)
        if rows:
            db.execute(table.insert(), rows)
        counts[table.name] = len(rows)
    db.flush()
    fix_sequences(db)
    store = get_storage()
    for name, content in photos.items():
        store.put(f"photos/{name}", content, "image/webp" if name.endswith(".webp") else "application/octet-stream")
    audit.record(db, user, "backup.restore", "backup", snap.get("created_at", ""), counts=counts)
    return {"restored": counts, "photos": len(photos)}


def restore_backup(db: Session, user: User | None, name: str) -> dict[str, Any]:
    snap, photos = read_backup_bytes(backup_bytes(name))
    create_backup(db, user, "pre_restore")  # safety net: restoring can always be undone
    return restore_snapshot(db, user, snap, photos)


def fix_sequences(db: Session) -> None:
    """After inserting explicit ids, move Postgres id sequences past them."""
    if db.get_bind().dialect.name != "postgresql":
        return
    for model in TABLES:
        table = model.__table__
        if "id" not in table.columns:
            continue
        db.execute(
            text(
                f"SELECT setval(pg_get_serial_sequence('{table.name}', 'id'), "
                f"COALESCE((SELECT MAX(id) FROM {table.name}), 1), "
                f"(SELECT MAX(id) FROM {table.name}) IS NOT NULL)"
            )
        )


def is_empty(db: Session) -> bool:
    return db.scalar(select(Item.id).limit(1)) is None and db.scalar(select(Category.id).limit(1)) is None
