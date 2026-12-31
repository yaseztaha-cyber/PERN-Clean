# Stage 2 W5 — Canonical Station Registry Design

Status: implemented additively (`database/migrations/0004_station_registry.sql`,
`pern-backend/services/station-registry.js`). Migration **applied** to
`pern_clean_dev` (ledger now 0001–0004); new tables start empty (mappings seeded).

## Why (gap proven, 2026-12-30)

Live `information_schema` + 0001 baseline inspection showed no station-identity plane:

| Table | What it actually is | Why it is not a station registry |
|---|---|---|
| `external_readings` (1,200 rows at inspection) | observation rows; `station_id`/`station_name` free-text, mostly NULL; grid/model rows share the table | no canonical station key, no coord provenance, no uniqueness |
| `virtual_sensors` (11 rows) | `(source_type, grid_cell)` pins written by `global-ingestion.js._persist` | a grid-cell pin collapses many providers/stations into one row; not a station |
| `global_data_sources` (9 rows) | provider registry (`name UNIQUE`, type, priority, trust) | identifies providers, not stations within them |

Ingestion writers today (`services/global-ingestion.js` → `models/data.js`
`saveExternalReading`/`createVirtualSensor`) therefore cannot answer "which real
station produced this, under which provider id, with what coordinate provenance?"

## Schema (0004, additive only — no ALTER/DROP of existing objects)

### `environmental_stations`
`canonical_station_id SERIAL PK`, `provider`, `provider_station_id`,
`UNIQUE(provider, provider_station_id)`, `organization_id` (default `'default'`),
`name`, `latitude`/`longitude` (nullable pair, range-checked, pair-check),
`coord_provenance` (`provider_reported|provider_station_registry|manual_survey|derived_geocode|missing|unknown`, default `missing`),
`elevation`, `quality_class` (`reference|regulatory|low_cost_citizen|sensor_community|grid_product|unknown`),
`calibration_evidence TEXT`, `status` (`active|inactive|retired`),
`first_seen`/`last_seen`, `attribution`, `created_at`/`updated_at`.

### `station_identity_candidates`
`id`, `station_a_id`/`station_b_id` FK → `environmental_stations`
(`CHECK station_a_id < station_b_id`, `UNIQUE(a,b)`), `distance_km`, `rationale`,
`confidence NUMERIC(5,4)` (0–1), `review_status` default **`unreviewed`**
(`unreviewed|approved|rejected`), `approved_by`/`approved_at` (NULL until approved).

### `station_variable_mappings`
`provider` (`'*'` = any provider), `provider_variable`, `canonical_variable`,
`provider_unit`, `canonical_unit`, `conversion_kind`
(`identity|scale|molar_ppb_ugm3|none_documented`), `conversion_note`;
`UNIQUE(provider, provider_variable, provider_unit)`. 19 rows seeded.
The registry stores the **mapping only** — observations keep their original
value+unit; history is never rewritten (see variable dictionary in
`docs/phase11/W5_PROGRESS.md` Stage-2 section).

## Service (`pern-backend/services/station-registry.js`)

Pool-injectable (`createStationRegistry(pool)`; default export lazily uses
`models/connection` pool, which enforces the clean-DB isolation guard).

- `upsertStation(input)` — idempotent on `(provider, provider_station_id)`.
  `ON CONFLICT … COALESCE` updates: a later payload with NULL name/coords/etc.
  never erases known values; `last_seen = GREATEST(existing, excluded)`;
  `first_seen` is preserved. Coordinate rules: both-or-neither (partial pair =
  explicit `TypeError`, never completed); `(0,0)` null-island = missing
  (same rule as `data-normalizer.validateCoordinates`); missing ⇒ `NULL,NULL` +
  `coord_provenance='missing'`. **No coordinates are ever invented.**
- `getStation(provider, id)`, `listStations({provider, organizationId, status, limit})`.
- `proposeIdentityCandidates({maxDistanceKm=1})` — pairwise haversine (reused from
  `services/station-alignment.js`) over located active stations; inserts candidate
  rows only (`ON CONFLICT DO NOTHING`, so re-runs are idempotent), stamps
  `review_status='unreviewed'`, `approved_by/at NULL`, with a `rationale` naming
  distance/providers/ids and a proximity-only confidence heuristic
  `0.1 + 0.8·(1 − d/maxDist)` (documented as NOT confirmation).
  **Returns `merged:false`; stations are never merged, updated, or deleted.**
- `reviewCandidate(id, decision, reviewer)` — human decision only; requires a
  reviewer, refuses re-review of a decided row, stamps `approved_by/at` on
  approval. It does **not** merge stations in this wave. Candidate ≠ confirmed.
- `lookupMapping(provider, variable, unit)` — DB lookup, provider-specific row
  wins over `'*'`; `resolveMapping(...)` is the pure code-constant equivalent.
- `mapObservationValue(canonicalVariable, value, providerUnit)` — converts via
  `lib/units.convertValue` only (the documented set). No validated conversion ⇒
  returns `{value, unit: original, preserved_original:true}`. Bare legacy numbers
  get `unit_source:'assumed'`/`'unknown'` exactly as `lib/units.toCanonical` does.

## Explicit non-goals / deferred

- No backfill from `external_readings.station_id` and no wiring into
  `global-ingestion.js` in this wave (owned scope); rows are populated by a
  future, separately-reviewed backfill using this same upsert.
- No auto-merge, no station deletion, no rewriting of stored observations.
- `wind_direction` canonical unit `deg` (identity only) and `temperature` `F`
  are `none_documented`: `lib/units.js` has no validated conversion for them, so
  originals are preserved rather than converted by an invented formula.

## Verification

- `node --check` clean for service + test.
- `pern-backend/__tests__/p11-s2-w5-station-registry.test.js` (fake in-memory
  pool): 7 tests — upsert idempotency/no-null-overwrite, missing-coord handling,
  candidate creation without merge + re-run idempotency, reviewer-required review,
  mapping correctness incl. preserved-original cases. All pass.
- Migration applied via `scripts/migrate.js` (pending 0004 → applied; ledger
  checksum recorded). Post-apply read-only verification: 3 new tables exist,
  `environmental_stations=0`, `station_identity_candidates=0`,
  `station_variable_mappings=19`; existing tables untouched by this wave.
  (`external_readings` count growth during the window is the already-running
  ingestion scheduler, not this change — this wave wrote no observation rows.)
- Adjacent regression: `provenance.test.js` still passes (23 tests total with W5).
