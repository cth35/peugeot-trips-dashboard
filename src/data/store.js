// Ouverture de la base SQLite (sql.js, WebAssembly) et persistance dans IndexedDB.
// Tout reste dans le navigateur de l'utilisateur : aucune donnée n'est envoyée.
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { SCHEMA } from "./schema.js";

const IDB_NAME = "peugeot-trips";
const IDB_STORE = "files";
const IDB_KEY = "trips.sqlite";

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  const idb = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => idb.close();
  });
}

async function idbPut(key, value) {
  const idb = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

let dbPromise = null;

/** Renvoie la base (ouverte une seule fois, puis réutilisée). */
export function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const SQL = await initSqlJs({ locateFile: () => wasmUrl });
      let saved = null;
      try {
        saved = await idbGet(IDB_KEY);
      } catch (err) {
        console.warn("Lecture de la base locale impossible, démarrage vide.", err);
      }
      const db = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
      db.exec(SCHEMA);
      return db;
    })();
  }
  return dbPromise;
}

/** Sauvegarde l'état courant de la base dans IndexedDB. */
export async function persist(db) {
  try {
    await idbPut(IDB_KEY, db.export());
  } catch (err) {
    console.warn("Sauvegarde locale impossible.", err);
  }
}

// Les écritures sont sérialisées pour éviter qu'un import et un géocodage
// se chevauchent pendant qu'ils attendent l'un et l'autre.
let writeQueue = Promise.resolve();
export function enqueueWrite(fn) {
  const task = writeQueue.then(fn);
  writeQueue = task.catch(() => {});
  return task;
}
