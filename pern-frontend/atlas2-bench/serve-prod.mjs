#!/usr/bin/env node
/**
 * Atlas 2.0 W8 — zero-dependency production-bundle server for benchmarks.
 *
 * Why: `npm run dev` serves unbundled Vite ESM (hundreds of module requests,
 * on-the-fly compile), so the §11 absolute budgets (initial ≤3 s, warm
 * ≤1.5 s, request/byte caps) are only meaningful against a built bundle.
 * The repo's `vite preview` does NOT inherit server.proxy (/api → :3101) and
 * the build rewrites dist/index.html to the marketing landing, copying the
 * React app to dist/app.html (see vite.config.ts landingAtRoot).
 *
 * This tiny server, used only by the benchmark kit:
 *   - serves pern-frontend/dist with gzip + correct MIME types,
 *   - maps GET /index.html to the built APP (dist/app.html) so the benchmark's
 *     /index.html#/atlas[2] HashRouter URLs work in both dev and prod,
 *   - proxies /api/* to the backend (default http://127.0.0.1:3101),
 *   - falls back to app.html for extensionless app paths.
 *
 * It does NOT edit the build, nginx.conf, package.json or app code.
 *
 * Usage:
 *   npm run build
 *   node atlas2-bench/serve-prod.mjs            # http://localhost:4173
 *   node atlas2-bench/run-bench.mjs --base-url=http://localhost:4173 --targets=atlas,atlas2
 *
 * Env: BENCH_PROD_PORT (4173), BENCH_PROD_HOST (127.0.0.1),
 *      BENCH_API_BASE (http://127.0.0.1:3101).
 */

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '..', 'dist');
const PORT = Number(process.env.BENCH_PROD_PORT || 4173);
const HOST = process.env.BENCH_PROD_HOST || '127.0.0.1';
const API = new URL(process.env.BENCH_API_BASE || 'http://127.0.0.1:3101');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.map']);

if (!existsSync(join(DIST, 'app.html'))) {
  process.stderr.write(
    `[serve-prod] dist/app.html not found under ${DIST}. Run \`npm run build\` first.\n`,
  );
  process.exit(2);
}

function proxyApi(req, res) {
  const target = new URL(req.url, API);
  const headers = { ...req.headers, host: API.host };
  const proxyReq = http.request(
    {
      protocol: API.protocol,
      hostname: API.hostname,
      port: API.port || (API.protocol === 'https:' ? 443 : 80),
      method: req.method,
      path: target.pathname + target.search,
      headers,
    },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  proxyReq.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'bench-prod api proxy error', detail: String(err.message || err) }));
  });
  req.pipe(proxyReq);
}

async function serveStatic(req, res, pathname) {
  // Benchmark entry parity with dev: /index.html is the React app in both.
  let rel = pathname === '/index.html' ? 'app.html' : decodeURIComponent(pathname);
  if (rel === '/') rel = 'index.html'; // marketing landing

  let filePath = normalize(join(DIST, rel));
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403);
    return res.end('forbidden');
  }

  let st = null;
  try {
    st = await stat(filePath);
  } catch {
    st = null;
  }
  if (st && st.isDirectory()) {
    filePath = join(filePath, 'index.html');
    try {
      st = await stat(filePath);
    } catch {
      st = null;
    }
  }
  if (!st || !st.isFile()) {
    // HashRouter means real routes never hit the server; this is only for
    // extensionless deep links — serve the app.
    filePath = join(DIST, 'app.html');
  }

  const ext = extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const body = await readFile(filePath);
  const acceptGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (acceptGzip && COMPRESSIBLE.has(ext)) {
    const z = gzipSync(body, { level: 6 });
    res.writeHead(200, {
      'content-type': type,
      'content-encoding': 'gzip',
      'content-length': z.length,
      vary: 'Accept-Encoding',
      // Hashed assets are immutable; app.html/index.html must revalidate.
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    return res.end(z);
  }
  res.writeHead(200, {
    'content-type': type,
    'content-length': body.length,
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    /* keep / */
  }
  if (pathname.startsWith('/api/') || pathname === '/api') return proxyApi(req, res);
  serveStatic(req, res, pathname).catch((err) => {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('serve-prod error: ' + (err && err.message ? err.message : String(err)));
  });
});

server.listen(PORT, HOST, () => {
  process.stdout.write(
    `[serve-prod] ${DIST}\n[serve-prod] http://${HOST}:${PORT}  (app entry /index.html#/atlas)\n[serve-prod] /api -> ${API.origin}\n`,
  );
});
