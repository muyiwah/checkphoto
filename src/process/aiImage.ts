/** Shrinks a photo before an AI review: faster, and no more detail leaves the device than needed. */
import type { ImagePart } from '../ai/router';

const MAX_SIDE = 1024;

export async function toAiImage(photo: Blob): Promise<ImagePart> {
  const bitmap = await createImageBitmap(photo);
  try {
    const s = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * s);
    canvas.height = Math.round(bitmap.height * s);
    const g = canvas.getContext('2d')!;
    // Transparent PNG areas would turn black in a JPEG.
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.9);
    return { mimeType: 'image/jpeg', base64: url.slice(url.indexOf(',') + 1) };
  } finally {
    bitmap.close();
  }
}
