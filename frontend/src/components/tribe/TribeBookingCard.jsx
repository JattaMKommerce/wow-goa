import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Download, FileText, Loader2, Wallet, X } from 'lucide-react';
import * as api from '../../services/api';
import { CustomerCodeLogin, NAVY } from '../guides/GuideShared';
import { fmtDay } from '../common/voucherModel';
import VoucherDocument from '../common/VoucherDocument';

/**
 * WOWGOA Tribe - "Stranger Trips" booking card, voucher and the customer's trip list.
 * Used on /account/my-trips, after booking (trip page) and in the Customer Portal ("My Stranger Trips" tab).
 * The voucher is the same design as every other WOW GOA service (VoucherDocument on screen, VoucherPdf as PDF).
 */

const inr = (v) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const istStamp = (utc) => {
  if (!utc) return '';
  const d = new Date(String(utc).replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? utc : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const STATUS_TONE = {
  HELD: { bg: '#FEF3C7', fg: '#B45309' },
  PAYMENT_SUBMITTED: { bg: '#DBEAFE', fg: '#1D4ED8' },
  PAYMENT_REJECTED: { bg: '#FEE2E2', fg: '#B91C1C' },
  CONFIRMED: { bg: '#DCFCE7', fg: '#15803D' },
  EXPIRED: { bg: '#F1F5F9', fg: '#475569' },
  CANCELLED: { bg: '#F1F5F9', fg: '#475569' },
};

function Alert({ kind = 'info', children }) {
  const t = { info: ['#EEF2FF', '#3730A3'], warn: ['#FFFBEB', '#92400E'], error: ['#FEF2F2', '#991B1B'], ok: ['#ECFDF3', '#166534'] }[kind];
  return <div className="rounded-3 small mb-3" style={{ background: t[0], color: t[1], padding: '10px 14px' }}>{children}</div>;
}

/** Server voucher data (snake_case, same as the PDF) -> the on-screen VoucherDocument model. */
const toVoucherModel = (d) => ({
  bookingId: d.booking_id, bookedOn: d.booked_on, status: d.status, statusNote: d.status_note || '',
  refLabel: d.ref_label || '', refValue: d.ref_value || '', infoTitle: d.info_title || '', infoLines: d.info_lines || [],
  title: d.title, stars: d.stars || 0, subtitle: d.subtitle || '', address: d.address || '', contactPhone: d.contact_phone || '', contactEmail: d.contact_email || '',
  image: d.image_url || '', rows: d.rows || [], notes: d.notes || [], priceRows: d.price_rows || [], total: d.total, paidRows: d.paid_rows || [],
  due: d.due || null, cancellation: d.cancellation || [], policiesTitle: d.policies_title || '', policies: d.policies || [], helpline: d.helpline, paid: d.paid || null,
});

async function getVoucherPdf(booking, mode) {
  // open the tab inside the click so pop-up blockers allow it
  const tab = mode === 'open' ? window.open('', '_blank') : null;
  const r = await api.tribeVoucherPdf(booking.id);
  if (!r.success) { if (tab) tab.close(); window.alert(`Could not get the voucher PDF: ${r.error}`); return; }
  const url = URL.createObjectURL(r.blob);
  if (tab) tab.location.href = url;
  else {
    const a = document.createElement('a');
    a.href = url;
    a.download = `WOWGOA_StrangerTrips_${String(booking.code).replace(/[^A-Za-z0-9-]/g, '')}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Full-screen voucher (same design as other services) with Download PDF. */
export function TribeVoucherModal({ booking, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.tribeVoucherData(booking.id).then((r) => { if (!alive) return; if (r.success) setData(r.voucher); else setErr(r.error || 'Could not load the voucher.'); });
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => { alive = false; window.removeEventListener('keydown', esc); };
  }, [booking.id, onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={`Voucher ${booking.code}`} data-testid="tribe-voucher-modal"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.6)', zIndex: 2000, overflowY: 'auto', padding: '24px 12px' }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ maxWidth: 800, margin: '0 auto' }}>
        <div className="d-flex justify-content-end flex-wrap gap-2 mb-2">
          <button type="button" className="btn btn-light btn-sm rounded-pill d-inline-flex align-items-center gap-1" disabled={busy || !data} onClick={async () => { setBusy(true); await getVoucherPdf(booking, 'download'); setBusy(false); }}>
            {busy ? <Loader2 size={14} /> : <Download size={14} />} Download PDF
          </button>
          <button type="button" className="btn btn-light btn-sm rounded-pill d-inline-flex align-items-center gap-1" onClick={onClose} aria-label="Close voucher"><X size={14} /> Close</button>
        </div>
        {err && <div className="bg-white rounded-3 p-3 text-danger small">{err}</div>}
        {!data && !err && <div className="bg-white rounded-3 p-5 text-center text-muted"><Loader2 size={18} className="me-2" />Loading voucher…</div>}
        {data && <VoucherDocument model={toVoucherModel(data)} portalUrl={data.portal_url} />}
      </div>
    </div>
  );
}

function VoucherButtons({ booking }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="d-flex flex-wrap gap-2 mt-3 pt-3" style={{ borderTop: '1px solid #EEF2F7' }}>
      <button type="button" className="btn btn-sm btn-outline-dark rounded-pill d-inline-flex align-items-center gap-1" onClick={() => setOpen(true)}>
        <FileText size={14} /> {booking.status === 'CONFIRMED' ? 'View voucher' : 'View booking'}
      </button>
      <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill d-inline-flex align-items-center gap-1" disabled={busy} onClick={async () => { setBusy(true); await getVoucherPdf(booking, 'download'); setBusy(false); }}>
        <Download size={14} /> {busy ? 'Preparing…' : 'Download PDF'}
      </button>
      {open && <TribeVoucherModal booking={booking} onClose={close} />}
    </div>
  );
}

function PaymentMethods() {
  const [methods, setMethods] = useState(null);
  useEffect(() => { api.tribePaymentDetails().then((r) => setMethods(r.success ? r.methods || [] : [])); }, []);
  if (!methods) return null;
  if (!methods.length) return <div className="small text-muted">Payment details are not available right now. Please contact our helpline.</div>;
  const LABELS = { upi_id: 'UPI ID', payee_name: 'Payee', account_name: 'Account name', bank_name: 'Bank', account_number: 'Account number', ifsc: 'IFSC', branch: 'Branch' };
  return (
    <div className="row g-2">
      {methods.map((m) => (
        <div className="col-md-6" key={m.type}>
          <div className="rounded-3 h-100" style={{ border: '1px solid #E2E8F0', padding: '10px 12px' }}>
            <div className="fw-semibold small mb-1">{m.name}</div>
            {Object.entries(m.fields).filter(([k]) => k !== 'qr_url').map(([k, v]) => (
              <div key={k} className="small"><span className="text-muted">{LABELS[k] || k}: </span><strong style={{ userSelect: 'all' }}>{v}</strong></div>
            ))}
            {m.fields.qr_url && <img src={m.fields.qr_url} alt="UPI QR code" style={{ width: 120, marginTop: 6 }} />}
          </div>
        </div>
      ))}
    </div>
  );
}

export function BookingCard({ booking, onChange, departure }) {
  const [utr, setUtr] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const tone = STATUS_TONE[booking.status] || STATUS_TONE.EXPIRED;
  const dep = booking.departure || departure || {};
  const seat = booking.booking_kind === 'STRANGER';
  const roomCharge = booking.price?.room_charge; // trip + room (private = full, shared = half)
  const pkg = booking.price?.package; // Module A seat bookings (package price)

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(''); setMsg('');
    const r = await api.tribeSubmitPayment(booking.id, utr);
    setBusy(false);
    if (r.success) { onChange(r.booking); setUtr(''); setMsg(r.message || 'Payment reference received.'); } else setErr(r.error || 'Could not submit.');
  };
  const cancel = async () => {
    if (!window.confirm(`Cancel booking ${booking.code}? Your held ${seat ? 'seat' : 'rooms'} will be released.`)) return;
    setBusy(true); setErr('');
    const r = await api.tribeCancelMyBooking(booking.id);
    setBusy(false);
    if (r.success) onChange(r.booking); else setErr(r.error || 'Could not cancel.');
  };

  return (
    <div className="card border-0 shadow-sm rounded-4 mb-3" data-testid={`booking-${booking.code}`}>
      <div className="card-body">
        <div className="d-flex justify-content-between align-items-start flex-wrap" style={{ gap: 8 }}>
          <div>
            <div className="fw-bold fs-5" style={{ color: NAVY }}>{dep.slug ? <a className="text-reset text-decoration-none" href={`/stranger-trips/${dep.slug}`}>{dep.title}</a> : (dep.title || 'Stranger Trip')}</div>
            <div className="text-muted small">{booking.code} · {dep.start_date ? `${fmtDay(dep.start_date)} to ${fmtDay(dep.end_date)}` : ''}</div>
          </div>
          <span className="badge rounded-pill" style={{ background: tone.bg, color: tone.fg, fontSize: 12, padding: '6px 12px' }}>{booking.status_label}</span>
        </div>
        <div className="row g-3 mt-1 small">
          <div className="col-sm-6">
            <div className="text-muted">Traveller{seat ? '' : 's'}</div>
            <div>{seat
              ? `1 traveller · ${booking.room_option === 'PRIVATE' ? 'private room' : 'shared room'} · ${booking.lead_name}`
              : <>{booking.adults} adult{booking.adults === 1 ? '' : 's'}{booking.infants ? `, ${booking.infants} infant${booking.infants === 1 ? '' : 's'}` : ''} · lead: {booking.lead_name}</>}</div>
            <div className="text-muted mt-2">Room</div>
            {booking.rooms.map((r, i) => (
              <div key={r.id}>
                {r.unit === 'BED'
                  ? `Shared ${r.room_type_name} with one other traveller (any gender) — arranged by WOW GOA`
                  : <>Room {i + 1}: {r.room_type_name} — {r.adults} adult{r.adults === 1 ? '' : 's'}{r.infants ? `, ${r.infants} infant` : ''}{r.room_no ? ` · Room no. ${r.room_no}` : ''}</>}
              </div>
            ))}
          </div>
          <div className="col-sm-6">
            {roomCharge ? (
              <>
                <div className="d-flex justify-content-between"><span className="text-muted">Trip</span><span>{inr(booking.trip_total)}</span></div>
                <div className="d-flex justify-content-between"><span className="text-muted">{booking.room_option === 'SHARED' ? 'Shared room (half)' : 'Private room'}</span><span>{inr(booking.room_total)}</span></div>
              </>
            ) : pkg ? (
              <>
                <div className="d-flex justify-content-between"><span className="text-muted">Package</span><span>{inr(booking.trip_total)}</span></div>
                {booking.room_total > 0 && <div className="d-flex justify-content-between"><span className="text-muted">Private room upgrade</span><span>{inr(booking.room_total)}</span></div>}
              </>
            ) : (
              <>
                <div className="d-flex justify-content-between"><span className="text-muted">Trip</span><span>{inr(booking.trip_total)}</span></div>
                <div className="d-flex justify-content-between"><span className="text-muted">Rooms (incl. GST)</span><span>{inr(booking.room_total)}</span></div>
              </>
            )}
            <div className="d-flex justify-content-between fw-bold mt-1 pt-1" style={{ borderTop: '1px solid #E2E8F0' }}><span>Total (incl. taxes)</span><span>{inr(booking.grand_total)}</span></div>
            {booking.payment_utr && <div className="text-muted mt-1">UTR: {booking.payment_utr}</div>}
          </div>
        </div>
        {booking.status_reason && booking.status !== 'CONFIRMED' && <Alert kind={booking.status === 'PAYMENT_REJECTED' ? 'error' : 'info'}>{booking.status_reason}</Alert>}
        {booking.can_submit_payment && (
          <div className="mt-3">
            <div className="small mb-2 d-flex align-items-center" style={{ gap: 6 }}><Clock size={14} /> Pay <strong>{inr(booking.grand_total)}</strong> before <strong>{istStamp(booking.hold_expires_at)} IST</strong>, then enter your UTR.</div>
            <PaymentMethods />
            <form className="d-flex flex-wrap mt-3" style={{ gap: 8 }} onSubmit={submit}>
              <label className="visually-hidden" htmlFor={`utr-${booking.id}`}>UTR or transaction reference</label>
              <input id={`utr-${booking.id}`} className="form-control form-control-sm" style={{ maxWidth: 260 }} placeholder="UTR / transaction reference" value={utr} onChange={(e) => setUtr(e.target.value)} maxLength={60} required />
              <button type="submit" className="btn btn-sm btn-dark rounded-pill px-3 d-inline-flex align-items-center" style={{ gap: 6 }} disabled={busy || utr.trim().length < 6}><Wallet size={14} /> Submit payment</button>
              {booking.can_cancel && <button type="button" className="btn btn-sm btn-link text-danger" onClick={cancel} disabled={busy}>Cancel booking</button>}
            </form>
          </div>
        )}
        <VoucherButtons booking={booking} />
        {msg && <div className="mt-2"><Alert kind="ok">{msg}</Alert></div>}
        {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
      </div>
    </div>
  );
}


/** The signed-in customer's Stranger Trips bookings (Customer Portal tab and /account/my-trips). */
export function CustomerTribeTrips({ compact = false }) {
  const [signedIn, setSignedIn] = useState(() => !!api.getCustomerToken());
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await api.tribeMyBookings();
    if (r.success) { setRows(r.bookings || []); setError(''); }
    else if (r.httpStatus === 401 || r.httpStatus === 403) setSignedIn(false);
    else setError(r.error || 'Could not load your trips.');
  }, []);
  useEffect(() => { if (signedIn) load(); }, [signedIn, load]);
  if (!signedIn) return <div style={{ maxWidth: 520 }}><CustomerCodeLogin title="Sign in to see your Stranger Trips" onLoggedIn={() => setSignedIn(true)} /></div>;
  return (
    <div data-testid="customer-tribe-trips">
      {!compact && (
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
          <div>
            <h5 className="fw-bold mb-0" style={{ color: NAVY }}>My Stranger Trips</h5>
            <div className="text-muted small">Group trips you booked. Pay, check the status and get your voucher here.</div>
          </div>
          <a className="btn btn-sm btn-outline-dark rounded-pill" href="/stranger-trips">Find a trip</a>
        </div>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {!rows && !error && <div className="text-muted py-5 text-center"><Loader2 size={18} className="me-2" />Loading…</div>}
      {rows && rows.length === 0 && <Alert>You have no Stranger Trips bookings yet. <a href="/stranger-trips">See upcoming trips</a>.</Alert>}
      {(rows || []).map((b) => (
        <BookingCard key={b.id} booking={b} onChange={(nb) => setRows((all) => all.map((x) => (x.id === nb.id ? { ...nb, departure: x.departure } : x)))} />
      ))}
    </div>
  );
}
