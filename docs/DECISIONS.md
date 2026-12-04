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
| 2026-12-04 | 1 | Phase 1 delivered in three checkpoints: 1a swell/sets/bathymetry/far field, 1b breaking wave + `sampleWavePoint` + probe, 1c barrel/whitewater/shading. | Owner approved; catches a wrong wave model before the barrel is built on it. |
| 2026-12-04 | 1 | Default home-break size 4–6 ft face; "storm" condition doubles it (8–12 ft). | Owner decision. |
| 2026-12-04 | 1 | Phase-1-only underwater tint (fog + hidden sky when the camera is below `sampleWave`). Removed in Phase 5. | Owner approved; needed to inspect the wave from below. |
| 2026-12-04 | 1a | Swell refraction solved with fast marching (eikonal) on the bathymetry grid: phase φ with slowness k(depth), group travel time τ with slowness 1/c_g. Crests are iso-lines of φ. | Crests bend around the point from real dispersion physics; peel in 1b can come from crest-vs-contour angle instead of being scripted. |
| 2026-12-04 | 1a | Field grids are uploaded verbatim as float textures; the shader uses texelFetch + manual bilinear, identical to the TS sampler. Outside the grid values extrapolate linearly from the edge using stored gradients. | Bit-for-bit-equivalent interpolation on CPU and GPU (hardware float filtering has 8-bit weights on some GPUs); no seams at the domain edge. |
| 2026-12-04 | 1a | Sets are an amplitude envelope over emission time that travels at group velocity; individual crests travel at phase velocity. | Matches the real ocean (waves move through a set); deterministic and analytic in t, so `sampleWave(x, z, t)` works at any t. |
| 2026-12-04 | 1a | Swell sizes are configured as face feet at the lineup; deep-water amplitude is back-solved: a0 = H / (2·K_s(h_b)·K_r(lineup)), h_b = H/γ. | Players and forecasts speak in face height at the break, not offshore amplitude. |
| 2026-12-04 | 1a | Set envelope = sin(π·u^skew)^shape with shape 0.5 (flat-topped), skew random 0.7–1.4 per set. | With sin² a "6-wave set" delivered ~3 rideable waves; 0.5 makes N waves ≈ N rideable waves. Tunable. |
| 2026-12-04 | 1a | Unbroken wave amplitude soft-capped at γ·depth/2 (smooth min, sharpness 8). | Stand-in for breaking until 1b; prevents unphysical spikes in shallow water. |
| 2026-12-04 | 1a | Surface = Gerstner swell + 8 Gerstner chop components, steepness clamped so Q·k·a ≤ 0.9 (crests never loop). `sampleWave` inverts the horizontal displacement by fixed-point iteration (5 steps; measured residual < 1e-6 m in the surf zone). | Gerstner gives realistic sharp crests; the clamp keeps the map invertible so a heightfield query has one answer. |
| 2026-12-04 | 1a | Normals are finite differences of the displaced surface (ε = 0.1 m) on both CPU and GPU. | Exact for spatially varying fields (refraction, shoaling) where closed-form Gerstner normals are not. |
| 2026-12-04 | 1a | Far-field mesh is a camera-centred polar grid (256 segments, 0.4 m inner spacing, ~83k vertices). Wave components fade where vertex spacing exceeds λ/4…λ/2. `sampleWave` never fades. | Even detail on screen; no aliasing. Mesh and truth only differ where the mesh can't represent the wave; the mesh check skips those pixels. |
| 2026-12-04 | 1a | Chop wavelengths 3–14 m; anything shorter goes into a normal map (1c). | The mesh can't resolve shorter waves near the eye without far more vertices. |
| 2026-12-04 | 1a | Swell angle is relative to shore-normal (+Z), positive = arriving from the point side (+X). Compass bearings come with the forecast screen (Phase 6). | Tuning is about the angle to the coast, not north. |
| 2026-12-04 | 1a | Render time = (tick − 1 + alpha)·dt; the ocean, probe and underwater test all use it. | Keeps the analytic ocean in step with interpolated bodies. |
| 2026-12-04 | 1a | Lineup = first grid cell deeper than 2.5 m walking offshore from the tip (`tipX`). Used for calibration, spawn and the "next set" monitor. | Simple, stable, tied to the bathymetry. |
| 2026-12-04 | 1a | Seabed noise is capped at 30% of local depth. | On the 2% bay shelf, full-strength noise made sand islands at the waterline. |
| 2026-12-04 | 1a | Debug tools: height-colour water view, crosshair wave probe (point, normal, flow arrow), "Mesh vs sampleWave()" check (float-target readback, per-distance error bands), "next set" monitor, teleport to lineup. Reference grid now off by default. | Make the invisible (sets, refraction, CPU/GPU agreement) checkable from the free cam. |
