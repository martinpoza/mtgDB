from app import catalog, db
from test_api import CARDS, add, card, client  # noqa: F401
from test_decks import places


def read(client, text):  # noqa: F811
    response = client.post("/api/import/read", json={"text": text})
    assert response.status_code == 200, response.text
    return response.json()


def test_reads_deck_lists(client):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, CARDS + [card("years", "70,000 Light-Years from Home", "sos", "5")])
    conn.close()
    rows = read(client, """Deck
4 Lightning Bolt
2x Relámpago
1 Lightning Bolt (M10) 146 *F*
Aether Vial x3
SB: 1 Lightnin Bolt
// a comment

Sideboard (3)
70,000 Light-Years from Home
2 Lightning Bolt [XXX]
3 Nothing Like This
0 Aether Vial""")
    assert [r.get("quantity") for r in rows] == [4, 2, 1, 3, 1, 1, 2, None, None]
    assert [r["card_id"] for r in rows[:7]] == [None, None, "bolt-new", None, None, None, None]
    assert rows[1]["lang"] == "es" and rows[2]["finish"] == "foil"
    assert rows[3]["name"] == "Æther Vial" and rows[5]["name"].startswith("70,000")
    assert "Read as Lightning Bolt" in rows[4]["note"] and "edition was not found" in rows[6]["note"]
    assert rows[7]["problem"] == "No card has this name" and rows[8]["problem"]


def test_reads_csv_from_other_apps_and_its_own_export(client):  # noqa: F811
    rows = read(client, 'Count;Name;Edition;Collector Number;Foil;Condition;Language\n'
                        '2;"Lightning Bolt";m10;146;foil;Lightly Played;Spanish\n;Aether Vial;;;;;')
    assert (rows[0]["quantity"], rows[0]["card_id"], rows[0]["finish"], rows[0]["condition"], rows[0]["lang"]) \
        == (2, "bolt-new", "foil", "LP", "es")
    assert rows[1]["quantity"] == 1 and rows[1]["card_id"] is None
    add(client, card_id="bolt-old", quantity=3, location="Box, red")
    [row] = read(client, client.get("/api/collection/export.csv").text)
    assert (row["card_id"], row["quantity"], row["location"]) == ("bolt-old", 3, "Box, red")


def test_importing_into_an_empty_deck(client):  # noqa: F811
    deck = client.post("/api/decks", json={"name": "Burn"}).json()
    assert client.post("/api/decks", json={"name": "burn"}).status_code == 409
    assert client.get("/api/collection/stats").json()["decks"][0]["cards"] == 0
    add(client, card_id="bolt-new", quantity=3)
    items = read(client, "4 Lightning Bolt\n1 Aether Vial")
    assert [i["singles"] for i in items] == [3, 0]
    body = {"items": items, "deck_id": deck["id"], "use_singles": True}
    assert client.post("/api/import", json=body).json() == {"added": 2, "moved": 3, "deck_id": deck["id"]}
    assert places(client) == {"Burn": 5}
    body["use_singles"] = False
    assert client.post("/api/import", json=body).json() == {"added": 5, "moved": 0, "deck_id": deck["id"]}
    assert places(client) == {"Burn": 10}
    del body["deck_id"]
    assert client.post("/api/import", json=body).json()["added"] == 5
    assert places(client) == {"Burn": 10, None: 5}


def test_a_failed_import_changes_nothing(client):  # noqa: F811
    [item] = read(client, "4 Lightning Bolt")
    body = {"items": [item, item | {"oracle_id": "gone"}]}
    assert client.post("/api/import", json=body).status_code == 404
    assert client.get("/api/collection").json()["entries"] == 0


def test_an_exact_edition_only_takes_matching_singles(client):  # noqa: F811
    deck = client.post("/api/decks", json={"name": "Old"}).json()
    add(client, card_id="bolt-new", quantity=2)
    items = read(client, "1 Lightning Bolt (LEA) 161")
    body = {"items": items, "deck_id": deck["id"], "use_singles": True}
    assert client.post("/api/import", json=body).json() == {"added": 1, "moved": 0, "deck_id": deck["id"]}
    assert places(client) == {"Old": 1, None: 2}


def test_a_listed_edition_settles_a_guess(client):  # noqa: F811
    deck = client.post("/api/decks", json={"name": "Old"}).json()
    add(client, oracle_id="oracle-Lightning Bolt", quantity=3)
    items = read(client, "1 Lightning Bolt (LEA) 161")
    client.post("/api/import", json={"items": items, "deck_id": deck["id"], "use_singles": True})
    [moved] = client.get("/api/collection", params={"deck": deck["id"]}).json()["items"]
    assert (moved["card_id"], moved["confirmed"], moved["quantity"]) == ("bolt-old", 1, 1)
    assert places(client) == {"Old": 1, None: 2}
