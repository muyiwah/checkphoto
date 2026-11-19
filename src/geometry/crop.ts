/**
 * Head placement and crop maths: turns a head measured in a source image into
 * the crop rectangle that makes a spec-compliant photo, and the reverse (where
 * the head guide goes on a live preview).
 *
 * Coordinates are image pixels with y growing downward. Photo positions are
 * millimetres from the finished photo's top-left corner.
 */
import { mid, type PhotoSpec } from '../specs/spec';

/**
 * Crown-to-eye distance as a fraction of eye-to-chin. Face landmarks give eyes
 * and chin but not the top of the hair, so the crown is estimated from them
 * until the segmentation mask supplies the real hair top (see `withHairTop`).
 * 0.85 matched real photos better than 1.0 in PhotoID's phone tests.
 */
export const CROWN_TO_EYE_OVER_EYE_TO_CHIN = 0.85;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const right = (r: Rect) => r.left + r.width;
export const bottom = (r: Rect) => r.top + r.height;
export const centre = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** Where the head is in a source image. */
export interface HeadMeasure {
  crownY: number;
  chinY: number;
  centreX: number;
  eyeY?: number;
}

export const headHeightPx = (m: HeadMeasure) => m.chinY - m.crownY;

/** Builds a measure from the eye line and chin, estimating the crown. */
export function headFromEyesAndChin(
  eyeY: number,
  chinY: number,
  centreX: number,
  ratio = CROWN_TO_EYE_OVER_EYE_TO_CHIN,
): HeadMeasure {
  if (chinY <= eyeY) throw new RangeError('chin must be below the eyes');
  return { crownY: eyeY - (chinY - eyeY) * ratio, chinY, centreX, eyeY };
}

/**
 * Swaps the estimated crown for a measured hair top (e.g. from the
 * segmentation mask). The result is held between 0.8× and 1.5× the
 * eye-to-chin distance above the eyes, so tall hair, a head wrap or a mask
 * glitch can't shrink the face to nothing.
 */
export function withHairTop(m: HeadMeasure, hairTopY: number | null | undefined): HeadMeasure {
  if (hairTopY == null || m.eyeY === undefined) return m;
  const d = m.chinY - m.eyeY;
  const highest = m.eyeY - 1.5 * d;
  const lowest = m.eyeY - 0.8 * d;
  return { ...m, crownY: Math.min(Math.max(hairTopY, highest), lowest) };
}

/** Target head position in the finished photo, in mm from its top. */
export interface HeadPlacement {
  headMm: number;
  crownFromTopMm: number;
  /** Set only when the spec defines an eye line. */
  eyeFromTopMm?: number;
}

export const chinFromTopMm = (p: HeadPlacement) => p.crownFromTopMm + p.headMm;

const eyeFractionOfHead = () => CROWN_TO_EYE_OVER_EYE_TO_CHIN / (CROWN_TO_EYE_OVER_EYE_TO_CHIN + 1);

/**
 * Where the head should sit for `spec`, aiming at the middle of each allowed
 * range. Vertical anchor, in order: the spec's eye line, its crown margin,
 * else 40 % of the spare height above the head (studios leave less room above
 * the hair than below the chin).
 */
export function placementFor(spec: PhotoSpec): HeadPlacement {
  const headMm = mid(spec.headHeight);
  let crownTop: number;
  let eyeFromTopMm: number | undefined;
  if (spec.eyeLineFromBottom) {
    eyeFromTopMm = spec.heightMm - mid(spec.eyeLineFromBottom);
    crownTop = eyeFromTopMm - headMm * eyeFractionOfHead();
  } else if (spec.crownMarginTop) {
    crownTop = mid(spec.crownMarginTop);
  } else {
    crownTop = (spec.heightMm - headMm) * 0.4;
  }
  // Keep the whole head inside the photo.
  crownTop = Math.min(Math.max(crownTop, 0), spec.heightMm - headMm);
  return { headMm, crownFromTopMm: crownTop, eyeFromTopMm };
}

export interface CropBox {
  rect: Rect;
  /** Source pixels per millimetre of the finished photo. */
  pxPerMm: number;
}

/** Print resolution this crop gives at the spec's physical size. */
export const cropDpi = (c: CropBox) => c.pxPerMm * 25.4;

/** True when the crop lies inside the image (half-pixel slack). False = pad with background or step back. */
export function cropFits(c: CropBox, imageWidth: number, imageHeight: number): boolean {
  const r = c.rect;
  return r.left >= -0.5 && r.top >= -0.5 && right(r) <= imageWidth + 0.5 && bottom(r) <= imageHeight + 0.5;
}

/**
 * The crop that scales the measured head to the target height and puts it at
 * the target position, centred horizontally on the face.
 */
export function cropForHead(head: HeadMeasure, spec: PhotoSpec): CropBox {
  const p = placementFor(spec);
  const pxPerMm = headHeightPx(head) / p.headMm;
  const width = spec.widthMm * pxPerMm;
  const height = spec.heightMm * pxPerMm;
  const top =
    p.eyeFromTopMm !== undefined && head.eyeY !== undefined
      ? head.eyeY - p.eyeFromTopMm * pxPerMm
      : head.crownY - p.crownFromTopMm * pxPerMm;
  return { rect: { left: head.centreX - width / 2, top, width, height }, pxPerMm };
}

/** Head height (mm) a measured head would have in an already-cropped photo of `spec`'s size. */
export function headMmInPhoto(head: HeadMeasure, photoHeightPx: number, spec: PhotoSpec): number {
  return (headHeightPx(head) / photoHeightPx) * spec.heightMm;
}

export interface CameraGuide {
  /** Outline of the finished photo on the preview. */
  frame: Rect;
  /** Crown-to-chin box of the ideal head; the oval is drawn inside it. */
  head: Rect;
}

/**
 * Places the photo frame on a `previewW`×`previewH` preview (filling `fill` of
 * the tighter side, centred, a little above middle) and the ideal head inside
 * it. The inverse of `cropForHead`.
 */
export function guideFor(spec: PhotoSpec, previewW: number, previewH: number, fill = 0.72): CameraGuide {
  const scale = Math.min((previewW * fill) / spec.widthMm, (previewH * fill) / spec.heightMm);
  const fw = spec.widthMm * scale;
  const fh = spec.heightMm * scale;
  const left = (previewW - fw) / 2;
  const top = (previewH - fh) * 0.4;
  const p = placementFor(spec);
  // A head (with hair) is roughly 0.75× as wide as it is tall.
  const headW = p.headMm * 0.75 * scale;
  return {
    frame: { left, top, width: fw, height: fh },
    head: { left: left + (fw - headW) / 2, top: top + p.crownFromTopMm * scale, width: headW, height: p.headMm * scale },
  };
}
