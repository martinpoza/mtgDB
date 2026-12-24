import pytest
from fastapi.testclient import TestClient

from app import access, db
from app.main import app
from test_api import add, client  # noqa: F401

PASSWORD = "a long test phrase"


@pytest.fixture
def phone(client):  # noqa: F811
    access._failures.clear()
    return TestClient(app, base_url="https://pc.example.ts.net", client=("127.0.0.1", 5000),
                      headers={"x-forwarded-for": "100.64.0.9", "x-forwarded-proto": "https"})


def test_other_devices_need_the_password(client, phone):  # noqa: F811
    for path in ("/api/collection", "/api/backups", "/docs", "/openapi.json", "/api/access"):
        assert phone.get(path).status_code == 401
    assert phone.post("/api/session", json={"password": ""}).status_code == 403  # None is set yet.
    assert client.put("/api/access/password", json={"password": "short"}).status_code == 422
    client.put("/api/access/password", json={"password": PASSWORD})
    assert phone.get("/api/session").json() == {"local": False, "signed_in": False, "password_set": True}
    assert phone.post("/api/session", json={"password": "wrong"}).status_code == 401
    answer = phone.post("/api/session", json={"password": PASSWORD, "device": "My phone"})
    cookie = answer.headers["set-cookie"].lower()
    assert "httponly" in cookie and "secure" in cookie and "samesite=strict" in cookie
    assert phone.get("/api/collection").status_code == 200
    assert phone.put("/api/access/password", json={"password": PASSWORD}).status_code == 403  # Only on the PC.
    [device] = client.get("/api/access").json()["devices"]
    assert device["device"] == "My phone"
    client.delete(f"/api/access/devices/{device['id']}")
    assert phone.get("/api/collection").status_code == 401


def test_secrets_are_not_stored(client, phone):  # noqa: F811
    client.put("/api/access/password", json={"password": PASSWORD})
    phone.post("/api/session", json={"password": PASSWORD})
    conn = db.connect()
    stored = str([tuple(r) for r in conn.execute("SELECT * FROM meta")] +
                 [tuple(r) for r in conn.execute("SELECT * FROM sessions")])
    conn.close()
    assert PASSWORD not in stored and phone.cookies[access.COOKIE] not in stored


def test_a_new_password_or_signing_out_ends_sessions(client, phone):  # noqa: F811
    client.put("/api/access/password", json={"password": PASSWORD})
    phone.post("/api/session", json={"password": PASSWORD})
    phone.delete("/api/session")
    assert phone.get("/api/stats").status_code == 401
    phone.post("/api/session", json={"password": PASSWORD})
    client.put("/api/access/password", json={"password": PASSWORD + "2"})
    assert phone.get("/api/collection").status_code == 401


def test_guessing_is_stopped(client, phone):  # noqa: F811
    client.put("/api/access/password", json={"password": PASSWORD})
    for _ in range(access.MAX_FAILURES):
        assert phone.post("/api/session", json={"password": "guess"}).status_code == 401
    assert phone.post("/api/session", json={"password": PASSWORD}).status_code == 429


@pytest.mark.parametrize("headers", [
    {"x-forwarded-for": "127.0.0.1"}, {"host": "evil.example"}, {"tailscale-user-login": "x"}, {"forwarded": "for=1"},
])
def test_pretending_to_be_this_pc_does_not_work(client, headers):  # noqa: F811
    assert client.get("/api/collection", headers=headers).status_code == 401


def test_other_websites_cannot_change_anything(client):  # noqa: F811
    add(client, card_id="aether")
    assert client.post("/api/backups", headers={"origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/backups", headers={"origin": "http://localhost"}).status_code == 201
