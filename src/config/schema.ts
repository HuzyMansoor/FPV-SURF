/**
 * Config schema: every tunable is a field on a typed section, with metadata
 * (range, step, label) that drives the debug panel and JSON import validation.
 */

export type ParamValue = number | boolean | string;

export interface NumberMeta {
  readonly type: 'number';
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly label?: string;
  /** Integer-only values are rounded on import. */
  readonly integer?: boolean;
}
export interface BoolMeta {
  readonly type: 'boolean';
  readonly label?: string;
}
export interface ColorMeta {
  readonly type: 'color';
  readonly label?: string;
}
export interface OptionsMeta {
  readonly type: 'options';
  readonly options: readonly string[];
  readonly label?: string;
}
export type ParamMeta = NumberMeta | BoolMeta | ColorMeta | OptionsMeta;

type MetaFor<V> = V extends number
  ? NumberMeta
  : V extends boolean
    ? BoolMeta
    : V extends string
      ? ColorMeta | OptionsMeta
      : never;

export type SectionMeta<T> = { readonly [K in keyof T]: MetaFor<T[K]> };

export type SectionValues = Record<string, ParamValue>;

export interface ConfigSection<T extends SectionValues = SectionValues> {
  readonly id: string;
  readonly label: string;
  /** Live values. Systems read these every frame; the debug panel mutates them. */
  readonly values: T;
  readonly defaults: Readonly<T>;
  readonly meta: SectionMeta<T>;
}

export function defineSection<T extends SectionValues>(
  id: string,
  label: string,
  defaults: T,
  meta: SectionMeta<T>,
): ConfigSection<T> {
  return { id, label, values: { ...defaults }, defaults: Object.freeze({ ...defaults }), meta };
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * Coerce an untrusted value (from imported JSON) to a valid value for `meta`,
 * or return undefined if it can't be.
 */
export function coerceParam(meta: ParamMeta, raw: unknown): ParamValue | undefined {
  switch (meta.type) {
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
      const v = meta.integer ? Math.round(raw) : raw;
      return Math.min(meta.max, Math.max(meta.min, v));
    }
    case 'boolean':
      return typeof raw === 'boolean' ? raw : undefined;
    case 'color':
      return typeof raw === 'string' && HEX_COLOR.test(raw) ? raw.toLowerCase() : undefined;
    case 'options':
      return typeof raw === 'string' && meta.options.includes(raw) ? raw : undefined;
  }
}
