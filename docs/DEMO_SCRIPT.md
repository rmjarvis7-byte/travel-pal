# Live demo script (about 6 minutes)

Before the lab: `npm run setup-db` (fresh data), `npm start`, open <http://localhost:3000>, press
**SQL** once so the console is ready. Keep `npm test` output as a backup.

1. **Problem statement**: Guide tab, read the two-line pitch.
2. **Feature 1, find places**: Explore → search "London" → pick *London, Canada* (showcase).
   Toggle Restaurants off, set Max $ to 20, sort Top rated. Open the SQL console: one query with
   6 tables and a correlated subquery.
3. **Feature 2, add a place**: *Add a place* → click near the river → Activity "Thames River
   Sunset Cruise", $29, 1.5 h. Try price −5 first to show validation. Pin and list update.
4. **Feature 4, book it**: open the new pin → *Add to trip* → filter "Homecoming" → choose
   Oct 20 (outside the stay): the database trigger refuses. Fix to Oct 17, 6 pm. Book.
5. **Feature 4, itinerary and cost**: Trips → Western Homecoming Weekend (pinned under Demo
   trips): the cruise sits under its day, the cost table (ROLLUP) updates, and clicking a day
   draws that day's route on the map. On the Southwestern Ontario Loop, Toronto's free days have
   **Plan this day**, which opens the booking list with the date filled in.
5b. **Feature 8, what's nearby**: in Explore open any London pin: the popup lists the 5 closest
   places with walking times (haversine distance in SQL) and draws faint lines to them.
6. **Feature 5, reschedule**: *Reschedule* one week later with "move stops and bookings" ticked;
   all bookings move. Untick it and try to shorten the trip: the new trigger refuses.
7. **Feature 2, remove**: back on the map, *Remove* the cruise: RESTRICT explains it is booked;
   choose "cancel 1 booking and remove".
8. **Feature 3, plan a trip**: Trips → *New trip* for Alex: London then Toronto. Then *Cancel trip*
   and read the cascade counts.
9. **Feature 6, insights**: leaderboard by country, hidden gems, raise France 4★+ hotel prices 10%.
10. **Polish, 30 seconds**: press <kbd>/</kbd> to search, <kbd>S</kbd> for SQL, **Print** on a trip,
    and the **?** tour. If MySQL is stopped, the red banner explains what to fix.
11. **Developer's reflection** slide (see PROMPTS.md and DEBUG_LOG.md).
