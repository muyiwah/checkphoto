/**
 * The results checklist. Measured checks (geometry, light, resolution, upload
 * limits) are decided here, deterministically, on the device. Judgement checks
 * (expression, glasses, headwear…) start as `pending` and are filled in by the
 * AI judge (on-device Gemini Nano first, cloud only as a fallback).
 */
import { inRange, rangeLabel, type PhotoSpec } from '../specs/spec';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'pending';

/** Where a verdict came from; the UI shows 💻 for the first two and ☁️ for cloud. */
export type CheckSource = 'measured' | 'on-device' | 'cloud';

export type MeasuredCheckId =
  | 'headSize'
  | 'headStraight'
  | 'eyesOpen'
  | 'background'
  | 'evenLight'
  | 'resolution'
  | 'framing'
  | 'uploadSize'
  | 'fileSize';

/** Judgement checks the AI answers (the ids double as JSON keys in its output). */
export const AI_CHECK_IDS = [
  'expression',
  'mouthClosed',
  'eyesVisible',
  'glasses',
  'headwear',
  'hairOnFace',
  'shadows',
  'redEye',
  'plainBackground',
  'natural',
] as const;
export type AiCheckId = (typeof AI_CHECK_IDS)[number];

export type CheckId = MeasuredCheckId | AiCheckId;

export interface CheckItem {
  id: CheckId;
  label: string;
  status: CheckStatus;
  source: CheckSource;
  /** What we found. */
  detail?: string;
  /** What to do about it. */
  fix?: string;
}

export const AI_CHECK_LABELS: Record<AiCheckId, string> = {
  expression: 'Neutral expression',
  mouthClosed: 'Mouth closed',
  eyesVisible: 'Eyes clearly visible',
  glasses: 'No glasses or glare',
  headwear: 'No hat or head covering',
  hairOnFace: 'Hair clear of the face',
  shadows: 'No shadows on face or background',
  redEye: 'No red-eye',
  plainBackground: 'Plain background, no objects',
  natural: 'Natural, unedited look',
};

export interface MeasuredFacts {
  /** Head height (chin to crown) in the finished photo, mm. */
  headMm: number;
  /** Effective print resolution of the crop. */
  dpi: number;
  rollDeg?: number;
  yawDeg?: number;
  /** 0–1 openness per eye (1 − blink score). */
  leftEyeOpen?: number;
  rightEyeOpen?: number;
  /** Mean brightness of the left and right halves of the face, 0–255. */
  leftLight?: number;
  rightLight?: number;
  /** Background colour as measured or as replaced, `#RRGGBB`. */
  backgroundHex?: string;
  /** True when the app replaced the background with a spec colour. */
  backgroundReplaced: boolean;
  /** The crop ran past the source image edge and had to be padded. */
  cropPadded?: boolean;
  /** Digital export, when the user is making an upload file. */
  exportPx?: { width: number; height: number };
  exportKb?: number;
}

/** Tolerances (kept in one place so tests and UI agree). */
export const LIMITS = {
  headToleranceMm: 0.25,
  maxRollDeg: 6,
  maxYawDeg: 10,
  minEyeOpen: 0.15,
  maxLightImbalance: 0.35,
  /**
   * Max RGB distance between a measured background and an allowed colour.
   * Must stay below white↔cream (≈37) so a white wall doesn't pass as UK cream.
   */
  backgroundDistance: 18,
};

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace(/^#/, ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export function colourDistance(a: string, b: string): number {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

const orList = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;

/** Builds the measured checks plus `pending` placeholders for every AI check. */
export function buildChecklist(spec: PhotoSpec, f: MeasuredFacts): CheckItem[] {
  const items: CheckItem[] = [];
  const m = (id: MeasuredCheckId, label: string, status: CheckStatus, detail?: string, fix?: string) =>
    items.push({ id, label, status, source: 'measured', detail, fix });

  // Head size
  const range = rangeLabel(spec.headHeight);
  const head = `${f.headMm.toFixed(1)} mm`;
  if (inRange(spec.headHeight, f.headMm, LIMITS.headToleranceMm)) {
    m('headSize', 'Head size', 'pass', `Head is ${head} (allowed ${range}).`);
  } else {
    const tooBig = f.headMm > spec.headHeight.max;
    m('headSize', 'Head size', 'fail', `Head is ${head}; it must be ${range}.`,
      tooBig ? 'Auto-fix can shrink it, or step back from the camera.' : 'Auto-fix can enlarge it, or move closer.');
  }

  // Head straight
  if (f.rollDeg === undefined || f.yawDeg === undefined) {
    m('headStraight', 'Facing the camera', 'pending', 'Could not measure head angle.');
  } else {
    const roll = Math.abs(f.rollDeg);
    const yaw = Math.abs(f.yawDeg);
    if (roll <= LIMITS.maxRollDeg && yaw <= LIMITS.maxYawDeg) {
      m('headStraight', 'Facing the camera', 'pass');
    } else if (roll > LIMITS.maxRollDeg) {
      m('headStraight', 'Facing the camera', 'fail', `Head is tilted ${Math.round(roll)}°.`, 'Keep your head level.');
    } else {
      m('headStraight', 'Facing the camera', 'fail', `Head is turned ${Math.round(yaw)}°.`, 'Look straight at the camera.');
    }
  }

  // Eyes open (measured from landmarks; the AI also judges visibility/glare)
  const eyes = [f.leftEyeOpen, f.rightEyeOpen].filter((e): e is number => e !== undefined);
  if (eyes.length === 0) {
    m('eyesOpen', 'Both eyes open', 'pending', 'Could not measure the eyes.');
  } else if (eyes.every((e) => e >= LIMITS.minEyeOpen)) {
    m('eyesOpen', 'Both eyes open', 'pass');
  } else {
    m('eyesOpen', 'Both eyes open', 'fail', 'An eye looks closed.', 'Retake with both eyes open.');
  }

  // Background colour
  const allowed = spec.backgrounds.map((b) => b.name.toLowerCase());
  const match = f.backgroundHex
    ? spec.backgrounds.find((b) => colourDistance(b.hex, f.backgroundHex!) <= LIMITS.backgroundDistance)
    : undefined;
  if (match) {
    m('background', 'Background colour', 'pass', `Plain ${match.name.toLowerCase()} background.`);
  } else if (f.backgroundReplaced) {
    m('background', 'Background colour', 'warn', `This document asks for ${orList(allowed)}.`, 'Pick an allowed colour.');
  } else {
    m('background', 'Background colour', 'warn',
      f.backgroundHex ? `Background doesn't look ${orList(allowed)}.` : 'Background not checked.',
      `Use auto-fix to replace it with ${orList(allowed)}.`);
  }

  // Even light
  if (f.leftLight !== undefined && f.rightLight !== undefined) {
    const hi = Math.max(f.leftLight, f.rightLight);
    const lo = Math.min(f.leftLight, f.rightLight);
    if (hi <= 0 || (hi - lo) / hi <= LIMITS.maxLightImbalance) {
      m('evenLight', 'Even light on the face', 'pass');
    } else {
      m('evenLight', 'Even light on the face', 'warn', 'One side of the face is in shadow.', 'Face the light square on.');
    }
  }

  // Resolution
  // Compare what the message shows: 299.7 dpi is 300, not "300, needs 300".
  if (Math.round(f.dpi) >= spec.printDpi) {
    m('resolution', 'Sharp enough to print', 'pass');
  } else {
    m('resolution', 'Sharp enough to print', 'warn',
      `Only ${Math.round(f.dpi)} dpi at print size (needs ${spec.printDpi}).`, 'Move closer or use a better camera.');
  }

  if (f.cropPadded) {
    m('framing', 'Whole head and shoulders in frame', 'warn', 'The photo had to be padded at the edge.',
      'Step back so there is space around your head.');
  }

  // Digital upload limits
  const d = spec.digital;
  if (d && f.exportPx) {
    const { width, height } = f.exportPx;
    const ok = (r: { min: number; max: number } | undefined, v: number) => !r || (v >= r.min && v <= r.max);
    if (ok(d.widthPx, width) && ok(d.heightPx, height)) {
      m('uploadSize', 'Upload pixel size', 'pass', `${width}×${height} px.`);
    } else {
      m('uploadSize', 'Upload pixel size', 'fail', `${width}×${height} px is outside the allowed size.`, 'Export with the upload preset.');
    }
  }
  if (d && f.exportKb !== undefined) {
    const kb = Math.round(f.exportKb);
    if (d.maxKb !== undefined && f.exportKb > d.maxKb) {
      m('fileSize', 'Upload file size', 'fail', `${kb} KB; the limit is ${d.maxKb} KB.`, 'Export again at lower quality.');
    } else if (d.minKb !== undefined && f.exportKb < d.minKb) {
      m('fileSize', 'Upload file size', 'fail', `${kb} KB; it must be at least ${d.minKb} KB.`, 'Export again at higher quality.');
    } else {
      m('fileSize', 'Upload file size', 'pass', `${kb} KB.`);
    }
  }

  for (const id of AI_CHECK_IDS) {
    items.push({ id, label: AI_CHECK_LABELS[id], status: 'pending', source: 'on-device' });
  }
  return items;
}

/** Overall verdict: any fail → fail; any warn or pending → warn; else pass. */
export function overall(items: CheckItem[]): CheckStatus {
  if (items.some((i) => i.status === 'fail')) return 'fail';
  if (items.some((i) => i.status === 'warn' || i.status === 'pending')) return 'warn';
  return 'pass';
}
