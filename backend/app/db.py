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
    artist      TEXT NOT NULL DEFAULT '',
    color_identity TEXT NOT NULL DEFAULT '', -- 'C' is colorless; '' is not known yet
    played      TEXT NOT NULL DEFAULT ''    -- place among the most played in Commander: '1' is first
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

CREATE TABLE IF NOT EXISTS decks (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    commander  TEXT NOT NULL DEFAULT ''     -- oracle ids, separated by commas
);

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
    paid      REAL NOT NULL DEFAULT 0,       -- euros, for paid_copies together
    paid_copies INTEGER NOT NULL DEFAULT 0,  -- copies whose price is known
    deck_id   INTEGER REFERENCES decks(id)  -- NULL: not in a deck
);

-- Cards that might go in a deck but are not in it. Only an idea: the copies owned stay where they are.
CREATE TABLE IF NOT EXISTS bench (
    id        INTEGER PRIMARY KEY,
    deck_id   INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
    oracle_id TEXT NOT NULL,
    card_id   TEXT REFERENCES cards(id),    -- NULL: any edition
    quantity  INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    added_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (deck_id, oracle_id)
);
CREATE INDEX IF NOT EXISTS bench_card ON bench(oracle_id);

-- Decks to play against that are not in the collection, from a pasted list.
CREATE TABLE IF NOT EXISTS rivals (
    id        INTEGER PRIMARY KEY,
    name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    commander TEXT NOT NULL,                -- oracle ids, separated by commas
    cards     TEXT NOT NULL                 -- JSON: [[copies, card id], ...]
);

-- Prices of owned and wanted cards. A row is only added when something changes.
CREATE TABLE IF NOT EXISTS price_history (
    card_id TEXT NOT NULL REFERENCES cards(id),
    day     TEXT NOT NULL,
    eur REAL, eur_foil REAL, eur_etched REAL,
    usd REAL, usd_foil REAL, usd_etched REAL,
    PRIMARY KEY (card_id, day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS wishlist (
    id        INTEGER PRIMARY KEY,
    oracle_id TEXT NOT NULL,
    card_id   TEXT REFERENCES cards(id),    -- NULL: any edition
    finish    TEXT NOT NULL,
    quantity  INTEGER NOT NULL CHECK (quantity > 0),
    target    REAL,                          -- euros
    added_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Devices that entered the password. Only a hash of their key is kept.
CREATE TABLE IF NOT EXISTS sessions (
    key_hash   TEXT PRIMARY KEY,
    device     TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS value_history (
    day TEXT PRIMARY KEY,
    eur REAL NOT NULL,
    usd REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

# Copies that share all of this are one entry. An expression, because NULLs never clash.
COLLECTION_KEY = "card_id, finish, condition, lang, location, confirmed, COALESCE(deck_id, 0)"

# Columns added after the first release, for databases created before them.
NEW_CARD_COLUMNS = ("oracle_text", "keywords", "formats", "power", "toughness", "artist", "color_identity", "played")
NEW_COLUMNS = {
    "decks": {"commander": "TEXT NOT NULL DEFAULT ''"},
    "collection": {"paid": "REAL NOT NULL DEFAULT 0", "paid_copies": "INTEGER NOT NULL DEFAULT 0"},
}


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
    _add_decks(conn)
    with conn:
        for table, columns in NEW_COLUMNS.items():
            present = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
            for column, kind in columns.items():
                if column not in present:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
    existing = {row["name"] for row in conn.execute("PRAGMA table_info(cards)")}
    missing = [c for c in NEW_CARD_COLUMNS if c not in existing]
    if missing:
        with conn:
            for column in missing:
                conn.execute(f"ALTER TABLE cards ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
            # Forces a refresh on start, which fills the new columns.
            conn.execute("DELETE FROM meta WHERE key = 'prices_updated_at'")
    conn.close()


def _add_decks(conn: sqlite3.Connection) -> None:
    """Collections from before decks have a rule in the table itself that ignores them.

    SQLite cannot drop such a rule, so the rows move to a new table. All or nothing.
    """
    columns = [row["name"] for row in conn.execute("PRAGMA table_info(collection)")]
    if "deck_id" not in columns:
        create = SCHEMA[SCHEMA.index("CREATE TABLE IF NOT EXISTS collection"):]
        create = create[:create.index(";")]
        names = ", ".join(columns)
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("ALTER TABLE collection RENAME TO collection_before_decks")
            conn.execute(create)
            conn.execute(f"INSERT INTO collection ({names}) SELECT {names} FROM collection_before_decks")
            conn.execute("DROP TABLE collection_before_decks")
    conn.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS collection_identity ON collection({COLLECTION_KEY})")
    conn.commit()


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
