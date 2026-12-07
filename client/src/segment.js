// Finds the separate pieces lying on a table or a sheet of paper in a photo,
// so that a photo of many pieces can be cut into one picture per piece and
// each piece identified on its own. Runs in the browser on a smaller copy of
// the photo; the functions here only take pixels, so they can be tested
// without a browser.
//
// How: the background (paper, or a wooden table with its grain and patches
// of light) is estimated area by area from the photo itself. A pixel belongs
// to a piece when its colour or brightness differs from the background
// around it by much more than the background itself varies. Thin lines (wood
// grain) are removed, the rest is grouped into regions, one per piece.

/** Long side, in pixels, of the copy of the photo that is searched. */
export const SEGMENT_SIDE = 768;

/**
 * @param {{width:number, height:number, data:Uint8ClampedArray}} image RGBA pixels
 * @param {{sensitivity?: number}} options 0 finds only clear pieces, 1 finds faint ones too
 * @returns {{left:number, top:number, width:number, height:number}[]} one box per piece,
 *   as fractions of the image size, in reading order (rows, left to right)
 */
export function segment(image, options = {}) {
  return analyse(image, options).boxes;
}

/** segment(), plus the intermediate pictures (for testing and tuning). */
export function analyse(image, { sensitivity = 0.5 } = {}) {
  const { width: w, height: h } = image;
  if (w < 16 || h < 16) return { boxes: [] };
  const n = w * h;
  const long = Math.max(w, h);
  const { L, A, B } = toLab(image);
  const s = Math.min(1, Math.max(0, sensitivity));
  const k = 7 * 0.45 ** (s * 2); // 7 at 0, 3.15 at 0.5, 1.4 at 1
  const floor = Math.max(0.6, k / 3.15); // scales the least difference that counts, for very plain backgrounds

  // Twice: the second time the background is estimated without whatever
  // looked like a piece (or a book) the first time.
  let skip = null;
  let bigAtEdge = null;
  let fg;
  let score;
  let thresholds;
  for (let pass = 0; pass < 2; pass++) {
    // First with coarse patches, which a piece can hardly fill, then with
    // finer ones that follow the light and the table more closely.
    const bg = localBackground(L, A, B, w, h, skip, pass === 0 ? 6 : 14);
    // How far each pixel is from the background around it, in colour and in brightness.
    const dC = new Float32Array(n);
    const dL = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // In shadow (darker wood grain, a knot, the shade of a piece) the
      // background keeps its hue and loses some colour: compare with that.
      const shade = Math.min(1, Math.max(0.2, L[i] / Math.max(1, bg.L[i])));
      dC[i] = Math.hypot(A[i] - bg.A[i] * shade, B[i] - bg.B[i] * shade);
      dL[i] = L[i] - bg.L[i];
      // Being darker counts less than being lighter: shadows are everywhere.
      if (dL[i] < 0) dL[i] *= 0.75;
    }
    // How much the background itself varies (most of the photo is background):
    // a little for paper, a lot for wood grain or a busy pattern.
    const spreadC = Math.max(1.5, quantile(dC, 0.5, 4));
    const spreadL = Math.max(2, quantile(dL.map(Math.abs), 0.5, 4));
    const tC = Math.max(6 * floor, k * spreadC);
    const tL = Math.max(10 * floor, k * 1.2 * spreadL);
    thresholds = { tC, tL, spreadC, spreadL };
    score = new Float32Array(n);
    fg = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      score[i] = Math.hypot(dC[i] / tC, dL[i] / tL);
      if (score[i] > 1) fg[i] = 1;
    }
    // Leave the pieces out of the next background estimate. Large regions at
    // the edge of the photo (a dark corner, a patch of light, a book) are
    // left in, so the background follows them.
    if (pass === 0) {
      skip = new Uint8Array(n);
      bigAtEdge = new Uint8Array(n);
      // A big piece colours the first background estimate, so only its outline
      // stands out: fill it in.
      for (const p of components(fillHoles(fg, w, h), w, h)) {
        if (p.border && p.area >= 0.01 * n) for (const i of p.pixels) bigAtEdge[i] = 1;
        if (p.border && p.area > 0.02 * n) continue;
        for (const i of p.pixels) skip[i] = 1;
      }
    }
  }

  // Remove thin lines and specks (wood grain, scratches), join the parts of
  // a piece (studs, highlights), and fill the inside of pieces seen only by
  // their outline.
  const thin = Math.max(1, Math.round(long / 768));
  let mask = dilate(erode(fg, w, h, thin), w, h, thin);
  mask = erode(dilate(mask, w, h, thin), w, h, thin);
  mask = fillHoles(mask, w, h);

  const grain = grainDirection(fg, w, h);
  const all = components(mask, w, h);
  // Big things at the edge of the photo (a book, a box, the edge of the
  // table) aren't pieces, and neither is anything right next to them: their
  // shadow or bright edge.
  for (const p of all) if (p.border && p.area >= 0.01 * n) for (const i of p.pixels) bigAtEdge[i] = 1;
  const nearBig = dilate(bigAtEdge, w, h, Math.round(0.03 * long));

  let parts = all.filter((p) => {
    if (!p.border && p.pixels.some((i) => nearBig[i])) return false;
    if (p.area < Math.max(16, 0.00008 * n)) return false;
    // Something long and thin is a line in the wood, not a piece.
    const thickness = p.area / Math.max(p.x1 - p.x0 + 1, p.y1 - p.y0 + 1);
    if (thickness < 3 * thin) return false;
    // How clearly it stands out: pieces differ from the background by far
    // more than the background varies; grain and knots only just make it.
    const scores = Float32Array.from(p.pixels, (i) => score[i]).sort();
    p.strength = scores[Math.floor(0.9 * (scores.length - 1))];
    if (p.strength < 1.3) return false;
    // Long, thin, running with the grain of the wood and not standing out
    // much: grain lines run together, not a piece.
    if (grain !== null && p.strength < 2.5) {
      const { elongation, angle } = shape(p.pixels, w);
      const off = Math.abs(((angle - grain + 1.5 * Math.PI) % Math.PI) - Math.PI / 2);
      if (elongation > 2.5 && off < Math.PI / 12) return false;
    }
    return true;
  });
  const inside = parts.filter((p) => !p.border);
  // With several pieces in the middle, things cut off by the edge of the
  // photo (a book, the edge of the table) aren't pieces. With one piece, it
  // may well be that piece, close up.
  if (inside.length >= 2) parts = inside;
  // A huge region is the table or the paper, not a piece.
  parts = parts.filter((p) => (p.x1 - p.x0 + 1) * (p.y1 - p.y0 + 1) < 0.5 * n);
  // Specks much smaller than the pieces around them are dirt or knots in the wood.
  if (parts.length >= 3) {
    const typical = quantile(Float32Array.from(parts, (p) => p.area), 0.5, 1);
    parts = parts.filter((p) => p.area >= 0.12 * typical);
  } else if (parts.length) {
    const largest = Math.max(...parts.map((p) => p.area));
    parts = parts.filter((p) => p.area >= 0.015 * largest);
  }

  // Pieces lying close together form one clump: split clumps much bigger
  // than a typical piece where they're joined by narrow bridges.
  const typical = parts.length >= 3 ? quantile(Float32Array.from(parts, (p) => p.area), 0.5, 1) : Infinity;
  // Touching pieces are told apart by colour first (a white wrench on a lime
  // dish), then pieces of one colour by narrow bridges between them.
  const regions = [];
  const boxOf = (q) => ({ x0: q.x0, y0: q.y0, x1: q.x1 + 1, y1: q.y1 + 1 });
  parts.forEach((p, group) => {
    const byColour = p.area > 1.5 * typical ? splitByColour(p, { L, A, B, score }, w, typical) : null;
    for (const q of byColour ?? [p]) {
      const pieces = q.area > 2 * typical ? splitClump(q, w, typical) : null;
      for (const r of pieces ?? [boxOf(q)]) regions.push({ ...r, group });
    }
  });

  const boxes = mergeOverlapping(regions);
  return {
    boxes: readingOrder(boxes).map((b) => ({
      left: b.x0 / w,
      top: b.y0 / h,
      width: (b.x1 - b.x0) / w,
      height: (b.y1 - b.y0) / h,
    })),
    score,
    fg,
    mask,
    thresholds,
    parts,
  };
}

/**
 * Splits a clump into regions of one colour each. Brightness counts for less
 * than colour, so the lit and the shaded side of a piece stay together.
 * Regions that look like the background (the gaps between pieces) and tiny
 * ones (a highlight) are left out. Returns null if it's all one colour.
 */
function splitByColour(part, { L, A, B, score }, w, typical) {
  const inPart = new Set(part.pixels);
  const seg = new Map();
  const segments = [];
  const close = (i, j) => Math.hypot((L[i] - L[j]) * 0.5, A[i] - A[j], B[i] - B[j]) < 9;
  for (const start of part.pixels) {
    if (seg.has(start)) continue;
    const q = { area: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pixels: [], score: 0 };
    seg.set(start, q);
    const stack = [start];
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      q.area++;
      q.pixels.push(i);
      q.score += Math.min(4, score[i]);
      if (x < q.x0) q.x0 = x;
      if (x > q.x1) q.x1 = x;
      if (y < q.y0) q.y0 = y;
      if (y > q.y1) q.y1 = y;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (inPart.has(j) && !seg.has(j) && Math.abs((j % w) - x) <= 1 && close(i, j)) {
          seg.set(j, q);
          stack.push(j);
        }
      }
    }
    q.score /= q.area;
    segments.push(q);
  }
  const minArea = Math.max(12, 0.12 * typical);
  const kept = segments.filter((q) => q.area >= minArea && q.score >= 1);
  // What's left, joined up again: a piece with holes (a lattice, with the
  // table showing through) falls apart into many small bits of one colour.
  const claimed = new Set(kept.flatMap((q) => q.pixels));
  const done = new Set();
  for (const start of part.pixels) {
    if (claimed.has(start) || done.has(start)) continue;
    const q = { area: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pixels: [], strong: 0 };
    done.add(start);
    const stack = [start];
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      q.area++;
      q.pixels.push(i);
      if (score[i] >= 1) q.strong++;
      if (x < q.x0) q.x0 = x;
      if (x > q.x1) q.x1 = x;
      if (y < q.y0) q.y0 = y;
      if (y > q.y1) q.y1 = y;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (inPart.has(j) && !claimed.has(j) && !done.has(j) && Math.abs((j % w) - x) <= 1) {
          done.add(j);
          stack.push(j);
        }
      }
    }
    if (q.strong >= Math.max(12, 0.25 * typical)) kept.push(q);
  }
  return kept.length >= 2 ? kept : null;
}

/**
 * Splits a clump of pieces: shrink it step by step until it falls apart into
 * separate cores, keep the step with the most cores, then grow each core back
 * over the clump. Returns null if it doesn't fall apart (it's one piece).
 */
function splitClump(part, w, typical) {
  const pad = 1;
  const bw = part.x1 - part.x0 + 1 + 2 * pad;
  const bh = part.y1 - part.y0 + 1 + 2 * pad;
  const local = new Uint8Array(bw * bh);
  for (const i of part.pixels) {
    const x = (i % w) - part.x0 + pad;
    const y = Math.floor(i / w) - part.y0 + pad;
    local[y * bw + x] = 1;
  }
  const minCore = Math.max(4, 0.03 * typical);
  let best = null;
  let shrunk = local;
  for (let step = 0; step < 10; step++) {
    shrunk = erode(shrunk, bw, bh, 1);
    const cores = components(shrunk, bw, bh).filter((c) => c.area >= minCore);
    if (!cores.length) break;
    if (!best || cores.length > best.length) best = cores;
  }
  if (!best || best.length < 2) return null;

  // Grow the cores back, all at the same pace, over the clump's pixels.
  const owner = new Int32Array(bw * bh);
  let frontier = [];
  best.forEach((c, k) => {
    for (const i of c.pixels) {
      owner[i] = k + 1;
      frontier.push(i);
    }
  });
  while (frontier.length) {
    const next = [];
    for (const i of frontier) {
      const x = i % bw;
      for (const j of [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw]) {
        if (j >= 0 && j < owner.length && local[j] && !owner[j]) {
          owner[j] = owner[i];
          next.push(j);
        }
      }
    }
    frontier = next;
  }
  const boxes = best.map(() => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, area: 0 }));
  for (let i = 0; i < owner.length; i++) {
    if (!owner[i]) continue;
    const b = boxes[owner[i] - 1];
    const x = (i % bw) - pad + part.x0;
    const y = Math.floor(i / bw) - pad + part.y0;
    b.area++;
    if (x < b.x0) b.x0 = x;
    if (y < b.y0) b.y0 = y;
    if (x + 1 > b.x1) b.x1 = x + 1;
    if (y + 1 > b.y1) b.y1 = y + 1;
  }
  return boxes.filter((b) => b.area >= 0.12 * typical);
}

/** How long and thin a region is (1 = round) and which way it points (radians, 0 to π). */
function shape(pixels, w) {
  let mx = 0;
  let my = 0;
  for (const i of pixels) {
    mx += i % w;
    my += Math.floor(i / w);
  }
  mx /= pixels.length;
  my /= pixels.length;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const i of pixels) {
    const dx = (i % w) - mx;
    const dy = Math.floor(i / w) - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const tr = xx + yy;
  const det = xx * yy - xy * xy;
  const root = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const big = tr / 2 + root;
  const small = Math.max(1e-6, tr / 2 - root);
  const angle = (0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI) % Math.PI;
  return { elongation: Math.sqrt(big / small), angle };
}

/**
 * The direction the grain of a wooden table runs in, from the many thin
 * streaks that differ from the background: most of them point the same way.
 * Null when there's no such direction (paper, a plain table).
 */
function grainDirection(fg, w, h) {
  const bins = new Float64Array(18); // 10° each
  let total = 0;
  for (const p of components(fg, w, h)) {
    if (p.area < 8 || p.area > 2000) continue;
    const { elongation, angle } = shape(p.pixels, w);
    if (elongation < 4) continue;
    bins[Math.floor((angle / Math.PI) * 18) % 18] += p.area;
    total += p.area;
  }
  if (total < 0.002 * w * h) return null;
  let best = 0;
  for (let b = 1; b < 18; b++) if (bins[b] + bins[(b + 17) % 18] + bins[(b + 1) % 18] > bins[best] + bins[(best + 17) % 18] + bins[(best + 1) % 18]) best = b;
  const share = (bins[best] + bins[(best + 17) % 18] + bins[(best + 1) % 18]) / total;
  return share >= 0.5 ? ((best + 0.5) / 18) * Math.PI : null;
}

/** The q-quantile of values, looking at every step-th one. */
function quantile(values, q, step) {
  const sample = new Float32Array(Math.ceil(values.length / step));
  for (let i = 0, j = 0; i < values.length; i += step, j++) sample[j] = values[i];
  sample.sort();
  return sample[Math.min(sample.length - 1, Math.floor(q * sample.length))] ?? 0;
}

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** CIE Lab colour of each pixel: L is brightness 0–100, A and B the colour. */
function toLab({ width: w, height: h, data }) {
  const n = w * h;
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let i = 0; i < n; i++) {
    const r = SRGB_TO_LINEAR[data[i * 4]];
    const g = SRGB_TO_LINEAR[data[i * 4 + 1]];
    const b = SRGB_TO_LINEAR[data[i * 4 + 2]];
    const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505);
    const fy = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const fz = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    L[i] = 116 * fy - 16;
    A[i] = 500 * (fx - fy);
    B[i] = 200 * (fy - fz);
  }
  return { L, A, B };
}

/**
 * The background colour around each pixel: the typical colour of each patch
 * of the photo (pieces are small, so a patch is mostly background), smoothed
 * across neighbouring patches and blended between them.
 */
function localBackground(L, A, B, w, h, skip, patches) {
  const cell = Math.max(8, Math.round(Math.max(w, h) / patches));
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const channels = [L, A, B].map((ch) => {
    const grid = new Float32Array(cols * rows).fill(NaN);
    const step = Math.max(1, Math.round(cell / 16));
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const values = [];
        let seen = 0;
        for (let y = gy * cell; y < Math.min(h, (gy + 1) * cell); y += step) {
          for (let x = gx * cell; x < Math.min(w, (gx + 1) * cell); x += step) {
            seen++;
            if (!skip?.[y * w + x]) values.push(ch[y * w + x]);
          }
        }
        // A patch that's mostly pieces says little about the background.
        if (values.length >= 0.25 * seen) grid[gy * cols + gx] = median(values);
      }
    }
    // Patches without a value take it from the patches around them.
    for (let round = 0; round < Math.max(cols, rows) && grid.some(Number.isNaN); round++) {
      const before = grid.slice();
      for (let g = 0; g < grid.length; g++) {
        if (!Number.isNaN(before[g])) continue;
        const around = neighbours(before, g, cols, rows).filter((v) => !Number.isNaN(v));
        if (around.length) grid[g] = median(around);
      }
    }
    if (grid.some(Number.isNaN)) grid.fill(median(Array.from(ch)));
    // A patch crowded with pieces gets the typical colour of the patches around it.
    const smooth = new Float32Array(grid.length);
    for (let g = 0; g < grid.length; g++) smooth[g] = median(neighbours(grid, g, cols, rows));
    // Blend between patch centres.
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(rows - 1, Math.max(0, (y + 0.5) / cell - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(rows - 1, y0 + 1);
      const ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(cols - 1, Math.max(0, (x + 0.5) / cell - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(cols - 1, x0 + 1);
        const tx = fx - x0;
        const top = smooth[y0 * cols + x0] * (1 - tx) + smooth[y0 * cols + x1] * tx;
        const bottom = smooth[y1 * cols + x0] * (1 - tx) + smooth[y1 * cols + x1] * tx;
        out[y * w + x] = top * (1 - ty) + bottom * ty;
      }
    }
    return out;
  });
  return { L: channels[0], A: channels[1], B: channels[2] };
}

/** The values of a grid cell and the cells around it. */
function neighbours(grid, g, cols, rows) {
  const gx = g % cols;
  const gy = (g - gx) / cols;
  const out = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = gx + dx;
      const y = gy + dy;
      if (x >= 0 && y >= 0 && x < cols && y < rows) out.push(grid[y * cols + x]);
    }
  }
  return out;
}

function median(values) {
  if (!values.length) return 0;
  const s = Float32Array.from(values).sort();
  return s[s.length >> 1];
}

/** Binary dilation with a square of radius r (separable running maximum). */
function dilate(mask, w, h, r) {
  return morph(mask, w, h, r, true);
}

/** Binary erosion with a square of radius r. */
function erode(mask, w, h, r) {
  return morph(mask, w, h, r, false);
}

function morph(mask, w, h, r, grow) {
  const pass = (src, len, count, stride, step) => {
    const out = new Uint8Array(src.length);
    // Outside the image counts as background when growing, as foreground when shrinking.
    const outside = grow ? 0 : 1;
    for (let line = 0; line < count; line++) {
      const base = line * stride;
      let ones = 0;
      for (let k = -r; k <= r; k++) ones += k < 0 || k >= len ? outside : src[base + k * step];
      for (let k = 0; k < len; k++) {
        out[base + k * step] = grow ? (ones > 0 ? 1 : 0) : ones === 2 * r + 1 ? 1 : 0;
        const leaving = k - r;
        const entering = k + r + 1;
        ones -= leaving < 0 ? outside : src[base + leaving * step];
        ones += entering >= len ? outside : src[base + entering * step];
      }
    }
    return out;
  };
  const rows = pass(mask, w, h, w, 1);
  return pass(rows, h, w, 1, w);
}

/** Fills enclosed background areas (the inside of a piece seen as an outline). */
function fillHoles(mask, w, h) {
  const outside = new Uint8Array(w * h);
  const stack = [];
  const push = (i) => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < (h - 1) * w) push(i + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

/** Connected regions of the mask, with their bounding boxes and sizes. */
function components(mask, w, h) {
  const label = new Int32Array(w * h);
  const parts = [];
  const stack = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    const p = { area: 0, x0: w, y0: h, x1: 0, y1: 0, border: false, pixels: [] };
    label[start] = parts.length + 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      p.area++;
      p.pixels.push(i);
      if (x < p.x0) p.x0 = x;
      if (x > p.x1) p.x1 = x;
      if (y < p.y0) p.y0 = y;
      if (y > p.y1) p.y1 = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) p.border = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && mask[j] && !label[j]) {
          label[j] = parts.length + 1;
          stack.push(j);
        }
      }
    }
    parts.push(p);
  }
  return parts;
}

const boxArea = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

/**
 * Joins boxes that mostly lie inside one another (two parts of one piece).
 * Boxes split from the same clump (same group) are only joined when one lies
 * almost entirely inside the other: a small piece can lie in the curve of a big one.
 */
export function mergeOverlapping(boxes) {
  const list = boxes.map((b) => ({ ...b }));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const overlap = boxArea({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
        const siblings = a.group !== undefined && a.group === b.group;
        if (overlap >= (siblings ? 0.85 : 0.5) * Math.min(boxArea(a), boxArea(b))) {
          list[i] = { ...a, x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
          list.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return list;
}

/** Sorts boxes in rows from top to bottom, each row from left to right. */
function readingOrder(boxes) {
  const rest = [...boxes].sort((a, b) => a.y0 - b.y0);
  const rows = [];
  while (rest.length) {
    const first = rest.shift();
    const row = [first];
    // A box is in the same row when its middle is level with the first box.
    for (let k = 0; k < rest.length; ) {
      const mid = (rest[k].y0 + rest[k].y1) / 2;
      if (mid >= first.y0 && mid <= first.y1) row.push(...rest.splice(k, 1));
      else k++;
    }
    rows.push(row.sort((a, b) => a.x0 - b.x0));
  }
  return rows.flat();
}

/**
 * The part of the full photo to send for one piece: the box with a margin
 * around it, made square where the photo allows, in pixels.
 */
export function cropRect(box, width, height) {
  const bw = box.width * width;
  const bh = box.height * height;
  // Some room around the piece, but not so much that its neighbours come in.
  const side = Math.max(bw, bh) * 1.3 + 0.01 * Math.max(width, height);
  const cw = Math.min(width, Math.max(side, 32));
  const ch = Math.min(height, Math.max(side, 32));
  const cx = (box.left + box.width / 2) * width;
  const cy = (box.top + box.height / 2) * height;
  const x = Math.round(Math.min(width - cw, Math.max(0, cx - cw / 2)));
  const y = Math.round(Math.min(height - ch, Math.max(0, cy - ch / 2)));
  return { x, y, width: Math.round(cw), height: Math.round(ch) };
}
