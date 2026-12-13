// Géocodage d'adresse via Nominatim (OpenStreetMap), appelé depuis le navigateur.
// Politique d'usage Nominatim : au maximum 1 requête par seconde.

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const MIN_INTERVAL_MS = 1100;

let lastCall = 0;
let queue = Promise.resolve();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function throttled(fn) {
  const task = queue.then(async () => {
    const wait = lastCall + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    return fn();
  });
  queue = task.catch(() => {});
  return task;
}

/** Renvoie { lat, lon } ou null si l'adresse est introuvable. Lève une erreur en cas d'échec réseau. */
export function lookupAddress({ street, city, postal_code, country }) {
  return throttled(async () => {
    const params = new URLSearchParams({ format: "json", limit: "1" });
    if (street) params.set("street", street);
    if (city) params.set("city", city);
    if (postal_code) params.set("postalcode", postal_code);
    if (country) params.set("country", country);

    const res = await fetch(`${NOMINATIM_URL}?${params.toString()}`);
    if (!res.ok) throw new Error(`Erreur du service de géocodage : HTTP ${res.status}`);
    const results = await res.json();
    if (!results.length) return null;
    return { lat: Number(results[0].lat), lon: Number(results[0].lon) };
  });
}
