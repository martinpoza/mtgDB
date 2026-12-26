"""Answers to questions that are not just a search: about the decks, and what suits them."""

import re
import sqlite3
from collections import Counter

from . import analysis, collection
from .finder import CardQuery, find

HELLO = re.compile(
    r"(?:(?:hi|hello|hey|hola|buenas|good (?:morning|afternoon|evening)|buen[oa]s (?:dias|tardes|noches)|"
    r"thanks?(?: you)?|gracias|help(?: me)?|ayuda(?:me)?|what can (?:you|i) (?:do|ask)(?: you| here)?|"
    r"que puedes hacer|que (?:te )?puedo preguntar|how does this work|como funciona(?: esto)?|there|chat|bot)(?: |$))+")
SUPERLATIVES = {"price_high": "most expensive", "price_low": "cheapest", "newest": "newest", "power": "strongest"}


CUT = re.compile(
    r"\b(?:cut|cuts|cutting|take out|taking out|get rid of|leave out|too many cards|"
    r"(?:should|would|could|can|to|do) (?:i |you )?(?:remove|drop)(?! (?:an? |all |target )?(?:creature|permanent|artifact|enchantment))|"
    r"(?:worst|weakest) cards? (?:in|of|from)|quit(?:o|ar|arias?|e)|sac(?:o|ar|arias?)|sobran?|"
    r"recort(?:o|ar|arias?)|peor(?:es)? cartas? (?:de|del|en))\b")
SIZE = 100


def help_text(conn: sqlite3.Connection, hello: str = "Hello! Ask me about your cards and decks. For example:") -> str:
    decks = [d["name"] for d in collection.decks(conn) if d["cards"]]
    deck = decks[0] if decks else "Elves"
    return "\n".join([
        hello, "What is my most expensive card?",
        f"What can I add to my {deck} deck?", f"What should I cut from {deck}?", f"Who is the commander of {deck}?",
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


def cut(conn: sqlite3.Connection, deck_id: int | None) -> dict:
    """What to take out of a deck, or of each one with too many cards."""
    decks = [d for d in collection.decks(conn) if d["cards"]]
    chosen = [d for d in decks if d["id"] == deck_id] if deck_id else [d for d in decks if d["cards"] > SIZE]
    if not chosen and len(decks) == 1:
        chosen = decks
    if not chosen:
        return {"text": f"None of your decks has more than {SIZE} cards. Tell me which one you want to cut from, "
                        "for example: what should I cut from my Elves deck?", "groups": []}
    lines, groups = [], []
    for deck in chosen:
        over = deck["cards"] - SIZE
        rows = conn.execute("SELECT c.type_line FROM collection e JOIN cards c ON c.id = e.card_id "
                            "WHERE e.deck_id = ?", (deck["id"],)).fetchall()
        ranked = analysis.cuts(conn, deck["id"], _tribe(rows))
        first, left = [], max(over, 1)
        for card in ranked:
            if left <= 0:
                break
            first.append(card)
            left -= card["times"]
        size = f"{over} too many" if over > 0 else "so you do not have to cut any"
        others = ranked[len(first):len(first) + 5]
        lines.append(f"{deck['name']} has {deck['cards']} cards, {size}. " + " ".join(
            f"{'I would cut' if over > 0 else 'The first I would cut is'} {c['name']}: {c['why']}." for c in first))
        entries = {}
        for entry in find(conn, CardQuery(deck=deck["id"]), 1000)["items"]:
            entries.setdefault(entry["oracle_id"], entry)
        for title, cards in ((f"Cut from {deck['name']}", first), (f"Other options in {deck['name']}", others)):
            if cards:
                items = [entries[c["oracle_id"]] for c in cards]
                groups.append({"title": title, "scope": "collection", "total": len(items), "different": len(items),
                               "copies": len(items), "eur": 0, "places": [], "items": items})
    lines.append("I go by the rules, the creature type of the deck and how much each card is played, "
                 "so keep a card if your plan needs it.")
    return {"text": "\n".join(lines), "groups": groups}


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
