# Phase 9 — New Feature Decisions

Selection rule: user value × data readiness × scientific validity ×
integration × maintenance cost. P0 completion precedes P2 expansion.

| Candidate | Decision | Rationale |
|---|---|---|
| **Environmental Change Intelligence** | **Selected (P1/P2)** | Backed by real `environmental-analytics` + missing-data + investigation services; directly answers "how has this area changed"; no fabricated data needed. |
| **Environmental Event Timeline** | **Selected (P2, constrained)** | Grounded in real persisted `/api/environmental/events`, anomaly findings, and satellite/NDVI observations where available; must distinguish verifiable events vs candidate anomalies; quarantined FIRMS stay excluded. |
| **Saved Research Workspace** | **Selected (P1)** | DB foundation exists (`saved_investigations`, `environmental_watchlists`, `watchlist_items`, migration 0003 applied); UI was missing — highest value per unit of work. |
| **Historical Area Comparison** | **Deferred** | Needs compatible station/time/unit alignment beyond current clean DB coverage (17 sensor_readings, 1176 external_readings); avoid misleading cross-scale comparisons. Can be revisited via the alignment-gated investigation API. |
| **Environmental Scenario Simulation** | **Not selected** | No validated operational model exists (`model_registry` empty; W1 baselines won); scenario outputs would be unsupported or purely hypothetical. |

## Environmental Area Intelligence contract (W1 + W8 + W6 + W7)
1. Location/AOI selection (`?lat=&lng=&r=` preserved from Explorer; `?area=` deep link).
2. Profile renders ONLY sections with real supporting data, with explicit source class
   (physical measurement / official station / satellite-derived / regional model /
   NWP / virtual estimate / historical / forecast / simulated), observation time vs
   retrieval time, units, geographic scope, and availability/coverage notes.
3. Findings link to underlying evidence; forecast origin is labeled external vs PERN;
   virtual estimates never shown as physical measurements.
4. Save/reopen/delete investigation via `/api/reports/investigations`; add to
   watchlist via `/api/reports/watchlists`; tenant+owner scoped; survives refresh.
