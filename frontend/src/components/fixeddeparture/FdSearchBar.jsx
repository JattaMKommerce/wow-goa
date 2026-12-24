import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Minus, Plus, Search } from 'lucide-react';
import { TIERS, cityShort } from './fdUi';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Closes a pop-up when the customer clicks outside it. */
function useOutside(open, close) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const on = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    document.addEventListener('mousedown', on);
    return () => document.removeEventListener('mousedown', on);
  }, [open, close]);
  return ref;
}

/**
 * Fixed Departures search, in the same white bar style as the Hotels search:
 * Flying from · Travel date (calendar with the departure days marked) · Travellers · Hotel level · Search.
 * value / onSearch: { from, date, adults, kids, level }
 */
export default function FdSearchBar({ packages, value, onSearch }) {
  const [f, setF] = useState(value);
  const [open, setOpen] = useState('');   // '' | 'from' | 'date' | 'pax'
  useEffect(() => { setF(value); }, [value]);
  const close = () => setOpen('');
  const fromRef = useOutside(open === 'from', close);
  const dateRef = useOutside(open === 'date', close);
  const paxRef = useOutside(open === 'pax', close);

  const cities = useMemo(() => [...new Set(packages.map((p) => p.origin))].sort((a, b) => cityShort(a).localeCompare(cityShort(b))), [packages]);
  // Departure days for the chosen city (all cities when none is chosen).
  const days = useMemo(() => {
    const m = {};
    packages.filter((p) => !f.from || p.origin === f.from).forEach((p) => { m[p.depart_date] = (m[p.depart_date] || 0) + 1; });
    return m;
  }, [packages, f.from]);

  const first = Object.keys(days).sort()[0] || '';
  const startMonth = () => {
    const base = f.date || first || new Date().toISOString().slice(0, 10);
    return { y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 };
  };
  const [cal, setCal] = useState(startMonth);
  const openCal = () => { setCal(startMonth()); setOpen(open === 'date' ? '' : 'date'); };

  const people = f.adults + f.kids;
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const dateText = f.date ? (() => { const d = new Date(`${f.date}T00:00:00`); return { big: d.getDate(), small: `${MON[d.getMonth()]}'${String(d.getFullYear()).slice(2)}` }; })() : null;

  return (
    <div className="wfd-sbar">
      <div className="wfd-sin">
        {/* Flying from */}
        <div className={'wfd-sf' + (open === 'from' ? ' on' : '')} ref={fromRef}>
          <button type="button" className="wfd-sbtn" onClick={() => setOpen(open === 'from' ? '' : 'from')}>
            <small>Flying from <ChevronDown size={12} /></small>
            <b className={f.from ? '' : 'ph'}>{f.from ? `${cityShort(f.from)} (${f.from})` : 'Any city'}</b>
          </button>
          {open === 'from' && (
            <div className="wfd-pop">
              <button type="button" className={'wfd-opt' + (!f.from ? ' on' : '')} onClick={() => { set('from', ''); close(); }}>Any city</button>
              {cities.map((c) => (
                <button type="button" key={c} className={'wfd-opt' + (f.from === c ? ' on' : '')} onClick={() => { setF((x) => ({ ...x, from: c, date: x.date && !packages.some((p) => p.origin === c && p.depart_date === x.date) ? '' : x.date })); close(); }}>
                  {cityShort(c)} <span>{c}</span>
                </button>
              ))}
              {!cities.length && <div className="wfd-opt muted">No departures yet</div>}
            </div>
          )}
        </div>

        {/* Travel date */}
        <div className={'wfd-sf' + (open === 'date' ? ' on' : '')} ref={dateRef}>
          <button type="button" className="wfd-sbtn" onClick={openCal}>
            <small>Travel date <ChevronDown size={12} /></small>
            {dateText ? <b><span className="big">{dateText.big}</span> {dateText.small}</b> : <b className="ph">Any date</b>}
          </button>
          {open === 'date' && (
            <div className="wfd-pop wfd-cal">
              <div className="hd">
                <button type="button" onClick={() => setCal((c) => (c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 }))} aria-label="Previous month"><ChevronLeft size={16} /></button>
                <b>{MONTH_FULL[cal.m]} {cal.y}</b>
                <button type="button" onClick={() => setCal((c) => (c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 }))} aria-label="Next month"><ChevronRight size={16} /></button>
              </div>
              <div className="grid">
                {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d} className="wd">{d}</span>)}
                {Array.from({ length: new Date(cal.y, cal.m, 1).getDay() }).map((_, i) => <span key={'e' + i} />)}
                {Array.from({ length: new Date(cal.y, cal.m + 1, 0).getDate() }).map((_, i) => {
                  const d = ymd(cal.y, cal.m, i + 1);
                  const n = days[d] || 0;
                  return (
                    <button type="button" key={d} disabled={!n} className={(n ? 'has' : '') + (f.date === d ? ' on' : '')}
                      title={n ? `${n} departure${n > 1 ? 's' : ''}` : 'No departure'} onClick={() => { set('date', d); close(); }}>
                      {i + 1}{n > 0 && <i />}
                    </button>
                  );
                })}
              </div>
              <div className="ft">
                <span><i /> Departure day</span>
                <button type="button" onClick={() => { set('date', ''); close(); }}>Any date</button>
              </div>
            </div>
          )}
        </div>

        {/* Travellers */}
        <div className={'wfd-sf' + (open === 'pax' ? ' on' : '')} ref={paxRef}>
          <button type="button" className="wfd-sbtn" onClick={() => setOpen(open === 'pax' ? '' : 'pax')}>
            <small>Travellers <ChevronDown size={12} /></small>
            <b><span className="big">{f.adults}</span> Adult{f.adults > 1 ? 's' : ''}{f.kids ? <>, <span className="big">{f.kids}</span> Child{f.kids > 1 ? 'ren' : ''}</> : ''}</b>
          </button>
          {open === 'pax' && (
            <div className="wfd-pop">
              {[['adults', 'Adults', '12 years +', 1, 9], ['kids', 'Children', '2 – 11 years', 0, 6]].map(([k, label, sub, min, max]) => (
                <div className="wfd-cnt" key={k}>
                  <div><b>{label}</b><div className="wfd-muted" style={{ fontSize: 11.5 }}>{sub}</div></div>
                  <div className="ctl">
                    <button type="button" disabled={f[k] <= min} onClick={() => set(k, f[k] - 1)} aria-label={`Fewer ${label}`}><Minus size={13} /></button>
                    <b style={{ minWidth: 16, textAlign: 'center' }}>{f[k]}</b>
                    <button type="button" disabled={f[k] >= max || people >= 12} onClick={() => set(k, f[k] + 1)} aria-label={`More ${label}`}><Plus size={13} /></button>
                  </div>
                </div>
              ))}
              <button type="button" className="wfd-btn go" style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} onClick={close}>Done</button>
            </div>
          )}
        </div>

        {/* Hotel level */}
        <div className="wfd-sf">
          <label className="wfd-sbtn">
            <small>Hotel level <ChevronDown size={12} /></small>
            <select value={f.level} onChange={(e) => set('level', e.target.value)}>
              <option value="">All levels</option>
              {TIERS.map((t) => <option key={t.id} value={t.id}>{t.label} · {t.stars}★ hotel</option>)}
            </select>
          </label>
        </div>

        <button type="button" className="wfd-sgo" onClick={() => { close(); onSearch(f); }}><Search size={18} /> Search departures</button>
      </div>
    </div>
  );
}
