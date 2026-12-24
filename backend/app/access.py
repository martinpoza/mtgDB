"""Who may use mtgDB. On this PC, anyone; from another device, whoever knows the password.

mtgDB only listens on this PC. Other devices arrive through a private tunnel such as Tailscale,
which connects from this same PC, so the address alone does not say who is asking.
"""

import hashlib
import hmac
import secrets
import sqlite3
import threading
import time
from http.cookies import SimpleCookie
from urllib.parse import urlsplit

from starlette.requests import HTTPConnection
from starlette.responses import JSONResponse

from . import db

COOKIE = "mtgdb_key"
YEAR = 365 * 24 * 3600
OPEN = ("/api/session",)  # needed to sign in
FORWARDED = ("x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded",
             "tailscale-user-login", "cf-connecting-ip")
LOOPBACK = ("127.0.0.1", "::1", "localhost")
MAX_FAILURES, WINDOW = 10, 15 * 60
_failures: list[float] = []
_lock = threading.Lock()


def is_local(request: HTTPConnection) -> bool:
    host = urlsplit(f"//{request.headers.get('host', '')}").hostname
    return (request.client is not None and request.client.host in LOOPBACK and host in LOOPBACK
            and not any(name in request.headers for name in FORWARDED))


def is_https(request: HTTPConnection) -> bool:
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"


def _hash(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def _key_hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def password_set(conn: sqlite3.Connection) -> bool:
    return bool(db.get_meta(conn, "password"))


def set_password(conn: sqlite3.Connection, password: str | None) -> None:
    """A new password signs every device out. None closes the door to all of them."""
    conn.execute("DELETE FROM sessions")
    if password is None:
        conn.execute("DELETE FROM meta WHERE key = 'password'")
    else:
        salt = secrets.token_bytes(16)
        db.set_meta(conn, "password", f"{salt.hex()}:{_hash(password, salt)}")


class TooMany(Exception):
    """Too many wrong passwords."""


def sign_in(conn: sqlite3.Connection, password: str, device: str) -> str | None:
    """The key for the device, or None if the password is wrong."""
    saved = db.get_meta(conn, "password")
    if not saved:
        return None
    with _lock:  # One at a time, so that guesses cannot be tried in parallel.
        _failures[:] = [t for t in _failures if t > time.monotonic() - WINDOW]
        if len(_failures) >= MAX_FAILURES:
            raise TooMany
        salt, expected = saved.split(":")
        if not hmac.compare_digest(_hash(password, bytes.fromhex(salt)), expected):
            _failures.append(time.monotonic())
            return None
        _failures.clear()
    key = secrets.token_urlsafe(32)
    conn.execute("INSERT INTO sessions (key_hash, device) VALUES (?, ?)", (_key_hash(key), device[:100]))
    return key


def signed_in(conn: sqlite3.Connection, request: HTTPConnection) -> bool:
    cookie = SimpleCookie(request.headers.get("cookie", "")).get(COOKIE)
    return bool(cookie and conn.execute(
        "SELECT 1 FROM sessions WHERE key_hash = ?", (_key_hash(cookie.value),)).fetchone())


def sign_out(conn: sqlite3.Connection, request: HTTPConnection) -> None:
    if cookie := SimpleCookie(request.headers.get("cookie", "")).get(COOKIE):
        conn.execute("DELETE FROM sessions WHERE key_hash = ?", (_key_hash(cookie.value),))


class Guard:
    """Stops what should not get in, before the app sees it."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and (refusal := self._refuse(HTTPConnection(scope), scope["method"])):
            return await refusal(scope, receive, send)
        await self.app(scope, receive, send)

    @staticmethod
    def _refuse(request: HTTPConnection, method: str) -> JSONResponse | None:
        origin = request.headers.get("origin")
        # Another web page open in the same browser must not be able to change anything here.
        if method not in ("GET", "HEAD") and origin and urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "This request came from another website"}, 403)
        path = request.url.path
        private = path.startswith(("/api", "/docs", "/redoc", "/openapi")) and path not in OPEN
        if not private or is_local(request):
            return None
        conn = db.connect()
        try:
            return None if signed_in(conn, request) else JSONResponse({"detail": "Sign in first"}, 401)
        finally:
            conn.close()
