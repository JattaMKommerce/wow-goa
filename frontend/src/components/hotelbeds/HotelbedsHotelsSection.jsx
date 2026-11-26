import React, { useEffect, useState } from 'react';
import { ChevronRight, ImageOff, Loader2, MapPin, Star, Zap } from 'lucide-react';
import * as api from '../../services/api';
import HotelbedsBookingModal from './HotelbedsBookingModal';
import { money, nightsBetween, shortDate, starsFrom } from './hotelbedsUi';

const todayStr = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/**
 * Hotels page: extra Goa hotels with live rates from Hotelbeds (TEST environment).
 * Renders nothing unless the backend has Hotelbeds configured (backend/.env), so the live
 * site without keys is unaffected. One search per date change (cached 5 min on the server).
 */
export default function HotelbedsHotelsSection({ checkin, checkout, adults = 2 }) {
  const [enabled, setEnabled] = useState(null);
  const [state, setState] = useState({ loading: false, error: '', hotels: [], query: null });
  const [openHotel, setOpenHotel] = useState(null);

  const adultsN = Math.min(4, Math.max(1, Number(adults) || 2));
  const validDates = /^\d{4}-\d{2}-\d{2}$/.test(checkin || '') && /^\d{4}-\d{2}-\d{2}$/.test(checkout || '')
    && checkin >= todayStr() && checkout > checkin;

  useEffect(() => {
    let cancelled = false;
    api.hotelbedsStatus().then((s) => { if (!cancelled) setEnabled(Boolean(s && s.success && s.configured)); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!enabled || !validDates) return undefined;
    let cancelled = false;
    const query = { checkin, checkout, adults: adultsN, rooms: 1 };
    setState((s) => ({ ...s, loading: true, error: '' }));
    api.hotelbedsSearch({ ...query, with_content: 1 }).then((res) => {
      if (cancelled) return;
      if (!res.success) setState({ loading: false, error: res.error || 'Could not load live rates.', hotels: [], query });
      else setState({ loading: false, error: '', hotels: res.hotels || [], query });
    });
    return () => { cancelled = true; };
  }, [enabled, validDates, checkin, checkout, adultsN]);

  if (!enabled) return null;
  const nights = nightsBetween(checkin, checkout);

  return (
    <section className="mt-5">
      <div className="d-flex align-items-end justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <span className="badge rounded-pill bg-info-subtle text-info-emphasis border border-info-subtle mb-2">
            <Zap size={12} className="me-1" />Live rates · Hotelbeds (test)
          </span>
          <h3 className="fw-bold mb-0 font-heading">More Goa Hotels</h3>
          <div className="small text-muted">
            {validDates
              ? <>Prices for {shortDate(checkin)} → {shortDate(checkout)} · {nights} night{nights === 1 ? '' : 's'} · {adultsN} adult{adultsN === 1 ? '' : 's'}</>
              : 'Pick check-in and check-out dates in the search above to see live rates.'}
          </div>
        </div>
        {!state.loading && state.hotels.length > 0 && <div className="small text-muted">{state.hotels.length} hotel{state.hotels.length === 1 ? '' : 's'}</div>}
      </div>

      {state.loading && (
        <div className="text-center text-muted py-5 border rounded-4 bg-light">
          <Loader2 size={22} className="hb-spin" /> <span className="ms-2">Loading live hotel rates…</span>
        </div>
      )}
      {!state.loading && state.error && <div className="alert alert-warning small">{state.error}</div>}
      {!state.loading && !state.error && validDates && state.query && state.hotels.length === 0 && (
        <div className="alert alert-light border small">No live rates for these dates. Try other dates.</div>
      )}

      {!state.loading && state.hotels.length > 0 && (
        <div className="row g-4">
          {state.hotels.map((h) => {
            const stars = starsFrom(h.category);
            const img = h.images && h.images[0];
            const perNight = h.min_rate_inr && nights > 0 ? Math.round(h.min_rate_inr / nights) : null;
            return (
              <div key={h.code} className="col-12 col-md-6 col-xl-4">
                <div className="card h-100 border-0 shadow-sm rounded-4 overflow-hidden">
                  <div className="position-relative bg-light" style={{ height: 200 }}>
                    {img ? (
                      <img src={img} alt={h.name} loading="lazy" className="w-100 h-100" style={{ objectFit: 'cover' }}
                        onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    ) : (
                      <div className="w-100 h-100 d-flex align-items-center justify-content-center text-muted"><ImageOff size={28} /></div>
                    )}
                    {h.category && (
                      <span className="position-absolute top-0 start-0 m-2 badge rounded-pill bg-dark bg-opacity-75">{h.category}</span>
                    )}
                  </div>
                  <div className="card-body d-flex flex-column">
                    {stars > 0 && <div className="text-warning mb-1">{Array.from({ length: stars }).map((_, i) => <Star key={i} size={13} fill="currentColor" />)}</div>}
                    <h6 className="fw-bold mb-1">{h.name}</h6>
                    <div className="small text-muted mb-2"><MapPin size={13} /> {h.address ? `${h.address}, ` : ''}{h.zone || h.destination}</div>
                    <div className="small text-muted mb-3">{h.rooms.length} room type{h.rooms.length === 1 ? '' : 's'} available</div>
                    <div className="mt-auto d-flex align-items-end justify-content-between gap-2">
                      <div>
                        <div className="text-muted" style={{ fontSize: 11 }}>STARTING FROM</div>
                        <div className="fw-bold" style={{ fontSize: 20 }}>{money(perNight ?? h.min_rate_inr, 'INR')}<span className="text-muted fw-normal" style={{ fontSize: 12 }}>{perNight ? ' / night' : ''}</span></div>
                        {perNight && nights > 1 && <div className="text-muted" style={{ fontSize: 11 }}>{money(h.min_rate_inr, 'INR')} total</div>}
                      </div>
                      <button type="button" className="btn btn-warning fw-semibold rounded-pill px-3" onClick={() => setOpenHotel(h)}>
                        View Rooms &amp; Rates <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {openHotel && state.query && (
        <HotelbedsBookingModal hotel={openHotel} query={state.query} onClose={() => setOpenHotel(null)} />
      )}
      <style>{`.hb-spin{animation:hbspin 1s linear infinite}@keyframes hbspin{to{transform:rotate(360deg)}}`}</style>
    </section>
  );
}
