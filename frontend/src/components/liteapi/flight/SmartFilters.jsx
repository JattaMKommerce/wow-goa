import { showInr } from '../../../utils/displayCurrency';
import React, { useState } from 'react';
import { Send, Sparkles } from 'lucide-react';

const SLOT_NAMES = { early: 'Early morning', morning: 'Morning', afternoon: 'Afternoon', night: 'Evening / night' };
const SORT_NAMES = { price: 'Cheapest first', duration: 'Fastest first', departure: 'Earliest first', latest: 'Latest first' };
const money = (n) => showInr(n, { approx: false });

/**
 * Reads a typed wish ("non stop morning flights under 5000 with baggage") and turns it into the
 * normal filters of the results page. Word matching on this page only: no AI service, no cost.
 * Returns { patch, sort, labels } or null when nothing was understood.
 */
export function readWish(text, { airlines = {}, goaPorts = [] } = {}) {
  const t = ` ${String(text || '').toLowerCase().replace(/[,]/g, '').replace(/\s+/g, ' ')} `;
  const patch = {};
  const labels = [];
  let sort = null;

  if (/non[- ]?stop|direct|no stops?|without stop/.test(t)) { patch.stops = [0]; labels.push('Non stop'); }
  else if (/\b(1|one) stop/.test(t)) { patch.stops = [1]; labels.push('1 stop'); }
  else if (/\b(2|two)\+? stops?/.test(t)) { patch.stops = [2]; labels.push('2+ stops'); }

  // time of day: "arriving in the evening" -> arrival, otherwise departure
  const slotOf = (s) => (/early morning|before 6|before six/.test(s) ? 'early' : /morning/.test(s) ? 'morning' : /afternoon|noon/.test(s) ? 'afternoon' : /evening|night|\blate\b/.test(s) ? 'night' : null);
  const arr = t.match(/arriv\w*( in the| by| at)? (early morning|morning|afternoon|noon|evening|night)/);
  if (arr) { const s = slotOf(arr[2]); if (s) { patch.arr = [s]; labels.push(`Arrives ${SLOT_NAMES[s].toLowerCase()}`); } }
  const depText = arr ? t.replace(arr[0], ' ') : t;
  const dep = slotOf(depText);
  if (dep && /early morning|before 6|before six|morning|afternoon|noon|evening|night|\blate\b/.test(depText)) { patch.dep = [dep]; labels.push(`${SLOT_NAMES[dep]} departure`); }

  if (/bag|luggage|check[- ]?in/.test(t)) { patch.bag = true; labels.push('Check-in baggage'); }
  if (/refund|cancel/.test(t)) { patch.refund = true; labels.push('Refundable'); }

  const hrs = t.match(/(under|below|less than|within|max|up ?to|<)\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)\b/);
  if (hrs) { patch.maxDur = Math.round(Number(hrs[2]) * 60); labels.push(`Up to ${hrs[2]} h flight`); }
  const tHrs = hrs ? t.replace(hrs[0], ' ') : t;
  const price = tHrs.match(/(under|below|less than|within|max|up ?to|budget|<)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?)\s*(k|thousand)?\b/);
  if (price) {
    const v = Number(price[2]) * (price[3] ? 1000 : 1);
    if (v >= 500) { patch.maxPrice = v; labels.push(`Up to ${money(v)}`); }
  }

  const picked = Object.entries(airlines).filter(([code, name]) => {
    const n = String(name || '').toLowerCase();
    return (n && t.includes(n)) || new RegExp(`\\b${code.toLowerCase()}\\b`).test(t);
  }).map(([code]) => code);
  if (picked.length) { patch.airlines = picked; labels.push(picked.map((c) => airlines[c] || c).join(', ')); }

  if (/mopa|\bgox\b/.test(t) && goaPorts.includes('GOX')) { patch.goa = ['GOX']; labels.push('Goa Mopa'); }
  else if (/dabolim|\bgoi\b/.test(t) && goaPorts.includes('GOI')) { patch.goa = ['GOI']; labels.push('Goa Dabolim'); }

  if (/cheap|lowest|low price|budget/.test(t)) sort = 'price';
  else if (/fast|short|quick/.test(t)) sort = 'duration';
  else if (/earliest|first flight/.test(t)) sort = 'departure';
  else if (/latest|last flight/.test(t)) sort = 'latest';
  if (sort) labels.push(SORT_NAMES[sort]);

  return labels.length ? { patch, sort, labels } : null;
}

const QUICK = [
  ['Non stop flights', 'non stop'],
  ['Flights with check-in baggage', 'with check-in baggage'],
  ['Morning departures', 'morning'],
  ['Refundable fares', 'refundable'],
  ['Evening departures', 'evening'],
  ['Fastest flights', 'fastest'],
];

/** "Smart Filters" box at the top of the filter column. */
export default function SmartFilters({ airlines, goaPorts, onApply }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }

  const run = (wish) => {
    const r = readWish(wish, { airlines, goaPorts });
    if (!r) { setMsg({ ok: false, text: 'Sorry, I could not match that. Try: "non stop morning flights under 5000".' }); return; }
    onApply(r.patch, r.sort);
    setMsg({ ok: true, text: `Applied: ${r.labels.join(' · ')}` });
  };

  return (
    <div className="wgf-smart">
      <div className="wgf-smart-head">
        <span className="wgf-smart-ic"><Sparkles size={18} /></span>
        <div><b>Smart Filters</b><small>Tell us what you want, we set the filters</small></div>
      </div>
      <form className="wgf-smart-box" onSubmit={(e) => { e.preventDefault(); if (text.trim()) run(text); }}>
        <input value={text} onChange={(e) => { setText(e.target.value); setMsg(null); }} maxLength={160}
          placeholder="Type your flight preference" aria-label="Type your flight preference, for example non stop morning flights under 5000" />
        <button type="submit" disabled={!text.trim()} aria-label="Apply"><Send size={16} /></button>
      </form>
      {msg && <div className={`wgf-smart-msg${msg.ok ? ' ok' : ''}`} role="status">{msg.text}</div>}
      <div className="wgf-smart-chips">
        {QUICK.map(([label, wish]) => (
          <button type="button" key={label} onClick={() => run(wish)}><Sparkles size={13} /> {label}</button>
        ))}
      </div>
    </div>
  );
}
