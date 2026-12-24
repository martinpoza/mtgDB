import cv2
import numpy as np
import pytest

from app import catalog, db, scan
from test_api import CARDS, add, card, client  # noqa: F401


def lines(*texts):
    return [{"text": t, "y": i * 50, "x": 0, "height": 30, "sideways": False} for i, t in enumerate(texts)]


@pytest.mark.parametrize("texts, name, printing, lang", [
    (("Lightning Bolt", "Instant", "deals 3 damage", "146/249 C", "M10 • EN Christopher Moeller"), "Lightning Bolt", "bolt-new", "en"),
    (("LightningBolt 1", "Instant", "0146", "M10EN"), "Lightning Bolt", "bolt-new", "en"),
    (("Relampago", "Instantaneo", "C 0146", "M10 • ES JAMES"), "Lightning Bolt", "bolt-new", "es"),
    (("Lightnlng Bolt", "Instant", "JAMES"), "Lightning Bolt", None, "en"),
    (("Aether Vial", "Put a Lightning Bolt", "91/165"), "Æther Vial", "aether", "en"),
])
def test_understanding_the_text(client, monkeypatch, texts, name, printing, lang):  # noqa: F811
    monkeypatch.setattr(scan, "_lines", lambda content, framed=False: lines(*texts))
    result = client.post("/api/scan", content=b"x").json()
    assert (result["name"], result["card_id"], result["lang"]) == (name, printing, lang)


def test_nothing_to_read(client, monkeypatch):  # noqa: F811
    assert client.post("/api/scan", content=b"not a picture").status_code == 422
    monkeypatch.setattr(scan, "_lines", lambda content, framed=False: lines("shopping list", "milk"))
    assert client.post("/api/scan", content=b"x").json() is None


def test_reading_a_real_picture(client):  # noqa: F811
    picture = np.full((1050, 750, 3), 235, np.uint8)
    cv2.putText(picture, "Lightning Bolt", (50, 90), cv2.FONT_HERSHEY_DUPLEX, 1.5, (20, 20, 20), 2, cv2.LINE_AA)
    cv2.putText(picture, "M10 - EN", (50, 1010), cv2.FONT_HERSHEY_DUPLEX, 0.9, (20, 20, 20), 1, cv2.LINE_AA)
    cv2.putText(picture, "146/249", (50, 965), cv2.FONT_HERSHEY_DUPLEX, 0.9, (20, 20, 20), 1, cv2.LINE_AA)
    content = cv2.imencode(".jpg", picture)[1].tobytes()
    assert client.get("/api/scan").status_code == 204
    result = client.post("/api/scan", params={"framed": True, "finish": "foil"}, content=content).json()
    assert (result["card_id"], result["finish"], result["eur"]) == ("bolt-new", "foil", 9)
