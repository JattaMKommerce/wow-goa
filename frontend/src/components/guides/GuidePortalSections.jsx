import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, BellRing, CalendarDays, CheckCircle2, Clock, IndianRupee, Loader2, Lock, MapPin, MessageCircle, Navigation, PauseCircle, Phone, PlayCircle, RefreshCw, ShieldCheck, Star, Trash2, Users, Wallet, XCircle } from 'lucide-react';
import * as api from '../../services/api';
import { BookingBadge, NAVY, ORANGE, PayBadge, fmtDT, fmtTime, hours, inr } from './GuideShared';
import { ChatToggle } from './GuideChat';

/** "Customer's phone: from 27 Nov, 7:30 AM" - phone numbers are shared only close to the tour. */
const PhoneOrWhen = ({ b }) => (b.customer_phone
  ? <div className="small mt-1"><Phone size={12} className="me-1" /><a href={`tel:+91${b.customer_phone}`}>+91 {b.customer_phone}</a></div>
  : ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(b.status) && b.contact?.opens_at
    ? <div className="small mt-1 text-muted d-flex gap-1 align-items-start"><Lock size={12} className="flex-shrink-0 mt-1" />Customer's phone appears {fmtDT(b.contact.opens_at)} ({b.contact.hours_before} h before the tour). Use the chat until then.</div>
    : null);

/** Guide portal sections (approved guides): dashboard, bookings, active tour with GPS, availability, rates, earnings, reviews. */

function useLoad(action, params = {}) {
  const [data, setData] = useState(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(false);
  const key = JSON.stringify(params);
  const load = useCallback(async () => {
    setLoading(true);
    const r = await api.guideAction(action, JSON.parse(key));
    setLoading(false);
    if (r?.success) { setData(r); setErr(''); } else setErr(r?.error || 'Could not load.');
  }, [action, key]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err, loading];
}
const Msg = ({ m }) => (m ? <div className={`alert small py-2 ${m.ok ? 'alert-success' : 'alert-danger'}`}>{m.text}</div> : null);

export function GuideDashboardSection({ onGo }) {
  const [d, reload, err] = useLoad('guide_dashboard');
  const s = d?.stats;
  if (err) return <div className="alert alert-danger small">{err}</div>;
  if (!s) return <div className="text-center py-4 text-muted"><Loader2 className="spin" /></div>;
  const alerts = [];
  if (!s.has_payment_method) alerts.push(['Add your UPI ID or QR code so WOW GOA can pay you after your tours.', 'payment_settings']);
  if (s.payout_due) alerts.push([`WOW GOA will pay you ${inr(s.payout_due)} for completed tours.`, 'earnings']);
  if (s.requests) alerts.push([`${s.requests} booking request${s.requests > 1 ? 's' : ''} waiting for your answer.`, 'requests']);
  if (s.payments_to_check) alerts.push([`${s.payments_to_check} customer payment${s.payments_to_check > 1 ? 's' : ''} to confirm.`, 'upcoming']);
  if (s.refunds_due) alerts.push([`${s.refunds_due} refund${s.refunds_due > 1 ? 's' : ''} to send to customers.`, 'past']);
  if (s.wallet_balance < 0) alerts.push([`Your wallet is ${inr(s.wallet_balance)}. Recharge to keep confirming bookings.`, 'wallet']);
  return (
    <>
      {alerts.map(([t, go]) => (
        <button key={t} type="button" className="alert alert-warning small py-2 w-100 text-start d-flex align-items-center gap-2 mb-2" onClick={() => onGo(go)}><BellRing size={15} />{t}</button>
      ))}
      <div className="row g-3 mb-3">
        {[['Requests', s.requests, 'requests', Clock], ['Upcoming', s.upcoming, 'upcoming', CalendarDays], ['On tour now', s.active, 'active_tour', Navigation], ['Completed', s.completed, 'past', CheckCircle2],
          ['Earned (net)', inr(s.earned), 'earnings', IndianRupee], ['Wallet', inr(s.wallet_balance), 'wallet', Wallet], ['Rating', s.rating ? `${s.rating} ★ (${s.reviews})` : 'No reviews yet', 'reviews', Star]].map(([k, v, go, Icon]) => (
          <div className="col-6 col-md-3" key={k}>
            <button type="button" className="btn w-100 text-start bg-white rounded-4 border p-3 h-100" onClick={() => onGo(go)}>
              <div className="small text-muted d-flex align-items-center gap-1"><Icon size={13} />{k}</div><div className="fw-bold fs-5" style={{ color: NAVY }}>{v}</div>
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill bg-white" onClick={reload}><RefreshCw size={13} className="me-1" />Refresh</button>
    </>
  );
}

function GuideBookingCard({ b, onChanged, onOpenTour, onDone }) {
  const [busy, setBusy] = useState(''); const [m, setM] = useState(null);
  const [reason, setReason] = useState(''); const [mode, setMode] = useState(''); const [ref, setRef] = useState('');
  const run = async (key, action, params, ok) => {
    setBusy(key); setM(null);
    const r = await api.guideAction(action, { booking_id: b.id, ...params });
    setBusy('');
    if (r?.success) { setM({ ok: true, text: r.message || ok }); setMode(''); onDone?.(`${b.booking_code}: ${r.message || ok}`); onChanged(); }
    else setM({ ok: false, text: r?.code === 'WALLET_BLOCKED' ? r.error : (r?.error || 'Failed.') });
  };
  const B = (key, label, onClick, cls = 'btn-outline-secondary', disabled = false) => (
    <button type="button" className={`btn btn-sm rounded-pill ${cls}`} disabled={!!busy || disabled} onClick={onClick}>{busy === key && <Loader2 size={12} className="spin me-1" />}{label}</button>
  );
  return (
    <div className="bg-white rounded-4 border p-3 mb-3">
      <Msg m={m} />
      <div className="d-flex flex-wrap justify-content-between gap-2">
        <div>
          <div className="d-flex flex-wrap gap-2 align-items-center"><strong style={{ color: NAVY }}>{b.customer_name}</strong><BookingBadge status={b.status} label={b.status_label} />{b.payment_status !== 'UNPAID' && <PayBadge status={b.payment_status} label={b.payment_label} />}
            {b.chat?.unread > 0 && <span className="badge rounded-pill" style={{ background: ORANGE }}><MessageCircle size={11} className="me-1" />{b.chat.unread} new</span>}</div>
          <div className="small text-muted d-flex flex-wrap gap-3 mt-1">
            <span><CalendarDays size={13} className="me-1" />{fmtDT(b.tour_date)} {fmtTime(b.start_at)}-{fmtTime(b.end_at)} ({hours(b.duration_minutes)})</span>
            <span><MapPin size={13} className="me-1" />{b.location}</span><span><Users size={13} className="me-1" />{b.tourists}</span>
            {b.language && <span>{b.language}</span>}
          </div>
          <div className="small mt-1">Meeting point: {b.meeting_point}</div>
          {b.special_requests && <div className="small text-muted">Notes: {b.special_requests}</div>}
          <PhoneOrWhen b={b} />
          <div className="small text-muted">{b.booking_code}{b.assignment_method === 'ADMIN_ASSIGN' ? ' · assigned by WOW GOA' : ''}</div>
        </div>
        <div className="text-end small">
          <div className="fw-bold fs-6">{inr(b.total_amount)}</div>
          <div className="text-muted">You {b.pay_model === 'WOWGOA' ? 'get' : 'keep'} {inr(b.guide_earning)} after {b.commission_percent}% commission{b.tax_amount ? ' and GST' : ''}</div>
          {b.pay_model === 'WOWGOA' && b.payout_status === 'DUE' && <div className="text-warning-emphasis fw-semibold">WOW GOA will pay you {inr(b.payout_amount)}</div>}
          {b.pay_model === 'WOWGOA' && b.payout_status === 'PAID' && <div className="text-success fw-semibold">Paid to you {inr(b.payout_amount)} · ref {b.payout_ref}</div>}
          {b.respond_by && ['REQUESTED', 'ASSIGNED'].includes(b.status) && <div className="text-danger">Answer by {fmtTime(b.respond_by)}</div>}
        </div>
      </div>
      <div className="d-flex flex-wrap gap-2 mt-2">
        {['REQUESTED', 'ASSIGNED'].includes(b.status) && <>
          {B('accept', 'Accept', () => run('accept', 'guide_booking_respond', { decision: 'accept' }, 'Accepted.'), 'btn-success')}
          {B('rejectOpen', 'Decline', () => setMode('decline'), 'btn-outline-danger')}
        </>}
        {b.pay_model !== 'WOWGOA' && b.status === 'ACCEPTED' && b.payment_status === 'PAYMENT_PENDING' && <>
          <span className="small align-self-center">Customer paid {inr(b.amount_due_now)} · UTR <strong>{b.utr_reference}</strong></span>
          {B('paid', 'Payment received', () => run('paid', 'guide_payment_confirm', { received: 'yes' }, 'Confirmed.'), 'btn-success')}
          {B('notpaid', 'Not received', () => run('notpaid', 'guide_payment_confirm', { received: 'no' }, 'Customer asked to check.'), 'btn-outline-danger')}
        </>}
        {b.pay_model !== 'WOWGOA' && b.status === 'ACCEPTED' && b.payment_status !== 'PAYMENT_PENDING' && <span className="small text-muted align-self-center">Waiting for the customer to pay {inr(b.amount_due_now)} to your UPI.</span>}
        {b.pay_model === 'WOWGOA' && b.status === 'ACCEPTED' && <span className="small text-muted align-self-center d-flex gap-1 align-items-center"><ShieldCheck size={14} />{b.payment_status === 'PAYMENT_PENDING' ? 'The customer has paid WOW GOA. WOW GOA is checking the payment.' : `Waiting for the customer to pay WOW GOA ${inr(b.amount_due_now)}. You will be told when it is confirmed.`}</span>}
        {['CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(b.status) && B('tour', 'Open active tour', () => onOpenTour(b.id), 'btn-primary')}
        {b.pay_model !== 'WOWGOA' && b.payment_status === 'REFUND_PENDING' && B('refundOpen', `Record refund of ${inr(b.refund_amount)}`, () => setMode('refund'), 'btn-warning')}
        {['ACCEPTED', 'CONFIRMED'].includes(b.status) && B('cancelOpen', 'Cancel', () => setMode('cancel'), 'btn-outline-danger')}
      </div>
      {mode && (
        <div className="border rounded-3 p-2 mt-2">
          {mode === 'refund' ? <>
            <div className="small mb-1">Send {inr(b.refund_amount)} back to the customer by UPI, then enter the refund reference.</div>
            <div className="d-flex gap-2"><input className="form-control form-control-sm" placeholder="Refund UPI reference" value={ref} onChange={(e) => setRef(e.target.value.slice(0, 60))} />
              {B('refund', 'Save', () => run('refund', 'guide_refund_done', { reference: ref }, 'Refund recorded.'), 'btn-warning')}</div>
          </> : <>
            <div className="small mb-1">{mode === 'cancel' ? (b.pay_model === 'WOWGOA' ? 'If you cancel, the customer gets a full refund and there is no payment to you for this tour.' : 'If you cancel, the customer gets a full refund from you.') : 'Tell the customer why (short).'}</div>
            <div className="d-flex gap-2"><input className="form-control form-control-sm" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} />
              {mode === 'decline' ? B('reject', 'Decline', () => run('reject', 'guide_booking_respond', { decision: 'reject', reason }, 'Declined.'), 'btn-danger')
                : B('cancel', 'Cancel booking', () => run('cancel', 'guide_booking_cancel', { reason }, 'Cancelled.'), 'btn-danger')}
              <button type="button" className="btn btn-sm btn-light" onClick={() => setMode('')}>Back</button></div>
          </>}
        </div>
      )}
      {(b.chat?.open || b.chat?.unread > 0) && <div className="mt-2"><ChatToggle booking={b} role="guide" label={b.chat?.open ? 'Chat with customer' : 'Read messages'} /></div>}
    </div>
  );
}

export function GuideBookingsSection({ filter, onOpenTour, title }) {
  const [d, reload, err, loading] = useLoad('guide_bookings_mine', { filter });
  const [done, setDone] = useState(null);
  useEffect(() => { const t = setInterval(reload, 30000); return () => clearInterval(t); }, [reload]);
  return (
    <>
      <div className="d-flex justify-content-between align-items-center mb-2"><div className="fw-bold" style={{ color: NAVY }}>{title}</div>
        <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill bg-white" onClick={reload} disabled={loading} aria-label="Refresh"><RefreshCw size={13} className={loading ? 'spin' : ''} /></button></div>
      {err && <div className="alert alert-danger small">{err}</div>}
      {done && <div className="alert alert-success small py-2 d-flex justify-content-between" role="status"><span>{done}</span><button type="button" className="btn-close btn-sm" aria-label="Dismiss" onClick={() => setDone(null)} /></div>}
      {d && d.bookings.length === 0 && <div className="bg-white rounded-4 border p-4 text-center text-muted small">Nothing here yet.</div>}
      {d?.bookings.map((b) => <GuideBookingCard key={b.id} b={b} onChanged={reload} onOpenTour={onOpenTour} onDone={setDone} />)}
    </>
  );
}

/** Active tour: live GPS while the tour runs (screen kept on), status buttons. */
export function GuideActiveTourSection({ initialBookingId }) {
  const [list, setList] = useState(null); const [sel, setSel] = useState(initialBookingId || '');
  const [b, setB] = useState(null); const [m, setM] = useState(null); const [busy, setBusy] = useState('');
  const [tracking, setTracking] = useState(false); const [last, setLast] = useState(null); const [gpsErr, setGpsErr] = useState(''); const [balanceOk, setBalanceOk] = useState(false);
  const watch = useRef(null); const lastSent = useRef(0); const wake = useRef(null); const every = useRef(10);
  // GPS sending: the newest fix is kept and sent soon after every move; while standing still a fresh fix
  // is requested every `every` seconds so the customer / admin map keeps showing "updated just now".
  const latest = useRef(null); const sentFix = useRef(null); const sending = useRef(false); const asking = useRef(false); const beat = useRef(null); const pushRef = useRef(null);
  const loadList = useCallback(async () => {
    const [a, u] = await Promise.all([api.guideAction('guide_bookings_mine', { filter: 'active' }), api.guideAction('guide_bookings_mine', { filter: 'upcoming' })]);
    const all = [...(a?.bookings || []), ...(u?.bookings || []).filter((x) => x.status === 'CONFIRMED')];
    setList(all);
    if (!sel && all[0]) setSel(all[0].id);
  }, [sel]);
  useEffect(() => { loadList(); }, [loadList]);
  const loadB = useCallback(async () => {
    if (!sel) { setB(null); return; }
    const r = await api.guideAction('guide_booking_detail', { booking_id: sel });
    if (r?.success) { setB(r.booking); setTracking(r.booking.tracking?.status === 'ACTIVE'); }
  }, [sel]);
  useEffect(() => { loadB(); }, [loadB]);
  const stopWatch = () => {
    if (watch.current != null) { navigator.geolocation.clearWatch(watch.current); watch.current = null; }
    if (beat.current) { clearInterval(beat.current); beat.current = null; }
    if (wake.current) { wake.current.release().catch(() => {}); wake.current = null; }
    latest.current = null; sentFix.current = null;
  };
  useEffect(() => () => stopWatch(), []);
  const gpsError = (e) => setGpsErr(e.code === 1 ? 'Location permission denied. Allow location for this site in your browser settings, then press Start again.' : e.code === 2 ? 'GPS signal not available. Move to an open area.' : 'Getting your location is taking long…');
  const push = async (pos) => {
    if (sending.current) return;
    sending.current = true; lastSent.current = Date.now(); sentFix.current = pos;
    try {
      const r = await api.guideAction('guide_gps_update', { booking_id: sel, lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, device_time: new Date(pos.timestamp).toISOString() });
      if (r?.success) { if (r.stored) setLast({ at: new Date(), acc: pos.coords.accuracy }); setGpsErr(''); }
      else if (r?.httpStatus === 409) { stopWatch(); setTracking(false); setGpsErr(r.error); loadB(); }
      else if (r?.httpStatus !== 422) setGpsErr('Connection problem - your location will be sent again when the connection is back.');
    } finally { sending.current = false; }
  };
  pushRef.current = push;
  const moveGap = () => Math.max(3, Math.min(every.current, 5)) * 1000; // after a move: send within ~5 s (server keeps max 1 point / 3 s)
  const onFix = (pos) => { latest.current = pos; if (Date.now() - lastSent.current >= moveGap()) pushRef.current(pos); };
  const heartbeat = () => {
    if (sending.current) return;
    const since = Date.now() - lastSent.current;
    // a move that came in too soon after the previous send: send it now
    if (latest.current && latest.current !== sentFix.current && since >= moveGap()) { pushRef.current(latest.current); return; }
    // standing still (the browser reports nothing new): ask for a fresh fix so the "last seen" time stays current.
    // If none comes quickly, re-send the last fix - but only while it is under 2 minutes old; after that the
    // customer / admin honestly see "location is old".
    if (since >= every.current * 1000 && !asking.current) {
      asking.current = true;
      const fallback = () => { const p = latest.current; if (p && Date.now() - p.timestamp < 120000) pushRef.current(p); };
      navigator.geolocation.getCurrentPosition((pos) => { asking.current = false; latest.current = pos; pushRef.current(pos); },
        (e) => { asking.current = false; if (e.code === 1) gpsError(e); else fallback(); }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 5000 });
    }
  };
  const beginWatch = async () => {
    if (!navigator.geolocation) { setGpsErr('This browser cannot share location.'); return false; }
    if (watch.current != null) return true;
    try { if ('wakeLock' in navigator) wake.current = await navigator.wakeLock.request('screen'); } catch (e) {}
    watch.current = navigator.geolocation.watchPosition(onFix, gpsError, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
    if (!beat.current) beat.current = setInterval(heartbeat, 2000);
    return true;
  };
  const start = async () => {
    setBusy('start'); setM(null);
    const r = await api.guideAction('guide_gps_start', { booking_id: sel });
    setBusy('');
    if (!r?.success) { setM({ ok: false, text: r?.error || 'Could not start tracking.' }); return; }
    every.current = r.update_seconds || 10; lastSent.current = 0;
    setTracking(true); setM({ ok: true, text: r.message });
    await beginWatch(); loadB();
  };
  const pause = async () => { const r = await api.guideAction('guide_gps_pause', { booking_id: sel }); if (r?.success) { stopWatch(); setTracking(false); setM({ ok: true, text: 'Tracking paused.' }); } else setM({ ok: false, text: r?.error }); loadB(); };
  const resume = async () => { const r = await api.guideAction('guide_gps_resume', { booking_id: sel }); if (r?.success) { setTracking(true); lastSent.current = 0; await beginWatch(); setM({ ok: true, text: 'Tracking resumed.' }); } else setM({ ok: false, text: r?.error }); loadB(); };
  // re-attach the GPS watch when the page is reopened during an active session
  useEffect(() => { if (tracking && watch.current == null && sel) beginWatch(); }, [tracking, sel]); // eslint-disable-line
  useEffect(() => { const v = () => { if (document.visibilityState === 'visible' && tracking && watch.current != null) { lastSent.current = 0; heartbeat(); } if (document.visibilityState === 'visible' && tracking && 'wakeLock' in navigator && !wake.current) navigator.wakeLock.request('screen').then((w) => { wake.current = w; }).catch(() => {}); }; document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v); }, [tracking]);
  const op = async (o, extra = {}) => {
    setBusy(o); setM(null);
    const r = await api.guideAction('guide_booking_status', { booking_id: sel, op: o, ...extra });
    setBusy('');
    if (r?.success) { setM({ ok: true, text: o === 'complete' ? 'Tour completed. Tracking stopped.' : 'Updated.' }); if (o === 'complete' || o === 'customer_no_show') { stopWatch(); setTracking(false); } loadB(); loadList(); }
    else setM({ ok: false, text: r?.error || 'Failed.' });
  };
  if (!list) return <div className="text-center py-4 text-muted"><Loader2 className="spin" /></div>;
  if (!list.length && !b) return <><Msg m={m} /><div className="bg-white rounded-4 border p-4 text-center text-muted small">No confirmed tours right now. Confirmed bookings appear here on the tour day.</div></>;
  const st = b?.status; const ts = b?.tracking?.status;
  return (
    <div>
      {list.length > 0 && <select className="form-select form-select-sm mb-3" value={sel} onChange={(e) => { stopWatch(); setTracking(false); setSel(e.target.value); }} aria-label="Choose booking">
        {b && !list.some((x) => x.id === b.id) && <option value={b.id}>{b.booking_code} · {b.status_label}</option>}
        {list.map((x) => <option key={x.id} value={x.id}>{x.booking_code} · {fmtDT(x.tour_date)} {fmtTime(x.start_at)} · {x.customer_name}</option>)}
      </select>}
      <Msg m={m} />
      {b && (
        <div className="bg-white rounded-4 border p-3">
          <div className="d-flex flex-wrap justify-content-between gap-2 mb-2">
            <div><div className="fw-bold" style={{ color: NAVY }}>{b.customer_name} · {b.tourists} people</div><div className="small text-muted">{fmtDT(b.tour_date)} {fmtTime(b.start_at)}-{fmtTime(b.end_at)} · {b.meeting_point}</div>
              <PhoneOrWhen b={b} /></div>
            <BookingBadge status={st} label={b.status_label} />
          </div>
          <div className="rounded-3 p-3 mb-3" style={{ background: tracking ? '#ECFDF3' : '#F8FAFC', border: `1px solid ${tracking ? '#86EFAC' : '#E2E8F0'}` }}>
            <div className="fw-bold small d-flex align-items-center gap-2">{tracking ? <><span className="rounded-circle" style={{ width: 9, height: 9, background: '#16A34A', display: 'inline-block' }} /> Sharing live location</> : ts === 'PAUSED' ? 'Tracking paused' : ['COMPLETED', 'STOPPED'].includes(ts) ? 'Tracking ended' : 'Live location is off'}</div>
            {last && <div className="small text-muted">Last sent {last.at.toLocaleTimeString()} · accuracy {Math.round(last.acc)} m</div>}
            {gpsErr && <div className="small text-danger mt-1"><AlertTriangle size={13} className="me-1" />{gpsErr}</div>}
            {tracking && <div className="small text-muted mt-1">Keep this page open with the screen on. If the browser is closed or the phone locks, the customer sees your last known location until you return.</div>}
            <div className="d-flex flex-wrap gap-2 mt-2">
              {!tracking && !['COMPLETED', 'STOPPED', 'PAUSED'].includes(ts) && ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(st) && <button type="button" className="btn btn-sm btn-success rounded-pill" disabled={!!busy} onClick={start}><Navigation size={13} className="me-1" />Start live tracking</button>}
              {tracking && <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={pause}><PauseCircle size={13} className="me-1" />Pause</button>}
              {!tracking && ts === 'PAUSED' && <button type="button" className="btn btn-sm btn-success rounded-pill" onClick={resume}><PlayCircle size={13} className="me-1" />Resume</button>}
            </div>
          </div>
          <div className="d-flex flex-wrap gap-2">
            {['CONFIRMED', 'ON_THE_WAY'].includes(st) && <button type="button" className="btn btn-sm btn-outline-primary rounded-pill" disabled={!!busy} onClick={() => op('arrived')}>I have arrived</button>}
            {['CONFIRMED', 'ON_THE_WAY', 'ARRIVED'].includes(st) && <button type="button" className="btn btn-sm btn-primary rounded-pill" disabled={!!busy} onClick={() => op('start')}>Start tour</button>}
            {st === 'IN_PROGRESS' && <>
              {b.balance_due > 0 && <label className="small d-flex align-items-center gap-1"><input type="checkbox" checked={balanceOk} onChange={(e) => setBalanceOk(e.target.checked)} /> I received the remaining {inr(b.balance_due)}</label>}
              <button type="button" className="btn btn-sm btn-success rounded-pill fw-bold" disabled={!!busy || (b.balance_due > 0 && !balanceOk)} onClick={() => op('complete', { balance_received: balanceOk ? 'yes' : '' })}><CheckCircle2 size={13} className="me-1" />Complete tour</button>
            </>}
            {st === 'ARRIVED' && <button type="button" className="btn btn-sm btn-outline-danger rounded-pill" disabled={!!busy} onClick={() => op('customer_no_show')}><XCircle size={13} className="me-1" />Customer did not come</button>}
          </div>
          {b.chat?.open && <div className="mt-3"><ChatToggle booking={b} role="guide" label="Chat with customer" /></div>}
        </div>
      )}
    </div>
  );
}

export function GuideAvailabilitySection({ guide }) {
  const [d, reload, err] = useLoad('guide_availability_list');
  const [f, setF] = useState({ date_from: '', date_to: '', start_time: '', end_time: '', note: '' }); const [partDay, setPartDay] = useState(false);
  const [m, setM] = useState(null); const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true); setM(null);
    const p = { ...f }; if (!partDay) { p.start_time = ''; p.end_time = ''; }
    const r = await api.guideAction('guide_availability_add', p);
    setBusy(false);
    setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error });
    if (r?.success) { setF({ date_from: '', date_to: '', start_time: '', end_time: '', note: '' }); reload(); }
  };
  const del = async (id) => { const r = await api.guideAction('guide_availability_delete', { id }); setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error }); reload(); };
  return (
    <>
      <Msg m={m} />{err && <div className="alert alert-danger small">{err}</div>}
      <div className="bg-white rounded-4 border p-3 mb-3 small">
        <div className="fw-bold mb-1" style={{ color: NAVY }}>Weekly working hours</div>
        <div>{(guide?.working_days || []).join(', ')} · {guide?.work_start} - {guide?.work_end}</div>
        <div className="text-muted">Change these in My Profile. Customers can only book you inside these hours, with {d ? '' : ''}a break between tours.</div>
      </div>
      <div className="bg-white rounded-4 border p-3 mb-3">
        <div className="fw-bold mb-2" style={{ color: NAVY }}>Add leave / blocked dates</div>
        <div className="row g-2 align-items-end">
          <div className="col-6 col-md-3"><label className="form-label small mb-1">From</label><input type="date" className="form-control form-control-sm" value={f.date_from} onChange={(e) => setF({ ...f, date_from: e.target.value, date_to: f.date_to || e.target.value })} /></div>
          <div className="col-6 col-md-3"><label className="form-label small mb-1">To</label><input type="date" className="form-control form-control-sm" value={f.date_to} onChange={(e) => setF({ ...f, date_to: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label small mb-1">Note (only you see it)</label><input className="form-control form-control-sm" maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
          <div className="col-12"><label className="small"><input type="checkbox" checked={partDay} onChange={(e) => setPartDay(e.target.checked)} className="me-1" />Only part of the day</label></div>
          {partDay && <>
            <div className="col-6 col-md-3"><input type="time" className="form-control form-control-sm" aria-label="From time" value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} /></div>
            <div className="col-6 col-md-3"><input type="time" className="form-control form-control-sm" aria-label="To time" value={f.end_time} onChange={(e) => setF({ ...f, end_time: e.target.value })} /></div>
          </>}
          <div className="col-12"><button type="button" className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} disabled={busy || !f.date_from} onClick={add}>{busy && <Loader2 size={12} className="spin me-1" />}Add</button></div>
        </div>
      </div>
      <div className="row g-3">
        <div className="col-md-6"><div className="bg-white rounded-4 border p-3 h-100">
          <div className="fw-bold mb-2" style={{ color: NAVY }}>Your leave</div>
          {d?.leaves.length === 0 && <div className="small text-muted">No leave added.</div>}
          {d?.leaves.map((l) => <div key={l.id} className="d-flex justify-content-between small border-bottom py-1"><span>{fmtDT(l.date_from)}{l.date_to !== l.date_from ? ` - ${fmtDT(l.date_to)}` : ''}{l.start_time ? ` · ${l.start_time}-${l.end_time}` : ' · whole day'}{l.note ? ` · ${l.note}` : ''}</span>
            <button type="button" className="btn btn-sm p-0 text-danger" onClick={() => del(l.id)} aria-label="Remove leave"><Trash2 size={14} /></button></div>)}
        </div></div>
        <div className="col-md-6"><div className="bg-white rounded-4 border p-3 h-100">
          <div className="fw-bold mb-2" style={{ color: NAVY }}>Booked (next 60 days)</div>
          {d?.bookings.length === 0 && <div className="small text-muted">No bookings yet.</div>}
          {d?.bookings.map((x) => <div key={x.booking_code} className="small border-bottom py-1 d-flex justify-content-between"><span>{fmtDT(x.start_at)}-{fmtTime(x.end_at)} · {x.location}</span><BookingBadge status={x.status} label={x.status.replace(/_/g, ' ').toLowerCase()} /></div>)}
        </div></div>
      </div>
    </>
  );
}

export function GuideRatesSection({ guide }) {
  const [d, reload] = useLoad('guide_dashboard');
  const s = d?.stats;
  const [f, setF] = useState({ price_hourly: '', price_half_day: '', price_full_day: '', price_extra_hour: '', reason: '' });
  const [m, setM] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (guide) setF((x) => ({ ...x, price_hourly: guide.price_hourly, price_half_day: guide.price_half_day, price_full_day: guide.price_full_day, price_extra_hour: guide.price_extra_hour })); }, [guide]);
  const submit = async () => { setBusy(true); const r = await api.guideAction('guide_price_request', f); setBusy(false); setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error }); reload(); };
  return (
    <>
      <Msg m={m} />
      <div className="bg-white rounded-4 border p-3 mb-3 small">
        <div className="fw-bold mb-2" style={{ color: NAVY }}>Your current prices</div>
        <div className="d-flex flex-wrap gap-3"><span>{inr(guide?.price_hourly)}/hour</span><span>{inr(guide?.price_half_day)} half day (4 h)</span><span>{inr(guide?.price_full_day)} full day (8 h)</span><span>{inr(guide?.price_extra_hour)} extra hour</span></div>
        <div className="text-muted mt-1">Customers pay WOW GOA; after the tour WOW GOA pays you the price minus the commission. Booked tours always keep the price agreed at booking.</div>
      </div>
      {s?.pricing_status === 'CHANGE_PENDING' && <div className="alert alert-info small"><Clock size={14} className="me-1" />New prices sent for approval: {inr(s.proposed_prices?.price_hourly)}/h, {inr(s.proposed_prices?.price_half_day)} half day, {inr(s.proposed_prices?.price_full_day)} full day, {inr(s.proposed_prices?.price_extra_hour)} extra hour.</div>}
      {s?.price_review_note && s?.pricing_status !== 'CHANGE_PENDING' && <div className="alert alert-light border small">Last price review: {s.price_review_note}</div>}
      <div className="bg-white rounded-4 border p-3">
        <div className="fw-bold mb-2" style={{ color: NAVY }}>Ask for new prices</div>
        <div className="row g-2">
          {[['price_hourly', 'Per hour'], ['price_half_day', 'Half day'], ['price_full_day', 'Full day'], ['price_extra_hour', 'Extra hour']].map(([k, l]) => (
            <div className="col-6 col-md-3" key={k}><label className="form-label small mb-1">{l} (₹)</label><input type="number" min={100} className="form-control form-control-sm" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>
          ))}
          <div className="col-12"><input className="form-control form-control-sm" maxLength={300} placeholder="Reason (e.g. new season, new licence)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></div>
          <div className="col-12"><button type="button" className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} disabled={busy || s?.pricing_status === 'CHANGE_PENDING'} onClick={submit}>Send for approval</button></div>
        </div>
      </div>
    </>
  );
}

export function GuideEarningsSection() {
  const [d, , err] = useLoad('guide_earnings');
  if (err) return <div className="alert alert-danger small">{err}</div>;
  if (!d) return <div className="text-center py-4 text-muted"><Loader2 className="spin" /></div>;
  return (
    <>
      <div className="row g-3 mb-3">
        <div className="col-6 col-md-3"><div className="bg-white rounded-4 border p-3 h-100"><div className="small text-muted">Total earned</div><div className="fw-bold fs-4" style={{ color: NAVY }}>{inr(d.total_net)}</div></div></div>
        <div className="col-6 col-md-3"><div className="bg-white rounded-4 border p-3 h-100"><div className="small text-muted">WOW GOA will pay you</div><div className="fw-bold fs-4" style={{ color: d.payout_due ? '#B45309' : NAVY }}>{inr(d.payout_due)}</div></div></div>
        <div className="col-6 col-md-3"><div className="bg-white rounded-4 border p-3 h-100"><div className="small text-muted">Paid to you</div><div className="fw-bold fs-4 text-success">{inr(d.payout_paid)}</div></div></div>
        {Object.entries(d.months).slice(0, 1).map(([mo, v]) => <div className="col-6 col-md-3" key={mo}><div className="bg-white rounded-4 border p-3 h-100"><div className="small text-muted">{mo}</div><div className="fw-bold fs-4">{inr(v)}</div></div></div>)}
      </div>
      <div className="alert alert-light border small d-flex gap-2 align-items-start">
        <ShieldCheck size={16} className="flex-shrink-0 mt-1" style={{ color: ORANGE }} />
        <div>Customers pay WOW GOA. After each tour WOW GOA sends your share (price minus commission) to {d.payout_to?.length ? <strong>{d.payout_to[0].upi_id || d.payout_to[0].display_name}</strong> : <strong className="text-danger">your UPI - please add it in "UPI / QR for Payments"</strong>}.</div>
      </div>
      <div className="bg-white rounded-4 border table-responsive">
        <table className="table table-sm small mb-0 align-middle">
          <thead className="table-light"><tr><th>Booking</th><th>Date</th><th>Status</th><th className="text-end">Paid</th><th className="text-end">Refund</th><th className="text-end">Commission</th><th className="text-end">Your share</th><th>Payment to you</th></tr></thead>
          <tbody>
            {d.rows.length === 0 && <tr><td colSpan={8} className="text-center text-muted py-3">No paid bookings yet.</td></tr>}
            {d.rows.map((r) => <tr key={r.booking_code}><td>{r.booking_code}</td><td>{fmtDT(r.tour_date)}</td><td>{r.status.replace(/_/g, ' ').toLowerCase()}</td><td className="text-end">{inr(r.amount_paid)}</td><td className="text-end">{r.refund_amount ? inr(r.refund_amount) : '-'}</td><td className="text-end">{inr(r.commission_net)}</td><td className="text-end fw-semibold">{inr(r.net)}</td>
              <td>{r.pay_model !== 'WOWGOA' ? <span className="text-muted">paid to you directly</span> : r.payout_status === 'PAID' ? <span className="text-success">paid {inr(r.payout_amount)} · {r.payout_ref}</span> : r.payout_status === 'DUE' ? <span className="text-warning-emphasis fw-semibold">due {inr(r.payout_amount)}</span> : <span className="text-muted">after the tour</span>}</td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function GuideReviewsSection() {
  const [d] = useLoad('guide_reviews_mine');
  if (!d) return <div className="text-center py-4 text-muted"><Loader2 className="spin" /></div>;
  return (
    <div className="bg-white rounded-4 border p-3">
      {d.reviews.length === 0 && <div className="small text-muted">No reviews yet. Customers can rate you after a completed tour.</div>}
      {d.reviews.map((r, i) => <div key={i} className="border-bottom py-2 small"><Star size={13} fill="#F59E0B" color="#F59E0B" className="me-1" /><strong>{r.rating}/5</strong> · {r.booking_code} · <span className="text-muted">{fmtDT(r.created_at)}</span>{r.comment && <div>{r.comment}</div>}</div>)}
    </div>
  );
}
