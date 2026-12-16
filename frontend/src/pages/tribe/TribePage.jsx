import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, BedDouble, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, Clock, HeartHandshake, Hotel, Info, ListChecks, Loader2, MapPin, Minus, Plus,
  ShieldCheck, Sparkles, User, Users, Wallet, XCircle,
} from 'lucide-react';
import ImageCarousel from '../../components/common/ImageCarousel';
import { BookingCard } from '../../components/tribe/TribeBookingCard';
import TribeHotelModal from '../../components/tribe/TribeHotelModal';
import InfluencerPage from './InfluencerPage';
import * as api from '../../services/api';
import { CustomerCodeLogin, NAVY, ORANGE } from '../../components/guides/GuideShared';
import { fmtDay } from '../../components/common/voucherModel';

/**
 * WOWGOA Tribe - "Stranger Trips" customer pages (PDF developer handover v1.0, section 5):
 *   /stranger-trips            hero, upcoming departures, how it works, safety, FAQ
 *   /stranger-trips/<slug>     one departure: room choice, traveller details, seat hold
 *   /customer?tab=stranger-trips  the signed-in traveller's bookings in Customer Portal (/account/my-trips also opens here)
 * Old /tribe links are redirected here. Every price comes from the server; nothing is calculated in the browser.
 * Listing cards show live seats only and the true departure status - never invented scarcity or reviews.
 */

const inr = (v) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const istStamp = (utc) => {
  if (!utc) return '';
  const d = new Date(String(utc).replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? utc : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const newKey = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2, 12)}`);
const tripHref = (d) => `/stranger-trips/${encodeURIComponent(d.slug || d.code)}`;

// Influencer links (?ref=CODE): the code is remembered for 30 days on this browser and sent with the booking
const REF_KEY = 'tribe_ref';
const REF_DAYS = 30;
function rememberRefFromUrl() {
  try {
    const code = new URLSearchParams(window.location.search).get('ref');
    if (code && /^[A-Za-z0-9]{3,20}$/.test(code)) localStorage.setItem(REF_KEY, JSON.stringify({ code: code.toUpperCase(), at: Date.now() }));
    return code ? code.toUpperCase() : '';
  } catch (e) { return ''; }
}
function currentRef() {
  try {
    const r = JSON.parse(localStorage.getItem(REF_KEY) || 'null');
    if (r && r.code && Date.now() - r.at < REF_DAYS * 86400000) return r.code;
  } catch (e) { /* ignore */ }
  return '';
}

function Shell({ children, title, subtitle, hero }) {
  return (
    <div style={{ minHeight: '100vh', background: '#F4F6FA' }}>
      <div style={{ background: 'linear-gradient(160deg,#0D1B2E 0%,#13304F 70%)' }}>
        <div className="container py-3 d-flex justify-content-between align-items-center">
          <a className="text-white text-decoration-none d-flex align-items-center fw-bold text-nowrap" style={{ gap: 8 }} href="/"><ArrowLeft size={16} /> WOW GOA</a>
          <div className="d-flex" style={{ gap: 8 }}>
            <a className="btn btn-sm btn-outline-light rounded-pill px-3 d-none d-sm-inline-block text-nowrap" href="/stranger-trips">All trips</a>
            <a className="btn btn-sm btn-light rounded-pill px-3 text-nowrap" href="/customer?tab=stranger-trips">My trips</a>
          </div>
        </div>
        <div className="container pb-4 text-white">
          {hero}
          {title && <h1 className="fw-bold fs-2 mb-1" style={{ color: '#fff' }}>{title}</h1>}
          {subtitle && <div className="mb-0" style={{ color: 'rgba(255,255,255,.7)' }}>{subtitle}</div>}
        </div>
      </div>
      <div className="container py-4">{children}</div>
    </div>
  );
}

function Alert({ kind = 'info', children }) {
  const t = { info: ['#EEF2FF', '#3730A3'], warn: ['#FFFBEB', '#92400E'], error: ['#FEF2F2', '#991B1B'], ok: ['#ECFDF3', '#166534'] }[kind];
  return <div className="rounded-3 small mb-3" style={{ background: t[0], color: t[1], padding: '10px 14px' }}>{children}</div>;
}

function Stepper({ label, hint, value, min, max, onChange, disabled, id }) {
  return (
    <div className="d-flex align-items-center justify-content-between py-2" style={{ borderTop: '1px solid #EEF2F7' }}>
      <div>
        <div className="fw-semibold" id={`${id}-label`}>{label}</div>
        {hint && <div className="text-muted" style={{ fontSize: 12 }}>{hint}</div>}
      </div>
      <div className="d-flex align-items-center" style={{ gap: 10 }} role="group" aria-labelledby={`${id}-label`}>
        <button type="button" className="btn btn-sm btn-outline-secondary rounded-circle d-inline-flex align-items-center justify-content-center" style={{ width: 32, height: 32 }} disabled={disabled || value <= min} onClick={() => onChange(value - 1)} aria-label={`Fewer ${label}`}><Minus size={14} /></button>
        <span className="fw-bold text-center" style={{ minWidth: 22 }} data-testid={id}>{value}</span>
        <button type="button" className="btn btn-sm btn-outline-secondary rounded-circle d-inline-flex align-items-center justify-content-center" style={{ width: 32, height: 32 }} disabled={disabled || value >= max} onClick={() => onChange(value + 1)} aria-label={`More ${label}`}><Plus size={14} /></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Landing: /stranger-trips
// ---------------------------------------------------------------------------

const HOW_IT_WORKS = [
  ['Choose a departure', 'Fixed dates, a set group size and one price per person.'],
  ['Pick your room', 'Your own private room, or share with one other traveller and pay half the room price.'],
  ['Hold your seat', 'Sign in, add your details and your seat is held while you pay.'],
  ['Pay and travel', 'Our team confirms your seat once your payment is verified.'],
];
const SAFETY = [
  'Adults only: every traveller must be 18 or older on the start date.',
  'Rooms are private by default. Shared rooms pair you strictly with one other traveller of the same gender who also chose to share.',
  'Your phone number and email are never shown to other travellers.',
  'WOW GOA operations approve every room allocation and stay in touch before the trip.',
];
const FAQ = [
  ['Is this a dating or matchmaking service?', 'No. Stranger Trips are curated group holidays for adults who want to travel with new people.'],
  ['How is the price worked out?', 'Trip price + your room. A private room costs the full room price; if you share with one other traveller you pay half. All prices are final, with taxes.'],
  ['What if nobody shares with me?', 'You keep the whole room. Our team will contact you to either pay the other half of the room or cancel with a refund. Nothing is charged automatically.'],
  ['Can I book for my friends?', 'Each traveller books their own seat with their own sign-in, so everyone gives their own details and consent.'],
  ['When is my seat confirmed?', 'Your seat is held while you pay. It is confirmed once WOW GOA verifies your payment.'],
];

/** Clickable hotel name trigger opening full hotel details without leaving Stranger Trips. */
function HotelNameTrigger({ name, city, onClick, light = false, showHint = false, inlineSpan = false, testId }) {
  if (!name) return null;
  const label = `${name}${city ? `, ${city}` : ''}`;
  const fire = (e) => { e.preventDefault(); e.stopPropagation(); onClick?.(); };
  const style = {
    color: light ? 'rgba(255,255,255,.94)' : NAVY,
    textDecoration: 'underline',
    textDecorationStyle: 'dotted',
    textUnderlineOffset: '3px',
    fontWeight: light ? 500 : 600,
    fontSize: 'inherit',
    lineHeight: 'inherit',
    cursor: 'pointer',
  };
  const body = (
    <>
      <span>{label}</span>
      {showHint && (
        <span className="badge rounded-pill fw-semibold ms-1" style={{ background: '#FFF7ED', color: '#C2410C', border: '1px solid #FED7AA', fontSize: 11, textDecoration: 'none' }}>
          View hotel details
        </span>
      )}
    </>
  );
  if (inlineSpan) {
    return (
      <span
        role="button"
        tabIndex={0}
        onClick={fire}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fire(e); }}
        data-testid={testId}
        title="View hotel photos, amenities & details"
        style={style}
      >
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={fire}
      data-testid={testId}
      title="View hotel photos, amenities & details"
      className="btn btn-link p-0 border-0 text-start d-inline-flex align-items-center flex-wrap gap-1 align-baseline"
      style={style}
    >
      {body}
    </button>
  );
}

function TripCard({ d, onOpenHotel }) {
  return (
    <a href={tripHref(d)} className="card border-0 shadow-sm rounded-4 h-100 text-decoration-none text-dark overflow-hidden" data-testid={`trip-card-${d.code}`}>
      {d.image_url ? (
        <div style={{ width: '100%', aspectRatio: '16 / 9', background: '#0D1B2E', overflow: 'hidden' }}>
          <img src={d.image_url} alt={d.title} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} onError={(e) => { e.currentTarget.parentElement.style.display = 'none'; }} />
        </div>
      ) : (
        <div style={{ height: 8, background: ORANGE }} />
      )}
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-start" style={{ gap: 8 }}>
          <div className="fw-bold fs-5" style={{ color: NAVY }}>{d.title}</div>
          <span className="badge rounded-pill text-nowrap" style={{ background: d.bookable ? '#DCFCE7' : '#F1F5F9', color: d.bookable ? '#15803D' : '#475569' }}>{d.status_label}</span>
        </div>
        <div className="text-muted small mb-1"><CalendarDays size={13} className="me-1" />{fmtDay(d.start_date)} · {d.duration_label}</div>
        <div className="text-muted small mb-2 d-flex align-items-start gap-1">
          <Hotel size={13} className="flex-shrink-0 mt-1" />
          <HotelNameTrigger name={d.hotel_name} city={d.hotel_city} onClick={() => onOpenHotel?.(d)} inlineSpan testId={`card-hotel-${d.code}`} />
        </div>
        <div className="small">
          {(d.private_from_price ?? d.from_price) !== null && (d.private_from_price ?? d.from_price) !== undefined
            ? <div>From <strong className="fs-6">{inr(d.private_from_price ?? d.from_price)}</strong> per person <span className="text-muted">({d.private_from_price !== null && d.private_from_price !== undefined ? 'private room' : 'sharing'}, incl. taxes)</span></div>
            : <div><strong className="fs-6">{inr(d.price_per_person)}</strong> per person + room</div>}
          {d.from_price !== null && d.from_price !== undefined && d.private_from_price !== null && d.private_from_price !== undefined && d.from_price < d.private_from_price && (
            <div className="text-muted">Shared room (same gender): from {inr(d.from_price)}</div>
          )}
          {(d.group_size_max || d.room_types?.length > 0) && (
            <div className="text-muted mt-1"><Users size={13} className="me-1" />{[d.group_size_max ? `Group of up to ${d.group_size_max}` : '', (d.room_types || []).join(', ')].filter(Boolean).join(' · ')}</div>
          )}
          {d.content?.highlights?.length > 0 && <div className="text-muted mt-1" style={{ fontSize: 12 }}>✓ {d.content.highlights.join(' · ')}</div>}
          {d.bookable && <div className="mt-1 fw-semibold" style={{ color: '#15803D' }}>{d.seats_left} seat{d.seats_left === 1 ? '' : 's'} left</div>}
        </div>
      </div>
    </a>
  );
}

function TripList({ onOpenHotel }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.tribePublicList().then((r) => (r.success ? setRows(r.departures || []) : setError(r.error || 'Could not load trips.')));
  }, []);
  const hero = (
    <div className="mb-2">
      <div className="text-uppercase fw-bold small mb-1" style={{ color: '#FDBA74', letterSpacing: 1 }}>WOWGOA Tribe · Stranger Trips</div>
      <h1 className="fw-bold mb-1" style={{ color: '#fff', fontSize: 'clamp(1.7rem, 4vw, 2.4rem)' }}>Arrive as Strangers. Leave as Friends.</h1>
      <p className="mb-0" style={{ color: 'rgba(255,255,255,.75)', maxWidth: 640 }}>Curated group holidays in Goa for adults. Fixed dates, your own seat, and rooms shared only with your consent.</p>
    </div>
  );
  return (
    <Shell hero={hero}>
      <h2 className="fw-bold fs-4 mb-3" style={{ color: NAVY }}>Upcoming departures</h2>
      {error && <Alert kind="error">{error}</Alert>}
      {!rows && !error && <div className="text-muted py-5 text-center"><Loader2 size={18} className="me-2" />Loading trips…</div>}
      {rows && rows.length === 0 && <Alert>No Stranger Trips are open right now. Please check back soon.</Alert>}
      <div className="row g-3 mb-5">
        {(rows || []).map((d) => <div className="col-md-6 col-lg-4" key={d.id}><TripCard d={d} onOpenHotel={onOpenHotel} /></div>)}
      </div>

      <div className="row g-4">
        <div className="col-lg-6">
          <h2 className="fw-bold fs-5 mb-3" style={{ color: NAVY }}>How it works</h2>
          <ol className="list-unstyled mb-0">
            {HOW_IT_WORKS.map(([t, s], i) => (
              <li key={t} className="d-flex mb-3" style={{ gap: 12 }}>
                <span className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold text-white flex-shrink-0" style={{ width: 30, height: 30, background: ORANGE }}>{i + 1}</span>
                <span><span className="fw-semibold d-block">{t}</span><span className="text-muted small">{s}</span></span>
              </li>
            ))}
          </ol>
        </div>
        <div className="col-lg-6">
          <h2 className="fw-bold fs-5 mb-3 d-flex align-items-center" style={{ color: NAVY, gap: 8 }}><ShieldCheck size={20} /> Safety and trust</h2>
          <ul className="list-unstyled mb-0">
            {SAFETY.map((s) => <li key={s} className="d-flex small mb-2" style={{ gap: 8 }}><CheckCircle2 size={16} className="flex-shrink-0 mt-1" style={{ color: '#15803D' }} /><span>{s}</span></li>)}
          </ul>
        </div>
      </div>

      <div className="rounded-4 mt-5 d-flex flex-wrap align-items-center justify-content-between gap-3" style={{ background: 'linear-gradient(135deg,#FFF7ED,#FFEDD5)', border: '1px solid #FED7AA', padding: '16px 20px' }}>
        <div>
          <div className="fw-bold" style={{ color: NAVY }}>Trip Captain or Instagram creator?</div>
          <div className="small text-muted">Track live Stranger Trip bookings, lead departures as Captain, and earn on confirmed seats.</div>
        </div>
        <a href="/stranger-trips/captain" className="btn text-white fw-bold rounded-pill px-4" style={{ background: ORANGE }}>Captain &amp; Influencer Portal</a>
      </div>

      <h2 className="fw-bold fs-5 mt-5 mb-3" style={{ color: NAVY }}>Questions</h2>
      <div className="row g-3">
        {FAQ.map(([q, a]) => (
          <div className="col-md-6" key={q}>
            <div className="bg-white rounded-4 shadow-sm h-100" style={{ padding: '14px 16px' }}>
              <div className="fw-semibold mb-1">{q}</div>
              <div className="text-muted small">{a}</div>
            </div>
          </div>
        ))}
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Trip page: individual seat booking (PDF sections 6, 7, 10)
// ---------------------------------------------------------------------------

function QuoteBox({ quote, errors, loading }) {
  if (loading && !quote) return <div className="text-muted small"><Loader2 size={14} className="me-1" />Working out your price…</div>;
  if (errors.length) return <Alert kind="warn"><ul className="mb-0 ps-3">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>;
  if (!quote) return <div className="text-muted small">Choose travellers and rooms to see your price.</div>;
  const rc = quote.room_cost;
  return (
    <div style={{ fontSize: 14, opacity: loading ? 0.6 : 1 }} data-testid="tribe-quote">
      <div className="d-flex justify-content-between"><span>Trip: {quote.trip.adults} adult{quote.trip.adults === 1 ? '' : 's'} × {inr(quote.trip.price_per_adult)}</span><span>{inr(quote.trip.total)}</span></div>
      {quote.trip.infants_free > 0 && <div className="d-flex justify-content-between text-success"><span>{quote.trip.infants_free} infant{quote.trip.infants_free === 1 ? '' : 's'} (under 5)</span><span>Free</span></div>}
      <div className="d-flex justify-content-between mt-1"><span>Rooms, {quote.nights} night{quote.nights === 1 ? '' : 's'}</span><span>{inr(rc.room_total_before_gst)}</span></div>
      {rc.lines.map((l) => <div key={l.room_type_id} className="text-muted" style={{ fontSize: 13 }}>{l.quantity} × {l.room_type_name}{l.has_extra_adult ? ' (incl. extra adult)' : ''}</div>)}
      <div className="d-flex justify-content-between text-muted"><span>GST on rooms</span><span>{inr(rc.gst)}</span></div>
      <div className="d-flex justify-content-between fw-bold fs-5 mt-2 pt-2" style={{ borderTop: '1px solid #CBD5E1' }}><span>Total (incl. taxes)</span><span data-testid="tribe-total">{inr(quote.total)}</span></div>
    </div>
  );
}

/** Family Booking - not part of the PDF handover; shown only when Super Admin has switched it on. */
function FamilyBooking({ dep, customer, setCustomer, onBooked }) {
  const bookable = !!dep.family?.enabled;
  const [adults, setAdults] = useState(2);
  const [infants, setInfants] = useState(0);
  const [rooms, setRooms] = useState(() => { const first = (dep.rooms || []).find((x) => x.rooms_left > 0); return first ? { [first.room_type_id]: 1 } : {}; });
  const [quote, setQuote] = useState(null);
  const [qErrors, setQErrors] = useState([]);
  const [qLoading, setQLoading] = useState(false);
  const [form, setForm] = useState({ lead_name: '', contact_phone: '', email: '', names: '', preferences: '' });
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bookError, setBookError] = useState('');
  const keyRef = useRef(newKey());
  const seq = useRef(0);
  const roomList = useMemo(() => Object.entries(rooms).filter(([, q]) => q > 0).map(([room_type_id, quantity]) => ({ room_type_id, quantity })), [rooms]);

  useEffect(() => {
    if (!bookable) return undefined;
    const my = ++seq.current;
    setQLoading(true);
    const t = setTimeout(async () => {
      const r = await api.tribeFamilyQuote({ departure_id: dep.id, adults, children: 0, infants, rooms: roomList });
      if (my !== seq.current) return;
      setQLoading(false);
      if (r.success) { setQuote(r.quote); setQErrors([]); } else { setQuote(null); setQErrors(r.errors || [r.error || 'Could not price this choice.']); }
    }, 350);
    return () => clearTimeout(t);
  }, [dep.id, bookable, adults, infants, roomList]);
  useEffect(() => { if (infants > adults) setInfants(adults); }, [adults, infants]);

  if (!bookable) return <Alert kind="info">{dep.family?.reason || 'Family booking is not available.'}</Alert>;
  const book = async (e) => {
    e.preventDefault();
    if (!quote) return;
    setBusy(true); setBookError('');
    const r = await api.tribeFamilyBook({
      departure_id: dep.id, adults, children: 0, infants, rooms: roomList,
      lead_name: form.lead_name.trim(), contact_phone: form.contact_phone.trim(), email: form.email.trim(), preferences: form.preferences.trim(),
      traveller_names: form.names.split('\n').map((s) => s.trim()).filter(Boolean),
      accept_terms: terms ? 1 : 0, expected_total: quote.total, idempotency_key: keyRef.current, ref_code: currentRef(),
    });
    setBusy(false);
    if (r.success) { keyRef.current = newKey(); onBooked(r.booking); return; }
    if (r.httpStatus === 401) { setCustomer(null); setBookError(r.error || 'Please sign in again to book.'); return; }
    if (r.busy) { setBookError(r.error || 'Someone else is booking right now. Please try again in a moment.'); return; }
    if (r.quote) setQuote(r.quote);
    setBookError(r.error || 'Could not book. Please try again.');
  };
  const totalRoomsChosen = roomList.reduce((s, r) => s + r.quantity, 0);
  return (
    <div className="row g-4">
      <div className="col-lg-7">
        <div className="card border-0 shadow-sm rounded-4 mb-3">
          <div className="card-body">
            <h5 className="fw-bold mb-1 d-flex align-items-center" style={{ gap: 8, color: NAVY }}><Users size={18} /> Family Booking</h5>
            <div className="text-muted small mb-2">Trip price {inr(dep.trip_price_per_person)} per adult, plus your rooms.</div>
            <Stepper id="tribe-adults" label="Adults" hint="12 years and above" value={adults} min={1} max={30} onChange={setAdults} />
            <Stepper id="tribe-infants" label="Infants" hint="Under 5 · free, share a bed with an adult" value={infants} min={0} max={adults} onChange={setInfants} />
          </div>
        </div>
        <div className="card border-0 shadow-sm rounded-4 mb-3">
          <div className="card-body">
            <h5 className="fw-bold mb-1 d-flex align-items-center" style={{ gap: 8, color: NAVY }}><BedDouble size={18} /> Rooms</h5>
            {(dep.rooms || []).map((r) => (
              <div key={r.room_type_id} className="d-flex justify-content-between align-items-center py-2" style={{ borderTop: '1px solid #EEF2F7', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div className="fw-semibold">{r.name}</div>
                  {r.room_cost_for_stay !== null && <div className="small">{inr(r.room_cost_for_stay)} for the stay</div>}
                  <div style={{ fontSize: 12, color: r.rooms_left > 2 ? '#15803D' : '#B45309' }}>{r.rooms_left > 0 ? `${r.rooms_left} left` : 'Sold out'}</div>
                </div>
                <div className="d-flex align-items-center" style={{ gap: 10 }}>
                  <button type="button" className="btn btn-sm btn-outline-secondary rounded-circle" style={{ width: 32, height: 32 }} aria-label={`Fewer ${r.name}`} disabled={!(rooms[r.room_type_id] > 0)} onClick={() => setRooms((x) => ({ ...x, [r.room_type_id]: Math.max(0, (x[r.room_type_id] || 0) - 1) }))}><Minus size={14} /></button>
                  <span className="fw-bold">{rooms[r.room_type_id] || 0}</span>
                  <button type="button" className="btn btn-sm btn-outline-secondary rounded-circle" style={{ width: 32, height: 32 }} aria-label={`More ${r.name}`} disabled={(rooms[r.room_type_id] || 0) >= r.rooms_left} onClick={() => setRooms((x) => ({ ...x, [r.room_type_id]: (x[r.room_type_id] || 0) + 1 }))}><Plus size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="col-lg-5">
        <div className="card border-0 shadow-sm rounded-4" style={{ position: 'sticky', top: 16 }}>
          <div className="card-body">
            <h5 className="fw-bold mb-3" style={{ color: NAVY }}>Your price</h5>
            <QuoteBox quote={quote} errors={qErrors} loading={qLoading} />
            {quote && !qLoading && (
              <div className="mt-4">
                {!customer ? <CustomerCodeLogin title="Sign in to book" onLoggedIn={() => setCustomer(true)} /> : (
                  <form onSubmit={book}>
                    <div className="mb-2"><label className="form-label small fw-semibold" htmlFor="tribe-lead">Lead traveller's full name</label><input id="tribe-lead" className="form-control form-control-sm" value={form.lead_name} onChange={(e) => setForm((f) => ({ ...f, lead_name: e.target.value }))} maxLength={120} required /></div>
                    <div className="mb-2"><label className="form-label small fw-semibold" htmlFor="tribe-phone">Contact mobile number</label><input id="tribe-phone" type="tel" className="form-control form-control-sm" value={form.contact_phone} onChange={(e) => setForm((f) => ({ ...f, contact_phone: e.target.value }))} maxLength={20} required /></div>
                    <div className="mb-2"><label className="form-label small fw-semibold" htmlFor="tribe-names">Other travellers' names (optional, one per line)</label><textarea id="tribe-names" className="form-control form-control-sm" rows={2} value={form.names} onChange={(e) => setForm((f) => ({ ...f, names: e.target.value }))} /></div>
                    <div className="form-check mb-3"><input className="form-check-input" type="checkbox" id="tribe-terms" checked={terms} onChange={(e) => setTerms(e.target.checked)} /><label className="form-check-label small" htmlFor="tribe-terms">I have read and accept the booking terms.</label></div>
                    {bookError && <Alert kind="error">{bookError}</Alert>}
                    <button type="submit" className="btn w-100 text-white fw-bold rounded-pill" style={{ background: ORANGE }} disabled={busy || !terms || !totalRoomsChosen}>{busy ? 'Booking…' : `Hold my rooms · ${inr(quote.total)}`}</button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Trip page = the normal trip-package flow: 1. Trip  2. Traveller Details  3. Payment  4. Confirmation.
// Every price and availability answer comes from the server (tribe_stranger_quote / tribe_stranger_book).

const STEPS = [['details', 'Trip'], ['travellers', 'Traveller Details'], ['payment', 'Payment'], ['confirmation', 'Confirmation']];

function StepIndicator({ step, onGo }) {
  const at = STEPS.findIndex(([k]) => k === step);
  return (
    <div className="bg-white rounded-4 shadow-sm py-3 px-2 mb-4" data-testid="trip-steps">
      <div className="d-flex align-items-center justify-content-center flex-wrap gap-2 gap-md-4">
        {STEPS.map(([k, label], i) => {
          const done = i < at;
          const current = i === at;
          const canGo = done && step !== 'confirmation' && i < 2;
          return (
            <React.Fragment key={k}>
              {i > 0 && <ChevronRight size={14} className="text-muted opacity-50 d-none d-sm-inline" />}
              <button type="button" disabled={!canGo} onClick={() => canGo && onGo(k)} className={`btn btn-link text-decoration-none p-0 d-flex align-items-center gap-2 fw-bold ${current ? 'text-primary' : done ? 'text-success' : 'text-muted'}`} style={{ fontSize: '0.85rem', opacity: 1 }} aria-current={current ? 'step' : undefined}>
                <span className={`rounded-circle d-inline-flex align-items-center justify-content-center ${current ? 'bg-primary text-white' : done ? 'bg-success text-white' : 'bg-light text-muted border'}`} style={{ width: 24, height: 24, fontSize: 11 }}>{done ? '✓' : i + 1}</span>
                <span>{i + 1}. {label}</span>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

function Section({ icon, title, children, testid }) {
  return (
    <div className="card border-0 shadow-sm rounded-4 mb-4" data-testid={testid}>
      <div className="card-body" style={{ padding: '20px 22px' }}>
        <h5 className="fw-bold mb-3 d-flex align-items-center gap-2" style={{ color: NAVY }}>{icon}{title}</h5>
        {children}
      </div>
    </div>
  );
}

/**
 * "Who's going" bus seat map. Seats are given in booking order. Confirmed (paid) travellers show
 * their first name and city only; unpaid seats show "Reserved". All data comes from the server.
 */
const SEAT_STYLE = {
  BOOKED: { bg: '#FFF1EA', bd: ORANGE, fg: NAVY },
  RESERVED: { bg: '#FEF3C7', bd: '#F59E0B', fg: '#92400E' },
  FREE: { bg: '#F0FDF4', bd: '#22C55E', fg: '#15803D' },
  CLOSED: { bg: '#F1F5F9', bd: '#CBD5E1', fg: '#94A3B8' },
};
function SeatMap({ map }) {
  if (!map || !map.total) return null;
  const rows = [];
  for (let i = 0; i < map.seats.length; i += 4) rows.push(map.seats.slice(i, i + 4));
  const closed = map.seats.filter((s) => s.state === 'CLOSED').length;
  const seat = (s) => {
    const st = SEAT_STYLE[s.state] || SEAT_STYLE.CLOSED;
    const label = s.state === 'BOOKED' ? `${s.name}${s.city ? ` · ${s.city}` : ''}` : s.state === 'RESERVED' ? 'Reserved' : s.state === 'FREE' ? 'Free' : 'Not available';
    return (
      <div
        key={s.no}
        className="tribe-seat"
        title={`Seat ${s.no}: ${label}`}
        data-state={s.state}
        style={{ background: st.bg, borderColor: st.bd, color: st.fg }}
      >
        <span className="tribe-seat-no">{s.no}</span>
        {s.state === 'BOOKED' ? (
          <>
            <span className="tribe-seat-name">{s.name}</span>
            {s.city && <span className="tribe-seat-city"><MapPin size={10} className="flex-shrink-0" />{s.city}</span>}
          </>
        ) : (
          <span className="tribe-seat-state">{s.state === 'RESERVED' ? 'Reserved' : s.state === 'FREE' ? 'Free' : 'Not available'}</span>
        )}
      </div>
    );
  };
  return (
    <>
      <div className="d-flex flex-wrap small mb-3" style={{ gap: 14 }}>
        {[['BOOKED', `${map.booked} going`], ['RESERVED', `${map.reserved} reserved`], ['FREE', `${map.free} free`], ...(closed > 0 ? [['CLOSED', `${closed} not available`]] : [])].map(([k, t]) => (
          <span key={k} className="d-inline-flex align-items-center" style={{ gap: 6 }}>
            <span style={{ width: 14, height: 14, borderRadius: 4, background: SEAT_STYLE[k].bg, border: `2px solid ${SEAT_STYLE[k].bd}` }} />{t}
          </span>
        ))}
      </div>
      <div className="tribe-bus" data-testid="seat-map">
        <div className="tribe-bus-front"><span>Front</span><span className="tribe-bus-wheel" aria-hidden="true" /></div>
        {rows.map((r, i) => (
          <div className="tribe-bus-row" key={i}>
            {r[0] ? seat(r[0]) : <span />}
            {r[1] ? seat(r[1]) : <span />}
            <span className="tribe-bus-aisle" />
            {r[2] ? seat(r[2]) : <span />}
            {r[3] ? seat(r[3]) : <span />}
          </div>
        ))}
      </div>
      {closed > 0 && (
        <div className="small text-muted mt-2">
          {map.free > 0
            ? 'Grey seats are not open for booking right now. They may open later if more rooms are added.'
            : 'Grey seats cannot be booked right now.'}
        </div>
      )}
      <div className="small text-muted mt-2">Only the first name and city of confirmed travellers are shown. Phone numbers and emails are never shared.</div>
      <style>{`
        .tribe-bus { border: 2px solid #E2E8F0; border-radius: 28px 28px 16px 16px; padding: 14px; background: #fff; }
        .tribe-bus-front { display: flex; justify-content: space-between; align-items: center; padding: 0 6px 12px; margin-bottom: 12px; border-bottom: 2px dashed #E2E8F0; font-size: 12px; font-weight: 700; color: #64748B; text-transform: uppercase; letter-spacing: .06em; }
        .tribe-bus-wheel { width: 28px; height: 28px; border-radius: 50%; border: 4px solid #94A3B8; position: relative; }
        .tribe-bus-wheel::after { content: ''; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: #94A3B8; }
        .tribe-bus-row { display: grid; grid-template-columns: 1fr 1fr 22px 1fr 1fr; gap: 8px; margin-bottom: 8px; }
        .tribe-seat { position: relative; min-height: 64px; min-width: 0; border: 2px solid; border-radius: 12px 12px 6px 6px; padding: 16px 6px 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; line-height: 1.2; }
        .tribe-seat-no { position: absolute; top: 3px; left: 7px; font-size: 10px; font-weight: 700; opacity: .7; }
        .tribe-seat-name { font-weight: 800; font-size: 13.5px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .tribe-seat-city { display: inline-flex; align-items: center; gap: 2px; font-size: 11.5px; color: #64748B; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .tribe-seat-state { font-size: 12px; font-weight: 700; }
        @media (max-width: 576px) {
          .tribe-bus { padding: 10px; }
          .tribe-bus-row { gap: 5px; grid-template-columns: 1fr 1fr 12px 1fr 1fr; }
          .tribe-seat { min-height: 58px; padding: 15px 3px 5px; }
          .tribe-seat-name { font-size: 12px; }
          .tribe-seat-city { font-size: 10px; }
        }
      `}</style>
    </>
  );
}

function Itinerary({ days }) {
  const [open, setOpen] = useState(0);
  return days.map((d, i) => (
    <div key={i} className="border rounded-3 mb-2 overflow-hidden">
      <button type="button" className="btn w-100 text-start d-flex align-items-center justify-content-between gap-2 bg-light" style={{ padding: '10px 14px' }} onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>
        <span className="d-flex align-items-center gap-2" style={{ minWidth: 0 }}>
          <span className="badge rounded-pill text-white flex-shrink-0" style={{ background: ORANGE }}>Day {d.day || i + 1}</span>
          <span className="fw-semibold">{d.title}</span>
        </span>
        <ChevronDown size={16} style={{ transform: open === i ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
      </button>
      {open === i && d.details && <div className="small text-muted" style={{ padding: '10px 14px', whiteSpace: 'pre-line' }}>{d.details}</div>}
    </div>
  ));
}

/** Room choices: for each room type, Private (full room price) or Shared with one other traveller (half). */
const optKey = (o) => `${o.block_id}:${o.room_option}`;
function RoomOptions({ options, sel, onPick, compact }) {
  return options.map((o) => {
    const full = o.places_left < 1;
    const k = optKey(o);
    return (
      <label key={k} className="d-flex align-items-start py-2" style={{ gap: 10, borderTop: '1px solid #EEF2F7', cursor: full ? 'not-allowed' : 'pointer', opacity: full ? 0.55 : 1 }}>
        <input type="radio" className="form-check-input mt-1" name={compact ? 'room-compact' : 'room-full'} value={k} checked={sel === k} disabled={full} onChange={() => onPick(k)} aria-label={`${o.label}: ${o.room_type_name}${compact ? ' (summary)' : ''}`} />
        <span className="flex-grow-1" style={{ minWidth: 0 }}>
          <span className="d-flex justify-content-between flex-wrap" style={{ gap: 8 }}>
            <span className="fw-semibold">{o.label}{compact ? '' : ` · ${o.room_type_name}`}</span>
            <span className="fw-bold">{inr(o.price)}</span>
          </span>
          <span className="text-muted d-block" style={{ fontSize: 12 }}>
            {compact ? `${o.room_type_name} · ` : ''}
            {o.room_option === 'PRIVATE' ? `Your own room · room ${inr(o.room_share)}` : `Share with 1 same-gender traveller · half the room ${inr(o.room_share)}`}
            {!compact && o.bed_type ? ` · ${o.bed_type}` : ''}{!compact && o.view_type ? ` · ${o.view_type}` : ''}
            {' · '}{full ? 'Full' : o.room_option === 'PRIVATE' ? `${o.places_left} room${o.places_left === 1 ? '' : 's'} left` : `${o.places_left} place${o.places_left === 1 ? '' : 's'} left`}
          </span>
        </span>
      </label>
    );
  });
}

function TripSummary({ dep, quote, onOpenHotel, children }) {
  return (
    <div className="card border-0 shadow-sm rounded-4" style={{ position: 'sticky', top: 16 }} data-testid="trip-summary">
      <div className="card-body">
        <div className="text-uppercase fw-bold small text-muted mb-1">Your trip</div>
        <div className="fw-bold fs-5 mb-1" style={{ color: NAVY }}>{dep.title}</div>
        <div className="small text-muted mb-1"><CalendarDays size={13} className="me-1" />{fmtDay(dep.start_date)} to {fmtDay(dep.end_date)} · {dep.duration_label}</div>
        <div className="small text-muted mb-2 d-flex align-items-start gap-1">
          <Hotel size={13} className="flex-shrink-0 mt-1" />
          <HotelNameTrigger name={dep.hotel_name} city={dep.hotel_city} onClick={() => onOpenHotel?.(dep)} testId="summary-hotel-link" />
        </div>
        {quote ? (
          <div className="rounded-3 mb-2" style={{ background: '#F8FAFC', padding: '10px 12px', fontSize: 14 }} data-testid="seat-quote">
            <div className="d-flex justify-content-between"><span>Trip price</span><span>{inr(quote.package.price_per_person)}</span></div>
            {quote.room_charge && <div className="d-flex justify-content-between"><span>{quote.room_option === 'SHARED' ? 'Shared room (half)' : 'Private room'}</span><span>{inr(quote.room_charge.price)}</span></div>}
            <div className="text-muted" style={{ fontSize: 12 }}>{quote.room.label} · {quote.room.room_type_name} · {quote.nights} night{quote.nights === 1 ? '' : 's'}</div>
            <div className="d-flex justify-content-between fw-bold fs-5 mt-2 pt-2" style={{ borderTop: '1px solid #CBD5E1' }}><span>Total (incl. taxes)</span><span data-testid="seat-total">{inr(quote.total)}</span></div>
          </div>
        ) : (
          <div className="mb-2">{(dep.private_from_price ?? dep.from_price) ? <>From <span className="fw-bold fs-4" style={{ color: ORANGE }}>{inr(dep.private_from_price ?? dep.from_price)}</span> <span className="small text-muted">per person, incl. taxes</span></> : <span className="small text-muted">Trip {inr(dep.price_per_person)} per person + room</span>}</div>
        )}
        {children}
      </div>
    </div>
  );
}

const readCustomerSummary = () => {
  try {
    if (!api.getCustomerToken()) return null;
    const u = JSON.parse(localStorage.getItem('customerUser') || 'null');
    return u ? { name: u.name || '', email: u.email || '', phone: u.phone || '' } : {};
  } catch {
    return null;
  }
};

function TripPage({ slug, onOpenHotel }) {
  const [dep, setDep] = useState(null);
  const [error, setError] = useState('');
  const [customer, setCustomer] = useState(() => readCustomerSummary());
  const [step, setStepRaw] = useState('details');
  const [mode, setMode] = useState('seat'); // 'seat' | 'family' (family only when Super Admin switched it on)
  const [sel, setSel] = useState(''); // `${block_id}:${PRIVATE|SHARED}`
  const [form, setForm] = useState({ full_name: '', date_of_birth: '', gender: '', city: '', contact_phone: '' });
  const [terms, setTerms] = useState(false);
  const [quote, setQuote] = useState(null);
  const [qError, setQError] = useState('');
  const [qLoading, setQLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [booking, setBooking] = useState(null);
  const keyRef = useRef(newKey());
  const seq = useRef(0);

  const setStep = (s) => { setStepRaw(s); setErr(''); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const switchCustomerAccount = () => {
    try {
      localStorage.removeItem('customerUser');
      window.dispatchEvent(new Event('customer-session-updated'));
    } catch { /* storage blocked */ }
    setCustomer(null);
    setBooking(null);
    setErr('');
    setStep('travellers');
  };

  useEffect(() => {
    const fromLink = rememberRefFromUrl();
    api.tribePublicGet(slug).then((r) => {
      if (!r.success) { setError(r.httpStatus === 404 ? 'This trip was not found or is no longer available.' : (r.error || 'Could not load this trip.')); return; }
      setDep(r.departure);
      // Count one visit per browser session for an influencer link
      if (fromLink) {
        const k = `tribe_ref_click_${fromLink}_${r.departure.id}`;
        try { if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, '1'); api.tribeRefClick(fromLink, r.departure.id); } } catch (e) { /* ignore */ }
      }
      const opts = r.departure.stranger?.options || [];
      const first = opts.find((o) => o.room_option === 'PRIVATE' && o.places_left > 0) || opts.find((o) => o.places_left > 0); // private room by default
      if (first) setSel(optKey(first));
      // An old link (trip code) shows the trip's own web address from now on
      if (r.departure.slug && window.location.pathname !== `/stranger-trips/${r.departure.slug}`) window.history.replaceState(null, '', `/stranger-trips/${r.departure.slug}`);
    });
  }, [slug]);

  const info = dep?.stranger || { enabled: false, options: [] };
  const option = (info.options || []).find((o) => optKey(o) === sel) || null;
  const blockId = option?.block_id || '';
  const shared = option?.room_option === 'SHARED';

  // Live price and availability from the server; gender matters for same-gender shared rooms
  useEffect(() => {
    if (!dep || !info.enabled || !blockId || booking) return undefined;
    const my = ++seq.current;
    setQLoading(true);
    const t = setTimeout(async () => {
      const r = await api.tribeStrangerQuote({
        departure_id: dep.id,
        block_id: blockId,
        room_option: option?.room_option || 'PRIVATE',
        ...(form.gender ? { gender: form.gender } : {}),
      });
      if (my !== seq.current) return;
      setQLoading(false);
      if (r.success) { setQuote(r.quote); setQError(''); } else { setQuote(null); setQError(r.error || 'Could not price this choice.'); }
    }, 250);
    return () => clearTimeout(t);
  }, [dep, sel, form.gender, info.enabled, booking]);

  if (error) return <Shell title="Stranger Trips"><Alert kind="error">{error} <a href="/stranger-trips">See all trips</a>.</Alert></Shell>;
  if (!dep) return <Shell title="Stranger Trips"><div className="text-muted py-5 text-center"><Loader2 size={18} className="me-2" />Loading…</div></Shell>;

  const c = dep.content || {};
  const photos = c.gallery?.length ? c.gallery : (dep.image_url ? [dep.image_url] : []);
  const familyOn = !!dep.family?.enabled;
  const maxDob = (() => { const d = new Date(`${dep.start_date}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() - (info.min_age || 18)); return d.toISOString().slice(0, 10); })();
  const detailsOk = form.full_name.trim().length >= 2 && form.date_of_birth && form.date_of_birth <= maxDob && form.gender && form.city.trim().length >= 2 && form.contact_phone.trim().length >= 10;

  const hold = async () => {
    if (!quote) return;
    setBusy(true); setErr('');
    const r = await api.tribeStrangerBook({
      departure_id: dep.id, block_id: blockId, room_option: option?.room_option || 'PRIVATE',
      full_name: form.full_name.trim(), date_of_birth: form.date_of_birth, gender: form.gender, city: form.city.trim(), contact_phone: form.contact_phone.trim(),
      accept_terms: terms ? 1 : 0, expected_total: quote.total, idempotency_key: keyRef.current, ref_code: currentRef(),
    });
    setBusy(false);
    if (r.success) { keyRef.current = newKey(); setBooking(r.booking); return; }
    if (r.httpStatus === 401) { setCustomer(null); setStep('travellers'); return; }
    if (r.busy) { setErr(r.error || 'Someone else is booking right now. Please try again in a moment.'); return; }
    if (r.quote) setQuote(r.quote);
    setErr(r.error || 'Could not book. Please try again.');
  };
  const onBookingChange = (nb) => { setBooking(nb); if (nb.status === 'PAYMENT_SUBMITTED' || nb.status === 'CONFIRMED') setStep('confirmation'); };
  const subtitle = (
    <span>
      {fmtDay(dep.start_date)} to {fmtDay(dep.end_date)} · {dep.duration_label}
      {dep.hotel_name && (
        <>
          {' · '}
          <HotelNameTrigger name={dep.hotel_name} city={dep.hotel_city} onClick={() => onOpenHotel?.(dep)} light testId="header-hotel-link" />
        </>
      )}
    </span>
  );

  // ---- Family Booking (only when Super Admin switched it on): the older one-page flow ----
  if (familyOn && mode === 'family') {
    return (
      <Shell title={dep.title} subtitle={subtitle}>
        <button type="button" className="btn btn-link px-0 mb-2" onClick={() => setMode('seat')}><ArrowLeft size={15} className="me-1" />Back to the trip</button>
        <FamilyBooking dep={dep} customer={customer} setCustomer={setCustomer} onBooked={(b) => { setBooking(b); setMode('seat'); setStepRaw('payment'); }} />
      </Shell>
    );
  }

  return (
    <Shell title={dep.title} subtitle={subtitle}>
      <StepIndicator step={step} onGo={setStep} />

      {step === 'details' && (
        <div className="row g-4">
          <div className="col-lg-8">
            <div className="card border-0 shadow-sm rounded-4 p-3 mb-4">
              {photos.length ? <ImageCarousel images={photos} alt={dep.title} height="400px" rounded="14px" /> : <div className="rounded-3" style={{ height: 120, background: `linear-gradient(135deg, ${NAVY}, ${ORANGE})` }} />}
              <div className="d-flex flex-wrap mt-3" style={{ gap: 8 }}>
                <span className="badge rounded-pill" style={{ background: dep.bookable ? '#DCFCE7' : '#F1F5F9', color: dep.bookable ? '#15803D' : '#475569', fontSize: 12, padding: '6px 12px' }}>{dep.status_label}</span>
                <span className="badge rounded-pill bg-white text-dark border" style={{ fontSize: 12, padding: '6px 12px' }}><CalendarDays size={12} className="me-1" />{dep.duration_label}</span>
                {dep.group_size_max && <span className="badge rounded-pill bg-white text-dark border" style={{ fontSize: 12, padding: '6px 12px' }}><Users size={12} className="me-1" />Group of up to {dep.group_size_max}</span>}
                {dep.captain?.name && <span className="badge rounded-pill bg-white border" style={{ fontSize: 12, padding: '6px 12px', color: '#5B21B6' }}>Trip Captain: {dep.captain.name}{dep.captain.handle ? ` (@${dep.captain.handle})` : ''}</span>}
                {dep.bookable && <span className="badge rounded-pill bg-white border" style={{ fontSize: 12, padding: '6px 12px', color: '#15803D' }}>{dep.seats_left} seat{dep.seats_left === 1 ? '' : 's'} left</span>}
                <span className="badge rounded-pill bg-white text-muted border" style={{ fontSize: 12, padding: '6px 12px' }}><Clock size={12} className="me-1" />Bookings close {fmtDay(dep.booking_close_date)}</span>
              </div>
            </div>
            {dep.description && <Section icon={<Info size={18} />} title="Overview" testid="sec-overview"><p className="mb-0 text-muted" style={{ whiteSpace: 'pre-line' }}>{dep.description}</p></Section>}
            {dep.seat_map?.total > 0 && <Section icon={<Users size={18} />} title="Who's going" testid="sec-seats"><SeatMap map={dep.seat_map} /></Section>}
            {c.highlights?.length > 0 && (
              <Section icon={<Sparkles size={18} />} title="Highlights" testid="sec-highlights">
                <div className="row g-2">{c.highlights.map((h) => <div className="col-md-6 small d-flex gap-2" key={h}><CheckCircle2 size={16} className="flex-shrink-0 mt-1" style={{ color: ORANGE }} /><span>{h}</span></div>)}</div>
              </Section>
            )}
            {c.itinerary?.length > 0 && <Section icon={<CalendarDays size={18} />} title="Day-by-day itinerary" testid="sec-itinerary"><Itinerary days={c.itinerary} /></Section>}
            <Section icon={<BedDouble size={18} />} title="Your stay" testid="sec-stay">
              <div className="mb-1">
                <HotelNameTrigger name={dep.hotel_name} city={dep.hotel_city} onClick={() => onOpenHotel?.(dep)} showHint testId="stay-hotel-link" />
              </div>
              <div className="small text-muted mb-2">{dep.nights} night{dep.nights === 1 ? '' : 's'} · your own private room, or share with one other traveller and pay half the room price</div>
              {info.options?.length ? <RoomOptions options={info.options} sel={sel} onPick={setSel} /> : <div className="small text-muted">Room options will appear when booking opens.</div>}
            </Section>
            {(c.inclusions?.length > 0 || c.exclusions?.length > 0) && (
              <Section icon={<ListChecks size={18} />} title="What's included" testid="sec-inclusions">
                <div className="row g-3">
                  <div className="col-md-6">{(c.inclusions || []).map((x) => <div key={x} className="small d-flex gap-2 mb-1"><CheckCircle2 size={16} className="flex-shrink-0 mt-1" style={{ color: '#15803D' }} /><span>{x}</span></div>)}</div>
                  <div className="col-md-6">{(c.exclusions || []).map((x) => <div key={x} className="small d-flex gap-2 mb-1"><XCircle size={16} className="flex-shrink-0 mt-1" style={{ color: '#B91C1C' }} /><span>{x}</span></div>)}</div>
                </div>
              </Section>
            )}
            {c.pickup_info && <Section icon={<MapPin size={18} />} title="Pickup and meeting point" testid="sec-pickup"><p className="mb-0 small text-muted" style={{ whiteSpace: 'pre-line' }}>{c.pickup_info}</p></Section>}
            <Section icon={<ShieldCheck size={18} />} title="Policies and safety" testid="sec-policies">
              {c.policies && <p className="small text-muted" style={{ whiteSpace: 'pre-line' }}>{c.policies}</p>}
              <ul className="small text-muted mb-0 ps-3">
                <li>Adults only: travellers must be {info.min_age || 18} or older on the start date. Carry a valid photo ID.</li>
                <li>Your seat is held for {dep.hold_hours} hours while you pay; it is confirmed once WOW GOA verifies the payment.</li>
                <li>Your phone number and email are never shown to other travellers. Once your booking is confirmed, your first name and city appear on the trip's seat map.</li>
                {!c.policies && <li>To change or cancel after paying, contact our helpline.</li>}
              </ul>
            </Section>
          </div>
          <div className="col-lg-4">
            <TripSummary dep={dep} quote={quote} onOpenHotel={onOpenHotel}>
              {!dep.bookable ? <Alert kind="info">{dep.not_bookable_reason}</Alert> : (
                <>
                  <div className="small fw-semibold mt-1">Your room</div>
                  <RoomOptions options={info.options} sel={sel} onPick={setSel} compact />
                  {qError && <div className="mt-2"><Alert kind="warn">{qError}</Alert></div>}
                  <button type="button" className="btn w-100 text-white fw-bold rounded-pill mt-2" style={{ background: ORANGE }} disabled={!quote || qLoading} onClick={() => setStep('travellers')}>Book my seat</button>
                  {familyOn && <button type="button" className="btn btn-link w-100 small mt-1" onClick={() => setMode('family')}>Booking for family or friends together?</button>}
                </>
              )}
            </TripSummary>
          </div>
        </div>
      )}

      {step === 'travellers' && (
        <div className="row g-4">
          <div className="col-lg-8">
            <Section icon={<User size={18} />} title="Traveller details" testid="sec-traveller">
              {!customer ? (
                <div style={{ maxWidth: 520 }}><CustomerCodeLogin title="Sign in to continue" onLoggedIn={(u) => setCustomer(u || readCustomerSummary() || {})} /></div>
              ) : (
                <form onSubmit={(e) => { e.preventDefault(); if (detailsOk && quote && !qError) setStep('payment'); }}>
                  <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 rounded-3 bg-light border px-3 py-2 mb-3 small">
                    <span>
                      Signed in as <strong>{customer.email || customer.phone || customer.name || 'your account'}</strong>
                    </span>
                    <button type="button" className="btn btn-link btn-sm p-0 fw-semibold" onClick={switchCustomerAccount}>
                      Use a different account
                    </button>
                  </div>
                  <div className="text-muted small mb-3">One seat per traveller. Enter your details exactly as on your photo ID.</div>
                  <div className="mb-2">
                    <label className="form-label small fw-semibold" htmlFor="seat-name">Full name (as on your ID)</label>
                    <input id="seat-name" className="form-control" value={form.full_name} onChange={set('full_name')} maxLength={120} required />
                  </div>
                  <div className="row g-2 mb-2">
                    <div className="col-sm-6">
                      <label className="form-label small fw-semibold" htmlFor="seat-dob">Date of birth</label>
                      <input id="seat-dob" type="date" className="form-control" max={maxDob} value={form.date_of_birth} onChange={set('date_of_birth')} required />
                      <div className="form-text">Must be {info.min_age || 18}+ on {fmtDay(dep.start_date)}.</div>
                    </div>
                    <div className="col-sm-6">
                      <label className="form-label small fw-semibold" htmlFor="seat-gender">Gender</label>
                      <select id="seat-gender" className="form-select" value={form.gender} onChange={set('gender')} required>
                        <option value="">Choose…</option>
                        {Object.entries(info.genders || {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="row g-2 mb-3">
                    <div className="col-sm-6">
                      <label className="form-label small fw-semibold" htmlFor="seat-city">City you live in</label>
                      <input id="seat-city" className="form-control" value={form.city} onChange={set('city')} maxLength={80} required />
                      <div className="form-text">Shown with your first name on the trip's seat map once confirmed.</div>
                    </div>
                    <div className="col-sm-6">
                      <label className="form-label small fw-semibold" htmlFor="seat-phone">Mobile number</label>
                      <input id="seat-phone" type="tel" inputMode="tel" autoComplete="tel" className="form-control" placeholder="10-digit, or +country code" value={form.contact_phone} onChange={set('contact_phone')} maxLength={20} required />
                    </div>
                  </div>
                  {shared && (
                    <div className="rounded-3 mb-3" style={{ background: '#FFF7ED', border: '1px solid #FED7AA', padding: '12px 14px' }} data-testid="share-consent-box">
                      <div className="fw-semibold small mb-1"><HeartHandshake size={15} className="me-1" />Same-gender shared room</div>
                      <ul className="small text-muted mb-0 ps-3">
                        <li>You share strictly with one other traveller of the <strong>same gender</strong> who also chose to share.</li>
                        <li>If nobody else of the same gender shares, you keep the whole room. Our team will contact you to pay the other half or cancel with a refund. Nothing is charged automatically.</li>
                        <li>Want your own private room instead? Go back and choose Private room.</li>
                      </ul>
                    </div>
                  )}
                  {qError && <Alert kind="warn">{qError}</Alert>}
                  <div className="d-flex justify-content-between flex-wrap gap-2">
                    <button type="button" className="btn btn-outline-secondary rounded-pill" onClick={() => setStep('details')}><ArrowLeft size={15} className="me-1" />Back to trip</button>
                    <button type="submit" className="btn text-white fw-bold rounded-pill px-4" style={{ background: ORANGE }} disabled={!detailsOk || !quote || !!qError || qLoading}>Continue to payment</button>
                  </div>
                </form>
              )}
            </Section>
          </div>
          <div className="col-lg-4"><TripSummary dep={dep} quote={quote} onOpenHotel={onOpenHotel} /></div>
        </div>
      )}

      {step === 'payment' && (
        <div className="row g-4">
          <div className="col-lg-8">
            {!booking ? (
              <Section icon={<Wallet size={18} />} title="Review and pay" testid="sec-review">
                <div className="row g-2 small mb-3">
                  <div className="col-sm-6"><span className="text-muted">Traveller: </span><strong>{form.full_name}</strong></div>
                  <div className="col-sm-6"><span className="text-muted">Born: </span>{fmtDay(form.date_of_birth)}</div>
                  <div className="col-sm-6"><span className="text-muted">City: </span>{form.city}</div>
                  <div className="col-sm-6"><span className="text-muted">Mobile: </span>{form.contact_phone}</div>
                  <div className="col-sm-6"><span className="text-muted">Room: </span>{option?.label} · {option?.room_type_name}</div>
                  {shared && <div className="col-sm-6"><span className="text-muted">Roommate: </span>same gender</div>}
                </div>
                <div className="rounded-3 small mb-2" style={{ background: '#F8FAFC', padding: '10px 12px' }}>
                  <div className="fw-semibold mb-1"><Info size={13} className="me-1" />Booking terms</div>
                  <ul className="mb-0 ps-3 text-muted">
                    <li>One seat per traveller, at least {info.min_age || 18} years old on the start date. Carry a valid photo ID.</li>
                    <li>Your seat is held for {dep.hold_hours} hours. Pay the full amount by UPI or bank transfer and submit the UTR within that time.</li>
                    <li>Your seat is confirmed once WOW GOA verifies the payment. Prices include taxes.</li>
                    {shared ? <li>Shared room: you share strictly with one other traveller of the same gender who also chose to share. If nobody else shares, our team contacts you to pay the other half or cancel with a refund.</li> : <li>Private room: the whole room is yours.</li>}
                    {c.policies ? <li>The trip policies shown on the trip page apply.</li> : <li>To change or cancel after paying, contact our helpline.</li>}
                  </ul>
                </div>
                <div className="form-check mb-3">
                  <input className="form-check-input" type="checkbox" id="seat-terms" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
                  <label className="form-check-label small" htmlFor="seat-terms">I have read and accept the booking terms.</label>
                </div>
                {err && (
                  <Alert kind="error">
                    <div>{err}</div>
                    {/already have a seat/i.test(err) && (
                      <div className="d-flex flex-wrap gap-3 mt-2 pt-2 border-top border-danger border-opacity-25">
                        <a className="fw-semibold text-decoration-underline text-reset" href="/customer?tab=stranger-trips">Open My Stranger Trips</a>
                        <button type="button" className="btn btn-link btn-sm p-0 fw-semibold text-decoration-underline text-reset" onClick={switchCustomerAccount}>
                          Booking for another person? Sign in with their email
                        </button>
                      </div>
                    )}
                  </Alert>
                )}
                <div className="d-flex justify-content-between flex-wrap gap-2">
                  <button type="button" className="btn btn-outline-secondary rounded-pill" onClick={() => setStep('travellers')} disabled={busy}><ArrowLeft size={15} className="me-1" />Back</button>
                  <button type="button" className="btn text-white fw-bold rounded-pill px-4" style={{ background: ORANGE }} disabled={busy || !terms || !quote} onClick={hold}>
                    {busy ? 'Holding your seat…' : `Hold my seat & pay · ${inr(quote?.total)}`}
                  </button>
                </div>
              </Section>
            ) : (
              <>
                <Alert kind="ok"><CheckCircle2 size={15} className="me-1" />Your seat is held: booking <strong>{booking.code}</strong>, until <strong>{istStamp(booking.hold_expires_at)} IST</strong>. Pay now and submit the UTR.</Alert>
                <BookingCard booking={booking} onChange={onBookingChange} departure={{ title: dep.title, start_date: dep.start_date, end_date: dep.end_date, slug: dep.slug }} />
              </>
            )}
          </div>
          <div className="col-lg-4"><TripSummary dep={dep} quote={booking ? null : quote} onOpenHotel={onOpenHotel}>{booking && <div className="small"><div className="d-flex justify-content-between fw-bold"><span>To pay</span><span>{inr(booking.grand_total)}</span></div></div>}</TripSummary></div>
        </div>
      )}

      {step === 'confirmation' && booking && (
        <div className="row g-4 justify-content-center">
          <div className="col-lg-8">
            <div className="text-center mb-4" data-testid="sec-confirmation">
              <CheckCircle2 size={44} style={{ color: '#15803D' }} />
              <h2 className="fw-bold fs-3 mt-2" style={{ color: NAVY }}>{booking.status === 'CONFIRMED' ? 'Your seat is confirmed' : 'Payment submitted'}</h2>
              <p className="text-muted mb-0">{booking.status === 'CONFIRMED' ? 'See you on the trip!' : 'WOW GOA is verifying your payment. Your seat is confirmed once it is verified; you will get an email.'}</p>
            </div>
            <BookingCard booking={booking} onChange={setBooking} departure={{ title: dep.title, start_date: dep.start_date, end_date: dep.end_date, slug: dep.slug }} />
            <div className="d-flex justify-content-center flex-wrap gap-2">
              <a className="btn btn-dark rounded-pill px-4" href="/customer?tab=stranger-trips">Go to My trips</a>
              <a className="btn btn-outline-secondary rounded-pill px-4" href="/stranger-trips">See other trips</a>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------------------
// Booking card (payment + status) and My trips
// ---------------------------------------------------------------------------

/** Old /tribe addresses -> /stranger-trips and Customer Portal My Stranger Trips. */
function oldTribeTarget(pathname) {
  const rest = pathname.replace(/^\/tribe\/?/i, '').replace(/\/+$/, '');
  if (!rest) return '/stranger-trips';
  if (rest.toLowerCase() === 'my-bookings') return '/customer?tab=stranger-trips';
  return `/stranger-trips/${rest.split('/')[0]}`;
}

export default function TribePage({ path }) {
  const [hotelModal, setHotelModal] = useState(null);
  const openHotel = (d) => d && setHotelModal({ code: d.code || d.id, name: d.hotel_name || '', city: d.hotel_city || '' });
  // App.jsx lower-cases its path; the real address bar is used so trip codes keep their case
  const real = typeof window !== 'undefined' ? window.location.pathname : String(path || '');
  const lower = real.toLowerCase();
  const isOld = lower === '/tribe' || lower.startsWith('/tribe/');
  const isLegacyMyTrips = lower.startsWith('/account/my-trips');
  useEffect(() => {
    if (isOld) window.location.replace(oldTribeTarget(real));
    else if (isLegacyMyTrips) window.location.replace('/customer?tab=stranger-trips');
  }, [isOld, isLegacyMyTrips, real]);
  if (isOld || isLegacyMyTrips) return <Shell title="Stranger Trips"><div className="text-muted py-5 text-center"><Loader2 size={18} className="me-2" />Opening…</div></Shell>;
  const rest = real.replace(/^\/stranger-trips\/?/i, '').replace(/\/+$/, '');
  const modal = hotelModal ? (
    <TribeHotelModal
      departureCode={hotelModal.code}
      fallbackName={hotelModal.name}
      fallbackCity={hotelModal.city}
      onClose={() => setHotelModal(null)}
    />
  ) : null;
  if (!rest) return <><TripList onOpenHotel={openHotel} />{modal}</>;
  const subRoute = rest.toLowerCase();
  if (subRoute === 'influencers' || subRoute === 'captain' || subRoute === 'captains') return <InfluencerPage Shell={Shell} />;
  return <><TripPage slug={decodeURIComponent(rest.split('/')[0])} onOpenHotel={openHotel} />{modal}</>;
}
