# Phase 11 W1 — Tier-1 Parity Progress

Status: IN PROGRESS (started 2026-12-30)
Owned files: `pern-backend/services/derived-virtual-forecast.js`,
`pern-backend/routes/derived-forecast.js` (only if needed),
`pern-frontend/src/lib/virtual-sensor-estimators/{tier1,metadata}.ts`,
NEW `pern-backend/__tests__/p11-w1-tier1-parity.test.js`, this file.

## Tasks
1. Promote `vdp`/`vfp`/`vcb` frontend-only -> backend registry (mirror tier1.ts).
2. Reconcile `vwbgt`: backend Stull+globe vs frontend BOM sWBGT shade-only.
3. Reconcile `vhi`: backend NWS <80F return-T vs frontend <20C null-gate.
4. Parity tests `p11-w1-tier1-parity.test.js` (hardcoded frontend-computed values).
5. `node --check` + targeted backend tests (incl. existing w2 tests).

## Decision log
- (pending computation)

## Evidence
- (pending)
