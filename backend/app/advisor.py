"""The deck advisor: questions answered by the Claude that is installed on this PC.

It uses the owner's own Claude plan. It never uses an API key, and it stops if the plan's included
use has run out and Claude would go on with paid credits. Claude gets text and gives text back:
no tools, no files, none of the settings of this PC.
"""

import json
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import time
from collections.abc import Iterator
from pathlib import Path

from . import collection, db
from .text import normalize

PLACE = Path.home() / ".local" / "bin" / "claude.exe"
MODEL = "sonnet"  # The newest one. 'opus' thinks more and spends the plan faster.
LONGEST = 300  # seconds
MAX_OTHERS = 1200  # Names of other owned cards that are sent.
CARD = re.compile(r"\[\[([^\[\]\n]{1,150})\]\]")
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
SYSTEM = """You are the deck advisor inside mtgDB, a personal Magic: The Gathering catalog. \
You help its owner with strategy: how a deck works, what to add or cut, combos, mana and matchups.

Answer in the language of the last question. Be concrete and brief: give your recommendation first, then the reasons. \
Say how many cards go in and out so that the deck keeps its size. Prefer cards the owner already has, and say when a \
card has to be bought or taken from another deck. Respect the rules of the format: in Commander, 100 cards with the \
commander, one copy of each except basic lands, only the colors of the commander.

The data in <collection> is right about what the owner has. Base what you say about a card on its rules text when it \
is given. If you are not sure what a card does, say so and do not guess.

Write every card name in English inside double brackets, like [[Sol Ring]], and nothing else inside brackets. \
Format with short paragraphs, '## ' headings, '- ' lists and **bold** only. No tables, no links, no code."""

_lock = threading.Lock()
_running: subprocess.Popen | None = None
_stopped = False
_checked = 0.0


class Failed(Exception):
    """Claude cannot answer. `code` tells the interface which help to show."""

    def __init__(self, code: str, text: str):
        super().__init__(text)
        self.code = code


def _program() -> str | None:
    return shutil.which("claude") or (str(PLACE) if PLACE.exists() else None)


def _environment() -> dict[str, str]:
    """Without anything that would make Claude charge an API account instead of using the plan."""
    return {k: v for k, v in os.environ.items()
            if k == "CLAUDE_CONFIG_DIR" or not k.upper().startswith(("ANTHROPIC", "CLAUDE"))}


def _folder() -> Path:
    """An empty folder, so that there is nothing around for Claude to read."""
    folder = db.DATA_DIR / "advisor"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _status() -> dict:
    try:
        done = subprocess.run([_program(), "auth", "status"], stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=20, env=_environment(), cwd=_folder(), creationflags=NO_WINDOW)
        found = json.loads(done.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return {}
    return found if isinstance(found, dict) else {}


def check() -> None:
    """Raises Failed unless Claude is here and signed in with a plan."""
    global _checked
    if not _program():
        raise Failed("install", "Claude is not installed on this PC.")
    if _checked and time.monotonic() - _checked < 600:
        return
    status = _status()
    if not status.get("loggedIn"):
        raise Failed("login", "Claude is not signed in on this PC.")
    if status.get("authMethod") != "claude.ai" or status.get("apiProvider", "firstParty") != "firstParty":
        raise Failed("login", "Claude is signed in with an account that charges for each question, so I did not ask. "
                              "Sign in with your Claude plan.")
    _checked = time.monotonic()


def sign_in() -> None:
    """Opens Claude's own sign-in, in a window of its own on this PC."""
    global _checked
    if not _program():
        raise Failed("install", "Claude is not installed on this PC.")
    _checked = 0.0
    subprocess.Popen([_program(), "auth", "login", "--claudeai"], env=_environment(), cwd=_folder(),
                     creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))


def _rows(conn: sqlite3.Connection, where: str, *args) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT c.oracle_id, MAX(c.name) AS name, MAX(c.type_line) AS type_line, MAX(c.mana_cost) AS mana_cost, "
        "MAX(c.oracle_text) AS oracle_text, MAX(c.power) AS power, MAX(c.toughness) AS toughness, "
        "SUM(e.quantity) AS copies FROM collection e JOIN cards c ON c.id = e.card_id "
        f"WHERE {where} GROUP BY c.oracle_id ORDER BY MAX(c.name)", args).fetchall()


def _describe(conn: sqlite3.Connection, deck_id: int | None) -> str:
    """What the owner has. The deck they ask about, with its rules text; the rest, only names."""
    parts = []
    for deck in collection.decks(conn):
        row = conn.execute("SELECT id, commander FROM decks WHERE id = ?", (deck["id"],)).fetchone()
        leaders = collection.commanders(conn, row)
        cards = _rows(conn, "e.deck_id = ?", deck["id"])
        chief = ", ".join(c["name"] for c in cards if c["oracle_id"] in leaders) or "not chosen"
        head = f"{deck['name']} ({deck['cards']} cards, commander: {chief})"
        if deck["id"] == deck_id:
            lines = [" | ".join(filter(None, (
                f"{c['copies']} {c['name']}", c["mana_cost"], c["type_line"],
                f"{c['power']}/{c['toughness']}" if c["power"] else "", " ".join(c["oracle_text"].split())))) for c in cards]
            parts.insert(0, "\n".join([f"THE DECK THEY ASK ABOUT: {head}", *lines]))
        else:
            names = [f"{c['copies']} {c['name']}" if c["copies"] > 1 else c["name"] for c in cards]
            parts.append(f"DECK: {head}\n" + "; ".join(names))
    singles = _rows(conn, "e.deck_id IS NULL")
    if singles:
        more = f"; and {len(singles) - MAX_OTHERS} more" if len(singles) > MAX_OTHERS else ""
        parts.append("CARDS IN NO DECK, FREE TO USE:\n" + "; ".join(c["name"] for c in singles[:MAX_OTHERS]) + more)
    else:
        parts.append("They have no cards outside their decks.")
    return "\n\n".join(parts)


def prompt(conn: sqlite3.Connection, deck_id: int | None, messages: list[dict]) -> str:
    *before, last = messages
    talk = "\n\n".join(f"{'OWNER' if m['from'] == 'you' else 'YOU'}: {m['text']}" for m in before)
    return "\n\n".join(filter(None, (
        f"<collection>\n{_describe(conn, deck_id)}\n</collection>",
        f"<conversation_so_far>\n{talk}\n</conversation_so_far>" if talk else "",
        f"The owner now asks:\n{last['text']}")))


def _start(text: str) -> subprocess.Popen:
    process = subprocess.Popen(
        [_program(), "-p", "--safe-mode", "--restricted", "--tools", "", "--strict-mcp-config",
         "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence", "--model", MODEL,
         "--system-prompt", SYSTEM, "--output-format", "stream-json", "--verbose", "--include-partial-messages"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env=_environment(), cwd=_folder(), creationflags=NO_WINDOW, encoding="utf-8", errors="replace")
    try:
        process.stdin.write(text)
        process.stdin.close()
    except OSError:
        pass  # It ended early, and its output says why.
    return process


def _failure(said: str) -> Failed:
    global _checked
    if re.search(r"authenticat|log ?in|sign in|oauth|401", said, re.I):
        _checked = 0.0
        return Failed("login", "Your Claude sign-in on this PC has expired.")
    if re.search(r"limit|429", said, re.I):
        return Failed("limit", f"Your Claude plan has reached its limit for now. Claude says: {said}")
    return Failed("other", f"Claude could not answer. It says: {said or 'nothing'}")


def _read(lines) -> Iterator[str]:
    """The text of the answer, as it is written."""
    finished = False
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        kind = event.get("type")
        if kind == "system" and event.get("subtype") == "init" and event.get("apiKeySource", "none") != "none":
            raise Failed("login", "Claude would charge an API key for this, so I stopped it.")
        if kind == "rate_limit_event" and (event.get("rate_limit_info") or {}).get("isUsingOverage"):
            raise Failed("limit", "The included use of your plan has run out and Claude would go on with paid credits, "
                                  "so I stopped it.")
        if kind == "stream_event":
            delta = (event.get("event") or {}).get("delta") or {}
            if delta.get("type") == "text_delta":
                yield delta.get("text", "")
        elif kind == "result":
            finished = True
            if event.get("is_error"):
                raise _failure(str(event.get("result") or ""))
    if not finished:
        raise Failed("other", "Claude stopped before it finished. Ask again.")


def reserve() -> None:
    if not _lock.acquire(blocking=False):
        raise Failed("busy", "Claude is still answering another question.")


def answer(text: str) -> Iterator[str]:
    """Needs `reserve` first, and frees it at the end."""
    global _running, _stopped
    process = timer = None
    _stopped = False
    try:
        process = _running = _start(text)
        timer = threading.Timer(LONGEST, process.kill)
        timer.start()
        yield from _read(process.stdout)
    except Failed:
        if not _stopped:
            raise
    except OSError as error:
        raise Failed("other", "Claude could not start on this PC.") from error
    finally:
        if timer:
            timer.cancel()
        if process:
            process.kill()
            process.wait()
            process.stdout.close()
        _running = None
        _lock.release()


def stop() -> None:
    global _stopped
    if process := _running:
        _stopped = True
        process.kill()


def mentioned(conn: sqlite3.Connection, text: str, deck_id: int | None) -> dict:
    """The cards an answer names, checked against the real ones."""
    colors, inside = None, set()
    if deck_id and (deck := conn.execute("SELECT id, commander FROM decks WHERE id = ?", (deck_id,)).fetchone()):
        inside = {r["oracle_id"] for r in _rows(conn, "e.deck_id = ?", deck_id)}
        if leaders := collection.commanders(conn, deck):
            marks = ",".join("?" * len(leaders))
            colors = set("".join(r[0] for r in conn.execute(
                f"SELECT DISTINCT color_identity FROM cards WHERE oracle_id IN ({marks})", leaders))) | {"C"}
    cards, unknown, seen = [], [], set()
    for name in dict.fromkeys(CARD.findall(text)):
        found = conn.execute("SELECT oracle_id FROM names WHERE norm = ? ORDER BY lang LIMIT 1", (normalize(name),)).fetchone()
        if not found:
            unknown.append(name)
            continue
        oracle_id = found["oracle_id"]
        if oracle_id in seen:
            continue
        seen.add(oracle_id)
        card = dict(collection.default_printing(conn, oracle_id, "en"))
        note = "in this deck" if oracle_id in inside else ""
        if not note and colors is not None:
            if set(card["color_identity"]) - colors:
                note = "outside the deck's colors"
            elif ",commander," not in card["formats"]:
                note = "not legal in Commander"
        cards.append({
            **{k: card[k] for k in ("oracle_id", "name", "type_line", "set_name", "finishes", "image")},
            "card_id": card["id"], "note": note,
            "eur": card["eur"] if card["eur"] is not None else card["eur_foil"],
            "usd": card["usd"] if card["usd"] is not None else card["usd_foil"],
            "owned": conn.execute("SELECT COALESCE(SUM(e.quantity), 0) FROM collection e JOIN cards c ON c.id = e.card_id "
                                  "WHERE c.oracle_id = ?", (oracle_id,)).fetchone()[0]})
    cards.sort(key=lambda c: c["note"] == "in this deck")  # New ideas first.
    return {"cards": cards, "unknown": unknown}
