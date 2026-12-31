# Coverage API — exact endpoint spec for orchestrator (Stage-2 W8)

Status: **SPEC ONLY — not implemented this wave.** W8 owns frontend/docs only;
mounting needs a backend edit (below). No endpoint was added to `server.js`.

## Mount (orchestrator, ~15 lines, no `server.js` edit required)

`routes/environmental.js` is already mounted at `/api/environmental`
(`server.js:691`). Add ONE route there delegating to a new pure service
function — do NOT put the logic in `services/source-trust.js` (W2 owns its
taxonomy edits); create `services/coverage-report.js`:

```js
// routes/environmental.js (orchestrator)
const coverageReport = require('../services/coverage-report');
router.get('/coverage', async (req, res) => {
  try { res.json(await coverageReport.coverageReport({ query: req.query })); }
  catch (err) { fail(res, 'coverage', err); }   // existing fail() helper
});
```

Reuse, do not fork: `source-trust.js` `SOURCE_PROFILES`, `classifySource()`,
`providerEvidence()` (configured status), `sourceHealth()` freshness logic.
Definition of *eligible* thresholds (min pairs/stations) is a W2/model-owner
decision — parameterise as named constants at the top of `coverage-report.js`,
never hard-code silently.

## Endpoint

```
GET /api/environmental/coverage
```

### Query params (all optional)

| Param | Values | Meaning |
|---|---|---|
| `pollutant` | repeatable / comma-list, e.g. `?pollutant=pm25&pollutant=no2` | Restrict assessment to these parameters (keys of `external_readings.parameters`). Absent = all parameters present in a bounded scan (see Limitations). |
| `source` | a `source_type` (`waqi`, `openaq`, …) | Restrict to one provider. Absent = all providers in `SOURCE_PROFILES`. |
| `since`, `until` | ISO-8601 | Observation-time window. Default: trailing 30 days by `observed_at` (fallback `timestamp`, basis reported). |
| `pair_window_minutes` | integer, default `60` | Bucket width for eligible-paired counting. |

Unknown params are ignored. Invalid `since/until` → `400 {error}` (existing `fail()`).

### Response schema (200)

```jsonc
{
  "kind": "environmental_coverage",
  "generated_at": "2026-…Z",               // assessment time, never an observation time
  "window": { "since": null, "until": null, "basis": "observed_at|timestamp|none", "pair_window_minutes": 60 },
  "definitions": {                          // MUST echo back; counts are meaningless without these
    "raw": "count(*) persisted rows in window, all provenances incl. simulated",
    "valid": "raw minus simulated, minus invalid/Null-Island coordinates, minus future observed_at (>1d), minus rows whose only parameter values are temporal fields",
    "station_records": "valid rows with station_id or station_name",
    "eligible_paired": "distinct (station_id, pair-window bucket)s with the pollutant validly present from >=2 DISTINCT source_types — cross-provider pairs only, never within-provider duplicates",
    "unique_stations": "count(DISTINCT station_id) over valid rows",
    "pollutant_presence": "valid row where parameters ? '<pollutant>' AND parameters->>'<pollutant>' IS NOT NULL"
  },
  "per_pollutant": [
    {
      "pollutant": "pm25",
      "readiness": "NOT_ASSESSED | PROVIDER_UNAVAILABLE | DATA_INSUFFICIENT | DATA_PREPARATION_REQUIRED | CANDIDATE_READY_FOR_REVIEW | BLOCKED_BY_QUALITY | READY_FOR_MODEL_REVIEW",
      "reasons": ["human-readable, exhaustive — every rule that fired, in precedence order"],
      "counts": {
        "raw": 0, "valid": 0, "station_records": 0,
        "eligible_paired": 0, "unique_stations": 0,
        "simulated": 0, "unknown_provenance": 0
      },
      "providers": [
        {
          "source_type": "waqi",
          "class_label": "In-situ station",          // source-trust classifySource()
          "configured": "configured_credential|configured_keyless|unavailable_missing_credential|unknown",
          "counts": { "raw": 0, "valid": 0, "station_records": 0, "unique_stations": 0 },
          "freshness": { "basis": "observed_at|timestamp|none", "state": "current|recent|stale|unknown",
                         "last_observed_at": null, "last_retrieved_at": null }
        }
      ],
      "limitations": ["…"]
    }
  ],
  "totals": { "pollutants_assessed": 0, "pollutants": ["pm25"] },
  "limitations": [
    "Counts describe persisted rows in external_readings only; absence of rows is not proof a provider is down.",
    "eligible_paired requires station identity on both sides; rows without station_id can never pair.",
    "Freshness basis is reported per provider; retrieval time is never substituted for observation time."
  ]
}
```

### Readiness statuses — decision rules (evaluate in this precedence order)

| Status | Fires when |
|---|---|
| `NOT_ASSESSED` | Pollutant was never requested/discovered, or assessment could not run (see error rule below — for a *single* pollutant only). Never used as a synonym for zero. |
| `PROVIDER_UNAVAILABLE` | Every provider that could supply this pollutant is `unavailable_missing_credential` / not configured (`providerEvidence()`), regardless of old persisted rows. Persisted ≠ currently available. |
| `BLOCKED_BY_QUALITY` | Valid rows exist but a quality gate fails: simulated or unknown-provenance rows dominate (`valid / raw` below the W2-set threshold), or `future_observed_at > 0`, or invalid coordinates on station rows. Evidence exists but must not be modelled. |
| `DATA_PREPARATION_REQUIRED` | Valid station rows exist but `eligible_paired == 0` for a fixable reason: no overlapping pair windows across providers, missing `observed_at` (timestamp-only basis), or missing station identity on one side. Named in `reasons`. |
| `DATA_INSUFFICIENT` | Assessment ran; `valid`, `unique_stations`, or `eligible_paired` below the W2-set minimums, with no higher-precedence condition. The honest "not enough yet". |
| `CANDIDATE_READY_FOR_REVIEW` | Minimums met (valid, unique stations, eligible pairs, freshness current/recent on an observed basis) but a human/model-owner review gate (sign-off field) is still outstanding. |
| `READY_FOR_MODEL_REVIEW` | All minimums + quality gates met AND review gate signed off. Still *review*, not "model-ready to train" — training eligibility is the model owner's call. |

Precedence when several fire: `NOT_ASSESSED > PROVIDER_UNAVAILABLE >
BLOCKED_BY_QUALITY > DATA_PREPARATION_REQUIRED > DATA_INSUFFICIENT >
CANDIDATE_READY_FOR_REVIEW > READY_FOR_MODEL_REVIEW`. All fired reasons are
still listed in `reasons[]`; `readiness` shows only the highest-precedence one.

### Counts composition (the labelling contract)

- **raw** ⊇ **valid** ⊇ **station_records**; **eligible_paired** ≤ station_records-per-pollutant.
  **unique_stations** is a distinct-count, never a sum of per-provider distinct counts
  (a station relayed by two aggregators counts once — group by `station_id` globally).
- Every count is per-pollutant over `parameters ? pollutant` with non-null value,
  after the window filter, on the stated time basis. Temporal keys
  (`acq_date`, `acq_time`, `timestamp`, `date`, `time`) are never pollutants
  (reuse the `cleanParameters`/audit exclusion list in `environmental-evidence.js`).
- Simulated and unknown-provenance rows are counted *inside* `raw` and reported
  separately; they never enter `valid`.

### Errors & honesty rules

- DB unavailable → `503` via existing `fail()`; **never** return zero counts
  dressed up as an assessment. `NOT_ASSESSED` is for pollutants not in scope.
- Empty window (assessed, nothing there) → `200` with real zeroes +
  `DATA_INSUFFICIENT` (or `PROVIDER_UNAVAILABLE` if that is the cause).
- No credential values, no row-level data, no composite scores in the response.
- Response must be deterministic for a fixed window (order providers/pollutants).

### Implementation notes for the orchestrator

- Pollutant discovery: `SELECT DISTINCT jsonb_object_keys(parameters)` over the
  window can be expensive on a large table — bound it (window required,
  `LIMIT`-guarded sampling is NOT acceptable for counts; if unbounded discovery
  is too slow, require `?pollutant=` and report others as `NOT_ASSESSED`).
  Suggested indexes: `(source_type, observed_at)`, `(station_id)` — confirm
  against live `\d external_readings` before adding migrations (out of W8 scope).
- `eligible_paired` SQL shape: group valid rows by
  `(station_id, date_bin('<pair_window> minutes', COALESCE(observed_at,timestamp), origin))`
  having `count(DISTINCT source_type) >= 2`, then count groups. Only when
  `basis = observed_at` for timestamp-bucket purposes; timestamp-basis rows go
  to `DATA_PREPARATION_REQUIRED` reasons, not silently paired.
- Frontend consumer (already specified, W8 side): DataSources "Provider
  evidence" section shows raw/stations/freshness from `source-health` today;
  swap/augment with this endpoint's per-pollutant `readiness` + counts when
  mounted — do not relabel `raw` as any of the other counts.

## Needs from W2 (documented, not edited here — `source-trust.js` is W2-owned)

1. Confirm/extend `SOURCE_PROFILES` pollutant lists per provider (today the
   profiles carry class/cadence only — no per-provider pollutant mapping exists).
2. Set the numeric gates: min `valid`, min `unique_stations`, min
   `eligible_paired`, max simulated/unknown share for `BLOCKED_BY_QUALITY`.
3. Confirm the review sign-off source for `CANDIDATE_READY_FOR_REVIEW → READY_FOR_MODEL_REVIEW`.
4. Taxonomy gaps noticed (no edit made): `sentinel_5p` profile note already
   admits it is CAMS-via-Open-Meteo, not TROPOMI; `agri_field_index`/`wapor`
   have no credential entries in `PROVIDER_CREDENTIALS` so `providerEvidence()`
   never reports them — coverage should list them as `configured: "unknown"`.
