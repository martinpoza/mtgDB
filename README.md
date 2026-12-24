# mtgDB

Catalog for a Magic: The Gathering collection. It runs on your own PC and uses card data and prices from [Scryfall](https://scryfall.com).

## What it does

- Finds cards by English or Spanish name, with or without accents.
- Records quantity, edition, finish, condition, language, location and notes.
- Lets you add a card by name only and settle its exact edition later.
- Shows prices in EUR (Cardmarket) and USD (TCGplayer), refreshed daily, and the total value.
- Exports the whole collection to CSV.

## Start it

You need Python 3.12 or newer and Node.js 22 or newer. Double-click `start.bat`, or run it from a terminal:

```powershell
.\start.bat
```

It opens http://localhost:8000. The first start downloads about 220 MB of card data, which takes a few minutes.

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
| `backend/app/main.py` | API |
| `backend/app/db.py` | Database tables |
| `frontend/src/` | React interface |

## Roadmap

- [x] Card database and collection API
- [x] Search, add and edit interface
- [ ] Add many cards at once from a pasted list or CSV
- [ ] Scan cards with a webcam or phone camera

---

mtgDB is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards, nor by Scryfall.
