"""Known combos of a deck, from Commander Spellbook (https://commanderspellbook.com).

It is a free, public service that asks for few requests, so each answer is kept until the deck changes.
"""

import hashlib
import json
import sqlite3
import time
from pathlib import Path

import httpx

from . import collection, db
from .market import cheapest

URL = "https://backend.commanderspellbook.com/find-my-combos"
SITE = "https://commanderspellbook.com/combo/"
HEADERS = {"User-Agent": "mtgdb-catalog/0.1", "Accept": "application/json"}
MAX_AGE = 7 * 24 * 3600
PAGES, PER_PAGE = 3, 100
MOST = 60  # Combos kept of each kind. The most played come first.


class Failed(Exception):
    """The service did not answer. The message says why."""


def _ask(deck: dict) -> dict[str, list[dict]]:
    found: dict[str, list[dict]] = {"included": [], "almostIncluded": []}
    url, params = URL, {"limit": PER_PAGE}
    try:
        with httpx.Client(headers=HEADERS, timeout=30, follow_redirects=True) as client:
            for page in range(PAGES):
                response = client.post(url, params={**params, "offset": page * PER_PAGE}, json=deck)
                if response.status_code == 429:
                    raise Failed("Commander Spellbook is busy. Try again in a minute.")
                response.raise_for_status()
                body = response.json()
                for kind in found:
                    found[kind] += body["results"].get(kind) or []
                if not body.get("next"):
                    break
    except (httpx.HTTPError, ValueError, KeyError) as error:
        raise Failed("Commander Spellbook could not be reached. Check your internet connection and try again.") from error
    return found


def _short(combo: dict) -> dict:
    """Only what is shown."""
    needs = [t["template"]["name"] for t in combo.get("requires") or [] if t.get("template")]
    notes = [combo.get(k) for k in ("easyPrerequisites", "notablePrerequisites")]
    return {
        "id": combo["id"],
        "cards": [{"oracle_id": u["card"]["oracleId"], "name": u["card"]["name"]} for u in combo["uses"]],
        "gives": [p["feature"]["name"] for p in combo.get("produces") or []],
        "needs": needs,
        "before": "\n".join(n.strip() for n in notes if n and n.strip()),
        "mana": combo.get("manaNeeded") or "",
        "steps": [s.strip() for s in (combo.get("description") or "").split("\n") if s.strip()],
        "popularity": combo.get("popularity") or 0,
    }


def _known(deck_id: int, deck: dict) -> dict:
    """The answer for exactly these cards, from the last days or from the service."""
    mark = hashlib.sha256(json.dumps(deck, sort_keys=True).encode()).hexdigest()
    path: Path = db.DATA_DIR / "combos" / f"{deck_id}.json"
    kept = None
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        kept = saved if saved["mark"] == mark else None
    except (OSError, ValueError, KeyError, TypeError):
        pass
    if kept and time.time() - kept["at"] < MAX_AGE:
        return kept
    try:
        found = _ask(deck)
    except Failed:
        if kept:
            return kept
        raise
    answer = {"mark": mark, "at": time.time()}
    for kind, name in (("included", "ready"), ("almostIncluded", "almost")):
        combos = {c["id"]: _short(c) for c in found[kind]}
        answer[name] = sorted(combos.values(), key=lambda c: -c["popularity"])[:MOST]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(answer), encoding="utf-8")
    return answer


def of_deck(conn: sqlite3.Connection, deck_id: int) -> dict | None:
    deck = conn.execute("SELECT id, commander FROM decks WHERE id = ?", (deck_id,)).fetchone()
    if not deck:
        return None
    leaders = collection.commanders(conn, deck)
    rows = conn.execute("SELECT c.oracle_id, MAX(c.name) AS name, SUM(e.quantity) AS copies FROM collection e "
                        "JOIN cards c ON c.id = e.card_id WHERE e.deck_id = ? GROUP BY c.oracle_id ORDER BY name",
                        (deck_id,)).fetchall()
    if not rows:
        return {"ready": [], "almost": []}
    here = {r["oracle_id"] for r in rows}
    line = lambda r: {"card": r["name"], "quantity": r["copies"]}  # noqa: E731
    known = _known(deck_id, {"commanders": [line(r) for r in rows if r["oracle_id"] in leaders],
                             "main": [line(r) for r in rows if r["oracle_id"] not in leaders]})
    seen: dict[str, dict] = {}

    def card(c: dict) -> dict:
        if c["oracle_id"] not in seen:
            printing = collection.default_printing(conn, c["oracle_id"], "en")
            inside = c["oracle_id"] in here
            seen[c["oracle_id"]] = {
                **c, "image": printing["image"] if printing else None, "here": inside,
                "owned": conn.execute("SELECT COALESCE(SUM(e.quantity), 0) FROM collection e JOIN cards c ON c.id = e.card_id "
                                      "WHERE c.oracle_id = ?", (c["oracle_id"],)).fetchone()[0],
                **({"eur": None, "usd": None} if inside else cheapest(conn, c["oracle_id"]))}
        return seen[c["oracle_id"]]

    return {kind: [{**c, "cards": [card(x) for x in c["cards"]], "url": f"{SITE}{c['id']}/"} for c in known[kind]]
            for kind in ("ready", "almost")}
