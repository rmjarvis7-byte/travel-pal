# Prompt log

AI tool: Claude (Claude Code), used as the main code generator and reviewer, working against a
MySQL 8.0.46 copy of our A3 database. Teammates can add their own Copilot / ChatGPT prompts below.

## 1. The generation prompt (verbatim)

> ok can we generate this project, design a nice theme, logoset, etc, make this general plan into a
> working program. once it is done, analyse the results critically, both via the rubric requirements
> and as a general user. revamp it. repeat this process a few times, aim to work for about an hour or
> so, improving upon this app. by the end, I want to be able to search through a map interface for an
> example city with complete-generated data, interact with attractions, hotels, add them, remove them,
> everything conveyed in previous submissions

Context given with it: our Assignment 4 plan (6 features, rubric table), the fixed A3 schema
(lowercase names, AUTO_INCREMENT, cascades, CHECKs, triggers), the A4 spec and rubric PDFs, and a
teammate's draft repo. Constraints: Node/Express + mysql2, credentials only in `.env`, free map
(Leaflet + OpenStreetMap), use the database's latitude/longitude.

## 2. Review prompts used between rounds

> Review the app against the A4 rubric: 5 distinct functionalities each verifiable in the UI, a mix
> of INSERT/UPDATE/DELETE and SELECT, at least 2 interesting queries, intuitive UI, validation and
> error handling, clean code. List what would lose marks.

> Now use it as a first-time traveller on a laptop and on a phone. What is confusing, broken or ugly?

> Write an end-to-end test that hits every route, including every error path (CHECK, UNIQUE, FK
> RESTRICT, triggers), and cleans up after itself.

## 3. Prompts for the reflection slide (pick 3 to 5)

1. The generation prompt above.
2. "Attractions have no coordinates, only destinations do. Add nullable latitude/longitude to
   attraction, hand-place a full showcase city (London, Ontario), and scatter the rest near their
   city centre, as a re-runnable SQL script."
3. "Rescheduling a trip must move its stops and bookings too, but the A3 triggers reject every
   update order. Find an order that satisfies them inside one transaction."
4. "Show the SQL behind every click so we can explain UI click → SQL in the demo."
5. "Make `npm run setup-db` load the dump on Windows without PowerShell `<` redirection."

## What the AI got wrong (for the reflection)

See `DEBUG_LOG.md`: e.g. a fan-out join that skewed an average, a regex that hung the setup
script, and a map layer that mis-painted at street zoom. Each was caught by testing, not by
reading the code.

## Real places and photos

> is there any way we can scrape google maps data or something so its more thoroughly detailed, access to images for attractions, etc

> im a little concerned with wikimedia photos for little restuarants and stuff bc id like images for that if possible, but i think pass on tripadvisor api if calls are limited

> pass on pexels and mapillary

Decision: no Google scraping (against Google's terms) and no paid or keyed APIs. Real place data
comes from OpenStreetMap (Overpass API, ODbL) and photos only from Wikimedia Commons, with credit
and licence stored per photo. Small restaurants rarely have a Commons photo, so the app falls back
to Commons photos taken within 40 m (labelled "Taken nearby") and then to a coloured placeholder.

> can we get a lot more data from openstreetmap into our interactive map

Decision: both a bigger bulk import and a live layer. `npm run enrich` now covers all 91 cities with
more kinds of places (bars, pubs, bakeries, theatres, castles, guest houses and more) and higher
targets, turning approximate cities into real-neighbourhood cities. The map gains a **Real places**
layer that shows what OpenStreetMap has in view, with one-click import into Travel Pal.

> is there a way we can pull images as they are needed, rather than all preemptively?

Decision: yes. The import now stores each photo's Commons link, credit and licence; the server
downloads a photo the first time it is viewed and caches it, and looks for "taken nearby" photos the
first time a place is opened.

> can the urls be changed to be the actual name rather than this number?

Decision: links read `#/explore/london-canada`, `#/explore/paris-france/montmartre-guided-tour-215` and
`#/trips/western-homecoming-weekend-3001`. Places and trips keep their id at the end because names
repeat; old number-only links still open and switch to the readable form.

> can we add the bowling alley in simcoe ontario, and the indoor skydiving in oakville

Decision: the OpenStreetMap import and the live layer now also pick up bowling alleys, arcades,
escape rooms, water parks, trampoline parks, mini golf, ice rinks, indoor skydiving and climbing gyms, so places like these
are found in every city, not only the two asked for.

> can we also add aspire climbing gym milton ontario
