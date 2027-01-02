import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useScrollLock } from '../../utils/scrollLock';
import { AlertTriangle, ArrowUp, Briefcase, Luggage, Share2, Trophy, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Moon, Pencil, Plane, RotateCcw, SlidersHorizontal, Sun, Sunrise, Sunset, X } from 'lucide-react';
import StaffBookingNotice from './StaffBookingNotice';
import * as api from '../../services/api';
import FareSelectPanel from './flight/FareSelectPanel';
import FlightCheckout from './flight/FlightCheckout';
import FlightConfirmation from './flight/FlightConfirmation';
import FlightSearchLoader from './flight/FlightSearchLoader';
import SmartFilters, { readWish } from './flight/SmartFilters';
import { setVoiceCtx, useVoiceCmd, voiceNote, voiceSay } from './hotel/voiceBus';
import RangeSlider from './flight/RangeSlider';
import { CABINS, NEARBY, cityOf, fromQuery, saveRecentFlight, searchKey, toQuery, todayIso } from './flight/flightQuery';
import GoaHotelBox from './flight/GoaHotelBox';
import PopularRoutes from './flight/PopularRoutes';
import FlexMonthView from './flight/FlexMonthView';
import './flight/flight.css';
import { money } from '../hotelbeds/hotelbedsUi';
import { dayShift, dur, hhmm, legGroups } from './flightUi';

const GOA_AIRPORTS = ['GOI', 'GOX']; // Dabolim, Mopa: every flight must start or end in Goa
const GOA_NAMES = { GOI: 'Goa Dabolim (GOI)', GOX: 'Goa Mopa (GOX)' };
// Airport names Jenny says when a flight uses another airport of the city searched
const VOICE_PORTS = { GOI: 'Goa Dabolim', GOX: 'Goa Mopa', BOM: 'Mumbai', NMI: 'Navi Mumbai', DEL: 'Delhi', BLR: 'Bengaluru', HYD: 'Hyderabad', MAA: 'Chennai', CCU: 'Kolkata', PNQ: 'Pune', COK: 'Kochi', AMD: 'Ahmedabad', JAI: 'Jaipur' };
const PAGE = 15;
const SLOTS = [
  ['early', 'Before 6 AM', 0, 6, Sunrise],
  ['morning', '6 AM – 12 PM', 6, 12, Sun],
  ['afternoon', '12 PM – 6 PM', 12, 18, Sunset],
  ['night', 'After 6 PM', 18, 24, Moon],
];
// depT / arrT: [from, to] in minutes of the day (0–1440); minPrice / maxPrice: the price range. null = no limit.
const EMPTY_FILTERS = { stops: [], dep: [], arr: [], airlines: [], goa: [], via: [], size: [], bag: false, refund: false, minPrice: null, maxPrice: null, maxDur: null, depT: null, arrT: null };
const DAY_TICKS = [0, 360, 720, 1080, 1440];
// Aircraft size of a journey from the backend's per-segment size: 'large' if any flight is wide-body,
// 'small' if all known ones are single-aisle, '' when the airline sent no aircraft type.
const sizeOf = (j) => {
  const s = (j.segments || []).map((x) => x.aircraft_size).filter(Boolean);
  if (!s.length) return '';
  return s.includes('large') ? 'large' : 'small';
};
const SIZES = [['small', 'Small / Mid-size aircraft'], ['large', 'Large aircraft']];
const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const hourOf = (iso) => Number(String(iso || '').slice(11, 13)) || 0;
const minuteOf = (iso) => hourOf(iso) * 60 + (Number(String(iso || '').slice(14, 16)) || 0);
const inTime = (iso, r) => !r || (minuteOf(iso) >= r[0] && minuteOf(iso) <= r[1]);
const slotOf = (iso) => (SLOTS.find(([, , a, b]) => hourOf(iso) >= a && hourOf(iso) < b) || SLOTS[0])[0];
const maxStops = (j) => Math.max(...j.legs.map((l) => l.stops));
const stopKey = (j) => Math.min(2, maxStops(j));
const totalMin = (j) => j.legs.reduce((s, l) => s + l.minutes, 0);
const longestLeg = (j) => Math.max(...j.legs.map((l) => l.minutes));
const goaPorts = (j) => [...new Set(j.legs.flatMap((l) => [l.from, l.to]).filter((c) => GOA_AIRPORTS.includes(c)))];
const vias = (j) => [...new Set(j.legs.flatMap((l) => l.via || []))];
const addDaysIso = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayLabel = (iso) => { const d = new Date(`${iso}T00:00:00`); return `${WEEKDAY[d.getDay()]}, ${MONTH[d.getMonth()]} ${d.getDate()}`; };
const niceDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };
const minsBetween = (a, b) => Math.round((new Date(String(b).slice(0, 19)) - new Date(String(a).slice(0, 19))) / 60000);

// Results link <-> search (toQuery / fromQuery): see ./flight/flightQuery.js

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

// "Flight details": a timeline of every flight (times, airports, airline, aircraft) and the waits between them.
function SegmentDetails({ journey, multi }) {
  const { list } = legGroups(journey.segments);
  const o = journey.offers[0];
  return (
    <div className="wgd-body">
      <div className="wgd-tls">
        {list.map((segs, gi) => (
          <div key={gi} className="wgd-group">
            {list.length > 1 && <div className="wgd-group-h">{multi ? `Flight ${gi + 1}` : (gi === 0 ? 'Onward' : 'Return')} · {segs[0].from} → {segs[segs.length - 1].to}</div>}
            {segs.map((s, i) => (
              <React.Fragment key={`${gi}-${i}`}>
                {i > 0 && (
                  <div className="wgd-wait">
                    {segs[i - 1].to !== s.from ? 'Change of airport' : 'Change of plane'} · {dur(minsBetween(segs[i - 1].arrive, s.depart))} layover in {segs[i - 1].to_name || s.from}
                  </div>
                )}
                <div className="wgd-tl">
                  <div className="wgd-t"><b>{hhmm(s.depart)}</b><span>{niceDate(String(s.depart).slice(0, 10))}</span></div>
                  <div className="wgd-rail"><i className="dot" /></div>
                  <div className="wgd-place"><b className={GOA_AIRPORTS.includes(s.from) ? 'goa' : ''}>{s.from}</b> {s.from_name}</div>

                  <div className="wgd-t wgd-mid"><span>{dur(s.minutes)}</span></div>
                  <div className="wgd-rail line">{journey.legs[0] && (s.logo || journey.legs[0].logo) ? <img src={s.logo || journey.legs[0].logo} alt="" width={22} height={22} onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Plane size={16} />}</div>
                  <div className="wgd-place wgd-flight">
                    {s.airline} · {s.flight_no}{s.aircraft ? ` · ${s.aircraft}` : ''}{o.fare_family ? ` · ${o.fare_family}` : ''}
                    {s.operated_by ? <div className="wgd-op">Operated by {s.operated_by}</div> : null}
                  </div>

                  <div className="wgd-t"><b>{hhmm(s.arrive)}</b><span>{niceDate(String(s.arrive).slice(0, 10))}</span></div>
                  <div className="wgd-rail"><i className="dot" /></div>
                  <div className="wgd-place"><b className={GOA_AIRPORTS.includes(s.to) ? 'goa' : ''}>{s.to}</b> {s.to_name}</div>
                </div>
              </React.Fragment>
            ))}
          </div>
        ))}
      </div>
      <div className="wgd-side">
        <div className="wgd-side-h">Baggage (lowest fare)</div>
        <div className="wgd-bag"><Briefcase size={15} /> Cabin {o.cabin_kg ? `${o.cabin_kg} kg / adult` : 'as per airline'}</div>
        <div className="wgd-bag"><Luggage size={15} /> Check-in {o.checked_kg ? `${o.checked_kg} kg / adult` : (o.has_checked_bag ? 'included' : 'not included')}</div>
        <div className="wgd-side-h">Fare</div>
        <div className={`wgd-bag ${o.refundable ? 'ok' : 'bad'}`}>{o.refundable ? 'Refundable (fee may apply)' : 'Non-refundable'}</div>
        {journey.offers.length > 1 && <div className="wgd-note">{journey.offers.length} fare options: see them with View Prices</div>}
      </div>
    </div>
  );
}

// The flight brought to the front (page behind dimmed): its card on top, the timeline under it.
// Opening: the card lifts out of the list and glides to the top, then the details unfold under it.
// Closing: the details fold up and the card glides back to its place in the list.
const EASE = 'cubic-bezier(.2, .8, .2, 1)';
function FlightDetailsView({ j, q, fromEl, onClose, onSelect }) {
  useScrollLock(true, 'wg-flight-details');
  const overlayRef = useRef(null);
  const cardRef = useRef(null);
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const closing = useRef(false);
  const still = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // where the card sits in the list, as a move from its place here (null if it is off screen)
  const fromList = () => {
    const card = cardRef.current;
    if (!fromEl || !fromEl.isConnected || !card) return null;
    const a = fromEl.getBoundingClientRect(); const b = card.getBoundingClientRect();
    if (!b.width || a.bottom < 0 || a.top > window.innerHeight) return null;
    return `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`;
  };

  useLayoutEffect(() => {
    if (fromEl) fromEl.style.visibility = 'hidden';   // the card has "left" the list
    const ov = overlayRef.current; const card = cardRef.current; const panel = panelRef.current;
    if (!still && ov && card && panel && ov.animate) {
      ov.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
      const t = fromList();
      card.animate(t
        ? [{ transform: t }, { transform: 'none' }]
        : [{ opacity: 0, transform: 'translateY(18px) scale(.98)' }, { opacity: 1, transform: 'none' }],
      { duration: t ? 460 : 320, easing: EASE });
      panel.animate([
        { opacity: 0, transform: 'translateY(-14px)', clipPath: 'inset(0 0 100% 0 round 16px)' },
        { opacity: 1, transform: 'none', clipPath: 'inset(0 0 0% 0 round 16px)' },
      ], { duration: 440, delay: 240, easing: EASE, fill: 'backwards' });
    }
    closeRef.current?.focus({ preventScroll: true });
    return () => { if (fromEl) fromEl.style.visibility = ''; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = (animated = true) => {
    if (closing.current) return;
    closing.current = true;
    const ov = overlayRef.current; const card = cardRef.current; const panel = panelRef.current;
    if (still || !animated || !ov || !card || !panel || !ov.animate) { onClose(); return; }
    panel.animate([{ opacity: 1, clipPath: 'inset(0 0 0% 0 round 16px)' }, { opacity: 0, clipPath: 'inset(0 0 100% 0 round 16px)' }],
      { duration: 200, easing: 'ease-in', fill: 'forwards' });
    const t = fromList();
    card.animate(t ? [{ transform: 'none' }, { transform: t }] : [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }],
      { duration: 360, delay: 120, easing: EASE, fill: 'forwards' });
    const fade = ov.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: 170, easing: 'ease-in', fill: 'forwards' });
    fade.onfinish = () => onClose();
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const pax = q.adults + q.children + q.infants;
  const multi = q.trip === 'multi';
  return createPortal(
    <div ref={overlayRef} className="wgf wgd-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }} role="dialog" aria-modal="true" aria-label="Flight details">
      <div className="wgd-wrap" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
        <div ref={cardRef} className="wgf-card wgd-card">
          <div className="wgf-card-main">
            <div className="wgf-legs">
              {j.legs.map((l, i) => <LegRow key={i} leg={l} label={multi ? `Flight ${i + 1}` : (j.legs.length > 1 ? (i === 0 ? 'Onward' : 'Return') : '')} />)}
            </div>
            <div className="wgf-price">
              <div className="wgf-amount">{money(j.price, j.currency || 'INR')}</div>
              <div className="wgf-per">{pax > 1 ? `total for ${pax} travellers` : 'per adult'}</div>
              <button type="button" className="wg-btn wg-btn-navy wg-btn-sm" onClick={() => { close(false); onSelect(j); }}>VIEW PRICES</button>
            </div>
          </div>
          <div className="wgf-card-foot">
            <button type="button" ref={closeRef} className="wgd-hide" onClick={() => close()}>Hide flight details <ChevronUp size={14} /></button>
          </div>
        </div>
        <div ref={panelRef} className="wgd-panel">
          <div className="wgd-panel-h">Flight Details</div>
          <SegmentDetails journey={j} multi={multi} />
        </div>
      </div>
    </div>,
    document.body
  );
}

// Layover notes from the airline's own times: short (< 1 h), long (6 h+), overnight, change of airport.
function layoverNotes(j) {
  const out = [];
  legGroups(j.segments).list.forEach((segs) => {
    for (let k = 1; k < segs.length; k += 1) {
      const a = segs[k - 1]; const b = segs[k];
      const wait = minsBetween(a.arrive, b.depart);
      const at = a.to_name || a.to;
      if (a.to && b.from && a.to !== b.from) out.push(`Change of airport in ${a.to_name || a.to} (${a.to} → ${b.from})`);
      if (wait > 0 && wait < 60) out.push(`Short layover ${dur(wait)} in ${at}`);
      else if (String(a.arrive).slice(0, 10) !== String(b.depart).slice(0, 10)) out.push(`Overnight layover ${dur(wait)} in ${at}`);
      else if (wait >= 360) out.push(`Long layover ${dur(wait)} in ${at}`);
    }
  });
  return out;
}

// WhatsApp message with this flight and the results link (the customer's own WhatsApp opens).
function shareFlight(j, q) {
  const l = j.legs[0];
  const lines = j.legs.map((x) => `${x.airline} ${x.flight_no} · ${x.from} ${hhmm(x.depart)} → ${x.to} ${hhmm(x.arrive)} · ${niceDate(String(x.depart).slice(0, 10))}`);
  const pax = q.adults + q.children + q.infants;
  const text = `✈️ ${l.from} → ${j.legs[j.legs.length - 1].to} on WOW GOA\n${lines.join('\n')}\n${money(j.price, j.currency || 'INR')} ${pax > 1 ? `for ${pax} travellers` : 'per adult'}\n${window.location.href}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

function FlightCard({ j, q, onView, onDetails, i = 0, best = false, vn = 0 }) {
  const cardEl = useRef(null);
  const o = j.offers[0];
  const pax = q.adults + q.children + q.infants;
  const multi = q.trip === 'multi';
  const notes = layoverNotes(j);
  const seatsLeft = j.offers.reduce((m, x) => (x.seats_left > 0 ? Math.min(m, x.seats_left) : m), Infinity);
  return (
    <div ref={cardEl} className={`wgf-card${best ? ' best' : ''}`} style={{ '--i': Math.min(i, 12) }} data-wgf-n={vn || undefined}>
      {best && <div className="wgf-best"><Trophy size={13} /> Best value <span>good mix of price, time and stops</span></div>}
      <div className="wgf-card-main">
        <div className="wgf-legs">
          {j.legs.map((l, i) => <LegRow key={i} leg={l} label={multi ? `Flight ${i + 1}` : (j.legs.length > 1 ? (i === 0 ? 'Onward' : 'Return') : '')} />)}
        </div>
        <div className="wgf-price">
          <div className="wgf-amount">{money(j.price, j.currency || 'INR')}</div>
          <div className="wgf-per">{pax > 1 ? `total for ${pax} travellers` : 'per adult'}</div>
          {seatsLeft <= 9 && <div className="wgf-seats">Only {seatsLeft} seat{seatsLeft > 1 ? 's' : ''} left</div>}
          <button type="button" className="wg-btn wg-btn-navy wg-btn-sm" onClick={() => onView(j)}>VIEW PRICES</button>
        </div>
      </div>
      <div className="wgf-card-foot">
        <span><Briefcase size={13} /> {o.checked_kg ? `${o.checked_kg} kg check-in` : 'Cabin bag only'}{o.cabin_kg ? ` · ${o.cabin_kg} kg cabin` : ''}</span>
        <span className={o.refundable ? 'ok' : 'bad'}>{o.refundable ? 'Refundable (fee may apply)' : 'Non-refundable'}</span>
        {j.offers.length > 1 && <span>{j.offers.length} fare options</span>}
        <button type="button" className="wg-link wgf-share" onClick={() => shareFlight(j, q)} aria-label="Share this flight on WhatsApp"><Share2 size={13} /> Share</button>
        <button type="button" className="wg-link wgf-more" onClick={() => onDetails({ j, el: cardEl.current })}>
          Flight details <ChevronDown size={14} />
        </button>
      </div>
      {notes.length > 0 && (
        <div className="wgf-notes">{notes.map((n) => <span key={n}><AlertTriangle size={13} /> {n}</span>)}</div>
      )}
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
  const [fareTour, setFareTour] = useState(null);       // Jenny opened the fares by voice: { n: flight number, at: time }
  const [detailsFor, setDetailsFor] = useState(null);   // flight shown in the "Flight details" view
  const closeDetails = React.useCallback(() => setDetailsFor(null), []);
  const [showFilters, setShowFilters] = useState(false); // phones: filters open / closed
  const [view, setView] = useState('results'); // results | checkout | done
  const [ver, setVer] = useState(null);         // fare re-checked by Nuitee (checkout input)
  const [booked, setBooked] = useState(null);   // booking result (confirmation page)
  const lastDetail = useRef(null);
  const datesRef = useRef(null);
  const reqId = useRef(0);                      // only the newest search may show its answer
  const [searching, setSearching] = useState(null); // the search being run (for the route animation)
  const [farDown, setFarDown] = useState(false);
  const [monthReq, setMonthReq] = useState(null);     // flexible dates: the whole-month price calendar instead of a list
  const [directNote, setDirectNote] = useState(false); // "Direct flights only" was asked but this day has none     // "Scroll to top" button after scrolling down a long way
  useEffect(() => {
    const onScroll = () => setFarDown(window.scrollY > 900);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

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
      reqId.current += 1;
      setState({ loading: false, error: 'We only offer flights to or from Goa. Choose Goa (GOI Dabolim or GOX Mopa) as From or To.', data: null });
      return;
    }
    const my = ++reqId.current;
    setState({ loading: true, error: '', data: null });
    setShown(PAGE); setF(EMPTY_FILTERS); setSort('price'); setShowFilters(false); setDirectNote(false);
    const { nearby, direct, ...base } = params;
    // "Add nearby airports": the same trip from / to the airports close by (Goa: Dabolim + Mopa), all searched at once.
    const routes = [base];
    if (nearby && !base.legs) {
      const froms = [base.from, ...(NEARBY[base.from] || [])];
      const tos = [base.to, ...(NEARBY[base.to] || [])];
      froms.forEach((a) => tos.forEach((b) => {
        if (a !== b && (a !== base.from || b !== base.to) && (GOA_AIRPORTS.includes(a) || GOA_AIRPORTS.includes(b))) routes.push({ ...base, from: a, to: b });
      }));
    }
    const offline = { success: false, error: 'Could not reach the flight search. Check your internet connection and try again.' };
    Promise.all(routes.slice(0, 4).map((r) => Promise.resolve(api.liteapiFlightSearch(r)).catch(() => offline))).then((answers) => {
      if (my !== reqId.current) return; // an older search answered after a newer one started
      const ok = answers.filter((r) => r && r.success);
      if (!ok.length) { setState({ loading: false, error: (answers[0] && answers[0].error) || 'Could not search flights.', data: null }); return; }
      let res = answers[0] && answers[0].success ? answers[0] : ok[0];
      if (routes.length > 1) {
        // one list from all the airports, cheapest first (the same flight is shown once)
        const seen = new Set();
        const journeys = [];
        ok.forEach((r) => (r.journeys || []).forEach((j) => { if (!seen.has(j.key)) { seen.add(j.key); journeys.push(j); } }));
        journeys.sort((a, b) => a.price - b.price);
        const airlines = {};
        ok.forEach((r) => Object.assign(airlines, r.airlines || {}));
        res = { ...res, journeys, airlines, searched: routes.map((r, i) => ({ from: r.from, to: r.to, ok: Boolean(answers[i] && answers[i].success) })) };
      }
      // "Direct flights only": start with the Non Stop filter on (the customer can switch it off); none that day = say so.
      if (direct && (res.journeys || []).length) {
        if (res.journeys.some((j) => maxStops(j) === 0)) setF((x) => ({ ...x, stops: [0] }));
        else setDirectNote(true);
      }
      setState({ loading: false, error: '', data: res });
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
      setSearching(d);
      // The compact results header shows this search.
      window.__wowgoaFlightCurrent = d;
      window.dispatchEvent(new CustomEvent('wowgoa:flight-current', { detail: d }));
      saveRecentFlight(d); // "Recent searches" on the homepage
      setView('results'); setOpen(null); setDetailsFor(null); setVer(null); setBooked(null);
      // Shareable results link: /flights?from=GOI&to=BOM&date=…
      setTimeout(() => {
        try {
          const qs = toQuery(d);
          if (qs) window.history.replaceState({ ...(window.history.state || {}), wgResults: true, wgFlightView: 'results' }, '', `/flights?${qs}`);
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
      // Flexible dates (one way): show the month calendar; a day picked there runs the normal search.
      if (!multi && !d.return_date && /^\d{4}-\d{2}$/.test(d.month || '')) {
        reqId.current += 1;
        setState({ loading: false, error: '', data: null });
        setMonthReq({ detail: d, month: d.month, direct: Boolean(d.direct),
          params: { from: d.from.iata, to: d.to.iata, adults: d.adults || 1, cabin: cab, child_ages: kids, infant_ages: babies, nearby: Boolean(d.nearby) } });
        return;
      }
      setMonthReq(null);
      runSearchRef.current({
        from: d.from.iata, to: d.to.iata, date: d.date, return_date: multi ? '' : (d.return_date || ''),
        adults: d.adults || 1, cabin: cab, child_ages: kids, infant_ages: babies, ...(multi ? { legs: multi } : {}),
        nearby: !multi && Boolean(d.nearby), direct: Boolean(d.direct),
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
    // Back / Forward between two searches shows the search of that address again.
    const onPop = (e) => {
      if (!e.state || e.state.wgFlightView !== 'checkout') setView((v) => (v === 'results' ? v : 'results'));
      const fromUrl = fromQuery(window.location.search);
      if (fromUrl && e.state && e.state.wgResults && searchKey(fromUrl) !== searchKey(lastDetail.current)) {
        window.dispatchEvent(new CustomEvent('wowgoa:flight-search-sync', { detail: fromUrl }));
        apply(fromUrl);
      }
    };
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
  // "More sort" menu (Early / Late Arrival): closes on a click outside or Esc
  const [moreSortOpen, setMoreSortOpen] = useState(false);
  const moreSortRef = useRef(null);
  useEffect(() => {
    if (!moreSortOpen) return undefined;
    const down = (e) => { if (moreSortRef.current && !moreSortRef.current.contains(e.target)) setMoreSortOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setMoreSortOpen(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [moreSortOpen]);
  const stats = useMemo(() => {
    const c = { stops: [0, 0, 0], dep: {}, arr: {}, airlines: {}, airMin: {}, goa: {}, via: {}, size: {}, bag: 0, refund: 0 };
    let minP = Infinity; let maxP = 0; let maxD = 0; let minD = Infinity;
    all.forEach((j) => {
      c.stops[stopKey(j)] += 1;
      const s1 = slotOf(j.legs[0].depart); c.dep[s1] = (c.dep[s1] || 0) + 1;
      const s2 = slotOf(j.legs[0].arrive); c.arr[s2] = (c.arr[s2] || 0) + 1;
      Object.keys(j.airlines).forEach((a) => { c.airlines[a] = (c.airlines[a] || 0) + 1; c.airMin[a] = Math.min(c.airMin[a] ?? Infinity, j.price); });
      goaPorts(j).forEach((g) => { c.goa[g] = (c.goa[g] || 0) + 1; });
      vias(j).forEach((v) => { c.via[v] = (c.via[v] || 0) + 1; });
      const sz = sizeOf(j); if (sz) c.size[sz] = (c.size[sz] || 0) + 1;
      if (j.offers[0].checked_kg || j.offers[0].has_checked_bag) c.bag += 1;
      if (j.offers.some((o) => o.refundable)) c.refund += 1;
      minP = Math.min(minP, j.price); maxP = Math.max(maxP, j.price);
      minD = Math.min(minD, longestLeg(j)); maxD = Math.max(maxD, longestLeg(j));
    });
    return { ...c, minP: Number.isFinite(minP) ? Math.floor(minP) : 0, maxP: Math.ceil(maxP), minD: Number.isFinite(minD) ? minD : 0, maxD };
  }, [all]);

  const toggle = (key, v) => setF((x) => ({ ...x, [key]: x[key].includes(v) ? x[key].filter((y) => y !== v) : [...x[key], v] }));
  const nApplied = f.stops.length + f.dep.length + f.arr.length + f.airlines.length + f.goa.length + f.via.length + f.size.length
    + (f.bag ? 1 : 0) + (f.refund ? 1 : 0) + (f.maxPrice != null || f.minPrice != null ? 1 : 0) + (f.maxDur != null ? 1 : 0)
    + (f.depT ? 1 : 0) + (f.arrT ? 1 : 0);

  const filtered = useMemo(() => all.filter((j) => (
    (!f.stops.length || f.stops.includes(stopKey(j)))
    && (!f.dep.length || f.dep.includes(slotOf(j.legs[0].depart)))
    && (!f.arr.length || f.arr.includes(slotOf(j.legs[0].arrive)))
    && (!f.airlines.length || Object.keys(j.airlines).some((a) => f.airlines.includes(a)))
    && (!f.goa.length || goaPorts(j).every((g) => f.goa.includes(g)))
    && (!f.via.length || vias(j).some((v) => f.via.includes(v)))
    && (!f.size.length || f.size.includes(sizeOf(j)))
    && (!f.bag || j.offers[0].checked_kg || j.offers[0].has_checked_bag)
    && (!f.refund || j.offers.some((o) => o.refundable))
    && (f.maxPrice == null || j.price <= f.maxPrice)
    && (f.minPrice == null || j.price >= f.minPrice)
    && inTime(j.legs[0].depart, f.depT)
    && inTime(j.legs[0].arrive, f.arrT)
    && (f.maxDur == null || longestLeg(j) <= f.maxDur)
  )), [all, f]);

  const SORTS = {
    price: ['Cheapest', (a, b) => a.price - b.price],
    duration: ['Fastest', (a, b) => totalMin(a) - totalMin(b) || a.price - b.price],
    nonstop: ['Non Stop First', (a, b) => maxStops(a) - maxStops(b) || a.price - b.price],
    departure: ['Earliest', (a, b) => String(a.legs[0].depart).localeCompare(String(b.legs[0].depart))],
    latest: ['Latest', (a, b) => String(b.legs[0].depart).localeCompare(String(a.legs[0].depart))],
    // "More sort" menu: by landing time of the (first) flight, date included, so a next-day landing counts as later
    arrEarly: ['Early Arrival', (a, b) => String(a.legs[0].arrive).localeCompare(String(b.legs[0].arrive)) || a.price - b.price],
    arrLate: ['Late Arrival', (a, b) => String(b.legs[0].arrive).localeCompare(String(a.legs[0].arrive)) || a.price - b.price],
  };
  const MAIN_SORTS = ['price', 'duration', 'nonstop', 'departure', 'latest'];
  const MORE_SORTS = ['arrEarly', 'arrLate'];
  const list = useMemo(() => [...filtered].sort(SORTS[sort][1]), [filtered, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Best value": lowest score of price (vs cheapest), total time (vs fastest) and stops. Needs 3+ flights to compare.
  const bestKey = useMemo(() => {
    if (all.length < 3) return '';
    const minP = Math.min(...all.map((j) => j.price)); const minT = Math.min(...all.map((j) => totalMin(j)));
    let best = null; let bestScore = Infinity;
    all.forEach((j) => {
      const score = j.price / minP + 0.6 * (totalMin(j) / Math.max(1, minT)) + 0.25 * maxStops(j);
      if (score < bestScore) { bestScore = score; best = j; }
    });
    return best ? best.key : '';
  }, [all]);
  const bestFor = (k) => (filtered.length ? [...filtered].sort(SORTS[k][1])[0] : null);

  // ---------- Jenny (voice) ----------
  // One flight in a few words for the voice assistant.
  const voiceFlight = (j, i) => {
    const l = j.legs[0];
    const d = state.data || {};
    const pax = (d.adults || 1) + (d.children || 0) + (d.infants || 0);
    // another airport than the one searched (Goa Mopa, Navi Mumbai): Jenny names both airports
    const portName = (c) => VOICE_PORTS[c] || c;
    const otherPort = (l.from && d.from && l.from !== d.from) || (l.to && d.to && l.to !== d.to);
    return {
      n: i + 1, airline: Object.values(j.airlines || {}).join(' + ') || l.airline || '', departs: hhmm(l.depart), arrives: hhmm(l.arrive),
      ...(otherPort ? { airports: `${portName(l.from)} to ${portName(l.to)}` } : {}),
      flight_time: dur(l.minutes), stops: l.stops === 0 ? 'non stop' : `${l.stops} stop${l.stops > 1 ? 's' : ''}`,
      price: Math.round(j.price), price_for: pax > 1 ? `total for ${pax} travellers` : 'per adult',
      check_in_kg: j.offers[0].checked_kg || 0, refundable: j.offers.some((o) => o.refundable),
      ...(j.legs[1] ? { return_departs: hhmm(j.legs[1].depart) } : {}),
    };
  };
  // What the flights page shows now: sent with every question Jenny hears.
  useEffect(() => {
    const d = state.data;
    setVoiceCtx('flights', {
      searched: Boolean(d), searching: Boolean(state.loading),
      route: d ? `${labels.from || d.from} to ${labels.to || d.to}` : '', from: d ? d.from || '' : '', to: d ? d.to || '' : '',
      date: d ? d.date || '' : '', count: list.length, all: all.length, sort: SORTS[sort][0], filters_on: nApplied,
      top: list.slice(0, 5).map(voiceFlight),
      view, booking_open: canBook, details_open: Boolean(detailsFor), fares_open: Boolean(open),
      fares: open ? (open.offers || []).slice(0, 6).map((o, i) => ({
        n: i + 1, name: o.fare_family || 'Standard fare', price: Math.round(o.price), cabin_kg: o.cabin_kg || 0, check_in_kg: o.checked_kg || 0,
        refundable: Boolean(o.refundable), free: (o.amenities || []).filter((x) => x.status === 'free').map((x) => x.name).join(', '),
      })) : [],
      // the booking just made (confirmation screen): Jenny can answer "is it booked?", "my booking ID?"
      booked: view === 'done' && booked && booked.booking ? {
        booking_id: booked.booking.booking_id || '', pnr: booked.booking.pnr || '', route: booked.booking.route || '',
        total_inr: Math.round(Number(booked.booking.total_inr) || 0), email: (booked.booking.contact && booked.booking.contact.email) || '',
        status: booked.booking.status || '', test: Boolean(booked.booking.environment && booked.booking.environment !== 'live'),
      } : null,
    });
  }, [state, list, sort, open, detailsFor, view, canBook, booked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setVoiceCtx('flights', null), []);

  // Set the sort / filters Jenny heard, then (next render, with the new list) ask her to read out the top flights.
  const [voiceReq, setVoiceReq] = useState(null);
  const applyVoice = (v) => {
    const applied = [];
    const r = v.wish ? readWish(v.wish, { airlines: (state.data && state.data.airlines) || {}, goaPorts: Object.keys(stats.goa) }) : null;
    if (v.clear || r) setF((x) => ({ ...(v.clear ? EMPTY_FILTERS : x), ...(r ? r.patch : {}) }));
    if (v.clear) applied.push('all filters removed');
    if (r) applied.push(...r.labels);
    const s = SORTS[v.sort] ? v.sort : (r && r.sort) || '';
    if (s) { setSort(s); if (!(r && r.sort === s)) applied.push(/first$/i.test(SORTS[s][0]) ? SORTS[s][0] : `${SORTS[s][0]} first`); }
    setShown(PAGE);
    setVoiceReq({ turn: v.turn || null, applied, missed: v.wish && !r ? v.wish : '' });
  };
  useEffect(() => {
    if (!voiceReq) return;
    setVoiceReq(null);
    const d = state.data || {};
    voiceSay('flights', {
      route: `${labels.from || d.from} to ${labels.to || d.to}`, date: d.date ? dayLabel(d.date) : '', date_iso: d.date || '', found: list.length, all: all.length,
      applied: voiceReq.applied.join(', '), ...(voiceReq.missed ? { not_understood: voiceReq.missed } : {}),
      top: list.slice(0, 3).map(voiceFlight),
    }, voiceReq.turn);
  }, [voiceReq]); // eslint-disable-line react-hooks/exhaustive-deps
  // A search Jenny started: when its flights arrive, set what she heard (fastest, non stop...) and read them out.
  useEffect(() => {
    const v = window.__wowgoaFlightVoice;
    if (!v || state.loading || (!state.data && !state.error)) return;
    window.__wowgoaFlightVoice = null;
    if (state.error) { voiceNote(state.error); return; }
    applyVoice(v);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  useVoiceCmd((a) => {
    if (a.type === 'back') {
      // "back" / "close": close the fares window or the flight details; from the checkout, back to the flights
      if (open) { setOpen(null); setFareTour(null); }
      else if (detailsFor) closeDetails();
      else if (view !== 'results') {
        if (window.history.state && window.history.state.wgFlightView === 'checkout') window.history.back();
        else setView('results');
      }
      return;
    }
    if (a.type === 'flight_apply') {
      if (a.fare > 0) return; // a fare of the open fares window: the window itself books it
      if (a.view > 0) {
        const j = list[a.view - 1];
        // the fares window opens and Jenny reads its fares one by one (also when it is already open for this flight)
        if (j) { setFareTour({ n: a.view, at: Date.now() }); setOpen(j); } else voiceNote(`There are only ${list.length} flights in this list.`);
        return;
      }
      if (state.data) applyVoice({ sort: a.sort, wish: a.wish, clear: a.clear, turn: { english: a.english || '' } });
    } else if (a.type === 'focus' && a.n > 0) {
      // the flight Jenny is talking about: scroll to it and light it up
      const el = document.querySelector(`.wgf-card[data-wgf-n="${a.n}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('wgf-voice-on');
      setTimeout(() => el.classList.remove('wgf-voice-on'), 3500);
    }
  });


  // Route animation + skeletons while a search runs. Also shown while the "is flight search on?"
  // check is still answering, so the page is never blank right after Search Flights.
  const loadingView = (
        <>
          <FlightSearchLoader detail={searching} />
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
  );
  if (enabled === null) {
    return searching ? <section id="live-flights" className="wgf wgf-page container-xl mt-2 mb-4">{loadingView}</section> : null;
  }
  if (!enabled) {
    return searching ? (
      <section id="live-flights" className="wgf wgf-page container-xl mt-2 mb-4">
        <div className="wgf-problem" role="alert"><b>Live flight search is not available right now</b><div>Please try again in a little while, or contact us and we will book it for you.</div></div>
      </section>
    ) : null;
  }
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

  // price slider moves in steps of about 1% (at least ₹10); the right end always means "no upper limit"
  const priceStep = Math.max(10, Math.round((stats.maxP - stats.minP) / 100 / 10) * 10);
  const filterPanel = q && (
    <aside className="wgf-filters">
      <SmartFilters airlines={q.airlines || {}} goaPorts={Object.keys(stats.goa)}
        onApply={(patch, s) => { setF((x) => ({ ...x, ...patch })); if (s) setSort(s); setShown(PAGE); }} />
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

      {/* Time and Price: drag both ends of each slider (first flight's departure / arrival, total price) */}
      <FilterGroup title="Time and Price">
        <div className="wgr-label">Departure from {q.trip === 'multi' ? q.legs_req[0].from : fromCity}
          {f.depT && <button type="button" className="wgr-clear" onClick={() => setF((x) => ({ ...x, depT: null }))}>Clear</button>}</div>
        <RangeSlider label="Departure time" min={0} max={1440} step={30} ticks={DAY_TICKS} format={clock}
          value={f.depT || [0, 1440]}
          onChange={([a, b]) => setF((x) => ({ ...x, depT: a <= 0 && b >= 1440 ? null : [a, b] }))} />
        <div className="wgr-label">Arrival at {q.trip === 'multi' ? q.legs_req[0].to : toCity}
          {f.arrT && <button type="button" className="wgr-clear" onClick={() => setF((x) => ({ ...x, arrT: null }))}>Clear</button>}</div>
        <RangeSlider label="Arrival time" min={0} max={1440} step={30} ticks={DAY_TICKS} format={clock}
          value={f.arrT || [0, 1440]}
          onChange={([a, b]) => setF((x) => ({ ...x, arrT: a <= 0 && b >= 1440 ? null : [a, b] }))} />
        {stats.maxP > stats.minP && (
          <>
            <div className="wgr-label">{q.trip === 'oneway' && pax === 1 ? 'Flight Price' : `Flight Price (${pax > 1 ? `${pax} travellers` : 'total'})`}
              {(f.minPrice != null || f.maxPrice != null) && <button type="button" className="wgr-clear" onClick={() => setF((x) => ({ ...x, minPrice: null, maxPrice: null }))}>Clear</button>}</div>
            <RangeSlider label="Price" min={stats.minP} max={stats.maxP} step={priceStep}
              format={(v) => money(v, 'INR')}
              value={[Math.max(stats.minP, f.minPrice ?? stats.minP), Math.min(stats.maxP, f.maxPrice ?? stats.maxP)]}
              onChange={([a, b]) => setF((x) => ({ ...x, minPrice: a <= stats.minP ? null : a, maxPrice: b > stats.maxP - priceStep ? null : b }))} />
          </>
        )}
      </FilterGroup>

      {stats.maxD > stats.minD && (
        <FilterGroup title="Flight Duration" open={false}>
          <input type="range" className="form-range" min={stats.minD} max={stats.maxD} step={5}
            value={f.maxDur ?? stats.maxD} onChange={(e) => { const v = Number(e.target.value); setF((x) => ({ ...x, maxDur: v >= stats.maxD ? null : v })); }} />
          <div className="wgf-range"><span>{dur(stats.minD)}</span><b>Up to {dur(f.maxDur ?? stats.maxD)}</b></div>
        </FilterGroup>
      )}

      {stats.bag > 0 && (
        <FilterGroup title="Baggage">
          <Check on={f.bag} onChange={() => setF((x) => ({ ...x, bag: !x.bag }))} label="Check-in baggage only" count={stats.bag} />
        </FilterGroup>
      )}

      {Object.keys(stats.size).length > 0 && (
        <FilterGroup title="Aircraft Size">
          <div className="wgf-chips">
            {SIZES.filter(([k]) => stats.size[k]).map(([k, l]) => (
              <button type="button" key={k} className={`wgf-chip${f.size.includes(k) ? ' on' : ''}`} onClick={() => toggle('size', k)}>{l} ({stats.size[k]})</button>
            ))}
          </div>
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

  const retry = () => { if (lastDetail.current && applyRef.current) applyRef.current(lastDetail.current); };
  const openModify = () => window.dispatchEvent(new CustomEvent('wowgoa:flight-modify'));
  // Month calendar: a day picked = the normal search of that day; another month = that month's calendar.
  const pickMonthDay = (iso) => {
    if (!monthReq) return;
    const { month, ...d } = monthReq.detail; // eslint-disable-line no-unused-vars
    searchRoute({ ...d, date: iso });
  };
  const changeMonth = (ym) => {
    if (!monthReq) return;
    searchRoute({ ...monthReq.detail, month: ym, date: [`${ym}-01`, todayIso()].sort()[1] });
  };
  // A city from "Popular flights from / to Goa": show it in the search box and search it.
  const searchRoute = (d) => {
    window.dispatchEvent(new CustomEvent('wowgoa:flight-search-sync', { detail: d }));
    if (applyRef.current) applyRef.current(d);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
    // Jenny says it out loud (after the line she is saying)
    const b = (res && res.booking) || {};
    if (b.booking_id) {
      const test = b.environment && b.environment !== 'live';
      const mail = b.contact && b.contact.email ? ` The details are sent to ${b.contact.email}.` : '';
      voiceNote(`Your flight is booked${test ? ' as a test booking, not valid for travel' : ''}. Your booking ID is ${b.booking_id}${b.pnr ? `, and the airline PNR is ${b.pnr}` : ''}.${mail} Have a wonderful trip!`, true);
    }
    try { window.history.replaceState({ ...(window.history.state || {}), wgResults: true, wgFlightView: 'done' }, '', window.location.href); } catch (e) { /* ignore */ }
  };

  if (view === 'checkout' && ver && q) {
    return <section id="live-flights" className="wgf"><FlightCheckout ver={ver} query={q} demo={staffBooking === 'demo'} onBack={backToResults} onBooked={onBooked} /></section>;
  }
  if (view === 'done' && booked) {
    return <section id="live-flights" className="wgf"><FlightConfirmation result={booked} query={q} onNewSearch={() => { setView('results'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} /></section>;
  }

  return (
    <section id="live-flights" className="wgf wgf-page container-xl mt-2 mb-4" style={{ scrollMarginTop: 80 }}>
      {staffBooking && <StaffBookingNotice mode={staffBooking} />}

      {monthReq && !state.loading && <FlexMonthView req={monthReq} onPick={pickMonthDay} onMonth={changeMonth} />}
      {state.loading && loadingView}
      {!state.loading && state.error && (
        <div className="wgf-problem" role="alert">
          <b>We couldn&apos;t load flights</b>
          <div>{state.error}</div>
          <div className="wgf-problem-btns">
            {lastDetail.current && <button type="button" className="wg-btn wg-btn-navy wg-btn-sm" onClick={retry}><RotateCcw size={14} /> Try again</button>}
            <button type="button" className="wg-btn wg-btn-line wg-btn-sm" onClick={openModify}><Pencil size={14} /> Modify search</button>
          </div>
        </div>
      )}
      {!state.loading && !state.error && !state.data && !monthReq && (
        <div className="wgf-empty">
          <h2 style={{ fontSize: 22, fontWeight: 800 }}>Live flights to and from Goa</h2>
          <div className="small text-muted">Choose From, To and dates in the search box above, then press <b>Search Flights</b>. Results show here.</div>
        </div>
      )}
      {!state.loading && !state.data && !monthReq && <PopularRoutes onPick={searchRoute} />}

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
                  {q.searched && (
                    <div className="wgf-sub">
                      Nearby airports added: {q.searched.map((r) => `${r.from} → ${r.to}${r.ok ? '' : ' (no answer)'}`).join(' · ')}
                    </div>
                  )}
                </div>
                <button type="button" className="wgf-filter-btn" onClick={() => setShowFilters((x) => !x)}>
                  {showFilters ? <X size={15} /> : <SlidersHorizontal size={15} />} Filters{nApplied ? ` (${nApplied})` : ''}
                </button>
              </div>

              <div className="wgf-sorts">
                {MAIN_SORTS.map((k) => {
                  const [l] = SORTS[k];
                  const b = bestFor(k);
                  return (
                    <button type="button" key={k} className={`wgf-sort${sort === k ? ' on' : ''}`} onClick={() => setSort(k)}>
                      <b>{l}</b>
                      <span>{b ? `${money(b.price, 'INR')} | ${dur(totalMin(b))}` : '—'}</span>
                    </button>
                  );
                })}
                <div className="wgf-sort-more" ref={moreSortRef}>
                  <button type="button" className={`wgf-sort${MORE_SORTS.includes(sort) ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={moreSortOpen}
                    onClick={() => setMoreSortOpen((x) => !x)}>
                    <b>{MORE_SORTS.includes(sort) ? SORTS[sort][0] : 'More sort'} <ChevronDown size={13} /></b>
                    <span>{MORE_SORTS.includes(sort) && bestFor(sort) ? `Lands ${hhmm(bestFor(sort).legs[0].arrive)}` : 'By arrival time'}</span>
                  </button>
                  {moreSortOpen && (
                    <div className="wgf-sort-menu" role="menu">
                      <div className="wgf-sort-menu-h">Arrival</div>
                      {MORE_SORTS.map((k) => (
                        <button type="button" role="menuitemradio" aria-checked={sort === k} key={k} className={sort === k ? 'on' : ''}
                          onClick={() => { setSort(k); setMoreSortOpen(false); }}>
                          {SORTS[k][0]}
                          <small>{k === 'arrEarly' ? 'Land earliest first' : 'Land latest first'}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <GoaHotelBox q={q} />
              {directNote && (
                <div className="wgf-direct-note">No direct flights on {niceDate(q.date)}, so we show flights with stops. Try another date above for a direct flight.</div>
              )}
              <div className="wgf-count">
                Showing {Math.min(shown, list.length)} of {list.length} flight{list.length === 1 ? '' : 's'}
                {nApplied > 0 && <> · <button type="button" className="wgf-clear" onClick={() => setF(EMPTY_FILTERS)}>Clear filters</button></>}
              </div>

              {all.length === 0 && (
                <div className="wgf-empty">
                  <b>No flights found for this search.</b>
                  <div className="small text-muted">Airlines have no seats on sale for this route on {niceDate(q.date)}. Pick another date above, or change the search.</div>
                  <button type="button" className="wg-btn wg-btn-line wg-btn-sm mt-3" onClick={openModify}><Pencil size={14} /> Modify search</button>
                </div>
              )}
              {all.length > 0 && list.length === 0 && <div className="wgf-empty"><b>No flights match these filters.</b><div className="small text-muted">Try removing a filter or choose another date.</div></div>}
              {list.slice(0, shown).map((j, i) => <FlightCard key={j.key} j={j} q={q} onView={setOpen} onDetails={setDetailsFor} i={i % PAGE} best={j.key === bestKey} vn={i + 1} />)}
              {list.length > shown && (
                <div className="text-center"><button type="button" className="wg-btn wg-btn-line" onClick={() => setShown((n) => n + PAGE)}>Show more flights ({list.length - shown} more)</button></div>
              )}
            </div>
          </div>
        </>
      )}

      {!state.loading && q && <PopularRoutes onPick={searchRoute} />}

      {farDown && q && !state.loading && (
        <button type="button" className="wgf-totop" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
          Scroll to top <ArrowUp size={16} />
        </button>
      )}

      {detailsFor && q && <FlightDetailsView key={detailsFor.j.key} j={detailsFor.j} fromEl={detailsFor.el} q={q} onClose={closeDetails} onSelect={setOpen} />}
      {open && q && <FareSelectPanel journey={open} query={q} bookingEnabled={canBook} voiceTour={fareTour} onClose={() => { setOpen(null); setFareTour(null); }} onSelected={goCheckout} />}
    </section>
  );
}
