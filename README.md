# Brick Shelf

A small web app, run on your own computer, to keep track of the LEGO sets we own:

- **Add a set by its number** (e.g. `42652`). The app fetches the set's name, picture and **complete parts list** with a picture of every piece. New sets start as **To count**.
- **Add many sets quickly**: in the *Add a set* dialog, press **Shift+Enter** (or click **Add next**) to add a set and type the next number straight away. Sets are fetched one after another in the background, and the dialog lists what was added. Plain **Enter** adds a single set and opens it.
- **Plan the counting on a board** with three columns: **To count → Counting → Counted**. Drag sets to put them in the order you want to count them in, and between columns as you go. Set a weekly goal (in sets or pieces) and the queue is split into weeks: *This week*, *Next week*, *Week of 14 Dec*… The board shows how far you are, your actual pace, and when you'll be done.
- **Count a set and mark missing pieces.** For example: set 42652 is missing 1 of its 2 pieces `6312452`. Type the element ID printed in the instructions into *Mark missing* on the set's page, or use the − / + buttons on a piece.
- **Browse the collection like an online shop.** Each set is a tile marked **To count**, **Counting**, or (once counted) **✓ Complete** / **N missing pieces**. You can search, filter by status or owner, and sort.
- **Keep a list of orphan pieces**: loose pieces you found that don't belong to the set you're counting. While you count, type a number into the orphan page's search box to see straight away whether that piece is in the pile.
- **Identify pieces from a photo.** On the *Orphan pieces* page, click **📷 Identify piece** and scan the QR code with your iPhone. The phone opens a camera page; each photo you take appears on the Mac with the most likely pieces and colours. If one of your sets is missing that piece, it says so and **Put back** returns it to the set; otherwise **Add to orphan pieces**. You can also choose or drop photos on the Mac itself.
- **Automatic matches.** When an orphan piece is the same piece a set is missing, both pages say so (★), and **Put one back** moves it into the set.
- **A Missing pieces page** lists everything missing across all sets, which is handy for ordering replacements.

Pictures are downloaded once and kept in `data/images/`, so the collection still shows its pictures without internet.

## Identifying pieces with your iPhone

Recognition is done by [Brickognize](https://brickognize.com), a free LEGO recognition service: only the photo is sent to it, nothing else.

To use the iPhone camera, the app has to be reachable on your home Wi-Fi:

1. Add `HOST=0.0.0.0` to your `.env` file (copy `.env.example` if you don't have one).
2. Start the app with `npm start` (the phone page needs the built app, so not `npm run dev`).
3. The first time, macOS may ask whether *node* may accept incoming connections: click **Allow**.
4. On the *Orphan pieces* page, click **📷 Identify piece** and scan the QR code with the iPhone's Camera app. The iPhone must be on the same Wi-Fi as the Mac.

Keep the page open on the phone and take as many photos as you like. They queue up on the Mac and you handle them one by one. Tips for good results: a plain contrasting background (white paper for dark pieces), good light, and the piece close up.

### Many pieces in one photo

You can also photograph a whole pile at once: spread the pieces out on the table so they don't touch, and take one photo from above. A wooden table, uneven light and things at the edge of the photo (books, the edge of the table) are fine. The app finds the pieces itself and draws a box around each one (numbered, unless there are lots):

- **Zoom in** with the − / + buttons, the + and − keys, pinching on the trackpad (or ctrl + scroll wheel), or pinching on a phone. **Fit** shows the whole photo again. Scroll (or drag with one finger) to move around.
- **Click (or tap) a box** to choose it. Then drag it to move it, drag its corners to resize it, or click **Leave out** (or press Delete) for a shadow or a bit of table.
- **Drag across the photo** to draw a box around a piece it missed. On a phone, turn on **✏️ Draw boxes** first, because one finger moves the photo.
- The **Find** slider goes from *only clear pieces* to *faint ones too*. Pieces close to the colour of the table (brown or tan on wood, light grey on white paper) are the ones most likely to be missed: turn it up, draw their boxes, or photograph them on a contrasting sheet.
- Pieces that touch are told apart by colour; two touching pieces of the same colour may get one box.
- **Identify N pieces separately** cuts the photo into one picture per piece. Each picture is identified on its own and joins the queue as *Piece 1 of N*, *Piece 2 of N*, and so on. **It's one piece** treats the photo as a single piece.

Once the pieces are identified:

- Pieces that look the same (same part, same colour) are shown together, e.g. *×3* in the list. **Add 3 to orphan pieces** adds them all at once. Untick any that aren't the same piece, and they stay in the queue.
- The **Add** and **Skip** buttons stay at the bottom of the dialog, so you don't have to scroll past the colours. Only the likely colours are shown, and **All N colours…** shows the rest. On a computer, **Enter** adds and **S** skips.
- **✓ Add the sure ones** adds every piece that Brickognize recognised with confidence, in the colour it saw, to the orphan pile (kept in the place you last typed). Pieces a set is missing are left for you to put back, along with anything it couldn't match. **Skip all** clears everything still in the queue.
- A photo you choose is shown straight away. A photo that arrives from the iPhone while you're busy with another piece shows a **📷 A new photo arrived — Show it** note instead.

The pieces are found in your browser, without any extra service. Then one request per piece goes to Brickognize, two at a time, so a photo of 80 pieces takes a minute or two to work through. Photos are sent at up to 3000 pixels so that each small piece still has enough detail. If the app treats a photo of several pieces as one piece, use **Several pieces in this photo? Split it**.

With `HOST=0.0.0.0`, anyone on your home network can open the app, so only do this on a network you trust.

Without the iPhone, **Choose photos on this computer** (or dragging photos onto the dialog) works the same way.

If you open the app itself on a phone or tablet (e.g. `http://<mac-ip>:3001` on an iPad), **📷 Identify piece** uses that device's own camera: tap **Take a photo** instead of scanning a QR code. **Use another phone instead** brings the QR code back.

## Set prices

Each set can show two prices, from two free services:

- **At LEGO**: what the set cost at LEGO when it came out (US, UK, Canada and Germany), from [Brickset](https://brickset.com). Create a free account and [request an API key](https://brickset.com/tools/webservices/requestkey). A key allows about 100 lookups a day; with more sets, the rest get their price the next day.
- **Sells new / used**: the average price the set sold for on [BrickLink](https://www.bricklink.com) in the last 6 months, new and used, in the currency you choose. You can count sales from stores everywhere or from one region, e.g. Europe. On BrickLink's API registration page you get a *consumer key* and *consumer secret*. Then register the IP address your computer uses on the internet to get an *access token* and *token secret*: BrickLink only answers calls from that address. If your address changes, the app says so and names the new one to register.

Enter the keys under **Settings → Set prices**, where **Test it** checks them. Prices are looked up when you add a set. **↻ Update prices** on the collection page looks up any set without a price, or with prices older than a week (or in another currency than the one chosen). The collection page shows each set's price and the total: what the sets cost at LEGO, and roughly what they're worth today (sold used, or new where none sold used). Sort by **Highest value** to see the most valuable sets first.

The BrickLink price is for a complete set; sets with missing pieces are worth less.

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
| `BRICKOGNIZE_URL` | `https://api.brickognize.com` | Piece recognition service |

## How to use it while counting

1. Pick the next set from the top of **To count** on the board and click **▶** (or drag it to *Counting*, or click **Start counting** on the set's page). Sort its pieces out; on the set's page pieces are grouped by colour.
2. For each piece you can't find, type its **element ID**, the 6–7 digit number under each piece in the instruction booklet's parts list, into **Mark missing**. Typing it again marks one more missing. A design number such as `3001` also works; if it matches several colours, the app asks which one.
3. Leftover pieces that aren't from this set go on the **Orphan pieces** page. **Find piece** identifies them by element ID or part number, and you can note where they're kept.
4. If an orphan piece is something another set is missing, it's highlighted with ★. Click **Put one back** and the set's count is updated.
5. When you've been through every piece, click **✓** on the board or **Finish counting** on the set's page. The set moves to *Counted* and shows **✓ Complete** or how many pieces are missing.
6. If you later find a missing piece, lower its missing count with **−**. **Everything found** clears all missing counts for a set.

Marking a piece missing on a set that's still *To count* moves it to *Counting* automatically.

### The plan

On the board, fill in **My plan: count N sets (or pieces) per week**. Pieces per week is the better measure if your sets vary a lot in size. The *To count* column is then split into weeks in board order, and the panel above shows:

- this week's progress against the goal (sets counted since Monday count towards it);
- the date everything will be counted if you stick to the plan;
- your real pace over the last four weeks, and when you'll finish at that pace.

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
  brickognize.js        piece recognition from photos
  prices.js             Brickset (LEGO prices) and BrickLink (sales, OAuth 1.0 signed) clients
  capture.js            photo sessions (iPhone → Mac), identified two at a time
  routes/sets.js        sets, inventories, missing pieces, stats
  routes/orphans.js     orphan pieces and "put one back"
  routes/catalog.js     piece lookup, image proxy, settings
  routes/prices.js      price keys, looking prices up, "update all prices" in the background
client/                 React frontend (Vite)
  src/pages/            Collection, Board, Set, Missing pieces, Orphan pieces, Settings, Capture (phone)
  src/plan.js           weekly plan, pace and finish-date maths for the board
  src/segment.js        finds the separate pieces in a photo of many pieces
  src/components/       shared UI pieces
test/                   API tests against fake Rebrickable, Brickognize, Brickset and BrickLink servers, piece-finding tests
data/                   created on first run: brick-shelf.db, images/, captures/ (not in git)
```

### Database

SQLite file `data/brick-shelf.db`:

- **sets**: one row per set we own: set number, name, year, theme, piece count, picture, owner, notes, and the counting stage (`todo`, `counting`, `done`) with its position on the board and when counting started and finished. The same set can be added twice if you own two copies.
- **set_parts**: the set's inventory: part number, element ID, colour, quantity, spare flag, picture and **missing_qty**.
- **orphans**: loose pieces: element ID and/or part number, colour, quantity, where they're kept.
- **set_prices**: per set number (shared by copies): LEGO prices from Brickset, BrickLink's average sold prices new and used with the currency, when each was looked up, and why a lookup failed.
- **settings**: the API keys, when they're entered in the app, the price currency and region, and the weekly plan.

Databases from older versions are upgraded automatically on start: existing sets become *To count*, except sets that already have missing pieces marked, which become *Counting*.

An orphan matches a missing piece when it has the same **element ID**, or the same **part number in the same colour**.

### API

| Method | Path | |
| --- | --- | --- |
| GET | `/api/sets` | all sets with status and missing counts |
| POST | `/api/sets` | `{ setNum, owner?, allowDuplicate? }`: fetch and add a set |
| GET / PATCH / DELETE | `/api/sets/:id` | set with inventory / edit owner, notes or `stage` / remove |
| PUT | `/api/board/:stage` | `{ ids }`: new order of a board column; moves the listed sets into it |
| GET / PUT | `/api/plan` | `{ unit: 'sets' \| 'pieces', amount }` per week |
| GET | `/api/sets/:id/find?q=` | find pieces of a set by element ID or part number |
| POST | `/api/sets/:id/reset-missing` | mark everything found |
| PATCH | `/api/set-parts/:id` | `{ missing_qty }` |
| GET | `/api/missing` | all missing pieces across sets |
| GET / POST | `/api/orphans` | list / add (merges with the same piece in the same place) |
| PATCH / DELETE | `/api/orphans/:id` | change count or location / remove |
| POST | `/api/orphans/:id/use` | `{ setPartId, quantity }`: move into a set |
| GET | `/api/catalog/lookup?q=` | identify a piece by element ID or part number |
| GET | `/api/img?u=` | cached picture |
| POST | `/api/capture/sessions` | `{ id? }`: start (or reuse) a photo session; returns the phone link and QR code |
| GET | `/api/capture/sessions/:id` | photos in a session with their recognition results |
| POST | `/api/capture/sessions/:id/photos` | upload a photo (JPEG/PNG/WebP body); it's identified in the background. For a piece cut out of a photo add `?parent=<photoId>&box=left,top,width,height&piece=2&pieces=7` (box as fractions) |
| PATCH | `/api/capture/sessions/:id/photos/:photoId` | `{ handled: 'orphan' \| 'set' \| 'skipped' \| 'split' \| null }` or `{ retry: true }` |
| PATCH | `/api/capture/sessions/:id/photos` | several at once: `{ ids: [...], handled }` |
| GET | `/api/catalog/colors` | all colours, with their BrickLink ids |
| GET | `/api/stats` | totals for the header |
| GET / PUT | `/api/prices/settings` | price keys (shown masked) / `{ bricksetKey?, bricklink?: { consumerKey, consumerSecret, token, tokenSecret } \| null, currency?, region?, retailCountry? }` |
| POST | `/api/prices/settings/test` | `{ service: 'brickset' \| 'bricklink' }`: check the keys |
| POST | `/api/sets/:id/prices` | look up this set's prices now |
| POST / GET | `/api/prices/update` | `{ all? }`: update the collection's prices in the background / progress |

### Tests

```bash
npm test
```

## Backups

Everything lives in the `data/` folder. Copy it somewhere safe now and then.
