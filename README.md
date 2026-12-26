# mtgDB

Catalog for a Magic: The Gathering collection. It runs on your own PC and uses card data and prices from [Scryfall](https://scryfall.com).

## What it does

- Finds cards by English or Spanish name, with or without accents.
- Records quantity, edition, finish, condition, language, location and notes.
- Lets you add a card by name only and settle its exact edition later.
- Keeps your decks: create them empty, fill them card by card or from a list, and move cards with the arrow under each one.
- Tags the commander of a deck, or two partners, and shows it first. Choose it at the top of the deck.
- Searches in the whole collection, or only inside a deck or list.
- Moves or removes several cards at once, from any deck or list.
- Changes the edition of a whole deck at once: choose a set and check the result before saving.
- Adds official preconstructed decks: search one by name and all its cards are added with their exact edition.
- Imports lists of cards: pasted text ("4 Lightning Bolt (M10) 146"), text files, or CSV files from other apps.
- Shows prices in EUR (Cardmarket) and USD (TCGplayer), refreshed daily, and the total value.
- Finds cards from a description in English or Spanish: "blue uncommon sorceries that cost less than 3". This is free and runs on your PC.
- Exports the whole collection to CSV.
- Scans cards with a webcam or phone camera, or from photos. It reads the title and the small print on your PC, so it is free and no picture leaves it.
- Follows the price of each card, shows the biggest rises and drops, and compares what you paid with today's value.
- Analyses a deck: mana curve, colors, types and the formats where it is legal. It also says what you are missing to build a deck, and its cost.
- Plays Commander: you, with one of your decks, against up to three decks that the computer plays.
- Gives each deck a bench, for the cards that might go in it.
- Lets you practise with a deck: draw opening hands, take mulligans and play the first turns.
- Finds the known combos of a deck, and those that are one card away, with the price of that card.
- Makes a picture of a deck to send to your friends, and copies its list.
- Shows each deck with the art of its commander, lets you turn a card in your hand, and has a full-screen showcase of your best cards.
- Hangs the art of your cards in a museum to walk through, with a room for each artist.
- Turns your collection into a galaxy to fly through, where every bright star is a card.
- Fills a spare screen with the time, a card of the day and the value of your collection.
- Keeps a wishlist with target prices, lists your spare copies and says whether a trade is fair.
- Shows how much of each set you have and what it costs to finish it.
- Makes backups by itself and lets you go back to any of them.
- Works on your phone, with a password.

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

## Deck advisor

**Deck advisor** answers bigger questions, such as "which 5 cards would you swap, and for what?". Choose a deck at the top, or use **Ask the advisor** inside a deck. mtgDB sends the question, the deck with its rules text and the names of your other cards to the Claude installed on this PC, and checks every card name in the answer.

It needs [Claude Code](https://claude.com/download) signed in with your Claude plan, and counts toward the limits of that plan. It never uses an API key. If your account has usage credits turned on, mtgDB stops as soon as Claude reports using them; to be certain that nothing is ever charged, turn them off in the settings of claude.ai, under Usage.

Claude can be wrong about a rule or a card, so check before you buy.

## Motion and sound

Under **Decks and singles**, **Motion on/off** decides whether the page moves. Until you choose, it follows your computer: Windows calls it *Animation effects*. **Sound on/off** adds soft card sounds and a quiet background tone. It starts off.

## Museum, galaxy and wallpaper

They are under **Decks and singles**, next to **Showcase**.

- **Museum:** click a picture or the floor to walk there, and the picture in front to open its card. The arrow keys also walk, and **Guided tour** walks for you.
- **Galaxy:** each color has an arm, and bigger stars are worth more. Click a star to fly to its card. Choose a deck to see it as a constellation.
- **Wallpaper:** to leave it on another screen, open http://localhost:8000/#wallpaper there, or your phone address ending in `/#wallpaper`.

## Bench

Every deck has a **Bench**, above its cards, for the cards you are considering. Send one there with the arrow under it or by selecting several, or press **Add an option** for any Magic card, also one you do not own. From the bench you put a card in the deck, take it from another deck or add it to your wishlist. The bench does not count for the size, the value or the analysis of the deck.

## Play a game

Press **Play a game**, choose your deck and up to three opponents: another of your decks, an official precon, a deck pasted from Moxfield, or **Surprise me**. If a deck does not have 100 legal cards, mtgDB completes or trims it for that game only, and says what it changed. The deck itself stays as it is.

The rules and the opponents are the work of [Forge](https://github.com/Card-Forge/forge), a free program with the GPL-3.0 license. It is not part of mtgDB, which only starts it. To install it once:

1. Install Java 17 or later, for example from [Adoptium](https://adoptium.net).
2. Download the latest daily build from the [releases of Forge](https://github.com/Card-Forge/forge/releases). It has to include `forge-gui-web`.
3. Unpack it in `.mtgdb/forge/app`, inside your user folder. `MTGDB_FORGE_DIR` changes the place of `.mtgdb/forge`.

Games are played on the PC, not on the phone. If Windows asks whether Java may use the network, you can press **Cancel**. The first game with new decks downloads the pictures of their cards. A game ends when you press **End game**, close mtgDB, or leave it closed for half an hour. The music starts off, and the volume button of the table turns it on. If the table ever looks wrong, press **Reload table**: the game goes on where it was.

## Combos

**Find combos**, inside a deck, sends the names of its cards to [Commander Spellbook](https://commanderspellbook.com), a free public service, and nothing else about you. The answer is kept on your PC for a week, or until the deck changes.

## Scan cards

Press **Scan cards**, hold a card inside the frame, and change to the next one when its name appears. The cards wait in a list, so you can correct it, save it as text or CSV, or add it to a deck.

The same card twice in a row is not added again by itself: press **One more copy**. Choose **Foil** before scanning foils, since a camera cannot tell. When the small print cannot be read, the card is marked with its edition to check.

## Use it on your phone

mtgDB stays on your PC, which has to be on. [Tailscale](https://tailscale.com) connects your own devices privately, and is free for personal use.

In mtgDB, open **On your phone** and follow the steps, which tick themselves off: choose a password, install Tailscale on the PC and on the phone with the same account, and press **Connect**.

From then on, press **Add cards**, **Scan with my phone**, and point the phone's camera at the code. The scanner opens, and the cards appear on the PC.

**Connect** runs `tailscale serve --bg 8000`. To undo it, run `tailscale serve reset`.

mtgDB only listens on your PC. Anything that comes from another device needs the password, and only a hash of it is stored. Do not use `tailscale funnel`, which would open the address to the whole internet.

## Your data

Everything is in one file, `mtgdb.db`, in the `.mtgdb` folder of your user folder. It is not part of this repository. Set the `MTGDB_DATA_DIR` environment variable to keep it somewhere else.

Backups are in the `backups` folder next to it. They hold your cards, decks, wishlist and price history, but not the password. They are on the same disk, so download one now and then and keep it elsewhere.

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
| `backend/app/analysis.py` | Deck analysis and missing cards |
| `backend/app/bench.py` | Options for each deck |
| `backend/app/table.py` | Gets decks ready for a game |
| `backend/app/game.py` | Starts and stops Forge |
| `backend/app/game_page.js`, `game_page.css` | Set the table inside Forge's page |
| `backend/app/market.py` | Wishlist, trades and sets |
| `backend/app/prices.py` | Price history and what was paid |
| `backend/app/scan.py` | Reads cards in pictures |
| `backend/app/backup.py` | Backups and going back to them |
| `backend/app/access.py` | Password for other devices |
| `backend/app/housekeeping.py` | What is done every hour |
| `backend/app/main.py` | API |
| `backend/app/db.py` | Database tables |
| `frontend/src/` | React interface |

## Roadmap

- [x] Card database and collection API
- [x] Search, add and edit interface
- [x] Find cards by description
- [x] Add many cards at once from a pasted list or CSV
- [x] Scan cards with a webcam or phone camera
- [x] Backups, price history, deck analysis, wishlist, trades and set completion
- [x] Use it from a phone
- [x] Play Commander against the computer
- [ ] A game table in the style of mtgDB

---

mtgDB is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards, nor by Scryfall.
