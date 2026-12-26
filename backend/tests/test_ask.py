import sqlite3

import pytest

from app import ask, catalog, db
from app.finder import CardQuery, find
from test_api import add, card, client  # noqa: F401

CARDS = [
    card("elf", "Llanowar Elves", "m19", "314", eur="0.30", type_line="Creature — Elf Druid",
         colors=["G"], power="1", toughness="1", oracle_text="{T}: Add {G}.", oracle_id="elf"),
    card("knight", "Serra Knight", "40k", "2", eur="3", type_line="Creature — Human Knight",
         colors=["W"], keywords=["Flying", "Vigilance"], power="4", toughness="4", cmc=5,
         rarity="rare", set_name="Warhammer 40,000 Commander", oracle_id="knight"),
    card("goyf", "Star Goyf", "fut", "3", type_line="Creature — Lhurgoyf", colors=["G"],
         power="*", toughness="1+*", oracle_id="goyf", legalities={"modern": "legal"}),
    card("ponder", "Ponder", "m10", "68", eur="2", type_line="Sorcery", colors=["U"],
         rarity="uncommon", cmc=1, oracle_text="Draw a card.", oracle_id="ponder"),
    card("ponder2", "Ponder", "m12", "73", eur="4", type_line="Sorcery", colors=["U"],
         rarity="uncommon", cmc=1, released_at="2021-01-01", oracle_id="ponder"),
    card("bigblue", "Time Spill", "m12", "74", type_line="Sorcery", colors=["U", "R"],
         rarity="uncommon", cmc=3, oracle_id="bigblue"),
]


@pytest.fixture
def conn(client):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, CARDS)
    yield conn
    conn.close()


def search(conn, scope="all_cards", **filters):
    result = find(conn, CardQuery(scope=scope, **filters))
    return [i["card_id"] for i in result["items"]]


def test_filters(conn):
    assert search(conn, power_max=1) == ["elf"]  # '*' is not a number.
    assert search(conn, format="modern") == ["goyf"]
    assert search(conn, colors=["U"], color_match="exactly", types=[["Sorcery"]]) == ["ponder2"]
    assert search(conn, multicolor=True) == ["bigblue"]
    assert search(conn, text=[["draw a card", "nothing"]]) == ["ponder"]
    assert search(conn, price_min=3, price_max=3.5) == ["knight"]
    assert search(conn, keywords=[["Vigil"]]) == []
    assert search(conn, text=[["%"]]) == []


def test_collection_scope_only_finds_owned_cards(client, conn):  # noqa: F811
    add(client, card_id="elf", quantity=3, location="Green box")
    assert search(conn, "collection") == ["elf"]
    assert search(conn, "collection", location="green") == ["elf"]
    assert search(conn, "collection", types=[["Sorcery"]]) == []
    result = find(conn, CardQuery(scope="all_cards", types=[["Elf"]]))
    assert result["items"][0]["owned"] == 3


def asked(client, question):  # noqa: F811
    response = client.post("/api/ask", json={"question": question})
    assert response.status_code == 200, response.text
    body = response.json()
    return body["text"], [i["card_id"] for g in body["groups"] for i in g["items"]]


@pytest.mark.parametrize("question, expected", [
    ("give me the cards that are from the warhammer edition", ["knight"]),
    ("cartas de la edición de Warhammer 40k", ["knight"]),
    ("give me the elves", ["elf"]),
    ("dame los elfos", ["elf"]),
    ("blue sorceries that are uncommon and cost less than 3 of mana", ["ponder2"]),
    ("conjuros azules infrecuentes que cuesten menos de 3 de mana", ["ponder2"]),
    ("creatures with vigilance", ["knight"]),
    ("criaturas con vigilancia que vuelen", ["knight"]),
    ("creatures without flying", ["elf", "goyf"]),
    ("elves or knights", ["elf", "knight"]),
    ("4/4 creatures", ["knight"]),
    ("sorceries from 2021", ["ponder2"]),
    ("mono blue sorceries", ["ponder2"]),
    ("sorceries that are not red", ["ponder2"]),
    ("non-creature cards that draw cards", ["ponder"]),
    ("cards worth between 2.50 and 3,50 euros", ["knight"]),
    ("do you have llanowar elves", ["elf"]),
    ("green creatures legal in modern", ["goyf"]),
])
def test_questions(client, conn, monkeypatch, question, expected):  # noqa: F811
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    ask._vocabulary.cache_clear()
    # Nothing is owned, so every answer comes from all the cards that exist.
    assert asked(client, question)[1] == expected


def test_owned_cards_come_first(client, conn, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    ask._vocabulary.cache_clear()
    add(client, card_id="elf", quantity=2, location="Green box")
    text, _ = asked(client, "creatures")
    assert text == "2 cards found. I searched for: Creature."
    assert asked(client, "creatures I don't have")[1] == ["knight", "goyf"]
    assert asked(client, "creatures in the green box")[0].startswith("2 cards found")
    assert asked(client, "how may cards do i have in my collection?")[0] == "You have 2 cards, 1 different."
    for question in ("haw many cards are in this page", "cuantas cartas hay en esta pagina"):
        assert asked(client, question)[0] == "You have 2 cards, 1 different."
    assert asked(client, "how many elves do I have")[0].startswith("You have 2 cards, 1 different.")
    assert asked(client, "how much is my collection worth")[0] == "2 cards worth 0.60 euros in total."
    text, found = asked(client, "creaturs with vigilence that exist")
    assert found == ["knight"] and "I read vigilence as vigilance." in text
    assert "I did not understand: zzgx" in asked(client, "zzgx elves")[0]
    assert asked(client, "zzgx")[1] == []


def test_old_databases_get_the_new_columns(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DATA_DIR", tmp_path)
    old = db.SCHEMA.split("    oracle_text TEXT")[0].rstrip().rstrip(",") + ");"
    conn = sqlite3.connect(tmp_path / "mtgdb.db")
    conn.executescript(old + "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
                       "INSERT INTO meta VALUES ('prices_updated_at', 'x'), ('full_updated_at', 'y');")
    conn.close()
    db.init()
    conn = db.connect()
    assert conn.execute("SELECT oracle_text, artist FROM cards").fetchall() == []
    assert db.get_meta(conn, "prices_updated_at") is None  # Will refresh and fill them.
    assert db.get_meta(conn, "full_updated_at") == "y"
    conn.close()


def test_questions_about_decks(client, conn, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    legal = {"legalities": {"commander": "legal"}}
    catalog.import_cards(conn, [
        card("lord", "Elf Lord", "set", "1", eur="9", type_line="Legendary Creature — Elf", colors=["G"],
             color_identity=["G"], oracle_id="lord", edhrec_rank=50, **legal),
        card("queen", "Elf Queen", "set", "2", type_line="Legendary Creature — Elf", colors=["G"],
             color_identity=["G"], oracle_id="queen", edhrec_rank=20, **legal),
        card("horn", "Horn", "set", "3", type_line="Artifact", colors=[], color_identity=[],
             oracle_text="Elf creatures you control get +1/+1.", oracle_id="horn", edhrec_rank=5, **legal),
        card("dark", "Dark Elf", "set", "4", type_line="Creature — Elf", colors=["B"], color_identity=["B"],
             oracle_id="dark", edhrec_rank=1, **legal),
        card("sword", "Sword", "set", "5", type_line="Artifact", colors=[], color_identity=[],
             oracle_id="sword", edhrec_rank=2, **legal),
        *[card(f"e{n}", f"Elf {n}", "set", f"1{n}", type_line="Creature — Elf", colors=["G"], color_identity=["G"],
               oracle_id=f"e{n}", eur="1", **legal) for n in range(3)]])
    ask._vocabulary.cache_clear()
    deck = add(client, card_id="lord", deck="Elvessss")["deck_id"]
    for n in range(3):
        add(client, card_id=f"e{n}", deck="Elvessss")
    assert asked(client, "hello")[0].startswith("Hello!") and "Elvessss" in asked(client, "hola")[0]
    for question in ("what is my most expensive card", "cual es mi carta mas cara"):
        assert asked(client, question)[0] == "Your most expensive card is Elf Lord: 9.00 euros, in Elvessss."
    assert "no commander chosen yet" in asked(client, "who is the commander of elvessss")[0]
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["lord"]})
    for question in ("who is the commander of Elvessss?", "commander of my elves deck", "who are my commanders"):
        assert asked(client, question)[0] == "The commander of Elvessss is Elf Lord."
    assert asked(client, "cards in my elves deck")[0].startswith("4 cards found. I searched for: deck: Elvessss")
    # Of its type or about it, in its colors, not in it, and the most played first.
    for question in ("what can i add to my elves deck", "que cartas puedo meter en elvessss",
                     "recommend cards for my elves deck", "cards that go well with elf lord"):
        assert asked(client, question)[1][:2] == ["horn", "queen"], question
        assert "dark" not in asked(client, question)[1]
    assert asked(client, "best artifacts for my elves deck")[1] == ["sword", "horn"]
    assert asked(client, "best commander for elves")[1] == ["queen", "lord"]
    assert asked(client, "best commander for elves that i own")[1] == ["lord"]
    assert "Tell me what for" in asked(client, "what do you recommend")[0]
    add(client, oracle_id="sword")
    assert asked(client, "cards missing edition")[1] == ["sword"]
    assert "Tell me what for" in asked(client, "recommend me something")[0]
    assert asked(client, "what is missing in my elves deck")[1][:2] == ["horn", "queen"]
    # The best card in a deck is one of its own.
    text, found = asked(client, "what is the best card in Elvessss")
    assert text == "These are the most played in Commander in Elvessss." and found[0] == "lord" and len(found) == 4
    assert "I did not understand: zzgx" in asked(client, "best zzgx for my elves deck")[0]
    with conn:
        conn.execute("UPDATE cards SET played = '', oracle_text = 'Untap itself.' WHERE oracle_id = 'sword'")
    # Few elves, so popular cards follow; 'itself' is not an elf.
    groups = client.post("/api/ask", json={"question": "what can i add to my elves deck"}).json()["groups"]
    assert [g["title"] for g in groups] == ["Suggestions", "Popular in these colors"]
    assert "sword" not in [i["card_id"] for i in groups[0]["items"]]
    with conn:
        conn.execute("UPDATE cards SET played = ''")
    assert "most played" not in asked(client, "what can i add to my elves deck")[0]


def test_what_to_cut(client, conn, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ask, "MIN_CARDS", 1)
    monkeypatch.setattr(ask.replies, "SIZE", 5)
    extra = {"legalities": {"commander": "legal"}, "color_identity": ["G"], "colors": ["G"]}
    elf = {**extra, "type_line": "Legendary Creature — Elf"}
    catalog.import_cards(conn, [
        card("lord", "Elf Lord", "set", "1", oracle_id="lord", edhrec_rank=9000, **elf),
        *[card(f"e{n}", f"Elf {n}", "set", f"1{n}", oracle_id=f"e{n}", edhrec_rank=8000 + n, **elf) for n in range(3)],
        card("known", "Known Spell", "set", "5", oracle_id="known", edhrec_rank=3, **extra),
        card("rare", "Odd Spell", "set", "6", oracle_id="rare", edhrec_rank=700, **extra)])
    ask._vocabulary.cache_clear()
    deck = 0
    for name in ("lord", "e0", "e1", "e2", "known"):
        deck = add(client, card_id=name, deck="Green")["deck_id"]
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["lord"]})
    question = "since i have two commander deck with 101 and there can only be 100, which one would you recommend to cut"
    assert "None of your decks" not in asked(client, "what should i cut from my green deck")[0]
    odd = add(client, card_id="rare", deck="Green")
    # The least played that is not an elf, and never the commander.
    for text in (question, "what should i remove from my green deck", "que carta quito de mi mazo green"):
        answer, found = asked(client, text)
        assert "Green has 6 cards, 1 too many. I would cut Odd Spell: it is not about Elves" in answer, answer
        assert found == ["rare", "known", "e2", "e1", "e0"]
    # A copy too many goes first.
    assert client.post("/api/collection/remove", json={"items": [{"id": odd["id"], "quantity": 1}]}).json() == {"cards": 1}
    add(client, card_id="known", deck="Green")
    answer, found = asked(client, question)
    assert "Green has 6 cards, 1 too many." in answer
    assert "I would cut Known Spell: there are 2 copies and only 1 is allowed." in answer and found[0] == "known"
    client.post("/api/decks", json={"name": "Other"})
    monkeypatch.setattr(ask.replies, "SIZE", 50)
    add(client, card_id="e0", deck="Other")
    assert "None of your decks has more than 50" in asked(client, question)[0]
