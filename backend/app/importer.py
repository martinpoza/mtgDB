"""Reads card lists: plain text like '4 Lightning Bolt (M10) 146', or CSV with a header.

Reading and adding are two steps, so the person can check the result in between.
"""

import csv
import io
import re
import sqlite3
from difflib import get_close_matches

from . import collection
from .text import normalize

MAX_ROWS = 2000

# Header names used by mtgDB, Moxfield, Archidekt, Deckbox, ManaBox, Dragon Shield...
COLUMNS = {
    "quantity": {"quantity", "count", "qty", "amount", "cantidad", "copies", "copias"},
    "name": {"name", "card name", "card", "nombre", "carta"},
    "set": {"set", "set code", "edition", "edition code", "edicion", "set name", "expansion"},
    "number": {"collector number", "card number", "number", "numero", "collector"},
    "finish": {"finish", "foil", "printing", "acabado"},
    "condition": {"condition", "estado"},
    "lang": {"lang", "language", "idioma"},
    "location": {"location", "ubicacion"},
    "notes": {"notes", "notas"},
    "id": {"scryfall id", "scryfallid"},
}
CONDITIONS = {
    "nm": "NM", "near mint": "NM", "mint": "NM", "m": "NM", "ex": "EX", "excellent": "EX",
    "gd": "GD", "good": "GD", "lp": "LP", "light played": "LP", "lightly played": "LP",
    "good lightly played": "LP", "pl": "PL", "played": "PL", "mp": "PL", "moderately played": "PL",
    "po": "PO", "poor": "PO", "hp": "PO", "heavily played": "PO", "dmg": "PO", "damaged": "PO",
}
HEADINGS = re.compile(
    r"(?:(?:main ?)?deck|main(?:board)?|sideboard|commanders?|companion|maybeboard|creatures?|instants?|"
    r"sorcer(?:y|ies)|artifacts?|enchantments?|planeswalkers?|lands?|battles?|tokens?|spells?|about|"
    r"mazo|banquillo|criaturas|tierras)(?: \d+)?")


def _finish(value: str) -> str | None:
    value = normalize(value)
    if "etched" in value:
        return "etched"
    if value in ("foil", "true", "yes", "1", "f", "si"):
        return "foil"
    return None


def _from_csv(text: str) -> list[dict] | None:
    """Rows of a CSV, or None if the first line is not a header with a name column."""
    first = text.split("\n", 1)[0]
    delimiter = max(",;\t", key=first.count)
    if delimiter not in first:
        return None
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    places = {}
    for i, title in enumerate(next(reader)):
        key = next((k for k, titles in COLUMNS.items() if normalize(title).replace("_", " ") in titles), None)
        if key:
            places.setdefault(key, i)
    if "name" not in places and "id" not in places:
        return None
    rows = []
    for cells in reader:
        if any(c.strip() for c in cells):
            row = {k: cells[i].strip() for k, i in places.items() if i < len(cells)}
            rows.append({"line": delimiter.join(cells).strip(), **row})
    return rows


def _from_line(line: str) -> dict | None:
    """'SB: 2x Sol Ring (C21) 263 *F*' and its simpler forms. None for headings."""
    text = re.sub(r"^sb:\s*", "", line.strip(), flags=re.I)
    if not text or text.startswith(("//", "#")) or HEADINGS.fullmatch(normalize(text)):
        return None
    row = {"line": line.strip(), "whole": text}
    if mark := re.search(r"\*(F|E|foil|etched)\*|\((foil|etched)\)|\s(foil|etched)$", text, re.I):
        row["finish"] = "etched" if "e" == (mark[1] or mark[2] or mark[3]).lower()[0] else "foil"
        text = (text[:mark.start()] + text[mark.end():]).strip()
    if edition := re.search(r"\s[(\[]([A-Za-z0-9]{2,6})[)\]](?:\s+#?([\w★†-]+))?\s*$", text):
        row["set"], row["number"] = edition[1], edition[2] or ""
        text = text[:edition.start()].strip()
    if match := re.match(r"(\d+)\s*(?:[x×]\s+|[,;\t]\s*|\s+|[x×](?=[A-Z]))(.+)$", text):
        row["quantity"], text = match[1], match[2]
    elif match := re.match(r"(.+?)(?:\s+[x×]\s*|\s*[,;\t]\s*)(\d+)$", text, re.I):
        text, row["quantity"] = match[1], match[2]
    return row | {"name": text.strip().strip('"')}


class _Names:
    def __init__(self, conn: sqlite3.Connection):
        self.conn = conn
        self.by_letter: dict[str, list[str]] | None = None

    def find(self, name: str) -> tuple[str, str] | None:
        """(oracle_id, language) of an exact name. Real cards before tokens."""
        norm = normalize(name)
        return self._exact(norm) or (self._exact(normalize(name.split("/")[0])) if "/" in name else None)

    def _exact(self, norm: str):
        row = self.conn.execute(
            "SELECT n.oracle_id, n.lang FROM names n JOIN cards c ON c.oracle_id = n.oracle_id WHERE n.norm = ? "
            "ORDER BY c.layout IN ('token', 'double_faced_token', 'emblem', 'art_series'), n.lang LIMIT 1", (norm,)
        ).fetchone()
        return tuple(row) if row else None

    def closest(self, name: str) -> tuple[str, str] | None:
        if self.by_letter is None:
            self.by_letter = {}
            for (norm,) in self.conn.execute("SELECT DISTINCT norm FROM names"):
                self.by_letter.setdefault(norm[:1], []).append(norm)
        norm = normalize(name)
        similar = [n for n in self.by_letter.get(norm[:1], []) if abs(len(n) - len(norm)) <= 3]
        close = get_close_matches(norm, similar, 1, 0.8)
        return self._exact(close[0]) if close else None


def _printing(conn, oracle_id: str, edition: str, number: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM cards WHERE oracle_id = ? AND (set_code = ? OR set_name = ? COLLATE NOCASE) "
        "AND (? = '' OR collector_number = ? COLLATE NOCASE) "
        "ORDER BY collector_number NOT GLOB '[0-9]*', CAST(collector_number AS INTEGER) LIMIT 1",
        (oracle_id, edition.lower(), edition, number, number)).fetchone()


def _read_row(conn, names: _Names, row: dict) -> dict:
    result = {"line": row["line"], "problem": None, "note": None}
    quantity = row.get("quantity") or "1"
    if not re.fullmatch(r"\d{1,4}", quantity) or int(quantity) < 1:
        return result | {"problem": "The quantity is not valid"}
    quantity, card, note = int(quantity), None, None
    if row.get("id"):
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (row["id"],)).fetchone()
    lang = "es" if normalize(row.get("lang", "")) in ("es", "spanish", "espanol", "sp") else "en"
    if not card:
        # Some names start with a number, so the whole line goes first.
        if row.get("whole") and (found := names.find(row["whole"])):
            quantity = 1
        else:
            found = names.find(row.get("name", ""))
        if not found and len(normalize(row.get("name", ""))) > 3 and (found := names.closest(row["name"])):
            note = "close"
        if not found:
            return result | {"problem": "No card has this name"}
        oracle_id, name_lang = found
        lang = "es" if name_lang == "es" else lang
        if row.get("set"):
            card = _printing(conn, oracle_id, row["set"], row.get("number", ""))
            note = note or (None if card else "edition")
    finish = _finish(row.get("finish", ""))
    exact = card is not None
    card = card or collection.default_printing(conn, oracle_id, lang, finish)
    if finish and finish not in card["finishes"].split(","):
        note = note or "finish"
    return listed(
        conn, card, line=row["line"], quantity=quantity, finish=finish, exact=exact, lang=lang,
        note={
            "close": f"Read as {card['name']}. Check that it is right.",
            "edition": "That edition was not found, so it is marked to check.",
            "finish": "That finish does not exist in this edition.",
        }.get(note),
        condition=CONDITIONS.get(normalize(row.get("condition", "")), "NM"),
        location=row.get("location", "")[:100], notes=row.get("notes", "")[:2000])


def listed(conn, card, *, line: str, quantity: int, finish: str | None, exact: bool, lang: str = "en",
           note: str | None = None, condition: str = "NM", location: str = "", notes: str = "") -> dict:
    """A line that was understood, with what the person needs to check it."""
    available = card["finishes"].split(",")
    if finish not in available:
        finish = "nonfoil" if "nonfoil" in available else available[0]
    singles = conn.execute(
        "SELECT COALESCE(SUM(e.quantity), 0) FROM collection e JOIN cards c ON c.id = e.card_id "
        "WHERE e.deck_id IS NULL AND c.oracle_id = ?", (card["oracle_id"],)).fetchone()[0]
    suffix = "" if finish == "nonfoil" else f"_{finish}"
    return {
        "line": line, "problem": None, "note": note, "quantity": quantity,
        "oracle_id": card["oracle_id"], "card_id": card["id"] if exact else None,
        "name": card["name"], "set_code": card["set_code"], "collector_number": card["collector_number"],
        "finish": finish, "condition": condition, "lang": lang, "location": location, "notes": notes,
        "image": card["image"], "singles": singles,
        "eur": card[f"eur{suffix}"], "usd": card[f"usd{suffix}"],
    }


def read(conn: sqlite3.Connection, text: str) -> list[dict]:
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip()
    rows = _from_csv(text)
    if rows is None:
        rows = [row for line in text.split("\n") if (row := _from_line(line))]
    names = _Names(conn)
    return [_read_row(conn, names, row) for row in rows[:MAX_ROWS]]


def take_singles(conn: sqlite3.Connection, item: dict, deck_id: int) -> int:
    """Move matching singles into the deck. Returns how many were found."""
    rows = conn.execute(
        "SELECT e.id FROM collection e JOIN cards c ON c.id = e.card_id "
        "WHERE e.deck_id IS NULL AND c.oracle_id = :oracle_id "
        # With an exact edition, only that one, or copies whose edition is still a guess.
        "AND (:card_id IS NULL OR e.card_id = :card_id OR NOT e.confirmed) "
        "AND (:finish = 'nonfoil' OR e.finish = :finish) "
        "ORDER BY e.card_id IS NOT :card_id, e.finish != :finish, e.id",
        {k: item[k] for k in ("oracle_id", "card_id", "finish")}).fetchall()
    missing = item["quantity"]
    card = conn.execute("SELECT finishes FROM cards WHERE id = ?", (item["card_id"],)).fetchone()
    for row in rows:
        if missing:
            entry = collection.get(conn, row["id"])
            copies = min(missing, entry["quantity"])
            # The list names the edition, so a copy whose edition was a guess takes it.
            settles = card and not entry["confirmed"] and entry["finish"] in card["finishes"].split(",")
            changes = {"card_id": item["card_id"], "confirmed": 1} if settles else {}
            collection.move(conn, entry, deck_id, copies, **changes)
            missing -= copies
    return item["quantity"] - missing
