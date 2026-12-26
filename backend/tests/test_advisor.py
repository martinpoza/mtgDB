import json
import sys

import pytest

from app import advisor, catalog, db
from test_api import add, card, client  # noqa: F401

LEGAL = {"legalities": {"commander": "legal"}}
CARDS = [
    card("lord", "Elf Lord", "set", "1", type_line="Legendary Creature — Elf", color_identity=["G"],
         oracle_text="Other Elves get +1/+1.", oracle_id="lord", **LEGAL),
    card("ring", "Sol Ring", "set", "2", eur="1", type_line="Artifact", color_identity=[], oracle_id="ring", **LEGAL),
    card("bolt", "Red Bolt", "set", "3", type_line="Instant", color_identity=["R"], oracle_id="bolt", **LEGAL),
]
# Stands in for Claude: says what it was given, or whatever the test wants.
FAKE = """
import json, os, sys
said = sys.stdin.read()
json.dump({"args": sys.argv[1:], "said": said, "env": dict(os.environ)}, open("seen.json", "w"))
for line in open("script.jsonl", encoding="utf-8"):
    print(line, flush=True, end="")
"""


def text(piece):
    return {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": piece}}}


DONE = {"type": "result", "is_error": False, "result": "x"}


@pytest.fixture
def claude(client, tmp_path, monkeypatch):  # noqa: F811
    conn = db.connect()
    catalog.import_cards(conn, CARDS)
    conn.close()
    (tmp_path / "fake.py").write_text(FAKE)
    real = advisor.subprocess.Popen
    monkeypatch.setattr(advisor, "_program", lambda: "claude")
    monkeypatch.setattr(advisor, "_checked", 0.0)
    monkeypatch.setattr(advisor, "_status", lambda: status)
    monkeypatch.setattr(advisor.subprocess, "Popen", lambda args, **more: real(
        [sys.executable, str(tmp_path / "fake.py"), *args[1:]], **more))
    status = {"loggedIn": True, "authMethod": "claude.ai", "apiProvider": "firstParty"}

    class Claude:
        login = status

        def says(self, *events):
            (advisor._folder() / "script.jsonl").write_text("\n".join(map(json.dumps, events)) + "\n", encoding="utf-8")

        def seen(self):
            return json.loads((advisor._folder() / "seen.json").read_text())

        def ask(self, question="Why?", deck=None, before=()):
            sent = {"deck": deck, "messages": [*before, {"from": "you", "text": question}]}
            response = client.post("/api/advisor", json=sent)
            assert response.status_code == 200, response.text
            return [json.loads(line) for line in response.text.splitlines()]

    return Claude()


def test_answers_about_a_deck(client, claude, monkeypatch):  # noqa: F811
    monkeypatch.setenv("ANTHROPIC_API_KEY", "must not be used")
    monkeypatch.setenv("CLAUDE_CODE_USE_BEDROCK", "1")
    deck = add(client, card_id="lord", deck="Elves")["deck_id"]
    client.put(f"/api/decks/{deck}/commander", json={"oracle_ids": ["lord"]})
    add(client, card_id="ring")
    claude.says(text("Add [[Sol Ring]], [[red bolt]] "), text("and [[Made Up]] to [[Elf Lord]]."), DONE)
    first, second, last = claude.ask("¿Qué añado?", deck, [{"from": "you", "text": "Hi"}, {"from": "advisor", "text": "Hello"}])
    assert first["text"] + second["text"] == "Add [[Sol Ring]], [[red bolt]] and [[Made Up]] to [[Elf Lord]]."
    assert [(c["name"], c["owned"], c["note"]) for c in last["cards"]] == [
        ("Sol Ring", 1, ""), ("Red Bolt", 0, "outside the deck's colors"), ("Elf Lord", 1, "in this deck")]
    assert last["unknown"] == ["Made Up"]
    seen = claude.seen()
    assert "commander: Elf Lord" in seen["said"] and "Other Elves get +1/+1." in seen["said"]
    assert "FREE TO USE:\nSol Ring" in seen["said"] and "OWNER: Hi\n\nYOU: Hello" in seen["said"]
    # On the plan, never on a key, and with nothing it could do on this PC.
    assert not [k for k in seen["env"] if k.upper().startswith(("ANTHROPIC", "CLAUDE"))]
    assert seen["args"][seen["args"].index("--tools") + 1] == ""


def test_never_costs_more(claude):
    claude.says({"type": "system", "subtype": "init", "apiKeySource": "user"}, text("Paid"), DONE)
    assert "API key" in claude.ask()[0]["error"]
    claude.says({"type": "rate_limit_event", "rate_limit_info": {"isUsingOverage": True}}, text("Paid"), DONE)
    error = claude.ask()[0]
    assert error["code"] == "limit" and "paid credits" in error["error"]
    advisor._checked = 0.0
    claude.login["authMethod"] = "api_key"
    error = claude.ask()[0]
    assert error["code"] == "login" and "charges" in error["error"]


def test_says_what_is_wrong(client, claude, monkeypatch):  # noqa: F811
    for said, code in (("Failed to authenticate: run claude auth login", "login"),
                       ("You've hit your limit, resets 3pm", "limit"), ("Overloaded", "other")):
        claude.says({"type": "result", "is_error": True, "result": said})
        assert claude.ask()[0]["code"] == code
    claude.says(text("Half"))
    assert [*claude.ask()[0], claude.ask()[1]["code"]] == ["text", "other"]
    claude.says(text("Fine"), DONE)
    assert claude.ask()[0] == {"text": "Fine"}  # Free again after each failure.
    advisor.reserve()
    assert claude.ask()[0]["code"] == "busy"
    advisor._lock.release()
    monkeypatch.setattr(advisor, "_program", lambda: None)
    assert claude.ask()[0]["code"] == "install"
    assert client.post("/api/advisor", json={"deck": 99, "messages": [{"from": "you", "text": "a"}]}).status_code == 404


def test_signing_in_is_only_for_this_pc(client, claude):  # noqa: F811
    away = {"x-forwarded-for": "100.1.1.1"}
    assert client.post("/api/advisor/sign-in", headers=away).status_code in (401, 403)
    assert client.post("/api/advisor", json={"messages": [{"from": "you", "text": "a"}]}, headers=away).status_code == 401
