import httpx
import pytest

from app import catalog, combos, db
from test_api import add, card, client  # noqa: F401


def combo(id, *names, popularity=1, needs=()):
    return {"id": id, "uses": [{"card": {"oracleId": n.lower(), "name": n}} for n in names],
            "produces": [{"feature": {"name": "Infinite mana"}}], "requires": [{"template": {"name": n}} for n in needs],
            "description": "Tap it.\nRepeat.", "easyPrerequisites": "", "notablePrerequisites": "All in play.",
            "manaNeeded": "{2}", "popularity": popularity}


@pytest.fixture
def service(client, monkeypatch):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, [card(n.lower(), n, "set", str(i), oracle_id=n.lower(), eur="2", artist="Ana")
                                for i, n in enumerate(("Chief", "Scepter", "Reversal", "Gem"))])
    conn.close()
    fake = {"asked": [], "fails": False}

    def answer(request):
        fake["asked"].append(request)
        if fake["fails"]:
            return httpx.Response(500)
        return httpx.Response(200, json={"next": None, "results": {
            "included": [combo("1-2", "Scepter", "Chief"), combo("3", "Scepter", popularity=9, needs=["A rock"])],
            "almostIncluded": [combo("4", "Scepter", "Reversal")]}})

    real = httpx.Client
    monkeypatch.setattr(combos.httpx, "Client", lambda **more: real(transport=httpx.MockTransport(answer), **more))
    return fake


def test_combos_of_a_deck(client, service):  # noqa: F811
    deck = add(client, card_id="chief", deck="Loops")["deck_id"]
    add(client, card_id="scepter", deck="Loops")
    add(client, card_id="reversal")
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["chief"]})
    found = client.get(f"/api/decks/{deck}/combos").json()
    assert [c["id"] for c in found["ready"]] == ["3", "1-2"]  # The most played first.
    assert found["ready"][0]["needs"] == ["A rock"] and found["ready"][0]["steps"] == ["Tap it.", "Repeat."]
    missing = [c for c in found["almost"][0]["cards"] if not c["here"]]
    assert [(c["name"], c["owned"], c["eur"]) for c in missing] == [("Reversal", 1, 2)]
    assert found["almost"][0]["url"] == "https://commanderspellbook.com/combo/4/"
    [request] = service["asked"]
    assert b'"commanders":[{"card":"Chief","quantity":1}]' in request.content.replace(b" ", b"")
    assert request.headers["user-agent"].startswith("mtgdb")
    # Asked once, until the deck changes. Without internet, what is known still works.
    client.get(f"/api/decks/{deck}/combos")
    assert len(service["asked"]) == 1
    service["fails"] = True
    assert client.get(f"/api/decks/{deck}/combos").status_code == 200
    add(client, card_id="gem", deck="Loops")
    failed = client.get(f"/api/decks/{deck}/combos")
    assert failed.status_code == 502 and "could not be reached" in failed.json()["detail"]
    assert client.get("/api/decks/99/combos").status_code == 404


def test_cards_and_face_of_a_deck(client, service):  # noqa: F811
    deck = add(client, card_id="gem", deck="Loops", quantity=2)["deck_id"]
    add(client, card_id="chief", deck="Loops")
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["chief"]})
    cards = client.get(f"/api/decks/{deck}/cards").json()
    assert [(c["name"], c["quantity"], c["commander"], c["cmc"]) for c in cards] == [("Chief", 1, 1, 1), ("Gem", 2, 0, 1)]
    add(client, card_id="scepter")
    assert [c["name"] for c in client.get("/api/collection/cards").json()] == ["Chief", "Gem", "Scepter"]
    face = client.get("/api/collection/stats").json()["decks"][0]["face"]
    assert face == {"name": "Chief", "artist": "Ana", "image": "http://img/chief"}
    assert client.get("/api/decks/99/cards").status_code == 404
