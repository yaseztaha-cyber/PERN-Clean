/**
 * Subagent H (Independent QA) contract tests for the clean backend.
 *
 * Locks the isolation and assembly invariants that make this a *clean*
 * deployment rather than a copy of the original:
 *   - the PostgreSQL isolation guard refuses the original database,
 *   - every canonical API mount is present in server.js,
 *   - CORS is an explicit origin allowlist (never a wildcard),
 *   - interpolated SQL uses only reviewed, non-user-controlled fragments,
 *   - no live-looking secret is present in source,
 *   - the clean frontend proxies to this backend's isolated port.
 *
 * Known gaps found during the QA sweep were originally encoded with `it.fails`
 * so the suite stayed green while documenting them. Both have since been fixed
 * and are now locked as ordinary passing contracts.
 */

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BACKEND_ROOT = path.join(__dirname, '..');
const PROJECT_ROOT = path.join(BACKEND_ROOT, '..');
const serverSrc = fs.readFileSync(path.join(BACKEND_ROOT, 'server.js'), 'utf8');

function sourceFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(BACKEND_ROOT, full).replace(/\\/g, '/');
    if (/^(node_modules|storage|logs|coverage|\.git)\//.test(rel)) continue;
    if (entry.isDirectory()) sourceFiles(full, acc);
    else if (entry.name.endsWith('.js') && !rel.startsWith('__tests__/')) acc.push(full);
  }
  return acc;
}

/**
 * Run `require('./models/connection')` in a child process with a controlled
 * DATABASE_URL. The guard calls process.exit(1) before any pool connection is
 * opened, so a refused URL returns fast even when the host is unreachable.
 */
function runConnectionGuard(overrides = {}) {
  const env = { ...process.env };
  for (const key of ['DATABASE_URL', 'PERN_ALLOW_FOREIGN_DB', 'PERN_REQUIRED_DB_NAME', 'PERN_ORIGINAL_DB_FINGERPRINT']) {
    delete env[key];
  }
  Object.assign(env, overrides);
  const started = Date.now();
  const res = spawnSync(process.execPath, ['-e', "require('./models/connection')"], {
    cwd: BACKEND_ROOT,
    env,
    encoding: 'utf8',
    timeout: 30000,
  });
  return { status: res.status, stderr: res.stderr || '', duration: Date.now() - started };
}

describe('PostgreSQL isolation guard', () => {
  it('refuses the original PERN database by name', () => {
    const res = runConnectionGuard({ DATABASE_URL: 'postgresql://u:p@localhost:5432/pern_db' });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('pern_clean_dev');
  });

  it('refuses any database that is not the isolated one', () => {
    const res = runConnectionGuard({ DATABASE_URL: 'postgresql://u:p@localhost:5432/some_other_db' });
    expect(res.status).toBe(1);
  });

  it('accepts pern_clean_dev', () => {
    const res = runConnectionGuard({ DATABASE_URL: 'postgresql://u:p@localhost:5432/pern_clean_dev' });
    expect(res.status).toBe(0);
  });

  it('permits a foreign database only through the explicit override', () => {
    const res = runConnectionGuard({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/pern_db',
      PERN_ALLOW_FOREIGN_DB: '1',
    });
    expect(res.status).toBe(0);
  });

  it('refuses the original database by fingerprint even when the name check is bypassed', () => {
    const fingerprint = crypto.createHash('sha256').update('localhost|5432|pern_db').digest('hex');
    const res = runConnectionGuard({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/pern_db',
      PERN_REQUIRED_DB_NAME: 'pern_db',
      PERN_ORIGINAL_DB_FINGERPRINT: fingerprint,
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('ORIGINAL PERN database');
  });

  it('decides before opening a network connection to an unreachable host', () => {
    const res = runConnectionGuard({ DATABASE_URL: 'postgresql://u:p@192.0.2.1:5432/pern_db' });
    expect(res.status).toBe(1);
    expect(res.duration).toBeLessThan(15000);
  });
});

describe('API mount inventory (server.js)', () => {
  const CANONICAL_MOUNTS = [
    '/api/persistence', '/api/chatbot', '/api/ai-tools', '/api/sensors', '/api/readings',
    '/api/ehi-history', '/api/alerts', '/api/thresholds', '/api/automation', '/api/actuators',
    '/api/support', '/api/openaq', '/api/protocols', '/api/organizations', '/api/alert-rules',
    '/api/notifications', '/api/devices', '/api/agriculture', '/api/atlas', '/api/field-sensors',
    '/api/wapor', '/api/soil', '/api/firmware', '/api/webhooks', '/api/reports',
    '/api/shared-dashboards', '/api/export', '/api/users', '/api/seed', '/api/data-retention',
    '/api/research', '/api/public', '/api/derived-forecast', '/api/v3', '/api/environmental',
    '/api/keys', '/public/v1', '/api/auth',
  ];

  it.each(CANONICAL_MOUNTS)('mounts %s', (mount) => {
    expect(serverSrc).toContain(`app.use('${mount}'`);
  });

  it('mounts the system router once at the root (it declares absolute paths)', () => {
    expect(serverSrc).toContain("app.use(require('./routes/system'))");
    expect(serverSrc.match(/require\('\.\/routes\/system'\)/g)).toHaveLength(1);
  });

  it('mounts auth routes before the /api auth gate', () => {
    expect(serverSrc.indexOf("app.use('/api/auth'")).toBeGreaterThan(-1);
    expect(serverSrc.indexOf("app.use('/api/auth'")).toBeLessThan(serverSrc.indexOf('createApiAuthGate'));
  });

  it('keeps the health probes on the public allowlist', () => {
    expect(serverSrc).toContain("const PUBLIC_API_PATHS = ['/api/health', '/api/research/health', '/api/public/*']");
  });
});

describe('CORS policy', () => {
  it('uses the explicit origin allowlist, never a wildcard', () => {
    expect(serverSrc).toMatch(/origin:\s*ALLOWED_ORIGINS/);
    expect(serverSrc).not.toMatch(/origin:\s*(\*|true|'\*'|"\*")/);
  });

  it('allows credentials with an explicit header/method allowlist', () => {
    expect(serverSrc).toContain('credentials: true');
    expect(serverSrc).toContain("allowedHeaders: ['Content-Type', 'Authorization'");
  });

  it('includes the clean frontend origin in the default list', () => {
    expect(serverSrc).toContain('http://localhost:5175');
  });

  it('refuses to start in production without ALLOWED_ORIGINS', () => {
    expect(serverSrc).toContain('ALLOWED_ORIGINS environment variable must be set in production');
  });
});

describe('SQL interpolation audit', () => {
  // Reviewed fragments: static identifiers, whitelisted identifiers, numeric
  // coercions and placeholder indexes. A value is never interpolated.
  // Narrow additions (Subagent 8, reviewed against the actual templates in
  // services/environmental-analytics.js):
  //   TS_EXPR        module constant: to_char(COALESCE(observed_at, timestamp), …)
  //   MAX_SERIES_ROWS module constant number (50000) used as a LIMIT bound
  //   where.length ? 'WHERE ' + where.join(' AND ') : ''
  //                  where[] only ever holds static clauses and `$<n>` indexes
  //                  derived from params.length; every value is a bound param.
  //   orgFilter      module-local either '' or a static
  //                  "AND field_id IN (SELECT … = $<n>)" fragment; the org value
  //                  itself is always a bound parameter (agri-processing-queue.js).
  //   toChar('…')    source-trust.js helper wrapping a hard-coded SQL expression
  //                  literal at the call site (string literal only, never request
  //                  data) → to_char(<literal>, 'YYYY-MM-DD"T"HH24:MI:SS'). The
  //                  pattern requires a quoted literal argument with no interpolation.
  //   n, n+1 … n+8  positional placeholder indexes derived solely from
  //                  params.length in services/w7-workflows.js; every value is
  //                  a bound parameter, never request text in the SQL string.
  const REVIEWED = /^(days|where|idx|paramIdx|table|column|scope|VERSION_COLUMNS|COLUMNS|params\.length|check\.table|archive|sets\.join\([^)]*\)|conditions\.join\([^)]*\)|where\.join\([^)]*\)|TS_EXPR|MAX_SERIES_ROWS|orgFilter|toChar\('[^']*'\)|n(\+[1-9])?|where\.length \? 'WHERE ' \+ where\.join\(' AND '\) : '')$/;

  it('never interpolates request data into SQL', () => {
    for (const file of sourceFiles(BACKEND_ROOT)) {
      const src = fs.readFileSync(file, 'utf8');
      const re = /(?:query|execute)\s*\(\s*`([\s\S]*?)`/g;
      let m;
      while ((m = re.exec(src))) {
        for (const expr of m[1].matchAll(/\$\{([^}]*)\}/g)) {
          expect(expr[1], `${path.relative(BACKEND_ROOT, file)} interpolates \${${expr[1]}}`).not.toMatch(/req\.|body|params\[|query\./);
        }
      }
    }
  });

  it('only interpolates reviewed expressions into query templates', () => {
    const unreviewed = [];
    for (const file of sourceFiles(BACKEND_ROOT)) {
      const src = fs.readFileSync(file, 'utf8');
      const re = /(?:query|execute)\s*\(\s*`([\s\S]*?)`/g;
      let m;
      while ((m = re.exec(src))) {
        for (const expr of m[1].matchAll(/\$\{([^}]*)\}/g)) {
          if (!REVIEWED.test(expr[1].trim())) {
            unreviewed.push(`${path.relative(BACKEND_ROOT, file)}: \${${expr[1]}}`);
          }
        }
      }
    }
    expect(unreviewed).toEqual([]);
  });

  it('keeps the retention runner on a table whitelist and column regex', () => {
    const retention = fs.readFileSync(path.join(BACKEND_ROOT, 'models', 'retention.js'), 'utf8');
    expect(retention).toContain('RETENTION_WHITELIST');
    expect(retention).toMatch(/RETENTION_WHITELIST\.has\(table\)/);
    expect(retention).toMatch(/\^\[a-z_\]\+\$\/\.test\(column\)/);
  });
});

describe('secret hygiene', () => {
  it('ignores .env in the root and backend gitignore files', () => {
    const rootIgnore = fs.readFileSync(path.join(PROJECT_ROOT, '.gitignore'), 'utf8');
    const backendIgnore = fs.readFileSync(path.join(BACKEND_ROOT, '.gitignore'), 'utf8');
    expect(rootIgnore.split(/\r?\n/)).toContain('.env');
    expect(backendIgnore.split(/\r?\n/)).toContain('.env');
  });

  it('contains no live-looking credential in source', () => {
    const patterns = /(sk-[A-Za-z0-9_-]{24,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/g;
    const hits = [];
    for (const file of sourceFiles(BACKEND_ROOT)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(patterns)) {
        if (/testfixture/.test(m[0])) continue; // deliberate fake key in tests
        hits.push(`${path.relative(BACKEND_ROOT, file)}: ${m[0].slice(0, 12)}…`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('keeps the clean backend .env out of version control', () => {
    // The file exists for local runtime but is ignored, so `git status` never
    // offers it for commit.
    expect(fs.existsSync(path.join(BACKEND_ROOT, '.env'))).toBe(true);
    const rootIgnore = fs.readFileSync(path.join(PROJECT_ROOT, '.gitignore'), 'utf8');
    expect(rootIgnore).toMatch(/^\.env$/m);
  });
});

describe('clean runtime wiring', () => {
  it('points the frontend Vite proxy and dev port at the isolated services', () => {
    const vite = fs.readFileSync(path.join(PROJECT_ROOT, 'pern-frontend', 'vite.config.ts'), 'utf8');
    expect(vite).toContain("'http://localhost:3101'");
    expect(vite).toContain('5175');
  });

  // ---- Formerly known gaps: fixed by the migration lead, now locked as contracts.
  it('actuator WebSocket port is configurable (no hardcoded 8081 collision)', () => {
    expect(serverSrc).toMatch(/startActuatorWebSocket\(\s*Number\(process\.env\./);
  });

  it('backend-local .env.example targets the clean DB, AI service and port', () => {
    const example = fs.readFileSync(path.join(BACKEND_ROOT, '.env.example'), 'utf8');
    expect(example).toContain('pern_clean_dev');
    expect(example).toContain('localhost:8013');
    expect(example).toContain('PORT=3101');
    expect(example).toContain('localhost:5175');
  });
});
