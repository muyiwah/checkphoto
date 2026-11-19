import { describe, expect, it } from 'vitest';
import { BUNDLED_SPECS, findSpec } from '../specs';
import { AI_CHECK_IDS, buildChecklist, colourDistance, overall, type MeasuredFacts } from './checklist';

const ng = findSpec(BUNDLED_SPECS, 'ng-passport')!;
const usVisa = findSpec(BUNDLED_SPECS, 'us-visa-digital')!;

const good: MeasuredFacts = {
  headMm: 34,
  dpi: 320,
  rollDeg: 2,
  yawDeg: -4,
  leftEyeOpen: 0.9,
  rightEyeOpen: 0.85,
  leftLight: 120,
  rightLight: 110,
  backgroundHex: '#FAFAFA',
  backgroundReplaced: false,
};

const byId = (items: ReturnType<typeof buildChecklist>, id: string) => items.find((i) => i.id === id)!;

describe('buildChecklist', () => {
  it('passes every measured check for a good photo and leaves AI checks pending', () => {
    const items = buildChecklist(ng, good);
    const measured = items.filter((i) => i.source === 'measured');
    expect(measured.every((i) => i.status === 'pass')).toBe(true);
    const ai = items.filter((i) => i.source !== 'measured');
    expect(ai.map((i) => i.id)).toEqual([...AI_CHECK_IDS]);
    expect(ai.every((i) => i.status === 'pending')).toBe(true);
    expect(overall(items)).toBe('warn'); // pending AI checks
    expect(overall(measured)).toBe('pass');
  });

  it('fails head size outside the range (with a 0.25 mm tolerance)', () => {
    expect(byId(buildChecklist(ng, { ...good, headMm: 36.2 }), 'headSize').status).toBe('pass');
    const big = byId(buildChecklist(ng, { ...good, headMm: 38 }), 'headSize');
    expect(big.status).toBe('fail');
    expect(big.detail).toContain('32–36 mm');
    expect(big.fix).toMatch(/shrink/);
    expect(byId(buildChecklist(ng, { ...good, headMm: 28 }), 'headSize').fix).toMatch(/enlarge/);
  });

  it('reports tilt before turn, and pending when angles are unknown', () => {
    expect(byId(buildChecklist(ng, { ...good, rollDeg: -9, yawDeg: 20 }), 'headStraight').detail).toMatch(/tilted 9°/);
    expect(byId(buildChecklist(ng, { ...good, yawDeg: 15 }), 'headStraight').detail).toMatch(/turned 15°/);
    expect(byId(buildChecklist(ng, { ...good, rollDeg: undefined }), 'headStraight').status).toBe('pending');
  });

  it('fails a closed eye', () => {
    expect(byId(buildChecklist(ng, { ...good, rightEyeOpen: 0.05 }), 'eyesOpen').status).toBe('fail');
  });

  it('matches the background against allowed colours', () => {
    expect(byId(buildChecklist(ng, good), 'background').status).toBe('pass');
    const blue = byId(buildChecklist(ng, { ...good, backgroundHex: '#3060C0' }), 'background');
    expect(blue.status).toBe('warn');
    expect(blue.fix).toMatch(/white/);
    const gb = findSpec(BUNDLED_SPECS, 'gb-passport')!;
    const wrong = byId(buildChecklist(gb, { ...good, backgroundHex: '#FFFFFF', backgroundReplaced: true }), 'background');
    expect(wrong.detail).toContain('cream or light grey');
  });

  it('warns on uneven light and low resolution, and on padding', () => {
    const items = buildChecklist(ng, { ...good, leftLight: 160, rightLight: 70, dpi: 200, cropPadded: true });
    expect(byId(items, 'evenLight').status).toBe('warn');
    expect(byId(items, 'resolution').detail).toContain('200 dpi');
    expect(byId(items, 'framing').status).toBe('warn');
  });

  it('checks digital upload limits only when exporting for upload', () => {
    expect(buildChecklist(usVisa, good).some((i) => i.id === 'uploadSize')).toBe(false);
    const ok = buildChecklist(usVisa, { ...good, exportPx: { width: 600, height: 600 }, exportKb: 180 });
    expect(byId(ok, 'uploadSize').status).toBe('pass');
    expect(byId(ok, 'fileSize').status).toBe('pass');
    const bad = buildChecklist(usVisa, { ...good, exportPx: { width: 500, height: 600 }, exportKb: 300 });
    expect(byId(bad, 'uploadSize').status).toBe('fail');
    expect(byId(bad, 'fileSize').detail).toContain('240 KB');
    expect(overall(bad)).toBe('fail');
  });

  it('measures colour distance', () => {
    expect(colourDistance('#000000', '#000000')).toBe(0);
    expect(colourDistance('#FFFFFF', '#F5F5F0')).toBeLessThan(25);
    expect(colourDistance('#FFFFFF', '#F3EFE0')).toBeGreaterThan(18); // white is not cream
  });
});
