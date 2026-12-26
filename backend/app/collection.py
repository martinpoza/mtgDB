"""Queries over the cards the user owns."""

import sqlite3

from .db import COLLECTION_KEY
from .text import normalize

# Price of one copy, following the finish that is owned.
def unit_price(currency: str) -> str:
    return (
        f"CASE e.finish WHEN 'foil' THEN c.{currency}_foil "
        f"WHEN 'etched' THEN c.{currency}_etched ELSE c.{currency} END"
    )


FRONT = "substr(c.type_line, 1, instr(c.type_line || ' // ', ' // ') - 1)"
CAN_LEAD = (f"(({FRONT} LIKE '%Legendary%' AND ({FRONT} LIKE '%Creature%' OR {FRONT} LIKE '%Vehicle%' "
            f"OR {FRONT} LIKE '%Spacecraft%')) OR {FRONT} LIKE '%Background%' "
            "OR c.oracle_text LIKE '%can be your commander%')")

ENTRY = f"""
SELECT e.id, e.card_id, e.quantity, e.finish, e.condition, e.lang, e.location,
       e.confirmed, e.notes, e.added_at, e.paid, e.paid_copies,
       c.oracle_id, c.name, c.name_es, c.set_code, c.set_name, c.collector_number,
       c.rarity, c.type_line, c.mana_cost, c.colors, c.finishes, c.scryfall_uri, c.artist,
       CASE WHEN e.lang = 'es' THEN COALESCE(c.image_es, c.image) ELSE c.image END AS image,
       {unit_price('eur')} AS eur, {unit_price('usd')} AS usd,
       e.deck_id, d.name AS deck,
       COALESCE(instr(d.commander, c.oracle_id) > 0, 0) AS commander, {CAN_LEAD} AS can_lead,
       CASE WHEN e.deck_id IS NULL THEN (SELECT group_concat(o.name, ', ') FROM bench b JOIN decks o ON o.id = b.deck_id
            WHERE b.oracle_id = c.oracle_id) END AS benched
FROM collection e JOIN cards c ON c.id = e.card_id LEFT JOIN decks d ON d.id = e.deck_id
"""

# NULLS LAST and not "eur IS NULL": inside an expression, eur would be the non-foil price.
SORTS = {
    "added": "e.id DESC",
    "name": "c.name COLLATE NOCASE, e.id",
    "price": "eur DESC NULLS LAST, e.id",
    "price_usd": "usd DESC NULLS LAST, e.id",
    "set": "c.released_at DESC, c.set_code, CAST(c.collector_number AS INTEGER), e.id",
    "quantity": "e.quantity DESC, c.name COLLATE NOCASE, e.id",
}

IDENTITY = ("card_id", "finish", "condition", "lang", "location", "confirmed", "deck_id")


def like(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def conditions(q="", color="", rarity="", set_code="", location=None, unconfirmed=False,
               deck=None) -> tuple[str, list]:
    """The WHERE of a list of entries, and its values."""
    where, args = ["1=1"], []
    if q.strip():
        where.append(
            "(c.oracle_id IN (SELECT oracle_id FROM names WHERE norm LIKE ? ESCAPE '\\')"
            " OR c.type_line LIKE ? ESCAPE '\\' OR e.notes LIKE ? ESCAPE '\\'"
            # Inside a deck, its own name would match every card.
            + (" OR d.name LIKE ? ESCAPE '\\')" if deck is None else ")")
        )
        # Punctuation alone normalizes to '', which must not match every name.
        args += [like(normalize(q) or q), *[like(q.strip())] * (3 if deck is None else 2)]
    if color == "C":
        where.append("c.colors = ''")
    elif color == "M":
        where.append("length(c.colors) > 1")
    elif color:
        where.append("instr(c.colors, ?) > 0")
        args.append(color)
    if rarity:
        where.append("c.rarity = ?")
        args.append(rarity)
    if set_code:
        where.append("c.set_code = ?")
        args.append(set_code)
    if location is not None:
        where.append("e.location = ?")
        args.append(location)
    if unconfirmed:
        where.append("e.confirmed = 0")
    if deck is not None:  # 0: not in a deck
        where.append("COALESCE(e.deck_id, 0) = ?")
        args.append(deck)
    return " WHERE " + " AND ".join(where), args


def search(conn, filters: dict, sort="added", limit=60, offset=0) -> dict:
    condition, args = conditions(**filters)
    totals = conn.execute(
        f"SELECT COUNT(*) AS entries, COALESCE(SUM(e.quantity), 0) AS cards, "
        f"COALESCE(SUM(e.quantity * {unit_price('eur')}), 0) AS eur, "
        f"COALESCE(SUM(e.quantity * {unit_price('usd')}), 0) AS usd "
        f"FROM collection e JOIN cards c ON c.id = e.card_id "
        f"LEFT JOIN decks d ON d.id = e.deck_id {condition}", args
    ).fetchone()
    places = conn.execute(
        "SELECT d.name, SUM(e.quantity) AS cards FROM collection e JOIN cards c ON c.id = e.card_id "
        f"LEFT JOIN decks d ON d.id = e.deck_id {condition} "
        "GROUP BY d.id ORDER BY d.id IS NULL, d.name", args
    ).fetchall()
    # A deck starts with its commander, and then the partner.
    first = "commander DESC, instr(d.commander, c.oracle_id), " if filters.get("deck") else ""
    items = conn.execute(
        f"{ENTRY} {condition} ORDER BY {first}{SORTS[sort]} LIMIT ? OFFSET ?", [*args, limit, offset]
    ).fetchall()
    featured = None
    if offset == 0:  # The most valuable match illustrates the page.
        featured = conn.execute(
            f"{ENTRY} {condition} ORDER BY e.confirmed DESC, eur DESC NULLS LAST LIMIT 1", args
        ).fetchone()
    return {
        **dict(totals),
        "items": [dict(i) for i in items],
        "featured": dict(featured) if featured else None,
        "places": [dict(p) for p in places],  # name None: not in a deck
    }


def get(conn: sqlite3.Connection, entry_id: int) -> dict | None:
    row = conn.execute(f"{ENTRY} WHERE e.id = ?", (entry_id,)).fetchone()
    return dict(row) if row else None


def default_printing(conn: sqlite3.Connection, oracle_id: str, lang: str = "en",
                     finish: str | None = None) -> sqlite3.Row | None:
    """Best guess when only the name is known: newest printing from an ordinary set.

    Special products (Secret Lair, promos, memorabilia) are used only if nothing else exists.
    A requested finish comes first, since the copy must exist in it.
    """
    finish = finish or "nonfoil"
    price = {"nonfoil": "eur", "foil": "eur_foil", "etched": "eur_etched"}[finish]
    return conn.execute(
        "SELECT * FROM cards WHERE oracle_id = :oracle_id "
        "ORDER BY instr(',' || finishes || ',', ',' || :finish || ',') = 0, released_at > date('now'), "
        "set_type NOT IN ('expansion', 'core', 'commander', 'masters', 'draft_innovation', 'starter'), "
        "(:lang = 'es' AND name_es IS NULL), promo, "
        f"{price} IS NULL, "
        "released_at DESC, collector_number NOT GLOB '[0-9]*', CAST(collector_number AS INTEGER), id LIMIT 1",
        {"oracle_id": oracle_id, "lang": lang, "finish": finish},
    ).fetchone()


def add(conn: sqlite3.Connection, entry: dict) -> dict:
    """Add copies. Identical copies are merged into one entry."""
    columns = (*IDENTITY, "quantity", "notes", "paid", "paid_copies")
    entry = {"paid": 0, "paid_copies": 0} | entry
    row = conn.execute(
        f"INSERT INTO collection ({', '.join(columns)}) "
        f"VALUES ({', '.join(':' + c for c in columns)}) "
        f"ON CONFLICT ({COLLECTION_KEY}) DO UPDATE SET "
        "quantity = quantity + excluded.quantity, "
        "paid = paid + excluded.paid, paid_copies = paid_copies + excluded.paid_copies, "
        "notes = CASE WHEN notes = '' OR notes = excluded.notes THEN excluded.notes "
        "WHEN excluded.notes = '' THEN notes ELSE notes || char(10) || excluded.notes END "
        "RETURNING id", entry
    ).fetchone()
    _leave_bench(conn, entry)
    return get(conn, row["id"])


def update(conn: sqlite3.Connection, current: dict, changes: dict) -> dict:
    entry = {k: current[k] for k in (*IDENTITY, "quantity", "notes", "paid", "paid_copies")} | changes
    if entry["paid_copies"] > entry["quantity"]:  # Some copies are gone, and what they cost with them.
        entry["paid"] *= entry["quantity"] / entry["paid_copies"]
        entry["paid_copies"] = entry["quantity"]
    twin = conn.execute(
        "SELECT id FROM collection WHERE id != :id AND "
        + " AND ".join(f"{c} IS :{c}" for c in IDENTITY), entry | {"id": current["id"]}
    ).fetchone()
    if twin:  # The edit made it identical to another entry: merge the two.
        conn.execute("DELETE FROM collection WHERE id = ?", (current["id"],))
        return add(conn, entry)
    conn.execute(
        "UPDATE collection SET " + ", ".join(f"{c} = :{c}" for c in entry) + " WHERE id = :id",
        entry | {"id": current["id"]},
    )
    if entry["deck_id"] != current["deck_id"]:
        _leave_bench(conn, entry)
    return get(conn, current["id"])


def _leave_bench(conn: sqlite3.Connection, entry: dict) -> None:
    """A card that enters a deck is no longer an option for it."""
    if entry["deck_id"]:
        conn.execute("DELETE FROM bench WHERE deck_id = ? AND oracle_id = (SELECT oracle_id FROM cards WHERE id = ?)",
                     (entry["deck_id"], entry["card_id"]))


def move(conn: sqlite3.Connection, entry: dict, deck_id: int | None, copies: int, **changes) -> dict:
    """Put some copies of an entry in a deck, or take them out. The others stay."""
    if copies >= entry["quantity"]:
        return update(conn, entry, {"deck_id": deck_id} | changes)
    paid_copies = min(copies, entry["paid_copies"])
    paid = entry["paid"] * paid_copies / entry["paid_copies"] if paid_copies else 0
    conn.execute(
        "UPDATE collection SET quantity = quantity - ?, paid = paid - ?, paid_copies = paid_copies - ? WHERE id = ?",
        (copies, paid, paid_copies, entry["id"]))
    columns = {k: entry[k] for k in (*IDENTITY, "notes")} | {"paid": paid, "paid_copies": paid_copies}
    return add(conn, columns | {"deck_id": deck_id, "quantity": copies} | changes)


def editions(conn: sqlite3.Connection, filters: dict) -> list[dict]:
    """Sets that have some of the listed cards, the ones with most of them first."""
    condition, args = conditions(**filters)
    rows = conn.execute(
        "WITH listed AS (SELECT e.id, e.quantity, c.oracle_id FROM collection e "
        f"JOIN cards c ON c.id = e.card_id LEFT JOIN decks d ON d.id = e.deck_id {condition}), "
        "found AS (SELECT DISTINCT l.id, l.quantity, p.set_code, p.set_name, "
        "MIN(p.released_at) OVER (PARTITION BY p.set_code) AS released_at "
        "FROM listed l JOIN cards p ON p.oracle_id = l.oracle_id) "
        "SELECT set_code AS code, set_name AS name, released_at, SUM(quantity) AS cards "
        "FROM found GROUP BY set_code ORDER BY cards DESC, released_at DESC, name", args)
    return [dict(r) for r in rows]


def in_edition(conn: sqlite3.Connection, filters: dict, set_code: str) -> dict:
    """The listed cards with the versions of them in a set, the best guess first."""
    condition, args = conditions(**filters)
    found, missing = [], []
    for row in conn.execute(f"{ENTRY} {condition} ORDER BY c.name COLLATE NOCASE, e.id", args).fetchall():
        versions = conn.execute(
            "SELECT id, name, name_es, set_code, set_name, collector_number, released_at, finishes, image, "
            "image_es, eur, eur_foil, eur_etched, usd, usd_foil, usd_etched FROM cards "
            "WHERE oracle_id = ? AND set_code = ? "
            # Its present version stays. If not, the ordinary one: the lowest number.
            "ORDER BY id != ?, instr(',' || finishes || ',', ',' || ? || ',') = 0, promo, "
            "collector_number NOT GLOB '[0-9]*', CAST(collector_number AS INTEGER), collector_number",
            (row["oracle_id"], set_code, row["card_id"], row["finish"])).fetchall()
        if versions:
            found.append({"entry": dict(row), "versions": [dict(v) for v in versions]})
        else:
            missing.append(dict(row))
    return {"found": found, "missing": missing}


def deck_id(conn: sqlite3.Connection, name: str) -> int | None:
    """The deck with that name, created if it is new. No name means no deck."""
    if not name.strip():
        return None
    conn.execute("INSERT OR IGNORE INTO decks (name) VALUES (?)", (name.strip(),))
    return conn.execute("SELECT id FROM decks WHERE name = ?", (name.strip(),)).fetchone()["id"]


def summary(conn: sqlite3.Connection, condition: str = "", args: tuple = (), commander: str = "") -> dict:
    """Totals of part of the collection, and three cards to illustrate it: the commander and the most valuable."""
    # CROSS JOIN starts from the cards owned, and not from every card that exists.
    source = f"FROM collection e CROSS JOIN cards c ON c.id = e.card_id {condition}"
    totals = conn.execute(
        "SELECT COALESCE(SUM(e.quantity), 0) AS cards, "
        f"COALESCE(SUM(e.quantity * {unit_price('eur')}), 0) AS eur, "
        f"COALESCE(SUM(e.quantity * {unit_price('usd')}), 0) AS usd, "
        "COALESCE(SUM(e.quantity * (e.confirmed = 0)), 0) AS unconfirmed, "
        + ", ".join(f"COALESCE(SUM(e.quantity * (instr(c.colors, '{c}') > 0)), 0) AS {c}" for c in "WUBRG")
        + ", COALESCE(SUM(e.quantity * (c.colors = '')), 0) AS C, "
        f"COALESCE(SUM(e.quantity * (length(c.colors) > 1)), 0) AS M {source}", args).fetchone()
    covers = conn.execute(
        f"SELECT c.image, c.name, c.artist, MAX({unit_price('eur')}) AS price {source} "
        "GROUP BY c.oracle_id HAVING c.image IS NOT NULL "
        "ORDER BY instr(?, c.oracle_id) > 0 DESC, price DESC NULLS LAST LIMIT 3", (*args, commander)).fetchall()
    result = dict(totals)
    return {
        "colors": {c: result.pop(c) for c in "WUBRGCM"},
        **result,
        "covers": [row["image"] for row in covers],
        "face": {k: covers[0][k] for k in ("image", "name", "artist")} if covers else None,
    }


def commanders(conn: sqlite3.Connection, deck: sqlite3.Row) -> list[str]:
    """Those chosen that are still in the deck."""
    return [id for id in deck["commander"].split(",") if id and conn.execute(
        "SELECT 1 FROM collection e JOIN cards c ON c.id = e.card_id WHERE e.deck_id = ? AND c.oracle_id = ?",
        (deck["id"], id)).fetchone()]


def decks(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute("SELECT id, name, commander FROM decks ORDER BY name COLLATE NOCASE").fetchall()
    return [{"id": d["id"], "name": d["name"], "commanders": commanders(conn, d),
             **summary(conn, "WHERE e.deck_id = ?", (d["id"],), d["commander"])} for d in rows]


def cards_of(conn: sqlite3.Connection, deck: int | None = None) -> list[dict]:
    """Every entry of a deck, or of the collection: the commanders first and then the most valuable."""
    source = ENTRY.replace("SELECT e.id,", "SELECT e.id, c.cmc,", 1)
    return [dict(r) for r in conn.execute(
        f"{source} WHERE ? IS NULL OR e.deck_id = ? ORDER BY commander DESC, eur DESC NULLS LAST, e.id", (deck, deck))]


def delete_deck(conn: sqlite3.Connection, id: int) -> bool:
    """Only the deck goes away. Its cards stay in the collection."""
    for row in conn.execute("SELECT id FROM collection WHERE deck_id = ?", (id,)).fetchall():
        update(conn, get(conn, row["id"]), {"deck_id": None})
    return conn.execute("DELETE FROM decks WHERE id = ?", (id,)).rowcount > 0


def stats(conn: sqlite3.Connection) -> dict:
    sets = conn.execute(
        "SELECT c.set_code AS code, MAX(c.set_name) AS name, SUM(e.quantity) AS cards "
        "FROM collection e CROSS JOIN cards c ON c.id = e.card_id GROUP BY c.set_code ORDER BY name"
    ).fetchall()
    locations = conn.execute(
        "SELECT DISTINCT location FROM collection WHERE location != '' ORDER BY location"
    ).fetchall()
    unique = conn.execute(
        "SELECT COUNT(DISTINCT c.oracle_id) FROM collection e CROSS JOIN cards c ON c.id = e.card_id").fetchone()[0]
    return {
        **summary(conn),
        "unique_cards": unique,
        "sets": [dict(s) for s in sets],
        "locations": [r["location"] for r in locations],
        "decks": decks(conn),
        "singles": summary(conn, "WHERE e.deck_id IS NULL"),
    }


def record_value(conn: sqlite3.Connection) -> None:
    """Keep one snapshot of the collection value per day."""
    s = stats(conn)
    if s["cards"]:
        conn.execute(
            "INSERT OR REPLACE INTO value_history VALUES (date('now'), ?, ?)", (s["eur"], s["usd"])
        )
