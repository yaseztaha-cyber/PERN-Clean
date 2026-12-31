# Atlas 2.0 W4 — Raster Pipeline, Cold-Start Analysis & Target Architecture

Owner: **W4 Raster & Scientific Imagery Engineer**.
Date: 2026-12-31. Repo: `D:\YASEZ_HOME\projects\PERN-Clean` (only path touched).
Companion: [`benchmarks/RASTER_COLD_WARM.md`](benchmarks/RASTER_COLD_WARM.md)
(exact commands + 2026-12-31 probe log),
[`../../scripts/atlas-raster-audit.js`](../../scripts/atlas-raster-audit.js)
(read-only audit).

Evidence tags per Atlas 2.0 ledger rules:

- **[VERIFIED]** read directly from code/config/data or measured by W4 on 2026-12-31.
- **[DOC-EVIDENCE]** quoted from prior phase docs; not independently reproduced.
- **[PROPOSED]** design/recommendation; not implemented by W4.
- **[BLOCKED]** needs orchestrator/infra action (restart window, deps, deploy).

> W4 changed **no** route or service code. The only new files are this document,
> the benchmark record, and the read-only audit script. All integration changes
> below are specified for the orchestrator / a later implementation worker.

---

## 0. TL;DR (return summary)

### Current raster storage facts [VERIFIED]

- Rasters are **GeoTIFF files on local disk**, served by the Python sidecar
  **pern-ai** (FastAPI + rasterio/GDAL + Pillow), proxied by the Node backend.
  There is **no Node geo stack** (`sharp`/`gdal`/`geotiff` absent; only
  `chartjs-node-canvas` and `ioredis` in `pern-backend/package.json`).
- Canonical root: **`storage/satellite/`** (override
  `AGRI_SATELLITE_STORAGE_DIR`), resolved identically by Node
  (`pern-backend/services/sentinel2-processing.js:51-57`) and Python
  (`pern-ai/app/atlas/raster.py:28-38`). Legacy root
  `pern-backend/storage/satellite/` exists but is **empty** [VERIFIED].
- **29 `.tif` files, 94.2 MB total**, 2.35–3.63 MB each, mtimes
  2026-11-28 → 2026-12-28. Every file audited is **984×1125, 1 band,
  float32, EPSG:32636 (UTM 36N), nodata −9999, 256×256 tiled, DEFLATE
  (TIFF compression code 32946)**, with **zero internal overviews and no
  `.ovr`/`.aux.xml` sidecars**.
- The 29 files contain only **8 distinct SHA-256 contents** (groups of
  8/8/4/4/2/1/1/1) — the same clipped field product is stored under many
  observation/product ids. The DB has **23 `agri_field_index_observations`
  rows**; the 12 newest all carry absolute canonical `storagePath`, `sha256`,
  width/height and CRS in `metadata` jsonb [VERIFIED via read-only SELECT].
- **No tile cache exists anywhere** (no cache dirs, no mbtiles/ovr, no Redis
  tile keys). The only tile cache is an **in-process `functools.lru_cache`
  (512 entries)** inside the single pern-ai worker
  (`pern-ai/app/atlas/tiles.py:50`).
- Node stamps **`Cache-Control: no-store` on every `/api/` response**
  (`middleware/security-headers.js:44-49`), so browsers/Leaflet cannot store
  tiles either.
- Deployment caveat [VERIFIED from manifests]: `k8s/ai-deployment.yaml`
  mounts **no raster PVC** (only postgres/redis/mqtt have PVCs in
  `k8s/infrastructure.yaml`), and the image `CMD` binds port **8000**
  (`pern-ai/Dockerfile:32`) while the k8s Service/probes target **8013**.
  The raster path is therefore verified for the local Windows
  `run_server.py:8013` deployment only; k8s raster rollout is **[BLOCKED]**
  on shared storage + port alignment.

### Top 3 likely cold-start causes (ranked)

1. **Process cold boot + no warm-up/keep-alive.** The atlas router imports
   rasterio and the whole ML/analytics app at startup; fresh-process
   `import app.main` samples measured **~9–28 s** (11.86 s wall; 27.95 s
   cumulative under 79% host CPU with parallel workers; 9.0 s internal on a
   quieter repeat) [VERIFIED], and uvicorn does not bind until import finishes
   (`pern-ai/run_server.py:53`). After a reboot / Defender scan / under the
   full backend test suite this plausibly compounds to the documented
   **30–44 s first call** [DOC-EVIDENCE]. There is no startup warmer or
   keep-alive.
2. **Per-request DB connection + sync threadpool/GDAL convoy under tile
   bursts.** Every tile/metadata/preview opens a **new PostgreSQL connection**
   (`raster.py:286`); every tile opens the dataset; all endpoints are sync
   `def` in one uvicorn worker. Measured [VERIFIED]: 16 concurrent z14 tiles
   through Node took **2.7–3.5 s each vs ~0.1–0.2 s sequential**; even
   lru-warm tiles took ~1.0–1.2 s and DB-only `/fields` inflated ~8× under the
   same burst. A Leaflet viewport can request 30–120 tiles at once, and the
   120/min/IP limiter (`routes/atlas.js:9`) can then return 429s.
3. **No pyramids + no persistent/browser cache → repeated full-raster decode
   and zero reuse across restart/session.** No overviews means low-zoom tiles
   decompress nearly the whole raster; preview and metadata each read the
   entire band (preview reads it **twice**). The lru is lost on restart, Node
   has no disk cache, and `no-store` blocks browser caching. This is not the
   30 s root on these small files (single-request render is 0.1–0.8 s
   [VERIFIED]) but it is the dominant steady-state waste and a cold amplifier.

The often-suspected “first format conversion” and “temp files” are **largely
refuted for the serving path**: products are already GeoTIFF and tile/preview
rendering is in-memory `BytesIO`; temp files appear only during producer writes
(`sentinel2-processing.js:245-247`). See §6.3.

---

## 1. Scope and method

- Read: execution ledger, `routes/atlas.js`, all `pern-ai/app/atlas/*`,
  producer `services/sentinel2-processing.js`, security/rate-limit
  middleware, server mounts, frontend `EnvironmentalAtlas.tsx` + API client,
  tests, k8s/Docker manifests, prior phase reports.
- Measured (read-only): TIFF headers via rasterio + the audit script, DB
  `SELECT`s, live GET timing against the already-running local services, and
  fresh-process import/render timing. No service was restarted and no file
  outside W4 ownership was modified.
- The historical “>30 s cold / 0.4–1.5 s warm” figure was **not reproduced**
  in the current warm isolated session; it is quoted as prior evidence and
  reconciled in §6.

---

## 2. Current pipeline trace [VERIFIED]

### 2.1 Components

| Hop | Component | Evidence |
|---|---|---|
| Browser | Leaflet 1.9.4 `TileLayer` + React page | `pern-frontend/src/pages/EnvironmentalAtlas.tsx:375-377` |
| Node API | Express router `/api/atlas` | `pern-backend/server.js:665`; `routes/atlas.js` |
| Node middleware | security headers, compression, logger, CORS, rate limit | `server.js:117,161`; `security-headers.js:44-49`; `rate-limiter.js:24-73` |
| Python sidecar | FastAPI router prefix `/v1/atlas` | `pern-ai/app/main.py:23,38`; `app/atlas/api.py:12` |
| Render | rasterio + Pillow + numpy | `app/atlas/tiles.py`, `raster.py` |
| Metadata DB | PostgreSQL `agri_field_index_observations` | `raster.py:288-291` |
| Files | `storage/satellite/*.tif` | `raster.py:38`; `sentinel2-processing.js:56` |

Runtime config [VERIFIED `pern-backend/.env`]: `PERN_AI_URL=http://localhost:8013`,
`PERN_AI_TIMEOUT_MS=4000` (effectively unused by atlas routes — they pass
explicit timeouts, §2.4), `PORT=3101`, DB `pern_clean_dev@localhost:5432`.

### 2.2 Tile request — `GET /api/atlas/raster/:id/tile/:z/:x/:y`

```mermaid
sequenceDiagram
    participant L as Leaflet (browser)
    participant N as Node /api/atlas
    participant A as pern-ai FastAPI
    participant D as PostgreSQL
    participant F as GeoTIFF on disk
    L->>N: GET /raster/:id/tile/z/x/y
    N->>N: security headers (no-store), rate limit 120/min/IP
    N->>N: rasterIdGuard regex ^[A-Za-z0-9_-]+$
    N->>A: GET /v1/atlas/raster/:id/tile/z/x/y (60s AbortController)
    A->>D: NEW psycopg connect + SELECT observation by id
    D-->>A: metadata.storagePath (absolute)
    A->>F: resolve_storage_path + os.path.exists
    A->>F: rasterio.open; transform tile WGS84 bounds -> EPSG:32636
    A->>F: windowed read + bilinear out_shape (or full-raster decimation at low z)
    A->>A: colorize_tile -> RGBA -> PNG -> base64 (lru_cache 512)
    alt tile outside extent
        A-->>N: 204 No Content
        N-->>L: 204 empty (Leaflet shows no tile)
    else tile intersects
        A-->>N: 200 image/png (base64 decoded)
        N->>N: arrayBuffer() -> set Content-Type -> send()
        N-->>L: 200 image/png + no-store + ETag
    end
```

Numbered evidence:

1. **Route + guard + limiter**: `routes/atlas.js:152`; guard `:15-20`;
   limiter instance `:9` (`rateLimiter(60000, 120)`).
2. **Node → AI**: URL built by string concatenation
   (`atlas.js:157`); own 60 s timer (`:155`); `fetch` (`:158`). Node does
   **no** validation that z/x/y are integers or in range.
3. **204 contract**: upstream 204 is passed through with an empty body
   (`atlas.js:161`); non-OK upstream status is passed through with no body
   (`:162`); success buffers the whole PNG via `arrayBuffer()` (`:163`),
   sets only `Content-Type` (`:164`) and `res.send`s (`:165`); fetch
   exception/timeout → **503 empty** (`:166`); timer cleared in `finally`
   (`:167`).
4. **AI handler**: `api.py:70-84`. It re-fetches the observation from the DB
   for **every tile** (`:72`), checks file existence (`:76`), validates
   `0 ≤ z ≤ 18` and `x/y < 2^z` (`:78`), calls `render_tile` (`:80`),
   maps `None` → 204 (`:81-82`), otherwise decodes base64 and returns
   `Response(..., media_type="image/png")` with **no cache headers**
   (`:83-84`).
5. **Observation lookup**: `fetch_observation` opens a **new psycopg
   connection per call** (`raster.py:286`), selects by primary key
   (`:288-291`), closes (`:293`), parses `metadata` jsonb and resolves the
   file path (`:298-304`).
6. **Path containment**: `resolve_storage_path` (`raster.py:51-79`) accepts
   the recorded path only if realpath stays inside the canonical root or the
   legacy root (`:47-48,68`), else falls back to `<root>/<basename>`
   (`:71-76`); a contained-but-missing path is returned so the caller emits
   “raster file not found” (`:77-79`).
7. **Render**: `render_tile` is an `@lru_cache(maxsize=512)` function of
   `(storage_path, z, x, y, size=256)` (`tiles.py:50-51`). On a miss it
   opens the dataset (`:52`), transforms the WGS84 XYZ tile bounds into the
   source CRS (`:56-60`), intersects with raster bounds (`:64-70`), computes
   the sub-rectangle placement so partial tiles are not stretched
   (`:75-82`), reads the window with bilinear resampling into the target
   sub-size (`:83-86`), composites onto a 256×256 float canvas
   (`:87-90`), colorizes (`:91`), encodes PNG and base64 (`:92-94`).
   Tiles fully outside the raster still pay DB lookup + `rasterio.open` +
   `transform_bounds` before returning `None` (`:52-70`).

### 2.3 Metadata and preview traces

- **Metadata** `GET /raster/:id/metadata` → Node `atlas.js:130-133`
  (60 s timeout) → AI `api.py:15-34` → `read_metadata` (`raster.py:212-235`):
  opens the file, reprojects bounds to WGS84 (`:216`), **reads the entire
  band** (`:219`), computes min/max/mean/median/std/percentiles and a 16-bin
  histogram over valid pixels (`:221`, `_pixel_stats` `:181-209`). The
  response also embeds observation provenance (`api.py:24-33`).
- **Preview** `GET /raster/:id/preview?max_size=512` → Node
  `atlas.js:135-141` (clamps `max_size` to 64–1024, default 512; 120 s
  timeout) → AI `api.py:37-60`: `render_png` (`raster.py:266-280`) opens and
  reads the **whole band** (`:268`), stride-subsamples with
  `arr[::scale, ::scale]` (`:273-275`, nearest-neighbor decimation),
  colorizes and PNG/base64-encodes; then the handler calls `read_metadata`
  **again** (`api.py:47`), i.e. a second full-band read + histogram. The
  ~325 KB JSON carries `png_base64` plus stats/bounds.
- **Difference** `GET /raster/difference?obs_1=&obs_2=` → Node
  `atlas.js:143-150` (180 s) → AI `api.py:63-68` →
  `difference.compute_difference` (`difference.py:47-129`): **two full-band
  reads** (`:56-57`, `_load_array` `:37-44`), exact-grid compatibility
  (`grid.py:37-52`: CRS/shape/transform/resolution/origin/bounds must all
  match), common-valid mask, full-array subtraction + stats, stride
  downsample and a diverging PNG. No raster id guard is applied (no `:id`
  param); inputs are query ids passed to the same DB lookup.

### 2.4 Cross-cutting behavior

- **Timeouts**: AI fetch helper default 15 s (`atlas.js:11,22-30`), but
  metadata/preview/difference pass 60/120/180 s explicitly; tiles hard-code
  60 s (`:155`). The global `PERN_AI_TIMEOUT_MS=4000` from `.env` does **not**
  govern these routes [VERIFIED by code path].
- **Rate limit**: one limiter `120 requests / 60 s / IP` is applied to every
  atlas route (`atlas.js:9`; key `ratelimit:<ip>:60000:120`,
  `rate-limiter.js:29-33`). Redis is used when available, in-memory otherwise.
- **Auth**: `/api/atlas` is mounted without `authenticateToken`
  (`server.js:665`; no atlas match in `middleware/auth*`), and W4 curl probes
  without any token returned 200 [VERIFIED]. Tiles are therefore public
  read-only raster products in the current deployment — relevant to shared
  caching (§7.6).
- **Security headers**: `enhancedSecurityHeaders` is mounted globally
  (`server.js:117`) and sets `Cache-Control: no-store, no-cache,
  must-revalidate, proxy-revalidate`, `Pragma: no-cache`, `Expires: 0`,
  `Surrogate-Control: no-store` for every `/api/` path except `/health`
  (`security-headers.js:44-49`). The generic no-store behavior is locked by
  `__tests__/security-middleware.test.js:38-42`.
- **Compression**: global `compression()` (`server.js:161`); observed tile
  responses carry no `Content-Encoding` (PNG already compressed) [VERIFIED
  headers].
- **Frontend client**: JSON calls use a 30 s timeout with **2 retries and no
  backoff**, including on `AbortError` (`pern-frontend/src/lib/api-client.ts:73-74,108-116`).
  Leaflet tile requests bypass this client (native image loading).

---

## 3. Raster storage and product facts

### 3.1 On-disk inventory [VERIFIED 2026-12-31]

| Fact | Value | Evidence |
|---|---|---|
| Canonical root | `D:\YASEZ_HOME\projects\PERN-Clean\storage\satellite` | `raster.py:38`; `sentinel2-processing.js:56` |
| Env override | `AGRI_SATELLITE_STORAGE_DIR` (read by both services) | `raster.py:35-38`; `sentinel2-processing.js:52-53`; `.env.example:16-18` |
| Legacy root | `pern-backend\storage\satellite` (exists, empty) | `raster.py:41-44`; W4 directory listing |
| Raster count / size | 29 `.tif` / 98,772,647 B (94.2 MiB) | audit script + `Get-ChildItem` |
| File size range | 2,351,xxx–3,803,557 B (2.35–3.63 MB) | directory listing |
| mtime range | 2026-11-28 12:01 → 2026-12-28 22:03 UTC | audit script |
| Format | GTiff classic, 984×1125, 1 band, float32 | audit IFD parse + rasterio |
| CRS / nodata | EPSG:32636 / −9999.0 | rasterio; producer `CALCULATION_METHOD` `sentinel2-processing.js:25` |
| Tiling / compression | 256×256 blocks, DEFLATE (tag 259 = 32946 legacy zlib code) | audit + rasterio `block_shapes/compression` |
| Overviews | **0 internal SubIFDs, 0 `.ovr`/`.aux.xml`** | audit; rasterio `.overviews(1) == []` |
| Content uniqueness | **8 distinct SHA-256** among 29 files (8,8,4,4,2,1,1,1) | `Get-FileHash` grouping |
| Manifest | `MANIFEST.sha256` (13 lines, 5 unique hashes; predates 12-28 products) | storage dir |
| Git policy | `storage/satellite/*` ignored except `.gitkeep`/`MANIFEST.sha256` | `.gitignore` |
| Tile cache dirs | none of `.tile-cache`, `storage/tile-cache`, `pern-backend/storage/tile-cache`, `.cache/atlas-tiles` exist | audit script |

The audit reproduces this table read-only:

```powershell
node scripts/atlas-raster-audit.js            # human report
node scripts/atlas-raster-audit.js --json     # machine-readable
node --check scripts/atlas-raster-audit.js    # syntax gate (clean)
```

### 3.2 Database provenance [VERIFIED read-only SELECT]

- Table `agri_field_index_observations`; 23 rows total; NDVI products keyed by
  product id (e.g. `s2-field-001-S2A_..._T36RTU_...`).
- `metadata` jsonb contains `storagePath` (absolute, currently all inside the
  canonical root), `fileName`, `sha256`, `width`, `height`, `crs`, `bounds`,
  `provider`, `timeRange`, `processingVersion`, quality fields
  (`sentinel2-processing.js:275-296`).
- Producer upsert is idempotent on `(field_id, acquisition_id, index_type)`
  (`sentinel2-processing.js:298-316`); an existing valid-TIFF file is reused
  without re-download (`:234-239`).

### 3.3 How files are produced (context for cache invalidation)

Sentinel Hub Process API bytes → validate TIFF magic
(`sentinel2-processing.js:91-94,244`) → atomic
`<id>.<pid>.<ts>.tmp` + `rename` (`:245-247`) → SHA-256 of the final file
(`:250-251`) → pern-ai stats call (`:264`, `fetchRasterStats` `:127-145`,
30 s timeout) → observation upsert with metadata (`:298-316`). Products are
therefore **immutable once written** for a given product id; reprocessing
creates a new acquisition/product id. This is a strong basis for immutable
tile caching keyed by product id + content hash.

### 3.4 Deployment caveats [VERIFIED manifests; k8s impact BLOCKED]

- `pern-ai/Dockerfile:18-23` copies only `app/` and `models/` — no rasters;
  `CMD` is `uvicorn app.main:app --port 8000` (`:32`).
- `k8s/ai-deployment.yaml` sets no command/args/env, declares port/probes
  **8013** (`:42-57`), `replicas: 1` (`:20`), and no volume mounts.
- `k8s/infrastructure.yaml` PVCs are only `pgdata`, `redisdata`,
  `mosquittodata`. There is **no shared raster/tile volume**.
- Consequence: the k8s manifests as written would (a) serve no raster files
  and (b) probe 8013 against a container listening on 8000. Local Windows
  development (`npm run dev:ai` → `run_server.py:8013`) is the only verified
  raster environment. Any multi-replica target architecture also needs a
  shared cache/object store (§7).

---

## 4. Rendering semantics, CRS and color contracts

### 4.1 Geometry / CRS

- Source grid: EPSG:32636, ~10 m pixels, north-up, float32
  (`sentinel2-processing.js:25`; rasterio `res ≈ (9.99, 10.00)`).
- XYZ tile bounds are computed in WGS84 Web Mercator tiling scheme
  (`tiles.py:16-23`) and transformed to the source CRS for windowing
  (`tiles.py:58`). Pixels are **not warped to EPSG:3857**; the source window
  is resampled into the tile sub-rectangle. At this field’s scale (~10 km,
  lat 30°) the UTM↔Mercator scale difference is small, but this is an
  approximation, not a true Web-Mercator reprojection [PROPOSED improvement:
  `rasterio.warp.WarpedVRT` to 3857 or a real tile server — §7.3].
- Native resolution (~10 m) corresponds to roughly **z14** at latitude 30°
  (Web Mercator ground resolution ≈ `156543.03·cos(30°)/2^z` → ~8.3 m at
  z14, ~4.1 m at z15). z11–z13 heavily downsample (without overviews),
  z15–z18 upsample; the AI hard-caps z at 18 (`api.py:78`).

### 4.2 No-data, units and statistics

- No-data is the source tag when present, else −9999
  (`raster.py:220`, `tiles.py:54`, `difference.py:40`). Invalid/non-finite
  pixels become transparent; tile alpha is **200** for valid pixels
  (`tiles.py:43`) while preview alpha is **255** (`raster.py:261`).
- NDVI is a dimensionless index in [−1, 1]; stats are computed only over
  finite, non-nodata pixels (`raster.py:181-209`). Difference values are
  clipped to ±0.5 **only for display coloring** (`difference.py:22`); stored
  stats use unclipped differences.
- The tile/preview PNGs are visualization products; the float32 source and
  the metadata stats remain the scientific record. Any future tile cache must
  key the colorization version separately from the data.

### 4.3 Color-ramp fragmentation (contract defect to fix) [VERIFIED]

There are **four different NDVI colorizations** in the Python service, and the
live legend matches only one:

| Surface | Ramp | Alpha | Evidence |
|---|---|---:|---|
| Atlas preview (`/preview`) | 5-stop brown(139,69,19)→yellow(255,255,0)→green(173,255,47)→(34,139,34)→dark(0,100,0) | 255 | `raster.py:162-178,242-263` |
| Atlas XYZ tiles | Diverging brown→**white**→green (different formula; 0 maps to white) | 200 | `tiles.py:26-45` |
| Difference PNG | Diverging brown→white→green clipped ±0.5 | 255 | `difference.py:18-34` |
| Processing PNG (`/v1/agriculture/raster-to-png`) | Red(165,0,38)→yellow→green(0,109,44) | — | `app/ml/agri_raster.py:8-16` |
| Frontend legend | `#8b4513 → #ffff00 → #006400` | — | `map-layer-registry.js:13` |

Consequence: the map tiles do not match the legend or the preview ramp (e.g.
NDVI 0 is yellow in preview/legend but translucent white in tiles). The
target contract in §7.8 unifies this.

### 4.4 Preview is fetched but not painted on the Atlas page [VERIFIED]

`EnvironmentalAtlas.tsx` calls `/preview` on observation selection
(`:264-271`, triggers at `:491` and `:536`) but renders only its stats in the
Inspector (`:544-552`); `raster.png_base64` is never used in JSX. The map
imagery comes solely from the `TileLayer` (`:375-377`). The only rendered
base64 image on this page is the **difference** result (`:593-594`).
(Agriculture.tsx separately renders its own NDVI preview at `:1808`.) This
means the expensive preview call currently functions as a metadata+stats
call — relevant to the progressive-preview plan (§7.5).

---

## 5. Caching today [VERIFIED]

| Layer | Mechanism | Key / scope | Persistent? | Shared? |
|---|---|---|---|---|
| AI tile render | `functools.lru_cache(maxsize=512)` on `render_tile` | `(abs_path,z,x,y,256)` | No (process memory) | No (1 worker; lost on restart) |
| AI metadata/preview/diff | none — full reads every call | — | No | No |
| AI DB access | none — new connection per call | — | No | No |
| Node tile proxy | none — buffers and forwards every call | — | No | No |
| Node HTTP cache headers | global `no-store` on `/api/*` | — | — | actively forbids browser/CDN cache |
| Express ETag | weak ETag generated on `res.send` | body-derived | — | unusable while `no-store` |
| Browser/Leaflet | in-memory tile elements only; HTTP cache disabled by `no-store` | — | No | per tab |
| Source-health | `source-health-cache` TTL 60 s + inflight dedupe | field id | In-memory | Node process only (`source-health-cache.js:9`) |
| Rate-limit store | Redis when available else memory | IP+window | Redis yes | yes for counters only |
| GeoTIFF overviews | none | — | — | — |
| Disk tile cache | none | — | — | — |

Operational note: the AI launcher already sets `GDAL_CACHEMAX=64` MB,
`GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR` and selects the Windows Selector
event loop because the default IOCP accept path died under sustained
rasterio/GDAL threadpool load (`run_server.py:1-20`). That comment is direct
evidence of prior concurrency instability in this exact path.

---

## 6. Performance evidence and root-cause analysis

### 6.1 Measured 2026-12-31 (warm service) — summary [VERIFIED]

Full table and exact commands:
[`benchmarks/RASTER_COLD_WARM.md`](benchmarks/RASTER_COLD_WARM.md).

- Sequential single requests: health 6 ms; DB-only fields 116 ms; metadata
  289 ms; preview 646–761 ms; tiles 106–339 ms (repeat same tile ~3× faster
  via lru); outside tile 124 ms; Node proxy overhead negligible (~120–130 ms
  total for a warm tile).
- 16-way concurrent burst: Node z14 block wall 3.49 s with **per-request
  2.72–3.46 s**; direct-AI lru-warm z14 still 1.03–1.87 s; DB-only
  `/fields ×16` p50 0.94 s vs 0.12 s sequential.
- Fresh Python process (OS file cache warm): rasterio import 1.70–3.08 s;
  full `import app.main` **~9–28 s across three samples** (11.86 s wall;
  27.95 s cumulative under host contention; 9.02 s internal on repeat);
  first DB connect 0.69 s (later 0.13 s); metadata 0.31–0.81 s; preview
  0.25–0.39 s; tile 0.08–0.13 s; raster-only path total ~3.4 s when idle.
  Host CPU was ~79% with 7 node + 4 python processes during the slow sample,
  i.e. shared-worker contention is itself a cold-start factor.

Historical [DOC-EVIDENCE]: >30 s cold vs 0.4–1.5 s warm
(`docs/phase10/W2_PROGRESS.md:39`); 44 s first call vs 0.4–2 s warm
(`docs/phase11/PHASE_11_STAGE_2_REPORT.md:167-168`); source-health cold
timeouts (`docs/phase9/W7_PROGRESS.md:30-33`).

Reconciliation: the raster decode itself is not 30 s on these 3.6 MB files.
The historical number most plausibly compounds **service boot/import + first
DB/OS initialization + concurrent test/viewport load on the single worker +
external source-health fan-out**, with frontend/backend timeouts and retries
turning queueing into visible 30–44 s failures. A restart-cold run (Method D in
the benchmark doc) is **[BLOCKED]** on the orchestrator.

### 6.2 Hypotheses ranked

| # | Hypothesis | Likelihood for >30 s cold | Evidence today | Confirmation |
|---|---|---|---|---|
| H1 | Full-app cold import/boot + no warmer; requests queue before/while app is ready; Defender/disk cold amplifies | **High** | `import app.main` 9–28 s across samples [VERIFIED]; uvicorn binds after import; no lifespan/warmup; docs say “after restart” | §6.3 H1 commands |
| H2 | Per-tile new DB connections + sync threadpool/GDAL convoy + rate limiting under Leaflet bursts | **High (esp. under test/viewport load)** | 16-burst 10–20× inflation; DB-only burst 8×; new conn per tile; 120/min limiter | §6.3 H2 |
| H3 | No overviews + no persistent/browser cache; repeated full-band reads; lru lost on restart | **Medium (amplifier; dominant steady-state waste)** | 0 overviews; preview double full read; no-store; no disk cache | §6.3 H3 |
| H4 | External AI/source-health dependency and timeout/retry amplification | **Medium for atlas; High for source-health 35–44 s** | source-health awaits Open-Meteo/Soil/ WaPOR with no fetch timeouts; FE 30 s ×3 retries; Node 60–180 s | §6.3 H4 |
| H5 | Cold OS file cache / first GDAL-PROJ init / Windows Defender scan | **Low-Medium** | first DB conn 0.69 vs 0.13 s; rasterio import 1.7 s; host is Windows | §6.3 H5 |
| H6 | “First format conversion” or temp-file cleanup on the request path | **Refuted as stated** | serving is decode→PNG in BytesIO; temp files only in producer write path | §6.3 H6 |
| H7 | Path resolution fallback to missing/network drive | **Low today** | all 23 DB paths canonical and existing; fallback code exists for legacy rows | §6.3 H7 |

### 6.3 Confirmation commands and proposed log points

All commands are read-only. Run from repo root unless noted.

**H1 — boot/import and readiness**

```powershell
# Warm-disk import cost in a throwaway process (does not touch the service)
$env:PYTHONDONTWRITEBYTECODE='1'
Measure-Command { & ".\pern-ai\.venv\Scripts\python.exe" -B -c "import sys; sys.path.insert(0,'pern-ai'); import app.main" }

# What the running process has loaded / its start time
Get-CimInstance Win32_Process -Filter "ProcessId=17268" | Select-Object CommandLine, CreationDate
Get-Process -Id 17268 | Select-Object StartTime, CPU, WorkingSet64
```

For the true cold number, orchestrator runs Method D in
[benchmarks/RASTER_COLD_WARM.md](benchmarks/RASTER_COLD_WARM.md) (restart
`:8013`, poll `/health`, immediately run the sequence). Proposed log point
**[PROPOSED]**: in `run_server.py`/`app/main.py` log
`import_complete_ms`, and add a startup warm-up that runs one
`read_metadata` + one `render_tile` for the newest observation (guarded by an
env flag and a DB-existence check) so the first user does not pay init.

**H2 — DB connection and concurrency convoy**

```powershell
# While a burst runs (benchmark Method B), watch Postgres connections:
& ".\pern-ai\.venv\Scripts\python.exe" -B -c "import sys; sys.path.insert(0,'pern-ai'); from app.atlas.raster import database_url; import psycopg; c=psycopg.connect(database_url()); cur=c.cursor(); cur.execute(\"select state,count(*) from pg_stat_activity where datname=current_database() group by 1\"); print(cur.fetchall()); c.close()"

# Rate-limit headers during a burst
curl.exe -s -D - -o NUL "http://127.0.0.1:3101/api/atlas/raster/<obs>/tile/14/9602/6754" | Select-String "X-RateLimit|HTTP/"
```

Proposed log points **[PROPOSED]** in `api.py`/`tiles.py` (or a small timing
wrapper): `db_ms`, `open_ms`, `warp_ms`, `read_ms`, `encode_ms`,
`cache=hit|miss`, plus a `Server-Timing` response header; and a counter for
open psycopg connections. Confirm whether the Node global fetch pool or the
AI threadpool (default 40 tokens) is the queueing point by repeating the burst
direct-to-`:8013` vs via `:3101` (already scripted in the benchmark doc).

**H3 — overviews / repeated reads / cache headers**

```powershell
# Overview + block audit (already encoded in the audit script)
node scripts/atlas-raster-audit.js

# Preview twice: identical latency proves no server-side preview cache
$obs='<obs-id>'
1..2 | % { Measure-Command { curl.exe -s -o NUL "http://127.0.0.1:8013/v1/atlas/raster/$obs/preview?max_size=512" } | Select-Object TotalSeconds }

# Response cache posture
curl.exe -s -D - -o NUL "http://127.0.0.1:3101/api/atlas/raster/$obs/tile/13/4802/3378" | Select-String "Cache-Control|ETag|Surrogate"
```

Proposed confirmation: time `src.read(1)` full-band vs windowed read in a
throwaway script; compare with an overview-enabled copy **in temp storage**
(never overwrite originals) to quantify the pyramid win.

**H4 — external fan-out and retry amplification**

```powershell
# source-health cold/warm (60 s cache; wait >60 s between cold samples)
Measure-Command { curl.exe -s "http://127.0.0.1:3101/api/agriculture/fields/field-001/source-health" }
curl.exe -s "http://127.0.0.1:3101/api/agriculture/fields/field-001/source-health"
```

Inspect the awaited external/self calls in
`routes/agriculture.js:1316-1382` (Open-Meteo fetch at `:1320` has **no
timeout**; soil `:1332` and WaPOR `:1358,1363` self-HTTP calls have no
explicit timeout; only the AI health probe is capped at 5 s `:1380`).
Proposed **[PROPOSED]**: per-source timing in the response/logs and
`AbortSignal.timeout(...)` on every outbound call; align the frontend preview
timeout/retries with the server budget (or stop auto-retrying aborted
previews).

**H5 — OS/Defender cold**

```powershell
Get-MpPreference | Select-Object -ExpandProperty ExclusionPath
# Compare first vs second fresh-process read after a reboot (or after copying
# a raster to a new name to defeat the standby cache is NOT recommended on the
# shared tree; use a temp copy under %TEMP%).
```

**H6 — conversion/temp-file refutation**

- Tile/preview/difference paths contain no file writes: only `BytesIO`
  (`raster.py:278`, `tiles.py:92`, `difference.py:111`) [VERIFIED].
- The only `.tmp` writes are producer-side atomic downloads
  (`sentinel2-processing.js:245-247`). No conversion runs on GET.

**H7 — path resolution**

```powershell
# List stored paths and test existence/realpath containment (read-only SQL
# via the benchmark probe pattern). W4 sampled the 12 newest rows: all are
# canonical and exist [VERIFIED]; the remaining older rows were not all
# re-checked, though the live agri-atlas test still resolves a 2024 composite.
```

---

## 7. Target architecture [PROPOSED]

Goals: keep the public XYZ contract and visual behavior stable; make tiles
fast on first pan after restart; preserve scientific fidelity; make cache
invalidation and color semantics explicit; scale beyond one worker later.

### 7.1 Principles

1. **Contract first**: `GET /api/atlas/raster/:id/tile/:z/:x/:y` keeps the
   same path, 200 `image/png` / 204 empty / 4xx-5xx semantics and the same
   id grammar. No frontend URL break.
2. **Cache at the edge, pyramid at the source, COG for scale-out.**
3. **Never mutate original products**: optimizations are sidecars/new files
   or new product versions; originals remain the provenance record and
   checksummed inputs.
4. **Visualization is versioned separately from data** (ramp version + render
   version in every cache key).
5. **Degrade honestly**: cache/COG/AI failures fall back to today’s on-the-fly
   render; tiles outside extent stay 204, never blank PNGs.

### 7.2 Target data flow

```mermaid
flowchart LR
    B[Leaflet] -->|XYZ + optional ?v=sha12| N[Node /api/atlas]
    N --> C{Persistent tile cache<br/>id+z+x+y+ramp+render}
    C -->|hit| H[PNG/204 + immutable headers + X-Cache HIT]
    C -->|miss| A[pern-ai render]
    A --> P[(Pyramided COG / .ovr<br/>storage/satellite)]
    A --> D[(PostgreSQL metadata)]
    A -->|PNG bytes| N
    N -->|atomic write| C
    N --> H
    B -->|first selection| PV[Preview/thumbnail<br/>progressive placeholder]
    PV --> N
```

### 7.3 COG + overviews + HTTP range

- Current source is already 256×256 tiled DEFLATE but **lacks overviews**.
  Two compatible optimizations, in increasing order of change:
  1. **External overviews (least invasive)**: generate `<file>.tif.ovr`
     (levels 2/4/8/16, average resampling) next to each product using
     rasterio/GDAL Python API (the venv ships GDAL 3.12.2 via rasterio but
     no `gdaladdo`/`osgeo` CLI [VERIFIED]). GDAL/rasterio picks up `.ovr`
     automatically; the original file is untouched.
  2. **COG copies**: write `<stem>.cog.tif` with the COG driver
     (`BLOCKSIZE=256`, `COMPRESS=DEFLATE` or `ZSTD`, overviews
     auto-generated), verify pixel/checksum equivalence and metadata, then
     point new reads at the COG via a metadata flag / resolution order.
     Keep the original as fallback.
- **HTTP range** matters in two distinct places — do not conflate them:
  - GDAL reading a COG from object storage/HTTP uses range requests
    (`/vsicurl/...`); local-disk COG/`.ovr` needs no HTTP.
  - Browser→Node XYZ responses are small rendered PNGs; they do **not** need
    range support. Range becomes relevant to clients only if a future
    tile server (e.g. titiler) serves COG tiles or raw COG bytes directly.
- A future titiler/COG tile service could replace `tiles.py` while preserving
  the Node route as the stable gateway; that is a later W4/infra decision,
  not required for the cache plan.
- Also consider `WarpedVRT` to EPSG:3857 inside `render_tile` so tiles are
  true Mercator resamples rather than source-grid linear placement (§4.1).

### 7.4 Persistent XYZ tile cache keyed by raster id + z (+ version)

- **Logical key** (independent of storage layout):
  `rasterId / z / x / y / size / format / rampId / rampVersion / renderVersion / sourceSha256Prefix`.
  The URL stays unchanged; version dimensions live in the cache key and
  response metadata.
- **Disk layout proposal** under a new managed root
  `storage/atlas-tiles/` (gitignored; env `ATLAS_TILE_CACHE_DIR` override —
  the audit script already recognizes this path):

  ```text
  storage/atlas-tiles/v1/<obsId>/<z>/<x>/<y>.png
  storage/atlas-tiles/v1/<obsId>/<z>/<x>/<y>.204      # empty-extent marker
  storage/atlas-tiles/v1/<obsId>/_meta.json           # sha, ramp, z-range, bounds
  storage/atlas-tiles/tmp/<uuid>.tmp                  # atomic writes + rename
  ```

- Writes are atomic (tmp + rename, mirroring the producer pattern
  `sentinel2-processing.js:245-247`); readers never see partial PNGs.
- Cache **only 200 image/png and 204**; never cache 4xx/5xx. 204 markers are
  safe because extent is immutable for a product id.
- Capacity: LRU by atime/mtime with a high-water quota (e.g. 2 GiB default,
  env-configurable); evict whole `obsId` directories. Estimated footprint:
  one field pyramid z11–16 ≈ 1+4+9+36+120+418 ≈ **588 tiles**; all 23 obs
  ≈ 13.5k tiles (~0.7–1.2 GB at observed 14–104 KB/tile), but content
  dedup (8 unique hashes) reduces unique pyramids to ~4.7k tiles /
  ~0.3–0.4 GB if the cache is content-addressed.
- **Two implementation locations** [PROPOSED; orchestrator chooses]:
  - **Node edge cache (recommended first)**: new
    `pern-backend/services/atlas-tile-cache.js`; hook inside the existing
    `/tile` handler before the AI fetch (`atlas.js:152-168`). Benefits:
    removes AI fetch **and** DB connect on hit, survives AI restarts,
    centralizes headers/quota, works with one AI worker. Must run before or
    independently of the 120/min limiter so cache hits do not consume
    upstream quota (or give tile GETs a dedicated higher limiter).
  - **Python cache**: persist rendered PNGs next to the lru in `tiles.py`;
    helps direct `:8013` and tests but not the DB-connection cost on hits
    unless the observation lookup is also cached (see below).
- **Cache the observation lookup**: add a short-TTL (e.g. 60–300 s)
  id→`{storagePath, sha, bounds, nodata}` cache in `fetch_observation`
  (or have Node pass a content version). This removes the per-tile Postgres
  connection storm even on cache misses. A small psycopg pool is the more
  robust variant.
- Multi-worker/k8s: local disk cache is per node; with `replicas > 1` use a
  shared PVC (ReadWriteMany) or Redis/object storage; the current k8s
  manifests need the raster + cache volume first (§3.4).

### 7.5 Progressive preview, then tiles

The frontend already downloads a 512 px preview on selection but does not
paint it (§4.4). Proposed UX [PROPOSED]:

1. On observation select, call `/metadata` for the Inspector facts (cheap
   relative to preview today? metadata still does a full read — add stats
   caching) and `/preview?max_size=512` for imagery.
2. Show the preview as a georeferenced `ImageOverlay` using
   `bounds_wgs84` immediately (or a plain `<img>` placeholder in the panel),
   giving sub-second visual feedback.
3. Mount the XYZ `TileLayer`; remove/hide the preview overlay on
   `load`/first tile or keep it as the underlay until tiles cover it.
4. Add Leaflet `keepBuffer`/`updateWhenIdle` tuning and a tile-error fallback
   that keeps the preview visible instead of blank map.
5. Later, add a tiny persistent **thumbnail** (e.g. 256 px WebP) generated at
   prewarm time for timeline cards.

### 7.6 HTTP caching, versioning and the no-store conflict

- Today the global middleware forces `no-store` on tiles
  (`security-headers.js:44-49`), and its generic behavior is test-locked
  (`security-middleware.test.js:38-42`). Tile-specific override is still
  possible because the route sets headers after middleware; the route must
  also overwrite `Pragma`/`Expires`/`Surrogate-Control`. Coordinate with the
  security owner and add a tile-cache header test [PROPOSED].
- Recommended policy:
  - **Phase 1 (no URL change)**: tiles get
    `Cache-Control: private, max-age=300, must-revalidate` plus a strong
    `ETag` (content hash + render version); Node handles conditional
    requests/304. Metadata/preview keep `no-store` or short private caching.
  - **Phase 2 (versioned URL)**: frontend requests
    `/tile/...?v=<metadata.sha256.slice(0,12)>-r<rampVersion>`; when `v`
    matches the immutable product, respond
    `Cache-Control: public, max-age=31536000, immutable` and
    `Surrogate-Control` accordingly. The query does not change the route
    contract (Express path params unchanged; AI URL ignores unknown query).
  - Never mark 204/4xx/5xx immutable; 204 extent markers may use a moderate
    TTL or immutable when versioned.
- Because products are public read-only NDVI in this deployment (§2.4),
  shared caching is acceptable; if tenant-scoped rasters appear later,
  switch to `private` and key on authorization context.

### 7.7 No-data, CRS and unit preservation (non-negotiables)

- Keep source float32 values and nodata/NaN semantics; colorization remains
  display-only. Do not resample the scientific record into uint8.
- Preserve EPSG:32636 metadata and WGS84 bounds in `/metadata`; if tiles move
  to WarpedVRT/3857, keep reporting native CRS/transform/stats from the
  source.
- Keep the exact-grid compatibility rule for difference
  (`grid.py:37-52`); any resampling tolerance must be an explicit, tested
  relaxation, not silent.
- Carry units/legend metadata from the registry (`units: 'index -1..1'`,
  `map-layer-registry.js:13`) and include them in `/metadata` responses.
- Add tests that assert transparent pixels for nodata and that stats are
  unchanged by tile-cache/COG conversion (compare against current values,
  e.g. mean ≈ 0.1546 and coverage ≈ 96.85% for the 2026-12-28 field-001
  product measured by W4).

### 7.8 Color ramp contract

Define one versioned descriptor, e.g.:

```json
{
  "id": "ndvi-brown-yellow-green",
  "version": "1.0.0",
  "domain": [-1, 1],
  "stops": [
    {"v": -1.0, "rgba": [139, 69, 19, 255]},
    {"v":  0.0, "rgba": [255, 255, 0, 255]},
    {"v":  0.2, "rgba": [173, 255, 47, 255]},
    {"v":  0.5, "rgba": [34, 139, 34, 255]},
    {"v":  1.0, "rgba": [0, 100, 0, 255]}
  ],
  "nodata": [0, 0, 0, 0],
  "validAlpha": 255,
  "note": "Display-only; NDVI is dimensionless [-1,1]."
}
```

- Use it for preview **and** tiles (replace the diverging white-zero tile
  formula or explicitly version that as a different ramp id and update the
  frontend legend to match). Align `agri_raster.NDVI_RAMP` or mark it a
  separate product ramp.
- Expose `color_ramp` + `render_version` in `/metadata` and in cache
  `_meta.json`; include them in the cache key. Changing colors must produce
  new cache entries, never stale tiles.
- Keep the frontend legend stops in `map-layer-registry.js:13` in sync via a
  shared constant or a metadata-driven legend [PROPOSED].

### 7.9 Metadata endpoint additions [PROPOSED]

Additive only — existing fields stay:

```jsonc
{
  // ...existing crs, transform, bounds_*, nodata, dtype, stats, observation...
  "content_sha256": "<from observation metadata>",
  "product_version": "sentinel2-ndvi/1.0",
  "color_ramp": { "id": "ndvi-brown-yellow-green", "version": "1.0.0" },
  "render_version": "tiles-v2",
  "pyramid": { "overviews": 0, "cog": false, "block": [256, 256] },
  "xyz": { "min_zoom": 10, "max_zoom": 18, "native_zoom_hint": 14,
           "url_template": "/api/atlas/raster/{id}/tile/{z}/{x}/{y}" },
  "cache": { "tile_cache": "disk-v1", "ttl_seconds": 31536000,
             "versioned_query": "?v=<sha12>-<rampVersion>" }
}
```

---

## 8. Incremental, contract-preserving plan

W4 implements none of the runtime steps (routes/services are
orchestrator-integration later). Each phase is independently shippable and
reversible.

| Phase | Change | Files (future owner) | Contract / test guardrails |
|---|---|---|---|
| **P0 W4** | Pipeline doc + benchmark method + read-only audit | `docs/atlas2/RASTER_PIPELINE.md`, `docs/atlas2/benchmarks/RASTER_COLD_WARM.md`, `scripts/atlas-raster-audit.js` | Done; `node --check` clean; no runtime code touched |
| **P1 Observability & headers** | Stage timing logs + `Server-Timing`; tile-specific cache headers/ETag; stop counting cache hits against AI limiter | `routes/atlas.js:152-168`; `pern-ai/app/atlas/api.py`, `tiles.py`, `raster.py` | Keep 200/204/4xx/5xx behavior; pass `atlas-completion.test.js:115-150`, `agri-atlas.test.js`, `clean-c-geospatial.test.js`, `pern-ai/tests/test_atlas_tiles.py`; add header tests |
| **P2 Disk tile cache** | New cache service + read-through in tile handler; 204 markers; atomic writes; quota/LRU; `X-Cache` | NEW `pern-backend/services/atlas-tile-cache.js`; hook at `routes/atlas.js:152`; NEW tests | URL/params unchanged; cache disabled by env default if desired; never cache errors; verify byte-identical PNGs vs direct AI for a fixed coord set |
| **P3 Lookup cache + prewarm** | Short-TTL id→path/sha cache or psycopg pool; prewarm script (z10–16, dedup by sha); trigger after producer success; metadata additions | `raster.py:283-305`; NEW `scripts/atlas-prewarm.*`; `sentinel2-processing.js` post-upsert hook (later) | Prewarm is offline/idempotent; skip existing; no forced conversions; keep producer tests green |
| **P4 Pyramids/COG + GDAL/DB tuning** | External `.ovr` or `.cog.tif` sidecars via rasterio; resolution order + fallback; raise `GDAL_CACHEMAX` for tiled reads; DB pool | NEW `scripts/atlas-build-pyramids.*`; `raster.py` resolution; `run_server.py:16` | Verify stats/extent/PNG equivalence; originals untouched; rollback = remove sidecar/flag |
| **P5 Frontend progressive UX** | Paint preview/ImageOverlay then tiles; versioned `?v=` URLs; Leaflet buffer/error fallback; metadata-driven legend | `EnvironmentalAtlas.tsx:264-271,375-377,544-552`; `map-layer-registry.js:13` | Keep existing atlas tests + deep-link test; no new map library required |
| **P6 Scale-out** | Shared RWX cache/PVC or Redis/object storage; k8s raster volume + port fix; optional titiler/COG range serving; multi-worker | `k8s/ai-deployment.yaml`, PVC, configmap; infra | Fix 8000-vs-8013 mismatch; readiness must reflect raster/DB dependency; load test per benchmark Method B/D |

### 8.1 Prewarm sketch [PROPOSED — do not run heavy conversions in W4]

The prewarm should call the **existing** `render_tile` (so output matches the
live path exactly) or HTTP-loop the tile endpoint, for each observation and
z/x/y intersecting its WGS84 bounds, writing through the same cache writer:

```text
for each observation (id, storagePath, sha256) in DB:
    for z in 10..16:
        for x,y in tiles_intersecting(bounds_wgs84, z):
            if cache file exists: skip
            png = render_tile(storagePath, z, x, y)   # existing function
            atomic_write(cache_path(id,z,x,y), png or 204-marker)
```

Dedup by `sha256` (8 unique contents today) to avoid rendering identical
products repeatedly. Run at low priority, resumable, with a `--dry-run` that
only prints the tile count and estimated bytes. A future
`scripts/atlas-prewarm.js` (Node/HTTP) or `.py` (direct rasterio) is an
implementation-phase deliverable; W4 intentionally ships only the read-only
audit.

### 8.2 Rollback

- P1 header changes revert independently; P2 cache can be disabled by env and
  the handler falls through to today’s proxy; P3 lookup cache TTL→0; P4
  sidecars are additive and ignored when absent; P5 is frontend-only; P6
  infra-only. No migration of the observations table is required for P1–P3
  (metadata already contains `sha256`, bounds, CRS).

---

## 9. Audit script

`scripts/atlas-raster-audit.js` (zero dependencies, CommonJS, Node ≥18;
developed on Node v26.13.0):

- Scans `$AGRI_SATELLITE_STORAGE_DIR`, `storage/satellite`,
  `pern-backend/storage/satellite` (and repeatable `--root <dir>`).
- Lists every `.tif/.tiff` with size, mtime and best-effort TIFF structure
  (dimensions, dtype, compression, tiled/stripped block size, internal
  SubIFD overview count), plus `.ovr/.aux.xml/.msk` sidecars.
- Measures known tile-cache directories recursively (file count, bytes,
  newest mtime) without following symlinks.
- `--json` emits the full report; exits 0 when the audit ran (missing roots
  are reported), 2 only for bad arguments.
- It performs **no writes, no rasterio/GDAL calls, no network access**; only
  `readdir`/`stat` and reading the first IFD bytes of each TIFF.

Verified output summary (2026-12-31): 2 roots scanned, 29 rasters / 94.2 MB,
0 internal overviews, 0 sidecars, 0 cache dirs present.

---

## 10. Evidence index (key file:line)

| Topic | Location |
|---|---|
| Atlas router mount | `pern-backend/server.js:665` |
| Global security headers / no-store | `pern-backend/server.js:117`; `middleware/security-headers.js:44-49` |
| Compression | `pern-backend/server.js:161` |
| Rate limiter factory | `pern-backend/middleware/rate-limiter.js:24-73` |
| Atlas limiter + AI URL + timeout | `pern-backend/routes/atlas.js:9-11` |
| rasterIdGuard | `pern-backend/routes/atlas.js:15-20` |
| metadata / preview / difference / tile | `pern-backend/routes/atlas.js:130-133`, `135-141`, `143-150`, `152-168` |
| AI router prefix | `pern-ai/app/atlas/api.py:12` |
| AI metadata / preview / tile handlers | `pern-ai/app/atlas/api.py:15-34`, `37-60`, `70-84` |
| Storage roots + containment | `pern-ai/app/atlas/raster.py:28-79` |
| Metadata stats full read | `pern-ai/app/atlas/raster.py:212-235` |
| Preview render (full read + stride) | `pern-ai/app/atlas/raster.py:266-280` |
| DB lookup per observation (new conn) | `pern-ai/app/atlas/raster.py:283-305` |
| Preview color ramp | `pern-ai/app/atlas/raster.py:162-178,242-263` |
| Tile math / color / lru / window read | `pern-ai/app/atlas/tiles.py:16-23,26-45,50-94` |
| Difference full reads + compat | `pern-ai/app/atlas/difference.py:37-44,47-129`; `grid.py:37-52` |
| Producer storage dir / atomic tmp / metadata | `pern-backend/services/sentinel2-processing.js:51-57,228-248,275-316` |
| AI launcher (GDAL env, 1 worker) | `pern-ai/run_server.py:16-20,53` |
| AI app import / atlas router | `pern-ai/app/main.py:21-23,38` |
| Processing PNG ramp (second ramp) | `pern-ai/app/ml/agri_raster.py:8-16` |
| Frontend preview call / tile layer / stats | `pern-frontend/src/pages/EnvironmentalAtlas.tsx:264-271,375-377,544-552` |
| Frontend 30 s timeout + 2 retries | `pern-frontend/src/lib/api-client.ts:73-74,108-116` |
| Layer registry legend/contract | `pern-backend/services/map-layer-registry.js:13` |
| Source-health fan-out + 60 s cache | `pern-backend/routes/agriculture.js:1284-1402`; `services/source-health-cache.js:9` |
| Contract tests | `pern-backend/__tests__/atlas-completion.test.js:115-150`; `agri-atlas.test.js:35-51`; `pern-ai/tests/test_atlas_tiles.py` |
| k8s AI deployment (1 replica, 8013, no volumes) | `k8s/ai-deployment.yaml:20,42-64` |
| AI image CMD port 8000 | `pern-ai/Dockerfile:30-32` |
| Historical cold evidence | `docs/phase10/W2_PROGRESS.md:39`; `docs/phase11/PHASE_11_STAGE_2_REPORT.md:167-168`; `docs/phase9/W7_PROGRESS.md:30-33` |

---

## 11. BLOCKED / open questions

1. **Restart-cold benchmark (Method D)** — W4 must not restart shared
   services; needs orchestrator window. Until then H1 vs H2 weighting for the
   original 30–44 s event remains partly inferential [BLOCKED].
2. **k8s raster storage + port mismatch** — no raster PVC and image CMD 8000
   vs manifests 8013; needs infra owner [BLOCKED].
3. **Production storage layout** — whether real deployments use
   `AGRI_SATELLITE_STORAGE_DIR` on a volume/object store is not visible in
   this repo; the cache/COG design should be validated against it.
4. **Ramp product intent** — whether the tile’s brown-white-green diverging
   ramp was intentional (it differs from the registered legend) needs
   product/cartography confirmation; W4 recommends unification but did not
   change rendering.
5. **Tile authorization future** — current atlas tiles are public; if
   field-level authorization is added, the shared disk/CDN cache must become
   per-tenant or private and the Node cache key must include the authz scope.
