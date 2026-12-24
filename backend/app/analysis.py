"""What a deck is made of, where it is legal, and what is missing to build one."""

import re
import sqlite3

from . import importer
from .market import cheapest

FORMATS = {
    "commander": "Commander", "standard": "Standard", "pioneer": "Pioneer", "modern": "Modern",
    "legacy": "Legacy", "pauper": "Pauper", "brawl": "Brawl",
}
SINGLETON = {"commander": 100, "brawl": 100}
TYPES = ("Land", "Creature", "Planeswalker", "Battle", "Instant", "Sorcery", "Artifact", "Enchantment")
BASICS = {"Plains": "W", "Island": "U", "Swamp": "B", "Mountain": "R", "Forest": "G"}
NO_COMMANDER = "Choose its commander to check the colors"
NUMBERS = {"seven": 7, "nine": 9}


def _cards(conn: sqlite3.Connection, deck_id: int) -> list[dict]:
    return [dict(r) for r in conn.execute(
        "SELECT c.oracle_id, MAX(c.name) AS name, MAX(c.type_line) AS type_line, MAX(c.mana_cost) AS mana_cost, "
        "MAX(c.cmc) AS cmc, MAX(c.oracle_text) AS oracle_text, MAX(c.formats) AS formats, "
        "MAX(c.color_identity) AS identity, SUM(e.quantity) AS copies "
        "FROM collection e JOIN cards c ON c.id = e.card_id WHERE e.deck_id = ? "
        "GROUP BY c.oracle_id ORDER BY c.name COLLATE NOCASE", (deck_id,))]


def _front(card: dict) -> str:
    return card["type_line"].split(" // ")[0]


def _can_lead(card: dict) -> bool:
    front = _front(card)
    return ("Legendary" in front and ("Creature" in front or "Vehicle" in front or "Spacecraft" in front)
            or "can be your commander" in card["oracle_text"] or "Background" in front)


def _copies_allowed(card: dict, usual: int) -> float:
    if "Basic" in _front(card):
        return float("inf")
    if rule := re.search(r"A deck can have (any number of|up to (\w+)) cards named", card["oracle_text"]):
        return NUMBERS.get(rule[2], float("inf"))
    return usual


def _makes(card: dict) -> set[str]:
    """Colors of mana it can produce."""
    text = re.sub(r"\([^)]*\)", "", card["oracle_text"])
    found = {color for name, color in BASICS.items() if re.search(rf"Land\b.*\b{name}\b", _front(card))}
    for line in re.findall(r"[Aa]dds? ([^.\n]*)", text):
        found |= set(re.findall(r"\{([WUBRG])\}", line))
        if re.search(r"any (?:one )?(?:color|type)|chosen color|commander's color identity", line):
            found |= set("WUBRG")
    return found


def _legality(cards: list[dict], code: str, leaders: list[str]) -> dict:
    problems = []
    total = sum(c["copies"] for c in cards)

    def problem(text: str, wrong: list[dict]) -> None:
        if wrong:
            problems.append({"text": text, "cards": [c["name"] for c in wrong]})

    size = SINGLETON.get(code)
    if size and total != size:
        problems.append({"text": f"It needs exactly {size} cards and has {total}", "cards": []})
    if not size and total < 60:
        problems.append({"text": f"It needs at least 60 cards and has {total}", "cards": []})
    problem("Not legal in this format", [c for c in cards if f",{code}," not in c["formats"]])
    usual = 1 if size else 4
    problem("Too many copies", [c for c in cards if c["copies"] > _copies_allowed(c, usual)])
    if size:
        chosen = [c for c in cards if c["oracle_id"] in leaders]
        if not chosen:
            problems.append({"text": NO_COMMANDER, "cards": []})
        elif all(c["identity"] for c in cards):  # Unknown until the card data is updated.
            allowed = set("".join(c["identity"] for c in chosen)) | {"C"}
            problem("Outside the colors of the commander", [c for c in cards if set(c["identity"]) - allowed])
    # Without its commander, a deck may still be legal.
    unsure = [p["text"] for p in problems] == [NO_COMMANDER]
    return {"format": FORMATS[code], "legal": not problems, "unsure": unsure, "problems": problems}


def analyse(conn: sqlite3.Connection, deck_id: int) -> dict | None:
    deck = conn.execute("SELECT * FROM decks WHERE id = ?", (deck_id,)).fetchone()
    if not deck:
        return None
    cards = _cards(conn, deck_id)
    leaders = [c for c in deck["commander"].split(",") if any(c == card["oracle_id"] for card in cards)]
    spells = [c for c in cards if "Land" not in _front(c)]
    curve = [0] * 8
    for c in spells:
        curve[min(int(c["cmc"]), 7)] += c["copies"]
    types = {t: 0 for t in TYPES}
    needs, makes = dict.fromkeys("WUBRG", 0), dict.fromkeys("WUBRG", 0)
    for c in cards:
        if kind := next((t for t in TYPES if t in _front(c)), None):
            types[kind] += c["copies"]
        for symbol in re.findall(r"\{([^}]*)\}", c["mana_cost"]):
            for color in set(symbol) & set("WUBRG"):
                needs[color] += c["copies"]
        for color in _makes(c):
            makes[color] += c["copies"]
    count = sum(c["copies"] for c in spells)
    return {
        "cards": sum(c["copies"] for c in cards),
        "curve": curve,
        "average": round(sum(c["cmc"] * c["copies"] for c in spells) / count, 2) if count else None,
        "types": [{"name": t, "cards": n} for t, n in types.items() if n],
        "colors": [{"color": c, "needs": needs[c], "makes": makes[c]} for c in "WUBRG" if needs[c]],
        "commander": leaders,
        "candidates": [{"oracle_id": c["oracle_id"], "name": c["name"]} for c in cards if _can_lead(c)],
        "formats": [_legality(cards, code, leaders) for code in FORMATS] if cards else [],
    }


def plan(conn: sqlite3.Connection, text: str) -> dict:
    """Compare a deck list with the collection."""
    wanted: dict[str, dict] = {}
    problems = []
    for row in importer.read(conn, text):
        if row["problem"]:
            problems.append({"line": row["line"], "problem": row["problem"]})
            continue
        card = wanted.setdefault(row["oracle_id"], {
            "oracle_id": row["oracle_id"], "name": row["name"], "image": row["image"], "needed": 0})
        card["needed"] += row["quantity"]
    for card in wanted.values():
        places = conn.execute(
            "SELECT d.name, SUM(e.quantity) AS copies FROM collection e JOIN cards c ON c.id = e.card_id "
            "LEFT JOIN decks d ON d.id = e.deck_id WHERE c.oracle_id = ? GROUP BY e.deck_id", (card["oracle_id"],))
        copies = {r["name"]: r["copies"] for r in places}
        card["singles"] = copies.pop(None, 0)
        card["in_decks"] = [{"name": name, "copies": n} for name, n in copies.items()]
        card |= cheapest(conn, card["oracle_id"])
    return {"cards": list(wanted.values()), "problems": problems}
