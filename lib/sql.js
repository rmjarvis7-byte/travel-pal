// SQL fragments shared by several routes.

// One attraction row with its subtype resolved (class-table inheritance:
// attraction is the supertype; hotel / restaurant / activity are subtypes).
const ATTRACTION_SELECT = `
  SELECT a.attraction_id, a.name, a.address, a.description, a.rating,
         a.latitude, a.longitude, a.street_address, a.website, a.opening_hours, a.osm_ref,
         (SELECT ph.file_path FROM attraction_photo ph WHERE ph.attraction_id = a.attraction_id
          ORDER BY ph.nearby, ph.sort_order LIMIT 1) AS photo,
         CASE WHEN h.attraction_id IS NOT NULL THEN 'hotel'
              WHEN r.attraction_id IS NOT NULL THEN 'restaurant'
              WHEN x.attraction_id IS NOT NULL THEN 'activity'
              ELSE 'other' END AS type,
         h.room_type, h.price AS hotel_price,
         r.cuisine, r.type AS restaurant_type,
         x.price AS activity_price, x.duration,
         d.destination_id, d.city, d.country
  FROM attraction a
  JOIN destination_attraction da ON da.attraction_id = a.attraction_id
  JOIN destination d             ON d.destination_id = da.destination_id
  LEFT JOIN hotel h      ON h.attraction_id = a.attraction_id
  LEFT JOIN restaurant r ON r.attraction_id = a.attraction_id
  LEFT JOIN activity x   ON x.attraction_id = a.attraction_id`;

module.exports = { ATTRACTION_SELECT };
