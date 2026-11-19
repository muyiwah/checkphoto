/**
 * Lighting advice for the face before (or after) the shot: too dark, too
 * bright, backlit, or lit from one side.
 *
 * Works on RGBA pixels as a canvas gives them (`ImageData`), already upright.
 */
import { bottom, centre, right, type Rect } from '../geometry/crop';

export type Lighting = 'unknown' | 'good' | 'tooDark' | 'tooBright' | 'backlit' | 'uneven';

/** Mean brightness (0–255) of the face, its on-screen left/right halves, and the background. */
export interface LightSample {
  face: number;
  left: number;
  right: number;
  background?: number;
}

/**
 * Thresholds lean generous on the dark side: darker skin in good light
 * often measures 70–110 and must not be told it is "too dark".
 */
export interface LightingThresholds {
  tooDark: number;
  tooBright: number;
  /** Backlit = background at least this bright … */
  backlitBackground: number;
  /** … and at least this much brighter than the face. */
  backlitGap: number;
  /** Uneven = one half of the face this fraction darker than the other. */
  uneven: number;
}

export const DEFAULT_THRESHOLDS: LightingThresholds = {
  tooDark: 55,
  tooBright: 215,
  backlitBackground: 175,
  backlitGap: 70,
  uneven: 0.4,
};

/** Smooths samples over frames (exponential moving average) so advice doesn't flicker. */
export function blendSamples(next: LightSample, previous: LightSample | null | undefined, weight = 0.3): LightSample {
  if (!previous) return next;
  const mix = (a: number, b: number) => b + (a - b) * weight;
  return {
    face: mix(next.face, previous.face),
    left: mix(next.left, previous.left),
    right: mix(next.right, previous.right),
    background:
      next.background === undefined || previous.background === undefined
        ? next.background
        : mix(next.background, previous.background),
  };
}

export function assessLighting(
  s: LightSample | null | undefined,
  t: LightingThresholds = DEFAULT_THRESHOLDS,
): Lighting {
  if (!s) return 'unknown';
  // Backlight first: a bright window behind the head also makes the face read dark.
  if (s.background !== undefined && s.background >= t.backlitBackground && s.background - s.face >= t.backlitGap) {
    return 'backlit';
  }
  if (s.face < t.tooDark) return 'tooDark';
  if (s.face > t.tooBright) return 'tooBright';
  const hi = Math.max(s.left, s.right);
  if (hi > 40 && (hi - Math.min(s.left, s.right)) / hi > t.uneven) return 'uneven';
  return 'good';
}

/** Minimal shape of a canvas `ImageData` (RGBA, 4 bytes per pixel). */
export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** Rec. 601 luma of the pixel at (x, y), clamped to the image. */
export function lumaAt(img: Pixels, x: number, y: number): number {
  const cx = Math.min(Math.max(Math.floor(x), 0), img.width - 1);
  const cy = Math.min(Math.max(Math.floor(y), 0), img.height - 1);
  const o = (cy * img.width + cx) * 4;
  return 0.299 * img.data[o] + 0.587 * img.data[o + 1] + 0.114 * img.data[o + 2];
}

function intersect(a: Rect, b: Rect): Rect {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  return { left, top, width: Math.min(right(a), right(b)) - left, height: Math.min(bottom(a), bottom(b)) - top };
}

const fromLTRB = (l: number, t: number, r: number, b: number): Rect => ({ left: l, top: t, width: r - l, height: b - t });

/** Mean luma over `r` on a grid×grid sample, or null if the clipped rect is too small. */
export function regionMean(img: Pixels, r: Rect, grid = 12): number | null {
  const c = intersect(r, { left: 0, top: 0, width: img.width, height: img.height });
  if (c.width < 2 || c.height < 2) return null;
  let sum = 0;
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      sum += lumaAt(img, c.left + ((i + 0.5) * c.width) / grid, c.top + ((j + 0.5) * c.height) / grid);
    }
  }
  return sum / (grid * grid);
}

/**
 * Measures face and background light around a face box (image pixels).
 * Uses the inner part of the box (skin, not hair). `mirror` swaps the halves
 * so "left" matches a mirrored selfie preview.
 */
export function sampleLight(img: Pixels, face: Rect, mirror = false): LightSample | null {
  const inner = fromLTRB(
    face.left + face.width * 0.2,
    face.top + face.height * 0.25,
    right(face) - face.width * 0.2,
    bottom(face) - face.height * 0.1,
  );
  const cx = centre(inner).x;
  const whole = regionMean(img, inner);
  const a = regionMean(img, fromLTRB(inner.left, inner.top, cx, bottom(inner)));
  const b = regionMean(img, fromLTRB(cx, inner.top, right(inner), bottom(inner)));
  if (whole === null || a === null || b === null) return null;
  const pad = face.width * 0.35;
  const eyeLevel = centre(face).y;
  const bg = [
    regionMean(img, fromLTRB(0, 0, img.width, face.top - face.height * 0.4)), // above the head
    regionMean(img, fromLTRB(0, face.top, face.left - pad, eyeLevel)), // beside it
    regionMean(img, fromLTRB(right(face) + pad, face.top, img.width, eyeLevel)),
  ].filter((v): v is number => v !== null);
  return {
    face: whole,
    left: mirror ? b : a,
    right: mirror ? a : b,
    background: bg.length ? bg.reduce((x, y) => x + y, 0) / bg.length : undefined,
  };
}

/** Short spoken/written advice for each lighting state (null when nothing to say). */
export function lightingTip(l: Lighting): string | null {
  switch (l) {
    case 'tooDark':
      return 'Too dark: face a window or turn on a light in front of you.';
    case 'tooBright':
      return 'Too bright: step out of direct sun or move away from the lamp.';
    case 'backlit':
      return 'Light is behind you: turn around so the light falls on your face.';
    case 'uneven':
      return 'One side of your face is in shadow: face the light square on.';
    default:
      return null;
  }
}
