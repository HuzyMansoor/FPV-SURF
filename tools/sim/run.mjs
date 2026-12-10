// Headless sim harness: loads TS sources through the project's own Vite (SSR module loader).
//   MOD=maneuvers node tools/sim/run.mjs turns 5 [swell.condition=storm] [-v]   scripted riding vs the maneuver detector
//   MOD=coached   node tools/sim/run.mjs 6                                      beginner bot: catches with only the lesson prompts
// Env: TRACE=1 per-0.1 s telemetry; CATCH=1 catch waves with the coached bot instead of the place-on-face fixture.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { createServer } = await import(resolve(root, 'node_modules/vite/dist/node/index.js'));
const server = await createServer({ root, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const mod = await server.ssrLoadModule('/tools/sim/' + (process.env.MOD ?? 'maneuvers') + '.ts');
  await mod.main(process.argv.slice(2));
} finally { await server.close(); }
