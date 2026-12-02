# Debug log

Bugs and design problems found while testing the AI-generated code, and how each was fixed.
Rounds 1 to 3 were critical reviews against the rubric and as a first-time user.

| # | Found by | Problem | Cause | Fix |
|---|---|---|---|---|
| 1 | Review of the team draft | Changing a trip's dates could leave its stops outside the trip | The A3 triggers only check a stop when the stop row changes, not when the trip changes | New trigger `trg_trip_dates_cover_stops` on `trip`, plus a "move stops and bookings with the trip" option |
| 2 | Designing #1 | Shifting a trip by N days failed whichever table was updated first | Every order violated one of the triggers mid-way | 4 ordered UPDATEs in one transaction: widen trip, move stops, move bookings, narrow trip |
| 3 | Round 1, numbers looked off | "Most visited" average rating was wrong | Joining bookings multiplied each attraction's rating by its booking count (fan-out) before `AVG` | Average rating moved to a correlated subquery |
| 4 | Round 1, UI read-through | Filter chips said "Activitys" | Label built as `type + 's'` | Explicit plural labels |
| 5 | Round 1 | Trips filtered by a traveller still highlighted "Upcoming" while showing all trips | Chip state not synced when the route changed the filter | `syncWhen()` after every filter change |
| 6 | Round 1 | Demo trip "Western Homecoming Weekend" showed as Past | Seed dates were Oct 2026 | Moved to Oct 2027 in the generator |
| 7 | Round 2, screenshots | Map painted over the sidebar and header at street zoom | The 1:10m land outline has coordinates in the millions at zoom 13 and Chromium mis-paints them | Outline drawn only below zoom 8; plain land colour and a grid above |
| 8 | Round 2 | Modals rendered half-blank | `backdrop-filter: blur` on top of Leaflet layers | Removed the blur |
| 9 | Round 2 | City dropdown in "Plan a new trip" was cut off | The list lived inside the modal's scrolling body | Dropdown is now fixed-positioned on `<body>` |
| 10 | Round 2 | "Cancel" in the map banner was invisible | White text on a white button inherited from the banner | Explicit button colour |
| 11 | Round 3, phone layout | The London city bubble ("41") sat on top of London's pins | Race: the world bubbles loaded after the city was opened from a link | `drawCities()` does nothing while a city is open |
| 12 | Round 3, phone layout | Trip title squeezed into a narrow column | Header actions in the same flex row | Header stacks on small screens |
| 13 | Round 3, `npm run setup-db` | Setup hung forever on `a4_upgrade.sql` | A regex to skip comment-only statements backtracked exponentially on a long comment header | Replaced with a line filter |
| 14 | Round 3 | Setup then failed with a syntax error near `SET @tor` | A `;` followed by a `-- comment` on the same line was not seen as the end of a statement | Ignore trailing `--` comments when looking for the delimiter |
| 15 | Round 4, click-through test | In a place's popup, "Add to trip" did nothing and "Nearby" spun forever | After the nearby list loaded, `popup.update()` re-ran the popup's content function, which replaced the list and dropped every button handler | Re-layout the popup without regenerating its content |
| 16 | Round 4, phone layout | The SQL button and the tour's last step were off screen on phones | The full wordmark plus five nav icons pushed the header wider than 390 px | Logo mark only and tighter nav below 560 px |
| 17 | Round 4, first-time user | Small cities like Lisbon showed only bubbles of 2 and 3 | Pins clustered at every zoom below street level | Cluster only cities with more than 25 places; wider (about 330 m) spread inside each neighbourhood |
| 18 | Round 4, first-time user | The hand-made demo trips were hard to find among 3,000 trips | The list is sorted by date and Alex's trips are in 2027 | Demo trips pinned at the top of Trips and opened by default |
| 19 | Round 4 | Neighbourhood names covered pins | Leaflet tooltips sit above the marker pane | Labels moved to their own pane under the pins |
| 20 | Round 4 | Toasts covered the map's zoom buttons | Toasts were top right | Moved to the bottom centre |
| 21 | Round 5, first-time user | A trip's plan jumped from "Day 5" back to nothing for Toronto, so free days were invisible | Only days with bookings got a heading | Every day of each stop is listed; empty days say "free day" with a **Plan this day** button that pre-fills that date |
| 22 | Round 5 | Average ratings showed as "4" next to "4.12" | Whole-number averages lost their decimals | Always two decimals |
| 23 | Round 6, MySQL stopped | Explore crashed with a blank sidebar and every page only showed toasts | The city list load had no error handling and nothing explained the cause | Red banner under the header that names the likely fix (service stopped, wrong password, missing database) with **Try again**; Explore shows a retry panel |
| 24 | Round 6 | A link to a city that no longer exists left the previous city open | `openCity` returned early on a 404 | Falls back to the world view |
| 25 | Round 6, empty states | "No trips match." and an empty travellers table gave no next step | Plain text placeholders | Shared empty-state panel with a **Clear search** button |
| 26 | Round 6, data realism | Placed cities had names like "The Carlton Hotel - Paris" | Generic generated names with a city suffix | Hotels and activities in placed cities take their neighbourhood instead ("The Carlton Hotel Bastille", "Bastille Art and Architecture Walk") |
| 27 | Round 6, phone layout | The travellers table hid its buttons off the right edge on phones | Seven columns in 390 px | ID, email and date columns hidden on phones, Plan trip shrinks to its icon |
| 28 | Round 6, first-time user | "Add to trip" listed strangers' trips first and said "no trips stop here" when a filter simply matched nothing | Date order only; one empty message for both cases | Demo trips listed first; separate "no trips match" message |
| 29 | More OpenStreetMap data, re-run test | Running `npm run enrich` a second time added another 29 places to Austin instead of refreshing them | Once Austin gained real neighbourhoods, the second run searched around those neighbourhoods instead of the centre and ring it used the first time, so it found different places | Search spots depend on a fixed list of the ten hand-placed cities, not on `map_detail`, so every run asks the same question |
| 30 | Real places layer, screenshot | The "OpenStreetMap ↗" link sat under the popup's close button | Both in the top-right corner | Room kept for the close button |
| 31 | Real places layer, offline test | With OpenStreetMap unreachable, each map move waited about 20 seconds and printed a stack trace on the server | The layer used the bulk import's three retries per mirror, and every 503 was logged as a crash | One try with a 30 second limit for the layer; expected 503s are no longer logged as crashes |
| 32 | Full import on the user's PC | After 42 of 91 cities, `public/photos` held 3,469 photos (847 MB) and Wikimedia started refusing downloads (HTTP 429) | The import downloaded every photo up front, most of them for places nobody would open | The import stores Commons links only; the server downloads a photo the first time it is viewed and looks for nearby photos the first time a place is opened; `npm run clear-photos` frees the old copies |
| 33 | Full import on the user's PC | Porto, Tokyo, Dubai and Bangkok failed with "Data too long for column 'image_url'" | Commons URLs for non-Latin file names run past 500 characters | URL columns widened to 2048 characters (the server widens existing ones), and one bad photo link no longer stops a city |
| 34 | First photo views on the user's PC | Every photo returned 502 | Commons thumbnails are served from `thumb.wikimedia.org`, but only `upload.wikimedia.org` was on the download allow-list | Both Wikimedia image hosts allowed |
| 35 | Live layer on the user's PC, two days running | "Real places" always said OpenStreetMap could not be reached | Both Overpass servers the app knew were down (502 and timeouts); the one working server (maps.mail.ru) takes over 20 s and was not on the list | Four servers listed; the live layer asks all of them at once and uses the first answer, waiting up to 75 s |
| 36 | Adding a gym by hand, then re-running the import for Milton | Aspire Climbing, added by hand, was renamed into another OSM place | The import treated every place without an OpenStreetMap id as a generated sample to re-skin | Only the original generated places (ids up to 1541) are re-skinned; places people add in the app are never touched |

Error paths covered by `npm test` (about 57 checks): duplicate email, bad email, empty name, hotel price 0,
rating 6, latitude 95, trip with no stops, end before start, booking outside the stay (trigger),
double booking (PK), shrinking dates past a stop (trigger), deleting a booked place (RESTRICT),
duplicate city (UNIQUE), removing a city that trips visit, percent change out of range, unknown and
non-numeric ids.
