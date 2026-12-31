# Atlas 2.0 W8 — Performance Benchmark Kit

Performance measurement + regression tooling for the Leaflet → MapLibre Atlas
migration. **This directory is tooling only:** it does not import or modify
application code, `package.json`, the root Playwright config, or the existing
`e2e/` specs.

- Vitest never collects it (`vitest.config.ts` includes `src/**` only).
- The app `tsc` project never type-checks it (`tsconfig*.json` include `src`).
- The default `playwright.config.ts` (`testDir: ./e2e`, port **5174**) does not
  discover it. A co-located config and a zero-config Node runner are provided.

## Files

| File | Purpose |
|---|---|
| `fixtures.ts` | Deterministic **SYNTHETIC** 10k/100k point generator + GeoJSON converter. Not real observations; never send to the backend. |
| `bench-engine.mjs` | Shared probes, stats (median/p75/p95), network capture, map-ready detection, toggle/no-rebuild checks, synthetic harness client, dated JSON report writer. No `playwright` import of its own. |
| `run-bench.mjs` | **Primary entry point.** Standalone runner using `playwright` from `pern-frontend/node_modules`. Cold/warm load series + toggle + synthetic. Writes the report. |
| `atlas2.bench.spec.ts` | Playwright-test version of the same scenarios; SKIPs gracefully when `#/atlas2` or the harness is absent. |
| `playwright.bench.config.ts` | Config that discovers only `atlas2.bench.spec.ts` and targets `http://localhost:5175`. |

## Prerequisites

- Node (verified `v26.13.0`; any Node ≥ 20.19 that runs Vite 8 / Playwright 1.62).
- `pern-frontend/node_modules` installed (verified `@playwright/test` +
  `playwright` + `playwright-core` **1.62.1**, `maplibre-gl` **5.24.2** present).
- Chromium browser build cached (`%LOCALAPPDATA%\ms-playwright` has
  `chromium-1259` etc.). If a launch fails: `npx playwright install chromium`.
- Services (orchestrator starts these; see `../docs/atlas2/benchmarks/BASELINE.md`):
  frontend `:5175` (required), backend `:3101` (auth + `/api/atlas`),
  pern-ai `:8013` (only for fields/raster scenarios).

## Run

From `D:\YASEZ_HOME\projects\PERN-Clean\pern-frontend`:

```powershell
# Current Leaflet baseline AND future Atlas 2 (the latter SKIPs until built):
node atlas2-bench/run-bench.mjs --targets=atlas,atlas2 --cold-runs=3 --warm-runs=5 --toggle-runs=10

# Future route only (default; graceful SKIP today):
node atlas2-bench/run-bench.mjs

# Real credentials (preferred over demo login):
$env:E2E_EMAIL="you@example.com"; $env:E2E_PASSWORD="..."; node atlas2-bench/run-bench.mjs --targets=atlas,atlas2

# Field throttling + slow-CPU emulation and CI gate:
node atlas2-bench/run-bench.mjs --targets=atlas2 --throttle=slow-4g --cpu-rate=4 --gate

# Playwright-test wrapper instead of the standalone runner:
npx playwright test --config atlas2-bench/playwright.bench.config.ts
```

Useful flags: `--targets=atlas2|atlas|atlas,atlas2`, `--cold-runs`,
`--warm-runs`, `--toggle-runs`, `--synthetic=10k,100k`, `--no-synthetic`,
`--throttle=lan|slow-4g|fast-4g`, `--cpu-rate`, `--viewport=1440x900`,
`--headed`, `--gate`, `--no-demo`, `--base-url`, `--api-base`, `--out`,
`--ready-timeout`. Auth env: `E2E_EMAIL`, `E2E_PASSWORD`, `BENCH_DEMO=0`,
`BENCH_BASE_URL`, `BENCH_API_BASE`, `BENCH_READY_TIMEOUT`.

## Output

```
D:\YASEZ_HOME\projects\PERN-Clean\docs\atlas2\benchmarks\regression-reports\<YYYY-MM-DD>.json
```

The file is a daily rollup `{ schemaVersion, kind, date, runs: [...] }`; each
run carries environment, per-target load/toggle/synthetic measurements,
`budgetEvaluation`, artifacts and errors. Failure/skip screenshots go to
`D:\YASEZ_HOME\projects\PERN-Clean\.playwright-artifacts\atlas2\`.

Exit codes: `0` for a completed run (including `SKIPPED` and, by default,
measured budget misses — results are recorded, not gated); `1` only with
`--gate` when a measured budget **fails**; `2` for usage errors.

## Graceful SKIP states (not failures)

| State | Meaning |
|---|---|
| `SERVER_UNREACHABLE` | Frontend `:5175` not accepting connections. Start `npm run dev:frontend`. |
| `AUTH_REQUIRED` | Route redirected to `#/login` and no API/demo token was obtained. |
| `ROUTE_OR_SURFACE_ABSENT` | `#/atlas2` is not mounted yet (HashRouter catch-all 404) or no MapLibre surface within timeout. Expected until W2 lands. |
| `bench-harness-absent` | `window.__ATLAS2_BENCH__.renderPoints` / `[data-atlas2-bench-harness]` missing, so 10k/100k render is not attempted. The kit never injects 100k nodes into the real Leaflet page. |

## Contract the future Atlas 2 page/harness should expose

To make the route and synthetic scenarios measure real numbers without
changing this kit, W2/W5 should provide:

- Map root: `[data-atlas2-map]` containing the MapLibre canvas
  (`.maplibregl-canvas`), and optionally `window.__atlas2.map` (a MapLibre
  `Map` with `loaded()`).
- Layer controls: `[data-atlas2-layers-button]` and per-layer
  `[data-atlas2-layer-toggle="<layer-id>"]` (the stable sensors layer id is
  `sensors-live`).
- Benchmark harness (dev/bench route only is fine):

```ts
window.__ATLAS2_BENCH__ = {
  version: 1,
  renderPoints(count: number, opts?: { seed?: number }):
    Promise<{ firstFrameMs?: number }> | { firstFrameMs?: number },
  clearPoints?(): void | Promise<void>,
  getStats?(): { rendered?: number; [k: string]: unknown },
};
```

The harness should generate points from `atlas2-bench/fixtures.ts`
(`generatePointFixture(count)` / `toGeoJSON(...)`) so the data is the same
labelled **SYNTHETIC** fixture this kit references.
