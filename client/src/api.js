/** The browser got no answer at all: the server isn't running (or something blocked the request). */
function unreachable() {
  return Object.assign(
    new Error(
      'Couldn’t reach the Brick Shelf server. Is it still running? Look at the window where you started it, start it again ' +
        'with npm start if it has stopped, and reload this page.',
    ),
    { code: 'UNREACHABLE' },
  );
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw unreachable();
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  stats: () => request('GET', '/stats'),
  sets: () => request('GET', '/sets'),
  set: (id) => request('GET', `/sets/${id}`),
  addSet: (body) => request('POST', '/sets', body),
  updateSet: (id, body) => request('PATCH', `/sets/${id}`, body),
  deleteSet: (id) => request('DELETE', `/sets/${id}`),
  setStage: (id, stage) => request('PATCH', `/sets/${id}`, { stage }),
  boardOrder: (stage, ids) => request('PUT', `/board/${stage}`, { ids }),
  plan: () => request('GET', '/plan'),
  savePlan: (body) => request('PUT', '/plan', body),
  resetMissing: (id) => request('POST', `/sets/${id}/reset-missing`),
  findInSet: (id, q) => request('GET', `/sets/${id}/find?q=${encodeURIComponent(q)}`),
  setMissing: (partId, missing_qty) => request('PATCH', `/set-parts/${partId}`, { missing_qty }),
  missing: () => request('GET', '/missing'),
  orphans: () => request('GET', '/orphans'),
  addOrphan: (body) => request('POST', '/orphans', body),
  updateOrphan: (id, body) => request('PATCH', `/orphans/${id}`, body),
  deleteOrphan: (id) => request('DELETE', `/orphans/${id}`),
  useOrphan: (id, setPartId, quantity = 1) => request('POST', `/orphans/${id}/use`, { setPartId, quantity }),
  captureSession: (id) => request('POST', '/capture/sessions', id ? { id } : {}),
  capturePhotos: (id) => request('GET', `/capture/sessions/${id}`),
  markPhoto: (id, photoId, body) => request('PATCH', `/capture/sessions/${id}/photos/${photoId}`, body),
  markPhotos: (id, ids, handled) => request('PATCH', `/capture/sessions/${id}/photos`, { ids, handled }),
  // piece: { parent, box: {left, top, width, height}, piece, pieces } for a piece cut out of a photo.
  uploadPhoto: async (id, blob, piece = null) => {
    const query = piece
      ? `?${new URLSearchParams({
          parent: piece.parent,
          box: [piece.box.left, piece.box.top, piece.box.width, piece.box.height].map((v) => v.toFixed(4)).join(','),
          piece: piece.piece,
          pieces: piece.pieces,
        })}`
      : '';
    const res = await fetch(`/api/capture/sessions/${id}/photos${query}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob }).catch(
      () => {
        throw unreachable();
      },
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(data?.error || `Upload failed (${res.status})`), { status: res.status });
    return data;
  },
  colors: () => request('GET', '/catalog/colors'),
  lookup: (q) => request('GET', `/catalog/lookup?q=${encodeURIComponent(q)}`),
  settings: () => request('GET', '/settings'),
  saveSettings: (body) => request('PUT', '/settings', body),
  testSettings: () => request('POST', '/settings/test'),
  priceSettings: () => request('GET', '/prices/settings'),
  savePriceSettings: (body) => request('PUT', '/prices/settings', body),
  testPrices: (service) => request('POST', '/prices/settings/test', { service }),
  lookUpPrices: (setId) => request('POST', `/sets/${setId}/prices`),
  updatePrices: (all = false) => request('POST', '/prices/update', { all }),
  priceUpdate: () => request('GET', '/prices/update'),
};

/** Pictures go through our server, which downloads them once and keeps them on disk. */
export function imageSrc(url) {
  return url ? `/api/img?u=${encodeURIComponent(url)}` : null;
}

export function legoElementImage(elementId) {
  return elementId ? `https://www.lego.com/cdn/product-assets/element.img.lod5photo.192x192/${elementId}.jpg` : null;
}
