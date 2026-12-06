// Client for Brickognize (https://brickognize.com), a free service that
// recognises LEGO pieces in photos. Part ids are BrickLink numbers, which are
// the same as Rebrickable's for most pieces.

export class RecognitionError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
    this.code = 'RECOGNITION_ERROR';
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createBrickognize({ baseUrl = 'https://api.brickognize.com', fetchImpl = fetch, timeoutMs = 60_000 } = {}) {
  const base = baseUrl.replace(/\/+$/, '');

  async function identify(buffer, mimeType = 'image/jpeg') {
    const url = `${base}/predict/parts/?predict_color=true`;
    for (let attempt = 0; ; attempt++) {
      const form = new FormData();
      form.append('query_image', new Blob([buffer], { type: mimeType }), mimeType === 'image/png' ? 'piece.png' : 'piece.jpg');
      let res;
      try {
        res = await fetchImpl(url, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        throw new RecognitionError(`Could not reach Brickognize: ${err.cause?.code || err.message}`);
      }
      if ((res.status === 429 || res.status === 503) && attempt < 2) {
        const wait = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(wait) && wait > 0 && wait <= 10 ? wait * 1000 : 2000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new RecognitionError(`Brickognize answered with HTTP ${res.status}`);
      const data = await res.json().catch(() => null);
      if (!data || !Array.isArray(data.items)) throw new RecognitionError('Brickognize sent an unexpected answer');
      return normalize(data);
    }
  }

  return { identify };
}

function normalize(data) {
  const box = data.bounding_box;
  return {
    listingId: data.listing_id ?? null,
    // Where the piece is in the photo, as fractions of the image size.
    box:
      box && box.image_width && box.image_height
        ? {
            left: box.left / box.image_width,
            top: box.upper / box.image_height,
            width: (box.right - box.left) / box.image_width,
            height: (box.lower - box.upper) / box.image_height,
          }
        : null,
    matches: data.items
      .filter((i) => i && typeof i.id === 'string')
      .slice(0, 6)
      .map((i) => ({
        id: i.id,
        name: i.name ?? i.id,
        image_url: i.img_url ?? null,
        category: i.category ?? null,
        score: typeof i.score === 'number' ? i.score : null,
      })),
    colors: (data.colors ?? []).slice(0, 4).map((c) => ({ id: String(c.id), name: c.name, score: c.score ?? null })),
  };
}
