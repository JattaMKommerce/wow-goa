import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { BedDouble, Check, ChevronRight, Coffee, Filter, Gift, House, Loader2, Map as MapIcon, MapPin, PawPrint, Sparkles, Star, Umbrella, X } from 'lucide-react';
import HotelSearchLoader from './hotel/HotelSearchLoader';
import { taxAtHotelText } from './hotel/hotelTax';
import { WishHeart, WishlistButton, WishlistHost } from './hotel/Wishlist';
import { CompareBar, CompareBox, CompareTick } from './hotel/CompareBox';
import CardPhotos from './hotel/CardPhotos';
import AiSmartSearch, { aiFromResult } from './hotel/AiSmartSearch';
import { VoiceCall, VoiceLine, VoiceMicButton, useVoiceAssistant } from './hotel/VoiceAssistant';
import { setVoiceCtx, useVoiceCmd, voiceNote, voiceSay } from './hotel/voiceBus';
import './hotel/hotel.css';
import * as api from '../../services/api';
import HotelDetailsPage from './hotel/HotelDetailsPage';
import { hotelResultsQuery, readStayId, childAges, guestsText, HOTEL_MAX_ROOMS, HOTEL_MAX_ADULTS, HOTEL_MAX_CHILDREN } from './hotel/hotelQuery';
import StaffBookingNotice from './StaffBookingNotice';
import FdPickBar from '../fixeddeparture/FdPickBar';
import { getFdPick, finishFdPick, fdCanPick } from '../fixeddeparture/fdPick';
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
// Sort bar. Price is one button that switches Low to High / High to Low.
// Short names for the stay-type row, so all of them fit on one line (full name on hover)
const GROUP_SHORT = { hotel: 'Hotels', villa: 'Villas & Apts' };
const SORT_TABS = [['price', 'Price'], ['popular', 'Popularity'], ['rating', 'Top Rated'], ['value', 'Best Value'], ['beach', 'Nearest Beach']];
// The map (and its library) loads only when someone opens it.
const HotelMapExplorer = lazy(() => import('./hotel/HotelMapExplorer'));
// The side-by-side comparison table loads only when someone opens it.
const WishCompare = lazy(() => import('./hotel/WishCompare'));
const CARD_AMENITIES = ['lake_view', 'pool', 'free_wifi', 'restaurant', 'bar', 'spa', 'beach', 'airport_shuttle'];
// Guest rating (out of 10) in words, for the rating box on each card.
const rateWord = (r) => (r >= 9 ? 'Exceptional' : r >= 8 ? 'Excellent' : r >= 7 ? 'Very good' : r >= 6 ? 'Good' : 'Rated');

/**
 * Hotels page: Goa hotels with live prices from Nuitee (LiteAPI), with a TBO-style filter sidebar.
 * Renders nothing unless LITEAPI_KEY is set in backend/.env. Uses the dates picked on the page; if none
 * are picked it shows prices for sample dates (7 days from today, 2 nights) and says so.
 */
// Beach line on a card: a short walk is given in minutes (straight-line distance at about 80 m a minute,
// so it says "about"); further away, the distance.
function beachText(b) {
  const m = Math.round(Number(b.km) * 1000);
  if (m > 0 && m <= 1500) {
    const min = Math.max(1, Math.round(m / 80));
    return `about ${min} minute${min > 1 ? 's' : ''} walk to ${b.name}`;
  }
  return `${formatDistance(b.km)} from ${b.name}`;
}

/** One stay in a few words for the voice assistant (n = its number in the list on screen). */
function voiceStay(h, i, nights) {
  return {
    n: i + 1, name: h.name, stars: h.stars || 0, rating: Number(h.rating) || null, reviews: Number(h.review_count) || 0,
    price_per_night_inr: h.show_total ? Math.round(h.show_total / nights) : null,
    type: h.property_type || '', area: h.area || '', beach: h.beach ? `${formatDistance(h.beach.km)} from ${h.beach.name}` : '',
  };
}

export default function LiteApiHotelsSection({ checkin, checkout, adults = 2, area = '', rooms = 1, kids = [], pets = false }) {
  const [enabled, setEnabled] = useState(null);
  const [voiceOn, setVoiceOn] = useState(false); // the server has the voice assistant (AI key set)
  const [canBook, setCanBook] = useState(false);
  const [staffBooking, setStaffBooking] = useState(''); // '' | 'staff' (real) | 'dummy' (simulated)
  const [state, setState] = useState({ loading: false, error: '', hotels: [], query: null, withRooms: 0, totalListed: 0 });
  const [showAll, setShowAll] = useState(false); // also hotels with no rooms on these dates
  const [shown, setShown] = useState(PAGE);
  // One hotel open on its own page: /hotels?…&stay=ID (Back returns to this list).
  const [stayId, setStayId] = useState(() => readStayId());
  const [cardInfo, setCardInfo] = useState({}); // hotel id -> { liked } from the hotel's review summary
  const [stayPreview, setStayPreview] = useState(null);
  // Fixed Departure "Change hotel": the customer is picking a hotel of one star level for a package.
  const [fdPick, setFdPick] = useState(() => getFdPick());
  const [f, setF] = useState(() => (fdPick ? { ...EMPTY_FILTERS, stars: [String(fdPick.stars)] } : EMPTY_FILTERS));
  const [sort, setSort] = useState('price'); // cheapest first by default
  const [mobileFilters, setMobileFilters] = useState(false);
  const [mapOpen, setMapOpen] = useState(false); // full-screen map with filters
  const [comparing, setComparing] = useState(null); // stays shown side by side, or null
  const [priceView, setPriceView] = useState('night'); // prices per night or for the whole stay
  const [ai, setAi] = useState(null); // AI Smart Search: { q, english, order: {id: rank}, info: {id: match}, total }
  const [voiceBox, setVoiceBox] = useState(null); // { text, key }: what the customer said, in English, for the search box
  const [sayTick, setSayTick] = useState(0);      // a voice search was applied: read out the results
  const sayAfter = useRef(null);
  const voice = useVoiceAssistant(voiceOn); // here, so it keeps going from the list to a hotel and its booking page

  const roomsN = Math.min(HOTEL_MAX_ROOMS, Math.max(1, Number(rooms) || 1));
  const adultsN = Math.min(HOTEL_MAX_ADULTS * roomsN, Math.max(roomsN, Number(adults) || 2));
  const kidsList = childAges(kids, roomsN * HOTEL_MAX_CHILDREN);
  const kidsKey = kidsList.join(','); // stable value for effects
  // Everything that changes the price, passed to the API and kept in the address.
  const occ = { adults: adultsN, rooms: roomsN, children: kidsList, pets: Boolean(pets) };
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
      setVoiceOn(Boolean(s && s.success && s.voice));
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
    const query = { checkin: ci, checkout: co, adults: adultsN, rooms: roomsN, children: kidsKey ? kidsKey.split(',').map(Number) : [] };
    setState((s) => ({ ...s, loading: true, error: '' }));
    setShown(PAGE);
    setF((old) => ({ ...old, priceMin: null, priceMax: null })); // prices change with the dates
    api.liteapiSearch({ ...query, ...(showAll ? { include_all: 1 } : {}) }).then((res) => {
      if (cancelled) return;
      if (!res.success) setState({ loading: false, error: res.error || 'Could not load hotels.', hotels: [], query, withRooms: 0, totalListed: 0 });
      else setState({ loading: false, error: '', hotels: res.hotels || [], query, withRooms: res.with_rooms || 0, totalListed: res.total_listed || 0 });
    });
    return () => { cancelled = true; };
  }, [enabled, ci, co, adultsN, roomsN, kidsKey, showAll]);

  const nights = Math.max(1, nightsBetween(ci, co));
  const qCheckin = state.query ? state.query.checkin : '';
  const enriched = useMemo(() => state.hotels.map((h) => enrichHotel(h, qCheckin)), [state.hotels, qCheckin]);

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
      if (ai && ai.order[h.id] === undefined) return;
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
      if (sort === 'ai' && ai) return ai.order[a.id] - ai.order[b.id];
      if (sort === 'price_desc') return (b.show_total || 0) - (a.show_total || 0);
      if (sort === 'rating') return (Number(b.rating) || 0) - (Number(a.rating) || 0);
      if (sort === 'popular') return (Number(b.review_count) || 0) - (Number(a.review_count) || 0);
      if (sort === 'beach') return (a.beach ? a.beach.km : 999) - (b.beach ? b.beach.km : 999);
      // Lowest price & best rated: stays rated 8+ first, each group cheapest first.
      if (sort === 'value') {
        const ga = Number(a.rating) >= 8 ? 0 : 1; const gb = Number(b.rating) >= 8 ? 0 : 1;
        if (ga !== gb) return ga - gb;
      }
      return (a.show_total || 0) - (b.show_total || 0);
    });
    return out;
  }, [enriched, f, sort, nights, ai]);

  // Hotels per stay tab, with every other filter applied.
  const groupCounts = useMemo(() => {
    const c = { all: 0 };
    const g = { ...f, group: 'all' };
    enriched.forEach((h) => {
      if (ai && ai.order[h.id] === undefined) return;
      if (!hotelMatches(h, g) || !applyRoomFilters(h, g)) return;
      c.all += 1;
      const k = h.stay_group || 'hotel';
      c[k] = (c[k] || 0) + 1;
    });
    return c;
  }, [enriched, f, ai]);

  useEffect(() => { setShown(PAGE); }, [f, sort, ai]);
  // A smart search shows its best matches first; clearing it goes back to the cheapest first.
  const onAi = (res) => {
    setAi(res);
    if (res) setSort('ai');
    else setSort((s) => (s === 'ai' ? 'price' : s));
  };

  // Voice assistant: the stay the last answer was about (highlighted card)
  const [focusId, setFocusId] = useState('');
  const focusT = useRef(null);
  useEffect(() => () => clearTimeout(focusT.current), []);

  // Voice assistant: what the list shows now, and the results read out after a voice search.
  useEffect(() => {
    setVoiceCtx('list', { count: filtered.length, stays: filtered.slice(0, 8).map((h, i) => voiceStay(h, i, nights)) });
  }, [filtered, nights]);
  useEffect(() => () => setVoiceCtx('list', null), []);
  // the search now (dates, guests): the assistant knows what "change the dates" changes
  useEffect(() => {
    setVoiceCtx('stay', { checkin: ci, checkout: co, nights, adults: adultsN, rooms: roomsN });
  }, [ci, co, nights, adultsN, roomsN]);
  useEffect(() => () => setVoiceCtx('stay', null), []);
  // (the stays are read out only once the list has loaded, never from a list that is still loading, nor the
  // list of the old dates after the dates were changed by voice)
  useEffect(() => {
    const turn = sayAfter.current;
    if (!turn || state.loading) return;
    const w = turn.want;
    if (w && !(state.query && state.query.checkin === w.checkin && state.query.checkout === w.checkout
      && state.query.adults === w.adults && state.query.rooms === w.rooms)) return;
    sayAfter.current = null;
    if (turn.agent) return;
    voiceSay('results', { found: filtered.length, place: f.address.trim() || 'Goa', top: filtered.slice(0, 5).map((h, i) => voiceStay(h, i, nights)) }, turn);
  }, [sayTick, state.loading, state.query]); // eslint-disable-line react-hooks/exhaustive-deps
  // Dates / guests from the assistant (missing = as now), limited exactly like the page limits the address's numbers
  const voiceOcc = (a) => {
    const r = Math.min(HOTEL_MAX_ROOMS, Math.max(1, Number(a.rooms) || roomsN));
    return {
      checkin: a.checkin || ci, checkout: a.checkout || co, rooms: r,
      adults: Math.min(HOTEL_MAX_ADULTS * r, Math.max(r, Number(a.adults) || adultsN)),
    };
  };
  // New dates / guests said to the assistant: the same page (list, hotel, or back from the booking step to the hotel)
  // with the new search in the address; App reads it from there, and the list / room prices load again.
  const voiceStaySearch = (a) => {
    const q = { ...voiceOcc(a), children: kidsList, pets: Boolean(pets) };
    if (q.checkin === ci && q.checkout === co && q.adults === adultsN && q.rooms === roomsN) return null;
    try {
      window.history.pushState(stayId ? { wgResults: true, wgStay: true } : { wgResults: true }, '', stayUrl(stayId, q));
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    } catch (e) { /* ignore */ }
    return q;
  };
  const enrichedRef = useRef(enriched);
  enrichedRef.current = enriched;
  useVoiceCmd((a) => {
    if (a.type === 'search') {
      if (stayId) { setStayId(''); setStayPreview(null); }
      const nf = { ...EMPTY_FILTERS, address: a.area || '', stars: a.stars || [], amenities: a.amenities || [], meals: a.meals || [] };
      setF(nf);
      setVoiceBox({ text: a.english || a.query || '', key: Date.now() });
      // dates / guests said with the search ("hotels in Baga from 20 to 22 January"): the list loads for them
      const q = { ...occ, ...voiceOcc(a), area: a.area || '' };
      const moved = q.checkin !== ci || q.checkout !== co || q.adults !== adultsN || q.rooms !== roomsN;
      if (stayId || moved) {
        // from a hotel page, or with new dates / guests: the list of this search in the address (App reads it)
        try {
          window.history.pushState({ wgResults: true }, '', stayUrl('', q));
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        } catch (e) { /* ignore */ }
      }
      const apply = (aiRes) => {
        // The AI match must never hide every stay: when none of its matches passes the filters (e.g. "near Baga
        // Beach" with the area Baga), the plain list for the area is shown and read out instead of "none found".
        const useAi = Boolean(aiRes) && enrichedRef.current.some((h) => aiRes.order[h.id] !== undefined && hotelMatches(h, nf) && applyRoomFilters(h, nf));
        setAi(useAi ? aiRes : null);
        setSort(a.sort || (useAi ? 'ai' : 'price'));
        sayAfter.current = { lang: a.lang, english: a.english, agent: a.from === 'jenny', ...(moved ? { want: q } : {}) };
        setSayTick((t) => t + 1);
      };
      if (a.query) api.liteapiAiSearch(a.query).then((res) => apply(res && res.success ? aiFromResult(res, a.query) : null));
      else apply(null);
    } else if (a.type === 'dates') {
      const q = voiceStaySearch(a);
      // on the list: the stays for the new dates are read out once they have loaded (the hotel page reloads its rooms)
      // (from the home page the list already opened with these dates: nothing changes, the stays are still read out)
      if (!stayId) { sayAfter.current = { lang: a.lang, english: a.english, agent: a.from === 'jenny', ...(q ? { want: q } : {}) }; setSayTick((t) => t + 1); }
    } else if (a.type === 'open') {
      let h = a.n ? filtered[a.n - 1] : null;
      const k = (a.name || '').toLowerCase().trim();
      if (!h && k) h = filtered.find((x) => x.name.toLowerCase().includes(k)) || enriched.find((x) => x.name.toLowerCase().includes(k));
      if (h) openStay(h);
      else voiceNote('I could not find that stay in the list. Please say its number, like "open the first one".');
    } else if (a.type === 'back' && stayId) {
      closeStay();
    } else if (a.type === 'focus' && a.n && !stayId) {
      // The answer is about one stay of the list: scroll to its card and light it up for a few seconds
      const h = filtered[a.n - 1];
      if (!h) return;
      if (a.n > shown) setShown(a.n);
      setFocusId(h.id);
      clearTimeout(focusT.current);
      focusT.current = setTimeout(() => setFocusId(''), 6000);
      setTimeout(() => {
        const el = document.getElementById(`wgh-card-${h.id}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
    }
  });

  // Back / Forward between the list and a hotel page; a new search from the top bar shows the list.
  useEffect(() => {
    const onPop = () => setStayId(readStayId());
    // A new search always applies its area again (even the same one, e.g. after "Clear all").
    const onSearch = (e) => {
      setStayId(''); setStayPreview(null);
      const d = (e && e.detail) || {};
      if (typeof d.area === 'string') setF((old) => ({ ...old, address: d.area }));
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('wowgoa:hotel-search', onSearch);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('wowgoa:hotel-search', onSearch); };
  }, []);

  const stayUrl = (id, q) => `/hotels?${hotelResultsQuery({
    area: q.area !== undefined ? q.area : area, checkin: q.checkin, checkout: q.checkout, adults: q.adults, stay: id,
    rooms: q.rooms || roomsN, children: q.children || kidsList, pets: q.pets ?? Boolean(pets),
  })}`;
  // opts.photos: open the hotel page straight on its photo page (the "N Photos" button on a card)
  const openStay = (h, opts = {}) => {
    if (!h || !h.id) return;
    setStayPreview({ ...h, openPhotos: Boolean(opts.photos) });
    setStayId(h.id);
    // Tell the app (popstate): it switches to the results header with the hotel search bar on top.
    try {
      window.history.pushState({ wgResults: true, wgStay: true }, '', stayUrl(h.id, { checkin: ci, checkout: co, ...occ }));
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    } catch (e) { /* ignore */ }
  };
  const closeStay = () => {
    if (window.history.state && window.history.state.wgStay) { window.history.back(); return; }
    // Opened straight from a link: go to the list of the same search.
    setStayId('');
    try {
      window.history.pushState({ wgResults: true }, '', stayUrl('', { checkin: ci, checkout: co, ...occ }));
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    } catch (e) { /* ignore */ }
  };
  // New dates / guests on the hotel page: same hotel, new address; App reads the dates from it.
  const changeStaySearch = (q) => {
    try {
      window.history.pushState({ wgResults: true, wgStay: true }, '', stayUrl(stayId, q));
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    } catch (e) { /* ignore */ }
  };

  // The area typed in the top search ("Where to stay?") goes into the "Search by Address" filter.
  useEffect(() => { setF((old) => ({ ...old, address: area || '' })); }, [area]);
  // "Travelling with pets" in the Rooms & Guests popup ticks the "Pets Allowed" filter (it can be unticked).
  useEffect(() => {
    setF((old) => {
      const rest = old.amenities.filter((a) => a !== 'pets');
      return { ...old, amenities: pets ? [...rest, 'pets'] : rest };
    });
  }, [pets]);

  if (!enabled) return null;
  if (stayId) {
    return (
      <section className="mt-3 wgh-results">
        {staffBooking && !fdPick && <StaffBookingNotice mode={staffBooking} />}
        <FdPickBar pick={fdPick} hotel={enriched.find((x) => x.id === stayId) || (stayPreview && stayPreview.id === stayId ? stayPreview : null) || { id: stayId }} onCancel={() => setFdPick(null)} />
        <HotelDetailsPage key={stayId} hotelId={stayId} preview={stayPreview && stayPreview.id === stayId ? stayPreview : null}
          query={{ checkin: ci, checkout: co, ...occ }} bookingEnabled={canBook} demo={staffBooking === 'demo'}
          similarPool={enriched} onBack={closeStay} onOpenHotel={openStay} onChangeSearch={changeStaySearch} />
        <WishlistHost onOpen={openStay} />
        {/* After a voice search, the assistant follows the customer onto the hotel page (slim bar at the bottom) */}
        <VoiceCall v={voice} />
        {voice.used && !voice.live && (
          <div className="wgv-stay">
            <VoiceMicButton v={voice} />
            <VoiceLine v={voice} compact />
          </div>
        )}
        <style>{'.la-spin{animation:laspin 1s linear infinite}@keyframes laspin{to{transform:rotate(360deg)}}'}</style>
      </section>
    );
  }
  const list = filtered.slice(0, shown);
  const nFilters = activeFilterCount(f);
  const showFilters = !state.loading && state.hotels.length > 0;
  // "Clear all" keeps the searched area (the page is still "stays in Baga"); the area box can still be emptied by hand.
  // The title follows the area filter actually applied (empty box = all of Goa).
  const place = f.address.trim() || 'Goa';
  const clearFilters = () => setF({ ...EMPTY_FILTERS, address: area || '' });

  return (
    <section className="mt-3 wgh-results">
      <WishlistHost onOpen={openStay} />
      <VoiceCall v={voice} />
      <FdPickBar pick={fdPick} onCancel={() => setFdPick(null)} />
      {/* Page head: where you are, how many stays, your search in one line; cashback + wishlist on the right */}
      <header className="wgh-head">
        <div className="wgh-crumb">Home <span>›</span> Hotels in Goa{place !== 'Goa' ? <><span>›</span> {place}</> : null}</div>
        <div className="wgh-head-row">
          <div className="wgh-head-l">
            <h1 className="wgh-title font-heading">
              {state.loading ? `Finding stays in ${place}…` : `${filtered.length.toLocaleString('en-IN')} Properties in ${place}`}
            </h1>
            <p className="wgh-meta">
              <span className="live"><i /> Live prices</span>
              <span>{shortDate(ci)} – {shortDate(co)}</span>
              <span>{nights} night{nights === 1 ? '' : 's'}</span>
              <span>{guestsText({ rooms: roomsN, adults: adultsN, children: kidsList })}</span>
              {roomsN > 1 && <span><b>prices for all {roomsN} rooms</b></span>}
              {!picked && <span><em>sample dates — pick yours in the search above</em></span>}
              {state.totalListed > 0 && (
                <span>
                  <button type="button" className="wgh-linkbtn" onClick={() => setShowAll((x) => !x)}>
                    {showAll ? 'Show only stays with rooms' : `Show all ${state.totalListed.toLocaleString('en-IN')} Goa stays`}
                  </button>
                </span>
              )}
            </p>
          </div>
          <div className="wgh-head-r">
            <span className="wgh-cb"><Gift size={14} /><span>{CASHBACK_PCT}% cashback<span className="d-none d-sm-inline"> on every booking</span></span></span>
            <WishlistButton />
            {showFilters && (
              <button type="button" className="wgh-filter-btn d-lg-none" onClick={() => setMobileFilters((x) => !x)} aria-expanded={mobileFilters}>
                <Filter size={14} /> Filters{nFilters ? ` (${nFilters})` : ''}
              </button>
            )}
          </div>
        </div>
      </header>

      {staffBooking && <StaffBookingNotice mode={staffBooking} />}

      <div className="row g-4">
        {showFilters && (
          <aside className={`col-12 col-lg-3 ${mobileFilters ? '' : 'd-none d-lg-block'}`}>
            <LiteApiHotelFilters hotels={enriched} f={f} setF={setF} onClear={clearFilters} priceBounds={priceBounds} histogram={histogram} nights={nights}
              onExploreMap={() => setMapOpen(true)} compareBox={<CompareBox onCompare={setComparing} />} />
          </aside>
        )}
        <div className={showFilters ? 'col-12 col-lg-9' : 'col-12'}>
          {state.loading && (
            <HotelSearchLoader area={area} checkin={ci} checkout={co} adults={adultsN} rooms={roomsN} kids={kidsList.length} nights={nights} />
          )}
          {!state.loading && state.error && <div className="alert alert-warning small">{state.error}</div>}
          {!state.loading && !state.error && state.query && state.hotels.length === 0 && (
            <div className="alert alert-light border small">No hotels found. Try other dates.</div>
          )}
          {!state.loading && state.hotels.length > 0 && filtered.length === 0 && (
            <div className="alert alert-light border small">
              No hotels match these filters. <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={clearFilters}>Clear filters</button>
              {ai && <> or <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => onAi(null)}>clear the smart search</button></>}
            </div>
          )}


          {!state.loading && state.hotels.length > 0 && (
            <AiSmartSearch active={ai} shown={filtered.length} onResult={onAi} voiceText={voiceBox} voice={voice} />
          )}

          {showFilters && (
            <div className="wgh-bar" id="wgh-top">
              {/* 1. type of stay, one row */}
              <div className="wgh-groups" role="group" aria-label="Type of stay">
                {STAY_GROUPS.filter(([k]) => k === 'all' || groupCounts[k]).map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={f.group === k} onClick={() => setF((old) => ({ ...old, group: k }))}
                    className={`wgh-group${f.group === k ? ' on' : ''}`} title={label}>
                    {k === 'homestay' && <House size={13} />}
                    {k === 'hostel' && <BedDouble size={13} />}
                    {GROUP_SHORT[k] || label} <small>{(groupCounts[k] || 0).toLocaleString('en-IN')}</small>
                  </button>
                ))}
              </div>
              {/* 2. sort (left) and how to show (right), one row */}
              <div className="wgh-bar-row">
                <div className="wgh-sorts" role="group" aria-label="Sort hotels">
                  <small>Sort by</small>
                  {(ai ? [['ai', 'Best match'], ...SORT_TABS] : SORT_TABS).map(([v, l]) => {
                    const isPrice = v === 'price';
                    const on = isPrice ? (sort === 'price' || sort === 'price_desc') : sort === v;
                    return (
                      <button key={v} type="button" className={`wgh-sort${on ? ' on' : ''}`} aria-pressed={on}
                        onClick={() => setSort(isPrice ? (sort === 'price' ? 'price_desc' : 'price') : v)}>
                        {isPrice ? (sort === 'price_desc' ? 'Price: High to Low ↓' : 'Price: Low to High ↑') : l}
                      </button>
                    );
                  })}
                </div>
                <div className="wgh-right">
                  <div className="wgh-seg" role="group" aria-label="Show prices">
                    <button type="button" className={priceView === 'night' ? 'on' : ''} aria-pressed={priceView === 'night'} onClick={() => setPriceView('night')}>Per night</button>
                    <button type="button" className={priceView === 'total' ? 'on' : ''} aria-pressed={priceView === 'total'} onClick={() => setPriceView('total')}>Total stay</button>
                  </div>
                  {/* computers open the map from "Explore on map" in the filter column; phones get this button */}
                  <button type="button" className="wgh-mapbtn d-lg-none" onClick={() => setMapOpen(true)}><MapIcon size={14} /> Map</button>
                </div>
              </div>
            </div>
          )}

          {!state.loading && nFilters > 0 && filtered.length > 0 && (
            <div className="d-flex flex-wrap gap-2 mb-3">
              <span className="small text-muted align-self-center">{nFilters} filter{nFilters === 1 ? '' : 's'} on</span>
              {f.amenities.includes('pets') && (
                <button type="button" className="btn btn-sm btn-light border rounded-pill" title="Show all stays"
                  onClick={() => setF((old) => ({ ...old, amenities: old.amenities.filter((a) => a !== 'pets') }))}>
                  <PawPrint size={13} /> Pets allowed <X size={13} />
                </button>
              )}
              <button type="button" className="btn btn-sm btn-light border rounded-pill" onClick={clearFilters}><X size={13} /> Clear all</button>
            </div>
          )}

          <CompareBar onCompare={setComparing} />
          {comparing && (
            <Suspense fallback={null}>
              <WishCompare stays={comparing} query={{ checkin: ci, checkout: co, ...occ }} onClose={() => setComparing(null)}
                onOpen={(h) => { setComparing(null); openStay(h); }} />
            </Suspense>
          )}

          {mapOpen && !state.loading && state.hotels.length > 0 && (
            <Suspense fallback={(
              <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(11,30,63,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <span className="bg-white rounded-3 px-4 py-3 fw-semibold shadow"><Loader2 size={16} className="la-spin me-2" />Loading map…</span>
              </div>
            )}>
              <HotelMapExplorer hotels={filtered} allHotels={enriched} f={f} setF={setF} onClear={clearFilters}
                priceBounds={priceBounds} histogram={histogram} nights={nights} priceView={priceView}
                onOpen={(h) => { setMapOpen(false); openStay(h); }} onClose={() => setMapOpen(false)} />
            </Suspense>
          )}

          {!state.loading && list.length > 0 && (
            <div className="wgh-list">
              {list.map((h, i) => {
                const total = h.show_total;
                const perNight = total ? Math.round(total / nights) : null;
                const cardAmenities = CARD_AMENITIES.filter((a) => (h.amenities || []).includes(a)).slice(0, 4);
                const room = h.show_room;
                // Taxes not in the price, for the room whose price is shown (cheapest when no room filter)
                const priceRoom = room || (h.rooms || []).reduce((a, b) => (!a || b.total < a.total ? b : a), null);
                const taxNote = priceRoom ? taxAtHotelText(priceRoom.tax_at_hotel, total, priceView === 'total' ? 1 : nights, priceView === 'total' ? '' : '/night') : '';
                const homestay = h.stay_group === 'homestay';
                const dorm = (h.rooms || []).some(isDormRoom);
                const easy = (h.amenities || []).includes('easy_checkin');
                const r = Number(h.rating) || 0;
                return (
                  <article key={h.id} id={`wgh-card-${h.id}`} className={`wgh-card${homestay ? ' home' : ''}${focusId === h.id ? ' wgv-focus' : ''}`} style={{ '--i': i % PAGE }}>
                    <CardPhotos hotel={h} label={`View ${h.name}`} onOpen={() => openStay(h)} onPhotos={() => openStay(h, { photos: true })}
                      onInfo={(id, x) => { if (x.liked && x.liked.length) setCardInfo((m) => (m[id] ? m : { ...m, [id]: x })); }}
                      extra={<WishHeart hotel={h} />}>
                      {homestay ? (
                        <span className="wgh-tag home"><House size={11} /> Homestay</span>
                      ) : h.property_type && h.property_type !== 'Other' && (
                        <span className="wgh-tag">{h.property_type}</span>
                      )}
                      {dorm && <span className="wgh-tag dorm"><BedDouble size={11} /> Dorm beds</span>}
                    </CardPhotos>

                    <div className="wgh-card-main">
                      {h.stars > 0 && (
                        <div className="wgh-stars" aria-label={`${h.stars} star`}>
                          {Array.from({ length: Math.min(5, h.stars) }).map((_, k) => <Star key={k} size={13} fill="currentColor" />)}
                        </div>
                      )}
                      <h3 className="wgh-name">{h.name}</h3>
                      {(h.area || h.address) && (
                        <div className="wgh-where"><MapPin size={13} /> {h.area ? `${h.area}${h.district ? ` · ${h.district}` : ''}` : h.address}</div>
                      )}
                      {h.beach && <div className="wgh-beach"><Umbrella size={13} /> {beachText(h.beach)}</div>}
                      {cardInfo[h.id] && cardInfo[h.id].liked.length > 0 && (
                        <div className="wgh-liked"><Sparkles size={14} /> <span><b>Guests liked:</b> {cardInfo[h.id].liked.join(', ')}</span></div>
                      )}
                      {ai && ai.info[h.id] && ai.info[h.id].tags.length > 0 && (
                        <div className="wgh-aimatch"><Sparkles size={13} /> <span><b>Matches:</b> {ai.info[h.id].tags.slice(0, 4).join(' · ')}</span></div>
                      )}
                      {homestay && <div className="wgh-home-note">Stay with a local host · homely Goan stay</div>}
                      {(() => {
                        // Ticked benefits from the hotel's real data (never invented).
                        const perks = [];
                        if (h.refundable_available) perks.push('Free cancellation available');
                        if ((h.rooms || []).some((x) => x.meal === 'breakfast')) perks.push('Breakfast included options');
                        if (easy) perks.push('Contactless / express check-in');
                        cardAmenities.forEach((a) => perks.push(AMENITY_LABELS[a]));
                        return perks.length > 0 && (
                          <ul className="wgh-perks">
                            {perks.slice(0, 4).map((x) => <li key={x}><Check size={13} /> {x}</li>)}
                          </ul>
                        );
                      })()}
                      <div className="wgh-room">
                        {room ? (
                          <>
                            <b title={room.name}>{room.name}</b>
                            <span><Coffee size={12} /> {MEAL_LABELS[room.meal] || 'Meal plan'}</span>
                            <span className={room.refundable ? 'ok' : 'no'}>{room.refundable ? <><Check size={12} /> Free cancellation</> : 'Non-refundable'}</span>
                          </>
                        ) : h.room_count > 0
                          ? <span>{h.room_count} room option{h.room_count === 1 ? '' : 's'}{h.refundable_available ? ' · free cancellation available' : ''}</span>
                          : <span className="no">No rooms free on these dates</span>}
                      </div>
                    </div>

                    <div className="wgh-card-side">
                      {r > 0 ? (
                        <div className="wgh-rate">
                          <div><b>{rateWord(r)}</b>{h.review_count ? <small>{Number(h.review_count).toLocaleString('en-IN')} reviews</small> : null}</div>
                          <span>{r.toFixed(1)}</span>
                        </div>
                      ) : <div />}
                      <div className="wgh-price">
                        {total ? (
                          <>
                            <small>{priceView === 'total' ? `Total for ${nights} night${nights === 1 ? '' : 's'}` : 'Per night from'}</small>
                            <b>{money(priceView === 'total' ? total : perNight, 'INR')}</b>
                            {nights > 1 && <em>{priceView === 'total' ? `${money(perNight, 'INR')} / night` : `${money(total, 'INR')} for ${nights} nights`}</em>}
                            {taxNote && <em className="wgh-tax" title="Not included in this price. The hotel collects it at check-in.">{taxNote}</em>}
                            <span className="wgh-cash"><Gift size={11} /> {money(Math.round(total * CASHBACK_PCT / 100), 'INR')} cashback</span>
                          </>
                        ) : <span className="wgh-sold">Sold out for these dates</span>}
                        {fdPick ? (fdCanPick(fdPick, h) && total ? (
                          <button type="button" className="wgh-cta wfd-pick" onClick={() => finishFdPick(h.id)}>Select for my package <ChevronRight size={16} /></button>
                        ) : (
                          <button type="button" className="wgh-cta wfd-nopick" disabled>{total ? `Not a ${fdPick.stars}★ hotel` : 'No rooms on your dates'}</button>
                        )) : (
                          <button type="button" className="wgh-cta" onClick={() => openStay(h)}>
                            {canBook ? 'View & Book' : 'View rooms'} <ChevronRight size={16} />
                          </button>
                        )}
                        <CompareTick hotel={h} />
                      </div>
                    </div>
                  </article>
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

      <style>{`
        .la-spin{animation:laspin 1s linear infinite}@keyframes laspin{to{transform:rotate(360deg)}}
        .la-filters{background:#f3f4f6;border-radius:16px;padding:18px 16px}
        .la-homestay{border:2px solid #198754 !important;background:#f6fbf8}
        /* Filters: full length, scrolling with the page (no small inner scroll box) */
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
        .la-hist-rt div.o{background:#fde2c4}.la-hist-rt div.o.on{background:#f59e0b}
        .la-hist-rt div.b{background:#cfe0f5}.la-hist-rt div.b.on{background:#3b82f6}
        .la-hist-rt div.g{background:#c8ebd5}.la-hist-rt div.g.on{background:#16a34a}
        .la-rq-btn{border:1.5px solid #d6dde6;background:#fff;border-radius:999px;padding:4px 10px;font-size:12.5px;color:#334155;line-height:1.3}
        .la-rq-btn b{color:#15803d}
        .la-rq-btn:hover{border-color:#16a34a}
        .la-rq-btn.on{background:#16a34a;border-color:#16a34a;color:#fff}.la-rq-btn.on b{color:#fff}
        .la-rt-now{display:flex;align-items:center;gap:8px;margin-top:8px}
        .la-rt-now .sc{min-width:46px;text-align:center;padding:5px 8px;border-radius:8px;background:#0B1E3F;color:#fff;font-weight:800;font-size:14px}
        .la-rt-now .to{color:#64748b;font-size:12.5px}
        .la-rt-now small{margin-left:auto;color:#64748b;font-size:12px}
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
