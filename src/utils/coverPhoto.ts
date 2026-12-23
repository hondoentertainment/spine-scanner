const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const MAX_EDGE = 720;
const TARGET_DATA_URL_CHARS = 220_000;

export class CoverPhotoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoverPhotoError';
  }
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        resolve(reader.result);
        return;
      }
      reject(new CoverPhotoError('That file is not a photo.'));
    };
    reader.onerror = () => reject(new CoverPhotoError('Could not read that photo.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new CoverPhotoError('Could not open that photo.'));
    image.src = src;
  });
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): string | null {
  try {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return dataUrl.startsWith('data:image/jpeg') ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Shrink a photographed or uploaded cover so it can live on the device
 * with the rest of the library. Returns a JPEG data URL.
 */
export async function compressCoverDataUrl(source: string): Promise<string> {
  if (typeof document === 'undefined') {
    throw new CoverPhotoError('Photos can only be prepared in the browser.');
  }
  const image = await loadImage(source);
  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new CoverPhotoError('Could not prepare that photo.');
  context.fillStyle = '#1e293b';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  let quality = 0.78;
  let dataUrl = canvasToJpeg(canvas, quality);
  while (dataUrl && dataUrl.length > TARGET_DATA_URL_CHARS && quality > 0.46) {
    quality -= 0.1;
    dataUrl = canvasToJpeg(canvas, quality);
  }
  if (!dataUrl) throw new CoverPhotoError('Could not prepare that photo.');
  return dataUrl;
}

/** Turn a camera or file-picker photo into a cover that can be saved on the book. */
export async function coverPhotoFromFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new CoverPhotoError('Choose a photo of the cover.');
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new CoverPhotoError('That photo is too large. Try a smaller picture.');
  }
  const source = await readFileAsDataUrl(file);
  try {
    return await compressCoverDataUrl(source);
  } catch (error) {
    if (error instanceof CoverPhotoError) throw error;
    throw new CoverPhotoError('Could not prepare that photo.');
  }
}

export function isOwnCoverPhoto(coverImg?: string | null): boolean {
  return Boolean(coverImg?.trim().startsWith('data:image/'));
}
