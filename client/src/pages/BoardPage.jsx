import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import AddSetDialog from '../components/AddSetDialog.jsx';
import { BrickImage, EmptyState, ErrorNote, Spinner, StatusBadge } from '../components/ui.jsx';
import { buildPlan, formatAmount, formatDate, piecesOf, weekLabel } from '../plan.js';

const COLUMNS = [
  { stage: 'todo', title: 'To count', hint: 'Drag to set the order you want to count them in.' },
  { stage: 'counting', title: 'Counting', hint: 'Sets you have started.' },
  { stage: 'done', title: 'Counted', hint: 'Most recently counted first.' },
];

export default function BoardPage() {
  const { refreshStats, notify } = useApp();
  const [sets, setSets] = useState(null);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [drag, setDrag] = useState(null); // id of the set being dragged
  const [over, setOver] = useState(null); // { stage, index } drop position

  const load = useCallback(() => api.sets().then(setSets, setError), []);
  useEffect(() => {
    load();
    api.plan().then(setPlan, setError);
  }, [load]);

  const p = useMemo(() => (sets && plan ? buildPlan(sets, plan) : null), [sets, plan]);

  async function moveTo(id, stage, index) {
    const lists = { todo: p.todo, counting: p.counting, done: p.done };
    const target = lists[stage].filter((s) => s.id !== id).map((s) => s.id);
    const from = lists[stage].findIndex((s) => s.id === id);
    const at = index == null ? target.length : from !== -1 && from < index ? index - 1 : index;
    target.splice(Math.max(0, Math.min(at, target.length)), 0, id);
    const moved = sets.find((s) => s.id === id);
    // Show the move straight away, then save it.
    setSets((all) =>
      all.map((s) => {
        const pos = target.indexOf(s.id);
        if (pos === -1) return s;
        const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
        return {
          ...s,
          stage,
          board_pos: pos + 1,
          done_at: stage === 'done' ? (s.done_at ?? stamp) : null,
        };
      }),
    );
    try {
      await api.boardOrder(stage, target);
      if (moved.stage !== stage && stage === 'done') notify(`${moved.set_num} counted 🎉`, 'good');
    } catch (err) {
      notify(err.message, 'error');
    }
    load();
    refreshStats();
  }

  function onDrop(e, stage) {
    e.preventDefault();
    const id = drag ?? Number(e.dataTransfer.getData('text/plain'));
    const index = over?.stage === stage ? over.index : null;
    setDrag(null);
    setOver(null);
    if (id) moveTo(id, stage, index);
  }

  async function savePlan(next) {
    setPlan(next);
    try {
      setPlan(await api.savePlan(next));
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Loading the board…" />;

  return (
    <>
      <section className="hero">
        <div>
          <h1>Counting plan</h1>
          <p className="muted">Every set starts in “To count”. Drag sets across as you count them.</p>
        </div>
        <button className="btn btn-primary btn-lg" onClick={() => setAdding(true)}>
          + Add a set
        </button>
      </section>

      {sets.length === 0 ? (
        <EmptyState title="No sets yet">
          <p>Add your sets and they’ll appear here, ready to be counted.</p>
        </EmptyState>
      ) : (
        <>
          <PlanPanel p={p} plan={plan} onSave={savePlan} />
          <section className="board">
            {COLUMNS.map((col) => {
              const list = p[col.stage];
              const pcs = list.reduce((n, s) => n + piecesOf(s), 0);
              return (
                <div
                  key={col.stage}
                  className={`board-col col-${col.stage} ${over?.stage === col.stage ? 'drop-active' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (over?.stage !== col.stage || over.index == null) setOver({ stage: col.stage, index: list.length });
                  }}
                  onDrop={(e) => onDrop(e, col.stage)}
                >
                  <div className="board-col-head">
                    <h2>
                      {col.title} <span className="chip-count">{list.length}</span>
                    </h2>
                    <span className="small muted">{pcs.toLocaleString()} pcs</span>
                  </div>
                  <p className="tiny board-hint">{col.hint}</p>
                  <div className="board-cards">
                    {list.map((s, i) => {
                      const week = p.weekOf.get(s.id);
                      const prevWeek = i > 0 ? p.weekOf.get(list[i - 1].id) : undefined;
                      const showWeek = col.stage !== 'done' && week != null && week !== prevWeek;
                      return (
                        <Fragment key={s.id}>
                          {showWeek && <WeekDivider p={p} week={week} />}
                          {over?.stage === col.stage && over.index === i && drag !== s.id && <div className="drop-line" />}
                          <BoardCard
                            set={s}
                            dragging={drag === s.id}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', String(s.id));
                              e.dataTransfer.effectAllowed = 'move';
                              setDrag(s.id);
                            }}
                            onDragEnd={() => {
                              setDrag(null);
                              setOver(null);
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const r = e.currentTarget.getBoundingClientRect();
                              const index = e.clientY > r.top + r.height / 2 ? i + 1 : i;
                              if (over?.stage !== col.stage || over.index !== index) setOver({ stage: col.stage, index });
                            }}
                            onMove={(stage, index) => moveTo(s.id, stage, index)}
                            first={i === 0}
                          />
                        </Fragment>
                      );
                    })}
                    {over?.stage === col.stage && over.index === list.length && <div className="drop-line" />}
                    {list.length === 0 && <div className="board-empty">Drop sets here</div>}
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}
      {adding && (
        <AddSetDialog
          owners={[...new Set(sets.map((s) => s.owner).filter(Boolean))]}
          onAdded={load}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

function WeekDivider({ p, week }) {
  const inWeek = [...p.counting, ...p.todo].filter((s) => p.weekOf.get(s.id) === week);
  const pcs = inWeek.reduce((n, s) => n + piecesOf(s), 0);
  return (
    <div className="week-divider">
      <strong>{weekLabel(week, p.thisWeek)}</strong>
      <span>
        {inWeek.length} set{inWeek.length === 1 ? '' : 's'} · {pcs.toLocaleString()} pcs
      </span>
    </div>
  );
}

function BoardCard({ set: s, dragging, onDragStart, onDragEnd, onDragOver, onMove, first }) {
  return (
    <div
      className={`board-card ${dragging ? 'dragging' : ''}`}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
    >
      <BrickImage url={s.image_url} alt="" className="board-thumb" />
      <div className="board-card-body">
        <div className="set-num">{s.set_num}</div>
        <Link to={`/sets/${s.id}`} className="board-card-title" draggable={false}>
          {s.name}
        </Link>
        <div className="board-card-meta">
          <span>{piecesOf(s).toLocaleString()} pcs</span>
          {s.owner && <span className="owner">{s.owner}</span>}
          {s.stage !== 'todo' && <StatusBadge set={s} />}
          {s.stage === 'done' && s.done_at && <span className="tiny">{formatDate(s.done_at)}</span>}
        </div>
      </div>
      <div className="board-card-actions">
        {s.stage === 'todo' && !first && (
          <button title="Count this one first" onClick={() => onMove('todo', 0)}>
            ⤒
          </button>
        )}
        {s.stage !== 'todo' && (
          <button title={s.stage === 'done' ? 'Count again' : 'Back to “To count”'} onClick={() => onMove(s.stage === 'done' ? 'counting' : 'todo')}>
            ◀
          </button>
        )}
        {s.stage === 'todo' && (
          <button title="Start counting" onClick={() => onMove('counting')}>
            ▶
          </button>
        )}
        {s.stage === 'counting' && (
          <button title="Finish counting" className="finish" onClick={() => onMove('done')}>
            ✓
          </button>
        )}
      </div>
    </div>
  );
}

function PlanPanel({ p, plan, onSave }) {
  const [amount, setAmount] = useState(plan.amount ?? '');
  useEffect(() => setAmount(plan.amount ?? ''), [plan.amount]);
  const { totals } = p;
  const pctSets = totals.sets ? Math.round((totals.setsDone / totals.sets) * 100) : 0;
  const pctPieces = totals.pieces ? Math.round((totals.piecesDone / totals.pieces) * 100) : 0;
  const commit = () => {
    const n = Number(amount);
    if (String(amount).trim() === '') onSave({ ...plan, amount: null });
    else if (Number.isInteger(n) && n > 0 && n !== plan.amount) onSave({ ...plan, amount: n });
  };

  return (
    <section className="plan-panel">
      <div className="progress-block">
        <div className="progress-label">
          <strong>
            {totals.setsDone} of {totals.sets} sets counted
          </strong>
          <span>{pctSets}%</span>
        </div>
        <div className="progress">
          <div style={{ width: `${pctSets}%` }} />
        </div>
        <div className="progress-label small">
          <span>
            {totals.piecesDone.toLocaleString()} of {totals.pieces.toLocaleString()} pieces
          </span>
          <span>{pctPieces}%</span>
        </div>
        <div className="progress progress-thin">
          <div style={{ width: `${pctPieces}%` }} />
        </div>
      </div>

      <div className="plan-block">
        <form
          className="plan-form"
          onSubmit={(e) => {
            e.preventDefault();
            commit();
          }}
        >
          <span>My plan: count</span>
          <input
            type="number"
            min="1"
            value={amount}
            placeholder="?"
            onChange={(e) => setAmount(e.target.value)}
            onBlur={commit}
            aria-label="Amount per week"
          />
          <select value={plan.unit} onChange={(e) => onSave({ ...plan, unit: e.target.value, amount: null })} aria-label="Unit">
            <option value="sets">sets</option>
            <option value="pieces">pieces</option>
          </select>
          <span>per week</span>
        </form>
        <ul className="forecast">
          {p.amount ? (
            <>
              <li>
                <strong>This week:</strong> {formatAmount(p.doneThisWeek, p.unit)} of {formatAmount(p.amount, p.unit)} counted
                {p.doneThisWeek >= p.amount ? ' — goal reached! 🎉' : '.'}
              </li>
              {p.plannedFinish ? (
                <li>
                  <strong>On plan:</strong> all counted by <strong>{formatDate(p.plannedFinish, { withYear: true })}</strong> (
                  {p.weeksPlanned} week{p.weeksPlanned === 1 ? '' : 's'}).
                </li>
              ) : (
                <li>Everything is counted. 🎉</li>
              )}
            </>
          ) : (
            <li className="muted">Set a weekly amount to split the “To count” list into weeks.</li>
          )}
          {p.pace ? (
            <li>
              <strong>Your pace:</strong> about {formatAmount(p.pace, p.unit)} a week
              {p.paceFinish && (
                <>
                  {' '}
                  — at that pace you’ll be done around <strong>{formatDate(p.paceFinish, { withYear: true })}</strong>
                </>
              )}
              .
            </li>
          ) : (
            p.remaining > 0 && <li className="muted">Finish counting a set to see your pace.</li>
          )}
        </ul>
      </div>
    </section>
  );
}
