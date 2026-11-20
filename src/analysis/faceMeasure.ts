/**
 * Turns face-landmarker output (478 normalised landmarks, blendshape scores and
 * the head-pose matrix) into the measurements the checklist and crop maths use.
 * Pure functions: no MediaPipe import, so it is unit-tested with synthetic data.
 *
 * Landmark indices follow MediaPipe's face mesh (468 points + 10 iris points).
 */
import {
  cropDpi,
  cropFits,
  cropForHead,
  headFromEyesAndChin,
  headMmInPhoto,
  placementFor,
  type HeadMeasure,
  type Rect,
} from '../geometry/crop';
import type { PhotoSpec } from '../specs/spec';
import type { MeasuredFacts } from './checklist';

export interface Landmark {
  x: number;
  y: number;
  z?: number;
}

/** One detected face, as the detector hands it over. */
export interface FaceResult {
  /** Normalised 0–1 (x by image width, y by image height). */
  landmarks: Landmark[];
  /** Blendshape scores by name, e.g. `eyeBlinkLeft`. */
  blendshapes?: Record<string, number>;
  /** 4×4 head-pose matrix, column-major (16 numbers). */
  matrix?: ArrayLike<number>;
}

export const LM = {
  foreheadTop: 10,
  chin: 152,
  cheekLeft: 234,
  cheekRight: 454,
  /** Eye corners, used when iris points are missing. */
  eyeA: [33, 133],
  eyeB: [362, 263],
  /** Iris centres (only in the 478-point model). */
  irisA: 468,
  irisB: 473,
} as const;

const DEG = 180 / Math.PI;

export interface FaceMeasurement {
  head: HeadMeasure;
  /** Box around the face (forehead to chin, cheek to cheek), image pixels. */
  faceBox: Rect;
  rollDeg: number;
  yawDeg?: number;
  leftEyeOpen?: number;
  rightEyeOpen?: number;
}

/** Head yaw in degrees from a column-major 4×4 pose matrix (sign is not meaningful, use the magnitude). */
export function yawFromMatrix(m: ArrayLike<number>): number | undefined {
  if (m.length < 16) return undefined;
  const r20 = Math.min(1, Math.max(-1, m[2]));
  return Math.asin(r20) * DEG;
}

const pt = (face: FaceResult, i: number, w: number, h: number) => {
  const l = face.landmarks[i];
  return { x: l.x * w, y: l.y * h };
};

/** Centre of one eye in pixels: the iris point when present, else the mean of the eye corners. */
function eyeCentre(face: FaceResult, iris: number, corners: readonly number[], w: number, h: number) {
  if (face.landmarks.length > iris) return pt(face, iris, w, h);
  const a = pt(face, corners[0], w, h);
  const b = pt(face, corners[1], w, h);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Measures one face in an image of `imgW`×`imgH` pixels. Returns null if the landmarks are unusable. */
export function measureFace(face: FaceResult, imgW: number, imgH: number): FaceMeasurement | null {
  if (face.landmarks.length < 468) return null;
  const a = eyeCentre(face, LM.irisA, LM.eyeA, imgW, imgH);
  const b = eyeCentre(face, LM.irisB, LM.eyeB, imgW, imgH);
  const chin = pt(face, LM.chin, imgW, imgH);
  const top = pt(face, LM.foreheadTop, imgW, imgH);
  const cheekL = pt(face, LM.cheekLeft, imgW, imgH);
  const cheekR = pt(face, LM.cheekRight, imgW, imgH);

  const eyeY = (a.y + b.y) / 2;
  if (chin.y <= eyeY) return null;
  const centreX = (cheekL.x + cheekR.x) / 2;
  const left = Math.min(cheekL.x, cheekR.x);
  const faceBox: Rect = {
    left,
    top: top.y,
    width: Math.abs(cheekR.x - cheekL.x),
    height: chin.y - top.y,
  };

  // Roll: tilt of the line through the eyes (left-to-right in the image).
  const [p, q] = a.x <= b.x ? [a, b] : [b, a];
  const rollDeg = Math.atan2(q.y - p.y, q.x - p.x) * DEG;

  const blink = face.blendshapes;
  const open = (name: string) => (blink && name in blink ? 1 - blink[name] : undefined);
  return {
    head: headFromEyesAndChin(eyeY, chin.y, centreX),
    faceBox,
    rollDeg,
    yawDeg: face.matrix ? yawFromMatrix(face.matrix) : undefined,
    leftEyeOpen: open('eyeBlinkLeft'),
    rightEyeOpen: open('eyeBlinkRight'),
  };
}

/** Photos whose proportions match the spec within this fraction are treated as already cropped. */
export const FINISHED_ASPECT_TOLERANCE = 0.05;

/**
 * Builds the checklist's measured facts from a face measurement.
 *
 * - A photo already shaped like the spec is judged as it is.
 * - Any other image is treated as a raw capture: the head is judged as it will be
 *   after auto-fix, and `cropPadded` tells whether the crop runs off the image.
 *
 * Note: the crown is estimated from eyes and chin until the hair-top
 * segmentation lands, so head size is accurate to a few percent.
 */
export function factsFromMeasurement(
  spec: PhotoSpec,
  m: FaceMeasurement,
  imgW: number,
  imgH: number,
): Pick<MeasuredFacts, 'headMm' | 'dpi' | 'cropPadded' | 'rollDeg' | 'yawDeg' | 'leftEyeOpen' | 'rightEyeOpen'> {
  const specAspect = spec.widthMm / spec.heightMm;
  const finished = Math.abs(imgW / imgH - specAspect) / specAspect <= FINISHED_ASPECT_TOLERANCE;
  const angles = {
    rollDeg: m.rollDeg,
    yawDeg: m.yawDeg,
    leftEyeOpen: m.leftEyeOpen,
    rightEyeOpen: m.rightEyeOpen,
  };
  if (finished) {
    return {
      headMm: headMmInPhoto(m.head, imgH, spec),
      dpi: imgH / (spec.heightMm / 25.4),
      cropPadded: false,
      ...angles,
    };
  }
  const crop = cropForHead(m.head, spec);
  return {
    headMm: placementFor(spec).headMm,
    dpi: cropDpi(crop),
    cropPadded: !cropFits(crop, imgW, imgH),
    ...angles,
  };
}
