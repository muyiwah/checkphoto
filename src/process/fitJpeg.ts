/**
 * Finds the best JPEG quality that keeps a file inside an upload form's size
 * limits. `encode` is injected so this is testable without a canvas.
 */
export interface KbLimits {
  minKb?: number;
  maxKb?: number;
}

export interface FitResult {
  blob: Blob;
  quality: number;
  /** False when no quality met the limits (too big even at the lowest quality, or too small even at the highest). */
  ok: boolean;
}

const kb = (b: Blob) => b.size / 1024;

export async function fitJpeg(
  encode: (quality: number) => Promise<Blob>,
  limits: KbLimits,
  highest = 0.95,
  lowest = 0.4,
): Promise<FitResult> {
  const top = await encode(highest);
  const tooBig = (b: Blob) => limits.maxKb !== undefined && kb(b) > limits.maxKb;
  const tooSmall = (x: Blob) => limits.minKb !== undefined && kb(x) < limits.minKb;
  if (!tooBig(top)) {
    // A plain background compresses very well: if the file is under the form's minimum, use full quality.
    if (tooSmall(top) && highest < 1) {
      const full = await encode(1);
      if (!tooBig(full)) return { blob: full, quality: 1, ok: !tooSmall(full) };
    }
    return { blob: top, quality: highest, ok: !tooSmall(top) };
  }
  const floor = await encode(lowest);
  if (tooBig(floor)) return { blob: floor, quality: lowest, ok: false };
  // Largest quality that still fits (size grows with quality).
  let lo = lowest;
  let hi = highest;
  let best = { blob: floor, quality: lowest };
  for (let i = 0; i < 7; i++) {
    const q = (lo + hi) / 2;
    const b = await encode(q);
    if (tooBig(b)) hi = q;
    else {
      lo = q;
      best = { blob: b, quality: q };
    }
  }
  return { ...best, ok: limits.minKb === undefined || kb(best.blob) >= limits.minKb };
}
