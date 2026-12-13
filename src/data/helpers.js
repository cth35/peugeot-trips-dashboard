// Petits utilitaires autour de l'API sql.js.

/** Exécute une requête SELECT et renvoie un tableau d'objets. */
export function rows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const out = [];
    while (stmt.step()) out.push(stmt.getAsObject());
    return out;
  } finally {
    stmt.free();
  }
}

/** Exécute une requête sans résultat (INSERT, UPDATE, DELETE...). */
export function run(db, sql, params = []) {
  db.run(sql, params);
}
