# Design Decisions

Decisions not covered by `GAME_SPEC.md`. One line each: what, and why.

| Date | Phase | Decision | Rationale |
|---|---|---|---|
| 2026-12-04 | — | Game name is **FPV SURF** (was working title LINEUP); repo is `HuzyMansoor/fpv-surf`. | Owner decision. |
| 2026-12-04 | — | `sampleWave()` split into heightfield `sampleWave(x,z,t)` + 3D `sampleWavePoint(x,y,z,t)`, both reading one wave-space (`s`,`u`) profile. Spec §4.4 updated. | A curling lip is an overhang; a single height per (x,z) cannot describe a barrel. Owner approved. |
| 2026-12-04 | 0 | Debug UI is Tweakpane v4, not lil-gui. | Read-only monitors, programmatic refresh, and option/color bindings fit a panel generated from config metadata. |
| 2026-12-04 | 0 | Config sections carry metadata (range, step, label); the panel and JSON import are both generated from it. | One definition per tunable; a new field appears in the panel automatically, with no hand-wired UI. |
| 2026-12-04 | 0 | Imported JSON is validated per field: wrong type/unknown key rejected, numbers clamped to range, never applied blindly. | A stale or hand-edited tuning file must not put the sim into an invalid state. |
| 2026-12-04 | 0 | Tunables are **not** auto-persisted to localStorage; use Export/Import JSON. | Silent persisted overrides mask changes to code defaults and make "why does it feel different?" undebuggable. |
| 2026-12-04 | 0 | Sim time = tick count × dt, never an accumulated float. | Avoids float drift; needed for deterministic replays. |
| 2026-12-04 | 0 | Loop clamps frames to 0.25 s and runs at most 8 ticks/frame, then drops backlog. | Below ~15 fps the sim slows down instead of spiralling. A breakpoint or tab switch doesn't fast-forward the ocean. |
| 2026-12-04 | 0 | Input edges are tracked per sim tick and per render frame separately. | A press must be seen exactly once by the sim whether a frame runs 0 or 3 ticks; UI toggles are per frame. |
| 2026-12-04 | 0 | Bindings use `KeyboardEvent.code` (physical key), not `key`. | WASD stays in the same place on AZERTY/Dvorak; rebinding stores physical keys. |
| 2026-12-04 | 0 | The click that captures pointer lock is not passed to the game as input. | Otherwise clicking into the game would fire a game action. |
| 2026-12-04 | 0 | Mouse look applies per render frame; body/camera movement integrates per sim tick and is interpolated. | Look must never lag the display; movement must stay deterministic. Same pattern for the first-person rig in Phase 2. |
| 2026-12-04 | 0 | Free cam: WASD/arrows move along look direction; E/Space up, Q/C down (world-vertical); Shift boost; wheel scales speed. | Standard fly-cam layout. Overlap with gameplay keys (Space, C, Shift) gets resolved by per-state input contexts in Phase 2. |
| 2026-12-04 | 0 | Debug panel is shown by default in dev builds and not created at all in production builds. | Dev sessions are tuning sessions; production must not ship the panel (spec §2). |
| 2026-12-04 | 0 | Sky is three.js `Sky` (with its cloud layer); a PMREM environment for reflections is rebuilt only when a sky parameter changes (120 ms debounce). | PMREM per frame is too expensive; a static env is correct until the sky changes (time of day comes in Phase 5). |
| 2026-12-04 | 0 | Default view faces the sun (azimuth 180°, elevation 12°). | That's the backlit-lip direction (spec §4.7). From Phase 1 on, the default view shows the money shot. |
| 2026-12-04 | 0 | Placeholder ocean is a flat plane that follows the camera, plus a world-snapped reference grid and origin axes. | A featureless sea gives no sense of speed or scale when flying; the grid is debug-only and toggleable. |
| 2026-12-04 | 0 | Dev-only `window.__fpv` handle (camera, freeCam, loop, renderer, scene). | Console inspection and automated smoke tests; stripped from production builds via `import.meta.env.DEV`. |
