import json

import pytest

from app import db, precons
from test_api import add, client  # noqa: F401
from test_decks import places


def deck(file, name, code, type="Commander Deck", date="2022-10-07"):
    return {"fileName": file, "name": name, "code": code, "type": type, "releaseDate": date}


INDEX = {"data": [
    deck("Bolts_M10", "Bolt Dynasties", "M10"),
    deck("Bolts2_M10", "Old Bolts", "M10", "Theme Deck", "2009-07-17"),
    deck("Screen_M10", "Screen Bolts", "M10", "MTGO Theme Deck"),
]}


def listed(id, count, foil=False):
    return {"name": id, "count": count, "setCode": "M10", "number": "1", "isFoil": foil,
            "identifiers": {"scryfallId": id}}


DECK = {"data": {
    "name": "Bolt Dynasties", "commander": [listed("bolt-new", 1, foil=True)],
    "displayCommander": [listed("bolt-new", 1, foil=True)],
    "mainBoard": [listed("bolt-new", 3), listed("aether", 1), listed("unknown", 1)],
    "sideBoard": [], "tokens": [listed("aether", 5)],
}}


@pytest.fixture
def online(client, monkeypatch):  # noqa: F811
    asked = []

    def get(path):
        asked.append(path)
        return json.dumps(INDEX if path == "DeckList.json" else DECK).encode()

    monkeypatch.setattr(precons, "_get", get)
    return asked


def found(client, q):  # noqa: F811
    return [d["name"] for d in client.get("/api/precons", params={"q": q}).json()["items"]]


def test_finding_precons(client, online):  # noqa: F811
    assert found(client, "bolt") == ["Bolt Dynasties", "Old Bolts"]  # Not the digital one.
    assert found(client, "dynasties precon") == ["Bolt Dynasties"]
    assert found(client, "m10 2009") == ["Old Bolts"]
    assert found(client, "dinasties") == ["Bolt Dynasties"]
    assert found(client, "zzzzzz") == []
    assert online == ["DeckList.json"]  # Downloaded once.


def test_adding_a_whole_precon(client, online):  # noqa: F811
    rows = client.get("/api/precons/Bolts_M10").json()["items"]
    good = [r for r in rows if not r["problem"]]
    assert [(r["card_id"], r["quantity"], r["finish"]) for r in good] \
        == [("bolt-new", 1, "foil"), ("bolt-new", 3, "nonfoil"), ("aether", 1, "nonfoil")]
    assert len(rows) == 4 and good[0]["eur"] == 9
    body = {"items": good, "new_deck": "Bolt Dynasties"}
    result = client.post("/api/import", json=body).json()
    assert result["added"] == 5 and places(client) == {"Bolt Dynasties": 5}
    [saved] = client.get("/api/collection/stats").json()["decks"]
    assert saved["id"] == result["deck_id"] and saved["unconfirmed"] == 0
    assert client.post("/api/import", json=body).status_code == 409
    assert places(client) == {"Bolt Dynasties": 5}
    add(client, card_id="aether")
    body |= {"new_deck": "Second", "use_singles": True}
    assert client.post("/api/import", json=body).json()["moved"] == 1


def test_unknown_names_are_never_requested(client, online):  # noqa: F811
    assert client.get("/api/precons/Other").status_code == 404
    assert online == ["DeckList.json"]


def test_without_connection(client, monkeypatch, online):  # noqa: F811
    def offline(path):
        raise precons.Unavailable

    monkeypatch.setattr(precons, "_get", offline)
    assert client.get("/api/precons").status_code == 503
    (db.DATA_DIR / "precons.json").write_text(json.dumps(INDEX), encoding="utf-8")
    monkeypatch.setattr(precons, "MAX_AGE", -1)  # Old, but better than nothing.
    assert found(client, "dynasties") == ["Bolt Dynasties"]
    assert client.get("/api/precons/Bolts_M10").status_code == 503
