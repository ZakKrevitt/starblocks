import type { Picture } from './request';

const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/heic',
  'image/heif',
]);
const ALLOWED_EXT = /\.(?:jpe?g|png|webp|avif|gif|heic|heif)$/i;

async function decodeImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (bitmap) return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  }
  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = tempUrl;
    });
    if (!img || !img.naturalWidth || !img.naturalHeight) {
      URL.revokeObjectURL(tempUrl);
      return null;
    }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(tempUrl) };
  } catch {
    URL.revokeObjectURL(tempUrl);
    return null;
  }
}

async function hashBytes(bytes: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  }
  // Fallback for non-secure contexts (such as offline file:// opens) where WebCrypto subtle is unavailable.
  let h1 = 0x811c9dc5,
    h2 = 0x9e3779b9,
    h3 = 0x85ebca6b,
    h4 = 0xc2b2ae35;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ (b + (i & 255)), 0x85ebca6b);
    h3 = Math.imul(h3 ^ (b + 17), 0xc2b2ae35);
    h4 = Math.imul(h4 ^ (b + 97), 0x27d4eb2f);
  }
  return [h1, h2, h3, h4, bytes.length].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

// Decode and remove filenames and EXIF locally. The server independently
// decodes all received bytes with its own size and pixel limits.
export async function prepareUpload(file: File): Promise<Picture> {
  const mime = (file.type || '').toLowerCase();
  const validType = mime ? ALLOWED_TYPES.has(mime) : ALLOWED_EXT.test(file.name || '');
  if (!validType) throw Error('Choose a JPG, PNG or WebP image.');
  if (!file.size || file.size > 12 * 1024 * 1024) throw Error('Choose an image up to 12 MB.');
  const decoded = await decodeImage(file);
  if (!decoded) throw Error('Could not open that image. Try a JPG, PNG or WebP.');
  try {
    if (decoded.width * decoded.height > 50_000_000 || Math.min(decoded.width, decoded.height) < 32)
      throw Error('Choose an image at least 32 px on each side and under 50 megapixels.');
    const ratio = Math.min(1, 1536 / Math.max(decoded.width, decoded.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(decoded.width * ratio);
    canvas.height = Math.round(decoded.height * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Could not prepare that image in this browser.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    let blob: Blob | null = null;
    for (const quality of [0.91, 0.82, 0.72]) {
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 2 * 1024 * 1024) break;
    }
    if (!blob || blob.size > 2 * 1024 * 1024) throw Error('Try an image with smaller dimensions.');
    const hash = await hashBytes(new Uint8Array(await blob.arrayBuffer()));
    return { blob, hash, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
  } finally {
    decoded.close();
  }
}
