// Planning maths for the counting board: which week each set is planned for,
// how fast counting is going, and when everything will be counted.

const DAY = 24 * 60 * 60 * 1000;

/** SQLite's datetime('now') is UTC without a zone: "2026-12-06 17:29:01". */
export function parseDbDate(s) {
  return s ? new Date(`${s.replace(' ', 'T')}Z`) : null;
}

export function formatDate(value, { withYear } = {}) {
  const d = value instanceof Date ? value : parseDbDate(value);
  if (!d) return '';
  const year = withYear ?? d.getFullYear() !== new Date().getFullYear();
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
}

/** Monday 00:00 (local time) of the week containing `d`. */
export function startOfWeek(d) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return s;
}

export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const piecesOf = (s) => s.num_parts ?? s.inventory_count ?? 0;
const unitsOf = (s, unit) => (unit === 'pieces' ? piecesOf(s) : 1);
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

export function weekLabel(index, thisWeek) {
  if (index === 0) return 'This week';
  if (index === 1) return 'Next week';
  return `Week of ${formatDate(addDays(thisWeek, index * 7))}`;
}

export function formatAmount(n, unit) {
  const r = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${r.toLocaleString()} ${unit === 'pieces' ? 'pieces' : r === 1 ? 'set' : 'sets'}`;
}

export function buildPlan(sets, plan, now = new Date()) {
  const unit = plan?.unit === 'pieces' ? 'pieces' : 'sets';
  const amount = plan?.amount || null;
  const byPos = (a, b) => a.board_pos - b.board_pos || a.id - b.id;
  const todo = sets.filter((s) => s.stage === 'todo').sort(byPos);
  const counting = sets.filter((s) => s.stage === 'counting').sort(byPos);
  const done = sets
    .filter((s) => s.stage === 'done')
    .sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? '') || b.id - a.id);

  const thisWeek = startOfWeek(now);
  const doneThisWeek = sum(
    done.filter((s) => parseDbDate(s.done_at) >= thisWeek),
    (s) => unitsOf(s, unit),
  );

  // Fill the weeks in board order: sets being counted first, then the queue.
  const weekOf = new Map();
  const queue = [...counting, ...todo];
  if (amount) {
    let used = doneThisWeek;
    for (const s of queue) {
      weekOf.set(s.id, Math.floor(used / amount));
      used += unitsOf(s, unit);
    }
  }
  const remaining = sum(queue, (s) => unitsOf(s, unit));
  const lastWeek = queue.length && amount ? weekOf.get(queue.at(-1).id) : null;
  const plannedFinish = lastWeek != null ? addDays(thisWeek, lastWeek * 7 + 6) : null;

  // Actual pace over the last four weeks (or since counting began, at least one week).
  const doneDates = done.map((s) => parseDbDate(s.done_at)).filter(Boolean);
  let pace = null;
  if (doneDates.length) {
    const first = new Date(Math.min(...doneDates));
    const spanDays = Math.min(28, Math.max(7, (now - first) / DAY));
    const windowStart = new Date(now - spanDays * DAY);
    const recent = done.filter((s) => parseDbDate(s.done_at) >= windowStart);
    pace = sum(recent, (s) => unitsOf(s, unit)) / (spanDays / 7);
  }
  const paceFinish = pace && remaining ? new Date(+now + (remaining / pace) * 7 * DAY) : null;

  return {
    unit,
    amount,
    todo,
    counting,
    done,
    weekOf,
    thisWeek,
    doneThisWeek,
    remaining,
    plannedFinish,
    weeksPlanned: lastWeek != null ? lastWeek + 1 : null,
    pace,
    paceFinish,
    totals: {
      sets: sets.length,
      setsDone: done.length,
      pieces: sum(sets, piecesOf),
      piecesDone: sum(done, piecesOf),
    },
  };
}
