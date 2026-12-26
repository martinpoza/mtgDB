from app import backup
from test_api import add, client  # noqa: F401


def deck_id(client, name):  # noqa: F811
    return next(d["id"] for d in client.get("/api/collection/stats").json()["decks"] if d["name"] == name)


def cards(client, deck):  # noqa: F811
    items = client.get("/api/collection", params={"deck": deck}).json()["items"]
    return {i["card_id"]: i["quantity"] for i in items}


def test_a_card_goes_to_the_bench_and_back(client):  # noqa: F811
    entry = add(client, card_id="bolt-new", deck="Burn", quantity=3)
    burn = deck_id(client, "Burn")
    url = f"/api/decks/{burn}/bench"
    [option] = client.post(url, json={"items": [{"id": entry["id"], "quantity": 2}]}).json()
    assert (option["name"], option["quantity"], option["singles"], option["here"]) == ("Lightning Bolt", 2, 2, 1)
    assert cards(client, burn) == {"bolt-new": 1} and cards(client, 0) == {"bolt-new": 2}
    [single] = client.get("/api/collection", params={"deck": 0}).json()["items"]
    assert single["benched"] == "Burn"
    assert client.get("/api/collection/stats").json()["cards"] == 3  # Nothing is lost or counted twice.
    assert client.post(f"{url}/{option['id']}/play", json={}).json() == []
    assert cards(client, burn) == {"bolt-new": 3} and cards(client, 0) == {}


def test_options_that_are_not_owned_or_are_elsewhere(client):  # noqa: F811
    add(client, card_id="bolt-new", deck="Burn")
    add(client, card_id="aether", deck="Vials")
    burn, vials = deck_id(client, "Burn"), deck_id(client, "Vials")
    url = f"/api/decks/{burn}/bench"
    for _ in range(2):  # The same idea twice is one.
        [option] = client.post(url, json={"oracle_ids": ["oracle-Æther Vial"]}).json()
    assert option["quantity"] == 1 and option["in_decks"] == [{"id": vials, "name": "Vials", "copies": 1}]
    assert cards(client, vials) == {"aether": 1}
    assert client.post(f"{url}/{option['id']}/play", json={}).status_code == 409  # There is no single.
    assert client.post(f"{url}/{option['id']}/play", json={"from_deck": vials}).json() == []
    assert cards(client, burn) == {"bolt-new": 1, "aether": 1}
    assert client.post(url, json={"oracle_ids": ["nothing"]}).status_code == 404
    assert client.get("/api/decks/999/bench").status_code == 404


def test_adding_the_card_to_the_deck_takes_it_off_the_bench(client):  # noqa: F811
    add(client, card_id="bolt-new", deck="Burn")
    burn = deck_id(client, "Burn")
    url = f"/api/decks/{burn}/bench"
    client.post(url, json={"oracle_ids": ["oracle-Æther Vial"]})
    add(client, card_id="aether")
    assert client.get(url).json()[0]["singles"] == 1
    add(client, card_id="aether", deck="Burn")
    assert client.get(url).json() == []
    [option] = client.post(url, json={"oracle_ids": ["oracle-Æther Vial"]}).json()
    assert client.delete(f"{url}/{option['id']}").json() == []


def test_backups_keep_the_bench(client):  # noqa: F811
    add(client, card_id="bolt-new", deck="Burn")
    old = backup.save("manual")
    burn = deck_id(client, "Burn")
    client.post(f"/api/decks/{burn}/bench", json={"oracle_ids": ["oracle-Æther Vial"]})
    new = backup.save("manual")
    # A copy from before the bench existed has no such table.
    import sqlite3
    conn = sqlite3.connect(old)
    conn.execute("DROP TABLE bench")
    conn.commit()
    conn.close()
    assert client.post(f"/api/backups/{old.name}/restore").status_code == 200
    assert client.get(f"/api/decks/{burn}/bench").json() == []
    assert client.post(f"/api/backups/{new.name}/restore").status_code == 200
    assert len(client.get(f"/api/decks/{burn}/bench").json()) == 1
    assert client.delete(f"/api/decks/{burn}").status_code == 204
