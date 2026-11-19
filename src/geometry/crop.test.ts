import { describe, expect, it } from 'vitest';
import { BUNDLED_SPECS, findSpec } from '../specs';
import {
  chinFromTopMm,
  cropDpi,
  cropFits,
  cropForHead,
  guideFor,
  headFromEyesAndChin,
  headHeightPx,
  placementFor,
  withHairTop,
} from './crop';

const spec = (id: string) => findSpec(BUNDLED_SPECS, id)!;

describe('head measure', () => {
  it('estimates the crown above the eyes', () => {
    const h = headFromEyesAndChin(400, 600, 500);
    expect(h.crownY).toBeCloseTo(400 - 200 * 0.85);
    expect(headHeightPx(h)).toBeCloseTo(370);
  });

  it('rejects a chin above the eyes', () => {
    expect(() => headFromEyesAndChin(600, 400, 0)).toThrow();
  });

  it('clamps a measured hair top to a sane band', () => {
    const h = headFromEyesAndChin(400, 600, 500); // eye-chin 200
    expect(withHairTop(h, 150).crownY).toBe(150); // 1.25× — kept
    expect(withHairTop(h, 0).crownY).toBe(100); // tall wrap → 1.5×
    expect(withHairTop(h, 380).crownY).toBe(240); // mask glitch → 0.8×
    expect(withHairTop(h, null)).toBe(h);
  });
});

describe('placement', () => {
  it('uses 40 % of the spare height when the spec has no eye line or crown margin', () => {
    const p = placementFor(spec('ng-passport')); // 45 mm photo, head 34 mm
    expect(p.headMm).toBe(34);
    expect(p.crownFromTopMm).toBeCloseTo((45 - 34) * 0.4);
    expect(p.eyeFromTopMm).toBeUndefined();
  });

  it('uses the crown margin when given (China visa)', () => {
    expect(placementFor(spec('cn-visa')).crownFromTopMm).toBe(4);
  });

  it('puts the eye line in the middle of the US range and keeps the head inside', () => {
    const us = spec('us-passport');
    const p = placementFor(us);
    expect(us.heightMm - p.eyeFromTopMm!).toBeCloseTo((28.575 + 34.925) / 2);
    expect(p.crownFromTopMm).toBeGreaterThanOrEqual(0);
    expect(chinFromTopMm(p)).toBeLessThanOrEqual(us.heightMm);
  });
});

describe('cropForHead', () => {
  it('scales the head to the target size and centres it (crown anchor)', () => {
    const s = spec('ng-passport');
    const head = { crownY: 300, chinY: 640, centreX: 500 }; // 340 px → 10 px/mm
    const c = cropForHead(head, s);
    expect(c.pxPerMm).toBeCloseTo(10);
    expect(c.rect.width).toBeCloseTo(350);
    expect(c.rect.height).toBeCloseTo(450);
    expect(c.rect.left).toBeCloseTo(325);
    expect(c.rect.top).toBeCloseTo(300 - 4.4 * 10);
    expect(cropDpi(c)).toBeCloseTo(254);
    expect(cropFits(c, 1000, 1000)).toBe(true);
    expect(cropFits(c, 600, 1000)).toBe(false);
  });

  it('anchors on the eye line when both spec and measure have one', () => {
    const us = spec('us-passport');
    const head = headFromEyesAndChin(500, 700, 400);
    const c = cropForHead(head, us);
    const p = placementFor(us);
    // Eyes land at the target eye height in the finished photo.
    expect((head.eyeY! - c.rect.top) / c.pxPerMm).toBeCloseTo(p.eyeFromTopMm!);
  });
});

describe('guideFor', () => {
  it('fits the frame in the preview and the head inside the frame', () => {
    const g = guideFor(spec('ng-passport'), 400, 800);
    expect(g.frame.width).toBeCloseTo(400 * 0.72);
    expect(g.frame.left + g.frame.width / 2).toBeCloseTo(200);
    expect(g.head.top).toBeGreaterThan(g.frame.top);
    expect(g.head.top + g.head.height).toBeLessThan(g.frame.top + g.frame.height);
    expect(g.head.left + g.head.width / 2).toBeCloseTo(200);
  });
});
