import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, BedDouble, Check, ChevronDown, ChevronRight, Coffee, Eye, Gift, Images, Loader2,
  MapPin, Ruler, Star, Users, Utensils, Wine,
} from 'lucide-react';
import * as api from '../../../services/api';
import { money, nightsBetween, shortDate } from '../../hotelbeds/hotelbedsUi';
import { enrichHotel } from '../LiteApiHotelFilters';
import { distanceKm, formatDistance } from '../../../data/goaPlaces';
import HotelGallery, { groupHotelPhotos } from './HotelGallery';
import RoomDetails from './RoomDetails';
import AmenitiesModal, { groupFacilities } from './HotelAmenities';
import FoodDining, { barItems, foodFacts, isBarItem, mealPlans } from './FoodDining';
import RatePolicy from './RatePolicy';
import FlexDates from './FlexDates';
import { WishHeart } from './Wishlist';
import HotelReviews, { rateWord } from './HotelReviews';
import HotelLocation from './HotelLocation';
import HotelRules from './HotelRules';
import SimilarCompare from './SimilarCompare';
import HotelBookingReview from './HotelBookingReview';
import HotelGuestsPicker from './HotelGuestsPicker';
import { guestsText } from './hotelQuery';
import { setVoiceCtx, useVoiceCmd, voiceNote } from './voiceBus';
import { taxAtHotelText } from './hotelTax';
import './hotelDetails.css';
import Thumb from './Thumb';

const CASHBACK_PCT = 10;
const TABS = [['overview', 'Overview'], ['rooms', 'Rooms'], ['location', 'Location'], ['rules', 'Property Rules'], ['reviews', 'User Reviews'], ['similar', 'Similar Properties']];
const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const isBreakfast = (b) => /breakfast|half board|full board|all inclusive/i.test(b || '');
const boardTitle = (b) => {
  const x = String(b || '').toLowerCase();
  if (!x || x.includes('room only')) return 'Room Only';
  if (x.includes('all inclusive')) return 'All Inclusive';
  if (x.includes('full board')) return 'Room with All Meals';
  if (x.includes('half board')) return 'Room with Breakfast + Lunch/Dinner';
  if (x.includes('breakfast')) return 'Room with Breakfast';
  return b;
};

/** Grey placeholder in the page's shape while the hotel loads. */
function DetailsSkeleton() {
  return (
    <div className="wghd-skel" aria-busy="true" aria-label="Loading hotel">
      <i className="t" />
      <div className="g">
        <i className="big" />
        <div className="col2"><i /><i /></div>
        <div className="side"><i className="l1" /><i className="l2" /><i className="l3" /><i className="btn" /></div>
      </div>
      <i className="l2" /><i className="l3" />
      <div className="chips"><i /><i /><i /><i /></div>
    </div>
  );
}

/**
 * One Nuitee hotel on its own page (/hotels?…&stay=ID): photos by category, the best price, about and
 * amenities, rooms by room type (own photos, size, beds) with every price option, location, rules,
 * guest reviews and similar stays. "Book now" checks the price and opens the booking review step.
 */
export default function HotelDetailsPage({
  hotelId, preview = null, query, bookingEnabled = false, demo = false, similarPool = [], onBack, onOpenHotel, onChangeSearch,
}) {
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const [gallery, setGallery] = useState(null); // { groups, startAt, title }
  const [moreAbout, setMoreAbout] = useState(false);
  const [amenAt, setAmenAt] = useState(null); // amenities box open at this group key
  const [foodOpen, setFoodOpen] = useState(false); // false, or the popup section to open at ('' = top, 'bar')
  const [roomFilter, setRoomFilter] = useState('all');
  const [typesOpen, setTypesOpen] = useState(false);
  const [roomInfo, setRoomInfo] = useState(null); // room type shown in the "More details" box
  const [rateInfo, setRateInfo] = useState(null); // { rate, group } shown in the price "More Details" box
  const [activeTab, setActiveTab] = useState('overview');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [pre, setPre] = useState(null); // prebook result -> booking review step
  const roomsN = query.rooms || 1;
  const kids = query.children || [];
  const kidsKey = kids.join(',');
  // Many guests in few rooms is the usual reason a hotel shows nothing: say so instead of only "other dates".
  const crowded = (query.adults + kids.length) / roomsN > 3;
  const noRoomsTip = crowded
    ? `No room here fits ${query.adults + kids.length} guests in ${roomsN} room${roomsN === 1 ? '' : 's'} on these dates. Try adding a room, or other dates.`
    : 'Try other dates.';
  const fromQuery = () => ({ checkin: query.checkin, checkout: query.checkout, adults: query.adults, rooms: roomsN, children: kids, pets: Boolean(query.pets) });
  const [edit, setEdit] = useState(fromQuery);
  const [guestsOpen, setGuestsOpen] = useState(false);
  const guestsRef = useRef(null);
  const tabsRef = useRef(null);

  useEffect(() => { setEdit(fromQuery()); }, [query.checkin, query.checkout, query.adults, roomsN, kidsKey, query.pets]);
  useEffect(() => {
    if (!guestsOpen) return undefined;
    const close = (e) => { if (guestsRef.current && !guestsRef.current.contains(e.target)) setGuestsOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [guestsOpen]);

  useEffect(() => {
    let off = false;
    setState((s) => ({ ...s, loading: true, error: '' }));
    api.liteapiHotel({
      hotel_id: hotelId, checkin: query.checkin, checkout: query.checkout, adults: query.adults,
      rooms: roomsN, children: kidsKey ? kidsKey.split(',').map(Number) : [],
    }).then((res) => {
      if (off) return;
      if (!res || !res.success) setState({ loading: false, error: (res && res.error) || 'Could not load this hotel.', data: null });
      else setState({ loading: false, error: '', data: res });
    });
    return () => { off = true; };
  }, [hotelId, query.checkin, query.checkout, query.adults, roomsN, kidsKey]);

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'auto' }); }, [hotelId]);

  // Browser Back from the booking review step returns to this page (not to the list).
  useEffect(() => {
    const onPop = (e) => { if (!(e.state && e.state.wgReview)) setPre(null); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Tab bar follows the section on screen.
  useEffect(() => {
    if (state.loading || pre) return undefined;
    const els = TABS.map(([k]) => document.getElementById(`wghd-${k}`)).filter(Boolean);
    if (!els.length || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((x) => x.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis[0]) setActiveTab(vis[0].target.id.replace('wghd-', ''));
    }, { rootMargin: '-140px 0px -55% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [state.loading, state.data, pre]);

  const d = state.data && state.data.hotel;
  const nights = Math.max(1, nightsBetween(query.checkin, query.checkout));
  const rates = (state.data && state.data.rooms) || [];
  const geo = useMemo(() => (d && Number(d.latitude) && Number(d.longitude) ? enrichHotel({ latitude: Number(d.latitude), longitude: Number(d.longitude) }) : null), [d]);
  // Hotel photos by label; room-type photos have their own "Room Photos" tab in the gallery.
  // Photos without a caption are sorted by AI on the server (once per hotel, then kept); the page asks in the
  // background, a few photos at a time, and the photo sections update as answers come in.
  const [aiCats, setAiCats] = useState({});
  const aiFor = d ? hotelId : '';
  useEffect(() => {
    if (!aiFor) return undefined;
    let off = false;
    let rounds = 0;
    const ask = () => {
      rounds += 1;
      api.liteapiHotelPhotoCats(aiFor).then((res) => {
        if (off || !res || !res.success) return;
        if (res.cats && Object.keys(res.cats).length) setAiCats(res.cats);
        if (res.ai && res.pending > 0 && !res.limited && rounds < 12) setTimeout(ask, res.busy ? 4000 : 300);
      }).catch(() => {});
    };
    ask();
    return () => { off = true; };
  }, [aiFor]);
  const photoGroups = useMemo(() => groupHotelPhotos(d ? d.images : [], aiCats), [d, aiCats]);
  const allPhotos = (d && d.images ? d.images.map((x) => x.url) : []);
  // Same count as the photo page: room-type photos join "Room", a picture already there is not counted twice.
  const photoCount = useMemo(() => {
    const pic = (u) => (String(u).match(/(\d{6,})\.[a-z]+(?:\?|$)/i) || [])[1] || String(u);
    const roomGroup = photoGroups.find((g) => g.key === 'room');
    const seen = new Set((roomGroup ? roomGroup.photos : []).map(pic));
    let extra = 0;
    (d ? d.room_types || [] : []).forEach((t) => (t.photos || []).forEach((u) => { const k = pic(u); if (!seen.has(k)) { seen.add(k); extra += 1; } }));
    return photoGroups.reduce((n, g) => n + g.photos.length, 0) + extra;
  }, [photoGroups, d]);

  // Prices grouped under their room type; prices with no matching room type go to "Other room options".
  const groups = useMemo(() => {
    if (!d) return [];
    const types = {};
    (d.room_types || []).forEach((t) => { types[t.id] = t; });
    const by = {};
    const seen = new Set();
    // Cheapest first, then one option per meal plan + cancellation in each room type (many suppliers sell the same room).
    [...rates].sort((a, b) => a.total - b.total).forEach((r) => {
      const id = r.room_type_id && types[r.room_type_id] ? r.room_type_id : '_other';
      const key = `${id}|${id === '_other' ? r.name : ''}|${boardTitle(r.board)}|${r.refundable}`;
      if (seen.has(key)) return;
      seen.add(key);
      (by[id] = by[id] || []).push(r);
    });
    return Object.entries(by).map(([id, list]) => ({
      id,
      type: types[id] || null,
      name: types[id] ? types[id].name.split(/\s[-\u2013\u2014]\s/)[0] : 'Other room options',
      rates: list.sort((a, b) => a.total - b.total),
      from: Math.min(...list.map((x) => x.total)),
    })).sort((a, b) => (a.id === '_other') - (b.id === '_other') || a.from - b.from);
  }, [d, rates]);
  const best = useMemo(() => {
    let b = null;
    groups.forEach((g) => g.rates.forEach((r) => { if (!b || r.total < b.rate.total) b = { rate: r, group: g }; }));
    return b;
  }, [groups]);
  // "WOW GOA suggests": the next room type up, when it costs at most 40% more per night than the cheapest room.
  const upgrade = useMemo(() => {
    const real = groups.filter((g) => g.id !== '_other');
    if (real.length < 2) return null;
    const a = real[0].rates[0];
    const b = real[1].rates.find((r) => isBreakfast(r.board) && !isBreakfast(a.board)) || real[1].rates[0];
    const nn = Math.max(1, nightsBetween(query.checkin, query.checkout));
    const diff = Math.round((b.total - a.total) / nn);
    if (diff <= 0 || diff > (a.total / nn) * 0.4) return null;
    return { from: real[0], to: real[1], diff, breakfast: isBreakfast(b.board) && !isBreakfast(a.board), refund: b.refundable && !a.refundable };
  }, [groups, query.checkin, query.checkout]);
  const shownGroups = groups.map((g) => ({
    ...g,
    rates: g.rates.filter((r) => roomFilter === 'all' || (roomFilter === 'breakfast' ? isBreakfast(r.board) : r.refundable)),
  })).filter((g) => g.rates.length);

  const similar = useMemo(() => {
    if (!d) return [];
    const me = (similarPool || []).find((h) => h.id === d.id);
    const price = me && me.min_total ? me.min_total : best ? best.rate.total : 0;
    const area = me ? me.area : '';
    const group = me ? me.stay_group : '';
    const lat = Number(d.latitude);
    const lng = Number(d.longitude);
    return (similarPool || []).filter((h) => h.id !== d.id && h.min_total && h.photo)
      .map((h) => {
        const km = lat && lng && Number(h.latitude) && Number(h.longitude) ? distanceKm(lat, lng, Number(h.latitude), Number(h.longitude)) : null;
        return {
          h,
          km,
          s: (area && h.area === area ? 2 : 0) + (group && h.stay_group === group ? 1 : 0)
            + (km != null ? (km <= 3 ? 2 : km <= 6 ? 1 : 0) : 0)
            + (price && Math.abs(h.min_total - price) / price < 0.4 ? 1 : 0) + (Number(h.rating) >= 8 ? 0.5 : 0),
        };
      })
      .sort((a, b) => b.s - a.s || Math.abs(a.h.min_total - price) - Math.abs(b.h.min_total - price))
      .slice(0, 10);
  }, [d, similarPool, best]);

  // Voice assistant: light up the part of the page the answer is about for a few seconds
  const flash = (el) => {
    if (!el) return;
    el.classList.remove('wgv-focus');
    void el.offsetWidth; // restart the glow when the same part is asked about again
    el.classList.add('wgv-focus');
    setTimeout(() => el.classList.remove('wgv-focus'), 6000);
  };

  const goTo = (k) => {
    setActiveTab(k);
    const el = document.getElementById(`wghd-${k}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const book = (r) => {
    if (!r.offer_id || busy) return;
    setBusy(r.offer_id); setError('');
    api.liteapiPrebook(r.offer_id).then((res) => {
      setBusy('');
      if (!res || !res.success) { setError((res && res.error) || 'This room is no longer available. Please pick another.'); return; }
      setPre(res);
      try { window.history.pushState({ ...(window.history.state || {}), wgResults: true, wgReview: true }, '', window.location.href); } catch (e) { /* ignore */ }
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  };
  const leaveReview = () => {
    if (window.history.state && window.history.state.wgReview) window.history.back();
    else setPre(null);
  };

  const submitDates = (e) => {
    e.preventDefault();
    if (!edit.checkin || !edit.checkout || edit.checkout <= edit.checkin) { setError('Check-out must be after check-in.'); return; }
    if (nightsBetween(edit.checkin, edit.checkout) > 30) { setError('Please choose 30 nights or fewer.'); return; }
    setError('');
    onChangeSearch(edit);
  };

  const heroPhotos = allPhotos.length ? allPhotos : preview && preview.photo ? [preview.photo] : [];
  const name = (d && d.name) || (preview && preview.name) || 'Hotel';

  // This stay as the first column of "Similar Properties". (A hook: must stay above the early return below.)
  const meCol = useMemo(() => {
    if (!d) return null;
    const me = (similarPool || []).find((h) => h.id === d.id);
    const total = best ? best.rate.total : me && me.min_total ? me.min_total : 0;
    return {
      id: d.id, name, photo: heroPhotos[0] || (me && me.photo) || '', stars: Number(d.stars) || 0,
      rating: Number(d.rating) || 0, reviews: Number(d.review_count) || 0,
      night: total ? Math.round(total / nights) : 0,
      tax: best ? taxAtHotelText(best.rate.tax_at_hotel, best.rate.total, nights, '') : '',
      type: (me && me.property_type) || d.hotel_type || '',
      dist: geo && geo.beach ? `${formatDistance(geo.beach.km).replace(/^about /, '')} from ${geo.beach.name}` : '',
      refund: rates.some((r) => r.refundable),
      breakfast: rates.some((r) => isBreakfast(r.board)),
      area: (me && me.area) || (preview && preview.area) || d.city || '',
    };
  }, [d, similarPool, best, rates, nights, geo, preview, name, heroPhotos[0]]); // eslint-disable-line react-hooks/exhaustive-deps

  // (Hooks must stay above the early return below.) Opened from a card's "N Photos" button: show the photo page as soon as the hotel is loaded.
  const photosOpened = useRef(false);
  useEffect(() => {
    if (!d || photosOpened.current || !(preview && preview.openPhotos)) return;
    photosOpened.current = true;
    if (photoGroups.length) setGallery({ title: name, groups: photoGroups, startAt: null });
  }, [d]);

  // Voice assistant (hooks: above the early return). The hotel in a few words, and its commands.
  const roomGroups = groups.filter((g) => g.id !== '_other');
  useEffect(() => {
    if (!d) return;
    setVoiceCtx('hotel', {
      id: d.id, name, stars: Number(d.stars) || 0, rating: Number(d.rating) || null, reviews: Number(d.review_count) || 0,
      area: (preview && preview.area) || d.city || '', address: d.address || '',
      beach: geo && geo.beach ? `${formatDistance(geo.beach.km)} from ${geo.beach.name}` : '',
      checkin_time: d.checkin_time || '', checkout_time: d.checkout_time || '',
      facilities: (d.facilities || []).slice(0, 25), guests_liked: (d.pros || []).slice(0, 4),
      nights, rooms_available: roomGroups.length, booking_open: Boolean(bookingEnabled),
      rooms: roomGroups.slice(0, 8).map((g, i) => {
        const t = g.type || {};
        return {
          n: i + 1, name: g.name, price_per_night_inr: Math.round(g.from / nights), meal: boardTitle(g.rates[0].board),
          free_cancellation: g.rates.some((r) => r.refundable), breakfast_option: g.rates.some((r) => isBreakfast(r.board)),
          size: t.size || '', view: t.view || '', beds: (t.beds || []).join(', '), sleeps: t.max_occupancy || null,
          amenities: (t.amenities || []).slice(0, 10),
        };
      }),
    });
  }, [d, groups, nights, geo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => setVoiceCtx('hotel', null), []);
  useVoiceCmd((a) => {
    if (!d) return;
    if (a.type === 'photos') {
      if (photoGroups.length) setGallery({ title: name, groups: photoGroups, startAt: null });
    } else if (a.type === 'rooms' && !pre) {
      setGallery(null); goTo('rooms');
    } else if (a.type === 'room_info' && !pre) {
      const g = roomGroups[(a.n || 1) - 1];
      const el = g && document.getElementById(`wghd-rt-${g.id}`);
      setGallery(null);
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); flash(el); } else goTo('rooms');
    } else if (a.type === 'focus' && !pre) {
      // The answer is about one room or one part of this hotel page: scroll there and light it up
      if (a.room) {
        const g = roomGroups[a.room - 1];
        const el = g && document.getElementById(`wghd-rt-${g.id}`);
        setGallery(null);
        if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); flash(el); }
        return;
      }
      if (a.section === 'photos') { if (photoGroups.length) setGallery({ title: name, groups: photoGroups, startAt: null }); return; }
      const id = { overview: 'wghd-overview', about: 'wghd-about', amenities: 'wghd-amenities', food: 'wghd-food', rooms: 'wghd-rooms', location: 'wghd-location', rules: 'wghd-rules', reviews: 'wghd-reviews' }[a.section];
      const el = id && document.getElementById(id);
      if (!el) return;
      setGallery(null);
      if (TABS.some(([k]) => `wghd-${k}` === id)) setActiveTab(id.replace('wghd-', ''));
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      flash(el);
    } else if (a.type === 'book' && !pre) {
      if (!bookingEnabled) { voiceNote('Online booking is not open on this site yet. Please call or WhatsApp WOW GOA to book.'); return; }
      const g = a.n ? roomGroups[a.n - 1] : null;
      const r = g ? g.rates[0] : best && best.rate;
      setGallery(null);
      if (r) book(r); else voiceNote('No room is free on these dates. Please try other dates.');
    }
  });

  if (pre && d) {
    return (
      <HotelBookingReview hotel={d} photo={heroPhotos[0]} query={query} pre={pre} demo={demo} onBack={leaveReview}
        onFinished={() => { try { window.history.replaceState({ ...(window.history.state || {}), wgReview: false }, ''); } catch (e) { /* ignore */ } }} />
    );
  }

  const openGallery = (key, index = null) => setGallery({
    title: name, groups: photoGroups, startAt: index == null ? null : { group: key, index },
  });
  const roomGallery = (t, i = 0) => setGallery({ title: name, groups: photoGroups, startAt: { group: `rt-${t.id}`, index: i } });
  const facilities = d ? d.facilities || [] : [];
  const facGroups = groupFacilities(facilities);
  const facGroup = (k) => facGroups.find((g) => g.key === k);
  const diningPhotos = (photoGroups.find((g) => g.key === 'dining') || { photos: [] }).photos;
  const foodItems = facGroup('food') ? facGroup('food').items : [];
  const food = foodFacts(d, foodItems);
  const plans = mealPlans(rates, boardTitle);
  const bars = d ? barItems(d) : [];
  const eatItems = foodItems.filter((t) => !isBarItem(t));
  const foodChips = [food.restaurant && 'Restaurant', food.roomService && 'Room service', food.breakfast && (food.breakfastType ? `${food.breakfastType.charAt(0).toUpperCase()}${food.breakfastType.slice(1)} breakfast` : 'Breakfast')].filter(Boolean);
  const wishHotel = d ? { ...d, id: hotelId, photo: heroPhotos[0] || '', area: (preview && preview.area) || '' } : preview;
  const about = d ? d.description || '' : '';
  const rating = d ? Number(d.rating) || 0 : 0;

  return (
    <div className="wghd">
      <nav className="wghd-crumb" aria-label="Breadcrumb">
        <button type="button" onClick={onBack}>Hotels in Goa</button> <ChevronRight size={13} /> <span>{name}</span>
      </nav>
      <div className="wghd-head">
        <button type="button" className="wghd-back" onClick={onBack} aria-label="Back to all stays"><ArrowLeft size={20} /></button>
        <div>
          <h1>{name}
            {d && d.stars > 0 && <span className="wghd-stars">{Array.from({ length: Math.min(5, d.stars) }).map((_, k) => <Star key={k} size={15} fill="currentColor" />)}</span>}
          </h1>
          {d && (d.address || d.city) && <div className="wghd-addr"><MapPin size={14} /> {[d.address, d.city].filter(Boolean).join(', ')}</div>}
        </div>
        {wishHotel && <WishHeart hotel={wishHotel} variant="text" className="ms-auto" />}
        {d && state.data.environment === 'test' && <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle">Nuitee test</span>}
      </div>

      {error && (
        <div className="alert alert-danger d-flex justify-content-between align-items-start py-2">
          <span className="small">{error}</span>
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setError('')} />
        </div>
      )}

      {state.loading && <DetailsSkeleton />}
      {!state.loading && state.error && (
        <div className="alert alert-warning">{state.error} <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={onBack}>Back to all stays</button></div>
      )}

      {!state.loading && d && (
        <>
          {/* 1. Photos, about and amenities (left) + best price, rating, location (right) */}
          <div className="wghd-top" id="wghd-overview">
            <div className="wghd-topl">
              <div className="wghd-photos">
                <button type="button" className="p0" onClick={() => openGallery(photoGroups[0] ? photoGroups[0].key : '', null)} aria-label="See all photos">
                  {heroPhotos[0] ? <Thumb src={heroPhotos[0]} w={1300} alt={name} onFail={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="wghd-nophoto"><Images size={30} /></span>}
                  {photoCount > 0 && <span className="wghd-allph"><Images size={14} /> {photoCount} Property Photos <ChevronRight size={14} /></span>}
                </button>
                {heroPhotos.slice(1, 3).map((u, i) => (
                  <button key={u} type="button" className={`p${i + 1}`} onClick={() => openGallery(photoGroups[0] ? photoGroups[0].key : '', null)} aria-label="See all photos">
                    <Thumb src={u} w={640} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                  </button>
                ))}
              </div>
              <h2 className="wghd-h" id="wghd-about">About Property</h2>
              {about ? (
                <p className="wghd-about">{moreAbout || about.length <= 260 ? about : `${about.slice(0, 260)}…`}
                  {about.length > 260 && <button type="button" className="wghd-link ms-1" onClick={() => setMoreAbout((x) => !x)}>{moreAbout ? 'Show less' : 'Read more'}</button>}
                </p>
              ) : <p className="text-muted small">No description from the hotel.</p>}
              {facilities.length > 0 && (
                <>
                  <div className="wghd-hl">
                    {['activities', 'food', 'wellness', 'family'].map(facGroup).filter(Boolean).map((g) => (
                      <button key={g.key} type="button" onClick={() => setAmenAt(g.key)}><g.Icon size={14} /> {g.label}</button>
                    ))}
                  </div>
                  <h2 className="wghd-h" id="wghd-amenities">Amenities</h2>
                  <ul className="wghd-amen">
                    {facilities.slice(0, 8).map((f) => <li key={f}><Check size={14} /> {f}</li>)}
                  </ul>
                  {facilities.length > 8 && <button type="button" className="wghd-link" onClick={() => setAmenAt(facGroups[0] ? facGroups[0].key : '')}>View All ({facilities.length})</button>}
                </>
              )}
              {(foodItems.length > 0 || diningPhotos.length > 0 || food.any || bars.length > 0) && (
                <div className="wghd-food" id="wghd-food">
                  <h2 className="wghd-h"><Utensils size={17} /> Food and Dining</h2>
                  {foodChips.length > 0 && <div className="wghd-food-c">{foodChips.map((t) => <span key={t}><Check size={13} /> {t}</span>)}</div>}
                  {(food.bar || bars.length > 0) && (
                    <button type="button" className="wghd-bar" onClick={() => setFoodOpen('bar')}>
                      <Wine size={16} /> <b>Bar &amp; Drinks</b>
                      <span>{bars.length ? bars.slice(0, 4).join(' · ') : 'Bar on site'}{bars.length > 4 ? ` +${bars.length - 4} more` : ''}</span>
                      <ChevronRight size={15} />
                    </button>
                  )}
                  {eatItems.length > 0 && (
                    <ul className="wghd-food-l">{eatItems.slice(0, 6).map((t) => <li key={t}>{t}</li>)}</ul>
                  )}
                  {diningPhotos.length > 0 && (
                    <div className="wghd-food-ph">
                      {diningPhotos.slice(0, 4).map((u, i) => (
                        <button key={u} type="button" onClick={() => openGallery('dining', i)} aria-label={`Dining photo ${i + 1}`}>
                          <Thumb src={u} w={420} alt="" loading="lazy" onFail={(e) => { e.currentTarget.parentElement.style.display = 'none'; }} />
                          {i === 3 && diningPhotos.length > 4 && <span>+{diningPhotos.length - 4}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  <button type="button" className="wghd-link" onClick={() => setFoodOpen('')}>View Food &amp; Dining details <ChevronRight size={14} /></button>
                </div>
              )}
            </div>

            <aside className="wghd-side">
              <div className="wghd-best">
                {best ? (
                  <>
                    <h3>{best.group.name}</h3>
                    {(best.group.type?.max_adults || best.rate.max_occupancy) ? <div className="fits">Fits {best.group.type?.max_adults || best.rate.max_occupancy} adults</div> : null}
                    <ul>
                      <li><Coffee size={14} /> {boardTitle(best.rate.board)}</li>
                      <li className={best.rate.refundable ? 'ok' : 'no'}>{best.rate.refundable ? <><Check size={14} /> Free cancellation{best.rate.free_cancel_until ? ` till ${shortDate(String(best.rate.free_cancel_until).slice(0, 10))}` : ''}</> : 'Non-refundable'}</li>
                    </ul>
                    <div className="price"><small>Per night{roomsN > 1 ? ` · all ${roomsN} rooms` : ''}</small><b>{money(Math.round(best.rate.total / nights), 'INR')}</b>
                      {nights > 1 && <em>{money(best.rate.total, 'INR')} for {nights} nights</em>}
                      {taxAtHotelText(best.rate.tax_at_hotel, best.rate.total, nights, '/night') && <em className="wghd-tax">{taxAtHotelText(best.rate.tax_at_hotel, best.rate.total, nights, '/night')}</em>}</div>
                    <span className="wgh-cash"><Gift size={11} /> {money(Math.round(best.rate.total * CASHBACK_PCT / 100), 'INR')} cashback</span>
                    {bookingEnabled ? (
                      <button type="button" className="wgh-cta" disabled={!!busy} onClick={() => book(best.rate)}>
                        {busy === best.rate.offer_id ? <Loader2 size={16} className="la-spin" /> : 'BOOK THIS NOW'}
                      </button>
                    ) : null}
                    {rates.length > 1 && (
                      <div className="more"><span>More options available, including meal plans</span>
                        <button type="button" onClick={() => goTo('rooms')}>VIEW ALL ({rates.length})</button></div>
                    )}
                  </>
                ) : (
                  <div className="none"><b>No rooms free on these dates.</b><span>{noRoomsTip}</span>
                    <button type="button" className="wgh-cta" onClick={() => goTo('rooms')}>{crowded ? 'CHANGE ROOMS / DATES' : 'CHANGE DATES'}</button></div>
                )}
              </div>
              <div className="wghd-mini">
                {rating > 0 && (
                  <div className="r">
                    <span className="sc">{rating.toFixed(1)}</span>
                    <div><b>{rateWord(rating)}</b><small>{Number(d.review_count || 0).toLocaleString('en-IN')} ratings</small></div>
                    <button type="button" onClick={() => goTo('reviews')}>All Reviews</button>
                  </div>
                )}
                <div className="l">
                  <span className="pin"><MapPin size={18} /></span>
                  <div><b>{(preview && preview.area) || d.city || 'Goa'}</b>{geo && geo.beach && <small>{formatDistance(geo.beach.km)} from {geo.beach.name}</small>}</div>
                  <button type="button" onClick={() => goTo('location')}>See on Map</button>
                </div>
              </div>
            </aside>
          </div>

          {/* 2. Section tabs (stick under the header) */}
          <div className="wghd-tabs" ref={tabsRef} role="tablist" aria-label="Hotel sections">
            {TABS.filter(([k]) => k !== 'similar' || similar.length).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={activeTab === k} className={activeTab === k ? 'on' : ''} onClick={() => goTo(k)}>{l}</button>
            ))}
          </div>

          {/* 4. Change dates + rooms */}
          <section id="wghd-rooms" className="wghd-sec">
            <form className="wghd-dates" onSubmit={submitDates}>
              <div>
                <h3>Change Dates and Guest(s)</h3>
                {(d.checkin_time || d.checkout_time) && <small>{d.checkin_time && <>Check-in: {d.checkin_time}</>}{d.checkin_time && d.checkout_time && ' | '}{d.checkout_time && <>Check-out: {d.checkout_time}</>}</small>}
              </div>
              <div className="f">
                <label>Check-in<input type="date" className="form-control" value={edit.checkin} min={ymd(new Date())} onChange={(e) => setEdit((x) => ({ ...x, checkin: e.target.value }))} required /></label>
                <label>Check-out<input type="date" className="form-control" value={edit.checkout} min={edit.checkin} onChange={(e) => setEdit((x) => ({ ...x, checkout: e.target.value }))} required /></label>
                <div className="wghd-guests" ref={guestsRef}>
                  <span className="wghd-guests-l">Rooms &amp; Guests</span>
                  <button type="button" className="form-select text-start" aria-expanded={guestsOpen} onClick={() => setGuestsOpen((x) => !x)}>
                    {guestsText(edit)}
                  </button>
                  {guestsOpen && (
                    <HotelGuestsPicker className="wghg-pop-light" value={edit} showPets={false}
                      onApply={(v) => { setEdit((x) => ({ ...x, ...v })); setGuestsOpen(false); }} />
                  )}
                </div>
                <button type="submit" className="wghd-upd">UPDATE SEARCH</button>
              </div>
            </form>

            <FlexDates hotelId={hotelId} query={query} nights={nights}
              onPick={(checkin, checkout) => onChangeSearch({ ...fromQuery(), checkin, checkout })} />

            <div className="wghd-roomhead">
              <div className="wghd-types">
                <button type="button" onClick={() => setTypesOpen((x) => !x)} aria-expanded={typesOpen} disabled={!groups.length}>
                  {groups.length} Room Type{groups.length === 1 ? '' : 's'} <ChevronDown size={16} />
                </button>
                {typesOpen && (
                  <div className="menu">
                    {groups.map((g) => (
                      <button key={g.id} type="button" onClick={() => { setTypesOpen(false); document.getElementById(`wghd-rt-${g.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                        <b>{g.name}</b><small>Starting @ {money(Math.round(g.from / nights), 'INR')} / night</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="wghd-chips" role="group" aria-label="Filter rooms">
                {[['all', 'All rooms'], ['breakfast', 'Breakfast included'], ['refundable', 'Free cancellation']].map(([k, l]) => (
                  <button key={k} type="button" className={roomFilter === k ? 'on' : ''} aria-pressed={roomFilter === k} onClick={() => setRoomFilter(k)}>{l}</button>
                ))}
              </div>
              <span className="wghd-stay">{shortDate(query.checkin)} → {shortDate(query.checkout)} · {nights} night{nights === 1 ? '' : 's'} · {guestsText({ rooms: roomsN, adults: query.adults, children: kids })}{roomsN > 1 ? ' · prices for all rooms' : ''}</span>
            </div>

            {!bookingEnabled && rates.length > 0 && (
              <div className="alert alert-info small">Online booking for these hotels is coming soon. To book now, please contact WOW GOA.</div>
            )}
            {rates.length === 0 && <div className="alert alert-light border small">No rooms free on these dates. {noRoomsTip}</div>}
            {rates.length > 0 && shownGroups.length === 0 && (
              <div className="alert alert-light border small">No rooms match this filter. <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setRoomFilter('all')}>Show all rooms</button></div>
            )}

            {shownGroups.map((g) => {
              const t = g.type;
              const photos = t && t.photos.length ? t.photos : [];
              const up = upgrade && upgrade.from.id === g.id && shownGroups.some((x) => x.id === upgrade.to.id) ? upgrade : null;
              return (
                <React.Fragment key={g.id}>
                <article id={`wghd-rt-${g.id}`} className="wghd-room">
                  <div className="wghd-room-l">
                    {photos.length > 0 ? (
                      <button type="button" className="ph" onClick={() => roomGallery(t)} aria-label={`${g.name} photos`}>
                        <Thumb src={photos[0]} w={640} alt={g.name} loading="lazy" onFail={(e) => { if (photos[1] && e.currentTarget.src !== photos[1]) e.currentTarget.src = photos[1]; }} />
                        <span>{photos.length} PHOTO{photos.length === 1 ? '' : 'S'} <ChevronRight size={13} /></span>
                      </button>
                    ) : heroPhotos[0] ? (
                      <div className="ph nolink"><Thumb src={heroPhotos[0]} w={640} alt="" loading="lazy" /><span>Hotel photo</span></div>
                    ) : null}
                    <h3>{g.name}</h3>
                    {t && (
                      <ul className="facts">
                        {t.size && <li><Ruler size={14} /> {t.size}</li>}
                        {t.view && <li><Eye size={14} /> {t.view}</li>}
                        {t.beds.length > 0 && <li><BedDouble size={14} /> {t.beds.join(', ')}</li>}
                        {(t.max_adults || t.max_occupancy) ? <li><Users size={14} /> Max {t.max_adults || t.max_occupancy} adults</li> : null}
                      </ul>
                    )}
                    {t && t.amenities.length > 0 && (
                      <ul className="amen">{t.amenities.slice(0, 6).map((a) => <li key={a}>{a}</li>)}</ul>
                    )}
                    {t && (t.amenities.length > 6 || t.description || t.photos.length > 0) && (
                      <button type="button" className="wghd-link" onClick={() => setRoomInfo({ room: t, gid: g.id })}>More Details</button>
                    )}
                  </div>
                  <div className="wghd-room-r">
                    {g.rates.map((r, i) => {
                      const per = Math.round(r.total / nights);
                      return (
                        <div key={`${r.offer_id}-${i}`} className="wghd-rate">
                          <div className="what">
                            <h4>{boardTitle(r.board)}</h4>
                            <ul>
                              {isBreakfast(r.board) && <li><Coffee size={13} /> {r.board}</li>}
                              <li className={r.refundable ? 'ok' : 'no'}>
                                {r.refundable ? <><Check size={13} /> Free cancellation{r.free_cancel_until ? ` till ${shortDate(String(r.free_cancel_until).slice(0, 10))}` : ''}</> : 'Non-refundable'}
                              </li>
                              {r.max_occupancy ? <li><Users size={13} /> Up to {r.max_occupancy} guests</li> : null}
                            </ul>
                            <button type="button" className="wghd-link wghd-ratemore" onClick={() => setRateInfo({ rate: r, group: g })}>More Details</button>
                            {r.name && g.type && r.name.toLowerCase() !== g.type.name.toLowerCase() && <small className="as">Listed as: {r.name}</small>}
                            {!g.type && <small className="as">{r.name}</small>}
                          </div>
                          <div className="buy">
                            <b>{money(per, 'INR')}</b>
                            <small>per night{roomsN > 1 ? ` · ${roomsN} rooms` : ''}{nights > 1 ? ` · ${money(r.total, 'INR')} total` : ''}</small>
                            {r.tax_at_hotel > 0 && <small className="wghd-tax">{taxAtHotelText(r.tax_at_hotel, r.total, nights, '/night')}</small>}
                            <span className="wgh-cash"><Gift size={11} /> {money(Math.round(r.total * CASHBACK_PCT / 100), 'INR')} cashback</span>
                            {bookingEnabled && (
                              <button type="button" className="wgh-cta" disabled={!!busy || !r.offer_id} onClick={() => book(r)}>
                                {busy === r.offer_id ? <Loader2 size={15} className="la-spin" /> : 'BOOK NOW'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
                {up && (
                  <div className="wghd-up">
                    <span className="tag">WOW GOA SUGGESTS</span>
                    <p>Upgrade to <b>{up.to.name}</b> for just <b>{money(up.diff, 'INR')}</b> more per night.{up.breakfast ? ' Includes breakfast as well.' : ''}{up.refund ? ' Comes with free cancellation.' : ''}</p>
                    <button type="button" className="wghd-link" onClick={() => { const el = document.getElementById(`wghd-rt-${up.to.id}`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>View room <ChevronRight size={14} /></button>
                  </div>
                )}
                </React.Fragment>
              );
            })}
          </section>

          {/* 5. Location */}
          <section id="wghd-location" className="wghd-sec">
            <h2>Location</h2>
            <HotelLocation hotel={{ ...d, name }} geo={geo} nearbyPool={similarPool} nights={nights} onOpenHotel={onOpenHotel} />
          </section>

          {/* 6. Property rules */}
          <section id="wghd-rules" className="wghd-sec">
            <h2>Property Rules</h2>
            <HotelRules hotel={d} />
          </section>

          {/* 7. Reviews */}
          <section id="wghd-reviews" className="wghd-sec">
            <h2>User Rating &amp; Reviews</h2>
            <HotelReviews hotel={d} />
          </section>

          {/* 8. Similar properties */}
          {similar.length > 0 && (
            <section id="wghd-similar" className="wghd-sec">
              <h2>Similar Properties</h2>
              <SimilarCompare current={meCol} list={similar} nights={nights} onOpen={onOpenHotel} onSelectHere={() => goTo('rooms')} />
            </section>
          )}
        </>
      )}

      {gallery && (
        <HotelGallery title={gallery.title} groups={photoGroups} startAt={gallery.startAt} onClose={() => setGallery(null)}
          roomTypes={d ? d.room_types || [] : []} facilities={facilities}
          onSelectRoom={rates.length ? () => { setGallery(null); setTimeout(() => goTo('rooms'), 50); } : null} />
      )}

      {rateInfo && (
        <RatePolicy rate={rateInfo.rate} title={boardTitle(rateInfo.rate.board)} roomName={rateInfo.group.name} room={rateInfo.group.type} nights={nights} roomsN={roomsN}
          checkin={query.checkin} checkinTime={d ? d.checkin_time : ''} onClose={() => setRateInfo(null)} />
      )}
      {foodOpen !== false && d && (
        <FoodDining title={name} hotel={d} foodItems={foodItems} photos={diningPhotos} plans={plans} startAt={foodOpen}
          onPhoto={(i) => { setFoodOpen(false); openGallery('dining', i); }}
          onRooms={() => {
            setFoodOpen(false);
            setRoomFilter('breakfast');
            setTimeout(() => { const el = document.getElementById('wghd-rooms'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
          }}
          onClose={() => setFoodOpen(false)} />
      )}
      {amenAt !== null && facGroups.length > 0 && (
        <AmenitiesModal title={name} groups={facGroups} startAt={amenAt} onClose={() => setAmenAt(null)} />
      )}

      {roomInfo && (
        <RoomDetails room={roomInfo.room} hotelName={name} onClose={() => setRoomInfo(null)}
          onSelect={() => {
            const el = document.getElementById(`wghd-rt-${roomInfo.gid}`);
            setRoomInfo(null);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }} />
      )}
    </div>
  );
}
