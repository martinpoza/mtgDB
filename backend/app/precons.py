"""Official preconstructed decks, from MTGJSON (https://mtgjson.com). Free, without an account."""

import json
import re
import sqlite3
import time
from difflib import get_close_matches
from pathlib import Path

import httpx

from . import db, importer
from .text import normalize

URL = "https://mtgjson.com/api/v5"
HEADERS = {"User-Agent": "mtgdb-catalog/0.1"}
MAX_AGE = 7 * 24 * 3600
# Decks that only exist on a screen.
DIGITAL = re.compile(r"MTGO|Arena|Shandalar|Historic Brawl|Duel Of The Planeswalkers|^Enemy Deck")
# Sold as products, but not decks to play with. They go last.
NOT_DECKS = re.compile(r"Secret Lair|Land Pack|Toolkit|Box Set|Promos|Redemption|Booster")
BOARDS = ("commander", "mainBoard", "sideBoard", "planes", "schemes")
_ready: dict = {}


class Unavailable(Exception):
    """MTGJSON did not answer."""


def _get(path: str) -> bytes:
    try:
        response = httpx.get(f"{URL}/{path}", headers=HEADERS, timeout=30, follow_redirects=True)
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise Unavailable from error
    return response.content


def _index(conn: sqlite3.Connection) -> list[dict]:
    """Every paper precon. A copy is kept for a week, or longer if there is no connection."""
    path = db.DATA_DIR / "precons.json"
    if not path.exists() or time.time() - path.stat().st_mtime > MAX_AGE:
        try:
            content = _get("DeckList.json")
            json.loads(content)["data"]  # Never replace a good copy with something else.
            partial = path.with_suffix(".part")
            partial.write_bytes(content)
            partial.replace(path)
        except (Unavailable, ValueError, KeyError) as error:
            if not path.exists():
                raise Unavailable from error
    key = (path, path.stat().st_mtime_ns, db.get_meta(conn, "prices_updated_at"))
    if _ready.get("key") != key:  # Kept in memory: this runs while the person types.
        _ready.update(key=key, decks=_prepare(conn, path))
    return _ready["decks"]


def _prepare(conn: sqlite3.Connection, path: Path) -> list[dict]:
    decks = json.loads(path.read_text(encoding="utf-8"))["data"]
    decks = [d for d in decks if not DIGITAL.search(d["type"])]
    sets = {}
    for code in {d["code"] for d in decks}:
        row = conn.execute("SELECT set_name FROM cards WHERE set_code = ? LIMIT 1", (code.lower(),)).fetchone()
        sets[code] = row["set_name"] if row else code
    prepared = []
    for d in decks:
        set_name, released = sets[d["code"]], d.get("releaseDate") or ""
        prepared.append({
            "file": d["fileName"], "name": d["name"], "type": d["type"], "set_name": set_name,
            "released_at": released, "norm": normalize(d["name"]),
            "text": normalize(f"{d['name']} {set_name} {d['type']} {d['code']} {released[:4]}"),
        })
    return prepared


def search(conn: sqlite3.Connection, q: str, limit: int = 60) -> dict:
    decks = _index(conn)
    phrase = normalize(q)
    # 'Deck' and 'precon' say nothing here.
    words = [w for w in phrase.split() if w not in ("deck", "decks", "precon", "precons", "mazo", "the")]
    found = [d for d in decks if all(w in d["text"] for w in words)]
    if not found:  # Probably a typo: try the most similar words.
        known = {w for d in decks for w in d["text"].split()}
        words = [w if w in known else next(iter(get_close_matches(w, known, 1, 0.7)), w) for w in words]
        found = [d for d in decks if all(w in d["text"] for w in words)]
    found.sort(key=lambda d: d["released_at"], reverse=True)
    found.sort(key=lambda d: (bool(NOT_DECKS.search(d["type"])), not phrase or phrase not in d["norm"], d["type"] != "Commander Deck"))
    return {"total": len(found), "items": [
        {k: d[k] for k in ("file", "name", "type", "set_name", "released_at")} for d in found[:limit]]}


def read(conn: sqlite3.Connection, file: str) -> dict | None:
    """A deck as an imported list, ready to check and add."""
    if not any(d["file"] == file for d in _index(conn)):  # Only known names reach the address.
        return None
    deck = json.loads(_get(f"decks/{file}.json"))["data"]
    items = []
    for board in BOARDS:
        for card in deck.get(board) or []:
            line = f"{card['count']} {card['name']} ({card['setCode']}) {card['number']}"
            found = conn.execute(
                "SELECT * FROM cards WHERE id = ?", (card["identifiers"].get("scryfallId"),)).fetchone()
            if not found:
                items.append({"line": line, "note": None,
                              "problem": "This card is not in your card data yet. Update the prices and try again."})
                continue
            finish = "etched" if card.get("isEtched") else "foil" if card.get("isFoil") else "nonfoil"
            items.append(importer.listed(conn, found, line=line, quantity=card["count"], finish=finish, exact=True)
                         | {"commander": board == "commander"})
    return {"name": deck["name"], "items": items}


def commander_decks(conn: sqlite3.Connection) -> list[dict]:
    return [d for d in _index(conn) if d["type"] == "Commander Deck"]
