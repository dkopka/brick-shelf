// Thin client for the Rebrickable v3 API (https://rebrickable.com/api/v3/docs/).
// Rebrickable is the parts catalogue: set details, full inventories with
// LEGO element IDs, and links to part pictures.

export class CatalogError extends Error {
  constructor(message, status = 502, code = 'CATALOG_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "42652" -> "42652-1"; "42652-2" and "fig-001234" are kept as they are. */
export function normalizeSetNum(input) {
  const s = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return '';
  return /^\d+$/.test(s) ? `${s}-1` : s;
}

/** Picture of a LEGO element on LEGO's own CDN; used when the catalogue has none. */
export function legoElementImage(elementId) {
  return elementId ? `https://www.lego.com/cdn/product-assets/element.img.lod5photo.192x192/${elementId}.jpg` : null;
}

export function createRebrickable({ baseUrl, getApiKey, minIntervalMs = 1100, fetchImpl = fetch }) {
  const origin = new URL(baseUrl).origin;
  let chain = Promise.resolve();
  let last = 0;
  // Catalogue data (parts, colours, elements) hardly changes: remember answers for a day.
  const cache = new Map();
  const CACHE_MS = 24 * 60 * 60 * 1000;

  // Rebrickable allows roughly one request per second; serialise our calls.
  function throttled(fn) {
    const run = chain.then(async () => {
      const wait = last + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      return fn();
    });
    chain = run.catch(() => {});
    return run;
  }

  async function get(pathOrUrl, params = {}, { cached = false } = {}) {
    const key = getApiKey();
    if (!key) {
      throw new CatalogError(
        'No Rebrickable API key configured yet. Add your free key on the Settings page.',
        400,
        'NO_API_KEY',
      );
    }
    const url = /^https?:/.test(pathOrUrl) ? new URL(pathOrUrl) : new URL(baseUrl + pathOrUrl);
    if (url.origin !== origin) throw new CatalogError(`Refusing to call unexpected host ${url.host}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const hit = cached && cache.get(url.href);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await throttled(() =>
          fetchImpl(url, { headers: { Authorization: `key ${key}`, Accept: 'application/json' } }),
        );
      } catch (err) {
        throw new CatalogError(`Could not reach Rebrickable: ${err.cause?.code || err.message}`, 502, 'UNREACHABLE');
      }
      if (res.status === 429 && attempt < 4) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1500 * (attempt + 1));
        continue;
      }
      if (res.status === 404) {
        if (cached) cache.set(url.href, { at: Date.now(), data: null });
        return null;
      }
      if (res.status === 401 || res.status === 403) {
        throw new CatalogError('Rebrickable rejected the API key. Check it on the Settings page.', 401, 'BAD_API_KEY');
      }
      if (!res.ok) throw new CatalogError(`Rebrickable answered with HTTP ${res.status}`);
      const data = await res.json();
      if (cached) cache.set(url.href, { at: Date.now(), data });
      return data;
    }
  }

  async function getAllPages(path, params, opts) {
    const results = [];
    let page = await get(path, { page_size: 1000, ...params }, opts);
    while (page) {
      results.push(...(page.results || []));
      page = page.next ? await get(page.next, {}, opts) : null;
    }
    return results;
  }

  /** Every LEGO colour, with the BrickLink colour ids that correspond to it. */
  async function getColors() {
    const rows = await getAllPages('/lego/colors/', {}, { cached: true });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      rgb: c.rgb ?? null,
      is_trans: Boolean(c.is_trans),
      bricklink_ids: (c.external_ids?.BrickLink?.ext_ids ?? []).map(String),
    }));
  }

  return {
    hasKey: () => Boolean(getApiKey()),
    getColors,

    async testKey() {
      await get('/lego/colors/', { page_size: 1 });
      return true;
    },

    /** Set details + full inventory (minifigure parts included). Returns null if unknown. */
    async getSetWithInventory(setNumInput) {
      const setNum = normalizeSetNum(setNumInput);
      const set = await get(`/lego/sets/${encodeURIComponent(setNum)}/`);
      if (!set) return null;

      let theme = null;
      if (set.theme_id) {
        const t = await get(`/lego/themes/${set.theme_id}/`).catch(() => null);
        theme = t?.name ?? null;
      }

      const rows = await getAllPages(`/lego/sets/${encodeURIComponent(set.set_num)}/parts/`, {
        inc_minifig_parts: 1,
      });

      // The same piece can appear in several rows (e.g. once in the set and once
      // inside a minifigure); merge them so each piece is counted in one place.
      const merged = new Map();
      for (const r of rows) {
        const part = {
          part_num: r.part?.part_num,
          part_name: r.part?.name ?? null,
          color_id: r.color?.id ?? null,
          color_name: r.color?.name ?? null,
          color_rgb: r.color?.rgb ?? null,
          element_id: r.element_id ? String(r.element_id) : null,
          quantity: Number(r.quantity) || 0,
          is_spare: r.is_spare ? 1 : 0,
          image_url: r.part?.part_img_url || legoElementImage(r.element_id),
        };
        if (!part.part_num || part.quantity <= 0) continue;
        const key = [part.part_num, part.color_id, part.element_id, part.is_spare].join('|');
        const prev = merged.get(key);
        if (prev) prev.quantity += part.quantity;
        else merged.set(key, part);
      }

      return {
        set: {
          set_num: set.set_num,
          name: set.name,
          year: set.year ?? null,
          theme,
          num_parts: set.num_parts ?? null,
          image_url: set.set_img_url ?? null,
          rebrickable_url: set.set_url ?? null,
        },
        parts: [...merged.values()],
      };
    },

    /**
     * Other moulds of these design numbers (Rebrickable's "molds": the same
     * piece made in a newer or older mould). At most 100 per call.
     */
    async getMoulds(partNums) {
      const rows = await getAllPages('/lego/parts/', { part_nums: partNums.join(','), inc_part_details: 1 });
      return rows.map((p) => ({ part_num: p.part_num, molds: (p.molds ?? []).map(String) }));
    },

    /** Look up a LEGO element ID (e.g. "6312452"). */
    async getElement(elementId) {
      const e = await get(`/lego/elements/${encodeURIComponent(elementId)}/`, {}, { cached: true });
      if (!e?.part) return null;
      return {
        element_id: String(e.element_id ?? elementId),
        part_num: e.part.part_num,
        part_name: e.part.name ?? null,
        color_id: e.color?.id ?? null,
        color_name: e.color?.name ?? null,
        color_rgb: e.color?.rgb ?? null,
        image_url: e.element_img_url || e.part_img_url || e.part.part_img_url || legoElementImage(elementId),
      };
    },

    /** Look up a design number (e.g. "3001") and every colour it exists in. */
    async getPartWithColors(partNum) {
      let p = await get(`/lego/parts/${encodeURIComponent(partNum)}/`, {}, { cached: true });
      if (!p) {
        // Photo recognition gives BrickLink numbers; a few differ from Rebrickable's.
        const found = await get('/lego/parts/', { bricklink_id: partNum, page_size: 1 }, { cached: true }).catch(() => null);
        p = found?.results?.[0] ?? null;
      }
      if (!p) return null;
      const [colors, palette] = await Promise.all([
        getAllPages(`/lego/parts/${encodeURIComponent(p.part_num)}/colors/`, {}, { cached: true }).catch(() => []),
        getColors().catch(() => []),
      ]);
      const rgbOf = new Map(palette.map((c) => [c.id, c.rgb]));
      const variants = colors.map((c) => ({
        element_id: c.elements?.length ? String(c.elements[0]) : null,
        part_num: p.part_num,
        part_name: p.name ?? null,
        color_id: c.color_id ?? null,
        color_name: c.color_name ?? null,
        color_rgb: rgbOf.get(c.color_id) ?? null,
        image_url: c.part_img_url || p.part_img_url || null,
        num_sets: c.num_sets ?? null,
      }));
      variants.sort((a, b) => (b.num_sets ?? 0) - (a.num_sets ?? 0));
      return {
        part: { part_num: p.part_num, part_name: p.name ?? null, image_url: p.part_img_url ?? null },
        variants,
      };
    },
  };
}
