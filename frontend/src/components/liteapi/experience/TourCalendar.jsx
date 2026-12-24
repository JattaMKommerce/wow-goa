import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

/**
 * Month calendar for a tour's booking box: only the days the tour runs can be picked (dates = [{ date, deal }]).
 * One month at a time with < > to move; days it does not run are greyed out.
 */
export default function TourCalendar({ dates, value, onPick }) {
  const open = useMemo(() => new Map((dates || []).map((d) => [d.date, d])), [dates]);
  const first = (dates && dates[0] && dates[0].date) || value || iso(new Date().getFullYear(), new Date().getMonth(), 1);
  const last = (dates && dates.length && dates[dates.length - 1].date) || first;
  const start = value || first;
  const [ym, setYm] = useState(() => [Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1]);
  const [y, m] = ym;
  const minYm = [Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1];
  const maxYm = [Number(last.slice(0, 4)), Number(last.slice(5, 7)) - 1];
  const canPrev = y * 12 + m > minYm[0] * 12 + minYm[1];
  const canNext = y * 12 + m < maxYm[0] * 12 + maxYm[1];
  const move = (n) => setYm(([yy, mm]) => { const t = yy * 12 + mm + n; return [Math.floor(t / 12), t % 12]; });

  const lead = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push(<span key={`b${i}`} />);
  let openCount = 0;
  for (let d = 1; d <= days; d += 1) {
    const k = iso(y, m, d);
    const o = open.get(k);
    if (o) openCount += 1;
    cells.push(
      <button type="button" key={k} disabled={!o} className={`${k === value ? 'on' : ''}${o && o.deal ? ' deal' : ''}`}
        aria-pressed={k === value} aria-label={`${d} ${MONTHS[m]} ${y}${o ? '' : ', not running'}`} onClick={() => onPick(k)}>
        {d}
      </button>,
    );
  }

  return (
    <div className="wgxcal">
      <div className="wgxcal-head">
        <button type="button" aria-label="Previous month" disabled={!canPrev} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
        <b>{MONTHS[m]} {y}</b>
        <button type="button" aria-label="Next month" disabled={!canNext} onClick={() => move(1)}><ChevronRight size={17} /></button>
      </div>
      <div className="wgxcal-grid wgxcal-wd">{WD.map((w) => <span key={w}>{w}</span>)}</div>
      <div className="wgxcal-grid">{cells}</div>
      <div className="wgxcal-foot">
        <span><i className="open" /> Open</span>
        <span><i className="on" /> Your date</span>
        {!openCount && <em>Not running this month</em>}
      </div>
    </div>
  );
}
