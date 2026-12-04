import { Pane, type FolderApi } from 'tweakpane';
import {
  ALL_SECTIONS,
  exportConfig,
  importConfig,
  notifyConfigChange,
  onConfigChange,
  resetConfig,
} from '../config';
import type { ConfigSection, ParamMeta } from '../config/schema';

/** Read-only values shown live in the panel (camera position, speed…). */
export type Monitors = Record<string, string | number>;

/**
 * Debug panel generated from config metadata: every config field appears
 * automatically with its range. Dev builds only; toggled with backtick.
 */
export class DebugPanel {
  private readonly pane: Pane;
  private readonly status = { message: 'ready' };

  constructor(monitors: Monitors) {
    const container = document.createElement('div');
    container.className = 'debug-panel';
    document.body.appendChild(container);
    this.pane = new Pane({ container, title: 'FPV SURF debug  ( ` )' });
    // Keep clicks on the panel from reaching the canvas (no pointer-lock grab).
    container.addEventListener('mousedown', (e) => e.stopPropagation());

    this.addFileControls();
    const live = this.pane.addFolder({ title: 'Live', expanded: true });
    for (const key of Object.keys(monitors)) {
      live.addBinding(monitors, key, key === 'probe' ? { readonly: true, multiline: true, rows: 2 } : { readonly: true });
    }
    for (const section of ALL_SECTIONS) this.addSection(section);

    // Values changed by code (wheel speed, import, reset) must show up in the panel.
    for (const section of ALL_SECTIONS) onConfigChange(section, () => this.pane.refresh());
  }

  /** Adds a button to the "Checks" folder. */
  addCheck(title: string, run: () => string): void {
    if (!this.checks) {
      this.checks = this.pane.addFolder({ title: 'Checks', expanded: true });
      this.checks.addBinding(this.checkResult, 'text', { readonly: true, multiline: true, rows: 6, label: 'result' });
    }
    this.checks.addButton({ title }).on('click', () => {
      this.checkResult.text = run();
      this.pane.refresh();
    });
  }

  private checks: FolderApi | null = null;
  private readonly checkResult = { text: '' };

  get visible(): boolean {
    return !this.pane.hidden;
  }

  set visible(v: boolean) {
    this.pane.hidden = !v;
  }

  toggle(): void {
    this.visible = !this.visible;
  }

  private addSection(section: ConfigSection): void {
    const folder = this.pane.addFolder({ title: section.label, expanded: false });
    for (const key of Object.keys(section.meta)) {
      const meta = section.meta[key];
      if (!meta) continue;
      addParam(folder, section, key, meta);
    }
  }

  private addFileControls(): void {
    const f = this.pane.addFolder({ title: 'Tunables JSON', expanded: false });
    f.addButton({ title: 'Export (download + copy)' }).on('click', () => this.export());
    f.addButton({ title: 'Import file…' }).on('click', () => this.import());
    f.addButton({ title: 'Reset all to defaults' }).on('click', () => {
      resetConfig();
      this.setStatus('reset to defaults');
    });
    f.addBinding(this.status, 'message', { readonly: true, label: 'status' });
  }

  private export(): void {
    const json = JSON.stringify(exportConfig(), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `fpv-surf-tunables-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    navigator.clipboard?.writeText(json).catch(() => undefined);
    this.setStatus('exported');
  }

  private import(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const report = importConfig(JSON.parse(await file.text()) as unknown);
        if (report.rejected.length) console.warn('[config import] rejected:', report.rejected);
        this.setStatus(`applied ${report.applied}, rejected ${report.rejected.length}`);
      } catch (err) {
        console.error('[config import]', err);
        this.setStatus('import failed: not valid JSON');
      }
    };
    input.click();
  }

  private setStatus(message: string): void {
    this.status.message = message;
    this.pane.refresh();
  }
}

function addParam(folder: FolderApi, section: ConfigSection, key: string, meta: ParamMeta): void {
  const label = meta.label ?? key;
  const target = section.values;
  let binding;
  switch (meta.type) {
    case 'number':
      binding = folder.addBinding(target, key, {
        label,
        min: meta.min,
        max: meta.max,
        ...(meta.step !== undefined ? { step: meta.step } : {}),
      });
      break;
    case 'boolean':
      binding = folder.addBinding(target, key, { label });
      break;
    case 'color':
      binding = folder.addBinding(target, key, { label, view: 'color' });
      break;
    case 'options':
      binding = folder.addBinding(target, key, {
        label,
        options: Object.fromEntries(meta.options.map((o) => [o, o])),
      });
      break;
  }
  binding.on('change', () => notifyConfigChange(section, key));
}
