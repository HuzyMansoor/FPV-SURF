# FPV SURF — first-person surfing game

- **Spec:** `docs/GAME_SPEC.md` is the source of truth. Read the relevant sections before any work.
- **Current phase:** Phase 3 (riding). Phase 1 signed off by owner 2026-12-10 on headless evidence (barrel not yet flown by hand). Phase 2 moved on by owner 2026-12-08 without the 5-minute acceptance test (unverified, see DECISIONS). Phase 0 approved 2026-12-04.
- **Stack:** Vite + TypeScript (strict) + Three.js. `npm run dev` to run; `npx tsc --noEmit` must pass before you say anything is done.
- **Working rules:**
  - One phase at a time. Don't start the next phase without my approval.
  - All tunables live in `src/config/` and are exposed in the debug panel.
  - `sampleWave()` / `sampleWavePoint()` in `src/ocean/waveField.ts` are the only source of wave truth (spec §4.4). Physics, AI, audio, and spray never compute wave geometry any other way.
  - Log design decisions not covered by the spec in `docs/DECISIONS.md`.
  - End each phase with: what was built, how to test, what's tunable, known issues, and an honest pass/fail on the acceptance criteria.
