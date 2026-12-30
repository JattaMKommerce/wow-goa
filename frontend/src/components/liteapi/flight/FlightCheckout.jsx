import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Armchair, ArrowLeft, Building2, CheckCircle2, ChevronRight, Clock, CreditCard, Info, Loader2, Lock, Plane, ShieldCheck, User } from 'lucide-react';
import * as api from '../../../services/api';
import { money, moneyInr } from '../../hotelbeds/hotelbedsUi';
import { showPay } from '../../../utils/displayCurrency';
import { paxText } from '../flightUi';
import { TripSummary } from './FareSelectPanel';
import { payWithRazorpay } from './razorpay';
import SeatMap from './SeatMap';
import './flight.css';

const TYPE_LABEL = { ADT: 'Adult', CHD: 'Child', INF: 'Infant' };
const TITLES = { ADT: [['MR', 'Mr'], ['MRS', 'Mrs'], ['MS', 'Ms']], CHD: [['MR', 'Master'], ['MISS', 'Miss']], INF: [['MR', 'Master'], ['MISS', 'Miss']] };
const NATIONS = [['IN', 'Indian'], ['GB', 'British'], ['US', 'American'], ['RU', 'Russian'], ['DE', 'German'], ['FR', 'French'], ['IT', 'Italian'], ['NL', 'Dutch'],
  ['IL', 'Israeli'], ['AE', 'Emirati'], ['AU', 'Australian'], ['CA', 'Canadian'], ['SG', 'Singaporean'], ['NP', 'Nepali'], ['LK', 'Sri Lankan'], ['BD', 'Bangladeshi']];
const NAME_RE = /^[A-Za-z][A-Za-z '-]{0,39}$/;
const HOLD_MINUTES = 25;
const blank = (type) => ({ type, title: type === 'ADT' ? 'MR' : 'MR', first_name: '', last_name: '', birthday: '', gender: 'M', nationality: 'IN', document_number: '', document_expiry: '' });
const isoMinus = (iso, years, days = 0) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setFullYear(d.getFullYear() - years); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Outside the checkout component, so inputs keep their focus while typing.
function Field({ err, children }) {
  return <div>{children}{err && <div className="text-danger" style={{ fontSize: 11.5, marginTop: 2 }}>{err}</div>}</div>;
}

function Steps({ step, hasExtras }) {
  const list = [['travellers', 'Travellers'], ...(hasExtras ? [['extras', 'Extras']] : []), ['review', 'Review & pay']];
  const at = list.findIndex(([k]) => k === step);
  return (
    <div className="wfx-steps">
      {list.map(([k, l], i) => (
        <React.Fragment key={k}>
          {i > 0 && <span className="wfx-step-line" />}
          <span className={`wfx-step${i === at ? ' on' : i < at ? ' done' : ''}`}><i>{i < at ? '✓' : i + 1}</i>{l}</span>
        </React.Fragment>
      ))}
    </div>
  );
}

/**
 * Checkout page for one chosen fare: travellers + contact -> fare held -> extras -> GST + price summary -> payment.
 * Real bookings: Razorpay payment verified on our server, then booked with Nuitee. Demo mode: simulated, no payment.
 */
export default function FlightCheckout({ ver, query, demo = false, onBack, onBooked }) {
  const v = ver.verify;
  const vj = v.journey;
  const docRequired = Boolean(v.document_required);
  const multi = query.trip === 'multi';
  const departDate = String((vj.segments[0] || {}).depart || query.date).slice(0, 10);
  const [step, setStep] = useState('travellers');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [pax, setPax] = useState(() => [
    ...Array.from({ length: query.adults || 1 }, () => blank('ADT')),
    ...Array.from({ length: query.children || 0 }, () => blank('CHD')),
    ...Array.from({ length: query.infants || 0 }, () => blank('INF')),
  ]);
  const [contact, setContact] = useState({ first_name: '', last_name: '', phone: '', email: '' });
  const [gstOn, setGstOn] = useState(false);
  const [gst, setGst] = useState({ gst_name: '', gstin: '' });
  const [hold, setHold] = useState(null);
  const [heldAt, setHeldAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [picks, setPicks] = useState({});
  const [seatFor, setSeatFor] = useState(null); // { pi, segKey } while the seat map is open
  const [total, setTotal] = useState(null); // { total_inr, extras_inr }
  const [fieldErr, setFieldErr] = useState({});
  const [payNote, setPayNote] = useState('');

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'smooth' }); }, [step]);
  useEffect(() => {
    if (!heldAt) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [heldAt]);
  const leftSec = heldAt ? Math.max(0, HOLD_MINUTES * 60 - Math.floor((now - heldAt) / 1000)) : null;
  const expired = leftSec === 0;

  const hasExtras = Boolean(hold && ((hold.bags || []).length || (hold.seats || []).length));
  const fareInr = ver.total_inr;
  const extrasInr = total ? total.extras_inr : 0;
  const totalInr = total ? total.total_inr : fareInr;
  // Base fare + taxes always add up to the fare part of the total (split in the airline's base : taxes ratio).
  const priceRows = useMemo(() => {
    const fare = totalInr - extrasInr;
    const b = Number(vj.base) || 0; const t = Number(vj.taxes) || 0;
    const taxes = b + t > 0 ? Math.round((fare * t) / (b + t)) : 0;
    return [['Base fare', fare - taxes], ['Taxes & airline fees', taxes]].filter(([, a]) => a > 0);
  }, [vj, totalInr, extrasInr]);

  const setP = (i, k) => (e) => { const val = e.target.value; setPax((l) => l.map((p, j) => (j === i ? { ...p, [k]: val } : p))); setFieldErr({}); };
  const setC = (k) => (e) => { const val = e.target.value; setContact((c) => ({ ...c, [k]: val })); setFieldErr({}); };

  const dobRange = (type) => {
    if (type === 'ADT') return { max: isoMinus(departDate, 12) };
    if (type === 'CHD') return { min: isoMinus(departDate, 12, 1), max: isoMinus(departDate, 2) };
    return { min: isoMinus(departDate, 2, 1), max: today() };
  };

  const validate = () => {
    const errs = {};
    pax.forEach((p, i) => {
      const r = dobRange(p.type);
      if (!NAME_RE.test(p.first_name.trim())) errs[`p${i}_first`] = 'English letters only';
      if (!NAME_RE.test(p.last_name.trim())) errs[`p${i}_last`] = 'English letters only';
      if (!p.birthday) errs[`p${i}_dob`] = 'Required';
      else if ((r.min && p.birthday < r.min) || (r.max && p.birthday > r.max)) errs[`p${i}_dob`] = p.type === 'ADT' ? 'Must be 12+ on the travel date' : p.type === 'CHD' ? 'Must be 2–11 on the travel date' : 'Must be under 2 on the travel date';
      if (docRequired) {
        if (!/^[A-Za-z0-9]{5,15}$/.test(p.document_number.replace(/\s+/g, ''))) errs[`p${i}_doc`] = 'Passport number';
        if (!p.document_expiry || p.document_expiry <= departDate) errs[`p${i}_exp`] = 'Must be valid after the trip';
      }
    });
    if (!NAME_RE.test(contact.first_name.trim())) errs.c_first = 'English letters only';
    if (!NAME_RE.test(contact.last_name.trim())) errs.c_last = 'English letters only';
    const ph = contact.phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (!/^[6-9]\d{9}$/.test(ph)) errs.c_phone = '10-digit Indian mobile number';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact.email.trim())) errs.c_email = 'Valid email address';
    setFieldErr(errs);
    return Object.keys(errs).length === 0;
  };

  const doHold = async (e) => {
    e.preventDefault();
    setError('');
    if (!validate()) { setError('Please fix the highlighted fields.'); return; }
    setBusy('hold');
    try {
      const res = await api.liteapiFlightPrebook({ offer_id: v.offer_id, passengers: pax.map((p) => ({ ...p, first_name: p.first_name.trim(), last_name: p.last_name.trim() })), ...contact });
      if (!res.success) { setError(res.error || 'Could not hold this fare.'); return; }
      setHold(res); setHeldAt(Date.now()); setPicks({}); setTotal({ total_inr: res.total_inr, extras_inr: 0 });
      setStep((res.bags && res.bags.length) || (res.seats && res.seats.length) ? 'extras' : 'review');
    } finally { setBusy(''); }
  };

  const applyExtras = async () => {
    setError('');
    const selections = Object.entries(picks).filter(([, id]) => id).map(([k, id]) => ({ passenger_index: Number(k.split('|')[0]), service_id: id }));
    if (selections.length === 0 && (!total || !total.extras_inr)) { setStep('review'); return; }
    setBusy('extras');
    try {
      const res = await api.liteapiFlightServices({ prebook_id: hold.prebook.prebook_id, selections });
      if (!res.success) { setError(res.error || 'Could not add the extras.'); return; }
      setTotal({ total_inr: res.total_inr, extras_inr: res.extras_inr });
      setStep('review');
    } finally { setBusy(''); }
  };

  const seatTakenBy = (id, k) => Object.entries(picks).some(([k2, val]) => val === id && k2 !== k);
  const extrasSum = () => {
    if (!hold) return 0;
    const byId = {};
    [...(hold.bags || []), ...(hold.seats || [])].forEach((x) => { byId[x.id] = x; });
    return Object.values(picks).reduce((s, id) => s + (id && byId[id] ? byId[id].price : 0), 0);
  };

  // After a verified payment the server books with Nuitee; if that takes a moment we check again.
  const waitForBooking = async (orderId) => {
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 3000));
      const st = await api.liteapiFlightPayStatus(orderId);
      if (st.success && st.state === 'booked') return st;
      if (!st.success) return st;
    }
    return { success: false, error: `Your payment is received. The airline is still confirming — please check My Bookings in a few minutes. Payment reference: ${orderId}.` };
  };

  const pay = async () => {
    setError(''); setPayNote('');
    if (gstOn && (!gst.gst_name.trim() || !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gst.gstin.trim().toUpperCase()))) {
      setError('Enter the company name and a valid 15-character GSTIN, or untick GST invoice.'); return;
    }
    setBusy('pay');
    try {
      if (demo) {
        const res = await api.liteapiFlightBook({ prebook_id: hold.prebook.prebook_id });
        if (!res.success) { setError(res.error || 'Booking failed.'); return; }
        onBooked(res); return;
      }
      const order = await api.liteapiFlightPayOrder({ prebook_id: hold.prebook.prebook_id, ...(gstOn ? { gst_name: gst.gst_name.trim(), gstin: gst.gstin.trim().toUpperCase() } : {}) });
      if (order.success && order.state === 'booked') { onBooked(order); return; }
      if (!order.success) { setError(order.error || 'Could not start the payment.'); return; }
      if (order.totals) setTotal({ total_inr: order.totals.total_inr, extras_inr: order.totals.extras_inr });
      let res;
      if (order.provider === 'local_test') {
        if (!window.confirm(`LOCAL TEST PAYMENT\n\nThis only works on your own computer. No real money, no real ticket.\nAmount: ₹${order.amount}\n\nContinue?`)) { setPayNote('Test payment cancelled.'); return; }
        setPayNote('Payment received. Booking your flight…');
        res = await api.liteapiFlightPayVerify({ order_id: order.order_id });
      } else {
        const r = await payWithRazorpay(order.razorpay);
        if (!r.ok) { api.liteapiFlightPayFailed(order.order_id, r.reason); setError(r.reason); return; }
        setPayNote('Payment received. Booking your flight with the airline — please keep this page open…');
        res = await api.liteapiFlightPayVerify({ order_id: order.order_id, ...r.response });
      }
      if (res.success && res.state !== 'booked') res = await waitForBooking(order.order_id);
      if (!res.success) { setPayNote(''); setError(res.error || 'Booking failed.'); return; }
      onBooked(res);
    } finally { setBusy(''); }
  };

  return (
    <div className="wfx wfx-page">
      <div className="container-xl">
        <button type="button" className="wg-link mb-2" onClick={onBack} disabled={!!busy}><ArrowLeft size={15} /> Back to flights</button>
        <div className="d-flex justify-content-between align-items-end flex-wrap gap-2">
          <div>
            <h1 style={{ fontSize: 28, fontWeight: 800, margin: 0 }}>Complete your booking</h1>
            <div className="text-muted small">{vj.route} · {paxText(query)}</div>
          </div>
          {leftSec != null && (
            <span className={`wg-chip ${leftSec < 300 ? 'wg-chip-bad' : 'wg-chip-gold'}`} style={{ fontSize: 12.5, padding: '6px 12px' }}>
              <Clock size={14} /> {expired ? 'Fare hold expired' : `Fare held for ${Math.floor(leftSec / 60)}:${String(leftSec % 60).padStart(2, '0')}`}
            </span>
          )}
        </div>
        <Steps step={step} hasExtras={hasExtras} />
        {demo && <div className="wg-alert wg-alert-warn"><AlertTriangle size={16} /><span><b>DEMO MODE:</b> nothing is booked with the airline and no payment is taken.</span></div>}
        {error && <div className="wg-alert wg-alert-bad" role="alert"><AlertTriangle size={16} /><span>{error}</span></div>}
        {payNote && !error && <div className="wg-alert wg-alert-info"><Loader2 size={16} className="wgf-spin" /><span>{payNote}</span></div>}
        {expired && <div className="wg-alert wg-alert-warn"><Clock size={16} /><span>The held fare has expired. Please go back and choose the flight again to get a fresh price.</span></div>}

        <div className="wfx-grid">
          <div>
            {step === 'travellers' && (
              <form onSubmit={doHold} noValidate>
                <div className="wfx-card">
                  <h3><User size={18} style={{ verticalAlign: -3 }} /> Traveller details</h3>
                  <div className="wfx-hint">Names exactly as on the {docRequired ? 'passport' : 'government ID'}. Age on the travel date: adult 12+, child 2–11, infant under 2 (on an adult's lap).</div>
                  {pax.map((p, i) => {
                    const r = dobRange(p.type);
                    const n = pax.slice(0, i + 1).filter((x) => x.type === p.type).length;
                    return (
                      <div key={i} className="wfx-pax">
                        <div className="wfx-pax-title"><span className="wg-chip wg-chip-navy">{TYPE_LABEL[p.type]} {n}</span></div>
                        <div className="row g-2">
                          <div className="col-4 col-md-2">
                            <label className="small">Title</label>
                            <select className="form-select" value={p.title} onChange={setP(i, 'title')}>{TITLES[p.type].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                          </div>
                          <div className="col-8 col-md-5"><Field err={fieldErr[`p${i}_first`]}><label className="small">First name</label><input className="form-control" value={p.first_name} onChange={setP(i, 'first_name')} maxLength={40} autoComplete="given-name" /></Field></div>
                          <div className="col-12 col-md-5"><Field err={fieldErr[`p${i}_last`]}><label className="small">Last name</label><input className="form-control" value={p.last_name} onChange={setP(i, 'last_name')} maxLength={40} autoComplete="family-name" /></Field></div>
                          <div className="col-6 col-md-4"><Field err={fieldErr[`p${i}_dob`]}><label className="small">Date of birth</label><input type="date" className="form-control" value={p.birthday} min={r.min} max={r.max} onChange={setP(i, 'birthday')} /></Field></div>
                          <div className="col-6 col-md-4">
                            <label className="small">Gender</label>
                            <select className="form-select" value={p.gender} onChange={setP(i, 'gender')}><option value="M">Male</option><option value="F">Female</option></select>
                          </div>
                          <div className="col-12 col-md-4">
                            <label className="small">Nationality</label>
                            <select className="form-select" value={p.nationality} onChange={setP(i, 'nationality')}>{NATIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                          </div>
                          {docRequired && (
                            <>
                              <div className="col-6"><Field err={fieldErr[`p${i}_doc`]}><label className="small">Passport number</label><input className="form-control" value={p.document_number} onChange={setP(i, 'document_number')} maxLength={15} /></Field></div>
                              <div className="col-6"><Field err={fieldErr[`p${i}_exp`]}><label className="small">Passport expiry</label><input type="date" className="form-control" value={p.document_expiry} min={departDate} onChange={setP(i, 'document_expiry')} /></Field></div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="wfx-card">
                  <div className="d-flex justify-content-between align-items-center">
                    <h3>Contact details</h3>
                    <button type="button" className="wg-link" onClick={() => setContact((c) => ({ ...c, first_name: pax[0].first_name, last_name: pax[0].last_name }))}>Same as adult 1</button>
                  </div>
                  <div className="wfx-hint">Your e-ticket details and booking updates are sent here.</div>
                  <div className="row g-2">
                    <div className="col-md-6"><Field err={fieldErr.c_first}><label className="small">First name</label><input className="form-control" value={contact.first_name} onChange={setC('first_name')} maxLength={40} /></Field></div>
                    <div className="col-md-6"><Field err={fieldErr.c_last}><label className="small">Last name</label><input className="form-control" value={contact.last_name} onChange={setC('last_name')} maxLength={40} /></Field></div>
                    <div className="col-md-6"><Field err={fieldErr.c_phone}><label className="small">Mobile number</label><input className="form-control" inputMode="tel" placeholder="10-digit mobile" value={contact.phone} onChange={setC('phone')} autoComplete="tel" /></Field></div>
                    <div className="col-md-6"><Field err={fieldErr.c_email}><label className="small">Email</label><input type="email" className="form-control" value={contact.email} onChange={setC('email')} autoComplete="email" /></Field></div>
                  </div>
                </div>
                <button type="submit" className="wg-btn wg-btn-navy w-100 py-3" disabled={!!busy}>
                  {busy === 'hold' ? <><Loader2 size={16} className="wgf-spin" /> Holding your fare…</> : 'Continue'}
                </button>
              </form>
            )}

            {step === 'extras' && hold && (
              <div className="wfx-card">
                <h3>Extras <span className="text-muted" style={{ fontSize: 14, fontWeight: 600 }}>(optional)</span></h3>
                <div className="wfx-hint">Add check-in bags or choose seats. Skip to get a free seat at check-in. Infants travel on an adult's lap.</div>
                {Object.entries(hold.segments || {}).map(([segKey, segLabel]) => (
                  <div key={segKey} className="wfx-pax">
                    <div className="wfx-pax-title"><Plane size={15} color="#94701F" /> {segLabel}</div>
                    {hold.passengers.map((p, pi) => {
                      if (p.type === 'INF') return null;
                      const bags = (hold.bags || []).filter((b) => b.segment === segKey && (b.pax_type === 'ALL' || b.pax_type === p.type));
                      const seats = (hold.seats || []).filter((x) => x.segment === segKey && (x.pax_type === 'ALL' || x.pax_type === p.type) && !(p.type === 'CHD' && x.restrictions.includes('no_child')));
                      const bk = `${pi}|bag|${segKey}`; const sk = `${pi}|seat|${segKey}`;
                      return (
                        <div key={pi} className="row g-2 align-items-center mb-2">
                          <div className="col-12 col-md-3 small fw-semibold">{p.first_name} {p.last_name}</div>
                          <div className="col-6 col-md-4">
                            <select className="form-select form-select-sm" value={picks[bk] || ''} onChange={(e) => setPicks((m) => ({ ...m, [bk]: e.target.value }))} disabled={!bags.length}>
                              <option value="">{bags.length ? 'No extra bag' : 'No extra bags offered'}</option>
                              {bags.map((b) => <option key={b.id} value={b.id}>{b.label} · {money(b.price, 'INR')}</option>)}
                            </select>
                          </div>
                          <div className="col-6 col-md-5">
                            {(() => {
                              const chosen = seats.find((x) => x.id === picks[sk]);
                              return (
                                <button type="button" className="wsm-open" disabled={!seats.length} onClick={() => setSeatFor({ pi, segKey })}>
                                  <Armchair size={15} />
                                  <span>{!seats.length ? 'Seat choice not offered' : chosen ? `Seat ${chosen.label} · ${chosen.price > 0 ? money(chosen.price, 'INR') : 'free'}` : 'Choose seat on map'}</span>
                                  {seats.length > 0 && <ChevronRight size={15} />}
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
                {seatFor && (() => {
                  const p = hold.passengers[seatFor.pi];
                  const sk = `${seatFor.pi}|seat|${seatFor.segKey}`;
                  const all = (hold.seats || []).filter((x) => x.segment === seatFor.segKey);
                  const ok = all.filter((x) => (x.pax_type === 'ALL' || x.pax_type === p.type) && !(p.type === 'CHD' && x.restrictions.includes('no_child')));
                  return (
                    <SeatMap title={(hold.segments || {})[seatFor.segKey] || 'Flight'} who={`${p.first_name} ${p.last_name}`}
                      seatsAll={all} seatsOk={ok} value={picks[sk] || ''} takenBy={(id) => seatTakenBy(id, sk)}
                      onPick={(id) => setPicks((m) => ({ ...m, [sk]: id }))} onClose={() => setSeatFor(null)} />
                  );
                })()}
                <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 pt-2">
                  <div className="small">Extras chosen: <b>{money(extrasSum(), 'INR')}</b></div>
                  <div className="d-flex gap-2">
                    <button type="button" className="wg-btn wg-btn-line" disabled={!!busy} onClick={() => setStep('travellers')}>Back</button>
                    <button type="button" className="wg-btn wg-btn-navy" disabled={!!busy || expired} onClick={applyExtras}>
                      {busy === 'extras' ? <Loader2 size={16} className="wgf-spin" /> : 'Continue to review'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {step === 'review' && hold && (
              <>
                <div className="wfx-card">
                  <h3>Review travellers</h3>
                  <div className="wfx-list mt-2">
                    {hold.passengers.map((p, i) => (
                      <div key={i} className="d-flex justify-content-between small border-bottom pb-2">
                        <span><b>{p.title} {p.first_name} {p.last_name}</b></span><span className="text-muted">{TYPE_LABEL[p.type]}</span>
                      </div>
                    ))}
                  </div>
                  <div className="small text-muted mt-2">Contact: {contact.first_name} {contact.last_name} · {contact.phone} · {contact.email}</div>
                  <button type="button" className="wg-link mt-2" disabled={!!busy} onClick={() => setStep(hasExtras ? 'extras' : 'travellers')}>Change</button>
                </div>
                <div className="wfx-card">
                  <label className="wgf-check" style={{ fontWeight: 700 }}>
                    <input type="checkbox" checked={gstOn} onChange={(e) => setGstOn(e.target.checked)} />
                    <span className="lbl"><Building2 size={15} style={{ verticalAlign: -2 }} /> I need a GST invoice (business travel)</span>
                  </label>
                  {gstOn && (
                    <div className="row g-2 mt-1">
                      <div className="col-md-7"><label className="small">Registered company name</label><input className="form-control" value={gst.gst_name} onChange={(e) => setGst((g) => ({ ...g, gst_name: e.target.value }))} maxLength={100} /></div>
                      <div className="col-md-5"><label className="small">GSTIN</label><input className="form-control" value={gst.gstin} onChange={(e) => setGst((g) => ({ ...g, gstin: e.target.value.toUpperCase() }))} maxLength={15} placeholder="22AAAAA0000A1Z5" /></div>
                    </div>
                  )}
                </div>
                <div className="wfx-card">
                  <h3><CreditCard size={18} style={{ verticalAlign: -3 }} /> Payment</h3>
                  {demo ? (
                    <div className="wfx-pay-box">Demo booking: <b>no payment</b>. The flight is <b>not really booked</b>.</div>
                  ) : (
                    <div className="wfx-pay-box">
                      <div className="d-flex gap-2 align-items-start"><ShieldCheck size={18} color="#0F7B54" style={{ flexShrink: 0 }} />
                        <span>Pay securely with UPI, card, net banking or wallet. Your flight is booked with the airline <b>only after the payment is confirmed</b>. If the airline booking fails, you get a full refund automatically.</span>
                      </div>
                    </div>
                  )}
                  <button type="button" className="wg-btn wg-btn-gold w-100 py-3 mt-3" style={{ fontSize: 16 }} disabled={!!busy || expired} onClick={pay}>
                    {busy === 'pay' ? <><Loader2 size={17} className="wgf-spin" /> Please wait…</> : demo ? `Confirm demo booking · ${moneyInr(totalInr)}` : <><Lock size={16} /> Pay {moneyInr(totalInr)} & book</>}
                  </button>
                  <div className="text-muted text-center mt-2" style={{ fontSize: 11.5 }}>By paying you accept the airline's fare rules shown with your fare.</div>
                </div>
              </>
            )}
          </div>

          <aside className="wfx-sticky">
            <div className="wfx-card">
              <h3 style={{ fontSize: 17 }}>Your flight</h3>
              <div className="small mb-2"><span className="wg-chip wg-chip-gold">{vj.fare_family || 'Standard'}</span>{' '}
                <span className={`wg-chip ${vj.refundable ? 'wg-chip-ok' : 'wg-chip-bad'}`}>{vj.refundable ? 'Refundable' : 'Non-refundable'}</span></div>
              <TripSummary segments={vj.segments} multi={multi} />
              <div className="small text-muted mt-2">{vj.checked_kg ? `${vj.checked_kg} kg check-in` : 'No check-in bag'}{vj.cabin_kg ? ` · ${vj.cabin_kg} kg cabin` : ''}</div>
              {(v.price_changed || v.fare_changed || (v.messages || []).length > 0) && (
                <div className="wg-alert wg-alert-warn mt-2 mb-0"><AlertTriangle size={15} /><span>{v.price_changed && 'The price changed since your search. '}{v.fare_changed && 'The fare rules changed. '}{(v.messages || []).join(' ')}</span></div>
              )}
            </div>
            <div className="wfx-card">
              <h3 style={{ fontSize: 17 }}>Price summary</h3>
              <div className="text-muted small mb-1">{paxText(query)}</div>
              {priceRows.map(([l, a]) => <div key={l} className="wfx-row"><span>{l}</span><span>{money(a, 'INR')}</span></div>)}
              {extrasInr > 0 && <div className="wfx-row"><span>Extras (bags / seats)</span><span>{money(extrasInr, 'INR')}</span></div>}
              <div className="wfx-row total"><span>Total to pay</span><b>{showPay(totalInr)}</b></div>
              <div className="text-muted" style={{ fontSize: 11.5 }}><Info size={12} /> Includes WOW GOA service fee. No hidden charges.</div>
            </div>
            <div className="text-muted small d-flex gap-2 px-1"><CheckCircle2 size={15} color="#0F7B54" style={{ flexShrink: 0 }} /> Live fare confirmed with the airline system.</div>
          </aside>
        </div>
      </div>
    </div>
  );
}
