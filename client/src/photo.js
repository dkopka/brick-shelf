/**
 * Shrinks a camera photo (often 4000+ px) to a size that's quick to send,
 * and turns it into a JPEG (iPhones may give HEIC). Big enough that each
 * piece in a photo of a whole pile still has enough detail to be recognised.
 */
export async function shrinkPhoto(file, maxSide = 3000) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url).catch(() => {
      throw new Error('This photo could not be read');
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not prepare the photo'))), 'image/jpeg', 0.9),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Loads a picture from a URL of this app. */
export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('This photo could not be loaded'));
    i.src = url;
  });
}

/** The pixels of a picture, scaled down so its long side is at most maxSide. */
export function pixelsOf(img, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Cuts one part of a picture out as a JPEG; small parts are enlarged a little. */
export function cropToBlob(img, rect, minSide = 320) {
  const scale = Math.max(1, minSide / Math.max(rect.width, rect.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(rect.width * scale);
  canvas.height = Math.round(rect.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not cut out the piece'))), 'image/jpeg', 0.92),
  );
}

/** Best guess for display: "Tile Round 1 x 1 · Bright Pink (91%)". */
export function guessLabel(result) {
  const m = result?.matches?.[0];
  if (!m) return 'Not recognised';
  const color = result.colors?.[0]?.name;
  return `${m.name}${color ? ` · ${color}` : ''} (${Math.round((m.score ?? 0) * 100)}%)`;
}

/**
 * True on phones and tablets, where the dialog uses the device's own camera
 * instead of showing a QR code. iPads report themselves as Macs, but have touch.
 */
export function isHandheld() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true; // iPadOS
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches && navigator.maxTouchPoints > 0);
}
