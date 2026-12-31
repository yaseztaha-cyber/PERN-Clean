# Atlas Raster — Cold/Warm Benchmark Method & Runs (W4)

Owner: **W4 Raster & Scientific Imagery Engineer**.
Scope: raster metadata / preview / XYZ tiles behind `/api/atlas/raster/...`.
This is the raster-specific benchmark record. `docs/atlas2/benchmarks/BASELINE.md`
is owned by **W8**; do not overwrite it. New dated raster runs are appended to
this file (or saved next to it as `raster-cold-warm-YYYYMMDD.txt`).

Status tags: **VERIFIED** = measured/read by W4; **DOC-EVIDENCE** = quoted from
prior phase docs (not re-measured); **PROPOSED** = method not yet executed.

## Safety / ground rules

- Read-only against `D:\YASEZ_HOME\projects\PERN-Clean`: GET requests and
  read-only Python/Node inspection only. No conversions, no overview builds,
  no service restarts from W4 (the shared `:3101` / `:8013` services are
  orchestrator-managed).
- A true restart-cold run (Method D) must be executed by the orchestrator or
  during a dedicated maintenance window.
- Do not run burst loops against production-like deployments without approval.

## Fixed identifiers used in the 2026-12-31 run

- Observation id (also the product/file stem):
  `s2-field-001-S2A_MSIL2A_20261228T084301_N0513_R064_T36RTU_20261228T121616`
- File: `storage/satellite/<id>.tif` (984×1125, float32, EPSG:32636,
  256×256 DEFLATE, no overviews).
- Backend `http://127.0.0.1:3101` (Node PID 11064, `node server.js`).
- pern-ai `http://127.0.0.1:8013` (PID 17268,
  `.venv\Scripts\python.exe run_server.py --port 8013 --host 127.0.0.1`).
- Example in-raster XYZ tiles for this product (computed from its WGS84 bounds
  30.99799–31.10191 E, 29.99852–30.10148 N):

  | z | x range | y range | one center tile |
  |---|---|---|---|
  | 11 | 1200 | 844 | 11/1200/844 (whole field in one tile) |
  | 12 | 2400–2401 | 1688–1689 | 12/2401/1689 |
  | 13 | 4801–4803 | 3377–3379 | 13/4802/3378 |
  | 14 | 9602–9607 | 6754–6759 | 14/9605/6757 |
  | 15 | 19205–19214 | 13508–13519 | 15/19210/13514 |
  | 16 | 38411–38429 | 27017–27038 | 16/38420/27028 |

  `13/4800/3370` is fully outside the extent and must answer `204`.

---

## Method A — sequential warm timings (exact commands)

PowerShell on the benchmark host. `curl.exe` is required (the `curl` alias in
Windows PowerShell is `Invoke-WebRequest` and has different flags).

```powershell
$obs = 's2-field-001-S2A_MSIL2A_20261228T084301_N0513_R064_T36RTU_20261228T121616'
$be  = 'http://127.0.0.1:3101'
$ai  = 'http://127.0.0.1:8013'
$w   = 'code=%{http_code} total=%{time_total}s ttfb=%{time_starttransfer}s bytes=%{size_download}'

# Through the Node proxy (real browser path). Repeat each line 3x.
curl.exe -s -o NUL -w "metadata $w`n" "$be/api/atlas/raster/$obs/metadata"
curl.exe -s -o NUL -w "preview  $w`n" "$be/api/atlas/raster/$obs/preview?max_size=512"
curl.exe -s -o NUL -w "tile-z11 $w`n" "$be/api/atlas/raster/$obs/tile/11/1200/844"
curl.exe -s -o NUL -w "tile-z13 $w`n" "$be/api/atlas/raster/$obs/tile/13/4802/3378"
curl.exe -s -o NUL -w "outside  $w`n" "$be/api/atlas/raster/$obs/tile/13/4800/3370"

# Direct to pern-ai to isolate proxy overhead.
curl.exe -s -o NUL -w "ai-meta  $w`n" "$ai/v1/atlas/raster/$obs/metadata"
curl.exe -s -o NUL -w "ai-prev  $w`n" "$ai/v1/atlas/raster/$obs/preview?max_size=512"
curl.exe -s -o NUL -w "ai-tile1 $w`n" "$ai/v1/atlas/raster/$obs/tile/11/1200/844"
curl.exe -s -o NUL -w "ai-tile2 $w`n" "$ai/v1/atlas/raster/$obs/tile/11/1200/844"
```

Bash/CI equivalent:

```bash
obs='s2-field-001-S2A_MSIL2A_20261228T084301_N0513_R064_T36RTU_20261228T121616'
curl -s -o /dev/null -w 'metadata code=%{http_code} total=%{time_total}\n' \
  "http://127.0.0.1:3101/api/atlas/raster/$obs/metadata"
```

Record min / median / max of 3 runs. The first tile request after a coordinate
change may be an `lru_cache` miss; the immediate repeat is the in-process warm
number.

## Method B — concurrent viewport burst (convoy test)

Leaflet fires one request per visible tile (and several zoom levels during
zoom). Run a fixed 16-tile block concurrently through the Node proxy:

```powershell
$code = @'
import time, urllib.request, concurrent.futures
OBS = "s2-field-001-S2A_MSIL2A_20261228T084301_N0513_R064_T36RTU_20261228T121616"
BASE = "http://127.0.0.1:3101/api/atlas/raster/" + OBS + "/tile"
coords = [(14, 9602 + (i % 4), 6754 + (i // 4)) for i in range(16)]
def one(c):
    z,x,y = c; t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(f"{BASE}/{z}/{x}/{y}", timeout=90) as r:
            n = len(r.read()); return r.status, n, time.perf_counter()-t0
    except Exception as e:
        return "ERR", repr(e), time.perf_counter()-t0
t0 = time.perf_counter()
with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
    rs = list(ex.map(one, coords))
ts = sorted(r[2] for r in rs)
print(f"wall={time.perf_counter()-t0:.2f}s min={ts[0]:.3f} p50={ts[8]:.3f} max={ts[-1]:.3f}")
print("statuses:", [r[0] for r in rs])
'@
$code | & "D:\YASEZ_HOME\projects\PERN-Clean\pern-ai\.venv\Scripts\python.exe" -B -
```

Repeat the same block immediately (AI `lru_cache` warm) and with a fresh z15
block (cold in `lru_cache`) to separate render cost from per-request DB/thread
contention. Watch `X-RateLimit-Remaining` (120/min/IP,
`routes/atlas.js:9`).

## Method C — fresh-process cold path without restarting the service

Measures what a new Python process pays before it can serve a raster. Does not
touch the running server.

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
Push-Location D:\YASEZ_HOME\projects\PERN-Clean\pern-ai
@'
import time, sys, os
t0 = time.perf_counter()
os.environ.setdefault("GDAL_CACHEMAX", "64")
import rasterio
print(f"import rasterio: {time.perf_counter()-t0:.2f}s")
sys.path.insert(0, os.getcwd())
import app.main
print(f"import app.main (full FastAPI app): {time.perf_counter()-t0:.2f}s")
from app.atlas.raster import fetch_observation, read_metadata, render_png
from app.atlas.tiles import render_tile
obs = fetch_observation("s2-field-001-S2A_MSIL2A_20261228T084301_N0513_R064_T36RTU_20261228T121616")
t=time.perf_counter(); read_metadata(obs["storage_path"]); print(f"metadata: {time.perf_counter()-t:.3f}s")
t=time.perf_counter(); render_png(obs["storage_path"], 512); print(f"preview: {time.perf_counter()-t:.3f}s")
t=time.perf_counter(); render_tile(obs["storage_path"], 11, 1200, 844); print(f"tile z11: {time.perf_counter()-t:.3f}s")
'@ | & ".\.venv\Scripts\python.exe" -B -
Pop-Location
```

This is **process-cold, OS-file-cache-warm**. A true disk-cold number requires
a reboot (or clearing the Windows standby list with admin tooling) and is
optional.

## Method D — true restart-cold (orchestrator only)

1. Note the current obs id and the exact command line of the `:8013` process
   (`Get-CimInstance Win32_Process -Filter "ProcessId=<pid>"`).
2. Restart pern-ai the supported way: stop the process / its terminal, then
   from repo root `npm run dev:ai` (`package.json:9` →
   `pern-ai\.venv\Scripts\python pern-ai\run_server.py --port 8013 --host 127.0.0.1`).
   Do **not** change code or env during a benchmark run.
3. Poll health and record time-to-ready:

   ```powershell
   $start = Get-Date
   while ($true) {
     try { Invoke-RestMethod http://127.0.0.1:8013/health -TimeoutSec 2 | Out-Null; break }
     catch { Start-Sleep -Milliseconds 500 }
   }
   "health ready after {0:N1}s" -f ((Get-Date)-$start).TotalSeconds
   ```

   Note: uvicorn imports `app.main:app` **before** binding the socket
   (`run_server.py:53`), so time-to-ready includes the full import.
4. Immediately run Method A once (first metadata/preview/tile = cold), then
   repeat 3× (warm), then Method B once. Save the uvicorn console output
   (access log timestamps) if the terminal capture allows.
5. If the backend is also restarted, repeat through `:3101`; otherwise keep the
   backend up so only the AI cold variable changes.

## Where results go

- Append a dated section below with the environment, exact obs id, command
  set (A/B/C/D), and the table.
- Optional machine-readable rows appended to
  `docs/atlas2/benchmarks/raster-timings.csv` (created on first real run):
  `date,host,obs_id,path,kind,coord,run,http,total_s,ttfb_s,bytes,cache_state,notes`.
- Raw console captures: `docs/atlas2/benchmarks/raster-cold-warm-YYYYMMDD.txt`.
- W8 `BASELINE.md` remains the cross-surface performance budget record; link
  this file rather than duplicating it.

---

## Run log

### 2026-12-31 ~01:47 +02:00 — W4 isolated warm probe (no restart) — VERIFIED

Host win32, Node v26.13.0, venv rasterio 1.5.2 / GDAL 3.12.2, PostgreSQL local
`:5432/pern_clean_dev`. Services started 01:04 local (~43–53 min uptime), so
this is a **warm-service** measurement; the AI `lru_cache` state was partially
populated by earlier QA and by the probe order itself. One-off numbers, not a
formal W8 baseline.

Sequential single requests (curl.exe, direct `:8013` unless noted):

| Request | HTTP | total s | TTFB s | bytes |
|---|---:|---:|---:|---:|
| `/health` | 200 | 0.006 | 0.006 | 53 |
| `/v1/atlas/fields` (DB only) | 200 | 0.116 | 0.116 | 428 |
| metadata | 200 | 0.289 | 0.289 | 1,235 |
| preview #1 (512) | 200 | 0.761 | 0.760 | 324,740 |
| preview #2 | 200 | 0.646 | 0.645 | 324,740 |
| tile 11/1200/844 #1 | 200 | 0.339 | 0.338 | 42,356 |
| tile 11/1200/844 #2 (lru hit) | 200 | 0.106 | 0.106 | 42,356 |
| tile 12/2400/1688 | 200 | 0.178 | 0.178 | 14,389 |
| tile 12/2401/1689 | 200 | 0.225 | 0.224 | 78,573 |
| tile 13/4802/3378 | 200 | 0.186 | 0.186 | 94,487 |
| tile 13/4800/3370 (outside) | 204 | 0.124 | 0.124 | 0 |
| tile 16/38420/27028 | 200 | 0.157 | 0.157 | 48,159 |
| **Node** tile 11/1200/844 #1 | 200 | 0.129 | 0.129 | 42,356 |
| **Node** tile 11/1200/844 #2 | 200 | 0.120 | 0.120 | 42,356 |
| **Node** metadata | 200 | 0.284 | 0.284 | 1,215 |

Response headers (Node tile, VERIFIED):
`Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate`,
`Pragma: no-cache`, `Expires: 0`, `Surrogate-Control: no-store`,
`Content-Type: image/png`, Express weak `ETag` present, no `Content-Encoding`
(PNG not re-compressed). Direct AI tile response carries **no** cache headers
and no ETag.

Concurrency (16 parallel requests, ThreadPoolExecutor):

| Burst | wall s | min s | p50 s | max s | result |
|---|---:|---:|---:|---:|---|
| Node `:3101` z14 block (lru cold) | 3.49 | 2.716 | 3.244 | 3.459 | 16×200 |
| AI direct z14 same block (lru warm) | 2.15 | 1.032 | 1.186 | 1.871 | 16×200 |
| AI direct z15 fresh block round 1 | 1.86 | 0.940 | 1.459 | 1.731 | 16×200 |
| AI direct z15 same block round 2 | 1.26 | 0.682 | 1.004 | 1.241 | 16×200 |
| AI direct `/fields` ×16 (DB only) | 1.31 | 0.353 | 0.936 | 1.199 | 16×200 |

Interpretation: sequential raster rendering is cheap on these small
(~3.6 MB) products; concurrency inflates per-request latency ~10–20× because
every request opens a new PostgreSQL connection and raster dataset inside the
single worker's threadpool. Even lru-warm tiles cost ~1 s under a 16-way burst
because the DB lookup is not cached.

Fresh process (Method C, OS cache warm), VERIFIED:

First fresh-process run (OS cache warm, host relatively idle):

| Stage | s |
|---|---:|
| `import rasterio` (+GDAL/PROJ) | 1.70 |
| `import app.atlas` modules | 1.80 cumulative |
| first `fetch_observation` (new DB conn) | 0.69 |
| second `fetch_observation` | 0.13 |
| `read_metadata` (full band + histogram) | 0.31 |
| `render_png(512)` (full band + encode) | 0.25 |
| first `render_tile z11` | 0.12 |
| first `render_tile z13` | 0.08 |
| fresh-process raster path total | 3.37 |

Import-time variance re-checks (same venv, same machine, shared host running
other Atlas workers; CPU load sampled at 79%, 7 node + 4 python processes):

| Sample | Measurement | Seconds |
|---|---|---:|
| 1 | full process wall for `python -c "import app.main"` (`Measure-Command`) | 11.86 |
| 2 | Method C cumulative checkpoint after `import rasterio` (3.08 s) + `import app.main` | **27.95** |
| 3 | internal `time.perf_counter()` around `import app.main` only / full wall | **9.02 / 9.82** |

So a full app boot import is **~9–28 s depending on host contention**, before
uvicorn binds the socket; after a reboot (cold file cache + Defender scans) or
under the full backend test suite, the documented 30–44 s first-call window is
plausible. Method C’s `import app.main` print is cumulative from script start
(includes rasterio import), not app-only time.

### Historical cold-start evidence — DOC-EVIDENCE (not re-measured by W4)

- `docs/phase10/W2_PROGRESS.md:39`: *“cold pern-ai raster processing makes
  `/api/atlas/fields` and agriculture source-health exceed 30s on first hit
  after restart (503/timeout in tests when cold; 0.4–1.5s warm, verified).”*
- `docs/phase11/PHASE_11_STAGE_2_REPORT.md:167-168`: *“Live agri/atlas tests
  pass after warming the cold raster path (44 s first call; 0.4–2 s warm).”*
- `docs/phase9/W7_PROGRESS.md:30-33`: source-health reported soilgrids
  unavailable while the raster path was cold; the orchestration cache test
  timed out only during cold start.
- `docs/phase10/FINAL_REPORT.md:54-57`: same finding; source-health response
  caching added as mitigation; warm-up/keep-alive left as follow-up.

**No Method D restart-cold number exists yet** — BLOCKED on orchestrator
scheduling a restart window. The W4 hypothesis ranking and confirmation
commands live in `../RASTER_PIPELINE.md` §6.
