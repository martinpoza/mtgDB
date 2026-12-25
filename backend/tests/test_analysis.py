from app import catalog, db
from test_api import add, card, client  # noqa: F401

LEGAL = {f: "legal" for f in ("commander", "modern", "legacy", "brawl")}


def fill(client):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, [
        card("boss", "Boss", "set", "1", type_line="Legendary Creature — Elf", mana_cost="{1}{G}{G}", cmc=3,
             color_identity=["G"], legalities=LEGAL, eur="4"),
        card("elf", "Elf", "set", "2", type_line="Creature — Elf", mana_cost="{G}", color_identity=["G"],
             oracle_text="{T}: Add {G}.", legalities=LEGAL, eur="1"),
        card("forest", "Forest", "set", "3", type_line="Basic Land — Forest", mana_cost="", cmc=0,
             color_identity=["G"], oracle_text="({T}: Add {G}.)", legalities=LEGAL),
        card("shock", "Shock", "set", "4", color_identity=["R"], legalities={"modern": "legal", "commander": "banned"}),
        card("rats", "Rats", "set", "5", color_identity=["B"], legalities=LEGAL,
             oracle_text="A deck can have any number of cards named Rats."),
    ])
    conn.close()
    boss = add(client, card_id="boss", deck="Elves")
    for id, copies in (("elf", 2), ("forest", 60), ("shock", 1), ("rats", 9)):
        add(client, card_id=id, quantity=copies, deck="Elves")
    return boss["deck_id"]


def report(result, name):
    found = next(f for f in result["formats"] if f["format"] == name)
    return {p["text"]: p["cards"] for p in found["problems"]}


def test_deck_analysis(client):  # noqa: F811
    deck = fill(client)
    result = client.get(f"/api/decks/{deck}/analysis").json()
    assert result["cards"] == 73 and result["curve"] == [0, 12, 0, 1, 0, 0, 0, 0]
    green = next(c for c in result["colors"] if c["color"] == "G")
    assert (green["needs"], green["makes"]) == (4, 62)
    assert {t["name"]: t["cards"] for t in result["types"]} == {"Land": 60, "Creature": 3, "Instant": 10}
    assert report(result, "Modern") == {}
    assert [(c["oracle_id"], c["name"]) for c in result["candidates"]] == [("oracle-Boss", "Boss")]
    url = f"/api/decks/{deck}/commander"
    assert client.put(url, json={"oracle_ids": ["other"]}).status_code == 422
    commander = report(client.put(url, json={"oracle_ids": ["oracle-Boss"]}).json(), "Commander")
    assert commander == {
        "It needs exactly 100 cards and has 73": [], "Not legal in this format": ["Shock"],
        "Too many copies": ["Elf"], "Outside the colors of the commander": ["Rats", "Shock"]}
    assert client.get("/api/decks/99/analysis").status_code == 404


def test_what_is_missing_for_a_deck(client):  # noqa: F811
    fill(client)
    add(client, card_id="elf")
    result = client.post("/api/plan", json={"text": "4 Elf\n2 Elf\n1 Boss\n1 Nothing Such"}).json()
    elf, boss = result["cards"]
    assert (elf["needed"], elf["singles"], elf["in_decks"], elf["eur"]) == (6, 1, [{"name": "Elves", "copies": 2}], 1)
    assert boss["singles"] == 0 and len(result["problems"]) == 1


def test_the_price_of_a_deck_is_shared(client):  # noqa: F811
    fill(client)
    items = [{"oracle_id": f"oracle-{n}", "card_id": n.lower(), "quantity": q, "finish": "nonfoil"}
             for n, q in (("Boss", 1), ("Elf", 1))]
    add(client, card_id="elf", paid_each=50)  # A single stays as it is, with what it cost.
    body = {"items": items, "new_deck": "New", "paid": 10, "commander": ["oracle-Boss"]}
    deck = client.post("/api/import", json=body).json()["deck_id"]
    entries = client.get("/api/collection", params={"deck": deck}).json()["items"]
    assert {e["card_id"]: (e["paid"], e["paid_copies"]) for e in entries} == {"boss": (8, 1), "elf": (2, 1)}
    assert client.get(f"/api/decks/{deck}/analysis").json()["commander"] == ["oracle-Boss"]


def test_the_commander_goes_first_in_its_deck(client):  # noqa: F811
    deck = fill(client)
    first = lambda **params: client.get("/api/collection", params=params).json()["items"][0]  # noqa: E731
    before = client.get("/api/collection", params={"deck": deck}).json()["items"]
    assert before[0]["name"] == "Rats" and not any(e["commander"] for e in before)
    assert [e["name"] for e in before if e["can_lead"]] == ["Boss"]
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["oracle-Boss"]})
    for sort in ("added", "name", "price", "price_usd", "set", "quantity"):
        assert first(deck=deck, sort=sort)["name"] == "Boss"
    assert first()["name"] == "Rats"  # Among all the cards, the usual order.
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["oracle-Rats", "oracle-Boss"]})
    found = client.get("/api/collection", params={"deck": deck, "sort": "name"}).json()["items"]
    assert [(e["name"], e["commander"]) for e in found[:3]] == [("Rats", 1), ("Boss", 1), ("Elf", 0)]
    rats = found[0]
    client.patch(f"/api/collection/{rats['id']}", json={"deck": ""})  # Out of the deck, it leads nothing.
    [stats] = client.get("/api/collection/stats").json()["decks"]
    assert stats["commanders"] == ["oracle-Boss"]
    assert not first(deck=0)["commander"]
