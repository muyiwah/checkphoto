/**
 * Person segmentation with MediaPipe's selfie segmenter (a 250 KB model that
 * runs in the browser). Gives a 0–1 "this pixel is the person" mask, used to
 * replace the background and to find the real top of the hair.
 */
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

const BASE = import.meta.env.BASE_URL;

let segmenter: Promise<ImageSegmenter> | null = null;

async function create(delegate: 'GPU' | 'CPU'): Promise<ImageSegmenter> {
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}wasm`);
  return ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${BASE}models/selfie_segmenter.tflite`, delegate },
    runningMode: 'IMAGE',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  });
}

function loadSegmenter(): Promise<ImageSegmenter> {
  if (!segmenter) {
    segmenter = create('GPU')
      .catch(() => create('CPU'))
      .catch((e) => {
        segmenter = null;
        throw e;
      });
  }
  return segmenter;
}

export interface PersonMask {
  /** One value per pixel of the input, 0 = background, 1 = person. */
  data: Float32Array;
  width: number;
  height: number;
}

/** Mean of a mask over the central fifth of the image, used to tell "person" from "background" masks. */
function centreMean(m: Float32Array, w: number, h: number): number {
  const x0 = Math.floor(w * 0.4);
  const x1 = Math.ceil(w * 0.6);
  const y0 = Math.floor(h * 0.4);
  const y1 = Math.ceil(h * 0.6);
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      sum += m[y * w + x];
      n++;
    }
  }
  return n ? sum / n : 0;
}

/** Person mask for the canvas, or null if nothing usable came back. */
export async function personMask(img: HTMLCanvasElement): Promise<PersonMask | null> {
  const s = await loadSegmenter();
  const result = s.segment(img);
  try {
    const masks = result.confidenceMasks;
    if (!masks || masks.length === 0) return null;
    // Models differ in whether the person is the first or last mask; the person is in the middle of a portrait.
    let best: { data: Float32Array; width: number; height: number; score: number } | null = null;
    for (const m of masks) {
      const data = new Float32Array(m.getAsFloat32Array());
      const score = centreMean(data, m.width, m.height);
      if (!best || score > best.score) best = { data, width: m.width, height: m.height, score };
    }
    return best ? { data: best.data, width: best.width, height: best.height } : null;
  } finally {
    result.close();
  }
}
