// A tiny stand-in for the Rebrickable API, shaped like the real v3 responses.
import express from 'express';

export const FAKE_SET = {
  set_num: '42652-1',
  name: "Hedgehog's Picnic Date",
  year: 2025,
  theme_id: 494,
  num_parts: 5,
  set_img_url: 'https://cdn.rebrickable.com/media/sets/42652-1.jpg',
  set_url: 'https://rebrickable.com/sets/42652-1/',
};

const part = (part_num, name, colorId, colorName, rgb) => ({
  part_num,
  name,
  part_img_url: `https://cdn.rebrickable.com/media/parts/elements/${part_num}-${colorId}.jpg`,
  _color: { id: colorId, name: colorName, rgb },
});

const ROWS = [
  [part('3001', 'Brick 2 x 4', 15, 'White', 'FFFFFF'), '300101', 1, false],
  [part('3023', 'Plate 1 x 2', 4, 'Red', 'C91A09'), '302321', 1, false],
  [part('98138', 'Tile Round 1 x 1', 29, 'Bright Pink', 'E4ADC8'), '6312452', 2, false],
  [part('98138', 'Tile Round 1 x 1', 29, 'Bright Pink', 'E4ADC8'), '6312452', 1, true],
  [part('973c01', 'Torso', 0, 'Black', '05131D'), null, 1, false],
];

export function startFakeRebrickable() {
  const app = express();
  const calls = [];
  app.use((req, res, next) => {
    calls.push(req.path);
    if (req.get('authorization') !== 'key testkey1234567890') return res.status(401).json({ detail: 'Invalid key' });
    next();
  });
  app.get('/api/v3/lego/colors/', (req, res) =>
    res.json({
      count: 4,
      next: null,
      results: [
        { id: 0, name: 'Black', rgb: '05131D', is_trans: false, external_ids: { BrickLink: { ext_ids: [11] } } },
        { id: 1, name: 'Blue', rgb: '0055BF', is_trans: false, external_ids: { BrickLink: { ext_ids: [7] } } },
        { id: 4, name: 'Red', rgb: 'C91A09', is_trans: false, external_ids: { BrickLink: { ext_ids: [5] } } },
        { id: 29, name: 'Bright Pink', rgb: 'E4ADC8', is_trans: false, external_ids: { BrickLink: { ext_ids: [104] } } },
      ],
    }),
  );
  app.get('/api/v3/lego/sets/:num/', (req, res) =>
    req.params.num === '42652-1' ? res.json(FAKE_SET) : res.status(404).json({ detail: 'Not found.' }),
  );
  app.get('/api/v3/lego/themes/:id/', (req, res) => res.json({ id: 494, parent_id: null, name: 'Friends' }));
  app.get('/api/v3/lego/sets/:num/parts/', (req, res) => {
    // Two pages, like Rebrickable does for big inventories.
    const base = `http://127.0.0.1:${server.address().port}/api/v3/lego/sets/${req.params.num}/parts/`;
    const page = Number(req.query.page || 1);
    const slice = page === 1 ? ROWS.slice(0, 3) : ROWS.slice(3);
    res.json({
      count: ROWS.length,
      next: page === 1 ? `${base}?page=2&page_size=3` : null,
      results: slice.map(([p, element_id, quantity, is_spare], i) => ({
        id: i,
        part: { part_num: p.part_num, name: p.name, part_img_url: p.part_img_url },
        color: p._color,
        set_num: req.params.num,
        quantity,
        is_spare,
        element_id,
      })),
    });
  });
  app.get('/api/v3/lego/elements/:id/', (req, res) => {
    if (req.params.id === '4211393') {
      return res.json({
        element_id: '4211393',
        part: { part_num: '3023', name: 'Plate 1 x 2', part_img_url: null },
        color: { id: 4, name: 'Red', rgb: 'C91A09' },
        element_img_url: 'https://cdn.rebrickable.com/media/parts/elements/4211393.jpg',
      });
    }
    res.status(404).json({ detail: 'Not found.' });
  });
  // Parts list, filtered by BrickLink number ("3001old" is BrickLink's name for our 3001).
  // Other moulds of the same piece: design 4367 replaced 32606 (the flower with 7 thick petals).
  const MOULDS = { 32606: ['4367'], 4367: ['32606'] };
  app.get('/api/v3/lego/parts/', (req, res, next) => {
    if (!req.query.part_nums) return next();
    const asked = String(req.query.part_nums).split(',');
    const results = asked
      .filter((p) => req.query.inc_part_details === '1' && (MOULDS[p] || p === '3001'))
      .map((p) => ({ part_num: p, name: p, molds: MOULDS[p] ?? [], alternates: [], prints: [] }));
    res.json({ count: results.length, next: null, results });
  });
  app.get('/api/v3/lego/parts/', (req, res) =>
    res.json(
      req.query.bricklink_id === '3001old'
        ? { count: 1, next: null, results: [{ part_num: '3001', name: 'Brick 2 x 4', part_img_url: 'https://cdn.rebrickable.com/media/parts/3001.jpg' }] }
        : { count: 0, next: null, results: [] },
    ),
  );
  app.get('/api/v3/lego/parts/:num/', (req, res) =>
    req.params.num === '3001'
      ? res.json({ part_num: '3001', name: 'Brick 2 x 4', part_img_url: 'https://cdn.rebrickable.com/media/parts/3001.jpg' })
      : res.status(404).json({ detail: 'Not found.' }),
  );
  app.get('/api/v3/lego/parts/:num/colors/', (req, res) =>
    res.json({
      count: 2,
      next: null,
      results: [
        { color_id: 4, color_name: 'Red', num_sets: 900, part_img_url: 'https://cdn.rebrickable.com/a.jpg', elements: ['300121'] },
        { color_id: 1, color_name: 'Blue', num_sets: 500, part_img_url: 'https://cdn.rebrickable.com/b.jpg', elements: ['300123'] },
      ],
    }),
  );
  const server = app.listen(0, '127.0.0.1');
  return new Promise((resolve) =>
    server.on('listening', () =>
      resolve({ baseUrl: `http://127.0.0.1:${server.address().port}/api/v3`, calls, close: () => server.close() }),
    ),
  );
}
