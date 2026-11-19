import { describe, expect, it } from 'vitest';
import { AI_CHECK_IDS, buildChecklist } from '../analysis/checklist';
import { BUNDLED_SPECS, findSpec } from '../specs';
import { judgementPrompt, judgementSchema, mergeJudgement, parseJudgement } from './judgement';

const ng = findSpec(BUNDLED_SPECS, 'ng-passport')!;

describe('judgement prompt and schema', () => {
  it('requires every AI check and offers only pass/warn/fail', () => {
    const s = judgementSchema();
    expect(s.required).toEqual([...AI_CHECK_IDS]);
    expect((s.properties.glasses as { properties: { status: { enum: string[] } } }).properties.status.enum).toEqual([
      'pass',
      'warn',
      'fail',
    ]);
  });

  it('gives the model the spec and the measured facts, and the language', () => {
    const p = judgementPrompt(ng, ['Head height 34.0 mm (allowed 32–36 mm)'], 'Yoruba');
    expect(p).toContain('Nigeria Passport');
    expect(p).toContain('Head height 34.0 mm');
    expect(p).toContain('Yoruba');
    expect(p).toContain('- headwear:');
  });
});

describe('parseJudgement', () => {
  it('reads fenced JSON and normalises status case', () => {
    const j = parseJudgement('```json\n{"glasses":{"status":"FAIL","reason":" Glare on lenses ","fix":"Remove glasses."}}\n```');
    expect(j.glasses).toEqual({ status: 'fail', reason: 'Glare on lenses', fix: 'Remove glasses.' });
  });

  it('skips malformed and unknown entries', () => {
    const j = parseJudgement('Sure! {"expression":{"status":"maybe"},"redEye":{"status":"pass"},"mood":{"status":"pass"},"hairOnFace":"ok"}');
    expect(Object.keys(j)).toEqual(['redEye']);
    expect(j.redEye).toEqual({ status: 'pass', reason: '', fix: '' });
  });

  it('throws when there is no JSON at all', () => {
    expect(() => parseJudgement('I cannot help with that.')).toThrow(SyntaxError);
  });
});

describe('mergeJudgement', () => {
  it('fills pending AI checks with the verdict and where it ran, leaving measured ones alone', () => {
    const items = buildChecklist(ng, { headMm: 34, dpi: 300, backgroundReplaced: false });
    const merged = mergeJudgement(items, parseJudgement('{"glasses":{"status":"warn","reason":"Slight glare","fix":"Tilt glasses"}}'), 'cloud');
    const g = merged.find((i) => i.id === 'glasses')!;
    expect(g).toMatchObject({ status: 'warn', source: 'cloud', detail: 'Slight glare', fix: 'Tilt glasses' });
    expect(merged.find((i) => i.id === 'expression')!.status).toBe('pending');
    expect(merged.find((i) => i.id === 'headSize')!.source).toBe('measured');
  });
});
