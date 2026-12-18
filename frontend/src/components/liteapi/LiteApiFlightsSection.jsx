import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Moon, Plane, SlidersHorizontal, Sun, Sunrise, Sunset, X } from 'lucide-react';
import FetchingLoader from './FetchingLoader';
import StaffBookingNotice from './StaffBookingNotice';
import * as api from '../../services/api';
import FareSelectPanel from './flight/FareSelectPanel';
import FlightCheckout from './flight/FlightCheckout';
import FlightConfirmation from './flight/FlightConfirmation';
import './flight/flight.css';
import { money } from '../hotelbeds/hotelbedsUi';
import { dayShift, dur, hhmm, legGroups } from './flightUi';

const CABINS = [['ECONOMY', 'Economy'], ['PREMIUM_ECONOMY', 'Premium Economy'], ['BUSINESS', 'Business'], ['FIRST', 'First']];
const GOA_AIRPORTS = ['GOI', 'GOX']; // Dabolim, Mopa: every flight must start or end in Goa
const GOA_NAMES = { GOI: 'Goa Dabolim (GOI)', GOX: 'Goa Mopa (GOX)' };
const PAGE = 15;
const SLOTS = [
  ['early', 'Before 6 AM', 0, 6, Sunrise],
  ['morning', '6 AM – 12 PM', 6, 12, Sun],
  ['afternoon', '12 PM – 6 PM', 12, 18, Sunset],
  ['night', 'After 6 PM', 18, 24, Moon],
];
const EMPTY_FILTERS = { stops: [], dep: [], arr: [], airlines: [], goa: [], via: [], bag: false, refund: false, maxPrice: null, maxDur: null };
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const hourOf = (iso) => Number(String(iso || '').slice(11, 13)) || 0;
const slotOf = (iso) => (SLOTS.find(([, , a, b]) => hourOf(iso) >= a && hourOf(iso) < b) || SLOTS[0])[0];
const maxStops = (j) => Math.max(...j.legs.map((l) => l.stops));
const stopKey = (j) => Math.min(2, maxStops(j));
const totalMin = (j) => j.legs.reduce((s, l) => s + l.minutes, 0);
const longestLeg = (j) => Math.max(...j.legs.map((l) => l.minutes));
const goaPorts = (j) => [...new Set(j.legs.flatMap((l) => [l.from, l.to]).filter((c) => GOA_AIRPORTS.includes(c)))];
const vias = (j) => [...new Set(j.legs.flatMap((l) => l.via || []))];
const cityOf = (label, code) => (String(label || '').replace(/\s*\([A-Z]{3}\)\s*$/, '').trim() || code);
const addDaysIso = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayLabel = (iso) => { const d = new Date(`${iso}T00:00:00`); return `${WEEKDAY[d.getDay()]}, ${MONTH[d.getMonth()]} ${d.getDate()}`; };
const niceDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };
const minsBetween = (a, b) => Math.round((new Date(String(b).slice(0, 19)) - new Date(String(a).slice(0, 19))) / 60000);

// Results link <-> search: from, to, date, ret, ad, ca (child ages), ia (infant ages), cabin, fn / tn (city names), legs (multi-city).
const toQuery = (d) => {
  const q = new URLSearchParams();
  q.set('from', d.from.iata); q.set('to', d.to.iata); q.set('date', d.date);
  if (d.return_date) q.set('ret', d.return_date);
  q.set('ad', String(d.adults || 1));
  if ((d.child_ages || []).length) q.set('ca', d.child_ages.join('.'));
  if ((d.infant_ages || []).length) q.set('ia', d.infant_ages.join('.'));
  if (d.cabin && d.cabin !== 'ECONOMY') q.set('cabin', d.cabin);
  q.set('fn', cityOf(d.from.label, d.from.iata)); q.set('tn', cityOf(d.to.label, d.to.iata));
  if (Array.isArray(d.legs) && d.legs.length > 1) q.set('legs', d.legs.map((l) => `${l.from.iata}.${l.to.iata}.${l.date}`).join('_'));
  return q.toString();
};
const fromQuery = (search) => {
  const q = new URLSearchParams(search || '');
  const code = (v) => (/^[A-Za-z]{3}$/.test(v || '') ? v.toUpperCase() : '');
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  const from = code(q.get('from')); const to = code(q.get('to')); const date = day(q.get('date'));
  if (!from || !to || !date) return null;
  const nums = (v) => String(v || '').split('.').filter((x) => x !== '').map(Number).filter((n) => Number.isFinite(n)).slice(0, 6);
  const name = (v, c) => `${String(v || c).replace(/[^\p{L} .'-]/gu, '').slice(0, 40) || c} (${c})`;
  const legs = String(q.get('legs') || '').split('_').filter(Boolean).slice(0, 4).map((x) => {
    const [a, b, dt] = x.split('.');
    return code(a) && code(b) && day(dt) ? { from: { iata: code(a), label: `${code(a)} (${code(a)})` }, to: { iata: code(b), label: `${code(b)} (${code(b)})` }, date: dt } : null;
  }).filter(Boolean);
  return {
    from: { iata: from, label: name(q.get('fn'), from) }, to: { iata: to, label: name(q.get('tn'), to) },
    date: date < todayIso() ? todayIso() : date, return_date: day(q.get('ret')),
    adults: Math.min(6, Math.max(1, Number(q.get('ad')) || 1)), child_ages: nums(q.get('ca')), infant_ages: nums(q.get('ia')),
    cabin: CABINS.some(([k]) => k === q.get('cabin')) ? q.get('cabin') : 'ECONOMY',
    ...(legs.length > 1 ? { legs } : {}),
  };
};

// One leg on a flight card: logo, airline, times, duration, stops.
function LegRow({ leg, label }) {
  return (
    <div className="wgf-leg">
      {label && <div className="wgf-leg-label">{label}</div>}
      <div className="wgf-air">
        {leg.logo ? <img src={leg.logo} alt="" width={32} height={32} onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Plane size={24} className="text-muted" />}
        <div><div className="wgf-air-name">{leg.airline}</div><div className="wgf-air-no">{leg.flight_no}</div></div>
      </div>
      <div className="wgf-time"><b>{hhmm(leg.depart)}</b><span className={GOA_AIRPORTS.includes(leg.from) ? 'goa' : ''}>{leg.from}</span></div>
      <div className="wgf-dur">
        <span>{dur(leg.minutes)}</span>
        <i />
        <span className={leg.stops === 0 ? 'ok' : 'warn'}>{leg.stops === 0 ? 'Non stop' : `${leg.stops} stop${leg.stops > 1 ? 's' : ''}${leg.via.length ? ` · ${leg.via.join(', ')}` : ''}`}</span>
      </div>
      <div className="wgf-time"><b>{hhmm(leg.arrive)}{dayShift(leg.depart, leg.arrive) && <sup>{dayShift(leg.depart, leg.arrive)} DAY</sup>}</b><span className={GOA_AIRPORTS.includes(leg.to) ? 'goa' : ''}>{leg.to}</span></div>
    </div>
  );
}

// "Flight details": every segment with airport names and the waiting time between connections.
function SegmentDetails({ journey, multi }) {
  const { list } = legGroups(journey.segments);
  return (
    <div className="wgf-details">
      {list.map((segs, gi) => (
        <div key={gi} className="mb-2">
          {list.length > 1 && <div className="wgf-leg-label mb-1">{multi ? `Flight ${gi + 1}` : (gi === 0 ? 'Onward' : 'Return')}</div>}
          {segs.map((s, i) => (
            <React.Fragment key={`${gi}-${i}`}>
              {i > 0 && <div className="wgf-layover">Change of plane · {dur(minsBetween(segs[i - 1].arrive, s.depart))} layover in {segs[i - 1].to_name || s.from}</div>}
              <div className="wgf-seg">
                <div className="wgf-seg-air">{s.airline} · {s.flight_no}{s.operated_by ? <span className="text-muted"> (operated by {s.operated_by})</span> : null}</div>
                <div className="wgf-seg-row">
                  <div><b>{hhmm(s.depart)}</b> {s.from}<div className="text-muted small">{niceDate(String(s.depart).slice(0, 10))} · {s.from_name}</div></div>
                  <div className="text-muted small text-center">{dur(s.minutes)}</div>
                  <div className="text-end"><b>{hhmm(s.arrive)}</b> {s.to}<div className="text-muted small">{niceDate(String(s.arrive).slice(0, 10))} · {s.to_name}</div></div>
                </div>
              </div>
            </React.Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

function FlightCard({ j, q, onView, i = 0 }) {
  const [more, setMore] = useState(false);
  const o = j.offers[0];
  const pax = q.adults + q.children + q.infants;
  const multi = q.trip === 'multi';
  return (
    <div className="wgf-card" style={{ '--i': Math.min(i, 12) }}>
      <div className="wgf-card-main">
        <div className="wgf-legs">
          {j.legs.map((l, i) => <LegRow key={i} leg={l} label={multi ? `Flight ${i + 1}` : (j.legs.length > 1 ? (i === 0 ? 'Onward' : 'Return') : '')} />)}
        </div>
        <div className="wgf-price">
          <div className="wgf-amount">{money(j.price, j.currency || 'INR')}</div>
          <div className="wgf-per">{pax > 1 ? `total for ${pax} travellers` : 'per adult'}</div>
          <button type="button" className="wg-btn wg-btn-navy wg-btn-sm" onClick={() => onView(j)}>Select flight</button>
        </div>
      </div>
      <div className="wgf-card-foot">
        <span><Briefcase size={13} /> {o.checked_kg ? `${o.checked_kg} kg check-in` : 'Cabin bag only'}{o.cabin_kg ? ` · ${o.cabin_kg} kg cabin` : ''}</span>
        <span className={o.refundable ? 'ok' : 'bad'}>{o.refundable ? 'Refundable (fee may apply)' : 'Non-refundable'}</span>
        {o.seats_left != null && o.seats_left > 0 && o.seats_left <= 5 && <span className="bad">Only {o.seats_left} seat{o.seats_left > 1 ? 's' : ''} left</span>}
        {j.offers.length > 1 && <span>{j.offers.length} fare options</span>}
        <button type="button" className="wg-link wgf-more" onClick={() => setMore((x) => !x)}>
          Flight details {more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>
      {more && <SegmentDetails journey={j} multi={multi} />}
    </div>
  );
}

function FilterGroup({ title, children, open: startOpen = true }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="wgf-fgroup">
      <button type="button" className="wgf-fhead" onClick={() => setOpen((x) => !x)}>{title} {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
      {open && <div className="wgf-fbody">{children}</div>}
    </div>
  );
}

function Check({ on, onChange, label, count, extra }) {
  return (
    <label className="wgf-check">
      <input type="checkbox" checked={on} onChange={onChange} />
      <span className="lbl">{label}</span>
      {extra && <span className="extra">{extra}</span>}
      {count != null && <span className="cnt">{count}</span>}
    </label>
  );
}

/**
 * Flight results page (MakeMyTrip style): date strip, filters on the left, sort boxes and flight cards.
 * Live flights from Nuitee (LiteAPI); the search box is the Flights tab in the hero at the top of the page.
 */
export default function LiteApiFlightsSection() {
  const [enabled, setEnabled] = useState(null);
  const [canBook, setCanBook] = useState(false);
  const [staffBooking, setStaffBooking] = useState(''); // '' | 'staff' (real) | 'dummy' (simulated)
  const [state, setState] = useState({ loading: false, error: '', data: null });
  const [labels, setLabels] = useState({ from: '', to: '' });
  const [sort, setSort] = useState('price');
  const [f, setF] = useState(EMPTY_FILTERS);
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState(null);
  const [showFilters, setShowFilters] = useState(false); // phones: filters open / closed
  const [view, setView] = useState('results'); // results | checkout | done
  const [ver, setVer] = useState(null);         // fare re-checked by Nuitee (checkout input)
  const [booked, setBooked] = useState(null);   // booking result (confirmation page)
  const lastDetail = useRef(null);
  const datesRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const check = () => api.liteapiStatus().then((s) => {
      if (cancelled) return;
      setEnabled(Boolean(s && s.success && s.configured));
      setCanBook(Boolean(s && s.success && s.booking_enabled));
      setStaffBooking(s && s.success && s.booking_enabled && ['staff', 'dummy', 'demo'].includes(s.booking_mode) ? s.booking_mode : '');
    });
    check();
    // Staff-only booking depends on who is logged in: check again when the user comes back to the tab.
    window.addEventListener('focus', check);
    return () => { cancelled = true; window.removeEventListener('focus', check); };
  }, []);

  const runSearch = (params) => {
    const points = Array.isArray(params.legs) ? params.legs.flatMap((l) => [l.from, l.to]) : [params.from, params.to];
    if (!points.some((c) => GOA_AIRPORTS.includes(c))) {
      setState({ loading: false, error: 'We only offer flights to or from Goa. Choose Goa (GOI Dabolim or GOX Mopa) as From or To.', data: null });
      return;
    }
    setState({ loading: true, error: '', data: null });
    setShown(PAGE); setF(EMPTY_FILTERS); setSort('price');
    api.liteapiFlightSearch(params).then((res) => {
      if (!res.success) setState({ loading: false, error: res.error || 'Could not search flights.', data: null });
      else setState({ loading: false, error: '', data: res });
    });
  };
  // Search sent from the hero's Flights tab (now, or one sent just before this section appeared).
  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  const applyRef = useRef(null);
  useEffect(() => {
    const apply = (d) => {
      if (!d || !d.from || !d.to) return;
      window.__wowgoaFlightSearch = null;
      lastDetail.current = d;
      setView('results'); setOpen(null); setVer(null); setBooked(null);
      // Shareable results link: /flights?from=GOI&to=BOM&date=…
      setTimeout(() => {
        try {
          const qs = toQuery(d);
          if (qs) window.history.replaceState({ ...(window.history.state || {}), wgResults: true, wgFlightView: 'results' }, '', `${window.location.pathname}?${qs}`);
        } catch (e) { /* ignore */ }
      }, 0);
      setLabels({ from: cityOf(d.from.label, d.from.iata), to: cityOf(d.to.label, d.to.iata) });
      const ages = (v, lo, hi, def) => (Array.isArray(v) ? v : []).slice(0, 6).map((a) => {
        const n = Number(a);
        return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : def;
      });
      const kids = ages(d.child_ages, 2, 11, 6);
      const babies = ages(d.infant_ages, 0, 1, 1);
      const cab = CABINS.some(([k]) => k === d.cabin) ? d.cabin : 'ECONOMY';
      const multi = Array.isArray(d.legs) && d.legs.length > 1
        ? d.legs.map((l) => ({ from: l.from && l.from.iata, to: l.to && l.to.iata, date: l.date }))
        : null;
      runSearchRef.current({
        from: d.from.iata, to: d.to.iata, date: d.date, return_date: multi ? '' : (d.return_date || ''),
        adults: d.adults || 1, cabin: cab, child_ages: kids, infant_ages: babies, ...(multi ? { legs: multi } : {}),
      });
    };
    applyRef.current = apply;
    const onEvt = (e) => apply(e.detail);
    window.addEventListener('wowgoa:flight-search', onEvt);
    if (window.__wowgoaFlightSearch) apply(window.__wowgoaFlightSearch);
    else {
      const fromUrl = fromQuery(window.location.search);
      if (fromUrl) {
        setTimeout(() => window.dispatchEvent(new CustomEvent('wowgoa:flight-search-sync', { detail: fromUrl })), 0);
        apply(fromUrl);
      }
    }
    // Browser Back from the checkout / confirmation returns to the results.
    const onPop = (e) => { if (!e.state || e.state.wgFlightView !== 'checkout') setView((v) => (v === 'results' ? v : 'results')); };
    window.addEventListener('popstate', onPop);
    return () => { window.removeEventListener('wowgoa:flight-search', onEvt); window.removeEventListener('popstate', onPop); };
  }, []);

  // Date strip: search the same trip on another day (the return date moves by the same number of days).
  const searchOnDate = (iso) => {
    const d = lastDetail.current;
    if (!d || !applyRef.current) return;
    const shift = Math.round((new Date(`${iso}T00:00:00`) - new Date(`${d.date}T00:00:00`)) / 86400000);
    const next = { ...d, date: iso, return_date: d.return_date ? addDaysIso(d.return_date, shift) : '' };
    window.dispatchEvent(new CustomEvent('wowgoa:flight-dates', { detail: { date: next.date, return_date: next.return_date } }));
    applyRef.current(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const box = datesRef.current;
    const on = box && box.querySelector('.wgf-date.on');
    if (box && on && box.scrollWidth > box.clientWidth) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }, [state.data]);

  const all = (state.data && state.data.journeys) || [];
  const stats = useMemo(() => {
    const c = { stops: [0, 0, 0], dep: {}, arr: {}, airlines: {}, airMin: {}, goa: {}, via: {}, bag: 0, refund: 0 };
    let minP = Infinity; let maxP = 0; let maxD = 0; let minD = Infinity;
    all.forEach((j) => {
      c.stops[stopKey(j)] += 1;
      const s1 = slotOf(j.legs[0].depart); c.dep[s1] = (c.dep[s1] || 0) + 1;
      const s2 = slotOf(j.legs[0].arrive); c.arr[s2] = (c.arr[s2] || 0) + 1;
      Object.keys(j.airlines).forEach((a) => { c.airlines[a] = (c.airlines[a] || 0) + 1; c.airMin[a] = Math.min(c.airMin[a] ?? Infinity, j.price); });
      goaPorts(j).forEach((g) => { c.goa[g] = (c.goa[g] || 0) + 1; });
      vias(j).forEach((v) => { c.via[v] = (c.via[v] || 0) + 1; });
      if (j.offers[0].checked_kg || j.offers[0].has_checked_bag) c.bag += 1;
      if (j.offers.some((o) => o.refundable)) c.refund += 1;
      minP = Math.min(minP, j.price); maxP = Math.max(maxP, j.price);
      minD = Math.min(minD, longestLeg(j)); maxD = Math.max(maxD, longestLeg(j));
    });
    return { ...c, minP: Number.isFinite(minP) ? Math.floor(minP) : 0, maxP: Math.ceil(maxP), minD: Number.isFinite(minD) ? minD : 0, maxD };
  }, [all]);

  const toggle = (key, v) => setF((x) => ({ ...x, [key]: x[key].includes(v) ? x[key].filter((y) => y !== v) : [...x[key], v] }));
  const nApplied = f.stops.length + f.dep.length + f.arr.length + f.airlines.length + f.goa.length + f.via.length
    + (f.bag ? 1 : 0) + (f.refund ? 1 : 0) + (f.maxPrice != null ? 1 : 0) + (f.maxDur != null ? 1 : 0);

  const filtered = useMemo(() => all.filter((j) => (
    (!f.stops.length || f.stops.includes(stopKey(j)))
    && (!f.dep.length || f.dep.includes(slotOf(j.legs[0].depart)))
    && (!f.arr.length || f.arr.includes(slotOf(j.legs[0].arrive)))
    && (!f.airlines.length || Object.keys(j.airlines).some((a) => f.airlines.includes(a)))
    && (!f.goa.length || goaPorts(j).every((g) => f.goa.includes(g)))
    && (!f.via.length || vias(j).some((v) => f.via.includes(v)))
    && (!f.bag || j.offers[0].checked_kg || j.offers[0].has_checked_bag)
    && (!f.refund || j.offers.some((o) => o.refundable))
    && (f.maxPrice == null || j.price <= f.maxPrice)
    && (f.maxDur == null || longestLeg(j) <= f.maxDur)
  )), [all, f]);

  const SORTS = {
    price: ['Cheapest', (a, b) => a.price - b.price],
    duration: ['Fastest', (a, b) => totalMin(a) - totalMin(b) || a.price - b.price],
    nonstop: ['Non Stop First', (a, b) => maxStops(a) - maxStops(b) || a.price - b.price],
    departure: ['Earliest', (a, b) => String(a.legs[0].depart).localeCompare(String(b.legs[0].depart))],
    latest: ['Latest', (a, b) => String(b.legs[0].depart).localeCompare(String(a.legs[0].depart))],
  };
  const list = useMemo(() => [...filtered].sort(SORTS[sort][1]), [filtered, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestFor = (k) => (filtered.length ? [...filtered].sort(SORTS[k][1])[0] : null);

  if (!enabled) return null;
  const q = state.data;
  const fromCity = labels.from || (q && q.from);
  const toCity = labels.to || (q && q.to);
  const title = q && (q.trip === 'multi'
    ? `Multi-city flights: ${[q.legs_req[0].from, ...q.legs_req.map((l) => l.to)].join(' → ')}`
    : `Flights from ${fromCity} to ${toCity}${q.trip === 'round' ? ' and back' : ''}`);
  const cabinName = q && (CABINS.find(([k]) => k === q.cabin) || CABINS[0])[1];
  const pax = q ? q.adults + q.children + q.infants : 1;

  // 7 days around the searched date (never before today)
  const strip = q && q.trip !== 'multi' ? (() => {
    const start = [addDaysIso(q.date, -3), todayIso()].sort()[1];
    return Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
  })() : [];

  const filterPanel = q && (
    <aside className="wgf-filters">
      <div className="wgf-fhead-row">
        <b><SlidersHorizontal size={16} /> Filters</b>
        {nApplied > 0 && <button type="button" className="wgf-clear" onClick={() => setF(EMPTY_FILTERS)}>Clear all ({nApplied})</button>}
      </div>

      <FilterGroup title="Popular Filters">
        <Check on={f.stops.length === 1 && f.stops[0] === 0} onChange={() => setF((x) => ({ ...x, stops: x.stops.length === 1 && x.stops[0] === 0 ? [] : [0] }))} label="Non Stop" count={stats.stops[0]} />
        <Check on={f.bag} onChange={() => setF((x) => ({ ...x, bag: !x.bag }))} label="Check-in baggage included" count={stats.bag} />
        <Check on={f.refund} onChange={() => setF((x) => ({ ...x, refund: !x.refund }))} label="Refundable fares" count={stats.refund} />
        {Object.keys(stats.airlines).slice(0, 2).map((a) => (
          <Check key={a} on={f.airlines.includes(a)} onChange={() => toggle('airlines', a)} label={(q.airlines || {})[a] || a} count={stats.airlines[a]} />
        ))}
      </FilterGroup>

      <FilterGroup title="Stops">
        <div className="wgf-chips">
          {[[0, 'Non Stop'], [1, '1 Stop'], [2, '2+ Stops']].filter(([k]) => stats.stops[k] > 0).map(([k, l]) => (
            <button type="button" key={k} className={`wgf-chip${f.stops.includes(k) ? ' on' : ''}`} onClick={() => toggle('stops', k)}>{l} ({stats.stops[k]})</button>
          ))}
        </div>
      </FilterGroup>

      <FilterGroup title={`Departure from ${q.trip === 'multi' ? q.legs_req[0].from : fromCity}`}>
        <div className="wgf-slots">
          {SLOTS.map(([k, l, , , Icon]) => (
            <button type="button" key={k} disabled={!stats.dep[k]} className={`wgf-slot${f.dep.includes(k) ? ' on' : ''}`} onClick={() => toggle('dep', k)}>
              <Icon size={18} /><span>{l}</span><small>{stats.dep[k] || 0}</small>
            </button>
          ))}
        </div>
      </FilterGroup>

      <FilterGroup title={`Arrival at ${q.trip === 'multi' ? q.legs_req[0].to : toCity}`} open={false}>
        <div className="wgf-slots">
          {SLOTS.map(([k, l, , , Icon]) => (
            <button type="button" key={k} disabled={!stats.arr[k]} className={`wgf-slot${f.arr.includes(k) ? ' on' : ''}`} onClick={() => toggle('arr', k)}>
              <Icon size={18} /><span>{l}</span><small>{stats.arr[k] || 0}</small>
            </button>
          ))}
        </div>
      </FilterGroup>

      {stats.maxP > stats.minP && (
        <FilterGroup title={q.trip === 'oneway' && pax === 1 ? 'One Way Price' : 'Price'}>
          <input type="range" className="form-range" min={stats.minP} max={stats.maxP} step={50}
            value={f.maxPrice ?? stats.maxP} onChange={(e) => { const v = Number(e.target.value); setF((x) => ({ ...x, maxPrice: v >= stats.maxP ? null : v })); }} />
          <div className="wgf-range"><span>{money(stats.minP, 'INR')}</span><b>Up to {money(f.maxPrice ?? stats.maxP, 'INR')}</b></div>
        </FilterGroup>
      )}

      {stats.maxD > stats.minD && (
        <FilterGroup title="Flight Duration" open={false}>
          <input type="range" className="form-range" min={stats.minD} max={stats.maxD} step={5}
            value={f.maxDur ?? stats.maxD} onChange={(e) => { const v = Number(e.target.value); setF((x) => ({ ...x, maxDur: v >= stats.maxD ? null : v })); }} />
          <div className="wgf-range"><span>{dur(stats.minD)}</span><b>Up to {dur(f.maxDur ?? stats.maxD)}</b></div>
        </FilterGroup>
      )}

      <FilterGroup title="Airlines">
        {Object.keys(stats.airlines).sort((a, b) => stats.airMin[a] - stats.airMin[b]).map((a) => (
          <Check key={a} on={f.airlines.includes(a)} onChange={() => toggle('airlines', a)} label={(q.airlines || {})[a] || a} extra={money(stats.airMin[a], 'INR')} count={stats.airlines[a]} />
        ))}
      </FilterGroup>

      {Object.keys(stats.goa).length > 1 && (
        <FilterGroup title="Goa Airport">
          {Object.keys(stats.goa).map((g) => (
            <Check key={g} on={f.goa.includes(g)} onChange={() => toggle('goa', g)} label={GOA_NAMES[g]} count={stats.goa[g]} />
          ))}
        </FilterGroup>
      )}

      {Object.keys(stats.via).length > 0 && (
        <FilterGroup title="Layover Airports" open={false}>
          {Object.keys(stats.via).sort().map((v) => (
            <Check key={v} on={f.via.includes(v)} onChange={() => toggle('via', v)} label={v} count={stats.via[v]} />
          ))}
        </FilterGroup>
      )}
    </aside>
  );

  const goCheckout = (res) => {
    setVer(res); setOpen(null); setView('checkout');
    try { window.history.pushState({ ...(window.history.state || {}), wgResults: true, wgFlightView: 'checkout' }, '', window.location.href); } catch (e) { /* ignore */ }
  };
  const backToResults = () => {
    if (window.history.state && window.history.state.wgFlightView === 'checkout') window.history.back();
    else setView('results');
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 30);
  };
  const onBooked = (res) => {
    setBooked(res); setView('done');
    try { window.history.replaceState({ ...(window.history.state || {}), wgResults: true, wgFlightView: 'done' }, '', window.location.href); } catch (e) { /* ignore */ }
  };

  if (view === 'checkout' && ver && q) {
    return <section id="live-flights" className="wgf"><FlightCheckout ver={ver} query={q} demo={staffBooking === 'demo'} onBack={backToResults} onBooked={onBooked} /></section>;
  }
  if (view === 'done' && booked) {
    return <section id="live-flights" className="wgf"><FlightConfirmation result={booked} onNewSearch={() => { setView('results'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} /></section>;
  }

  return (
    <section id="live-flights" className="wgf container-xl mt-2 mb-4" style={{ scrollMarginTop: 80 }}>
      {staffBooking && <StaffBookingNotice mode={staffBooking} />}

      {state.loading && (
        <>
          <FetchingLoader kind="flights" note="Checking airlines for the best fares. This can take up to 20 seconds." />
          <div className="wgf-layout mt-3" aria-hidden="true">
            <div className="wgf-side"><div className="wgf-filters">{[0, 1, 2, 3].map((k) => <div key={k} className="wgf-skel my-3" style={{ height: k ? 64 : 22 }} />)}</div></div>
            <div>
              <div className="wgf-skel mb-3" style={{ height: 54, borderRadius: 14 }} />
              {[0, 1, 2, 3].map((k) => (
                <div key={k} className="wgf-skel-card">
                  <div className="d-flex gap-2 align-items-center"><div className="wgf-skel" style={{ width: 34, height: 34, borderRadius: 10 }} /><div className="flex-grow-1"><div className="wgf-skel mb-2" style={{ height: 13 }} /><div className="wgf-skel" style={{ height: 10, width: '60%' }} /></div></div>
                  <div><div className="wgf-skel mb-2" style={{ height: 18 }} /><div className="wgf-skel" style={{ height: 10, width: '40%', margin: '0 auto' }} /></div>
                  <div><div className="wgf-skel mb-2" style={{ height: 22 }} /><div className="wgf-skel" style={{ height: 30, borderRadius: 999 }} /></div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      {!state.loading && state.error && <div className="wg-alert wg-alert-bad mt-3">{state.error}</div>}
      {!state.loading && !state.error && !state.data && (
        <div className="wgf-empty">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>Live flights to and from Goa</h2>
          <div className="small text-muted">Choose From, To and dates in the search box above, then press <b>Search Flights</b>. Results show here.</div>
        </div>
      )}

      {!state.loading && q && (
        <>
          {strip.length > 0 && (
            <div className="wgf-dates" ref={datesRef}>
              <button type="button" className="wgf-dates-arrow" aria-label="Earlier dates" disabled={strip[0] <= todayIso()} onClick={() => searchOnDate([addDaysIso(q.date, -1), todayIso()].sort()[1])}><ChevronLeft size={18} /></button>
              {strip.map((d) => (
                <button type="button" key={d} className={`wgf-date${d === q.date ? ' on' : ''}`} onClick={() => d !== q.date && searchOnDate(d)}>
                  <span>{dayLabel(d)}</span>
                  <b>{d === q.date && all.length ? money(all[0].price, 'INR') : 'View fares'}</b>
                </button>
              ))}
              <button type="button" className="wgf-dates-arrow" aria-label="Later dates" onClick={() => searchOnDate(addDaysIso(q.date, 1))}><ChevronRight size={18} /></button>
            </div>
          )}

          <div className="wgf-layout">
            <div className={`wgf-side${showFilters ? ' show' : ''}`}>{filterPanel}</div>

            <div className="wgf-main">
              <div className="wgf-title-row">
                <div>
                  <h2 className="wgf-title">{title}</h2>
                  <div className="wgf-sub">
                    {q.trip === 'multi' ? q.legs_req.map((l) => niceDate(l.date)).join(' · ') : `${niceDate(q.date)}${q.return_date ? ` – ${niceDate(q.return_date)}` : ''}`}
                    {' · '}{pax} traveller{pax > 1 ? 's' : ''} · {cabinName}
                  </div>
                </div>
                <button type="button" className="wgf-filter-btn" onClick={() => setShowFilters((x) => !x)}>
                  {showFilters ? <X size={15} /> : <SlidersHorizontal size={15} />} Filters{nApplied ? ` (${nApplied})` : ''}
                </button>
              </div>

              <div className="wgf-sorts">
                {Object.entries(SORTS).map(([k, [l]]) => {
                  const b = bestFor(k);
                  return (
                    <button type="button" key={k} className={`wgf-sort${sort === k ? ' on' : ''}`} onClick={() => setSort(k)}>
                      <b>{l}</b>
                      <span>{b ? `${money(b.price, 'INR')} | ${dur(totalMin(b))}` : '—'}</span>
                    </button>
                  );
                })}
              </div>

              <div className="wgf-count">
                Showing {Math.min(shown, list.length)} of {list.length} flight{list.length === 1 ? '' : 's'}
                {nApplied > 0 && <> · <button type="button" className="wgf-clear" onClick={() => setF(EMPTY_FILTERS)}>Clear filters</button></>}
              </div>

              {list.length === 0 && <div className="wgf-empty"><b>No flights match these filters.</b><div className="small text-muted">Try removing a filter or choose another date.</div></div>}
              {list.slice(0, shown).map((j, i) => <FlightCard key={j.key} j={j} q={q} onView={setOpen} i={i % PAGE} />)}
              {list.length > shown && (
                <div className="text-center"><button type="button" className="wg-btn wg-btn-line" onClick={() => setShown((n) => n + PAGE)}>Show more flights ({list.length - shown} more)</button></div>
              )}
            </div>
          </div>
        </>
      )}

      {open && q && <FareSelectPanel journey={open} query={q} bookingEnabled={canBook} onClose={() => setOpen(null)} onSelected={goCheckout} />}
    </section>
  );
}
