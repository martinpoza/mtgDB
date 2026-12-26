"""Answers to questions that are not just a search: about the decks, and what suits them."""

import re
import sqlite3
from collections import Counter

from . import collection
from .finder import CardQuery, find

HELLO = re.compile(
    r"(?:(?:hi|hello|hey|hola|buenas|good (?:morning|afternoon|evening)|buen[oa]s (?:dias|tardes|noches)|"
    r"thanks?(?: you)?|gracias|help(?: me)?|ayuda(?:me)?|what can (?:you|i) (?:do|ask)(?: you| here)?|"
    r"que puedes hacer|que (?:te )?puedo preguntar|how does this work|como funciona(?: esto)?|there|chat|bot)(?: |$))+")
SUPERLATIVES = {"price_high": "most expensive", "price_low": "cheapest", "newest": "newest", "power": "strongest"}


def help_text(conn: sqlite3.Connection) -> str:
    decks = [d["name"] for d in collection.decks(conn) if d["cards"]]
    deck = decks[0] if decks else "Elves"
    return "\n".join([
        "Hello! Ask me about your cards and decks. For example:", "What is my most expensive card?",
        f"What can I add to my {deck} deck?", f"Who is the commander of {deck}?",
        "Red creatures that cost less than 3 mana", "Best commander for dragons"])


def commanders(conn: sqlite3.Connection, deck_id: int | None) -> dict:
    """Who leads a deck, or each of them."""
    lines, groups = [], []
    for deck in collection.decks(conn):
        if deck_id is not None and deck["id"] != deck_id:
            continue
        able = find(conn, CardQuery(deck=deck["id"], leader=True))
        chosen = [e["name"] for e in able["items"] if e["commander"]]
        if chosen:
            lines.append(f"The commander of {deck['name']} is {' and '.join(dict.fromkeys(chosen))}.")
            able["items"].sort(key=lambda e: not e["commander"])
        else:
            lines.append(f"{deck['name']} has no commander chosen yet. "
                         "Open the deck and press Choose commander." if able["total"] else
                         f"{deck['name']} has no commander, and none of its cards can be one.")
        if able["total"]:
            groups.append({"title": f"Can lead {deck['name']}", **able})
    return {"text": "\n".join(lines) or "You have no decks yet.", "groups": groups}


def superlative(result: dict, sort: str, others: list[str]) -> str | None:
    """'What is my most expensive card?' wants one card, not a list."""
    first = result["items"][0]
    value = {"price_high": first["eur"] and f"{first['eur']:,.2f} euros",
             "price_low": first["eur"] and f"{first['eur']:,.2f} euros",
             "newest": first["released_at"], "power": first["power"] and f"power {first['power']}"}[sort]
    if not value:
        return None
    place = f"in {first['deck']}" if first["deck"] else "a single"
    text = f"Your {SUPERLATIVES[sort]} card{f' ({', '.join(others)})' if others else ''} is {first['name']}: {value}, {place}."
    return text if first["confirmed"] else f"{text} Its edition is a guess, so check it."


def _tribe(rows: list[sqlite3.Row]) -> str:
    """The creature type a deck is about, if there is one."""
    kinds, creatures = Counter(), 0
    for row in rows:
        front = row["type_line"].split(" // ")[0]
        if "Creature" in front and " — " in front:
            creatures += 1
            kinds.update(set(front.split(" — ")[1].split()))
    kind, copies = kinds.most_common(1)[0] if kinds else ("", 0)
    return kind if copies >= 3 and copies * 3 >= creatures else ""


def suit(conn: sqlite3.Connection, query: CardQuery, filtered: bool) -> list[str]:
    """Narrows a search to what fits the deck or card it is about. Returns that in words."""
    said = []
    if query.deck is not None and query.deck > 0:
        deck = conn.execute("SELECT id, commander FROM decks WHERE id = ?", (query.deck,)).fetchone()
        rows = conn.execute("SELECT c.oracle_id, c.type_line, c.color_identity FROM collection e "
                            "JOIN cards c ON c.id = e.card_id WHERE e.deck_id = ?", (query.deck,)).fetchall()
        leaders = collection.commanders(conn, deck)
        query.outside_deck, query.deck = query.deck, None
        colors = "".join(r["color_identity"] for r in rows if not leaders or r["oracle_id"] in leaders)
        said.append("not in the deck yet")
    elif query.name:
        rows = conn.execute("SELECT c.type_line, c.color_identity FROM cards c JOIN names n USING (oracle_id) "
                            "WHERE n.norm = ? LIMIT 1", (query.name,)).fetchall()
        # Its own type is what other cards should share, and one card is enough.
        rows, colors, query.name = rows * 3, "".join(r["color_identity"] for r in rows), ""
    else:
        return said
    if colors:
        query.identity = "".join(c for c in "WUBRGC" if c in colors)
        said.insert(0, "within its colors")
    if not filtered and (tribe := _tribe(rows)):
        query.theme = tribe
        said.insert(0, tribe)
    return said
