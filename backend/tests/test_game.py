import json

import pytest

from app import catalog, db, game, precons, table
from test_api import CARDS, add, card, client  # noqa: F401

LEGAL = {"legalities": {"commander": "legal"}}
LEADER = card("boss", "Big Boss", "cmr", "1", type_line="Legendary Creature — Goblin", color_identity=["R"], **LEGAL)
MORE = [LEADER, card("mountain", "Mountain", "cmr", "2", type_line="Basic Land — Mountain", colors=[], color_identity=["R"], **LEGAL),
        card("banned", "Broken Rock", "cmr", "3", colors=[], legalities={"commander": "banned"}),
        card("blue", "Blue Thing", "cmr", "4", colors=["U"], color_identity=["U"], **LEGAL),
        card("split", "Fire // Ice", "cmr", "5", color_identity=["R"], **LEGAL),
        *(card(f"c{i}", f"Goblin {i}", "cmr", str(10 + i), color_identity=["R"], edhrec_rank=i + 1, **LEGAL) for i in range(70))]


@pytest.fixture
def table_client(client):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, CARDS + MORE)
    conn.close()
    return client


def build(client, *extra, mountains=29, goblins=70, name="Goblins"):  # noqa: F811
    items = [("boss", 1), ("mountain", mountains), *((f"c{i}", 1) for i in range(goblins)), *extra]
    body = [{"oracle_id": "oracle-" + next(c["name"] for c in MORE if c["id"] == id), "card_id": id, "quantity": n,
             "finish": "nonfoil"} for id, n in items if n]
    done = client.post("/api/import", json={"items": body, "new_deck": name, "commander": ["oracle-Big Boss"]})
    assert done.status_code == 201, done.text
    return done.json()["deck_id"]


def fitted(deck):
    conn = db.connect()
    try:
        return table.own(conn, deck)
    finally:
        conn.close()


def size(deck):
    return len(deck["lead"]) + sum(n for n, _ in deck["cards"])


def test_a_good_deck_is_left_alone(table_client):
    deck = fitted(build(table_client))
    assert size(deck) == 100 and deck["notes"] == [] and deck["commander"] == "Big Boss"


def test_small_problems_are_solved_for_the_game(table_client):
    deck = fitted(build(table_client, mountains=30))
    assert size(deck) == 100 and deck["notes"] == ["Left out. Too many cards: 1 Mountain."]
    deck = fitted(build(table_client, ("banned", 1), ("blue", 1), ("c3", 1), mountains=27, name="Mixed"))
    assert size(deck) == 100
    assert deck["notes"] == [
        "Left out. Not legal in Commander: Broken Rock.", "Left out. Not the colors of the commander: Blue Thing.",
        "Left out. Only one copy is allowed: Goblin 3.", "Added 2 Mountain, to reach 100 cards."]
    assert table_client.get("/api/collection/stats").json()["cards"] == 101 + 101  # The collection is the same.


def test_what_cannot_be_played(table_client):
    build(table_client, mountains=1, goblins=20)
    add(table_client, card_id="aether", deck="Loose")
    decks = {d["name"]: d for d in table_client.get("/api/game/decks").json()["decks"]}
    assert "has 22 cards" in decks["Goblins"]["problem"] and "no commander" in decks["Loose"]["problem"]


@pytest.mark.parametrize("text", [
    "Commander\n1 Big Boss\n\nDeck\n29 Mountain\n1 Goblin 1\n\nMaybeboard\n4 Blue Thing",
    "1 Big Boss (CMR) 1\n29 Mountain (CMR) 2\n1 Goblin 1",
    "29 Mountain\n1 Goblin 1\n1 Big Boss",
])
def test_reading_a_pasted_deck(table_client, text):
    read = table_client.post("/api/game/lists/read", json={"text": text}).json()
    assert read["total"] == 31 and [c["name"] for c in read["candidates"]] == ["Big Boss"]
    assert read["commander"] == ([] if text.startswith("29") else ["oracle-Big Boss"])  # Not guessed at the end.
    assert read["problems"] == []


def test_the_commander_in_the_sideboard(table_client):
    goblins = "\n".join(f"1 Goblin {i}" for i in range(70))
    read = table_client.post("/api/game/lists/read", json={"text": f"{goblins}\n29 Mountain\n\nSIDEBOARD:\n1 Big Boss"}).json()
    assert read["total"] == 100 and read["commander"] == ["oracle-Big Boss"]
    saved = table_client.post("/api/game/lists", json={"name": "Friend", "commander": read["commander"], "cards": read["cards"]})
    assert saved.status_code == 201
    [mine] = table_client.get("/api/game/decks").json()["lists"]
    assert (mine["name"], mine["total"], mine["notes"]) == ("Friend", 100, [])
    bad = {"name": "Short", "commander": read["commander"], "cards": read["cards"][:5]}
    assert table_client.post("/api/game/lists", json=bad).status_code == 422
    assert len(table_client.get("/api/game/decks").json()["lists"]) == 1  # Not saved.
    assert table_client.delete(f"/api/game/lists/{mine['id']}").status_code == 204


def test_the_file_for_forge(table_client):
    deck = fitted(build(table_client, ("split", 1), mountains=28))
    names = frozenset({"Big Boss", "Mountain", "Fire // Ice", *(f"Goblin {i}" for i in range(70))})
    sets = {"cmr": ("CM1", {("1", "Big Boss"), ("5", "Fire // Ice")})}
    lines = table.written(deck, "mtgDB 1 Goblins", names, sets).splitlines()
    assert lines[:4] == ["[metadata]", "Name=mtgDB 1 Goblins", "[Commander]", "1 Big Boss|CM1|[1]"]
    assert "28 Mountain" in lines and "1 Fire // Ice|CM1|[5]" in lines
    assert table.forge_name(frozenset({"Delver"}), {"name": "Delver // Bug"}) == "Delver"


def test_starting_without_the_engine(table_client):
    deck = build(table_client)
    assert table_client.get("/api/game").json()["installed"] is False
    answer = table_client.post("/api/game", json={"deck": deck, "rivals": [{"kind": "surprise"}]})
    assert answer.status_code == 409 and "not installed" in answer.json()["detail"]


def test_choosing_the_opponents(table_client, monkeypatch):
    mine, other = build(table_client), build(table_client, name="Others")
    monkeypatch.setattr(game, "known", lambda: (frozenset(c["name"] for c in MORE), {}))
    index = [{"file": f"P{i}", "name": f"Precon {i}", "type": "Commander Deck"} for i in range(2)]
    monkeypatch.setattr(precons, "_index", lambda conn: index)
    rows = [("commander", "boss", 1), ("mainBoard", "mountain", 29), *(("mainBoard", f"c{i}", 1) for i in range(70))]

    def get(path):
        boards: dict = {"name": path.replace("decks/P", "Precon ").replace(".json", "")}
        for board, id, n in rows:
            boards.setdefault(board, []).append(
                {"name": id, "count": n, "setCode": "CMR", "number": "1", "identifiers": {"scryfallId": id}})
        return json.dumps({"data": boards}).encode()
    monkeypatch.setattr(precons, "_get", get)
    started = {}
    monkeypatch.setattr(game, "start", lambda decks, style: started.update(decks=[d["name"] for d in decks], style=style))
    answer = table_client.post("/api/game", json={"deck": mine, "style": "Hard", "rivals": [
        {"kind": "surprise"}, {"kind": "precon", "file": "P1"}, {"kind": "deck", "id": other}]})
    assert answer.status_code == 202, answer.text
    assert started == {"decks": ["Goblins", "Precon 0", "Precon 1", "Others"], "style": "Hard"}


def test_only_on_this_pc(table_client):
    far = {"x-forwarded-for": "100.1.1.1"}
    assert table_client.get("/api/game", headers=far).status_code in (401, 403)


def test_names_of_the_seats():
    used = {"you"}
    names = [game._seat_name(n, used) for n in ("Elven Empire", "Elven Empire", "A very long name for a deck of cards")]
    assert names == ["Elven Empire", "Elven Empire 2", "A very long name for a d"]


def test_a_guess_never_is_the_cover_of_a_pack(table_client):
    cover = card("cover", "Goblin 1", "fmsc", "55", layout="front_card", type_line="Card", released_at="2026-06-26")
    conn = db.connect()
    catalog.import_cards(conn, [*CARDS, cover])
    assert not conn.execute("SELECT 1 FROM cards WHERE id = 'cover'").fetchone()
    # A copy guessed before this was known.
    columns = [r["name"] for r in conn.execute("PRAGMA table_info(cards)")]
    old = dict(conn.execute("SELECT * FROM cards WHERE id = 'c1'").fetchone())
    old |= {"id": "cover", "oracle_id": "oracle-cover", "layout": "front_card", "set_code": "fmsc", "collector_number": "55"}
    conn.execute(f"INSERT INTO cards VALUES ({', '.join(':' + c for c in columns)})", old)
    conn.execute("INSERT INTO collection (card_id, quantity, finish, condition, lang, confirmed) VALUES ('cover', 1, 'nonfoil', 'NM', 'en', 0)")
    conn.commit()
    catalog.import_cards(conn, CARDS)
    conn.close()
    assert [i["card_id"] for i in table_client.get("/api/collection").json()["items"]] == ["c1"]


def test_forge_cards_are_read_once(tmp_path):
    import zipfile
    (tmp_path / "cardsfolder").mkdir()
    (tmp_path / "editions").mkdir()
    with zipfile.ZipFile(tmp_path / "cardsfolder" / "cardsfolder.zip", "w") as scripts:
        scripts.writestr("f/fire_ice.txt", "Name:Fire\nAlternateMode:Split\n\nALTERNATE\n\nName:Ice\n")
        scripts.writestr("d/delver.txt", "Name:Delver\nAlternateMode:DoubleFaced\n\nALTERNATE\n\nName:Bug\n")
    (tmp_path / "editions" / "X.txt").write_text(
        "[metadata]\nCode=XX\nScryfallCode=XXS\n\n[cards]\n1 M Fire // Ice @Somebody\n2a U Delver\n", "utf-8")
    kept = tmp_path / "kept.json"
    for _ in range(2):
        table.forge_cards.cache_clear()
        names, sets = table.forge_cards(tmp_path, kept)
        assert names == {"Fire // Ice", "Delver"}
        assert sets == {"xxs": ("XX", {("1", "Fire // Ice"), ("2a", "Delver")})}
    table.forge_cards.cache_clear()
