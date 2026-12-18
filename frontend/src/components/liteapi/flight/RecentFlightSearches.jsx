import React, { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { cityOf, recentFlights } from './flightQuery';

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTH[d.getMonth()]}`; };

/** "Recent searches" chips in the hero's flight search (up to 3): one click searches again. No searches yet: fallback. */
export default function RecentFlightSearches({ onPick, fallback = null }) {
  const [list, setList] = useState(() => recentFlights());
  useEffect(() => {
    const upd = () => setList(recentFlights());
    window.addEventListener('wowgoa:flight-recent', upd);
    return () => window.removeEventListener('wowgoa:flight-recent', upd);
  }, []);
  if (!list.length) return fallback;
  return (
    <div className="hero-recent" aria-label="Recent flight searches">
      <span className="hero-recent-label"><History size={14} /> Recent searches</span>
      {list.slice(0, 3).map((d) => {
        const multi = Array.isArray(d.legs) && d.legs.length > 1;
        const pax = (d.adults || 1) + (d.child_ages || []).length + (d.infant_ages || []).length;
        const route = multi ? [d.legs[0].from.iata, ...d.legs.map((l) => l.to.iata)].join(' → ') : `${d.from.iata} → ${d.to.iata}${d.return_date ? ` → ${d.from.iata}` : ''}`;
        return (
          <button type="button" key={`${route}-${d.date}-${d.return_date || ''}-${pax}`} className="hero-recent-chip" onClick={() => onPick(d)}
            title={`${cityOf(d.from.label, d.from.iata)} to ${cityOf(d.to.label, d.to.iata)}`}>
            <b>{route}</b>
            <span>{short(d.date)}{d.return_date ? ` – ${short(d.return_date)}` : ''} · {pax} trav.</span>
          </button>
        );
      })}
    </div>
  );
}
