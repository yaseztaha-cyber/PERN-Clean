# W8 — Model Intelligence Contract (Portfolio IA + Read-Only API)

**Phase 11 · Stage 4 · Model Intelligence contract**
Date: 2026-12-31 · Owner: W8 (contract only)
Status: **Frozen for orchestrator integration. W8 does NOT implement the
route, the page, the tab, the client method, or any migration.**

This document specifies:

1. The **information architecture** of the single Model Intelligence area
   (one page/tab, status groups, master table + detail drawer).
2. The **exact read-only API contract** the future UI consumes:
   `GET /api/model-intelligence/portfolio`, which aggregates the live
   `model_registry` table with a **checked-in portfolio status JSON**.
3. The schema of that checked-in JSON, the empty/blocked/error states, and
   the hard rule that **no numeric prediction is rendered for a non-deployed
   model**.

It specialises — and does not contradict —
`docs/phase11/architecture/MULTI_MODEL_SERVING_ARCHITECTURE.md` §7 (frontend),
§2.3–2.4 (status machine / registry schema) and §7.7 (future client methods).

---

## 1. Scope and non-goals

**In scope (this document only):**

- IA, grouping, drawer section mapping, empty states.
- The request/response schema for one aggregation endpoint.
- The checked-in portfolio status file schema.
- TypeScript response types the future client copies.
- A conformance checklist for the orchestrator/frontend worker.

**Explicitly NOT done by W8:**

- No `routes/model-intelligence*.js`, no `server.js` mount, no service, no SQL
  migration, no `ModelIntelligenceTab.tsx` / table / drawer, no `api-client.ts`
  edit, no test file in the backend/frontend suites.
- No portfolio status JSON data file is created here (its schema is frozen;
  the orchestrator/W1 integration owns generating and committing the actual
  file so it cannot collide with the registry reconciliation work).
- No prediction/estimate endpoint and no estimate tester. The generic
  `POST /api/virtual-sensors/estimate` route is a later phase (architecture
  M2). This contract is **read-only and prediction-free**.

---

## 2. Relationship to architecture §7 and the endpoint name

Architecture §7.1 proposed rows from `GET /api/virtual-sensors/models` and
§7.7 lists per-resource client methods. Stage-4 W8 freezes a **single
aggregation read-model** for the whole master–detail experience:

```
GET /api/model-intelligence/portfolio
```

- It returns **everything the table and the read-only drawer v1 need** in one
  payload (portfolio roster/status + registry versions/metrics/artifact/drift
  summary), avoiding N+1 calls against a ≤18-row portfolio.
- The orchestrator may implement it in a new
  `pern-backend/routes/model-intelligence.js` mounted near the existing
  `/api/research` and `/api/forecast` mounts, and **may additionally alias**
  `GET /api/virtual-sensors/models` to the same handler/payload. The
  `/api/virtual-sensors/models/:key/...` resource endpoints in §7.7 remain
  separate future work (events, predictions, drift history, estimate).
- This path is distinct from the existing `/api/v3/virtual-sensors` GPS-pin
  CRUD (architecture §1.4) — do not merge them.
- The endpoint is GET-only. Other methods on this path return `405`.

---

## 3. Information architecture

### 3.1 One area, not 17 dashboards

Extend the existing `/virtual-sensors` page
(`pern-frontend/src/pages/VirtualSensors.tsx`, currently two tabs
`overview | compare` at line 344) with a **third tab**:

```
Virtual Sensor Estimation
[ Overview ] [ Compare ] [ Model Intelligence ]   ← one new tab
```

If the team later prefers a dedicated route, it is still **one**
`/virtual-sensors/models` page using the same components. Do **not** add
per-model routes or nav entries, and do **not** hardcode the model roster in
components — rows come from the API.

### 3.2 Master–detail layout

```
┌ PageBar: Virtual Sensor Estimation  [Overview][Compare][Model Intelligence] ┐
├ Summary strip (counts computed from the SAME payload) ──────────────────────┤
│ N tracks · D deployed · E experimental · G degraded · B blocked · R rejected │
│ F formula estimators · A drift alerts                                       │
├ Filters: [domain ▾] [status ▾] [search model…] [x]        [Refresh]        ┤
├ Model table (density-aware; horizontal scroll on narrow screens) ──────────┤
│ Model │ Domain │ Target/unit │ Modes │ Status │ Champion │ MAE/RMSE/n_test │
│ Baseline Δ │ Uncertainty │ Drift │ Data readiness │ Updated                 │
└────────────────────────────────────────────────────────────────────────────┘
        │ row click (or keyboard Enter)
        ▼
┌ Detail drawer (focus-trapped, Esc closes, labelled dialog) ────────────────┐
│ Header: display_name (model_key) + status badge + close                    │
│ Blocker/gate banner (when blocked) with evidence links                      │
│ Sections (all data-driven; §3.4):                                           │
│ 1 Identity & status   2 Versions (read-only)   3 Performance                │
│ 4 Uncertainty         5 Drift                  6 Schema & artifact           │
│ 7 Model card & limits 8 Estimate (gated/future) 9 Recent predictions        │
└────────────────────────────────────────────────────────────────────────────┘
```

### 3.3 Summary strip, filters and table columns

- **Summary counts are computed from the unfiltered payload** (filters only
  narrow `items`; the strip does not change while typing).
- Filters: `domain`, `status_group`, free-text `q` over
  `model_key/display_name/target_variable/aliases`. Filtering may be
  client-side; the optional query params in §5.1 exist for server parity.
- Table columns follow architecture §7.3 exactly:
  - Model (`display_name` + `model_key`), domain, target/unit, class, modes;
  - status badge (effective group + raw state on hover/title);
  - champion version (`v3` or `—`);
  - key metrics `MAE / RMSE / n_test` — **real values only**, else `—`;
  - baseline delta (from the report/registry metrics), only when present;
  - uncertainty (`conformal 90%` / `none` / `—`);
  - drift (`ok/warn/alert/insufficient_data/—`, PSI on hover);
  - data readiness mini-progress (`eligible_pairs/gate_pairs ·
    eligible_stations/gate_stations`, honest zero state);
  - updated time; row opens the drawer.
- Formula rows (`kind:"formula"`) render with a distinct **Formula** kind
  marker and the deployed badge; they are not counted as ML tracks.

### 3.4 Drawer sections → payload fields

| # | Section | Payload source (this contract) |
|---|---|---|
| 1 | Identity & status, blocker + evidence, status history | `items[].portfolio`, `effective_group`, `status_derivation`, `links.evidence`; full event timeline is a future `/models/:key/events` endpoint — v1 shows `status_changed_at`/`status_reason` |
| 2 | Versions & rollback | `items[].registry.versions[]` (read-only). Rollback control is **not rendered active** in M1 (endpoint is later, architecture §5.2); show "Rollback arrives with lifecycle actions" or hide |
| 3 | Performance | champion `registry.metrics` + `latest_experiment` pointer/decision; per-station/subgroup blocks only if stored in metrics JSONB; otherwise `—` + report link. Never use the illustrative frontend `rSquared` anchors |
| 4 | Uncertainty | `registry.uncertainty` / version `uncertainty_spec` summary; method, target, calibration n, evaluated coverage, mean width, honesty note; `insufficient_calibration` shown as such |
| 5 | Drift | `registry.drift` latest snapshot; `insufficient_data` → "Not enough logged points (≥30 required)", **not** "no drift". Sparkline/history needs the future drift-history endpoint |
| 6 | Feature schema & preprocessing / artifact | version `feature_schema_version`, `preprocess_version`, `artifact` hashes + `bundle_uri`; full schema table is a future bundle endpoint |
| 7 | Model card & limitations | `links.model_card` (static doc) + `portfolio.blocker_message`/limitations; render markdown from the checked-in doc, not from API HTML |
| 8 | Estimate tester | **Not part of this read-only contract.** Blocked tracks show the blocker panel (no request). The schema-driven tester is M2 (architecture §7.4) and is role/`allow_experimental` gated |
| 9 | Recent predictions | Future `/models/:key/predictions`; v1 shows "Prediction logging is not enabled in this build" (the `model_prediction_log` table is a 0005 proposal) |

### 3.5 Status groups (deterministic)

The UI shows five ML groups plus a separate Formula kind. The API computes
`effective_group`; the frontend must not re-derive a different grouping.

| Group | Derivation (in priority order) | Badge tone |
|---|---|---|
| `degraded` | champion status `degraded`, **or** champion `deployed` with latest drift `alert` (recent-failure signal arrives with the prediction log) | rose |
| `deployed` | champion status `deployed` and latest drift ≠ `alert` | emerald |
| `experimental` | no deployed champion, but a version in `experimental` / `validated_pending_deployment` / `canary` exists | amber (canary raw badge may be cyan) |
| `rejected_retired` | no servable version and latest terminal state is `rejected`/`retired`, **or** portfolio `sunset` | rose / slate |
| `blocked` | everything else with **0 servable versions** — including portfolio `blocked_data`/`planned`/`in_research`/`candidate_ready` before a bundle exists | slate |

"Serving" statuses for the version count are `deployed`, `canary`,
`experimental`. `validated_pending_deployment` is not yet serving. Legacy
`candidate`/`champion`/`retired` rows from `research-engine.js` are first
mapped through architecture §2.3 (`candidate`→`experimental` when a verified
artifact exists else `research`; `champion`→`deployed`; `retired` unchanged).
An unrecognised registry status is preserved in `raw_registry_status`, mapped
to `blocked` for safety, and emits an `UNMAPPED_REGISTRY_STATUS` notice — it is
never silently treated as healthy.

---

## 4. The checked-in portfolio status JSON

### 4.1 Location and role

- **Recommended checked-in path:** `pern-backend/config/model-intelligence-portfolio.json`
  (new `config/` directory; loader path overridable by
  `MODEL_INTELLIGENCE_PORTFOLIO_FILE`).
- It is the **planning/roster/status axis** only: identity, domain, target,
  gates, readiness counts, blockers, evidence and pointers to experiment
  reports. It contains **no metrics, no artifact checksums, no versions** —
  those are registry/report facts and must not be duplicated here (duplicated
  numbers go stale).
- It is a curated projection of:
  - `docs/phase11/model_portfolio/model_portfolio.json` (W1 roster, 13 entries
    at freeze; its `model_id` maps to canonical `model_key` via
    `inventory_id`/`aliases`),
  - architecture §8 roster (18 proposed rows; **≤17 admitted** after the M0
    reconciliation with W4–W7 track docs),
  - `docs/phase11/stage4/experiments/*` report decisions (pointers only).
- The future `model_portfolio` SQL table (architecture §2.4b) is the DB twin of
  this file; until migration 0005 lands, the file is the roster source the
  read API merges with `model_registry`.

### 4.2 File schema (`PortfolioStatusFile`, `schema_version: "1.0"`)

```jsonc
{
  "schema_version": "1.0",
  "generated_date": "2026-12-31",
  "roster": {
    "source_portfolio_json": "docs/phase11/model_portfolio/model_portfolio.json",
    "source_architecture": "docs/phase11/architecture/MULTI_MODEL_SERVING_ARCHITECTURE.md#8",
    "admitted_cap": 17,
    "reconciliation": "pending",            // pending | complete
    "notes": "W1 JSON has 13 entries; arch §8 lists 18 proposed keys; admitted set <=17 after W4-W7 reconciliation."
  },
  "tracks": [ /* PortfolioTrackStatus[] — §4.3 */ ],
  "formula_entries": [ /* FormulaStatusEntry[] — §4.4 */ ]
}
```

### 4.3 `PortfolioTrackStatus`

| Key | Type | Notes |
|---|---|---|
| `model_key` | string | **Canonical** `vs-*` key, e.g. `vs-pm25-spatial`. Join key to registry (0005 `model_key`, fallback registry `id`). |
| `display_name` | string | Human label |
| `aliases` | string[] | W1 `model_id`, inventory id, older names |
| `domain` | enum | `atmospheric` \| `land_radiation` \| `water` \| `cross` |
| `target_variable` | string | e.g. `pm25` |
| `target_unit` | string \| null | e.g. `ug/m3` |
| `model_class` | string \| null | `spatial_estimation` \| `grid_bias_correction` \| `sensor_calibration` \| `environmental_regression` \| `nowcast_estimation` |
| `modes` | (`nowcast`\|`forecast`)[] | Declared modes |
| `incumbent_formula_id` | string \| null | e.g. `vpm25`, `vdo` |
| `baseline_ids` | string[] | e.g. `["cams_direct","nearest_station","idw","pm10_ratio_climatology"]` |
| `portfolio_status` | enum | `planned` \| `blocked_data` \| `in_research` \| `candidate_ready` \| `deployed` \| `sunset` |
| `blocker_code` | string \| null | `DATA_INSUFFICIENT` \| `NO_REFERENCE_DATA` \| `WINDOW_MISMATCH` \| `IDENTIFIABILITY` \| `ALIGNMENT` \| `null` |
| `blocker_message` | string \| null | Human-readable blocker (may quote gate shortfall) |
| `readiness` | object | `{eligible_pairs, eligible_stations, raw_pairs, labels_present_unaligned, gate_pairs, gate_stations, gate_note, updated_at}` — integers, use `0` for measured zero (this is a count, not a metric) |
| `data_status` | string \| null | W1 vocabulary: `DATA_INSUFFICIENT` \| `LABELS_PRESENT_UNALIGNED` \| `ALIGNED_BELOW_GATE` \| `READY` |
| `training_status` | string \| null | `NOT_STARTED` \| `EXPERIMENT_RUNNING` \| `EXPERIMENTAL` \| `VALIDATED` \| `REJECTED` |
| `deployment_status` | string \| null | W1 vocabulary: `NOT_STARTED` \| `BLOCKED_BY_DATA` \| `SHADOW` \| `SERVED` (distinct from the registry seven-state machine) |
| `feasibility_class` | `A`\|`B`\|`C`\|`D` \| null | Feasibility class is not readiness |
| `priority` | integer \| null | Portfolio priority |
| `owner` | string \| null | |
| `evidence_docs` | `{label,path}[]` | Repo-relative doc paths (read-only links) |
| `model_card_path` | string \| null | Repo-relative markdown path |
| `experiment_reports` | `{experiment_id, report_path, decision, schema_version, generated_at}[]` | **Pointers + decision only**; no metric values copied |
| `sort_order` | integer | Table default order |
| `visible` | boolean | Default `true`; `false` hides a reconciled-out candidate without deleting history |

### 4.4 `FormulaStatusEntry`

The five live backend formulas are a separate surface (architecture §8 end):
`virtual:vhi`, `virtual:vat`, `virtual:vwbgt`, `virtual:vvpd`, `virtual:vah`.

```jsonc
{
  "model_key": "virtual:vwbgt",
  "display_name": "WBGT heat-stress estimate (formula)",
  "kind": "formula",
  "domain": "atmospheric",
  "target_variable": "wbgt",
  "target_unit": "C",
  "modes": ["nowcast"],
  "serving_runtime": "backend_formula",
  "deployment_status": "deployed",
  "formula_version": "1.0",
  "route_ref": "POST /api/forecast/virtual-sensor",
  "notes": "Deterministic formula; heuristic conf() is ungraded and is not conformal coverage."
}
```

### 4.5 Minimal illustrative file (two entries; NOT the real roster)

```json
{
  "schema_version": "1.0",
  "generated_date": "2026-12-31",
  "roster": { "admitted_cap": 17, "reconciliation": "pending" },
  "tracks": [
    {
      "model_key": "vs-pm25-spatial",
      "display_name": "PM2.5 Spatial Estimation at Unmonitored Points",
      "aliases": ["pm25-spatial", "vs-pm25-spatial-estimation"],
      "domain": "atmospheric",
      "target_variable": "pm25",
      "target_unit": "ug/m3",
      "model_class": "spatial_estimation",
      "modes": ["nowcast"],
      "incumbent_formula_id": "vpm25",
      "baseline_ids": ["cams_direct", "nearest_station", "idw", "pm10_ratio_climatology"],
      "portfolio_status": "blocked_data",
      "blocker_code": "DATA_INSUFFICIENT",
      "blocker_message": "0 eligible aligned pairs / 0 stations vs gate 500 pairs / 20 stations; 717 single-station 2025 labels cannot join the 2026 grid window.",
      "readiness": { "eligible_pairs": 0, "eligible_stations": 0, "raw_pairs": 2,
                     "labels_present_unaligned": 717, "gate_pairs": 500,
                     "gate_stations": 20, "gate_note": "PM2.5 brief §10",
                     "updated_at": "2026-12-30" },
      "data_status": "DATA_INSUFFICIENT",
      "training_status": "NOT_STARTED",
      "deployment_status": "BLOCKED_BY_DATA",
      "feasibility_class": "B",
      "priority": 1,
      "evidence_docs": [
        { "label": "PM2.5 data readiness", "path": "docs/phase11/model_portfolio/models/pm25-spatial/DATA_READINESS.md" },
        { "label": "PM2.5 model specification §10", "path": "docs/phase11/model_portfolio/models/pm25-spatial/MODEL_SPECIFICATION.md" },
        { "label": "Cairo temporal study", "path": "docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/REPORT.md" }
      ],
      "model_card_path": "docs/phase11/model_portfolio/models/pm25-spatial/MODEL_SPECIFICATION.md",
      "experiment_reports": [
        { "experiment_id": "pm25-cairo-temporal-bias-study",
          "report_path": "docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/results.json",
          "decision": "not_evaluated", "schema_version": "study-results-1",
          "generated_at": "2026-12-30T22:25:03.658186+00:00" }
      ],
      "sort_order": 1,
      "visible": true
    }
  ],
  "formula_entries": [
    { "model_key": "virtual:vwbgt", "display_name": "WBGT (formula)", "kind": "formula",
      "domain": "atmospheric", "target_variable": "wbgt", "target_unit": "C",
      "modes": ["nowcast"], "serving_runtime": "backend_formula",
      "deployment_status": "deployed", "formula_version": "1.0",
      "route_ref": "POST /api/forecast/virtual-sensor" }
  ]
}
```

---

## 5. The API contract

### 5.1 Request

```
GET /api/model-intelligence/portfolio
```

Query parameters (all optional; unknown params ignored):

| Param | Values | Effect |
|---|---|---|
| `domain` | `atmospheric` \| `land_radiation` \| `water` \| `cross` | Filter `items` by domain |
| `status_group` | the five groups in §3.5 | Filter `items` by effective group |
| `q` | string | Case-insensitive substring over key/name/target/aliases |
| `include_formulas` | `true` (default) \| `false` | Whether `formulas[]` is populated |

`summary` and `sources` are always computed over the **full unfiltered**
roster. The response echoes the effective filters.

### 5.2 Response envelope — `200 OK`

```jsonc
{
  "api": "model-intelligence",
  "contract_version": "1.0",
  "generated_at": "2026-12-31T12:00:00.000Z",
  "filters": { "domain": null, "status_group": null, "q": null, "include_formulas": true },

  "sources": {
    "registry": {
      "status": "ok | empty | unavailable",
      "schema_level": "0001 | 0005 | unknown",
      "row_count": 0,
      "champion_count": 0,
      "drift_table": "present | absent | unknown",
      "error_code": null,
      "error_message": null
    },
    "portfolio_status": {
      "status": "ok | not_configured | invalid",
      "path": "pern-backend/config/model-intelligence-portfolio.json",
      "schema_version": "1.0",
      "file_sha256": "<64 hex>",
      "generated_date": "2026-12-31"
    }
  },

  "summary": {
    "tracks_total": 0,
    "by_group": { "deployed": 0, "experimental": 0, "degraded": 0,
                 "blocked": 0, "rejected_retired": 0 },
    "formulas_total": 5,
    "registry_versions_total": 0,
    "champions_total": 0,
    "drift_alert_total": 0,
    "tracks_at_data_gate": 0
  },

  "items": [ /* PortfolioItem[] §5.3 — one per visible track, filtered */ ],
  "formulas": [ /* FormulaItem[] §5.5 */ ],
  "notices": [ { "code": "STRING_CODE", "severity": "info|warning|error",
                 "message": "developer-readable; UI maps known codes to i18n" } ]
}
```

`sources.registry.status` semantics:

- `ok` — registry queried, ≥1 row;
- `empty` — registry queried successfully, **0 rows** (the current truth);
- `unavailable` — table missing / DB error / query failed. The endpoint still
  returns `200` with roster-only items and a notice (§6 state D).

### 5.3 `PortfolioItem`

```jsonc
{
  "model_key": "vs-pm25-spatial",
  "display_name": "…",
  "aliases": ["pm25-spatial"],
  "domain": "atmospheric",
  "target_variable": "pm25",
  "target_unit": "ug/m3",
  "model_class": "spatial_estimation",
  "kind": "ml_track",
  "modes": ["nowcast"],
  "incumbent_formula_id": "vpm25",
  "baseline_ids": ["cams_direct", "idw"],

  "effective_group": "blocked",
  "effective_badge_tone": "slate",
  "raw_registry_status": null,
  "status_derivation": ["PORTFOLIO_BLOCKED_NO_VERSIONS"],

  "portfolio": { /* the full PortfolioTrackStatus from the checked-in file */ },
  "readiness": { "…": "convenience copy of portfolio.readiness" },

  "registry": null,   // or RegistryState §5.4

  "latest_experiment": {
    "experiment_id": "pm25-cairo-temporal-bias-study",
    "report_path": "docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/results.json",
    "decision": "not_evaluated",
    "schema_version": "study-results-1",
    "generated_at": "2026-12-30T22:25:03.658186+00:00"
  },

  "links": {
    "model_card": "docs/phase11/model_portfolio/models/pm25-spatial/MODEL_SPECIFICATION.md",
    "evidence": [ { "label": "…", "path": "…" } ],
    "experiment_report": "docs/phase11/stage4/experiments/pm25-cairo-temporal-bias-study/results.json"
  }
}
```

`latest_experiment` is the **latest pointer** in
`portfolio.experiment_reports` (by `generated_at`); the API does not inline
study metrics in v1 (they live in the linked report; see
EVALUATION_CONTRACT §15). `decision` is one of
`accepted | rejected | inconclusive | not_evaluated` or the study's own
published decision string for legacy `results.json` (the Cairo file has no
decision field, so the checked-in pointer records `not_evaluated`).

### 5.4 `RegistryState` (per item; `null` when no registry rows for the key)

```jsonc
{
  "model_key": "vs-pm25-spatial",
  "champion_version": null,
  "latest_version": null,
  "version_count": 0,
  "deployment_status": null,         // champion status, else latest version status
  "metrics": null,                   // champion metrics JSONB (canonical five keys when present)
  "artifact": null,                  // {artifact_sha256, artifact_sha256_short, bundle_uri, artifact_format, artifact_framework}
  "uncertainty": null,               // uncertainty_spec / stored uncertainty summary
  "drift": null,                     // {status, psi, cusum_stat, checked_at} from latest snapshot
  "status_reason": null,
  "status_changed_at": null,
  "deployed_at": null,
  "approved_by": null,
  "versions": [ /* RegistryVersion[] */ ]
}
```

`RegistryVersion` (one per `model_registry` row for the key):

```jsonc
{
  "model_id": "vs-pm25-spatial",
  "version": 1,
  "status": "experimental",
  "champion": false,
  "metrics": { "n": 216, "mae": 13.866, "rmse": 20.604, "bias": -3.342, "r2": 0.1827 },
  "artifact_path": "legacy/path.joblib",
  "artifact_sha256": null,
  "artifact_format": null,
  "bundle_uri": null,
  "feature_schema_version": null,
  "preprocess_version": null,
  "modes": ["nowcast"],
  "uncertainty_spec": null,
  "status_reason": null,
  "approved_by": null,
  "approved_at": null,
  "deployed_at": null,
  "status_changed_at": null,
  "created_at": "…"
}
```

**Schema compatibility (important at freeze):** the live table is the 14-column
0001 definition (`database/migrations/0001_baseline.sql:1178-1193`); migration
0005 does **not** exist yet. The aggregator must therefore:

- `SELECT * FROM model_registry WHERE org_id = $1` and read columns
  defensively (`row.model_key ?? row.id`; missing 0005 columns → `null`).
- Set `sources.registry.schema_level = "0001"` when `model_key`/
  `artifact_sha256` columns are absent, `"0005"` when present.
- Treat `metrics` JSONB as opaque-but-canonical: pass through; the UI renders
  only known numeric keys and `—` for missing ones.
- Not fail when `model_drift_snapshots` / `model_prediction_log` /
  `model_registry_events` do not exist: drift/history become `null` and
  `sources.registry.drift_table = "absent"`.
- Join key: 0005 `model_key` when present, otherwise legacy `id` matched
  against `model_key`/`aliases`. With the table at 0 rows today, every item's
  `registry` is `null`.

### 5.5 `FormulaItem`

The formula entries from the checked-in file are returned under `formulas[]`
with the same identity fields plus `kind:"formula"`,
`serving_runtime`, `formula_version`, `route_ref`. They carry **no**
`registry`/`metrics`/`drift` (formulas are not registry models); the table may
merge `items` + `formulas` for display with a Kind filter.

### 5.6 Error envelope

| Situation | HTTP | Body |
|---|---|---|
| Portfolio file missing and no fallback configured | `503` | `{ "error": { "code": "PORTFOLIO_STATUS_NOT_CONFIGURED", "message": "…" } }` |
| Portfolio file present but invalid schema/JSON | `500` | `{ "error": { "code": "PORTFOLIO_STATUS_INVALID", "details": ["…"] } }` |
| Registry DB error (file OK) | `200` | envelope with `sources.registry.status="unavailable"` + notice (roster still renders) |
| Unknown route (not implemented / older backend) | `404` | standard backend 404 — the **client** maps this to the unavailable panel (§6 A) |
| Wrong method | `405` | standard method-not-allowed |

---

## 6. Empty, blocked and resilience states (exact UI behaviour)

| State | Trigger | UI |
|---|---|---|
| **A. API not in this build** | fetch rejects with 404 / network / non-JSON | Render the existing honest unavailable panel: **"Model registry API is not available in this build"**. Leave Overview/Compare fully functional. **No hardcoded roster, no fabricated statuses** (Stage-2 W8 rule carried forward). |
| **B. Not configured** | `503 PORTFOLIO_STATUS_NOT_CONFIGURED` | Dedicated config-error state with the code and a retry; do not invent tracks. |
| **C. Invalid portfolio file** | `500 PORTFOLIO_STATUS_INVALID` | Error state listing validation issues (dev-facing) + retry; no partial/fake grid. |
| **D. Registry unavailable, roster OK** | `200` + `sources.registry.status="unavailable"` | Warning strip "Live model registry unavailable — showing checked-in portfolio status"; registry-dependent columns/versions/drift show `—`; roster and blockers still render. |
| **E. Honest empty ML portfolio (current truth)** | `registry.status="empty"`, all tracks blocked | Summary e.g. **"N tracks · 0 deployed · 0 experimental · 0 degraded · N blocked · 0 rejected"**. Every row shows its real readiness zeros and blocker; drawer opens on the blocker + evidence; metrics/artifact/uncertainty/drift are `—`/`Not evaluated`, never `0`. |
| **F. Filter no match** | filters exclude all rows | In-table empty result "No models match these filters" + **Clear filters** (distinct from E; not an error). |
| **G. Registered but unevaluated** | `registry` present, `metrics=null` | Metrics `—` with "Registered · not evaluated"; no baseline delta. |
| **H. Insufficient uncertainty/drift data** | `status="insufficient_calibration"` / `"insufficient_data"` | Explicit "Not calibrated (<30 points)" / "Not enough logged points (≥30 required)"; never render a zero-width interval or "no drift". |
| **I. Loading / refresh** | request in flight | Skeleton rows / spinner; Refresh re-fetches; no stale fake data on first load. |

General rules from architecture §7.5 apply: `null`/missing metrics render as
`—` / "not evaluated", never `0`; blocked rows carry no metric, artifact or
confidence values; the ungraded formula `conf()` percentage stays visually
and semantically separate from calibrated conformal coverage; all strings use
the existing `useI18n()` + English-fallback pattern.

---

## 7. The no-numeric-prediction rule

1. **This endpoint returns no predictions.** The schema in §5 contains no
   `value`, `prediction`, `forecast`, `lower`/`upper` estimate fields.
   `metrics` are historical evaluation statistics and `uncertainty` here is
   calibration/evaluation metadata — neither is a live estimate.
2. **The Model Intelligence surface renders no estimate number for a
   non-deployed model.** Concretely:
   - `effective_group !== "deployed"` ⇒ no `EstimateResult.value`, no
     prediction interval, no "predicted now" readout anywhere in the table,
     summary strip or drawer. Blocked tracks show the blocker panel and send
     no estimate request.
   - Experimental/canary versions show **validation evidence only**; the
     future schema-driven tester (M2) is a separate, explicitly gated action
     (`allow_experimental`, authorised roles, "Experimental — not for
     operational decisions") and its output is rendered by the shared
     `EstimateResult` card — never copied into table/summary/drawer header
     fields.
   - Research studies such as Cairo (`model_key=null`, no registry row) may
     show their **published evaluation metrics** inside a clearly labelled
     "Research evidence" block that links the report, with the study's
     scope caveat; these are retrospective scores, not predictions at a
     location, and must not be wired to the estimate tester.
3. **Formula rows** are deployed and already estimate in the Overview tab;
   the read-only Model Intelligence drawer does not add a new prediction
   surface for them in M1.
4. Any future endpoint that returns an `EstimateResult` must preserve the
   `estimate-result.js` honesty contract: non-ok ⇒ `value=null`,
   `uncertainty=null`; ok ⇒ finite value and a both-or-neither interval
   containing it; `deployment_status` carried separately from estimate
   `status`.

---

## 8. TypeScript contract (copy into the future `api-client.ts` types)

```ts
export type ModelIntelligenceGroup =
  | 'deployed' | 'experimental' | 'degraded'
  | 'blocked' | 'rejected_retired';

export type PortfolioDomain =
  | 'atmospheric' | 'land_radiation' | 'water' | 'cross';

export type PortfolioStatus =
  | 'planned' | 'blocked_data' | 'in_research'
  | 'candidate_ready' | 'deployed' | 'sunset';

export type AcceptanceDecision =
  | 'accepted' | 'rejected' | 'inconclusive' | 'not_evaluated';

export interface PortfolioReadiness {
  eligible_pairs: number | null;
  eligible_stations: number | null;
  raw_pairs?: number | null;
  labels_present_unaligned?: number | null;
  gate_pairs?: number | null;
  gate_stations?: number | null;
  gate_note?: string | null;
  updated_at?: string | null;
}

export interface EvidenceLink { label: string; path: string; }

export interface ExperimentReportRef {
  experiment_id: string;
  report_path: string;
  decision: AcceptanceDecision | string;
  schema_version?: string | null;
  generated_at?: string | null;
}

export interface PortfolioTrackStatus {
  model_key: string;
  display_name: string;
  aliases?: string[];
  domain: PortfolioDomain;
  target_variable: string;
  target_unit: string | null;
  model_class?: string | null;
  modes: Array<'nowcast' | 'forecast'>;
  incumbent_formula_id?: string | null;
  baseline_ids?: string[];
  portfolio_status: PortfolioStatus;
  blocker_code?: string | null;
  blocker_message?: string | null;
  readiness: PortfolioReadiness;
  data_status?: string | null;
  training_status?: string | null;
  deployment_status?: string | null;
  feasibility_class?: 'A' | 'B' | 'C' | 'D' | null;
  priority?: number | null;
  owner?: string | null;
  evidence_docs?: EvidenceLink[];
  model_card_path?: string | null;
  experiment_reports?: ExperimentReportRef[];
  sort_order?: number;
  visible?: boolean;
}

export interface FormulaStatusEntry {
  model_key: string;
  display_name: string;
  kind: 'formula';
  domain: PortfolioDomain;
  target_variable: string;
  target_unit: string | null;
  modes: Array<'nowcast' | 'forecast'>;
  serving_runtime: 'backend_formula' | 'backend_compose';
  deployment_status: 'deployed';
  formula_version?: string;
  route_ref?: string;
  notes?: string;
}

export interface RegistryMetricBlock {
  n?: number | null;
  mae?: number | null;
  rmse?: number | null;
  bias?: number | null;
  r2?: number | null;
  [key: string]: unknown;
}

export interface RegistryArtifact {
  artifact_sha256: string | null;
  artifact_sha256_short?: string | null;
  bundle_uri?: string | null;
  artifact_format?: string | null;
  artifact_framework?: string | null;
}

export interface RegistryDrift {
  status: 'ok' | 'warn' | 'alert' | 'insufficient_data';
  psi?: number | null;
  cusum_stat?: number | null;
  checked_at?: string | null;
}

export interface RegistryVersion {
  model_id: string;
  version: number;
  status: string;
  champion: boolean;
  metrics: RegistryMetricBlock | null;
  artifact_path?: string | null;
  artifact_sha256?: string | null;
  artifact_format?: string | null;
  bundle_uri?: string | null;
  feature_schema_version?: string | null;
  preprocess_version?: string | null;
  modes?: string[] | null;
  uncertainty_spec?: Record<string, unknown> | null;
  status_reason?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  deployed_at?: string | null;
  status_changed_at?: string | null;
  created_at?: string | null;
}

export interface RegistryState {
  model_key: string;
  champion_version: number | null;
  latest_version: number | null;
  version_count: number;
  deployment_status: string | null;
  metrics: RegistryMetricBlock | null;
  artifact: RegistryArtifact | null;
  uncertainty: Record<string, unknown> | null;
  drift: RegistryDrift | null;
  status_reason: string | null;
  status_changed_at: string | null;
  deployed_at: string | null;
  approved_by: string | null;
  versions: RegistryVersion[];
}

export interface PortfolioItem {
  model_key: string;
  display_name: string;
  aliases: string[];
  domain: PortfolioDomain;
  target_variable: string;
  target_unit: string | null;
  model_class: string | null;
  kind: 'ml_track';
  modes: Array<'nowcast' | 'forecast'>;
  incumbent_formula_id: string | null;
  baseline_ids: string[];
  effective_group: ModelIntelligenceGroup;
  effective_badge_tone: 'emerald' | 'amber' | 'cyan' | 'rose' | 'slate';
  raw_registry_status: string | null;
  status_derivation: string[];
  portfolio: PortfolioTrackStatus;
  readiness: PortfolioReadiness;
  registry: RegistryState | null;
  latest_experiment: ExperimentReportRef | null;
  links: {
    model_card: string | null;
    evidence: EvidenceLink[];
    experiment_report: string | null;
  };
}

export interface PortfolioResponse {
  api: 'model-intelligence';
  contract_version: '1.0';
  generated_at: string;
  filters: {
    domain: PortfolioDomain | null;
    status_group: ModelIntelligenceGroup | null;
    q: string | null;
    include_formulas: boolean;
  };
  sources: {
    registry: {
      status: 'ok' | 'empty' | 'unavailable';
      schema_level: '0001' | '0005' | 'unknown';
      row_count: number;
      champion_count: number;
      drift_table: 'present' | 'absent' | 'unknown';
      error_code: string | null;
      error_message: string | null;
    };
    portfolio_status: {
      status: 'ok' | 'not_configured' | 'invalid';
      path: string;
      schema_version: string;
      file_sha256: string | null;
      generated_date: string | null;
    };
  };
  summary: {
    tracks_total: number;
    by_group: Record<ModelIntelligenceGroup, number>;
    formulas_total: number;
    registry_versions_total: number;
    champions_total: number;
    drift_alert_total: number;
    tracks_at_data_gate: number;
  };
  items: PortfolioItem[];
  formulas: FormulaStatusEntry[];
  notices: Array<{ code: string; severity: 'info' | 'warning' | 'error'; message: string }>;
}

export interface PortfolioQuery {
  domain?: PortfolioDomain;
  status_group?: ModelIntelligenceGroup;
  q?: string;
  include_formulas?: boolean;
}
```

Future `api-client.ts` method (class style per architecture §7.7; **not added by W8**):

```ts
getModelIntelligencePortfolio(params?: PortfolioQuery): Promise<PortfolioResponse>;
// GET /api/model-intelligence/portfolio
```

---

## 9. Versioning and compatibility

- `contract_version` follows `MAJOR.MINOR`; additive optional fields and new
  enum values are MINOR. Clients ignore unknown fields and must tolerate new
  group/status strings by falling back to `blocked` styling + raw text rather
  than crashing.
- The checked-in file carries its own `schema_version`; the API validates it
  and reports `invalid` rather than serving a partially-parsed roster.
- Registry reads are defensive across the 0001→0005 additive migration.
- This contract does not freeze the future per-key events/predictions/drift
  history/estimate/rollback endpoints; those follow architecture §4 and §7.7
  and the EstimateResult contract in
  `pern-backend/services/estimate-result.js`.

---

## 10. Current truth at contract freeze (2026-12-31)

These are the facts the first integration must render honestly; they are
**not** a fixture to hardcode in the component:

- `public.model_registry` exists with the 14-column 0001 schema; the
  architecture §1.1 / Stage-2 probe verified **0 rows** (the endpoint reports
  the live `row_count` regardless). Migration **0005 is not present** at
  contract freeze; `model_registry_events`, `model_prediction_log`,
  `model_drift_snapshots` do not exist yet.
- `docs/phase11/model_portfolio/model_portfolio.json` contains **13** roster
  entries, every one `DATA_INSUFFICIENT / NOT_STARTED / NOT_STARTED`.
- Architecture §8 lists **18** proposed `vs-*` keys with an admitted cap of
  **≤17** pending the M0/W4–W7 reconciliation; the checked-in portfolio
  status JSON is where that reconciled set is frozen.
- The only deployed virtual-sensor estimators are the five deterministic
  backend formulas (`virtual:vhi`, `virtual:vat`, `virtual:vwbgt`,
  `virtual:vvpd`, `virtual:vah`).
- The sole completed Stage-4 experiment is the **Cairo single-station
  temporal bias study** — research evidence, `model_key = null`, no artifact,
  no registry row, acceptance `not_evaluated` under the unified contract
  (see `experiments/EVALUATION_CONTRACT.md` §15).

Expected first render once the endpoint and file exist: **all ML tracks
blocked, 0 deployed / 0 experimental / 0 degraded / 0 rejected, five formula
rows deployed**, with the Cairo study linked as research evidence on
`vs-pm25-spatial`.

---

## 11. Orchestrator implementation checklist (future stage)

**Backend**

- [ ] Add the checked-in `model-intelligence-portfolio.json` (schema §4) from
      the reconciled W1/§8 roster; validate at load; expose file sha256.
- [ ] Add a read-only aggregation service + `GET /api/model-intelligence/portfolio`
      (parameterised `org_id`, defensive 0001/0005 column reads, missing
      drift/event tables tolerated, registry failure degraded to a notice).
- [ ] Compute `effective_group` exactly per §3.5 and summary counts from the
      unfiltered roster; map legacy registry statuses via architecture §2.3.
- [ ] Never emit prediction fields; never invent metrics/checksums/versions.
- [ ] Backend test with a fake pool + fixture file: empty registry → all
      blocked; one deployed champion + drift alert → degraded; experimental
      version → experimental; registry query failure → 200 + unavailable
      source; invalid file → 500; missing file → 503; filters; no prediction
      keys in JSON.

**Frontend**

- [ ] Add the third tab and master–detail components (architecture §7.1/§7.3),
      consuming only `getModelIntelligencePortfolio`.
- [ ] Summary strip + filters + table + drawer sections per §3; null → `—`.
- [ ] States A–I (§6), including the 404 "not available in this build" panel
      that leaves formula tabs working.
- [ ] No estimate number for non-deployed models (§7); research metrics
      labelled and linked, never presented as live predictions.
- [ ] `useI18n()` + English fallback; keyboard/focus/aria for the drawer;
      horizontal scroll for the table.
- [ ] Component test: blocked rows from fixture, zero deployed, blocker
      drawer, 404 unavailable state, and assertion that no prediction value
      is rendered for blocked/experimental rows; `tsc --noEmit` + build clean.
