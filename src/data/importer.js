// Import d'un export JSON Peugeot. Port fidèle de l'ancien backend
// (routers/import_data.py), exécuté dans le navigateur.
import { rows } from "./helpers.js";

const YIELD_EVERY = 200; // rend la main à l'interface toutes les 200 lignes

const INSERT_TRIP_SQL = `
INSERT INTO trips (
  vehicle_id, external_id, start_date, end_date,
  start_city, start_street, start_postal_code, start_country, start_lat, start_lon, start_mileage,
  end_city, end_street, end_postal_code, end_country, end_lat, end_lon, end_mileage,
  distance_km, travel_time_s, fuel_consumption_raw, fuel_liters, consumption_l_100km,
  price_fuel, cost, category_label
) VALUES (${Array(26).fill("?").join(", ")})`;

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));
const round = (value, digits) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/** Normalise une date de l'export en ISO UTC ; renvoie null si invalide. */
export function parseDate(value) {
  if (!value) return null;
  const s = String(value);
  // Sans indication de fuseau, on considère la date comme UTC (comme l'ancien backend).
  const withZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : `${s}Z`;
  const d = new Date(withZone);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Le champ fuelConsumption est un entier en millionièmes de litre
 * (233840 -> 0,23384 L). Voir l'ancienne doc du backend pour la validation.
 */
export function computeFuelLiters(fuelConsumptionRaw) {
  if (fuelConsumptionRaw == null || fuelConsumptionRaw < 0) return null;
  return fuelConsumptionRaw / 1_000_000;
}

/** Accepte un véhicule unique (objet) ou une liste de véhicules. */
export function normalizeExport(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return [data];
  throw new Error("Format JSON inattendu : une liste de véhicules est attendue.");
}

export function countTrips(list) {
  return list.reduce(
    (sum, v) => sum + (v && typeof v === "object" && Array.isArray(v.trips) ? v.trips.length : 0),
    0
  );
}

/**
 * Importe la liste de véhicules dans la base. Tout l'import est fait dans
 * une seule transaction : en cas d'erreur, rien n'est écrit.
 * onProgress reçoit un instantané des compteurs (appelé régulièrement).
 */
export async function importExport(db, list, onProgress = () => {}) {
  const total = countTrips(list);
  const c = {
    processed: 0,
    vehicles_imported: 0,
    trips_imported: 0,
    trips_skipped: 0,
    trips_anomalous: 0,
  };
  const report = () => onProgress({ ...c, total });

  const insertTrip = db.prepare(INSERT_TRIP_SQL);
  db.exec("BEGIN");
  try {
    let sinceYield = 0;

    for (const vehicleData of list) {
      const isObj = vehicleData && typeof vehicleData === "object";
      const vin = isObj ? vehicleData.vin : null;
      const rawTrips = isObj && Array.isArray(vehicleData.trips) ? vehicleData.trips : [];

      if (!vin) {
        c.processed += rawTrips.length;
        c.trips_skipped += rawTrips.length;
        report();
        continue;
      }

      let vehicleId = rows(db, "SELECT id FROM vehicles WHERE vin = ?", [vin])[0]?.id;
      if (vehicleId == null) {
        db.run("INSERT INTO vehicles (vin, label) VALUES (?, NULL)", [vin]);
        vehicleId = rows(db, "SELECT last_insert_rowid() AS id")[0].id;
        c.vehicles_imported++;
      }

      const seen = new Set(
        rows(db, "SELECT external_id FROM trips WHERE vehicle_id = ?", [vehicleId]).map(
          (r) => r.external_id
        )
      );

      for (const trip of rawTrips) {
        c.processed++;
        const externalId = trip?.id;

        if (externalId == null || seen.has(externalId)) {
          c.trips_skipped++;
        } else {
          const start = trip.start ?? {};
          const end = trip.end ?? {};
          const startDate = parseDate(start.date);

          if (!startDate) {
            c.trips_skipped++;
          } else {
            // Valeurs négatives = inconnues (reset d'odomètre, dates corrompues...).
            // La ligne est conservée, la valeur négative devient 0 / null.
            const rawDistance = trip.distance || 0;
            const rawTravelTime = trip.travelTime || 0;
            const distanceKm = rawDistance > 0 ? rawDistance : 0;
            const travelTimeS = rawTravelTime > 0 ? rawTravelTime : null;
            if (rawDistance < 0 || rawTravelTime < 0) c.trips_anomalous++;

            const fuelRaw = trip.fuelConsumption ?? null;
            const fuelLiters = computeFuelLiters(fuelRaw);
            const priceFuel = trip.priceFuel ?? null;
            const cost =
              fuelLiters != null && priceFuel != null ? round(fuelLiters * priceFuel, 4) : null;
            const consumption =
              fuelLiters != null && distanceKm ? round((fuelLiters / distanceKm) * 100, 2) : null;

            insertTrip.run([
              vehicleId,
              externalId,
              startDate,
              parseDate(end.date),
              start.city ?? null,
              start.street ?? null,
              start.postalCode ?? null,
              start.country ?? null,
              start.latitude ?? null,
              start.longitude ?? null,
              start.mileage ?? null,
              end.city ?? null,
              end.street ?? null,
              end.postalCode ?? null,
              end.country ?? null,
              end.latitude ?? null,
              end.longitude ?? null,
              end.mileage ?? null,
              distanceKm,
              travelTimeS,
              fuelRaw,
              fuelLiters,
              consumption,
              priceFuel,
              cost,
              trip.categoryLabel ?? null,
            ]);
            seen.add(externalId);
            c.trips_imported++;
          }
        }

        if (++sinceYield >= YIELD_EVERY) {
          sinceYield = 0;
          report();
          await nextTick();
        }
      }
      report();
    }

    db.exec("COMMIT");
    return c;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    insertTrip.free();
  }
}
