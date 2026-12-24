"""SQLite storage. Everything lives in one file, outside the repository."""

import os
import sqlite3
from pathlib import Path

DATA_DIR = Path(os.environ.get("MTGDB_DATA_DIR") or Path.home() / ".mtgdb")

SCHEMA = """
-- One row per printing (set + collector number). Spanish data is attached to
-- the same row, because prices are only published for the printing as a whole.
CREATE TABLE IF NOT EXISTS cards (
    id               TEXT PRIMARY KEY,   -- Scryfall id
    oracle_id        TEXT NOT NULL,      -- same for every printing of a card
    name             TEXT NOT NULL,
    name_es          TEXT,
    set_code         TEXT NOT NULL,
    set_name         TEXT NOT NULL,
    set_type         TEXT NOT NULL,      -- 'expansion', 'core', 'box'...
    collector_number TEXT NOT NULL,
    released_at      TEXT NOT NULL,
    rarity           TEXT NOT NULL,
    layout           TEXT NOT NULL,
    promo            INTEGER NOT NULL,
    type_line        TEXT NOT NULL,
    mana_cost        TEXT NOT NULL,
    cmc              REAL NOT NULL,
    colors           TEXT NOT NULL,      -- e.g. 'UR'; '' is colorless
    finishes         TEXT NOT NULL,      -- e.g. 'nonfoil,foil'
    image            TEXT,
    image_es         TEXT,
    scryfall_uri     TEXT NOT NULL,
    eur REAL, eur_foil REAL, eur_etched REAL,
    usd REAL, usd_foil REAL, usd_etched REAL,
    oracle_text TEXT NOT NULL DEFAULT '',   -- English rules text of every face
    keywords    TEXT NOT NULL DEFAULT '',   -- e.g. ',Flying,Vigilance,'
    formats     TEXT NOT NULL DEFAULT '',   -- where it is legal: ',modern,commander,'
    power       TEXT NOT NULL DEFAULT '',   -- text, because it can be '*'
    toughness   TEXT NOT NULL DEFAULT '',
    artist      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS cards_oracle ON cards(oracle_id);
CREATE INDEX IF NOT EXISTS cards_set ON cards(set_code, collector_number);

-- Every searchable name of a card: English, Spanish and individual faces.
CREATE TABLE IF NOT EXISTS names (
    norm      TEXT NOT NULL,
    oracle_id TEXT NOT NULL,
    display   TEXT NOT NULL,
    lang      TEXT NOT NULL,
    PRIMARY KEY (norm, oracle_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS collection (
    id        INTEGER PRIMARY KEY,
    card_id   TEXT NOT NULL REFERENCES cards(id),
    quantity  INTEGER NOT NULL CHECK (quantity > 0),
    finish    TEXT NOT NULL,
    condition TEXT NOT NULL,
    lang      TEXT NOT NULL,
    location  TEXT NOT NULL DEFAULT '',
    confirmed INTEGER NOT NULL,          -- 0: the edition is still a guess
    notes     TEXT NOT NULL DEFAULT '',
    added_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (card_id, finish, condition, lang, location, confirmed)
);

CREATE TABLE IF NOT EXISTS value_history (
    day TEXT PRIMARY KEY,
    eur REAL NOT NULL,
    usd REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


# Columns added after the first release, for databases created before them.
NEW_CARD_COLUMNS = ("oracle_text", "keywords", "formats", "power", "toughness", "artist")


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DATA_DIR / "mtgdb.db", timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init() -> None:
    conn = connect()
    conn.executescript(SCHEMA)
    existing = {row["name"] for row in conn.execute("PRAGMA table_info(cards)")}
    missing = [c for c in NEW_CARD_COLUMNS if c not in existing]
    if missing:
        with conn:
            for column in missing:
                conn.execute(f"ALTER TABLE cards ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
            # Forces a refresh on start, which fills the new columns.
            conn.execute("DELETE FROM meta WHERE key = 'prices_updated_at'")
    conn.close()


def get_conn():
    """FastAPI dependency: one connection per request, committed on success."""
    conn = connect()
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def get_meta(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute("INSERT OR REPLACE INTO meta VALUES (?, ?)", (key, value))
