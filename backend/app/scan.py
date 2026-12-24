"""Recognises a card in a photo by reading its text. Runs on this PC; pictures are not kept."""

import re
import sqlite3
import threading

from . import db
from .text import normalize

MAX_SIDE = 1400
TITLE, SMALL_PRINT = 0.24, 0.17  # share of a framed card, from the top and from the bottom
GOOD = 86  # how alike a line and a name must be, out of 100
_engine = None
_lock = threading.Lock()  # One picture at a time: it already uses every core.
_names: dict = {}


class Unreadable(Exception):
    """The file is not a picture."""


def _reader():
    global _engine
    if _engine is None:
        from rapidocr import RapidOCR  # Slow to load, so only when it is needed.
        _engine = RapidOCR(params={
            "Global.log_level": "error", 
            "Det.limit_type": "max", "Det.limit_side_len": MAX_SIDE})
    return _engine


def prepare(conn: sqlite3.Connection) -> None:
    """Load what the first picture would have to wait for."""
    with _lock:
        _reader()
    _index(conn)


def _lines(content: bytes, framed: bool = False) -> list[dict]:
    import cv2
    import numpy as np

    picture = cv2.imdecode(np.frombuffer(content, np.uint8), cv2.IMREAD_COLOR) if content else None
    if picture is None:
        raise Unreadable
    height, width = picture.shape[:2]
    scale = MAX_SIDE / max(height, width)
    if scale < 1:
        picture = cv2.resize(picture, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    if framed:  # The card fills the picture, and only its title and small print matter.
        height = picture.shape[0]
        picture = np.vstack([picture[:int(height * TITLE)], picture[-int(height * SMALL_PRINT):]])
    with _lock:
        result = _reader()(picture, use_cls=not framed)  # Upside-down text, only where there can be any.
    if result.boxes is None:
        return []
    lines = [{"text": text, "y": float(box[:, 1].mean()), "x": float(box[:, 0].min()),
              "height": float(np.linalg.norm(box[3] - box[0])),
              "sideways": bool(len(text) > 3 and np.ptp(box[:, 1]) > np.ptp(box[:, 0]))}
             for box, text in zip(result.boxes, result.txts)]
    return sorted(lines, key=lambda line: line["y"])


def _squash(text: str) -> str:
    """The reader sometimes loses the spaces."""
    return normalize(text).replace(" ", "")


def _index(conn: sqlite3.Connection) -> dict:
    key = (str(db.DATA_DIR), db.get_meta(conn, "prices_updated_at"),
           conn.execute("SELECT COUNT(*) FROM names").fetchone()[0])
    if _names.get("key") != key:
        found: dict[str, list] = {}
        # Tokens last, so that a real card with the same name wins.
        for norm, oracle_id, lang in conn.execute(
                "SELECT n.norm, n.oracle_id, n.lang FROM names n JOIN cards c ON c.oracle_id = n.oracle_id "
                "GROUP BY n.norm, n.oracle_id ORDER BY MIN(c.layout IN ('token', 'double_faced_token', 'emblem')), "
                "n.lang"):
            found.setdefault(norm.replace(" ", ""), []).append((oracle_id, lang))
        _names.update(key=key, names=found, all=list(found))
    return _names


def _best_name(conn, lines: list[dict]) -> tuple[str, str, float, dict] | None:
    """The title: the first line from the top that is the name of a card."""
    from rapidfuzz import fuzz, process

    index = _index(conn)
    candidates = []
    for place, line in enumerate(lines):
        text = _squash(line["text"])
        # Mana costs are often read as digits or letters stuck to the end of the title.
        for version in {text, re.sub(r"\d+[a-z]?$", "", text)}:
            if len(version) < 3:
                continue
            if version in index["names"]:
                candidates.append((100.0, place, version, line))
            elif len(version) >= 5:
                match = process.extractOne(version, index["all"], scorer=fuzz.ratio, score_cutoff=GOOD)
                if match:
                    candidates.append((match[1], place, match[0], line))
    if not candidates:
        return None
    # The rules may name other cards, or keywords that are also cards. Those come lower and are smaller.
    tallest = max(line["height"] for line in lines)
    score, _, name, line = max(
        candidates, key=lambda c: c[0] - 6 * c[1] + 12 * min(c[3]["height"] / tallest, 1) + min(len(c[2]), 12) / 2)
    oracle_id, lang = index["names"][name][0]
    return oracle_id, lang, score, line


def _edition(conn, oracle_id: str, lines: list[dict], title: dict) -> tuple[sqlite3.Row | None, str | None]:
    """The printing, from the small print at the bottom. Also its language, if it says so."""
    below = [line["text"].upper() for line in lines if line["y"] > title["y"]][-8:]
    small = " ".join(below)
    words = set(re.findall(r"[A-Z0-9]+", small))
    # 'BLB•EN' is sometimes read as one word.
    codes = words | {code for code, _ in re.findall(r"\b([A-Z0-9]{3,5}?)(EN|ES|SP)\b", small)}
    numbers = {n.lstrip("0") for n in re.findall(r"\d{1,4}", small)}
    over = {n.lstrip("0") for n in re.findall(r"\b(\d{1,4})\s*/\s*\d{2,4}\b", small)}
    printings = conn.execute("SELECT * FROM cards WHERE oracle_id = ?", (oracle_id,)).fetchall()
    exact = [p for p in printings if p["set_code"].upper() in codes and p["collector_number"].lstrip("0") in numbers]
    if len(exact) != 1:  # Older cards only have '123/306'.
        by_number = [p for p in printings if p["collector_number"] in over]
        exact = exact if len(exact) == 1 else by_number
    if len(exact) != 1:
        return None, None
    mark = re.search(rf"\b{re.escape(exact[0]['set_code'].upper())}\W*(EN|ES|SP)\b", small)
    return exact[0], None if not mark else "en" if mark[1] == "EN" else "es"


def recognise(conn: sqlite3.Connection, content: bytes, framed: bool = False) -> dict | None:
    lines = _lines(content, framed)
    found = _best_name(conn, lines) if lines else None
    sideways = sum(line["sideways"] for line in lines) * 2 >= max(len(lines), 2)
    if framed and (sideways or not found and len(lines) >= 3):  # Like battles and split cards.
        lines = _lines(content)
        found = _best_name(conn, lines) if lines else None
    if not found:
        return None
    oracle_id, lang, score, title = found
    printing, printed = _edition(conn, oracle_id, lines, title)
    return {"oracle_id": oracle_id, "lang": printed or lang,
            "card_id": printing["id"] if printing else None, "score": round(score)}
