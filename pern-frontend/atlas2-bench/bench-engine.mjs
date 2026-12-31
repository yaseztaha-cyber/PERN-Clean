/**
 * Atlas 2.0 W8 — benchmark engine (framework-agnostic Node ESM).
 *
 * Single implementation of:
 *   - deterministic stats (median / p75 / p95),
 *   - in-browser probes (long tasks, rAF FPS, first-seen map markers,
 *     resource / paint / navigation timing, memory),
 *   - Playwright network capture + classification,
 *   - route/map-surface detection with graceful SKIP for the not-yet-built
 *     /atlas2 route and benchmark harness,
 *   - layer-toggle "no full rebuild" checks,
 *   - synthetic 10k/100k render measurement against the FUTURE harness,
 *   - the dated JSON regression report writer.
 *
 * It intentionally does NOT import `playwright` itself: callers
 * (run-bench.mjs via `playwright`, atlas2.bench.spec.ts via @playwright/test)
 * pass browser/context/page objects in. This keeps the module runnable and
 * testable from both entry points.
 *
 * No application source or package.json is imported or modified.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

export const SCHEMA_VERSION = 'atlas2-bench/1.0';

const __dirname = dirname(fileURLToPath(import.meta.url));
// atlas2-bench -> pern-frontend -> PERN-Clean
export const FRONTEND_ROOT = resolve(__dirname, '..');
export const REPO_ROOT = resolve(__dirname, '..', '..');
export const DEFAULT_REPORT_DIR = join(
  REPO_ROOT,
  'docs',
  'atlas2',
  'benchmarks',
  'regression-reports',
);
export const ARTIFACT_DIR = join(REPO_ROOT, '.playwright-artifacts', 'atlas2');

export const DEFAULT_BASE_URL =
  process.env.BENCH_BASE_URL || process.env.BASE_URL || 'http://localhost:5175';
export const DEFAULT_API_BASE = process.env.BENCH_API_BASE || 'http://localhost:3101';
export const DEFAULT_READY_TIMEOUT = Number(process.env.BENCH_READY_TIMEOUT || 30_000);

/**
 * Network emulation profiles. Values are PROPOSED starting points (the
 * dispatch only named "network throttles"); recalibrate via the
 * revise-with-evidence rule in PERFORMANCE_BUDGETS.md. CDP throughput is
 * bytes/second; Mbps * 125_000.
 */
export const THROTTLE_PROFILES = {
  lan: null,
  // Lighthouse "Slow 4G" reference (150 ms RTT-ish, 1.6 Mbps down).
  'slow-4g': { latencyMs: 150, downloadMbps: 1.6, uploadMbps: 0.75 },
  // PROPOSED field profile for a decent mobile connection.
  'fast-4g': { latencyMs: 40, downloadMbps: 10, uploadMbps: 5 },
};

/**
 * Target definitions. `route` always uses the HashRouter entry
 * (/index.html#/...) because the dev server serves the marketing landing at
 * "/" and the React app at /index.html (verified vite.config.ts + App.tsx
 * HashRouter).
 */
export const TARGETS = {
  atlas2: {
    key: 'atlas2',
    label: 'Atlas 2.0 — MapLibre (future route)',
    engine: 'maplibre',
    route: '/index.html#/atlas2',
    surfaceCss: '.maplibregl-map, [data-atlas2-map], .atlas2-map',
    canvasCss: '.maplibregl-canvas, [data-atlas2-map] canvas, .atlas2-map canvas',
    containerCss: '.maplibregl-map, [data-atlas2-map], .atlas2-map',
    layersButtonSelectors: [
      '[data-atlas2-layers-button]',
      'button[aria-label="Layers"]',
      'button:has-text("Layers")',
    ],
    toggleSelectors: [
      '[data-atlas2-layer-toggle]',
      '[data-atlas2-layer-id] [role="switch"]',
      'button[aria-label^="Show "]',
      'button[aria-label^="Hide "]',
    ],
    preferredTogglePattern: /physical sensors|sensors-live/i,
    firstSeenSurface: 'maplibreMap',
    firstSeenCanvas: 'maplibreCanvas',
  },
  atlas: {
    key: 'atlas',
    label: 'Atlas v1 — Leaflet 1.9.4 + react-leaflet 5 (current)',
    engine: 'leaflet',
    route: '/index.html#/atlas',
    surfaceCss: '.leaflet-container',
    // Default MapContainer has no preferCanvas -> SVG renderer + <img> tiles.
    canvasCss: null,
    containerCss: '.leaflet-container',
    layersButtonSelectors: [
      'button[aria-expanded="false"]:has-text("Layers")',
      'button:has-text("Layers")',
    ],
    toggleSelectors: ['button[aria-label^="Show "]', 'button[aria-label^="Hide "]'],
    preferredTogglePattern: /physical sensors/i,
    firstSeenSurface: 'leafletContainer',
    firstSeenCanvas: null,
  },
};

/* ------------------------------------------------------------------ */
/* Stats                                                               */
/* ------------------------------------------------------------------ */

export function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return null;
  // Nearest-rank method (ceil(p*n)), clamped.
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(p * sortedAsc.length) - 1));
  return sortedAsc[idx];
}

export function summarize(samples) {
  const nums = (samples || []).filter((n) => typeof n === 'number' && Number.isFinite(n));
  if (!nums.length) {
    return { n: 0, min: null, median: null, p75: null, p95: null, max: null, mean: null };
  }
  const sorted = nums.slice().sort((a, b) => a - b);
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  return {
    n: nums.length,
    min: round2(sorted[0]),
    median: round2(percentile(sorted, 0.5)),
    p75: round2(percentile(sorted, 0.75)),
    p95: round2(percentile(sorted, 0.95)),
    max: round2(sorted[sorted.length - 1]),
    mean: round2(mean),
  };
}

function round2(n) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : n ?? null;
}

export function bytesToMb(n) {
  return typeof n === 'number' ? Math.round((n / (1024 * 1024)) * 100) / 100 : null;
}

/** Aggregate per-run load samples into median/p75/p95 summaries. */
export function summarizeLoadSamples(samples) {
  const list = samples || [];
  const pick = (fn) => summarize(list.map(fn).filter((v) => v != null));
  return {
    runs: list.length,
    timeToMapSurfaceMs: pick((s) => s.timings?.timeToMapSurfaceMs),
    timeToCanvasMs: pick((s) => s.timings?.timeToCanvasMs),
    timeToFirstTileMs: pick((s) => s.timings?.timeToFirstTileMs),
    firstContentfulPaintMs: pick((s) => s.timings?.firstContentfulPaintMs),
    domContentLoadedMs: pick((s) => s.timings?.domContentLoadedMs),
    loadEventMs: pick((s) => s.timings?.loadEventMs),
    longTaskTotalMs: pick((s) => s.longTasks?.totalMs),
    longTaskMaxMs: pick((s) => s.longTasks?.maxMs),
    longTaskP95Ms: pick((s) => s.longTasks?.p95Ms),
    transferMb: pick((s) => s.resources?.transferMb),
    atlasLayersApiMs: pick((s) => s.resources?.atlasLayersApiMs),
    devicesApiMs: pick((s) => s.resources?.devicesApiMs),
  };
}

/* ------------------------------------------------------------------ */
/* Browser-side probe (serialized into every context)                  */
/* ------------------------------------------------------------------ */

// This function is stringified by Playwright and executed in the browser.
// It must be fully self-contained (no references to Node/module scope).
export function BROWSER_INIT(config) {
  try {
    if (config && config.token) {
      try {
        window.sessionStorage.setItem('pern_auth_token', String(config.token));
      } catch (_) {
        /* sessionStorage unavailable */
      }
    }
  } catch (_) {
    /* ignore */
  }

  if (window.__atlasBench && window.__atlasBench.__installed) return;

  const api = {
    __installed: true,
    installedAt: performance.now(),
    firstSeen: {},
    longTasks: [],
    fps: null,
  };
  Object.defineProperty(window, '__atlasBench', { value: api, configurable: true });

  function markFirst(name) {
    if (!Object.prototype.hasOwnProperty.call(api.firstSeen, name)) {
      api.firstSeen[name] = Math.round(performance.now() * 100) / 100;
    }
  }

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        api.longTasks.push({
          start: Math.round(entry.startTime * 100) / 100,
          duration: Math.round(entry.duration * 100) / 100,
          name: entry.name,
        });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch (_) {
    /* longtask unsupported */
  }

  const SELECTORS = [
    ['login', '#login-email'],
    ['leafletContainer', '.leaflet-container'],
    ['leafletTile', '.leaflet-tile'],
    ['leafletTileLoaded', '.leaflet-tile-loaded'],
    ['maplibreMap', '.maplibregl-map'],
    ['maplibreCanvas', '.maplibregl-canvas'],
    ['atlas2Map', '[data-atlas2-map]'],
    ['atlas2Harness', '[data-atlas2-bench-harness]'],
    ['canvas', 'canvas'],
  ];

  function scan() {
    try {
      for (const [name, sel] of SELECTORS) {
        if (!Object.prototype.hasOwnProperty.call(api.firstSeen, name)) {
          let el = null;
          try {
            el = document.querySelector(sel);
          } catch (_) {
            el = null;
          }
          if (el) markFirst(name);
        }
      }
      if (!Object.prototype.hasOwnProperty.call(api.firstSeen, 'notFound')) {
        const text = document.body && document.body.innerText ? document.body.innerText : '';
        if (/Page not found/i.test(text)) markFirst('notFound');
      }
      if (!Object.prototype.hasOwnProperty.call(api.firstSeen, 'atlasTitle')) {
        const text = document.body && document.body.innerText ? document.body.innerText : '';
        if (/Environmental Atlas/i.test(text)) markFirst('atlasTitle');
      }
    } catch (_) {
      /* scan must never break the app */
    }
  }

  let mo = null;
  try {
    mo = new MutationObserver(scan);
    mo.observe(document.documentElement || document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  } catch (_) {
    mo = null;
  }
  const scanInterval = setInterval(scan, 200);
  setTimeout(() => {
    clearInterval(scanInterval);
    try {
      if (mo) mo.disconnect();
    } catch (_) {
      /* ignore */
    }
  }, 180_000);
  scan();

  api.startFps = function startFps() {
    const frames = [];
    let last = performance.now();
    let raf = 0;
    const loop = (now) => {
      const dt = now - last;
      last = now;
      if (dt > 0 && dt < 5000) frames.push(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    api.fps = { running: true, frames, raf, startedAt: performance.now() };
  };

  api.stopFps = function stopFps() {
    if (!api.fps || !api.fps.running) return null;
    cancelAnimationFrame(api.fps.raf);
    const frames = api.fps.frames.slice();
    const durationMs = Math.max(1, performance.now() - api.fps.startedAt);
    api.fps.running = false;
    const sorted = frames.slice().sort((a, b) => a - b);
    const pct = (q) => {
      if (!sorted.length) return null;
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
      return Math.round(sorted[idx] * 100) / 100;
    };
    const avgFps = frames.length / (durationMs / 1000);
    return {
      frameCount: frames.length,
      durationMs: Math.round(durationMs),
      avgFps: Math.round(avgFps * 10) / 10,
      medianFrameMs: pct(0.5),
      p95FrameMs: pct(0.95),
      maxFrameMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : null,
      // Frames longer than 33.3 ms imply < 30 FPS; longer than 50 ms are severe jank.
      framesBelow30fps: frames.filter((d) => d > 33.3).length,
      framesOver50ms: frames.filter((d) => d > 50).length,
    };
  };

  api.memorySnapshot = function memorySnapshot() {
    const before = performance.memory
      ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
        }
      : null;
    return new Promise((resolve) => {
      try {
        if (window.gc) window.gc();
      } catch (_) {
        /* --expose-gc not set */
      }
      setTimeout(() => {
        const afterGc = performance.memory
          ? {
              usedJSHeapSize: performance.memory.usedJSHeapSize,
              totalJSHeapSize: performance.memory.totalJSHeapSize,
            }
          : null;
        resolve({
          before,
          afterGc,
          domNodes: document.getElementsByTagName('*').length,
          canvasCount: document.querySelectorAll('canvas').length,
        });
      }, 150);
    });
  };

  api.resourceSummary = function resourceSummary() {
    let nav = null;
    try {
      const n = performance.getEntriesByType('navigation')[0];
      if (n) {
        nav = {
          type: n.type,
          domContentLoadedEventEnd: Math.round(n.domContentLoadedEventEnd * 100) / 100,
          loadEventEnd: Math.round(n.loadEventEnd * 100) / 100,
          responseEnd: Math.round(n.responseEnd * 100) / 100,
          transferSize: n.transferSize || 0,
          encodedBodySize: n.encodedBodySize || 0,
          decodedBodySize: n.decodedBodySize || 0,
        };
      }
    } catch (_) {
      /* ignore */
    }
    const paint = {};
    try {
      for (const p of performance.getEntriesByType('paint')) paint[p.name] = Math.round(p.startTime * 100) / 100;
    } catch (_) {
      /* ignore */
    }
    const resources = performance
      .getEntriesByType('resource')
      .map((e) => ({
        name: e.name,
        initiatorType: e.initiatorType,
        duration: Math.round(e.duration * 100) / 100,
        transferSize: e.transferSize || 0,
        encodedBodySize: e.encodedBodySize || 0,
        decodedBodySize: e.decodedBodySize || 0,
      }));
    return { nav, paint, resources, now: Math.round(performance.now() * 100) / 100 };
  };

  api.gpuInfo = function gpuInfo() {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return { webgl: false };
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        webgl: true,
        version: String(gl.getParameter(gl.VERSION) || ''),
        renderer: dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || ''),
        vendor: dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '') : '',
      };
    } catch (e) {
      return { webgl: false, error: String(e && e.message ? e.message : e) };
    }
  };
}

/* ------------------------------------------------------------------ */
/* Context / emulation                                                 */
/* ------------------------------------------------------------------ */

export async function createBenchContext(browser, options = {}) {
  const viewport = options.viewport || { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    // Benchmark determinism: no extensions, no service-worker caching tricks.
    serviceWorkers: 'block',
  });
  await context.addInitScript(BROWSER_INIT, { token: options.token || null });
  const page = await context.newPage();
  if (options.throttle && THROTTLE_PROFILES[options.throttle]) {
    const profile = THROTTLE_PROFILES[options.throttle];
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: profile.latencyMs,
      downloadThroughput: Math.round(profile.downloadMbps * 125_000),
      uploadThroughput: Math.round(profile.uploadMbps * 125_000),
    });
    if (options.cpuRate && options.cpuRate > 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpuRate });
    }
    page.__benchCdp = cdp;
  } else if (options.cpuRate && options.cpuRate > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpuRate });
    page.__benchCdp = cdp;
  }
  return { context, page };
}

/* ------------------------------------------------------------------ */
/* Network capture                                                     */
/* ------------------------------------------------------------------ */

function bucketFor(url, resourceType, baseOrigin) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return 'other';
  }
  const p = u.pathname;
  if (p.includes('/api/atlas/raster/') && p.includes('/tile/')) return 'atlas-raster-tile';
  if (p.includes('/api/atlas/raster/')) return 'atlas-raster-other';
  if (p.includes('/api/atlas/')) return 'atlas-api';
  if (p.includes('/api/')) return 'api-other';
  if (resourceType === 'document') return 'document';
  if (resourceType === 'script') return 'script';
  if (resourceType === 'stylesheet') return 'style';
  if (resourceType === 'font') return 'font';
  if (resourceType === 'image') {
    if (baseOrigin && u.origin !== baseOrigin) return 'external-image';
    return 'image';
  }
  if (resourceType === 'fetch' || resourceType === 'xhr') return 'xhr-fetch';
  if (resourceType === 'websocket') return 'websocket';
  return resourceType || 'other';
}

export function attachNetwork(page, baseUrl) {
  let baseOrigin = null;
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    baseOrigin = null;
  }
  const records = [];
  const pending = new Map();
  let mainFrameNavigations = 0;

  const onRequest = (req) => {
    const rec = {
      url: req.url(),
      method: req.method(),
      resourceType: req.resourceType(),
      bucket: bucketFor(req.url(), req.resourceType(), baseOrigin),
      startedAt: Date.now(),
      status: null,
      failed: null,
      fromCache: null,
    };
    records.push(rec);
    pending.set(req, rec);
    try {
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) mainFrameNavigations += 1;
    } catch {
      /* ignore */
    }
  };
  const onResponse = (res) => {
    const rec = pending.get(res.request());
    if (rec) {
      rec.status = res.status();
      try {
        rec.fromCache = res.fromCache();
      } catch {
        rec.fromCache = null;
      }
      rec.endedAt = Date.now();
    }
  };
  const onFailed = (req) => {
    const rec = pending.get(req);
    if (rec) {
      try {
        rec.failed = req.failure() ? req.failure().errorText : 'failed';
      } catch {
        rec.failed = 'failed';
      }
      rec.endedAt = Date.now();
    }
  };

  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfailed', onFailed);

  return {
    records,
    get mainFrameNavigations() {
      return mainFrameNavigations;
    },
    pendingCount() {
      let n = 0;
      for (const r of records) if (r.status === null && r.failed === null && r.endedAt === undefined) n += 1;
      return n;
    },
    async settle(quietMs = 500, timeoutMs = 4000) {
      const start = Date.now();
      let quietSince = null;
      while (Date.now() - start < timeoutMs) {
        if (this.pendingCount() === 0) {
          if (quietSince === null) quietSince = Date.now();
          if (Date.now() - quietSince >= quietMs) return true;
        } else {
          quietSince = null;
        }
        await page.waitForTimeout(150);
      }
      return false;
    },
    summary() {
      const byBucket = {};
      const byStatusClass = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, failed: 0, pending: 0 };
      const failures = [];
      for (const r of records) {
        byBucket[r.bucket] = (byBucket[r.bucket] || 0) + 1;
        if (r.failed) {
          byStatusClass.failed += 1;
          if (failures.length < 25) failures.push({ url: r.url.slice(0, 220), error: r.failed });
        } else if (r.status === null) {
          byStatusClass.pending += 1;
        } else if (r.status >= 500) byStatusClass['5xx'] += 1;
        else if (r.status >= 400) byStatusClass['4xx'] += 1;
        else if (r.status >= 300) byStatusClass['3xx'] += 1;
        else byStatusClass['2xx'] += 1;
      }
      return {
        totalRequests: records.length,
        byBucket,
        byStatusClass,
        failures,
        atlasApiRequests: records.filter((r) => r.bucket.startsWith('atlas')).length,
        atlasTileRequests: records.filter((r) => r.bucket === 'atlas-raster-tile').length,
        externalTileRequests: records.filter((r) => r.bucket === 'external-image').length,
        documentRequests: records.filter((r) => r.bucket === 'document').length,
        scriptRequests: records.filter((r) => r.bucket === 'script').length,
        mainFrameNavigations,
      };
    },
    stop() {
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfailed', onFailed);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Navigation + classification                                         */
/* ------------------------------------------------------------------ */

export function targetUrl(baseUrl, target) {
  const origin = new URL(baseUrl).origin;
  return origin + target.route;
}

export async function navigateToTarget(page, baseUrl, target) {
  await page.goto(targetUrl(baseUrl, target), {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
}

/** True when the dev server / host is unreachable (as opposed to a slow compile). */
export function isHardNavigationError(e) {
  const msg = String((e && (e.message || e)) || e);
  return /ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_ADDRESS_UNREACHABLE|ERR_CONNECTION_RESET/i.test(
    msg,
  );
}

/** Navigate then classify, converting a dead server into an 'unreachable' outcome. */
export async function navigateAndClassify(page, baseUrl, target, readyTimeout) {
  let navError = null;
  try {
    await navigateToTarget(page, baseUrl, target);
  } catch (e) {
    navError = e;
  }
  if (navError && isHardNavigationError(navError)) {
    return {
      outcome: 'unreachable',
      reason: `frontend unreachable at ${targetUrl(baseUrl, target)} — ${String(navError.message || navError).split('\n')[0]}`,
      navError: String(navError.message || navError),
      state: null,
      elapsedMs: 0,
    };
  }
  let outcome;
  try {
    outcome = await waitForOutcome(page, target, readyTimeout);
  } catch (e) {
    outcome = { outcome: 'error', reason: `classification failed: ${e.message}`, state: null, elapsedMs: 0 };
  }
  outcome.navError = navError ? String(navError.message || navError) : null;
  return outcome;
}

export async function classifyPage(page) {
  return page.evaluate(() => {
    const q = (s) => {
      try {
        return !!document.querySelector(s);
      } catch {
        return false;
      }
    };
    const text = document.body && document.body.innerText ? document.body.innerText : '';
    return {
      url: location.href,
      hasLogin: q('#login-email'),
      hasNotFound: /Page not found/i.test(text),
      hasLeaflet: q('.leaflet-container'),
      hasMapLibre: q('.maplibregl-map') || q('[data-atlas2-map]') || q('.atlas2-map'),
      hasHarnessDom: q('[data-atlas2-bench-harness]'),
      hasHarnessApi: !!window.__ATLAS2_BENCH__,
      hasAtlasTitle: /Environmental Atlas/i.test(text),
      firstSeen: (window.__atlasBench && window.__atlasBench.firstSeen) || {},
      bodyHead: text.replace(/\s+/g, ' ').slice(0, 240),
    };
  });
}

/**
 * Wait until the target map surface appears, or classify the terminal
 * non-ready state. Never throws for "route absent" / "auth required" — the
 * caller turns those into graceful SKIPs.
 */
export async function waitForOutcome(page, target, timeoutMs = DEFAULT_READY_TIMEOUT) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await classifyPage(page);
    } catch {
      // Connection-refused / destroyed context on an error page: keep polling
      // briefly; the caller also tracks the original goto error.
      last = null;
    }
    if (last && last.hasLogin) return { outcome: 'auth', state: last, elapsedMs: Date.now() - start };
    if (target.engine === 'maplibre') {
      if (last && last.hasMapLibre) {
        // Give the canvas + initial style a bounded moment.
        const canvasStart = Date.now();
        while (Date.now() - canvasStart < 15_000) {
          const c = await page.locator(target.canvasCss).first().count().catch(() => 0);
          if (c > 0) break;
          await page.waitForTimeout(250);
        }
        return { outcome: 'ready', state: await classifyPage(page).catch(() => last), elapsedMs: Date.now() - start };
      }
      if (last && last.hasNotFound) return { outcome: 'absent', reason: 'route-not-mounted (HashRouter catch-all 404)', state: last, elapsedMs: Date.now() - start };
    } else {
      if (last && last.hasLeaflet) return { outcome: 'ready', state: last, elapsedMs: Date.now() - start };
      if (last && last.hasNotFound) return { outcome: 'absent', reason: 'atlas-route-unexpected-404', state: last, elapsedMs: Date.now() - start };
    }
    await page.waitForTimeout(400);
  }
  last = last || (await classifyPage(page).catch(() => null));
  if (last && last.hasLogin) return { outcome: 'auth', state: last, elapsedMs: Date.now() - start };
  if (target.engine === 'maplibre' && last && last.hasAtlasTitle && !last.hasMapLibre) {
    return { outcome: 'no-map', reason: 'atlas2 route/title present but no MapLibre surface within timeout', state: last, elapsedMs: Date.now() - start };
  }
  return {
    outcome: 'absent',
    reason: target.engine === 'maplibre' ? 'no /atlas2 route or MapLibre surface within timeout' : 'leaflet surface not found within timeout',
    state: last,
    elapsedMs: Date.now() - start,
  };
}

/** Best-effort wait for map idle / first tiles so metrics reflect a settled map. */
export async function waitMapSettled(page, target, timeoutMs = 8000) {
  const start = Date.now();
  // MapLibre: prefer the app-exposed map instance if W2 wires one.
  if (target.engine === 'maplibre') {
    try {
      await page.waitForFunction(
        () => {
          const m = window.__atlas2 && window.__atlas2.map;
          if (m && typeof m.loaded === 'function') return m.loaded();
          const c = document.querySelector('.maplibregl-canvas');
          return !!c;
        },
        null,
        { timeout: Math.min(timeoutMs, 6000) },
      );
    } catch {
      /* fall through to time-based settle */
    }
  }
  // Let initial tiles / frames land.
  await page.waitForTimeout(Math.min(2500, timeoutMs));
}

/* ------------------------------------------------------------------ */
/* Load metrics                                                        */
/* ------------------------------------------------------------------ */

export async function collectLoadMetrics(page, target, context = {}) {
  // Allow window load event + resource timing to finalise (bounded).
  try {
    await page.waitForLoadState('load', { timeout: 8000 });
  } catch {
    /* slow external tiles must not block measurement */
  }
  await page.waitForTimeout(500);

  const probes = await page.evaluate(() => {
    const rt = window.__atlasBench.resourceSummary();
    const mem = window.__atlasBench.memorySnapshot();
    const gpu = window.__atlasBench.gpuInfo();
    return Promise.all([mem, gpu]).then(([memory, gpuInfo]) => ({
      ...rt,
      firstSeen: window.__atlasBench.firstSeen,
      longTasks: window.__atlasBench.longTasks,
      memory,
      gpuInfo,
    }));
  });

  let cdpMetrics = null;
  try {
    const cdp = page.__benchCdp || (await page.context().newCDPSession(page));
    const m = await cdp.send('Performance.getMetrics');
    cdpMetrics = {};
    for (const x of m.metrics) cdpMetrics[x.name] = x.value;
  } catch {
    cdpMetrics = null;
  }

  const fs = probes.firstSeen || {};
  const surfaceKey = target.firstSeenSurface;
  const canvasKey = target.firstSeenCanvas;

  const longTasks = probes.longTasks || [];
  const ltDurations = longTasks.map((l) => l.duration);
  const resources = probes.resources || [];

  const byInitiator = {};
  let transferBytes = 0;
  let encodedBytes = 0;
  for (const r of resources) {
    byInitiator[r.initiatorType] = (byInitiator[r.initiatorType] || 0) + 1;
    transferBytes += r.transferSize || 0;
    encodedBytes += r.encodedBodySize || 0;
  }

  const layerEntry = resources.find((r) => r.name.includes('/api/atlas/layers')) || null;
  const deviceEntry = resources.find((r) => r.name.includes('/api/devices/locations/all')) || null;
  const tileEntries = resources.filter(
    (r) => r.name.includes('/tile/') || /tile\.(openstreetmap|arcgisonline|cartocdn)/i.test(r.name),
  );
  // Vite dev serves unbundled ESM from /node_modules/.vite and /@fs; a built
  // app loads hashed /assets/*.js. Absolute load budgets (§11) apply to the
  // built mode; dev numbers are diagnostic/regression only.
  const assetMode = resources.some(
    (r) =>
      r.name.includes('/node_modules/.vite') ||
      r.name.includes('/@fs/') ||
      r.name.includes('@vite/client') ||
      r.name.includes('/@react-refresh'),
  )
    ? 'vite-dev'
    : 'built';

  return {
    target: target.key,
    engine: target.engine,
    kind: context.kind || 'warm',
    assetMode,
    measuredAt: new Date().toISOString(),
    wallMs: context.wallMs ?? null,
    timings: {
      timeToMapSurfaceMs: fs[surfaceKey] ?? null,
      timeToCanvasMs: canvasKey ? fs[canvasKey] ?? null : fs.maplibreCanvas ?? fs.canvas ?? null,
      timeToFirstTileMs: fs.leafletTileLoaded ?? fs.leafletTile ?? null,
      firstContentfulPaintMs: probes.paint ? probes.paint['first-contentful-paint'] ?? null : null,
      domContentLoadedMs: probes.nav ? probes.nav.domContentLoadedEventEnd : null,
      loadEventMs: probes.nav ? probes.nav.loadEventEnd : null,
      navigationResponseEndMs: probes.nav ? probes.nav.responseEnd : null,
    },
    longTasks: {
      count: longTasks.length,
      totalMs: round2(ltDurations.reduce((a, b) => a + b, 0)),
      maxMs: round2(ltDurations.length ? Math.max(...ltDurations) : 0),
      p95Ms: summarize(ltDurations).p95,
    },
    memory: probes.memory || null,
    cdpMetrics,
    gpu: probes.gpuInfo || null,
    resources: {
      count: resources.length,
      byInitiator,
      transferBytes,
      transferMb: bytesToMb(transferBytes),
      encodedBytes,
      encodedMb: bytesToMb(encodedBytes),
      tileResourceCount: tileEntries.length,
      atlasLayersApiMs: layerEntry ? layerEntry.duration : null,
      devicesApiMs: deviceEntry ? deviceEntry.duration : null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Layer toggle — structural "no full rebuild"                         */
/* ------------------------------------------------------------------ */

async function openLayersPanel(page, target) {
  // Already open if a toggle is visible.
  const existing = page.locator(target.toggleSelectors.join(', ')).first();
  if (await existing.isVisible().catch(() => false)) return true;

  for (const sel of target.layersButtonSelectors) {
    const btn = page.locator(sel).first();
    if (await btn.count().catch(() => 0)) {
      await btn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(600);
      if (await existing.isVisible().catch(() => false)) return true;
    }
  }
  return existing.isVisible().catch(() => false);
}

async function findToggle(page, target) {
  // Prefer the stable sensors layer (default-on, data already loaded, so the
  // toggle measures map/layer mount cost rather than a cold backend call).
  // The current Leaflet toggle is an icon-only button whose accessible name
  // is "Show/Hide Physical sensors (live)".
  const candidates = [
    '[data-atlas2-layer-toggle="sensors-live"]',
    '[data-atlas2-layer-id="sensors-live"] [role="switch"]',
    'button[aria-label*="Physical sensors" i]',
    ...target.toggleSelectors,
  ];
  for (const selector of candidates) {
    const loc = page.locator(selector).first();
    if (await loc.count().catch(() => 0)) {
      if (await loc.isVisible().catch(() => false)) return loc;
    }
  }
  // Last resort: first generic toggle in the open catalogue.
  return page.locator(target.toggleSelectors.join(', ')).first();
}

export async function runToggleScenario(page, target, options = {}) {
  const iterations = options.toggleRuns ?? 10;
  const samples = [];
  const structural = {
    mapElementPersistedEveryToggle: true,
    timeOriginConstant: true,
    noMainFrameNavigation: true,
    noDocumentReload: true,
    coreScriptRefetchCount: 0,
  };

  const opened = await openLayersPanel(page, target);
  if (!opened) {
    return {
      status: 'SKIPPED',
      reason: 'layers-panel-or-toggle-not-found',
      iterations: 0,
      samples: [],
      summary: null,
      structural,
    };
  }

  const toggle = await findToggle(page, target);
  if (!(await toggle.count().catch(() => 0))) {
    return {
      status: 'SKIPPED',
      reason: 'no-layer-toggle-control-found',
      iterations: 0,
      samples: [],
      summary: null,
      structural,
    };
  }

  // Tag the map container element so a React/Leaflet/MapLibre remount is
  // detectable: a recreated node loses the expando property.
  const token = `bench-${Date.now()}`;
  const tagged = await page
    .evaluate(
      ({ css, token }) => {
        const el = document.querySelector(css);
        if (!el) return false;
        el.__benchMapToken = token;
        return true;
      },
      { css: target.containerCss, token },
    )
    .catch(() => false);

  const timeOriginBefore = await page.evaluate(() => performance.timeOrigin);
  const net = options.network || null;
  const navBefore = net ? net.mainFrameNavigations : 0;
  const scriptsBefore = net ? net.summary().scriptRequests : 0;
  const docsBefore = net ? net.summary().documentRequests : 0;

  let initialLabel = await toggle.getAttribute('aria-label').catch(() => null);

  for (let i = 0; i < iterations; i++) {
    const labelBefore = await toggle.getAttribute('aria-label').catch(() => null);
    await page.evaluate(() => window.__atlasBench.startFps()).catch(() => {});
    const t0 = performance.now();
    let clickError = null;
    await toggle.click({ timeout: 5000 }).catch((e) => {
      clickError = String(e && e.message ? e.message : e);
    });

    // Wait for the accessible state to flip (Show <-> Hide) or a bounded time.
    let flipped = false;
    const flipStart = performance.now();
    while (performance.now() - flipStart < 2000) {
      const labelNow = await toggle.getAttribute('aria-label').catch(() => null);
      if (labelNow && labelBefore && labelNow !== labelBefore) {
        flipped = true;
        break;
      }
      // MapLibre hook may use aria-pressed instead of aria-label.
      const pressed = await toggle.getAttribute('aria-pressed').catch(() => null);
      if (pressed !== null && pressed !== undefined) {
        flipped = true;
        break;
      }
      await page.waitForTimeout(50);
    }
    const toggleLatencyMs = Math.round((performance.now() - t0) * 100) / 100;

    if (net) await net.settle(350, 3500);
    await page.waitForTimeout(150);
    const fps = await page.evaluate(() => window.__atlasBench.stopFps()).catch(() => null);

    const after = await page
      .evaluate(
        ({ css, token, timeOriginBefore }) => {
          const el = document.querySelector(css);
          return {
            tokenPersisted: !!(el && el.__benchMapToken === token),
            timeOriginSame: performance.timeOrigin === timeOriginBefore,
          };
        },
        { css: target.containerCss, token, timeOriginBefore },
      )
      .catch(() => ({ tokenPersisted: false, timeOriginSame: false }));

    if (!after.tokenPersisted) structural.mapElementPersistedEveryToggle = false;
    if (!after.timeOriginSame) structural.timeOriginConstant = false;

    samples.push({
      i,
      labelBefore,
      labelAfter: await toggle.getAttribute('aria-label').catch(() => null),
      flipped,
      clickError,
      toggleLatencyMs,
      fps,
      tokenPersisted: after.tokenPersisted,
    });

    // Small gap so rapid toggles don't coalesce.
    await page.waitForTimeout(180);
  }

  // Restore the original layer visibility if the final state differs.
  try {
    const finalLabel = await toggle.getAttribute('aria-label').catch(() => null);
    if (initialLabel && finalLabel && finalLabel !== initialLabel) {
      await toggle.click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
  } catch {
    /* restore is best-effort */
  }

  if (net) {
    const s = net.summary();
    structural.noMainFrameNavigation = s.mainFrameNavigations === navBefore;
    structural.noDocumentReload = s.documentRequests === docsBefore;
    structural.coreScriptRefetchCount = Math.max(0, s.scriptRequests - scriptsBefore);
  }

  const latencies = samples.map((s) => s.toggleLatencyMs).filter((n) => Number.isFinite(n));
  const fpsValues = samples.map((s) => s.fps && s.fps.avgFps).filter((n) => Number.isFinite(n));
  const p95FrameValues = samples.map((s) => s.fps && s.fps.p95FrameMs).filter((n) => Number.isFinite(n));

  return {
    status: 'MEASURED',
    toggleTarget: target.preferredTogglePattern ? String(target.preferredTogglePattern) : 'first-toggle',
    iterations,
    samples,
    summary: {
      toggleLatencyMs: summarize(latencies),
      avgFps: summarize(fpsValues),
      p95FrameMs: summarize(p95FrameValues),
      flippedCount: samples.filter((s) => s.flipped).length,
    },
    structural,
  };
}

/* ------------------------------------------------------------------ */
/* Synthetic 10k / 100k render (future harness contract)              */
/* ------------------------------------------------------------------ */

/**
 * The future Atlas 2 benchmark harness must expose:
 *   window.__ATLAS2_BENCH__ = {
 *     version: 1,
 *     renderPoints(count: number, opts?: {seed?:number}):
 *       Promise<{ firstFrameMs?: number; [k:string]: unknown }> |
 *       { firstFrameMs?: number; [k:string]: unknown },
 *     clearPoints?(): void | Promise<void>,
 *     getStats?(): { rendered?: number; [k:string]: unknown }
 *   }
 * and/or a [data-atlas2-bench-harness] element. Until W2/W5 ships it, this
 * scenario SKIPs — it never injects 100k nodes into the real Leaflet page.
 */
export async function runSyntheticScenario(page, target, counts = [10_000, 100_000]) {
  const harness = await page
    .evaluate(() => {
      const h = window.__ATLAS2_BENCH__;
      if (h && typeof h.renderPoints === 'function') {
        return {
          mode: 'api',
          version: h.version || null,
          hasClear: typeof h.clearPoints === 'function',
          hasStats: typeof h.getStats === 'function',
        };
      }
      if (document.querySelector('[data-atlas2-bench-harness]')) return { mode: 'dom' };
      return null;
    })
    .catch(() => null);

  if (!harness) {
    return {
      status: 'SKIPPED',
      reason: 'bench-harness-absent (window.__ATLAS2_BENCH__.renderPoints / [data-atlas2-bench-harness] not found)',
      harness: null,
      results: counts.map((count) => ({ count, status: 'SKIPPED', reason: 'harness-absent' })),
    };
  }
  if (harness.mode === 'dom') {
    return {
      status: 'SKIPPED',
      reason: 'dom-only harness detected but no renderPoints API; provide window.__ATLAS2_BENCH__',
      harness,
      results: counts.map((count) => ({ count, status: 'SKIPPED', reason: 'harness-api-absent' })),
    };
  }

  const results = [];
  for (const count of counts) {
    const item = { count, status: 'MEASURED' };
    try {
      await page.evaluate(() => window.__atlasBench.startFps()).catch(() => {});
      const render = await page.evaluate(
        async (n) => {
          const t0 = performance.now();
          const r = await window.__ATLAS2_BENCH__.renderPoints(n, { seed: 1337 });
          return { wallMs: Math.round((performance.now() - t0) * 100) / 100, result: r || null };
        },
        count,
      );
      item.renderWallMs = render.wallMs;
      item.harnessFirstFrameMs =
        render.result && typeof render.result.firstFrameMs === 'number' ? render.result.firstFrameMs : null;

      // Scripted pan + zoom to measure interaction FPS with the points loaded.
      const canvas = page.locator(target.canvasCss || 'canvas').first();
      const box = await canvas.boundingBox().catch(() => null);
      if (box) {
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        await page.mouse.move(cx, cy).catch(() => {});
        for (let z = 0; z < 3; z++) {
          await page.mouse.wheel(0, -240).catch(() => {});
          await page.waitForTimeout(250);
        }
        await page.mouse.down().catch(() => {});
        await page.mouse.move(cx - 180, cy - 120, { steps: 8 }).catch(() => {});
        await page.mouse.move(cx + 120, cy + 80, { steps: 8 }).catch(() => {});
        await page.mouse.up().catch(() => {});
        await page.waitForTimeout(1200);
      } else {
        await page.waitForTimeout(2500);
      }
      item.fps = await page.evaluate(() => window.__atlasBench.stopFps()).catch(() => null);
      item.memory = await page.evaluate(() => window.__atlasBench.memorySnapshot()).catch(() => null);
      item.stats = await page
        .evaluate(() => (window.__ATLAS2_BENCH__.getStats ? window.__ATLAS2_BENCH__.getStats() : null))
        .catch(() => null);

      await page
        .evaluate(() => window.__ATLAS2_BENCH__.clearPoints && window.__ATLAS2_BENCH__.clearPoints())
        .catch(() => {});
      await page.waitForTimeout(500);
    } catch (e) {
      item.status = 'ERROR';
      item.error = String(e && e.message ? e.message : e);
      await page.evaluate(() => window.__atlasBench.stopFps()).catch(() => {});
    }
    results.push(item);
  }

  return { status: 'MEASURED', harness, results };
}

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

export async function loginWithApi({ apiBase, email, password }) {
  if (!email || !password) return null;
  try {
    const res = await fetch(`${apiBase.replace(/\/$/, '')}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.accessToken || data.token || null;
  } catch {
    return null;
  }
}

/**
 * Best-effort demo login through the REAL UI (mirrors
 * .playwright-artifacts/maps/verify-fixes.mjs). Returns the session token so
 * later contexts can inject it. Only used when E2E_EMAIL/E2E_PASSWORD absent
 * and BENCH_DEMO !== '0'.
 */
export async function demoLoginAndCapture(page, baseUrl) {
  try {
    await page.goto(`${new URL(baseUrl).origin}/index.html#/login`, {
      waitUntil: 'domcontentloaded',
      timeout: 45_000,
    });
    await page.waitForTimeout(2500);
    const enter = page.getByRole('link', { name: /Enter the Platform/i }).first();
    if (await enter.count().catch(() => 0)) {
      await enter.click().catch(() => {});
      await page.waitForTimeout(2500);
    }
    const demo = page
      .getByRole('button', { name: /Continue with Demo Account|Demo Account/i })
      .first();
    if (!(await demo.count().catch(() => 0))) return null;
    await demo.click().catch(() => {});
    await page
      .waitForSelector('[aria-label="Collapse sidebar"], .leaflet-container, h1', { timeout: 20_000 })
      .catch(() => {});
    await page.waitForTimeout(2500);
    const skip = page.getByRole('button', { name: /Skip Tour/i }).first();
    if (await skip.count().catch(() => 0)) await skip.click().catch(() => {});
    return await page
      .evaluate(() => {
        try {
          return window.sessionStorage.getItem('pern_auth_token');
        } catch {
          return null;
        }
      })
      .catch(() => null);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

export function createRunReport(options = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: options.runId || `run-${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 8)}`,
    mode: options.mode || 'cli',
    startedAt: options.startedAt || new Date().toISOString(),
    finishedAt: null,
    baseUrl: options.baseUrl || DEFAULT_BASE_URL,
    apiBase: options.apiBase || DEFAULT_API_BASE,
    options: options.benchOptions || {},
    environment: options.environment || {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuModel: os.cpus()[0] ? os.cpus()[0].model : null,
      cpuCount: os.cpus().length,
      totalMemBytes: os.totalmem(),
      browserName: 'chromium',
      browserVersion: null,
      gpuRenderer: null,
      headless: options.headless !== false,
    },
    status: 'INCOMPLETE',
    targets: {},
    budgetEvaluation: [],
    artifacts: [],
    errors: [],
  };
}

export function emptyTargetResult(target) {
  return {
    key: target.key,
    label: target.label,
    engine: target.engine,
    status: 'PENDING',
    reason: null,
    load: { cold: { samples: [], summary: null }, warm: { samples: [], summary: null } },
    toggle: null,
    synthetic: null,
    probe: null,
  };
}

/**
 * Evaluate measured values against the §11-derived budgets. Structural
 * criteria are hard; numeric thresholds are TARGET/PROPOSED until the
 * revise-with-evidence rule updates them. Missing data => no-data, never pass.
 */
export function evaluateBudgets(report) {
  const out = [];
  const add = (b) => out.push({ ...b, evaluatedAt: new Date().toISOString() });

  for (const t of Object.values(report.targets)) {
    if (!t || t.status === 'SKIPPED' || t.status === 'PENDING') {
      add({ scope: t?.key || 'unknown', metric: 'all', status: 'no-data', reason: t?.reason || 'target not measured' });
      continue;
    }
    const coldP75 = t.load?.cold?.summary?.timeToMapSurfaceMs?.p75 ?? null;
    const warmP75 = t.load?.warm?.summary?.timeToMapSurfaceMs?.p75 ?? null;
    add({
      scope: t.key,
      metric: 'initial-load-p75-ms',
      budget: 3000,
      comparator: '<=',
      actual: coldP75,
      status: coldP75 == null ? 'no-data' : coldP75 <= 3000 ? 'pass' : 'fail',
      source: 'Atlas 2.0 prompt §11 p.75 (≤3s initial); percentile interpretation PROPOSED',
    });
    add({
      scope: t.key,
      metric: 'warm-load-p75-ms',
      budget: 1500,
      comparator: '<=',
      actual: warmP75,
      status: warmP75 == null ? 'no-data' : warmP75 <= 1500 ? 'pass' : 'fail',
      source: 'Atlas 2.0 prompt §11 p.75 (warm ≤1.5s); percentile interpretation PROPOSED',
    });

    const toggle = t.toggle;
    if (toggle && toggle.status === 'MEASURED') {
      const s = toggle.structural || {};
      const rebuildFree =
        s.mapElementPersistedEveryToggle &&
        s.timeOriginConstant &&
        s.noMainFrameNavigation &&
        s.noDocumentReload;
      add({
        scope: t.key,
        metric: 'layer-toggle-no-full-rebuild',
        budget: 'same map instance + no document/frame reload',
        actual: s,
        status: rebuildFree ? 'pass' : 'fail',
        source: 'Atlas 2.0 prompt §11: layer toggle must not trigger a full rebuild',
      });
      const latP95 = toggle.summary?.toggleLatencyMs?.p95 ?? null;
      add({
        scope: t.key,
        metric: 'layer-toggle-latency-p95-ms',
        budget: 300,
        comparator: '<=',
        actual: latP95,
        status: latP95 == null ? 'no-data' : latP95 <= 300 ? 'pass' : 'fail',
        source: 'PROPOSED responsiveness target (not numeric in §11); revise with evidence',
      });
      const fpsMedian = toggle.summary?.avgFps?.median ?? null;
      add({
        scope: t.key,
        metric: 'interaction-fps-median (modern profile target 50-60)',
        budget: 50,
        comparator: '>=',
        actual: fpsMedian,
        status: fpsMedian == null ? 'no-data' : fpsMedian >= 50 ? 'pass' : fpsMedian >= 30 ? 'below-modern-target' : 'fail-low-spec-floor',
        source: 'Atlas 2.0 prompt §11: 50-60 FPS modern / ≥30 low-spec',
      });
    } else {
      add({ scope: t.key, metric: 'layer-toggle', status: 'no-data', reason: toggle?.reason || 'not run' });
    }

    for (const r of t.synthetic?.results || []) {
      if (r.status !== 'MEASURED') {
        add({ scope: t.key, metric: `synthetic-${r.count}`, status: 'no-data', reason: r.reason || r.status });
        continue;
      }
      const heap = r.memory?.afterGc?.usedJSHeapSize ?? r.memory?.before?.usedJSHeapSize ?? null;
      const heapBudget = r.count >= 100_000 ? 700 * 1024 * 1024 : 350 * 1024 * 1024;
      add({
        scope: t.key,
        metric: `synthetic-${r.count}-render-wall-ms`,
        budget: r.count >= 100_000 ? 2000 : 500,
        comparator: '<=',
        actual: r.renderWallMs ?? null,
        status: r.renderWallMs == null ? 'no-data' : r.renderWallMs <= (r.count >= 100_000 ? 2000 : 500) ? 'pass' : 'fail',
        source: 'PROPOSED synthetic render target; harness absent at W8 authoring — BLOCKED until harness lands',
      });
      add({
        scope: t.key,
        metric: `synthetic-${r.count}-heap-mb`,
        budgetMb: r.count >= 100_000 ? 700 : 350,
        actualMb: heap ? bytesToMb(heap) : null,
        status: heap == null ? 'no-data' : heap <= heapBudget ? 'pass' : 'fail',
        source: 'PROPOSED memory bound; calibrate from first measured baseline',
      });
    }
  }
  return out;
}

export function finalizeReport(report) {
  report.finishedAt = new Date().toISOString();
  report.budgetEvaluation = evaluateBudgets(report);
  const targets = Object.values(report.targets);
  const anyMeasured = targets.some((t) => t.status === 'MEASURED');
  const anyError = report.errors.length > 0 || targets.some((t) => t.status === 'ERROR');
  const anyFail = report.budgetEvaluation.some((b) => b.status === 'fail');
  if (anyFail) report.status = 'FAIL';
  else if (anyError) report.status = 'ERROR';
  else if (anyMeasured) report.status = 'PASS';
  else report.status = 'SKIPPED';
  return report;
}

function localDateSlug(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Append a run to docs/atlas2/benchmarks/regression-reports/<YYYY-MM-DD>.json.
 * The daily file is a small rollup { schemaVersion, kind, date, runs: [...] }
 * so repeated runs in one day keep history without clobbering.
 */
export function appendDailyReport(report, outFile = null) {
  const dir = outFile ? dirname(outFile) : DEFAULT_REPORT_DIR;
  mkdirSync(dir, { recursive: true });
  const file = outFile || join(dir, `${localDateSlug()}.json`);

  let rollup = null;
  if (!outFile && existsSync(file)) {
    try {
      rollup = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      rollup = null;
    }
  }
  if (!rollup || !Array.isArray(rollup.runs)) {
    rollup = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'atlas2-bench-daily',
      date: localDateSlug(),
      createdAt: new Date().toISOString(),
      runs: [],
    };
  }
  rollup.updatedAt = new Date().toISOString();
  rollup.runs.push(report);
  writeFileSync(file, JSON.stringify(rollup, null, 2), 'utf8');
  return file;
}

export function ensureArtifactDir() {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  return ARTIFACT_DIR;
}
