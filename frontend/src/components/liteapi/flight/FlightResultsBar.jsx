import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Car, Compass, Home, Hotel, MapPin, Navigation, Pencil, Plane, Sparkles, Users, X } from 'lucide-react';
import { cabinName, cityOf, currentFlightSearch } from './flightQuery';
import './flightResultsHeader.css';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };

/**
 * The middle of the compact header on the flight results page: the search in small fields
 * (From, To, Departure, Return, Travellers & Class) and "Modify Search" (phones; computers show the
 * full search bar under the header instead).
 */
// Other WOW GOA services, as small icons in the header (computers), like the service tabs on the homepage.
/** Fixed Departures icon: a plane with a small hotel at its corner (flight + hotel). */
export function FdIcon({ size = 20 }) {
  return (
    <span className="wg-fd-ic" style={{ width: size, height: size }} aria-hidden="true">
      <Plane className="p" /><Hotel className="h" />
    </span>
  );
}

export const SERVICES = [
  ['home', 'Home', Home], ['selfdrive', 'Self Drive', Car], ['craftmytrip', 'Design Your Own', Sparkles], ['packages', 'Trip Packages', Compass],
  ['flights', 'Flights', Plane], ['hotels', 'Hotels', Hotel], ['activities', 'Sightseeing', MapPin],
  ['stranger-trips', 'Stranger Trips', Users], ['fixed-departures', 'Fixed Departures', FdIcon], ['cabs', 'Taxis & Cabs', Navigation],
];

export default function FlightResultsBar({ modifyOpen, onModify, onNavigate }) {
  const [d, setD] = useState(() => currentFlightSearch());

  useEffect(() => {
    const onCurrent = (e) => { if (e.detail && e.detail.from) setD(e.detail); };
    window.addEventListener('wowgoa:flight-current', onCurrent);
    return () => window.removeEventListener('wowgoa:flight-current', onCurrent);
  }, []);

  // The header height (one row on computers, two on phones): the Modify Search panel opens just under it.
  const ref = useRef(null);
  useEffect(() => {
    const nav = ref.current && ref.current.closest('nav');
    if (!nav) return undefined;
    const set = () => document.documentElement.style.setProperty('--wgfh-h', `${Math.round(nav.getBoundingClientRect().height)}px`);
    set();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null;
    if (ro) ro.observe(nav);
    window.addEventListener('resize', set);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', set); };
  }, []);

  const multi = d && Array.isArray(d.legs) && d.legs.length > 1;
  const pax = d ? (d.adults || 1) + (d.child_ages || []).length + (d.infant_ages || []).length : 1;
  const fromCity = d ? cityOf(d.from.label, d.from.iata) : '';
  const toCity = d ? cityOf(d.to.label, d.to.iata) : '';
  const flexMonth = d && !multi && /^\d{4}-\d{2}$/.test(d.month || '') ? `${MONTH[Number(d.month.slice(5, 7)) - 1]} ${d.month.slice(0, 4)} (whole month)` : '';
  const dep = d ? (multi ? d.legs.map((l) => shortDate(l.date)).join(' · ') : (flexMonth || shortDate(d.date))) : '';
  const ret = d && !multi && d.return_date ? shortDate(d.return_date) : '';
  const route = multi ? [d.legs[0].from.iata, ...d.legs.map((l) => l.to.iata)].join(' → ') : '';

  return (
    <div className="wgfh" ref={ref}>
      {onNavigate && (
        <nav className="wgfh-services" aria-label="WOW GOA services">
          {SERVICES.map(([id, label, Icon]) => (
            <button type="button" key={id} title={label} className={id === 'flights' ? 'on' : ''} aria-current={id === 'flights' ? 'page' : undefined}
              onClick={() => { if (id === 'home' || id === 'fixed-departures') { window.location.assign(id === 'home' ? '/' : '/fixed-departures'); return; } if (id !== 'flights') { onNavigate(id); window.scrollTo({ top: 0 }); } }}>
              <Icon size={20} /><span>{label}</span>
            </button>
          ))}
        </nav>
      )}
      {d && (
        <button type="button" className="wgfh-fields" onClick={onModify} aria-label="Modify search" aria-expanded={modifyOpen}>
          {multi ? (
            <span className="wgfh-f wide"><small>Multi City</small><b>{route}</b></span>
          ) : (
            <>
              <span className="wgfh-f"><small>From</small><b>{fromCity} <em>{d.from.iata}</em></b></span>
              <ArrowRight size={15} className="wgfh-arrow" />
              <span className="wgfh-f"><small>To</small><b>{toCity} <em>{d.to.iata}</em></b></span>
            </>
          )}
          <span className="wgfh-f"><small>Departure</small><b>{dep}</b></span>
          {!multi && <span className="wgfh-f"><small>Return</small><b className={ret ? '' : 'muted'}>{ret || 'One way'}</b></span>}
          <span className="wgfh-f trav"><small>Travellers &amp; Class</small><b>{pax} Traveller{pax > 1 ? 's' : ''}, {cabinName(d.cabin)}</b></span>
          {/* phones: one short line */}
          <span className="wgfh-mini">
            <b>{multi ? route : `${d.from.iata} → ${d.to.iata}`}</b>
            <span>{multi ? `${d.legs.length} flights` : flexMonth || `${shortDate(d.date)}${ret ? ` – ${ret}` : ''}`} · {pax} trav. · {cabinName(d.cabin)}</span>
          </span>
        </button>
      )}
      <button type="button" className={`wgfh-modify${modifyOpen ? ' on' : ''}`} onClick={onModify} aria-expanded={modifyOpen}>
        {modifyOpen ? <X size={15} /> : <Pencil size={14} />}
        <span>{modifyOpen ? 'Close' : 'Modify Search'}</span>
      </button>
    </div>
  );
}
