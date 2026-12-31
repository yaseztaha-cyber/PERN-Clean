# Registry Reconciliation — Stage 4 W1 (Unified Model Registry)

Date: 2026-12-31
Owner: W1 Registry worker
Scope: `pern-backend/services/model-registry-service.js`, the `model_registry`
writers in `pern-backend/services/research-engine.js`, the `model_registry` DDL,
and the lifecycle migration. This document reconciles the **two incompatible
status machines** that write `model_registry`, fixes the authoritative
lifecycle, identity, promotion, rollback and checksum rules, and records what
W1 actually changed in code.

Governing design: `docs/phase11/architecture/MULTI_MODEL_SERVING_ARCHITECTURE.md`
(§1 current-state audit, §2.2 identity, §2.3 state machine, §2.4 schema
evolution, §5 versioning/rollback). The architecture's planned migration was
named `0005_model_serving_registry.sql`; the Stage-4 execution ledger
(`docs/phase11/PHASE_11_STAGE_4_EXECUTION.md:20`) assigns the narrow lifecycle
slice to **`database/migrations/0005_registry_lifecycle.sql`**, which is the
file delivered here. The broader portfolio/events/prediction-log/drift schema
remains a future migration.

---

## 1. Inventory — every writer, enum and promotion rule found

All line numbers below are from the tree at W1 start (research-engine, routes,
baseline and connection were **not** rewritten by W1). The registry-service
line numbers in §1.2 are the **pre-W1 91-line file**; post-W1 symbols are
listed in §7.

### 1.1 Writer A — `services/research-engine.js` (LIVE, routed)

| Fact | Location |
|---|---|
| `registerModel(orgId, model)` | `services/research-engine.js:664-700` |
| New row object with `status: 'candidate'`, `champion: false` | `:671-682` (status `:676`, champion `:677`) |
| In-memory return `{ id, status: 'candidate' }` | `:686` |
| INSERT into `model_registry` (status column + literal) | `:689-697` (column list `:690-692`, `'candidate'` param `:696`) |
| DB return `{ id, status: 'candidate' }` | `:699` |
| `promoteModel(orgId, modelId, approvedBy, evidence)` | `:702-903` |
| In-memory candidate-only gate (`status !== 'candidate'`) | `:709-711` |
| In-memory evidence checks (5 checks) | `:714-783` |
| — has metrics (non-empty keys) | `:717-722` |
| — target-aware MAE threshold (`0.5*target_std`, else pm/temp/gas/generic defaults, strict `<`) | `:724-753` |
| — benchmarked against baselines | `:755-761` |
| — reproducibility (`REPRODUCED_EXACTLY` / `..._WITHIN_TOLERANCE`) | `:763-769` |
| — training dataset hash present | `:771-776` |
| — aggregate pass + failure return | `:778-783` |
| In-memory demote current champion → `status='retired'`, `champion=false` | `:785-792` (literal `:789`) |
| In-memory promote → `champion=true`, `status='champion'` | `:794-801` (literal `:796`, return `:801`) |
| DB load of model | `:805-808` |
| DB candidate-only gate | `:812-814` |
| DB evidence checks (same five) | `:816-885` |
| DB demote SQL: `champion=false, status='retired'` scoped by **`target_variable` + `champion=true`** | `:887-892` (SQL `:889-890`) |
| DB promote SQL: `champion=true, status='champion'`, approver/timestamp | `:894-900` (literal `:896-897`) |
| DB return `{ status: 'champion', promoted: true, ... }` | `:902` |
| `listModels` status filter passthrough (no normalization) | `:905-926` (filter `:906`, memory `:911`, SQL `:921`) |
| `registerArtifact` updates only `artifact_path` (never status) | `:1682-1708` (UPDATE `:1701-1704`) |
| `verifyArtifact` sha256 helper (exists, **not called by promotion**) | `:1710-1720` |
| Exports `registerModel, promoteModel, listModels` | `:1746-1748` |
| In-memory fallback switch | `useMemory()` `:73-75`; store `researchMemory.models` `:65` |

**Routes that make Writer A live** (`routes/research.js`):

- `POST /api/research/models/register` — researcher/supervisor/admin — `routes/research.js:195-203`.
- `GET  /api/research/models` — any authenticated user — `:206-214`.
- `POST /api/research/models/:id/promote` — supervisor/admin — `:217-225`.

**Writer A status enum (as written):** `candidate` (register), `champion`
(promote), `retired` (demote). Promotion is a single jump
`candidate → champion` after the five evidence checks; there is no
`experimental / validated_pending_deployment / canary / deployed / degraded`
stage in this writer.

### 1.2 Writer B — `services/model-registry-service.js` (UNWIRED at W1 start)

Pre-W1 file was 91 lines. It was imported **only** by
`__tests__/p11-w4-registry-estimate.test.js:1` (repo-wide grep); no route,
server or other service constructed it.

| Fact | Pre-W1 location |
|---|---|
| `DEPLOYMENT_STATUSES` = research, experimental, validated_pending_deployment, deployed, degraded, rejected, unknown | `:3-6` |
| `VALID_TRANSITIONS` (7-state table) | `:8-16` |
| `canTransition(from,to)` exact table lookup | `:18-21` |
| `evaluatePromotionCriteria(record)` 7 structural checks | `:23-42` |
| `listModels` (status filter verbatim) | `:47-56` |
| `getModel` | `:58-63` |
| `transitionStatus` (validates token, edge, UPDATE) | `:65-76` |
| `promoteToDeployed` (criteria then `status='deployed', champion=true`) | `:78-88` |
| Exports | `:91` |

The seven structural criteria (`:25-40`): `target_variable` present; integer
`version > 0`; `artifact_path`; `training_dataset_hash`; `metrics` object;
`status === 'validated_pending_deployment'`; `champion !== true`.

### 1.3 Schema — `model_registry` (no enum constraint, no stable key)

`database/migrations/0001_baseline.sql:1178-1193` (14 columns):

```
id VARCHAR(100) PK, org_id VARCHAR(100) DEFAULT 'default' NOT NULL,
model_type VARCHAR(50) NOT NULL, target_variable VARCHAR(100) NOT NULL,
version INTEGER NOT NULL DEFAULT 1, artifact_path VARCHAR(500),
training_dataset_hash VARCHAR(128), metrics JSONB DEFAULT '{}',
status VARCHAR(30) DEFAULT 'candidate', champion BOOLEAN DEFAULT false,
approved_by VARCHAR(100), approved_at TIMESTAMP,
created_at TIMESTAMP DEFAULT now(), updated_at TIMESTAMP DEFAULT now()
```

- `status` default is **`'candidate'`** (`0001:1187`) but there is **no CHECK
  constraint** — the enum lives only in code (architecture §1.1, `:118-119`).
- Primary key `model_registry_pkey` on `id` — `0001:2526-2527`.
- Only secondary index `idx_model_registry_target (target_variable, status)` —
  `0001:3082`.
- `virtual_sensor_research.model_id` FK → `model_registry.id` — `0001:3492`.
- The same 14-column DDL is duplicated as `CREATE TABLE IF NOT EXISTS` in
  `models/connection.js:1130-1145` (status default `:1139`, version `:1135`),
  with the matching index at `:1180` and research FK at `:1169`.
- Grep confirms **no** `model_key`, **no** `model_registry_events`,
  `model_portfolio`, status CHECK, or `UNIQUE(model_key, version)` anywhere in
  `database/migrations/` before W1.
- `0004_station_registry.sql` is unrelated (station identity); W1 follows its
  additive/`IF NOT EXISTS`/documented-gap conventions.

### 1.4 Adjacent enums (not `model_registry` writers, but part of the picture)

- `services/estimate-result.js:29-32` duplicates the same seven deployment
  statuses for the `EstimateResult.deployment_status` contract. It is a
  read/contract enum, not a writer; W1 intentionally does not modify it (the
  registry service remains the single write-side source; contract alignment is
  a later stage).
- `pern-ai/app/model_lab.py` is the **file-based research registry**, not a
  `model_registry` writer. Its machine is
  `MODEL_STATUSES = ("experimental","validated","production","rejected")`
  (`model_lab.py:678`), `MIN_VALIDATION_ROWS = 30` (`:685`), transition table
  `experimental→{validated,rejected}`, `validated→{production,rejected}`,
  `production→{rejected}`, `rejected→{experimental}` (`:1124-1126`), with
  `validated/production` requiring `n_test ≥ 30` (`:1049-1053`) and
  `production` requiring `approved_by` + `deployment_decision`
  (`:1063-1067`). Architecture §2.3 maps these onto the DB lifecycle for the
  future bundle sync.

---

## 2. Conflict table

| # | Axis | Writer A — research-engine | Writer B — registry-service | Schema / data effect | W1 resolution |
|---|---|---|---|---|---|
| C1 | **Status vocabulary** | `candidate`, `champion`, `retired` | `research`, `experimental`, `validated_pending_deployment`, `deployed`, `degraded`, `rejected`, `unknown` (pre-W1; no `retired`/`canary`) | DB default `'candidate'` (`0001:1187`) is a token B does not know; no CHECK prevents a third vocabulary | One canonical 8-state machine + `unknown` fallback; legacy normalizer (§3); union CHECK in `0005` |
| C2 | **"Champion" representation** | `status='champion'` **and** `champion=true` (`:796`,`:896`) | `status='deployed'` **and** `champion=true` (`:84`) | Same boolean pointer, two different status literals | `champion → deployed`; `champion` boolean stays the pointer (§5) |
| C3 | **Promotion path** | One jump `candidate → champion` after evidence checks | Staged `…_validated_pending_deployment → deployed`; W1 adds `canary` | A research champion skips validation/canary states entirely | Authoritative staged chain (§3); research-engine **not rewritten** in W1, adapter provided (§8) |
| C4 | **Promotion evidence** | 5 scientific checks: non-empty metrics, target-aware MAE, benchmark, reproduction, dataset hash (`:714-878`) | 7 structural checks: target, int version, artifact path, dataset hash, metrics object, validated status, not champion (`:25-40`) | Neither side enforces the other's gates; e.g. B accepts empty `metrics {}` (object check only), A does not require `artifact_path` | Keep B's function byte-compatible (W4 test locks messages); publish the **union checklist** (§6); unified enforcement deferred until A is wired to the service |
| C5 | **Champion demotion scope** | Demotes **every** champion with the same `target_variable` (`:888-892`) | `promoteToDeployed` sets the new row champion but **never demotes** the prior champion (old `:83-87`) | Multiple champions per target/key possible; future partial unique index would surface this | `0005` adds partial unique `(model_key) WHERE champion=true`; rollback/promotion pointer discipline in service; A's target-scoped SQL left untouched until its reconciliation (§8) |
| C6 | **Identity / version** | Every register mints a random `id` and defaults `version=1` (`:665`,`:673`,`:694`) | Criteria require a positive int version but no allocation; no key concept | Cannot group versions of one model; no `UNIQUE(model_key,version)`; two models per target collide conceptually | Add `model_key`, backfill from `id`, unique `(model_key,version)`, per-key `MAX(version)+1` (`allocateVersion`, `computeNextVersion`) |
| C7 | **Retired / rollback** | Writes `retired` on demotion; no re-activation path | Pre-W1 enum has no `retired` and no rollback | A retired research row is unreadable by B's transition table; no rollback pointer operation | `retired` is canonical and terminal for the **generic** guard; audited rollback operation re-activates prior versions (§7) |
| C8 | **Wiring** | Live routes (`routes/research.js:195,206,217`) | Unwired; test-only importer | Two real paths to the same table, only one reachable in the app | W1 keeps B unwired; **no `server.js`/route changes**; adapter documented for a later stage |
| C9 | **Enum duplication** | — | Same seven copied in `estimate-result.js:29-32` | Contract enum can drift from registry enum | Registry service is the write-side single source; `estimate-result` copy left untouched in W1 (contract file owned by W4/W8) and noted for later alignment |
| C10 | **Artifact integrity** | Stores `artifact_path` only (`:1701-1704`); `verifyArtifact` exists (`:1710`) but promotion never calls it | Requires `artifact_path`; no checksum field/check | `training_dataset_hash` proves data, not the artifact; no artifact hash column | Checksum rule fixed (§9); hash columns deferred to full serving migration; rollback gate activates when hashes exist |

---

## 3. ONE authoritative lifecycle (legacy → new)

### 3.1 Canonical states

The authoritative chain for a registry **version row** is:

```
research → experimental → validated_pending_deployment → canary
        → deployed ↔ degraded → retired / rejected
```

| State | Meaning (architecture §2.3 `:444-453`) | Serves traffic? |
|---|---|---|
| `research` | Lab/portfolio work; no complete reviewed bundle | No |
| `experimental` | Bundle exists / smoke-checked; not validated for promotion | Explicit opt-in only |
| `validated_pending_deployment` | Gates + model card + checksums complete; human approval pending | No |
| `canary` | Approved; shadow or small-slice traffic (until splitting exists: explicit-version/internal only) | Canary slice only |
| `deployed` | Champion version for its `model_key` | Yes (default) |
| `degraded` | Was deployed; drift/health regression | Last-good-with-warning or baseline, never a silent bad number |
| `retired` | Superseded or rolled back; immutable, retained for audit | No (except audited rollback re-activation) |
| `rejected` | Failed holdout/review/integrity | No |
| `unknown` | Read-side fallback for unrecognized DB values; **never written by new code** | No |

### 3.2 Canonical transition table (generic status guard)

Implemented in `VALID_TRANSITIONS` (`services/model-registry-service.js:87`):

```
research:                     [experimental, rejected]
experimental:                 [validated_pending_deployment, rejected, research]
validated_pending_deployment: [canary, deployed, rejected]
canary:                       [deployed, rejected, retired]
deployed:                     [degraded, retired]
degraded:                     [deployed, retired, rejected]
retired:                      [deployed]   # raw edge; rollback-only at the guard
rejected:                     [research]
unknown:                      [research, experimental]   # read-side recovery
```

Two deliberate notes versus architecture §2.3 (`:458-467`):

1. **`validated_pending_deployment → deployed` is retained** even though the
   happy path draws `… → canary → deployed`. The architecture table itself
   lists both `canary` and `deployed` as targets, and the W4 test
   (`__tests__/p11-w4-registry-estimate.test.js:8`) asserts the direct edge.
   Canary is therefore the recommended path, not a mandatory gate in W1.
2. **`retired → deployed` is a rollback-only edge at the operational guard.**
   The raw `VALID_TRANSITIONS` table keeps architecture's
   `retired: [deployed]` entry (so `canTransition` and the architecture
   contract agree), but `evaluateTransition` denies that edge unless called
   with `{ allowRollbackReactivation: true }`, returning
   `ROLLBACK_REACTIVATION_REQUIRED`. The real re-activation is performed by the
   audited rollback operation (`planRollback` / `rollbackChampion`, §7.2),
   which adds same-key identity, rollbackable-state and checksum checks, an
   atomic pointer swap and shared audit events. A plain `transitionStatus`
   PATCH therefore cannot silently re-activate a retired version. This
   reconciles the Stage-4 task chain (which ends at `retired/rejected` for
   ordinary moves) with the architecture's explicit rollback edge.

### 3.3 Legacy → canonical mapping

Implemented in `LEGACY_STATUS_MAP` / `normalizeStatus`
(`model-registry-service.js:55`, `:152`):

| Legacy / external value | Source | Canonical mapping |
|---|---|---|
| `candidate` (no context) | research-engine register | `experimental` (headline key-decision, architecture `:87`) |
| `candidate` + context with **no artifact evidence** | research-engine row | `research` (architecture `:480`: experimental only if a verified artifact exists) |
| `candidate` + `artifact_path`/hash or `hasArtifact/hasVerifiedArtifact=true` | row / caller | `experimental` |
| `champion` | research-engine promote | `deployed` (with `champion=true`) |
| `retired` | research-engine demote | `retired` (unchanged) |
| `validated` | model_lab | `validated_pending_deployment` |
| `production` | model_lab | `deployed` only after DB approval/promotion — lab status alone never serves |
| W4 `deployed/degraded/rejected/research/experimental/validated_pending_deployment` | registry-service | unchanged |
| `unknown` / unrecognized | read fallback | `unknown` (never written) |
| `created` | **experiment** status (`research-engine.js:940`), not a model status | intentionally **not aliased** → `unknown` if it ever reaches the model normalizer |

The candidate context rule (`resolveCandidateStatus`, `:135`): explicit
`hasVerifiedArtifact` / `hasArtifact` booleans win; otherwise an
`artifact_path` / `artifact_sha256` / `bundle_uri` /
`bundle_manifest_sha256` pointer confirms an artifact; a context object with
no artifact evidence (e.g. `{}`) resolves to `research`; **no context at all**
applies the static headline default `experimental`.

---

## 4. Identity model — `model_key` + `version`

Per architecture §2.2 (`:391-416`) and §5.1 (`:1284-1296`):

1. **`id`** (`VARCHAR(100)` PK) remains the immutable row id and the
   `virtual_sensor_research.model_id` FK target (`0001:3492`).
2. **`model_key`** is the stable identity of one independent model, e.g.
   `vs-pm25-spatial`, `vs-no2-biascorr`. One key has many versions. The
   registry treats the key as an opaque stable string; the `vs-*` roster is
   owned by the portfolio deliverable.
3. **`version`** is an integer allocated **per `model_key`** as
   `COALESCE(MAX(version),0)+1`, starting at 1, and is immutable after
   registration. The existing `model_registry.version` column is reused.
4. **Uniqueness:** `UNIQUE (model_key, version)`
   (`uq_model_registry_key_version`).
5. **Champion pointer:** `model_registry.champion` is the pointer; at most one
   champion per key via partial unique index
   `uq_model_registry_one_champion ON (model_key) WHERE champion = true`.
6. **Independence:** two pollutants/tracks never share a key or a version
   sequence. Rolling back `vs-pm25-spatial` never touches `vs-no2-biascorr`.
7. **Backfill:** pre-existing rows get `model_key = id` (each old random-id row
   becomes its own single-version key), preserving every row.

---

## 5. Champion pointer semantics

- The serving champion is the row with `champion = true` for a `model_key`
  (architecture §5.1 `:1294-1296`).
- Promotion and rollback move the pointer; the artifact directory
  `<model_id>/<version>/` is write-once and is never renamed or rebuilt.
- The legacy research-engine pointer is scoped to `target_variable`
  (`research-engine.js:888-892`). This is **wrong for the multi-model future**
  (two independent models can share a target) and is corrected to
  `model_key` when research-engine is reconciled (architecture `:491-495`).
  W1 does not change that SQL; the new partial unique index is NULL-tolerant
  for unreconciled legacy INSERTs (see §8 of the migration).

---

## 6. Promotion checklist (merged W4 + research evidence + architecture §5.3)

A version may move to `deployed` only when all applicable items hold. Items
marked **[code]** are enforced by W1 service code today; **[schema]** by
`0005`; **[future]** by the full serving migration / later stages.

**Identity & version**

1. Stable `model_key` assigned; `version` allocated per key (`MAX+1`) —
   [code] `allocateVersion` `:528`, `computeNextVersion` `:282`;
   [schema] unique `(model_key,version)`.
2. Row `id`/FK preserved; no version overwrite.

**Artifact integrity**

3. `artifact_path` present (W4 criterion) — [code] `evaluatePromotionCriteria`
   `:228`.
4. Artifact sha256 + bundle `manifest.json` sha256 recorded and
   `SHA256SUMS` re-verified — [rule] §9; columns are [future]
   (`artifact_sha256`, `bundle_manifest_sha256`, `bundle_uri`, architecture
   `:517-519`); rollback already enforces verification when a hash is present.
5. Feature schema + preprocess version present — [future] architecture
   `:520-522`, `:1334-1335`.

**Data & scientific evidence (research-engine's five)**

6. Non-empty `metrics` (research `:717-722`). Note the W4 structural check only
   requires a metrics **object**; the non-empty rule stays in research-engine
   until the gates merge.
7. Target-aware MAE gate: `MAE < 0.5 * training_target_std` when std exists,
   else the pm/temp/gas/generic defaults, strict `<` (research `:724-753`).
8. Benchmarked against named baselines (research `:755-761`).
9. Reproduction status `REPRODUCED_EXACTLY` or
   `REPRODUCED_WITHIN_TOLERANCE` (research `:763-769`).
10. `training_dataset_hash` recorded (research `:771-776`; W4 criterion too).

**Registry governance (W4 seven)**

11. `target_variable` present; integer `version > 0`; `artifact_path`;
    `training_dataset_hash`; metrics object; status
    `validated_pending_deployment`; not already champion — [code]
    `evaluatePromotionCriteria` `:228`, locked by
    `p11-w4-registry-estimate.test.js`.
12. Edge legality: no jump from `research`/`experimental` straight to
    `deployed` — [code] `assertPromotionAllowed` `:254` + transition table.
13. Human approval: `approved_by` / `approved_at` (supervisor/admin route
    today, `routes/research.js:217`); `promoteToDeployed` records approver.

**Rollout & pointer**

14. Canary first when a serving slice exists; until traffic splitting exists,
    `canary` means explicit-version/internal callers only (architecture
    `:1328-1333`).
15. Demote only the prior champion of the **same `model_key`**, then set the
    new champion — never a target-wide demotion.
16. Append an audit event (`from_status,to_status,reason,approved_by,
    request_id`) — payload produced by `planRollback().events`; the
    `model_registry_events` table is [future] (architecture `:581-588`).
17. For challengers of an incumbent formula/grid product: locked-test
    improvement over the baseline under identical splits (architecture
    `:1336-1338`) — [future], data-gated.

---

## 7. What W1 implemented in code

### 7.1 `services/model-registry-service.js` (extended, exports preserved)

The file grew from 91 to 647 lines. Every pre-W1 export and its behavior is
preserved (`DEPLOYMENT_STATUSES` is a superset; `canTransition` and
`evaluatePromotionCriteria` are unchanged in logic; the W4 suite is green).

New/changed symbols (current line numbers):

| Symbol | Line | Role |
|---|---|---|
| `DEPLOYMENT_STATUSES` | `:31` | Original 7 in original order + `canary`,`retired` |
| `LIFECYCLE_STATUSES` | `:38` | The 8 writable canonical states |
| `LEGACY_STATUS_MAP` | `:55` | candidate/champion/retired + model_lab aliases |
| `LEGACY_DB_STATUSES` | `:68` | Tokens the live legacy writer can store |
| `VALID_TRANSITIONS` | `:82` | Architecture edge table (retired→deployed edge present, guard-gated) |
| `RegistryLifecycleError` | `:95` | Error with stable `.code` |
| `canTransition` | `:109` | Original pure edge lookup (unchanged) |
| `resolveCandidateStatus` | `:135` | Artifact-aware candidate mapping |
| `normalizeStatus` | `:152` | Legacy/unknown → canonical normalizer |
| `modelKeyOf` | `:167` | Reads `model_key` (falls back to `modelKey`) |
| `evaluateTransition` | `:179` | Normalize + edge + rollback-only gate; `{allowed,code,...}` |
| `assertTransitionAllowed` | `:214` | Throwing guard (forwards options) |
| `evaluatePromotionCriteria` | `:228` | **Unchanged W4 criteria** |
| `assertPromotionAllowed` | `:254` | Edge + criteria combined promotion guard |
| `computeNextVersion` | `:282` | Pure per-key `max+1` |
| `planRollback` | `:294` | Pure rollback pointer/audit planner |
| `adaptResearchEngineModel` | `:448` | Non-mutating legacy-row adapter |
| `researchEngineAdapter` | `:458` | Future research-engine seam (§8) |
| `ModelRegistryService.listModels` | `:481` | Unchanged (filter stays verbatim) |
| `getModel` | `:495` | Unchanged |
| `listVersions` | `:504` | Key-scoped version list |
| `getChampion` | `:515` | Key-scoped champion lookup |
| `allocateVersion` | `:528` | SQL `MAX(version)+1` scoped by key |
| `transitionStatus` | `:539` | Normalizes stored/target status and writes canonical token |
| `promoteToDeployed` | `:562` | Routes through `assertPromotionAllowed`; same SQL/error prefix |
| `rollbackChampion` | `:577` | Transactional key-scoped pointer rollback |
| `module.exports` | `:623` | All old names + all new names |

`transitionStatus` behavior note: a legacy row's stored status is normalized
**for the edge check**, but the UPDATE always writes the canonical target, so
the first transition converges the row. `listModels` deliberately does **not**
normalize the `status` query filter, because legacy rows may still physically
carry `candidate`/`champion` and normalizing the filter would hide them.

### 7.2 Rollback pointer logic (implemented)

`planRollback({ current, target, reason, requestId, approvedBy,
checksumVerified })` (`:294`) validates and returns:

- ordered `updates`: (1) demote current → `{champion:false,status:'retired'}`,
  (2) promote target → `{champion:true,status:'deployed'}`;
- two `events` with the same `request_id` (the future
  `model_registry_events` rows);
- `modelKey`, versions, and checksum requirement/verification flags.

Validation errors (all `RegistryLifecycleError` with codes):
`ROLLBACK_TARGET_NOT_FOUND`, `ROLLBACK_NO_CURRENT_CHAMPION`,
`MODEL_KEY_REQUIRED`, `MODEL_KEY_MISMATCH`, `ROLLBACK_ALREADY_CHAMPION`,
`ROLLBACK_TARGET_NOT_ROLLBACKABLE` (target must be `retired` or previously
`deployed`), `ROLLBACK_CHECKSUM_NOT_VERIFIED`.

`rollbackChampion(orgId, modelKey, targetVersion, options)` (`:577`) loads the
key's versions, finds the current champion and target, calls `planRollback`,
then executes the two UPDATEs through a transaction when `pool.connect()`
exists (real `pg`), or directly against a fake/simple pool. It never moves
artifacts and never touches another `model_key`.

### 7.3 Migration — `database/migrations/0005_registry_lifecycle.sql` (CREATED)

**A real schema gap blocks the identity part of the lifecycle**, so the
migration was created (the task's conditional is met): the table has no
`model_key`, no `UNIQUE(model_key,version)`, no champion-per-key index, and no
status CHECK. Contents, all additive/idempotent:

1. `ALTER TABLE … ADD COLUMN IF NOT EXISTS model_key VARCHAR(100)`;
2. `UPDATE … SET model_key = id WHERE model_key IS NULL` (row-preserving
   backfill; only NULLs touched);
3. `CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_key_version
   (model_key, version)`;
4. `CREATE INDEX IF NOT EXISTS idx_model_registry_key_status
   (model_key, status, champion)`;
5. `CREATE UNIQUE INDEX IF NOT EXISTS uq_model_registry_one_champion
   (model_key) WHERE champion = true`;
6. guarded `DO $$ … ADD CONSTRAINT chk_model_registry_status_lifecycle
   CHECK (status IN (<canonical 8 + unknown + candidate + champion>)) NOT VALID`.

Safety properties: no `DROP`/`DELETE`/`TRUNCATE`; the CHECK is a
**transition-period union** (it still permits the live legacy writer's
`candidate`/`champion`) and is `NOT VALID` so pre-existing unexpected values
are preserved while new/updated rows are guarded; new research-engine INSERTs
leave `model_key` NULL and PostgreSQL treats NULL keys as distinct in the
unique indexes, so the unreconciled writer keeps working. The migration was
**not applied by W1** (no DB/server actions per instructions);
`scripts/migrate.js` applies ordered files and records a sha256 checksum.

The migration deliberately does **not** create `model_portfolio`,
`model_registry_events`, `model_prediction_log`, `model_drift_snapshots`, nor
add artifact-checksum/feature-schema/serving columns (architecture §2.4a–c).
Those do not block the status/identity lifecycle and belong to the full
serving-registry migration.

### 7.4 Tests

- `__tests__/p11-s4-w1-registry.test.js` — 15 tests: the pure
  normalization/guard/criteria/planner/adapter contract (the first 11 tests
  were authored concurrently by another W1 process during the session; W1
  aligned the service to its assertions, notably `created → unknown` and the
  rollback-only `retired` edge) plus a W1-appended stateful fake-pool block
  covering rollback pointer swap, no-write-on-failure, independent version
  allocation and the migration.
- `__tests__/p11-s4-w1-registry-pool.test.js` — W1's fuller stateful fake-pool
  companion (21 tests): legacy normalization edge cases, illegal transitions,
  `transitionStatus` canonical writes, `promoteToDeployed` gate, rollback
  planner + transactional `rollbackChampion` pointer flips with sibling-key
  isolation and no-write-on-failure, per-key `allocateVersion` independence,
  key-scoped list/champion reads, and migration content/additivity assertions.

---

## 8. Future research-engine adapter (documented, NOT wired by W1)

No line of `research-engine.js`, `server.js`, or `routes/research.js` was
changed. When the research writer is reconciled, the intended minimal diff is:

```js
// services/research-engine.js (future stage)
const { researchEngineAdapter: reg } = require('./model-registry-service');

// registerModel (:676,:696):  status: 'candidate'
//   -> status: reg.registerStatus(modelData)          // research|experimental

// promoteModel gates (:709,:812): model.status !== 'candidate'
//   -> if (!reg.isCandidateLike(model)) return { error: '... must be candidate' };

// demote (:789,:889): status = 'retired'              // reg.demotedStatus
// promote (:796,:896): status = 'champion'            // reg.promotedStatus ('deployed')

// demote SQL (:888-892): scope by model_key, not target_variable:
//   UPDATE model_registry SET champion=false, status='retired'
//    WHERE org_id=$1 AND model_key=$2 AND champion=true;

// version (:673,:694): allocate via the registry service per model_key instead
// of defaulting every row to 1.
```

`adaptResearchEngineModel(row)` provides a non-mutating read mapping
(`status` canonical, `legacy_status` retained, `model_key` defaulted from `id`)
for list/detail responses during the transition.

---

## 9. Checksum rule

- **Reuse, don't reinvent:** the managed-artifact convention is
  `storage/models/MANIFEST.sha256` in sha256sum format (verified present; e.g.
  entries for `air_artifact.joblib`). Architecture §1.1 (`:188-193`) notes no
  code currently verifies that manifest.
- **Two hashes, two purposes:**
  - `training_dataset_hash` (existing column, `0001:1185`) fingerprints
    **training data**; it is a promotion criterion but says nothing about the
    artifact bytes.
  - `artifact_sha256` hashes the **loadable artifact file**;
    `bundle_manifest_sha256` hashes the bundle `manifest.json`; per-bundle
    `SHA256SUMS` lists every bundle file (architecture §3.4 `:839-885`).
- **Verify points:** (1) before promotion to `validated_pending_deployment` /
  `canary` / `deployed`; (2) **again before rollback moves the champion
  pointer** (architecture §5.2 step 2, `:1306`). `planRollback` enforces this
  when a recorded hash exists (`ROLLBACK_CHECKSUM_NOT_VERIFIED`).
- **Algorithm/format:** sha256 hex (64 chars), compared constant-time where
  practical; the existing `research-engine.verifyArtifact`
  (`:1710-1720`) already implements file sha256 comparison and should be reused
  by the future bundle loader.
- **Current gap (honest):** no artifact-hash column exists yet and
  `verifyArtifact` is not invoked by `promoteModel`; W1 documents the rule and
  makes rollback hash-aware, while the columns/loader verification ship with
  the full serving migration and bundle loader.

---

## 10. Verification (W1)

Commands run from `pern-backend/` (final run 2026-12-31 01:12):

- `node --check` on `services/model-registry-service.js`,
  `p11-s4-w1-registry.test.js` and `p11-s4-w1-registry-pool.test.js` — all
  exit 0.
- `npx vitest run` on the eight files below — **8 files / 116 tests, all
  passing**:

| File | Tests |
|---|---:|
| `__tests__/p11-s4-w1-registry.test.js` (contract + fake-pool rollback/versions) | 15 |
| `__tests__/p11-s4-w1-registry-pool.test.js` (fuller fake-pool + identity + migration) | 21 |
| `__tests__/p11-w4-registry-estimate.test.js` (pre-existing W4) | 11 |
| `__tests__/research-governance.test.js` | 16 |
| `__tests__/research-benchmarks.test.js` | 9 |
| `__tests__/research-reproduction.test.js` | 7 |
| `__tests__/public-benchmarks.test.js` | 8 |
| `__tests__/auth-adversarial.test.js` (research route auth/mount) | 29 |
| **Total** | **116** |

No commits, pushes, `.env` changes, server restarts, DB migrations applied, or
DB drops were performed. The original workspace was not modified; all W1
changes are inside `D:\YASEZ_HOME\projects\PERN-Clean\`. `research-engine.js`,
`server.js` and `routes/research.js` were not edited by W1 (the pre-existing
`server.js` working-tree modification is from other stage work and was left
untouched).
