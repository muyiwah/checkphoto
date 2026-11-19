import { describe, expect, it } from 'vitest';
import { assessLighting, blendSamples, lightingTip, lumaAt, regionMean, sampleLight, type Pixels } from './lighting';

/** RGBA image painted by a per-pixel grey function. */
function image(width: number, height: number, grey: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = grey(x, y);
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

const face = { left: 100, top: 100, width: 100, height: 120 };
const inFace = (x: number, y: number) => x >= 100 && x < 200 && y >= 100 && y < 220;

describe('assessLighting', () => {
  it('handles each case', () => {
    expect(assessLighting(null)).toBe('unknown');
    expect(assessLighting({ face: 120, left: 120, right: 118, background: 160 })).toBe('good');
    expect(assessLighting({ face: 40, left: 40, right: 40 })).toBe('tooDark');
    expect(assessLighting({ face: 230, left: 230, right: 230 })).toBe('tooBright');
    expect(assessLighting({ face: 100, left: 150, right: 60 })).toBe('uneven');
    expect(assessLighting({ face: 90, left: 90, right: 90, background: 240 })).toBe('backlit');
  });

  it('does not call darker skin in good light too dark', () => {
    expect(assessLighting({ face: 75, left: 78, right: 72, background: 140 })).toBe('good');
  });

  // Known limit (ported as is from PhotoID): a darker face in front of a bright
  // white wall reads as backlit. Fine for live framing; to revisit for checking finished photos.
  it('flags a darker face against a very bright background as backlit', () => {
    expect(assessLighting({ face: 75, left: 78, right: 72, background: 245 })).toBe('backlit');
  });

  it('ignores imbalance when the face is nearly black', () => {
    expect(assessLighting({ face: 60, left: 30, right: 10 }, { tooDark: 0, tooBright: 255, backlitBackground: 999, backlitGap: 0, uneven: 0.4 })).toBe('good');
  });

  it('gives a tip for every problem and none when good', () => {
    expect(lightingTip('good')).toBeNull();
    for (const l of ['tooDark', 'tooBright', 'backlit', 'uneven'] as const) expect(lightingTip(l)).toBeTruthy();
  });
});

describe('blendSamples', () => {
  it('moves 30 % of the way to the new sample', () => {
    const b = blendSamples({ face: 200, left: 200, right: 200, background: 100 }, { face: 100, left: 100, right: 100, background: 0 });
    expect(b.face).toBeCloseTo(130);
    expect(b.background).toBeCloseTo(30);
    const first = { face: 1, left: 1, right: 1 };
    expect(blendSamples(first, null)).toBe(first);
  });
});

describe('pixel sampling', () => {
  it('reads luma and clamps coordinates', () => {
    const img = image(4, 4, (x) => x * 60);
    expect(lumaAt(img, 2, 0)).toBeCloseTo(120);
    expect(lumaAt(img, 99, -5)).toBeCloseTo(180);
    expect(regionMean(img, { left: 10, top: 10, width: 5, height: 5 })).toBeNull();
  });

  it('measures face halves and background, and spots a backlit shot', () => {
    const img = image(300, 400, (x, y) => (inFace(x, y) ? (x < 150 ? 120 : 110) : 245));
    const s = sampleLight(img, face)!;
    expect(s.left).toBeCloseTo(120);
    expect(s.right).toBeCloseTo(110);
    expect(s.background).toBeCloseTo(245);
    expect(assessLighting(s)).toBe('backlit');
    const mirrored = sampleLight(img, face, true)!;
    expect(mirrored.left).toBeCloseTo(110);
  });

  it('spots one side in shadow', () => {
    const img = image(300, 400, (x, y) => (inFace(x, y) ? (x < 150 ? 160 : 70) : 150));
    expect(assessLighting(sampleLight(img, face))).toBe('uneven');
  });
});
