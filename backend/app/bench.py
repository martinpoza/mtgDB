"""The bench of a deck: cards that might go in it. They can be owned or not."""

import sqlite3

from . import collection


def add(conn: sqlite3.Connection, deck_id: int, oracle_id: str, card_id: str | None = None, copies: int = 0) -> None:
    """Copies are the ones that just left the deck. Without them it is only an idea."""
    conn.execute(
        "INSERT INTO bench (deck_id, oracle_id, card_id, quantity) VALUES (?, ?, ?, ?) "
        "ON CONFLICT (deck_id, oracle_id) DO UPDATE SET "
        "quantity = quantity + ?, card_id = COALESCE(excluded.card_id, card_id)",
        (deck_id, oracle_id, card_id, copies or 1, copies))


def listing(conn: sqlite3.Connection, deck_id: int) -> list[dict]:
    result = []
    for row in conn.execute("SELECT * FROM bench WHERE deck_id = ? ORDER BY id", (deck_id,)).fetchall():
        card = (conn.execute("SELECT * FROM cards WHERE id = ?", (row["card_id"],)).fetchone() if row["card_id"]
                else collection.default_printing(conn, row["oracle_id"]))
        if not card:
            continue
        places = conn.execute(
            "SELECT e.deck_id AS id, d.name, SUM(e.quantity) AS copies FROM collection e JOIN cards c ON c.id = e.card_id "
            "LEFT JOIN decks d ON d.id = e.deck_id WHERE c.oracle_id = ? GROUP BY e.deck_id ORDER BY d.name",
            (row["oracle_id"],)).fetchall()
        result.append({
            "id": row["id"], "oracle_id": row["oracle_id"], "quantity": row["quantity"],
            "name": card["name"], "type_line": card["type_line"], "image": card["image"],
            "eur": card["eur"], "usd": card["usd"],
            "singles": sum(p["copies"] for p in places if p["id"] is None),
            "here": sum(p["copies"] for p in places if p["id"] == deck_id),
            "in_decks": [dict(p) for p in places if p["id"] not in (None, deck_id)],
        })
    return result


def play(conn: sqlite3.Connection, deck_id: int, bench_id: int, source: int | None) -> int:
    """Put a card of the bench in its deck, from the singles or from another deck. Returns the copies moved."""
    wanted = conn.execute("SELECT * FROM bench WHERE id = ? AND deck_id = ?", (bench_id, deck_id)).fetchone()
    if not wanted or source == deck_id:
        return 0
    entries = conn.execute(
        "SELECT e.id FROM collection e JOIN cards c ON c.id = e.card_id WHERE c.oracle_id = ? AND e.deck_id IS ? "
        "ORDER BY e.card_id IS NOT ?, e.id", (wanted["oracle_id"], source, wanted["card_id"])).fetchall()
    missing = wanted["quantity"]
    for (entry_id,) in entries:
        if missing:
            entry = collection.get(conn, entry_id)
            copies = min(missing, entry["quantity"])
            collection.move(conn, entry, deck_id, copies)  # This also takes it off the bench.
            missing -= copies
    return wanted["quantity"] - missing
