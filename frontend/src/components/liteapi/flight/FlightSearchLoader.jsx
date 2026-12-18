import React from 'react';
import { Plane } from 'lucide-react';
import { cabinName, cityOf } from './flightQuery';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };

function Stop({ code, city }) {
  return (
    <div className="wgl-stop">
      <b>{code}</b>
      {city && city !== code && <span>{city}</span>}
    </div>
  );
}

/**
 * Shown while the live flight search is running (no fixed delay: it goes away as soon as the API answers).
 * The searched route with a plane flying along it, plus the dates and travellers.
 */
export default function FlightSearchLoader({ detail }) {
  if (!detail || !detail.from || !detail.to) return null;
  const multi = Array.isArray(detail.legs) && detail.legs.length > 1;
  const stops = multi
    ? [detail.legs[0].from, ...detail.legs.map((l) => l.to)].map((p) => ({ code: p.iata, city: cityOf(p.label, p.iata) }))
    : [{ code: detail.from.iata, city: cityOf(detail.from.label, detail.from.iata) }, { code: detail.to.iata, city: cityOf(detail.to.label, detail.to.iata) }];
  const pax = (detail.adults || 1) + (detail.child_ages || []).length + (detail.infant_ages || []).length;
  const dates = multi
    ? detail.legs.map((l) => niceDate(l.date)).join(' · ')
    : `${niceDate(detail.date)}${detail.return_date ? ` – ${niceDate(detail.return_date)}` : ''}`;
  const title = multi
    ? `Searching flights: ${stops.map((s) => s.city).join(' → ')}`
    : `Searching flights from ${stops[0].city} to ${stops[1].city}${detail.return_date ? ' and back' : ''}`;

  return (
    <div className="wgl" role="status" aria-live="polite">
      <div className="wgl-route" aria-hidden="true">
        {stops.map((s, i) => (
          <React.Fragment key={`${s.code}-${i}`}>
            {i > 0 && (
              <div className="wgl-path">
                <i className="wgl-line" />
                <span className="wgl-plane" style={{ animationDelay: `${(i - 1) * 0.35}s` }}><Plane size={20} /></span>
              </div>
            )}
            <Stop code={s.code} city={s.city} />
          </React.Fragment>
        ))}
      </div>
      <div className="wgl-title">{title}</div>
      <div className="wgl-sub">{dates} · {pax} traveller{pax > 1 ? 's' : ''} · {cabinName(detail.cabin)}</div>
      <div className="wgl-bar"><i /></div>
      <div className="wgl-note">Checking live fares with the airlines. This usually takes a few seconds.</div>
    </div>
  );
}
