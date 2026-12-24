import React, { useEffect, useState } from 'react';
import { PlaneLanding, PlaneTakeoff } from 'lucide-react';
import * as api from '../../../services/api';
import { money } from '../../hotelbeds/hotelbedsUi';
import { todayIso } from './flightQuery';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (s) => { const d = new Date(`${s}T00:00:00`); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const inDays = (n) => { const d = new Date(`${todayIso()}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * "Flights from Goa / to Goa": popular cities, tap one to search it (both Goa airports, 1 adult, economy).
 * A price shows only when a real search found it in the last few hours (never a made-up price).
 * onPick(detail): the flight search to run (same shape as the hero search box sends).
 */
export default function PopularRoutes({ onPick }) {
  const [res, setRes] = useState(null);
  const [dir, setDir] = useState('from_goa');
  useEffect(() => {
    let on = true;
    Promise.resolve(api.liteapiFlightRoutes()).then((r) => { if (on) setRes(r && r.success ? r : { success: false }); }).catch(() => on && setRes({ success: false }));
    return () => { on = false; };
  }, []);
  if (!res || !res.success) return null;
  const rows = res[dir] || [];

  const pick = (r) => {
    const goa = dir === 'from_goa' ? (r.from || 'GOI') : (r.to || 'GOI');
    const goaPt = { iata: goa, label: `Goa (${goa})` };
    const cityPt = { iata: r.code, label: `${r.city} (${r.code})` };
    const date = r.date && r.date >= todayIso() ? r.date : inDays(7);
    onPick({
      from: dir === 'from_goa' ? goaPt : cityPt, to: dir === 'from_goa' ? cityPt : goaPt,
      date, return_date: '', adults: 1, child_ages: [], infant_ages: [], cabin: 'ECONOMY', nearby: true,
    });
  };

  return (
    <div className="wgf-routes">
      <div className="wgf-routes-head">
        <div>
          <h2>Popular flights {dir === 'from_goa' ? 'from' : 'to'} Goa</h2>
          <div className="wgf-sub">Tap a city to see live flights. We search both Goa airports (Dabolim and Mopa).</div>
        </div>
        <div className="wgf-routes-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={dir === 'from_goa'} className={dir === 'from_goa' ? 'on' : ''} onClick={() => setDir('from_goa')}><PlaneTakeoff size={15} /> From Goa</button>
          <button type="button" role="tab" aria-selected={dir === 'to_goa'} className={dir === 'to_goa' ? 'on' : ''} onClick={() => setDir('to_goa')}><PlaneLanding size={15} /> To Goa</button>
        </div>
      </div>
      <div className="wgf-routes-grid">
        {rows.map((r) => (
          <button type="button" key={r.code} className="wgf-route" onClick={() => pick(r)}>
            <span className="rt">
              <b>{dir === 'from_goa' ? `Goa → ${r.city}` : `${r.city} → Goa`}</b>
              <small>{dir === 'from_goa' ? `${r.from || 'GOI / GOX'} → ${r.code}` : `${r.code} → ${r.to || 'GOI / GOX'}`}{r.intl ? ' · International' : ''}</small>
            </span>
            {r.price
              ? <span className="pr"><small>from</small><b>{money(r.price, 'INR')}</b><small>{short(r.date)}</small></span>
              : <span className="pr none">See flights</span>}
          </button>
        ))}
      </div>
      <div className="wgf-routes-note">
        Prices are the lowest one-way fares (1 adult, economy) that searches on our site found in the last {res.max_age_hours || 3} hours. Fares change often; you see the live price after you tap.
      </div>
    </div>
  );
}
