"""Cards to get and cards to give: wishlist, spare copies, trades and sets to finish."""

import re
import sqlite3

from . import collection
from .prices import by_finish

# Gold-bordered, oversized and art cards are not the card one needs to play.
PLAYABLE = ("c.set_type != 'memorabilia' AND c.layout NOT IN "
            "('token', 'double_faced_token', 'emblem', 'art_series', 'scheme', 'planar', 'vanguard')")


def cheapest(conn: sqlite3.Connection, oracle_id: str, finish: str | None = None) -> dict:
    """Lowest price among all editions. Any finish, unless one is given."""
    def lowest(currency: str) -> str:
        columns = [f"{currency}{s}" for s in ("", "_foil", "_etched")]
        if finish:
            columns = [currency if finish == "nonfoil" else f"{currency}_{finish}"]
        return "MIN(MIN(" + ", ".join(f"COALESCE(c.{c}, 1e9)" for c in columns) + ", 1e9))"

    row = conn.execute(
        f"SELECT {lowest('eur')} AS eur, {lowest('usd')} AS usd FROM cards c WHERE c.oracle_id = ? AND {PLAYABLE}",
        (oracle_id,)).fetchone()
    return {k: None if row[k] is None or row[k] >= 1e9 else row[k] for k in ("eur", "usd")}


# Wishlist

def wishes(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT e.id, e.oracle_id, e.card_id, e.finish, e.quantity, e.target, "
        "c.name, c.type_line, c.image, c.set_name, c.set_code, c.collector_number, "
        f"{by_finish('c', 'eur')} AS eur, {by_finish('c', 'usd')} AS usd, "
        "(SELECT COALESCE(SUM(o.quantity), 0) FROM collection o JOIN cards k ON k.id = o.card_id "
        " WHERE k.oracle_id = e.oracle_id) AS owned "
        "FROM wishlist e LEFT JOIN cards c ON c.id = e.card_id ORDER BY e.id DESC").fetchall()
    result = []
    for row in rows:
        wish = dict(row)
        if not wish["card_id"]:  # Any edition: show an ordinary one, with the lowest price.
            card = collection.default_printing(conn, wish["oracle_id"], "en", wish["finish"])
            if not card:
                continue
            wish |= {k: card[k] for k in ("name", "type_line", "image", "set_name", "set_code", "collector_number")}
            wish |= cheapest(conn, wish["oracle_id"], wish["finish"])
        wish["reached"] = bool(wish["target"] is not None and wish["eur"] is not None and wish["eur"] <= wish["target"])
        result.append(wish)
    result.sort(key=lambda w: not w["reached"])
    return result


def wish(conn: sqlite3.Connection, oracle_id: str, card_id: str | None, finish: str, quantity: int,
         target: float | None) -> None:
    same = conn.execute(
        "SELECT id FROM wishlist WHERE oracle_id = ? AND card_id IS ? AND finish = ?",
        (oracle_id, card_id, finish)).fetchone()
    if same:
        conn.execute("UPDATE wishlist SET quantity = quantity + ?, target = COALESCE(?, target) WHERE id = ?",
                     (quantity, target, same["id"]))
    else:
        conn.execute("INSERT INTO wishlist (oracle_id, card_id, finish, quantity, target) VALUES (?, ?, ?, ?, ?)",
                     (oracle_id, card_id, finish, quantity, target))


# Trades

def spares(conn: sqlite3.Connection, keep: int) -> list[dict]:
    """Singles beyond the copies to keep. The ones in decks count as kept."""
    owned = dict(conn.execute(
        "SELECT c.oracle_id, SUM(e.quantity) FROM collection e JOIN cards c ON c.id = e.card_id GROUP BY c.oracle_id"))
    result = []
    left: dict[str, int] = {}
    # The cheapest copies are kept, so that the best ones are left to trade.
    for row in conn.execute(
            f"{collection.ENTRY} WHERE e.deck_id IS NULL AND c.type_line NOT LIKE 'Basic%' "
            "ORDER BY eur DESC NULLS LAST, e.id"):
        entry = dict(row)
        extra = left.setdefault(entry["oracle_id"], owned[entry["oracle_id"]] - keep)
        entry["spare"] = max(min(extra, entry["quantity"]), 0)
        left[entry["oracle_id"]] -= entry["spare"]
        if entry["spare"]:
            result.append(entry)
    return result


# Sets

def _counted(every_version: bool) -> str:
    return "c.collector_number" if every_version else "c.oracle_id"


def sets(conn: sqlite3.Connection, every_version: bool) -> list[dict]:
    """How much of each set is owned. Editions that are only a guess do not count."""
    what = _counted(every_version)
    rows = conn.execute(
        f"WITH mine AS (SELECT DISTINCT c.set_code, {what} AS card FROM collection e JOIN cards c ON c.id = e.card_id "
        f"WHERE e.confirmed AND {PLAYABLE}), "
        f"versions AS (SELECT c.set_code, c.set_name, c.released_at, {what} AS card, "
        "MIN(COALESCE(c.eur, 1e9), COALESCE(c.eur_foil, 1e9), COALESCE(c.eur_etched, 1e9)) AS eur, "
        "MIN(COALESCE(c.usd, 1e9), COALESCE(c.usd_foil, 1e9), COALESCE(c.usd_etched, 1e9)) AS usd "
        f"FROM cards c WHERE c.set_code IN (SELECT set_code FROM mine) AND {PLAYABLE}), "
        "whole AS (SELECT set_code, MAX(set_name) AS name, MIN(released_at) AS released_at, card, "
        "MIN(eur) AS eur, MIN(usd) AS usd FROM versions GROUP BY set_code, card) "
        "SELECT w.set_code AS code, MAX(w.name) AS name, MIN(w.released_at) AS released_at, COUNT(*) AS total, "
        "COUNT(m.card) AS owned, "
        "COALESCE(SUM(CASE WHEN m.card IS NULL AND w.eur < 1e9 THEN w.eur END), 0) AS eur, "
        "COALESCE(SUM(CASE WHEN m.card IS NULL AND w.usd < 1e9 THEN w.usd END), 0) AS usd, "
        "COALESCE(SUM(m.card IS NULL AND w.eur >= 1e9), 0) AS unpriced_eur, "
        "COALESCE(SUM(m.card IS NULL AND w.usd >= 1e9), 0) AS unpriced_usd "
        "FROM whole w LEFT JOIN mine m ON m.set_code = w.set_code AND m.card = w.card "
        "GROUP BY w.set_code ORDER BY 1.0 * COUNT(m.card) / COUNT(*) DESC, name")
    return [dict(r) for r in rows]


def missing(conn: sqlite3.Connection, code: str, every_version: bool) -> list[dict]:
    """One card for each gap in a set, in its cheapest version there."""
    what = _counted(every_version)
    rows = conn.execute(
        f"SELECT c.id AS card_id, c.oracle_id, c.name, c.set_code, c.set_name, c.collector_number, c.rarity, "
        f"c.type_line, c.finishes, c.image, {what} AS card, c.eur, c.eur_foil, c.eur_etched, "
        "c.usd, c.usd_foil, c.usd_etched "
        f"FROM cards c WHERE c.set_code = ? AND {PLAYABLE} AND {what} NOT IN "
        f"(SELECT {what} FROM collection e JOIN cards c ON c.id = e.card_id WHERE e.confirmed AND c.set_code = ?)",
        (code, code)).fetchall()
    best: dict[str, dict] = {}
    for row in rows:
        card = dict(row)
        for currency in ("eur", "usd"):
            prices = [card.pop(f"{currency}{s}") for s in ("", "_foil", "_etched")]
            card[currency] = min((p for p in prices if p is not None), default=None)
        key = card.pop("card")
        known = best.get(key)
        if not known or (card["eur"] is not None and (known["eur"] is None or card["eur"] < known["eur"])):
            best[key] = card
    def number(card: dict) -> tuple:
        digits = re.match(r"\d+", card["collector_number"])
        return not digits, int(digits[0]) if digits else 0, card["collector_number"]

    return sorted(best.values(), key=number)
