// Discovery audit: visit every app route in one authenticated session.
// Read-only: no forms submitted, no data created.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUT = 'C:\\Users\\DELL\\AppData\\Local\\Temp\\opencode\\audit-shots';
fs.mkdirSync(OUT, { recursive: true });

const APP_ROUTES = [
  '/', '/observatory', '/explorer', '/sensors', '/agriculture', '/atlas', '/devices', '/devices/dev-a',
  '/alerts', '/notifications', '/automation', '/ai', '/predictions', '/real-sensor-map', '/reports',
  '/settings', '/compliance', '/vulnerable', '/digital-twin', '/chatbot', '/analytics',
  '/calibration', '/showcase', '/security-audit', '/protocol-status', '/signal-flow',
  '/rule-generator', '/real-data-validation', '/compare-virtual-sensors', '/virtual-sensors',
  '/global-sensors-v3', '/data-sources', '/trust', '/knowledge-hub', '/device-hub', '/api-console',
  '/maps-weather', '/monitor-hub', '/device-connection', '/device-setup-guide', '/connection-test',
  '/system-status', '/weather', '/device-lifecycle', '/device-health', '/history', '/firmware',
  '/research', '/knowledge', '/resources', '/references', '/plume-map', '/map', '/support',
  '/nonexistent-route-check',
];
const BOTH_THEME = new Set(['/', '/atlas', '/agriculture', '/observatory', '/explorer', '/maps-weather', '/predictions', '/analytics']);
const slug = (r) => (r === '/' ? 'home' : r.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, ''));

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('pern_onboarded', 'true'); } catch {} });
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message.slice(0, 140)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });

  await page.goto('http://localhost:5174/index.html#/login', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const demoBtn = page.locator('button:has-text("Demo Account")');
  if (await demoBtn.isVisible().catch(() => false)) { await demoBtn.click(); await page.waitForTimeout(3500); }

  const results = [];
  async function visit(route, theme) {
    errors.length = 0;
    await page.goto('http://localhost:5174/index.html#' + route, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3500);
    const info = await page.evaluate(() => {
      const main = document.querySelector('main');
      const text = (main ? main.innerText : document.body.innerText) || '';
      const h1 = document.querySelector('main h1, h1');
      return {
        h1: h1 ? h1.innerText.slice(0, 90) : null,
        text: text.slice(0, 260).replace(/\n+/g, ' | '),
        onLogin: document.body.innerText.includes('Welcome back') && !!document.querySelector('input[type="password"]'),
      };
    });
    const file = `app-${slug(route)}-${theme}.png`;
    await page.screenshot({ path: path.join(OUT, file) });
    results.push({ route, theme, ...info, errors: errors.slice(0, 5), shot: file });
  }

  for (const route of APP_ROUTES) await visit(route, 'light');

  await page.evaluate(() => localStorage.setItem('pern_theme', 'dark'));
  for (const route of APP_ROUTES.filter(r => BOTH_THEME.has(r))) await visit(route, 'dark');
  await page.evaluate(() => localStorage.setItem('pern_theme', 'light'));

  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  console.log('visited:', results.length);
  for (const r of results) {
    const flag = r.onLogin ? 'LOGIN' : (r.errors && r.errors.length ? 'ERR  ' : 'ok   ');
    console.log(flag, r.theme.padEnd(5), r.route.padEnd(28), '| h1:', (r.h1 || '-').slice(0, 44), '|', (r.text || '').slice(0, 60));
  }
  await browser.close();
})();
