import express, { Router } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import QRCode from 'qrcode';
import { HttpError } from '../http.js';

/** Addresses of this computer on the home network, best guess first. */
export function lanAddresses() {
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && (a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a.address)
    .sort((a, b) => rank(a) - rank(b));
}

export function captureRouter({ store, catalog, listen, clientReady }) {
  const r = Router();

  const mustGet = (id) => {
    const s = store.get(id);
    if (!s) throw new HttpError(404, 'This photo session has ended. Open “Identify from photo” again for a new one.');
    return s;
  };

  r.post('/capture/sessions', async (req, res) => {
    // Reopening the dialog keeps the same session, so the phone page stays valid.
    const wanted = typeof req.body?.id === 'string' ? req.body.id : null;
    const id = wanted && store.get(wanted) ? wanted : store.create();
    // The phone can only reach us if the server listens on the home network.
    const addrs = lanAddresses();
    const wildcard = ['0.0.0.0', '::', ''].includes(listen.host);
    const lanOpen = wildcard || addrs.includes(listen.host);
    const ip = wildcard ? addrs[0] : lanOpen ? listen.host : null;
    const phoneUrl = ip ? `http://${ip}:${listen.port}/capture/${id}` : null;
    res.status(201).json({
      id,
      phoneUrl,
      qr: phoneUrl ? await QRCode.toDataURL(phoneUrl, { margin: 1, width: 280 }) : null,
      phoneReady: Boolean(phoneUrl) && clientReady(),
      reason: !lanOpen ? 'host' : !ip ? 'network' : !clientReady() ? 'build' : null,
    });
  });

  r.get('/capture/sessions/:id', (req, res) => res.json(mustGet(req.params.id)));

  r.post(
    '/capture/sessions/:id/photos',
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '15mb' }),
    (req, res) => {
      mustGet(req.params.id);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(415, 'Send the photo as a JPEG, PNG or WebP image');
      const type = req.get('content-type').split(';')[0].trim().toLowerCase();
      res.status(201).json(store.addPhoto(req.params.id, req.body, type));
    },
  );

  r.get('/capture/sessions/:id/photos/:photoId/image', (req, res) => {
    const file = store.photoFile(req.params.id, req.params.photoId);
    if (!file || !fs.existsSync(file)) return res.status(404).end();
    res.sendFile(file);
  });

  r.patch('/capture/sessions/:id/photos/:photoId', (req, res) => {
    mustGet(req.params.id);
    const handled = req.body?.handled;
    if (handled !== undefined && ![null, 'orphan', 'set', 'skipped'].includes(handled)) {
      throw new HttpError(400, 'handled must be orphan, set, skipped or null');
    }
    const photo = store.update(req.params.id, req.params.photoId, { handled, retry: Boolean(req.body?.retry) });
    if (!photo) throw new HttpError(404, 'Photo not found');
    res.json(photo);
  });

  // Brickognize colour guesses use BrickLink colour ids; translate them to Rebrickable's.
  r.get('/catalog/colors', async (req, res) => {
    res.json(catalog.hasKey() ? await catalog.getColors() : []);
  });

  return r;
}
