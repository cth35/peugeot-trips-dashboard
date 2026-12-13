# Trajets — Tableau de bord Peugeot (webapp statique)

Application 100 % navigateur : React + Vite côté interface, **SQLite (sql.js, WebAssembly)** côté données, persistée dans **IndexedDB**. Aucun serveur : l'app est déployable telle quelle sur **Vercel**.

Les données importées ne quittent pas le navigateur de l'utilisateur. Les seuls appels réseau sortants sont ceux du calcul d'itinéraire (OSRM) et du géocodage d'adresses manquantes (Nominatim), qui reçoivent donc des coordonnées ou adresses — comme dans la version précédente.

## Démarrage local

```bash
npm install
npm run dev        # http://localhost:5173
```

## Déploiement sur Vercel

1. Poussez le dossier sur un dépôt Git (GitHub, GitLab…).
2. Dans Vercel : **Add New → Project**, importez le dépôt.
3. Vercel détecte Vite (`vercel.json` fourni) : build `npm run build`, dossier `dist`. Aucune variable d'environnement n'est nécessaire.

Ou en ligne de commande : `npx vercel` puis `npx vercel --prod`.

## Architecture

```
src/
├── App.jsx, components/*     interface (inchangée pour l'essentiel)
├── api.js                    même API que l'ancien backend, branchée sur la base locale
└── data/
    ├── schema.js             schéma SQLite (tables vehicles, trips, geocode_cache)
    ├── store.js              ouverture de sql.js + persistance IndexedDB + file d'écriture
    ├── importer.js           import du JSON Peugeot (transaction unique, dédoublonnage)
    ├── queries.js            filtres, statistiques, records, trajets récurrents, carte de chaleur
    ├── geocode.js            appel Nominatim (1 requête/s max)
    └── helpers.js            utilitaires sql.js
```

- **Filtrage, tri, agrégats** : en SQL (`WHERE`, `ORDER BY ... LIMIT 1`, `GROUP BY` par jour).
- **Regroupement semaine/mois/année** et **trajets récurrents** : calculés en JavaScript à partir des lignes filtrées (la semaine ISO est plus simple à calculer en JS qu'en SQLite).
- **Persistance** : après chaque import, suppression ou géocodage, la base complète est sauvegardée dans IndexedDB (base `peugeot-trips`, clé `trips.sqlite`).
- **Import** : traité par tranches de 200 trajets pour que la barre de progression reste fluide. L'import est atomique : en cas d'erreur, rien n'est écrit.

## Utilisation

1. **Importer un export JSON** (ou glisser-déposer). Les imports sont cumulatifs et dédupliqués par identifiant de trajet.
2. Choisir la granularité, le véhicule et la plage de dates : tous les indicateurs se recalculent.
3. **Exporter la base** télécharge une copie complète au format `.sqlite` (ouvrable avec DB Browser for SQLite, par exemple).
4. **Effacer les données** vide la base locale.

⚠️ **Les données sont propres à chaque navigateur et appareil.** Elles ne se synchronisent pas. Effacer les données du site dans le navigateur les supprime. Conservez votre fichier JSON d'export d'origine (ou un export `.sqlite`) comme sauvegarde.

## Hypothèse de calcul

Le champ `fuelConsumption` est supposé exprimé en millionièmes de litre :

```
carburant (L)           = fuelConsumption / 1 000 000
coût (€)                = carburant × priceFuel
consommation (L/100 km) = carburant / distance × 100
```

Le facteur est défini dans `src/data/importer.js`, fonction `computeFuelLiters`.

## Comportements repris de l'ancien backend

- Distance ou durée négatives : traitées comme **inconnues** (0 ou null), la ligne est conservée et comptée dans « valeurs corrigées ».
- Coordonnées sentinelles `-1/-1` et `0/0` ignorées ; si une adresse existe, géocodage approximatif (marqueur en pointillés), mis en cache dans `geocode_cache`.
- Dates stockées en UTC et affichées dans le fuseau local du navigateur.
- Zoom carte à Ctrl + molette, carte de chaleur, plage rapide (24 h, 72 h, 7 j, 30 j, 3 mois, tout).

## Différences par rapport à la version Docker

| Sujet | Avant (FastAPI + SQLite serveur) | Maintenant (navigateur) |
|---|---|---|
| Stockage | fichier SQLite dans un volume Docker | SQLite en mémoire, persisté dans IndexedDB |
| Import | par véhicule, commit à chaque véhicule | une seule transaction, tout ou rien |
| Filtre `date_to` au format `AAAA-MM-JJ` | à minuit (jour exclu) | jour entier inclus |
| Migration de schéma | automatique au démarrage | aucune (schéma créé à l'ouverture) |

Pour migrer : réimportez votre fichier JSON d'export dans la nouvelle app. Les données de l'ancien volume Docker ne sont pas reprises automatiquement.

## Limites connues

- Les services publics OSRM et Nominatim peuvent limiter le débit ; en cas d'échec, l'itinéraire ou le géocodage est simplement absent (le tracé direct reste affiché).
- La base est entièrement chargée en mémoire : prévue pour un usage personnel (quelques dizaines de milliers de trajets au maximum).
- En navigation privée, IndexedDB peut être indisponible selon le navigateur : l'app fonctionne alors, mais les données ne survivent pas au rechargement.
