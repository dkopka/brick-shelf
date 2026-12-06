// Stand-in for the Brickognize API, shaped like its real /predict/parts/ answer.
import express from 'express';

export function startFakeBrickognize() {
  const app = express();
  const calls = [];
  app.post('/predict/parts/', express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
    const multipart = /^multipart\/form-data; boundary=/.test(req.get('content-type') || '');
    const hasImage = req.body.includes('name="query_image"');
    calls.push({ query: req.query, multipart, hasImage });
    if (!multipart || !hasImage) return res.status(422).json({ detail: 'query_image missing' });
    if (req.body.includes('FAIL')) return res.status(500).json({ detail: 'boom' });
    res.json({
      listing_id: 'abc123',
      bounding_box: { left: 100, upper: 50, right: 300, lower: 250, image_width: 400, image_height: 300, score: 0.98 },
      items: [
        { id: '98138', name: 'Tile Round 1 x 1', img_url: 'https://storage.googleapis.com/brickognize-static/parts/98138.webp', external_sites: [], category: 'Tile, Round', type: 'part', score: 0.91 },
        { id: '3001old', name: 'Brick 2 x 4', img_url: null, external_sites: [], category: 'Brick', type: 'part', score: 0.05 },
      ],
      colors: [{ id: '104', name: 'Bright Pink', score: 0.83 }],
    });
  });
  const server = app.listen(0, '127.0.0.1');
  return new Promise((resolve) =>
    server.on('listening', () => resolve({ baseUrl: `http://127.0.0.1:${server.address().port}`, calls, close: () => server.close() })),
  );
}
