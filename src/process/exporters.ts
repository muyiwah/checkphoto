/**
 * Makes the three downloads from a fixed photo: the print photo (spec size and
 * DPI), the upload file (inside the form's pixel and KB limits) and a 4×6 in
 * print sheet. Everything is built in the browser; nothing is uploaded.
 */
import type { PhotoSpec } from '../specs/spec';
import type { FixedPhoto } from './fixPhoto';
import { fitJpeg } from './fitJpeg';
import { exportSize, sheetLayout, type Size } from './renderPlan';

const toBlob = (c: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the image'))), 'image/jpeg', quality),
  );

export interface Exports {
  print: { blob: Blob; size: Size };
  /** The file for an online form. `ok` is false when it could not meet the KB limits. */
  upload: { blob: Blob; size: Size; kb: number; ok: boolean };
  sheet: { blob: Blob; size: Size; photos: number };
}

export async function exportAll(fixed: FixedPhoto, spec: PhotoSpec): Promise<Exports> {
  const printSize = exportSize(spec, 'print');
  const printCanvas = fixed.render(printSize);
  const print = { blob: await toBlob(printCanvas, 0.95), size: printSize };

  const uploadSize = exportSize(spec, 'digital');
  const uploadCanvas = fixed.render(uploadSize);
  const fit = await fitJpeg((q) => toBlob(uploadCanvas, q), { minKb: spec.digital?.minKb, maxKb: spec.digital?.maxKb });
  const upload = { blob: fit.blob, size: uploadSize, kb: fit.blob.size / 1024, ok: fit.ok };

  const layout = sheetLayout(spec);
  const pxPerMm = spec.printDpi / 25.4;
  const sheetSize = { width: Math.round(layout.widthMm * pxPerMm), height: Math.round(layout.heightMm * pxPerMm) };
  const sheet = document.createElement('canvas');
  sheet.width = sheetSize.width;
  sheet.height = sheetSize.height;
  const g = sheet.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, sheet.width, sheet.height);
  g.imageSmoothingQuality = 'high';
  for (const p of layout.photos) {
    g.drawImage(printCanvas, p.left * pxPerMm, p.top * pxPerMm, p.width * pxPerMm, p.height * pxPerMm);
  }
  return { print, upload, sheet: { blob: await toBlob(sheet, 0.95), size: sheetSize, photos: layout.photos.length } };
}
