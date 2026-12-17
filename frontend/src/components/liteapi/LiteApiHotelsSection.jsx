import React, { useEffect, useMemo, useState } from 'react';
import { BedDouble, ChevronRight, Coffee, Filter, Gift, House, ImageOff, Loader2, MapPin, Star, Umbrella, X, Zap } from 'lucide-react';
import * as api from '../../services/api';
import LiteApiHotelModal from './LiteApiHotelModal';
import StaffBookingNotice from './StaffBookingNotice';
import LiteApiHotelFilters, {
  AMENITY_LABELS, EMPTY_FILTERS, MEAL_LABELS, STAY_GROUPS, activeFilterCount, applyRoomFilters, enrichHotel, hotelMatches, isDormRoom,
} from './LiteApiHotelFilters';
import { money, nightsBetween, shortDate } from '../hotelbeds/hotelbedsUi';
import { formatDistance } from '../../data/goaPlaces';

const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const todayStr = () => ymd(new Date());
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const PAGE = 12;
const CASHBACK_PCT = 10;
const HIST_BARS = 24;
const SORT_OPTIONS = [['price', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['rating', 'Best rated'], ['popular', 'Most reviewed'], ['beach', 'Nearest to beach']];
const CARD_AMENITIES = ['pool', 'free_wifi', 'restaurant', 'bar', 'spa', 'beach', 'airport_shuttle'];

/**
 * Hotels page: Goa hotels with live prices from Nuitee (LiteAPI), with a TBO-style filter sidebar.
 * Renders nothing unless LITEAPI_KEY is set in backend/.env. Uses the dates picked on the page; if none
 * are picked it shows prices for sample dates (7 days from today, 2 nights) and says so.
 */
export default function LiteApiHotelsSection({ checkin, checkout, adults = 2, area = '' }) {
  const [enabled, setEnabled] = useState(null);
  const [canBook, setCanBook] = useState(false);
  const [staffBooking, setStaffBooking] = useState(''); // '' | 'staff' (real) | 'dummy' (simulated)
  const [state, setState] = useState({ loading: false, error: '', hotels: [], query: null, withRooms: 0, totalListed: 0 });
  const [showAll, setShowAll] = useState(false); // also hotels with no rooms on these dates
  const [shown, setShown] = useState(PAGE);
  const [openHotel, setOpenHotel] = useState(null);
  const [f, setF] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState('price');
  const [mobileFilters, setMobileFilters] = useState(false);

  const adultsN = Math.min(6, Math.max(1, Number(adults) || 2));
  const picked = /^\d{4}-\d{2}-\d{2}$/.test(checkin || '') && /^\d{4}-\d{2}-\d{2}$/.test(checkout || '')
    && checkin >= todayStr() && checkout > checkin;
  const ci = picked ? checkin : addDays(7);
  const co = picked ? checkout : addDays(9);

  useEffect(() => {
    let cancelled = false;
    const check = () => api.liteapiStatus().then((s) => {
      if (cancelled) return;
      setEnabled(Boolean(s && s.success && s.configured));
      setCanBook(Boolean(s && s.success && s.booking_enabled));
      setStaffBooking(s && s.success && s.booking_enabled && ['staff', 'dummy', 'demo'].includes(s.booking_mode) ? s.booking_mode : '');
    });
    check();
    // Staff-only booking depends on who is logged in: check again when the user comes back to the tab.
    window.addEventListener('focus', check);
    return () => { cancelled = true; window.removeEventListener('focus', check); };
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const query = { checkin: ci, checkout: co, adults: adultsN };
    setState((s) => ({ ...s, loading: true, error: '' }));
    setShown(PAGE);
    setF((old) => ({ ...old, priceMin: null, priceMax: null })); // prices change with the dates
    api.liteapiSearch({ ...query, ...(showAll ? { include_all: 1 } : {}) }).then((res) => {
      if (cancelled) return;
      if (!res.success) setState({ loading: false, error: res.error || 'Could not load hotels.', hotels: [], query, withRooms: 0, totalListed: 0 });
      else setState({ loading: false, error: '', hotels: res.hotels || [], query, withRooms: res.with_rooms || 0, totalListed: res.total_listed || 0 });
    });
    return () => { cancelled = true; };
  }, [enabled, ci, co, adultsN, showAll]);

  const nights = Math.max(1, nightsBetween(ci, co));
  const enriched = useMemo(() => state.hotels.map(enrichHotel), [state.hotels]);

  // Price slider range + bar chart: per-night "from" prices of all hotels.
  const { priceBounds, histogram } = useMemo(() => {
    const prices = enriched.filter((h) => h.min_total).map((h) => h.min_total / nights);
    if (!prices.length) return { priceBounds: [0, 0], histogram: [] };
    const lo = Math.floor(Math.min(...prices) / 100) * 100;
    const hi = Math.ceil(Math.max(...prices) / 100) * 100;
    const bars = Array(HIST_BARS).fill(0);
    prices.forEach((p) => { bars[Math.min(HIST_BARS - 1, Math.floor(((p - lo) / Math.max(1, hi - lo)) * HIST_BARS))] += 1; });
    return { priceBounds: [lo, hi], histogram: bars };
  }, [enriched, nights]);

  const filtered = useMemo(() => {
    const priceOn = f.priceMin != null || f.priceMax != null;
    const pMin = f.priceMin ?? -Infinity;
    const pMax = f.priceMax ?? Infinity;
    const out = [];
    enriched.forEach((h) => {
      if (!hotelMatches(h, f)) return;
      const x = applyRoomFilters(h, f);
      if (!x) return;
      if (priceOn) {
        const pn = x.show_total ? x.show_total / nights : null;
        if (pn == null || pn < pMin || pn > pMax) return;
      }
      out.push(x);
    });
    const priced = (h) => (h.show_total ? 0 : 1); // sold-out hotels always last
    out.sort((a, b) => {
      if (priced(a) !== priced(b)) return priced(a) - priced(b);
      if (sort === 'price_desc') return (b.show_total || 0) - (a.show_total || 0);
      if (sort === 'rating') return (Number(b.rating) || 0) - (Number(a.rating) || 0);
      if (sort === 'popular') return (Number(b.review_count) || 0) - (Number(a.review_count) || 0);
      if (sort === 'beach') return (a.beach ? a.beach.km : 999) - (b.beach ? b.beach.km : 999);
      return (a.show_total || 0) - (b.show_total || 0);
    });
    return out;
  }, [enriched, f, sort, nights]);

  // Hotels per stay tab, with every other filter applied.
  const groupCounts = useMemo(() => {
    const c = { all: 0 };
    const g = { ...f, group: 'all' };
    enriched.forEach((h) => {
      if (!hotelMatches(h, g) || !applyRoomFilters(h, g)) return;
      c.all += 1;
      const k = h.stay_group || 'hotel';
      c[k] = (c[k] || 0) + 1;
    });
    return c;
  }, [enriched, f]);

  useEffect(() => { setShown(PAGE); }, [f, sort]);

  // The area typed in the top search ("Where to stay?") goes into the "Search by Address" filter.
  useEffect(() => { setF((old) => ({ ...old, address: area || '' })); }, [area]);

  if (!enabled) return null;
  const list = filtered.slice(0, shown);
  const nFilters = activeFilterCount(f);
  const showFilters = !state.loading && state.hotels.length > 0;
  const clearFilters = () => setF(EMPTY_FILTERS);

  return (
    <section className="mt-5">
      <div className="d-flex align-items-end justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle mb-2">
            <Zap size={12} className="me-1" />Live prices · Nuitee
          </span>
          <span className="badge rounded-pill bg-warning-subtle text-warning-emphasis border border-warning-subtle mb-2 ms-2">
            <Gift size={12} className="me-1" />{CASHBACK_PCT}% WOW GOA Cashback on every booking
          </span>
          <h3 className="fw-bold mb-0 font-heading">Goa Hotels — Live Prices</h3>
          {state.totalListed > 0 && (
            <div className="small fw-semibold text-dark">
              {state.withRooms.toLocaleString('en-IN')} stays with rooms on your dates · {state.totalListed.toLocaleString('en-IN')} Goa stays in total
              <button type="button" className="btn btn-link btn-sm p-0 ms-2 align-baseline" onClick={() => setShowAll((x) => !x)}>
                {showAll ? 'Show only stays with rooms' : `Show all ${state.totalListed.toLocaleString('en-IN')} stays`}
              </button>
            </div>
          )}
          <div className="small text-muted">
            Prices for {shortDate(ci)} → {shortDate(co)} · {nights} night{nights === 1 ? '' : 's'} · {adultsN} adult{adultsN === 1 ? '' : 's'}
            {!picked && <> · <em>sample dates — pick your dates in the search above</em></>}
          </div>
        </div>
        {showFilters && (
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <button type="button" className="btn btn-outline-dark btn-sm rounded-pill d-lg-none" onClick={() => setMobileFilters((x) => !x)}>
              <Filter size={14} /> Filters{nFilters ? ` (${nFilters})` : ''}
            </button>
            <span className="small text-muted">{filtered.length.toLocaleString('en-IN')} shown</span>
            <select className="form-select form-select-sm rounded-pill" style={{ width: 'auto' }} value={sort} onChange={(e) => setSort(e.target.value)}>
              {SORT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        )}
      </div>

      {staffBooking && <StaffBookingNotice mode={staffBooking} />}

      <div className="row g-4">
        {showFilters && (
          <aside className={`col-12 col-lg-3 ${mobileFilters ? '' : 'd-none d-lg-block'}`}>
            <LiteApiHotelFilters hotels={enriched} f={f} setF={setF} priceBounds={priceBounds} histogram={histogram} />
          </aside>
        )}
        <div className={showFilters ? 'col-12 col-lg-9' : 'col-12'}>
          {state.loading && (
            <div className="text-center text-muted py-5 border rounded-4 bg-light">
              <Loader2 size={22} className="la-spin" /> <span className="ms-2">Loading hotels and live prices…</span>
            </div>
          )}
          {!state.loading && state.error && <div className="alert alert-warning small">{state.error}</div>}
          {!state.loading && !state.error && state.query && state.hotels.length === 0 && (
            <div className="alert alert-light border small">No hotels found. Try other dates.</div>
          )}
          {!state.loading && state.hotels.length > 0 && filtered.length === 0 && (
            <div className="alert alert-light border small">
              No hotels match these filters. <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={clearFilters}>Clear filters</button>
            </div>
          )}

          {showFilters && (
            <div className="d-flex flex-wrap gap-2 mb-3 la-tabs">
              {STAY_GROUPS.filter(([k]) => k === 'all' || groupCounts[k]).map(([k, label]) => (
                <button key={k} type="button" onClick={() => setF((old) => ({ ...old, group: k }))}
                  className={`btn btn-sm rounded-pill px-3 ${f.group === k ? (k === 'homestay' ? 'btn-success' : 'btn-dark') : 'btn-outline-secondary'}`}>
                  {k === 'homestay' && <House size={13} className="me-1" />}
                  {k === 'hostel' && <BedDouble size={13} className="me-1" />}
                  {label} <span className="opacity-75">({(groupCounts[k] || 0).toLocaleString('en-IN')})</span>
                </button>
              ))}
            </div>
          )}

          {!state.loading && nFilters > 0 && filtered.length > 0 && (
            <div className="d-flex flex-wrap gap-2 mb-3">
              <span className="small text-muted align-self-center">{nFilters} filter{nFilters === 1 ? '' : 's'} on</span>
              <button type="button" className="btn btn-sm btn-light border rounded-pill" onClick={clearFilters}><X size={13} /> Clear all</button>
            </div>
          )}

          {!state.loading && list.length > 0 && (
            <div className="row g-4">
              {list.map((h) => {
                const total = h.show_total;
                const perNight = total ? Math.round(total / nights) : null;
                const cardAmenities = CARD_AMENITIES.filter((a) => (h.amenities || []).includes(a)).slice(0, 4);
                const room = h.show_room;
                const homestay = h.stay_group === 'homestay';
                const dorm = (h.rooms || []).some(isDormRoom);
                return (
                  <div key={h.id} className="col-12 col-md-6 col-xxl-4">
                    <div className={`card h-100 shadow-sm rounded-4 overflow-hidden ${homestay ? 'la-homestay' : 'border-0'}`}>
                      <div className="position-relative bg-light" style={{ height: 200 }}>
                        {h.photo ? (
                          <img src={h.photo} alt={h.name} loading="lazy" className="w-100 h-100" style={{ objectFit: 'cover' }}
                            onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                        ) : (
                          <div className="w-100 h-100 d-flex align-items-center justify-content-center text-muted"><ImageOff size={28} /></div>
                        )}
                        {homestay ? (
                          <span className="position-absolute top-0 start-0 m-2 badge rounded-pill bg-success"><House size={11} className="me-1" />Homestay · {h.property_type}</span>
                        ) : h.property_type && h.property_type !== 'Other' && (
                          <span className="position-absolute top-0 start-0 m-2 badge rounded-pill bg-dark bg-opacity-75">{h.property_type}</span>
                        )}
                        {dorm && <span className="position-absolute bottom-0 start-0 m-2 badge rounded-pill bg-info text-dark"><BedDouble size={11} className="me-1" />Dorm beds</span>}
                        {h.rating ? (
                          <span className="position-absolute top-0 end-0 m-2 badge rounded-pill bg-success">
                            {Number(h.rating).toFixed(1)}{h.review_count ? ` · ${h.review_count} reviews` : ''}
                          </span>
                        ) : null}
                      </div>
                      <div className="card-body d-flex flex-column">
                        {h.stars > 0 && <div className="text-warning mb-1">{Array.from({ length: Math.min(5, h.stars) }).map((_, i) => <Star key={i} size={13} fill="currentColor" />)}</div>}
                        <h6 className="fw-bold mb-1">{h.name}</h6>
                        {h.area && <div className="small fw-semibold text-secondary mb-1">{h.area}{h.district ? ` · ${h.district}` : ''}</div>}
                        {homestay && <div className="small text-success mb-1">Stay with a local host · homely Goan stay</div>}
                        {h.address && <div className="small text-muted mb-1"><MapPin size={13} /> {h.address}</div>}
                        {h.beach && (
                          <div className="small text-info-emphasis mb-1"><Umbrella size={13} /> {formatDistance(h.beach.km)} from {h.beach.name}</div>
                        )}
                        {cardAmenities.length > 0 && (
                          <div className="d-flex flex-wrap gap-1 my-1">
                            {cardAmenities.map((a) => <span key={a} className="badge rounded-pill bg-light text-secondary border fw-normal">{AMENITY_LABELS[a]}</span>)}
                          </div>
                        )}
                        <div className="small text-muted mb-3 mt-1">
                          {room ? (
                            <>
                              <div className="text-dark text-truncate" title={room.name}>{room.name}</div>
                              <Coffee size={12} /> {MEAL_LABELS[room.meal] || 'Meal plan'}
                              {' · '}<span className={room.refundable ? 'text-success' : 'text-danger'}>{room.refundable ? 'Free cancellation' : 'Non-refundable'}</span>
                            </>
                          ) : h.room_count > 0
                            ? <>{h.room_count} room option{h.room_count === 1 ? '' : 's'}{h.refundable_available ? ' · free cancellation available' : ''}</>
                            : 'No rooms free on these dates'}
                        </div>
                        <div className="mt-auto d-flex align-items-end justify-content-between gap-2">
                          <div>
                            {total ? (
                              <>
                                <div className="text-muted" style={{ fontSize: 11 }}>STARTING FROM</div>
                                <div className="fw-bold" style={{ fontSize: 20 }}>
                                  {money(perNight, 'INR')}
                                  <span className="text-muted fw-normal" style={{ fontSize: 12 }}> / night</span>
                                </div>
                                {nights > 1 && <div className="text-muted" style={{ fontSize: 11 }}>{money(total, 'INR')} total</div>}
                                <div className="text-success fw-semibold" style={{ fontSize: 11 }}>
                                  <Gift size={11} /> Get {money(Math.round(total * CASHBACK_PCT / 100), 'INR')} cashback
                                </div>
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

          {!state.loading && filtered.length > shown && (
            <div className="text-center mt-4">
              <button type="button" className="btn btn-outline-dark rounded-pill px-4" onClick={() => setShown((n) => n + PAGE)}>
                Show more hotels ({filtered.length - shown} more)
              </button>
            </div>
          )}
        </div>
      </div>

      {openHotel && state.query && (
        <LiteApiHotelModal hotel={openHotel} query={state.query} bookingEnabled={canBook} demo={staffBooking === 'demo'} onClose={() => setOpenHotel(null)} />
      )}
      <style>{`
        .la-spin{animation:laspin 1s linear infinite}@keyframes laspin{to{transform:rotate(360deg)}}
        .la-filters{background:#f3f4f6;border-radius:16px;padding:18px 16px}
        .la-homestay{border:2px solid #198754 !important;background:#f6fbf8}
        @media (min-width:992px){.la-filters{position:sticky;top:90px;max-height:calc(100vh - 110px);overflow-y:auto}}
        .la-f-section{padding:14px 0;border-top:1px solid #e3e5e8}
        .la-f-title{font-weight:600;font-size:15px;color:#111827}
        .la-f-input{background:#fff;border:1px solid #d6d9de;border-radius:8px;padding-top:10px;padding-bottom:10px}
        .la-f-input:focus{border-color:#1565c0;box-shadow:0 0 0 .15rem rgba(21,101,192,.15)}
        .la-f-check{padding:5px 0;cursor:pointer;font-size:15px;color:#1f2937}
        .la-f-check .form-check-input{width:18px;height:18px;border-color:#9ca3af;cursor:pointer}
        .la-f-check .form-check-input:checked{background-color:#1565c0;border-color:#1565c0}
        .la-f-more{font-size:14px;color:#1565c0;text-decoration:none}
        .la-star-box{background:#fff;border:1px solid #d6d9de;border-radius:8px;padding:10px 0;font-weight:600;font-size:15px;display:flex;align-items:center;justify-content:center;gap:3px}
        .la-star-box.on{border-color:#1565c0;background:#e8f0fb;box-shadow:inset 0 0 0 1px #1565c0}
        .la-rating-tag{border:2px solid;border-radius:6px;padding:1px 10px;background:#fff;font-size:14px}
        .la-hist{height:56px;padding:0 9px}
        .la-hist div{background:#cfe0f5;border-radius:2px 2px 0 0;min-width:2px}
        .la-hist div.on{background:#8bb8ea}
        .la-range{position:relative;height:24px}
        .la-track,.la-track-fill{position:absolute;top:10px;height:4px;border-radius:2px}
        .la-track{left:0;right:0;background:#d6d9de}
        .la-track-fill{background:#1565c0}
        .la-range input[type=range]{position:absolute;left:0;top:2px;width:100%;margin:0;height:20px;background:none;pointer-events:none;-webkit-appearance:none;appearance:none}
        .la-range input[type=range]::-webkit-slider-runnable-track{background:none}
        .la-range input[type=range]::-webkit-slider-thumb{pointer-events:auto;-webkit-appearance:none;width:20px;height:20px;border-radius:50%;background:#1565c0;border:3px solid #fff;box-shadow:0 0 0 1px #1565c0;cursor:pointer}
        .la-range input[type=range]::-moz-range-thumb{pointer-events:auto;width:16px;height:16px;border-radius:50%;background:#1565c0;border:3px solid #fff;box-shadow:0 0 0 1px #1565c0;cursor:pointer}
        .la-range input[type=range]::-moz-range-track{background:none}
      `}</style>
    </section>
  );
}
