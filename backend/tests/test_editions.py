from app import catalog, db
from test_api import add, card, client  # noqa: F401


def more_printings():
    conn = db.connect()
    catalog.import_cards(conn, [
        card("bolt-x1", "Lightning Bolt", "xxx", "9", eur="3", finishes=["nonfoil"]),
        card("bolt-special", "Lightning Bolt", "xxx", "SPCL", eur="600", finishes=["nonfoil"]),
        card("bolt-x2", "Lightning Bolt", "xxx", "10", eur="5", finishes=["foil"]),
    ])
    conn.close()


def change(client, *items):  # noqa: F811
    return client.post("/api/editions", json={"items": [{"id": i, "card_id": c} for i, c in items]})


def cards(client, **params):  # noqa: F811
    items = client.get("/api/collection", params=params).json()["items"]
    return sorted((i["card_id"], i["finish"], i["quantity"], i["confirmed"]) for i in items)


def test_sets_and_preview_only_cover_the_listed_cards(client):  # noqa: F811
    more_printings()
    bolt = add(client, oracle_id="oracle-Lightning Bolt", quantity=4, deck="Burn")
    vial = add(client, card_id="aether", deck="Burn")
    add(client, card_id="bolt-old", quantity=7)
    filters = {"deck": bolt["deck_id"]}
    sets = {s["code"]: s["cards"] for s in client.get("/api/editions", params=filters).json()}
    assert sets["xxx"] == 4 and sets[vial["set_code"]] == 1
    assert client.get("/api/editions", params=filters).json()[0]["cards"] == 4
    preview = client.get("/api/editions/xxx", params=filters).json()
    assert [v["id"] for v in preview["found"][0]["versions"]] == ["bolt-x1", "bolt-special", "bolt-x2"]
    assert [m["id"] for m in preview["missing"]] == [vial["id"]]
    foil = add(client, card_id="bolt-new", finish="foil")
    found = client.get("/api/editions/xxx", params={"deck": 0}).json()["found"]
    assert {f["entry"]["id"]: f["versions"][0]["id"] for f in found}[foil["id"]] == "bolt-x2"


def test_changing_editions_confirms_and_keeps_the_rest(client):  # noqa: F811
    more_printings()
    bolt = add(client, oracle_id="oracle-Lightning Bolt", quantity=4, deck="Burn", notes="signed")
    foil = add(client, card_id="bolt-new", finish="foil", deck="Burn")
    add(client, card_id="bolt-new")
    assert change(client, (bolt["id"], "bolt-x1"), (foil["id"], "bolt-x1")).json() == {"changed": 5}
    assert cards(client, deck=bolt["deck_id"]) == [("bolt-x1", "nonfoil", 5, 1)]  # No foil there.
    assert cards(client, deck=0) == [("bolt-new", "nonfoil", 1, 1)]
    assert client.get("/api/collection", params={"q": "signed"}).json()["cards"] == 5


def test_swapping_editions_does_not_mix_copies(client):  # noqa: F811
    more_printings()
    first = add(client, card_id="bolt-new", quantity=2)
    second = add(client, card_id="bolt-x1", quantity=3)
    assert change(client, (first["id"], "bolt-x1"), (second["id"], "bolt-new")).status_code == 200
    assert cards(client) == [("bolt-new", "nonfoil", 3, 1), ("bolt-x1", "nonfoil", 2, 1)]


def test_a_failed_change_changes_nothing(client):  # noqa: F811
    more_printings()
    bolt = add(client, card_id="bolt-new")
    assert change(client, (bolt["id"], "bolt-x1"), (999, "bolt-x1")).status_code == 404
    assert change(client, (bolt["id"], "aether")).status_code == 422
    assert cards(client) == [("bolt-new", "nonfoil", 1, 1)]
