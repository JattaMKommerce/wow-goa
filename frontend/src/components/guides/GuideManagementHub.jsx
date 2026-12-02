import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart2, ClipboardList, Copy, FileText, History, ImageIcon, IndianRupee, Loader2, Map as MapIcon, RefreshCw, Route, Search, Settings, Tag, Users, X } from 'lucide-react';
import * as api from '../../services/api';
import GuideApplicationsManager from './GuideApplicationsManager';
import GuideChat from './GuideChat';
import { BookingBadge, GuideLiveMap, GuideTrackingMap, NAVY, ORANGE, PayBadge, fmtDT, fmtTime, hours, inr, loadLeaflet } from './GuideShared';

/**
 * WOW GOA Admin / Super Admin: tour guide management.
 * Tabs: applications, bookings (assignment + overrides with reasons), price requests, live map, reports,
 * settings (Super Admin edits) and audit log (Super Admin). The server enforces every permission.
 */

const Msg = ({ m }) => (m ? <div className={`alert small py-2 ${m.ok ? 'alert-success' : 'alert-danger'}`}>{m.text}</div> : null);

function RouteMap({ points }) {
  const box = useRef(null); const map = useRef(null);
  useEffect(() => {
    if (!box.current || !points.length) return;
    loadLeaflet().then((L) => {
      if (!map.current) { map.current = L.map(box.current); L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map.current); }
      const ll = points.map((p) => [p.lat, p.lng]);
      L.polyline(ll, { color: ORANGE, weight: 4 }).addTo(map.current);
      map.current.fitBounds(L.latLngBounds(ll).pad(0.3), { maxZoom: 16 });
    }).catch(() => {});
  }, [points]);
  useEffect(() => () => { if (map.current) { map.current.remove(); map.current = null; } }, []);
  return <div ref={box} style={{ height: 300, borderRadius: 12, overflow: 'hidden', border: '1px solid #E2E8F0' }} aria-label="Route of the tour" />;
}

function BookingAdminModal({ id, isSuper, onClose, onChanged }) {
  const [d, setD] = useState(null); const [m, setM] = useState(null); const [busy, setBusy] = useState('');
  const [eligible, setEligible] = useState(null); const [op, setOp] = useState(''); const [reason, setReason] = useState(''); const [fault, setFault] = useState('platform');
  const [amount, setAmount] = useState(''); const [ref, setRef] = useState(''); const [route, setRoute] = useState(null);
  const load = useCallback(async () => { const r = await api.guideAction('guide_booking_detail', { booking_id: id }); if (r?.success) setD(r); else setM({ ok: false, text: r?.error }); }, [id]);
  useEffect(() => { load(); }, [load]);
  const b = d?.booking;
  const loadEligible = async () => { setBusy('elig'); const r = await api.guideAction('guide_admin_eligible', { booking_id: id }); setBusy(''); if (r?.success) setEligible(r.guides); else setM({ ok: false, text: r?.error }); };
  const assign = async (gid) => { setBusy('assign' + gid); const r = await api.guideAction('guide_admin_assign', { booking_id: id, guide_id: gid }); setBusy(''); setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error }); if (r?.success) { setEligible(null); load(); onChanged(); } };
  const runOp = async () => {
    setBusy('op'); setM(null);
    const r = await api.guideAction('guide_admin_booking_action', { booking_id: id, op, reason, fault, amount, reference: ref });
    setBusy('');
    setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error });
    if (r?.success) { setOp(''); setReason(''); load(); onChanged(); }
  };
  const loadRoute = async () => { const r = await api.guideAction('guide_gps_history', { booking_id: id }); if (r?.success) setRoute(r.points); else setM({ ok: false, text: r?.error }); };
  const ops = !b ? [] : [
    ['cancel', 'Cancel booking', !['COMPLETED', 'CANCELLED', 'REJECTED', 'NO_SHOW', 'IN_PROGRESS'].includes(b.status)],
    ['confirm_payment', 'Confirm payment received', b.status === 'ACCEPTED'],
    ['reject_payment', 'Payment not received', b.status === 'ACCEPTED' && b.payment_status === 'PAYMENT_PENDING'],
    ['refund_done', 'Record refund sent', b.payment_status === 'REFUND_PENDING'],
    ['payout_done', 'Record payout to guide', b.payout_status === 'DUE'],
    ['add_extra', 'Add approved extra charge', ['REQUESTED', 'ASSIGNED', 'ACCEPTED'].includes(b.status) && b.payment_status === 'UNPAID' && !!b.guide],
    ['complete', 'Mark tour completed', ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(b.status)],
    ['guide_no_show', 'Guide did not come', ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED'].includes(b.status)],
    ['customer_no_show', 'Customer did not come', ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED'].includes(b.status)],
  ].filter((o) => o[2]);
  return (
    <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-start justify-content-center p-2 p-md-4" style={{ background: 'rgba(13,27,46,.55)', zIndex: 2000, overflowY: 'auto' }} role="dialog" aria-modal="true">
      <div className="bg-white rounded-4 shadow-lg w-100" style={{ maxWidth: 1000 }}>
        <div className="d-flex justify-content-between align-items-center px-3 px-md-4 py-3 border-bottom">
          <div><div className="fw-bold" style={{ color: NAVY }}>{b ? `${b.booking_code} · ${b.customer_name}` : 'Loading…'}</div>{b && <div className="d-flex gap-2 mt-1"><BookingBadge status={b.status} label={b.status_label} /><PayBadge status={b.payment_status} label={b.payment_label} /></div>}</div>
          <button type="button" className="btn btn-sm btn-light rounded-circle" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="p-3 p-md-4">
          <Msg m={m} />
          {!b ? <div className="text-center py-4"><Loader2 className="spin" /></div> : (
            <div className="row g-3 small">
              <div className="col-lg-7">
                <div className="border rounded-3 p-3 mb-3">
                  <div className="row g-2">
                    {[['Tour', `${fmtDT(b.tour_date)} ${fmtTime(b.start_at)}-${fmtTime(b.end_at)} (${hours(b.duration_minutes)})`], ['Area', b.location], ['Meeting point', b.meeting_point], ['People', b.tourists],
                      ['Language', b.language || 'Any'], ['Type', b.experience_type || '-'], ['Customer', `${b.customer_name} · +91 ${b.customer_phone}${b.customer_email ? ' · ' + b.customer_email : ''}`],
                      ['Guide', b.guide ? `${b.guide.full_name} (${b.guide.guide_code}) · ${b.guide.phone}` : 'Not assigned'], ['How', b.assignment_method === 'ADMIN_ASSIGN' ? 'Assigned by WOW GOA' : 'Chosen by customer'],
                      ['Linked booking', b.linked_booking_id || '-'], ['Notes', b.special_requests || '-'], ['UTR', b.utr_reference || '-'], ['Customer pays', b.pay_model === 'WOWGOA' ? 'WOW GOA (guide paid out after the tour)' : 'The guide directly (older booking)']].map(([k, v]) => <div className="col-md-6" key={k}><div className="text-muted">{k}</div><div className="text-break">{v}</div></div>)}
                  </div>
                </div>
                <div className="border rounded-3 p-3 mb-3">
                  <div className="d-flex justify-content-between"><span>Guide fee</span><span>{inr(b.base_fee + b.extra_hours_fee)}</span></div>
                  {b.extras_fee > 0 && <div className="d-flex justify-content-between"><span>Approved extras</span><span>{inr(b.extras_fee)}</span></div>}
                  {b.tax_amount > 0 && <div className="d-flex justify-content-between"><span>GST {b.tax_percent}%</span><span>{inr(b.tax_amount)}</span></div>}
                  <div className="d-flex justify-content-between fw-bold border-top pt-1 mt-1"><span>Total</span><span>{inr(b.total_amount)}</span></div>
                  <div className="d-flex justify-content-between"><span>Paid by customer</span><span>{inr(b.amount_paid)}</span></div>
                  <div className="d-flex justify-content-between"><span>WOW GOA commission ({b.commission_percent}%)</span><span>{inr(b.commission_amount)} · {String(b.commission_status || '').toLowerCase()}</span></div>
                  {b.refund_amount > 0 && <div className="d-flex justify-content-between text-primary"><span>Refund ({b.refund_percent}%)</span><span>{inr(b.refund_amount)}</span></div>}
                  {b.cancel_reason && <div className="text-muted mt-1">Reason: {b.cancel_reason}</div>}
                </div>
                {['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(b.status) && <div className="mb-3"><GuideLiveMap bookingId={b.id} /></div>}
                {isSuper && b.tracking && <div className="mb-3">{route ? (route.length ? <RouteMap points={route} /> : <div className="text-muted">No stored route points.</div>) : <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={loadRoute}><Route size={13} className="me-1" />Show stored route (Super Admin, logged)</button>}</div>}
                {b.guide && <div className="mb-3"><GuideChat bookingId={b.id} role="staff" height={260} /></div>}
              </div>
              <div className="col-lg-5">
                {b.status === 'PENDING_ASSIGNMENT' && (
                  <div className="border rounded-3 p-3 mb-3" style={{ background: '#FFFBEB' }}>
                    <div className="fw-bold mb-1" style={{ color: NAVY }}>Assign a guide</div>
                    {!eligible ? <button type="button" className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} disabled={busy === 'elig'} onClick={loadEligible}>{busy === 'elig' && <Loader2 size={12} className="spin me-1" />}Show guides</button> : (
                      <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                        {eligible.map((g) => (
                          <div key={g.id} className="d-flex justify-content-between align-items-center border-bottom py-2 gap-2">
                            <div><div className="fw-semibold">{g.full_name} <span className="text-muted">{g.guide_code}</span></div><div className="text-muted">{g.languages.join(', ')} · {g.experience_years} yrs{g.rating ? ` · ${g.rating}★` : ''} · {inr(g.quote_total)}</div>{!g.available && <div className="text-danger">{g.reason}</div>}</div>
                            <button type="button" className="btn btn-sm btn-success rounded-pill" disabled={!g.available || !!busy} onClick={() => assign(g.id)}>Assign</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {b.pay_model === 'WOWGOA' && b.status === 'ACCEPTED' && b.payment_status === 'PAYMENT_PENDING' && (
                  <div className="border rounded-3 p-3 mb-3" style={{ background: '#EFF6FF', borderColor: '#BFDBFE' }}>
                    <div className="fw-bold mb-1" style={{ color: NAVY }}>Customer payment to check</div>
                    <div>{inr(b.amount_due_now)} paid to WOW GOA · UTR <strong>{b.utr_reference}</strong></div>
                    {b.has_payment_proof ? <button type="button" className="btn btn-sm btn-outline-primary rounded-pill mt-2" onClick={() => api.openGuidePaymentProof(b.id)}><ImageIcon size={13} className="me-1" />View payment screenshot</button> : <div className="text-muted mt-1">No screenshot added.</div>}
                    <div className="text-muted mt-2">Check the WOW GOA UPI / bank account, then use "Confirm payment received" or "Payment not received" below.</div>
                  </div>
                )}
                {b.pay_model === 'WOWGOA' && ['DUE', 'PAID'].includes(b.payout_status) && (
                  <div className="border rounded-3 p-3 mb-3" style={{ background: b.payout_status === 'DUE' ? '#FFFBEB' : '#F0FDF4' }}>
                    <div className="fw-bold mb-1 d-flex align-items-center gap-1" style={{ color: NAVY }}><IndianRupee size={14} />{b.payout_status === 'DUE' ? 'Pay the guide' : 'Guide paid'}</div>
                    <div>{b.payout_status === 'DUE' ? 'Due' : 'Paid'}: <strong>{inr(b.payout_amount)}</strong> to {b.guide?.full_name}{b.payout_status === 'PAID' ? ` · ref ${b.payout_ref} · ${fmtDT(b.payout_at)}` : ''}</div>
                    {b.payout_status === 'DUE' && ((b.payout_to || []).length === 0 ? <div className="text-danger mt-1">The guide has not added a UPI ID / QR yet. Ask them to add it in their portal.</div>
                      : (b.payout_to || []).map((pm) => (
                        <div key={pm.id} className="d-flex gap-2 align-items-center mt-2">
                          {pm.qr_image_url && <img src={pm.qr_image_url} alt="Guide UPI QR" style={{ width: 90, height: 90, objectFit: 'contain', background: '#fff', border: '1px solid #eee', borderRadius: 6 }} />}
                          <div>{pm.display_name || 'UPI'}{pm.account_name ? ` · ${pm.account_name}` : ''}{pm.upi_id && <div className="fw-bold">{pm.upi_id} <button type="button" className="btn btn-sm btn-link p-0" onClick={() => navigator.clipboard?.writeText(pm.upi_id)} aria-label="Copy UPI ID"><Copy size={12} /></button></div>}</div>
                        </div>
                      )))}
                  </div>
                )}
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-bold mb-2" style={{ color: NAVY }}>Actions</div>
                  {ops.length === 0 && <div className="text-muted">No actions for this status.</div>}
                  <div className="d-flex flex-wrap gap-2">{ops.map(([k, l]) => <button key={k} type="button" className={`btn btn-sm rounded-pill ${op === k ? 'btn-dark' : 'btn-outline-dark'}`} onClick={() => setOp(k)}>{l}</button>)}</div>
                  {op && (
                    <div className="mt-2">
                      {op === 'cancel' && <select className="form-select form-select-sm mb-2" value={fault} onChange={(e) => setFault(e.target.value)} aria-label="Who is responsible">
                        <option value="platform">WOW GOA / neither - full refund</option><option value="guide">Guide at fault - full refund</option><option value="customer">Customer cancels - refund by time rule</option></select>}
                      {op === 'add_extra' && <input type="number" className="form-control form-control-sm mb-2" placeholder="Amount (₹)" value={amount} onChange={(e) => setAmount(e.target.value)} />}
                      {op === 'refund_done' && <input className="form-control form-control-sm mb-2" placeholder="Refund UPI reference" value={ref} onChange={(e) => setRef(e.target.value)} />}
                      {op === 'payout_done' && <><div className="text-muted mb-1">Send {inr(b.payout_amount)} to the guide's UPI (shown under "Pay the guide"), then enter the new payout UTR - not the customer's UTR.</div>
                        <input className="form-control form-control-sm mb-2" placeholder="Payout UTR / reference" value={ref} onChange={(e) => setRef(e.target.value)} /></>}
                      {op === 'confirm_payment' && b.pay_model === 'WOWGOA' && <div className="text-muted mb-1">Confirm only after you see {inr(b.amount_due_now)} with UTR {b.utr_reference || '-'} in the WOW GOA account.</div>}
                      <textarea className="form-control form-control-sm mb-2" rows={2} maxLength={500} placeholder="Reason (kept in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} />
                      <button type="button" className="btn btn-sm btn-dark rounded-pill" disabled={busy === 'op'} onClick={runOp}>{busy === 'op' && <Loader2 size={12} className="spin me-1" />}Confirm</button>
                    </div>
                  )}
                </div>
                <div className="border rounded-3 p-3">
                  <div className="fw-bold mb-2 d-flex align-items-center gap-2" style={{ color: NAVY }}><History size={14} />Status history</div>
                  <ul className="list-unstyled mb-0">{[...(d.events || [])].reverse().map((e, i) => <li key={i} className="border-bottom py-1"><div className="d-flex justify-content-between"><strong>{(e.to_status || '').replace(/_/g, ' ').toLowerCase()}</strong><span className="text-muted">{fmtDT(e.created_at)}</span></div><div className="text-muted">{e.actor_role}{e.reason ? ` - ${e.reason}` : ''}</div></li>)}</ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BookingsTab({ isSuper }) {
  const [filter, setFilter] = useState('NEEDS_ACTION'); const [search, setSearch] = useState(''); const [q, setQ] = useState('');
  const [d, setD] = useState(null); const [loading, setLoading] = useState(false); const [err, setErr] = useState(''); const [open, setOpen] = useState(null);
  const load = useCallback(async () => { setLoading(true); const r = await api.guideAction('guide_admin_bookings', { filter, search: q }); setLoading(false); if (r?.success) { setD(r); setErr(''); } else setErr(r?.error); }, [filter, q]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 350); return () => clearTimeout(t); }, [search]);
  const c = d?.counts || {};
  const F = [['NEEDS_ACTION', 'Needs action'], ['PAYMENT_CHECK', 'Payments to check'], ['PAYOUTS', 'Guide payouts due'], ['ASSIGN', 'To assign'], ['WAITING_GUIDE', 'Waiting for guide'], ['WAITING_PAYMENT', 'Waiting for payment'], ['UPCOMING', 'Confirmed'], ['ACTIVE', 'On tour now'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled / rejected'], ['REFUNDS', 'Refunds'], ['ALL', 'All']];
  return (
    <>
      <div className="d-flex flex-wrap gap-2 mb-2">{F.map(([k, l]) => <button key={k} type="button" className="btn btn-sm rounded-pill" onClick={() => setFilter(k)} style={{ border: `1px solid ${filter === k ? ORANGE : '#d0d7e2'}`, background: filter === k ? ORANGE : '#fff', color: filter === k ? '#fff' : '#334155' }}>{l} <span className="badge rounded-pill bg-light text-dark ms-1">{c[k] ?? 0}</span></button>)}</div>
      <div className="d-flex gap-2 mb-3"><div className="input-group input-group-sm" style={{ maxWidth: 320 }}><span className="input-group-text bg-white"><Search size={13} /></span><input className="form-control" placeholder="Booking no., customer, phone, area" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill bg-white" onClick={load} disabled={loading} aria-label="Refresh"><RefreshCw size={13} className={loading ? 'spin' : ''} /></button></div>
      {err && <div className="alert alert-danger small">{err}</div>}
      <div className="bg-white rounded-4 border table-responsive">
        <table className="table table-hover small align-middle mb-0">
          <thead className="table-light"><tr><th>Booking</th><th>Tour</th><th>Customer</th><th>Guide</th><th>Amount</th><th>Status</th><th /></tr></thead>
          <tbody>
            {d && d.bookings.length === 0 && <tr><td colSpan={7} className="text-center text-muted py-4">No bookings here.</td></tr>}
            {(d?.bookings || []).map((b) => (
              <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(b.id)}>
                <td><strong>{b.booking_code}</strong>{b.alert_flags && Object.keys(b.alert_flags).length > 0 && <div className="text-danger">needs attention</div>}</td>
                <td>{fmtDT(b.tour_date)} {fmtTime(b.start_at)}<div className="text-muted">{b.location} · {hours(b.duration_minutes)} · {b.tourists} ppl</div></td>
                <td>{b.customer_name}<div className="text-muted">{b.customer_phone}</div></td>
                <td>{b.guide ? b.guide.full_name : <span className="text-warning-emphasis">Not assigned</span>}</td>
                <td>{inr(b.total_amount)}</td>
                <td><BookingBadge status={b.status} label={b.status_label} /><div className="mt-1"><PayBadge status={b.payment_status} label={b.payment_label} /></div>
                  {b.payout_status === 'DUE' && <div className="mt-1 text-warning-emphasis fw-semibold">Pay guide {inr(b.payout_amount)}</div>}</td>
                <td><button type="button" className="btn btn-sm rounded-pill text-white" style={{ background: ORANGE }} onClick={(e) => { e.stopPropagation(); setOpen(b.id); }}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <BookingAdminModal id={open} isSuper={isSuper} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  );
}

function PriceRequestsTab() {
  const [d, setD] = useState(null); const [m, setM] = useState(null); const [note, setNote] = useState({});
  const load = useCallback(async () => { const r = await api.guideAction('guide_admin_price_requests'); if (r?.success) setD(r); else setM({ ok: false, text: r?.error }); }, []);
  useEffect(() => { load(); }, [load]);
  const decide = async (gid, decision) => { const r = await api.guideAction('guide_admin_price_review', { guide_id: gid, decision, note: note[gid] || '' }); setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error }); load(); };
  return (
    <>
      <Msg m={m} />
      {d && <div className="small text-muted mb-2">Price changes are approved by {d.approver === 'SUPER_ADMIN' ? 'the Super Admin only' : 'Admin or Super Admin'}. Booked tours keep their agreed price.</div>}
      {d?.requests.length === 0 && <div className="bg-white rounded-4 border p-4 text-center text-muted small">No price change requests.</div>}
      {(d?.requests || []).map((r) => {
        const pp = r.proposed_prices || {};
        return (
          <div key={r.id} className="bg-white rounded-4 border p-3 mb-2 small">
            <div className="fw-bold" style={{ color: NAVY }}>{r.full_name} <span className="text-muted">{r.guide_code}</span> · requested {fmtDT(r.price_request_at)}</div>
            <table className="table table-sm mb-2 mt-1"><thead><tr><th /><th>Hour</th><th>Half day</th><th>Full day</th><th>Extra hour</th></tr></thead>
              <tbody><tr><td>Now</td><td>{inr(r.price_hourly)}</td><td>{inr(r.price_half_day)}</td><td>{inr(r.price_full_day)}</td><td>{inr(r.price_extra_hour)}</td></tr>
                <tr className="fw-bold"><td>New</td><td>{inr(pp.price_hourly)}</td><td>{inr(pp.price_half_day)}</td><td>{inr(pp.price_full_day)}</td><td>{inr(pp.price_extra_hour)}</td></tr></tbody></table>
            {pp.reason && <div className="mb-2">Reason: {pp.reason}</div>}
            <div className="d-flex gap-2"><input className="form-control form-control-sm" placeholder="Note (needed to reject)" value={note[r.id] || ''} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} />
              <button type="button" className="btn btn-sm btn-success rounded-pill" onClick={() => decide(r.id, 'approve')}>Approve</button>
              <button type="button" className="btn btn-sm btn-outline-danger rounded-pill" onClick={() => decide(r.id, 'reject')}>Reject</button></div>
          </div>
        );
      })}
    </>
  );
}

function LiveTab() {
  const [d, setD] = useState(null); const [focus, setFocus] = useState(null);
  const load = useCallback(async () => { const r = await api.guideAction('guide_admin_tracking'); if (r?.success) setD(r.sessions); }, []);
  useEffect(() => {
    let alive = true; let t = null;
    const tick = async () => { await load(); if (alive) t = setTimeout(tick, document.visibilityState === 'hidden' ? 20000 : 5000); };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [load]);
  const ageText = (s) => (s == null ? 'none yet' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`);
  return (
    <>
      <div className="d-flex flex-wrap gap-3 small text-muted mb-2 align-items-center">
        <span><span className="rounded-circle me-1" style={{ width: 10, height: 10, background: ORANGE, display: 'inline-block' }} />Live</span>
        <span><span className="rounded-circle me-1" style={{ width: 10, height: 10, background: '#F59E0B', display: 'inline-block' }} />Paused</span>
        <span><span className="rounded-circle me-1" style={{ width: 10, height: 10, background: '#94A3B8', display: 'inline-block' }} />Location old (no signal)</span>
        <span className="ms-auto">Updates every 5 seconds · click a row to zoom to that guide</span>
      </div>
      <GuideTrackingMap sessions={d || []} focus={focus} />
      <div className="bg-white rounded-4 border table-responsive mt-3">
        <table className="table table-sm table-hover small mb-0"><thead className="table-light"><tr><th>Booking</th><th>Guide</th><th>Customer</th><th>Status</th><th>Last location</th></tr></thead>
          <tbody>{d && d.length === 0 && <tr><td colSpan={5} className="text-center text-muted py-3">No guide is tracking right now.</td></tr>}
            {(d || []).map((s) => <tr key={s.booking_id} style={{ cursor: s.lat != null ? 'pointer' : 'default' }} onClick={() => s.lat != null && setFocus({ id: s.booking_id, n: Date.now() })} title={s.lat != null ? 'Show on the map' : ''}><td>{s.booking_code}</td><td>{s.guide}</td><td>{s.customer}</td><td>{s.booking_status.replace(/_/g, ' ').toLowerCase()}{s.tracking === 'PAUSED' ? ' (paused)' : ''}</td><td className={s.stale ? 'text-danger fw-semibold' : 'text-success'}>{ageText(s.age_seconds)}{s.stale ? ' - old' : ''}</td></tr>)}</tbody></table>
      </div>
    </>
  );
}

function ReportsTab() {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const [from, setFrom] = useState(new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10)); const [to, setTo] = useState(today);
  const [d, setD] = useState(null); const [err, setErr] = useState('');
  const load = useCallback(async () => { const r = await api.guideAction('guide_admin_reports', { from, to }); if (r?.success) { setD(r.report); setErr(''); } else setErr(r?.error); }, [from, to]);
  useEffect(() => { load(); }, [load]);
  const card = (k, v) => <div className="col-6 col-md-3" key={k}><div className="bg-white rounded-4 border p-3 h-100"><div className="small text-muted">{k}</div><div className="fw-bold fs-5" style={{ color: NAVY }}>{v}</div></div></div>;
  return (
    <>
      <div className="d-flex gap-2 mb-3 align-items-center small"><span>From</span><input type="date" className="form-control form-control-sm" style={{ maxWidth: 160 }} value={from} onChange={(e) => setFrom(e.target.value)} /><span>to</span><input type="date" className="form-control form-control-sm" style={{ maxWidth: 160 }} value={to} onChange={(e) => setTo(e.target.value)} /></div>
      {err && <div className="alert alert-danger small">{err}</div>}
      {d && <>
        <div className="row g-3 mb-3">
          {card('Registered guides', d.guides_total)}{card('Approved', d.guides.APPROVED || 0)}{card('Pending applications', (d.guides.PENDING_ADMIN_REVIEW || 0) + (d.guides.PENDING_SUPER_ADMIN || 0))}{card('Suspended', d.guides.SUSPENDED || 0)}
          {card('Bookings', d.bookings_total)}{card('Completed', d.bookings.COMPLETED || 0)}{card('Cancelled', (d.bookings.CANCELLED || 0) + (d.bookings.NO_SHOW || 0))}{card('On tour now', d.active_tours)}
          {card('Guide payouts due', `${inr(d.payouts_due)} (${d.payouts_due_count})`)}{card('Paid to guides', inr(d.payouts_paid))}{card('Customer payments', inr(d.customer_payments))}{card('WOW GOA commission', inr(d.wowgoa_commission))}{card('Guide earnings', inr(d.guide_earnings))}{card('Refunds', `${inr(d.refunds)} (${d.refunds_pending} pending)`)}
          {card('GST collected', inr(d.taxes))}{card('Average rating', d.avg_rating ? `${d.avg_rating} ★ (${d.reviews})` : '-')}{card('Live tracking now', d.active_tracking)}
        </div>
        <div className="row g-3 small">
          <div className="col-md-5"><div className="bg-white rounded-4 border p-3 h-100"><div className="fw-bold mb-2" style={{ color: NAVY }}>Popular areas</div>{d.popular_locations.map((l) => <div key={l.location} className="d-flex justify-content-between border-bottom py-1"><span>{l.location}</span><span>{l.n}</span></div>)}</div></div>
          <div className="col-md-7"><div className="bg-white rounded-4 border p-3 h-100"><div className="fw-bold mb-2" style={{ color: NAVY }}>Top guides (completed tours)</div>
            <table className="table table-sm mb-0"><thead><tr><th>Guide</th><th>Tours</th><th>Revenue</th><th>Rating</th></tr></thead><tbody>{d.top_guides.map((g) => <tr key={g.guide_code}><td>{g.full_name}</td><td>{g.tours}</td><td>{inr(g.revenue)}</td><td>{g.rating || '-'}</td></tr>)}</tbody></table></div></div>
        </div>
      </>}
    </>
  );
}

const SETTING_LABELS = {
  commission_percent: 'WOW GOA commission (%)', tour_buffer_minutes: 'Break between a guide\'s tours (minutes)', accept_deadline_minutes: 'Time for the guide to accept (minutes)',
  min_booking_hours: 'Minimum booking (hours)', max_tour_hours: 'Longest booking (hours)', min_lead_hours: 'Book at least (hours ahead)', max_advance_days: 'Book up to (days ahead)',
  cancel_full_refund_hours: 'Full refund if cancelled (hours before)', cancel_partial_refund_percent: 'Refund within that window (%)', cancel_after_start_refund_percent: 'Refund after the tour starts (%)',
  gst_percent: 'GST on the guide fee (%) - empty = not charged', payment_rule: 'Payment rule', advance_percent: 'Advance (% when rule is ADVANCE)',
  gps_retention_days: 'Keep GPS history (days)', gps_update_seconds: 'GPS update every (seconds)', gps_stale_seconds: 'Location is "old" after (seconds)', complete_grace_minutes: 'Alert if not completed (minutes after end)',
  price_change_approver: 'Price changes approved by', max_negative_bookings: 'Bookings allowed with a negative wallet', email_notifications: 'E-mail customers about their guide bookings',
  payment_model: 'Who the customer pays', contact_window_hours: 'Share phone numbers from (hours before the tour)',
};

function SettingsTab() {
  const [d, setD] = useState(null); const [f, setF] = useState({}); const [m, setM] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await api.guideAction('guide_settings_get'); if (r?.success) { setD(r); setF(r.settings); } else setM({ ok: false, text: r?.error }); }, []);
  useEffect(() => { load(); }, [load]);
  const save = async () => { setBusy(true); const r = await api.guideAction('guide_settings_update', { settings: f }); setBusy(false); setM({ ok: !!r?.success, text: r?.success ? r.message : r?.error }); load(); };
  if (!d) return <><Msg m={m} /><div className="text-center py-4"><Loader2 className="spin" /></div></>;
  const ed = d.can_edit;
  const input = (k) => {
    if (k === 'payment_rule') return <select className="form-select form-select-sm" disabled={!ed} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="FULL">Full amount before the tour</option><option value="ADVANCE">Advance now, rest at the tour</option></select>;
    if (k === 'payment_model') return <select className="form-select form-select-sm" disabled={!ed} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="WOWGOA">WOW GOA (recommended) - WOW GOA pays the guide after the tour</option><option value="GUIDE">The guide directly (old way)</option></select>;
    if (k === 'payment_rule' && f.payment_model !== 'GUIDE') return <select className="form-select form-select-sm" disabled value="FULL"><option value="FULL">Full amount before the tour (always, when customers pay WOW GOA)</option></select>;
    if (k === 'price_change_approver') return <select className="form-select form-select-sm" disabled={!ed} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="ADMIN">Admin or Super Admin</option><option value="SUPER_ADMIN">Super Admin only</option></select>;
    if (k === 'email_notifications') return <select className="form-select form-select-sm" disabled={!ed} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="1">On</option><option value="0">Off</option></select>;
    return <input className="form-control form-control-sm" disabled={!ed} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  };
  return (
    <>
      <Msg m={m} />
      {!ed && <div className="alert alert-light border small">Only the Super Admin can change these settings.</div>}
      <div className="bg-white rounded-4 border p-3">
        <div className="row g-3">{Object.keys(SETTING_LABELS).map((k) => <div className="col-md-6" key={k}><label className="form-label small fw-semibold mb-1">{SETTING_LABELS[k]}</label>{input(k)}</div>)}</div>
        {ed && <button type="button" className="btn btn-sm rounded-pill text-white fw-bold mt-3" style={{ background: ORANGE }} disabled={busy} onClick={save}>{busy && <Loader2 size={12} className="spin me-1" />}Save settings</button>}
        <div className="small text-muted mt-2">Changes apply to new bookings. Booked tours keep the price, commission and GST agreed when they were booked.</div>
      </div>
    </>
  );
}

function AuditTab() {
  const [d, setD] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { api.guideAction('guide_admin_audit').then((r) => (r?.success ? setD(r.entries) : setErr(r?.error))); }, []);
  if (err) return <div className="alert alert-danger small">{err}</div>;
  return (
    <div className="bg-white rounded-4 border table-responsive">
      <table className="table table-sm small mb-0"><thead className="table-light"><tr><th>When</th><th>Who</th><th>Action</th><th>What</th><th>Details</th></tr></thead>
        <tbody>{!d && <tr><td colSpan={5} className="text-center py-3"><Loader2 size={14} className="spin" /></td></tr>}
          {(d || []).map((e) => <tr key={e.id}><td className="text-nowrap">{fmtDT(e.created_at)}</td><td>{e.actor || e.actor_role}</td><td>{e.action.replace(/_/g, ' ').toLowerCase()}</td><td>{e.entity_type} {e.entity_id ? e.entity_id.slice(0, 18) : ''}</td><td className="text-break" style={{ maxWidth: 360 }}>{String(e.details || '').slice(0, 300)}</td></tr>)}</tbody></table>
    </div>
  );
}

export default function GuideManagementHub({ currentUser }) {
  const isSuper = ['superadmin', 'super_admin'].includes(String(currentUser?.role || '').toLowerCase());
  const [tab, setTab] = useState('applications');
  const tabs = [['applications', 'Applications', Users], ['bookings', 'Bookings', ClipboardList], ['prices', 'Price Requests', Tag], ['live', 'Live Map', MapIcon], ['reports', 'Reports', BarChart2], ['settings', 'Settings', Settings]];
  if (isSuper) tabs.push(['audit', 'Audit Log', FileText]);
  return (
    <div>
      <div className="px-3 px-md-4 pt-3 d-flex flex-wrap gap-2 border-bottom bg-white" role="tablist">
        {tabs.map(([k, l, Icon]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className="btn btn-sm border-0 rounded-0 pb-2 d-flex align-items-center gap-1"
            style={{ borderBottom: `3px solid ${tab === k ? ORANGE : 'transparent'}`, color: tab === k ? ORANGE : '#475569', fontWeight: tab === k ? 700 : 500 }} onClick={() => setTab(k)}><Icon size={14} />{l}</button>
        ))}
      </div>
      {tab === 'applications' ? <GuideApplicationsManager currentUser={currentUser} /> : (
        <div className="p-3 p-md-4">
          <h4 className="fw-bold mb-3" style={{ color: NAVY }}>{tabs.find((t) => t[0] === tab)?.[1]}</h4>
          {tab === 'bookings' && <BookingsTab isSuper={isSuper} />}
          {tab === 'prices' && <PriceRequestsTab />}
          {tab === 'live' && <LiveTab />}
          {tab === 'reports' && <ReportsTab />}
          {tab === 'settings' && <SettingsTab />}
          {tab === 'audit' && isSuper && <AuditTab />}
        </div>
      )}
    </div>
  );
}
