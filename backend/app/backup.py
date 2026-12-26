"""Copies of what the user typed in: cards owned, decks, wishes and history.

The card data itself is left out, since Scryfall provides it again. That keeps a copy tiny.
"""

import hashlib
import re
import sqlite3
import threading
from datetime import datetime
from pathlib import Path

from . import db

TABLES = ("decks", "collection", "wishlist", "bench", "rivals", "value_history", "price_history")
MINE = ("decks", "collection", "wishlist", "bench", "rivals")  # History alone is no reason for a new copy.
NAME = re.compile(r"mtgdb-(\d{4}-\d{2}-\d{2})-(\d{6})-(auto|manual|before-restore|uploaded)(-\d+)?\.db")
MAX_SIZE = 100 * 1024 * 1024
KEEP_RECENT = 20  # automatic copies, besides the last one of each day
KEEP_DAYS = 60
_lock = threading.Lock()


class Invalid(Exception):
    """The file cannot be restored. The message says why."""


def _folder() -> Path:
    return db.DATA_DIR / "backups"


def _files() -> list[Path]:
    """Newest first."""
    found = [p for p in _folder().glob("mtgdb-*.db") if NAME.fullmatch(p.name)]
    return sorted(found, key=lambda p: p.name, reverse=True)


def find(name: str) -> Path | None:
    return next((p for p in _files() if p.name == name), None)


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}


def _fingerprint(conn: sqlite3.Connection) -> str | None:
    """Changes when the user's data does. None if there is no data."""
    digest, rows = hashlib.sha256(), 0
    present = _tables(conn)
    for table in MINE:
        if table in present:
            for row in conn.execute(f"SELECT * FROM {table} ORDER BY id"):
                digest.update(repr(tuple(row)).encode())
                rows += 1
    return digest.hexdigest() if rows else None


def _new_path(kind: str) -> Path:
    stem = f"mtgdb-{datetime.now():%Y-%m-%d-%H%M%S}-{kind}"
    path, n = _folder() / f"{stem}.db", 1
    while path.exists():
        n += 1
        path = _folder() / f"{stem}-{n}.db"
    return path


def save(kind: str) -> Path | None:
    """Make a copy now. None if there is nothing to copy."""
    if not (db.DATA_DIR / "mtgdb.db").exists():
        return None
    with _lock:
        conn = db.connect()
        try:
            fingerprint = _fingerprint(conn)
            if not fingerprint:
                return None
            _folder().mkdir(exist_ok=True)
            path = _new_path(kind)
            partial = path.with_suffix(".part")
            partial.unlink(missing_ok=True)
            conn.execute("ATTACH ? AS copy", (str(partial),))
            with conn:
                conn.execute("BEGIN")  # Everything as it was at one moment.
                for table in TABLES:
                    if table in _tables(conn):
                        conn.execute(f"CREATE TABLE copy.{table} AS SELECT * FROM main.{table}")
                # Not needed to restore, but the file means something without mtgDB.
                conn.execute(
                    "CREATE TABLE copy.card_names AS SELECT id, name, set_code, collector_number FROM main.cards "
                    "WHERE id IN (SELECT card_id FROM main.collection)")
                conn.execute("CREATE TABLE copy.info (fingerprint TEXT)")
                conn.execute("INSERT INTO copy.info VALUES (?)", (fingerprint,))
            conn.execute("DETACH copy")
        finally:
            conn.close()
        partial.replace(path)
        _prune()
        return path


def _prune() -> None:
    automatic = [p for p in _files() if NAME.fullmatch(p.name)[3] == "auto"]
    days = []
    for index, path in enumerate(automatic):
        day = NAME.fullmatch(path.name)[1]
        last_of_day = day not in days
        if last_of_day:
            days.append(day)
        if index >= KEEP_RECENT and not (last_of_day and len(days) <= KEEP_DAYS):
            path.unlink(missing_ok=True)


def save_if_changed() -> None:
    if not (db.DATA_DIR / "mtgdb.db").exists():
        return
    conn = db.connect()
    try:
        now = _fingerprint(conn)
    finally:
        conn.close()
    if not now:
        return
    for path in _files()[:1]:
        copy = _open(path)
        try:
            if copy.execute("SELECT fingerprint FROM info").fetchone()[0] == now:
                return
        except sqlite3.Error:
            pass
        finally:
            copy.close()
    save("auto")


def _open(path: Path) -> sqlite3.Connection:
    copy = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    copy.row_factory = sqlite3.Row
    return copy


def _check(path: Path) -> None:
    try:
        copy = _open(path)
        try:
            present = _tables(copy)
            good = copy.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            columns = {r["name"] for r in copy.execute("PRAGMA table_info(collection)")}
        finally:
            copy.close()
    except sqlite3.Error as error:
        raise Invalid("This is not a mtgDB backup") from error
    if not good or not {"decks", "collection"} <= present or not {"card_id", "quantity", "finish"} <= columns:
        raise Invalid("This is not a mtgDB backup, or it is damaged")


def receive(content: bytes) -> Path:
    _folder().mkdir(parents=True, exist_ok=True)
    path = _new_path("uploaded")
    partial = path.with_suffix(".part")
    partial.write_bytes(content)
    try:
        _check(partial)
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)
    return path


def listing() -> list[dict]:
    result = []
    for path in _files():
        day, time, kind, _ = NAME.fullmatch(path.name).groups()
        cards = decks = None
        try:
            copy = _open(path)
            try:
                cards = copy.execute("SELECT COALESCE(SUM(quantity), 0) FROM collection").fetchone()[0]
                decks = copy.execute("SELECT COUNT(*) FROM decks").fetchone()[0]
            finally:
                copy.close()
        except sqlite3.Error:
            pass
        result.append({"name": path.name, "kind": kind, "cards": cards, "decks": decks,
                       "at": f"{day}T{time[:2]}:{time[2:4]}:{time[4:]}"})
    return result


def restore(path: Path) -> dict:
    """Go back to a copy. What there is now is copied first, so this can be undone."""
    _check(path)
    save("before-restore")
    copy, conn = _open(path), db.connect()
    try:
        wanted = {r[0] for r in copy.execute("SELECT DISTINCT card_id FROM collection")}
        known = {r[0] for r in conn.execute("SELECT id FROM cards")}
        if missing := len(wanted - known):
            raise Invalid(f"{missing} cards of this backup are not in your card data yet. "
                          "Wait until the card data has been downloaded, or update the prices, and try again.")
        saved = [t for t in TABLES if t in _tables(copy)]
        with conn:
            for table in reversed(saved):  # Collection before the decks it points to.
                conn.execute(f"DELETE FROM {table}")
            for table in saved:
                here = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
                columns = [r["name"] for r in copy.execute(f"PRAGMA table_info({table})") if r["name"] in here]
                rows = (tuple(r) for r in copy.execute(f"SELECT {', '.join(columns)} FROM {table}"))
                if table in ("price_history", "wishlist", "bench"):
                    at = columns.index("card_id")
                    rows = (r for r in rows if r[at] is None or r[at] in known)
                conn.executemany(
                    f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({', '.join('?' * len(columns))})", rows)
        cards = conn.execute("SELECT COALESCE(SUM(quantity), 0) FROM collection").fetchone()[0]
        return {"cards": cards}
    except sqlite3.IntegrityError as error:
        raise Invalid("This backup contains data that is not valid. Nothing was changed.") from error
    finally:
        copy.close()
        conn.close()
