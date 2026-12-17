import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Briefcase, Loader2, Plane, Search, Zap } from 'lucide-react';
import StaffBookingNotice from './StaffBookingNotice';
import * as api from '../../services/api';
import LiteApiFlightModal from './LiteApiFlightModal';
import { money, shortDate } from '../hotelbeds/hotelbedsUi';
import { dayShift, dur, hhmm, paxText } from './flightUi';

const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const CABINS = [['ECONOMY', 'Economy'], ['PREMIUM_ECONOMY', 'Premium Economy'], ['BUSINESS', 'Business'], ['FIRST', 'First']];
const GOA_AIRPORTS = ['GOI', 'GOX']; // Dabolim, Mopa: every flight must start or end in Goa
const iataOf = (v) => (/^[A-Za-z]{3}$/.test(String(v || '').trim()) ? String(v).trim().toUpperCase() : '');
const PAGE = 15;

/** Airport box with suggestions from Nuitee (type a city, airport or code). */
function AirportInput({ label, value, onChange }) {
  const [text, setText] = useState(value ? value.label : '');
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const timer = useRef(null);
  useEffect(() => { setText(value ? value.label : ''); }, [value]);
  const onType = (e) => {
    const q = e.target.value;
    setText(q); setOpen(true);
    clearTimeout(timer.current);
    if (q.trim().length < 2) { setList([]); return; }
    timer.current = setTimeout(() => {
      api.liteapiFlightAirports(q.trim()).then((r) => setList(r && r.success ? r.airports || [] : []));
    }, 300);
  };
  const pick = (a) => {
    onChange({ iata: a.iata, label: `${a.city || a.name} (${a.iata})` });
    setOpen(false); setList([]);
  };
  return (
    <div className="position-relative">
      <label className="form-label small fw-semibold mb-1">{label}</label>
      <input className="form-control" value={text} onChange={onType} onFocus={(e) => { e.target.select(); setOpen(true); }}
        onBlur={() => setTimeout(() => { setOpen(false); setText(value ? value.label : ''); }, 200)}
        placeholder="City or airport" autoComplete="off" />
      {open && list.length > 0 && (
        <div className="position-absolute bg-white border rounded-3 shadow w-100 mt-1" style={{ zIndex: 50, maxHeight: 260, overflowY: 'auto' }}>
          {list.map((a) => (
            <button type="button" key={`${a.iata}-${a.name}`} className="dropdown-item small py-2 text-wrap" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(a)}>
              <strong>{a.iata}</strong> · {a.name}<span className="text-muted">{a.city ? `, ${a.city}` : ''}{a.country ? ` (${a.country})` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LegRow({ leg }) {
  return (
    <div className="d-flex align-items-center gap-3 flex-wrap">
      <div className="d-flex align-items-center gap-2" style={{ minWidth: 150 }}>
        {leg.logo ? <img src={leg.logo} alt="" width={28} height={28} style={{ objectFit: 'contain' }} onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Plane size={22} className="text-muted" />}
        <div className="small"><div className="fw-semibold">{leg.airline}</div><div className="text-muted">{leg.flight_no}</div></div>
      </div>
      <div className="text-center"><div className="fw-bold fs-5">{hhmm(leg.depart)}</div><div className="small text-muted">{leg.from}</div></div>
      <div className="text-center flex-grow-1 small text-muted" style={{ minWidth: 110 }}>
        <div>{dur(leg.minutes)}</div>
        <div className="border-top my-1" />
        <div className={leg.stops === 0 ? 'text-success' : 'text-warning'}>{leg.stops === 0 ? 'Non-stop' : `${leg.stops} stop${leg.stops > 1 ? 's' : ''}${leg.via.length ? ` · ${leg.via.join(', ')}` : ''}`}</div>
      </div>
      <div className="text-center"><div className="fw-bold fs-5">{hhmm(leg.arrive)}<sup className="text-danger small ms-1">{dayShift(leg.depart, leg.arrive)}</sup></div><div className="small text-muted">{leg.to}</div></div>
    </div>
  );
}

/**
 * Flights page: live flights from Nuitee (LiteAPI). Renders nothing unless LITEAPI_KEY is set.
 * Own search box (starts from the page's search when it has airport codes, else Goa -> Mumbai).
 */
export default function LiteApiFlightsSection({ pickupLoc, dropLoc, pickupDate, flightAdults, flightClass }) {
  const [enabled, setEnabled] = useState(null);
  const [canBook, setCanBook] = useState(false);
  const [staffBooking, setStaffBooking] = useState(''); // '' | 'staff' (real) | 'dummy' (simulated)
  // Goa flights only: start with Goa as From unless the visitor's route already touches Goa.
  const startsGoa = GOA_AIRPORTS.includes(iataOf(pickupLoc)) || GOA_AIRPORTS.includes(iataOf(dropLoc));
  const [from, setFrom] = useState(() => { const c = (startsGoa && iataOf(pickupLoc)) || 'GOI'; return { iata: c, label: c === 'GOI' ? 'Goa (GOI)' : c }; });
  const [to, setTo] = useState(() => { const c = (startsGoa && iataOf(dropLoc)) || 'BOM'; return { iata: c, label: c === 'BOM' ? 'Mumbai (BOM)' : c }; });
  const [date, setDate] = useState(() => (pickupDate && pickupDate >= addDays(0) ? pickupDate : addDays(7)));
  const [roundTrip, setRoundTrip] = useState(false);
  const [returnDate, setReturnDate] = useState(addDays(10));
  const [adults, setAdults] = useState(() => Math.min(6, Math.max(1, Number(flightAdults) || 1)));
  const [childAges, setChildAges] = useState([]);
  const [infantAges, setInfantAges] = useState([]);
  const [cabin, setCabin] = useState(() => {
    const c = String(flightClass || '').toUpperCase().replace(/\s+/g, '_');
    return CABINS.some(([k]) => k === c) ? c : 'ECONOMY';
  });
  const [state, setState] = useState({ loading: false, error: '', data: null });
  const [sort, setSort] = useState('price');
  const [nonStop, setNonStop] = useState(false);
  const [airline, setAirline] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState(null);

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

  const search = (e) => {
    if (e) e.preventDefault();
    if (!GOA_AIRPORTS.includes(from.iata) && !GOA_AIRPORTS.includes(to.iata)) {
      setState({ loading: false, error: 'We only offer flights to or from Goa. Choose Goa (GOI Dabolim or GOX Mopa) as From or To.', data: null });
      return;
    }
    const params = { from: from.iata, to: to.iata, date, return_date: roundTrip ? returnDate : '', adults, cabin, child_ages: childAges, infant_ages: infantAges };
    setState({ loading: true, error: '', data: null });
    setShown(PAGE); setAirline(''); setNonStop(false);
    api.liteapiFlightSearch(params).then((res) => {
      if (!res.success) setState({ loading: false, error: res.error || 'Could not search flights.', data: null });
      else setState({ loading: false, error: '', data: res });
    });
  };

  const list = useMemo(() => {
    const js = (state.data && state.data.journeys) || [];
    let out = js.filter((j) => (!nonStop || j.legs.every((l) => l.stops === 0)) && (!airline || Object.keys(j.airlines).includes(airline)));
    const by = {
      price: (a, b) => a.price - b.price,
      duration: (a, b) => a.legs.reduce((s, l) => s + l.minutes, 0) - b.legs.reduce((s, l) => s + l.minutes, 0),
      departure: (a, b) => String(a.legs[0].depart).localeCompare(String(b.legs[0].depart)),
    }[sort];
    return [...out].sort(by);
  }, [state.data, nonStop, airline, sort]);

  if (!enabled) return null;
  const q = state.data;

  return (
    <section className="container mt-5 mb-4">
      <div className="bg-white rounded-4 shadow-sm p-3 p-md-4">
        <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle mb-2"><Zap size={12} className="me-1" />Live flights · Nuitee</span>
        <h3 className="fw-bold font-heading mb-1">Search live flights</h3>
        <p className="text-muted small mb-3">Flights to or from Goa: Dabolim (GOI) and Mopa (GOX).</p>
        {staffBooking && <StaffBookingNotice mode={staffBooking} />}
        <form onSubmit={search} className="row g-2 align-items-end">
          <div className="col-12 col-md-3"><AirportInput label="From" value={from} onChange={setFrom} /></div>
          <div className="col-auto d-none d-md-block">
            <button type="button" className="btn btn-light border rounded-circle p-2" aria-label="Swap" onClick={() => { const f = from; setFrom(to); setTo(f); }}><ArrowLeftRight size={16} /></button>
          </div>
          <div className="col-12 col-md-3"><AirportInput label="To" value={to} onChange={setTo} /></div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-semibold mb-1">Depart</label>
            <input type="date" className="form-control" value={date} min={addDays(0)} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-semibold mb-1">
              <input type="checkbox" className="form-check-input me-1" checked={roundTrip} onChange={(e) => setRoundTrip(e.target.checked)} />Return
            </label>
            <input type="date" className="form-control" value={returnDate} min={date} disabled={!roundTrip} onChange={(e) => setReturnDate(e.target.value)} />
          </div>
          <div className="col-6 col-md-1">
            <label className="form-label small fw-semibold mb-1">Adults</label>
            <select className="form-select" value={adults} onChange={(e) => {
              const n = Number(e.target.value);
              setAdults(n);
              setInfantAges((a) => a.slice(0, n));
            }}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-1">
            <label className="form-label small fw-semibold mb-1">Children</label>
            <select className="form-select" value={childAges.length} onChange={(e) => {
              const n = Number(e.target.value);
              setChildAges((a) => Array.from({ length: n }, (_, i) => a[i] ?? 6));
            }}>
              {[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-1">
            <label className="form-label small fw-semibold mb-1">Infants</label>
            <select className="form-select" value={infantAges.length} onChange={(e) => {
              const n = Number(e.target.value);
              setInfantAges((a) => Array.from({ length: n }, (_, i) => a[i] ?? 1));
            }}>
              {Array.from({ length: adults + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small fw-semibold mb-1">Class</label>
            <select className="form-select" value={cabin} onChange={(e) => setCabin(e.target.value)}>
              {CABINS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <div className="col-12 col-md-2">
            <button type="submit" className="btn btn-warning fw-semibold w-100" disabled={state.loading || !from.iata || !to.iata}>
              {state.loading ? <Loader2 size={16} className="la-spin" /> : <><Search size={16} className="me-1" />Search</>}
            </button>
          </div>
        </form>
        {(childAges.length > 0 || infantAges.length > 0) && (
          <div className="d-flex flex-wrap gap-2 align-items-center mt-2 small">
            {childAges.map((age, i) => (
              <label key={`c${i}`} className="d-flex align-items-center gap-1">Child {i + 1} age
                <select className="form-select form-select-sm w-auto" value={age} onChange={(e) => setChildAges((a) => a.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            ))}
            {infantAges.map((age, i) => (
              <label key={`i${i}`} className="d-flex align-items-center gap-1">Infant {i + 1} age
                <select className="form-select form-select-sm w-auto" value={age} onChange={(e) => setInfantAges((a) => a.map((x, j) => (j === i ? Number(e.target.value) : x)))}>
                  <option value={0}>Under 1</option><option value={1}>1 year</option>
                </select>
              </label>
            ))}
          </div>
        )}
        <div className="small text-muted mt-2">Adults 12+, children 2–11, infants under 2 (on an adult's lap). Age on the travel date.</div>
      </div>

      {state.loading && (
        <div className="text-center text-muted py-5"><Loader2 size={22} className="la-spin" /> <span className="ms-2">Searching airlines for the best fares… this can take up to 20 seconds.</span></div>
      )}
      {!state.loading && state.error && <div className="alert alert-warning mt-3">{state.error}</div>}

      {!state.loading && q && (
        <div className="mt-4">
          <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
            <div className="fw-semibold">
              {q.from} → {q.to}{q.return_date ? ` → ${q.from}` : ''} · {shortDate(q.date)}{q.return_date ? ` – ${shortDate(q.return_date)}` : ''} · {paxText(q)}
              <span className="text-muted fw-normal ms-2">{list.length} of {q.journeys.length} flights</span>
            </div>
            <div className="d-flex gap-2 flex-wrap align-items-center">
              <label className="small"><input type="checkbox" className="form-check-input me-1" checked={nonStop} onChange={(e) => setNonStop(e.target.checked)} />Non-stop only</label>
              <select className="form-select form-select-sm w-auto" value={airline} onChange={(e) => setAirline(e.target.value)}>
                <option value="">All airlines</option>
                {Object.entries(q.airlines || {}).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
              <select className="form-select form-select-sm w-auto" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="price">Cheapest first</option><option value="duration">Fastest first</option><option value="departure">Earliest first</option>
              </select>
            </div>
          </div>
          {list.length === 0 && <div className="alert alert-light border">No flights match. Try other dates or remove the filters.</div>}
          {list.slice(0, shown).map((j) => {
            const o = j.offers[0];
            return (
              <div key={j.key} className="bg-white rounded-4 shadow-sm p-3 mb-3">
                <div className="row align-items-center g-3">
                  <div className="col-lg-9 d-flex flex-column gap-3">
                    {j.legs.map((l) => <LegRow key={l.direction} leg={l} />)}
                    <div className="small text-muted d-flex gap-3 flex-wrap">
                      <span><Briefcase size={13} className="me-1" />{o.checked_kg ? `${o.checked_kg} kg check-in` : 'No check-in bag'}{o.cabin_kg ? ` · ${o.cabin_kg} kg cabin` : ''}</span>
                      <span className={o.refundable ? 'text-success' : 'text-danger'}>{o.refundable ? 'Refundable (fee may apply)' : 'Non-refundable'}</span>
                      {o.seats_left != null && o.seats_left <= 5 && <span className="text-danger">Only {o.seats_left} seat{o.seats_left > 1 ? 's' : ''} left</span>}
                      {j.offers.length > 1 && <span>{j.offers.length} fare options</span>}
                    </div>
                  </div>
                  <div className="col-lg-3 text-lg-end">
                    <div className="text-muted" style={{ fontSize: 11 }}>{q.adults + q.children + q.infants > 1 ? `TOTAL FOR ${q.adults + q.children + q.infants} TRAVELLERS` : 'TOTAL PRICE'}</div>
                    <div className="fw-bold" style={{ fontSize: 22 }}>{money(j.price, j.currency || 'INR')}</div>
                    <button type="button" className="btn btn-warning fw-semibold rounded-pill px-4 mt-1" onClick={() => setOpen(j)}>{canBook ? 'Select' : 'View'}</button>
                  </div>
                </div>
              </div>
            );
          })}
          {list.length > shown && (
            <div className="text-center"><button type="button" className="btn btn-outline-dark rounded-pill px-4" onClick={() => setShown((n) => n + PAGE)}>Show more flights ({list.length - shown} more)</button></div>
          )}
        </div>
      )}

      {open && q && <LiteApiFlightModal journey={open} query={q} bookingEnabled={canBook} demo={staffBooking === 'demo'} onClose={() => setOpen(null)} />}
      <style>{`.la-spin{animation:laspin 1s linear infinite}@keyframes laspin{to{transform:rotate(360deg)}}`}</style>
    </section>
  );
}
