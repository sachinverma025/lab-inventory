"""Test fixtures.

Every test gets a brand-new database and data folder. By default that's a
SQLite file; set TEST_DATABASE_URL=postgresql+psycopg://... to run the very
same tests against Postgres.
"""
from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ADMIN = {"username": "admin", "password": "Admin#2026", "full_name": "Lab Admin"}


def _reset_postgres(url: str) -> None:
    from sqlalchemy import create_engine, text

    eng = create_engine(url)
    with eng.begin() as conn:
        conn.execute(text("DROP SCHEMA public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
    eng.dispose()


@pytest.fixture
def app_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    pg = os.environ.get("TEST_DATABASE_URL", "")
    monkeypatch.setenv("LABINV_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("LABINV_DATABASE_URL", pg)
    monkeypatch.setenv("LABINV_AUTO_BACKUP_HOURS", "0")
    monkeypatch.setenv("LABINV_MAX_FAILED_LOGINS", "3")
    from app.config import get_settings
    from app.database import reset_engine

    get_settings.cache_clear()
    if pg:
        _reset_postgres(pg)
    reset_engine()
    yield tmp_path
    get_settings.cache_clear()


@pytest.fixture
def client(app_env: Path) -> Iterator[TestClient]:
    from app.main import app

    with TestClient(app) as c:  # runs startup (migrations)
        yield c


def login(c: TestClient, username: str, password: str) -> TestClient:
    r = c.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    c.headers["X-CSRF-Token"] = r.json()["csrf_token"]
    return c


@pytest.fixture
def admin(client: TestClient) -> TestClient:
    r = client.post("/api/auth/setup", json={**ADMIN, "lab_name": "Test Lab"})
    assert r.status_code == 200, r.text
    client.headers["X-CSRF-Token"] = r.json()["csrf_token"]
    return client


@pytest.fixture
def make_user(admin: TestClient):
    """make_user('operator') -> a separate logged-in client with that role."""
    from app.main import app

    clients: list[TestClient] = []

    def _make(role: str, username: str | None = None) -> TestClient:
        username = username or f"{role}1"
        pw = "Temp#1234"
        r = admin.post("/api/users", json={"username": username, "password": pw, "role": role, "full_name": role.title()})
        assert r.status_code == 200, r.text
        c = TestClient(app)
        clients.append(c)
        login(c, username, pw)
        # first login with an admin-set password must change it
        r = c.post("/api/me/password", json={"current_password": pw, "new_password": "Changed#5678"})
        assert r.status_code == 200, r.text
        return c

    yield _make
    for c in clients:
        c.close()


def ok(r):
    assert r.status_code == 200, f"{r.status_code}: {r.text}"
    return r.json()


@pytest.fixture
def seeded(admin: TestClient) -> TestClient:
    """Same demo data as the original test-suite's setUp()."""
    for item in [
        {"item_code": "CON-GEN-001", "item_name": "Demo Connector A", "unit": "PCS", "opening_stock": 0, "min_stock": 5},
        {"item_code": "CON-GEN-002", "item_name": "Demo Connector B", "unit": "PCS", "opening_stock": 3, "min_stock": 5},
        {"item_code": "ELC-GEN-001", "item_name": "Demo Indicator LED", "unit": "PCS", "opening_stock": 20, "min_stock": 5},
        {"item_code": "MEC-GEN-001", "item_name": "Demo Enclosure", "unit": "PCS", "opening_stock": 10, "min_stock": 2},
    ]:
        ok(admin.post("/api/items", json=item))
    bom = ok(admin.post("/api/boms", json={"name": "DEMO-A", "description": "Demo Assembly A"}))
    for code, q in [("CON-GEN-001", 2), ("ELC-GEN-001", 4), ("MEC-GEN-001", 1)]:
        ok(admin.put(f"/api/boms/{bom['id']}/items", json={"item_code": code, "qty_per_unit": q}))
    ok(admin.post("/api/transactions", json={"tx_type": "IN", "item_code": "ELC-GEN-001", "quantity": 5}))
    ok(admin.post("/api/transactions", json={"tx_type": "OUT", "item_code": "MEC-GEN-001", "quantity": 2}))
    admin.demo_bom_id = bom["id"]  # type: ignore[attr-defined]
    return admin
