#!/usr/bin/env node
/**
 * Atlas 2.0 W8 — standalone benchmark runner.
 *
 * Why this exists alongside atlas2.bench.spec.ts:
 *   The repo's playwright.config.ts sets testDir ./e2e and baseURL/webServer
 *   port 5174, while the isolated PERN-Clean dev server runs on 5175
 *   (.env VITE_PORT=5175; vite.config.ts). A spec placed in atlas2-bench is
 *   therefore NOT discovered by the default `npm run test:e2e` config. This
 *   runner uses the `playwright` package already present in
 *   pern-frontend/node_modules directly, needs no config edit, and writes the
 *   dated JSON report itself.
 *
 * It targets the FUTURE HashRouter route /index.html#/atlas2 and records a
 * graceful SKIP when that route / MapLibre surface / benchmark harness is
 * absent. Pass --targets=atlas,atlas2 to also measure the current Leaflet
 * Atlas for the pre-MapLibre baseline.
 *
 * Run from pern-frontend:
 *   node atlas2-bench/run-bench.mjs --targets=atlas,atlas2
 *
 * No browser benchmark is executed by the W8 authoring agent; the orchestrator
 * runs this with the frontend (:5175) and backend (:3101) up.
 */

import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  TARGETS,
  THROTTLE_PROFILES,
  DEFAULT_BASE_URL,
  DEFAULT_API_BASE,
  DEFAULT_READY_TIMEOUT,
  createRunReport,
  emptyTargetResult,
  createBenchContext,
  attachNetwork,
  navigateAndClassify,
  waitMapSettled,
  collectLoadMetrics,
  runToggleScenario,
  runSyntheticScenario,
  loginWithApi,
  demoLoginAndCapture,
  finalizeReport,
  appendDailyReport,
  ensureArtifactDir,
  ARTIFACT_DIR,
  summarizeLoadSamples as summarizeLoad,
} from './bench-engine.mjs';

const require = createRequire(import.meta.url);
let playwrightVersion = null;
try {
  playwrightVersion = require('playwright-core/package.json').version;
} catch {
  try {
    playwrightVersion = require('@playwright/test/package.json').version;
  } catch {
    playwrightVersion = null;
  }
}

function parseArgs(argv) {
  const opts = {
    targets: ['atlas2'],
    coldRuns: 3,
    warmRuns: 5,
    toggleRuns: 10,
    syntheticCounts: [10_000, 100_000],
    synthetic: true,
    throttle: 'lan',
    cpuRate: 1,
    viewport: { width: 1440, height: 900 },
    headed: false,
    gate: false,
    demo: process.env.BENCH_DEMO !== '0',
    baseUrl: DEFAULT_BASE_URL,
    apiBase: DEFAULT_API_BASE,
    readyTimeout: DEFAULT_READY_TIMEOUT,
    out: null,
    help: false,
  };
  const takeValue = (arg, next) => {
    const eq = arg.indexOf('=');
    if (eq >= 0) return arg.slice(eq + 1);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => {
      const eq = a.indexOf('=');
      if (eq >= 0) return a.slice(eq + 1);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('--targets')) opts.targets = String(v() || 'atlas2').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a.startsWith('--cold-runs')) opts.coldRuns = Math.max(0, parseInt(v(), 10) || 0);
    else if (a.startsWith('--warm-runs')) opts.warmRuns = Math.max(0, parseInt(v(), 10) || 0);
    else if (a.startsWith('--toggle-runs')) opts.toggleRuns = Math.max(0, parseInt(v(), 10) || 0);
    else if (a.startsWith('--synthetic=')) {
      const raw = v();
      if (raw === '0' || raw === 'false' || raw === 'none') opts.synthetic = false;
      else opts.syntheticCounts = raw.split(',').map(parseCount).filter(Boolean);
    } else if (a === '--no-synthetic') opts.synthetic = false;
    else if (a.startsWith('--throttle')) opts.throttle = String(v() || 'lan');
    else if (a.startsWith('--cpu-rate')) opts.cpuRate = Number(v()) || 1;
    else if (a.startsWith('--viewport')) {
      const m = String(v() || '1440x900').match(/(\d{3,5})\s*[x,]\s*(\d{3,5})/i);
      if (m) opts.viewport = { width: Number(m[1]), height: Number(m[2]) };
    } else if (a === '--headed') opts.headed = true;
    else if (a === '--gate') opts.gate = true;
    else if (a === '--no-demo') opts.demo = false;
    else if (a.startsWith('--base-url')) opts.baseUrl = String(v() || DEFAULT_BASE_URL);
    else if (a.startsWith('--api-base')) opts.apiBase = String(v() || DEFAULT_API_BASE);
    else if (a.startsWith('--ready-timeout')) opts.readyTimeout = Number(v()) || DEFAULT_READY_TIMEOUT;
    else if (a.startsWith('--out')) opts.out = String(v() || null);
  }
  return opts;
}

function parseCount(token) {
  const s = String(token).trim().toLowerCase();
  if (!s) return null;
  if (s === '10k') return 10_000;
  if (s === '100k') return 100_000;
  if (s.endsWith('k')) {
    const n = Number(s.slice(0, -1));
    return Number.isFinite(n) ? Math.round(n * 1000) : null;
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function printHelp() {
  process.stdout.write(`Atlas 2.0 W8 benchmark runner

Usage (from pern-frontend):
  node atlas2-bench/run-bench.mjs [options]

Options:
  --targets=<csv>        atlas2 | atlas | atlas,atlas2   (default: atlas2)
  --cold-runs=<n>        fresh-browser cold loads/target (default 3)
  --warm-runs=<n>        cached-context warm loads/target (default 5)
  --toggle-runs=<n>      layer toggle iterations (default 10)
  --synthetic=<csv>      point counts, e.g. 10k,100k (default 10000,100000)
  --no-synthetic         skip the synthetic render scenario
  --throttle=<profile>   lan | slow-4g | fast-4g (default lan)
  --cpu-rate=<n>         CDP CPU throttling rate, e.g. 4 for a slow laptop (default 1)
  --viewport=<WxH>       default 1440x900
  --headed               show the browser window
  --gate                 exit 1 when a measured budget FAILs (default: record only)
  --no-demo              do not attempt the demo-account UI login
  --base-url=<url>       default ${DEFAULT_BASE_URL} (or BENCH_BASE_URL)
  --api-base=<url>       default ${DEFAULT_API_BASE} (or BENCH_API_BASE)
  --ready-timeout=<ms>   map/route wait (default ${DEFAULT_READY_TIMEOUT})
  --out=<file>           write this exact JSON file instead of the dated rollup
  -h, --help             this help

Auth:
  Set E2E_EMAIL + E2E_PASSWORD for a real /api/auth/login token (preferred).
  Otherwise the runner tries the demo account through the real UI unless
  --no-demo or BENCH_DEMO=0. If neither works, map scenarios SKIP with
  AUTH_REQUIRED; load/login reachability is still recorded.

Output:
  docs/atlas2/benchmarks/regression-reports/<YYYY-MM-DD>.json (daily rollup)
`);
}

async function screenshot(page, report, name) {
  try {
    ensureArtifactDir();
    const file = join(ARTIFACT_DIR, `${report.runId}-${name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    report.artifacts.push(file);
  } catch {
    /* screenshots are best-effort */
  }
}

async function runWarmAndInteractions(browser, target, opts, token, report, tr) {
  const { context, page } = await createBenchContext(browser, {
    token,
    viewport: opts.viewport,
    throttle: opts.throttle,
    cpuRate: opts.cpuRate,
  });

  let ready = false;
  for (let i = 0; i < opts.warmRuns; i++) {
    const net = attachNetwork(page, opts.baseUrl);
    const wallStart = Date.now();
    const outcome = await navigateAndClassify(page, opts.baseUrl, target, opts.readyTimeout);
    if (i === 0) {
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
              hasLeaflet: outcome.state.hasLeaflet,
              hasMapLibre: outcome.state.hasMapLibre,
              hasHarnessApi: outcome.state.hasHarnessApi,
              hasHarnessDom: outcome.state.hasHarnessDom,
              firstSeen: outcome.state.firstSeen,
              bodyHead: outcome.state.bodyHead,
            }
          : null,
      };
    }

    if (outcome.outcome === 'unreachable') {
      tr.status = 'SKIPPED';
      tr.reason = `SERVER_UNREACHABLE — ${outcome.reason}`;
      net.stop();
      break;
    }
    if (outcome.outcome === 'auth') {
      tr.status = 'SKIPPED';
      tr.reason = 'AUTH_REQUIRED — set E2E_EMAIL/E2E_PASSWORD or enable demo login';
      await screenshot(page, report, `${target.key}-auth`);
      net.stop();
      break;
    }
    if (outcome.outcome === 'absent' || outcome.outcome === 'no-map') {
      tr.status = 'SKIPPED';
      tr.reason = outcome.reason || outcome.outcome;
      await screenshot(page, report, `${target.key}-absent`);
      net.stop();
      break;
    }
    if (outcome.outcome !== 'ready') {
      tr.status = 'ERROR';
      tr.reason = `unexpected outcome: ${outcome.outcome}${outcome.reason ? ` — ${outcome.reason}` : ''}`;
      net.stop();
      break;
    }

    await waitMapSettled(page, target);
    const metrics = await collectLoadMetrics(page, target, { kind: 'warm', wallMs: Date.now() - wallStart });
    metrics.network = net.summary();
    tr.load.warm.samples.push(metrics);
    if (!report.environment.gpuRenderer && metrics.gpu && metrics.gpu.renderer) {
      report.environment.gpuRenderer = metrics.gpu.renderer;
    }
    net.stop();
    ready = true;
  }

  if (ready) {
    tr.status = 'MEASURED';
    // The page is already on the settled target route.
    const toggleNet = attachNetwork(page, opts.baseUrl);
    tr.toggle = await runToggleScenario(page, target, {
      toggleRuns: opts.toggleRuns,
      network: toggleNet,
    });
    tr.toggle.networkSummary = toggleNet.summary();
    toggleNet.stop();

    tr.synthetic = opts.synthetic
      ? await runSyntheticScenario(page, target, opts.syntheticCounts)
      : { status: 'SKIPPED', reason: 'disabled via --no-synthetic', results: [] };

    await screenshot(page, report, `${target.key}-final`);
  }

  await context.close().catch(() => {});
  return ready;
}

async function runColdSeries(browser, target, opts, token, tr) {
  for (let i = 0; i < opts.coldRuns; i++) {
    const coldBrowser = await chromium.launch({
      headless: opts.headed ? false : true,
      args: ['--js-flags=--expose-gc'],
    });
    try {
      const { context, page } = await createBenchContext(coldBrowser, {
        token,
        viewport: opts.viewport,
        throttle: opts.throttle,
        cpuRate: opts.cpuRate,
      });
      const net = attachNetwork(page, opts.baseUrl);
      const wallStart = Date.now();
      const outcome = await navigateAndClassify(page, opts.baseUrl, target, opts.readyTimeout);
      if (outcome.outcome === 'ready') {
        await waitMapSettled(page, target);
        const metrics = await collectLoadMetrics(page, target, { kind: 'cold', wallMs: Date.now() - wallStart });
        metrics.network = net.summary();
        tr.load.cold.samples.push(metrics);
      } else {
        tr.load.cold.samples.push({
          target: target.key,
          kind: 'cold',
          measuredAt: new Date().toISOString(),
          status: 'SKIPPED',
          reason: outcome.reason || outcome.outcome,
        });
      }
      net.stop();
      await context.close().catch(() => {});
    } finally {
      await coldBrowser.close().catch(() => {});
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return 0;
  }
  if (!THROTTLE_PROFILES[opts.throttle]) {
    process.stderr.write(`Unknown --throttle profile: ${opts.throttle}. Valid: lan, slow-4g, fast-4g\n`);
    return 2;
  }
  for (const t of opts.targets) {
    if (!TARGETS[t]) {
      process.stderr.write(`Unknown --targets entry: ${t}. Valid: atlas2, atlas\n`);
      return 2;
    }
  }

  const startedAt = new Date().toISOString();
  const report = createRunReport({
    mode: 'cli',
    startedAt,
    baseUrl: opts.baseUrl,
    apiBase: opts.apiBase,
    benchOptions: {
      targets: opts.targets,
      coldRuns: opts.coldRuns,
      warmRuns: opts.warmRuns,
      toggleRuns: opts.toggleRuns,
      synthetic: opts.synthetic,
      syntheticCounts: opts.syntheticCounts,
      throttle: opts.throttle,
      cpuRate: opts.cpuRate,
      viewport: opts.viewport,
      headed: opts.headed,
      gate: opts.gate,
    },
    environment: { playwrightVersion },
  });

  // ---- Auth resolution (API token preferred; real-UI demo fallback) ----
  let token = await loginWithApi({
    apiBase: opts.apiBase,
    email: process.env.E2E_EMAIL,
    password: process.env.E2E_PASSWORD,
  });
  let authMode = token ? 'api-credentials' : 'none';
  if (!token && opts.demo) {
    const demoBrowser = await chromium.launch({ headless: !opts.headed });
    try {
      const demoPage = await demoBrowser.newPage();
      token = await demoLoginAndCapture(demoPage, opts.baseUrl);
      if (token) authMode = 'demo-ui';
      await demoBrowser.close().catch(() => {});
    } catch (e) {
      report.errors.push(`demo-login failed: ${e && e.message ? e.message : String(e)}`);
      await demoBrowser.close().catch(() => {});
    }
  }
  report.options.authMode = authMode;

  // ---- Targets ----
  for (const key of opts.targets) {
    const target = TARGETS[key];
    const tr = emptyTargetResult(target);
    report.targets[key] = tr;
    let browser = null;
    try {
      browser = await chromium.launch({
        headless: !opts.headed,
        args: ['--js-flags=--expose-gc'],
      });
      report.environment.browserVersion = browser.version();

      const ready = await runWarmAndInteractions(browser, target, opts, token, report, tr);
      if (ready && opts.coldRuns > 0) {
        await runColdSeries(browser, target, opts, token, tr);
      }

      tr.load.warm.summary = summarizeLoad(tr.load.warm.samples);
      tr.load.cold.summary = summarizeLoad(tr.load.cold.samples);
    } catch (e) {
      tr.status = 'ERROR';
      tr.reason = e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : String(e);
      report.errors.push(`[${key}] ${tr.reason}`);
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
  }

  finalizeReport(report);
  let file;
  try {
    file = appendDailyReport(report, opts.out);
  } catch (e) {
    process.stderr.write(`Failed to write report: ${e.message}\n`);
    return 1;
  }

  // ---- Console summary ----
  process.stdout.write('\n=== Atlas 2.0 bench summary ===\n');
  process.stdout.write(`status: ${report.status}   report: ${file}\n`);
  for (const t of Object.values(report.targets)) {
    const c = t.load?.cold?.summary;
    const w = t.load?.warm?.summary;
    process.stdout.write(
      `\n[${t.key}] ${t.status}${t.reason ? ` — ${t.reason}` : ''}\n` +
        (c?.timeToMapSurfaceMs ? `  cold surface p75=${c.timeToMapSurfaceMs.p75}ms (n=${c.runs})\n` : '') +
        (w?.timeToMapSurfaceMs ? `  warm surface p75=${w.timeToMapSurfaceMs.p75}ms (n=${w.runs})\n` : '') +
        (t.toggle?.summary ? `  toggle latency p95=${t.toggle.summary.toggleLatencyMs.p95}ms; rebuild-free=${JSON.stringify(t.toggle.structural)}\n` : '') +
        (t.synthetic?.results
          ? t.synthetic.results
              .map((r) => `  synthetic ${r.count}: ${r.status}${r.renderWallMs ? ` ${r.renderWallMs}ms` : ` (${r.reason || ''})`}`)
              .join('\n') + '\n'
          : ''),
    );
  }
  const fails = report.budgetEvaluation.filter((b) => b.status === 'fail');
  if (fails.length) {
    process.stdout.write(`\nBUDGET FAILURES (${fails.length}):\n`);
    for (const f of fails) process.stdout.write(`  - [${f.scope}] ${f.metric}: actual=${JSON.stringify(f.actual)} budget=${f.budget ?? f.budgetMb}\n`);
  }
  process.stdout.write('\n');

  if (opts.gate && report.status === 'FAIL') return 1;
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    process.stderr.write(`Fatal benchmark error: ${e && e.stack ? e.stack : e}\n`);
    process.exit(1);
  });
