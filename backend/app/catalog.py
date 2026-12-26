"""Local copy of Scryfall's card data.

Two kinds of update:
  full   - every card in every language (~220 MB). Brings the Spanish names.
  prices - one row per printing (~56 MB). Refreshes prices and adds new cards.
"""

import gzip
import json
import logging
import sqlite3
import tempfile
import threading
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

from . import collection, db, prices
from .collection import record_value
from .text import normalize

BULK_URL = "https://api.scryfall.com/bulk-data"
HEADERS = {"User-Agent": "mtgdb-catalog/0.1", "Accept": "application/json"}
BULK_TYPE = {"full": "all_cards", "prices": "default_cards"}
MAX_AGE = {"full": timedelta(days=30), "prices": timedelta(hours=24)}
PRICES = ("eur", "eur_foil", "eur_etched", "usd", "usd_foil", "usd_etched")

log = logging.getLogger("uvicorn.error")
_lock = threading.Lock()
_stop = threading.Event()
_worker: threading.Thread | None = None
state = {"running": False, "step": "", "progress": 0.0, "error": None}



class Stopped(Exception):
    """The app is closing, so the update must end early."""


def _check_stop() -> None:
    if _stop.is_set():
        raise Stopped


def _image(card: dict) -> str | None:
    uris = card.get("image_uris") or card.get("card_faces", [{}])[0].get("image_uris")
    return (uris or {}).get("normal")


def _printed_name(card: dict) -> str | None:
    if card.get("printed_name"):
        return card["printed_name"]
    faces = card.get("card_faces", [])
    if any(f.get("printed_name") for f in faces):
        return " // ".join(f.get("printed_name") or f["name"] for f in faces)
    return None


def _csv(values: Iterable[str]) -> str:
    """',a,b,' so that a single value can be matched as ',a,'."""
    return "".join(f",{v}" for v in values) + "," if values else ""


def _row(card: dict) -> dict:
    face = card.get("card_faces", [{}])[0]
    colors = card.get("colors", face.get("colors", []))
    prices = card.get("prices", {})
    row = {
        "id": card["id"],
        # Reversible cards only carry the oracle id on their faces.
        "oracle_id": card.get("oracle_id") or face.get("oracle_id"),
        "name": card["name"],
        "set_code": card["set"],
        "set_name": card["set_name"],
        "set_type": card["set_type"],
        "collector_number": card["collector_number"],
        "released_at": card["released_at"],
        "rarity": card["rarity"],
        "layout": card["layout"],
        "promo": int(card.get("promo", False)),
        "type_line": card.get("type_line") or face.get("type_line", ""),
        "mana_cost": card.get("mana_cost") or face.get("mana_cost", ""),
        "cmc": card.get("cmc", face.get("cmc", 0)),
        "colors": "".join(c for c in "WUBRG" if c in colors),
        "finishes": ",".join(card["finishes"]),
        "image": _image(card),
        "scryfall_uri": card["scryfall_uri"].split("?")[0],
        "oracle_text": card.get("oracle_text")
        or "\n//\n".join(f.get("oracle_text", "") for f in card.get("card_faces", [])),
        "keywords": _csv(card.get("keywords", [])),
        "formats": _csv([f for f, s in card.get("legalities", {}).items()
                         if s in ("legal", "restricted")]),
        "power": card.get("power") or face.get("power", ""),
        "toughness": card.get("toughness") or face.get("toughness", ""),
        "color_identity": "".join(c for c in "WUBRG" if c in card.get("color_identity", [])) or "C",
        "played": str(card.get("edhrec_rank") or ""),
        "artist": card.get("artist") or face.get("artist", ""),
    }
    for key in PRICES:
        row[key] = float(prices[key]) if prices.get(key) else None
    return row


# Pictures and the covers of packs. They share their name with real cards.
NOT_CARDS = ("art_series", "front_card")


def _correct_guesses(conn: sqlite3.Connection) -> None:
    """Copies whose edition was guessed as one of those become the real card with that name."""
    for row in conn.execute(
            "SELECT e.id, e.lang, e.finish, c.name FROM collection e JOIN cards c ON c.id = e.card_id "
            f"WHERE NOT e.confirmed AND c.layout IN {NOT_CARDS}").fetchall():
        real = conn.execute(f"SELECT oracle_id FROM cards WHERE name = ? AND layout NOT IN {NOT_CARDS} "
                            "ORDER BY layout IN ('token', 'double_faced_token', 'emblem') LIMIT 1", (row["name"],)).fetchone()
        card = real and collection.default_printing(conn, real["oracle_id"], row["lang"], row["finish"])
        if card and row["finish"] in card["finishes"].split(","):
            collection.update(conn, collection.get(conn, row["id"]), {"card_id": card["id"]})


def import_cards(conn: sqlite3.Connection, cards: Iterable[dict]) -> int:
    """Insert or update printings, then rebuild the name index. Atomic."""
    rows: dict[tuple, dict] = {}
    spanish: dict[tuple, tuple] = {}
    for card in cards:
        if card["lang"] not in ("en", "es") or "paper" not in card["games"]:
            continue
        if card["layout"] in NOT_CARDS:
            continue
        key = (card["set"], card["collector_number"])
        if card["lang"] == "es":
            spanish[key] = (_printed_name(card), _image(card))
        # The English card represents the printing; Spanish only if it is alone.
        if card["lang"] == "en" or key not in rows:
            rows[key] = _row(card)
    if not rows:
        raise ValueError("The card file contained no usable cards")

    columns = list(next(iter(rows.values())))
    updates = ", ".join(f"{c} = excluded.{c}" for c in columns if c != "id")
    with conn:
        conn.executemany(
            f"INSERT INTO cards ({', '.join(columns)}) "
            f"VALUES ({', '.join(':' + c for c in columns)}) "
            f"ON CONFLICT(id) DO UPDATE SET {updates}",
            rows.values(),
        )
        conn.executemany(
            "UPDATE cards SET name_es = ?, image_es = ? "
            "WHERE set_code = ? AND collector_number = ?",
            [(*value, *key) for key, value in spanish.items()],
        )
        _correct_guesses(conn)
        _rebuild_names(conn)
        record_value(conn)
        prices.record(conn)
    return len(rows)


def _rebuild_names(conn: sqlite3.Connection) -> None:
    names: dict[tuple, tuple] = {}
    query = f"SELECT DISTINCT oracle_id, name, name_es FROM cards WHERE layout NOT IN {NOT_CARDS} ORDER BY released_at DESC"
    for oracle_id, name, name_es in conn.execute(query).fetchall():
        for full, lang in ((name, "en"), (name_es, "es")):
            if not full:
                continue
            for display in {full, *full.split(" // ")}:
                key = (normalize(display), oracle_id)
                # An English name always wins over an identical Spanish one.
                if key not in names or (lang == "en" and names[key][1] == "es"):
                    names[key] = (display, lang)
    conn.execute("DELETE FROM names")
    conn.executemany(
        "INSERT INTO names (norm, oracle_id, display, lang) VALUES (?, ?, ?, ?)",
        [(norm, oid, display, lang) for (norm, oid), (display, lang) in names.items() if norm],
    )


def _download(kind: str, target: Path) -> None:
    with httpx.Client(headers=HEADERS, timeout=60, follow_redirects=True) as client:
        response = client.get(BULK_URL)
        response.raise_for_status()
        entry = next(e for e in response.json()["data"] if e["type"] == BULK_TYPE[kind])
        with client.stream("GET", entry["jsonl_download_uri"]) as stream, target.open("wb") as out:
            stream.raise_for_status()
            done = 0
            # iter_raw: the file itself is gzipped and is unpacked while reading.
            for chunk in stream.iter_raw(1 << 20):
                _check_stop()
                out.write(chunk)
                done += len(chunk)
                state["progress"] = min(done / entry["compressed_size"], 1.0)


def _read(path: Path) -> Iterable[dict]:
    with gzip.open(path, "rt", encoding="utf-8") as lines:
        for line in lines:
            _check_stop()
            if line.strip():
                yield json.loads(line)


def _run(kind: str) -> None:
    try:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "cards.jsonl.gz"
            state["step"] = "Downloading card data"
            log.info("Downloading card data. Keep this window open until it finishes.")
            _download(kind, path)
            state["step"] = "Reading cards"
            conn = db.connect()
            try:
                count = import_cards(conn, _read(path))
                now = datetime.now(timezone.utc).isoformat()
                with conn:
                    db.set_meta(conn, "prices_updated_at", now)
                    if kind == "full":
                        db.set_meta(conn, "full_updated_at", now)
            finally:
                conn.close()
        log.info("Card data updated: %d printings", count)
    except Stopped:
        log.info("Card data update stopped. It will start again next time.")
    except Exception as error:
        log.exception("Card data update failed")
        state["error"] = f"{type(error).__name__}: {error}"
    finally:
        state.update(running=False, step="", progress=0.0)


def start_update(kind: str) -> bool:
    """Start an update in the background. False if one is already running."""
    global _worker
    with _lock:
        if state["running"]:
            return False
        state.update(running=True, step="Starting", progress=0.0, error=None)
        _stop.clear()
        _worker = threading.Thread(target=_run, args=(kind,), daemon=True)
        _worker.start()
    return True


def stop_update() -> None:
    """End a running update and wait until its temporary files are gone."""
    _stop.set()
    if _worker:
        _worker.join(timeout=30)


def update_if_stale() -> None:
    conn = db.connect()
    try:
        for kind in ("full", "prices"):
            last = db.get_meta(conn, f"{kind}_updated_at")
            if not last or datetime.now(timezone.utc) - datetime.fromisoformat(last) > MAX_AGE[kind]:
                start_update(kind)
                return
    finally:
        conn.close()
