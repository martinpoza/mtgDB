import csv
import io
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import ask, catalog, collection, db, importer, precons
from .text import normalize

# "function" saves before answering, so the page can ask for the new totals at once.
Conn = Annotated[db.sqlite3.Connection, Depends(db.get_conn, scope="function")]
Finish = Literal["nonfoil", "foil", "etched"]
Condition = Literal["NM", "EX", "GD", "LP", "PL", "PO"]  # Cardmarket grades below Mint
Lang = Literal["en", "es"]


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init()
    catalog.update_if_stale()
    yield
    catalog.stop_update()


app = FastAPI(title="mtgDB", lifespan=lifespan)


class NewEntry(BaseModel):
    """Give card_id for an exact printing, or oracle_id if only the name is known."""

    card_id: str | None = None
    oracle_id: str | None = None
    quantity: int = Field(1, ge=1, le=9999)
    finish: Finish | None = None
    condition: Condition = "NM"
    lang: Lang = "en"
    location: str = Field("", max_length=100)
    deck: str = Field("", max_length=100)  # Created if there is none with this name.
    notes: str = Field("", max_length=2000)


class EntryChanges(BaseModel):
    card_id: str | None = None
    quantity: int | None = Field(None, ge=1, le=9999)
    finish: Finish | None = None
    condition: Condition | None = None
    lang: Lang | None = None
    location: str | None = Field(None, max_length=100)
    deck: str | None = Field(None, max_length=100)  # '' takes it out of its deck.
    deck_copies: int | None = Field(None, ge=1)  # How many change deck. All, if not given.
    notes: str | None = Field(None, max_length=2000)
    confirmed: bool | None = None


def pick_finish(card, wanted: str | None) -> str:
    available = card["finishes"].split(",")
    if wanted is None:
        return "nonfoil" if "nonfoil" in available else available[0]
    if wanted not in available:
        raise HTTPException(422, f"This printing does not exist in {wanted}")
    return wanted


def find_card(conn, card_id: str):
    card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
    if not card:
        raise HTTPException(404, "Card not found")
    return card


@app.get("/api/status")
def status(conn: Conn):
    return {
        **catalog.state,
        "printings": conn.execute("SELECT COUNT(*) FROM cards").fetchone()[0],
        "prices_updated_at": db.get_meta(conn, "prices_updated_at"),
    }


@app.post("/api/catalog/update", status_code=202)
def update_catalog(kind: Literal["full", "prices"] = "prices"):
    if not catalog.start_update(kind):
        raise HTTPException(409, "An update is already running")
    return catalog.state


@app.get("/api/cards/names")
def card_names(conn: Conn, q: str, limit: int = Query(12, ge=1, le=50)):
    """Autocomplete over English and Spanish names."""
    norm = normalize(q)
    if not norm:
        return []
    # normalize() keeps '_', which LIKE would treat as a wildcard.
    like = norm.replace("_", "\\_")
    rows = conn.execute(
        """
        SELECT oracle_id, display, lang, MIN(
            CASE WHEN norm = :q THEN 0 WHEN norm LIKE :like || '%' ESCAPE '\\' THEN 1
                 WHEN norm LIKE '% ' || :like || '%' ESCAPE '\\' THEN 2 ELSE 3 END
            * 1000 + length(norm)) AS rank
        FROM names WHERE norm LIKE '%' || :like || '%' ESCAPE '\\'
        GROUP BY oracle_id ORDER BY rank, display LIMIT :limit
        """,
        {"q": norm, "like": like, "limit": limit},
    ).fetchall()
    results = []
    for row in rows:
        card = collection.default_printing(conn, row["oracle_id"], row["lang"])
        results.append({
            "oracle_id": row["oracle_id"],
            "name": card["name"],
            "matched": row["display"],
            "lang": row["lang"],
            "type_line": card["type_line"],
            "image": (card["image_es"] if row["lang"] == "es" else None) or card["image"],
        })
    return results


@app.get("/api/cards/printings")
def printings(conn: Conn, oracle_id: str):
    rows = conn.execute(
        "SELECT * FROM cards WHERE oracle_id = ? "
        "ORDER BY released_at DESC, set_code, CAST(collector_number AS INTEGER)", (oracle_id,)
    ).fetchall()
    return [dict(r) for r in rows]


def list_filters(
    q: str = "",
    color: Literal["", "W", "U", "B", "R", "G", "C", "M"] = "",
    rarity: str = "",
    set_code: str = "",
    location: str | None = None,
    deck: int | None = Query(None, description="Deck id, or 0 for cards that are not in a deck"),
    unconfirmed: bool = False,
) -> dict:
    return locals()


Filters = Annotated[dict, Depends(list_filters)]


@app.get("/api/collection")
def list_collection(
    conn: Conn,
    filters: Filters,
    sort: Literal["added", "name", "price", "price_usd", "set", "quantity"] = "added",
    limit: int = Query(60, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return collection.search(conn, filters, sort, limit, offset)


@app.get("/api/editions")
def editions(conn: Conn, filters: Filters):
    return collection.editions(conn, filters)


@app.get("/api/editions/{code}")
def in_edition(conn: Conn, filters: Filters, code: str):
    """What changing the listed cards to this set would do. Saves nothing."""
    return collection.in_edition(conn, filters, code)


class NewEdition(BaseModel):
    id: int
    card_id: str


class NewEditions(BaseModel):
    items: list[NewEdition] = Field(min_length=1)


@app.post("/api/editions")
def change_editions(conn: Conn, body: NewEditions):
    """All or nothing: an error leaves the collection as it was."""
    # Read first. Entries that become identical merge, and then only these copies must change.
    entries = [(collection.get(conn, item.id), find_card(conn, item.card_id)) for item in body.items]
    for before, card in entries:
        if not before:
            raise HTTPException(404, "One of the cards is no longer in your collection")
        if card["oracle_id"] != before["oracle_id"]:
            raise HTTPException(422, "That printing belongs to a different card")
    for before, card in entries:
        finish = before["finish"] if before["finish"] in card["finishes"].split(",") else pick_finish(card, None)
        collection.move(conn, collection.get(conn, before["id"]), before["deck_id"], before["quantity"],
                        card_id=card["id"], finish=finish, confirmed=1)
    return {"changed": sum(before["quantity"] for before, _ in entries)}


@app.get("/api/collection/stats")
def collection_stats(conn: Conn):
    return collection.stats(conn)


@app.get("/api/collection/history")
def value_history(conn: Conn):
    return [dict(r) for r in conn.execute("SELECT * FROM value_history ORDER BY day")]


@app.get("/api/collection/export.csv")
def export_csv(conn: Conn):
    """Full backup. scryfall_id identifies each printing without ambiguity."""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["quantity", "name", "set", "collector_number", "finish", "condition",
                     "lang", "location", "deck", "confirmed", "notes", "eur", "usd", "scryfall_id"])
    for r in conn.execute(f"{collection.ENTRY} ORDER BY c.name, e.id"):
        writer.writerow([r["quantity"], r["name"], r["set_code"], r["collector_number"],
                         r["finish"], r["condition"], r["lang"], r["location"], r["deck"] or "",
                         r["confirmed"], r["notes"], r["eur"], r["usd"], r["card_id"]])
    # The BOM makes Excel read accents correctly.
    return Response("\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="mtgdb-collection.csv"'})


@app.post("/api/collection", status_code=201)
def add_entry(conn: Conn, new: NewEntry):
    if new.card_id:
        card = find_card(conn, new.card_id)
    elif new.oracle_id:
        card = collection.default_printing(conn, new.oracle_id, new.lang, new.finish)
        if not card:
            raise HTTPException(404, "Card not found")
    else:
        raise HTTPException(422, "card_id or oracle_id is required")
    return collection.add(conn, {
        "card_id": card["id"],
        "finish": pick_finish(card, new.finish),
        "condition": new.condition,
        "lang": new.lang,
        "location": new.location.strip(),
        "deck_id": collection.deck_id(conn, new.deck),
        "confirmed": int(new.card_id is not None),
        "quantity": new.quantity,
        "notes": new.notes.strip(),
    })


@app.patch("/api/collection/{entry_id}")
def edit_entry(conn: Conn, entry_id: int, body: EntryChanges):
    current = collection.get(conn, entry_id)
    if not current:
        raise HTTPException(404, "Entry not found")
    changes = body.model_dump(exclude_none=True)
    deck, deck_copies = changes.pop("deck", None), changes.pop("deck_copies", None)
    for key in ("location", "notes"):
        if key in changes:
            changes[key] = changes[key].strip()
    if "card_id" in changes or "finish" in changes:
        card = find_card(conn, changes.get("card_id", current["card_id"]))
        if card["oracle_id"] != current["oracle_id"]:
            raise HTTPException(422, "That printing belongs to a different card")
        wanted = changes.get("finish")
        confirmed = changes.get("confirmed", "card_id" in changes or bool(current["confirmed"]))
        if wanted and not confirmed and wanted not in card["finishes"].split(","):
            # The edition is only a guess, so guess one that exists in this finish.
            lang = changes.get("lang", current["lang"])
            card = collection.default_printing(conn, current["oracle_id"], lang, wanted)
            changes["card_id"] = card["id"]
            changes["confirmed"] = False
        if wanted is None and current["finish"] in card["finishes"].split(","):
            wanted = current["finish"]
        changes["finish"] = pick_finish(card, wanted)
    if "confirmed" in changes:
        changes["confirmed"] = int(changes["confirmed"])
    elif "card_id" in changes:
        changes["confirmed"] = 1  # Choosing a printing settles the edition.
    entry = collection.update(conn, current, changes)
    if deck is None:
        return entry
    return collection.move(conn, entry, collection.deck_id(conn, deck), deck_copies or entry["quantity"])


@app.delete("/api/collection/{entry_id}", status_code=204)
def delete_entry(conn: Conn, entry_id: int):
    if not conn.execute("DELETE FROM collection WHERE id = ?", (entry_id,)).rowcount:
        raise HTTPException(404, "Entry not found")


class DeckName(BaseModel):
    name: str = Field(min_length=1, max_length=100, pattern=r"\S")


@app.post("/api/decks", status_code=201)
def create_deck(conn: Conn, body: DeckName):
    name = body.name.strip()
    if conn.execute("SELECT 1 FROM decks WHERE name = ?", (name,)).fetchone():
        raise HTTPException(409, "You already have a deck with that name")
    return {"id": collection.deck_id(conn, name), "name": name}


@app.patch("/api/decks/{deck_id}")
def rename_deck(conn: Conn, deck_id: int, body: DeckName):
    try:
        changed = conn.execute("UPDATE decks SET name = ? WHERE id = ?", (body.name.strip(), deck_id))
    except db.sqlite3.IntegrityError as error:
        raise HTTPException(409, "You already have a deck with that name") from error
    if not changed.rowcount:
        raise HTTPException(404, "Deck not found")
    return {"id": deck_id, "name": body.name.strip()}


@app.delete("/api/decks/{deck_id}", status_code=204)
def delete_deck(conn: Conn, deck_id: int):
    if not collection.delete_deck(conn, deck_id):
        raise HTTPException(404, "Deck not found")


class CardList(BaseModel):
    text: str = Field(min_length=1, max_length=1_000_000)


class ListedCard(BaseModel):
    oracle_id: str
    card_id: str | None = None
    quantity: int = Field(ge=1, le=9999)
    finish: Finish
    condition: Condition = "NM"
    lang: Lang = "en"
    location: str = Field("", max_length=100)
    notes: str = Field("", max_length=2000)


class Import(BaseModel):
    items: list[ListedCard] = Field(min_length=1, max_length=importer.MAX_ROWS)
    deck_id: int | None = None
    new_deck: str = Field("", max_length=100)  # Create this deck and put the cards in it.
    use_singles: bool = False  # Move copies that are already owned before adding new ones.


@app.post("/api/import/read")
def read_list(conn: Conn, body: CardList):
    """Understands a list without saving anything."""
    return importer.read(conn, body.text)


@app.post("/api/import", status_code=201)
def import_list(conn: Conn, body: Import):
    """All or nothing: an error leaves the collection as it was."""
    if body.deck_id and not conn.execute("SELECT 1 FROM decks WHERE id = ?", (body.deck_id,)).fetchone():
        raise HTTPException(404, "Deck not found")
    if name := body.new_deck.strip():
        body.deck_id = create_deck(conn, DeckName(name=name))["id"]
    added = moved = 0
    for item in body.items:
        taken = 0
        if body.deck_id and body.use_singles:
            taken = importer.take_singles(conn, item.model_dump(), body.deck_id)
        moved += taken
        if new := item.quantity - taken:
            entry = add_entry(conn, NewEntry(**item.model_dump(exclude={"quantity"}), quantity=new))
            if body.deck_id:
                collection.move(conn, entry, body.deck_id, new)
            added += new
    return {"added": added, "moved": moved, "deck_id": body.deck_id}


NO_PRECONS = "The precon decks could not be downloaded. Check your internet connection and try again."


@app.get("/api/precons")
def search_precons(conn: Conn, q: str = ""):
    try:
        return precons.search(conn, q)
    except precons.Unavailable as error:
        raise HTTPException(503, NO_PRECONS) from error


@app.get("/api/precons/{file}")
def read_precon(conn: Conn, file: str):
    """The cards of a precon. Saves nothing."""
    try:
        deck = precons.read(conn, file)
    except precons.Unavailable as error:
        raise HTTPException(503, NO_PRECONS) from error
    if not deck:
        raise HTTPException(404, "Precon not found")
    return deck


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=500)


@app.post("/api/ask")
def ask_for_cards(conn: Conn, body: Question):
    return ask.answer(conn, body.question)


# The built interface, when it exists. During development Vite serves it instead.
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
