import { showInr } from '../../../utils/displayCurrency';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import * as api from '../../../services/api';
import './flightCalendar.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WD = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MAX_DAYS_AHEAD = 360;

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const isIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const parse = (v) => (isIso(v) ? new Date(`${v}T00:00:00`) : null);
const todayIso = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };
const plusDays = (v, n) => { const d = parse(v) || new Date(); d.setDate(d.getDate() + n); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };
// Live airline prices come one week at a time (Sun–Sat, asked around its Wednesday), up to ~10 months ahead.
const LIVE_DAYS_AHEAD = 300;
const weekMid = (k) => { const d = parse(k); d.setDate(d.getDate() - d.getDay() + 3); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };

function Month({ y, m, value, min, max, rangeStart, fares, cheap, onPick }) {
  const first = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < first; i += 1) cells.push(<span key={`b${i}`} />);
  for (let d = 1; d <= days; d += 1) {
    const k = iso(y, m, d);
    const off = k < min || k > max;
    const fare = fares && fares[k];
    const sel = k === value;
    const start = rangeStart && k === rangeStart;
    const inRange = rangeStart && value && k > rangeStart && k < value;
    const cls = ['wgcal-day', off && 'off', sel && 'sel', start && 'start', inRange && 'range', k === todayIso() && 'today'].filter(Boolean).join(' ');
    cells.push(
      <button type="button" key={k} className={cls} disabled={off} aria-pressed={sel}
        aria-label={`${d} ${MONTHS_LONG[m]} ${y}${fare ? `, lowest fare ${showInr(fare, { approx: false })}` : ''}`}
        onClick={() => onPick(k)}>
        <b>{d}</b>
        <small className={fare && fare <= cheap ? 'cheap' : ''}>{fare && !off ? showInr(fare, { approx: false }) : '\u00a0'}</small>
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

/**
 * Flight date box (Departure / Return) with WOW GOA's own 2-month calendar.
 * Under each day: the lowest one-way fare seen in a real search of the last 3 hours (fareQuery given);
 * days nobody searched stay blank. Prices are never made up.
 * onChange gets { target: { value } } like a date input, so it drops in for the old date box.
 */
export default function FlightDateField({ label, value, min, onChange, emptyText, onClear, rangeStart, fareQuery, flexMonth = '', onFlexible }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('day');   // 'day' = specific dates | 'month' = flexible dates (whole month)
  const [view, setView] = useState(() => { const d = parse(value) || parse(min) || new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [fares, setFares] = useState(null);
  const [fareBusy, setFareBusy] = useState(false);
  const [liveOff, setLiveOff] = useState(false);   // the airlines' day-by-day prices are not switched on for our account
  const asked = useRef({ key: '', weeks: new Set() });   // weeks already asked for this route / travellers
  const [shift, setShift] = useState(0);
  const [months, setMonths] = useState(2);
  const boxRef = useRef(null);
  const popRef = useRef(null);
  const minIso = isIso(min) ? min : todayIso();
  const maxIso = plusDays(todayIso(), MAX_DAYS_AHEAD);
  const d = parse(value);
  const fareKey = fareQuery ? JSON.stringify(fareQuery) : '';

  const show = () => {
    const s = parse(value) || parse(minIso);
    setView({ y: s.getFullYear(), m: s.getMonth() });
    setTab(onFlexible && flexMonth ? 'month' : 'day');
    setOpen(true);
  };
  const fm = /^\d{4}-\d{2}$/.test(flexMonth || '') ? { y: Number(flexMonth.slice(0, 4)), m: Number(flexMonth.slice(5, 7)) - 1 } : null;

  // Fares for this route / travellers: the server's saved prices first (fast)…
  useEffect(() => {
    if (!open || !fareQuery) { setFares(null); setFareBusy(false); return undefined; }
    let gone = false;
    Promise.resolve(api.liteapiFlightFares(fareQuery))
      .then((r) => { if (!gone && r && r.success && r.fares) setFares(r.fares); }).catch(() => {});
    return () => { gone = true; };
  }, [open, fareKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close on a click outside or Esc
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // 2 months on wide screens, 1 on phones; keep the calendar inside the screen
  useLayoutEffect(() => {
    if (!open) return;
    const two = window.innerWidth >= 700;
    setMonths(two ? 2 : 1);
    const box = boxRef.current && boxRef.current.getBoundingClientRect();
    if (!box) return;
    const w = Math.min(two ? 660 : 340, window.innerWidth - 16);
    const right = box.left + w;
    setShift(right > window.innerWidth - 8 ? Math.max(-box.left + 8, window.innerWidth - 8 - right) : 0);
  }, [open]);

  const visible = useMemo(() => {
    const list = [];
    for (let i = 0; i < months; i += 1) {
      const dt = new Date(view.y, view.m + i, 1);
      list.push({ y: dt.getFullYear(), m: dt.getMonth() });
    }
    return list;
  }, [view, months]);

  // …then the airlines' live prices for every week shown (economy only), the chosen date's week first.
  // One week per request, one after another; each fills in as it arrives. Stops when the calendar closes.
  useEffect(() => {
    const econ = fareQuery && String(fareQuery.cabin || 'ECONOMY').toUpperCase() === 'ECONOMY';
    if (!open || !econ || !fareQuery.from || !fareQuery.to || liveOff) { setFareBusy(false); return undefined; }
    if (asked.current.key !== fareKey) asked.current = { key: fareKey, weeks: new Set() };
    const lastLive = plusDays(todayIso(), LIVE_DAYS_AHEAD);
    const weeks = [];
    visible.forEach((v) => {
      const end = iso(v.y, v.m, new Date(v.y, v.m + 1, 0).getDate());
      for (let k = iso(v.y, v.m, 1); k <= end; k = plusDays(k, 7)) {
        if (plusDays(k, 6) < minIso || k > lastLive) continue;
        const w = weekMid(k);
        if (!weeks.includes(w)) weeks.push(w);
      }
      const wEnd = weekMid(end);
      if (end >= minIso && end <= lastLive && !weeks.includes(wEnd)) weeks.push(wEnd);
    });
    if (isIso(value)) { const w = weekMid(value); const i = weeks.indexOf(w); if (i > 0) { weeks.splice(i, 1); weeks.unshift(w); } }
    const todo = weeks.filter((w) => !asked.current.weeks.has(w));
    if (!todo.length) { setFareBusy(false); return undefined; }
    let gone = false;
    setFareBusy(true);
    (async () => {
      for (const w of todo) {
        if (gone) break;
        asked.current.weeks.add(w);
        try {
          const r = await api.liteapiFlightFares({ ...fareQuery, date: w });
          if (gone) break;
          if (r && r.success && r.fares) setFares(r.fares); else break;
          if (r.live_off) { setLiveOff(true); break; }
        } catch (e) { break; }
      }
      if (!gone) setFareBusy(false);
    })();
    return () => { gone = true; };
  }, [open, fareKey, visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // green = the cheapest days in view (within 5% of the lowest)
  const cheap = useMemo(() => {
    if (!fares) return 0;
    const prefixes = visible.map((v) => `${v.y}-${pad(v.m + 1)}`);
    const vals = Object.entries(fares).filter(([k]) => prefixes.includes(k.slice(0, 7)) && k >= minIso).map(([, p]) => p);
    return vals.length > 1 ? Math.min(...vals) * 1.05 : 0;
  }, [fares, visible, minIso]);

  const firstMonth = `${view.y}-${pad(view.m + 1)}`;
  const canPrev = firstMonth > minIso.slice(0, 7);
  const lastShown = visible[visible.length - 1];
  const canNext = `${lastShown.y}-${pad(lastShown.m + 1)}` < maxIso.slice(0, 7);
  const move = (n) => setView((v) => { const dt = new Date(v.y, v.m + n, 1); return { y: dt.getFullYear(), m: dt.getMonth() }; });
  const pick = (k) => { onChange({ target: { value: k } }); setOpen(false); };
  const anyFare = fares && Object.keys(fares).length > 0;

  // Flexible dates: the next 12 months, each with its lowest saved price (real searches of the last 3 hours).
  const monthList = useMemo(() => {
    const s = parse(minIso);
    const out = [];
    for (let i = 0; i < 12; i += 1) {
      const dt = new Date(s.getFullYear(), s.getMonth() + i, 1);
      const ym = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`;
      if (ym > maxIso.slice(0, 7)) break;
      let low = 0;
      if (fares) Object.entries(fares).forEach(([k, p]) => { if (k.slice(0, 7) === ym && k >= minIso && p > 0 && (!low || p < low)) low = p; });
      out.push({ ym, y: dt.getFullYear(), m: dt.getMonth(), low });
    }
    return out;
  }, [fares, minIso, maxIso]);
  const pricedMonths = monthList.filter((x) => x.low);
  const cheapMonth = pricedMonths.length > 1 ? Math.min(...pricedMonths.map((x) => x.low)) : 0;
  const flexTab = Boolean(onFlexible) && tab === 'month';

  return (
    <div className={`search-field-box hero-date-field wgcal-field${open ? ' is-open' : ''}`} ref={boxRef}
      onClick={(e) => { if (popRef.current && popRef.current.contains(e.target)) return; if (open) setOpen(false); else show(); }}>
      <div className="search-field-content">
        <span className="search-field-label">
          {label} <ChevronDown size={13} className="hero-label-chev" />
          {d && onClear && (
            <button type="button" className="hero-clear" aria-label={`Remove ${label}`}
              onClick={(e) => { e.stopPropagation(); onClear(); setOpen(false); }}><X size={13} /></button>
          )}
        </span>
        {fm && onFlexible ? (
          <>
            <div className="hero-big-val"><b>{MONTHS[fm.m]}</b> {fm.y}</div>
            <div className="hero-sub-val">Flexible · whole month</div>
          </>
        ) : !d && emptyText ? (
          <div className="hero-empty-val">{emptyText}</div>
        ) : (
          <>
            <div className="hero-big-val">
              {d ? (<><b>{d.getDate()}</b> {MONTHS[d.getMonth()]}&apos;{String(d.getFullYear()).slice(2)}</>) : 'Select date'}
            </div>
            <div className="hero-sub-val">{d ? DAYS[d.getDay()] : '\u00a0'}</div>
          </>
        )}
      </div>

      {open && (
        <div className={`wgcal-pop${months === 1 ? ' one' : ''}`} ref={popRef} role="dialog" aria-label={`Choose ${label} date`} style={shift ? { translate: `${shift}px 0` } : undefined}>
          <div className="wgcal-head">
            {!flexTab && <button type="button" className="wgcal-nav" onClick={() => move(-1)} disabled={!canPrev} aria-label="Previous month"><ChevronLeft size={20} /></button>}
            {onFlexible ? (
              <span className="wgcal-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={!flexTab} className={!flexTab ? 'on' : ''} onClick={() => setTab('day')}>Specific dates</button>
                <button type="button" role="tab" aria-selected={flexTab} className={flexTab ? 'on' : ''} onClick={() => setTab('month')}>Flexible dates</button>
              </span>
            ) : <span className="wgcal-title">{label}</span>}
            {!flexTab && <button type="button" className="wgcal-nav" onClick={() => move(1)} disabled={!canNext} aria-label="Next month"><ChevronRight size={20} /></button>}
          </div>
          {flexTab ? (
            <div className="wgcal-flex">
              <div className="wgcal-flex-h">Choose a month. We then show the lowest price of every day in it.</div>
              <div className="wgcal-flex-grid">
                {monthList.map((x) => (
                  <button type="button" key={x.ym} className={`wgcal-mcard${flexMonth === x.ym ? ' sel' : ''}${x.low && x.low === cheapMonth ? ' cheap' : ''}`}
                    onClick={() => { onFlexible(x.ym); setOpen(false); }}>
                    <small>{x.y}</small>
                    <b>{MONTHS_LONG[x.m]}</b>
                    <span>{x.low ? `from ${showInr(x.low, { approx: false })}` : '\u00a0'}</span>
                    {x.low > 0 && x.low === cheapMonth && <em>Cheapest month</em>}
                  </button>
                ))}
              </div>
            </div>
          ) : (
          <div className="wgcal-months">
            {visible.map((v) => (
              <Month key={`${v.y}-${v.m}`} y={v.y} m={v.m} value={value} min={minIso} max={maxIso}
                rangeStart={rangeStart} fares={fares} cheap={cheap} onPick={pick} />
            ))}
          </div>
          )}
          <div className="wgcal-foot">
            {flexTab ? 'Month prices are the lowest fares found in the last 3 hours (blank = not searched yet). After you search, we check every day of the month live.' : fareQuery
              ? (fareBusy
                ? 'Getting the latest airline prices for these months… they fill in week by week.'
                : anyFare
                  ? `Prices: lowest one-way fare for your travellers, from ${liveOff ? 'searches' : 'the airlines'} in the last 3 hours. Blank days have no price yet. Prices can change.`
                  : 'No prices for these days yet. Prices show here once someone searches that day.')
              : 'Choose a date.'}
            {onClear && d && <button type="button" className="wgcal-clear" onClick={(e) => { e.stopPropagation(); onClear(); setOpen(false); }}>Clear</button>}
          </div>
        </div>
      )}
    </div>
  );
}
