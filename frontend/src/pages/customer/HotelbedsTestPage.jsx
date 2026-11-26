import React, { useEffect, useState } from 'react';
import { ArrowLeft, BedDouble, CalendarDays, CheckCircle2, Loader2, MapPin, Search, Star, Users, XCircle } from 'lucide-react';
import * as api from '../../services/api';
import StaticQRPaymentCard from '../../components/common/StaticQRPaymentCard';

/**
 * /hotelbeds-test — end-to-end test of the Hotelbeds (HBX Group) booking flow.
 * Search Goa hotels -> check the rate -> enter guest -> pay by UPI QR + UTR -> book -> (optionally) cancel.
 * Uses the Hotelbeds TEST environment: no real reservation, no charge.
 * The free test key allows 50 requests/day; one full booking uses ~3 (+1 to cancel).
 */

const isoDate = (d) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDate(d); };

const money = (amount, currency) => {
  if (amount === null || amount === undefined || isNaN(amount)) return '—';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'EUR', maximumFractionDigits: 2 }).format(amount);
  } catch (e) {
    return `${currency || ''} ${Number(amount).toFixed(2)}`;
  }
};

const niceDate = (s) => {
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d) ? s : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const starsFrom = (category) => {
  const m = String(category || '').match(/(\d)/);
  return m ? Number(m[1]) : 0;
};

function CancellationList({ items, currency }) {
  if (!items || items.length === 0) return <div className="text-muted small">No cancellation policy returned.</div>;
  return (
    <ul className="small mb-0 ps-3">
      {items.map((c, i) => (
        <li key={i}>From <strong>{niceDate(c.from)}</strong>: cancellation fee <strong>{money(c.amount, currency)}</strong></li>
      ))}
    </ul>
  );
}

export default function HotelbedsTestPage({ onNavigateHome }) {
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState({ checkin: addDays(14), checkout: addDays(16), adults: 2, rooms: 1 });
  const [step, setStep] = useState('search'); // search | rate | done
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [rate, setRate] = useState(null);
  const [guest, setGuest] = useState({ first_name: '', last_name: '', phone: '', email: '', remark: '' });
  const [booking, setBooking] = useState(null);
  const [cancelInfo, setCancelInfo] = useState(null);
  const [payInfo, setPayInfo] = useState(null); // WOW GOA UPI for the static QR
  const [utr, setUtr] = useState('');

  const refreshStatus = () => api.hotelbedsStatus().then(setStatus);
  useEffect(() => { refreshStatus(); }, []);

  const run = async (label, fn) => {
    setBusy(label); setError('');
    try { return await fn(); } finally { setBusy(''); refreshStatus(); }
  };

  const doSearch = (e) => {
    e?.preventDefault();
    run('search', async () => {
      const res = await api.hotelbedsSearch(form);
      if (!res.success) { setError(res.error || 'Search failed.'); return; }
      setResults(res); setExpanded(null); setStep('search');
    });
  };

  const pickRate = (rateKey) => run('rate', async () => {
    const res = await api.hotelbedsCheckRate(rateKey);
    if (!res.success) { setError(res.error || 'This rate is no longer available. Please search again.'); return; }
    setRate(res); setStep('rate'); setUtr('');
    if (!payInfo || !payInfo.success) api.hotelbedsPaymentInfo().then(setPayInfo);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const doBook = (e) => {
    e.preventDefault();
    if (!/^[A-Za-z0-9]{6,22}$/.test(utr.replace(/\s+/g, ''))) {
      setError('Please pay with the UPI QR first, then enter the 12-digit UTR / transaction reference.');
      return;
    }
    run('book', async () => {
      const res = await api.hotelbedsBook({
        rate_key: rate.rate.rate_key,
        adults: form.adults, rooms: form.rooms,
        ...guest,
        utr,
      });
      if (!res.success) { setError(res.error || 'Booking failed.'); return; }
      setBooking(res); setCancelInfo(null); setStep('done');
      window.scrollTo({ top: 0, behavior: 'smooth' });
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

  const startOver = () => {
    setStep('search'); setRate(null); setBooking(null); setCancelInfo(null); setError('');
  };

  const notReady = status && !status.configured;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value }));
  const setG = (k) => (e) => setGuest((g) => ({ ...g, [k]: e.target.value }));

  return (
    <div style={{ minHeight: '100vh', background: '#f4f6fb' }}>
      <div style={{ background: '#0b1f3a', color: '#fff' }} className="py-3">
        <div className="container d-flex align-items-center justify-content-between gap-3 flex-wrap">
          <div className="d-flex align-items-center gap-3">
            <button type="button" className="btn btn-sm btn-outline-light" onClick={onNavigateHome}>
              <ArrowLeft size={16} /> Home
            </button>
            <div>
              <div className="fw-bold" style={{ fontSize: 18 }}>Hotelbeds booking flow — test</div>
              <div className="small opacity-75">Test environment: no real reservation, no charge</div>
            </div>
          </div>
          {status && (
            <div className="small text-end">
              <span className={`badge ${status.configured ? 'bg-success' : 'bg-danger'} me-2`}>
                {status.configured ? `Connected (${status.environment})` : 'Not set up'}
              </span>
              Requests today: <strong>{status.requests_used_today}</strong> / {status.daily_limit}
            </div>
          )}
        </div>
      </div>

      <div className="container py-4" style={{ maxWidth: 1100 }}>
        {notReady && (
          <div className="alert alert-warning">
            <strong>Hotelbeds is not set up yet.</strong>{' '}
            {!status.has_key && 'HOTELBEDS_API_KEY is missing. '}
            {!status.has_secret && 'HOTELBEDS_SECRET is missing. '}
            Add it to <code>backend/.env</code>, save, then reload this page.
          </div>
        )}
        {error && (
          <div className="alert alert-danger d-flex justify-content-between align-items-start">
            <span>{error}</span>
            <button type="button" className="btn-close" aria-label="Close" onClick={() => setError('')} />
          </div>
        )}

        {step === 'search' && (
          <>
            <form className="card border-0 shadow-sm mb-4" onSubmit={doSearch}>
              <div className="card-body row g-3 align-items-end">
                <div className="col-12 col-md-3">
                  <label className="form-label small fw-semibold"><CalendarDays size={14} /> Check-in</label>
                  <input type="date" className="form-control" min={addDays(1)} value={form.checkin} onChange={set('checkin')} required />
                </div>
                <div className="col-12 col-md-3">
                  <label className="form-label small fw-semibold"><CalendarDays size={14} /> Check-out</label>
                  <input type="date" className="form-control" min={form.checkin} value={form.checkout} onChange={set('checkout')} required />
                </div>
                <div className="col-6 col-md-2">
                  <label className="form-label small fw-semibold"><Users size={14} /> Adults</label>
                  <input type="number" className="form-control" min={1} max={4} value={form.adults} onChange={set('adults')} />
                </div>
                <div className="col-6 col-md-2">
                  <label className="form-label small fw-semibold"><BedDouble size={14} /> Rooms</label>
                  <input type="number" className="form-control" min={1} max={3} value={form.rooms} onChange={set('rooms')} />
                </div>
                <div className="col-12 col-md-2 d-grid">
                  <button type="submit" className="btn btn-primary" disabled={!!busy || notReady}>
                    {busy === 'search' ? <Loader2 size={16} className="spin" /> : <Search size={16} />} Search Goa
                  </button>
                </div>
              </div>
            </form>

            {results && (
              <>
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <h5 className="mb-0">{results.count} {results.count === 1 ? 'hotel' : 'hotels'} in Goa</h5>
                  {results.cached && <span className="small text-muted">Cached result (no request used)</span>}
                </div>
                {results.count === 0 && (
                  <div className="alert alert-info">Hotelbeds returned no hotels for these dates. Try other dates.</div>
                )}
                {results.hotels.map((h) => {
                  const open = expanded === h.code;
                  return (
                    <div key={h.code} className="card border-0 shadow-sm mb-3">
                      <div className="card-body">
                        <div className="d-flex justify-content-between gap-3 flex-wrap">
                          <div>
                            <div className="fw-bold" style={{ fontSize: 17 }}>{h.name}</div>
                            <div className="small text-muted d-flex align-items-center gap-2 flex-wrap">
                              {starsFrom(h.category) > 0 && (
                                <span className="text-warning">{Array.from({ length: starsFrom(h.category) }).map((_, i) => <Star key={i} size={13} fill="currentColor" />)}</span>
                              )}
                              <span>{h.category}</span>
                              <span><MapPin size={13} /> {[h.zone, h.destination].filter(Boolean).join(', ')}</span>
                            </div>
                          </div>
                          <div className="text-end">
                            <div className="small text-muted">from</div>
                            <div className="fw-bold" style={{ fontSize: 18 }}>{money(h.min_rate, h.currency)}</div>
                            <button type="button" className="btn btn-sm btn-outline-primary mt-1" onClick={() => setExpanded(open ? null : h.code)}>
                              {open ? 'Hide rooms' : `See rooms (${h.rooms.length})`}
                            </button>
                          </div>
                        </div>

                        {open && (
                          <div className="mt-3 border-top pt-3">
                            {h.rooms.map((r) => (
                              <div key={r.code} className="mb-3">
                                <div className="fw-semibold mb-1">{r.name}</div>
                                {r.rates.map((rt) => (
                                  <div key={rt.rate_key} className="d-flex justify-content-between align-items-center gap-2 flex-wrap bg-light rounded p-2 mb-2">
                                    <div className="small">
                                      <div><strong>{rt.board || 'Room'}</strong> · {rt.payment_type === 'AT_HOTEL' ? 'Pay at hotel' : 'Prepaid'}{rt.allotment != null ? ` · ${rt.allotment} left` : ''}</div>
                                      <div className="text-muted">
                                        {rt.cancellation.length ? `Fee applies from ${niceDate(rt.cancellation[0].from)}` : 'Cancellation policy at next step'}
                                      </div>
                                    </div>
                                    <div className="d-flex align-items-center gap-2">
                                      <strong>{money(rt.net, h.currency)}</strong>
                                      <button type="button" className="btn btn-sm btn-success" disabled={!!busy} onClick={() => pickRate(rt.rate_key)}>
                                        {busy === 'rate' ? <Loader2 size={14} className="spin" /> : 'Select'}
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </>
        )}

        {step === 'rate' && rate && (
          <div className="row g-4">
            <div className="col-12 col-lg-5">
              <div className="card border-0 shadow-sm">
                <div className="card-body">
                  <div className="small text-success fw-semibold mb-1"><CheckCircle2 size={14} /> Rate confirmed by Hotelbeds</div>
                  <div className="fw-bold" style={{ fontSize: 18 }}>{rate.hotel.name}</div>
                  <div className="small text-muted mb-2">{rate.hotel.category} · {[rate.hotel.zone, rate.hotel.destination].filter(Boolean).join(', ')}</div>
                  <div className="small mb-1"><strong>Room:</strong> {rate.room.name} · {rate.rate.board}</div>
                  <div className="small mb-1"><strong>Stay:</strong> {rate.check_in || form.checkin} → {rate.check_out || form.checkout}</div>
                  <div className="small mb-3"><strong>Guests:</strong> {form.adults} adult(s), {form.rooms} room(s)</div>
                  <div className="d-flex justify-content-between align-items-baseline border-top pt-2">
                    <span>Total</span>
                    <span className="fw-bold" style={{ fontSize: 20 }}>{money(rate.total_net, rate.currency)}</span>
                  </div>
                  <div className="small text-muted text-end">≈ {money(rate.total_inr, 'INR')}</div>
                  {rate.rate.taxes?.some((t) => !t.included) && (
                    <div className="small text-muted mt-1">
                      Not included, payable at hotel: {rate.rate.taxes.filter((t) => !t.included).map((t, i) => <span key={i}>{money(t.amount, t.currency)} </span>)}
                    </div>
                  )}
                  <div className="mt-3">
                    <div className="small fw-semibold mb-1">Cancellation policy</div>
                    <CancellationList items={rate.rate.cancellation} currency={rate.currency} />
                  </div>
                  {rate.rate.rate_comments && (
                    <div className="mt-3">
                      <div className="small fw-semibold mb-1">Important information</div>
                      <div className="small text-muted" style={{ whiteSpace: 'pre-line', maxHeight: 180, overflow: 'auto' }}>{rate.rate.rate_comments}</div>
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="col-12 col-lg-7">
              <form className="card border-0 shadow-sm" onSubmit={doBook}>
                <div className="card-body">
                  <h5 className="mb-3">Lead guest</h5>
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">First name</label>
                      <input className="form-control" value={guest.first_name} onChange={setG('first_name')} required maxLength={50} />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Last name</label>
                      <input className="form-control" value={guest.last_name} onChange={setG('last_name')} required maxLength={50} />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Mobile number</label>
                      <input className="form-control" inputMode="tel" value={guest.phone} onChange={setG('phone')} required placeholder="10-digit mobile" />
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Email (voucher is sent here)</label>
                      <input type="email" className="form-control" value={guest.email} onChange={setG('email')} placeholder="optional" />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Special request (optional)</label>
                      <input className="form-control" value={guest.remark} onChange={setG('remark')} maxLength={200} placeholder="e.g. late arrival" />
                    </div>
                  </div>
                  <h5 className="mt-4 mb-3">Payment</h5>
                  {payInfo && payInfo.success ? (
                    <StaticQRPaymentCard
                      amount={rate.total_inr}
                      upiId={payInfo.upi_id}
                      accountName={payInfo.account_name}
                      vendorName="WOW GOA"
                      qrImageUrl={payInfo.qr_image_url}
                      instructions={payInfo.instructions}
                      serviceTitle={rate.hotel.name}
                      paymentReference={utr}
                      onReferenceChange={setUtr}
                    />
                  ) : payInfo ? (
                    <div className="alert alert-warning small">{payInfo.error || 'UPI payment is not set up.'}</div>
                  ) : (
                    <div className="small text-muted mb-3"><Loader2 size={14} className="spin" /> Loading payment details…</div>
                  )}
                  <div className="alert alert-info small mt-3 mb-3">
                    The hotel is booked in the Hotelbeds <strong>test</strong> environment (no real room). The QR is WOW GOA's <strong>real</strong> UPI ID:
                    for testing you don't need to pay, just type any 12-digit number as the UTR. After booking, an admin approves or rejects the UTR.
                  </div>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-outline-secondary" onClick={startOver} disabled={!!busy}>Back to results</button>
                    <button type="submit" className="btn btn-success flex-grow-1" disabled={!!busy || !(payInfo && payInfo.success) || utr.trim().length < 6}>
                      {busy === 'book' ? <><Loader2 size={16} className="spin" /> Booking…</> : `I have paid · Confirm booking · ${money(rate.total_inr, 'INR')}`}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {step === 'done' && booking && (
          <div className="card border-0 shadow-sm mx-auto" style={{ maxWidth: 680 }}>
            <div className="card-body p-4">
              {cancelInfo ? (
                <div className="text-center mb-3">
                  <XCircle size={44} className="text-danger" />
                  <h4 className="mt-2 mb-0">Booking cancelled</h4>
                  <div className="small text-muted">Hotelbeds status: {cancelInfo.booking?.status || 'CANCELLED'}
                    {cancelInfo.booking?.cancellation_amount != null && ` · fee ${money(cancelInfo.booking.cancellation_amount, cancelInfo.booking.currency)}`}
                  </div>
                </div>
              ) : (
                <div className="text-center mb-3">
                  <CheckCircle2 size={44} className="text-success" />
                  <h4 className="mt-2 mb-0">Booking received</h4>
                  <div className="small text-muted">Hotelbeds status: {booking.booking.status} · Payment: {booking.payment?.status || 'Pending Verification'}</div>
                </div>
              )}
              {booking.warning && <div className="alert alert-warning small">{booking.warning}</div>}
              <table className="table table-sm small mb-3">
                <tbody>
                  <tr><th>WOW GOA booking ID</th><td>{booking.booking_id || '— (not saved)'}</td></tr>
                  <tr><th>Hotelbeds reference</th><td>{booking.booking.reference}</td></tr>
                  <tr><th>Hotel</th><td>{booking.booking.hotel_name} {booking.booking.category && `(${booking.booking.category})`}</td></tr>
                  <tr><th>Room</th><td>{booking.booking.room_names.join(', ')} · {booking.booking.board}</td></tr>
                  <tr><th>Stay</th><td>{booking.booking.check_in} → {booking.booking.check_out}</td></tr>
                  <tr><th>Lead guest</th><td>{booking.booking.holder}</td></tr>
                  <tr><th>Total</th><td>{money(booking.booking.total_net, booking.booking.currency)} (≈ {money(booking.total_inr, 'INR')})</td></tr>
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
                <button type="button" className="btn btn-outline-primary flex-grow-1" onClick={startOver} disabled={!!busy}>New search</button>
                {!cancelInfo && booking.booking_id && (
                  <button type="button" className="btn btn-outline-danger flex-grow-1" onClick={doCancel} disabled={!!busy}>
                    {busy === 'cancel' ? <><Loader2 size={16} className="spin" /> Cancelling…</> : 'Cancel test booking'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <style>{`.spin{animation:hbspin 1s linear infinite}@keyframes hbspin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}
