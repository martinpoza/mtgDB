import time

import pytest
from fastapi.testclient import TestClient

from app import catalog, db
from app.main import app


def card(id, name, set_code, number, lang="en", printed=None, eur=None, foil=None, **extra):
    return {
        "id": id, "oracle_id": f"oracle-{name}", "name": name, "printed_name": printed,
        "lang": lang, "set": set_code, "set_name": set_code.upper(), "set_type": "core",
        "collector_number": number,
        "released_at": "2020-01-01", "rarity": "common", "layout": "normal", "games": ["paper"],
        "type_line": "Instant", "mana_cost": "{R}", "cmc": 1, "colors": ["R"],
        "finishes": ["nonfoil", "foil"], "image_uris": {"normal": f"http://img/{id}"},
        "scryfall_uri": "http://scryfall/x", "prices": {"eur": eur, "eur_foil": foil}, **extra,
    }


CARDS = [
    card("bolt-old", "Lightning Bolt", "lea", "161", eur="400.00", released_at="1993-08-05",
         finishes=["nonfoil"]),
    card("bolt-new-es", "Lightning Bolt", "m10", "146", lang="es", printed="Relámpago"),
    card("bolt-new", "Lightning Bolt", "m10", "146", eur="1.50", foil="9.00"),
    card("aether", "Æther Vial", "dst", "91", eur="8.00", colors=[]),
    card("digital", "Digital Only", "ana", "1", games=["arena"]),
    card("japanese", "Lightning Bolt", "sta", "105", lang="ja"),
]


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    monkeypatch.setattr(catalog, "update_if_stale", lambda: None)
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 5000)) as client:
        conn = db.connect()
        catalog.import_cards(conn, CARDS)
        conn.close()
        yield client


def names(client, q):
    return [c["name"] for c in client.get("/api/cards/names", params={"q": q}).json()]


def add(client, **body):
    response = client.post("/api/collection", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_foil_only_cards_sort_by_their_own_price(client):
    conn = db.connect()
    catalog.import_cards(conn, CARDS + [card("shiny", "Shiny", "neo", "9", foil="70.00", finishes=["foil"])])
    conn.close()
    add(client, card_id="aether")
    add(client, card_id="shiny", finish="foil")
    page = client.get("/api/collection", params={"sort": "price"}).json()
    assert [i["card_id"] for i in page["items"]] == ["shiny", "aether"]
    assert page["featured"]["card_id"] == "shiny"


def test_finds_cards_by_english_and_spanish_name(client):
    assert names(client, "lightning") == ["Lightning Bolt"]
    assert names(client, "relampago") == ["Lightning Bolt"]
    assert names(client, "aether") == ["Æther Vial"]
    assert names(client, "digital") == []
    assert names(client, "!!!") == []


def test_spanish_is_attached_to_the_english_printing(client):
    rows = client.get("/api/cards/printings", params={"oracle_id": "oracle-Lightning Bolt"}).json()
    assert [r["id"] for r in rows] == ["bolt-new", "bolt-old"]
    assert rows[0]["name_es"] == "Relámpago" and rows[0]["eur"] == 1.5


def test_adding_by_name_is_unconfirmed_until_a_printing_is_chosen(client):
    entry = add(client, oracle_id="oracle-Lightning Bolt", lang="es")
    assert entry["card_id"] == "bolt-new" and entry["confirmed"] == 0
    assert entry["image"] == "http://img/bolt-new-es"
    edited = client.patch(f"/api/collection/{entry['id']}", json={"card_id": "bolt-old"}).json()
    assert edited["confirmed"] == 1 and edited["eur"] == 400


def test_guess_prefers_ordinary_sets_and_the_right_language(client):
    conn = db.connect()
    catalog.import_cards(conn, [
        card("bolt-secret", "Lightning Bolt", "sld", "1", eur="30", released_at="2024-01-01", set_type="box"),
        card("bolt-core", "Lightning Bolt", "m99", "1", eur="1", released_at="2023-01-01"),
    ])
    conn.close()
    assert add(client, oracle_id="oracle-Lightning Bolt")["card_id"] == "bolt-core"
    assert add(client, oracle_id="oracle-Lightning Bolt", lang="es")["card_id"] == "bolt-new"


def test_identical_copies_merge_and_foil_uses_foil_price(client):
    add(client, card_id="bolt-new")
    assert add(client, card_id="bolt-new", quantity=3)["quantity"] == 4
    foil = add(client, card_id="bolt-new", finish="foil")
    assert foil["eur"] == 9
    stats = client.get("/api/collection/stats").json()
    assert stats["cards"] == 5 and stats["eur"] == 15 and stats["unique_cards"] == 1


def test_editing_into_an_existing_entry_merges(client):
    first = add(client, card_id="bolt-new", quantity=2, notes="signed")
    second = add(client, card_id="bolt-new", condition="PL")
    merged = client.patch(f"/api/collection/{second['id']}", json={"condition": "NM"}).json()
    assert merged["id"] == first["id"]
    assert merged["quantity"] == 3 and merged["notes"] == "signed"
    assert client.get("/api/collection").json()["entries"] == 1


def test_rejects_impossible_data(client):
    bad = [{"card_id": "bolt-old", "finish": "foil"}, {"card_id": "bolt-new", "quantity": 0}, {}]
    for body in bad:
        assert client.post("/api/collection", json=body).status_code == 422
    assert client.post("/api/collection", json={"card_id": "nope"}).status_code == 404
    entry = add(client, card_id="bolt-new")
    url = f"/api/collection/{entry['id']}"
    assert client.patch(url, json={"card_id": "aether"}).status_code == 422


def test_filters_and_delete(client):
    add(client, card_id="bolt-new", location="Binder")
    vial = add(client, card_id="aether")

    def found(**params):
        return [i["card_id"] for i in client.get("/api/collection", params=params).json()["items"]]

    assert found(q="relámpago") == ["bolt-new"]
    assert found(q="%") == []
    assert found(color="C") == ["aether"]
    assert found(location="Binder") == ["bolt-new"]
    assert found(sort="price") == ["aether", "bolt-new"]
    assert client.delete(f"/api/collection/{vial['id']}").status_code == 204
    assert client.delete(f"/api/collection/{vial['id']}").status_code == 404
    assert "bolt-new" in client.get("/api/collection/export.csv").text


def test_price_update_keeps_spanish_names_and_collection(client):
    entry = add(client, card_id="bolt-new")
    conn = db.connect()
    catalog.import_cards(conn, [card("bolt-new", "Lightning Bolt", "m10", "146", eur="2.00")])
    conn.close()
    assert names(client, "relampago") == ["Lightning Bolt"]
    item = client.get("/api/collection").json()["items"][0]
    assert item["id"] == entry["id"] and item["eur"] == 2
    assert client.get("/api/collection/history").json()[-1]["eur"] == 2


def test_closing_the_app_stops_an_update(tmp_path, monkeypatch):
    def endless_download(kind, target):
        with target.open("wb"):
            while True:
                catalog._check_stop()
                time.sleep(0.01)

    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    monkeypatch.setattr(catalog, "_download", endless_download)
    with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 5000)) as client:  # An empty database starts an update.
        assert client.get("/api/status").json()["running"]
    assert not catalog._worker.is_alive()
    assert catalog.state["running"] is False and catalog.state["error"] is None


def test_foil_without_knowing_the_edition(client):
    conn = db.connect()
    catalog.import_cards(conn, [
        card("bolt-plain", "Lightning Bolt", "m99", "1", eur="1", released_at="2023-01-01",
             finishes=["nonfoil"]),
    ])
    conn.close()
    foil = add(client, oracle_id="oracle-Lightning Bolt", finish="foil")
    assert foil["card_id"] == "bolt-new" and foil["finish"] == "foil"
    assert foil["confirmed"] == 0 and foil["eur"] == 9

    plain = add(client, oracle_id="oracle-Lightning Bolt", quantity=2)
    assert plain["card_id"] == "bolt-plain"
    url = f"/api/collection/{plain['id']}"
    edited = client.patch(url, json={"finish": "foil", "confirmed": False}).json()
    assert edited["card_id"] == "bolt-new" and edited["finish"] == "foil"
    assert edited["confirmed"] == 0 and edited["quantity"] == 3  # Merged with the first.

    exact = add(client, card_id="bolt-plain")
    url = f"/api/collection/{exact['id']}"
    assert client.patch(url, json={"finish": "foil"}).status_code == 422
    assert client.patch(url, json={"finish": "etched", "confirmed": False}).status_code == 422
