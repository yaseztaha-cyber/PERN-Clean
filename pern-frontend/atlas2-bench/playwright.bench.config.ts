/**
 * Atlas 2.0 W8 — Playwright config for the benchmark spec ONLY.
 *
 * The root playwright.config.ts points at ./e2e and port 5174 (the original
 * instance); the isolated PERN-Clean frontend runs on 5175 (.env VITE_PORT).
 * This co-located config keeps the benchmark discoverable and correctly
 * targeted WITHOUT editing the root config or package.json.
 *
 * Run from pern-frontend:
 *   npx playwright test --config atlas2-bench/playwright.bench.config.ts
 *
 * Services are started by the orchestrator (frontend :5175, backend :3101,
 * optional pern-ai :8013). No webServer block here on purpose: the benchmark
 * must not silently start only the frontend while the authenticated API is
 * absent. The spec SKIPs cleanly when the frontend is unreachable.
 */
import { defineConfig } from '@playwright/test';

const BASE_URL = process.env.BENCH_BASE_URL || process.env.BASE_URL || 'http://localhost:5175';

export default defineConfig({
  testDir: '.',
  testMatch: /atlas2\.bench\.spec\.ts/,
  // 100k-point render + cold-ish loads can be slow on the reference laptop.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    headless: true,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    navigationTimeout: 60_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
