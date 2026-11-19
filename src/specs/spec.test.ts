import { describe, expect, it } from 'vitest';
import { BUNDLED_SPECS, findSpec } from './index';
import { flag, isFieldUnverified, isVerified, parseSpec, parseSpecs, printPixels, sizeLabel, SpecError } from './spec';

const base = {
  id: 'x',
  country: 'xx',
  document: 'Doc',
  kind: 'passport',
  size: { width: 35, height: 45, unit: 'mm' },
  headHeight: { min: 32, max: 36 },
  background: [{ name: 'White', hex: '#ffffff' }],
  source: 'https://example.org/',
  lastChecked: null,
};

describe('bundled specs', () => {
  it('parses all of them with unique ids', () => {
    expect(BUNDLED_SPECS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(BUNDLED_SPECS.map((s) => s.id)).size).toBe(BUNDLED_SPECS.length);
  });

  it('keeps sources as https and every head fits its photo', () => {
    for (const s of BUNDLED_SPECS) {
      expect(s.source.startsWith('https://')).toBe(true);
      expect(s.headHeight.max).toBeLessThan(s.heightMm);
    }
  });

  it('converts inches to mm (US 2×2 in, head 1–1⅜ in)', () => {
    const us = findSpec(BUNDLED_SPECS, 'us-passport')!;
    expect(us.widthMm).toBeCloseTo(50.8);
    expect(us.headHeight.min).toBeCloseTo(25.4);
    expect(us.headHeight.max).toBeCloseTo(34.925);
    expect(us.eyeLineFromBottom!.min).toBeCloseTo(28.575);
    expect(sizeLabel(us)).toBe('2×2 in');
    expect(printPixels(us)).toEqual({ width: 600, height: 600 });
  });

  it('labels mm sizes and keeps unverified flags', () => {
    const ng = findSpec(BUNDLED_SPECS, 'ng-passport')!;
    expect(sizeLabel(ng)).toBe('35×45 mm');
    expect(printPixels(ng)).toEqual({ width: 413, height: 531 });
    expect(isVerified(ng)).toBe(false);
    expect(isFieldUnverified(ng, 'headHeight')).toBe(true);
    expect(isFieldUnverified(ng, 'background')).toBe(false);
    const gb = findSpec(BUNDLED_SPECS, 'gb-passport')!;
    expect(isFieldUnverified(gb, 'digital.maxKb')).toBe(true);
  });

  it('makes flags', () => {
    expect(flag(findSpec(BUNDLED_SPECS, 'ng-passport')!)).toBe('🇳🇬');
    expect(flag(findSpec(BUNDLED_SPECS, 'eu-schengen-visa')!)).toBe('🇪🇺');
    expect(flag(findSpec(BUNDLED_SPECS, 'int-2x2in')!)).toBe('🌐');
  });
});

describe('parseSpec validation', () => {
  it('normalises country and hex, defaults printDpi', () => {
    const s = parseSpec(base);
    expect(s.country).toBe('XX');
    expect(s.backgrounds[0].hex).toBe('#FFFFFF');
    expect(s.printDpi).toBe(300);
    expect(isVerified(s)).toBe(false);
    expect(isVerified({ ...s, lastChecked: '2026-11-19' })).toBe(true);
  });

  it.each([
    [{ size: undefined }, /missing size/],
    [{ size: { width: 35, height: 45, unit: 'ft' } }, /unknown unit/],
    [{ headHeight: { min: 36, max: 32 } }, /invalid range/],
    [{ headHeight: { min: 30, max: 50 } }, /not smaller than the photo/],
    [{ eyeLineFromBottom: { min: 40, max: 46 } }, /outside the photo/],
    [{ background: [] }, /at least one background/],
    [{ background: [{ hex: 'white' }] }, /not #RRGGBB/],
    [{ source: 'http://example.org' }, /https/],
    [{ unverified: ['colour'] }, /unknown unverified field/],
    [{ kind: 'licence' }, /unknown kind/],
    [{ digital: { minKb: 100, maxKb: 50 } }, /maxKb is below minKb/],
    [{ lastChecked: 'yesterday' }, /not a date/],
  ])('rejects %j', (patch, msg) => {
    expect(() => parseSpec({ ...base, ...patch })).toThrow(SpecError);
    expect(() => parseSpec({ ...base, ...patch })).toThrow(msg);
  });

  it('rejects wrong schema versions and duplicate ids', () => {
    expect(() => parseSpecs({ schemaVersion: 2, specs: [] })).toThrow(/schemaVersion/);
    expect(() => parseSpecs({ schemaVersion: 1, specs: [base, base] })).toThrow(/Duplicate/);
    expect(parseSpecs(JSON.stringify({ schemaVersion: 1, specs: [base] }))).toHaveLength(1);
  });
});
