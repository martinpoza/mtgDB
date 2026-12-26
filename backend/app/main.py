import csv
import io
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import access, advisor, analysis, ask, backup, bench, catalog, collection, combos, db, game, housekeeping, importer, market, phone, precons, prices, scan, table
from .text import normalize

# "function" saves before answering, so the page can ask for the new totals at once.
Conn = Annotated[db.sqlite3.Connection, Depends(db.get_conn, scope="function")]
Finish = Literal["nonfoil", "foil", "etched"]
Condition = Literal["NM", "EX", "GD", "LP", "PL", "PO"]  # Cardmarket grades below Mint
Lang = Literal["en", "es"]


@asynccontextmanager
async def lifespan(_: FastAPI):
    backup.save_if_changed()  # Before anything can change how the data is stored.
    db.init()
    catalog.update_if_stale()
    stop = housekeeping.start()
    yield
    stop()
    game.stop()
    catalog.stop_update()
    backup.save_if_changed()


app = FastAPI(title="mtgDB", lifespan=lifespan)
app.add_middleware(access.Guard)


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
    paid_each: float | None = Field(None, ge=0, le=1_000_000)  # euros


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
    paid_each: Annotated[float, Field(ge=0, le=1_000_000)] | Literal[""] | None = None  # '': not known


def pick_finish(card, wanted: str | None) -> str:
    available = card["finishes"].split(",")
    if wanted is None:
        return "nonfoil" if "nonfoil" in available else available[0]
    if wanted not in available:
        raise HTTPException(422, f"This printing does not exist in {wanted}")
    return wanted


def paid(each: float | Literal[""] | None, copies: int) -> dict:
    known = each not in (None, "")
    return {"paid": each * copies if known else 0, "paid_copies": copies if known else 0}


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


@app.get("/api/collection/cards")
def every_card(conn: Conn):
    """The whole collection at once, for the museum and the galaxy."""
    return collection.cards_of(conn)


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
                     "lang", "location", "deck", "confirmed", "notes", "paid_eur", "eur", "usd", "scryfall_id"])
    for r in conn.execute(f"{collection.ENTRY} ORDER BY c.name, e.id"):
        writer.writerow([r["quantity"], r["name"], r["set_code"], r["collector_number"],
                         r["finish"], r["condition"], r["lang"], r["location"], r["deck"] or "",
                         r["confirmed"], r["notes"], round(r["paid"], 2) if r["paid_copies"] else "",
                         r["eur"], r["usd"], r["card_id"]])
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
        **paid(new.paid_each, new.quantity),
    })


class Given(BaseModel):
    id: int
    quantity: int = Field(ge=1, le=9999)


class Selected(BaseModel):
    items: list[Given] = Field(min_length=1, max_length=importer.MAX_ROWS)


class Move(Selected):
    deck: str = Field(max_length=100)  # '' is no deck; a new name creates it


def owned(conn, wanted: Given) -> dict:
    entry = collection.get(conn, wanted.id)
    if not entry or entry["quantity"] < wanted.quantity:
        raise HTTPException(409, "Some of these cards have changed. Reload the page and choose them again")
    return entry


def take_out(conn, items: list[Given]) -> int:
    for item in items:
        entry = owned(conn, item)
        if entry["quantity"] == item.quantity:
            conn.execute("DELETE FROM collection WHERE id = ?", (item.id,))
        else:
            collection.update(conn, entry, {"quantity": entry["quantity"] - item.quantity})
    return sum(item.quantity for item in items)


@app.post("/api/collection/remove")
def remove_cards(conn: Conn, body: Selected):
    """Delete several cards at once. All or nothing, after a backup."""
    backup.save_if_changed()
    return {"cards": take_out(conn, body.items)}


@app.post("/api/collection/move")
def move_cards(conn: Conn, body: Move):
    """Put several cards in a deck, or take them out of theirs. All or nothing."""
    deck = collection.deck_id(conn, body.deck)
    moved = 0
    for item in body.items:
        entry = owned(conn, item)
        if entry["deck_id"] != deck:
            collection.move(conn, entry, deck, item.quantity)
            moved += item.quantity
    return {"cards": moved}


@app.patch("/api/collection/{entry_id}")
def edit_entry(conn: Conn, entry_id: int, body: EntryChanges):
    current = collection.get(conn, entry_id)
    if not current:
        raise HTTPException(404, "Entry not found")
    changes = body.model_dump(exclude_none=True)
    deck, deck_copies = changes.pop("deck", None), changes.pop("deck_copies", None)
    if "paid_each" in changes:
        changes |= paid(changes.pop("paid_each"), changes.get("quantity", current["quantity"]))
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


@app.get("/api/decks/{deck_id}/analysis")
def analyse_deck(conn: Conn, deck_id: int):
    if not (result := analysis.analyse(conn, deck_id)):
        raise HTTPException(404, "Deck not found")
    return result


@app.get("/api/decks/{deck_id}/cards")
def deck_cards(conn: Conn, deck_id: int):
    if not conn.execute("SELECT 1 FROM decks WHERE id = ?", (deck_id,)).fetchone():
        raise HTTPException(404, "Deck not found")
    return collection.cards_of(conn, deck_id)


@app.get("/api/decks/{deck_id}/combos")
def deck_combos(conn: Conn, deck_id: int):
    try:
        found = combos.of_deck(conn, deck_id)
    except combos.Failed as error:
        raise HTTPException(502, str(error)) from error
    if found is None:
        raise HTTPException(404, "Deck not found")
    return found


class Commander(BaseModel):
    oracle_ids: list[str] = Field(max_length=2)  # Two for partners and similar.


@app.put("/api/decks/{deck_id}/commander")
def choose_commander(conn: Conn, deck_id: int, body: Commander):
    owned = {r[0] for r in conn.execute(
        "SELECT c.oracle_id FROM collection e JOIN cards c ON c.id = e.card_id WHERE e.deck_id = ?", (deck_id,))}
    if not set(body.oracle_ids) <= owned:
        raise HTTPException(422, "The commander must be in the deck")
    conn.execute("UPDATE decks SET commander = ? WHERE id = ?", (",".join(dict.fromkeys(body.oracle_ids)), deck_id))
    return analyse_deck(conn, deck_id)


@app.delete("/api/decks/{deck_id}", status_code=204)
def delete_deck(conn: Conn, deck_id: int):
    if not collection.delete_deck(conn, deck_id):
        raise HTTPException(404, "Deck not found")


def existing_deck(conn: Conn, deck_id: int) -> int:
    if not conn.execute("SELECT 1 FROM decks WHERE id = ?", (deck_id,)).fetchone():
        raise HTTPException(404, "Deck not found")
    return deck_id


DeckId = Annotated[int, Depends(existing_deck)]


class Options(BaseModel):
    oracle_ids: list[str] = Field([], max_length=100)  # Ideas, owned or not. Nothing moves.
    items: list[Given] = Field([], max_length=importer.MAX_ROWS)  # Cards of this deck, which become singles.


@app.get("/api/decks/{deck_id}/bench")
def deck_bench(conn: Conn, deck: DeckId):
    return bench.listing(conn, deck)


@app.post("/api/decks/{deck_id}/bench", status_code=201)
def to_bench(conn: Conn, deck: DeckId, body: Options):
    """Keep cards as options for a deck. All or nothing."""
    for item in body.items:
        entry = owned(conn, item)
        if entry["deck_id"] != deck:
            raise HTTPException(409, "That card is no longer in this deck")
        collection.move(conn, entry, None, item.quantity)
        bench.add(conn, deck, entry["oracle_id"], entry["card_id"], item.quantity)
    for oracle_id in body.oracle_ids:
        if not conn.execute("SELECT 1 FROM cards WHERE oracle_id = ?", (oracle_id,)).fetchone():
            raise HTTPException(404, "Card not found")
        bench.add(conn, deck, oracle_id)
    return bench.listing(conn, deck)


class FromBench(BaseModel):
    from_deck: int | None = None  # None: from the singles


@app.post("/api/decks/{deck_id}/bench/{bench_id}/play")
def play_from_bench(conn: Conn, deck: DeckId, bench_id: int, body: FromBench):
    if not bench.play(conn, deck, bench_id, body.from_deck):
        raise HTTPException(409, "There is no copy of that card there any more")
    return bench.listing(conn, deck)


@app.delete("/api/decks/{deck_id}/bench/{bench_id}")
def off_bench(conn: Conn, deck: DeckId, bench_id: int):
    """Only the idea goes away. The cards owned stay where they are."""
    conn.execute("DELETE FROM bench WHERE id = ? AND deck_id = ?", (bench_id, deck))
    return bench.listing(conn, deck)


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


@app.post("/api/plan")
def plan_deck(conn: Conn, body: CardList):
    """What is missing to build a deck from a list. Saves nothing."""
    return analysis.plan(conn, body.text)


class Import(BaseModel):
    items: list[ListedCard] = Field(min_length=1, max_length=importer.MAX_ROWS)
    deck_id: int | None = None
    new_deck: str = Field("", max_length=100)  # Create this deck and put the cards in it.
    commander: list[str] = Field([], max_length=2)  # oracle ids
    paid: float | None = Field(None, ge=0, le=1_000_000)  # euros, for everything together
    use_singles: bool = False  # Move copies that are already owned before adding new ones.


@app.post("/api/import/read")
def read_list(conn: Conn, body: CardList):
    """Understands a list without saving anything."""
    return importer.read(conn, body.text)


def share_price(conn, items: list[ListedCard], paid: float) -> list[float]:
    """Divide what a whole deck cost among its cards, following what each is worth."""
    worth = []
    for item in items:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (item.card_id,)).fetchone()
        worth.append((card and card["eur" if item.finish == "nonfoil" else f"eur_{item.finish}"]) or 0.05)
    total = sum(w * item.quantity for w, item in zip(worth, items))
    return [paid * w / total for w in worth]


@app.post("/api/import", status_code=201)
def import_list(conn: Conn, body: Import):
    """All or nothing: an error leaves the collection as it was."""
    if body.deck_id and not conn.execute("SELECT 1 FROM decks WHERE id = ?", (body.deck_id,)).fetchone():
        raise HTTPException(404, "Deck not found")
    if name := body.new_deck.strip():
        body.deck_id = create_deck(conn, DeckName(name=name))["id"]
    deck = body.deck_id and conn.execute("SELECT name FROM decks WHERE id = ?", (body.deck_id,)).fetchone()["name"]
    moved = 0
    new = []
    for item in body.items:
        taken = 0
        if body.deck_id and body.use_singles:
            taken = importer.take_singles(conn, item.model_dump(), body.deck_id)
        moved += taken
        if item.quantity > taken:
            new.append(item.model_copy(update={"quantity": item.quantity - taken}))
    added = sum(item.quantity for item in new)
    shares = share_price(conn, new, body.paid) if body.paid is not None and new else [None] * len(new)
    for item, paid_each in zip(new, shares):
        add_entry(conn, NewEntry(**item.model_dump(), deck=deck or "", paid_each=paid_each))
    if body.deck_id and body.commander:
        choose_commander(conn, body.deck_id, Commander(oracle_ids=body.commander))
    return {"added": added, "moved": moved, "deck_id": body.deck_id}


@app.get("/api/prices/movers")
def price_movers(conn: Conn, days: int = Query(30, ge=1, le=3650)):
    return prices.movers(conn, days)


@app.get("/api/prices/{card_id}")
def price_history(conn: Conn, card_id: str):
    return prices.history(conn, card_id)


@app.get("/api/backups")
def list_backups():
    return backup.listing()


@app.post("/api/backups", status_code=201)
def make_backup():
    if not backup.save("manual"):
        raise HTTPException(409, "There is nothing to back up yet")
    return backup.listing()


@app.post("/api/backups/upload", status_code=201)
async def upload_backup(request: Request):
    """Checks a backup file and adds it to the list. Restores nothing."""
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > backup.MAX_SIZE:
            raise HTTPException(413, "That file is too big to be a mtgDB backup")
    try:
        await run_in_threadpool(backup.receive, bytes(content))
    except backup.Invalid as error:
        raise HTTPException(422, str(error)) from error
    return backup.listing()


@app.get("/api/backups/{name}")
def download_backup(name: str):
    if not (path := backup.find(name)):
        raise HTTPException(404, "Backup not found")
    return FileResponse(path, filename=name, media_type="application/octet-stream")


@app.post("/api/backups/{name}/restore")
def restore_backup(name: str):
    if not (path := backup.find(name)):
        raise HTTPException(404, "Backup not found")
    try:
        return backup.restore(path)
    except backup.Invalid as error:
        raise HTTPException(422, str(error)) from error


class Wish(BaseModel):
    oracle_id: str
    card_id: str | None = None  # None: any edition
    finish: Finish = "nonfoil"
    quantity: int = Field(1, ge=1, le=9999)
    target: float | None = Field(None, ge=0, le=1_000_000)  # euros


class Wishes(BaseModel):
    items: list[Wish] = Field(min_length=1, max_length=importer.MAX_ROWS)


class WishChanges(BaseModel):
    quantity: int | None = Field(None, ge=1, le=9999)
    target: Annotated[float, Field(ge=0, le=1_000_000)] | Literal[""] | None = None  # '': no target


@app.get("/api/wishlist")
def wishlist(conn: Conn):
    return market.wishes(conn)


@app.post("/api/wishlist", status_code=201)
def add_wishes(conn: Conn, body: Wishes):
    for item in body.items:
        if item.card_id:
            card = find_card(conn, item.card_id)
            if card["oracle_id"] != item.oracle_id:
                raise HTTPException(422, "That printing belongs to a different card")
            item.finish = pick_finish(card, item.finish if item.finish in card["finishes"].split(",") else None)
        elif not conn.execute("SELECT 1 FROM cards WHERE oracle_id = ?", (item.oracle_id,)).fetchone():
            raise HTTPException(404, "Card not found")
        market.wish(conn, **item.model_dump())
    return market.wishes(conn)


@app.patch("/api/wishlist/{wish_id}")
def edit_wish(conn: Conn, wish_id: int, body: WishChanges):
    changes = body.model_dump(exclude_none=True)
    if changes.get("target") == "":
        changes["target"] = None
    if not conn.execute("SELECT 1 FROM wishlist WHERE id = ?", (wish_id,)).fetchone():
        raise HTTPException(404, "Wish not found")
    for column, value in changes.items():  # The names come from WishChanges.
        conn.execute(f"UPDATE wishlist SET {column} = ? WHERE id = ?", (value, wish_id))
    return market.wishes(conn)


@app.delete("/api/wishlist/{wish_id}")
def delete_wish(conn: Conn, wish_id: int):
    if not conn.execute("DELETE FROM wishlist WHERE id = ?", (wish_id,)).rowcount:
        raise HTTPException(404, "Wish not found")
    return market.wishes(conn)


@app.get("/api/trades/spares")
def spare_cards(conn: Conn, keep: int = Query(4, ge=0, le=99)):
    return market.spares(conn, keep)


class Trade(BaseModel):
    give: list[Given] = Field([], max_length=500)
    receive: list[ListedCard] = Field([], max_length=500)


@app.post("/api/trades")
def make_trade(conn: Conn, body: Trade):
    """Take out the cards given and add the ones received. All or nothing."""
    if not body.give and not body.receive:
        raise HTTPException(422, "The trade is empty")
    given = take_out(conn, body.give)
    for item in body.receive:
        add_entry(conn, NewEntry(**item.model_dump()))
    return {"given": given, "received": sum(r.quantity for r in body.receive)}


@app.get("/api/sets")
def owned_sets(conn: Conn, every_version: bool = False):
    return market.sets(conn, every_version)


@app.get("/api/sets/{code}/missing")
def missing_cards(conn: Conn, code: str, every_version: bool = False):
    return market.missing(conn, code, every_version)


MAX_PICTURE = 25 * 1024 * 1024


@app.get("/api/scan", status_code=204)
def prepare_scanner(conn: Conn):
    """Call it when the camera opens, so that the first card is not slow."""
    scan.prepare(conn)


@app.post("/api/scan")
async def scan_card(conn: Conn, request: Request, framed: bool = False, finish: Finish = "nonfoil"):
    """The card in a picture, as a line to import, or null. The picture is not kept."""
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > MAX_PICTURE:
            raise HTTPException(413, "That picture is too big")
    try:
        found = await run_in_threadpool(scan.recognise, conn, bytes(content), framed)
    except scan.Unreadable as error:
        raise HTTPException(422, "This file is not a picture that mtgDB can read") from error
    if not found:
        return None
    exact = found["card_id"] is not None
    card = (find_card(conn, found["card_id"]) if exact
            else collection.default_printing(conn, found["oracle_id"], found["lang"], finish))
    return importer.listed(conn, card, line=card["name"], quantity=1, finish=finish, exact=exact, lang=found["lang"])


class Pages(StaticFiles):
    """Browsers ask each time if a page has changed, so none keeps showing an old version."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


class Password(BaseModel):
    password: str = Field(min_length=8, max_length=200)


class SignIn(BaseModel):
    password: str = Field(max_length=200)
    device: str = Field("Unknown device", max_length=100)


def only_here(request: Request) -> None:
    if not access.is_local(request):
        raise HTTPException(403, "This can only be changed on the PC where mtgDB runs")


@app.get("/api/session")
def session(conn: Conn, request: Request):
    local = access.is_local(request)
    return {"local": local, "signed_in": local or access.signed_in(conn, request),
            "password_set": access.password_set(conn)}


@app.post("/api/session", status_code=204)
def sign_in(conn: Conn, request: Request, response: Response, body: SignIn):
    if not access.password_set(conn):
        raise HTTPException(403, "First set a password in mtgDB on your PC")
    try:
        key = access.sign_in(conn, body.password, body.device)
    except access.TooMany as error:
        raise HTTPException(429, "Too many wrong passwords. Wait 15 minutes and try again") from error
    if not key:
        raise HTTPException(401, "That is not the password")
    response.set_cookie(access.COOKIE, key, max_age=access.YEAR, httponly=True, samesite="strict",
                        secure=access.is_https(request))


@app.delete("/api/session", status_code=204)
def sign_out(conn: Conn, request: Request, response: Response):
    access.sign_out(conn, request)
    response.delete_cookie(access.COOKIE)


@app.get("/api/access", dependencies=[Depends(only_here)])
def devices(conn: Conn):
    rows = conn.execute("SELECT rowid AS id, device, created_at FROM sessions ORDER BY created_at DESC")
    return {"password_set": access.password_set(conn), "devices": [dict(r) for r in rows]}


@app.put("/api/access/password", dependencies=[Depends(only_here)])
def change_password(conn: Conn, body: Password):
    access.set_password(conn, body.password)
    return devices(conn)


@app.delete("/api/access/password", dependencies=[Depends(only_here)])
def remove_password(conn: Conn):
    access.set_password(conn, None)
    return devices(conn)


@app.delete("/api/access/devices/{device_id}", dependencies=[Depends(only_here)])
def sign_device_out(conn: Conn, device_id: int):
    conn.execute("DELETE FROM sessions WHERE rowid = ?", (device_id,))
    return devices(conn)


def own_port(request: Request) -> int:
    return request.scope["server"][1]


@app.get("/api/phone", dependencies=[Depends(only_here)])
def phone_state(conn: Conn, request: Request, deck: str = Query("", max_length=100)):
    cards = conn.execute("SELECT COALESCE(SUM(quantity), 0) AS n FROM collection").fetchone()["n"]
    return phone.state(own_port(request), deck) | {"cards": cards}


@app.post("/api/phone", dependencies=[Depends(only_here)])
def connect_phone(conn: Conn, request: Request):
    if not access.password_set(conn):
        raise HTTPException(409, "First choose a password")
    try:
        return {"link": phone.connect(own_port(request))}
    except phone.Failed as error:
        raise HTTPException(502, str(error)) from error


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


class Seat(BaseModel):
    kind: Literal["deck", "precon", "list", "surprise"]
    id: int | None = None  # of a deck or a saved list
    file: str = Field("", max_length=200)  # of a precon


class NewGame(BaseModel):
    deck: int
    rivals: list[Seat] = Field(min_length=1, max_length=3)
    style: Literal[game.STYLES] = "Default"


@app.get("/api/game", dependencies=[Depends(only_here)])
def game_state(looking: bool = False):
    """Looking: the person has the game on the screen, so it must stay."""
    return game.state(looking)


@app.get("/api/game/decks", dependencies=[Depends(only_here)])
def decks_to_play(conn: Conn):
    """The own decks and the saved lists, with what would change to make each one legal."""
    def check(id, name, read):
        try:
            deck = read(conn, id)
        except table.Unplayable as error:
            return {"id": id, "name": name, "problem": str(error), "notes": [], "image": None, "commander": "", "total": 0}
        return {"id": id, "problem": None, **{k: deck[k] for k in ("name", "notes", "image", "commander", "total")}}
    rows = {t: conn.execute(f"SELECT id, name FROM {t} ORDER BY name COLLATE NOCASE").fetchall() for t in ("decks", "rivals")}
    return {"decks": [check(*r, table.own) for r in rows["decks"]], "lists": [check(*r, table.rival) for r in rows["rivals"]]}


@app.post("/api/game", status_code=202, dependencies=[Depends(only_here)])
def start_game(conn: Conn, body: NewGame):
    try:
        names, _ = game.known()
        options = {"knows": lambda card: table.forge_name(names, card) is not None}
        decks = [table.own(conn, body.deck, **options)]
        # The surprises go last, so that they never repeat a deck that was chosen.
        rivals: dict[int, dict] = {}
        for i, seat in sorted(enumerate(body.rivals), key=lambda x: x[1].kind == "surprise"):
            taken = {d["name"] for d in [*decks, *rivals.values()]}
            rivals[i] = (table.surprise(conn, taken, **options) if seat.kind == "surprise"
                         else table.precon(conn, seat.file, **options) if seat.kind == "precon"
                         else (table.own if seat.kind == "deck" else table.rival)(conn, seat.id, **options))
        game.start(decks + [rivals[i] for i in sorted(rivals)], body.style)
    except precons.Unavailable as error:
        raise HTTPException(503, NO_PRECONS) from error
    except table.Unplayable as error:
        raise HTTPException(422, str(error)) from error
    except game.Failed as error:
        raise HTTPException(409, str(error)) from error
    return game.state()


@app.delete("/api/game", dependencies=[Depends(only_here)])
def end_game():
    game.stop()
    return game.state()


@app.post("/api/game/lists/read", dependencies=[Depends(only_here)])
def read_rival(conn: Conn, body: CardList):
    """Understands a pasted deck without saving it."""
    return table.read_list(conn, body.text)


class Rival(BaseModel):
    name: str = Field(min_length=1, max_length=100, pattern=r"\S")
    commander: list[str] = Field(min_length=1, max_length=2)  # oracle ids
    cards: list[tuple[Annotated[int, Field(ge=1, le=9999)], str]] = Field(min_length=1, max_length=importer.MAX_ROWS)


@app.post("/api/game/lists", status_code=201, dependencies=[Depends(only_here)])
def save_rival(conn: Conn, body: Rival):
    name = body.name.strip()
    if conn.execute("SELECT 1 FROM rivals WHERE name = ?", (name,)).fetchone():
        raise HTTPException(409, "You already saved a deck with that name")
    saved = conn.execute("INSERT INTO rivals (name, commander, cards) VALUES (?, ?, ?)",
                         (name, ",".join(dict.fromkeys(body.commander)), json.dumps(body.cards))).lastrowid
    try:
        table.rival(conn, saved)
    except table.Unplayable as error:
        raise HTTPException(422, str(error)) from error  # This also undoes the saving.
    return {"id": saved}


@app.delete("/api/game/lists/{rival_id}", status_code=204, dependencies=[Depends(only_here)])
def forget_rival(conn: Conn, rival_id: int):
    conn.execute("DELETE FROM rivals WHERE id = ?", (rival_id,))


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=500)


@app.post("/api/ask")
def ask_for_cards(conn: Conn, body: Question):
    return ask.answer(conn, body.question)


class Said(BaseModel):
    model_config = {"populate_by_name": True}
    who: Literal["you", "advisor"] = Field(alias="from")
    text: str = Field(min_length=1, max_length=20_000)


class Consultation(BaseModel):
    deck: int | None = None
    messages: list[Said] = Field(min_length=1, max_length=20)


@app.post("/api/advisor")
def consult(conn: Conn, body: Consultation):
    """One JSON object per line: pieces of the text, then the cards it names, or an error."""
    if body.messages[-1].who != "you":
        raise HTTPException(422, "The last message must be a question")
    if body.deck and not conn.execute("SELECT 1 FROM decks WHERE id = ?", (body.deck,)).fetchone():
        raise HTTPException(404, "Deck not found")
    text = advisor.prompt(conn, body.deck, [m.model_dump(by_alias=True) for m in body.messages])

    def lines():
        said = ""
        try:
            advisor.check()
            advisor.reserve()
            for piece in advisor.answer(text):
                said += piece
                yield json.dumps({"text": piece}) + "\n"
        except advisor.Failed as error:
            yield json.dumps({"error": str(error), "code": error.code}) + "\n"
        own = db.connect()  # The one of the request is closed by now.
        try:
            yield json.dumps(advisor.mentioned(own, said, body.deck)) + "\n"
        finally:
            own.close()

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"X-Accel-Buffering": "no"})


@app.post("/api/advisor/stop", status_code=204)
def stop_advisor():
    advisor.stop()


@app.post("/api/advisor/sign-in", status_code=204)
def sign_in_to_claude(request: Request):
    if not access.is_local(request):
        raise HTTPException(403, "Sign in from the PC where mtgDB runs")
    try:
        advisor.sign_in()
    except advisor.Failed as error:
        raise HTTPException(409, str(error)) from error


# The built interface, when it exists. During development Vite serves it instead.
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/", Pages(directory=DIST, html=True), name="frontend")
