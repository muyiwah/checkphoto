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

/**
 * The luma level (0-255, Rec. 601) that only the brightest 2 % of the whole
 * photo exceeds. It tells how well the photo was exposed without looking at
 * how light or dark the face is.
 */
export function highlightLuma(rgba: ArrayLike<number>, fraction = 0.02): number {
  const hist = new Array<number>(256).fill(0);
  const n = Math.floor(rgba.length / 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    hist[Math.round(0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2])]++;
  }
  let above = 0;
  for (let v = 255; v >= 0; v--) {
    above += hist[v];
    if (above > n * fraction) return v;
  }
  return 0;
}

/**
 * Brightens only an under-exposed photo: one where even the highlights are dim.
 * It never aims the face at a target brightness, because that changes skin tone,
 * which passport rules forbid. It never darkens, and brightens by at most 1.35x.
 */
export function exposureGain(highlight: number): number {
  if (highlight <= 0 || highlight >= 200) return 1;
  return Math.min(1.35, 220 / highlight);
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
