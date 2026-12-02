import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Clock, Copy, History, ImageIcon, Loader2, Lock, MapPin, MessageCircle, Phone, RefreshCw, ShieldCheck, Star, Users, XCircle } from 'lucide-react';
import * as api from '../../services/api';
import { BookingBadge, CustomerCodeLogin, GuideLiveMap, GuidePhoto, NAVY, ORANGE, PayBadge, fmtDT, fmtTime, hours, inr } from './GuideShared';
import { ChatToggle } from './GuideChat';

/** Customer: own guide bookings - pay WOW GOA, chat with the guide, follow the status, live map, cancel, review. */

const ACTIVE = ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
const OPEN = ['REQUESTED', 'PENDING_ASSIGNMENT', 'ASSIGNED', 'ACCEPTED', 'CONFIRMED'];

function refundPreview(b, rules) {
  if (b.payment_status !== 'PAID') return 'Nothing has been paid yet, so there is no refund to make.';
  const h = (new Date(b.start_at.replace(' ', 'T') + '+05:30') - Date.now()) / 3600000;
  const pct = h >= rules.full_refund_hours ? 100 : h > 0 ? rules.partial_percent : rules.after_start_percent;
  return `You will get ${pct}% back (${inr(Math.round(b.amount_paid * pct / 100))}). ${b.pay_model === 'WOWGOA' ? 'WOW GOA' : 'The guide'} sends the refund to you.`;
}

function BookingCard({ b, rules, onChanged }) {
  const [open, setOpen] = useState(ACTIVE.includes(b.status) || (b.status === 'ACCEPTED' && b.payment_status !== 'PAYMENT_PENDING'));
  const [utr, setUtr] = useState(''); const [proof, setProof] = useState(null); const [reason, setReason] = useState(''); const [showCancel, setShowCancel] = useState(false);
  const [rating, setRating] = useState(0); const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(''); const [msg, setMsg] = useState(null); const [events, setEvents] = useState(null);
  const run = async (key, action, params, okText) => {
    setBusy(key); setMsg(null);
    const r = await api.guideAction(action, { booking_id: b.id, ...params }, true);
    setBusy('');
    if (r?.success) { setMsg({ ok: true, text: r.message || okText }); onChanged(); } else setMsg({ ok: false, text: r?.error || 'Something went wrong.' });
    return r;
  };
  const loadEvents = async () => {
    const r = await api.guideAction('guide_booking_detail', { booking_id: b.id }, true);
    if (r?.success) setEvents(r.events);
  };
  const g = b.guide;
  const wow = b.pay_model === 'WOWGOA';
  const needsPay = b.status === 'ACCEPTED' && ['UNPAID', 'PAYMENT_FAILED'].includes(b.payment_status);
  const pay = async () => {
    setBusy('pay'); setMsg(null);
    const r = await api.guidePaymentSubmit(b.id, utr, proof);
    setBusy('');
    if (r?.success) { setMsg({ ok: true, text: r.message || 'Payment sent for checking.' }); setUtr(''); setProof(null); onChanged(); } else setMsg({ ok: false, text: r?.error || 'Something went wrong.' });
  };
  const contact = b.contact || {};
  const showGuideBox = g && ['ACCEPTED', 'CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(b.status);
  return (
    <div className="bg-white rounded-4 border shadow-sm mb-3">
      <button type="button" className="btn w-100 text-start p-3 border-0" onClick={() => setOpen(!open)} aria-expanded={open}>
        <div className="d-flex gap-3 align-items-start">
          {g ? <GuidePhoto guideId={g.id} hasPhoto={g.has_photo} size={48} /> : <div className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 48, height: 48, background: '#FFF1EB' }}><Users size={22} color={ORANGE} /></div>}
          <div className="flex-grow-1">
            <div className="d-flex flex-wrap gap-2 align-items-center mb-1">
              <strong style={{ color: NAVY }}>{g ? g.name : 'Guide to be assigned'}</strong>
              {b.chat?.unread > 0 && <span className="badge rounded-pill" style={{ background: ORANGE }}><MessageCircle size={11} className="me-1" />{b.chat.unread} new</span>}
              <BookingBadge status={b.status} label={b.status_label} />
              {b.payment_status !== 'UNPAID' && <PayBadge status={b.payment_status} label={b.payment_label} />}
            </div>
            <div className="small text-muted d-flex flex-wrap gap-3">
              <span><CalendarDays size={13} className="me-1" />{fmtDT(b.tour_date)} · {fmtTime(b.start_at)} ({hours(b.duration_minutes)})</span>
              <span><MapPin size={13} className="me-1" />{b.location}</span>
              <span><Users size={13} className="me-1" />{b.tourists}</span>
              <span className="fw-semibold text-dark">{b.total_amount ? inr(b.total_amount) : 'Price after assignment'}</span>
            </div>
            <div className="small text-muted">{b.booking_code}</div>
          </div>
        </div>
      </button>

      {open && (
        <div className="px-3 pb-3">
          {msg && <div className={`alert small py-2 ${msg.ok ? 'alert-success' : 'alert-danger'}`}>{msg.text}</div>}

          {['REQUESTED', 'ASSIGNED'].includes(b.status) && <div className="alert alert-light border small"><Clock size={14} className="me-1" />Waiting for the guide to accept{b.respond_by ? ` (until ${fmtTime(b.respond_by)})` : ''}. You pay only after the guide accepts.</div>}
          {b.status === 'PENDING_ASSIGNMENT' && <div className="alert alert-light border small"><Clock size={14} className="me-1" />WOW GOA is choosing a guide for you. We will notify you.</div>}
          {b.status === 'REJECTED' && (
            <div className="alert alert-warning small">
              <div className="mb-2"><XCircle size={14} className="me-1" />{b.cancel_reason || 'The guide could not take this request.'} We never move you to another guide without asking.</div>
              <div className="d-flex flex-wrap gap-2">
                <a className="btn btn-sm btn-outline-dark rounded-pill" href="/hire-guide">Choose another guide</a>
                <button type="button" className="btn btn-sm rounded-pill text-white" style={{ background: ORANGE }} disabled={!!busy}
                  onClick={() => run('assign', 'guide_booking_let_admin_assign', {}, 'WOW GOA will assign a guide.')}>{busy === 'assign' && <Loader2 size={13} className="spin me-1" />}Let WOW GOA assign a guide</button>
              </div>
            </div>
          )}

          {needsPay && (
            <div className="border rounded-3 p-3 mb-3" style={{ background: '#FFFBF7', borderColor: '#FED7AA' }}>
              <div className="fw-bold mb-1" style={{ color: NAVY }}>{wow ? 'Pay WOW GOA' : 'Pay your guide'} {inr(b.amount_due_now)}</div>
              {wow && <div className="small mb-2 d-flex gap-1 align-items-start" style={{ color: '#166534' }}><ShieldCheck size={15} className="flex-shrink-0 mt-1" />You pay WOW GOA, not the guide. WOW GOA pays your guide after the tour, and any refund comes from WOW GOA.</div>}
              {b.payment_status === 'PAYMENT_FAILED' && <div className="text-danger small mb-2">{wow ? 'WOW GOA' : 'The guide'} could not find your last payment. Check the UPI ID and the UTR and try again.</div>}
              {b.balance_due > 0 && <div className="small text-muted mb-2">Advance now; the remaining {inr(b.balance_due)} is paid to the guide at the tour.</div>}
              {(b.pay_to || []).length === 0 && <div className="small text-muted">{wow ? 'Payment details are being updated. Please contact WOW GOA support.' : 'The guide has not added a UPI ID yet. Please wait or contact WOW GOA support.'}</div>}
              {(b.pay_to || []).map((m) => (
                <div key={m.id} className="d-flex flex-wrap gap-3 align-items-center mb-2">
                  {m.qr_image_url && <img src={m.qr_image_url} alt={wow ? 'WOW GOA UPI QR code' : 'Guide UPI QR code'} style={{ width: 130, height: 130, objectFit: 'contain', background: '#fff', border: '1px solid #eee', borderRadius: 8 }} />}
                  <div className="small">
                    <div className="text-muted">{m.display_name || 'UPI'}{m.account_name ? ` · ${m.account_name}` : ''}</div>
                    {m.upi_id && <div className="fw-bold fs-6">{m.upi_id} <button type="button" className="btn btn-sm btn-link p-0" onClick={() => navigator.clipboard?.writeText(m.upi_id)} aria-label="Copy UPI ID"><Copy size={13} /></button></div>}
                    {m.upi_id && <a className="btn btn-sm btn-outline-dark rounded-pill mt-1 d-md-none" href={`upi://pay?pa=${encodeURIComponent(m.upi_id)}&am=${b.amount_due_now}&cu=INR&tn=${encodeURIComponent(b.booking_code)}`}>Open UPI app</a>}
                  </div>
                </div>
              ))}
              <div className="small text-muted mb-2">After paying, enter the UPI transaction reference (UTR / UPI Ref No.) from your payment app{wow ? ' and, if you can, add a screenshot of the payment' : ''}.</div>
              <div className="d-flex gap-2 flex-wrap align-items-center">
                <input className="form-control form-control-sm" style={{ maxWidth: 260 }} placeholder="UTR / UPI reference" value={utr} onChange={(e) => setUtr(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 30))} aria-label="UPI transaction reference" />
                <label className="btn btn-sm btn-outline-secondary rounded-pill mb-0 d-inline-flex align-items-center gap-1" style={{ maxWidth: 240 }}>
                  <ImageIcon size={13} /><span className="text-truncate">{proof ? proof.name : 'Add screenshot (optional)'}</span>
                  <input type="file" accept="image/*,application/pdf" className="d-none" aria-label="Payment screenshot" onChange={(e) => setProof(e.target.files?.[0] || null)} />
                </label>
                <button type="button" className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} disabled={!!busy || utr.length < 8} onClick={pay}>{busy === 'pay' && <Loader2 size={13} className="spin me-1" />}I have paid</button>
              </div>
            </div>
          )}
          {b.status === 'ACCEPTED' && b.payment_status === 'PAYMENT_PENDING' && <div className="alert alert-info small d-flex flex-wrap gap-2 align-items-center"><Clock size={14} />Payment reference {b.utr_reference} sent. {wow ? 'WOW GOA is checking it - you will be notified.' : 'The guide is checking it.'}
            {b.has_payment_proof && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => api.openGuidePaymentProof(b.id, true)}>View screenshot</button>}</div>}

          {showGuideBox && (
            <div className="border rounded-3 p-3 mb-3 small">
              <div className="fw-bold mb-1" style={{ color: NAVY }}>Your guide</div>
              <div>{g.name} · {g.languages.join(', ')}</div>
              {g.phone ? (
                <div className="d-flex gap-3 mt-1">
                  <a href={`tel:+91${g.phone}`} className="text-decoration-none"><Phone size={13} className="me-1" />+91 {g.phone}</a>
                  {g.whatsapp && <a href={`https://wa.me/91${g.whatsapp}`} target="_blank" rel="noreferrer" className="text-decoration-none text-success"><MessageCircle size={13} className="me-1" />WhatsApp</a>}
                </div>
              ) : b.status !== 'ACCEPTED' && contact.opens_at ? (
                <div className="mt-1 d-flex gap-1 align-items-start text-muted"><Lock size={13} className="flex-shrink-0 mt-1" />The guide's phone number appears here on {fmtDT(contact.opens_at)} ({contact.hours_before} h before the tour). Until then, use the chat below.</div>
              ) : null}
              <div className="text-muted mt-1">Meeting point: {b.meeting_point}</div>
            </div>
          )}
          {(b.chat?.open || b.chat?.unread > 0) && g && <div className="mb-3"><ChatToggle booking={b} role="customer" asCustomer label={b.chat?.open ? `Chat with ${g.name}` : 'Read messages'} /></div>}

          {ACTIVE.includes(b.status) && <div className="mb-3"><GuideLiveMap bookingId={b.id} asCustomer /></div>}

          <div className="row g-2 small mb-3">
            <div className="col-sm-6"><div className="border rounded-3 p-2 h-100">
              <div className="text-muted">Meeting point</div><div>{b.meeting_point}</div>
              {b.language && <><div className="text-muted mt-1">Language</div><div>{b.language}</div></>}
              {b.special_requests && <><div className="text-muted mt-1">Your notes</div><div>{b.special_requests}</div></>}
            </div></div>
            <div className="col-sm-6"><div className="border rounded-3 p-2 h-100">
              {b.total_amount > 0 ? <>
                <div className="d-flex justify-content-between"><span>Guide fee</span><span>{inr(b.base_fee + b.extra_hours_fee)}</span></div>
                {b.extras_fee > 0 && <div className="d-flex justify-content-between"><span>Approved extras</span><span>{inr(b.extras_fee)}</span></div>}
                {b.tax_amount > 0 && <div className="d-flex justify-content-between"><span>GST {b.tax_percent}%</span><span>{inr(b.tax_amount)}</span></div>}
                <div className="d-flex justify-content-between fw-bold border-top mt-1 pt-1"><span>Total</span><span>{inr(b.total_amount)}</span></div>
                {b.amount_paid > 0 && <div className="d-flex justify-content-between text-success"><span>Paid</span><span>{inr(b.amount_paid)}</span></div>}
                {b.refund_amount > 0 && <div className="d-flex justify-content-between text-primary"><span>Refund ({b.refund_percent}%)</span><span>{inr(b.refund_amount)} {b.payment_status === 'REFUND_PENDING' ? `- due from ${wow ? 'WOW GOA' : 'guide'}` : '- sent'}</span></div>}
              </> : <div className="text-muted">The price is set when a guide is assigned.</div>}
            </div></div>
          </div>

          {b.status === 'COMPLETED' && !b.review && (
            <div className="border rounded-3 p-3 mb-3">
              <div className="fw-bold mb-1" style={{ color: NAVY }}>Rate your guide</div>
              <div className="d-flex gap-1 mb-2" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" className="btn btn-sm p-0 border-0" onClick={() => setRating(n)} aria-label={`${n} stars`}><Star size={26} fill={n <= rating ? '#F59E0B' : 'none'} color="#F59E0B" /></button>)}
              </div>
              <textarea className="form-control form-control-sm mb-2" rows={2} maxLength={1000} placeholder="What did you enjoy? (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
              <button type="button" className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} disabled={!rating || !!busy}
                onClick={() => run('review', 'guide_review_submit', { rating, comment }, 'Thank you!')}>Submit review</button>
            </div>
          )}
          {b.review && <div className="small mb-3"><Star size={14} fill="#F59E0B" color="#F59E0B" className="me-1" />You rated {b.review.rating}/5{b.review.comment ? ` - "${b.review.comment}"` : ''}</div>}

          <div className="d-flex flex-wrap gap-2 align-items-center">
            {OPEN.includes(b.status) && !showCancel && <button type="button" className="btn btn-sm btn-outline-danger rounded-pill" onClick={() => setShowCancel(true)}>Cancel booking</button>}
            <button type="button" className="btn btn-sm btn-light rounded-pill" onClick={() => (events ? setEvents(null) : loadEvents())}><History size={13} className="me-1" />{events ? 'Hide history' : 'History'}</button>
          </div>
          {showCancel && (
            <div className="border rounded-3 p-3 mt-2">
              <div className="small mb-2">{refundPreview(b, rules)}</div>
              <textarea className="form-control form-control-sm mb-2" rows={2} maxLength={500} placeholder="Reason for cancelling" value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="d-flex gap-2">
                <button type="button" className="btn btn-sm btn-light rounded-pill" onClick={() => setShowCancel(false)}>Keep booking</button>
                <button type="button" className="btn btn-sm btn-danger rounded-pill" disabled={!!busy} onClick={async () => { const r = await run('cancel', 'guide_booking_cancel', { reason }, 'Cancelled.'); if (r?.success) setShowCancel(false); }}>Confirm cancellation</button>
              </div>
            </div>
          )}
          {events && (
            <ul className="list-unstyled small mt-2 mb-0 border-top pt-2">
              {events.map((e, i) => <li key={i} className="py-1 d-flex gap-2"><span className="text-muted text-nowrap">{fmtDT(e.created_at)}</span><span>{(e.to_status || '').replace(/_/g, ' ').toLowerCase()}{e.reason ? ` - ${e.reason}` : ''}</span></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default function CustomerGuideBookings({ compact = false }) {
  const [customer, setCustomer] = useState(api.getSignedInCustomer());
  const [list, setList] = useState(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(false);
  const [rules, setRules] = useState({ full_refund_hours: 24, partial_percent: 50, after_start_percent: 0 });
  const load = useCallback(async () => {
    if (!api.getSignedInCustomer()) return;
    setLoading(true);
    const r = await api.guideAction('guide_customer_bookings', {}, true);
    setLoading(false);
    if (r?.success) { setList(r.bookings); setErr(''); }
    else if (r?.httpStatus === 401 || r?.httpStatus === 403) { setCustomer(null); setErr('Please sign in again.'); }
    else setErr(r?.error || 'Could not load your guide bookings.');
  }, []);
  useEffect(() => { api.guideAction('guide_public_options').then((r) => { if (r?.success) setRules(r.cancellation); }); }, []);
  useEffect(() => { if (customer) load(); }, [customer, load]);
  useEffect(() => { if (!customer) return undefined; const t = setInterval(load, 30000); return () => clearInterval(t); }, [customer, load]);

  if (!customer) return <CustomerCodeLogin title="Sign in to see your guide bookings" onLoggedIn={(c) => setCustomer(c)} />;
  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3">
        {!compact && <h2 className="fs-5 fw-bold mb-0" style={{ color: NAVY }}>My Guide Bookings</h2>}
        <div className="d-flex gap-2 ms-auto">
          <a className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} href="/hire-guide">Hire a guide</a>
          <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={load} disabled={loading} aria-label="Refresh"><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
      </div>
      {err && <div className="alert alert-danger small">{err}</div>}
      {!list && !err && <div className="text-center text-muted py-4"><Loader2 className="spin" /></div>}
      {list && list.length === 0 && (
        <div className="bg-white rounded-4 border p-4 text-center">
          <CheckCircle2 size={32} color={ORANGE} className="mb-2" />
          <div className="fw-bold" style={{ color: NAVY }}>No guide bookings yet</div>
          <div className="small text-muted mb-3">Hire a verified local guide for heritage walks, food tours, beaches and more.</div>
          <a className="btn rounded-pill text-white fw-bold px-4" style={{ background: ORANGE }} href="/hire-guide">Find a guide</a>
        </div>
      )}
      {list && list.map((b) => <BookingCard key={b.id} b={b} rules={rules} onChanged={load} />)}
    </div>
  );
}
