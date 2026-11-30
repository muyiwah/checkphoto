/**
 * Auto-fix, entirely on the device: find the face, find the real top of the
 * hair (person mask), crop and scale to the spec, put the head where the spec
 * wants it, replace the background with an allowed colour and even out the
 * brightness. Returns a `render` function so the same processed image can be
 * drawn at the print size and at the upload size.
 */
import { buildChecklist, type CheckItem, type MeasuredFacts } from '../analysis/checklist';
import { detectFace } from '../analysis/faceDetector';
import { measureFace } from '../analysis/faceMeasure';
import { sampleLight } from '../analysis/lighting';
import { cropDpi, cropFits, cropForHead, placementFor, withHairTop, type CropBox } from '../geometry/crop';
import type { PhotoSpec } from '../specs/spec';
import { applyGain, compositeOver, exposureGain, hairTopFromMask, hexToRgb, highlightLuma } from './pixels';
import { clipCrop, exportSize, type Size } from './renderPlan';
import { personMask } from './segmenter';

/** Work on a copy no larger than this (long side). */
const MAX_SIDE = 1600;

export class NoFaceError extends Error {
  constructor() {
    super('No face found. Use a clear, front-on photo with your whole head in view.');
    this.name = 'NoFaceError';
  }
}

export interface FixedPhoto {
  /** Draws the fixed photo at any size (use `exportSize`). */
  render: (size: Size) => HTMLCanvasElement;
  /** The measured facts behind `checks` (add `exportPx` / `exportKb` and rebuild once files are made). */
  facts: MeasuredFacts;
  /** The measured checklist for the fixed photo (AI checks still `pending`). */
  checks: CheckItem[];
  backgroundHex: string;
  /** False when the segmenter failed: the original background was kept. */
  backgroundReplaced: boolean;
  /** True when the crown came from the person mask rather than an estimate. */
  usedHairTop: boolean;
  /** Brightness gain applied (1 = untouched). */
  gain: number;
  faces: number;
  crop: CropBox;
  /** Top of the head and chin, as fractions of the finished photo's height. */
  headLines: { top: number; bottom: number };
}

export async function fixPhoto(file: Blob, spec: PhotoSpec, backgroundHex: string): Promise<FixedPhoto> {
  const bitmap = await createImageBitmap(file);
  let work: HTMLCanvasElement;
  /** Work-copy pixels per original pixel (1 unless the photo was downscaled). */
  let s = 1;
  try {
    s = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    work = document.createElement('canvas');
    work.width = Math.round(bitmap.width * s);
    work.height = Math.round(bitmap.height * s);
    work.getContext('2d')!.drawImage(bitmap, 0, 0, work.width, work.height);
  } finally {
    bitmap.close();
  }
  const ctx = work.getContext('2d', { willReadFrequently: true })!;
  const W = work.width;
  const H = work.height;

  const { face, faces } = await detectFace(work);
  const measured = face ? measureFace(face, W, H) : null;
  if (!measured) throw new NoFaceError();

  // Person mask: real hair top + background replacement. Failure is not fatal.
  let mask: Float32Array | null = null;
  try {
    const m = await personMask(work);
    if (m && m.width === W && m.height === H) mask = m.data;
  } catch {
    mask = null;
  }
  const hairTop = mask ? hairTopFromMask(mask, W, H, measured.head.centreX, measured.faceBox.width * 0.35) : null;
  const head = withHairTop(measured.head, hairTop);
  const crop = cropForHead(head, spec);

  // Brightness: correct only an under-exposed photo (judged before the background is replaced).
  const img = ctx.getImageData(0, 0, W, H);
  const fb = measured.faceBox;
  const gain = exposureGain(highlightLuma(img.data));
  applyGain(img.data, gain);
  if (mask) compositeOver(img.data, mask, hexToRgb(backgroundHex));
  ctx.putImageData(img, 0, 0);

  const render = (size: Size): HTMLCanvasElement => {
    const out = document.createElement('canvas');
    out.width = size.width;
    out.height = size.height;
    const g = out.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = backgroundHex;
    g.fillRect(0, 0, size.width, size.height);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    const m = clipCrop(crop.rect, W, H, size);
    if (m) g.drawImage(work, m.sx, m.sy, m.sw, m.sh, m.dx, m.dy, m.dw, m.dh);
    return out;
  };

  // Checklist for the result: head size is exact by construction (placement), the rest is measured.
  const print = render(exportSize(spec, 'print'));
  const k = print.width / crop.rect.width;
  const light = sampleLight(print.getContext('2d')!.getImageData(0, 0, print.width, print.height), {
    left: (fb.left - crop.rect.left) * k,
    top: (fb.top - crop.rect.top) * k,
    width: fb.width * k,
    height: fb.height * k,
  });
  const facts: MeasuredFacts = {
    headMm: placementFor(spec).headMm,
    // Print resolution the ORIGINAL pixels give (the work copy may be smaller).
    dpi: cropDpi(crop) / s,
    cropPadded: !cropFits(crop, W, H),
    rollDeg: measured.rollDeg,
    yawDeg: measured.yawDeg,
    leftEyeOpen: measured.leftEyeOpen,
    rightEyeOpen: measured.rightEyeOpen,
    leftLight: light?.left,
    rightLight: light?.right,
    backgroundHex: mask ? backgroundHex : undefined,
    backgroundReplaced: mask !== null,
  };

  return {
    render,
    facts,
    checks: buildChecklist(spec, facts),
    backgroundHex,
    backgroundReplaced: mask !== null,
    usedHairTop: hairTop !== null,
    gain,
    faces,
    crop,
    headLines: {
      top: (head.crownY - crop.rect.top) / crop.rect.height,
      bottom: (head.chinY - crop.rect.top) / crop.rect.height,
    },
  };
}

