/**
 * The real model backends, both through Firebase AI Logic:
 *  - on-device: hybrid model in ONLY_ON_DEVICE mode → Chrome's Prompt API (Gemini Nano);
 *  - cloud:     hybrid model in ONLY_IN_CLOUD mode  → Gemini Developer API.
 *
 * Routing between them (and the privacy/consent rule) lives in `router.ts`,
 * so the UI can show exactly where each answer came from.
 */
import { getGenerativeModel, InferenceMode, type AI, type Part } from 'firebase/ai';
import { HybridRouter, type Availability, type ModelBackend, type ModelRequest, type Where } from './router';

/** Chrome's built-in Prompt API global (present in Chrome 138+ desktop when enabled). */
interface ChromeLanguageModel {
  availability(options?: { expectedInputs?: { type: string }[] }): Promise<Availability>;
  create(options?: {
    expectedInputs?: { type: string }[];
    monitor?: (m: EventTarget) => void;
  }): Promise<{ destroy?: () => void }>;
}

/**
 * Starts Chrome's one-time Gemini Nano download (2–4 GB) and reports progress
 * (0–1). Chrome only allows this from a user click, so call it from a button
 * handler. Asks for text + image so one download covers photo checks too.
 */
export async function downloadOnDeviceModel(onProgress: (fraction: number) => void): Promise<void> {
  const lm = chromeLanguageModel();
  if (!lm?.create) throw new Error("This browser doesn't have Chrome's built-in Prompt API (use desktop Chrome 138+).");
  const session = await lm.create({
    expectedInputs: [{ type: 'text' }, { type: 'image' }],
    monitor(m) {
      m.addEventListener('downloadprogress', (e) => onProgress((e as Event & { loaded: number }).loaded));
    },
  });
  session.destroy?.();
}

const chromeLanguageModel = (): ChromeLanguageModel | undefined =>
  (globalThis as unknown as { LanguageModel?: ChromeLanguageModel }).LanguageModel;

function parts(req: ModelRequest): Part[] {
  const p: Part[] = [{ type: 'text', text: req.prompt }];
  if (req.image) p.push({ type: 'inlineData', inlineData: { mimeType: req.image.mimeType, data: req.image.base64 } });
  return p;
}

export class FirebaseBackend implements ModelBackend {
  constructor(
    private readonly ai: AI,
    readonly where: Where,
    private readonly cloudModel: string,
  ) {}

  async availability(req: ModelRequest): Promise<Availability> {
    if (this.where === 'cloud') return navigator.onLine ? 'available' : 'unavailable';
    const lm = chromeLanguageModel();
    if (!lm) return 'unavailable';
    const expectedInputs = [{ type: 'text' }, ...(req.image ? [{ type: 'image' }] : [])];
    return lm.availability({ expectedInputs });
  }

  async generate(req: ModelRequest): Promise<string> {
    const json = req.responseSchema !== undefined;
    const model = getGenerativeModel(this.ai, {
      mode: this.where === 'on-device' ? InferenceMode.ONLY_ON_DEVICE : InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: this.cloudModel,
        generationConfig: json
          ? { responseMimeType: 'application/json', responseJsonSchema: req.responseSchema as Record<string, unknown> }
          : undefined,
      },
      onDeviceParams: {
        createOptions: {
          expectedInputs: [{ type: 'text' }, ...(req.image ? [{ type: 'image' as const }] : [])],
        },
        promptOptions: json ? { responseConstraint: req.responseSchema as object } : undefined,
      },
    });
    const result = await model.generateContent(parts(req));
    return result.response.text();
  }
}

export function createHybridRouter(ai: AI, cloudModel: string): HybridRouter {
  return new HybridRouter(new FirebaseBackend(ai, 'on-device', cloudModel), new FirebaseBackend(ai, 'cloud', cloudModel));
}
