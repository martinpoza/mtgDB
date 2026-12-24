"""How prices change over time, and what the user paid."""

import sqlite3

COLUMNS = ("eur", "eur_foil", "eur_etched", "usd", "usd_foil", "usd_etched")


def by_finish(alias: str, currency: str) -> str:
    return (f"CASE e.finish WHEN 'foil' THEN {alias}.{currency}_foil "
            f"WHEN 'etched' THEN {alias}.{currency}_etched ELSE {alias}.{currency} END")


def record(conn: sqlite3.Connection) -> None:
    """Write down today's price of owned and wanted cards, if it changed."""
    names = ", ".join(COLUMNS)
    same = " AND ".join(f"h.{c} IS c.{c}" for c in COLUMNS)
    conn.execute(
        f"INSERT OR REPLACE INTO price_history (card_id, day, {names}) "
        f"SELECT c.id, date('now'), {', '.join('c.' + c for c in COLUMNS)} FROM cards c "
        "LEFT JOIN price_history h ON h.card_id = c.id "
        "AND h.day = (SELECT MAX(day) FROM price_history WHERE card_id = c.id) "
        "WHERE c.id IN (SELECT card_id FROM collection UNION SELECT card_id FROM wishlist WHERE card_id IS NOT NULL) "
        f"AND (h.card_id IS NULL OR NOT ({same}))")


def history(conn: sqlite3.Connection, card_id: str) -> list[dict]:
    """The price each day it changed, and today."""
    names = ", ".join(COLUMNS)
    rows = [dict(r) for r in conn.execute(
        f"SELECT day, {names} FROM price_history WHERE card_id = ? ORDER BY day", (card_id,))]
    today = conn.execute(f"SELECT date('now') AS day, {names} FROM cards WHERE id = ?", (card_id,)).fetchone()
    if today and (not rows or rows[-1]["day"] != today["day"]):
        rows.append(dict(today))
    return rows


def movers(conn: sqlite3.Connection, days: int) -> dict:
    """Owned cards whose price moved most, and the result of what was paid."""
    rows = conn.execute(
        "SELECT MIN(e.id) AS id, c.id AS card_id, c.name, c.set_code, c.collector_number, c.image, e.finish, "
        f"SUM(e.quantity) AS quantity, {by_finish('c', 'eur')} AS eur, {by_finish('c', 'usd')} AS usd, "
        f"{by_finish('h', 'eur')} AS old_eur, {by_finish('h', 'usd')} AS old_usd, h.day AS since "
        "FROM collection e JOIN cards c ON c.id = e.card_id JOIN price_history h ON h.card_id = c.id "
        # The price on that day, or the first one known if the card came later.
        "AND h.day = COALESCE((SELECT MAX(day) FROM price_history WHERE card_id = c.id AND day <= date('now', ?)), "
        "(SELECT MIN(day) FROM price_history WHERE card_id = c.id)) GROUP BY c.id, e.finish",
        (f"-{days} days",)).fetchall()
    result: dict = {}
    for currency in ("eur", "usd"):
        moved = [
            {**{k: r[k] for k in ("id", "card_id", "name", "set_code", "collector_number", "image", "finish",
                                  "quantity", "since")},
             "price": r[currency], "before": r[f"old_{currency}"], "change": r[currency] - r[f"old_{currency}"]}
            for r in rows if r[currency] is not None and r[f"old_{currency}"] is not None]
        moved = [m for m in moved if abs(m["change"]) >= 0.01]
        moved.sort(key=lambda m: m["change"] * m["quantity"])
        result[currency] = {
            "change": sum(m["change"] * m["quantity"] for m in moved),
            "falls": [m for m in moved if m["change"] < 0][:10],
            "rises": [m for m in reversed(moved) if m["change"] > 0][:10],
        }
    paid = conn.execute(
        "SELECT COALESCE(SUM(e.paid_copies), 0) AS copies, COALESCE(SUM(e.paid), 0) AS paid, "
        f"COALESCE(SUM(e.paid_copies * {by_finish('c', 'eur')}), 0) AS worth "
        "FROM collection e JOIN cards c ON c.id = e.card_id WHERE e.paid_copies > 0").fetchone()
    first = conn.execute("SELECT MIN(day) FROM price_history").fetchone()[0]
    return {**result, "paid": dict(paid), "tracked_since": first}
