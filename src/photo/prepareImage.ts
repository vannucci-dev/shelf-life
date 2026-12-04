/**
 * Getting a photo ready to send (design §4.1 step 1): decode whatever the
 * camera or library gave us, then redraw it as a JPEG of about 1568 px on the
 * long edge. That is the size Claude reads at, so anything bigger only costs
 * upload time. Decoding through an <img> applies the EXIF orientation, and on
 * iPhone it opens HEIC photos too.
 */

/** Claude's preferred long edge for vision input. */
export const UPLOAD_EDGE = 1568;
/** The optional thumbnail kept with an item (design §4.1 step 5). */
export const THUMBNAIL_EDGE = 200;

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
}

export type PrepareErrorCode = 'heic_unsupported' | 'unreadable';

export class PrepareImageError extends Error {
  constructor(readonly code: PrepareErrorCode) {
    super(code === 'heic_unsupported' ? 'HEIC photo not supported here' : 'Could not open photo');
    this.name = 'PrepareImageError';
  }
}

/** The size to draw at: the long edge capped at `maxEdge`, never enlarged. */
export function scaledSize(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function isHeic(file: Blob & { name?: string }): boolean {
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name ?? '');
}

async function decode(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty image');
    return img;
  } finally {
    // The decoded pixels stay with the element; the URL is no longer needed.
    URL.revokeObjectURL(url);
  }
}

function draw(source: CanvasImageSource, width: number, height: number, maxEdge: number) {
  const size = scaledSize(width, height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PrepareImageError('unreadable');
  // JPEG has no transparency; a white backdrop beats black for a PNG with an alpha channel.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, size.width, size.height);
  return { canvas, ...size };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new PrepareImageError('unreadable'))),
      'image/jpeg',
      quality,
    );
  });
}

/** Decodes `file` and redraws it as a JPEG no larger than `maxEdge` on its long side. */
export async function prepareImage(
  file: Blob & { name?: string },
  maxEdge = UPLOAD_EDGE,
  quality = 0.85,
): Promise<PreparedImage> {
  let img: HTMLImageElement;
  try {
    img = await decode(file);
  } catch {
    throw new PrepareImageError(isHeic(file) ? 'heic_unsupported' : 'unreadable');
  }
  const { canvas, width, height } = draw(img, img.naturalWidth, img.naturalHeight, maxEdge);
  const blob = await toJpeg(canvas, quality);
  // Free the canvas memory straight away; iOS Safari has a tight total canvas budget.
  canvas.width = canvas.height = 0;
  return { blob, width, height };
}

/** A small thumbnail from an already prepared photo. */
export function makeThumbnail(photo: Blob): Promise<PreparedImage> {
  return prepareImage(photo, THUMBNAIL_EDGE, 0.7);
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*;base64,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read photo'));
    reader.readAsDataURL(blob);
  });
}
