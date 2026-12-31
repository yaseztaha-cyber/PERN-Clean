// UX-1 route sweep: real demo session on :5175, screenshot every routed page.
// Temporary verification script (removed after the round); artifacts land in
// PERN-Clean/.playwright-artifacts/ux1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'D:/YASEZ_HOME/projects/PERN-Clean/.playwright-artifacts/ux1';
mkdirSync(OUT, { recursive: true });

const ROUTES = [
  ['dashboard', '/'],
  ['observatory', '/observatory'],
  ['explorer', '/explorer'],
  ['sensors', '/sensors'],
  ['agriculture', '/agriculture'],
  ['atlas', '/atlas'],
  ['devices', '/devices'],
  ['device-hub', '/device-hub'],
  ['monitor-hub', '/monitor-hub'],
  ['maps-weather', '/maps-weather'],
  ['virtual-sensors', '/virtual-sensors'],
  ['ai', '/ai'],
  ['predictions', '/predictions'],
  ['analytics', '/analytics'],
  ['chatbot', '/chatbot'],
  ['alerts', '/alerts'],
  ['notifications', '/notifications'],
  ['automation', '/automation'],
  ['rule-generator', '/rule-generator'],
  ['settings', '/settings'],
  ['protocol-status', '/protocol-status'],
  ['signal-flow', '/signal-flow'],
  ['real-sensor-map', '/real-sensor-map'],
  ['reports', '/reports'],
  ['compliance', '/compliance'],
  ['vulnerable', '/vulnerable'],
  ['digital-twin', '/digital-twin'],
  ['real-data-validation', '/real-data-validation'],
  ['compare-virtual-sensors', '/compare-virtual-sensors'],
  ['calibration', '/calibration'],
  ['global-sensors-v3', '/global-sensors-v3'],
  ['data-sources', '/data-sources'],
  ['knowledge-hub', '/knowledge-hub'],
  ['api-console', '/api-console'],
  ['trust', '/trust'],
  ['security-audit', '/security-audit'],
  ['support', '/support'],
  ['showcase', '/showcase'],
  ['plume-map', '/plume-map'],
  ['weather', '/weather'],
  ['history', '/history'],
  ['device-connection', '/device-connection'],
  ['device-setup-guide', '/device-setup-guide'],
  ['connection-test', '/connection-test'],
  ['system-status', '/system-status'],
  ['device-lifecycle', '/device-lifecycle'],
  ['device-health', '/device-health'],
  ['firmware', '/firmware'],
  ['knowledge', '/knowledge'],
  ['resources', '/resources'],
  ['references', '/references'],
  ['support-page', '/support'],
];

const BASE = 'http://localhost:5175/index.html';
const only = process.argv[2] ? new Set(process.argv.slice(2)) : null;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 300)}`));

await page.addInitScript(() => {
  try {
    sessionStorage.setItem('pern_demo_user', JSON.stringify({ id: 'demo-user', name: 'Demo User', email: 'demo@pern.dev', role: 'supervisor' }));
    localStorage.setItem('pern_onboarded', 'true');
  } catch { /* ignore */ }
});

await page.goto(`${BASE}#/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

const results = [];
for (const [name, route] of ROUTES) {
  if (only && !only.has(name)) continue;
  consoleErrors.length = 0;
  const before = consoleErrors.length;
  await page.goto(`${BASE}#${route}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(1800);
  const h1 = await page.locator('h1').first().textContent().catch(() => null);
  const notFound = await page.getByText('Page not found').count().catch(() => 0);
  await page.screenshot({ path: join(OUT, `${name}.png`) }).catch(() => {});
  results.push({ name, route, h1: (h1 || '').trim().slice(0, 120), notFound: notFound > 0, errors: [...consoleErrors].slice(0, 6) });
}

writeFileSync(join(OUT, 'sweep.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
await browser.close();
