# Travel Pal

**Plan the whole trip on one map.** A Node.js / Express web app on the `travel_pal` MySQL database
(AISE 3309, Assignment 4, Group 1). Search a city on a Leaflet + OpenStreetMap map, browse and filter
its hotels, restaurants and activities, add, edit, move and remove places, plan multi-city trips,
book places into them, see the itinerary and cost, reschedule or cancel, and explore insights across
all 10 tables. Every action shows the exact SQL it ran in a built-in **SQL console**.

![Explore](screenshots/02-city.jpg)

## Problem statement

Planning a multi-city trip means juggling hotels, restaurants and activities across places and dates.
Travel Pal keeps every traveller's trips, stops and bookings in one database and puts them on a map,
so you can find a place, book it into the right stop, and see what the trip will cost.

## Run it (MySQL 8.0 + Node 18 or newer)

**Quick start** (also in `HOW-TO-RUN.txt`): unzip, open a terminal in the `travel-pal` folder, then

```
npm install
npm run setup-db      (asks for your MySQL user and password, writes .env, loads the database)
npm start
```
and open <http://localhost:3000>. The same steps with more detail, for Windows PowerShell:

> PowerShell says *running scripts is disabled*? Use `npm.cmd` instead of `npm` (e.g. `npm.cmd start`).
> Not using `root`? Type that user when `setup-db` asks; it needs rights to create the `travel_pal` database.

1. **Install packages**
   ```powershell
   npm install
   ```
2. **Your MySQL login** goes in `.env`. `npm run setup-db` (next step) asks for it and writes
   the file when it is missing, or when MySQL refuses the password in it. To make it by hand instead:
   ```powershell
   copy .env.example .env
   notepad .env
   ```
   `.env` is ignored by git and must not go in the zip.
3. **Load the database** (this *replaces* any local `travel_pal` database):
   ```powershell
   npm run setup-db
   ```
   This loads `DUMP/travel_pal_a4_dump.sql`: the A3 schema and ~45k rows, plus the A4 upgrade.
   Prefer Workbench? *Server → Data Import → Import from Self-Contained File* with the same dump.
   To build from the A3 scripts instead, run `task3.sql`, `task4.sql`, `SRC/load_data.sql`, then
   `sql/a4_upgrade.sql` (Workbench, or `npm run setup-db -- path\to\file.sql` for each).
4. **Start the server**
   ```powershell
   npm start
   ```
   You should see `Travel Pal running at http://localhost:3000` and `Connected to MySQL 8.0.x`.
   Open <http://localhost:3000>.
5. **Optional: run the tests** in a second terminal while the server runs:
   ```powershell
   npm test
   ```
   About 85 checks over every feature and error path (the live OpenStreetMap import checks are
   skipped, with a note, when OpenStreetMap cannot be reached). The test cleans up the rows it creates.

### Map

The map uses the free **Streets** vector map (OpenFreeMap, OpenStreetMap data, drawn with MapLibre) by
default. Its city and street names follow the viewer's language: the **Aa** picker (top right) chooses
the browser's language, a specific one, or local names; where OpenStreetMap has no name in that
language, a Latin spelling or the local name is shown. The switcher also offers **OpenStreetMap (local
names)** raster tiles and **Satellite** (Esri). Choices are remembered. Tiles need
internet; without it the app switches to an offline outline map (country shapes, then a plain grid
when zoomed in) and keeps working.

**Cities with real neighbourhoods** (`destination.map_detail = 'placed'`): London, Ontario (the
showcase, hand-placed), plus Toronto, New York, Paris, London UK, Rome, Barcelona, Lisbon, Porto and
Tokyo, where every place sits in one of the city's real neighbourhoods and the map shows their
names. In the other 81 cities pins are approximate (scattered near the centre) and marked as such.

## Accounts and permissions

Press **Log in** (top right) to log in or create an account. The server checks every rule; the page only hides buttons that would be refused.

| | Guest | User | Admin |
|---|---|---|---|
| Browse cities, places and public trips | ✓ | ✓ | ✓ |
| Insights page | | | ✓ |
| Plan, edit and cancel **their own** trips | | ✓ | ✓ (any trip) |
| Make a trip private or public, share it by email | | own trips | ✓ |
| See private trips | | own + shared with them | all |
| See the traveller list (names, emails, trip counts) | | | ✓ |
| Look someone up by their exact email to share a trip | | ✓ | ✓ |
| Add, edit, move or delete places and cities, import real places, change hotel prices | | | ✓ |
| SQL console | | | ✓ |

- People sign up and log in with their **email**. The admin logs in as **`group1_3309`** (or `group1_3309@travelpal.local`) (password shared with the group, not stored in this repo: the database keeps only a scrypt hash).
- Passwords are scrypt hashes with a per-user salt. A login sets an HttpOnly cookie; the database keeps only the SHA-256 of the session token (`user_session`).
- New tables and columns are added automatically when the server starts (`lib/schema.js`, `ensureAuthSchema`): `app_user.username / password_hash / role`, `trip.visibility` (existing trips stay public, new trips default to private), `trip_share (trip_id, user_id)` and `user_session`.
- The 2,000 sample travellers have no username or password, so they cannot log in. Their trips are public and read only to everyone but the admin.
- `npm test` creates a temporary admin directly in MySQL (using `.env`), runs every check, then deletes it.

## Features (and the SQL behind them)

| # | Feature | Type | SQL highlights |
|---|---|---|---|
| 1 | **Find places on the map**: city search, type chips, min rating, max price, text, sort | Query | 6-table join (attraction, destination_attraction, destination, LEFT JOIN hotel/restaurant/activity), dynamic `WHERE` with `?` placeholders, correlated `COUNT` subquery |
| 2 | **Add / edit / move / remove places** by clicking the map | INSERT, UPDATE, DELETE | Transaction writes `attraction` + subtype + `destination_attraction`; delete is `RESTRICT`ed while booked, "remove anyway" cancels bookings first; subtype and link rows go by `ON DELETE CASCADE` |
| 3 | **Plan a trip** with several stops | INSERT (transaction) | `trip` then one `trip_destination` per stop, all or nothing; triggers keep stops inside the trip dates |
| 4 | **Book places, itinerary and cost** | INSERT, UPDATE, DELETE, Query | Picker: trip's cities `NOT EXISTS` in `trip_attraction`; trigger rejects bookings outside the stay; cost `GROUP BY city, type WITH ROLLUP` |
| 5 | **Reschedule or cancel a trip** | UPDATE, DELETE | 4 ordered UPDATEs shift trip, stops and bookings together; new trigger blocks dates that strand a stop; `DELETE trip` cascades |
| 6 | **Insights and seasonal pricing** | Query, bulk UPDATE | `destination_traffic` view + `GROUP BY`; hidden gems with `NOT EXISTS`; `GROUP BY country HAVING` + scalar subquery; `UPDATE hotel … WHERE attraction_id IN (subquery)` |
| 7 | **Travellers** | INSERT, UPDATE, DELETE | `UNIQUE` email with a friendly duplicate message; delete cascades to trips |
| 8 | **What's nearby** in every place's popup | Query | Haversine distance in SQL from the `latitude`/`longitude` columns, same city, `ORDER BY metres LIMIT 5` |
| 9 | **Day-by-day trip plan** with each day's route on the map | Query, INSERT | Bookings grouped by day; click a day to see its route from that night's hotel; free days have **Plan this day**, which books into `trip_attraction` with that date pre-filled |

Also: pins merge into bubbles in busy cities, a 3-step welcome tour on first visit (replay it with the **?** button),
loading placeholders, a print-friendly trip page (**Print** on any trip), and keyboard shortcuts:
<kbd>/</kbd> search, <kbd>S</kbd> SQL console, <kbd>1</kbd> to <kbd>5</kbd> switch pages, <kbd>Esc</kbd> close.
Every card and row also works with Tab and Enter. The SQL console lays long statements out clause by clause, with a **Copy** button for pasting into MySQL Workbench.
If MySQL is stopped or the password in `.env` is wrong, a red banner under the header says which and offers **Try again**.

Also: add or remove a city, neighbourhood labels, and the **Guide** page in the app that walks
through the features in demo order.

### Validation and error handling

* Browser: required fields, number ranges, date order, booking-inside-stay, inline messages.
* Server (`lib/validate.js`): the same checks again on every route; parameterised queries only.
* Database: `CHECK`, `UNIQUE`, foreign keys and 5 triggers. `lib/http.js` turns MySQL errors
  (duplicate, FK, CHECK, trigger `SIGNAL`) into plain messages, e.g. *"That place is already booked
  on this trip."*

## The A4 database upgrade (`sql/a4_upgrade.sql`)

Generated by `tools/build_upgrade_sql.py`; already included in the dump.

1. `attraction.latitude` / `longitude` (`DECIMAL(8,6)` / `DECIMAL(9,6)`, nullable, range `CHECK`s).
2. **Showcase city: London, Ontario**: 11 hotels, 15 restaurants and 15 activities placed by hand
   in real neighbourhoods (Downtown, Richmond Row, Old East Village, Wortley Village, Western,
   Byron, Masonville…), demo traveller **Alex Rivera** with two complete trips, and 24 short trips
   for existing travellers. Hotel and restaurant names are fictional; activities are public
   landmarks with synthetic prices.
3. Nine more cities get real neighbourhood placement: each existing attraction is moved into one of
   7 to 9 real neighbourhoods (by name when it mentions one, e.g. "Alfama Guided Tour") and its
   address area renamed to match; `destination.map_detail` marks these cities as `placed`.
4. Every other attraction gets an approximate position (a deterministic scatter within ~2.5 km of
   its city centre). "Move pin" fixes any of them.
5. Trigger `trg_trip_dates_cover_stops`: a trip's dates can no longer be changed so that a stop
   falls outside them (the A3 triggers only checked a stop when the stop itself changed).
6. `destination_traffic` view (same as A3 task 8).
7. Real-place columns on `attraction` (`osm_ref` UNIQUE, `street_address`, `website`, `opening_hours`,
   `photos_checked_at`) and a new table **`attraction_photo`** (local file name, Commons image URL,
   credit, licence, source page, a "taken nearby" flag and order; `ON DELETE CASCADE` from `attraction`). Empty until `npm run enrich` fills them.
   The server adds these pieces itself (never dropping anything) if it starts on an older database.

## Real places and photos (`npm run enrich`, optional)

With the app's database set up, run:

```powershell
npm run enrich
```

It needs internet and no API keys, and takes roughly 30 to 60 minutes for all 91 cities (the free
Overpass server sets the pace). For every city it:

1. asks OpenStreetMap's Overpass API for named hotels, guest houses, restaurants, cafés, bars, pubs,
   bakeries, museums, galleries, theatres, viewpoints, landmarks, castles, parks and gardens, around
   each neighbourhood in the ten real-street cities and around the centre plus six spots 1.4 km out
   everywhere else;
2. gives every **generated** place in that city the identity of a real place of the same kind (name,
   street address, exact position, cuisine, opening hours, website), so existing trips and bookings
   stay valid, then **adds** real places up to 30 hotels, 80 places to eat and drink and 50 sights in
   the ten real-street cities, and 15, 35 and 25 in the others. London, Ontario keeps its hand-made
   places and gains real ones. A city whose generated places are all matched becomes a
   *real neighbourhoods* city (`map_detail = 'placed'`), with area names from OpenStreetMap;
3. records **Wikimedia Commons** photo links (the photo tagged on the place in OpenStreetMap or
   Wikidata) with their credit and licence in `attraction_photo`. Nothing is downloaded yet.

**Photos load only when needed.** The first time anyone opens a place, the app downloads its photo
from Commons into `public/photos/` and serves that copy from then on. If a place has no tagged photo,
the app asks Commons once, at that moment, for photos taken within 40 m (shown as *Taken nearby*,
remembered in `photos_checked_at`). So the disk only holds photos of places someone has looked at.
`npm run clear-photos` deletes the downloaded copies to free space; they come back when viewed.

Run it again any time, or stop it with Ctrl+C and run it later: places it already matched are
refreshed, not duplicated. Options: `--city Paris` (one city), `--only-placed` (just the ten
real-street cities), `--no-photos`, `--nearby-photos` (look up nearby photos now instead of on
first view; slower), `--download-photos` (download every photo now, for an offline copy) and
`--dry-run` (shows what it would do without writing anything).

### More cities

`npm run add-cities` adds Syracuse, Albany, Buffalo, Rochester, Lake Placid, Burlington (Vermont),
Portland (Maine), Trois-Rivières, and in British Columbia Kamloops, Vernon, Kelowna, Squamish,
Chilliwack and Penticton, in Ontario Simcoe, Oakville and Milton, and 25 more US cities from Philadelphia to Anchorage (Ottawa
is already there), then fills each with real places from
OpenStreetMap. Safe to run again; cities that already exist are skipped. Edit the list at the top of
`tools/add-cities.js` to add others.

### Real places layer on the map

In any city, the **Real places** button (top right of the map) shows every named hotel, restaurant,
café, bar, museum, park and more that OpenStreetMap has in view, as small coloured dots, once you zoom
in to street level. Places already in Travel Pal are not repeated. Click a dot for its address, hours
and website, and **Add to Travel Pal** to insert it into the city (the same `attraction`, subtype and
`destination_attraction` rows as adding a place by hand, in one transaction; `osm_ref` stops it being
added twice). Answers are cached for 15 minutes to go easy on the free server. It needs internet.

Places with no photo show a coloured placeholder. Place data © OpenStreetMap contributors (ODbL); photos by their
authors on Wikimedia Commons under the licence shown with each one.

After enriching, run `npm run dump` to write the enriched database to `DUMP/travel_pal_a4_dump.sql`
(it uses `mysqldump` and your `.env`), so the submission zip carries the same data, photo links
included. The photos themselves download on first view, so `public/photos/` can be left out.

## Project structure

```
server.js            Express app: static files, API routes, startup DB check
db.js                mysql2 pool, query + transaction helpers that log SQL for the console
lib/http.js          async wrapper, JSON responses, MySQL error -> friendly message
lib/validate.js      server-side validation
lib/sql.js           shared attraction + subtype SELECT
lib/osm.js           OpenStreetMap (Overpass) queries and place mapping, shared by enrich and the map layer
lib/photos.js        Wikimedia Commons lookups and the on-demand photo cache
lib/schema.js        adds the real-place columns and attraction_photo to an older database
routes/              destinations, attractions, trips (stops, bookings, cost), users, insights, osm (live layer)
public/              index.html, css/app.css, js/ (one module per page), brand/ (logo set)
sql/a4_upgrade.sql   A4 schema/data upgrade
DUMP/                travel_pal_a4_dump.sql (full database after testing)
tools/               setup-db.js, smoke-test.js, enrich.js, dump-db.js, clear-photos.js, build_upgrade_sql.py, screenshot helpers
docs/                PROMPTS.md, DEBUG_LOG.md, DEMO_SCRIPT.md
screenshots/         one per screen and flow
```

## Brand

`public/brand/`: logo mark (map pin with a compass star), horizontal wordmark (light and dark),
app icon / favicon, and hotel / restaurant / activity / trip glyphs. Palette: harbour ink `#0B3B4F`,
lagoon teal `#14B8A6`, sunset coral `#F2644C`, sand `#FBF7F0`; hotels indigo, restaurants orange,
activities green. Type: Fraunces (headings) and Inter (UI).

## Packaging the submission zip

Include everything except `node_modules/`, `.env` and `public/photos/` (photos re-download on first view). Re-export the dump as
the very last step with `npm run dump` (or Workbench *Data Export*, "Include Create Schema", dump
stored routines/triggers) so it holds the data after your own testing and enrichment.
