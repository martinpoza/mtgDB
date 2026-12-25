import json

import pytest

from app import phone as tunnel
from test_access import PASSWORD, phone  # noqa: F401
from test_api import client  # noqa: F401

NAME = "pc.example.ts.net"


@pytest.fixture
def tailscale(monkeypatch):
    """Stands in for the program, and remembers what it was told."""
    fake = {"backend": "Running", "proxy": None, "says": "", "told": []}

    def run(*args, timeout=5):
        if args[0] == "status":
            return json.dumps({"BackendState": fake["backend"], "Self": {"DNSName": f"{NAME}."}, "Peer": {
                "a": {"HostName": "Redmi", "OS": "android", "Online": True},
                "b": {"HostName": "Old laptop", "OS": "windows", "Online": True}}})
        if args[:2] == ("serve", "status"):
            web = {f"{NAME}:443": {"Handlers": {"/": {"Proxy": fake["proxy"]}}}} if fake["proxy"] else None
            return json.dumps({"Web": web})
        fake["told"].append(args)
        if not fake["says"]:
            fake["proxy"] = f"http://127.0.0.1:{args[-1]}"
        return fake["says"]

    monkeypatch.setattr(tunnel, "_program", lambda: "tailscale")
    monkeypatch.setattr(tunnel, "_run", run)
    return fake


def test_not_installed(client, monkeypatch):  # noqa: F811
    monkeypatch.setattr(tunnel, "_program", lambda: None)
    state = client.get("/api/phone").json()
    assert not state["installed"] and not state["running"] and state["address"] is None


def test_connecting_gives_an_address_and_a_code(client, tailscale):  # noqa: F811
    state = client.get("/api/phone").json()
    assert state["running"] and state["address"] is None
    assert state["phones"] == [{"name": "Redmi", "online": True}]
    assert client.post("/api/phone").status_code == 409  # A password first.
    assert not tailscale["told"]
    client.put("/api/access/password", json={"password": PASSWORD})
    assert client.post("/api/phone").json() == {"link": None}
    state = client.get("/api/phone").json()
    assert state["address"] == f"https://{NAME}" and state["code"].startswith("data:image/svg+xml")
    assert client.get("/api/phone", params={"deck": "Elves & co"}).json()["code"] != state["code"]


def test_what_can_stop_the_connection(client, tailscale):  # noqa: F811
    client.put("/api/access/password", json={"password": PASSWORD})
    tailscale["says"] = "To enable, visit:\n\n  https://login.tailscale.com/f/serve?node=abc\n"
    assert client.post("/api/phone").json() == {"link": "https://login.tailscale.com/f/serve?node=abc"}
    tailscale["says"] = "access denied"
    assert client.post("/api/phone").json()["detail"] == "access denied"
    tailscale["proxy"] = "http://127.0.0.1:3000"  # Another program: leave it alone.
    before = len(tailscale["told"])
    assert client.post("/api/phone").status_code == 502
    assert len(tailscale["told"]) == before
    tailscale["backend"] = "Stopped"
    assert not client.get("/api/phone").json()["running"]


def test_only_the_pc_can_connect(client, phone, tailscale):  # noqa: F811
    client.put("/api/access/password", json={"password": PASSWORD})
    phone.post("/api/session", json={"password": PASSWORD})
    assert phone.get("/api/phone").status_code == 403
    assert phone.post("/api/phone").status_code == 403
