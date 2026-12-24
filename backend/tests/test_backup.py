import sqlite3

import pytest

from app import backup, db
from test_api import add, client  # noqa: F401


def state(client):  # noqa: F811
    items = client.get("/api/collection").json()["items"]
    return sorted((i["id"], i["card_id"], i["quantity"], i["deck"], i["notes"], i["paid"], i["added_at"]) for i in items)


def test_restoring_brings_everything_back_and_can_be_undone(client):  # noqa: F811
    add(client, card_id="bolt-new", quantity=3, deck="Burn", notes="signed", paid_each=2)
    add(client, card_id="aether")
    before = state(client)
    [copy] = client.post("/api/backups").json()
    assert (copy["cards"], copy["decks"], copy["kind"]) == (4, 1, "manual")
    for item in client.get("/api/collection").json()["items"]:
        client.delete(f"/api/collection/{item['id']}")
    add(client, card_id="bolt-old", deck="Other")
    after = state(client)
    assert client.post(f"/api/backups/{copy['name']}/restore").json() == {"cards": 4}
    assert state(client) == before
    [undo] = [b for b in client.get("/api/backups").json() if b["kind"] == "before-restore"]
    client.post(f"/api/backups/{undo['name']}/restore")
    assert state(client) == after


def test_automatic_copies_only_when_something_changed(client):  # noqa: F811
    backup.save_if_changed()
    assert client.get("/api/backups").json() == []  # Nothing to keep yet.
    add(client, card_id="aether")
    backup.save_if_changed()
    backup.save_if_changed()
    assert len(client.get("/api/backups").json()) == 1
    add(client, card_id="aether")
    backup.save_if_changed()
    assert len(client.get("/api/backups").json()) == 2


def test_old_automatic_copies_are_thinned_out(client):  # noqa: F811
    folder = db.DATA_DIR / "backups"
    folder.mkdir()
    for day in range(1, 29):
        for hour in (10, 20):
            (folder / f"mtgdb-2026-01-{day:02}-{hour}0000-auto.db").touch()
    (folder / "mtgdb-2025-01-01-100000-manual.db").touch()
    backup._prune()
    left = {p.name for p in folder.iterdir()}
    assert "mtgdb-2025-01-01-100000-manual.db" in left  # The user's own copies stay.
    assert "mtgdb-2026-01-28-100000-auto.db" in left and "mtgdb-2026-01-01-200000-auto.db" in left
    assert "mtgdb-2026-01-01-100000-auto.db" not in left


def test_a_downloaded_copy_can_be_sent_back(client):  # noqa: F811
    add(client, card_id="aether")
    [copy] = client.post("/api/backups").json()
    content = client.get(f"/api/backups/{copy['name']}").content
    listed = client.post("/api/backups/upload", content=content).json()
    assert {b["kind"] for b in listed} == {"manual", "uploaded"}
    assert client.post("/api/backups/upload", content=b"hello").status_code == 422
    assert client.get("/api/backups/..%2Fmtgdb.db").status_code == 404
    assert client.get("/api/backups/mtgdb.db").status_code == 404
    assert not list((db.DATA_DIR / "backups").glob("*.part"))


@pytest.mark.parametrize("change", ["UPDATE collection SET quantity = -1", "UPDATE collection SET card_id = 'gone'"])
def test_a_bad_copy_changes_nothing(client, change):  # noqa: F811
    add(client, card_id="aether")
    before = state(client)
    path = backup.save("manual")
    conn = sqlite3.connect(path)
    conn.execute(change)
    conn.commit()
    conn.close()
    assert client.post(f"/api/backups/{path.name}/restore").status_code == 422
    assert state(client) == before
