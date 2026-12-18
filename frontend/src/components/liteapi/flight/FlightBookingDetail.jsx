import React, { useState } from 'react';
import { AlertTriangle, Briefcase, Download, Loader2, Plane, RefreshCw, XCircle } from 'lucide-react';
import * as api from '../../../services/api';
import { money } from '../../hotelbeds/hotelbedsUi';
import { dayShift, dur, hhmm, legGroups } from '../flightUi';
import './flight.css';

const TYPE_LABEL = { ADT: 'Adult', CHD: 'Child', INF: 'Infant' };
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const niceDate = (iso) => {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso) : `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]} ${d.getFullYear()}`;
};
const mins = (a, b) => Math.round((new Date(String(b).slice(0, 19)) - new Date(String(a).slice(0, 19))) / 60000);

/** Status words a traveller understands. */
export function statusInfo(b) {
  const s = String(b.status || '').toLowerCase();
  const nu = String(b.nu_status || '').toUpperCase();
  if (s.includes('cancel')) return { label: 'Cancelled', cls: 'wg-chip-bad' };
  if (String(b.cancellation?.status || '').toLowerCase().includes('request')) return { label: 'Cancellation requested', cls: 'wg-chip-gold' };
  if (s === 'confirmed') return { label: nu === 'CONFIRMED' ? 'Confirmed · ticket issued' : 'Confirmed', cls: 'wg-chip-ok' };
  if (nu === 'PENDING_CONFIRMATION' || nu === 'CREATED') return { label: 'Paid · waiting for airline', cls: 'wg-chip-gold' };
  return { label: b.status || 'Pending', cls: 'wg-chip-gold' };
}

export function SegmentList({ segments }) {
  const { list, multi } = legGroups(segments || []);
  return (
    <div>
      {list.map((segs, gi) => (
        <div key={gi} className="mb-3">
          <div className="wgf-leg-label mb-2" style={{ margin: 0 }}>
            {multi ? `Flight ${gi + 1}` : (list.length > 1 ? (gi === 0 ? 'Onward' : 'Return') : 'Flight')} · {niceDate(segs[0].depart)}
          </div>
          {segs.map((s, i) => (
            <React.Fragment key={`${gi}-${i}`}>
              {i > 0 && <div className="wgf-layover">Change of plane at {s.from} · {dur(mins(segs[i - 1].arrive, s.depart))} layover</div>}
              <div className="wgf-seg">
                <div className="wgf-seg-air d-flex align-items-center gap-2">
                  {s.logo ? <img src={s.logo} alt="" width={22} height={22} style={{ objectFit: 'contain' }} onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Plane size={16} />}
                  {s.airline} · {s.flight_no}{s.operated_by ? <span className="text-muted fw-normal"> (operated by {s.operated_by})</span> : null}
                </div>
                <div className="wgf-seg-row">
                  <div><b style={{ fontSize: 17 }}>{hhmm(s.depart)}</b> {s.from}<div className="text-muted small">{s.from_name}</div></div>
                  <div className="text-muted small text-center">{dur(s.minutes)}</div>
                  <div className="text-end"><b style={{ fontSize: 17 }}>{hhmm(s.arrive)}</b><sup className="text-danger">{dayShift(s.depart, s.arrive)}</sup> {s.to}<div className="text-muted small">{s.to_name}</div></div>
                </div>
              </div>
            </React.Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Full details of one flight booking + actions: itinerary PDF, status refresh, cancel (with the airline's quote first).
 * Used on the confirmation page, in the customer portal and in the admin portal.
 */
export default function FlightBookingDetail({ booking: b, manageToken = '', staff = false, onUpdate }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState(null);
  const st = statusInfo(b);
  const test = b.environment && b.environment !== 'live';

  const download = async () => {
    setBusy('pdf'); setError('');
    try {
      const res = await api.liteapiFlightVoucherPdf(b.booking_id, manageToken);
      if (!res.success) { setError(res.error); return; }
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url; a.download = `WOWGOA_Flight_${b.booking_id}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally { setBusy(''); }
  };

  const refresh = async () => {
    setBusy('refresh'); setError(''); setNote('');
    try {
      const res = await api.liteapiFlightBooking(b.booking_id, manageToken, true);
      if (!res.success) { setError(res.error || 'Could not check the status.'); return; }
      if (onUpdate) onUpdate(res.booking);
      setNote('Status updated from the airline system.');
    } finally { setBusy(''); }
  };

  const askCancel = async () => {
    setBusy('quote'); setError(''); setNote('');
    try {
      const res = await api.liteapiFlightCancelQuote(b.booking_id, manageToken);
      if (!res.success) { setError(res.error || 'Could not get the cancellation charges.'); return; }
      setQuote(res.quote);
    } finally { setBusy(''); }
  };

  const doCancel = async () => {
    setBusy('cancel'); setError('');
    try {
      const res = await api.liteapiFlightCancel(b.booking_id, manageToken);
      if (!res.success) { setError(res.error || 'Cancellation failed.'); return; }
      setQuote(null);
      if (onUpdate && res.booking) onUpdate(res.booking);
      setNote(res.cancel && res.cancel.final ? 'Your booking is cancelled.' : 'Cancellation requested. The airline is processing it; we will update you.');
    } finally { setBusy(''); }
  };

  return (
    <div className="wfx">
      {test && <div className="wg-alert wg-alert-warn"><AlertTriangle size={16} /><span><b>TEST BOOKING — not valid for travel.</b> Nothing was booked with the airline.</span></div>}
      {error && <div className="wg-alert wg-alert-bad"><AlertTriangle size={16} /><span>{error}</span></div>}
      {note && <div className="wg-alert wg-alert-ok"><span>{note}</span></div>}

      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <span className={`wg-chip ${st.cls}`} style={{ fontSize: 12.5, padding: '5px 12px' }}>{st.label}</span>
          <span className="small text-muted">{b.route}</span>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <button type="button" className="wg-btn wg-btn-line wg-btn-sm" disabled={!!busy} onClick={download}>{busy === 'pdf' ? <Loader2 size={14} className="wgf-spin" /> : <Download size={14} />} Itinerary PDF</button>
          <button type="button" className="wg-btn wg-btn-line wg-btn-sm" disabled={!!busy} onClick={refresh}>{busy === 'refresh' ? <Loader2 size={14} className="wgf-spin" /> : <RefreshCw size={14} />} Check status</button>
          {b.can_cancel && !quote && <button type="button" className="wg-btn wg-btn-danger wg-btn-sm" disabled={!!busy} onClick={askCancel}>{busy === 'quote' ? <Loader2 size={14} className="wgf-spin" /> : <XCircle size={14} />} Cancel booking</button>}
        </div>
      </div>

      {quote && (
        <div className="wg-alert wg-alert-warn" style={{ display: 'block' }}>
          <b>Cancel this booking?</b>
          <div className="mt-1">
            {quote.dummy ? 'Test booking: cancelling is free and nothing is charged.' : (
              <>
                {quote.refundable ? 'The airline allows a refund for this booking.' : 'This fare is non-refundable: the airline may return only taxes, or nothing.'}
                {quote.refund != null && <> Estimated refund: <b>{money(quote.refund, quote.currency || 'INR')}</b>.</>}
                {quote.penalty != null && <> Airline charge: <b>{money(quote.penalty, quote.currency || 'INR')}</b>.</>}
                {quote.confidence && quote.confidence !== 'confirmed' && <> (This is an {quote.confidence} figure from the airline system; the final amount is confirmed after cancelling.)</>}
              </>
            )}
          </div>
          <div className="d-flex gap-2 mt-2">
            <button type="button" className="wg-btn wg-btn-danger wg-btn-sm" disabled={!!busy} onClick={doCancel}>{busy === 'cancel' ? <Loader2 size={14} className="wgf-spin" /> : 'Yes, cancel'}</button>
            <button type="button" className="wg-btn wg-btn-line wg-btn-sm" disabled={!!busy} onClick={() => setQuote(null)}>Keep booking</button>
          </div>
        </div>
      )}

      <div className="wfx-kv mb-3">
        <div><small>Booking ID</small><b>{b.booking_id}</b></div>
        <div><small>Airline PNR</small><b>{b.pnr || 'Shared once the airline confirms'}</b></div>
        {b.booking_ref && <div><small>Supplier reference</small><b>{b.booking_ref}</b></div>}
        <div><small>Total paid</small><b>{money(b.total_inr, 'INR')}</b></div>
        <div><small>Payment</small><b>{b.payment?.status || '—'}</b><div className="small text-muted">{b.payment?.method}</div></div>
        <div><small>Booked on</small><b>{niceDate(b.created_at)}</b></div>
      </div>

      <SegmentList segments={b.segments} />

      <div className="row g-3">
        <div className="col-md-6">
          <div className="wfx-pax h-100">
            <div className="wfx-pax-title">Travellers</div>
            {(b.passengers || []).map((p, i) => <div key={i} className="small d-flex justify-content-between"><span>{p.title} {p.first_name} {p.last_name}</span><span className="text-muted">{TYPE_LABEL[p.type] || p.type}</span></div>)}
            <div className="small text-muted mt-2">Contact: {b.contact?.name} · {b.contact?.phone} · {b.contact?.email}</div>
            {b.gst && <div className="small text-muted">GST: {b.gst.name} · {b.gst.gstin}</div>}
          </div>
        </div>
        <div className="col-md-6">
          <div className="wfx-pax h-100">
            <div className="wfx-pax-title"><Briefcase size={15} /> Fare & baggage</div>
            <div className="small">{b.fare_family || 'Standard'} · {b.checked_kg ? `${b.checked_kg} kg check-in` : 'no check-in bag'}{b.cabin_kg ? ` · ${b.cabin_kg} kg cabin` : ''}</div>
            <div className="small">{b.refundable ? 'Refundable (airline fee may apply)' : 'Non-refundable'} · {b.changeable ? 'date change allowed' : 'no date change'}</div>
            {(b.extras || []).length > 0 && <div className="small mt-1">Extras: {b.extras.map((x) => `${x.label} (${x.segment})`).join(', ')}</div>}
            {(b.terms || []).length > 0 && <div className="small text-muted mt-1">{b.terms.join(' · ')}</div>}
          </div>
        </div>
      </div>

      {(b.cancellation?.status || b.refund) && (
        <div className="wfx-pax mt-3">
          <div className="wfx-pax-title">Cancellation & refund</div>
          {b.cancellation?.status && <div className="small">Cancellation: <b>{b.cancellation.status}</b>{b.cancellation.requested_at ? ` · ${niceDate(b.cancellation.requested_at)}` : ''}
            {b.cancellation.fee != null && <> · airline charge {money(b.cancellation.fee, 'INR')}</>}</div>}
          {b.refund
            ? <div className="small">Refund: <b>{b.refund.status}</b>{b.refund.amount != null && <> · {money(b.refund.amount, 'INR')}</>}{b.refund.reference ? ` · ref ${b.refund.reference}` : ''}</div>
            : b.cancellation?.status && <div className="small text-muted">Refund: WOW GOA will refund what the airline returns, to your original payment method.</div>}
        </div>
      )}
      {staff && b.supplier_reference && <div className="small text-muted mt-2">Nuitee booking id: {b.supplier_reference}{b.payment?.reference ? ` · payment ref ${b.payment.reference}` : ''}</div>}
    </div>
  );
}
