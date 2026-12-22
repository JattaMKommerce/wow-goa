import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CalendarDays, CheckCircle2, Gift, Info, Loader2, MapPin, ShieldCheck, Star, Users, XCircle } from 'lucide-react';
import * as api from '../../../services/api';
import { taxAtHotelAmount } from './hotelTax';
import StaticQRPaymentCard from '../../common/StaticQRPaymentCard';
import { CancellationList, money, moneyInr, nightsBetween, shortDate } from '../../hotelbeds/hotelbedsUi';
import { showPay } from '../../../utils/displayCurrency';
import { setVoiceCtx, useVoiceCmd, voiceNote } from './voiceBus';

const CASHBACK_PCT = 10;
const dayName = (s) => {
  const d = new Date(`${s}T00:00:00`);
  return isNaN(d) ? '' : d.toLocaleDateString('en-IN', { weekday: 'long' });
};

/**
 * Step 2 of a hotel booking, on its own screen: the price Nuitee confirmed (prebook), stay summary,
 * cancellation policy, lead guest, payment (UPI QR + UTR, or demo), then the confirmation.
 * Same booking rules as before: nothing is booked until the server accepts it.
 */
export default function HotelBookingReview({ hotel, photo, query, pre, demo = false, onBack, onFinished }) {
  const pb = pre.prebook;
  // Rooms and guests as Nuitee confirmed them in the prebook (falls back to the search).
  const guestRooms = Math.max(1, Number(pb && pb.rooms) || Number(query.rooms) || 1);
  const guestAdults = Math.max(1, Number(pb && pb.adults) || Number(query.adults) || 2);
  const guestKids = Math.max(0, Number(pb && pb.children) || (query.children || []).length || 0);
  const [payInfo, setPayInfo] = useState(null);
  const [guest, setGuest] = useState({ first_name: '', last_name: '', phone: '', email: '', remark: '' });
  const [utr, setUtr] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [booking, setBooking] = useState(null);
  const [cancelInfo, setCancelInfo] = useState(null);

  useEffect(() => { if (!demo) api.liteapiPaymentInfo().then(setPayInfo); }, [demo]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'auto' }); }, [booking]);

  // Voice assistant: what is being booked; "my name is … phone …" fills the form; it confirms only after reading
  // the booking back and hearing "yes" (confirm_ask, then confirm within 2 minutes). It never pays: in UPI mode the
  // customer must have typed the UTR, exactly as with the button.
  const confirmAskedAt = useRef(0);
  useEffect(() => {
    setVoiceCtx('review', {
      hotel: hotel.name, room: pb.room_name || '', total_inr: pre.total_inr, checkin: pb.checkin || query.checkin, checkout: pb.checkout || query.checkout,
      form_filled: { first_name: Boolean(guest.first_name), last_name: Boolean(guest.last_name), phone: Boolean(guest.phone), email: Boolean(guest.email) },
      demo, payment_needed: !demo, utr_filled: utr.trim().length >= 6, booked: Boolean(booking),
    });
  }, [guest, booking, utr]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setVoiceCtx('review', null), []);
  useVoiceCmd((a) => {
    if (booking) return;
    if (a.type === 'guest') {
      const next = {};
      ['first_name', 'last_name', 'phone', 'email'].forEach((k) => { if (a[k]) next[k] = a[k]; });
      if (Object.keys(next).length) setGuest((g) => ({ ...g, ...next }));
      return;
    }
    if (a.type === 'confirm_ask') { confirmAskedAt.current = Date.now(); return; }
    if (a.type === 'confirm') {
      const asked = Date.now() - confirmAskedAt.current < 120000;
      confirmAskedAt.current = 0;
      const missing = ['first_name', 'last_name', 'phone', 'email'].filter((k) => !String(guest[k] || '').trim());
      if (missing.length) { voiceNote('Please give your ' + missing.map((k) => k.replace('_', ' ')).join(', ') + ' first.'); return; }
      if (!asked) { voiceNote('Say "book it" and I will read the booking back to you first.'); return; }
      doBook(null, true);
    }
  });

  const run = async (label, fn) => {
    setBusy(label); setError('');
    try { return await fn(); } finally { setBusy(''); }
  };
  const setG = (k) => (e) => setGuest((g) => ({ ...g, [k]: e.target.value }));

  const doBook = (e, byVoice = false) => {
    if (e) e.preventDefault();
    if (busy) return;
    if (!demo && !/^[A-Za-z0-9]{6,22}$/.test(utr.replace(/\s+/g, ''))) {
      setError('Please pay with the UPI QR first, then enter the 12-digit UTR / transaction reference.');
      if (byVoice) voiceNote('Please pay with the UPI QR and type the UTR number first, then say confirm.');
      return;
    }
    run('book', async () => {
      const res = await api.liteapiBook({ prebook_id: pb.prebook_id, adults: query.adults, ...guest, utr: demo ? 'DEMOBOOKING' : utr });
      if (!res.success) { setError(res.error || 'Booking failed.'); if (byVoice) voiceNote(res.error || 'The booking did not go through.'); return; }
      setBooking(res);
      if (byVoice) voiceNote(demo ? 'Done! Your demo booking is confirmed. The voucher is on its way to your email.' : 'Done! Your booking is sent. The voucher comes by email once we check your payment.');
      if (onFinished) onFinished();
    });
  };

  const doCancel = () => {
    if (!window.confirm('Cancel this booking?')) return;
    run('cancel', async () => {
      const res = await api.liteapiCancel(booking.booking_id, booking.booking.reference);
      if (!res.success) { setError(res.error || 'Cancellation failed.'); return; }
      setCancelInfo(res);
    });
  };

  const checkin = pb.checkin || query.checkin;
  const checkout = pb.checkout || query.checkout;
  const nights = Math.max(1, nightsBetween(checkin, checkout));
  const total = pre.total_inr;
  // Taxes the hotel collects at check-in (not in the amount paid now), in rupees.
  const taxHotel = taxAtHotelAmount(Number(pb.price) > 0 ? (Number(pb.tax_at_hotel) || 0) * (total / Number(pb.price)) : 0, total);
  const info = [...(hotel.checkin_instructions || []), ...(hotel.policies || []).map((p) => (p.name ? `${p.name}: ${p.description}` : p.description))].slice(0, 8);

  if (booking) {
    return (
      <div className="wghd-done">
        {demo && <div className="alert alert-warning fw-semibold small">DEMO BOOKING - NOT VALID FOR STAY. This was a test of the booking flow; nothing was booked and no payment was taken.</div>}
        <div className="text-center mb-3">
          {cancelInfo ? <XCircle size={48} className="text-danger" /> : <CheckCircle2 size={48} className="text-success" />}
          <h3 className="mt-2 mb-0 fw-bold">{cancelInfo ? 'Booking cancelled' : 'Booking received'}</h3>
          <div className="small text-muted">
            Status: {cancelInfo ? (cancelInfo.cancel?.status || 'CANCELLED') : (booking.booking.status || 'CONFIRMED')}
            {!cancelInfo && ` · Payment: ${booking.payment?.status || 'Pending Verification'}`}
          </div>
        </div>
        {error && <div className="alert alert-danger small py-2">{error}</div>}
        {booking.warning && <div className="alert alert-warning small">{booking.warning}</div>}
        <table className="table table-sm small mb-3">
          <tbody>
            <tr><th>Booking ID</th><td>{booking.booking_id || '— (not saved)'}</td></tr>
            <tr><th>Reference</th><td>{booking.booking.reference}</td></tr>
            {booking.booking.hotel_confirmation_code && <tr><th>Hotel confirmation</th><td>{booking.booking.hotel_confirmation_code}</td></tr>}
            <tr><th>Hotel</th><td>{booking.booking.hotel_name || hotel.name}</td></tr>
            <tr><th>Room</th><td>{booking.booking.room_name}{booking.booking.board ? ` · ${booking.booking.board}` : ''}</td></tr>
            <tr><th>Stay</th><td>{shortDate(booking.booking.checkin)} → {shortDate(booking.booking.checkout)}</td></tr>
            <tr><th>Total</th><td>{money(booking.total_inr, 'INR')}</td></tr>
            <tr><th>Payment</th><td>{booking.payment ? `${booking.payment.method} · UTR ${booking.payment.utr} · ${booking.payment.status}` : '—'}</td></tr>
            <tr><th>Voucher email</th><td>{booking.voucher_email === 'sent' ? 'Sent' : booking.voucher_email === 'failed' ? 'Failed to send' : 'Not sent'}</td></tr>
            {cancelInfo && cancelInfo.cancel && (
              <tr><th>Refund</th><td>{cancelInfo.cancel.refund_amount != null ? money(cancelInfo.cancel.refund_amount, cancelInfo.cancel.currency || 'INR') : '—'}
                {cancelInfo.cancel.cancellation_fee ? ` (fee ${money(cancelInfo.cancel.cancellation_fee, cancelInfo.cancel.currency || 'INR')})` : ''}</td></tr>
            )}
          </tbody>
        </table>
        <div className="small text-muted mb-3">WOW GOA will confirm your booking after checking the payment. Keep your Booking ID.</div>
        <div className="d-flex gap-2 justify-content-end">
          {!cancelInfo && booking.booking_id && (
            <button type="button" className="btn btn-outline-danger btn-sm" disabled={!!busy} onClick={doCancel}>
              {busy === 'cancel' ? <Loader2 size={14} className="la-spin" /> : 'Cancel booking'}
            </button>
          )}
          <button type="button" className="btn btn-dark btn-sm" disabled={!!busy} onClick={onBack}>Back to the hotel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="wghd-review">
      <div className="wghd-review-top">
        <button type="button" className="wghd-back" onClick={onBack} disabled={!!busy}><ArrowLeft size={18} /> Back to rooms</button>
        <h2>Review your booking</h2>
      </div>
      {error && (
        <div className="alert alert-danger d-flex justify-content-between align-items-start py-2">
          <span className="small">{error}</span>
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setError('')} />
        </div>
      )}

      <div className="wghd-review-grid">
        <div>
          <section className="wghd-box">
            <div className="wghd-review-hotel">
              {photo && <img src={photo} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
              <div>
                {hotel.stars > 0 && <div className="wgh-stars">{Array.from({ length: Math.min(5, hotel.stars) }).map((_, k) => <Star key={k} size={13} fill="currentColor" />)}</div>}
                <h3>{hotel.name}</h3>
                {hotel.address && <div className="small text-muted"><MapPin size={13} /> {hotel.address}</div>}
              </div>
            </div>
            <div className="wghd-review-dates">
              <div><small>CHECK-IN</small><b>{shortDate(checkin)}</b><span>{dayName(checkin)}{hotel.checkin_time ? ` · from ${hotel.checkin_time}` : ''}</span></div>
              <div className="n"><CalendarDays size={16} /> {nights} night{nights === 1 ? '' : 's'}</div>
              <div><small>CHECK-OUT</small><b>{shortDate(checkout)}</b><span>{dayName(checkout)}{hotel.checkout_time ? ` · by ${hotel.checkout_time}` : ''}</span></div>
              <div><small>GUESTS</small><b><Users size={14} /> {guestAdults} adult{guestAdults === 1 ? '' : 's'}{guestKids ? `, ${guestKids} child${guestKids === 1 ? '' : 'ren'}` : ''}</b><span>{guestRooms} room{guestRooms === 1 ? '' : 's'}</span></div>
            </div>
            <div className="wghd-review-room">
              <b>{pb.room_name}</b>
              {pb.board && <span>{pb.board}</span>}
              <span className={pb.refundable ? 'ok' : 'no'}>{pb.refundable ? 'Free cancellation (see policy)' : 'Non-refundable'}</span>
            </div>
            {(pb.price_difference_percent !== 0 || pb.cancellation_changed || pb.board_changed) && (
              <div className="alert alert-warning small py-2 mt-3 mb-0">
                <AlertTriangle size={14} className="me-1" />
                {pb.price_difference_percent !== 0 && <>The price changed by {pb.price_difference_percent}% since the search. </>}
                {pb.cancellation_changed && <>The cancellation policy changed. </>}
                {pb.board_changed && <>The meal plan changed. </>}
                Please check the details.
              </div>
            )}
          </section>

          <section className="wghd-box">
            <h4>Cancellation policy</h4>
            {pb.refundable
              ? <CancellationList items={pb.cancellation} currency={pb.currency} />
              : <div className="small text-danger">This booking is non-refundable: no refund if cancelled.</div>}
          </section>

          <form onSubmit={doBook}>
            <section className="wghd-box">
              <h4>Guest details</h4>
              <div className="row g-2">
                <div className="col-md-6"><label className="wghd-lbl">First name<input className="form-control" value={guest.first_name} onChange={setG('first_name')} required maxLength={50} autoComplete="given-name" /></label></div>
                <div className="col-md-6"><label className="wghd-lbl">Last name<input className="form-control" value={guest.last_name} onChange={setG('last_name')} required maxLength={50} autoComplete="family-name" /></label></div>
                <div className="col-md-6"><label className="wghd-lbl">Mobile number<input className="form-control" inputMode="tel" value={guest.phone} onChange={setG('phone')} required autoComplete="tel" /></label></div>
                <div className="col-md-6"><label className="wghd-lbl">Email (voucher is sent here)<input type="email" className="form-control" value={guest.email} onChange={setG('email')} required autoComplete="email" /></label></div>
                <div className="col-12"><label className="wghd-lbl">Special request (optional)<input className="form-control" value={guest.remark} onChange={setG('remark')} maxLength={200} /></label></div>
              </div>
            </section>

            {info.length > 0 && (
              <section className="wghd-box">
                <h4><Info size={16} /> Important information</h4>
                <ul className="wghd-info">{info.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </section>
            )}

            <section className="wghd-box">
              <h4>Payment</h4>
              {demo ? (
                <div className="alert alert-warning small">
                  <strong>Demo booking: no payment needed.</strong> This website is in test mode, so the room is <strong>not really booked</strong> and nothing is charged. Do not pay anything. Your demo voucher will be emailed.
                </div>
              ) : payInfo && payInfo.success ? (
                <StaticQRPaymentCard amount={total} upiId={payInfo.upi_id} accountName={payInfo.account_name} vendorName="WOW GOA"
                  qrImageUrl={payInfo.qr_image_url} instructions={payInfo.instructions} serviceTitle={hotel.name}
                  paymentReference={utr} onReferenceChange={setUtr} />
              ) : payInfo ? (
                <div className="alert alert-warning small">{payInfo.error || 'UPI payment is not set up.'}</div>
              ) : (
                <div className="small text-muted mb-3"><Loader2 size={14} className="la-spin" /> Loading payment details…</div>
              )}
              {pre.environment === 'test' && (
                <div className="alert alert-info small py-2">
                  Test booking: the hotel is booked in the Nuitee <strong>test</strong> system (no real room, no charge). For testing, type any 12-digit number as the UTR. You don't need to pay.
                </div>
              )}
              <button type="submit" className="wgh-cta wghd-pay" disabled={!!busy || (!demo && (!(payInfo && payInfo.success) || utr.trim().length < 6))}>
                {busy === 'book' ? <><Loader2 size={16} className="la-spin" /> Booking…</> : demo ? `CONFIRM DEMO BOOKING (NO PAYMENT) · ${moneyInr(total)}` : `I HAVE PAID · CONFIRM BOOKING · ${moneyInr(total)}`}
              </button>
            </section>
          </form>
        </div>

        <aside>
          <section className="wghd-box wghd-sum">
            <h4>Price summary</h4>
            <div className="r"><span>{guestRooms} room{guestRooms === 1 ? '' : 's'} × {nights} night{nights === 1 ? '' : 's'}</span><b>{money(total, 'INR')}</b></div>
            <div className="r sm"><span>Per night</span><span>{money(Math.round(total / nights), 'INR')}</span></div>
            {pb.currency && pb.currency !== 'INR' && <div className="r sm"><span>Hotel price</span><span>{money(pb.price, pb.currency)}</span></div>}
            <div className="r tot"><span>Total amount to pay</span><b>{showPay(total)}</b></div>
            {Number(pb.tax_at_hotel) > 0 && (
              <div className="r sm wghd-sum-tax">
                <span>Taxes (GST) paid at the hotel, not included above</span>
                <span>{taxHotel > 0 ? `approx. ${money(taxHotel, 'INR')}` : 'as charged by hotel'}</span>
              </div>
            )}
            <div className="wgh-cash mt-2"><Gift size={12} /> {money(Math.round(total * CASHBACK_PCT / 100), 'INR')} WOW GOA cashback on this booking</div>
            <div className="wghd-sum-note"><ShieldCheck size={14} /> Price confirmed by the hotel supplier just now.</div>
          </section>
        </aside>
      </div>
    </div>
  );
}
