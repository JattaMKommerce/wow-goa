import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Plane } from 'lucide-react';
import * as api from '../../../services/api';
import { money } from '../../hotelbeds/hotelbedsUi';
import { cityOf, todayIso } from './flightQuery';

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
const ymOf = (y, m) => { const d = new Date(y, m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const AT_ONCE = 3;   // days searched at the same time

/**
 * Flexible dates: the whole month for a one-way trip, with the lowest price of every day.
 * Each day is a real live search (the server keeps it 5 minutes), filled in as the answers arrive;
 * prices saved from searches in the last 3 hours show at once while the day is checked again.
 * req: { detail, month: 'YYYY-MM', params: { from, to, adults, cabin, child_ages, infant_ages, nearby }, direct }
 */
export default function FlexMonthView({ req, onPick, onMonth }) {
  const { detail, month, params } = req;
  const [direct, setDirect] = useState(Boolean(req.direct));
  const [days, setDays] = useState({});     // date -> { price, direct_price, flights } | { error }
  const [saved, setSaved] = useState({});   // date -> price seen in the last 3 hours (shown until the day is checked)
  const [running, setRunning] = useState(0);
  const key = JSON.stringify([month, params]);
  const gone = useRef(0);

  const today = todayIso();
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1;
  const last = new Date(y, m + 1, 0).getDate();
  const list = useMemo(() => {
    const out = [];
    for (let d = 1; d <= last; d += 1) { const k = `${month}-${pad(d)}`; if (k >= today) out.push(k); }
    return out;
  }, [month, last, today]);

  useEffect(() => {
    const my = ++gone.current;
    setDays({}); setSaved({});
    const base = { from: params.from, to: params.to, cabin: params.cabin, adults: params.adults, child_ages: params.child_ages, infant_ages: params.infant_ages };
    Promise.resolve(api.liteapiFlightFares(base)).then((r) => { if (my === gone.current && r && r.success && r.fares) setSaved(r.fares); }).catch(() => {});
    const todo = [...list];
    setRunning(todo.length);
    const worker = async () => {
      while (todo.length && my === gone.current) {
        const date = todo.shift();
        let r;
        try { r = await api.liteapiFlightDayLow({ ...params, date }); } catch (e) { r = null; }
        if (my !== gone.current) return;
        setDays((x) => ({ ...x, [date]: r && r.success ? r : { error: (r && r.error) || 'Could not check' } }));
        setRunning((n) => Math.max(0, n - 1));
      }
    };
    for (let i = 0; i < AT_ONCE; i += 1) worker();
    return () => { gone.current += 1; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const priceOf = (k) => {
    const d = days[k];
    if (d && !d.error) return direct ? d.direct_price : d.price;
    if (!d && !direct && saved[k]) return saved[k];   // older price while this day is being checked
    return null;
  };
  const priced = list.map((k) => [k, priceOf(k)]).filter(([, p]) => p > 0);
  const low = priced.length ? Math.min(...priced.map(([, p]) => p)) : 0;
  const cheapest = priced.find(([, p]) => p === low);
  const checked = list.filter((k) => days[k]).length;

  const months = [];
  const now = new Date(`${today}T00:00:00`);
  for (let i = 0; i < 11; i += 1) months.push(ymOf(now.getFullYear(), now.getMonth() + i));
  const mi = months.indexOf(month);
  const pax = (params.adults || 1) + (params.child_ages || []).length + (params.infant_ages || []).length;
  const fromName = cityOf(detail.from.label, detail.from.iata);
  const toName = cityOf(detail.to.label, detail.to.iata);
  const nice = (k) => { const d = new Date(`${k}T00:00:00`); return `${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`; };

  const first = new Date(y, m, 1).getDay();
  const cells = [];
  for (let i = 0; i < first; i += 1) cells.push(<span key={`b${i}`} className="wgf-mv-cell blank" />);
  for (let d = 1; d <= last; d += 1) {
    const k = `${month}-${pad(d)}`;
    const past = k < today;
    const info = days[k];
    const p = priceOf(k);
    const cheap = p > 0 && p <= low * 1.05;
    let sub;
    if (past) sub = '';
    else if (p > 0) sub = money(p, 'INR');
    else if (!info) sub = <Loader2 size={13} className="wgf-spin" />;
    else if (info.error) sub = <span className="na">Try again</span>;
    else sub = <span className="na">{direct && info.price ? 'No direct' : 'No flights'}</span>;
    cells.push(
      <button type="button" key={k} className={`wgf-mv-cell${past ? ' past' : ''}${cheap ? ' cheap' : ''}${p === low && p > 0 ? ' best' : ''}`}
        disabled={past} onClick={() => onPick(k)} aria-label={`${nice(k)}${p > 0 ? `, from ${money(p, 'INR')}` : ''}`}>
        <b>{d}</b>
        <small>{sub}</small>
      </button>,
    );
  }

  return (
    <div className="wgf-mv">
      <div className="wgf-mv-main">
        <div className="wgf-mv-head">
          <div>
            <h2><CalendarDays size={20} /> Monthly prices</h2>
            <div className="wgf-sub">{fromName} → {toName} · one way · {pax} traveller{pax > 1 ? 's' : ''}{params.nearby ? ' · both Goa airports' : ''}</div>
          </div>
          <label className="wgf-mv-direct">
            <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} /> Direct flights
          </label>
        </div>
        <div className="wgf-mv-bar">
          <button type="button" className="wgf-mv-nav" aria-label="Previous month" disabled={mi <= 0} onClick={() => onMonth(months[mi - 1])}><ChevronLeft size={18} /></button>
          <select value={month} onChange={(e) => onMonth(e.target.value)} aria-label="Month">
            {months.map((x) => <option key={x} value={x}>{MONTHS_LONG[Number(x.slice(5, 7)) - 1]} {x.slice(0, 4)}</option>)}
          </select>
          <button type="button" className="wgf-mv-nav" aria-label="Next month" disabled={mi < 0 || mi >= months.length - 1} onClick={() => onMonth(months[mi + 1])}><ChevronRight size={18} /></button>
          <span className="wgf-mv-prog">
            {running > 0 ? <><Loader2 size={14} className="wgf-spin" /> Checking live prices… {checked} of {list.length} days</> : `All ${list.length} days checked`}
          </span>
        </div>
        <div className="wgf-mv-grid wd">{WD.map((w) => <span key={w}>{w}</span>)}</div>
        <div className="wgf-mv-grid">{cells}</div>
        <div className="wgf-mv-note">
          Lowest one-way price for {pax > 1 ? `all ${pax} travellers` : '1 traveller'}, including taxes. Green days are the cheapest.
          Prices come from live airline searches and can change; tap a day to see its flights and the final price.
        </div>
      </div>
      <div className="wgf-mv-side">
        <div className="wgf-mv-card">
          <div className="t">{toName}</div>
          {cheapest ? (
            <>
              <div className="wgf-sub">Cheapest day{running > 0 ? ' so far' : ''}{direct ? ' (direct)' : ''}</div>
              <div className="d">{nice(cheapest[0])}</div>
              <div className="p">{money(cheapest[1], 'INR')}</div>
              <button type="button" className="wg-btn wg-btn-navy" onClick={() => onPick(cheapest[0])}><Plane size={15} /> Find flights</button>
            </>
          ) : (
            <div className="wgf-sub">{running > 0 ? 'Finding the cheapest day…' : direct ? 'No direct flights this month. Untick "Direct flights" to see all.' : 'No flights found this month.'}</div>
          )}
        </div>
      </div>
    </div>
  );
}
