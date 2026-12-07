import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cropRect, mergeOverlapping, segment } from '../client/src/segment.js';

/** A photo-like test picture: off-white paper, uneven light, a little noise. */
function paper(w, h, { base = [232, 228, 220], seed = 1 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = seed;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) - 0.5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Brighter in the middle, darker in the corners and towards the bottom.
      const dx = x / w - 0.5;
      const dy = y / h - 0.4;
      const light = 1 - 0.35 * (dx * dx + dy * dy) - 0.06 * (y / h);
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = base[c] * light + rand() * 8;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

function rect(img, x0, y0, x1, y1, rgb) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      rgb.forEach((v, c) => (img.data[i + c] = v));
    }
  }
}

function disc(img, cx, cy, r, rgb) {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const i = (y * img.width + x) * 4;
      rgb.forEach((v, c) => (img.data[i + c] = v));
    }
  }
}

/** A soft shadow: the paper gets up to 15% darker next to a piece. */
function shadow(img, x0, y0, x1, y1) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      const fade = 1 - 0.15 * Math.min(1, (x - x0) / 6, (x1 - x) / 6, (y - y0) / 6, (y1 - y) / 6);
      for (let c = 0; c < 3; c++) img.data[i + c] *= fade;
    }
  }
}

/** The box covers the piece, with at most `slack` pixels to spare on each side. */
const covers = (box, img, x0, y0, x1, y1, slack) => {
  const px = { x0: box.left * img.width, y0: box.top * img.height, x1: (box.left + box.width) * img.width, y1: (box.top + box.height) * img.height };
  return (
    px.x0 <= x0 + 2 && px.y0 <= y0 + 2 && px.x1 >= x1 - 2 && px.y1 >= y1 - 2 &&
    x0 - px.x0 <= slack && y0 - px.y0 <= slack && px.x1 - x1 <= slack && px.y1 - y1 <= slack
  );
};

const near = (box, img, x0, y0, x1, y1, slack = 8) => {
  const px = { x0: box.left * img.width, y0: box.top * img.height, x1: (box.left + box.width) * img.width, y1: (box.top + box.height) * img.height };
  return (
    Math.abs(px.x0 - x0) <= slack && Math.abs(px.y0 - y0) <= slack && Math.abs(px.x1 - x1) <= slack && Math.abs(px.y1 - y1) <= slack
  );
};

test('finds each piece on the paper, in reading order', () => {
  const img = paper(512, 384);
  shadow(img, 64, 64, 150, 110);
  rect(img, 60, 60, 140, 100, [200, 30, 30]); // red brick
  rect(img, 220, 70, 260, 110, [160, 165, 170]); // light bluish grey: hardly darker than paper
  disc(img, 400, 90, 22, [30, 30, 32]); // black round piece
  rect(img, 80, 250, 200, 270, [20, 90, 200]); // blue plate
  rect(img, 330, 240, 350, 260, [250, 200, 30]); // small yellow tile

  const boxes = segment(img);
  assert.equal(boxes.length, 5, JSON.stringify(boxes));
  assert.ok(near(boxes[0], img, 60, 60, 140, 100, 14), 'red brick (its shadow may be included)');
  assert.ok(near(boxes[1], img, 220, 70, 260, 110), 'grey brick');
  assert.ok(near(boxes[2], img, 378, 68, 423, 113), 'black disc');
  assert.ok(near(boxes[3], img, 80, 250, 200, 270), 'blue plate');
  assert.ok(near(boxes[4], img, 330, 240, 350, 260), 'yellow tile');
});

// A big piece close up gets a looser box (its own colour colours the
// background estimate nearby); that's fine: a photo of one piece is sent whole.
test('one piece is one box, and an empty photo has none', () => {
  const one = paper(400, 300, { seed: 7 });
  rect(one, 120, 80, 280, 220, [240, 120, 180]);
  const boxes = segment(one);
  assert.equal(boxes.length, 1);
  assert.ok(covers(boxes[0], one, 120, 80, 280, 220, 30), JSON.stringify(boxes));

  assert.deepEqual(segment(paper(400, 300, { seed: 3 })), []);
});

test('specks of dust are ignored, and a big piece touching the edge is kept', () => {
  const img = paper(400, 300, { seed: 5 });
  rect(img, 0, 100, 160, 200, [40, 120, 60]); // green piece cut off by the edge
  rect(img, 300, 40, 302, 42, [20, 20, 20]); // dust
  rect(img, 250, 230, 253, 232, [20, 20, 20]); // dust
  const boxes = segment(img);
  assert.equal(boxes.length, 1, JSON.stringify(boxes));
  assert.ok(covers(boxes[0], img, 0, 100, 160, 200, 30), JSON.stringify(boxes));
});

test('a piece with a highlight that looks like the paper stays one piece', () => {
  const img = paper(400, 300, { seed: 9 });
  rect(img, 100, 100, 220, 180, [200, 30, 30]);
  rect(img, 150, 120, 165, 160, [232, 228, 220]); // glare across the middle
  assert.equal(segment(img).length, 1);
});

test('works on a dark background too', () => {
  const img = paper(400, 300, { base: [35, 35, 40], seed: 11 });
  rect(img, 50, 50, 120, 110, [220, 220, 215]); // white piece
  rect(img, 220, 150, 300, 200, [230, 200, 40]); // yellow piece
  assert.equal(segment(img).length, 2);
});

test('sensitivity decides whether faint pieces count', () => {
  const img = paper(400, 300, { seed: 13 });
  rect(img, 60, 60, 160, 140, [200, 30, 30]);
  rect(img, 240, 150, 330, 230, [185, 180, 172]); // very light grey, only a little darker than the paper
  assert.equal(segment(img, { sensitivity: 0 }).length, 1);
  assert.equal(segment(img, { sensitivity: 1 }).length, 2);
});

/** A wooden table: brown with dark grain lines, a patch of light, a book at the top edge. */
function woodTable(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = 3;
  const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) - 0.5;
  const lines = Array.from({ length: 40 }, () => [Math.abs(rand()) * 2 * h, rand() * 0.15, 0.5 + Math.abs(rand()) * 2]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let shade = 1 + 0.08 * Math.sin(y / 9 + Math.sin(x / 60) * 2);
      for (const [y0, slope, width] of lines) {
        if (Math.abs(y - (y0 + slope * x)) < width) shade *= 0.72;
      }
      // a band of window light across the table, with soft edges
      const across = Math.abs(x - y * 0.8 - 40);
      shade *= 1 + 0.35 * Math.min(1, Math.max(0, (90 - across) / 40));
      const i = (y * w + x) * 4;
      [120, 78, 45].forEach((v, c) => (data[i + c] = v * shade + rand() * 10));
      data[i + 3] = 255;
    }
  }
  const img = { width: w, height: h, data };
  rect(img, 120, 0, 400, 40, [225, 228, 232]); // book
  return img;
}

test('finds small pieces on a wooden table with grain, light and a book', () => {
  const img = woodTable(512, 384);
  const pieces = [
    [60, 90, 82, 108, [200, 30, 30]],
    [130, 95, 146, 111, [250, 200, 30]],
    [200, 80, 230, 96, [20, 90, 200]],
    [290, 100, 304, 114, [20, 20, 22]], // black
    [360, 85, 384, 101, [240, 240, 236]], // white
    [430, 95, 446, 111, [240, 120, 180]],
    [70, 200, 92, 214, [40, 140, 60]],
    [150, 190, 166, 222, [25, 25, 28]], // black
    [230, 205, 262, 219, [160, 165, 170]], // light grey
    [320, 195, 336, 211, [255, 140, 20]],
    [400, 200, 430, 230, [20, 160, 200]],
    [200, 300, 216, 316, [130, 60, 180]],
  ];
  for (const [x0, y0, x1, y1, rgb] of pieces) rect(img, x0, y0, x1, y1, rgb);
  const boxes = segment(img);
  const found = pieces.filter(([x0, y0, x1, y1]) => boxes.some((b) => near(b, img, x0, y0, x1, y1, 6)));
  const stray = boxes.filter((b) => !pieces.some(([x0, y0, x1, y1]) => near(b, img, x0, y0, x1, y1, 6)));
  assert.ok(found.length >= 11, `found ${found.length} of 12: ${JSON.stringify(boxes)}`);
  // This drawn grain (hard-edged dark lines) is harsher than real wood: on a
  // real photo of about 85 pieces on a wooden table, 3 boxes weren't pieces.
  assert.ok(stray.length <= 6, `${stray.length} boxes that aren't pieces: ${JSON.stringify(stray)}`);
});

test('boxes inside one another are merged; crops get a margin and stay in the photo', () => {
  assert.deepEqual(mergeOverlapping([
    { x0: 0, y0: 0, x1: 10, y1: 10 },
    { x0: 2, y0: 2, x1: 8, y1: 12 },
    { x0: 20, y0: 0, x1: 30, y1: 10 },
  ]), [
    { x0: 0, y0: 0, x1: 10, y1: 12 },
    { x0: 20, y0: 0, x1: 30, y1: 10 },
  ]);

  const c = cropRect({ left: 0.4, top: 0.4, width: 0.1, height: 0.05 }, 1000, 800);
  assert.ok(c.width >= 130 && c.width === c.height, JSON.stringify(c));
  assert.ok(c.x < 400 && c.x + c.width > 500 && c.y < 320 && c.y + c.height > 360);

  const corner = cropRect({ left: 0, top: 0.9, width: 0.2, height: 0.1 }, 1000, 800);
  assert.equal(corner.x, 0);
  assert.equal(corner.y + corner.height, 800);
});
