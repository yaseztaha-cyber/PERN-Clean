# Phase 9 W5 — AI Environmental Research & Evidence Intelligence (progress)

Prefix verified: all edits under `D:\YASEZ_HOME\projects\PERN-Clean\`. Original
workspace untouched (read-only). No commits/pushes/server restarts.

## Audit (2026-12-28)

Owned surface read in full: `pern-backend/routes/interpretation.js`,
`services/environmental-interpretation.js` (~1900 lines), `pern-ai/app/interpretation/engine.py`,
`AI.tsx`, `Chatbot.tsx`; prior tests `int-6-interpretation`, `w4-ai-investigation`,
`test_interpretation.py`, `test_w4_interpretation.py`.

Live probes (`:3101` up; `:8082` requires upgrade/WebSocket — not probed further):
- `GET /api/interpretation/schema` 200 — contract documented.
- `GET /api/interpretation/findings?limit=3` 200 — real findings returned.
- `GET /api/interpretation/decision-support?limit=2` 200.
- `POST /api/interpretation/forecast` with malformed center → 400 (canonical).

Gaps found (evidence-backed, from live payload + code):
1. Evidence entries carry provenance only inside the free-text `source` string
   (e.g. `"power (regional model / reanalysis)"`); no structured
   `evidence_class`, `observed_at` vs `retrieved_at`, or `geo_scope`. A client
   cannot reliably distinguish class/time/unit without parsing prose.
2. The numeric guard checks numbers, but nothing checks provenance *claims*:
   a finding could say "satellite/measured" while citing a regional model, and
   would pass. Simulated rows are excluded from series, but a hand-built
   interpretation citing a simulated row as measurement evidence is not flagged.
3. `POST /narrate` narrates any client-supplied interpretation whose *narrative*
   numbers match the supplied evidence — the supplied evidence itself is never
   checked for internal consistency (unbacked numbers in the supplied finding
   would be echoed as `deterministic_interpretation`).
4. Frontend `AI.tsx`/`Chatbot.tsx` never call `/api/interpretation/*` (grep: no
   matches) — grounded findings exist but are not surfaced on the AI page.
   Chatbot streaming lives in `routes/chatbot.js` (not W5-owned), so no
   conversational-investigation endpoint change is made this cycle; the
   grounded `findings`/`decision-support`/`narrate` services remain the backing.

Already sound (kept): deterministic rule findings over persisted rows with
table:id / reproducible aggregate refs; simulated exclusion from series;
domain floors; forecast labelled by model kind (external ≠ internal PERN),
unvalidated ⇒ provisional, unavailable ⇒ insufficient_evidence; exact-number
evidence guard with withholding; `narrate` rejects invented numbers.

## Implementation (bounded, owned files only)

- `services/environmental-interpretation.js`: structured provenance on every
  evidence entry (`evidence_class`, `observed_at`, `retrieved_at` where the row
  carries it, `geo_scope`/`station` for anchors); new `auditEvidenceGrounding`
  (simulated-as-measurement blocking, unsupported provenance-claim blocking,
  unknown-class/missing-time/missing-unit warnings capping `verified` →
  `provisional`); applied in `finalizeFinding`; `narrateInterpretation` refuses
  supplied interpretations that are themselves unbacked/blocked or evidence-free.
- `pern-ai/app/interpretation/engine.py`: parity — structured `evidence_class`
  on forecast evidence, `audit_grounding` applied in `guard_interpretation`.
- `routes/interpretation.js`: schema documents the expanded evidence entry and
  grounding policy (no route/shape changes otherwise).
- `pern-frontend/src/pages/AI.tsx`: "Evidence-grounded findings" panel consuming
  `GET /interpretation/findings`; shows class, value+unit, time, ref per entry;
  honest empty/unavailable states. `Chatbot.tsx`: unchanged (backend stream is
  not W5-owned; no fabricated conversational claim).
- Tests: `w5-evidence-grounding.test.js`, `test_w5_interpretation.py`.

## Verification (orchestrator-completed, 2026-12-28)

- Backend `w5-evidence-grounding.test.js` (10) + python
  `test_w5_interpretation.py` — pass after two orchestrator fixes:
  1. Test expectation corrected: the change finding's `derived:z` entry is
     legitimately `deterministic_calculation`; all row-derived entries
     remain asserted `physical_observation` with time/unit.
  2. **Genuine regression fixed in `environmental-interpretation.js`:**
     the grounding audit blocked the deliberate simulated-count
     `data_quality` finding because its source label contains
     "ground-station" (unsupported_measurement_claim). Audit now exempts
     the simulated-only data_quality disclaimer finding (mirrors the
     existing simulated exception). `int-6-interpretation` suite passes
     again (43/43 with w5 tests).
- Python parity fix: `guard_interpretation` clean path now attaches
  `evidence_grounding` (JS parity); `test_w5_interpretation.py` passes.
- Live: `GET /api/interpretation/findings?limit=2` → 200 with real findings.
- Frontend AI.tsx grounded-findings panel landed by worker (AI.tsx:405,638).

Classification: Implemented, constrained (grounded findings/audit verified;
conversational investigation still backed by deterministic services only —
Chatbot stream is not W5-owned and no LLM claim is made).
