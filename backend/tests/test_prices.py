from app import catalog, db, prices
from test_api import CARDS, add, card, client  # noqa: F401


def test_price_changes_are_kept(client):  # noqa: F811
    add(client, card_id="bolt-new", quantity=2)
    add(client, card_id="bolt-new", finish="foil")
    conn = db.connect()
    with conn:
        prices.record(conn)
        prices.record(conn)
        assert conn.execute("SELECT COUNT(*) FROM price_history").fetchone()[0] == 1
        conn.execute("UPDATE price_history SET day = date('now', '-40 days')")
    catalog.import_cards(conn, [card("bolt-new", "Lightning Bolt", "m10", "146", eur="2.50", foil="8.00")])
    conn.close()
    assert [d["eur"] for d in client.get("/api/prices/bolt-new").json()] == [1.5, 2.5]
    moved = client.get("/api/prices/movers", params={"days": 30}).json()["eur"]
    assert [(m["finish"], m["change"]) for m in moved["rises"]] == [("nonfoil", 1)]
    assert [(m["finish"], m["change"]) for m in moved["falls"]] == [("foil", -1)]
    assert moved["change"] == 1


def test_what_was_paid_follows_the_copies(client):  # noqa: F811
    entry = add(client, card_id="bolt-new", quantity=4, paid_each=1)
    assert add(client, card_id="bolt-new", quantity=2)["paid_copies"] == 4  # Two of unknown price.
    url = f"/api/collection/{entry['id']}"
    moved = client.patch(url, json={"deck": "Burn", "deck_copies": 3}).json()
    assert (moved["paid"], moved["paid_copies"]) == (3, 3)
    rest = next(i for i in client.get("/api/collection").json()["items"] if not i["deck"])
    assert (rest["paid"], rest["paid_copies"], rest["quantity"]) == (1, 1, 3)
    url = f"/api/collection/{moved['id']}"
    assert client.patch(url, json={"quantity": 2}).json()["paid"] == 2
    assert client.patch(url, json={"paid_each": 5}).json()["paid"] == 10
    paid = client.get("/api/prices/movers").json()["paid"]
    assert paid == {"copies": 3, "paid": 11, "worth": 4.5}
    assert client.patch(url, json={"paid_each": ""}).json()["paid_copies"] == 0
