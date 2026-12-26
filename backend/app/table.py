"""Turns decks into something Forge can play in Commander: exactly 100 cards, all of them legal.

Small problems are solved for one game, and the notes say how. The collection never changes here.
"""

import functools
import json
import random
import re
import sqlite3
import zipfile
from pathlib import Path

from . import collection, importer, precons
from .text import normalize

SIZE = 100
MOST_ADDED, MOST_LEFT_OUT = 15, 15  # Beyond this it is not a Commander deck yet.
BASICS = {"W": "Plains", "U": "Island", "B": "Swamp", "R": "Mountain", "G": "Forest"}
NOT_CARDS = ("token", "double_faced_token", "emblem", "art_series", "planar", "scheme", "vanguard")
MANY = re.compile(r"deck can have (any number|up to \w+) (of )?cards named", re.I)
SECTIONS = {"commander": "lead", "commanders": "lead", "sideboard": "out", "maybeboard": "out", "considering": "out",
            "companion": "out", "tokens": "out", "token": "out", "deck": "main", "main": "main", "mainboard": "main",
            "main deck": "main", "maindeck": "main"}


class Unplayable(Exception):
    """The deck cannot be played. The message says why."""


def _basic(card) -> bool:
    return "Basic" in card["type_line"]


def _names(names: list[str]) -> str:
    shown = names if len(names) < 5 else [*names[:3], f"{len(names) - 3} more"]
    return " and ".join([", ".join(shown[:-1]), shown[-1]] if len(shown) > 1 else shown)


def fit(conn: sqlite3.Connection, name: str, leaders: list[str], cards: list[tuple], knows=lambda card: True) -> dict:
    """Leaders are oracle ids, and cards are (copies, row of the cards table)."""
    left = [[n, c] for n, c in cards if c["layout"] not in NOT_CARDS]
    lead = []
    for oracle_id in leaders:
        found = next((x for x in left if x[1]["oracle_id"] == oracle_id and x[0]), None)
        if found:
            found[0] -= 1
            lead.append(found[1])
    if not lead:
        raise Unplayable(f"{name} has no commander. Choose one first.")
    if missing := [c["name"] for c in lead if not knows(c)]:
        raise Unplayable(f"The game does not know {_names(missing)} yet, so {name} cannot be played.")

    total = sum(n for n, _ in left) + len(lead)
    # Colors are only checked when they are known for every commander.
    colors = set("".join(c["color_identity"] for c in lead)) if all(c["color_identity"] for c in lead) else None
    today = conn.execute("SELECT date('now')").fetchone()[0]
    banned, foreign, repeated, unknown = [], [], [], []
    seen = {c["oracle_id"] for c in lead}
    kept = []
    for copies, card in left:
        if not copies:
            continue
        if ",commander," not in card["formats"] and card["released_at"] <= today:
            banned.append(card["name"])
        elif colors is not None and set(card["color_identity"]) - colors - {"C"}:
            foreign.append(card["name"])
        elif not knows(card):
            unknown.append(card["name"])
        elif _basic(card) or MANY.search(card["oracle_text"]):
            kept.append([copies, card])
        else:
            if card["oracle_id"] not in seen:
                kept.append([1, card])
                copies -= 1
            if copies:
                repeated.append(card["name"])
        seen.add(card["oracle_id"])
    notes = [f"{why}: {_names(names)}" for why, names in (
        ("Not legal in Commander", banned), ("Not the colors of the commander", foreign),
        ("Only one copy is allowed", repeated), ("Not in the game yet", unknown)) if names]

    now = sum(n for n, _ in kept) + len(lead)
    if now > SIZE + MOST_LEFT_OUT or now < SIZE - MOST_ADDED:
        raise Unplayable(f"{name} has {total} cards, and Commander needs {SIZE} with the commander.")
    if now > SIZE:
        notes.append(f"Too many cards: {_names(_leave_out(kept, now - SIZE))}")
    # All that was left out until here, before what is added.
    notes = [f"Left out. {note}." for note in notes]
    if now < SIZE:
        notes.append(f"Added {_add_basics(conn, name, kept, colors, SIZE - now)}, to reach {SIZE} cards.")
    return {"name": name, "lead": lead, "cards": kept, "notes": notes, "total": total,
            "image": lead[0]["image"], "commander": " and ".join(c["name"] for c in lead)}


def _leave_out(kept: list[list], extra: int) -> list[str]:
    """Basic lands first, from the kind with the most copies."""
    gone = {}
    for _ in range(extra):
        lands = [x for x in kept if _basic(x[1]) and x[0] > 1]
        # Without them, the card that fewest people play.
        chosen = max(lands, key=lambda x: x[0]) if lands else max(kept, key=lambda x: int(x[1]["played"] or 10**9))
        chosen[0] -= 1
        gone[chosen[1]["name"]] = gone.get(chosen[1]["name"], 0) + 1
        if not chosen[0]:
            kept.remove(chosen)
    return [f"{n} {name}" for name, n in gone.items()]


def _add_basics(conn, deck: str, kept: list[list], colors: set | None, missing: int) -> str:
    """More of the basic lands the deck already has, or the ones of its colors."""
    lands = [x for x in kept if _basic(x[1])]
    if not lands:
        for land in [BASICS[c] for c in "WUBRG" if c in (colors or ())] or ["Wastes"]:
            row = conn.execute("SELECT oracle_id FROM cards WHERE name = ? AND type_line LIKE '%Basic%' LIMIT 1", (land,)).fetchone()
            if row:
                lands.append([0, collection.default_printing(conn, row["oracle_id"])])
        kept += lands
    if not lands:
        raise Unplayable(f"{deck} needs {missing} more cards.")
    added = {}
    for _ in range(missing):
        fewest = min(lands, key=lambda x: x[0])
        fewest[0] += 1
        added[fewest[1]["name"]] = added.get(fewest[1]["name"], 0) + 1
    kept[:] = [x for x in kept if x[0]]
    return _names([f"{n} {name}" for name, n in added.items()])


# Where a deck comes from

def own(conn: sqlite3.Connection, deck_id: int, **options) -> dict:
    deck = conn.execute("SELECT * FROM decks WHERE id = ?", (deck_id,)).fetchone()
    if not deck:
        raise Unplayable("That deck no longer exists.")
    rows = conn.execute(
        "SELECT e.quantity AS copies, c.* FROM collection e JOIN cards c ON c.id = e.card_id WHERE e.deck_id = ? "
        "ORDER BY c.name", (deck_id,)).fetchall()
    return fit(conn, deck["name"], collection.commanders(conn, deck), [(r["copies"], r) for r in rows], **options)


def precon(conn: sqlite3.Connection, file: str, **options) -> dict:
    deck = precons.read(conn, file)
    if not deck:
        raise Unplayable("That precon was not found.")
    items = [(i, conn.execute("SELECT * FROM cards WHERE id = ?", (i["card_id"],)).fetchone())
             for i in deck["items"] if not i["problem"]]
    return fit(conn, deck["name"], [i["oracle_id"] for i, _ in items if i["commander"]],
               [(i["quantity"], card) for i, card in items], **options)


def rival(conn: sqlite3.Connection, rival_id: int, **options) -> dict:
    row = conn.execute("SELECT * FROM rivals WHERE id = ?", (rival_id,)).fetchone()
    if not row:
        raise Unplayable("That saved deck no longer exists.")
    cards = [(n, card) for n, id in json.loads(row["cards"])
             if (card := conn.execute("SELECT * FROM cards WHERE id = ?", (id,)).fetchone())]
    return fit(conn, row["name"], row["commander"].split(","), cards, **options)


def surprise(conn: sqlite3.Connection, taken: set[str], **options) -> dict:
    """A Commander precon, or now and then one of the pasted lists."""
    lists = [r for r in conn.execute("SELECT id, name FROM rivals") if r["name"] not in taken]
    choices = [d for d in precons.commander_decks(conn) if d["name"] not in taken]
    for attempt in range(4):
        try:
            if lists and random.random() < 0.25:
                return rival(conn, random.choice(lists)["id"], **options)
            if choices:
                return precon(conn, random.choice(choices)["file"], **options)
        except Unplayable:
            continue  # Try another one.
    raise Unplayable("No surprise deck could be prepared. Try again, or choose the opponents yourself.")


# Pasted lists, such as an export from Moxfield

def read_list(conn: sqlite3.Connection, text: str) -> dict:
    """The cards of a list with its commander, if the list or the order says which it is."""
    parts = {"main": [], "lead": [], "out": []}
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    if importer._from_csv(text.strip()) is not None:
        parts["main"] = [text]
    else:
        now = "main"
        for line in text.split("\n"):
            title = re.sub(r" \d+$", "", normalize(line))
            if title in SECTIONS:
                now = SECTIONS[title]
            elif line.strip().lower().startswith("sb:"):
                parts["out"].append(line)
            else:
                parts[now].append(line)
    read = {k: importer.read(conn, "\n".join(lines)) if any(x.strip() for x in lines) else [] for k, lines in parts.items()}
    good = {k: [r for r in rows if not r["problem"]] for k, rows in read.items()}
    copies = {k: sum(r["quantity"] for r in rows) for k, rows in good.items()}
    if not good["lead"] and copies["out"] in (1, 2) and copies["main"] + copies["out"] == SIZE:
        good["lead"], good["out"] = good["out"], []  # Some exports put the commander in the sideboard.
    items = good["lead"] + good["main"]
    leading = {r[0] for r in conn.execute(
        f"SELECT DISTINCT c.oracle_id FROM cards c WHERE c.oracle_id IN ({','.join('?' * len(items))}) "
        f"AND {collection.CAN_LEAD}", [i["oracle_id"] for i in items])} if items else set()
    commander = [i["oracle_id"] for i in good["lead"]][:2]
    if not commander and items and items[0]["oracle_id"] in leading:
        commander = [items[0]["oracle_id"]]  # The first line of a list usually is.
    candidates = {i["oracle_id"]: {"oracle_id": i["oracle_id"], "name": i["name"], "image": i["image"]}
                  for i in items if i["oracle_id"] in leading or i["oracle_id"] in commander}
    return {
        "total": sum(i["quantity"] for i in items), "commander": commander, "candidates": list(candidates.values()),
        "problems": [{"line": r["line"], "problem": r["problem"]} for k in ("lead", "main") for r in read[k] if r["problem"]],
        "cards": [[i["quantity"], i["card_id"] or collection.default_printing(conn, i["oracle_id"])["id"]] for i in items],
    }


# What Forge knows, and how it writes it

@functools.lru_cache(maxsize=1)
def forge_cards(res: Path, kept: Path) -> tuple[frozenset, dict]:
    """Every card name in Forge, and its sets by their Scryfall code: (its own code, {(number, name)}).

    Reading it takes some seconds, so the result is kept in a file until Forge changes."""
    version = (res / "cardsfolder" / "cardsfolder.zip").stat().st_mtime_ns
    try:
        saved = json.loads(kept.read_text("utf-8"))
        if saved["version"] == version:
            return frozenset(saved["names"]), {k: (code, {tuple(c) for c in cards}) for k, (code, cards) in saved["sets"].items()}
    except (OSError, ValueError, KeyError):
        pass
    names = set()
    with zipfile.ZipFile(res / "cardsfolder" / "cardsfolder.zip") as scripts:
        for file in scripts.namelist():
            if file.endswith(".txt"):
                text = scripts.read(file).decode("utf-8", "replace")
                faces = re.findall(r"^Name:(.+?)\s*$", text, re.M)
                if faces:
                    names.add(" // ".join(faces[:2]) if re.search(r"^AlternateMode:\s*Split", text, re.M) else faces[0])
    sets = {}
    for path in (res / "editions").glob("*.txt"):
        text = path.read_text("utf-8", "replace")
        if code := re.search(r"^Code=(\S+)", text, re.M):
            scryfall = re.search(r"^ScryfallCode=(\S+)", text, re.M) or code
            cards = {(number, name) for number, name in
                     re.findall(r"^(\S+) [A-Z] (.+?)(?: [@$].*)?\s*$", text, re.M)}
            sets.setdefault(scryfall[1].lower(), (code[1], cards))
    kept.write_text(json.dumps({"version": version, "names": sorted(names),
                                "sets": {k: (code, sorted(cards)) for k, (code, cards) in sets.items()}}), "utf-8")
    return frozenset(names), sets


def forge_name(names: frozenset, card) -> str | None:
    """Split cards have both names there, and the other double ones only the first."""
    return next((n for n in (card["name"], card["name"].split(" // ")[0]) if n in names), None)


def written(deck: dict, title: str, names: frozenset, sets: dict) -> str:
    """The deck as a Forge file, with the edition of each card when Forge has it."""
    def line(copies, card):
        name = forge_name(names, card)
        code, known = sets.get(card["set_code"], (None, ()))
        exact = f"|{code}|[{card['collector_number']}]" if (card["collector_number"], name) in known else ""
        return f"{copies} {name}{exact}"
    return "\n".join(["[metadata]", f"Name={title}", "[Commander]", *(line(1, c) for c in deck["lead"]),
                      "[Main]", *(line(n, c) for n, c in deck["cards"]), ""])
