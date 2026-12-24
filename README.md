# mtgDB

Catalog for a Magic: The Gathering collection. It runs on your own PC and uses card data and prices from [Scryfall](https://scryfall.com).

## What it does

- Finds cards by English or Spanish name, with or without accents.
- Records quantity, edition, finish, condition, language, location and notes.
- Lets you add a card by name only and settle its exact edition later.
- Keeps your decks: create them empty, fill them card by card or from a list, and move cards with the arrow under each one.
- Changes the edition of a whole deck at once: choose a set and check the result before saving.
- Adds official preconstructed decks: search one by name and all its cards are added with their exact edition.
- Imports lists of cards: pasted text ("4 Lightning Bolt (M10) 146"), text files, or CSV files from other apps.
- Shows prices in EUR (Cardmarket) and USD (TCGplayer), refreshed daily, and the total value.
- Finds cards from a description in English or Spanish: "blue uncommon sorceries that cost less than 3". This is free and runs on your PC.
- Exports the whole collection to CSV.

## Start it

You need Python 3.12 or newer and Node.js 22 or newer. Double-click `start.bat`, or run it from a terminal:

```powershell
.\start.bat
```

It opens http://localhost:8000. The first start downloads about 220 MB of card data, which takes a few minutes.

## Ask for cards

Press **Ask for cards** and describe what you want. You can combine:

- type, color, rarity, mana cost, power and toughness: "green creatures with power 4 or more"
- abilities and effects: "creatures with vigilance", "sorceries that draw cards", "creatures without flying"
- edition, year and format: "cards from the Warhammer edition", "elves from 2019", "removal legal in modern"
- decks: "is Sol Ring in a deck", "cards in my Elves deck", "goblins that are not in a deck"
- price, finish and location: "foils worth more than 20 euros", "goblins in the red box"

It looks in your collection first. Add "that exist" to search every Magic card, or "I don't have" for the ones you are missing. The answer always says what it searched for and which words it did not understand.

It works with word lists, not AI, so it does not follow a conversation and an unusual sentence can confuse it. To teach it a word, edit the lists at the top of `backend/app/ask.py`.

## Your data

Everything is in one file, `mtgdb.db`, in the `.mtgdb` folder of your user folder. It is not part of this repository. Set the `MTGDB_DATA_DIR` environment variable to keep it somewhere else.

Prices are for the printing in general. Scryfall has no separate prices for Spanish cards or for each condition.

## Development

Run the backend and the interface in two terminals. The interface reloads as you edit, at http://localhost:5173.

```powershell
cd backend
.venv\Scripts\python -m uvicorn app.main:app --reload
```

```powershell
cd frontend
npm run dev
```

Tests:

```powershell
cd backend
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest
```

The API is documented at http://localhost:8000/docs while the backend is running.

| Path | Contents |
| --- | --- |
| `backend/app/catalog.py` | Scryfall download and import |
| `backend/app/collection.py` | Collection queries |
| `backend/app/finder.py` | Card search by any combination of filters |
| `backend/app/ask.py` | Turns a question into filters |
| `backend/app/main.py` | API |
| `backend/app/db.py` | Database tables |
| `frontend/src/` | React interface |

## Roadmap

- [x] Card database and collection API
- [x] Search, add and edit interface
- [x] Find cards by description
- [x] Add many cards at once from a pasted list or CSV
- [ ] Scan cards with a webcam or phone camera

---

mtgDB is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards, nor by Scryfall.
