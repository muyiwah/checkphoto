/**
 * Pixel-level helpers (pure, on RGBA byte arrays and 0–1 masks): background
 * replacement, hair-top detection from a person mask, and auto brightness.
 */

export const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace(/^#/, ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Keeps the person and replaces everything else with `bg`, in place. `mask` is
 * the person confidence (0–1) per pixel. The edge is softened between 0.35 and
 * 0.65 so hair does not get a hard cut-out outline.
 */
export function compositeOver(rgba: Uint8ClampedArray | Uint8Array, mask: ArrayLike<number>, bg: [number, number, number]): void {
  const n = mask.length;
  for (let i = 0; i < n; i++) {
    const a = smoothstep(0.35, 0.65, mask[i]);
    if (a >= 1) continue;
    const o = i * 4;
    rgba[o] = bg[0] + (rgba[o] - bg[0]) * a;
    rgba[o + 1] = bg[1] + (rgba[o + 1] - bg[1]) * a;
    rgba[o + 2] = bg[2] + (rgba[o + 2] - bg[2]) * a;
    rgba[o + 3] = 255;
  }
}

/**
 * Top of the person (hair or head covering) in a mask, looking only at a
 * vertical band around the face so a raised arm or a chair back is ignored.
 * Returns the first row where enough of the band is "person", or null.
 */
export function hairTopFromMask(
  mask: ArrayLike<number>,
  w: number,
  h: number,
  centreX: number,
  halfBand: number,
  threshold = 0.5,
  minCoverage = 0.3,
): number | null {
  const x0 = Math.max(0, Math.floor(centreX - halfBand));
  const x1 = Math.min(w - 1, Math.ceil(centreX + halfBand));
  const cols = x1 - x0 + 1;
  if (cols <= 0) return null;
  for (let y = 0; y < h; y++) {
    let hit = 0;
    for (let x = x0; x <= x1; x++) if (mask[y * w + x] >= threshold) hit++;
    if (hit / cols >= minCoverage) return y;
  }
  return null;
}

/** Mean Rec. 601 luma (0–255) of the pixels inside a rectangle. */
export function meanLuma(rgba: ArrayLike<number>, w: number, x0: number, y0: number, x1: number, y1: number): number {
  let sum = 0;
  let n = 0;
  for (let y = Math.floor(y0); y < y1; y++) {
    for (let x = Math.floor(x0); x < x1; x++) {
      const o = (y * w + x) * 4;
      sum += 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
      n++;
    }
  }
  return n ? sum / n : 0;
}

/**
 * Gain that moves the face towards a natural mid-brightness. Limited to
 * 0.85–1.35 so a dark-skinned face is never washed out and a good photo is
 * barely touched (within 8 % of the target = leave alone).
 */
export function gainFor(faceMean: number, target = 135): number {
  if (faceMean <= 0) return 1;
  const g = target / faceMean;
  if (Math.abs(g - 1) < 0.08) return 1;
  return Math.min(1.35, Math.max(0.85, g));
}

/** Multiplies RGB by `gain` in place (clamped by the array type). */
export function applyGain(rgba: Uint8ClampedArray | Uint8Array, gain: number): void {
  if (gain === 1) return;
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] *= gain;
    rgba[i + 1] *= gain;
    rgba[i + 2] *= gain;
  }
}
