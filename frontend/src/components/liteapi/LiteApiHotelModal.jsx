import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, ArrowLeft, BedDouble, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Loader2, MapPin,
  Star, ThumbsDown, ThumbsUp, X, XCircle,
} from 'lucide-react';
import * as api from '../../services/api';
import { useScrollLock } from '../../utils/scrollLock';
import StaticQRPaymentCard from '../common/StaticQRPaymentCard';
import { CancellationList, money, shortDate } from '../hotelbeds/hotelbedsUi';

/**
 * Nuitee (LiteAPI) hotel popup on the Hotels page.
 * details (photos, about, facilities, rooms + live prices) -> Book: price check (prebook)
 * -> lead guest + UPI QR/UTR -> booked (-> optional cancel).
 * Booking shows only when the server allows it (test key, or live booking switched on).
 */
export default function LiteApiHotelModal({ hotel, query, bookingEnabled = false, demo = false, onClose }) {
  useScrollLock(true, 'liteapi-hotel');
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const [photo, setPhoto] = useState(0);
  const [moreText, setMoreText] = useState(false);

  const [step, setStep] = useState('details'); // details | pay | done
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [pre, setPre] = useState(null); // { prebook, total_inr }
  const [payInfo, setPayInfo] = useState(null);
  const [guest, setGuest] = useState({ first_name: '', last_name: '', phone: '', email: '', remark: '' });
  const [utr, setUtr] = useState('');
  const [booking, setBooking] = useState(null);
  const [cancelInfo, setCancelInfo] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.liteapiHotel({ hotel_id: hotel.id, checkin: query.checkin, checkout: query.checkout, adults: query.adults }).then((res) => {
      if (cancelled) return;
      if (!res.success) setState({ loading: false, error: res.error || 'Could not load this hotel.', data: null });
      else setState({ loading: false, error: '', data: res });
    });
    return () => { cancelled = true; };
  }, [hotel.id, query.checkin, query.checkout, query.adults]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const run = async (label, fn) => {
    setBusy(label); setError('');
    try { return await fn(); } finally { setBusy(''); }
  };

  const pickRoom = (room) => run('room:' + room.offer_id, async () => {
    const res = await api.liteapiPrebook(room.offer_id);
    if (!res.success) { setError(res.error || 'This room is no longer available. Please pick another.'); return; }
    setPre(res); setUtr(''); setStep('pay');
    if (!payInfo || !payInfo.success) api.liteapiPaymentInfo().then(setPayInfo);
  });

  const doBook = (e) => {
    e.preventDefault();
    if (!demo && !/^[A-Za-z0-9]{6,22}$/.test(utr.replace(/\s+/g, ''))) {
      setError('Please pay with the UPI QR first, then enter the 12-digit UTR / transaction reference.');
      return;
    }
    run('book', async () => {
      const res = await api.liteapiBook({ prebook_id: pre.prebook.prebook_id, adults: query.adults, ...guest, utr: demo ? 'DEMOBOOKING' : utr });
      if (!res.success) { setError(res.error || 'Booking failed.'); return; }
      setBooking(res); setCancelInfo(null); setStep('done');
    });
  };

  const doCancel = () => {
    if (!window.confirm('Cancel this booking with Nuitee?')) return;
    run('cancel', async () => {
      const res = await api.liteapiCancel(booking.booking_id, booking.booking.reference);
      if (!res.success) { setError(res.error || 'Cancellation failed.'); return; }
      setCancelInfo(res);
    });
  };

  const setG = (k) => (e) => setGuest((g) => ({ ...g, [k]: e.target.value }));
  const d = state.data && state.data.hotel;
  const rooms = (state.data && state.data.rooms) || [];
  const images = (d && d.images) || [];
  const nights = (state.data && state.data.nights) || 0;
  const desc = (d && d.description) || '';
  const pb = pre && pre.prebook;
  const isTest = (pre && pre.environment === 'test') || (state.data && state.data.environment === 'test');

  // Portal to <body>: the Hotels page wrapper has a CSS transform (fade-in animation),
  // which would otherwise trap this position:fixed overlay inside the page.
  return createPortal(
    <div className="position-fixed d-flex align-items-center justify-content-center p-2 p-md-4"
      style={{ inset: 0, zIndex: 100000, background: 'rgba(15,23,42,0.7)' }} role="dialog" aria-modal="true"
      aria-label={hotel.name} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="bg-white rounded-4 shadow-lg w-100 d-flex flex-column" style={{ maxWidth: 980, maxHeight: '94vh' }}>
        <div className="d-flex align-items-start justify-content-between gap-3 p-3 p-md-4 border-bottom">
          <div className="d-flex align-items-start gap-2">
            {step === 'pay' && (
              <button type="button" className="btn btn-light border rounded-circle p-2" onClick={() => { setStep('details'); setError(''); }} disabled={!!busy} aria-label="Back to rooms">
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              {hotel.stars > 0 && <div className="text-warning mb-1">{Array.from({ length: Math.min(5, hotel.stars) }).map((_, i) => <Star key={i} size={14} fill="currentColor" />)}</div>}
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <h4 className="fw-bold mb-0">{hotel.name}</h4>
                {isTest && <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle">Nuitee test</span>}
              </div>
              {(d?.address || hotel.address) && <div className="small text-muted mt-1"><MapPin size={13} /> {d?.address || hotel.address}</div>}
            </div>
          </div>
          <button type="button" className="btn btn-light border rounded-circle p-2" onClick={onClose} disabled={!!busy} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="p-3 p-md-4" style={{ overflowY: 'auto' }}>
          {error && (
            <div className="alert alert-danger d-flex justify-content-between align-items-start py-2">
              <span className="small">{error}</span>
              <button type="button" className="btn-close" aria-label="Close" onClick={() => setError('')} />
            </div>
          )}

          {state.loading && (
            <div className="text-center text-muted py-5"><Loader2 size={22} className="la-spin" /> <span className="ms-2">Loading hotel details and rooms…</span></div>
          )}
          {!state.loading && state.error && <div className="alert alert-warning">{state.error}</div>}

{demo && step !== 'done' && (
            <div className="alert alert-warning small py-2 mb-3"><strong>DEMO MODE:</strong> this is a test of the booking flow. Nothing is booked with the hotel and no payment is taken.</div>
          )}
          {step === 'details' && d && (
            <>
              {images.length > 0 && (
                <div className="mb-4">
                  <div className="position-relative rounded-4 overflow-hidden bg-light" style={{ height: 340 }}>
                    <img src={images[photo].url} alt={images[photo].caption || d.name} className="w-100 h-100" style={{ objectFit: 'cover' }} />
                    {images.length > 1 && (
                      <>
                        <button type="button" className="btn btn-light rounded-circle position-absolute top-50 start-0 translate-middle-y ms-2 p-2"
                          onClick={() => setPhoto((p) => (p - 1 + images.length) % images.length)} aria-label="Previous photo"><ChevronLeft size={18} /></button>
                        <button type="button" className="btn btn-light rounded-circle position-absolute top-50 end-0 translate-middle-y me-2 p-2"
                          onClick={() => setPhoto((p) => (p + 1) % images.length)} aria-label="Next photo"><ChevronRight size={18} /></button>
                        <span className="position-absolute bottom-0 end-0 m-2 badge bg-dark bg-opacity-75">{photo + 1} / {images.length}</span>
                      </>
                    )}
                  </div>
                  <div className="d-flex gap-2 mt-2 overflow-auto pb-1">
                    {images.slice(0, 12).map((im, i) => (
                      <img key={im.url} src={im.url} alt="" loading="lazy" onClick={() => setPhoto(i)}
                        className={`rounded-3 flex-shrink-0 ${i === photo ? 'border border-3 border-warning' : ''}`}
                        style={{ width: 84, height: 60, objectFit: 'cover', cursor: 'pointer' }} />
                    ))}
                  </div>
                </div>
              )}

              <div className="row g-4">
                <div className="col-lg-7">
                  {d.rating ? (
                    <div className="mb-3"><span className="badge bg-success fs-6">{Number(d.rating).toFixed(1)}</span>
                      <span className="small text-muted ms-2">{d.review_count ? `${d.review_count} guest reviews` : 'Guest rating'}</span></div>
                  ) : null}
                  {desc && (
                    <>
                      <h6 className="fw-bold">About this hotel</h6>
                      <div className="small text-secondary" style={{ whiteSpace: 'pre-line' }}>
                        {moreText || desc.length <= 600 ? desc : `${desc.slice(0, 600)}…`}
                      </div>
                      {desc.length > 600 && (
                        <button type="button" className="btn btn-link btn-sm px-0" onClick={() => setMoreText((v) => !v)}>{moreText ? 'Show less' : 'Read more'}</button>
                      )}
                    </>
                  )}
                </div>
                <div className="col-lg-5">
                  {(d.checkin_time || d.checkout_time) && (
                    <div className="small mb-3"><Clock size={14} className="me-1" />
                      {d.checkin_time && <>Check-in from <strong>{d.checkin_time}</strong></>}
                      {d.checkin_time && d.checkout_time && ' · '}
                      {d.checkout_time && <>Check-out by <strong>{d.checkout_time}</strong></>}
                    </div>
                  )}
                  {(d.pros.length > 0 || d.cons.length > 0) && (
                    <div className="small mb-3">
                      {d.pros.length > 0 && <div className="mb-1"><ThumbsUp size={14} className="text-success me-1" />Guests liked: {d.pros.join(', ')}</div>}
                      {d.cons.length > 0 && <div><ThumbsDown size={14} className="text-danger me-1" />Guests disliked: {d.cons.join(', ')}</div>}
                    </div>
                  )}
                  {d.facilities.length > 0 && (
                    <>
                      <h6 className="fw-bold">Facilities</h6>
                      <div className="d-flex flex-wrap gap-1">
                        {d.facilities.slice(0, 18).map((f) => (
                          <span key={f} className="badge rounded-pill bg-light text-dark border fw-normal"><Check size={11} className="me-1 text-success" />{f}</span>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>

              <h5 className="fw-bold mt-4 mb-1"><BedDouble size={18} className="me-2" />Rooms &amp; prices</h5>
              <div className="small text-muted mb-3">
                {shortDate(state.data.checkin)} → {shortDate(state.data.checkout)} · {nights} night{nights === 1 ? '' : 's'} · {state.data.adults} adult{state.data.adults === 1 ? '' : 's'}
              </div>
              {rooms.length === 0 ? (
                <div className="alert alert-light border small">No rooms free on these dates. Try other dates.</div>
              ) : (
                <div className="table-responsive">
                  <table className="table align-middle small">
                    <thead className="table-light">
                      <tr><th>Room</th><th>Meals</th><th>Cancellation</th><th className="text-end">Total price</th>{bookingEnabled && <th />}</tr>
                    </thead>
                    <tbody>
                      {rooms.map((r, i) => (
                        <tr key={`${r.name}-${i}`}>
                          <td className="fw-semibold">{r.name}{r.max_occupancy ? <div className="text-muted fw-normal">Up to {r.max_occupancy} guests</div> : null}</td>
                          <td>{r.board || '—'}</td>
                          <td>
                            {r.refundable
                              ? <span className="text-success">Free cancellation{r.free_cancel_until ? <div className="text-muted">until {r.free_cancel_until}</div> : null}</span>
                              : <span className="text-danger">Non-refundable</span>}
                          </td>
                          <td className="text-end">
                            <div className="fw-bold">{money(r.total, r.currency || 'INR')}</div>
                            {nights > 1 && <div className="text-muted">{money(Math.round(r.total / nights), r.currency || 'INR')} / night</div>}
                          </td>
                          {bookingEnabled && (
                            <td className="text-end">
                              <button type="button" className="btn btn-warning btn-sm fw-semibold rounded-pill px-3" disabled={!!busy || !r.offer_id} onClick={() => pickRoom(r)}>
                                {busy === 'room:' + r.offer_id ? <Loader2 size={14} className="la-spin" /> : 'Book'}
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!bookingEnabled && (
                <div className="alert alert-info small mb-0">Online booking for these hotels is coming soon. To book now, please contact WOW GOA.</div>
              )}
            </>
          )}

          {step === 'pay' && pb && (
            <div className="row g-4">
              <div className="col-12 col-lg-5">
                <div className="border rounded-3 p-3">
                  <div className="small text-success fw-semibold mb-1"><CheckCircle2 size={14} /> Price confirmed by Nuitee</div>
                  {(pb.price_difference_percent !== 0 || pb.cancellation_changed || pb.board_changed) && (
                    <div className="alert alert-warning small py-2 my-2">
                      <AlertTriangle size={14} className="me-1" />
                      {pb.price_difference_percent !== 0 && <>The price changed by {pb.price_difference_percent}% since the search. </>}
                      {pb.cancellation_changed && <>The cancellation policy changed. </>}
                      {pb.board_changed && <>The meal plan changed. </>}
                      Please check the details below.
                    </div>
                  )}
                  <div className="small mb-1"><strong>Room:</strong> {pb.room_name}{pb.board ? ` · ${pb.board}` : ''}</div>
                  <div className="small mb-3"><strong>Stay:</strong> {shortDate(pb.checkin || query.checkin)} → {shortDate(pb.checkout || query.checkout)}</div>
                  <div className="d-flex justify-content-between align-items-baseline border-top pt-2">
                    <span>Total to pay</span>
                    <span className="fw-bold" style={{ fontSize: 20 }}>{money(pre.total_inr, 'INR')}</span>
                  </div>
                  {pb.currency !== 'INR' && <div className="small text-muted text-end">{money(pb.price, pb.currency)}</div>}
                  <div className="mt-3">
                    <div className="small fw-semibold mb-1">Cancellation policy</div>
                    {pb.refundable
                      ? <CancellationList items={pb.cancellation} currency={pb.currency} />
                      : <div className="small text-danger">Non-refundable: no refund if cancelled.</div>}
                  </div>
                </div>
              </div>
              <div className="col-12 col-lg-7">
                <form onSubmit={doBook}>
                  <h6 className="fw-bold mb-3">Lead guest</h6>
                  <div className="row g-2">
                    <div className="col-md-6"><input className="form-control" placeholder="First name" value={guest.first_name} onChange={setG('first_name')} required maxLength={50} /></div>
                    <div className="col-md-6"><input className="form-control" placeholder="Last name" value={guest.last_name} onChange={setG('last_name')} required maxLength={50} /></div>
                    <div className="col-md-6"><input className="form-control" inputMode="tel" placeholder="Mobile number" value={guest.phone} onChange={setG('phone')} required /></div>
                    <div className="col-md-6"><input type="email" className="form-control" placeholder="Email (voucher sent here)" value={guest.email} onChange={setG('email')} required /></div>
                    <div className="col-12"><input className="form-control" placeholder="Special request (optional)" value={guest.remark} onChange={setG('remark')} maxLength={200} /></div>
                  </div>
                  <h6 className="fw-bold mt-4 mb-3">Payment</h6>
                  {demo ? (
                    <div className="alert alert-warning small">
                      <strong>Demo booking: no payment needed.</strong> This website is in test mode, so the hotel room is <strong>not really booked</strong> and nothing is charged. Do not pay anything. Your demo voucher will be emailed.
                    </div>
                  ) : payInfo && payInfo.success ? (
                    <StaticQRPaymentCard
                      amount={pre.total_inr}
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
                    <div className="small text-muted mb-3"><Loader2 size={14} className="la-spin" /> Loading payment details…</div>
                  )}
                  {pre.environment === 'test' && (
                    <div className="alert alert-info small py-2">
                      Test booking: the hotel is booked in the Nuitee <strong>test</strong> system (no real room, no charge). For testing, type any 12-digit number as the UTR. You don't need to pay.
                    </div>
                  )}
                  <button type="submit" className="btn btn-success w-100 fw-semibold py-2" disabled={!!busy || (!demo && (!(payInfo && payInfo.success) || utr.trim().length < 6))}>
                    {busy === 'book' ? <><Loader2 size={16} className="la-spin" /> Booking…</> : demo ? `Confirm DEMO booking (no payment) · ${money(pre.total_inr, 'INR')}` : `I have paid · Confirm booking · ${money(pre.total_inr, 'INR')}`}
                  </button>
                </form>
              </div>
            </div>
          )}

{step === 'done' && booking && demo && (
            <div className="alert alert-warning fw-semibold small mb-3">DEMO BOOKING - NOT VALID FOR STAY. This was a test of the booking flow; nothing was booked and no payment was taken.</div>
          )}
          {step === 'done' && booking && (
            <div className="mx-auto" style={{ maxWidth: 640 }}>
              <div className="text-center mb-3">
                {cancelInfo ? <XCircle size={44} className="text-danger" /> : <CheckCircle2 size={44} className="text-success" />}
                <h4 className="mt-2 mb-0">{cancelInfo ? 'Booking cancelled' : 'Booking received'}</h4>
                <div className="small text-muted">
                  Nuitee: {cancelInfo ? (cancelInfo.cancel?.status || 'CANCELLED') : (booking.booking.status || 'CONFIRMED')}
                  {!cancelInfo && ` · Payment: ${booking.payment?.status || 'Pending Verification'}`}
                </div>
              </div>
              {booking.warning && <div className="alert alert-warning small">{booking.warning}</div>}
              <table className="table table-sm small mb-3">
                <tbody>
                  <tr><th>Booking ID</th><td>{booking.booking_id || '— (not saved)'}</td></tr>
                  <tr><th>Nuitee reference</th><td>{booking.booking.reference}</td></tr>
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
                <button type="button" className="btn btn-dark btn-sm" disabled={!!busy} onClick={onClose}>Close</button>
              </div>
            </div>
          )}
        </div>
      </div>
      <style>{`.la-spin{animation:laspin 1s linear infinite}@keyframes laspin{to{transform:rotate(360deg)}}`}</style>
    </div>,
    document.body
  );
}
