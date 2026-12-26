"""Commander games against the computer.

The rules and the opponents are those of Forge (https://github.com/Card-Forge/forge), a separate free
program. mtgDB writes the decks and starts it. Forge serves its own page, and the script in game_page.js,
which goes in it, sets the table: Forge only lets a page do that, never another program.
"""

import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
import zipfile
from pathlib import Path

from websockets.exceptions import WebSocketException
from websockets.sync.client import connect

from . import db, table

PORT = 36743
READY_IN = 120  # seconds
AWAY = 30 * 60  # A game nobody looks at closes after this.
STYLES = ("Cautious", "Default", "Reckless", "Hard", "Hardest")
NEEDS_JAVA = 17
HERE = Path(__file__).parent


class Failed(Exception):
    """The game could not start. The message says why."""


class _Game:
    def __init__(self, decks: list[dict], style: str):
        self.decks, self.style = decks, style  # The first deck is the person's.
        self.state, self.step, self.error = "starting", "Opening the game", None
        self.process: subprocess.Popen | None = None
        self.port, self.token = 0, ""
        self.seen = time.monotonic()
        self.stopped = False

    def alive(self) -> bool:
        return self.state == "starting" or (self.state == "ready" and self.process.poll() is None)


_game: _Game | None = None
_lock = threading.Lock()


def folder() -> Path:
    return Path(os.environ.get("MTGDB_FORGE_DIR") or db.DATA_DIR / "forge")


def _program() -> Path | None:
    return next(iter(sorted((folder() / "app").glob("forge-gui-web-*-jar-with-dependencies.jar"), reverse=True)), None)


def _java() -> int:
    """The version of Java on this PC, or 0."""
    if not (found := shutil.which("java")):
        return 0
    try:
        said = subprocess.run([found, "-version"], capture_output=True, text=True, timeout=15,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stderr
    except (OSError, subprocess.TimeoutExpired):
        return 0
    version = re.search(r'version "(\d+)', said)
    return int(version[1]) if version else 0


def state(looking: bool = False) -> dict:
    game = _game
    if game and looking:
        game.seen = time.monotonic()
    answer = {"installed": bool(_program()), "state": "none", "step": "", "error": None, "port": None, "token": None, "seats": []}
    if not game or game.stopped or (game.state == "ready" and not game.alive()):
        return answer
    return answer | {
        "state": game.state, "step": game.step, "error": game.error,
        "port": game.port if game.state == "ready" else None, "token": game.token if game.state == "ready" else None,
        "seats": [{k: d[k] for k in ("name", "image", "commander", "notes")} for d in game.decks]}


def known() -> tuple[frozenset, dict]:
    if not _program():
        raise Failed("The game engine is not installed on this PC. The README explains how to add it.")
    return table.forge_cards(folder() / "app" / "res", folder() / "mtgdb-cards.json")


def start(decks: list[dict], style: str) -> None:
    global _game
    names, sets = known()
    if (version := _java()) < NEEDS_JAVA:
        raise Failed(f"The game needs Java {NEEDS_JAVA} or newer. "
                     + (f"This PC has Java {version}." if version else "Java is not installed on this PC."))
    with _lock:
        if _game and not _game.stopped and _game.alive():
            raise Failed("There is already a game. Continue it, or end it first.")
        titles = _write(decks, names, sets)
        _game = _Game(decks, style)
        threading.Thread(target=_run, args=(_game, titles), daemon=True).start()


def stop() -> None:
    with _lock:
        if _game:
            _end(_game)


def _end(game: _Game) -> None:
    game.stopped = True
    if game.process and game.process.poll() is None:
        if os.name == "nt":
            # Oracle's "java" only opens the real one, which would stay open without it.
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(game.process.pid)], capture_output=True,
                           creationflags=subprocess.CREATE_NO_WINDOW)
        else:
            game.process.terminate()
        try:
            game.process.wait(10)
        except subprocess.TimeoutExpired:
            game.process.kill()


def _write(decks: list[dict], names: frozenset, sets: dict) -> list[str]:
    """Saves the decks where Forge looks for them. Those of the last game go away."""
    place = folder() / "user" / "decks" / "commander"
    place.mkdir(parents=True, exist_ok=True)
    for old in place.glob("mtgDB [1-4] *.dck"):
        old.unlink()
    titles = []
    for i, deck in enumerate(decks, 1):
        title = f"mtgDB {i} " + (re.sub(r"[^\w '-]+", " ", deck["name"]).strip()[:60] or "Deck")
        (place / f"{title}.dck").write_text(table.written(deck, title, names, sets), "utf-8")
        titles.append(title)
    return titles


def _page(game: _Game, program: Path, titles: list[str]) -> Path:
    """Forge's own page, with the table to set in it and the look of mtgDB."""
    place = folder() / "page"
    with zipfile.ZipFile(program) as jar:
        jar.extractall(place, [n for n in jar.namelist() if n.startswith("web/") and not n.endswith("/")])
    used = {"you"}
    seats = [{"deck": title, "name": _seat_name(deck["name"], used)} for title, deck in zip(titles, game.decks)]
    script = (HERE / "game_page.js").read_text("utf-8")
    setup = json.dumps({"seats": seats, "style": game.style}, ensure_ascii=True)
    (place / "web" / "js" / "mtgdb.js").write_text(script.replace("/*GAME*/ null", setup), "utf-8")
    index = place / "web" / "index.html"
    html = index.read_text("utf-8")
    if html.count('src="js/app.js"') != 1 or html.count("</head>") != 1:
        raise Failed("This version of the game engine is different from the one mtgDB knows.")
    style = f"<style>{(HERE / 'game_page.css').read_text('utf-8')}</style>\n</head>"
    index.write_text(html.replace('src="js/app.js"', 'src="js/mtgdb.js"').replace("</head>", style), "utf-8")
    return place / "web"


def _free_port() -> int:
    for port in (PORT, 0):
        with socket.socket() as probe:
            try:
                probe.bind(("0.0.0.0", port))
                return probe.getsockname()[1]
            except OSError:
                continue
    raise Failed("No free connection was found for the game.")


def _run(game: _Game, titles: list[str]) -> None:
    try:
        _launch(game, titles)
        keeper = connect(f"ws://127.0.0.1:{game.port}/ws?token={game.token}&client=mtgdb-{secrets.token_hex(8)}",
                         max_size=None, open_timeout=15, ping_interval=None, proxy=None)
        game.seen = time.monotonic()
        game.state, game.step = "ready", ""
        threading.Thread(target=_keep, args=(game, keeper), daemon=True).start()
    except (Failed, OSError, WebSocketException, zipfile.BadZipFile, ValueError) as error:
        if not game.stopped:
            game.error = str(error) if isinstance(error, Failed) else f"The game could not start ({error})."
            _end(game)
            game.stopped, game.state = False, "failed"  # Still shown, so that the person can read it.


def _launch(game: _Game, titles: list[str]) -> None:
    program = _program()
    app = program.parent
    for kind in ("user", "cache"):
        (folder() / kind).mkdir(exist_ok=True)
    (app / "forge.profile.properties").write_text(
        "".join(f"{kind}Dir={(folder() / kind).as_posix()}/\n" for kind in ("user", "cache")), "utf-8")
    game.port = _free_port()
    command = [
        shutil.which("java"), "-Xmx3g", "-Dfile.encoding=UTF-8", "-Dio.netty.tryReflectionSetAccessible=true",
        "-Djava.awt.headless=true", "-Dsentry.enabled=false", "-Dforge.web.noBrowser=true",
        f"-Dforge.web.port={game.port}", f"-Dforge.web.pageDir={_page(game, program, titles)}", "-jar", program.name]
    with (folder() / "mtgdb.log").open("wb") as log:
        game.process = subprocess.Popen(command, cwd=app, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    game.step = "Reading the rules of every card"
    until = time.monotonic() + READY_IN
    while True:
        if game.stopped:
            _end(game)
            raise Failed("The game was cancelled.")
        if game.process.poll() is not None:
            raise Failed("The game engine closed by itself. Its messages are in mtgdb.log, in the forge folder.")
        if time.monotonic() > until:
            raise Failed("The game engine took too long to start. Try again.")
        try:
            socket.create_connection(("127.0.0.1", game.port), 1).close()
            break
        except OSError:
            time.sleep(0.4)
    saved = (folder() / "user" / "preferences" / "server.preferences").read_text("utf-8")
    if not (token := re.search(r"^WEB_JOIN_TOKEN=(\S+)", saved, re.M)):
        raise Failed("The game engine did not give a key to enter.")
    game.token = token[1]


def _seat_name(name: str, used: set[str]) -> str:
    """Opponents carry the name of their deck, which has to be short and different."""
    short, n = name[:24].strip(), 1
    while short.lower() in used:
        n += 1
        short = f"{name[:20].strip()} {n}"
    used.add(short.lower())
    return short


def _keep(game: _Game, socket) -> None:
    """Forge closes when nobody is connected. This keeps the game while mtgDB is open, but not forever."""
    try:
        with socket:
            while not game.stopped and time.monotonic() - game.seen < AWAY:
                try:
                    socket.recv(timeout=20)
                except TimeoutError:
                    continue
    except (OSError, WebSocketException):
        pass
