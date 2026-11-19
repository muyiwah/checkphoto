/**
 * Document photo specifications (passport, visa, ID, exam photos).
 *
 * The bundled table lives in `specs.json` (later also served through Remote
 * Config). Every length is converted to millimetres when parsed. A spec that
 * has not been compared with its official source keeps `lastChecked: null`
 * and/or lists the doubtful fields in `unverified`; the UI must warn for those.
 */

export const SPECS_SCHEMA_VERSION = 1;

export type DocKind = 'passport' | 'visa' | 'id' | 'exam' | 'other';
const DOC_KINDS: readonly DocKind[] = ['passport', 'visa', 'id', 'exam', 'other'];

const MM_PER_UNIT = { mm: 1, cm: 10, in: 25.4 } as const;
type Unit = keyof typeof MM_PER_UNIT;

/** Field names that may appear (first segment) in a spec's `unverified` list. */
const VERIFIABLE_FIELDS = new Set([
  'size',
  'headHeight',
  'eyeLineFromBottom',
  'crownMarginTop',
  'background',
  'digital',
  'source',
  'printDpi',
]);

export class SpecError extends Error {
  constructor(specId: string, message: string) {
    super(`Spec "${specId}": ${message}`);
    this.name = 'SpecError';
  }
}

/** A min/max length in millimetres (min === max for a fixed value). */
export interface MmRange {
  min: number;
  max: number;
}

export interface PxRange {
  min: number;
  max: number;
}

export interface Background {
  name: string;
  /** Upper-case `#RRGGBB`. */
  hex: string;
}

/** Limits for a photo uploaded to an online form. */
export interface DigitalSpec {
  widthPx?: PxRange;
  heightPx?: PxRange;
  minKb?: number;
  maxKb?: number;
  format: string;
}

export interface PhotoSpec {
  id: string;
  /** ISO 3166-1 alpha-2, or "EU" / "INT". */
  country: string;
  countryName: string;
  document: string;
  kind: DocKind;
  widthMm: number;
  heightMm: number;
  /** Chin to crown (top of the hair). */
  headHeight: MmRange;
  eyeLineFromBottom?: MmRange;
  crownMarginTop?: MmRange;
  backgrounds: Background[];
  digital?: DigitalSpec;
  printDpi: number;
  notes?: string;
  /** Official page the values come from (https). */
  source: string;
  /** ISO date a person last compared the values with `source`; null = never. */
  lastChecked: string | null;
  unverified: string[];
}

// ---- range helpers -------------------------------------------------------

export const mid = (r: MmRange): number => (r.min + r.max) / 2;

export const inRange = (r: MmRange, v: number, tolerance = 0): boolean =>
  v >= r.min - tolerance && v <= r.max + tolerance;

const fmt = (v: number): string =>
  Number.isInteger(Math.round(v * 1e6) / 1e6) ? Math.round(v).toString() : v.toFixed(1);

export const rangeLabel = (r: MmRange): string =>
  r.min === r.max ? `${fmt(r.min)} mm` : `${fmt(r.min)}–${fmt(r.max)} mm`;

// ---- derived values ------------------------------------------------------

/** Checked against the source, with nothing left unconfirmed. */
export const isVerified = (s: PhotoSpec): boolean =>
  s.lastChecked !== null && s.unverified.length === 0;

/** True for `field` itself or anything under an unverified parent ("digital" covers "digital.maxKb"). */
export const isFieldUnverified = (s: PhotoSpec, field: string): boolean =>
  s.unverified.some((f) => f === field || field.startsWith(`${f}.`));

/** Pixel size of the print image at the spec's DPI. */
export function printPixels(s: PhotoSpec): { width: number; height: number } {
  const px = (mm: number) => Math.round((mm / 25.4) * s.printDpi);
  return { width: px(s.widthMm), height: px(s.heightMm) };
}

/** "35×45 mm", or "2×2 in" when both sides are whole inches. */
export function sizeLabel(s: PhotoSpec): string {
  const wholeInches = (mm: number) => Math.abs(mm / 25.4 - Math.round(mm / 25.4)) < 1e-9;
  if (wholeInches(s.widthMm) && wholeInches(s.heightMm)) {
    return `${fmt(s.widthMm / 25.4)}×${fmt(s.heightMm / 25.4)} in`;
  }
  return `${fmt(s.widthMm)}×${fmt(s.heightMm)} mm`;
}

/** Flag emoji from the country code; 🇪🇺 for EU, 🌐 for anything else. */
export function flag(s: PhotoSpec): string {
  if (s.country === 'EU') return '🇪🇺';
  if (!/^[A-Z]{2}$/.test(s.country)) return '🌐';
  return String.fromCodePoint(...[...s.country].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

// ---- parsing -------------------------------------------------------------

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function unitOf(raw: unknown, id: string): number {
  const u = (raw ?? 'mm') as string;
  if (!(u in MM_PER_UNIT)) throw new SpecError(id, `unknown unit "${String(raw)}" (use mm, cm or in)`);
  return MM_PER_UNIT[u as Unit];
}

function parseMmRange(raw: unknown, id: string, field: string): MmRange {
  if (!isObj(raw)) throw new SpecError(id, `${field} must be an object`);
  const k = unitOf(raw.unit, id);
  const min = num(raw.min);
  const max = num(raw.max);
  if (min === undefined || max === undefined) throw new SpecError(id, `${field} needs min and max`);
  if (min <= 0 || max < min) throw new SpecError(id, `${field} has an invalid range ${min}–${max}`);
  return { min: min * k, max: max * k };
}

function parsePxRange(raw: unknown, id: string, field: string): PxRange | undefined {
  if (raw === undefined || raw === null) return undefined;
  const min = isObj(raw) ? num(raw.min) : undefined;
  const max = isObj(raw) ? num(raw.max) : undefined;
  if (min === undefined || max === undefined || min <= 0 || max < min) {
    throw new SpecError(id, `${field} has an invalid range`);
  }
  return { min: Math.trunc(min), max: Math.trunc(max) };
}

function parseDigital(raw: unknown, id: string): DigitalSpec | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObj(raw)) throw new SpecError(id, 'digital must be an object');
  const d: DigitalSpec = {
    widthPx: parsePxRange(raw.widthPx, id, 'digital.widthPx'),
    heightPx: parsePxRange(raw.heightPx, id, 'digital.heightPx'),
    minKb: num(raw.minKb),
    maxKb: num(raw.maxKb),
    format: typeof raw.format === 'string' ? raw.format : 'jpeg',
  };
  if (d.minKb !== undefined && d.maxKb !== undefined && d.maxKb < d.minKb) {
    throw new SpecError(id, 'digital.maxKb is below minKb');
  }
  return d;
}

function parseBackground(raw: unknown, id: string): Background {
  const hex = isObj(raw) && typeof raw.hex === 'string' ? raw.hex.replace(/^#/, '') : '';
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new SpecError(id, `background hex "${isObj(raw) ? String(raw.hex) : ''}" is not #RRGGBB`);
  }
  const name = isObj(raw) && typeof raw.name === 'string' ? raw.name : 'Background';
  return { name, hex: `#${hex.toUpperCase()}` };
}

/** Validates one raw spec object. Throws SpecError on anything unusable. */
export function parseSpec(raw: unknown): PhotoSpec {
  if (!isObj(raw)) throw new Error('Spec is not an object');
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id) throw new Error('Spec without an id');

  const size = raw.size;
  if (!isObj(size)) throw new SpecError(id, 'missing size');
  const k = unitOf(size.unit, id);
  const w = num(size.width);
  const h = num(size.height);
  if (w === undefined || h === undefined || w <= 0 || h <= 0) {
    throw new SpecError(id, 'size needs positive width and height');
  }
  const widthMm = w * k;
  const heightMm = h * k;

  if (raw.headHeight === undefined) throw new SpecError(id, 'missing headHeight');
  const headHeight = parseMmRange(raw.headHeight, id, 'headHeight');
  if (headHeight.max >= heightMm) throw new SpecError(id, 'headHeight is not smaller than the photo');

  const eyeLineFromBottom =
    raw.eyeLineFromBottom == null ? undefined : parseMmRange(raw.eyeLineFromBottom, id, 'eyeLineFromBottom');
  if (eyeLineFromBottom && eyeLineFromBottom.max >= heightMm) {
    throw new SpecError(id, 'eyeLineFromBottom is outside the photo');
  }
  const crownMarginTop =
    raw.crownMarginTop == null ? undefined : parseMmRange(raw.crownMarginTop, id, 'crownMarginTop');

  const backgrounds = (Array.isArray(raw.background) ? raw.background : []).map((b) => parseBackground(b, id));
  if (backgrounds.length === 0) throw new SpecError(id, 'needs at least one background');

  const source = typeof raw.source === 'string' ? raw.source : '';
  if (!source.startsWith('https://')) throw new SpecError(id, 'source must be an https URL');

  const unverified = Array.isArray(raw.unverified) ? raw.unverified.map(String) : [];
  for (const f of unverified) {
    if (!VERIFIABLE_FIELDS.has(f.split('.')[0])) throw new SpecError(id, `unknown unverified field "${f}"`);
  }

  const lastChecked = typeof raw.lastChecked === 'string' ? raw.lastChecked : null;
  if (lastChecked !== null && Number.isNaN(Date.parse(lastChecked))) {
    throw new SpecError(id, `lastChecked "${lastChecked}" is not a date`);
  }

  if (typeof raw.document !== 'string' || !raw.document) throw new SpecError(id, 'missing document');
  const kind = (raw.kind ?? 'other') as DocKind;
  if (!DOC_KINDS.includes(kind)) throw new SpecError(id, `unknown kind "${String(raw.kind)}"`);

  return {
    id,
    country: typeof raw.country === 'string' ? raw.country.toUpperCase() : '',
    countryName: typeof raw.countryName === 'string' ? raw.countryName : '',
    document: raw.document,
    kind,
    widthMm,
    heightMm,
    headHeight,
    eyeLineFromBottom,
    crownMarginTop,
    backgrounds,
    digital: parseDigital(raw.digital, id),
    printDpi: Math.trunc(num(raw.printDpi) ?? 300),
    notes: typeof raw.notes === 'string' ? raw.notes : undefined,
    source,
    lastChecked,
    unverified,
  };
}

/**
 * Parses a whole specs document (bundled file or Remote Config value).
 * Rejects an unknown schema version, any bad spec and duplicate ids, so a
 * broken table fails loudly instead of shipping.
 */
export function parseSpecs(doc: unknown): PhotoSpec[] {
  const root = typeof doc === 'string' ? (JSON.parse(doc) as unknown) : doc;
  if (!isObj(root)) throw new Error('Specs document is not an object');
  if (root.schemaVersion !== SPECS_SCHEMA_VERSION) {
    throw new Error(`Unsupported specs schemaVersion ${String(root.schemaVersion)}`);
  }
  if (!Array.isArray(root.specs)) throw new Error('Specs document has no specs list');
  const specs = root.specs.map(parseSpec);
  const seen = new Set<string>();
  for (const s of specs) {
    if (seen.has(s.id)) throw new Error(`Duplicate spec id "${s.id}"`);
    seen.add(s.id);
  }
  return specs;
}
