#!/usr/bin/env node
'use strict';

/**
 * atlas-raster-audit.js — Atlas 2.0 W4 raster storage audit (READ-ONLY).
 *
 * Lists the GeoTIFF products the Atlas raster endpoints serve, their sizes,
 * mtimes and best-effort internal structure (dimensions, compression,
 * tiled/stripped layout, internal SubIFD overviews, external .ovr sidecars),
 * plus the size of any tile-cache directories.
 *
 * The script NEVER writes, converts, opens with rasterio/GDAL, or hits the
 * network. It only does readdir/stat and reads the first IFD bytes of each
 * .tif/.tiff header. Safe to run against the original tree.
 *
 * Usage:
 *   node scripts/atlas-raster-audit.js            # human report
 *   node scripts/atlas-raster-audit.js --json     # machine-readable
 *   node scripts/atlas-raster-audit.js --root D:\some\other\raster\dir
 *
 * Exit code: 0 when the audit ran (missing roots are reported, not fatal);
 * 2 only for bad command-line usage.
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = { json: false, roots: [] };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--root') {
      const v = argv[i + 1];
      if (!v) {
        process.stderr.write('--root requires a directory path\n');
        process.exit(2);
      }
      opts.roots.push(v);
      i += 1;
    } else if (a === '--help' || a === '-h') {
      process.stdout.write([
        'atlas-raster-audit.js — Atlas 2.0 W4 read-only raster storage audit',
        '',
        'Usage:',
        '  node scripts/atlas-raster-audit.js [--json] [--root <dir>]',
        '',
        'Read-only: only readdir/stat and TIFF header reads; never writes or converts.',
        'Scans $AGRI_SATELLITE_STORAGE_DIR, storage/satellite and the legacy',
        'pern-backend/storage/satellite root, plus known tile-cache directories.',
        '',
      ].join('\n'));
      process.exit(0);
    } else {
      process.stderr.write(`Unknown argument: ${a}\n`);
      process.exit(2);
    }
  }
  return opts;
}

function humanBytes(n) {
  if (!Number.isFinite(n)) return 'n/a';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
  return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${units[u]}`;
}

function safeReal(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

/** Recursively measure a directory without following symlinks. */
function measureDir(dir) {
  const result = { path: dir, exists: false, bytes: 0, files: 0, dirs: 0, newestMtime: null, error: null };
  let st;
  try {
    st = fs.lstatSync(dir);
  } catch {
    return result;
  }
  if (!st.isDirectory()) {
    result.error = 'not a directory';
    return result;
  }
  result.exists = true;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); }
    catch (e) { result.error = e.message; continue; }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      let lst;
      try { lst = fs.lstatSync(full); } catch { continue; }
      if (lst.isSymbolicLink()) continue; // never escape the tree
      if (lst.isDirectory()) { result.dirs += 1; stack.push(full); }
      else if (lst.isFile()) {
        result.files += 1;
        result.bytes += lst.size;
        if (!result.newestMtime || lst.mtimeMs > result.newestMtime) result.newestMtime = lst.mtimeMs;
      }
    }
  }
  return result;
}

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const COMPRESSION_NAMES = {
  1: 'none', 2: 'CCITT', 5: 'LZW', 7: 'JPEG-old', 8: 'Deflate/Adobe',
  32773: 'PackBits', 32946: 'Deflate/zlib-legacy', 50000: 'Zstd', 50001: 'WebP',
};
const SAMPLE_FORMAT = { 1: 'uint', 2: 'int', 3: 'float', 4: 'unknown' };

/** Read one TIFF IFD. Returns Map<tag, {type,count,values?}>. Best effort. */
function readIFD(fd, offset, endian) {
  const readU16 = (buf, pos) => endian === '<' ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos);
  const readU32 = (buf, pos) => endian === '<' ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos);

  const head = Buffer.alloc(2);
  fs.readSync(fd, head, 0, 2, offset);
  const count = readU16(head, 0);
  const table = Buffer.alloc(count * 12);
  fs.readSync(fd, table, 0, table.length, offset + 2);
  const tags = new Map();
  for (let i = 0; i < count; i += 1) {
    const b = i * 12;
    const tag = readU16(table, b);
    const type = readU16(table, b + 2);
    const n = readU32(table, b + 4);
    const typeSize = TYPE_SIZE[type] || 1;
    const total = typeSize * n;
    let valueBuf;
    if (total <= 4) {
      valueBuf = table.subarray(b + 8, b + 8 + total);
    } else {
      const off = readU32(table, b + 8);
      valueBuf = Buffer.alloc(total);
      fs.readSync(fd, valueBuf, 0, total, off);
    }
    const entry = { type, count: n, raw: valueBuf };
    if (type === 3 && n === 1) entry.scalar = readU16(valueBuf, 0);
    else if (type === 4 && n === 1) entry.scalar = readU32(valueBuf, 0);
    else if ((type === 3 || type === 4) && n > 1) {
      entry.values = [];
      for (let k = 0; k < n; k += 1) {
        entry.values.push(type === 3 ? readU16(valueBuf, k * 2) : readU32(valueBuf, k * 4));
      }
    }
    tags.set(tag, entry);
  }
  return tags;
}

function scalar(tags, id) {
  const e = tags.get(id);
  return e && typeof e.scalar === 'number' ? e.scalar : null;
}

/** Best-effort TIFF structure summary. Never throws out of auditTiff. */
function auditTiff(filePath, stat) {
  const info = {
    file: path.basename(filePath),
    bytes: stat.size,
    mtime: stat.mtime.toISOString(),
    tiff: null,
    sidecars: [],
  };
  for (const suffix of ['.ovr', '.aux.xml', '.msk']) {
    const side = `${filePath}${suffix}`;
    try {
      const st = fs.statSync(side);
      info.sidecars.push({ file: path.basename(side), bytes: st.size, mtime: st.mtime.toISOString() });
    } catch { /* absent */ }
  }
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(8);
    fs.readSync(fd, header, 0, 8, 0);
    const order = header.toString('ascii', 0, 2);
    if (order !== 'II' && order !== 'MM') {
      info.tiff = { error: 'not a TIFF (bad byte order)' };
      return info;
    }
    const endian = order === 'II' ? '<' : '>';
    const magic = endian === '<' ? header.readUInt16LE(2) : header.readUInt16BE(2);
    if (magic === 43) {
      info.tiff = { bigtiff: true, note: 'BigTIFF; IFD parse skipped by this audit' };
      return info;
    }
    if (magic !== 42) {
      info.tiff = { error: `unknown TIFF magic ${magic}` };
      return info;
    }
    const ifd0 = endian === '<' ? header.readUInt32LE(4) : header.readUInt32BE(4);
    const tags = readIFD(fd, ifd0, endian);

    const width = scalar(tags, 256);
    const height = scalar(tags, 257);
    const bits = scalar(tags, 258);
    const compression = scalar(tags, 259);
    const samples = scalar(tags, 277);
    const rowsPerStrip = scalar(tags, 278);
    const tileW = scalar(tags, 322);
    const tileH = scalar(tags, 323);
    const sampleFmt = scalar(tags, 339);

    // Internal overviews: GDAL writes reduced-resolution IFDs behind SubIFDs (330).
    const overviewDims = [];
    const sub = tags.get(330);
    if (sub) {
      let offsets = [];
      if (sub.count === 1 && typeof sub.scalar === 'number') offsets = [sub.scalar];
      else if (Array.isArray(sub.values)) offsets = sub.values;
      else if (sub.raw && sub.count > 1) {
        for (let k = 0; k < sub.count; k += 1) {
          offsets.push(endian === '<' ? sub.raw.readUInt32LE(k * 4) : sub.raw.readUInt32BE(k * 4));
        }
      }
      for (const off of offsets.slice(0, 16)) {
        try {
          const subTags = readIFD(fd, off, endian);
          const ow = scalar(subTags, 256);
          const oh = scalar(subTags, 257);
          if (ow && oh) overviewDims.push(`${ow}x${oh}`);
        } catch { /* one bad SubIFD must not fail the file */ }
      }
    }

    let dtype = null;
    if (bits != null) {
      const kind = SAMPLE_FORMAT[sampleFmt] || (bits === 32 ? 'float?' : 'uint?');
      dtype = samples && samples > 1 ? `${kind}${bits}x${samples}` : `${kind}${bits}`;
    }

    info.tiff = {
      width, height, dtype,
      compression: compression != null ? (COMPRESSION_NAMES[compression] || `code-${compression}`) : null,
      layout: tileW && tileH ? `tiled ${tileW}x${tileH}` : (rowsPerStrip ? `stripped rows=${rowsPerStrip}` : 'unknown'),
      internalOverviews: overviewDims.length,
      overviewDims,
      subIfdCount: sub ? sub.count : 0,
    };
    return info;
  } catch (e) {
    info.tiff = { error: e.message };
    return info;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

function main() {
  const opts = parseArgs(process.argv);

  const defaultRoots = [
    process.env.AGRI_SATELLITE_STORAGE_DIR,
    path.join(REPO_ROOT, 'storage', 'satellite'),
    path.join(REPO_ROOT, 'pern-backend', 'storage', 'satellite'),
  ].filter(Boolean);
  const roots = [];
  const seenRoots = new Set();
  for (const r of [...opts.roots, ...defaultRoots]) {
    const real = safeReal(r);
    if (!seenRoots.has(real)) { seenRoots.add(real); roots.push(real); }
  }

  const cacheCandidates = [
    process.env.ATLAS_TILE_CACHE_DIR,
    path.join(REPO_ROOT, 'storage', 'satellite', '.tile-cache'),
    path.join(REPO_ROOT, 'storage', 'tile-cache'),
    path.join(REPO_ROOT, 'pern-backend', 'storage', 'tile-cache'),
    path.join(REPO_ROOT, '.cache', 'atlas-tiles'),
  ].filter(Boolean);
  const cacheDirs = [];
  const seenCache = new Set();
  for (const c of cacheCandidates) {
    const real = safeReal(c);
    if (seenCache.has(real)) continue;
    seenCache.add(real);
    cacheDirs.push(measureDir(real));
  }

  const rootReports = [];
  const allRasters = [];
  for (const root of roots) {
    const report = { root, exists: false, rasters: [], otherFiles: 0, otherBytes: 0, error: null };
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
      report.exists = true;
    } catch (e) {
      report.error = e.code || e.message;
      rootReports.push(report);
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const full = path.join(root, ent.name);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      const isTiff = /\.(tif|tiff)$/i.test(ent.name);
      if (isTiff) {
        const rec = auditTiff(full, st);
        report.rasters.push(rec);
        allRasters.push({ ...rec, root });
      } else {
        report.otherFiles += 1;
        report.otherBytes += st.size;
      }
    }
    rootReports.push(report);
  }

  const totalBytes = allRasters.reduce((s, r) => s + r.bytes, 0);
  const mtimes = allRasters.map(r => Date.parse(r.mtime)).filter(Number.isFinite).sort((a, b) => a - b);
  const overviewCount = allRasters.reduce((s, r) => s + ((r.tiff && r.tiff.internalOverviews) || 0), 0);
  const sidecarCount = allRasters.reduce((s, r) => s + r.sidecars.length, 0);

  const result = {
    generatedAt: new Date().toISOString(),
    repoRoot: REPO_ROOT,
    readOnly: true,
    env: {
      AGRI_SATELLITE_STORAGE_DIR: process.env.AGRI_SATELLITE_STORAGE_DIR || null,
      ATLAS_TILE_CACHE_DIR: process.env.ATLAS_TILE_CACHE_DIR || null,
      PERN_AI_URL: process.env.PERN_AI_URL || null,
    },
    summary: {
      rootsScanned: roots.length,
      rasterFiles: allRasters.length,
      rasterBytes: totalBytes,
      rasterBytesHuman: humanBytes(totalBytes),
      oldestMtime: mtimes.length ? new Date(mtimes[0]).toISOString() : null,
      newestMtime: mtimes.length ? new Date(mtimes[mtimes.length - 1]).toISOString() : null,
      filesWithInternalOverviews: overviewCount,
      externalSidecars: sidecarCount,
      cacheDirsPresent: cacheDirs.filter(c => c.exists).length,
    },
    roots: rootReports,
    cacheDirs,
  };

  if (opts.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  const line = '='.repeat(96);
  process.stdout.write(`${line}\nAtlas 2.0 W4 — raster storage audit (READ-ONLY, no conversions)\n${line}\n`);
  process.stdout.write(`Repo: ${REPO_ROOT}\nGenerated: ${result.generatedAt}\n\n`);

  for (const rr of rootReports) {
    process.stdout.write(`ROOT ${rr.root}\n`);
    if (!rr.exists) { process.stdout.write(`  (missing: ${rr.error})\n\n`); continue; }
    process.stdout.write(`  GeoTIFFs: ${rr.rasters.length}   other files: ${rr.otherFiles} (${humanBytes(rr.otherBytes)})\n`);
    for (const r of rr.rasters) {
      const t = r.tiff || {};
      const struct = t.error
        ? `header-error: ${t.error}`
        : [
          t.width && t.height ? `${t.width}x${t.height}` : null,
          t.dtype,
          t.compression,
          t.layout,
          t.internalOverviews ? `ovr=${t.internalOverviews}[${(t.overviewDims || []).join(',')}]` : 'ovr=0',
        ].filter(Boolean).join(' | ');
      process.stdout.write(`  - ${r.file}\n`);
      process.stdout.write(`      ${humanBytes(r.bytes).padStart(9)}  mtime=${r.mtime}  ${struct}\n`);
      for (const s of r.sidecars) {
        process.stdout.write(`      sidecar: ${s.file} (${humanBytes(s.bytes)}, ${s.mtime})\n`);
      }
    }
    process.stdout.write('\n');
  }

  process.stdout.write(`${line}\nCACHE DIRECTORIES\n${line}\n`);
  for (const c of cacheDirs) {
    if (c.exists) {
      process.stdout.write(`  PRESENT ${c.path}\n    ${c.files} files, ${humanBytes(c.bytes)}, ${c.dirs} dirs` +
        (c.newestMtime ? `, newest ${new Date(c.newestMtime).toISOString()}` : '') + '\n');
    } else {
      process.stdout.write(`  absent  ${c.path}${c.error ? ` (${c.error})` : ''}\n`);
    }
  }

  process.stdout.write(`\n${line}\nSUMMARY\n${line}\n`);
  process.stdout.write(`  rasters: ${result.summary.rasterFiles} files, ${result.summary.rasterBytesHuman}\n`);
  process.stdout.write(`  mtime range: ${result.summary.oldestMtime || 'n/a'} -> ${result.summary.newestMtime || 'n/a'}\n`);
  process.stdout.write(`  internal overviews: ${overviewCount} file(s) with pyramids; external sidecars: ${sidecarCount}\n`);
  process.stdout.write(`  cache dirs present: ${result.summary.cacheDirsPresent}/${cacheDirs.length}\n`);
  process.stdout.write('\nNext: see docs/atlas2/RASTER_PIPELINE.md and docs/atlas2/benchmarks/RASTER_COLD_WARM.md\n');
}

main();
