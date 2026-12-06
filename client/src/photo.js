/**
 * Shrinks a camera photo (often 4000+ px) to a size that's quick to send and
 * plenty for recognition, and turns it into a JPEG (iPhones may give HEIC).
 */
export async function shrinkPhoto(file, maxSide = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('This photo could not be read'));
      i.src = url;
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

/** Best guess for display: "Tile Round 1 x 1 · Bright Pink (91%)". */
export function guessLabel(result) {
  const m = result?.matches?.[0];
  if (!m) return 'Not recognised';
  const color = result.colors?.[0]?.name;
  return `${m.name}${color ? ` · ${color}` : ''} (${Math.round((m.score ?? 0) * 100)}%)`;
}
