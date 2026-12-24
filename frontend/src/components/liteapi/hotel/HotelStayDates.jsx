import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import '../flight/flightCalendar.css';
import './hotelCalendar.css';

// Hotel Check-in / Check-out boxes with ONE shared 2-month calendar (like the big travel sites):
// pick check-in, the calendar stays open for check-out, the stay is shaded, long weekends are marked.
// No prices in this calendar: hotel prices per day would need one price search per day.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MAX_DAYS_AHEAD = 360;
const MAX_NIGHTS = 30;

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const isIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const parse = (v) => (isIso(v) ? new Date(`${v}T00:00:00`) : null);
const todayIso = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };
const plusDays = (v, n) => { const d = parse(v) || new Date(); d.setDate(d.getDate() + n); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };
const nightsOf = (a, b) => (parse(a) && parse(b) ? Math.round((parse(b) - parse(a)) / 86400000) : 0);

// Holidays with fixed dates (India + Goa) and Good Friday (worked out from Easter). Festivals whose date
// changes every year (Diwali, Holi, Ganesh Chaturthi…) are not listed, rather than guessed.
const FIXED = [['01-01', "New Year's Day"], ['01-26', 'Republic Day'], ['05-30', 'Goa Statehood Day'], ['08-15', 'Independence Day'],
  ['10-02', 'Gandhi Jayanti'], ['12-19', 'Goa Liberation Day'], ['12-25', 'Christmas']];
function easter(y) { // Anonymous Gregorian algorithm
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100; const d = Math.floor(b / 4); const e = b % 4;
  const f = Math.floor((b + 8) / 25); const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7; const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month - 1, day);
}
/** { 'YYYY-MM-DD': name } holidays, and long weekends: a holiday on a Friday or Monday joined to the weekend. */
export function holidayInfo(years) {
  const hol = {};
  const long = [];
  years.forEach((y) => {
    FIXED.forEach(([md, n]) => { hol[`${y}-${md}`] = n; });
    hol[plusDays(easter(y), -2)] = 'Good Friday';
  });
  Object.entries(hol).forEach(([k, n]) => {
    const dow = parse(k).getDay();
    if (dow === 5) long.push({ from: k, to: plusDays(k, 2), name: n });
    if (dow === 1) long.push({ from: plusDays(k, -2), to: k, name: n });
  });
  const lw = {};
  long.forEach((w) => { for (let k = w.from; k <= w.to; k = plusDays(k, 1)) lw[k] = w.name; });
  return { hol, long: long.sort((a, b) => a.from.localeCompare(b.from)), lw };
}

function Month({ y, m, ci, co, min, max, hover, phase, info, onPick, onHover, same }) {
  const first = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const end = co || (phase === 'out' && hover > ci ? hover : '');
  const cells = [];
  for (let i = 0; i < first; i += 1) cells.push(<span key={`b${i}`} />);
  for (let d = 1; d <= days; d += 1) {
    const k = iso(y, m, d);
    const off = k < min || k > max || (phase === 'out' && ci && ((same ? k < ci : k <= ci) || nightsOf(ci, k) > MAX_NIGHTS));
    const hol = info.hol[k];
    const cls = ['wgcal-day', off && 'off', (k === ci || k === co) && 'sel', ci && end && k > ci && k < end && 'range',
      k === todayIso() && 'today', info.lw[k] && 'lw', hol && 'hol'].filter(Boolean).join(' ');
    cells.push(
      <button type="button" key={k} className={cls} disabled={off} aria-pressed={k === ci || k === co}
        title={hol || (info.lw[k] ? `Long weekend: ${info.lw[k]}` : undefined)}
        aria-label={`${d} ${MONTHS_LONG[m]} ${y}${hol ? `, ${hol}` : ''}`}
        onClick={() => onPick(k)} onMouseEnter={() => onHover(k)}>
        <b>{d}</b>
      </button>,
    );
  }
  return (
    <div className="wgcal-month">
      <div className="wgcal-mname">{MONTHS_LONG[m]} {y}</div>
      <div className="wgcal-grid wgcal-wd">{WD.map((w) => <span key={w}>{w}</span>)}</div>
      <div className="wgcal-grid">{cells}</div>
    </div>
  );
}

function Box({ label, value, active, onClick, empty, boxRef, children }) {
  const d = parse(value);
  return (
    <div className={`search-field-box hero-date-field wgcal-field wght-date${active ? ' is-open on' : ''}`} ref={boxRef} onClick={onClick}>
      <div className="search-field-content">
        <span className="search-field-label">{label} <ChevronDown size={13} className="hero-label-chev" /></span>
        {d && !empty ? (
          <>
            <div className="hero-big-val"><b>{d.getDate()}</b> {MONTHS[d.getMonth()]}&apos;{String(d.getFullYear()).slice(2)}</div>
            <div className="hero-sub-val">{DAYS[d.getDay()]}</div>
          </>
        ) : <div className="hero-empty-val">Select date</div>}
      </div>
      {children}
    </div>
  );
}

/**
 * Two boxes side by side (they sit straight in the search bar). onChange(checkin, checkout).
 * Activities use it as a From / To range: labels, same-day allowed (days), and its own titles.
 */
export default function HotelStayDates({ checkin, checkout, min, onChange, labels = ['Check-in', 'Check-out'], titles = ['Select check-in date', 'Select check-out date'], days = false }) {
  const [phase, setPhase] = useState(null); // null (closed) | 'in' | 'out'
  const [draft, setDraft] = useState('');   // check-in picked, check-out not yet
  const [hover, setHover] = useState('');
  const [view, setView] = useState(() => { const d = parse(checkin) || new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [months, setMonths] = useState(2);
  const [shift, setShift] = useState(0);
  const inRef = useRef(null);
  const outRef = useRef(null);
  const popRef = useRef(null);
  const minIso = isIso(min) ? min : todayIso();
  const maxIso = plusDays(todayIso(), MAX_DAYS_AHEAD);
  const ci = draft || checkin;
  const co = draft ? '' : checkout;

  const open = (p) => {
    const s = parse(p === 'out' && checkout ? checkout : checkin) || parse(minIso);
    if (p === 'in' || !phase) setView({ y: s.getFullYear(), m: s.getMonth() });
    setPhase(p);
  };
  // Closed half-way (check-in picked only): keep the same number of nights after the new check-in.
  const close = () => {
    if (draft) onChange(draft, days ? draft : plusDays(draft, Math.min(MAX_NIGHTS, Math.max(1, nightsOf(checkin, checkout) || 1))));
    setDraft(''); setHover(''); setPhase(null);
  };
  const pick = (k) => {
    if (phase === 'in') { setDraft(k); setPhase('out'); return; }
    const start = draft || checkin;
    if (!start || (days ? k < start : k <= start)) { setDraft(k); return; }
    onChange(start, k);
    setDraft(''); setHover(''); setPhase(null);
  };

  useEffect(() => {
    if (!phase) return undefined;
    const inside = (t) => [inRef, outRef, popRef].some((r) => r.current && r.current.contains(t));
    const onDown = (e) => { if (!inside(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  });

  // 2 months on wide screens, 1 on phones; keep the calendar inside the screen.
  useLayoutEffect(() => {
    if (!phase) return;
    const two = window.innerWidth >= 700;
    setMonths(two ? 2 : 1);
    const box = inRef.current && inRef.current.getBoundingClientRect();
    if (!box) return;
    const w = Math.min(two ? 660 : 340, window.innerWidth - 16);
    const right = box.left + w;
    setShift(right > window.innerWidth - 8 ? Math.max(-box.left + 8, window.innerWidth - 8 - right) : 0);
  }, [phase]);

  const visible = useMemo(() => {
    const list = [];
    for (let i = 0; i < months; i += 1) { const dt = new Date(view.y, view.m + i, 1); list.push({ y: dt.getFullYear(), m: dt.getMonth() }); }
    return list;
  }, [view, months]);
  const info = useMemo(() => holidayInfo([...new Set(visible.map((v) => v.y))]), [visible]);
  const shownLong = info.long.filter((w) => visible.some((v) => w.to.slice(0, 7) === `${v.y}-${pad(v.m + 1)}` || w.from.slice(0, 7) === `${v.y}-${pad(v.m + 1)}`) && w.to >= minIso);

  const firstMonth = `${view.y}-${pad(view.m + 1)}`;
  const last = visible[visible.length - 1];
  const canPrev = firstMonth > minIso.slice(0, 7);
  const canNext = `${last.y}-${pad(last.m + 1)}` < maxIso.slice(0, 7);
  const move = (n) => setView((v) => { const dt = new Date(v.y, v.m + n, 1); return { y: dt.getFullYear(), m: dt.getMonth() }; });
  const n = nightsOf(ci, co || (phase === 'out' && hover > ci ? hover : '')) + (days && ci && (co || (phase === 'out' && hover >= ci)) ? 1 : 0);
  const range = (w) => { const a = parse(w.from); const b = parse(w.to); return `${a.getDate()}${a.getMonth() !== b.getMonth() ? ` ${MONTHS[a.getMonth()]}` : ''} – ${b.getDate()} ${MONTHS[b.getMonth()]}`; };
  const toggle = (p) => (e) => { if (popRef.current && popRef.current.contains(e.target)) return; if (phase === p) close(); else open(p); };

  return (
    <>
      <Box label={labels[0]} value={ci} active={phase === 'in'} boxRef={inRef} onClick={toggle('in')}>
        {phase && (
          <div className={`wgcal-pop wght-cal${months === 1 ? ' one' : ''}`} ref={popRef} role="dialog" aria-label="Choose your stay dates"
            style={shift ? { translate: `${shift}px 0` } : undefined} onMouseLeave={() => setHover('')}>
            <div className="wgcal-head">
              <button type="button" className="wgcal-nav" onClick={() => move(-1)} disabled={!canPrev} aria-label="Previous month"><ChevronLeft size={20} /></button>
              <span className="wgcal-title">{phase === 'in' ? titles[0] : titles[1]}</span>
              <button type="button" className="wgcal-nav" onClick={() => move(1)} disabled={!canNext} aria-label="Next month"><ChevronRight size={20} /></button>
            </div>
            <div className="wgcal-months">
              {visible.map((v) => (
                <Month key={`${v.y}-${v.m}`} y={v.y} m={v.m} ci={ci} co={co} min={minIso} max={maxIso} hover={hover} phase={phase}
                  info={info} onPick={pick} onHover={setHover} same={days} />
              ))}
            </div>
            <div className="wgcal-foot wght-foot">
              <div className="lws">
                {shownLong.length > 0
                  ? <><span className="lw-key" /> Long weekend{shownLong.length > 1 ? 's' : ''}: {shownLong.map((w) => `${range(w)} (${w.name})`).join(' · ')}</>
                  : 'No long weekends in these months.'}
              </div>
              {n > 0 && <b className="nights">{n} {days ? 'day' : 'night'}{n === 1 ? '' : 's'}</b>}
            </div>
          </div>
        )}
      </Box>
      <Box label={labels[1]} value={co} empty={!co} active={phase === 'out'} boxRef={outRef} onClick={toggle('out')} />
    </>
  );
}
