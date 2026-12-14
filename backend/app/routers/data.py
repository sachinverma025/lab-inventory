"""/api/export, /api/import, /api/backups, /api/legacy-import"""
from __future__ import annotations

import datetime as dt
from typing import Any

import hmac

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy.orm import Session
from fastapi.responses import RedirectResponse, Response

from ..config import get_settings
from ..database import get_db
from ..deps import Ctx, admin, any_user, manager
from ..errors import DomainError
from ..services import backup, excel, legacy

router = APIRouter(prefix="/api", tags=["data"])

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _download(content: bytes, filename: str, media_type: str) -> Response:
    return Response(content, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


async def _read_upload(file: UploadFile, limit_mb: int) -> bytes:
    limit = limit_mb * 1024 * 1024
    raw = await file.read(limit + 1)
    if len(raw) > limit:
        raise DomainError(f"File is too large (max {limit_mb} MB).", status_code=413)
    if not raw:
        raise DomainError("The uploaded file is empty.")
    return raw


# --------------------------------------------------------------------------- export


@router.get("/export/xlsx")
def export_xlsx(ctx: Ctx = Depends(any_user)) -> Response:
    """Full workbook in the browser (no more native 'Save as' dialog on the server PC)."""
    return _download(excel.export_workbook(ctx.db), f"lab_inventory_{dt.date.today():%Y%m%d}.xlsx", XLSX)


@router.get("/export/csv/{kind}")
def export_csv(kind: str, ctx: Ctx = Depends(any_user)) -> Response:
    return _download(excel.export_csv(ctx.db, kind), f"{kind}_{dt.date.today():%Y%m%d}.csv", "text/csv; charset=utf-8")


@router.get("/import/template")
def import_template(ctx: Ctx = Depends(any_user)) -> Response:
    return _download(excel.template_workbook(), "lab_inventory_import_template.xlsx", XLSX)


# --------------------------------------------------------------------------- import


@router.post("/import")
async def import_file(
    file: UploadFile = File(...),
    dry_run: bool = Form(True),
    ctx: Ctx = Depends(manager),
) -> dict[str, Any]:
    """Upload an .xlsx/.csv. dry_run=true (default) shows what WOULD change and saves nothing.

    The original app accepted a file *path* on the server PC; uploading the file
    instead means nobody can make the server read arbitrary files.
    """
    raw = await _read_upload(file, get_settings().max_import_mb)
    if not dry_run:
        backup.create_backup(ctx.db, ctx.user, "pre_import")
    report = excel.import_file(ctx.db, ctx.user, file.filename or "upload.xlsx", raw, dry_run=dry_run)
    if dry_run:
        ctx.db.rollback()
    else:
        ctx.db.commit()
    return report


@router.post("/legacy-import")
async def legacy_import(
    file: UploadFile = File(...),
    replace: bool = Form(False),
    ctx: Ctx = Depends(admin),
) -> dict[str, Any]:
    raw = await _read_upload(file, max(get_settings().max_import_mb, 500))
    out = legacy.import_legacy(ctx.db, ctx.user, file.filename or "lab_inventory.db", raw, replace=replace)
    ctx.db.commit()
    return out


# --------------------------------------------------------------------------- backups


@router.get("/backups")
def list_backups(ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    s = get_settings()
    return {"backups": backup.list_backups(), "auto_backup_hours": s.auto_backup_hours, "keep_backups": s.keep_backups}


@router.post("/backups")
def create_backup(ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = backup.create_backup(ctx.db, ctx.user, "manual")
    ctx.db.commit()
    return out


@router.get("/backups/{name}")
def download_backup(name: str, ctx: Ctx = Depends(admin)) -> Response:
    # On Supabase: send the browser to a 5-minute signed link, so a big zip
    # downloads straight from storage. On a local disk: stream it ourselves.
    url = backup.backup_download_url(name)
    if url:
        return RedirectResponse(url, status_code=303)
    return _download(backup.backup_bytes(name), name, "application/zip")


@router.post("/backups/{name}/restore")
def restore_backup(name: str, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = backup.restore_backup(ctx.db, ctx.user, name)
    ctx.db.commit()
    return out


@router.post("/backups/upload-restore")
async def upload_restore(file: UploadFile = File(...), ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    raw = await _read_upload(file, 1024)
    snap, photos = backup.read_backup_bytes(raw)
    backup.create_backup(ctx.db, ctx.user, "pre_restore")
    out = backup.restore_snapshot(ctx.db, ctx.user, snap, photos)
    ctx.db.commit()
    return out


@router.delete("/backups/{name}")
def delete_backup(name: str, ctx: Ctx = Depends(admin)) -> dict[str, Any]:
    out = backup.delete_backup(ctx.db, ctx.user, name)
    ctx.db.commit()
    return out


# --------------------------------------------------------------------------- scheduled backup (Vercel Cron)


@router.get("/cron/backup", include_in_schema=False)
def cron_backup(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Called once a day by Vercel Cron (see vercel.json). Vercel sends
    "Authorization: Bearer <CRON_SECRET>"; without the right secret this does nothing."""
    secret = get_settings().cron_secret
    sent = request.headers.get("authorization", "")
    if not secret or not hmac.compare_digest(sent.encode(), f"Bearer {secret}".encode()):
        raise DomainError("Not allowed.", status_code=401)
    if backup.is_empty(db):
        return {"skipped": "nothing to back up yet"}
    out = backup.create_backup(db, None, "auto")
    db.commit()
    return out
