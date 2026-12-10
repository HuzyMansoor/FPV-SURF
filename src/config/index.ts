import { coerceParam, type ConfigSection, type ParamValue, type SectionValues } from './schema';
import { simConfig } from './sim';
import { renderConfig } from './render';
import { cameraConfig, chaseCamConfig, comfortConfig, freeCamConfig } from './camera';
import { boardConfig, catchConfig, paddleConfig, rideConfig, wipeoutConfig } from './surfer';
export { FIN_SETUPS, type FinSetup } from './surfer';
import { skyConfig } from './sky';
import { oceanConfig, underwaterConfig, waterLookConfig } from './ocean';
import { swellConfig } from './swell';
import { pointBreakConfig } from './pointBreak';
import { probeConfig } from './probe';
import { breakingConfig } from './breaking';
import { debugConfig } from './debug';
import { tutorialConfig } from './tutorial';
import { maneuverConfig, replayConfig } from './scoring';

export {
  simConfig,
  renderConfig,
  cameraConfig,
  comfortConfig,
  chaseCamConfig,
  freeCamConfig,
  paddleConfig,
  catchConfig,
  rideConfig,
  wipeoutConfig,
  boardConfig,
  skyConfig,
  oceanConfig,
  waterLookConfig,
  underwaterConfig,
  swellConfig,
  pointBreakConfig,
  probeConfig,
  breakingConfig,
  debugConfig,
  tutorialConfig,
  maneuverConfig,
  replayConfig,
};

/** Every config section, in debug-panel order. */
export const ALL_SECTIONS: readonly ConfigSection[] = [
  simConfig,
  renderConfig,
  cameraConfig,
  comfortConfig,
  tutorialConfig,
  paddleConfig,
  catchConfig,
  rideConfig,
  wipeoutConfig,
  boardConfig,
  maneuverConfig,
  replayConfig,
  chaseCamConfig,
  freeCamConfig,
  swellConfig,
  pointBreakConfig,
  breakingConfig,
  oceanConfig,
  waterLookConfig,
  underwaterConfig,
  skyConfig,
  probeConfig,
  debugConfig,
];

const EXPORT_FORMAT = 'fpv-surf-config';
const EXPORT_VERSION = 1;

type ChangeListener = (key: string) => void;
const listeners = new Map<string, Set<ChangeListener>>();

/** Subscribe to changes of one section. Only needed by systems that must rebuild on change; most read values live. */
export function onConfigChange(section: ConfigSection, listener: ChangeListener): () => void {
  let set = listeners.get(section.id);
  if (!set) listeners.set(section.id, (set = new Set()));
  set.add(listener);
  return () => set.delete(listener);
}

/** Call after mutating `section.values[key]` from outside the setter (the debug panel does this). */
export function notifyConfigChange(section: ConfigSection, key: string): void {
  listeners.get(section.id)?.forEach((l) => l(key));
}

export function setConfigValue<T extends SectionValues, K extends keyof T & string>(
  section: ConfigSection<T>,
  key: K,
  value: T[K],
): void {
  const coerced = coerceParam(section.meta[key], value);
  if (coerced === undefined || coerced === section.values[key]) return;
  (section.values as SectionValues)[key] = coerced;
  notifyConfigChange(section as unknown as ConfigSection, key);
}

export interface ConfigExport {
  format: typeof EXPORT_FORMAT;
  version: number;
  sections: Record<string, Record<string, ParamValue>>;
}

export function exportConfig(): ConfigExport {
  const sections: ConfigExport['sections'] = {};
  for (const s of ALL_SECTIONS) sections[s.id] = { ...s.values };
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, sections };
}

export interface ImportReport {
  applied: number;
  /** "section.key: reason" for every value that was not applied. */
  rejected: string[];
}

/** Apply an untrusted JSON object. Invalid values are skipped and reported, never applied. */
export function importConfig(data: unknown): ImportReport {
  const report: ImportReport = { applied: 0, rejected: [] };
  if (!isRecord(data) || data['format'] !== EXPORT_FORMAT || !isRecord(data['sections'])) {
    report.rejected.push(`not an ${EXPORT_FORMAT} file`);
    return report;
  }
  const incoming = data['sections'];
  for (const [sectionId, rawValues] of Object.entries(incoming)) {
    const section = ALL_SECTIONS.find((s) => s.id === sectionId);
    if (!section || !isRecord(rawValues)) {
      report.rejected.push(`${sectionId}: unknown section`);
      continue;
    }
    for (const [key, raw] of Object.entries(rawValues)) {
      const meta = section.meta[key];
      const value = meta ? coerceParam(meta, raw) : undefined;
      if (value === undefined) {
        report.rejected.push(`${sectionId}.${key}: ${meta ? 'invalid value' : 'unknown key'}`);
        continue;
      }
      if (section.values[key] !== value) {
        (section.values as SectionValues)[key] = value;
        notifyConfigChange(section, key);
      }
      report.applied++;
    }
  }
  return report;
}

export function resetConfig(): void {
  for (const s of ALL_SECTIONS) {
    for (const key of Object.keys(s.defaults)) {
      const d = s.defaults[key];
      if (d !== undefined && s.values[key] !== d) {
        (s.values as SectionValues)[key] = d;
        notifyConfigChange(s, key);
      }
    }
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
