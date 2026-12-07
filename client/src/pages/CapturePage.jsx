import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../api.js';
import { guessLabel, shrinkPhoto } from '../photo.js';

const HANDLED = {
  orphan: 'Added to orphan pieces ✓',
  set: 'Put back into its set ✓',
  skipped: 'Skipped',
  split: 'Split into separate pieces ✓',
};

/** The page the iPhone opens from the QR code: take photos, they appear on the Mac. */
export default function CapturePage() {
  const { sessionId } = useParams();
  const [photos, setPhotos] = useState([]);
  const [sending, setSending] = useState(0);
  const [error, setError] = useState(null);
  const [expired, setExpired] = useState(false);
  const camera = useRef(null);
  const library = useRef(null);

  const poll = useCallback(
    () =>
      api.capturePhotos(sessionId).then(
        (s) => setPhotos(s.photos),
        (err) => err.status === 404 && setExpired(true),
      ),
    [sessionId],
  );

  useEffect(() => {
    poll();
    const t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, [poll]);

  async function send(files) {
    setError(null);
    for (const file of files) {
      setSending((n) => n + 1);
      try {
        await api.uploadPhoto(sessionId, await shrinkPhoto(file));
        poll();
      } catch (err) {
        if (err.status === 404) setExpired(true);
        else setError(err.message);
      } finally {
        setSending((n) => n - 1);
      }
    }
  }

  const onPick = (e) => {
    send([...e.target.files]);
    e.target.value = '';
  };

  if (expired) {
    return (
      <div className="phone">
        <h1>Brick Shelf camera</h1>
        <div className="note note-warn">
          This link has expired. On your Mac, open <strong>Identify from photo</strong> again and scan the new code.
        </div>
      </div>
    );
  }

  return (
    <div className="phone">
      <h1>Brick Shelf camera</h1>
      <p className="muted">Photos you take here appear on your Mac, where you choose what to do with each piece.</p>

      <button className="btn btn-primary phone-shoot" onClick={() => camera.current.click()} disabled={sending > 0}>
        {sending > 0 ? 'Sending…' : '📷 Take a photo'}
      </button>
      <button className="btn phone-library" onClick={() => library.current.click()} disabled={sending > 0}>
        Choose from photo library
      </button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={onPick} />
      <input ref={library} type="file" accept="image/*" multiple hidden onChange={onPick} />

      {error && <div className="note note-error">{error}</div>}

      <ul className="phone-tips small muted">
        <li>One piece close up works best. Several pieces at once are fine too: spread them out so they don’t touch.</li>
        <li>Plain, contrasting background (white paper for dark pieces).</li>
        <li>Good light, no hard shadows. Show the studs side if you can.</li>
      </ul>

      {photos.length > 0 && (
        <ul className="phone-photos">
          {photos.map((p) => (
            <li key={p.id}>
              <img src={p.image} alt="" />
              <div>
                <div>
                  {p.piece && <div className="tiny">Piece {p.piece} of {p.pieces}</div>}
                  {p.status === 'queued' && 'Waiting…'}
                  {p.status === 'identifying' && 'Identifying…'}
                  {p.status === 'failed' && <span className="missing-label">Couldn’t identify — see your Mac</span>}
                  {p.status === 'identified' && p.handled !== 'split' && guessLabel(p.result)}
                </div>
                {p.handled && <div className="small good">{HANDLED[p.handled]}</div>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
