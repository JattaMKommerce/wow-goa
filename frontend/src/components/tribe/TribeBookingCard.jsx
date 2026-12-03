import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Download, FileText, Loader2, Wallet } from 'lucide-react';
import * as api from '../../services/api';
import { CustomerCodeLogin, NAVY } from '../guides/GuideShared';
import { fmtDay } from '../common/voucherModel';
import VoucherDocument from '../common/VoucherDocument';
import VoucherModalShell from '../common/VoucherModalShell';

/**
 * WOWGOA Tribe - "Stranger Trips" booking card, voucher and the customer's trip list.
 * Rendered in Customer Portal ("My Stranger Trips" tab, also reachable at /account/my-trips) and after booking.
 * Uses the exact same VoucherModalShell + VoucherDocument + PDF voucher design as every other WOW GOA service.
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

/** Full-screen WOW GOA corporate voucher modal (identical chrome & buttons as other services). */
export function TribeVoucherModal({ booking, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [pdfBusy, setPdfBusy] = useState('');

  useEffect(() => {
    let alive = true;
    api.tribeVoucherData(booking.id).then((r) => {
      if (!alive) return;
      if (r.success) setData(r.voucher);
      else setErr(r.error || 'Could not load the voucher.');
    });
    return () => { alive = false; };
  }, [booking.id]);

  const rawStatus = String(booking.status || 'PENDING').toUpperCase();
  const statusText = String(booking.status_label || rawStatus).toUpperCase();
  const statusTone =
    rawStatus === 'CONFIRMED'
      ? 'success'
      : (rawStatus === 'CANCELLED' || rawStatus === 'EXPIRED' || rawStatus === 'PAYMENT_REJECTED' ? 'danger' : 'warning');

  const bookedOn = data?.booked_on || (booking.created_at
    ? new Date(String(booking.created_at).replace(' ', 'T') + 'Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '');

  const handleDownloadPdf = async (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (pdfBusy) return;
    setPdfBusy('download');
    await getVoucherPdf(booking, 'download');
    setPdfBusy('');
  };

  const handlePrintPdf = async (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (pdfBusy) return;
    setPdfBusy('print');
    await getVoucherPdf(booking, 'open');
    setPdfBusy('');
  };

  const handleShareWhatsApp = (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const digits = String(booking.phone || booking.customer_phone || '').replace(/\D/g, '');
    const waPhone = digits ? (digits.length === 10 ? `91${digits}` : digits) : '';
    const dep = booking.departure || {};
    const title = data?.title || dep.title || 'Stranger Trip';
    const schedule = dep.start_date ? `${fmtDay(dep.start_date)}${dep.end_date ? ` to ${fmtDay(dep.end_date)}` : ''}` : '';
    const portalLink = data?.portal_url || (typeof window !== 'undefined' ? `${window.location.origin}/customer?tab=stranger-trips` : 'https://wowgoa.in/customer?tab=stranger-trips');

    const summaryText =
      `🎟️ *WOW GOA — OFFICIAL RESERVATION VOUCHER*\n\n` +
      `*Booking ID:* #${booking.code}\n` +
      `*Guest Name:* ${booking.lead_name || 'Guest'}\n` +
      `*Service:* Stranger Trips — ${title}\n` +
      (schedule ? `*Schedule:* ${schedule}\n` : '') +
      `*Total Amount:* ₹${Number(booking.grand_total || data?.total || 0).toLocaleString('en-IN')}\n` +
      `*Status:* ${statusText}\n\n` +
      `View your official A4 Voucher PDF & Track Booking:\n` +
      `${portalLink}\n\n` +
      `*WOW GOA Rentals & Stays* • 24x7 Support: +91 9916933476`;

    window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(summaryText)}`, '_blank');
  };

  return (
    <VoucherModalShell
      bookingId={booking.code || booking.id}
      serviceLabel="Stranger Trips"
      createdDate={bookedOn}
      statusText={statusText}
      statusTone={statusTone}
      pdfBusy={pdfBusy}
      disableActions={!data}
      ariaLabel={`Voucher ${booking.code}`}
      testId="tribe-voucher-modal"
      scrollLockId={`tribe-voucher-${booking.code || booking.id}`}
      onShareWhatsApp={handleShareWhatsApp}
      onDownloadPdf={handleDownloadPdf}
      onPrintPdf={handlePrintPdf}
      onClose={onClose}
    >
      {err && <div className="bg-white rounded-3 p-3 text-danger small">{err}</div>}
      {!data && !err && (
        <div className="bg-white rounded-3 p-5 text-center text-muted d-flex align-items-center justify-content-center gap-2">
          <Loader2 size={18} className="spin" /> Loading voucher…
        </div>
      )}
      {data && <VoucherDocument model={toVoucherModel(data)} portalUrl={data.portal_url} />}
    </VoucherModalShell>
  );
}

function VoucherButtons({ booking }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="d-flex flex-wrap gap-2 mt-3 pt-3" style={{ borderTop: '1px solid #EEF2F7' }}>
      <button type="button" className="btn btn-sm btn-dark rounded-pill px-3 d-inline-flex align-items-center gap-1 fw-bold" onClick={() => setOpen(true)}>
        <FileText size={14} /> {booking.status === 'CONFIRMED' ? 'View & Print Voucher' : 'View booking'}
      </button>
      <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill px-3 d-inline-flex align-items-center gap-1" disabled={busy} onClick={async () => { setBusy(true); await getVoucherPdf(booking, 'download'); setBusy(false); }}>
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
            {dep.captain?.name && (
              <div className="small mt-1" style={{ color: '#5B21B6' }}>
                Trip Captain: <strong>{dep.captain.name}</strong>{dep.captain.handle ? ` (@${dep.captain.handle})` : ''}
                {dep.captain.phone ? ` · ${dep.captain.phone}` : ''}
              </div>
            )}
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
                  ? `Shared ${r.room_type_name} with one ${booking.share_pref === 'ANY_GENDER' ? 'other traveller (any gender)' : 'same-gender traveller'} — arranged by WOW GOA`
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
