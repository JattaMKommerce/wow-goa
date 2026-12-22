import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Plane, RefreshCw, Search } from 'lucide-react';
import * as api from '../../services/api';
import { moneyInr as money } from '../hotelbeds/hotelbedsUi';
import FlightBookingDetail, { niceDate, statusInfo } from '../liteapi/flight/FlightBookingDetail';
import '../liteapi/flight/flight.css';

const ORDER_STATUS = {
  paid: ['Paid · booking in progress', 'wg-chip-gold'],
  booking_failed: ['Airline booking failed', 'wg-chip-bad'],
  refund_initiated: ['Refund started', 'wg-chip-gold'],
  refund_failed: ['Refund FAILED — refund by hand', 'wg-chip-bad'],
  refunded: ['Refunded', 'wg-chip-ok'],
};

/**
 * Admin / Super Admin: live (Nuitee) flight bookings — search by booking ID / PNR / name / phone,
 * status + payment + cancellation, revenue and service fee (admins only), payment problems, provider errors, refunds.
 */
export default function AdminFlightBookings() {
  const [tab, setTab] = useState('bookings');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [data, setData] = useState(null);
  const [errors, setErrors] = useState(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState('');
  const [refund, setRefund] = useState({ id: '', amount: '', busy: false });

  const load = useCallback(async (query = q, st = status) => {
    setLoading(true); setMsg('');
    const res = await api.adminFlightBookings(query, st);
    setLoading(false);
    if (!res.success) { setMsg(res.error || 'Could not load flight bookings.'); return; }
    setData(res);
  }, [q, status]);

  useEffect(() => { load('', ''); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab !== 'errors' || errors) return;
    api.adminFlightErrors().then((res) => setErrors(res.success ? res.errors : []));
  }, [tab, errors]);

  const update = (nb) => setData((d) => ({ ...d, bookings: d.bookings.map((b) => (b.booking_id === nb.booking_id ? { ...b, ...nb } : b)) }));
  const sendRefund = async (b) => {
    const amt = Number(refund.amount);
    if (!(amt > 0)) { setMsg('Enter the refund amount.'); return; }
    if (!window.confirm(`Send a refund of ₹${amt} to the customer's original payment for ${b.booking_id}?`)) return;
    setRefund((r) => ({ ...r, busy: true }));
    const res = await api.adminFlightRefund(b.booking_id, amt);
    setRefund({ id: '', amount: '', busy: false });
    setMsg(res.success ? `Refund started (${res.refund_id}).` : (res.error || 'Refund failed.'));
    if (res.success) load();
  };

  const s = data && data.summary;
  return (
    <div className="wfx" style={{ background: '#F8F5EF', borderRadius: 16, padding: 18 }}>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h2 style={{ fontSize: 24, fontWeight: 800, margin: 0 }}><Plane size={20} style={{ verticalAlign: -2 }} /> Flight bookings</h2>
          <div className="small text-muted">Live flights booked on the website (Nuitee). Payment: {data ? ({ razorpay: 'Razorpay', local_test: 'local test payments (this computer only)', none: 'NOT SET UP — add Razorpay in Payment Gateways' })[data.payment_provider] : '…'}</div>
        </div>
        <div className="wfx-tabs mb-0">
          {[['bookings', 'Bookings'], ['issues', `Payment issues${data ? ` (${data.payment_issues.length})` : ''}`], ['errors', 'Provider errors']].map(([k, l]) => (
            <button key={k} type="button" className={`wfx-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </div>
      {msg && <div className="wg-alert wg-alert-info">{msg}</div>}

      {s && (
        <div className="wfx-kv mb-3">
          <div><small>Bookings</small><b>{s.count}</b></div>
          <div><small>Confirmed</small><b>{s.confirmed}</b></div>
          <div><small>Waiting for airline</small><b>{s.pending}</b></div>
          <div><small>Cancelled</small><b>{s.cancelled}</b></div>
          <div><small>Cancel requests</small><b>{s.cancel_requests}</b></div>
          {data.can_see_money && <div><small>Revenue (live)</small><b>{money(s.revenue_inr, 'INR')}</b></div>}
          {data.can_see_money && <div><small>Supplier cost</small><b>{money(s.supplier_cost_inr, 'INR')}</b></div>}
          {data.can_see_money && <div><small>Service fee earned</small><b>{money(s.markup_inr, 'INR')}</b></div>}
        </div>
      )}

      {tab === 'bookings' && (
        <>
          <form className="d-flex gap-2 flex-wrap mb-3" onSubmit={(e) => { e.preventDefault(); load(q, status); }}>
            <div className="position-relative flex-grow-1" style={{ minWidth: 240 }}>
              <Search size={15} className="position-absolute text-muted" style={{ left: 12, top: 12 }} />
              <input className="form-control ps-5" placeholder="Booking ID, PNR, name, phone, email or payment ref" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <select className="form-select" style={{ width: 170 }} value={status} onChange={(e) => { setStatus(e.target.value); load(q, e.target.value); }}>
              <option value="">All statuses</option><option value="Confirmed">Confirmed</option><option value="Pending">Waiting for airline</option><option value="Cancelled">Cancelled</option>
            </select>
            <button type="submit" className="wg-btn wg-btn-navy" disabled={loading}>{loading ? <Loader2 size={15} className="wgf-spin" /> : <Search size={15} />} Search</button>
            <button type="button" className="wg-btn wg-btn-line" disabled={loading} onClick={() => { setQ(''); setStatus(''); load('', ''); }}><RefreshCw size={15} /></button>
          </form>
          <div className="wfx-card p-0" style={{ overflowX: 'auto', animation: 'none' }}>
            <table className="wfx-table">
              <thead><tr><th>Booking</th><th>Travel</th><th>Customer</th><th>PNR</th><th>Status</th><th>Payment</th><th className="text-end">Total</th></tr></thead>
              <tbody>
                {data && data.bookings.length === 0 && <tr><td colSpan={7} className="text-center text-muted py-4">No flight bookings found.</td></tr>}
                {data && data.bookings.map((b) => {
                  const st = statusInfo(b);
                  const isOpen = open === b.booking_id;
                  return (
                    <React.Fragment key={b.booking_id}>
                      <tr className="click" onClick={() => setOpen(isOpen ? '' : b.booking_id)}>
                        <td><b>{b.booking_id}</b>{b.channel === 'nuitee_flight_test' && <div><span className="wg-chip wg-chip-navy">test</span></div>}<div className="text-muted small">{niceDate(b.created_at)}</div></td>
                        <td>{b.route}<div className="text-muted small">{niceDate(b.depart)}</div></td>
                        <td>{b.contact?.name}<div className="text-muted small">{b.contact?.phone}</div></td>
                        <td>{b.pnr || '—'}</td>
                        <td><span className={`wg-chip ${st.cls}`}>{st.label}</span></td>
                        <td>{b.payment?.status}<div className="text-muted small">{b.payment?.method}</div></td>
                        <td className="text-end"><b>{money(b.total_inr, 'INR')}</b>{data.can_see_money && b.markup_inr != null && <div className="text-muted small">fee {money(b.markup_inr, 'INR')}</div>}</td>
                      </tr>
                      {isOpen && (
                        <tr><td colSpan={7} style={{ background: '#FDFCF9' }}>
                          <FlightBookingDetail booking={b} staff onUpdate={update} />
                          {data.can_see_money && b.payment_order && b.payment_order.provider && (
                            <div className="wfx-pax mt-3">
                              <div className="wfx-pax-title">Refund to customer</div>
                              <div className="small text-muted mb-2">Send money back to the customer's original payment (Razorpay). Check the airline refund first. Already refunded: {money(Number(b.payment_order.refund_amount || 0), 'INR')}.</div>
                              <div className="d-flex gap-2 flex-wrap">
                                <input className="form-control" style={{ width: 160 }} type="number" min="1" step="1" placeholder="Amount ₹" value={refund.id === b.booking_id ? refund.amount : ''} onChange={(e) => setRefund({ id: b.booking_id, amount: e.target.value, busy: false })} />
                                <button type="button" className="wg-btn wg-btn-danger wg-btn-sm" disabled={refund.busy} onClick={() => sendRefund(b)}>{refund.busy ? <Loader2 size={14} className="wgf-spin" /> : 'Send refund'}</button>
                              </div>
                            </div>
                          )}
                        </td></tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            {!data && <div className="p-4 text-muted small"><Loader2 size={15} className="wgf-spin" /> Loading…</div>}
          </div>
        </>
      )}

      {tab === 'issues' && data && (
        <div className="wfx-card p-0" style={{ overflowX: 'auto', animation: 'none' }}>
          <div className="p-3 small text-muted">Payments that did not end in a normal booking. "Refund FAILED" must be refunded by hand from the Razorpay dashboard.</div>
          <table className="wfx-table">
            <thead><tr><th>When</th><th>Order</th><th>Booking ID</th><th>Status</th><th>Amount</th><th>Payment / refund</th><th>Reason</th></tr></thead>
            <tbody>
              {data.payment_issues.length === 0 && <tr><td colSpan={7} className="text-center text-muted py-4">No payment issues.</td></tr>}
              {data.payment_issues.map((o) => {
                const [l, c] = ORDER_STATUS[o.status] || [o.status, 'wg-chip-navy'];
                return (
                  <tr key={o.id}>
                    <td className="small">{o.updated_at}</td><td className="small">{o.id}<div className="text-muted">{o.provider}</div></td><td>{o.booking_id}</td>
                    <td><span className={`wg-chip ${c}`}>{l}</span></td><td>{money(Number(o.amount), 'INR')}</td>
                    <td className="small">{o.payment_id || '—'}{o.refund_id ? <div>refund {o.refund_id} · {money(Number(o.refund_amount || 0), 'INR')}</div> : null}</td>
                    <td className="small text-muted" style={{ maxWidth: 280 }}>{o.last_error || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'errors' && (
        <div className="wfx-card p-0" style={{ overflowX: 'auto', animation: 'none' }}>
          <div className="p-3 small text-muted"><AlertTriangle size={14} /> Failures from Nuitee, Razorpay or the booking save, newest first (last 150).</div>
          <table className="wfx-table">
            <thead><tr><th>When</th><th>Provider</th><th>Step</th><th>Code</th><th>Message</th></tr></thead>
            <tbody>
              {!errors && <tr><td colSpan={5} className="text-muted py-3"><Loader2 size={15} className="wgf-spin" /> Loading…</td></tr>}
              {errors && errors.length === 0 && <tr><td colSpan={5} className="text-center text-muted py-4">No errors recorded.</td></tr>}
              {errors && errors.map((e) => (
                <tr key={e.id}><td className="small">{e.created_at}</td><td>{e.provider}</td><td className="small">{e.action}</td><td>{e.http_code}</td><td className="small">{e.message}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
