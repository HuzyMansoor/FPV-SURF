# FPV SURF — First-Person Surfing Game: Full Spec

> This document is the source of truth for the game. Build it phase by phase (Section 16). Do not start a phase until the previous one meets its acceptance criteria and I have signed off.

---

## 1. Vision

A first-person surfing game for desktop browsers that makes you feel surfing from behind your own eyes: sitting in the lineup reading the horizon for sets, paddling hard to get into a wave, the drop, the board coming alive under your feet, a hollow lip throwing over your head, and getting held down when you blow it.

**Feel: sim-leaning hybrid.** The wave and the physics are grounded in reality — paddling, pop-up timing, positioning, rail engagement, and speed generation all matter. Controls are forgiving enough that a non-surfer rides a wave within 10 minutes, and deep enough that a skilled player surfs genuinely well after 10+ hours. Think *Skate*, but for surfing: skill lives in the hands, not in button combos.

### Design pillars (check every decision against these)

1. **The wave is the level.** A living, breaking wave is the terrain, the obstacle, and the opponent. If the wave isn't convincing, nothing else matters.
2. **Your eyes are the controller.** In real surfing you go where you look. Steering is driven by where the player looks: head leads, shoulders follow, board follows the shoulders.
3. **Earned, not given.** Catching a good wave is an accomplishment. No auto-catch, no magnetic rails, no infinite speed.
4. **Minimal HUD.** Information comes from the world — the roar of the lip, the board's chatter, the horizon darkening with a set. UI appears only when needed.
5. **The ocean has moods.** Swell, wind, tide, and time of day change how the same break plays.

---

## 2. Platform & Tech Stack

- **Platform:** desktop browsers (latest Chrome, Edge, Firefox, Safari). Keyboard + mouse primary; gamepad supported (Phase 9).
- **Stack:** Vite + TypeScript (strict) + Three.js (current stable, `WebGLRenderer` / WebGL2). Keep a path open to `WebGPURenderer` but don't depend on it.
- **Physics:** no general-purpose physics engine for surfing. Board, surfer, and wave interaction is custom code (Section 6). Add Rapier only if/when static collisions (rocks, pier pilings, surfer-to-surfer) need it.
- **Debug UI:** lil-gui or Tweakpane, enabled in dev builds, toggled with the backtick key.
- **Audio:** Web Audio API (needed for filters — underwater muffling is a low-pass).
- **Mouse look:** Pointer Lock API.
- **Assets:** procedural/generated first. The game must run with zero downloaded models. Every visual goes through an asset-loader abstraction so a GLTF can replace the procedural version later without gameplay code changes.
- **Performance target:** 60 fps at 1080p on a mid-range laptop at Medium settings. Quality presets: Low / Medium / High / Ultra.
- **Deploy:** static build (`npm run build`) hostable on Vercel / Netlify / GitHub Pages.

---

## 3. Project Architecture

```
src/
  main.ts                 boot, renderer, main loop
  config/                 ALL tunables (wave, physics, camera, scoring) as typed config objects
  core/                   fixed-timestep loop, action-based input, events, settings, save, seeded RNG
  ocean/
    swell.ts              swell + set generator (size, period, direction, set timing)
    waveField.ts          CPU-side sampleWave(x, z, t) — the single source of truth
    breakingWave.ts       parametric breaking-wave model (peel, lip, barrel, whitewater)
    oceanSurface.ts       far-field GPU ocean mesh
    breakMesh.ts          near-field breaking-wave mesh generation
    foam.ts, spray.ts     whitewater, foam trails, spray particles
    shaders/
  world/                  breaks (bathymetry, coastline, props), sky, lighting, time of day, weather
  surfer/
    stateMachine.ts
    boardPhysics.ts
    paddling.ts, popup.ts, riding.ts, wipeout.ts, underwater.ts
    body.ts               first-person arms/legs/board rig + procedural animation
  camera/                 first-person rig, debug free-cam, third-person debug cam, replay cams
  scoring/                maneuver detector, judges, heat logic
  ai/                     AI surfers, lineup, priority, etiquette
  game/                   modes, progression, boards, shop, career
  audio/
  ui/                     HUD, menus, forecast screen, photo mode
  debug/                  GUI panel, wave probe, force vectors, state overlay, perf stats
docs/
  GAME_SPEC.md            this file
  DECISIONS.md            log of design decisions not covered by the spec
```

**Engineering rules**
- Fixed-timestep simulation (physics at 120 Hz), interpolated rendering.
- Deterministic simulation given the same seed + inputs (enables replays and ghost runs). Seeded RNG everywhere — sets, AI, conditions.
- Input maps to **actions** (`paddleLeft`, `popUp`, `pump`…), never raw keys in gameplay code. Fully rebindable. Avoid Ctrl-based bindings (Ctrl+W closes the browser tab).
- Every magic number lives in `config/`. Every feel-related value is exposed in the debug panel and can be exported/imported as JSON.
- No file over ~500 lines without a good reason.

---

## 4. The Ocean (hardest system — build first, build best)

### 4.1 Layered model
1. **Far-field ocean:** GPU-displaced mesh (sum of Gerstner waves or light FFT) for open water, swell lines, and wind chop. Camera-relative LOD or projected grid.
2. **Swell lines:** discrete crests from the swell model (4.2) travelling toward shore along the swell direction.
3. **Breaking wave:** when a crest reaches its break zone (driven by bathymetry), it becomes a parametric breaking wave with a **peel point** that travels along the crest. Near-field mesh generated from profile curves (CPU first; move to a vertex shader once stable).
4. **Whitewater:** behind the peel point the wave becomes a rolling foam band that continues to shore, losing energy.

### 4.2 Swell & sets
- Inputs: primary swell height (face, ft), period (s), direction (deg); optional secondary swell.
- Waves arrive in **sets** of 3–7 separated by **lulls**. Longer period = bigger, more spaced, more powerful sets. Occasional clean-up set bigger than average.
- Sets are visible before they arrive: darker lines on the horizon, the horizon line rising, AI surfers paddling out to meet them. Spotting sets is a learnable skill.

### 4.3 Breaking wave model
Parameters along the crest (`s` = distance along crest):
- `phase(s, t)`: 0 unbroken swell → 1 steepening face → 2 lip pitching → 3 barrel (closed tube) → 4 broken / whitewater.
- **Peel speed:** how fast the break point moves along the crest. Too fast = closeout (unmakeable); too slow = mushy.
- **Hollowness:** how far the lip throws (0 = mushy, 1 = square barrel).
- Face height, face steepness, shoulder length.
- **Sections:** segments that break ahead of the peel (race them or float over them), driven by bathymetry irregularities.

The cross-section is a 2D profile (trough → face → crest → lip) interpolated between keyframe profiles per phase, swept along the crest line. The lip must curl, and the barrel must be a real hollow space the player can be inside.

### 4.4 Single source of truth: `sampleWave()`
A curling lip is an overhang: under it, one (x, z) has several water surfaces (trough, face, lip underside). A heightfield cannot represent that, so the wave is defined in **wave space** — `s` (distance along the crest) and `u` (arc length along the cross-section profile) — and both the mesh and the physics are generated from that same profile. Two queries expose it:

```ts
// Lowest water surface at (x, z): floating, paddling, far field, audio, spray.
sampleWave(x, z, t) → {
  height, normal, flowVelocity, phase,
  isInsideTube, foamAmount, distanceToLip
}

// Full 3D query for anything that can be under the lip (board, rider, camera, AI, barrel audio).
sampleWavePoint(x, y, z, t) → {
  isInsideWater, isInsideTube, nearestSurfacePoint, normal,
  signedDistance, flowVelocity, phase, foamAmount, distanceToLip, s, u
}
```
- `sampleWave()` and `sampleWavePoint()` both live in `src/ocean/waveField.ts` and read the same wave-space profile. Nothing else computes wave geometry.
- Board physics, surfer, AI, audio, and spray all query these.
- The rendered mesh **must** match it. Build a debug **wave probe** that draws sampled height/normal at the cursor and at the board, overlaid on the mesh, so mismatches are visible.
- Flow velocity matters: water moves up the face toward the lip. That's what pulls a surfer up the face and over the falls.

### 4.5 Bathymetry & break types
Each break defines a seabed (heightfield or spline-based) that determines where and how waves break. All breaks are fictional but based on real types:
- **Point break (home break):** long, consistent right-handers peeling along a cobblestone point. Long rides, multiple turns.
- **Beach break:** A-frame peaks off sandbars, lefts and rights, faster and less predictable, more closeouts. Sandbars shift between sessions.
- **Reef break:** shallow, hollow, powerful left with a very fast peel and heavy barrels. Wipeouts hurt (reef damage, longer hold-downs).
- **Outer reef (late game):** 20–40 ft faces, gun boards only, severe consequences.

### 4.6 Wind, tide, conditions
- **Wind:** offshore grooms the face, holds the wave up, and blows spray back off the crest; onshore makes the face choppy and the lip crumbly, and waves break earlier; cross-shore in between. Strength drives surface chop.
- **Tide:** low / mid / high changes where and how hard each break breaks (e.g. reef hollower at low, point fatter at high).
- Each session has a conditions object: swell(s), wind, tide curve over the session, time of day, water temp, crowd level.

### 4.7 Water rendering
- Fresnel sky reflection; depth-based color (deep blue-green offshore, turquoise over sand, darker over reef/kelp).
- **Subsurface scattering in the lip and face:** backlit translucent green-blue glow when the sun is behind the wave. This is the signature image of the game — prioritize it.
- Foam: crest foam, whitewater band, foam trails left by broken waves and by the board, drifting foam patches that fade.
- Spray: lip spray (offshore wind), rail spray on hard turns, paddling splashes.
- Caustics on sand in shallows; underwater light shafts.
- Screen water: droplets and sheeting after duck dives and wipeouts, draining off; underwater blur + tint.
- Sky: physically based sky, sun position from time of day, clouds, haze, optional sea fog.

---

## 5. First-Person Experience

### 5.1 Camera rig
- Camera sits at the surfer's eyes, attached to a head on a simulated body — not a floating camera. Head position comes from body state (crouch, lean, paddle stroke).
- Default FOV 85°, adjustable 70–110°.
- **Head stabilization:** partial horizon stabilization (configurable 0–100%) so board chatter and roll don't fully transfer to the view — like a real vestibular system.
- Comfort options from day one: head-bob intensity, roll intensity, optional vignette during fast rotation, camera-shake toggle.

### 5.2 Visible body
- **Paddling:** both arms visible, alternating strokes, hands entering the water with splash; board nose visible below.
- **Sitting:** legs dangling in the water when looking down; hands on the rails.
- **Riding:** look down to see feet on the deck in correct stance (regular/goofy setting); front arm in view during turns; back hand trailing in the face on bottom turns and in barrels.
- **Board:** waxed deck, visible leash, customizable color/graphic.
- **Gear:** wetsuit sleeves/booties by water temp, or boardshorts + rashguard in warm water.

### 5.3 Looking back
Real surfers constantly look back at the wave. **Hold right mouse = free-look:** decouples the head from steering so you can look over your shoulder at the wave or the horizon without turning. Release and steering intent returns to look direction. While paddling for a wave, looking back is how you judge position.

### 5.4 Third-person & replays
- First-person is the game. A third-person chase cam exists for debugging (dev builds) and as an optional accessibility setting.
- **Replays:** every ridden wave is recorded (deterministic inputs + periodic state snapshots). After a wave, watch it from cinematic cameras (beach photographer long lens, in-water angle, drone, chase). This is how the player sees themselves surf.

---

## 6. Surfer & Board Physics

### 6.1 State machine
```
Beach → EnteringWater → Paddling ⇄ Sitting
Paddling → DuckDive | TurtleRoll → Paddling
Sitting/Paddling → PaddlingForWave → Catching → PopUp
PopUp → Riding { Trim, BottomTurn, TopTurn, Cutback, Floater, Barrel, Air, Noseride }
Riding → KickOut → Paddling
Any active state → Wipeout → Underwater → Resurfacing → Recovering → Paddling
```
Each state owns its input mapping, camera behavior, body animation, and audio.

### 6.2 Board model
- Properties per board: length, width, thickness, volume (L), nose/tail rocker, rail type (soft/hard), tail shape, fin setup (single / twin / thruster / quad), weight.
- Derived characteristics: paddle speed, wave-catching ease, top speed, turn radius, hold in hollow waves, tail release, air ability, stability.
- Surfer weight + board volume → float ratio, which affects paddling and duck diving (too much volume can't duck dive; longboards must turtle roll).

### 6.3 Forces while riding (all tunable)
- Gravity along the wave face.
- Water flow from `sampleWave().flowVelocity` (pulls you up the face near the lip).
- Planing lift (speed-dependent) and hydrodynamic drag (wetted area, speed², stance).
- **Rail engagement:** lateral grip from rails + fins. Exceeding grip → controlled slide (tail release) or uncontrolled spin-out, depending on fins and input.
- **Weight distribution:** front foot = trim, speed, stability; back foot = pivot, tighter turns, stall.
- **Pumping:** timed compress/extend on the face converts body movement into speed. Good rhythm matched to the wave = speed gain; bad rhythm = drag.
- **Airborne:** ballistic board + surfer; rotation from takeoff input; landing quality from board alignment with the face and impact angle.

### 6.4 Paddling
- Alternating arm strokes; good rhythm = faster. Holding a single key auto-paddles at lower efficiency (accessibility).
- **Stamina:** paddling drains it, resting recovers it; cold water and long hold-downs drain it faster. Low stamina = slower paddling and a weaker pop-up.
- Steering via look direction + asymmetric strokes.
- Sit up to wait; quick spin (eggbeater kick) to face the beach when a wave comes.
- **Duck dive (shortboards):** timed press before whitewater/lip arrives — push the nose under, surface behind the wave. Bad timing = pushed back toward shore. **Turtle roll** for longboards.
- Currents: some breaks have a channel or rip that helps the paddle out; paddling through the impact zone is slow and punishing.

### 6.5 Catching & pop-up
- To catch a wave: be near the peak (not too deep, not too wide), face the shore, and paddle hard as the wave lifts you. Board speed must reach wave speed — too slow and it passes under you; too deep or late and the lip pitches you.
- **Feedback without meters:** board tilts nose-down, the roar behind you rises, camera pitches with the lift plus a subtle FOV push, the board starts to glide.
- **Pop-up:** press at the moment of glide. Early = wave passes; late = pearl (nosedive) or over the falls. Timing window scales with difficulty setting and board volume. Late, steep takeoffs are possible but risky (air drops).
- Looking down the line during the pop-up sets your initial angle.

### 6.6 Kick out
Pull out over the back of the wave before it closes out: clean exit, no penalty, faster paddle back.

---

## 7. Controls (keyboard + mouse default; all rebindable)

| Action | Input | Notes |
|---|---|---|
| Look / steer | Mouse | Look where you want to go; the head leads the turn |
| Free-look | Hold RMB | Look around without steering |
| Paddle left / right arm | A / D (alternate) | Rhythm = speed; hold W to auto-paddle |
| Sit up / lie down | S (when not riding) | Waiting in the lineup |
| Duck dive / turtle roll | Space (paddling) | Timing-based |
| Pop up | Space (catching) | Timing-based |
| Weight front / back | W / S (riding) | Trim & speed vs pivot & stall |
| Lean (turn intensity) | A / D (riding) | Mouse sets direction; lean sets how hard |
| Compress / pump | Shift (hold/release) | Rhythm generates speed; crouch for barrels |
| Ollie / launch | Space (riding, near lip) | Airs |
| Grab rail | Q / E | Barrel stability, grab airs |
| Hand drag | C | Stall in the barrel, tighten bottom turns |
| Kick out | X | Pull over the back |
| Replay last wave | R (after a ride) | |
| Pause | Esc | |

**Gamepad:** left stick = weight/lean, right stick = look, triggers = rails/pump, A = pop up / duck dive / ollie, bumpers = grabs, right-stick click = free-look. Rumble for rail vibration and impacts where supported.

---

## 8. Maneuvers

Detected from physics data (position on face, speed, turn radius, rail, airtime, rotation) — never canned animations.

- **Bottom turn** (frontside/backside): the foundation; power from speed + rail angle.
- **Top turn / snap:** vertical, hits the lip; spray amount = power.
- **Cutback / roundhouse cutback:** turn back toward the breaking part, rebound off the whitewater.
- **Re-entry:** vertical off the lip as it pitches.
- **Floater:** ride over a breaking section on top of the lip/whitewater.
- **Tube ride:** inside the barrel; deeper and longer = more points; must exit clean to score.
- **Tail slide / layback / blow tail:** controlled release.
- **Airs:** straight air, frontside/backside air, air reverse, 360s, grabs (late-game skill).
- **Longboard:** cross-step to the nose, hang five, hang ten, drop-knee cutback.
- **Speed generation:** pumping down the line to make a section.

---

## 9. Wipeouts & Underwater

- **Causes:** pearling, caught by the lip, catching a rail, failed air landing, hit by whitewater, clipped by a closeout, colliding with another surfer.
- **Sequence:** board flies away (leash yanks), player tumbles — camera spins with heavily reduced control, screen goes white-green with bubbles, sound becomes a muffled roar.
- **Hold-down:** breath shown diegetically (vision narrows, heartbeat). Swim toward the light (orient + stroke) or stay calm (staying still conserves breath). Bigger waves = longer hold-downs; a set landing on you can mean several waves in a row.
- **Reef:** hitting the reef costs stamina/health and damages the board.
- **Board damage:** dings, snapped boards on big days (feeds the career economy). Leashes can snap → swim in.
- No hard game over in Free Surf; the punishment is time and stamina. In heats, lost time is the cost.

---

## 10. Game Modes

1. **Free Surf:** pick a break and conditions (or "today's forecast") and surf as long as you want. The heart of the game.
2. **Session:** timed session with natural tide and wind change.
3. **Heat:** 20–30 min heats vs 1–3 AI surfers; priority rules; best two waves count (max 20.0).
4. **Career:** local contests → regional qualifiers → pro tour. Sponsors, travel, board quiver.
5. **Photo Mode:** pause anywhere, free camera, depth of field, filters, save image.
6. *(Stretch)* **Ghost Challenge:** beat a friend's ghost ride on the same seeded wave.
7. *(Stretch)* **Online lineup** with friends.

---

## 11. Scoring & Judging

Based on the criteria professional surfing judges use:
- Commitment & degree of difficulty
- Innovative & progressive maneuvers
- Combination of major maneuvers
- Variety of maneuvers
- Speed, power & flow

**Scale:** 0.1–10.0 per wave — 0–1.9 poor, 2.0–3.9 fair, 4.0–5.9 average, 6.0–7.9 good, 8.0–10.0 excellent. Five AI judges; drop the high and low, average the rest.

**Game rules:**
- Wave size and how critical the section is multiply value (the same turn in the pocket beats one on the shoulder).
- Falling at the end of a ride reduces the last maneuver's value; falling mid-wave ends scoring for that wave.
- Calibration targets: one clean bottom turn + top turn on a small wave ≈ 2–3; a deep barrel with a clean exit on a solid wave ≈ 8+.
- Post-wave card: detected maneuvers + judges' scores. No mid-ride score popups (Pillar 4). Optional subtle maneuver labels in Free Surf, off by default.

---

## 12. AI Surfers & the Lineup

- AI surfers sit, paddle for waves, ride, wipe out, and paddle back using **the same physics as the player** with an AI controller. No animation-only fakes. Skill levels vary.
- **Priority:** the surfer closest to the peak has the right of way.
- **Etiquette:** dropping in on someone with priority → in heats, an interference penalty; in Free Surf, local reputation loss (locals snake you, get vocal, eventually "send you in").
- Paddle battles and snaking (paddling around someone to steal position).
- Crowd level setting: empty → packed.
- **Ambient life:** beachgoers, a photographer, a lifeguard tower, dolphins, seals, pelicans gliding low over the faces, kelp beds.

---

## 13. Progression, Boards & Economy (Career)

- **Skill through use** (no skill points): paddle strength, pop-up timing window, wave knowledge per break (better positioning), barrel skill, air skill, big-wave composure (slower breath drain). Small capped increments.
- **Quiver:** shortboard, fish, step-up, gun, mid-length, longboard, foamie (lesson). Buy from a surf shop or order a custom from a shaper — choose dimensions and see predicted characteristics.
- **Money** from contest prize money and sponsor contracts. Sponsors want results *and* clips (ties into replays and photo mode).
- **Wetsuits:** 2/2, 3/2, 4/3, 5/4 + hood — trade warmth (stamina) for mobility.
- **Travel:** unlock breaks with budget + rank. Forecast screen per break (swell, wind, tide, water temp, crowd, rating). Chasing swells is part of the career.
- **Cosmetics:** board colors/sprays, wetsuits, boardshorts, wax.
- **Save system:** IndexedDB with a versioned save schema and migrations.

---

## 14. Audio (half of the feel)

- **Wave:** distant rumble, rising roar as a set approaches, lip impact boom, hollow whoosh with reverb inside the barrel, whitewater rumble.
- **Board:** rail hiss pitched by speed and rail engagement, fin hum, chatter on choppy faces, slap on landings.
- **Body:** paddle splashes, breathing (heavier with fatigue), effort on pop-up, heartbeat in hold-downs.
- **Underwater:** everything low-pass filtered, bubbles, muffled roar, sudden clarity + gasp on surfacing.
- **Ambient:** gulls, wind by strength, faint beach crowd, shore break.
- **Spatial:** positional audio for waves and surfers; AI call-outs ("Going left!", hoots, "Hey!" when dropped in on).
- **Music:** off while surfing by default; on in menus; optional playlist.

---

## 15. UI / HUD

- **In the water:** nothing by default. Contextual only: stamina when low; heat timer + priority indicator in Heat mode; optional compass/swell direction.
- **Post-wave card:** ride time, top speed, maneuvers, score.
- **Menus:** clean, ocean-inspired, ≤2 clicks from launch to the water. Free Surf spawns you sitting in the channel just outside the lineup (beach start optional).
- **Forecast screen:** per break — swell height/period/direction, wind, tide chart, water temp, crowd, rating.
- **Settings:** graphics presets + individual toggles, FOV, comfort options, audio sliders, rebinding, stance (regular/goofy), difficulty (pop-up window, rail assist).
- **Onboarding:** short optional "first wave" lesson on small, soft waves with a foamie: paddle, catch, pop up, angle, kick out. No text walls; contextual prompts that disappear once the action is done.

---

## 16. Build Phases

Each phase: build → run → verify acceptance criteria → I approve → commit → next. Never stub a system and call it done. If something is blocked, say so and propose an alternative.

**Phase 0 — Foundation**
Vite + TS + Three.js scaffold, fixed-timestep loop, action-based input with pointer lock, config system, debug panel, free-fly debug camera, flat placeholder ocean + sky, perf overlay.
✅ 60 fps; debug panel live-edits config; free-cam flies anywhere.

**Phase 1 — The Wave (most important phase)**
Far-field ocean, swell/set generator, one point break with bathymetry, parametric breaking wave (peel, lip, barrel, whitewater), `sampleWave()` + wave probe, basic water shading.
✅ From the free-cam: sets roll in, waves peel cleanly down the point, the barrel is a real hollow you can fly into without clipping, whitewater rolls to shore, the probe matches the mesh, and peel speed / hollowness / size are tunable live.

**Phase 2 — Core loop**
First-person rig with visible arms and board, paddling, sitting, catching, pop-up, trimming down the line, simple wipeout + resurface, third-person debug cam, comfort settings.
✅ A first-time player can paddle out, catch a wave, pop up, and ride down the line for 10+ seconds within 5 minutes.

**Phase 3 — Riding**
Full board physics (rails, fins, weight, pumping), bottom turn, top turn, cutback, floater, barrel riding, kick out, maneuver detector with debug overlay, last-wave third-person replay for tuning.
✅ Turns feel distinct and physics-driven; the detector correctly labels maneuvers in replay.

**Phase 4 — Wipeouts & impact zone**
All wipeout types, tumble cam, hold-downs, breath, leash, duck dive / turtle roll, getting caught inside by a set.
✅ Wipeouts are intense but never confusing; duck diving through a set is a learnable skill.

**Phase 5 — Look & sound**
SSS lip, foam, spray, offshore lip spray, screen water, underwater rendering, caustics, time of day, full audio pass.
✅ A screenshot of a backlit lip looks like a surf photo; audio alone tells you where the wave is.

**Phase 6 — Conditions & breaks**
Wind, tide, conditions system, beach break, reef break, forecast screen, break selection.
✅ The same break plays noticeably differently across conditions; the three breaks feel distinct.

**Phase 7 — Competition & crowd**
Judging, Heat mode, AI surfers on real physics, priority, etiquette/interference.
✅ A heat vs 2 AI surfers is fun and fair; AI never clips through waves or stutters.

**Phase 8 — Career & boards**
Quiver + shaper, wetsuits, skill-through-use, career ladder, economy, save system.
✅ A full career loop from first contest to tour is playable; boards feel meaningfully different.

**Phase 9 — Polish**
Photo mode, cinematic replays, gamepad + rumble, onboarding lesson, quality presets, performance pass, bug bash.
✅ Hits the performance target on Medium; a first-time player completes the lesson without help.

**Stretch:** outer-reef big-wave spot, ghost challenges, online lineup, custom break editor.

---

## 17. Known Hard Problems

- **Wave mesh vs physics agreement** — the #1 technical risk. If the board floats above or sinks into the visible face, the illusion dies. Solve it in Phase 1 with the probe.
- **First-person spatial awareness** — the player can't see the wave behind them. Mitigations: free-look, audio cues, light/shadow changes as the face rises, camera pitch on lift. Playtest early.
- **Motion sickness** — comfort settings ship in Phase 2, not Phase 9.
- **Rendering from inside the barrel** — camera inside a curved translucent surface: watch clipping, transparency sorting, and the near plane. Test in Phase 1 with the free-cam inside the tube.
- **Feel tuning** — budget heavy iteration; every feel parameter must be live-tunable.
- **Performance** — per-frame CPU mesh generation for the breaking wave; move to a vertex shader once the model is stable.

---

## 18. Rules for the AI Building This

- Read this whole file before writing code. Ask me questions about anything ambiguous **before** starting a phase.
- One phase at a time. At the end of each phase report: what was built, how to test it, what's tunable, known issues, and the acceptance checklist with honest pass/fail.
- Keep code modular per Section 3.
- No fake systems: don't fake physics with canned animations, don't hardcode the surfer's path on the wave.
- Any design decision not covered here goes in `docs/DECISIONS.md` with a one-line rationale.
- Type-check and run the game before claiming anything works. Commit at the end of each phase with a clear message.
