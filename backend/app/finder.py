"""Card search by any combination of filters."""

import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict

from .collection import CAN_LEAD, ENTRY, like, unit_price
from .text import normalize

Color = Literal["W", "U", "B", "R", "G"]
MAX_ITEMS = 120  # Cards sent to the interface per search.


class CardQuery(BaseModel):
    """Every filter given must match. In a list of lists, one of each inner list must match."""

    model_config = ConfigDict(extra="forbid")

    scope: Literal["collection", "all_cards"] = "collection"
    missing: bool = False  # Only cards the collection does not have. For all_cards.
    name: str = ""
    words: list[str] = []  # Each one is in the name or in the rules text.
    types: list[list[str]] = []
    exclude_types: list[str] = []
    keywords: list[list[str]] = []
    exclude_keywords: list[str] = []
    text: list[list[str]] = []
    colors: list[Color] = []
    # includes: all of them, maybe more. exactly: no others. any: at least one.
    color_match: Literal["includes", "exactly", "any"] = "includes"
    exclude_colors: list[Color] = []
    multicolor: bool = False
    rarities: list[str] = []
    mana_value_min: float | None = None
    mana_value_max: float | None = None
    power_min: float | None = None
    power_max: float | None = None
    toughness_min: float | None = None
    toughness_max: float | None = None
    price_min: float | None = None  # Euros
    price_max: float | None = None
    sets: list[str] = []  # Codes
    released_from: str = ""
    released_to: str = ""
    format: str = ""
    leader: bool = False  # Can be a commander.
    identity: str = ""  # Fits in a deck of these colors.
    theme: str = ""  # A creature type the card has or talks about.
    outside_deck: int | None = None  # Cards this deck does not have.
    # These only apply to the collection.
    finish: Literal["", "nonfoil", "foil", "etched"] = ""
    language: Literal["", "en", "es"] = ""
    location: str = ""
    deck: int | None = None  # Deck id. 0: not in a deck. -1: in any deck.
    unconfirmed: bool = False
    sort: Literal["name", "price_high", "price_low", "newest", "power", "played"] = "name"


TYPE_WORDS = "' ' || c.type_line || ' '"  # So that Rat does not find Pirate.
NAMED = "c.oracle_id IN (SELECT oracle_id FROM names WHERE ' ' || norm LIKE ? ESCAPE '\\')"


def _conditions(query: CardQuery, price: str) -> tuple[list[str], list]:
    where, args = ["1=1"], []

    def add(sql: str, *values):
        where.append(sql)
        args.extend(values)

    def one_of(column: str, values: list[str]):
        add("(" + " OR ".join([f"{column} LIKE ? ESCAPE '\\'"] * len(values)) + ")", *map(like, values))

    if query.name:
        add(NAMED, like(normalize(query.name)))
    for word in query.words:
        add(f"({NAMED} OR c.oracle_text LIKE ? ESCAPE '\\')", like(f" {normalize(word)}"), like(word))
    for group in query.types:
        one_of(TYPE_WORDS, [f" {t} " for t in group])
    for word in query.exclude_types:
        add(f"{TYPE_WORDS} NOT LIKE ? ESCAPE '\\'", like(f" {word} "))
    for group in query.keywords:
        one_of("c.keywords", [f",{k}," for k in group])
    for word in query.exclude_keywords:
        add("COALESCE(c.keywords, '') NOT LIKE ? ESCAPE '\\'", like(f",{word},"))
    for group in query.text:
        one_of("c.oracle_text", group)

    colors = [c for c in "WUBRG" if c in query.colors]
    if query.color_match == "exactly":  # With no colors: colorless.
        add("c.colors = ?", "".join(colors))
    elif colors:
        joiner = " OR " if query.color_match == "any" else " AND "
        add("(" + joiner.join(["instr(c.colors, ?) > 0"] * len(colors)) + ")", *colors)
    for color in query.exclude_colors:
        add("instr(c.colors, ?) = 0", color)
    if query.multicolor:
        add("length(c.colors) > 1")
    if query.rarities:
        add(f"c.rarity IN ({', '.join('?' * len(query.rarities))})", *query.rarities)

    for column, low, high in (
        ("c.cmc", query.mana_value_min, query.mana_value_max),
        ("c.power", query.power_min, query.power_max),
        ("c.toughness", query.toughness_min, query.toughness_max),
        (price, query.price_min, query.price_max),
    ):
        for operator, value in ((">=", low), ("<=", high)):
            if value is not None:
                # Power can be '*', which must not count as 0.
                number = f"{column} GLOB '[0-9]*' AND " if column in ("c.power", "c.toughness") else ""
                add(f"({number}CAST({column} AS REAL) {operator} ? AND {column} IS NOT NULL)", value)

    if query.sets:
        add(f"c.set_code IN ({', '.join('?' * len(query.sets))})", *query.sets)
    if query.released_from:
        add("c.released_at >= ?", query.released_from)
    if query.released_to:
        add("c.released_at <= ?", query.released_to)
    if query.format:
        one_of("c.formats", [f",{query.format},"])
    if query.leader:
        where.append(CAN_LEAD)
    if query.identity:
        where.append("c.color_identity != ''")
        for color in "WUBRG":
            if color not in query.identity:
                add("instr(c.color_identity, ?) = 0", color)
    if query.theme:
        # Whole words with a capital, so that Elf does not find 'itself'.
        plural = query.theme[:-1] + "ves" if query.theme.endswith("f") else query.theme + "s"
        add(f"({TYPE_WORDS} LIKE ? ESCAPE '\\' OR ' ' || c.oracle_text || ' ' GLOB ? OR "
            "' ' || c.oracle_text || ' ' GLOB ?)", like(f" {query.theme} "),
            *(f"*[^A-Za-z]{word}[^A-Za-z]*" for word in (query.theme, plural)))
    if query.outside_deck is not None:
        add("c.oracle_id NOT IN (SELECT o.oracle_id FROM collection i JOIN cards o ON o.id = i.card_id "
            "WHERE i.deck_id = ?)", query.outside_deck)
    return where, args


def matches_any(conn: sqlite3.Connection, query: CardQuery) -> bool:
    """Whether any card at all matches. Much faster than `find`."""
    where, args = _conditions(query, "c.eur")
    return conn.execute(f"SELECT 1 FROM cards c WHERE {' AND '.join(where)} LIMIT 1", args).fetchone() is not None


SORTS = {
    "name": "name COLLATE NOCASE",
    "price_high": "eur IS NULL, eur DESC, name",
    "price_low": "eur IS NULL, eur, name",
    "newest": "released_at DESC, name",
    "power": "CAST(power AS REAL) DESC, name",
    "played": "played = '', CAST(played AS INTEGER), name",
}


def find(conn: sqlite3.Connection, query: CardQuery, limit: int = MAX_ITEMS) -> dict:
    """Matching cards. In the collection, one item per entry; otherwise, one per card."""
    if query.scope == "collection":
        where, args = _conditions(query, f"({unit_price('eur')})")
        for column, value in (("e.finish", query.finish), ("e.lang", query.language)):
            if value:
                where.append(f"{column} = ?")
                args.append(value)
        if query.location.strip():
            where.append("e.location LIKE ? ESCAPE '\\'")
            args.append(like(query.location.strip()))
        if query.unconfirmed:
            where.append("e.confirmed = 0")
        if query.deck == -1:
            where.append("e.deck_id IS NOT NULL")
        elif query.deck is not None:
            where.append("COALESCE(e.deck_id, 0) = ?")
            args.append(query.deck)
        source = ENTRY.replace("SELECT e.id,", "SELECT e.id, c.cmc, c.power, c.played, c.released_at,", 1)
        matches = f"{source} WHERE {' AND '.join(where)}"
        copies = "quantity"
    else:
        where, args = _conditions(query, "COALESCE(c.eur, c.eur_foil)")
        if query.missing:
            where.append("c.oracle_id NOT IN (SELECT o.oracle_id FROM collection e "
                         "JOIN cards o ON o.id = e.card_id)")
        if not any(t in ("Token", "Emblem") for group in query.types for t in group):
            where.append("c.layout NOT IN ('token', 'double_faced_token', 'emblem')")
        matches = f"""
            SELECT id AS card_id, oracle_id, name, name_es, set_code, set_name, collector_number,
                   released_at, rarity, type_line, mana_cost, cmc, colors, finishes, power, played, image,
                   COALESCE(eur, eur_foil) AS eur, COALESCE(usd, usd_foil) AS usd,
                   (SELECT COALESCE(SUM(e.quantity), 0) FROM collection e
                    JOIN cards o ON o.id = e.card_id WHERE o.oracle_id = m.oracle_id) AS owned
            FROM (SELECT c.*, ROW_NUMBER() OVER (
                      PARTITION BY c.oracle_id ORDER BY c.released_at > date('now'), c.promo,
                      c.eur IS NULL, c.released_at DESC, CAST(c.collector_number AS INTEGER)) AS n
                  FROM cards c WHERE {' AND '.join(where)}) m
            WHERE n = 1"""
        copies = "1"
    totals = conn.execute(
        f"SELECT COUNT(*) AS total, COUNT(DISTINCT oracle_id) AS different, COALESCE(SUM({copies}), 0) AS copies, "
        f"COALESCE(SUM({copies} * eur), 0) AS eur FROM ({matches})", args).fetchone()
    items = conn.execute(
        f"SELECT * FROM ({matches}) ORDER BY {SORTS[query.sort]} LIMIT {limit}", args).fetchall()
    places = conn.execute(
        f"SELECT deck AS name, SUM(quantity) AS cards FROM ({matches}) "
        "GROUP BY deck_id ORDER BY deck IS NULL, deck", args
    ).fetchall() if query.scope == "collection" else []
    return {"scope": query.scope, **dict(totals), "places": [dict(p) for p in places], "items": [dict(i) for i in items]}
