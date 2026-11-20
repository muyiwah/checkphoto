/**
 * Photo file → measured checklist, all on the device: decode, detect the face
 * (MediaPipe), measure it, sample the light, and build the checklist.
 */
import type { PhotoSpec } from '../specs/spec';
import { buildChecklist, type CheckItem } from './checklist';
import { detectFace } from './faceDetector';
import { factsFromMeasurement, measureFace } from './faceMeasure';
import { sampleLight } from './lighting';

/** Detection and light sampling run on a copy no larger than this (long side). */
const MAX_SIDE = 1600;

export interface PhotoMeasurement {
  /** Empty when no usable face was found. */
  checks: CheckItem[];
  faces: number;
  width: number;
  height: number;
}

export async function measurePhoto(file: File, spec: PhotoSpec): Promise<PhotoMeasurement> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    const s = Math.min(1, MAX_SIDE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * s);
    canvas.height = Math.round(height * s);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas is not available in this browser');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const { face, faces } = await detectFace(canvas);
    const measurement = face ? measureFace(face, width, height) : null;
    if (!measurement) return { checks: [], faces, width, height };

    const facts = factsFromMeasurement(spec, measurement, width, height);
    // Light is sampled on the scaled copy, so scale the face box with it.
    const box = measurement.faceBox;
    const light = sampleLight(ctx.getImageData(0, 0, canvas.width, canvas.height), {
      left: box.left * s,
      top: box.top * s,
      width: box.width * s,
      height: box.height * s,
    });
    const checks = buildChecklist(spec, {
      ...facts,
      leftLight: light?.left,
      rightLight: light?.right,
      backgroundReplaced: false,
    });
    return { checks, faces, width, height };
  } finally {
    bitmap.close();
  }
}
