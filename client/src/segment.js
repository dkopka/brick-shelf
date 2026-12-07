// Finds the separate pieces lying on a plain background in a photo, so that a
// photo of many pieces can be cut into one picture per piece and each piece
// identified on its own. Runs in the browser on a small copy of the photo; the
// functions here only take pixels, so they can be tested without a browser.

/** Long side, in pixels, of the copy of the photo that is searched. */
export const SEGMENT_SIDE = 512;

/**
 * @param {{width:number, height:number, data:Uint8ClampedArray}} image RGBA pixels
 * @param {{sensitivity?: number}} options 0 finds only clear pieces, 1 finds faint ones too
 * @returns {{left:number, top:number, width:number, height:number}[]} one box per piece,
 *   as fractions of the image size, in reading order (rows, left to right)
 */
export function segment(image, { sensitivity = 0.5 } = {}) {
  const { width: w, height: h } = image;
  if (w < 8 || h < 8) return [];
  const n = w * h;
  const [R, G, B] = blur(image);
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i];

  const bg = background(R, G, B, L, w, h);
  const fg = foreground(R, G, B, L, w, h, bg, sensitivity);

  // Join the parts of one piece (a highlight can look like the background),
  // fill the inside of pieces seen only by their outline, then drop specks.
  const r = Math.max(2, Math.round(0.008 * Math.max(w, h)));
  let mask = erode(dilate(fg, w, h, r), w, h, r);
  mask = fillHoles(mask, w, h);
  mask = dilate(erode(mask, w, h, 1), w, h, 1);

  let parts = components(mask, w, h);
  const largest = Math.max(0, ...parts.map((p) => p.area));
  const minArea = Math.max(0.0003 * n, 0.015 * largest, 12);
  parts = parts.filter((p) => {
    if (p.area < minArea) return false;
    // A huge region at the edge is the table or the edge of the paper, not a piece.
    if (p.border && (p.x1 - p.x0 + 1) * (p.y1 - p.y0 + 1) > 0.5 * n) return false;
    return true;
  });

  const boxes = mergeOverlapping(parts.map((p) => ({ x0: p.x0, y0: p.y0, x1: p.x1 + 1, y1: p.y1 + 1 })));
  return readingOrder(boxes).map((b) => ({
    left: b.x0 / w,
    top: b.y0 / h,
    width: (b.x1 - b.x0) / w,
    height: (b.y1 - b.y0) / h,
  }));
}

/** 3×3 box blur of each colour channel, to calm down noise and paper texture. */
function blur({ width: w, height: h, data }) {
  return [0, 1, 2].map((c) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += data[(yy * w + xx) * 4 + c];
            count++;
          }
        }
        out[y * w + x] = sum / count;
      }
    }
    return out;
  });
}

const median = (values) => {
  if (!values.length) return 0;
  const s = Float64Array.from(values).sort();
  return s[s.length >> 1];
};

/**
 * What the background looks like: its colour, from the border of the photo
 * (pieces are usually in the middle), and its brightness everywhere, as a
 * smooth surface fitted to the border so uneven light and dark corners count
 * as background.
 */
function background(R, G, B, L, w, h) {
  const band = Math.max(2, Math.round(0.04 * Math.min(w, h)));
  const samples = [];
  const step = Math.max(1, Math.round(Math.max(w, h) / 256));
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (x >= band && x < w - band && y >= band && y < h - band) continue;
      samples.push(y * w + x);
    }
  }
  const r = median(samples.map((i) => R[i]));
  const g = median(samples.map((i) => G[i]));
  const b = median(samples.map((i) => B[i]));
  const sum = r + g + b || 1;
  const chroma = [r / sum, g / sum];
  const lum = median(samples.map((i) => L[i])) || 1;

  // Fit brightness only to border pixels that look like the background
  // (a piece may touch the edge), then once more without the outliers.
  const looksLikeBg = (i) => {
    const s = R[i] + G[i] + B[i] || 1;
    return Math.hypot(R[i] / s - chroma[0], G[i] / s - chroma[1]) < 0.05 && Math.abs(L[i] / lum - 1) < 0.3;
  };
  const pos = (i) => [((i % w) / w) * 2 - 1, (Math.floor(i / w) / h) * 2 - 1];
  let use = samples.filter(looksLikeBg);
  let coef = null;
  for (let pass = 0; pass < 2 && use.length >= 30; pass++) {
    coef = fitQuadratic(use.map(pos), use.map((i) => L[i]));
    if (!coef) break;
    const res = use.map((i) => Math.abs(L[i] - evalQuadratic(coef, ...pos(i))));
    const limit = Math.max(3 * median(res), 0.03 * lum);
    use = use.filter((_, k) => res[k] <= limit);
  }
  const surface = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = coef ? evalQuadratic(coef, (x / w) * 2 - 1, (y / h) * 2 - 1) : lum;
      surface[y * w + x] = Math.max(8, v);
    }
  }
  return { chroma, surface };
}

/** Least-squares fit of a + bx + cy + dx² + ey² + fxy. */
function fitQuadratic(points, values) {
  const terms = ([x, y]) => [1, x, y, x * x, y * y, x * y];
  const m = 6;
  const A = Array.from({ length: m }, () => new Float64Array(m + 1));
  points.forEach((p, k) => {
    const t = terms(p);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) A[i][j] += t[i] * t[j];
      A[i][m] += t[i] * values[k];
    }
  });
  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < m; col++) {
    let pivot = col;
    for (let row = col + 1; row < m; row++) if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    if (Math.abs(A[pivot][col]) < 1e-9) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    for (let row = 0; row < m; row++) {
      if (row === col) continue;
      const f = A[row][col] / A[col][col];
      for (let k = col; k <= m; k++) A[row][k] -= f * A[col][k];
    }
  }
  return A.map((row, i) => row[m] / row[i]);
}

const evalQuadratic = (c, x, y) => c[0] + c[1] * x + c[2] * y + c[3] * x * x + c[4] * y * y + c[5] * x * y;

/**
 * Pixels that differ from the background: another colour, clearly darker or
 * lighter (soft shadows are only a little darker), or a sharp edge (how white
 * pieces on white paper show up).
 */
function foreground(R, G, B, L, w, h, bg, sensitivity) {
  const s = Math.min(1, Math.max(0, sensitivity));
  const scale = 2 ** ((0.5 - s) * 2); // 2× stricter at 0, 2× looser at 1
  const tChroma = 0.045 * scale;
  const tDark = 0.22 * scale;
  const tLight = 0.18 * scale;
  const tEdge = 0.16 * scale;
  const fg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const sum = R[i] + G[i] + B[i];
      // Colour is meaningless in near-black pixels, so it counts less there.
      const weight = Math.min(1, sum / 180);
      const chroma = sum > 0 ? Math.hypot(R[i] / sum - bg.chroma[0], G[i] / sum - bg.chroma[1]) * weight : 0;
      const ratio = L[i] / bg.surface[i];
      let edge = 0;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const gx = L[i + 1] - L[i - 1];
        const gy = L[i + w] - L[i - w];
        edge = Math.hypot(gx, gy) / 2 / bg.surface[i];
      }
      if (chroma > tChroma || 1 - ratio > tDark || ratio - 1 > tLight || edge > tEdge) fg[i] = 1;
    }
  }
  return fg;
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
    for (let line = 0; line < count; line++) {
      const base = line * stride;
      let ones = 0;
      // Outside the image counts as background when growing, as foreground when shrinking.
      const outside = grow ? 0 : 1;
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
    const p = { area: 0, x0: w, y0: h, x1: 0, y1: 0, border: false };
    label[start] = parts.length + 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      p.area++;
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

/** Joins boxes that mostly lie inside one another (two parts of one piece). */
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
        if (overlap >= 0.5 * Math.min(boxArea(a), boxArea(b))) {
          list[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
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
  const side = Math.max(bw, bh) * 1.45 + 0.01 * Math.max(width, height);
  const cw = Math.min(width, Math.max(side, 32));
  const ch = Math.min(height, Math.max(side, 32));
  const cx = (box.left + box.width / 2) * width;
  const cy = (box.top + box.height / 2) * height;
  const x = Math.round(Math.min(width - cw, Math.max(0, cx - cw / 2)));
  const y = Math.round(Math.min(height - ch, Math.max(0, cy - ch / 2)));
  return { x, y, width: Math.round(cw), height: Math.round(ch) };
}
