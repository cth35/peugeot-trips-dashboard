// Schéma SQLite local. Les dates sont stockées en texte ISO 8601 UTC
// (ex. "2022-04-10T13:57:00.000Z") : ce format se trie et se compare
// correctement en tant que texte, ce qui permet de filtrer en SQL directement.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS vehicles (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  vin   TEXT NOT NULL UNIQUE,
  label TEXT
);

CREATE TABLE IF NOT EXISTS trips (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id            INTEGER NOT NULL REFERENCES vehicles(id),
  external_id           INTEGER NOT NULL,
  start_date            TEXT    NOT NULL,
  end_date              TEXT,
  start_city            TEXT,
  start_street          TEXT,
  start_postal_code     TEXT,
  start_country         TEXT,
  start_lat             REAL,
  start_lon             REAL,
  start_mileage         REAL,
  end_city              TEXT,
  end_street            TEXT,
  end_postal_code       TEXT,
  end_country           TEXT,
  end_lat               REAL,
  end_lon               REAL,
  end_mileage           REAL,
  distance_km           REAL    NOT NULL DEFAULT 0,
  travel_time_s         REAL,
  fuel_consumption_raw  REAL,
  fuel_liters           REAL,
  consumption_l_100km   REAL,
  price_fuel            REAL,
  cost                  REAL,
  category_label        TEXT,
  UNIQUE (vehicle_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_trips_start_date ON trips(start_date);

CREATE TABLE IF NOT EXISTS geocode_cache (
  query_key   TEXT PRIMARY KEY,
  lat         REAL,
  lon         REAL,
  resolved_at TEXT NOT NULL
);
`;
