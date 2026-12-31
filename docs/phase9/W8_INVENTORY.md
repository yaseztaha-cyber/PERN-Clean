# Phase 9 W8 — Traceable Product Inventory (orchestrator-completed)

Date: 2026-12-28. Method: file/grep inspection of all 61 pages in
`pern-frontend/src/pages/` (API-calling vs context/static), the W8
placeholder-honesty test suite landed by the W8 worker, and live browser
verification. The W8 subagent was cut off by the inference limit after
landing code+tests but before writing this inventory; the orchestrator
completed it from the same evidence (no counts invented — every row below is
grep-verifiable).

## Headline counts (honest)

- Pages inspected: **61**.
- Pages calling API directly (`apiClient`/`fetch`): **42**.
- Pages with no direct API call: **19** — of which:
  - tab-shell wrappers delegating to API pages (DeviceHub, KnowledgeHub,
    MapsWeatherHub, MonitorHub): **4** — not placeholders.
  - context-driven pages (`useData()` live provider state): Sensors,
    DigitalTwin, RealDataValidation, Vulnerable (via VulnerablePanel):
    **4** — data comes from the shared provider, not page-local fetches.
  - auth/static pages (Login, Register, ForgotPassword, ResetPassword,
    VerifyEmail, AuthCallback): **6** — no API page-data expected.
  - content pages (References, Resources, DeviceSetupGuide): **3** —
    curated static content by design; honesty risk is staleness, not fake data.
  - CompareVirtualSensors: **1** — W2-owned; renders estimator comparison
    from provider state (see W2_PROGRESS §3).
  - KnowledgeHub counted above as wrapper; remaining NO-API page:
    ConnectionTest-adjacent shells are API pages (see table).
- Placeholder-pattern grep hits (`TODO|FIXME|coming soon|lorem|dummy|mockData|
  sampleData|hardcoded`, case-insensitive) across all 61 pages: **~0**
  (single hit in AI.tsx is the word "mocked" in a test-double context, not
  rendered fake data).

## Classification of W8-owned pages

| Page | Class | Evidence |
|---|---|---|
| Dashboard, Observatory, Agriculture, History, Settings, Compliance, DigitalTwin, RealDataValidation, Knowledge, Support, ApiConsole, Sensors, Devices*, Firmware, SystemStatus, SecurityAudit | Implemented, constrained | API/context-backed; honest empty/error states (W8 tests lock Support SLA/cert honesty, History failure-vs-empty, DigitalTwin simulation-only labelling, Firmware subtitle) |
| DeviceHub, KnowledgeHub, MapsWeatherHub, MonitorHub | Implemented (shells) | Tab wrappers over API pages; PageIntro framing |
| Vulnerable | Implemented, constrained | Panel over persisted measurements; missing data shown as unknown risk, never safe |
| Auth pages (Login/Register/Forgot/Reset/Verify/AuthCallback) | Implemented | Auth flows via provider/client, not page fetches |
| References, Resources, DeviceSetupGuide | Implemented (static content) | Curated content; no live-data claim |
| Showcase, Research, ResearchWorkbench, BenchmarkResults | Implemented, constrained | API-backed; benchmark display reads real benchmark payload (W3) |

## What W8 landed before cutoff (verified on disk + tests)

- Placeholder-honesty fixes: Support (no fabricated SLAs/certs; honest
  submit-failure toast; disabled plan buttons), History (load-failure ≠
  empty), DigitalTwin (simulation-only, session-local labelling), Firmware
  (no OTA-push promise), Sensors/PageIntro framing.
- `src/__tests__/w8-placeholder-honesty.test.ts` — locks the above + nav
  handoff. Orchestrator updated its nav expectations when mounting
  `/area-intelligence` (38 → 39 items, descriptor now linked).
- `AREA_INTELLIGENCE_HANDOFF` in `src/layouts/nav.ts` implemented exactly as
  specified; orchestrator executed its steps 1–2 this session (route +
  first overview nav item). Step 3 (mobile quick bar) deliberately not
  taken, per W8 recommendation.

## Remaining honest gaps

- Static content pages (References/Resources/DeviceSetupGuide) carry
  staleness risk; no freshness metadata exists. Not placeholders, but not
  "live" either.
- No page-level placeholder remains that renders fabricated measurements;
  the residual risk is provider-state pages (Sensors/DigitalTwin) showing
  simulated/demo values outside Live Mode — labelled as such in UI.
