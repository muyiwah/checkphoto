/**
 * Pure maths for turning a measured crop into a finished image: output pixel
 * sizes for the print and upload presets, how to draw a crop that runs past the
 * image edge, and how many photos fit on a 4×6 in print sheet.
 */
import type { Rect } from '../geometry/crop';
import { printPixels, type PhotoSpec } from '../specs/spec';

export interface Size {
  width: number;
  height: number;
}

export type ExportTarget = 'print' | 'digital';

/** Pixel size of the finished image: print = spec size at its DPI; digital = that size moved into the upload limits. */
export function exportSize(spec: PhotoSpec, target: ExportTarget): Size {
  const print = printPixels(spec);
  const d = spec.digital;
  if (target === 'print' || !d || (!d.widthPx && !d.heightPx)) return print;
  const aspect = spec.widthMm / spec.heightMm;
  const clamp = (v: number, r?: { min: number; max: number }) => (r ? Math.min(Math.max(v, r.min), r.max) : v);
  let width = print.width;
  let height = print.height;
  if (d.widthPx) {
    width = clamp(width, d.widthPx);
    height = Math.round(width / aspect);
    if (d.heightPx && (height < d.heightPx.min || height > d.heightPx.max)) {
      height = clamp(height, d.heightPx);
      width = Math.round(height * aspect);
    }
  } else {
    height = clamp(height, d.heightPx);
    width = Math.round(height * aspect);
  }
  return { width, height };
}

/** How to draw `crop` of an `imgW`×`imgH` image into an `out`-sized canvas. */
export interface DrawMap {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Clips a crop to the image so `drawImage` gets in-range source numbers; the
 * area the crop has beyond the image stays as the canvas fill (background colour).
 * Returns null when the crop does not touch the image at all.
 */
export function clipCrop(crop: Rect, imgW: number, imgH: number, out: Size): DrawMap | null {
  const sx = Math.max(crop.left, 0);
  const sy = Math.max(crop.top, 0);
  const sr = Math.min(crop.left + crop.width, imgW);
  const sb = Math.min(crop.top + crop.height, imgH);
  if (sr <= sx || sb <= sy) return null;
  const kx = out.width / crop.width;
  const ky = out.height / crop.height;
  return {
    sx,
    sy,
    sw: sr - sx,
    sh: sb - sy,
    dx: (sx - crop.left) * kx,
    dy: (sy - crop.top) * ky,
    dw: (sr - sx) * kx,
    dh: (sb - sy) * ky,
  };
}

export interface SheetLayout {
  widthMm: number;
  heightMm: number;
  /** One rectangle per photo, millimetres from the sheet's top-left. */
  photos: Rect[];
}

/** 4×6 in print sheet, either way up. */
export const SHEET_4X6 = { widthMm: 101.6, heightMm: 152.4 };

/**
 * Packs as many photos as fit on the sheet in a centred grid, trying the sheet
 * both portrait and landscape (portrait wins a tie).
 */
export function sheetLayout(spec: PhotoSpec, sheet = SHEET_4X6, marginMm = 3, gapMm = 2): SheetLayout {
  const pack = (w: number, h: number): SheetLayout => {
    const cols = Math.max(0, Math.floor((w - 2 * marginMm + gapMm) / (spec.widthMm + gapMm)));
    const rows = Math.max(0, Math.floor((h - 2 * marginMm + gapMm) / (spec.heightMm + gapMm)));
    const gridW = cols * spec.widthMm + (cols - 1) * gapMm;
    const gridH = rows * spec.heightMm + (rows - 1) * gapMm;
    const x0 = (w - gridW) / 2;
    const y0 = (h - gridH) / 2;
    const photos: Rect[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        photos.push({
          left: x0 + c * (spec.widthMm + gapMm),
          top: y0 + r * (spec.heightMm + gapMm),
          width: spec.widthMm,
          height: spec.heightMm,
        });
      }
    }
    return { widthMm: w, heightMm: h, photos };
  };
  const portrait = pack(sheet.widthMm, sheet.heightMm);
  const landscape = pack(sheet.heightMm, sheet.widthMm);
  return landscape.photos.length > portrait.photos.length ? landscape : portrait;
}
