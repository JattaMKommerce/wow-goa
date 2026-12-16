import React, { useEffect, useState } from 'react';
import { ChevronRight, ImageOff, Loader2, MapPin, Star, Zap } from 'lucide-react';
import * as api from '../../services/api';
import LiteApiHotelModal from './LiteApiHotelModal';
import { money, nightsBetween, shortDate } from '../hotelbeds/hotelbedsUi';

const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const todayStr = () => ymd(new Date());
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const PAGE = 12;

/**
 * Hotels page: Goa hotels with live prices from Nuitee (LiteAPI). Renders nothing unless
 * LITEAPI_KEY is set in backend/.env. Uses the dates picked on the page; if none are picked
 * it shows prices for sample dates (7 days from today, 2 nights) and says so.
 */
export default function LiteApiHotelsSection({ checkin, checkout, adults = 2 }) {
  const [enabled, setEnabled] = useState(null);
  const [canBook, setCanBook] = useState(false);
  const [state, setState] = useState({ loading: false, error: '', hotels: [], query: null });
  const [shown, setShown] = useState(PAGE);
  const [openHotel, setOpenHotel] = useState(null);

  const adultsN = Math.min(6, Math.max(1, Number(adults) || 2));
  const picked = /^\d{4}-\d{2}-\d{2}$/.test(checkin || '') && /^\d{4}-\d{2}-\d{2}$/.test(checkout || '')
    && checkin >= todayStr() && checkout > checkin;
  const ci = picked ? checkin : addDays(7);
  const co = picked ? checkout : addDays(9);

  useEffect(() => {
    let cancelled = false;
    api.liteapiStatus().then((s) => {
      if (cancelled) return;
      setEnabled(Boolean(s && s.success && s.configured));
      setCanBook(Boolean(s && s.success && s.booking_enabled));
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const query = { checkin: ci, checkout: co, adults: adultsN };
    setState((s) => ({ ...s, loading: true, error: '' }));
    setShown(PAGE);
    api.liteapiSearch(query).then((res) => {
      if (cancelled) return;
      if (!res.success) setState({ loading: false, error: res.error || 'Could not load hotels.', hotels: [], query });
      else setState({ loading: false, error: '', hotels: res.hotels || [], query });
    });
    return () => { cancelled = true; };
  }, [enabled, ci, co, adultsN]);

  if (!enabled) return null;
  const nights = nightsBetween(ci, co);
  const list = state.hotels.slice(0, shown);

  return (
    <section className="mt-5">
      <div className="d-flex align-items-end justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle mb-2">
            <Zap size={12} className="me-1" />Live prices · Nuitee
          </span>
          <h3 className="fw-bold mb-0 font-heading">Goa Hotels — Live Prices</h3>
          <div className="small text-muted">
            Prices for {shortDate(ci)} → {shortDate(co)} · {nights} night{nights === 1 ? '' : 's'} · {adultsN} adult{adultsN === 1 ? '' : 's'}
            {!picked && <> · <em>sample dates — pick your dates in the search above</em></>}
          </div>
        </div>
        {!state.loading && state.hotels.length > 0 && (
          <div className="small text-muted">{state.hotels.length} hotels</div>
        )}
      </div>

      {state.loading && (
        <div className="text-center text-muted py-5 border rounded-4 bg-light">
          <Loader2 size={22} className="la-spin" /> <span className="ms-2">Loading hotels and live prices…</span>
        </div>
      )}
      {!state.loading && state.error && <div className="alert alert-warning small">{state.error}</div>}
      {!state.loading && !state.error && state.query && state.hotels.length === 0 && (
        <div className="alert alert-light border small">No hotels found. Try other dates.</div>
      )}

      {!state.loading && list.length > 0 && (
        <div className="row g-4">
          {list.map((h) => {
            const perNight = h.min_total && nights > 0 ? Math.round(h.min_total / nights) : null;
            return (
              <div key={h.id} className="col-12 col-md-6 col-xl-4">
                <div className="card h-100 border-0 shadow-sm rounded-4 overflow-hidden">
                  <div className="position-relative bg-light" style={{ height: 200 }}>
                    {h.photo ? (
                      <img src={h.photo} alt={h.name} loading="lazy" className="w-100 h-100" style={{ objectFit: 'cover' }}
                        onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    ) : (
                      <div className="w-100 h-100 d-flex align-items-center justify-content-center text-muted"><ImageOff size={28} /></div>
                    )}
                    {h.rating ? (
                      <span className="position-absolute top-0 end-0 m-2 badge rounded-pill bg-success">
                        {Number(h.rating).toFixed(1)}{h.review_count ? ` · ${h.review_count} reviews` : ''}
                      </span>
                    ) : null}
                  </div>
                  <div className="card-body d-flex flex-column">
                    {h.stars > 0 && <div className="text-warning mb-1">{Array.from({ length: Math.min(5, h.stars) }).map((_, i) => <Star key={i} size={13} fill="currentColor" />)}</div>}
                    <h6 className="fw-bold mb-1">{h.name}</h6>
                    {h.address && <div className="small text-muted mb-2"><MapPin size={13} /> {h.address}</div>}
                    <div className="small text-muted mb-3">
                      {h.room_count > 0
                        ? <>{h.room_count} room option{h.room_count === 1 ? '' : 's'}{h.refundable_available ? ' · free cancellation available' : ''}</>
                        : 'No rooms free on these dates'}
                    </div>
                    <div className="mt-auto d-flex align-items-end justify-content-between gap-2">
                      <div>
                        {h.min_total ? (
                          <>
                            <div className="text-muted" style={{ fontSize: 11 }}>STARTING FROM</div>
                            <div className="fw-bold" style={{ fontSize: 20 }}>
                              {money(perNight ?? h.min_total, h.currency || 'INR')}
                              <span className="text-muted fw-normal" style={{ fontSize: 12 }}>{perNight ? ' / night' : ''}</span>
                            </div>
                            {perNight && nights > 1 && <div className="text-muted" style={{ fontSize: 11 }}>{money(h.min_total, h.currency || 'INR')} total</div>}
                          </>
                        ) : <div className="text-muted small">Sold out for these dates</div>}
                      </div>
                      <button type="button" className="btn btn-warning fw-semibold rounded-pill px-3" onClick={() => setOpenHotel(h)}>
                        {canBook ? 'View & Book' : 'View Hotel'} <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!state.loading && state.hotels.length > shown && (
        <div className="text-center mt-4">
          <button type="button" className="btn btn-outline-dark rounded-pill px-4" onClick={() => setShown((n) => n + PAGE)}>
            Show more hotels ({state.hotels.length - shown} more)
          </button>
        </div>
      )}

      {openHotel && state.query && (
        <LiteApiHotelModal hotel={openHotel} query={state.query} bookingEnabled={canBook} onClose={() => setOpenHotel(null)} />
      )}
      <style>{`.la-spin{animation:laspin 1s linear infinite}@keyframes laspin{to{transform:rotate(360deg)}}`}</style>
    </section>
  );
}
