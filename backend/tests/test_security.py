"""Login, roles, CSRF and the multi-user safety rules."""
from __future__ import annotations

from fastapi.testclient import TestClient

from .conftest import ADMIN, login, ok


def test_setup_only_once_and_login_required(client):
    st = ok(client.get("/api/auth/status"))
    assert st["needs_setup"] is True and st["user"] is None
    assert client.get("/api/items").status_code == 401
    ok(client.post("/api/auth/setup", json=ADMIN))
    # second setup attempt (e.g. an attacker racing the admin) is refused
    other = TestClient(client.app)
    assert other.post("/api/auth/setup", json={"username": "evil", "password": "Evil#12345"}).status_code == 409
    assert ok(other.get("/api/auth/status"))["needs_setup"] is False


def test_session_cookie_is_httponly(client):
    r = client.post("/api/auth/setup", json=ADMIN)
    cookies = r.headers.get_list("set-cookie")
    session = next(c for c in cookies if c.startswith("labinv_session="))
    assert "HttpOnly" in session and "SameSite=lax" in session
    csrf = next(c for c in cookies if c.startswith("labinv_csrf="))
    assert "HttpOnly" not in csrf


def test_csrf_token_required_for_changes(admin):
    token = admin.headers.pop("X-CSRF-Token")
    r = admin.post("/api/items", json={"item_code": "CON-GEN-001", "item_name": "x"})
    assert r.status_code == 403
    admin.headers["X-CSRF-Token"] = "wrong"
    assert admin.post("/api/items", json={"item_code": "CON-GEN-001", "item_name": "x"}).status_code == 403
    admin.headers["X-CSRF-Token"] = token
    ok(admin.post("/api/items", json={"item_code": "CON-GEN-001", "item_name": "x"}))
    # reads don't need it
    admin.headers.pop("X-CSRF-Token")
    assert admin.get("/api/items").status_code == 200


def test_cross_site_origin_blocked(admin):
    r = admin.post("/api/items", json={"item_code": "CON-GEN-001", "item_name": "x"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    r = admin.post("/api/items", json={"item_code": "CON-GEN-001", "item_name": "x"}, headers={"Origin": "http://testserver"})
    assert r.status_code == 200
    # login CSRF from another site is blocked too
    r = TestClient(admin.app).post("/api/auth/login", json={"username": "admin", "password": ADMIN["password"]},
                                   headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_wrong_password_lockout_and_unlock(admin):
    c = TestClient(admin.app)
    for _ in range(3):  # LABINV_MAX_FAILED_LOGINS=3 in tests
        assert c.post("/api/auth/login", json={"username": "admin", "password": "nope-nope1"}).status_code == 401
    r = c.post("/api/auth/login", json={"username": "admin", "password": ADMIN["password"]})
    assert r.status_code == 401 and "Too many" in r.json()["detail"]
    # unknown user gets the same generic message
    r = c.post("/api/auth/login", json={"username": "ghost", "password": "whatever1"})
    assert r.json()["detail"] == "Invalid username or password."


def test_roles_are_enforced(seeded, make_user):
    viewer = make_user("viewer")
    operator = make_user("operator")
    manager = make_user("manager")
    bid = seeded.demo_bom_id

    assert viewer.get("/api/items").status_code == 200
    assert viewer.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 1}).status_code == 403

    ok(operator.post("/api/transactions", json={"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 10}))
    assert operator.post("/api/items", json={"item_code": "CON-GEN-009", "item_name": "x"}).status_code == 403
    assert operator.delete("/api/transactions/1").status_code == 403
    # operators can't push stock negative...
    r = operator.post(f"/api/boms/{bid}/build", json={"qty": 50, "allow_negative": True})
    assert r.status_code == 403
    # ...managers can
    ok(manager.post(f"/api/boms/{bid}/build", json={"qty": 1, "allow_negative": True}))
    assert manager.get("/api/users").status_code == 403
    assert manager.get("/api/backups").status_code == 403
    ok(manager.post("/api/items", json={"item_code": "CON-GEN-009", "item_name": "Manager item"}))

    entered = {t["entered_by"] for t in ok(seeded.get("/api/transactions"))["rows"]}
    assert {"Operator", "Manager", "Lab Admin"} <= entered


def test_temporary_password_must_be_changed(admin):
    ok(admin.post("/api/users", json={"username": "neha", "password": "Temp#1234", "role": "operator"}))
    c = login(TestClient(admin.app), "neha", "Temp#1234")
    assert ok(c.get("/api/me"))["must_change_password"] is True
    assert c.get("/api/items").status_code == 403
    ok(c.post("/api/me/password", json={"current_password": "Temp#1234", "new_password": "Neha#98765"}))
    assert c.get("/api/items").status_code == 200


def test_disable_user_kills_their_sessions(admin, make_user):
    op = make_user("operator")
    uid = ok(op.get("/api/me"))["id"]
    ok(admin.patch(f"/api/users/{uid}", json={"is_active": False}))
    assert op.get("/api/items").status_code == 401


def test_last_admin_cannot_be_removed(admin):
    me = ok(admin.get("/api/me"))
    assert admin.patch(f"/api/users/{me['id']}", json={"role": "manager"}).status_code == 400
    assert admin.delete(f"/api/users/{me['id']}").status_code == 400


def test_password_rules(admin):
    for bad in ["short1", "allletters", "12345678901", "operator2"]:
        r = admin.post("/api/users", json={"username": "operator2", "password": bad, "role": "operator"})
        assert r.status_code == 400, bad


def test_logout(admin):
    ok(admin.post("/api/auth/logout"))
    assert admin.get("/api/items").status_code == 401


def test_security_headers(admin):
    r = admin.get("/api/health")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "frame-ancestors 'none'" in r.headers["content-security-policy"]
    assert r.headers["cache-control"] == "no-store"
