# Brick Shelf

A small web app, run on your own computer, to keep track of the LEGO sets we own:

- **Add a set by its number** (e.g. `42652`). The app fetches the set's name, picture and **complete parts list** with a picture of every piece.
- **Count a set and mark missing pieces.** For example: set 42652 is missing 1 of its 2 pieces `6312452`. Type the element ID printed in the instructions into *Mark missing* on the set's page, or use the − / + buttons on a piece.
- **Browse the collection like an online shop.** Each set is a tile marked **✓ Complete** or **N missing pieces**. You can search, filter by status or owner, and sort.
- **Keep a list of orphan pieces**: loose pieces you found that don't belong to the set you're counting. While you count, type a number into the orphan page's search box to see straight away whether that piece is in the pile.
- **Automatic matches.** When an orphan piece is the same piece a set is missing, both pages say so (★), and **Put one back** moves it into the set.
- **A Missing pieces page** lists everything missing across all sets, which is handy for ordering replacements.

Pictures are downloaded once and kept in `data/images/`, so the collection still shows its pictures without internet.

## Requirements

- [Node.js](https://nodejs.org) **20.19 or newer** (22 LTS recommended).
- A free **Rebrickable API key**. [Rebrickable](https://rebrickable.com) is the LEGO catalogue the app uses for sets, parts lists and pictures.
  1. Create a free account at rebrickable.com.
  2. Open *Profile → Settings → API* and click **Generate new API key**.
  3. Paste the key on the app's **Settings** page, or put it in a `.env` file (see below).

## Getting started

```bash
npm install
```

```bash
npm start
```

Open **http://localhost:3001**, go to **Settings** and paste your API key. Then click **+ Add a set**.

`npm start` builds the frontend and starts the server. Use `npm run serve` to start again later without rebuilding.

### Development mode (live reload)

```bash
npm run dev
```

The frontend is served on http://localhost:5173 with hot reload and the API on port 3001.

### Optional settings

Copy `.env.example` to `.env` to change these:

| Variable | Default | Meaning |
| --- | --- | --- |
| `REBRICKABLE_API_KEY` | – | API key (instead of entering it on the Settings page) |
| `PORT` | `3001` | Port of the app |
| `HOST` | `127.0.0.1` | Set to `0.0.0.0` to open the app from a phone or tablet on your home Wi-Fi (`http://<computer-ip>:3001`) |
| `DATA_DIR` | `data` | Where the database and pictures are stored |

## How to use it while counting

1. Open the set and sort its pieces out. Pieces are grouped by colour.
2. For each piece you can't find, type its **element ID**, the 6–7 digit number under each piece in the instruction booklet's parts list, into **Mark missing**. Typing it again marks one more missing. A design number such as `3001` also works; if it matches several colours, the app asks which one.
3. Leftover pieces that aren't from this set go on the **Orphan pieces** page. **Find piece** identifies them by element ID or part number, and you can note where they're kept.
4. If an orphan piece is something another set is missing, it's highlighted with ★. Click **Put one back** and the set's count is updated.
5. If you later find a missing piece, lower its missing count with **−**. **Everything found** clears all missing counts for a set.

Spare pieces, the extras that come in the bag, are listed separately. A missing spare doesn't make a set incomplete.

## Project layout

```
server/                 Express API (Node.js)
  index.js              entry point
  app.js                app factory: routes, static frontend
  schema.sql            SQLite schema
  db.js                 database connection and piece-matching rule
  rebrickable.js        Rebrickable API client (rate-limited, paginated)
  images.js             downloads and caches pictures on disk
  routes/sets.js        sets, inventories, missing pieces, stats
  routes/orphans.js     orphan pieces and "put one back"
  routes/catalog.js     piece lookup, image proxy, settings
client/                 React frontend (Vite)
  src/pages/            Collection, Set, Missing pieces, Orphan pieces, Settings
  src/components/       shared UI pieces
test/                   API tests against a fake Rebrickable server
data/                   created on first run: brick-shelf.db + images/ (not in git)
```

### Database

SQLite file `data/brick-shelf.db`:

- **sets**: one row per set we own: set number, name, year, theme, piece count, picture, owner, notes. The same set can be added twice if you own two copies.
- **set_parts**: the set's inventory: part number, element ID, colour, quantity, spare flag, picture and **missing_qty**.
- **orphans**: loose pieces: element ID and/or part number, colour, quantity, where they're kept.
- **settings**: the API key, when it's entered in the app.

An orphan matches a missing piece when it has the same **element ID**, or the same **part number in the same colour**.

### API

| Method | Path | |
| --- | --- | --- |
| GET | `/api/sets` | all sets with status and missing counts |
| POST | `/api/sets` | `{ setNum, owner?, allowDuplicate? }`: fetch and add a set |
| GET / PATCH / DELETE | `/api/sets/:id` | set with inventory / edit owner & notes / remove |
| GET | `/api/sets/:id/find?q=` | find pieces of a set by element ID or part number |
| POST | `/api/sets/:id/reset-missing` | mark everything found |
| PATCH | `/api/set-parts/:id` | `{ missing_qty }` |
| GET | `/api/missing` | all missing pieces across sets |
| GET / POST | `/api/orphans` | list / add (merges with the same piece in the same place) |
| PATCH / DELETE | `/api/orphans/:id` | change count or location / remove |
| POST | `/api/orphans/:id/use` | `{ setPartId, quantity }`: move into a set |
| GET | `/api/catalog/lookup?q=` | identify a piece by element ID or part number |
| GET | `/api/img?u=` | cached picture |
| GET | `/api/stats` | totals for the header |

### Tests

```bash
npm test
```

## Backups

Everything lives in the `data/` folder. Copy it somewhere safe now and then.
