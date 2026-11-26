import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BedDouble, CheckCircle2, Loader2, MapPin, Star, X, XCircle } from 'lucide-react';
import * as api from '../../services/api';
import { useScrollLock } from '../../utils/scrollLock';
import StaticQRPaymentCard from '../common/StaticQRPaymentCard';
import { CancellationList, money, nightsBetween, shortDate, starsFrom } from './hotelbedsUi';

/**
 * Booking popup for a Hotelbeds hotel shown on the Hotels page.
 * rooms & rates -> rate re-check -> lead guest + UPI QR/UTR -> booked (-> optional cancel).
 * Hotelbeds TEST environment: no real reservation.
 */
export default function HotelbedsBookingModal({ hotel, query, onClose }) {
  useScrollLock(true, 'hotelbeds-booking');
  const [step, setStep] = useState('rooms'); // rooms | rate | done
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [rate, setRate] = useState(null);
  const [payInfo, setPayInfo] = useState(null);
  const [guest, setGuest] = useState({ first_name: '', last_name: '', phone: '', email: '', remark: '' });
  const [utr, setUtr] = useState('');
  const [booking, setBooking] = useState(null);
  const [cancelInfo, setCancelInfo] = useState(null);

  const nights = nightsBetween(query.checkin, query.checkout);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const run = async (label, fn) => {
    setBusy(label); setError('');
    try { return await fn(); } finally { setBusy(''); }
  };

  const pickRate = (rateKey) => run('rate:' + rateKey, async () => {
    const res = await api.hotelbedsCheckRate(rateKey);
    if (!res.success) { setError(res.error || 'This rate is no longer available. Please pick another.'); return; }
    setRate(res); setUtr(''); setStep('rate');
    if (!payInfo || !payInfo.success) api.hotelbedsPaymentInfo().then(setPayInfo);
  });

  const doBook = (e) => {
    e.preventDefault();
    if (!/^[A-Za-z0-9]{6,22}$/.test(utr.replace(/\s+/g, ''))) {
      setError('Please pay with the UPI QR first, then enter the 12-digit UTR / transaction reference.');
      return;
    }
    run('book', async () => {
      const res = await api.hotelbedsBook({
        rate_key: rate.rate.rate_key, adults: query.adults, rooms: query.rooms, ...guest, utr,
      });
      if (!res.success) { setError(res.error || 'Booking failed.'); return; }
      setBooking(res); setCancelInfo(null); setStep('done');
    });
  };

  const doCancel = () => {
    if (!window.confirm('Cancel this test booking with Hotelbeds?')) return;
    run('cancel', async () => {
      const res = await api.hotelbedsCancel(booking.booking_id, booking.booking.reference);
      if (!res.success) { setError(res.error || 'Cancellation failed.'); return; }
      setCancelInfo(res);
    });
  };

  const setG = (k) => (e) => setGuest((g) => ({ ...g, [k]: e.target.value }));
  const stars = starsFrom(hotel.category);

  // Portal to <body>: the Hotels page wrapper has a CSS transform (fade-in animation),
  // which would otherwise trap this position:fixed overlay inside the page.
  return createPortal(
    <div
      className="position-fixed d-flex align-items-center justify-content-center p-2 p-md-4"
      style={{ inset: 0, zIndex: 100000, background: 'rgba(15,23,42,0.7)' }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className="bg-white rounded-4 shadow-lg w-100 d-flex flex-column" style={{ maxWidth: 980, maxHeight: '94vh' }}>
        {/* Header */}
        <div className="d-flex align-items-start justify-content-between gap-3 p-3 p-md-4 border-bottom">
          <div className="d-flex align-items-start gap-2">
            {step === 'rate' && (
              <button type="button" className="btn btn-light border rounded-circle p-2" onClick={() => setStep('rooms')} disabled={!!busy} aria-label="Back to rooms">
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <h5 className="fw-bold mb-0">{hotel.name}</h5>
                <span className="badge rounded-pill bg-info-subtle text-info-emphasis border border-info-subtle">Live rate · Hotelbeds test</span>
              </div>
              <div className="small text-muted d-flex align-items-center gap-2 flex-wrap mt-1">
                {stars > 0 && <span className="text-warning">{Array.from({ length: stars }).map((_, i) => <Star key={i} size={13} fill="currentColor" />)}</span>}
                <span><MapPin size={13} /> {hotel.address || [hotel.zone, hotel.destination].filter(Boolean).join(', ')}</span>
                <span>· {shortDate(query.checkin)} → {shortDate(query.checkout)} · {nights} night{nights === 1 ? '' : 's'} · {query.adults} adult{query.adults === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-light border rounded-circle p-2" onClick={onClose} disabled={!!busy} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="p-3 p-md-4" style={{ overflowY: 'auto' }}>
          {error && (
            <div className="alert alert-danger d-flex justify-content-between align-items-start py-2">
              <span className="small">{error}</span>
              <button type="button" className="btn-close" aria-label="Close" onClick={() => setError('')} />
            </div>
          )}

          {step === 'rooms' && (
            <>
              {hotel.description && <p className="small text-muted mb-3" style={{ whiteSpace: 'pre-line' }}>{hotel.description.slice(0, 400)}{hotel.description.length > 400 ? '…' : ''}</p>}
              {hotel.rooms.map((r) => (
                <div key={r.code} className="border rounded-3 p-3 mb-3">
                  <div className="fw-semibold mb-2"><BedDouble size={16} className="me-1" />{r.name}</div>
                  {r.rates.map((rt) => {
                    const isBusy = busy === 'rate:' + rt.rate_key;
                    return (
                      <div key={rt.rate_key} className="d-flex justify-content-between align-items-center gap-2 flex-wrap bg-light rounded-3 p-2 px-3 mb-2">
                        <div className="small">
                          <div><strong>{rt.board || 'Room only'}</strong>{rt.allotment != null && rt.allotment <= 5 ? <span className="text-danger"> · only {rt.allotment} left</span> : ''}</div>
                          <div className="text-muted">
                            {rt.cancellation.length ? `Free cancellation until ${shortDate(String(rt.cancellation[0].from).slice(0, 10))}` : 'Cancellation policy shown at next step'}
                          </div>
                        </div>
                        <div className="d-flex align-items-center gap-3">
                          <div className="text-end">
                            <div className="fw-bold">{money(rt.net_inr, 'INR')}</div>
                            <div className="text-muted" style={{ fontSize: 11 }}>{nights > 1 ? `for ${nights} nights · ` : ''}{money(rt.net, hotel.currency)}</div>
                          </div>
                          <button type="button" className="btn btn-warning fw-semibold rounded-pill px-3" disabled={!!busy} onClick={() => pickRate(rt.rate_key)}>
                            {isBusy ? <Loader2 size={16} className="hb-spin" /> : 'Select'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </>
          )}

          {step === 'rate' && rate && (
            <div className="row g-4">
              <div className="col-12 col-lg-5">
                <div className="border rounded-3 p-3">
                  <div className="small text-success fw-semibold mb-1"><CheckCircle2 size={14} /> Price confirmed by Hotelbeds</div>
                  <div className="small mb-1"><strong>Room:</strong> {rate.room.name} · {rate.rate.board}</div>
                  <div className="small mb-3"><strong>Stay:</strong> {shortDate(rate.check_in || query.checkin)} → {shortDate(rate.check_out || query.checkout)}</div>
                  <div className="d-flex justify-content-between align-items-baseline border-top pt-2">
                    <span>Total to pay</span>
                    <span className="fw-bold" style={{ fontSize: 20 }}>{money(rate.total_inr, 'INR')}</span>
                  </div>
                  <div className="small text-muted text-end">{money(rate.total_net, rate.currency)}</div>
                  {rate.rate.taxes?.some((t) => !t.included) && (
                    <div className="small text-muted mt-1">
                      Payable at hotel: {rate.rate.taxes.filter((t) => !t.included).map((t, i) => <span key={i}>{money(t.amount, t.currency)} </span>)}
                    </div>
                  )}
                  <div className="mt-3">
                    <div className="small fw-semibold mb-1">Cancellation policy</div>
                    <CancellationList items={rate.rate.cancellation} currency={rate.currency} />
                  </div>
                  {rate.rate.rate_comments && (
                    <div className="mt-3">
                      <div className="small fw-semibold mb-1">Important information</div>
                      <div className="small text-muted" style={{ whiteSpace: 'pre-line', maxHeight: 160, overflow: 'auto' }}>{rate.rate.rate_comments}</div>
                    </div>
                  )}
                </div>
              </div>
              <div className="col-12 col-lg-7">
                <form onSubmit={doBook}>
                  <h6 className="fw-bold mb-3">Lead guest</h6>
                  <div className="row g-2">
                    <div className="col-md-6"><input className="form-control" placeholder="First name" value={guest.first_name} onChange={setG('first_name')} required maxLength={50} /></div>
                    <div className="col-md-6"><input className="form-control" placeholder="Last name" value={guest.last_name} onChange={setG('last_name')} required maxLength={50} /></div>
                    <div className="col-md-6"><input className="form-control" inputMode="tel" placeholder="Mobile number" value={guest.phone} onChange={setG('phone')} required /></div>
                    <div className="col-md-6"><input type="email" className="form-control" placeholder="Email (voucher sent here)" value={guest.email} onChange={setG('email')} /></div>
                    <div className="col-12"><input className="form-control" placeholder="Special request (optional)" value={guest.remark} onChange={setG('remark')} maxLength={200} /></div>
                  </div>

                  <h6 className="fw-bold mt-4 mb-3">Payment</h6>
                  {payInfo && payInfo.success ? (
                    <StaticQRPaymentCard
                      amount={rate.total_inr}
                      upiId={payInfo.upi_id}
                      accountName={payInfo.account_name}
                      vendorName="WOW GOA"
                      qrImageUrl={payInfo.qr_image_url}
                      instructions={payInfo.instructions}
                      serviceTitle={hotel.name}
                      paymentReference={utr}
                      onReferenceChange={setUtr}
                    />
                  ) : payInfo ? (
                    <div className="alert alert-warning small">{payInfo.error || 'UPI payment is not set up.'}</div>
                  ) : (
                    <div className="small text-muted mb-3"><Loader2 size={14} className="hb-spin" /> Loading payment details…</div>
                  )}
                  <div className="alert alert-info small py-2">
                    Test booking: the hotel is booked in the Hotelbeds <strong>test</strong> environment (no real room). For testing, type any 12-digit number as the UTR. You don't need to pay.
                  </div>
                  <button type="submit" className="btn btn-success w-100 fw-semibold py-2" disabled={!!busy || !(payInfo && payInfo.success) || utr.trim().length < 6}>
                    {busy === 'book' ? <><Loader2 size={16} className="hb-spin" /> Booking…</> : `I have paid · Confirm booking · ${money(rate.total_inr, 'INR')}`}
                  </button>
                </form>
              </div>
            </div>
          )}

          {step === 'done' && booking && (
            <div className="mx-auto" style={{ maxWidth: 640 }}>
              <div className="text-center mb-3">
                {cancelInfo ? <XCircle size={44} className="text-danger" /> : <CheckCircle2 size={44} className="text-success" />}
                <h4 className="mt-2 mb-0">{cancelInfo ? 'Booking cancelled' : 'Booking received'}</h4>
                <div className="small text-muted">
                  Hotelbeds: {cancelInfo ? (cancelInfo.booking?.status || 'CANCELLED') : booking.booking.status}
                  {!cancelInfo && ` · Payment: ${booking.payment?.status || 'Pending Verification'}`}
                </div>
              </div>
              {booking.warning && <div className="alert alert-warning small">{booking.warning}</div>}
              <table className="table table-sm small mb-3">
                <tbody>
                  <tr><th>Booking ID</th><td>{booking.booking_id || '— (not saved)'}</td></tr>
                  <tr><th>Hotelbeds reference</th><td>{booking.booking.reference}</td></tr>
                  <tr><th>Room</th><td>{booking.booking.room_names.join(', ')} · {booking.booking.board}</td></tr>
                  <tr><th>Stay</th><td>{shortDate(booking.booking.check_in)} → {shortDate(booking.booking.check_out)}</td></tr>
                  <tr><th>Lead guest</th><td>{booking.booking.holder}</td></tr>
                  <tr><th>Total</th><td>{money(booking.total_inr, 'INR')} ({money(booking.booking.total_net, booking.booking.currency)})</td></tr>
                  <tr><th>Payment</th><td>{booking.payment ? `${booking.payment.method} · UTR ${booking.payment.utr} · ${booking.payment.status}` : '—'}</td></tr>
                  <tr><th>Voucher email</th><td>{booking.voucher_email === 'sent' ? 'Sent' : booking.voucher_email === 'failed' ? 'Failed to send' : 'Not sent (no email given)'}</td></tr>
                </tbody>
              </table>
              <div className="small fw-semibold mb-1">Cancellation policy</div>
              <CancellationList items={booking.booking.cancellation} currency={booking.booking.currency} />
              {booking.booking.supplier_name && (
                <div className="small text-muted mt-3">
                  Payable through {booking.booking.supplier_name}, acting as agent for the service operating company, details of which can be provided upon request.
                  {booking.booking.supplier_vat && ` VAT: ${booking.booking.supplier_vat}`} Reference: {booking.booking.reference}
                </div>
              )}
              <div className="d-flex gap-2 mt-4">
                <button type="button" className="btn btn-outline-secondary flex-grow-1" onClick={onClose} disabled={!!busy}>Close</button>
                {!cancelInfo && booking.booking_id && (
                  <button type="button" className="btn btn-outline-danger flex-grow-1" onClick={doCancel} disabled={!!busy}>
                    {busy === 'cancel' ? <><Loader2 size={16} className="hb-spin" /> Cancelling…</> : 'Cancel test booking'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      <style>{`.hb-spin{animation:hbspin 1s linear infinite}@keyframes hbspin{to{transform:rotate(360deg)}}`}</style>
    </div>,
    document.body
  );
}
