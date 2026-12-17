import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ArrowLeft, Briefcase, CheckCircle2, Clock, Loader2, Plane, X, XCircle } from 'lucide-react';
import * as api from '../../services/api';
import { useScrollLock } from '../../utils/scrollLock';
import StaticQRPaymentCard from '../common/StaticQRPaymentCard';
import { money, shortDate } from '../hotelbeds/hotelbedsUi';
import { dayShift, dur, hhmm, paxText } from './flightUi';

const blankTraveller = (type) => ({ type, title: 'MR', first_name: '', last_name: '', birthday: '', gender: 'M', nationality: 'IN', document_number: '', document_expiry: '' });
const TYPE_LABEL = { ADT: 'Adult', CHD: 'Child', INF: 'Infant' };
const TITLES = { ADT: [['MR', 'Mr'], ['MRS', 'Mrs'], ['MS', 'Ms']], CHD: [['MR', 'Master'], ['MISS', 'Miss']], INF: [['MR', 'Master'], ['MISS', 'Miss']] };
const travellerList = (q) => [
  ...Array.from({ length: q.adults || 1 }, () => blankTraveller('ADT')),
  ...Array.from({ length: q.children || 0 }, () => blankTraveller('CHD')),
  ...Array.from({ length: q.infants || 0 }, () => blankTraveller('INF')),
];

function Segments({ segments }) {
  return (
    <div>
      {['OUTBOUND', 'INBOUND'].map((dir) => {
        const segs = segments.filter((s) => s.direction === dir);
        if (!segs.length) return null;
        return (
          <div key={dir} className="mb-3">
            <div className="small fw-bold text-uppercase text-muted mb-2">{dir === 'OUTBOUND' ? 'Onward' : 'Return'} · {shortDate(String(segs[0].depart).slice(0, 10))}</div>
            {segs.map((s, i) => (
              <React.Fragment key={`${s.flight_no}-${i}`}>
                {i > 0 && (
                  <div className="small text-warning ms-4 my-1"><Clock size={12} className="me-1" />Change at {s.from} · wait {dur(Math.round((new Date(s.depart) - new Date(segs[i - 1].arrive)) / 60000))}</div>
                )}
                <div className="d-flex align-items-center gap-3 border rounded-3 p-2 px-3">
                  {s.logo ? <img src={s.logo} alt="" width={26} height={26} style={{ objectFit: 'contain' }} onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Plane size={20} className="text-muted" />}
                  <div className="small flex-grow-1">
                    <div className="fw-semibold">{s.airline} · {s.flight_no}{s.operated_by ? <span className="text-muted fw-normal"> (operated by {s.operated_by})</span> : null}</div>
                    <div>
                      <strong>{hhmm(s.depart)}</strong> {s.from}{s.from_name ? <span className="text-muted"> {s.from_name}</span> : null}
                      {' → '}
                      <strong>{hhmm(s.arrive)}</strong><sup className="text-danger">{dayShift(s.depart, s.arrive)}</sup> {s.to}{s.to_name ? <span className="text-muted"> {s.to_name}</span> : null}
                    </div>
                  </div>
                  <div className="small text-muted">{dur(s.minutes)}</div>
                </div>
              </React.Fragment>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Nuitee (LiteAPI) flight popup: trip + fare options -> price check (verify)
 * -> travellers + contact (fare held) -> extras: bags + seats -> UPI QR/UTR -> booked (-> optional cancel).
 */
export default function LiteApiFlightModal({ journey, query, bookingEnabled = false, demo = false, onClose }) {
  useScrollLock(true, 'liteapi-flight');
  const [step, setStep] = useState('fares'); // fares | travellers | extras | pay | done
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ver, setVer] = useState(null); // { verify, total_inr, environment }
  const [payInfo, setPayInfo] = useState(null);
  const [pax, setPax] = useState(() => travellerList(query));
  const [hold, setHold] = useState(null); // prebook result: { prebook, passengers, bags, seats, segments, total_inr }
  const [picks, setPicks] = useState({}); // `${passengerIndex}|bag|${segment}` or `${passengerIndex}|seat|${segment}` -> service id
  const [total, setTotal] = useState(null); // { total_inr, extras_inr }
  const [contact, setContact] = useState({ first_name: '', last_name: '', phone: '', email: '' });
  const [utr, setUtr] = useState('');
  const [booking, setBooking] = useState(null);
  const [cancelInfo, setCancelInfo] = useState(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const run = async (label, fn) => {
    setBusy(label); setError('');
    try { return await fn(); } finally { setBusy(''); }
  };

  const pickFare = (offer) => run('fare:' + offer.offer_id, async () => {
    const res = await api.liteapiFlightVerify(offer.offer_id);
    if (!res.success) { setError(res.error || 'This fare is no longer available. Please search again.'); return; }
    setVer(res); setUtr(''); setHold(null); setPicks({}); setTotal(null); setStep('travellers');
    if (!payInfo || !payInfo.success) api.liteapiPaymentInfo().then(setPayInfo);
  });

  const doHold = (e) => {
    e.preventDefault();
    run('hold', async () => {
      const res = await api.liteapiFlightPrebook({ offer_id: ver.verify.offer_id, passengers: pax, ...contact });
      if (!res.success) { setError(res.error || 'Could not hold this fare.'); return; }
      setHold(res); setPicks({}); setTotal({ total_inr: res.total_inr, extras_inr: 0 });
      setStep((res.bags && res.bags.length) || (res.seats && res.seats.length) ? 'extras' : 'pay');
    });
  };

  const applyExtras = () => run('extras', async () => {
    const selections = Object.entries(picks).filter(([, id]) => id).map(([k, id]) => ({ passenger_index: Number(k.split('|')[0]), service_id: id }));
    if (selections.length === 0 && (!total || !total.extras_inr)) { setStep('pay'); return; }
    const res = await api.liteapiFlightServices({ prebook_id: hold.prebook.prebook_id, selections });
    if (!res.success) { setError(res.error || 'Could not add the extras.'); return; }
    setTotal({ total_inr: res.total_inr, extras_inr: res.extras_inr });
    setStep('pay');
  });

  const setP = (i, k) => (e) => setPax((list) => list.map((p, j) => (j === i ? { ...p, [k]: e.target.value } : p)));
  const setC = (k) => (e) => setContact((c) => ({ ...c, [k]: e.target.value }));
  const copyFirst = () => setContact((c) => ({ ...c, first_name: pax[0].first_name, last_name: pax[0].last_name }));
  const setPick = (k) => (e) => setPicks((m) => ({ ...m, [k]: e.target.value }));
  const extrasSum = () => {
    if (!hold) return 0;
    const byId = {};
    [...(hold.bags || []), ...(hold.seats || [])].forEach((x) => { byId[x.id] = x; });
    return Object.values(picks).reduce((s, id) => s + (id && byId[id] ? byId[id].price : 0), 0);
  };
  const seatTakenBy = (id, k) => Object.entries(picks).some(([k2, v]) => v === id && k2 !== k);

  const doBook = (e) => {
    e.preventDefault();
    if (!demo && !/^[A-Za-z0-9]{6,22}$/.test(utr.replace(/\s+/g, ''))) {
      setError('Please pay with the UPI QR first, then enter the 12-digit UTR / transaction reference.');
      return;
    }
    run('book', async () => {
      const res = await api.liteapiFlightBook({ prebook_id: hold.prebook.prebook_id, utr: demo ? 'DEMOBOOKING' : utr });
      if (!res.success) { setError(res.error || 'Booking failed.'); return; }
      setBooking(res); setCancelInfo(null); setStep('done');
    });
  };

  const doCancel = () => {
    if (!window.confirm('Cancel this flight booking? Airline cancellation charges may apply.')) return;
    run('cancel', async () => {
      const res = await api.liteapiFlightCancel(booking.booking_id, booking.booking.reference);
      if (!res.success) { setError(res.error || 'Cancellation failed.'); return; }
      setCancelInfo(res);
    });
  };

  const v = ver && ver.verify;
  const vj = v && v.journey;
  const docRequired = Boolean(v && v.document_required);
  const title = `${query.from} → ${query.to}${query.return_date ? ` → ${query.from}` : ''}`;
  const backTo = { travellers: 'fares', extras: 'travellers', pay: hold && ((hold.bags || []).length || (hold.seats || []).length) ? 'extras' : 'travellers' }[step];
  const totalInr = total ? total.total_inr : (ver ? ver.total_inr : 0);

  return createPortal(
    <div className="position-fixed d-flex align-items-center justify-content-center p-2 p-md-4"
      style={{ inset: 0, zIndex: 100000, background: 'rgba(15,23,42,0.7)' }} role="dialog" aria-modal="true" aria-label={title}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="bg-white rounded-4 shadow-lg w-100 d-flex flex-column" style={{ maxWidth: 980, maxHeight: '94vh' }}>
        <div className="d-flex align-items-start justify-content-between gap-3 p-3 p-md-4 border-bottom">
          <div className="d-flex align-items-start gap-2">
            {backTo && (
              <button type="button" className="btn btn-light border rounded-circle p-2" onClick={() => { setStep(backTo); setError(''); }} disabled={!!busy} aria-label="Back"><ArrowLeft size={18} /></button>
            )}
            <div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <h5 className="fw-bold mb-0">{title}</h5>
                {query.environment === 'test' && <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle">Nuitee test</span>}
              </div>
              <div className="small text-muted mt-1">{shortDate(query.date)}{query.return_date ? ` – ${shortDate(query.return_date)}` : ''} · {paxText(query)}</div>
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

{demo && step !== 'done' && (
            <div className="alert alert-warning small py-2 mb-3"><strong>DEMO MODE:</strong> this is a test of the booking flow. Nothing is booked with the airline and no payment is taken.</div>
          )}
          {step === 'fares' && (
            <>
              <Segments segments={journey.segments} />
              <h6 className="fw-bold mt-2 mb-2">Choose a fare</h6>
              {journey.offers.map((o) => (
                <div key={o.offer_id} className="border rounded-3 p-3 mb-2 d-flex justify-content-between align-items-center gap-3 flex-wrap">
                  <div className="small">
                    <div className="fw-semibold">{o.fare_family || 'Standard fare'}</div>
                    <div className="text-muted"><Briefcase size={12} className="me-1" />{o.checked_kg ? `${o.checked_kg} kg check-in` : 'No check-in bag'}{o.cabin_kg ? ` · ${o.cabin_kg} kg cabin` : ''}</div>
                    <div className={o.refundable ? 'text-success' : 'text-danger'}>{o.refundable ? 'Refundable' : 'Non-refundable'}{o.changeable ? ' · date change allowed' : ''}</div>
                    {o.terms.length > 0 && <div className="text-muted">{o.terms.join(' · ')}</div>}
                  </div>
                  <div className="d-flex align-items-center gap-3">
                    <div className="text-end">
                      <div className="fw-bold fs-5">{money(o.price, o.currency || 'INR')}</div>
                      {o.taxes > 0 && <div className="text-muted" style={{ fontSize: 11 }}>incl. {money(o.taxes, o.currency || 'INR')} taxes &amp; fees</div>}
                    </div>
                    {bookingEnabled && (
                      <button type="button" className="btn btn-warning fw-semibold rounded-pill px-3" disabled={!!busy} onClick={() => pickFare(o)}>
                        {busy === 'fare:' + o.offer_id ? <Loader2 size={16} className="la-spin" /> : 'Book'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {!bookingEnabled && <div className="alert alert-info small mt-3 mb-0">Online booking for these flights is coming soon. To book now, please contact WOW GOA.</div>}
            </>
          )}

          {step === 'travellers' && vj && (
            <div className="row g-4">
              <div className="col-12 col-lg-5">
                <div className="border rounded-3 p-3">
                  <div className="small text-success fw-semibold mb-2"><CheckCircle2 size={14} /> Fare confirmed by Nuitee</div>
                  {(v.price_changed || v.fare_changed || v.messages.length > 0) && (
                    <div className="alert alert-warning small py-2">
                      <AlertTriangle size={14} className="me-1" />
                      {v.price_changed && 'The price changed since the search. '}{v.fare_changed && 'The fare rules changed. '}{v.messages.join(' ')}
                    </div>
                  )}
                  <Segments segments={vj.segments} />
                  <div className="small mb-1"><strong>Fare:</strong> {vj.fare_family || 'Standard'} · {vj.checked_kg ? `${vj.checked_kg} kg check-in` : 'no check-in bag'}{vj.cabin_kg ? ` · ${vj.cabin_kg} kg cabin` : ''}</div>
                  <div className={`small mb-2 ${vj.refundable ? 'text-success' : 'text-danger'}`}>{vj.refundable ? 'Refundable (airline fee may apply)' : 'Non-refundable'}</div>
                  {total && total.extras_inr > 0 && (
                    <div className="d-flex justify-content-between small border-top pt-2"><span>Extras (bags / seats)</span><span>{money(total.extras_inr, 'INR')}</span></div>
                  )}
                  <div className="d-flex justify-content-between align-items-baseline border-top pt-2">
                    <span>Total to pay ({paxText(query)})</span>
                    <span className="fw-bold" style={{ fontSize: 20 }}>{money(totalInr, 'INR')}</span>
                  </div>
                </div>
              </div>
              <div className="col-12 col-lg-7">
                <form onSubmit={doHold}>
                  <h6 className="fw-bold mb-1">Travellers</h6>
                  <div className="small text-muted mb-2">Names exactly as on the ID{docRequired ? ' / passport' : ''}. Age on the travel date: adult 12+, child 2–11, infant under 2.</div>
                  {pax.map((p, i) => (
                    <div key={i} className="border rounded-3 p-2 mb-2">
                      <div className="small fw-semibold mb-1">{TYPE_LABEL[p.type]} {pax.slice(0, i + 1).filter((x) => x.type === p.type).length}</div>
                      <div className="row g-2">
                        <div className="col-4 col-md-2">
                          <select className="form-select form-select-sm" value={p.title} onChange={setP(i, 'title')}>
                            {TITLES[p.type].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </select>
                        </div>
                        <div className="col-8 col-md-5"><input className="form-control form-control-sm" placeholder="First name" value={p.first_name} onChange={setP(i, 'first_name')} required maxLength={40} /></div>
                        <div className="col-12 col-md-5"><input className="form-control form-control-sm" placeholder="Last name" value={p.last_name} onChange={setP(i, 'last_name')} required maxLength={40} /></div>
                        <div className="col-6 col-md-4">
                          <label className="small text-muted">Date of birth</label>
                          <input type="date" className="form-control form-control-sm" value={p.birthday} onChange={setP(i, 'birthday')} required />
                        </div>
                        <div className="col-6 col-md-4">
                          <label className="small text-muted">Gender</label>
                          <select className="form-select form-select-sm" value={p.gender} onChange={setP(i, 'gender')}><option value="M">Male</option><option value="F">Female</option></select>
                        </div>
                        <div className="col-12 col-md-4">
                          <label className="small text-muted">Nationality</label>
                          <select className="form-select form-select-sm" value={p.nationality} onChange={setP(i, 'nationality')}>
                            <option value="IN">Indian</option><option value="GB">British</option><option value="US">American</option><option value="RU">Russian</option><option value="DE">German</option><option value="AE">Emirati</option>
                          </select>
                        </div>
                        {docRequired && (
                          <>
                            <div className="col-6"><input className="form-control form-control-sm" placeholder="Passport number" value={p.document_number} onChange={setP(i, 'document_number')} required maxLength={15} /></div>
                            <div className="col-6"><label className="small text-muted">Passport expiry</label><input type="date" className="form-control form-control-sm" value={p.document_expiry} onChange={setP(i, 'document_expiry')} required /></div>
                          </>
                        )}
                      </div>
                    </div>
                  ))}

                  <div className="d-flex justify-content-between align-items-center mt-3 mb-2">
                    <h6 className="fw-bold mb-0">Contact</h6>
                    <button type="button" className="btn btn-link btn-sm p-0" onClick={copyFirst}>Same as adult 1</button>
                  </div>
                  <div className="row g-2">
                    <div className="col-md-6"><input className="form-control" placeholder="First name" value={contact.first_name} onChange={setC('first_name')} required maxLength={40} /></div>
                    <div className="col-md-6"><input className="form-control" placeholder="Last name" value={contact.last_name} onChange={setC('last_name')} required maxLength={40} /></div>
                    <div className="col-md-6"><input className="form-control" inputMode="tel" placeholder="10-digit mobile number" value={contact.phone} onChange={setC('phone')} required /></div>
                    <div className="col-md-6"><input type="email" className="form-control" placeholder="Email (ticket details sent here)" value={contact.email} onChange={setC('email')} required /></div>
                  </div>
                  {ver.environment === 'test' && (
                    <div className="alert alert-info small py-2 mt-3 mb-0">Test system: Nuitee refuses obvious test names like "Test" or "Demo" and numbers like 9000000000 — use a normal-looking name and number.</div>
                  )}
                  <button type="submit" className="btn btn-warning w-100 fw-semibold py-2 mt-3" disabled={!!busy}>
                    {busy === 'hold' ? <><Loader2 size={16} className="la-spin" /> Holding the fare…</> : 'Continue to extras & payment'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {step === 'extras' && hold && (
            <div>
              <h6 className="fw-bold mb-1">Extras (optional)</h6>
              <div className="small text-muted mb-3">Add check-in bags or choose seats. Skip to get a free seat at check-in. Infants travel on an adult's lap.</div>
              {Object.entries(hold.segments || {}).map(([segKey, segLabel]) => (
                <div key={segKey} className="border rounded-3 p-3 mb-3">
                  <div className="fw-semibold mb-2"><Plane size={14} className="me-1" />{segLabel}</div>
                  {hold.passengers.map((p, pi) => {
                    if (p.type === 'INF') return null;
                    const bags = (hold.bags || []).filter((b) => b.segment === segKey && (b.pax_type === 'ALL' || b.pax_type === p.type));
                    const seats = (hold.seats || []).filter((x) => x.segment === segKey && (x.pax_type === 'ALL' || x.pax_type === p.type) && !(p.type === 'CHD' && x.restrictions.includes('no_child')));
                    const bk = `${pi}|bag|${segKey}`; const sk = `${pi}|seat|${segKey}`;
                    return (
                      <div key={pi} className="row g-2 align-items-center mb-2">
                        <div className="col-12 col-md-3 small fw-semibold">{p.first_name} {p.last_name} <span className="text-muted fw-normal">({TYPE_LABEL[p.type]})</span></div>
                        <div className="col-6 col-md-4">
                          <select className="form-select form-select-sm" value={picks[bk] || ''} onChange={setPick(bk)} disabled={!bags.length}>
                            <option value="">{bags.length ? 'No extra bag' : 'No extra bags offered'}</option>
                            {bags.map((b) => <option key={b.id} value={b.id}>{b.label} · {money(b.price, 'INR')}</option>)}
                          </select>
                        </div>
                        <div className="col-6 col-md-5">
                          <select className="form-select form-select-sm" value={picks[sk] || ''} onChange={setPick(sk)} disabled={!seats.length}>
                            <option value="">{seats.length ? 'Any seat (free, at check-in)' : 'Seat choice not offered'}</option>
                            {seats.map((x) => (
                              <option key={x.id} value={x.id} disabled={seatTakenBy(x.id, sk)}>
                                {x.label}{x.position ? ` · ${x.position}` : ''}{x.kind ? ` · ${x.kind}` : ''} · {x.price > 0 ? money(x.price, 'INR') : 'free'}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
              <div className="d-flex justify-content-between align-items-center border-top pt-3">
                <div className="small">Extras chosen: <strong>{money(extrasSum(), 'INR')}</strong><span className="text-muted"> (final total confirmed by Nuitee on the next step)</span></div>
                <button type="button" className="btn btn-warning fw-semibold rounded-pill px-4" disabled={!!busy} onClick={applyExtras}>
                  {busy === 'extras' ? <Loader2 size={16} className="la-spin" /> : 'Continue to payment'}
                </button>
              </div>
            </div>
          )}

          {step === 'pay' && vj && hold && (
            <div className="row g-4">
              <div className="col-12 col-lg-5">
                <div className="border rounded-3 p-3">
                  <div className="small text-success fw-semibold mb-2"><CheckCircle2 size={14} /> Fare confirmed by Nuitee</div>
                  {(v.price_changed || v.fare_changed || v.messages.length > 0) && (
                    <div className="alert alert-warning small py-2">
                      <AlertTriangle size={14} className="me-1" />
                      {v.price_changed && 'The price changed since the search. '}{v.fare_changed && 'The fare rules changed. '}{v.messages.join(' ')}
                    </div>
                  )}
                  <Segments segments={vj.segments} />
                  <div className="small mb-1"><strong>Fare:</strong> {vj.fare_family || 'Standard'} · {vj.checked_kg ? `${vj.checked_kg} kg check-in` : 'no check-in bag'}{vj.cabin_kg ? ` · ${vj.cabin_kg} kg cabin` : ''}</div>
                  <div className={`small mb-2 ${vj.refundable ? 'text-success' : 'text-danger'}`}>{vj.refundable ? 'Refundable (airline fee may apply)' : 'Non-refundable'}</div>
                  {total && total.extras_inr > 0 && (
                    <div className="d-flex justify-content-between small border-top pt-2"><span>Extras (bags / seats)</span><span>{money(total.extras_inr, 'INR')}</span></div>
                  )}
                  <div className="d-flex justify-content-between align-items-baseline border-top pt-2">
                    <span>Total to pay ({paxText(query)})</span>
                    <span className="fw-bold" style={{ fontSize: 20 }}>{money(totalInr, 'INR')}</span>
                  </div>
                </div>
              </div>
              <div className="col-12 col-lg-7">
                <form onSubmit={doBook}>
                  <h6 className="fw-bold mb-2">Travellers</h6>
                  <ul className="small mb-3 ps-3">
                    {hold.passengers.map((p, i) => <li key={i}>{p.title} {p.first_name} {p.last_name} <span className="text-muted">({TYPE_LABEL[p.type]})</span></li>)}
                  </ul>
                  <h6 className="fw-bold mb-3">Payment</h6>
                  {demo ? (
                    <div className="alert alert-warning small">
                      <strong>Demo booking: no payment needed.</strong> This website is in test mode, so the flight is <strong>not really booked</strong> and nothing is charged. Do not pay anything. Your demo voucher will be emailed.
                    </div>
                  ) : payInfo && payInfo.success ? (
                    <StaticQRPaymentCard amount={totalInr} upiId={payInfo.upi_id} accountName={payInfo.account_name} vendorName="WOW GOA"
                      qrImageUrl={payInfo.qr_image_url} instructions={payInfo.instructions} serviceTitle={`Flight ${title}`}
                      paymentReference={utr} onReferenceChange={setUtr} />
                  ) : payInfo ? (
                    <div className="alert alert-warning small">{payInfo.error || 'UPI payment is not set up.'}</div>
                  ) : (
                    <div className="small text-muted mb-3"><Loader2 size={14} className="la-spin" /> Loading payment details…</div>
                  )}
                  {ver.environment === 'test' && (
                    <div className="alert alert-info small py-2">Test booking: made in the Nuitee <strong>test</strong> system (no real ticket, no charge). Type any 12-digit number as the UTR.</div>
                  )}
                  <button type="submit" className="btn btn-success w-100 fw-semibold py-2" disabled={!!busy || (!demo && (!(payInfo && payInfo.success) || utr.trim().length < 6))}>
                    {busy === 'book' ? <><Loader2 size={16} className="la-spin" /> Booking… (up to 30 seconds)</> : demo ? `Confirm DEMO booking (no payment) · ${money(totalInr, 'INR')}` : `I have paid · Confirm booking · ${money(totalInr, 'INR')}`}
                  </button>
                </form>
              </div>
            </div>
          )}

{step === 'done' && booking && demo && (
            <div className="alert alert-warning fw-semibold small mb-3">DEMO BOOKING - NOT VALID FOR TRAVEL. This was a test of the booking flow; nothing was booked and no payment was taken.</div>
          )}
          {step === 'done' && booking && (
            <div className="mx-auto" style={{ maxWidth: 680 }}>
              <div className="text-center mb-3">
                {cancelInfo && cancelInfo.cancel?.final ? <XCircle size={44} className="text-danger" /> : <CheckCircle2 size={44} className="text-success" />}
                <h4 className="mt-2 mb-0">
                  {cancelInfo ? (cancelInfo.cancel?.final ? 'Booking cancelled' : 'Cancellation requested') : 'Booking received'}
                </h4>
                <div className="small text-muted">
                  Nuitee: {cancelInfo ? cancelInfo.cancel?.status : (booking.booking.status || '').replace(/_/g, ' ')}
                  {!cancelInfo && ` · Payment: ${booking.payment?.status || 'Pending Verification'}`}
                </div>
              </div>
              {booking.warning && <div className="alert alert-warning small">{booking.warning}</div>}
              {cancelInfo && !cancelInfo.cancel?.final && (
                <div className="alert alert-info small">The airline is processing the cancellation. WOW GOA will update you when it is final.</div>
              )}
              <table className="table table-sm small mb-3">
                <tbody>
                  <tr><th>Booking ID</th><td>{booking.booking_id || '— (not saved)'}</td></tr>
                  <tr><th>Nuitee reference</th><td>{booking.booking.booking_ref || booking.booking.reference}</td></tr>
                  <tr><th>Airline PNR</th><td>{booking.booking.pnr || 'Will be shared once the airline issues the ticket'}</td></tr>
                  <tr><th>Trip</th><td>{booking.booking.route}</td></tr>
                  {booking.extras && booking.extras.length > 0 && (
                    <tr><th>Extras</th><td>{booking.extras.map((x, i) => <div key={i}>{x.label} · {x.segment}</div>)}</td></tr>
                  )}
                  <tr><th>Total</th><td>{money(booking.total_inr, 'INR')}</td></tr>
                  <tr><th>Payment</th><td>{booking.payment ? `${booking.payment.method} · UTR ${booking.payment.utr} · ${booking.payment.status}` : '—'}</td></tr>
                  <tr><th>Email</th><td>{booking.voucher_email === 'sent' ? 'Sent' : booking.voucher_email === 'failed' ? 'Failed to send' : 'Not sent'}</td></tr>
                  {cancelInfo && cancelInfo.cancel && cancelInfo.cancel.refund_amount != null && (
                    <tr><th>Refund</th><td>{money(cancelInfo.cancel.refund_amount, cancelInfo.cancel.currency || 'INR')}{cancelInfo.cancel.cancellation_fee ? ` (fee ${money(cancelInfo.cancel.cancellation_fee, cancelInfo.cancel.currency || 'INR')})` : ''}</td></tr>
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
