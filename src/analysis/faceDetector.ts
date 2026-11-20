/**
 * Runs MediaPipe's Face Landmarker in the browser (WASM, nothing leaves the
 * device). The model file lives in `public/models/`; the WASM runtime is copied
 * from node_modules into `public/wasm/` by `scripts/copy-wasm.mjs`.
 */
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { FaceResult } from './faceMeasure';

const BASE = import.meta.env.BASE_URL;

let landmarker: Promise<FaceLandmarker> | null = null;

async function create(delegate: 'GPU' | 'CPU'): Promise<FaceLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}wasm`);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${BASE}models/face_landmarker.task`, delegate },
    runningMode: 'IMAGE',
    numFaces: 2, // two faces = fail the "one person" rule
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
}

/** Loads the landmarker once (GPU first, CPU if that fails). A failed load can be retried. */
export function loadLandmarker(): Promise<FaceLandmarker> {
  if (!landmarker) {
    landmarker = create('GPU')
      .catch(() => create('CPU'))
      .catch((e) => {
        landmarker = null;
        throw e;
      });
  }
  return landmarker;
}

export interface Detection {
  /** The first (largest) face, or null when none was found. */
  face: FaceResult | null;
  /** How many faces were found. */
  faces: number;
}

export async function detectFace(img: HTMLImageElement | HTMLCanvasElement | ImageBitmap): Promise<Detection> {
  const lm = await loadLandmarker();
  const r = lm.detect(img);
  const faces = r.faceLandmarks.length;
  if (faces === 0) return { face: null, faces };
  const blendshapes: Record<string, number> = {};
  for (const c of r.faceBlendshapes?.[0]?.categories ?? []) blendshapes[c.categoryName] = c.score;
  return {
    faces,
    face: {
      landmarks: r.faceLandmarks[0],
      blendshapes: Object.keys(blendshapes).length ? blendshapes : undefined,
      matrix: r.facialTransformationMatrixes?.[0]?.data,
    },
  };
}
