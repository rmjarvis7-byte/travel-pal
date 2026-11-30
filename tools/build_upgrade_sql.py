"""Generates sql/a4_upgrade.sql.

Run:  python tools/build_upgrade_sql.py
The output is plain SQL, committed to the repo, so nobody needs Python to set up the app.

What the upgrade does (all idempotent-safe on a fresh A3 database):
  1. Adds attraction.latitude / attraction.longitude (nullable, range-checked) so every
     hotel, restaurant and activity can be pinned on the map.
  2. Adds the showcase city London, Ontario (home of Western University) with a full,
     hand-placed set of hotels, restaurants and activities, a demo traveller and trips.
  3. Gives every other attraction an approximate map position near its city centre.
  4. Adds a trigger so a trip's dates can never be changed to exclude one of its stops.
  5. (Re)creates the destination_traffic view used by the Insights page.

Names of hotels and restaurants are fictional, like the rest of the A3 data set.
Activities use public landmarks (parks, museums); prices are synthetic.
"""
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "sql", "a4_upgrade.sql")

def q(s):
    return "'" + s.replace("\\", "\\\\").replace("'", "''") + "'"

# (name, area, lat, lng, rating, room_type, price, description)
HOTELS = [
    ("The Forks Riverside Hotel", "Downtown", 42.98530, -81.25390, "4", "Standard King", 189.00,
     "A full-service hotel steps from the Forks of the Thames, with Wi-Fi, an on-site bistro and river-view rooms."),
    ("Richmond Row Boutique Inn", "Richmond Row", 42.99180, -81.25180, "5", "Deluxe Queen", 239.00,
     "A twelve-room boutique inn above the shops of Richmond Row. Breakfast and evening wine hour included."),
    ("Covent Garden Suites", "Downtown", 42.98290, -81.24900, "4", "One-Bedroom Suite", 265.00,
     "Apartment-style suites beside the market, with kitchenettes and a rooftop terrace."),
    ("Old East Lofts Hotel", "Old East Village", 42.98720, -81.22920, "4", "Standard Queen", 152.00,
     "Converted warehouse lofts in the Old East Village arts district, near the Western Fair farmers' market."),
    ("Mustang Campus Inn", "Western University", 43.00450, -81.26950, "3", "Two Queen Beds", 139.00,
     "A practical hotel a short walk from Western's main gates. Popular with visiting families on move-in weekend."),
    ("Wortley Village Guesthouse", "Wortley Village", 42.97150, -81.25230, "5", "Standard Double", 175.00,
     "A restored 1890s home with five rooms on a leafy street in Wortley Village. Homemade breakfast."),
    ("Masonville Park Hotel", "Masonville", 43.02470, -81.27760, "3", "Two Double Beds", 129.00,
     "A select-service hotel near Masonville Place with free parking and an indoor pool."),
    ("Springbank Lodge", "Byron", 42.96010, -81.31220, "4", "Junior Suite", 198.00,
     "A quiet lodge on the edge of Springbank Park with trail access from the back door."),
    ("Wellington Gateway Hotel", "South London", 42.93010, -81.22850, "3", "Standard Twin", 119.00,
     "A budget-friendly hotel by Highway 401, ideal for road trips through Southwestern Ontario."),
    ("Victoria Park Grand", "Downtown", 42.98980, -81.24620, "5", "Deluxe King", 312.00,
     "London's grandest hotel, overlooking Victoria Park, with a spa, fine dining and concierge service."),
    ("Airport Skyline Hotel", "Airport", 43.02960, -81.15950, "3", "Standard Queen", 134.00,
     "A modern hotel two minutes from London International Airport, with a 24-hour shuttle."),
]

# (name, area, lat, lng, rating, cuisine, type, description)
RESTAURANTS = [
    ("Market Lane Bakery", "Downtown", 42.98320, -81.25020, "5", "Canadian", "Bakery",
     "Sourdough, butter tarts and coffee inside the market hall. Get there before the morning rush."),
    ("Thames Table", "Downtown", 42.98470, -81.25290, "5", "Contemporary Canadian", "Fine Dining",
     "A seasonal tasting menu built around Ontario farms, with a wine list from Niagara and Prince Edward County."),
    ("Richmond Row Ramen", "Richmond Row", 42.99350, -81.25210, "4", "Japanese", "Casual Dining",
     "Rich tonkotsu and miso ramen, open late for the post-concert crowd."),
    ("The Purple Pony Pub", "Western University", 43.00560, -81.27220, "4", "British", "Pub",
     "A student-favourite pub with wings, trivia nights and every Mustangs game on screen."),
    ("Dundas Street Trattoria", "Downtown", 42.98390, -81.24660, "4", "Italian", "Casual Dining",
     "Hand-rolled pasta and wood-fired pizza in a room lined with old London photographs."),
    ("Old East Taqueria", "Old East Village", 42.98760, -81.22660, "4", "Mexican", "Casual Dining",
     "Tacos al pastor and fresh horchata in the Old East Village."),
    ("Wortley Village Bistro", "Wortley Village", 42.97060, -81.25110, "5", "French", "Bistro",
     "A neighbourhood bistro with steak frites, a chalkboard menu and a patio under the maples."),
    ("Forest City Curry House", "Downtown", 42.98200, -81.24560, "4", "Indian", "Casual Dining",
     "Butter chicken, dosa and a lunch thali that feeds you for the day."),
    ("Gibbons Park Cafe", "North London", 42.99930, -81.25710, "4", "International", "Cafe",
     "A riverside cafe at the edge of Gibbons Park. Good espresso, better views."),
    ("Masonville Dim Sum Palace", "Masonville", 43.02600, -81.28050, "4", "Cantonese", "Casual Dining",
     "Weekend dim sum carts with har gow, siu mai and egg tarts."),
    ("Ridout Street Steakhouse", "Downtown", 42.98420, -81.25480, "5", "Contemporary American", "Fine Dining",
     "Dry-aged steaks in a restored 1840s brick building near the courthouse."),
    ("Hyde Park Pho", "Hyde Park", 43.00860, -81.33850, "3", "Vietnamese", "Casual Dining",
     "Quick, generous bowls of pho and banh mi on the west side."),
    ("Byron Village Pizzeria", "Byron", 42.95080, -81.33010, "3", "Italian", "Casual Dining",
     "A family pizzeria close to Springbank Park, ideal after a day on the trails."),
    ("Western Fair Food Hall", "Old East Village", 42.98550, -81.22310, "4", "International", "Casual Dining",
     "A Saturday market food hall with Ethiopian, Portuguese, Korean and Mennonite stalls under one roof."),
    ("Talbot Street Sushi Bar", "Downtown", 42.98110, -81.25150, "4", "Japanese", "Casual Dining",
     "Omakase counter and rolls a block from the arena. Book ahead on game nights."),
]

# (name, area, lat, lng, rating, price per person, duration hours, description)
ACTIVITIES = [
    ("Museum London Gallery Visit", "Downtown", 42.98390, -81.25570, "5", 0.00, 2.0,
     "Regional art and history museum at the Forks of the Thames. Admission is by donation."),
    ("Springbank Park Trail Walk", "Byron", 42.96150, -81.30200, "5", 0.00, 2.5,
     "London's largest park: 140 hectares of riverside trails, gardens and picnic lawns."),
    ("Storybook Gardens Family Day", "Byron", 42.96070, -81.30490, "4", 14.00, 3.0,
     "A family adventure park in Springbank with play areas, a splash pad and winter skating trail."),
    ("Thames Valley Parkway Bike Ride", "Downtown", 42.98100, -81.25850, "5", 25.00, 3.0,
     "Guided ride on the 40 km riverside path that links London's parks. Bike rental included."),
    ("Covent Garden Market Food Tour", "Downtown", 42.98310, -81.24980, "5", 55.00, 2.5,
     "A guided tasting tour of the market's vendors, from cheese and charcuterie to local cider."),
    ("Eldon House Heritage Tour", "Downtown", 42.98710, -81.25520, "4", 10.00, 1.5,
     "Tour London's oldest surviving house, furnished as it was in the 1800s, with gardens over the river."),
    ("Banting House Museum", "Downtown", 42.98960, -81.24240, "4", 15.00, 1.5,
     "The house where Frederick Banting had the idea that led to insulin. A National Historic Site."),
    ("Western University Campus Tour", "Western University", 43.00920, -81.27350, "4", 0.00, 1.5,
     "Walk Western's gothic stone campus, from University College hill to the river."),
    ("Fanshawe Pioneer Village", "East London", 43.03080, -81.18750, "4", 18.00, 3.0,
     "A living-history village of 1800s buildings with costumed interpreters and blacksmith demos."),
    ("Fanshawe Lake Kayak Rental", "East London", 43.04030, -81.18150, "4", 35.00, 2.0,
     "Paddle the reservoir at Fanshawe Conservation Area. Rentals include a lifejacket and map."),
    ("Victoria Park Winter Skate", "Downtown", 42.98920, -81.24800, "4", 0.00, 1.5,
     "Free outdoor skating under the lights in Victoria Park, December to March."),
    ("Sifton Bog Boardwalk", "West London", 42.97340, -81.32850, "4", 0.00, 1.0,
     "A rare southern Ontario acid bog with a boardwalk through black spruce and pitcher plants."),
    ("London Knights Hockey Game", "Downtown", 42.98170, -81.25210, "5", 45.00, 3.0,
     "OHL hockey downtown, with one of the loudest junior-hockey crowds in Canada."),
    ("Old East Village Mural Walk", "Old East Village", 42.98800, -81.22900, "3", 0.00, 1.0,
     "A self-guided walk past twenty-plus murals along Dundas Street East."),
    ("Children's Museum Discovery Day", "South London", 42.96890, -81.26350, "4", 12.00, 2.5,
     "Hands-on exhibits for kids, from dinosaurs to space."),
]

DEMO_TRAVELLER = ("Alex Rivera", "alex.rivera@travelpal.example")

lines = []
w = lines.append

w("""-- =====================================================================
-- Travel Pal: Assignment 4 database upgrade
-- Generated by tools/build_upgrade_sql.py (do not edit by hand).
--
-- Run AFTER the Assignment 3 scripts:
--   task3.sql -> task4.sql -> SRC/load_data.sql -> sql/a4_upgrade.sql
-- (or just import DUMP/travel_pal_a4_dump.sql, which already contains it)
--
-- 1. attraction.latitude / longitude, so every attraction has a map pin
-- 2. Showcase city: London, Ontario, with hand-placed hotels, restaurants
--    and activities, a demo traveller and demo trips
-- 3. Approximate map positions for all other attractions
-- 4. Trigger: a trip's dates cannot be changed to exclude one of its stops
-- 5. destination_traffic view (trips per destination)
-- 6. Real-place columns and the attraction_photo table (filled by npm run enrich)
-- =====================================================================
USE travel_pal;

-- ---------------------------------------------------------------------
-- 1. Coordinates for attractions (same types as destination)
-- ---------------------------------------------------------------------
ALTER TABLE attraction
    ADD COLUMN latitude  DECIMAL(8,6) NULL AFTER rating,
    ADD COLUMN longitude DECIMAL(9,6) NULL AFTER latitude,
    ADD CONSTRAINT chk_attraction_latitude  CHECK (latitude  BETWEEN -90  AND 90),
    ADD CONSTRAINT chk_attraction_longitude CHECK (longitude BETWEEN -180 AND 180);

START TRANSACTION;

-- ---------------------------------------------------------------------
-- 2. Showcase city: London, Ontario
-- ---------------------------------------------------------------------
INSERT INTO destination (city, country, latitude, longitude)
VALUES ('London', 'Canada', 42.984900, -81.245300);
SET @lon := LAST_INSERT_ID();
""")

def attraction(name, area, lat, lng, rating, desc):
    addr = f"{area}, London, Ontario, Canada"
    w(f"INSERT INTO attraction (name, address, description, rating, latitude, longitude) VALUES "
      f"({q(name)}, {q(addr)}, {q(desc)}, {q(rating)}, {lat:.6f}, {lng:.6f});")
    w("SET @a := LAST_INSERT_ID();")
    w("INSERT INTO destination_attraction (destination_id, attraction_id) VALUES (@lon, @a);")

w("-- Hotels")
for i, (name, area, lat, lng, rating, room, price, desc) in enumerate(HOTELS):
    attraction(name, area, lat, lng, rating, desc)
    w(f"INSERT INTO hotel (room_type, price, attraction_id) VALUES ({q(room)}, {price:.2f}, @a);")
    w(f"SET @h{i} := @a;")
w("")
w("-- Restaurants")
for i, (name, area, lat, lng, rating, cuisine, rtype, desc) in enumerate(RESTAURANTS):
    attraction(name, area, lat, lng, rating, desc)
    w(f"INSERT INTO restaurant (cuisine, type, attraction_id) VALUES ({q(cuisine)}, {q(rtype)}, @a);")
    w(f"SET @r{i} := @a;")
w("")
w("-- Activities")
for i, (name, area, lat, lng, rating, price, dur, desc) in enumerate(ACTIVITIES):
    attraction(name, area, lat, lng, rating, desc)
    w(f"INSERT INTO activity (price, duration, attraction_id) VALUES ({price:.2f}, {dur:.1f}, @a);")
    w(f"SET @x{i} := @a;")

w(f"""
-- Demo traveller and two complete trips
INSERT INTO app_user (name, email) VALUES ({q(DEMO_TRAVELLER[0])}, {q(DEMO_TRAVELLER[1])});
SET @alex := LAST_INSERT_ID();

-- Trip A: Homecoming weekend, London only
INSERT INTO trip (trip_name, start_date, end_date, user_id)
VALUES ('Western Homecoming Weekend', '2027-10-15', '2027-10-18', @alex);
SET @t1 := LAST_INSERT_ID();
INSERT INTO trip_destination (arrival_date, departure_date, trip_id, destination_id)
VALUES ('2027-10-15 15:00:00', '2027-10-18 11:00:00', @t1, @lon);
INSERT INTO trip_attraction (`start`, `end`, no_people, attraction_id, trip_id) VALUES
  ('2027-10-15 15:00:00', '2027-10-18 11:00:00', 2, @h1,  @t1),   -- Richmond Row Boutique Inn
  ('2027-10-15 19:00:00', '2027-10-15 21:00:00', 2, @r1,  @t1),   -- Thames Table
  ('2027-10-16 10:00:00', '2027-10-16 11:30:00', 2, @x7,  @t1),   -- Campus tour
  ('2027-10-16 18:00:00', '2027-10-16 21:00:00', 2, @r3,  @t1),   -- Purple Pony Pub
  ('2027-10-17 09:30:00', '2027-10-17 12:00:00', 2, @x4,  @t1),   -- Market food tour
  ('2027-10-17 14:00:00', '2027-10-17 17:00:00', 2, @x3,  @t1),   -- Parkway bike ride
  ('2027-10-17 19:00:00', '2027-10-17 22:00:00', 2, @x12, @t1);   -- Knights game

-- Trip B: Southwestern Ontario loop, Toronto then London
SET @tor := (SELECT destination_id FROM destination WHERE city = 'Toronto' AND country = 'Canada');
INSERT INTO trip (trip_name, start_date, end_date, user_id)
VALUES ('Southwestern Ontario Loop', '2027-06-04', '2027-06-10', @alex);
SET @t2 := LAST_INSERT_ID();
INSERT INTO trip_destination (arrival_date, departure_date, trip_id, destination_id) VALUES
  ('2027-06-04 14:00:00', '2027-06-07 10:00:00', @t2, @tor),
  ('2027-06-07 14:00:00', '2027-06-10 11:00:00', @t2, @lon);
INSERT INTO trip_attraction (`start`, `end`, no_people, attraction_id, trip_id) VALUES
  ('2027-06-07 15:00:00', '2027-06-10 11:00:00', 3, @h5,  @t2),   -- Wortley Village Guesthouse
  ('2027-06-08 10:00:00', '2027-06-08 12:30:00', 3, @x1,  @t2),   -- Springbank trail walk
  ('2027-06-08 13:00:00', '2027-06-08 16:00:00', 3, @x2,  @t2),   -- Storybook Gardens
  ('2027-06-08 18:30:00', '2027-06-08 20:30:00', 3, @r6,  @t2),   -- Wortley Village Bistro
  ('2027-06-09 10:00:00', '2027-06-09 13:00:00', 3, @x8,  @t2),   -- Pioneer Village
  ('2027-06-09 14:00:00', '2027-06-09 16:00:00', 3, @x9,  @t2);   -- Kayak
-- Toronto hotel for the first stop (first hotel listed in Toronto)
INSERT INTO trip_attraction (`start`, `end`, no_people, attraction_id, trip_id)
SELECT '2027-06-04 15:00:00', '2027-06-07 10:00:00', 3, MIN(h.attraction_id), @t2
FROM hotel h JOIN destination_attraction da ON da.attraction_id = h.attraction_id
WHERE da.destination_id = @tor;
""")

# Background traffic: 24 short London trips for existing travellers, so the
# leaderboard and "hidden gems" queries have something to say about London.
w("-- Background traffic: short London trips for 24 existing travellers")
import datetime, random
rng = random.Random(3309)
base = datetime.date(2026, 1, 9)
names = ["Weekend in the Forest City", "London Getaway", "Visiting Western", "Thames River Escape",
         "Family Weekend in London", "London Food Weekend"]
for k in range(24):
    start = base + datetime.timedelta(days=rng.randrange(0, 680))
    nights = rng.choice([2, 2, 3, 3, 4])
    end = start + datetime.timedelta(days=nights)
    people = rng.choice([1, 2, 2, 2, 3, 4])
    w(f"INSERT INTO trip (trip_name, start_date, end_date, user_id) SELECT {q(rng.choice(names))}, "
      f"'{start}', '{end}', (SELECT user_id FROM app_user ORDER BY user_id LIMIT 1 OFFSET {40 + k * 61});")
    w("SET @t := LAST_INSERT_ID();")
    w(f"INSERT INTO trip_destination (arrival_date, departure_date, trip_id, destination_id) VALUES "
      f"('{start} 15:00:00', '{end} 11:00:00', @t, @lon);")
    h = rng.randrange(len(HOTELS))
    w(f"INSERT INTO trip_attraction (`start`, `end`, no_people, attraction_id, trip_id) VALUES "
      f"('{start} 15:00:00', '{end} 11:00:00', {people}, @h{h}, @t);")
    picks = rng.sample(range(len(RESTAURANTS)), 1) + rng.sample(range(len(ACTIVITIES) - 1), rng.choice([1, 2]))
    day = start + datetime.timedelta(days=1)
    r = picks[0]
    w(f"INSERT INTO trip_attraction (`start`, `end`, no_people, attraction_id, trip_id) VALUES "
      f"('{day} 19:00:00', '{day} 21:00:00', {people}, @r{r}, @t);")
    for j, x in enumerate(picks[1:]):
        hr = 10 + j * 4
        w(f"INSERT INTO trip_attraction (`start`, `end`, no_people, attraction_id, trip_id) VALUES "
          f"('{day} {hr:02d}:00:00', '{day} {hr + 2:02d}:00:00', {people}, @x{x}, @t);")
# Note: the last activity (Children's Museum) is deliberately never booked, so it
# shows up as a "hidden gem" (rated well, never booked) on the Insights page.


# More "placed" cities: every existing attraction is moved into one of the
# city's real neighbourhoods (round robin, ~330 m jitter) and its address
# area is renamed to match, so the map labels line up.
PLACED = {
    ("Toronto", "Canada"): [("Financial District", 43.6480, -79.3810), ("Entertainment District", 43.6455, -79.3900),
        ("Kensington Market", 43.6545, -79.4005), ("Yorkville", 43.6710, -79.3930), ("Distillery District", 43.6503, -79.3596),
        ("Queen West", 43.6470, -79.4090), ("St. Lawrence", 43.6487, -79.3716), ("Harbourfront", 43.6405, -79.3800)],
    ("New York", "United States"): [("Midtown", 40.7549, -73.9840), ("SoHo", 40.7233, -74.0030), ("Greenwich Village", 40.7336, -74.0027),
        ("Upper West Side", 40.7870, -73.9754), ("Lower East Side", 40.7150, -73.9843), ("Financial District", 40.7075, -74.0089),
        ("Williamsburg", 40.7140, -73.9580), ("Chelsea", 40.7465, -74.0014)],
    ("Paris", "France"): [("Le Marais", 48.8590, 2.3620), ("Latin Quarter", 48.8500, 2.3460), ("Saint-Germain", 48.8540, 2.3330),
        ("Montmartre", 48.8867, 2.3431), ("Champs-Elysees", 48.8700, 2.3070), ("Opera", 48.8710, 2.3320),
        ("Bastille", 48.8530, 2.3700), ("Champ de Mars", 48.8570, 2.3030)],
    ("London", "United Kingdom"): [("Covent Garden", 51.5117, -0.1240), ("Soho", 51.5136, -0.1365), ("South Bank", 51.5040, -0.1130),
        ("Westminster", 51.4995, -0.1340), ("Shoreditch", 51.5260, -0.0790), ("Kensington", 51.4990, -0.1930),
        ("Camden", 51.5390, -0.1426), ("City of London", 51.5136, -0.0890), ("Marylebone", 51.5200, -0.1520)],
    ("Rome", "Italy"): [("Centro Storico", 41.8986, 12.4768), ("Trastevere", 41.8890, 12.4700), ("Monti", 41.8950, 12.4930),
        ("Prati", 41.9070, 12.4620), ("Testaccio", 41.8770, 12.4760), ("Spanish Steps", 41.9060, 12.4820),
        ("Colosseo", 41.8902, 12.4922), ("Termini", 41.9010, 12.5010)],
    ("Barcelona", "Spain"): [("Gothic Quarter", 41.3830, 2.1760), ("El Born", 41.3850, 2.1820), ("Eixample", 41.3910, 2.1640),
        ("Gracia", 41.4030, 2.1570), ("Barceloneta", 41.3810, 2.1880), ("El Raval", 41.3800, 2.1690),
        ("Sagrada Familia", 41.4036, 2.1744), ("Poble Sec", 41.3740, 2.1620)],
    ("Lisbon", "Portugal"): [("Baixa", 38.7110, -9.1370), ("Chiado", 38.7106, -9.1420), ("Alfama", 38.7122, -9.1300),
        ("Bairro Alto", 38.7135, -9.1460), ("Belem", 38.6970, -9.2060), ("Principe Real", 38.7170, -9.1490),
        ("Avenida da Liberdade", 38.7200, -9.1450), ("Parque das Nacoes", 38.7680, -9.0940)],
    ("Porto", "Portugal"): [("Ribeira", 41.1410, -8.6130), ("Baixa", 41.1470, -8.6110), ("Cedofeita", 41.1530, -8.6200),
        ("Boavista", 41.1580, -8.6290), ("Foz do Douro", 41.1530, -8.6700), ("Bolhao", 41.1495, -8.6060),
        ("Vila Nova de Gaia", 41.1370, -8.6130)],
    ("Tokyo", "Japan"): [("Shinjuku", 35.6938, 139.7034), ("Shibuya", 35.6595, 139.7005), ("Ginza", 35.6717, 139.7650),
        ("Asakusa", 35.7148, 139.7967), ("Roppongi", 35.6628, 139.7310), ("Ueno", 35.7138, 139.7773),
        ("Harajuku", 35.6702, 139.7027), ("Akihabara", 35.6984, 139.7731)],
}

w("""
-- ---------------------------------------------------------------------
-- 2b. Nine more cities with real neighbourhood placement
-- ---------------------------------------------------------------------
ALTER TABLE destination
    ADD COLUMN map_detail ENUM('approximate', 'placed') NOT NULL DEFAULT 'approximate';
UPDATE destination SET map_detail = 'placed' WHERE destination_id = @lon;
DROP TABLE IF EXISTS tmp_area;
CREATE TABLE tmp_area (city VARCHAR(100), country VARCHAR(100), k INT, area VARCHAR(100),
                                 lat DECIMAL(8,6), lng DECIMAL(9,6));""")
for (city, country), areas in PLACED.items():
    vals = ", ".join(f"({q(city)}, {q(country)}, {k}, {q(a)}, {lat:.6f}, {lng:.6f})" for k, (a, lat, lng) in enumerate(areas))
    w(f"INSERT INTO tmp_area VALUES {vals};")
w("""
-- Each attraction goes to area number (its rank in the city MOD number of areas),
-- with a deterministic offset of up to ~330 m so pins in one area do not overlap.
UPDATE attraction a
JOIN (SELECT da.attraction_id, d.city, d.country,
             ROW_NUMBER() OVER (PARTITION BY d.destination_id ORDER BY da.attraction_id) - 1 AS rn,
             (SELECT COUNT(*) FROM tmp_area t WHERE t.city = d.city AND t.country = d.country) AS n
      FROM destination_attraction da
      JOIN destination d ON d.destination_id = da.destination_id) x ON x.attraction_id = a.attraction_id
JOIN tmp_area t ON t.city = x.city AND t.country = x.country AND t.k = MOD(x.rn, x.n)
SET a.latitude  = ROUND(t.lat + (MOD(a.attraction_id * 7919,   100) / 100 - 0.5) * 0.006, 6),
    a.longitude = ROUND(t.lng + (MOD(a.attraction_id * 104729, 100) / 100 - 0.5) * 0.006 / COS(RADIANS(t.lat)), 6),
    a.address   = CONCAT(t.area, ', ', x.city, ', ', x.country);
-- Places whose name mentions a neighbourhood ("Alfama Guided Tour") go there instead.
UPDATE attraction a
JOIN destination_attraction da ON da.attraction_id = a.attraction_id
JOIN destination d ON d.destination_id = da.destination_id
JOIN tmp_area t ON t.city = d.city AND t.country = d.country AND a.name LIKE CONCAT('%', t.area, '%')
SET a.latitude  = ROUND(t.lat + (MOD(a.attraction_id * 7919,   100) / 100 - 0.5) * 0.006, 6),
    a.longitude = ROUND(t.lng + (MOD(a.attraction_id * 104729, 100) / 100 - 0.5) * 0.006 / COS(RADIANS(t.lat)), 6),
    a.address   = CONCAT(t.area, ', ', d.city, ', ', d.country);
UPDATE destination d SET d.map_detail = 'placed'
WHERE EXISTS (SELECT 1 FROM tmp_area t WHERE t.city = d.city AND t.country = d.country);
DROP TABLE tmp_area;
-- Local names in the placed cities: "The Carlton Hotel - Paris" becomes
-- "The Carlton Hotel Bastille", and "Art and Architecture Walk - Paris" becomes
-- "Bastille Art and Architecture Walk" (skipped when the name already has the area).
UPDATE attraction a
JOIN destination_attraction da ON da.attraction_id = a.attraction_id
JOIN destination d ON d.destination_id = da.destination_id
JOIN hotel h ON h.attraction_id = a.attraction_id
SET a.name = CONCAT(REPLACE(a.name, CONCAT(' - ', d.city), ''), ' ', SUBSTRING_INDEX(a.address, ',', 1))
WHERE d.map_detail = 'placed' AND NOT (d.city = 'London' AND d.country = 'Canada')
  AND a.name LIKE CONCAT('% - ', d.city);
UPDATE attraction a
JOIN destination_attraction da ON da.attraction_id = a.attraction_id
JOIN destination d ON d.destination_id = da.destination_id
JOIN activity x ON x.attraction_id = a.attraction_id
SET a.name = IF(a.name LIKE CONCAT('%', SUBSTRING_INDEX(a.address, ',', 1), '%'),
                REPLACE(a.name, CONCAT(' - ', d.city), ''),
                CONCAT(SUBSTRING_INDEX(a.address, ',', 1), ' ', REPLACE(a.name, CONCAT(' - ', d.city), '')))
WHERE d.map_detail = 'placed' AND NOT (d.city = 'London' AND d.country = 'Canada')
  AND a.name LIKE CONCAT('% - ', d.city);""")
w("""
-- ---------------------------------------------------------------------
-- 3. Approximate positions for every other attraction: a deterministic
--    scatter of up to ~2.5 km around its city centre.
-- ---------------------------------------------------------------------
UPDATE attraction a
JOIN destination_attraction da ON da.attraction_id = a.attraction_id
JOIN destination d ON d.destination_id = da.destination_id
SET a.latitude  = ROUND(d.latitude  + (MOD(a.attraction_id * 7919,   1000) / 1000 - 0.5) * 0.045, 6),
    a.longitude = ROUND(d.longitude + (MOD(a.attraction_id * 104729, 1000) / 1000 - 0.5) * 0.045
                                      / COS(RADIANS(d.latitude)), 6)
WHERE a.latitude IS NULL;

COMMIT;

-- ---------------------------------------------------------------------
-- 4. A trip's dates may not be changed so that a stop falls outside them.
--    (The A3 triggers only checked stops when the stop itself changed.)
-- ---------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_trip_dates_cover_stops;
DELIMITER $$
CREATE TRIGGER trg_trip_dates_cover_stops BEFORE UPDATE ON trip
FOR EACH ROW
BEGIN
    IF EXISTS (SELECT 1 FROM trip_destination td
               WHERE td.trip_id = NEW.trip_id
                 AND (DATE(td.arrival_date)   < NEW.start_date
                   OR DATE(td.departure_date) > NEW.end_date)) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'New trip dates would leave a stop outside the trip';
    END IF;
END$$
DELIMITER ;

-- ---------------------------------------------------------------------
-- 5. Trips per destination (same definition as the A3 task8 view)
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW destination_traffic AS
SELECT d.destination_id, d.city, d.country, COUNT(td.trip_id) AS num_trips
FROM destination d
LEFT JOIN trip_destination td ON td.destination_id = d.destination_id
GROUP BY d.destination_id, d.city, d.country;

-- ---------------------------------------------------------------------
-- 6. Real-place details and photos (filled by `npm run enrich`, which pulls
--    OpenStreetMap places and Wikimedia Commons photo links). Photos are
--    downloaded only when first viewed. Empty until that runs; the app works either way.
-- ---------------------------------------------------------------------
ALTER TABLE attraction
    ADD COLUMN osm_ref        VARCHAR(30)  NULL,
    ADD COLUMN street_address VARCHAR(150) NULL,
    ADD COLUMN website        VARCHAR(255) NULL,
    ADD COLUMN opening_hours  VARCHAR(255) NULL,
    ADD COLUMN photos_checked_at DATETIME  NULL,  -- when Commons was last asked for photos taken nearby
    ADD CONSTRAINT uq_attraction_osm_ref UNIQUE (osm_ref);

CREATE TABLE attraction_photo (
    photo_id      INT AUTO_INCREMENT PRIMARY KEY,
    attraction_id INT          NOT NULL,
    file_path     VARCHAR(255) NOT NULL,      -- local copy, made the first time someone views it
    image_url     VARCHAR(2048) NULL,         -- where to fetch it from (Wikimedia Commons thumbnail)
    credit        VARCHAR(255) NOT NULL,
    license       VARCHAR(100) NOT NULL,
    source_page   VARCHAR(2048) NOT NULL,
    nearby        BOOLEAN      NOT NULL DEFAULT FALSE,
    sort_order    TINYINT      NOT NULL DEFAULT 0,
    CONSTRAINT fk_photo_attraction FOREIGN KEY (attraction_id)
        REFERENCES attraction (attraction_id) ON DELETE CASCADE,
    CONSTRAINT uq_photo_file UNIQUE (attraction_id, file_path),
    INDEX idx_photo_attraction (attraction_id, sort_order)
);

-- Quick check
SELECT d.city, d.country,
       SUM(h.attraction_id IS NOT NULL) AS hotels,
       SUM(r.attraction_id IS NOT NULL) AS restaurants,
       SUM(x.attraction_id IS NOT NULL) AS activities
FROM destination d
JOIN destination_attraction da ON da.destination_id = d.destination_id
LEFT JOIN hotel h      ON h.attraction_id = da.attraction_id
LEFT JOIN restaurant r ON r.attraction_id = da.attraction_id
LEFT JOIN activity x   ON x.attraction_id = da.attraction_id
WHERE d.city = 'London'
GROUP BY d.destination_id, d.city, d.country;
""")

with open(OUT, "w", newline="\n") as f:
    f.write("\n".join(lines) + "\n")
print("wrote", os.path.abspath(OUT))
