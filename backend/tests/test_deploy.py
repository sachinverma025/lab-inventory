"""Vercel + Supabase deployment: storage backend, serverless start-up, cron, setup code.

Supabase Storage is faked with an in-memory httpx transport that answers the
same REST endpoints the official storage3 client calls, so these tests run
offline and check exactly what we send.
"""
from __future__ import annotations

import io
import json
import re
import zipfile
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from .conftest import ADMIN, login

KEY = "sb_secret_test"


class FakeSupabase:
    """Minimal in-memory Supabase Storage (bucket + objects)."""

    def __init__(self) -> None:
        self.buckets: set[str] = set()
        self.objects: dict[tuple[str, str], bytes] = {}
        self.calls: list[str] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        assert req.headers["apikey"] == KEY and req.headers["authorization"] == f"Bearer {KEY}"
        path = req.url.path
        assert path.startswith("/storage/v1/")
        rest = path[len("/storage/v1/"):]
        self.calls.append(f"{req.method} {rest}")
        body = json.loads(req.content) if req.headers.get("content-type", "").startswith("application/json") else None

        if rest.startswith("bucket"):
            if req.method == "GET":
                name = rest.split("/", 1)[1]
                return httpx.Response(200 if name in self.buckets else 404, json={"message": "Bucket not found"})
            assert body == {"id": "lab-inventory", "name": "lab-inventory", "public": False}
            self.buckets.add(body["id"])
            return httpx.Response(200, json={"name": body["id"]})

        if rest.startswith("object/list/"):
            bucket = rest.split("/")[2]
            prefix = body["prefix"].rstrip("/") + "/"
            rows = [
                {"name": k[len(prefix):], "id": "x", "updated_at": "2026-12-03T05:00:00.000Z", "metadata": {"size": len(v)}}
                for (b, k), v in sorted(self.objects.items()) if b == bucket and k.startswith(prefix)
            ]
            return httpx.Response(200, json=rows[body["offset"]: body["offset"] + body["limit"]])

        if rest.startswith("object/sign/"):
            _, _, bucket, key = rest.split("/", 3)
            if (bucket, key) not in self.objects:
                return httpx.Response(400, json={"statusCode": "404", "message": "Object not found"})
            return httpx.Response(200, json={"signedURL": f"/object/sign/{bucket}/{key}?token=abc"})

        if rest.startswith("object/") and req.method == "DELETE":
            bucket = rest.split("/")[1]
            for k in body["prefixes"]:
                self.objects.pop((bucket, k), None)
            return httpx.Response(200, json=[])

        _, bucket, key = rest.split("/", 2)
        if req.method == "POST":
            if bucket not in self.buckets:
                return httpx.Response(400, json={"statusCode": "404", "message": "Bucket not found"})
            assert req.headers.get("x-upsert") == "true"
            # Keep the multipart part named "file" (the cacheControl form field comes along too).
            m = re.search(rb'name="file"; filename="[^"]*"\r\n(?:[^\r\n]+\r\n)*\r\n(.*?)\r\n--', req.content, re.S)
            self.objects[(bucket, key)] = m.group(1)
            return httpx.Response(200, json={"Key": f"{bucket}/{key}"})
        if req.method == "GET":
            data = self.objects.get((bucket, key))
            if data is None:
                return httpx.Response(400, json={"statusCode": "404", "message": "Object not found"})
            return httpx.Response(200, content=data)
        raise AssertionError(f"unexpected call {req.method} {path}")


@pytest.fixture
def fake_supabase(monkeypatch: pytest.MonkeyPatch, app_env: Path) -> FakeSupabase:
    from app import storage
    from app.config import get_settings

    fake = FakeSupabase()
    monkeypatch.setenv("LABINV_SUPABASE_URL", "https://abcd.supabase.co")
    monkeypatch.setenv("LABINV_SUPABASE_SECRET_KEY", KEY)
    monkeypatch.setattr(storage, "_TRANSPORT", httpx.MockTransport(fake.handler))
    storage._cached.cache_clear()
    get_settings.cache_clear()
    yield fake
    storage._cached.cache_clear()


def _png() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 30, 30)).save(buf, "PNG")
    return buf.getvalue()


def test_supabase_storage_roundtrip(fake_supabase: FakeSupabase) -> None:
    from app.errors import NotFound
    from app.storage import SupabaseStorage, get_storage

    s = get_storage()
    assert isinstance(s, SupabaseStorage)
    assert s.list("backups") == []
    s.put("backups/a.zip", b"hello", "application/zip")
    assert "lab-inventory" in fake_supabase.buckets  # private bucket created on first use
    assert s.get("backups/a.zip") == b"hello"
    assert [(f.name, f.size) for f in s.list("backups")] == [("a.zip", 5)]
    url = s.download_url("backups/a.zip", "a.zip")
    assert url == "https://abcd.supabase.co/storage/v1/object/sign/lab-inventory/backups/a.zip?token=abc&download=a.zip"
    s.delete("backups/a.zip")
    with pytest.raises(NotFound):
        s.get("backups/a.zip")
    with pytest.raises(ValueError):
        s.get("../etc/passwd")


def test_photos_and_backups_live_in_supabase(fake_supabase: FakeSupabase, client: TestClient, app_env: Path) -> None:
    client.post("/api/auth/setup", json={**ADMIN, "lab_name": "Lab"})
    c = login(client, ADMIN["username"], ADMIN["password"])
    assert c.get("/api/health").json()["storage"] == "supabase"
    assert c.post("/api/items", json={"item_code": "CON-RFX-001", "item_name": "SMA jack", "unit": "PCS"}).status_code == 200

    r = c.post("/api/items/CON-RFX-001/photo", files={"file": ("p.png", _png(), "image/png")})
    assert r.status_code == 200, r.text
    name = r.json()["photo_path"]
    assert ("lab-inventory", f"photos/{name}") in fake_supabase.objects
    got = c.get(f"/api/photos/{name}")
    assert got.status_code == 200 and got.content[:4] == b"RIFF"  # WebP
    assert not (app_env / "data" / "photos").exists()  # nothing written to local disk

    b = c.post("/api/backups").json()
    zipped = fake_supabase.objects[("lab-inventory", f"backups/{b['name']}")]
    with zipfile.ZipFile(io.BytesIO(zipped)) as zf:
        assert f"photos/{name}" in zf.namelist() and "data.json" in zf.namelist()
    assert [x["name"] for x in c.get("/api/backups").json()["backups"]] == [b["name"]]

    d = c.get(f"/api/backups/{b['name']}", follow_redirects=False)
    assert d.status_code == 303 and d.headers["location"].startswith("https://abcd.supabase.co/storage/v1/object/sign/")

    # Removing the photo deletes it from the bucket; restoring the backup brings it back.
    assert c.delete("/api/items/CON-RFX-001/photo").status_code == 200
    assert ("lab-inventory", f"photos/{name}") not in fake_supabase.objects
    assert c.post(f"/api/backups/{b['name']}/restore").status_code == 200
    assert ("lab-inventory", f"photos/{name}") in fake_supabase.objects
    assert c.get(f"/api/photos/{name}").status_code == 200

    assert c.delete(f"/api/backups/{b['name']}").status_code == 200
    assert c.get("/api/photos/bad..name.webp").status_code == 404


def test_serverless_reports_missing_settings(app_env: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from app import main
    from app.config import get_settings

    monkeypatch.setenv("LABINV_SERVERLESS", "true")
    monkeypatch.setenv("LABINV_DATABASE_URL", "")
    get_settings.cache_clear()
    monkeypatch.setattr(main, "_ready", False)
    with TestClient(main.app) as c:
        r = c.get("/api/auth/status")
        assert r.status_code == 503
        assert "LABINV_DATABASE_URL" in r.json()["detail"] and "LABINV_SUPABASE_SECRET_KEY" in r.json()["detail"]
        page = c.get("/")
        assert page.status_code == 503 and "not ready" in page.text


def test_serverless_prepares_on_first_request(fake_supabase: FakeSupabase, app_env: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import os

    from app import main
    from app.config import get_settings

    if not os.environ.get("TEST_DATABASE_URL"):
        # Serverless refuses SQLite, so point it at a throwaway file URL and
        # only check the friendly error; the full path runs on Postgres in CI.
        monkeypatch.setenv("LABINV_DATABASE_URL", f"sqlite:///{app_env / 'x.db'}")
    monkeypatch.setenv("LABINV_SERVERLESS", "true")
    monkeypatch.setenv("LABINV_SETUP_CODE", "Open-Sesame-42")
    monkeypatch.setenv("CRON_SECRET", "cron-secret-xyz")
    get_settings.cache_clear()
    from app.database import reset_engine

    reset_engine()
    monkeypatch.setattr(main, "_ready", False)
    with TestClient(main.app, base_url="https://testserver") as c:
        r = c.get("/api/auth/status")
        if not os.environ.get("TEST_DATABASE_URL"):
            assert r.status_code == 503 and "Postgres" in r.json()["detail"]
            return
        assert r.status_code == 200 and r.json()["needs_setup"] and r.json()["setup_code_required"]
        assert c.get("/api/health").json()["mode"] == "serverless"

        bad = c.post("/api/auth/setup", json={**ADMIN, "setup_code": "guess"})
        assert bad.status_code == 403
        ok = c.post("/api/auth/setup", json={**ADMIN, "setup_code": "Open-Sesame-42"})
        assert ok.status_code == 200, ok.text
        assert "secure" in ok.headers["set-cookie"].lower()  # HTTPS-only cookies on Vercel

        assert c.get("/api/cron/backup").status_code == 401
        assert c.get("/api/cron/backup", headers={"Authorization": "Bearer nope"}).status_code == 401
        done = c.get("/api/cron/backup", headers={"Authorization": "Bearer cron-secret-xyz"})
        assert done.status_code == 200, done.text
        assert done.json()["name"].endswith("_auto.zip")


def test_setup_code_not_needed_when_unset(client: TestClient) -> None:
    assert client.get("/api/auth/status").json()["setup_code_required"] is False
    assert client.post("/api/auth/setup", json=ADMIN).status_code == 200


def test_plain_supabase_url_gets_psycopg_driver() -> None:
    from app.config import normalize_db_url

    url = "postgresql://postgres.abcd:pw@aws-1-ap-south-1.pooler.supabase.com:6543/postgres"
    assert normalize_db_url(url) == "postgresql+psycopg://postgres.abcd:pw@aws-1-ap-south-1.pooler.supabase.com:6543/postgres"
    assert normalize_db_url("postgres://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert normalize_db_url("postgresql+psycopg://u:p@h/db") == "postgresql+psycopg://u:p@h/db"


def test_vercel_requirements_match_backend() -> None:
    """Vercel installs ./requirements.txt, Docker installs backend/requirements.txt: keep them equal."""
    root = Path(__file__).resolve().parents[2]

    def pins(p: Path) -> list[str]:
        return sorted(ln.strip() for ln in p.read_text().splitlines() if ln.strip() and not ln.startswith("#"))

    assert pins(root / "requirements.txt") == pins(root / "backend" / "requirements.txt")


def test_supabase_tables_get_row_level_security(app_env: Path) -> None:
    """On Supabase (an "anon" role exists) every app table gets RLS, so the Data API can't read it."""
    import os

    from sqlalchemy import create_engine, text

    from app.migrate import lock_down_public_api, upgrade_db

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("needs Postgres")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$"))
    try:
        upgrade_db(url)
        with engine.connect() as conn:
            open_tables = conn.execute(text(
                "SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity"
            )).scalars().all()
            assert open_tables == []
            assert conn.execute(text("SELECT count(*) FROM users")).scalar() == 0  # the app still reads
        with engine.begin() as conn:
            assert lock_down_public_api(conn) == []  # second run changes nothing
            for t in conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public'")).scalars():
                conn.execute(text(f'ALTER TABLE public."{t}" DISABLE ROW LEVEL SECURITY'))
    finally:
        with engine.begin() as conn:
            conn.execute(text("DROP ROLE IF EXISTS anon"))
        engine.dispose()
