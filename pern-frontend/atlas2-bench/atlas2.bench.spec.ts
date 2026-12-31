/**
 * Atlas 2.0 W8 — Playwright performance spec for the FUTURE /atlas2 route.
 *
 * This file lives in pern-frontend/atlas2-bench (NOT src/__tests__), so:
 *   - Vitest never collects it (vitest.config.ts includes src/** only);
 *   - the app `tsc` project never type-checks it (tsconfig*.json include src).
 *
 * The default playwright.config.ts has testDir ./e2e and baseURL 5174, so it
 * does NOT discover this file. Run it with the co-located config:
 *
 *   cd pern-frontend
 *   npx playwright test --config atlas2-bench/playwright.bench.config.ts
 *
 * The zero-config standalone runner (same measurements + cold/warm series +
 * JSON report) is:  node atlas2-bench/run-bench.mjs --targets=atlas,atlas2
 *
 * Graceful SKIP contract:
 *   - frontend down / connection refused  -> all map tests SKIP (server)
 *   - /atlas2 route not mounted yet       -> map tests SKIP (route absent)
 *   - route exists but no MapLibre canvas  -> SKIP (surface absent)
 *   - synthetic harness not present       -> 10k/100k tests SKIP
 *
 * The spec writes the same dated rollup JSON as the CLI via bench-engine.
 */

import { test, expect } from '@playwright/test';
import * as bench from './bench-engine.mjs';
import { POINT_COUNTS } from './fixtures';

const BASE_URL = process.env.BENCH_BASE_URL || process.env.BASE_URL || 'http://localhost:5175';
const API_BASE = process.env.BENCH_API_BASE || 'http://localhost:3101';
const READY_TIMEOUT = Number(process.env.BENCH_READY_TIMEOUT || 30_000);
const TOGGLE_RUNS = Number(process.env.BENCH_TOGGLE_RUNS || 10);
const TARGET = bench.TARGETS.atlas2;

/* eslint-disable @typescript-eslint/no-explicit-any */
let report: any;
let context: any = null;
let page: any = null;
let network: any = null;
let outcome: any = null;
let token: string | null = null;

function mergeSynthetic(prev: any, next: any) {
  if (!prev) return next;
  const measured = next.status === 'MEASURED' || prev.status === 'MEASURED';
  return {
    status: measured ? 'MEASURED' : 'SKIPPED',
    harness: next.harness || prev.harness || null,
    results: [...(prev.results || []), ...(next.results || [])],
  };
}

test.describe.serial('Atlas 2.0 performance benchmark (future #/atlas2)', () => {
  test.beforeAll(async ({ browser }) => {
    report = bench.createRunReport({
      mode: 'playwright',
      baseUrl: BASE_URL,
      apiBase: API_BASE,
      benchOptions: { spec: true, toggleRuns: TOGGLE_RUNS },
      environment: { browserName: 'chromium', browserVersion: browser.version() },
    });

    token = await bench.loginWithApi({
      apiBase: API_BASE,
      email: process.env.E2E_EMAIL,
      password: process.env.E2E_PASSWORD,
    });
    if (!token && process.env.BENCH_DEMO !== '0') {
      const demoPage = await browser.newPage();
      token = await bench.demoLoginAndCapture(demoPage, BASE_URL).catch(() => null);
      await demoPage.close().catch(() => {});
    }
    report.options.authMode = token ? 'token-or-demo' : 'none';

    const built = await bench.createBenchContext(browser, {
      token,
      viewport: { width: 1440, height: 900 },
    });
    context = built.context;
    page = built.page;
    network = bench.attachNetwork(page, BASE_URL);
  });

  test.afterAll(async () => {
    try {
      network?.stop?.();
    } catch {
      /* ignore */
    }
    try {
      await context?.close?.();
    } catch {
      /* ignore */
    }
    if (report) {
      try {
        bench.finalizeReport(report);
        const file = bench.appendDailyReport(report, process.env.BENCH_OUT_FILE || null);
        // eslint-disable-next-line no-console
        console.log(`[atlas2-bench] report=${file} status=${report.status}`);
      } catch (e) {
        // eslint-disable-next-line no-console
        console.error('[atlas2-bench] failed to write report:', e);
      }
    }
  });

  test('Atlas 2 route reaches a map canvas (or SKIPs when absent)', async () => {
    const tr = bench.emptyTargetResult(TARGET);
    report.targets.atlas2 = tr;

    outcome = await bench.navigateAndClassify(page, BASE_URL, TARGET, READY_TIMEOUT);
    tr.probe = {
      outcome: outcome.outcome,
      reason: outcome.reason || null,
      elapsedMs: outcome.elapsedMs,
      navError: outcome.navError || null,
      state: outcome.state
        ? {
            url: outcome.state.url,
            hasLogin: outcome.state.hasLogin,
            hasNotFound: outcome.state.hasNotFound,
            hasMapLibre: outcome.state.hasMapLibre,
            hasHarnessApi: outcome.state.hasHarnessApi,
            firstSeen: outcome.state.firstSeen,
          }
        : null,
    };

    test.skip(
      outcome.outcome === 'unreachable',
      `Frontend not reachable at ${BASE_URL}. Start it with: npm run dev:frontend (port 5175).`,
    );
    test.skip(
      outcome.outcome === 'auth',
      'Atlas 2 requires auth. Set E2E_EMAIL + E2E_PASSWORD (or enable the demo account).',
    );
    test.skip(
      outcome.outcome === 'absent' || outcome.outcome === 'no-map',
      `Atlas 2 not built yet — ${outcome.reason || outcome.outcome}. This is expected pre-W2; benchmark will activate when #/atlas2 lands.`,
    );

    expect(outcome.outcome).toBe('ready');
    await bench.waitMapSettled(page, TARGET);

    const metrics = await bench.collectLoadMetrics(page, TARGET, { kind: 'warm' });
    metrics.network = network.summary();
    tr.load.warm.samples.push(metrics);
    tr.load.warm.summary = bench.summarizeLoadSamples(tr.load.warm.samples);
    if (metrics.gpu && metrics.gpu.renderer) report.environment.gpuRenderer = metrics.gpu.renderer;
    tr.status = 'MEASURED';

    // The headline "time to map canvas" must exist for a real MapLibre surface.
    expect(metrics.timings.timeToMapSurfaceMs).not.toBeNull();
  });

  test('layer toggle updates without a full map rebuild', async () => {
    test.skip(!outcome || outcome.outcome !== 'ready', 'Atlas 2 map surface not present (load test SKIPped).');
    const tr = report.targets.atlas2;

    tr.toggle = await bench.runToggleScenario(page, TARGET, {
      toggleRuns: TOGGLE_RUNS,
      network,
    });
    tr.toggle.networkSummary = network.summary();

    test.skip(tr.toggle.status !== 'MEASURED', tr.toggle.reason || 'toggle control not available.');

    // Hard structural budget (§11): toggling a layer must not recreate the map.
    expect(tr.toggle.structural.mapElementPersistedEveryToggle).toBe(true);
    expect(tr.toggle.structural.timeOriginConstant).toBe(true);
    expect(tr.toggle.structural.noMainFrameNavigation).toBe(true);
  });

  test('renders 10,000 SYNTHETIC points (SKIP until harness exists)', async () => {
    test.skip(!outcome || outcome.outcome !== 'ready', 'Atlas 2 map surface not present (load test SKIPped).');
    const tr = report.targets.atlas2;

    const result = await bench.runSyntheticScenario(page, TARGET, [POINT_COUNTS['10k']]);
    tr.synthetic = mergeSynthetic(tr.synthetic, result);

    test.skip(
      result.status !== 'MEASURED',
      result.reason || 'Synthetic benchmark harness not present on #/atlas2 yet.',
    );
    expect(result.results[0].status).toBe('MEASURED');
  });

  test('renders 100,000 SYNTHETIC points (SKIP until harness exists)', async () => {
    test.skip(!outcome || outcome.outcome !== 'ready', 'Atlas 2 map surface not present (load test SKIPped).');
    const tr = report.targets.atlas2;

    const result = await bench.runSyntheticScenario(page, TARGET, [POINT_COUNTS['100k']]);
    tr.synthetic = mergeSynthetic(tr.synthetic, result);

    test.skip(
      result.status !== 'MEASURED',
      result.reason || 'Synthetic benchmark harness not present on #/atlas2 yet.',
    );
    expect(result.results[0].status).toBe('MEASURED');
  });
});
