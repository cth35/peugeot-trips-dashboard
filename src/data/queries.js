// Requêtes de lecture sur la base locale. Le filtrage, le tri et les
// agrégats sont faits en SQL ; le regroupement des trajets récurrents et la
// carte de chaleur sont faits en JavaScript sur les lignes filtrées.
import { rows, run } from "./helpers.js";

const DAY_MS = 86400000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PERIODS = ["day", "week", "month", "year"];

const TRIP_SELECT = `
SELECT t.id, t.external_id, v.vin,
       t.start_date, t.end_date,
       t.start_city, t.start_street, t.start_postal_code, t.start_country, t.start_lat, t.start_lon,
       t.end_city, t.end_street, t.end_postal_code, t.end_country, t.end_lat, t.end_lon,
       t.distance_km, t.travel_time_s, t.fuel_liters, t.consumption_l_100km,
       t.price_fuel, t.cost, t.category_label
FROM trips t
JOIN vehicles v ON v.id = t.vehicle_id`;

const round = (value, digits) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

const isValidCoord = (lat, lon) =>
  lat != null &&
  lon != null &&
  !(lat === -1 && lon === -1) &&
  !(lat === 0 && lon === 0) &&
  lat >= -90 &&
  lat <= 90 &&
  lon >= -180 &&
  lon <= 180;

/**
 * Borne de date issue de l'interface. Renvoie { value, op } :
 * - YYYY-MM-DD : "from" = début du jour ; "to" = jour entier inclus (borne exclusive au lendemain) ;
 * - ISO complet : comparaison directe (>= pour "from", <= pour "to").
 */
function toBound(value, edge) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const dayStart = Date.parse(`${value}T00:00:00.000Z`);
    if (Number.isNaN(dayStart)) return null;
    if (edge === "from") return { value: new Date(dayStart).toISOString(), op: ">=" };
    return { value: new Date(dayStart + DAY_MS).toISOString(), op: "<" };
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return { value: d.toISOString(), op: edge === "from" ? ">=" : "<=" };
}

/** Construit les conditions WHERE communes (véhicule, plage de dates, recherche). */
function conditions(f = {}, { search = false } = {}) {
  const conds = [];
  const params = [];
  if (f.vin) {
    conds.push("v.vin = ?");
    params.push(f.vin);
  }
  const from = toBound(f.date_from, "from");
  if (from) {
    conds.push(`t.start_date ${from.op} ?`);
    params.push(from.value);
  }
  const to = toBound(f.date_to, "to");
  if (to) {
    conds.push(`t.start_date ${to.op} ?`);
    params.push(to.value);
  }
  if (search && f.q) {
    const like = `%${String(f.q).toLowerCase()}%`;
    conds.push("(LOWER(t.start_city) LIKE ? OR LOWER(t.end_city) LIKE ?)");
    params.push(like, like);
  }
  return { conds, params };
}

const whereSql = (conds) => (conds.length ? `WHERE ${conds.join(" AND ")}` : "");

function toTripOut(r) {
  const costPerKm =
    r.cost != null && r.distance_km ? round(r.cost / r.distance_km, 3) : null;
  return {
    id: r.id,
    external_id: r.external_id,
    vin: r.vin,
    start_date: r.start_date,
    end_date: r.end_date ?? null,
    start_city: r.start_city ?? null,
    start_street: r.start_street ?? null,
    start_postal_code: r.start_postal_code ?? null,
    start_country: r.start_country ?? null,
    start_lat: r.start_lat ?? null,
    start_lon: r.start_lon ?? null,
    end_city: r.end_city ?? null,
    end_street: r.end_street ?? null,
    end_postal_code: r.end_postal_code ?? null,
    end_country: r.end_country ?? null,
    end_lat: r.end_lat ?? null,
    end_lon: r.end_lon ?? null,
    distance_km: r.distance_km,
    travel_time_s: r.travel_time_s ?? null,
    fuel_liters: r.fuel_liters ?? null,
    consumption_l_100km: r.consumption_l_100km ?? null,
    price_fuel: r.price_fuel ?? null,
    cost: r.cost ?? null,
    cost_per_km: costPerKm,
    category_label: r.category_label ?? null,
  };
}

// ---------------------------------------------------------------- véhicules

export function listVehicles(db) {
  return rows(db, "SELECT id, vin, label FROM vehicles ORDER BY id");
}

// ------------------------------------------------------------------ trajets

export function listTrips(db, f = {}) {
  const { conds, params } = conditions(f, { search: true });
  const sql = `${TRIP_SELECT} ${whereSql(conds)} ORDER BY t.start_date DESC LIMIT 500`;
  return rows(db, sql, params).map(toTripOut);
}

export function deleteAll(db) {
  run(db, "DELETE FROM trips");
  run(db, "DELETE FROM vehicles");
}

// --------------------------------------------------------------- statistiques

function bucketFor(day, period) {
  // day : "YYYY-MM-DD" (UTC)
  const [y, m, d] = day.split("-").map(Number);
  if (period === "day") {
    return { key: day, label: `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}` };
  }
  if (period === "month") {
    return { key: `${y}-${String(m).padStart(2, "0")}`, label: `${MONTHS[m - 1]} ${y}` };
  }
  if (period === "year") {
    return { key: String(y), label: String(y) };
  }
  // week : semaine ISO
  const t = new Date(Date.UTC(y, m - 1, d));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const isoYear = t.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / DAY_MS + 1) / 7);
  return {
    key: `${isoYear}-W${String(week).padStart(2, "0")}`,
    label: `Semaine ${week} - ${isoYear}`,
  };
}

export function getStats(db, f = {}) {
  const period = f.period ?? "month";
  if (!PERIODS.includes(period)) throw new Error("période invalide");

  const { conds, params } = conditions(f);
  // Agrégat SQL par jour (UTC), puis regroupement par période côté JS.
  const dayRows = rows(
    db,
    `SELECT strftime('%Y-%m-%d', t.start_date) AS day,
            COUNT(*) AS trip_count,
            COALESCE(SUM(t.distance_km), 0) AS distance_km,
            COALESCE(SUM(t.travel_time_s), 0) / 60.0 AS duration_min,
            COALESCE(SUM(t.cost), 0) AS cost,
            COALESCE(SUM(t.fuel_liters), 0) AS fuel_liters
     FROM trips t
     JOIN vehicles v ON v.id = t.vehicle_id
     ${whereSql(conds)}
     GROUP BY day
     ORDER BY day`,
    params
  );

  const buckets = new Map();
  for (const r of dayRows) {
    const { key, label } = bucketFor(r.day, period);
    if (!buckets.has(key)) {
      buckets.set(key, {
        period: key,
        label,
        trip_count: 0,
        distance_km: 0,
        duration_min: 0,
        cost: 0,
        fuel_liters: 0,
      });
    }
    const b = buckets.get(key);
    b.trip_count += r.trip_count;
    b.distance_km += r.distance_km;
    b.duration_min += r.duration_min;
    b.cost += r.cost;
    b.fuel_liters += r.fuel_liters;
  }

  return [...buckets.values()].map((b) => {
    const avgConsumption = b.distance_km ? round((b.fuel_liters / b.distance_km) * 100, 2) : null;
    const avgCostPerKm = b.distance_km ? round(b.cost / b.distance_km, 3) : null;
    const avgFuelPrice = b.fuel_liters ? round(b.cost / b.fuel_liters, 3) : null;
    return {
      period: b.period,
      label: b.label,
      trip_count: b.trip_count,
      distance_km: round(b.distance_km, 2),
      duration_min: round(b.duration_min, 1),
      cost: round(b.cost, 2),
      avg_consumption_l_100km: avgConsumption,
      avg_fuel_price: avgFuelPrice,
      avg_cost_per_km: avgCostPerKm,
    };
  });
}

// ---------------------------------------------------------------- records

function topTrip(db, f, extraConds, orderBy) {
  const { conds, params } = conditions(f);
  const all = [...conds, ...extraConds];
  const r = rows(db, `${TRIP_SELECT} ${whereSql(all)} ORDER BY ${orderBy} LIMIT 1`, params)[0];
  return r ? toTripOut(r) : null;
}

export function getRecords(db, f = {}) {
  const longest = topTrip(db, f, [], "t.distance_km DESC");
  const priciest = topTrip(db, f, ["t.cost IS NOT NULL"], "t.cost DESC");
  const highest = topTrip(db, f, ["t.consumption_l_100km IS NOT NULL"], "t.consumption_l_100km DESC");
  const lowest = topTrip(db, f, ["t.consumption_l_100km IS NOT NULL"], "t.consumption_l_100km ASC");
  const fastest = topTrip(
    db,
    f,
    ["t.travel_time_s > 0", "t.distance_km > 0"],
    "(t.distance_km / t.travel_time_s) DESC"
  );
  const fastestKmh = fastest ? round(fastest.distance_km / (fastest.travel_time_s / 3600), 1) : null;

  return {
    longest_distance: longest,
    priciest,
    highest_consumption: highest,
    lowest_consumption: lowest,
    fastest_avg_speed: fastest,
    fastest_avg_speed_kmh: fastestKmh || null,
  };
}

// ------------------------------------------------------- trajets récurrents

export function getRecurringRoutes(db, f = {}) {
  const minOccurrences = f.min_occurrences ?? 2;
  const limit = f.limit ?? 15;
  const { conds, params } = conditions(f);
  const trips = rows(db, `${TRIP_SELECT} ${whereSql(conds)}`, params).map(toTripOut);

  // Regroupement : coordonnées arrondies (~100 m) si valides, sinon ville/rue.
  const groups = new Map();
  for (const t of trips) {
    let key;
    if (isValidCoord(t.start_lat, t.start_lon) && isValidCoord(t.end_lat, t.end_lon)) {
      key = JSON.stringify([
        round(t.start_lat, 3),
        round(t.start_lon, 3),
        round(t.end_lat, 3),
        round(t.end_lon, 3),
      ]);
    } else if (t.start_city && t.end_city) {
      key = JSON.stringify([t.start_city, t.start_street || "", t.end_city, t.end_street || ""]);
    } else {
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const routes = [];
  for (const ts of groups.values()) {
    if (ts.length < minOccurrences) continue;
    const ref = ts[0];
    const distances = ts.filter((t) => t.distance_km).map((t) => t.distance_km);
    const durations = ts.filter((t) => t.travel_time_s).map((t) => t.travel_time_s);
    const costs = ts.filter((t) => t.cost != null).map((t) => t.cost);
    const refStartValid = isValidCoord(ref.start_lat, ref.start_lon);
    const refEndValid = isValidCoord(ref.end_lat, ref.end_lon);
    const dates = ts.map((t) => t.start_date).sort();

    routes.push({
      start_label: `${ref.start_street || ""} ${ref.start_city || "?"}`.trim(),
      end_label: `${ref.end_street || ""} ${ref.end_city || "?"}`.trim(),
      start_lat: refStartValid ? ref.start_lat : null,
      start_lon: refStartValid ? ref.start_lon : null,
      end_lat: refEndValid ? ref.end_lat : null,
      end_lon: refEndValid ? ref.end_lon : null,
      trip_count: ts.length,
      avg_distance_km: distances.length ? round(avg(distances), 2) : 0,
      avg_duration_min: durations.length ? round(avg(durations) / 60, 1) : null,
      avg_cost: costs.length ? round(avg(costs), 2) : null,
      total_cost: costs.length ? round(costs.reduce((a, b) => a + b, 0), 2) : null,
      first_date: dates[0],
      last_date: dates[dates.length - 1],
    });
  }

  routes.sort((a, b) => b.trip_count - a.trip_count);
  return routes.slice(0, limit);
}

// ------------------------------------------------------------- carte de chaleur

export function getHeatmap(db, f = {}) {
  const { conds, params } = conditions(f);
  const trips = rows(db, `${TRIP_SELECT} ${whereSql(conds)}`, params);
  const points = [];
  for (const t of trips) {
    if (isValidCoord(t.start_lat, t.start_lon)) points.push({ lat: t.start_lat, lon: t.start_lon });
    if (isValidCoord(t.end_lat, t.end_lon)) points.push({ lat: t.end_lat, lon: t.end_lon });
  }
  return points;
}

// ---------------------------------------------------------- cache géocodage

export function geocodeKey(street, city, postalCode, country) {
  return [street, city, postalCode, country]
    .map((part) => (part || "").trim().toLowerCase())
    .join("|");
}

/** Renvoie { lat, lon } (éventuellement null/null si déjà cherché sans résultat) ou undefined. */
export function getGeocode(db, key) {
  return rows(db, "SELECT lat, lon FROM geocode_cache WHERE query_key = ?", [key])[0];
}

export function putGeocode(db, key, lat, lon) {
  run(
    db,
    "INSERT OR REPLACE INTO geocode_cache (query_key, lat, lon, resolved_at) VALUES (?, ?, ?, ?)",
    [key, lat, lon, new Date().toISOString()]
  );
}
