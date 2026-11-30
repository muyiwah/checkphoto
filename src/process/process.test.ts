import { describe, expect, it } from 'vitest';
import { BUNDLED_SPECS } from '../specs';
import type { PhotoSpec } from '../specs/spec';
import { fitJpeg } from './fitJpeg';
import { applyGain, compositeOver, exposureGain, hairTopFromMask, hexToRgb, highlightLuma } from './pixels';
import { clipCrop, exportSize, sheetLayout } from './renderPlan';

const base = BUNDLED_SPECS.find((s) => s.widthMm === 35 && s.heightMm === 45)!;
const withDigital = (digital: PhotoSpec['digital']): PhotoSpec => ({ ...base, digital });

describe('exportSize', () => {
  it('print = spec size at its dpi', () => {
    const s = exportSize(base, 'print');
    expect(s.width).toBe(Math.round((35 / 25.4) * base.printDpi));
    expect(s.height).toBe(Math.round((45 / 25.4) * base.printDpi));
  });

  it('digital without limits falls back to print size', () => {
    expect(exportSize(withDigital(undefined), 'digital')).toEqual(exportSize(base, 'print'));
  });

  it('moves up into a width range and keeps the proportions', () => {
    const s = exportSize(withDigital({ widthPx: { min: 600, max: 1200 }, format: 'jpg' }), 'digital');
    expect(s.width).toBe(600);
    expect(s.height).toBe(Math.round(600 / (35 / 45)));
  });

  it('moves down into a height range', () => {
    const s = exportSize(withDigital({ heightPx: { min: 100, max: 300 }, format: 'jpg' }), 'digital');
    expect(s.height).toBe(300);
    expect(s.width).toBe(Math.round(300 * (35 / 45)));
  });

  it('satisfies both ranges when they are consistent', () => {
    const s = exportSize(
      withDigital({ widthPx: { min: 350, max: 1000 }, heightPx: { min: 450, max: 1300 }, format: 'jpg' }),
      'digital',
    );
    expect(s.width).toBeGreaterThanOrEqual(350);
    expect(s.height).toBeGreaterThanOrEqual(450);
  });
});

describe('clipCrop', () => {
  const out = { width: 350, height: 450 };
  it('maps a crop fully inside the image 1:1 scaled', () => {
    const m = clipCrop({ left: 100, top: 200, width: 700, height: 900 }, 2000, 2000, out)!;
    expect(m).toMatchObject({ sx: 100, sy: 200, sw: 700, sh: 900, dx: 0, dy: 0 });
    expect(m.dw).toBeCloseTo(350);
    expect(m.dh).toBeCloseTo(450);
  });

  it('clips a crop that runs past the top and left, offsetting the destination', () => {
    // Crop starts 100 px above and 50 px left of the image; 2 source px per output px.
    const m = clipCrop({ left: -50, top: -100, width: 700, height: 900 }, 2000, 2000, out)!;
    expect(m.sx).toBe(0);
    expect(m.sy).toBe(0);
    expect(m.dx).toBeCloseTo(25);
    expect(m.dy).toBeCloseTo(50);
    expect(m.sw).toBeCloseTo(650);
    expect(m.sh).toBeCloseTo(800);
  });

  it('clips at the bottom-right edge', () => {
    const m = clipCrop({ left: 1800, top: 1700, width: 700, height: 900 }, 2000, 2000, out)!;
    expect(m.sw).toBeCloseTo(200);
    expect(m.sh).toBeCloseTo(300);
    expect(m.dw).toBeCloseTo(100);
    expect(m.dh).toBeCloseTo(150);
  });

  it('returns null when the crop misses the image', () => {
    expect(clipCrop({ left: 3000, top: 0, width: 100, height: 100 }, 2000, 2000, out)).toBeNull();
  });
});

describe('sheetLayout', () => {
  it('fits 8 passport photos (35×45) on a landscape 4×6 sheet', () => {
    const l = sheetLayout(base);
    expect(l.photos).toHaveLength(8);
    expect(l.widthMm).toBeCloseTo(152.4);
  });

  it('keeps every photo on the sheet and none overlapping', () => {
    const l = sheetLayout(base);
    for (const p of l.photos) {
      expect(p.left).toBeGreaterThanOrEqual(0);
      expect(p.top).toBeGreaterThanOrEqual(0);
      expect(p.left + p.width).toBeLessThanOrEqual(l.widthMm + 1e-9);
      expect(p.top + p.height).toBeLessThanOrEqual(l.heightMm + 1e-9);
    }
    for (let i = 0; i < l.photos.length; i++) {
      for (let j = i + 1; j < l.photos.length; j++) {
        const a = l.photos[i];
        const b = l.photos[j];
        const overlap = a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
        expect(overlap).toBe(false);
      }
    }
  });

  it('is empty when the photo is bigger than the sheet', () => {
    expect(sheetLayout({ ...base, widthMm: 200, heightMm: 200 }).photos).toHaveLength(0);
  });
});

describe('pixels', () => {
  it('parses hex colours', () => {
    expect(hexToRgb('#FFFFFF')).toEqual([255, 255, 255]);
    expect(hexToRgb('#1F80FF')).toEqual([31, 128, 255]);
  });

  it('compositeOver keeps the person, replaces the background, blends the edge', () => {
    // 3 pixels: person (mask 1), edge (mask 0.5), background (mask 0).
    const px = new Uint8ClampedArray([10, 20, 30, 255, 100, 100, 100, 255, 50, 60, 70, 255]);
    compositeOver(px, [1, 0.5, 0], [255, 255, 255]);
    expect([...px.slice(0, 3)]).toEqual([10, 20, 30]);
    expect([...px.slice(8, 11)]).toEqual([255, 255, 255]);
    expect(px[4]).toBeGreaterThan(100);
    expect(px[4]).toBeLessThan(255);
  });

  it('hairTopFromMask finds the first row with enough person in the band', () => {
    const w = 10;
    const h = 10;
    const mask = new Float32Array(w * h);
    for (let y = 3; y < h; y++) for (let x = 3; x < 7; x++) mask[y * w + x] = 1;
    // A stray blob at the far left (e.g. a raised hand) is outside the band.
    mask[0 * w + 0] = 1;
    expect(hairTopFromMask(mask, w, h, 5, 2)).toBe(3);
  });

  it('hairTopFromMask gives null when nothing is there', () => {
    expect(hairTopFromMask(new Float32Array(100), 10, 10, 5, 2)).toBeNull();
  });

  it('leaves a well-exposed photo alone, however dark the face is', () => {
    // Mostly very dark pixels (a dark face and hair) in front of a bright wall.
    const px = new Uint8ClampedArray(400);
    for (let i = 0; i < 100; i++) px.fill(i < 80 ? 60 : 235, i * 4, i * 4 + 4);
    expect(exposureGain(highlightLuma(px))).toBe(1);
  });

  it('brightens only dim photos, within limits, and never darkens', () => {
    expect(exposureGain(180)).toBeCloseTo(220 / 180);
    expect(exposureGain(90)).toBe(1.35);
    expect(exposureGain(255)).toBe(1);
    expect(exposureGain(0)).toBe(1);
  });

  it('applyGain scales RGB and clamps', () => {
    const px = new Uint8ClampedArray([100, 200, 250, 255]);
    applyGain(px, 1.2);
    expect([...px]).toEqual([120, 240, 255, 255]);
  });

});

describe('fitJpeg', () => {
  // Fake encoder: size in KB grows linearly with quality (100 KB at q = 1).
  const encode = async (q: number) => new Blob([new Uint8Array(Math.round(q * 100 * 1024))]);

  it('keeps the highest quality when it already fits', async () => {
    const r = await fitJpeg(encode, { maxKb: 200 });
    expect(r.quality).toBe(0.95);
    expect(r.ok).toBe(true);
  });

  it('lowers the quality until it fits under the maximum', async () => {
    const r = await fitJpeg(encode, { maxKb: 60 });
    expect(r.ok).toBe(true);
    expect(r.blob.size / 1024).toBeLessThanOrEqual(60);
    expect(r.blob.size / 1024).toBeGreaterThan(55); // close to the limit, not wasteful
  });

  it('reports failure when even the lowest quality is too big', async () => {
    const r = await fitJpeg(encode, { maxKb: 10 });
    expect(r.ok).toBe(false);
  });

  it('uses full quality when needed to reach the minimum size', async () => {
    const r = await fitJpeg(encode, { minKb: 98 });
    expect(r.quality).toBe(1);
    expect(r.ok).toBe(true);
  });

  it('reports failure when the file is under the minimum even at the highest quality', async () => {
    const r = await fitJpeg(encode, { minKb: 150 });
    expect(r.ok).toBe(false);
  });
});
