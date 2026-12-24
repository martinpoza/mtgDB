from app import catalog, db
from test_api import CARDS, add, card, client  # noqa: F401


def test_wishlist(client):  # noqa: F811
    def wish(**item):
        return client.post("/api/wishlist", json={"items": [{"oracle_id": "oracle-Lightning Bolt", **item}]})

    wish(target=2)
    [row] = wish(quantity=2).json()
    assert (row["quantity"], row["eur"], row["target"], row["reached"], row["owned"]) == (3, 1.5, 2, True, 0)
    rows = wish(card_id="bolt-old", target=100).json()
    assert [(r["card_id"], r["eur"], r["reached"]) for r in rows] == [(None, 1.5, True), ("bolt-old", 400, False)]
    assert wish(card_id="aether").status_code == 422
    changed = client.patch(f"/api/wishlist/{row['id']}", json={"target": ""}).json()
    assert not any(r["reached"] for r in changed)
    assert len(client.delete(f"/api/wishlist/{row['id']}").json()) == 1


def test_spares_keep_enough_copies(client):  # noqa: F811
    add(client, card_id="bolt-new", quantity=3, deck="Burn")
    add(client, card_id="bolt-new", quantity=2)
    add(client, card_id="bolt-old")
    spares = client.get("/api/trades/spares").json()
    assert [(s["card_id"], s["spare"]) for s in spares] == [("bolt-old", 1), ("bolt-new", 1)]
    assert sum(s["spare"] for s in client.get("/api/trades/spares", params={"keep": 1}).json()) == 3


def test_a_trade_changes_both_sides_or_nothing(client):  # noqa: F811
    bolt = add(client, card_id="bolt-new", quantity=3)
    receive = [{"oracle_id": "oracle-Æther Vial", "card_id": "aether", "quantity": 1, "finish": "nonfoil"}]
    too_many = {"give": [{"id": bolt["id"], "quantity": 4}], "receive": receive}
    assert client.post("/api/trades", json=too_many).status_code == 409
    wrong = {"give": [{"id": bolt["id"], "quantity": 2}], "receive": [receive[0] | {"card_id": "gone"}]}
    assert client.post("/api/trades", json=wrong).status_code == 404
    assert client.get("/api/collection").json()["cards"] == 3
    good = {"give": [{"id": bolt["id"], "quantity": 2}], "receive": receive}
    assert client.post("/api/trades", json=good).json() == {"given": 2, "received": 1}
    items = client.get("/api/collection").json()["items"]
    assert {i["card_id"]: i["quantity"] for i in items} == {"bolt-new": 1, "aether": 1}


def test_set_completion(client):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, CARDS + [
        card("one", "One", "neo", "1", eur="1"), card("two", "Two", "neo", "2", eur="3", foil="2"),
        card("two-art", "Two", "neo", "20", eur="50"), card("token", "Elf", "neo", "3", layout="token")])
    conn.close()
    add(client, card_id="one")
    add(client, oracle_id="oracle-Two")  # Its edition is a guess.
    [neo] = client.get("/api/sets").json()
    assert (neo["owned"], neo["total"], neo["eur"]) == (1, 2, 2)
    [full] = client.get("/api/sets", params={"every_version": True}).json()
    assert (full["owned"], full["total"], full["eur"]) == (1, 3, 52)
    assert [m["card_id"] for m in client.get("/api/sets/neo/missing").json()] == ["two"]
    gaps = client.get("/api/sets/neo/missing", params={"every_version": True}).json()
    assert [m["card_id"] for m in gaps] == ["two", "two-art"]
