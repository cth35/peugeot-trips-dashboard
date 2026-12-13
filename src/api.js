// Couche d'accès aux données : remplace l'ancien client HTTP.
// Les noms et les formes des réponses sont identiques à l'ancienne API,
// donc les composants React n'ont pas besoin de changer.
import { getDb, persist, enqueueWrite } from "./data/store.js";
import * as q from "./data/queries.js";
import { importExport, normalizeExport, countTrips } from "./data/importer.js";
import { lookupAddress } from "./data/geocode.js";

// ------------------------------------------------------------ import (tâche)

const jobs = new Map();

function newJobId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function runImport(jobId, list) {
  try {
    await enqueueWrite(async () => {
      const db = await getDb();
      const counters = await importExport(db, list, (progress) =>
        Object.assign(jobs.get(jobId), progress)
      );
      await persist(db);
      Object.assign(jobs.get(jobId), counters, { status: "done" });
    });
  } catch (err) {
    Object.assign(jobs.get(jobId), { status: "error", error: err.message || "Échec de l'import." });
  }
}

export async function startImport(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (err) {
    throw new Error(`JSON invalide : ${err.message}`);
  }
  const list = normalizeExport(data);
  const total = countTrips(list);

  const jobId = newJobId();
  jobs.set(jobId, {
    status: "running",
    processed: 0,
    total,
    vehicles_imported: 0,
    trips_imported: 0,
    trips_skipped: 0,
    trips_anomalous: 0,
    error: null,
  });
  runImport(jobId, list); // suivi via getImportStatus
  return { job_id: jobId, total };
}

export async function getImportStatus(jobId) {
  const job = jobs.get(jobId);
  if (!job) throw new Error("Import introuvable.");
  return { ...job };
}

// ------------------------------------------------------------------ lectures

export async function getVehicles() {
  return q.listVehicles(await getDb());
}

export async function getTrips(params = {}) {
  return q.listTrips(await getDb(), params);
}

export async function getStats(params = {}) {
  return q.getStats(await getDb(), params);
}

export async function getRecurringRoutes(params = {}) {
  return q.getRecurringRoutes(await getDb(), params);
}

export async function getRecords(params = {}) {
  return q.getRecords(await getDb(), params);
}

export async function getHeatmap(params = {}) {
  return q.getHeatmap(await getDb(), params);
}

// ------------------------------------------------------------------ écritures

export async function deleteAllTrips() {
  await enqueueWrite(async () => {
    const db = await getDb();
    q.deleteAll(db);
    await persist(db);
  });
  return { status: "ok" };
}

// ----------------------------------------------------------- géocodage (cache)

export async function geocodeAddress({ street, city, postal_code, country }) {
  if (!street && !city) throw new Error("Adresse insuffisante pour géocoder.");

  const db = await getDb();
  const key = q.geocodeKey(street, city, postal_code, country);
  const cached = q.getGeocode(db, key);
  if (cached) {
    if (cached.lat == null || cached.lon == null) {
      throw new Error("Adresse introuvable (résultat déjà en cache).");
    }
    return { lat: cached.lat, lon: cached.lon, cached: true };
  }

  const result = await lookupAddress({ street, city, postal_code, country });
  await enqueueWrite(async () => {
    q.putGeocode(db, key, result?.lat ?? null, result?.lon ?? null);
    await persist(db);
  });

  if (!result) throw new Error("Adresse introuvable.");
  return { lat: result.lat, lon: result.lon, cached: false };
}

// ------------------------------------------------------------- sauvegarde

/** Exporte la base SQLite complète sous forme de fichier téléchargeable. */
export async function exportDatabase() {
  return enqueueWrite(async () => {
    const db = await getDb();
    return new Blob([db.export()], { type: "application/vnd.sqlite3" });
  });
}
