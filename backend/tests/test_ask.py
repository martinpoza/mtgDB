import sqlite3

import pytest

from app import ask, catalog, db
from app.finder import CardQuery, find
from test_api import add, card, client  # noqa: F401

CARDS = [
    card("elf", "Llanowar Elves", "m19", "314", eur="0.30", type_line="Creature — Elf Druid",
         colors=["G"], power="1", toughness="1", oracle_text="{T}: Add {G}.", oracle_id="elf"),
    card("knight", "Serra Knight", "40k", "2", eur="3", type_line="Creature — Human Knight",
         colors=["W"], keywords=["Flying", "Vigilance"], power="4", toughness="4", cmc=5,
         rarity="rare", set_name="Warhammer 40,000 Commander", oracle_id="knight"),
    card("goyf", "Star Goyf", "fut", "3", type_line="Creature — Lhurgoyf", colors=["G"],
         power="*", toughness="1+*", oracle_id="goyf", legalities={"modern": "legal"}),
    card("ponder", "Ponder", "m10", "68", eur="2", type_line="Sorcery", colors=["U"],
         rarity="uncommon", cmc=1, oracle_text="Draw a card.", oracle_id="ponder"),
    card("ponder2", "Ponder", "m12", "73", eur="4", type_line="Sorcery", colors=["U"],
         rarity="uncommon", cmc=1, released_at="2021-01-01", oracle_id="ponder"),
    card("bigblue", "Time Spill", "m12", "74", type_line="Sorcery", colors=["U", "R"],
         rarity="uncommon", cmc=3, oracle_id="bigblue"),
]


@pytest.fixture
def conn(client):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, CARDS)
    yield conn
    conn.close()


def search(conn, scope="all_cards", **filters):
    result = find(conn, CardQuery(scope=scope, **filters))
    return [i["card_id"] for i in result["items"]]


def test_filters(conn):
    assert search(conn, power_max=1) == ["elf"]  # '*' is not a number.
    assert search(conn, format="modern") == ["goyf"]
    assert search(conn, colors=["U"], color_match="exactly", types=[["Sorcery"]]) == ["ponder2"]
    assert search(conn, multicolor=True) == ["bigblue"]
    assert search(conn, text=[["draw a card", "nothing"]]) == ["ponder"]
    assert search(conn, price_min=3, price_max=3.5) == ["knight"]
    assert search(conn, keywords=[["Vigil"]]) == []
    assert search(conn, text=[["%"]]) == []


def test_collection_scope_only_finds_owned_cards(client, conn):  # noqa: F811
    add(client, card_id="elf", quantity=3, location="Green box")
    assert search(conn, "collection") == ["elf"]
    assert search(conn, "collection", location="green") == ["elf"]
    assert search(conn, "collection", types=[["Sorcery"]]) == []
    result = find(conn, CardQuery(scope="all_cards", types=[["Elf"]]))
    assert result["items"][0]["owned"] == 3


def asked(client, question):  # noqa: F811
    response = client.post("/api/ask", json={"question": question})
    assert response.status_code == 200, response.text
    body = response.json()
    return body["text"], [i["card_id"] for g in body["groups"] for i in g["items"]]


@pytest.mark.parametrize("question, expected", [
    ("give me the cards that are from the warhammer edition", ["knight"]),
    ("cartas de la edición de Warhammer 40k", ["knight"]),
    ("give me the elves", ["elf"]),
    ("dame los elfos", ["elf"]),
    ("blue sorceries that are uncommon and cost less than 3 of mana", ["ponder2"]),
    ("conjuros azules infrecuentes que cuesten menos de 3 de mana", ["ponder2"]),
    ("creatures with vigilance", ["knight"]),
    ("criaturas con vigilancia que vuelen", ["knight"]),
    ("creatures without flying", ["elf", "goyf"]),
    ("elves or knights", ["elf", "knight"]),
    ("4/4 creatures", ["knight"]),
    ("sorceries from 2021", ["ponder2"]),
    ("mono blue sorceries", ["ponder2"]),
    ("sorceries that are not red", ["ponder2"]),
    ("non-creature cards that draw cards", ["ponder"]),
    ("cards worth between 2.50 and 3,50 euros", ["knight"]),
    ("do you have llanowar elves", ["elf"]),
    ("green creatures legal in modern", ["goyf"]),
])
def test_questions(client, conn, monkeypatch, question, expected):  # noqa: F811
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    ask._vocabulary.cache_clear()
    # Nothing is owned, so every answer comes from all the cards that exist.
    assert asked(client, question)[1] == expected


def test_owned_cards_come_first(client, conn, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    ask._vocabulary.cache_clear()
    add(client, card_id="elf", quantity=2, location="Green box")
    text, _ = asked(client, "creatures")
    assert text == "2 cards found. I searched for: Creature."
    assert asked(client, "creatures I don't have")[1] == ["knight", "goyf"]
    assert asked(client, "creatures in the green box")[0].startswith("2 cards found")
    assert asked(client, "how may cards do i have in my collection?")[0] == "You have 2 cards, 1 different."
    for question in ("haw many cards are in this page", "cuantas cartas hay en esta pagina"):
        assert asked(client, question)[0] == "You have 2 cards, 1 different."
    assert asked(client, "how many elves do I have")[0].startswith("You have 2 cards, 1 different.")
    assert asked(client, "how much is my collection worth")[0] == "2 cards worth 0.60 euros in total."
    text, found = asked(client, "creaturs with vigilence that exist")
    assert found == ["knight"] and "I read vigilence as vigilance." in text
    assert "I did not understand: zzgx" in asked(client, "zzgx elves")[0]
    assert asked(client, "zzgx")[1] == []


def test_old_databases_get_the_new_columns(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    old = db.SCHEMA.split("    oracle_text TEXT")[0].rstrip().rstrip(",") + ");"
    conn = sqlite3.connect(tmp_path / "mtgdb.db")
    conn.executescript(old + "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
                       "INSERT INTO meta VALUES ('prices_updated_at', 'x'), ('full_updated_at', 'y');")
    conn.close()
    db.init()
    conn = db.connect()
    assert conn.execute("SELECT oracle_text, artist FROM cards").fetchall() == []
    assert db.get_meta(conn, "prices_updated_at") is None  # Will refresh and fill them.
    assert db.get_meta(conn, "full_updated_at") == "y"
    conn.close()
