import { SCAN_QUEUE_LIMITS } from './scanQueueLogic.ts';

export function blobFromDataUrl(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+)?((?:;charset=[^;,]+)?)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const isBase64 = Boolean(match[3]);
  const payload = match[4] ?? '';
  try {
    if (!isBase64) return new Blob([decodeURIComponent(payload)], { type: mime });
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/** Shrink a large capture. Returns null when the browser cannot draw it. */
export async function shrinkPhotoBlob(blob: Blob, maxBytes = SCAN_QUEUE_LIMITS.maxPhotoBytes): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return null;
  }
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Could not read the captured photo'));
      element.src = url;
    });
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const shrunk = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((next) => resolve(next), 'image/jpeg', 0.72);
    });
    if (!shrunk || shrunk.size > maxBytes) return null;
    return shrunk;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function photoBlobForQueue(
  dataUrl: string | undefined,
  maxBytes = SCAN_QUEUE_LIMITS.maxPhotoBytes,
): Promise<Blob | undefined> {
  if (!dataUrl) return undefined;
  const blob = blobFromDataUrl(dataUrl);
  if (!blob) return undefined;
  if (blob.size <= maxBytes) return blob;
  const shrunk = await shrinkPhotoBlob(blob, maxBytes);
  return shrunk ?? undefined;
}
