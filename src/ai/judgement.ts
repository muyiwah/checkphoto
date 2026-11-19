/**
 * The AI judgement step: prompt, JSON schema, and a strict parser for the
 * model's answer. Exact measurements are NOT asked of the model; it gets them
 * as facts and only judges what geometry can't (expression, glasses, …).
 */
import { AI_CHECK_IDS, AI_CHECK_LABELS, type AiCheckId, type CheckItem, type CheckSource } from '../analysis/checklist';
import type { PhotoSpec } from '../specs/spec';
import { rangeLabel } from '../specs/spec';

export type Verdict = 'pass' | 'warn' | 'fail';

export interface AiVerdict {
  status: Verdict;
  reason: string;
  fix: string;
}

export type Judgement = Partial<Record<AiCheckId, AiVerdict>>;

/** JSON schema handed to the model for structured output (OpenAPI subset both tiers accept). */
export function judgementSchema() {
  const verdict = {
    type: 'object',
    properties: {
      status: { type: 'string', enum: ['pass', 'warn', 'fail'] },
      reason: { type: 'string' },
      fix: { type: 'string' },
    },
    required: ['status', 'reason', 'fix'],
  };
  return {
    type: 'object',
    properties: Object.fromEntries(AI_CHECK_IDS.map((id) => [id, verdict])),
    required: [...AI_CHECK_IDS],
  };
}

export function judgementPrompt(spec: PhotoSpec, facts: string[], language = 'English'): string {
  const checks = AI_CHECK_IDS.map((id) => `- ${id}: ${AI_CHECK_LABELS[id]}`).join('\n');
  return [
    `You check photos for a ${spec.countryName} ${spec.document} (${spec.widthMm}×${spec.heightMm} mm,`,
    `head ${rangeLabel(spec.headHeight)}, background ${spec.backgrounds.map((b) => b.name).join(' or ')}).`,
    spec.notes ? `Official notes: ${spec.notes}` : '',
    'These facts were measured precisely on the device; trust them and do not re-measure:',
    ...facts.map((f) => `- ${f}`),
    'Judge the attached photo on each check below. Use "pass" if it clearly meets the rule,',
    '"warn" if unsure, "fail" if it clearly breaks it. Keep reason and fix to one short sentence each,',
    `written in ${language}.`,
    checks,
    'Answer with JSON only.',
  ]
    .filter(Boolean)
    .join('\n');
}

const VERDICTS = new Set(['pass', 'warn', 'fail']);

/**
 * Parses the model's reply. Tolerates a ```json fence (Nano sometimes adds
 * one) and skips malformed entries rather than trusting them; unknown keys
 * are ignored. Throws only when there is no JSON object at all.
 */
export function parseJudgement(text: string): Judgement {
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new SyntaxError('No JSON object in the model reply');
  const raw = JSON.parse(body.slice(start, end + 1)) as Record<string, unknown>;
  const out: Judgement = {};
  for (const id of AI_CHECK_IDS) {
    const v = raw[id] as Record<string, unknown> | undefined;
    if (!v || typeof v !== 'object') continue;
    const status = String(v.status ?? '').toLowerCase();
    if (!VERDICTS.has(status)) continue;
    out[id] = {
      status: status as Verdict,
      reason: typeof v.reason === 'string' ? v.reason.trim() : '',
      fix: typeof v.fix === 'string' ? v.fix.trim() : '',
    };
  }
  return out;
}

/** Fills the pending AI items with the model's verdicts, tagged with where they ran. */
export function mergeJudgement(items: CheckItem[], j: Judgement, source: Exclude<CheckSource, 'measured'>): CheckItem[] {
  return items.map((item) => {
    const v = j[item.id as AiCheckId];
    if (!v || item.source === 'measured') return item;
    return { ...item, status: v.status, detail: v.reason || undefined, fix: v.fix || undefined, source };
  });
}
