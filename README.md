# FPV SURF

First-person surfing game for desktop browsers. Vite + TypeScript + Three.js.

- Spec: [`docs/GAME_SPEC.md`](docs/GAME_SPEC.md)
- Design decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run typecheck  # must pass before anything is "done"
npm run build      # static build in dist/
```

## Current controls (Phase 0, debug free cam)

| Input | Action |
|---|---|
| Click | Capture mouse (look around) |
| Mouse | Look |
| W A S D / arrows | Fly |
| E / Space, Q / C | Up / down |
| Shift | Boost |
| Mouse wheel | Change fly speed |
| ` (backtick) | Toggle debug panel (dev builds) |
| Esc | Release mouse |
