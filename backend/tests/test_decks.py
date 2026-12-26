import sqlite3

import pytest
from fastapi.testclient import TestClient

from app import catalog, db
from app.main import app
from test_api import CARDS, add, client  # noqa: F401


def places(client, **params):  # noqa: F811
    page = client.get("/api/collection", params=params).json()
    return {p["name"]: p["cards"] for p in page["places"]}


def test_adding_to_a_deck_creates_it_once(client):  # noqa: F811
    assert add(client, card_id="bolt-new", deck=" Burn ")["deck"] == "Burn"
    assert add(client, card_id="bolt-new", deck="burn", quantity=2)["quantity"] == 3
    loose = add(client, card_id="bolt-new")
    assert loose["deck"] is None and loose["quantity"] == 1
    assert add(client, card_id="bolt-new")["quantity"] == 2  # Loose copies still merge.
    stats = client.get("/api/collection/stats").json()
    assert stats["cards"] == 5 and stats["eur"] == 7.5  # Everything counts in the total.
    [deck] = stats["decks"]
    assert (deck["name"], deck["cards"], deck["eur"]) == ("Burn", 3, 4.5)
    assert places(client, q="lightning") == {"Burn": 3, None: 2}
    assert places(client, deck=deck["id"]) == {"Burn": 3}
    assert places(client, deck=0) == {None: 2}
    assert places(client, q="burn") == {"Burn": 3}


def test_moving_some_copies(client):  # noqa: F811
    entry = add(client, card_id="bolt-new", quantity=4, notes="signed")
    url = f"/api/collection/{entry['id']}"
    moved = client.patch(url, json={"deck": "Burn", "deck_copies": 1, "condition": "EX"}).json()
    assert moved["deck"] == "Burn" and moved["quantity"] == 1 and moved["notes"] == "signed"
    items = client.get("/api/collection").json()["items"]
    assert sorted((i["quantity"], i["condition"]) for i in items) == [(1, "EX"), (3, "EX")]
    assert client.patch(url, json={"deck": "Burn"}).json()["quantity"] == 4
    assert client.patch(f"/api/collection/{moved['id']}", json={"deck": ""}).json()["deck"] is None
    assert places(client) == {None: 4}


def test_renaming_and_deleting_keep_the_cards(client):  # noqa: F811
    add(client, card_id="bolt-new", deck="Burn")
    add(client, card_id="aether", deck="Vials")
    add(client, card_id="aether", quantity=2)
    burn, vials = client.get("/api/collection/stats").json()["decks"]
    assert client.patch(f"/api/decks/{burn['id']}", json={"name": "vials"}).status_code == 409
    assert client.patch(f"/api/decks/{burn['id']}", json={"name": " "}).status_code == 422
    assert client.patch(f"/api/decks/{burn['id']}", json={"name": "Red"}).status_code == 200
    assert client.delete(f"/api/decks/{vials['id']}").status_code == 204
    assert client.delete(f"/api/decks/{vials['id']}").status_code == 404
    assert places(client) == {"Red": 1, None: 3}
    assert client.get("/api/collection").json()["entries"] == 2
    assert ",Red," in client.get("/api/collection/export.csv").text


@pytest.mark.parametrize("question, expected", [
    ("is lightning bolt in a deck", "1 in Burn, 2 singles."),
    ("which deck is lightning bolt in", "1 in Burn, 2 singles."),
    ("en que mazo esta lightning bolt", "1 in Burn, 2 singles."),
    ("does lightning bolt belong to a deck", "1 in Burn, 2 singles."),
    ("cards in my burn deck", "1 in Burn."),
    ("cartas del mazo burn", "1 in Burn."),
    ("instants that are not in a deck", "I searched for: singles, Instant."),
    ("cartas sin mazo", "3 cards found. I searched for: singles."),
    ("my singles", "3 cards found. I searched for: singles."),
    ("cards in a deck", "1 in Burn."),
    ("how many decks do i have", "You have 1 deck.\nBurn: 1 card, 1.50 euros"),
])
def test_asking_about_decks(client, monkeypatch, question, expected):  # noqa: F811
    from app import ask
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    ask._vocabulary.cache_clear()
    add(client, card_id="bolt-new", deck="Burn")
    add(client, card_id="bolt-new", quantity=2)
    add(client, card_id="aether")
    assert expected in client.post("/api/ask", json={"question": question}).json()["text"]


def test_collections_from_before_decks_are_kept(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    old = db.SCHEMA.replace(
        "    deck_id   INTEGER REFERENCES decks(id)  -- NULL: not in a deck\n",
        "    UNIQUE (card_id, finish, condition, lang, location, confirmed)\n")
    assert old != db.SCHEMA
    conn = sqlite3.connect(tmp_path / "mtgdb.db")
    conn.executescript(old)
    conn.row_factory = sqlite3.Row
    monkeypatch.setattr(catalog, "record_value", lambda conn: None)  # Needs the new table.
    catalog.import_cards(conn, CARDS)
    conn.execute("INSERT INTO collection (id, card_id, quantity, finish, condition, lang, confirmed, notes, added_at) "
                 "VALUES (7, 'aether', 3, 'foil', 'EX', 'en', 1, 'mine', '2026-01-02')")
    conn.commit()
    before = dict(conn.execute("SELECT * FROM collection").fetchone())
    conn.close()
    db.init()
    db.init()  # Starting again changes nothing.
    conn = db.connect()
    assert dict(conn.execute("SELECT * FROM collection").fetchone()) == before | {"deck_id": None}
    assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'collection_before_decks'").fetchone()
    conn.close()


def test_changes_are_saved_before_answering(client):  # noqa: F811
    saved = []

    async def spy(scope, receive, send):
        async def check(message):
            if message["type"] == "http.response.start":
                conn = db.connect()
                saved.append(conn.execute("SELECT COUNT(*) FROM decks").fetchone()[0])
                conn.close()
            await send(message)
        await app(scope, receive, check)

    assert TestClient(spy, base_url="http://localhost", client=("127.0.0.1", 5000)).post("/api/decks", json={"name": "Burn"}).status_code == 201
    assert saved == [1]


def test_moving_several_cards_at_once(client):  # noqa: F811
    bolt = add(client, card_id="bolt-new", quantity=4, deck="Burn")
    vial = add(client, card_id="aether")
    there = add(client, card_id="bolt-old", deck="Elves")
    items = [{"id": bolt["id"], "quantity": 3}, {"id": vial["id"], "quantity": 1}, {"id": there["id"], "quantity": 1}]
    assert client.post("/api/collection/move", json={"items": items, "deck": "elves"}).json() == {"cards": 4}
    assert places(client) == {"Burn": 1, "Elves": 5}
    too_many = {"items": [{"id": vial["id"], "quantity": 1}, {"id": bolt["id"], "quantity": 9}], "deck": "New"}
    assert client.post("/api/collection/move", json=too_many).status_code == 409
    assert places(client) == {"Burn": 1, "Elves": 5}  # Nothing changed.


def test_removing_several_cards_at_once(client):  # noqa: F811
    bolt = add(client, card_id="bolt-new", quantity=4, deck="Burn")
    vial = add(client, card_id="aether")
    items = [{"id": vial["id"], "quantity": 1}, {"id": bolt["id"], "quantity": 3}]
    wrong = {"items": [*items, {"id": 999, "quantity": 1}]}
    assert client.post("/api/collection/remove", json=wrong).status_code == 409
    assert client.get("/api/collection").json()["cards"] == 5
    assert client.post("/api/collection/remove", json={"items": items}).json() == {"cards": 4}
    assert places(client) == {"Burn": 1}
    copy = client.get("/api/backups").json()[0]
    client.post(f"/api/backups/{copy['name']}/restore")  # It can be undone.
    assert client.get("/api/collection").json()["cards"] == 5


def test_searching_inside_a_deck(client):  # noqa: F811
    deck = add(client, card_id="bolt-new", deck="Aether deck")["deck_id"]
    add(client, card_id="aether", deck="Aether deck")
    add(client, card_id="bolt-old")
    found = lambda **p: [e["card_id"] for e in client.get("/api/collection", params=p).json()["items"]]  # noqa: E731
    assert found(q="aether", deck=deck) == ["aether"]  # Not every card, for the name of the deck.
    assert found(q="bolt", deck=deck) == ["bolt-new"]
    assert found(q="bolt", deck=0) == ["bolt-old"]
    assert len(found(q="aether deck")) == 2  # Among all the cards, the deck counts.
