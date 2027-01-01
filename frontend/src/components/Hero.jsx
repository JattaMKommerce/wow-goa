import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  MapPin,
  Users, Search, ChevronRight, X, Sparkles, Navigation, 
  Compass, Car, Hotel, Plane, Check, Info, Clock, ArrowRight, ShieldCheck, Plus, Minus, ChevronDown, ArrowLeftRight,
  Armchair, Sofa, Briefcase, Crown, Star, Loader2
} from 'lucide-react';
import { inr as tourPrice } from './liteapi/experience/expUi';
import * as api from '../services/api';
import { getTodayDateStr, getNextDayDateStr, addDays } from '../utils/dateUtils';
import { useIntroDone } from '../utils/introGate';
import { GOA_DESTINATIONS, TYPEWRITER_WORDS } from '../data/goaDestinations';
import { GOA_BEACHES } from '../data/goaPlaces';
import { toQuery as flightResultsQuery, NEARBY, NEARBY_NAME } from './liteapi/flight/flightQuery';
import { hotelResultsQuery } from './liteapi/hotel/hotelQuery';
import HotelGuestsPicker from './liteapi/hotel/HotelGuestsPicker';
import FlightDateField from './liteapi/flight/FlightDateField';
import HotelStayDates from './liteapi/hotel/HotelStayDates';
import RecentFlightSearches from './liteapi/flight/RecentFlightSearches';

// Suggestions for the hotel "where to stay" box: towns + beaches.
const HOTEL_AREAS = [
  'Panjim', 'Calangute', 'Baga', 'Candolim', 'Anjuna', 'Vagator', 'Arpora', 'Siolim', 'Morjim', 'Arambol',
  'Mapusa', 'Porvorim', 'Dona Paula', 'Vasco da Gama', 'Bogmalo', 'Margao', 'Colva', 'Benaulim', 'Majorda',
  'Varca', 'Cavelossim', 'Verna', 'Palolem', 'Agonda',
  ...GOA_BEACHES.map((b) => b.name),
].filter((v, i, all) => all.indexOf(v) === i);
const GOA_ZONES = ['All of Goa', 'North Goa', 'South Goa'];

// Sightseeing & Activities search box: popular Goa experiences (q = words the tours list searches for)
// and categories (Viator tag ids). Checked against the 246 Viator Goa tours on 23 Dec 2026.
const ACT_IDEAS = [
  { label: 'Old Goa churches & heritage', q: 'old goa' },
  { label: 'Spice plantation tour', q: 'spice' },
  { label: 'River & sunset cruise', q: 'cruise' },
  { label: 'Dudhsagar waterfalls', q: 'dudhsagar' },
  { label: 'Fontainhas Latin Quarter walk', q: 'fontainhas' },
  { label: 'Kayaking', q: 'kayak' },
  { label: 'North Goa sightseeing', q: 'north goa' },
  { label: 'South Goa sightseeing', q: 'south goa' },
  { label: 'Goan cooking class', q: 'cooking' },
  { label: 'Night tours & nightlife', q: 'night' },
  { label: 'Bird watching', q: 'bird' },
  { label: 'Scuba diving & water sports', q: 'scuba' },
  { label: 'Airport & hotel transfers', q: 'transfer' },
];
const ACT_CATS = [
  { id: 0, label: 'All experiences' },
  { id: 21442, label: 'Boat & water tours' },
  { id: 12029, label: 'Heritage & history' },
  { id: 12028, label: 'Culture' },
  { id: 11941, label: 'Private sightseeing' },
  { id: 21911, label: 'Food & drink' },
  { id: 11971, label: 'Spice plantations' },
  { id: 22046, label: 'Adventure' },
  { id: 11903, label: 'Nature & wildlife' },
  { id: 12047, label: 'Kayaking' },
  { id: 12046, label: 'Walking tours' },
  { id: 12034, label: 'Cooking classes' },
  { id: 21768, label: 'Shore excursions' },
  { id: 12044, label: 'Airport & hotel transfers' },
];

// Callback ref for hero popups: when one opens below the screen edge, scroll just enough to show it.
function revealPop(el) {
  if (!el) return;
  requestAnimationFrame(() => {
    const over = el.getBoundingClientRect().bottom - window.innerHeight + 16;
    if (over > 0) window.scrollBy({ top: over, behavior: 'smooth' });
  });
}

// What the hotel list filters on for the typed "Where to stay?" text ('' = all of Goa).
function hotelAreaFromInput(text) {
  const w = String(text || '').trim();
  if (!w || /^(all\s*(of\s*)?)?goa$/i.test(w)) return '';
  if (/^(north|south)\s+goa$/i.test(w)) return w.toLowerCase().startsWith('n') ? 'North Goa' : 'South Goa';
  return w.replace(/,?\s*goa\s*$/i, '').trim();
}

// Pickup / drop suggestions: airports and stations first, then towns and beaches.
const GOA_PICKUP_HUBS = ['Mopa Airport (GOX)', 'Dabolim Airport (GOI)', 'Madgaon Railway Station', 'Thivim Railway Station', 'Karmali Railway Station'];
const GOA_PLACES = [...GOA_PICKUP_HUBS, ...HOTEL_AREAS].filter((v, i, all) => all.indexOf(v) === i);

// Text box with our own Goa place list (the browser's own list showed unrelated places).
function HeroPlaceField({ label, value, onChange, placeholder, sub, listId, options = GOA_PLACES, first = null, bold = GOA_PICKUP_HUBS }) {
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(-1);
  const inputRef = useRef(null);
  const q = String(value || '').trim().toLowerCase();
  const items = !q
    ? (first || [...GOA_PICKUP_HUBS, ...HOTEL_AREAS.slice(0, 5)])
    : options.filter((p) => p.toLowerCase().includes(q))
      .sort((a, b) => (a.toLowerCase().startsWith(q) ? 0 : 1) - (b.toLowerCase().startsWith(q) ? 0 : 1))
      .slice(0, 8);
  const pick = (v) => { onChange(v); setOpen(false); setIdx(-1); };
  return (
    <div className="search-field-box" style={{ cursor: 'text' }} onClick={() => inputRef.current && inputRef.current.focus()}>
      <div className="search-field-content">
        <span className="search-field-label">{label} <ChevronDown size={13} className="hero-label-chev" /></span>
        <input
          ref={inputRef}
          type="text"
          className="search-field-input"
          placeholder={placeholder}
          value={value}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => { onChange(e.target.value); setOpen(true); setIdx(-1); }}
          onKeyDown={(e) => {
            if (!open || !items.length) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => (i + 1) % items.length); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (i <= 0 ? items.length - 1 : i - 1)); }
            else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); pick(items[idx]); }
            else if (e.key === 'Escape') setOpen(false);
          }}
        />
        {sub && <div className="hero-sub-val">{sub}</div>}
      </div>
      {open && items.length > 0 && (
        <ul ref={revealPop} id={listId} role="listbox" className="hero-where-pop">
          {items.map((s, i) => (
            <li key={s} role="option" aria-selected={i === idx}
              className={`${i === idx ? 'on' : ''}${bold.includes(s) ? ' zone' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
              <MapPin size={13} /> {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Trip Packages tab: regions, themes (names the package filter understands) and places.
const PKG_THEMES = ['Beach & Leisure', 'Honeymoon & Couples', 'Family', 'Adventure', 'Group & Friends', 'Luxury'];
const PKG_OPTIONS = [...GOA_ZONES, ...PKG_THEMES, ...HOTEL_AREAS].filter((v, i, all) => all.indexOf(v) === i);
const PKG_FIRST = [...GOA_ZONES, ...PKG_THEMES];
const PKG_LENGTHS = [['', 'Any length'], ['1–3 Days', '1–3 Days'], ['4–6 Days', '4–6 Days'], ['7+ Days', '7+ Days']];

// Box with a short pick list (e.g. trip length).
function HeroChoiceField({ label, value, options, onChange, sub }) {
  const [open, setOpen] = useState(false);
  const cur = options.find(([k]) => k === value) || options[0];
  return (
    <div className="search-field-box" style={{ cursor: 'pointer' }} onClick={() => setOpen((x) => !x)}>
      <div className="search-field-content">
        <span className="search-field-label">{label} <ChevronDown size={13} className="hero-label-chev" /></span>
        <button type="button" className="hero-mix-val" style={{ cursor: 'pointer' }} aria-expanded={open}
          onClick={(e) => { e.stopPropagation(); setOpen((x) => !x); }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}>
          {cur[1]}
        </button>
        {sub && <div className="hero-sub-val">{sub}</div>}
      </div>
      {open && (
        <ul ref={revealPop} role="listbox" className="hero-where-pop">
          {options.map(([k, l]) => (
            <li key={k || 'any'} role="option" aria-selected={k === value} className={k === value ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); onChange(k); setOpen(false); }}>
              <Clock size={13} /> {l}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const HERO_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HERO_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Date box for the hero search: shows "18 Dec'26 / Friday"; the browser's calendar opens on click.
function HeroDateField({ label, value, min, onChange, onBlur, badge, emptyText, onClear }) {
  const ref = useRef(null);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? new Date(`${value}T00:00:00`) : null;
  const open = () => {
    const el = ref.current;
    if (!el) return;
    try { el.showPicker(); } catch { el.focus(); }
  };
  return (
    <div className="search-field-box hero-date-field" onClick={open}>
      <div className="search-field-content">
        <span className="search-field-label">
          {label} <ChevronDown size={13} className="hero-label-chev" />
          {badge && <span className="hero-days-badge">{badge}</span>}
          {d && onClear && (
            <button type="button" className="hero-clear" aria-label={`Remove ${label}`}
              onClick={(e) => { e.stopPropagation(); onClear(); }}><X size={13} /></button>
          )}
        </span>
        {!d && emptyText ? (
          <div className="hero-empty-val">{emptyText}</div>
        ) : (
          <>
            <div className="hero-big-val">
              {d ? (<><b>{d.getDate()}</b> {HERO_MONTHS[d.getMonth()]}&apos;{String(d.getFullYear()).slice(2)}</>) : 'Select date'}
            </div>
            <div className="hero-sub-val">{d ? HERO_DAYS[d.getDay()] : '\u00a0'}</div>
          </>
        )}
      </div>
      <input ref={ref} type="date" className="hero-date-native" aria-label={label}
        value={value || ''} min={min} onChange={onChange} onBlur={onBlur} />
    </div>
  );
}

// Flights in the hero: same Nuitee airport list as the flight section below.
const FLIGHT_DEFAULT_FROM = { iata: 'GOI', city: 'Goa', name: 'Dabolim Airport' };
const FLIGHT_DEFAULT_TO = { iata: 'BOM', city: 'Mumbai', name: 'Chhatrapati Shivaji Maharaj Intl Airport' };
const FLIGHT_DEL = { iata: 'DEL', city: 'New Delhi', name: 'Indira Gandhi Intl Airport' };
const FLIGHT_MAX_LEGS = 4; // multi-city: up to 4 flights (same limit as the server)
const FLIGHT_CABINS = [['ECONOMY', 'Economy'], ['PREMIUM_ECONOMY', 'Premium Economy'], ['BUSINESS', 'Business'], ['FIRST', 'First']];
// Class cards in the Travellers & Class box. The perks are what these classes USUALLY give: they differ by airline,
// and the fare details after the search show what a fare really includes.
const CABIN_CARDS = {
  ECONOMY: { Icon: Armchair, perks: ['Lowest fares', 'Standard seat'] },
  PREMIUM_ECONOMY: { Icon: Sofa, perks: ['More legroom', 'Extra baggage', 'Better meals'] },
  BUSINESS: { Icon: Briefcase, perks: ['Wide seat', 'Lounge access', 'Priority check-in'] },
  FIRST: { Icon: Crown, perks: ['Private suite or flat bed', 'Fine dining', 'Personal service'] },
};

// From / To box: big city name, "GOI, Dabolim Airport" below; click to type and pick from Nuitee's list.
function HeroAirportField({ label, value, onChange, className = '', children }) {
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [idx, setIdx] = useState(-1);
  const timer = useRef(null);
  const inputRef = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const startEdit = () => {
    setEditing(true); setQ(''); setList([]); setIdx(-1);
    setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
  };
  const onType = (e) => {
    const v = e.target.value;
    setQ(v); setIdx(-1);
    clearTimeout(timer.current);
    if (v.trim().length < 2) { setList([]); return; }
    timer.current = setTimeout(() => {
      api.liteapiFlightAirports(v.trim())
        .then((r) => setList(r && r.success ? (r.airports || []).slice(0, 8) : []))
        .catch(() => setList([]));
    }, 300);
  };
  const pick = (a) => {
    onChange({ iata: a.iata, city: a.city || a.name || a.iata, name: a.name || '' });
    setEditing(false); setList([]);
  };
  return (
    <div className={`search-field-box hero-airport-field ${className}`} onClick={() => { if (!editing) startEdit(); }}>
      <div className="search-field-content">
        <span className="search-field-label">{label}</span>
        {editing ? (
          <input ref={inputRef} className="search-field-input" value={q} placeholder="Type a city or airport" autoComplete="off"
            onChange={onType}
            onBlur={() => setTimeout(() => setEditing(false), 180)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && list.length) { e.preventDefault(); setIdx((i) => (i + 1) % list.length); }
              else if (e.key === 'ArrowUp' && list.length) { e.preventDefault(); setIdx((i) => (i <= 0 ? list.length - 1 : i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); if (list.length) pick(list[Math.max(0, idx)]); }
              else if (e.key === 'Escape') setEditing(false);
            }} />
        ) : (
          <div className="hero-big-val"><b>{value.city}</b></div>
        )}
        <div className="hero-sub-val">{value.iata}{value.name ? `, ${value.name}` : ''}</div>
      </div>
      {editing && list.length > 0 && (
        <ul ref={revealPop} role="listbox" className="hero-where-pop hero-ap-pop">
          {list.map((a, i) => (
            <li key={`${a.iata}-${a.name}`} role="option" aria-selected={i === idx} className={i === idx ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(a); }}>
              <span className="hero-ap-ic"><Plane size={16} /></span>
              <span className="hero-ap-txt">
                <b>{a.city || a.name || a.iata}</b>
                <small>{a.name && a.name !== a.city ? a.name : 'All airports'}</small>
              </span>
              <span className="hero-ap-code">{a.iata}</span>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}

// Bold line under the tab bar, per tab.
const HERO_TAGLINES = {
  flights: 'Book flights to and from Goa (Dabolim & Mopa) at live fares',
  selfdrive: 'Self-drive cars & bikes across Goa',
  cabs: 'Airport transfers & taxis anywhere in Goa',
  packages: 'Handpicked Goa holiday packages',
  hotels: 'Book Goa hotels, resorts, villas & homestays at live prices',
  activities: 'Water sports, cruises, tours & sightseeing in Goa',
};

// ─── HIGH-PRECISION TYPEWRITER ENGINE ─────────────────────────────────────────
// Adds letter-by-letter, pauses for reading, and smoothly deletes back
function TypewriterWord({ targetWord, onWordDone }) {
  const [displayed, setDisplayed] = useState('');
  const [phase, setPhase] = useState('typing'); // 'typing' | 'paused' | 'deleting' | 'done'

  useEffect(() => {
    let charCount = 0;
    let currentPhase = 'typing';
    let lastTime = performance.now();
    let pauseEndTime = 0;
    let animId;

    setDisplayed('');
    setPhase('typing');

    const tick = (now) => {
      if (currentPhase === 'typing') {
        if (now - lastTime >= 65) {
          charCount++;
          setDisplayed(targetWord.slice(0, charCount));
          lastTime = now;

          if (charCount >= targetWord.length) {
            currentPhase = 'paused';
            setPhase('paused');
            pauseEndTime = now + 2400; // 2.4s comfortable pause to read
          }
        }
      } else if (currentPhase === 'paused') {
        if (now >= pauseEndTime) {
          currentPhase = 'deleting';
          setPhase('deleting');
          lastTime = now;
        }
      } else if (currentPhase === 'deleting') {
        if (now - lastTime >= 35) {
          charCount--;
          setDisplayed(targetWord.slice(0, charCount));
          lastTime = now;

          if (charCount <= 0) {
            currentPhase = 'done';
            setPhase('done');
            setTimeout(() => {
              if (onWordDone) onWordDone();
            }, 180);
            return;
          }
        }
      }

      if (currentPhase !== 'done') {
        animId = requestAnimationFrame(tick);
      }
    };

    animId = requestAnimationFrame(tick);

    return () => {
      if (animId) cancelAnimationFrame(animId);
    };
  }, [targetWord, onWordDone]);

  const isTypingOrDeleting = phase === 'typing' || phase === 'deleting';

  return (
    <span className="hero-typewriter-wrapper">
      <span className="hero-typewriter-text">{displayed}</span>
      <span className={`hero-typewriter-cursor ${isTypingOrDeleting ? 'typing' : 'blinking'}`} />
    </span>
  );
}

// ─── MAIN LUXURY FULL-SCREEN HERO COMPONENT ──────────────────────────────────
export default function Hero({
  onNavigateTab,
  activeTab = 'selfdrive',
  pickupLoc = '',
  setPickupLoc,
  dropLoc = '',
  setDropLoc,
  pickupDate = '',
  setPickupDate,
  dropDate = '',
  setDropDate,
  hotelAdults = 2,
  setHotelAdults,
  hotelRooms = 1,
  setHotelRooms,
  hotelArea = '',
  setHotelArea,
  hotelKids = [],
  setHotelKids,
  hotelPets = false,
  setHotelPets,
  handleSearchSubmit,
  setSearchTriggered,
  searchQuery = '',
  setSearchQuery,
  setAppliedFilters,
  compact = false,      // results page: slim header (icons + one-line search), no big banner
  onResults,            // called after a search: the app switches to the results page
  onExitResults         // called when a service icon is clicked on the results page
}) {
  const [destIdx, setDestIdx] = useState(0);
  const [wordIdx, setWordIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [showVideoModal, setShowVideoModal] = useState(false);

  // Search Widget Internal State
  const [searchTab, setSearchTab] = useState('selfdrive'); // 'selfdrive' | 'cabs' | 'packages' | 'hotels' | 'activities'
  const [localDestination, setLocalDestination] = useState(''); // empty = placeholder hint; never auto-filled
  const [pkgWhere, setPkgWhere] = useState('');   // Trip Packages: region, theme or place
  const [pkgLength, setPkgLength] = useState(''); // Trip Packages: '' = any, else a package duration filter
  const [localCheckIn, setLocalCheckIn] = useState(() => pickupDate || getTodayDateStr());
  const [localCheckOut, setLocalCheckOut] = useState(() => dropDate || getNextDayDateStr(3));
  // Dates: the calendar never offers past days; drop-off / check-out is at least 1 day after the start.
  // (Typed dates are corrected when the field loses focus, so typing a year is not interrupted.)
  const todayStr = getTodayDateStr();
  const startOk = (v) => (v && v >= todayStr ? v : todayStr);
  const endMin = addDays(startOk(localCheckIn), 1);
  const changeStart = (v) => {
    setLocalCheckIn(v);
    if (v && v >= todayStr && localCheckOut && localCheckOut <= v) setLocalCheckOut(addDays(v, 1));
  };
  const fixStart = () => { if (startOk(localCheckIn) !== localCheckIn) changeStart(todayStr); };
  // Nights (hotels) / rental days (self drive) between the two dates, for the badge.
  const tripNights = (() => {
    const a = Date.parse(`${localCheckIn}T00:00:00`);
    const b = Date.parse(`${localCheckOut}T00:00:00`);
    return a && b && b > a ? Math.round((b - a) / 86400000) : 0;
  })();
  // Flights tab
  const [flFrom, setFlFrom] = useState(FLIGHT_DEFAULT_FROM);
  const [flTo, setFlTo] = useState(FLIGHT_DEFAULT_TO);
  const [flDate, setFlDate] = useState(() => addDays(getTodayDateStr(), 7));
  const [flReturn, setFlReturn] = useState('');
  const [flNearby, setFlNearby] = useState(false);   // also search the airports close by (Goa: Dabolim + Mopa)
  const [flDirect, setFlDirect] = useState(false);   // non-stop flights only
  const [flFlex, setFlFlex] = useState('');          // flexible dates: 'YYYY-MM' = the whole month (one way only)
  // The results page date strip searched another day: show the same dates in the search bar.
  useEffect(() => {
    const onDates = (e) => {
      const d = e.detail || {};
      if (d.date) setFlDate(d.date);
      setFlReturn(d.return_date || '');
    };
    // Results opened from a link (/flights?from=GOI&to=BOM…): show that search in the search bar.
    const onSync = (e) => {
      const d = e.detail || {};
      const ap = (p) => ({ iata: p.iata, city: String(p.label || p.iata).replace(/\s*\([A-Z]{3}\)\s*$/, '') || p.iata, name: '' });
      if (!d.from || !d.to) return;
      setFlFrom(ap(d.from)); setFlTo(ap(d.to));
      if (d.date) setFlDate(d.date);
      setFlReturn(d.return_date || '');
      setFlAdults(d.adults || 1);
      setFlChildAges(Array.isArray(d.child_ages) ? d.child_ages : []);
      setFlInfantAges(Array.isArray(d.infant_ages) ? d.infant_ages : []);
      if (d.cabin) setFlCabin(d.cabin);
      setFlNearby(Boolean(d.nearby)); setFlDirect(Boolean(d.direct)); setFlFlex(d.month || '');
      if (Array.isArray(d.legs) && d.legs.length > 1) {
        setFlMulti(true);
        setFlTo(ap(d.legs[0].to));
        setFlExtra(d.legs.slice(1).map((l) => ({ from: ap(l.from), to: ap(l.to), date: l.date })));
      } else setFlMulti(false);
    };
    window.addEventListener('wowgoa:flight-dates', onDates);
    window.addEventListener('wowgoa:flight-search-sync', onSync);
    return () => { window.removeEventListener('wowgoa:flight-dates', onDates); window.removeEventListener('wowgoa:flight-search-sync', onSync); };
  }, []);
  const [flAdults, setFlAdults] = useState(1);
  const [flChildAges, setFlChildAges] = useState([]);   // one age (2-11) per child
  const [flInfantAges, setFlInfantAges] = useState([]); // 0 = under 1, 1 = 1 year
  const [flCabin, setFlCabin] = useState('ECONOMY');
  const [flMulti, setFlMulti] = useState(false);   // Multi City trip
  const [flExtra, setFlExtra] = useState([]);       // flights 2, 3, 4: { from, to, date }
  const isGoaAirport = (a) => a && ['GOI', 'GOX'].includes(a.iata);
  const nextLeg = (prevTo, prevDate) => ({
    from: prevTo,
    to: isGoaAirport(prevTo) ? FLIGHT_DEL : FLIGHT_DEFAULT_FROM,
    date: addDays(prevDate && prevDate >= getTodayDateStr() ? prevDate : getTodayDateStr(), 2),
  });
  const updLeg = (i, patch) => setFlExtra((legs) => legs.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const addLeg = () => setFlExtra((legs) => {
    if (legs.length + 1 >= FLIGHT_MAX_LEGS) return legs;
    const last = legs.length ? legs[legs.length - 1] : { to: flTo, date: flDate };
    return [...legs, nextLeg(last.to, last.date)];
  });
  const removeLeg = (i) => setFlExtra((legs) => (legs.length > 1 ? legs.filter((_, j) => j !== i) : legs));
  const [flPaxOpen, setFlPaxOpen] = useState(false);
  const [flError, setFlError] = useState('');
  const flPaxRef = useRef(null);
  useEffect(() => {
    if (!flPaxOpen) return undefined;
    const close = (e) => { if (flPaxRef.current && !flPaxRef.current.contains(e.target)) setFlPaxOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [flPaxOpen]);
  // Cabin Class box: its own pop-up with the class cards
  const [flCabinOpen, setFlCabinOpen] = useState(false);
  const flCabinRef = useRef(null);
  useEffect(() => {
    if (!flCabinOpen) return undefined;
    const close = (e) => { if (flCabinRef.current && !flCabinRef.current.contains(e.target)) setFlCabinOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setFlCabinOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [flCabinOpen]);
  const flTravellers = flAdults + flChildAges.length + flInfantAges.length;
  // Days between departure and return (round trip), for the Duration column. -1 = no return date.
  const flTripDays = (() => {
    const a = Date.parse(`${flDate}T00:00:00`);
    const b = Date.parse(`${flReturn}T00:00:00`);
    if (!a || !b || b < a) return -1;
    return Math.round((b - a) / 86400000);
  })();
  const flShowDuration = !flMulti && flTripDays >= 0;
  const fixEnd = () => { if (!localCheckOut || localCheckOut < endMin) setLocalCheckOut(endMin); };
  const [localGuests, setLocalGuests] = useState(hotelAdults || 2);
  // Hotels: rooms, children's ages and pets (set in the Rooms & Guests popup, used on Search)
  const [localRooms, setLocalRooms] = useState(hotelRooms || 1);
  const [localKids, setLocalKids] = useState(hotelKids || []);
  const [localPets, setLocalPets] = useState(Boolean(hotelPets));
  // Hotels: own "where to stay" box. It is never filled in automatically (the rotating banner
  // used to overwrite it); empty = all of Goa.
  const [hotelWhere, setHotelWhere] = useState(hotelArea || '');
  const [whereOpen, setWhereOpen] = useState(false);
  const [whereIdx, setWhereIdx] = useState(-1);
  // Our own suggestion list (the browser's datalist showed other places on its own).
  const whereSuggestions = (() => {
    const q = hotelWhere.trim().toLowerCase();
    if (!q) return [...GOA_ZONES, ...HOTEL_AREAS.slice(0, 6)];
    const zones = GOA_ZONES.filter((z) => z.toLowerCase().includes(q));
    const areas = HOTEL_AREAS.filter((a) => a.toLowerCase().includes(q))
      .sort((a, b) => (a.toLowerCase().startsWith(q) ? 0 : 1) - (b.toLowerCase().startsWith(q) ? 0 : 1));
    return [...zones, ...areas].slice(0, 8);
  })();
  const pickWhere = (v) => { setHotelWhere(v); setWhereOpen(false); setWhereIdx(-1); };
  // Back / Forward between hotel results addresses changes the search: show it in the fields too.
  useEffect(() => { if (pickupDate) setLocalCheckIn((v) => (v === pickupDate ? v : pickupDate)); }, [pickupDate]);
  useEffect(() => { if (dropDate) setLocalCheckOut((v) => (v === dropDate ? v : dropDate)); }, [dropDate]);
  useEffect(() => { if (hotelAdults) setLocalGuests((v) => (v === hotelAdults ? v : hotelAdults)); }, [hotelAdults]);
  useEffect(() => { if (hotelRooms) setLocalRooms(hotelRooms); }, [hotelRooms]);
  useEffect(() => { setLocalKids(hotelKids || []); }, [hotelKids]);
  useEffect(() => { setLocalPets(Boolean(hotelPets)); }, [hotelPets]);
  useEffect(() => { setHotelWhere((v) => (hotelAreaFromInput(v) === (hotelArea || '') ? v : (hotelArea || ''))); }, [hotelArea]);
  const [guestsOpen, setGuestsOpen] = useState(false);
  const guestsRef = useRef(null);
  useEffect(() => {
    if (!guestsOpen) return undefined;
    const close = (e) => { if (guestsRef.current && !guestsRef.current.contains(e.target)) setGuestsOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [guestsOpen]);
  const [transferPickup, setTransferPickup] = useState(pickupLoc || 'Manohar Intl Airport, Mopa (GOX)');
  const [transferDropoff, setTransferDropoff] = useState(dropLoc || 'Candolim & Calangute Beach');
  const [activityType, setActivityType] = useState('');
  const [actQ, setActQ] = useState('');          // search words of a picked idea ('' = use the typed text)
  const [actOpen, setActOpen] = useState(null);  // 'exp' | 'pax' | 'cat' | null
  const [actIdx, setActIdx] = useState(-1);
  const [actAdults, setActAdults] = useState(2);
  const [actKids, setActKids] = useState(0);
  const [actCat, setActCat] = useState(ACT_CATS[0]);
  const actPaxRef = useRef(null);
  const actCatRef = useRef(null);
  useEffect(() => {
    if (actOpen !== 'pax' && actOpen !== 'cat') return undefined;
    const ref = actOpen === 'pax' ? actPaxRef : actCatRef;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setActOpen(null); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [actOpen]);
  const actIdeas = (() => {
    const w = activityType.trim().toLowerCase();
    if (!w || ACT_IDEAS.some((x) => x.label.toLowerCase() === w)) return ACT_IDEAS;
    return ACT_IDEAS.filter((x) => x.label.toLowerCase().includes(w) || x.q.includes(w));
  })();
  const pickIdea = (x) => { setActivityType(x.label); setActQ(x.q); setActOpen(null); setActIdx(-1); };
  // Places (round photos) and trending tours for the Experience panel: loaded once, from the Viator Goa list.
  const [actData, setActData] = useState(null); // null = not loaded, false = not available
  useEffect(() => {
    if (actOpen !== 'exp' || actData !== null) return;
    setActData(false);
    if (!api.liteapiExpIdeas) return;
    api.liteapiExpIdeas().then((r) => { if (r && r.success) setActData({ places: r.places || [], trending: r.trending || [] }); }).catch(() => {});
  }, [actOpen, actData]);
  const actOpenTour = useRef('');
  const actTyped = activityType.trim().toLowerCase();
  // Smart search while typing (Viator's search + spelling fix): matching tours, attractions and "Did you mean".
  const [actSug, setActSug] = useState(null); // { q, loading, tours, attractions, total, fixed }
  const actAttr = useRef(null); // an attraction picked in the panel: { id, name }
  useEffect(() => {
    const q = activityType.trim();
    if (actOpen !== 'exp' || q.length < 3 || actQ || ACT_IDEAS.some((x) => x.label.toLowerCase() === q.toLowerCase()) || !api.liteapiExpSuggest) { setActSug(null); return undefined; }
    let live = true;
    setActSug((s) => ({ tours: [], attractions: [], total: 0, fixed: '', ...(s || {}), q, loading: true }));
    const t = setTimeout(() => {
      api.liteapiExpSuggest(q).then((r) => {
        if (!live) return;
        setActSug(r && r.success ? { q, loading: false, tours: r.tours || [], attractions: r.attractions || [], total: r.total || 0, fixed: r.fixed || '' } : null);
      }).catch(() => { if (live) setActSug(null); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [activityType, actOpen, actQ]);
  const actTrend = actData && actData.trending ? actData.trending.filter((t) => !actTyped || ACT_IDEAS.some((x) => x.label.toLowerCase() === actTyped) || t.title.toLowerCase().includes(actTyped)) : [];

  // Synchronize internal search tab with activeTab prop if provided
  useEffect(() => {
    if (activeTab === 'cabs' || activeTab === 'taxi') {
      setSearchTab('cabs');
    } else if (activeTab === 'packages' || activeTab === 'custom-trip') {
      setSearchTab('packages');
    } else if (activeTab === 'hotels') {
      setSearchTab('hotels');
    } else if (activeTab === 'activities') {
      setSearchTab('activities');
    } else if (activeTab === 'flights') {
      setSearchTab('flights');
    } else if (activeTab === 'selfdrive' || activeTab === 'cars' || activeTab === 'bikes') {
      setSearchTab('selfdrive');
    }
  }, [activeTab]);

  const videoRef = useRef(null);
  // The background beach video is hidden behind the brand intro anyway, so only start
  // downloading it once the intro has gone (keeps the intro smooth on slower devices).
  const introDone = useIntroDone();
  const activeDest = GOA_DESTINATIONS[destIdx] || GOA_DESTINATIONS[0];

  // Video playback sync
  useEffect(() => {
    if (videoRef.current) {
      if (isPlaying) {
        videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [isPlaying, introDone]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  // Handle typewriter word completion -> auto rotates to next destination
  const handleWordDone = useCallback(() => {
    setWordIdx((prev) => {
      const nextWord = (prev + 1) % TYPEWRITER_WORDS.length;
      const target = TYPEWRITER_WORDS[nextWord].toLowerCase();
      const foundIdx = GOA_DESTINATIONS.findIndex(
        (d) => d.name.toLowerCase() === target ||
               d.highlightWord?.toLowerCase() === target ||
               d.name.toLowerCase().includes(target)
      );
      // Only the banner changes; the search box keeps what the visitor typed.
      if (foundIdx !== -1) setDestIdx(foundIdx);
      return nextWord;
    });
  }, []);

  const handleSelectDest = (idx) => {
    setDestIdx(idx);
    const dest = GOA_DESTINATIONS[idx];
    if (dest) {
      setLocalDestination(`${dest.name}, Goa`);
    }
    const word = dest?.highlightWord || dest?.name || 'Baga Beach';
    const foundWordIdx = TYPEWRITER_WORDS.findIndex(
      (w) => w.toLowerCase() === word.toLowerCase() ||
             w.toLowerCase() === dest?.name.toLowerCase() ||
             dest?.name.toLowerCase().includes(w.toLowerCase())
    );
    if (foundWordIdx !== -1) {
      setWordIdx(foundWordIdx);
    }
  };

  // Tabs that open their own page under the hero (no search fields in this box)
  const pageTab = activeTab === 'craftmytrip' ? activeTab : null;

  const scrollToResultsSection = () => {
    const performScroll = () => {
      const el = document.getElementById('results-section');
      if (el) {
        const navHeight = 75;
        const bodyTop = document.body.getBoundingClientRect().top;
        const elTop = el.getBoundingClientRect().top;
        const targetY = Math.max(0, elTop - bodyTop - navHeight);
        window.scrollTo({
          top: targetY,
          behavior: 'smooth'
        });
      }
    };

    performScroll();
    setTimeout(performScroll, 60);
    setTimeout(performScroll, 200);
    setTimeout(performScroll, 400);
  };

  // After a search: switch to the results page (slim header) and show the results from the top.
  // url: flights go straight to their own results address (/flights?from=…); the page opens at the top.
  const goResults = (url) => {
    if (onResults) onResults(url);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: url ? 'auto' : 'smooth' }));
  };

  const handleSearchClick = (e) => {
    if (e) e.preventDefault();
    if (searchTab === 'flights' && flMulti) {
      const legs = [{ from: flFrom, to: flTo, date: flDate }, ...flExtra];
      for (let i = 0; i < legs.length; i += 1) {
        const l = legs[i];
        if (l.from.iata === l.to.iata) { setFlError(`Flight ${i + 1}: From and To must be different airports.`); return; }
        if (!l.date || l.date < todayStr) { setFlError(`Flight ${i + 1}: choose a date from today onwards.`); return; }
        if (i > 0 && l.date < legs[i - 1].date) { setFlError(`Flight ${i + 1} must be on or after the date of flight ${i}.`); return; }
      }
      if (!legs.some((l) => isGoaAirport(l.from) || isGoaAirport(l.to))) {
        setFlError('We only offer flights to or from Goa: at least one flight must start or end in Goa (GOI Dabolim or GOX Mopa).');
        return;
      }
      setFlError('');
      const pt = (a) => ({ iata: a.iata, label: `${a.city} (${a.iata})` });
      const last = legs[legs.length - 1];
      const detail = {
        from: pt(legs[0].from), to: pt(last.to), date: legs[0].date, return_date: '',
        legs: legs.map((l) => ({ from: pt(l.from), to: pt(l.to), date: l.date })),
        adults: flAdults, child_ages: flChildAges, infant_ages: flInfantAges, cabin: flCabin, direct: flDirect,
      };
      window.__wowgoaFlightSearch = detail;
      window.dispatchEvent(new CustomEvent('wowgoa:flight-search', { detail }));
      if (onNavigateTab && activeTab !== 'flights') onNavigateTab('flights');
      goResults(`/flights?${flightResultsQuery(detail)}`);
      return;
    }
    if (searchTab === 'flights') {
      const goa = ['GOI', 'GOX'];
      if (!goa.includes(flFrom.iata) && !goa.includes(flTo.iata)) {
        setFlError('We only offer flights to or from Goa. Choose Goa (GOI Dabolim or GOX Mopa) as From or To.');
        return;
      }
      if (flFrom.iata === flTo.iata) { setFlError('From and To must be different airports.'); return; }
      setFlError('');
      // Flexible dates: search the whole month (results show a price for every day); starts at the 1st or today.
      const flexMonth = flFlex && !flReturn ? flFlex : '';
      const date = flexMonth ? [`${flexMonth}-01`, todayStr].sort()[1] : (flDate && flDate >= todayStr ? flDate : todayStr);
      const detail = {
        from: { iata: flFrom.iata, label: `${flFrom.city} (${flFrom.iata})` },
        to: { iata: flTo.iata, label: `${flTo.city} (${flTo.iata})` },
        date,
        return_date: flReturn && flReturn >= date ? flReturn : '',
        adults: flAdults, child_ages: flChildAges, infant_ages: flInfantAges, cabin: flCabin,
        nearby: flNearby, direct: flDirect, ...(flexMonth ? { month: flexMonth } : {}),
      };
      // The flight section below picks this up (now, or as soon as it appears) and runs the search.
      window.__wowgoaFlightSearch = detail;
      window.dispatchEvent(new CustomEvent('wowgoa:flight-search', { detail }));
      if (onNavigateTab && activeTab !== 'flights') onNavigateTab('flights');
      goResults(`/flights?${flightResultsQuery(detail)}`);
      return;
    }
    // never search with a past date (e.g. an old date kept from an earlier visit): use corrected dates below
    const checkIn = startOk(localCheckIn);
    const checkOut = localCheckOut && localCheckOut > checkIn ? localCheckOut : addDays(checkIn, 1);
    if (checkIn !== localCheckIn) setLocalCheckIn(checkIn);
    if (checkOut !== localCheckOut && searchTab !== 'activities') setLocalCheckOut(checkOut); // activities: From = To is one day

    if (searchTab === 'cabs') {
      if (setPickupLoc && transferPickup) setPickupLoc(transferPickup);
      if (setDropLoc && transferDropoff) setDropLoc(transferDropoff);
      if (setPickupDate && checkIn) setPickupDate(checkIn);
      if (setSearchTriggered) setSearchTriggered(true);
      if (onNavigateTab) onNavigateTab('cabs');
      return;
    }

    if (searchTab === 'packages') {
      if (setPickupDate && checkIn) setPickupDate(checkIn);
      // A theme becomes the package theme filter; "All of Goa" or empty shows everything; anything else is searched as text.
      const pick = pkgWhere.trim();
      const theme = PKG_THEMES.find((t) => t.toLowerCase() === pick.toLowerCase());
      const text = theme || /^all( of)? goa$/i.test(pick) ? '' : pick;
      if (setAppliedFilters) setAppliedFilters((f) => ({ ...(f || {}), tripTypes: theme ? [theme] : [], durations: pkgLength ? [pkgLength] : [] }));
      if (setDropLoc) setDropLoc('');   // the package list reads dropLoc first, so clear any old cab drop place
      if (setSearchQuery) setSearchQuery(text);
      if (setSearchTriggered) setSearchTriggered(true);
      if (onNavigateTab) onNavigateTab('packages');
      if (handleSearchSubmit) handleSearchSubmit('packages');
      goResults();
      return;
    }

    if (searchTab === 'hotels') {
      setWhereOpen(false);
      const area = hotelAreaFromInput(hotelWhere);
      if (setHotelArea) setHotelArea(area);
      if (setHotelAdults) setHotelAdults(localGuests);
      if (setHotelRooms) setHotelRooms(localRooms);
      if (setHotelKids) setHotelKids(localKids);
      if (setHotelPets) setHotelPets(localPets);
      if (setPickupDate && checkIn) setPickupDate(checkIn);
      if (setDropDate && checkOut) setDropDate(checkOut);
      if (setSearchTriggered) setSearchTriggered(true);
      if (onNavigateTab) onNavigateTab('hotels');
      if (handleSearchSubmit) handleSearchSubmit('hotels');
      window.dispatchEvent(new CustomEvent('wowgoa:hotel-search', { detail: { area, checkin: checkIn, checkout: checkOut, adults: localGuests, rooms: localRooms, children: localKids, pets: localPets } }));
      // Own results address (like flights): refresh, share and Back show the same results.
      goResults(`/hotels?${hotelResultsQuery({ area, checkin: checkIn, checkout: checkOut, adults: localGuests, rooms: localRooms, children: localKids, pets: localPets })}`);
      return;
    }

    if (searchTab === 'activities') {
      // The tours list (LiteApiExperiencesSection) picks this up: search words, category, and date + people for booking.
      const openId = actOpenTour.current; // a trending tour picked in the panel: open it straight away
      actOpenTour.current = '';
      const pickedAttr = openId ? null : actAttr.current; // an attraction picked in the smart search
      actAttr.current = null;
      const actTo = localCheckOut && localCheckOut >= checkIn ? localCheckOut : checkIn;
      const actSearch = { q: openId || pickedAttr ? '' : (actQ || activityType).trim().slice(0, 80), category: openId ? 0 : actCat.id, date: checkIn || '', date_to: actTo || '', adults: actAdults, children: actKids, open: openId,
        attraction: pickedAttr ? pickedAttr.id : 0,
        label: openId ? '' : (pickedAttr ? pickedAttr.name : activityType.trim()).slice(0, 80), cat_label: openId ? '' : actCat.label };
      try { sessionStorage.setItem('wg_act_search', JSON.stringify(actSearch)); } catch (e) { /* private mode */ }
      window.dispatchEvent(new CustomEvent('wowgoa:activity-search', { detail: actSearch }));
      if (setSearchQuery && activityType) setSearchQuery(activityType);
      if (setPickupDate && checkIn) setPickupDate(checkIn);
      if (setSearchTriggered) setSearchTriggered(true);
      if (onNavigateTab) onNavigateTab('activities');
      if (handleSearchSubmit) handleSearchSubmit('activities');
      goResults();
      return;
    }

    // Default: Self Drive
    if (setPickupDate && checkIn) setPickupDate(checkIn);
    if (setDropDate && checkOut) setDropDate(checkOut);
    if (setPickupLoc && localDestination) setPickupLoc(localDestination);
    if (setDropLoc) setDropLoc('');
    if (setSearchTriggered) setSearchTriggered(true);

    if (onNavigateTab) onNavigateTab('selfdrive');
    if (handleSearchSubmit) handleSearchSubmit('selfdrive');
    goResults();
  };

  const searchFormRef = useRef(null);

  const currentWord = TYPEWRITER_WORDS[wordIdx] || 'Baga Beach';

  return (
    <div className={`wow-luxury-hero-container${searchTab === 'flights' && flMulti ? ' hero-tall' : ''}${compact ? ' hero-compact' : ''}`} id="hero-banner">
      <style>{`
        /* ─── FONTS & BASE LAYOUT ───────────────────────────────── */
        @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,700;0,800;0,900;1,400;1,600;1,700&family=Outfit:wght@300;400;500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');

        .wow-luxury-hero-container {
          position: relative;
          width: 100%;
          min-height: 100vh;
          /* Grows on short screens (small laptops, zoomed browsers) so the search box is never cut off. */
          height: auto;
          overflow: hidden;
          background: #060B17;
          color: #ffffff;
          font-family: 'Outfit', 'Plus Jakarta Sans', sans-serif;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          padding: 80px 0 16px;
          max-height: none;
          box-sizing: border-box;
        }

        .wow-luxury-hero-container:has(.hero-where-pop, .hero-guests-pop, .wgcal-pop, .hero-act-panel) {
          overflow-x: clip;
          overflow-y: visible;
          z-index: 20;
        }

        @media (max-width: 991px) {
          .wow-luxury-hero-container {
            height: auto;
            min-height: 100vh;
            padding: 85px 0 35px;
            max-height: none;
          }
        }

        /* ─── VIDEO & IMAGE BACKGROUND LAYERS ───────────────────── */
        .hero-media-wrapper {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          z-index: 1;
          overflow: hidden;
          pointer-events: none;
        }

        .hero-video-bg {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          object-fit: cover;
          opacity: 0.88;
          transition: opacity 1.2s ease;
        }

        .hero-bg-photo {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          background-size: cover;
          background-position: center;
          opacity: 0;
          transform: scale(1.0);
          transition: opacity 1.2s cubic-bezier(0.4, 0, 0.2, 1), transform 12s cubic-bezier(0.1, 0, 0.2, 1);
          z-index: 1;
        }

        .hero-bg-photo.active {
          opacity: 1;
          transform: scale(1.06);
          z-index: 2;
        }

        /* Cinema Vignette & Gradients */
        .hero-vignette-overlay {
          position: absolute;
          inset: 0;
          background: linear-gradient(180deg, 
            rgba(6, 11, 23, 0.35) 0%, 
            rgba(6, 11, 23, 0.05) 30%, 
            rgba(6, 11, 23, 0.35) 70%, 
            rgba(6, 11, 23, 0.85) 100%
          );
          z-index: 3;
          pointer-events: none;
        }

        .hero-side-gradient {
          position: absolute;
          inset: 0;
          background: radial-gradient(circle at 25% 45%, rgba(6, 11, 23, 0.2) 0%, rgba(6, 11, 23, 0.75) 100%);
          z-index: 3;
          pointer-events: none;
        }

        /* ─── CONTENT GRID ──────────────────────────────────────── */
        .hero-inner-container {
          position: relative;
          z-index: 10;
          width: 100%;
          max-width: 1440px;
          margin: 0 auto;
          padding: 0 40px;
          flex: 1;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }

        @media (max-width: 768px) {
          .hero-inner-container {
            padding: 0 18px;
          }
        }

        .hero-main-row {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          width: 100%;
          margin-top: 20px;
          gap: 28px;
        }

        @media (max-width: 991px) {
          .hero-main-row {
            flex-direction: column;
            align-items: stretch;
            margin-top: 10px;
            gap: 18px;
          }
        }

        /* ─── LEFT: TYPOGRAPHY & HEADING ────────────────────────── */
        .hero-left-column {
          max-width: 660px;
        }

        .hero-badge-pill {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: rgba(245, 197, 24, 0.15);
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          border: 1px solid rgba(245, 197, 24, 0.4);
          border-radius: 100px;
          padding: 4px 14px;
          color: #F5C518;
          font-size: 11.5px;
          font-weight: 800;
          letter-spacing: 1px;
          text-transform: uppercase;
          margin-bottom: 12px;
          box-shadow: 0 4px 15px rgba(0, 0, 0, 0.3);
        }

        .hero-title-group {
          margin-bottom: 14px;
        }

        .hero-serif-discover {
          font-family: 'Playfair Display', Georgia, serif;
          font-style: italic;
          font-weight: 700;
          font-size: clamp(38px, 4.8vw, 68px);
          line-height: 1.1;
          letter-spacing: -0.2px;
          color: #ffffff;
          display: block;
          text-shadow: 0 4px 20px rgba(0, 0, 0, 0.7);
        }

        .hero-serif-destination {
          font-family: 'Playfair Display', Georgia, serif;
          font-weight: 700;
          font-size: clamp(42px, 5.2vw, 76px);
          line-height: 1.15;
          letter-spacing: 0.5px;
          display: block;
          background: linear-gradient(135deg, #FFF0B3 0%, #F5C518 40%, #E5A826 80%, #FF9F1C 100%);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          filter: drop-shadow(0 4px 22px rgba(229, 168, 38, 0.45));
        }

        /* Typewriter text styling */
        .hero-typewriter-wrapper {
          display: inline-flex;
          align-items: baseline;
          position: relative;
          min-width: clamp(260px, 22vw, 460px);
          white-space: nowrap;
        }

        .hero-typewriter-text {
          background: linear-gradient(135deg, #FFF0B3 0%, #F5C518 40%, #E5A826 80%, #FF9F1C 100%);
          -webkit-background-clip: text;
          background-clip: text;
          -webkit-text-fill-color: transparent;
          /* Gradient text is only painted inside the element's box; Playfair's
             descenders (g, p, y, j) hang below it and got cut off. Extend the
             box with padding and cancel it with negative margin so layout is unchanged. */
          display: inline-block;
          padding: 0.06em 0.08em 0.24em 0.02em;
          margin: -0.06em -0.08em -0.24em -0.02em;
        }

        .hero-typewriter-cursor {
          display: inline-block;
          width: 3px;
          height: 0.74em;
          background: #F5C518;
          margin-left: 6px;
          vertical-align: -0.02em;
          border-radius: 2px;
          box-shadow: 0 0 10px rgba(245, 197, 24, 0.8);
        }

        .hero-typewriter-cursor.blinking {
          animation: cursorBlink 0.9s infinite;
        }

        .hero-typewriter-cursor.typing {
          opacity: 1 !important;
          animation: none !important;
        }

        @keyframes cursorBlink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0; }
        }

        .hero-subtitle {
          font-family: 'Plus Jakarta Sans', 'Outfit', sans-serif;
          font-size: clamp(14px, 1.15vw, 15.5px);
          line-height: 1.65;
          color: rgba(255, 255, 255, 0.92);
          max-width: 580px;
          margin-bottom: 22px;
          font-weight: 450;
          text-transform: none !important;
          letter-spacing: 0.15px !important;
          text-shadow: 0 2px 10px rgba(0, 0, 0, 0.85);
        }

        /* Watch destination preview pill */
        .hero-preview-btn {
          display: inline-flex;
          align-items: center;
          gap: 12px;
          background: rgba(11, 22, 44, 0.72);
          backdrop-filter: blur(14px);
          -webkit-backdrop-filter: blur(14px);
          border: 1px solid rgba(255, 255, 255, 0.22);
          border-radius: 100px;
          padding: 6px 20px 6px 6px;
          color: #ffffff;
          font-size: 13.5px;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
          box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
        }

        .hero-preview-btn:hover {
          background: rgba(255, 255, 255, 0.16);
          border-color: rgba(245, 197, 24, 0.8);
          transform: translateY(-2px);
          box-shadow: 0 12px 30px rgba(245, 197, 24, 0.3);
        }

        .hero-play-icon-circle {
          width: 34px;
          height: 34px;
          border-radius: 50%;
          background: linear-gradient(135deg, #F5C518, #E5A826);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #06101E;
          box-shadow: 0 4px 12px rgba(245, 197, 24, 0.5);
          transition: transform 0.3s ease;
        }

        .hero-preview-btn:hover .hero-play-icon-circle {
          transform: scale(1.1);
        }

        /* ─── RIGHT: DESTINATION CARDS VERTICAL STACK ───────────── */
        .hero-right-column {
          display: flex;
          flex-direction: column;
          gap: 6px;
          z-index: 5;
          max-height: 480px;
        }

        @media (max-width: 991px) {
          .hero-right-column {
            flex-direction: row;
            overflow-x: auto;
            padding-bottom: 6px;
            width: 100%;
            scrollbar-width: none;
          }
          .hero-right-column::-webkit-scrollbar {
            display: none;
          }
        }

        .dest-card-item {
          display: flex;
          align-items: center;
          gap: 9px;
          background: rgba(11, 22, 44, 0.72);
          backdrop-filter: blur(14px);
          -webkit-backdrop-filter: blur(14px);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px;
          padding: 4px 12px 4px 5px;
          cursor: pointer;
          transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
          user-select: none;
          min-width: 175px;
          box-shadow: 0 4px 15px rgba(0, 0, 0, 0.25);
        }

        .dest-card-item:hover {
          background: rgba(255, 255, 255, 0.14);
          border-color: rgba(245, 197, 24, 0.6);
          transform: translateX(-4px);
        }

        .dest-card-item.active {
          background: rgba(11, 22, 44, 0.94);
          border: 1.5px solid #F5C518;
          box-shadow: 0 6px 20px rgba(245, 197, 24, 0.35);
          transform: translateX(-6px);
        }

        @media (max-width: 991px) {
          .dest-card-item:hover, .dest-card-item.active {
            transform: translateY(-2px);
          }
        }

        .dest-card-thumb {
          width: 36px;
          height: 30px;
          border-radius: 6px;
          object-fit: cover;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
          flex-shrink: 0;
        }

        .dest-card-name {
          font-size: 12px;
          font-weight: 700;
          color: #ffffff;
          white-space: nowrap;
          letter-spacing: 0.2px;
        }

        .dest-card-item.active .dest-card-name {
          color: #F5C518;
        }

        /* ─── CENTER BOTTOM: FLOATING FROSTED SEARCH CARD ───────── */
        .hero-search-wrapper {
          width: 100%;
          max-width: 1240px;
          margin: 0 auto 36px;
          z-index: 12;
        }

        /* Large desktop monitors: use the extra width instead of leaving big empty side bands.
           Same breakpoints as the navbar / page containers in App.css. */
        @media (min-width: 1600px) {
          .hero-inner-container { max-width: 1760px; padding: 0 48px; }
          .hero-search-wrapper { max-width: 1520px; }
          .hero-left-column { max-width: 720px; }
        }
        @media (min-width: 1920px) {
          .hero-inner-container { max-width: 2160px; padding: 0 56px; }
          .hero-search-wrapper { max-width: 1800px; }
          .hero-left-column { max-width: 800px; }
          .hero-serif-discover { font-size: 78px; }
          .hero-serif-destination { font-size: 88px; }
          .hero-subtitle { font-size: 17px; max-width: 660px; }
        }
        @media (min-width: 2400px) {
          .hero-inner-container { max-width: 2400px; }
          .hero-search-wrapper { max-width: 2100px; }
        }

        /* Search card: tab bar half above it, big fields, SEARCH button half below it. */
        .hero-search-glass-card {
          position: relative;
          display: flow-root; /* keeps the tab bar's negative margin from collapsing */
          background: #ffffff;
          border-radius: 18px;
          margin-top: 48px;
          padding: 0 20px 36px;
          box-shadow: 0 22px 50px rgba(0, 0, 0, 0.45);
          color: #0f172a;
        }

        /* Tab bar: own white box, sticking half out of the top of the card */
        .hero-search-tabs {
          position: relative;
          z-index: 3;
          display: flex;
          align-items: stretch;
          justify-content: center;
          gap: 2px;
          width: max-content;
          max-width: calc(100% - 40px);
          margin: -48px auto 0;
          padding: 9px 12px 0;
          background: #ffffff;
          border-radius: 14px;
          box-shadow: 0 8px 24px rgba(6, 16, 30, 0.22);
          overflow-x: auto;
          scrollbar-width: none;
        }

        .hero-search-tabs::-webkit-scrollbar {
          display: none;
        }

        .hero-tab-btn {
          display: inline-flex;
          flex-direction: column;
          align-items: center;
          justify-content: flex-start;
          gap: 6px;
          flex-shrink: 0;
          min-width: 84px;
          max-width: 136px;
          background: transparent;
          border: none;
          border-bottom: 3px solid transparent;
          border-radius: 0;
          color: #475569;
          font-size: 14px;
          font-weight: 600;
          line-height: 1.2;
          text-align: center;
          white-space: normal;
          padding: 4px 12px 10px;
          cursor: pointer;
          transition: color 0.2s ease, border-color 0.2s ease;
        }

        .hero-tab-btn svg {
          width: 28px;
          height: 28px;
          stroke-width: 1.7;
          color: #1e3a5f;
          transition: color 0.2s ease, transform 0.2s ease;
        }

        .hero-tab-btn:hover {
          color: #0f172a;
        }
        .hero-tab-btn:hover svg {
          transform: translateY(-2px);
        }

        .hero-tab-btn.active {
          color: #EA580C;
          font-weight: 800;
          border-bottom-color: #F59E0B;
        }
        .hero-tab-btn.active svg {
          color: #EA580C;
        }
        /* Fixed Departures tab: plane + small hotel in one 28px icon */
        .hero-tab-btn .hero-fd-ic { position: relative; display: inline-block; width: 28px; height: 28px; flex: none; transition: transform 0.2s ease; }
        .hero-tab-btn:hover .hero-fd-ic { transform: translateY(-2px); }
        .hero-tab-btn .hero-fd-ic svg.p { position: absolute; left: -1px; top: -1px; width: 21px; height: 21px; transform: none; }
        .hero-tab-btn .hero-fd-ic svg.h { position: absolute; right: -2px; bottom: -1px; width: 15px; height: 15px; stroke-width: 2; transform: none;
          background: #fff; border-radius: 4px; padding: 1px; box-sizing: content-box; }
        .hero-compact .hero-tab-btn .hero-fd-ic { width: 19px; height: 19px; }
        .hero-compact .hero-tab-btn .hero-fd-ic svg.p { width: 14px; height: 14px; }
        .hero-compact .hero-tab-btn .hero-fd-ic svg.h { width: 10px; height: 10px; }

        /* Fields: one joined row with thin dividers */
        .hero-search-fields-grid {
          display: grid;
          grid-template-columns: 2fr 1.3fr 1.3fr 1.4fr;
          align-items: stretch;
          border: 1px solid #e2e8f0;
          border-radius: 14px;
        }

        @media (min-width: 992px) {
          .hero-search-fields-grid.three-fields {
            grid-template-columns: 2fr 1.3fr 1.3fr;
          }
          .hero-search-fields-grid.sd-fields {
            grid-template-columns: 2fr 1.3fr 1.3fr 0.9fr;
          }
          .hero-search-fields-grid.ht-fields {
            grid-template-columns: 1.8fr 1.2fr 1.2fr 0.85fr 1.3fr;
          }
          .hero-search-fields-grid.act-fields {
            grid-template-columns: 1.8fr 1.1fr 1.1fr 1fr 1.3fr;
          }
        }
        .hero-duration-box { cursor: default; }
        .hero-duration-box .hero-big-val b { color: #F5C518; }

        @media (max-width: 991px) {
          .hero-search-glass-card { padding: 0 14px 42px; }
          .hero-search-tabs { justify-content: flex-start; max-width: calc(100% - 16px); }
          .hero-search-fields-grid {
            grid-template-columns: 1fr 1fr;
            gap: 10px;
            border: none;
          }
          .hero-search-fields-grid .search-field-box {
            border: 1px solid #e2e8f0 !important;
            border-radius: 12px;
          }
        }

        @media (max-width: 576px) {
          .hero-search-fields-grid {
            grid-template-columns: 1fr;
          }
        }

        .search-field-box {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          padding: 10px 16px 9px;
          background: transparent;
          border: none;
          border-right: 1px solid #e2e8f0;
          border-radius: 0;
          transition: background 0.2s ease;
          position: relative;
          min-width: 0;
        }
        .search-field-box:first-child { border-radius: 14px 0 0 14px; }
        .search-field-box:nth-last-child(2) { border-right: none; border-radius: 0 14px 14px 0; }

        .search-field-box:hover, .search-field-box:focus-within {
          background: #FFF8E6;
        }

        .search-field-icon {
          display: none;
        }

        .search-field-content {
          flex: 1;
          min-width: 0;
        }

        .search-field-label {
          font-size: 12.5px;
          font-weight: 600;
          color: #64748b;
          margin-bottom: 2px;
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .search-field-input {
          background: transparent;
          border: none;
          outline: none;
          color: #0f172a;
          font-size: 19px;
          font-weight: 800;
          line-height: 1.3;
          width: 100%;
          padding: 0;
          font-family: inherit;
          letter-spacing: -0.2px;
        }

        .search-field-input::placeholder {
          color: #94a3b8;
          font-size: 14px;
          font-weight: 500;
          letter-spacing: 0;
        }

        /* Airport / place list, travellers and date pop-ups open with a short slide-down */
        .hero-where-pop, .hero-guests-pop { animation: wgHeroPopIn .18s cubic-bezier(.2,.8,.2,1); transform-origin: top center; }
        @keyframes wgHeroPopIn { from { opacity: 0; transform: translateY(-6px) scale(.98); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .hero-where-pop, .hero-guests-pop { animation: none; } }

        .hero-where-pop {
          position: absolute;
          top: calc(100% + 8px);
          left: 0;
          right: 0;
          z-index: 30;
          margin: 0;
          padding: 6px;
          list-style: none;
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 12px;
          box-shadow: 0 14px 34px rgba(6, 16, 30, 0.3);
          max-height: 300px;
          overflow-y: auto;
        }
        .hero-where-pop li {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px 10px;
          border-radius: 8px;
          color: #0f172a;
          font-size: 14px;
          cursor: pointer;
        }
        .hero-where-pop li svg { opacity: 0.55; flex-shrink: 0; }
        .hero-where-pop li.zone { font-weight: 700; color: #EA580C; }
        .hero-where-pop li:hover, .hero-where-pop li.on { background: #FFF7E6; }
        /* Sightseeing & Activities: idea list head, people counter, category */
        .hero-where-pop li.hero-pop-head { font-size: 11.5px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: #94a3b8; cursor: default; padding: 6px 10px 4px; }
        .hero-where-pop li.hero-pop-head:hover { background: none; }
        .hero-act-pax { padding: 12px 14px; min-width: 260px; cursor: default; }
        .hero-act-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 0; }
        .hero-act-row + .hero-act-row { border-top: 1px solid #f1f5f9; }
        .hero-act-row b { display: block; font-size: 14.5px; color: #0f172a; }
        .hero-act-row small { font-size: 12px; color: #64748b; }
        .hero-act-ctr { display: flex; align-items: center; gap: 10px; }
        .hero-act-ctr button { width: 32px; height: 32px; border-radius: 50%; border: 1px solid #e2e8f0; background: #fff; font-size: 18px; line-height: 1; color: #0f172a; cursor: pointer; }
        .hero-act-ctr button:disabled { opacity: .35; cursor: default; }
        .hero-act-ctr span { min-width: 18px; text-align: center; font-weight: 800; color: #0f172a; }
        .hero-act-note { margin: 6px 0 10px; font-size: 12px; color: #64748b; }
        .hero-act-done { width: 100%; height: 38px; border: 0; border-radius: 10px; background: #F5B82E; color: #0B1E3F; font-weight: 800; cursor: pointer; }
        .hero-act-cat { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
        .hero-act-panel { position: absolute; top: calc(100% + 8px); left: 0; z-index: 30; width: min(780px, calc(100vw - 32px));
          max-height: min(600px, 78vh); overflow-y: auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px;
          box-shadow: 0 18px 40px rgba(6, 16, 30, .3); padding: 16px 18px 18px; animation: wgHeroPopIn .18s cubic-bezier(.2,.8,.2,1); cursor: default; }
        .hero-act-h { display: block; font-size: 15px; font-weight: 800; color: #0f172a; margin: 2px 0 10px; }
        .hero-act-places { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 12px 10px; padding: 2px 0 14px; margin-bottom: 6px; }
        .hero-act-place { width: 100%; min-width: 0; border: 0; background: none; padding: 0; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 5px; color: #0f172a; }
        .hero-act-place img { width: 76px; height: 76px; border-radius: 50%; object-fit: cover; box-shadow: 0 4px 12px -6px rgba(6,16,30,.5); transition: transform .15s; }
        .hero-act-place:hover img { transform: scale(1.06); }
        .hero-act-place span { font-size: 13px; font-weight: 700; text-align: center; line-height: 1.2; }
        .hero-act-place small { font-size: 11px; color: #64748b; margin-top: -3px; }
        .hero-act-trend { display: flex; flex-wrap: wrap; gap: 8px; }
        .hero-act-chip { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; border: 1px solid #e2e8f0; background: #fff; border-radius: 12px; padding: 6px 10px 6px 6px; cursor: pointer; color: #0f172a; font-size: 13.5px; font-weight: 600; }
        .hero-act-chip:hover { border-color: #F59E0B; background: #FFF7E6; }
        .hero-act-chip img { width: 30px; height: 30px; border-radius: 50%; object-fit: cover; flex: none; }
        .hero-act-chip span { max-width: 290px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .hero-act-chip svg { flex: none; color: #64748b; }
        .hero-act-list { list-style: none; margin: 0 0 10px; padding: 0; }
        .hero-act-list li { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; font-size: 14px; color: #0f172a; cursor: pointer; }
        .hero-act-list li:hover, .hero-act-list li.on { background: #FFF7E6; }
        .hero-act-list li svg { opacity: .55; }
        .hero-act-none { margin: 4px 0; font-size: 13.5px; color: #64748b; }
        .hero-act-panel.hero-act-pax { width: 290px; left: 0; padding: 12px 14px; }
        .hero-act-smart { display: flex; flex-direction: column; gap: 8px; margin: 2px 0 12px; }
        .hero-act-smart-h { display: flex; align-items: center; gap: 6px; font-size: 14px; color: #0f172a; }
        .hero-act-smart-h > svg { color: #F97316; }
        .hero-act-smart-h span { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: #64748b; font-weight: 600; }
        .hero-act-spin { animation: heroActSpin .8s linear infinite; }
        @keyframes heroActSpin { to { transform: rotate(360deg); } }
        .hero-act-fix { align-self: flex-start; border: 1px dashed #F5B82E; background: #FFF7E6; color: #0f172a; border-radius: 10px; padding: 7px 12px; font-size: 14px; cursor: pointer; }
        .hero-act-fix b { color: #EA580C; }
        .hero-act-attrs { display: flex; flex-wrap: wrap; gap: 8px; }
        .hero-act-attr { display: inline-flex; align-items: center; gap: 10px; border: 1px solid #F5D58A; background: #FFFBEF; border-radius: 12px; padding: 6px 10px 6px 6px; cursor: pointer; color: #0f172a; text-align: left; }
        .hero-act-attr:hover { border-color: #F59E0B; background: #FFF4DC; }
        .hero-act-attr img { width: 42px; height: 42px; border-radius: 10px; object-fit: cover; flex: none; }
        .hero-act-attr span { display: flex; flex-direction: column; font-size: 13.5px; line-height: 1.25; }
        .hero-act-attr small { font-size: 11.5px; color: #8A6D3B; font-weight: 700; }
        .hero-act-tours { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
        .hero-act-tours button { width: 100%; display: flex; align-items: center; gap: 10px; border: 0; background: none; padding: 7px 8px; border-radius: 10px; cursor: pointer; text-align: left; color: #0f172a; }
        .hero-act-tours button:hover { background: #FFF7E6; }
        .hero-act-tours img, .hero-act-tours .ph { width: 54px; height: 42px; border-radius: 8px; object-fit: cover; flex: none; background: #f1f5f9; }
        .hero-act-tours .tx { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .hero-act-tours .tx b { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .hero-act-tours .tx small { font-size: 12px; color: #64748b; display: inline-flex; align-items: center; gap: 3px; }
        .hero-act-tours .st { color: #F59E0B; }
        .hero-act-tours .pr { flex: none; display: flex; flex-direction: column; align-items: flex-end; font-size: 14px; font-weight: 800; }
        .hero-act-tours .pr small { font-size: 11px; color: #64748b; font-weight: 600; }
        .hero-act-all { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; border: 0; background: none; padding: 4px 8px; color: #EA580C; font-weight: 800; font-size: 14px; cursor: pointer; }
        .hero-act-all:hover { text-decoration: underline; }
        @media (max-width: 640px) { .hero-act-tours .pr { display: none; } }
        @media (max-width: 640px) { .hero-act-chip span { max-width: 220px; } .hero-act-panel { max-height: 70vh; } .hero-act-places { grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); } .hero-act-place img { width: 64px; height: 64px; } }
        /* Flights: recent searches on the right of One Way / Round Trip (white card) */
        .hero-recent { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; }
        .hero-recent-label { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 700; color: #64748b; }
        .hero-recent-chip { display: inline-flex; align-items: baseline; gap: 6px; padding: 5px 10px; border-radius: 999px; cursor: pointer;
          border: 1px solid #e2e8f0; background: #f8fafc; color: #0f172a; line-height: 1.2; }
        .hero-recent-chip b { font-size: 12.5px; font-weight: 800; letter-spacing: .02em; }
        .hero-recent-chip span { font-size: 11.5px; color: #64748b; }
        .hero-recent-chip:hover { border-color: #F59E0B; background: #FFF7E6; }
        @media (max-width: 767px) { .hero-recent-chip span { display: none; } }
        /* Flights From / To list: wider, city in bold, airport name below, code on the right */
        .hero-ap-pop { min-width: 380px; max-height: 360px; padding: 8px; }
        .hero-ap-pop li { gap: 12px; padding: 10px 12px; }
        .hero-ap-pop li + li { border-top: 1px solid #f1f5f9; }
        .hero-ap-pop li.on + li, .hero-ap-pop li:hover + li { border-top-color: transparent; }
        .hero-ap-ic { width: 36px; height: 36px; flex-shrink: 0; border-radius: 10px; background: #F1F5F9; color: #475569;
          display: inline-flex; align-items: center; justify-content: center; }
        .hero-where-pop.hero-ap-pop li svg { opacity: 1; }
        .hero-ap-txt { display: flex; flex-direction: column; min-width: 0; flex: 1; line-height: 1.3; }
        .hero-ap-txt b { font-size: 15px; font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .hero-ap-txt small { font-size: 12.5px; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .hero-ap-code { flex-shrink: 0; min-width: 48px; text-align: center; padding: 4px 8px; border-radius: 8px;
          border: 1px solid #e2e8f0; background: #fff; font-size: 13px; font-weight: 800; letter-spacing: .04em; color: #0f172a; }
        .hero-ap-pop li.on .hero-ap-ic, .hero-ap-pop li:hover .hero-ap-ic { background: #FFE8C7; color: #EA580C; }
        @media (max-width: 600px) { .hero-ap-pop { min-width: 0; } }
        .hero-guests-pop {
          position: absolute;
          top: calc(100% + 8px);
          left: 0;
          right: 0;
          min-width: 240px;
          z-index: 30;
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 12px;
          padding: 14px;
          color: #0f172a;
          font-size: 13px;
          box-shadow: 0 14px 34px rgba(6, 16, 30, 0.3);
          cursor: default;
        }
        .hero-guests-btn {
          width: 30px; height: 30px; border-radius: 50%;
          border: 1px solid #F59E0B; background: transparent; color: #EA580C;
          display: inline-flex; align-items: center; justify-content: center;
        }
        .hero-guests-btn:disabled { opacity: 0.35; }
        .hero-guests-done {
          margin-top: 10px; width: 100%; border: 0; border-radius: 8px; padding: 7px 0;
          background: #F5C518; color: #111; font-weight: 700;
        }

        /* Small orange arrow next to date / guest labels */
        .hero-label-chev { color: #EA580C; flex-shrink: 0; }

        /* Big value with a smaller word: "18 Dec'26", "1 Room 2 Adults" */
        .hero-big-val, .hero-mix-val {
          color: #0f172a;
          font-size: 15px;
          font-weight: 700;
          line-height: 1.2;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .hero-big-val b, .hero-mix-val b {
          font-size: 25px;
          font-weight: 800;
          letter-spacing: -0.5px;
        }
        button.hero-mix-val { background: transparent; border: none; padding: 0; text-align: left; width: 100%; font-family: inherit; }
        .hero-sub-val {
          font-size: 12.5px;
          color: #64748b;
          margin-top: 2px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        /* Date fields: our own display, the browser's calendar opens on click */
        .hero-date-field { cursor: pointer; }
        .hero-date-native {
          position: absolute;
          left: 0;
          bottom: 0;
          width: 100%;
          height: 100%;
          opacity: 0;
          pointer-events: none;
          border: 0;
          padding: 0;
        }

        /* "2 Nights" / "3 Days" pill next to the check-out / drop-off label */
        .hero-days-badge {
          margin-left: auto;
          background: #FFF4E0;
          color: #C2410C;
          border: 1px solid #FCD34D;
          border-radius: 999px;
          padding: 1px 8px;
          font-size: 11px;
          font-weight: 800;
          white-space: nowrap;
        }

        /* Flights tab */
        @media (min-width: 992px) {
          /* From, To, Departure, Return, [Duration], Travellers, Cabin Class */
          .hero-search-fields-grid.five-fields { grid-template-columns: 1.35fr 1.35fr 1fr 1fr 1fr 1.05fr; }
          .hero-search-fields-grid.six-fields { grid-template-columns: 1.25fr 1.25fr 1fr 1fr 0.7fr 0.95fr 1fr; }
        }
        .hero-airport-field { cursor: pointer; }
        .hero-airport-field.to-field { padding-left: 26px; }
        .hero-swap-btn {
          position: absolute;
          left: 0;
          top: 50%;
          transform: translate(-50%, -50%);
          z-index: 3;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background: #ffffff;
          border: 1px solid #e2e8f0;
          color: #EA580C;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
          cursor: pointer;
        }
        .hero-swap-btn:hover { background: #FFF4E0; }
        @media (max-width: 991px) {
          .hero-airport-field.to-field { padding-left: 16px; }
          .hero-swap-btn { left: auto; right: 10px; transform: translateY(-50%); }
        }
        .hero-empty-val {
          font-size: 12.5px;
          font-weight: 600;
          color: #94a3b8;
          line-height: 1.35;
          padding-top: 4px;
        }
        .hero-clear {
          margin-left: auto;
          border: none;
          background: transparent;
          color: #94a3b8;
          padding: 0 2px;
          display: inline-flex;
          cursor: pointer;
        }
        .hero-clear:hover { color: #EA580C; }
        .hero-days-badge + .hero-clear { margin-left: 6px; }
        .hero-fl-opts { display: flex; flex-wrap: wrap; gap: 8px 22px; margin-top: 10px; padding: 0 4px; }
        .hero-fl-opt { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 600; cursor: pointer; margin: 0; user-select: none; }
        .hero-fl-opt input { width: 16px; height: 16px; accent-color: #EA580C; cursor: pointer; margin: 0; flex: none; }
        .hero-fl-opt small { font-weight: 500; opacity: .75; }
        .hero-fl-error {
          color: #b91c1c;
          font-size: 13px;
          font-weight: 600;
          text-align: center;
          margin-top: 10px;
        }
        .hero-pax-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 6px 0;
        }
        .hero-cabin-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
        .hero-cabin-chip {
          border: 1px solid #e2e8f0;
          border-radius: 999px;
          padding: 4px 10px;
          font-size: 12px;
          font-weight: 600;
          background: #ffffff;
          color: #334155;
          cursor: pointer;
        }
        .hero-cabin-chip.on { border-color: #F59E0B; background: #FFF4E0; color: #C2410C; }

        /* No black box around a tab after clicking it; keyboard users get a soft ring */
        .hero-tab-btn:focus { outline: none; }
        .hero-tab-btn:focus-visible { outline: 2px solid #F59E0B; outline-offset: -2px; border-radius: 8px; }

        /* Bold tagline under the tab bar */
        .hero-tagline {
          text-align: center;
          font-size: 13.5px;
          font-weight: 700;
          color: #334155;
          padding: 10px 0 9px;
        }

        /* Hint shown instead of fields on the Flights / Design Your Own tabs */
        .hero-page-hint {
          color: #334155;
          border: 1px solid #e2e8f0;
          border-radius: 14px;
          margin-top: 14px;
          padding: 14px 16px;
          font-size: 14px;
          font-weight: 600;
        }

        /* SEARCH button: centred, half outside the bottom of the card */
        .hero-search-cta-col {
          position: absolute;
          left: 50%;
          bottom: 0;
          transform: translate(-50%, 50%);
          z-index: 4;
        }

        .hero-search-submit-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          background: linear-gradient(90deg, #F5C518 0%, #F97316 100%);
          color: #06101E;
          border: none;
          border-radius: 999px;
          padding: 10px 50px;
          font-size: 16.5px;
          font-weight: 900;
          letter-spacing: 1px;
          text-transform: uppercase;
          cursor: pointer;
          transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
          white-space: nowrap;
          box-shadow: 0 10px 24px rgba(249, 115, 22, 0.45);
          outline: none;
        }
        .hero-search-submit-btn:focus { outline: none; }
        .hero-search-submit-btn:focus-visible {
          box-shadow: 0 0 0 3px #ffffff, 0 0 0 6px rgba(249, 115, 22, 0.55);
        }
        .hero-search-submit-btn svg { width: 17px; height: 17px; stroke-width: 2.6; }

        .hero-search-submit-btn:hover {
          transform: translateY(-2px);
          box-shadow: 0 14px 30px rgba(249, 115, 22, 0.6);
          background: linear-gradient(90deg, #FFD84D 0%, #FB8A3C 100%);
        }

        @media (max-width: 576px) {
          .hero-search-submit-btn { padding: 10px 36px; font-size: 15.5px; }
        }

        /* ── Colours: deep navy glass to suit the dark photo / video background ── */
        .hero-search-glass-card {
          background: rgba(9, 18, 36, 0.86);
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 22px 50px rgba(0, 0, 0, 0.55);
          color: #ffffff;
        }
        /* Tab bar stays white on the dark card */
        .hero-search-tabs {
          background: #ffffff;
          border: 1px solid rgba(15, 23, 42, 0.08);
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
        }
        .hero-tab-btn { color: #334155; }
        .hero-tab-btn svg { color: #1e3a5f; }
        .hero-tab-btn:hover { color: #0f172a; }
        .hero-tab-btn.active { color: #EA580C; border-bottom-color: #F59E0B; }
        .hero-tab-btn.active svg { color: #EA580C; }
        .hero-tagline { color: rgba(255, 255, 255, 0.88); }
        .hero-search-fields-grid { border-color: rgba(255, 255, 255, 0.14); }
        .search-field-box { border-right-color: rgba(255, 255, 255, 0.12); }
        .search-field-box:hover, .search-field-box:focus-within { background: rgba(255, 255, 255, 0.06); }
        .search-field-label { color: rgba(255, 255, 255, 0.6); }
        .hero-label-chev { color: #F5C518; }
        .search-field-input, .hero-big-val, .hero-mix-val { color: #ffffff; }
        .search-field-input::placeholder { color: rgba(255, 255, 255, 0.45); }
        .hero-sub-val { color: rgba(255, 255, 255, 0.55); }
        .hero-empty-val { color: rgba(255, 255, 255, 0.5); }
        .hero-days-badge { background: rgba(245, 197, 24, 0.15); color: #F5C518; border-color: rgba(245, 197, 24, 0.5); }
        .hero-clear { color: rgba(255, 255, 255, 0.5); }
        .hero-clear:hover { color: #F5C518; }
        .hero-swap-btn { background: #0e1b33; border-color: rgba(255, 255, 255, 0.22); color: #F5C518; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4); }
        .hero-swap-btn:hover { background: #16294a; }
        .hero-date-native { color-scheme: dark; }
        .hero-page-hint { color: rgba(255, 255, 255, 0.85); border-color: rgba(255, 255, 255, 0.14); }
        .hero-fl-error { color: #fca5a5; }
        .hero-fl-opts { color: rgba(255, 255, 255, 0.92); }
        @media (max-width: 991px) {
          .hero-search-fields-grid .search-field-box { border-color: rgba(255, 255, 255, 0.14) !important; }
        }
        .hero-where-pop, .hero-guests-pop {
          background: #0f1a2e;
          border: 1px solid rgba(245, 197, 24, 0.45);
          color: #ffffff;
          box-shadow: 0 14px 34px rgba(0, 0, 0, 0.55);
        }
        .hero-where-pop li { color: #ffffff; }
        .hero-where-pop li.zone { color: #F5C518; }
        .hero-where-pop li:hover, .hero-where-pop li.on { background: rgba(245, 197, 24, 0.16); }
        .hero-guests-btn { border-color: rgba(245, 197, 24, 0.7); color: #F5C518; }
        .hero-cabin-chip { background: transparent; border-color: rgba(255, 255, 255, 0.22); color: rgba(255, 255, 255, 0.85); }
        .hero-cabin-chip.on { background: rgba(245, 197, 24, 0.16); border-color: #F5C518; color: #F5C518; }
        .hero-age-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
          margin-top: 8px;
          padding-top: 8px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
        }
        .hero-age-grid label { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; color: rgba(255, 255, 255, 0.7); }
        .hero-age-grid select {
          background: #16294a;
          color: #ffffff;
          border: 1px solid rgba(255, 255, 255, 0.2);
          border-radius: 8px;
          padding: 4px 6px;
          font-size: 12.5px;
        }
        .hero-age-note { grid-column: 1 / -1; font-size: 11px; color: rgba(255, 255, 255, 0.5); }
        /* Flight travellers popup: wide and short, so it fits above the box under the top menu */
        .hero-fl-pax-pop {
          left: auto;
          right: 0;
          width: 560px;
          max-width: calc(100vw - 32px);
          max-height: 70vh;
          overflow-y: auto;
          padding: 14px 16px;
        }
        .hero-pax-cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
        .hero-pax-cols .hero-pax-row {
          flex-direction: column;
          align-items: flex-start;
          gap: 6px;
          padding: 8px 10px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 10px;
        }
        .hero-fl-pax-pop .hero-age-grid { grid-template-columns: repeat(4, 1fr); }
        .hero-pax-foot {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 12px;
          margin-top: 10px;
          padding-top: 10px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
        }
        .hero-pax-foot .hero-guests-done { width: auto; margin-top: 0; padding: 7px 26px; flex-shrink: 0; }
        /* Cabin class cards (2 x 2): name, usual perks, icon; the chosen one in orange */
        .hero-cabin-block { margin-top: 12px; padding-top: 10px; border-top: 1px solid #e2e8f0; }
        .hero-cabin-block.in-pop { margin-top: 0; padding-top: 0; border-top: 0; }
        .hero-cabin-pop { width: 520px; }
        .hero-cabin-val { font-size: 18px !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
        .hero-compact .hero-cabin-val { font-size: 16px !important; }
        .hero-cabin-h { font-size: 11.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #64748b; margin-bottom: 8px; }
        .hero-cabin-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .hero-cabin-card {
          display: flex; align-items: center; gap: 10px; padding: 10px 12px; text-align: left; cursor: pointer;
          background: #fff; border: 1.5px solid #e2e8f0; border-radius: 12px; color: #0f172a;
          transition: border-color .15s, background .15s, box-shadow .15s;
        }
        .hero-cabin-card:hover { border-color: #FDBA74; box-shadow: 0 6px 14px -10px rgba(234, 88, 12, .5); }
        .hero-cabin-card.on { border-color: #F97316; background: linear-gradient(135deg, #FFF7ED, #FFFFFF); box-shadow: 0 0 0 3px rgba(249, 115, 22, .12); }
        .hero-cabin-card:focus-visible { outline: 3px solid #F5B82E; outline-offset: 2px; }
        .hero-cabin-radio {
          flex: none; width: 18px; height: 18px; border-radius: 50%; border: 2px solid #94a3b8;
          display: inline-flex; align-items: center; justify-content: center; color: #fff;
        }
        .hero-cabin-card.on .hero-cabin-radio { background: #EA580C; border-color: #EA580C; }
        .hero-cabin-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .hero-cabin-txt b { font-size: 14px; font-weight: 800; }
        .hero-cabin-txt small { font-size: 11.5px; color: #475569; line-height: 1.35; }
        .hero-cabin-card.on .hero-cabin-txt small { color: #9A3412; }
        .hero-cabin-ic {
          flex: none; width: 42px; height: 42px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center;
          background: #EEF2FF; color: #3730A3;
        }
        .hero-cabin-card.on .hero-cabin-ic { background: linear-gradient(135deg, #F5B82E, #EA580C); color: #fff; }
        .hero-cabin-note { margin-top: 8px; font-size: 11px; color: #94a3b8; }
        @media (max-width: 576px) { .hero-cabin-cards { grid-template-columns: 1fr; } }
        @media (max-width: 576px) {
          .hero-pax-cols { grid-template-columns: 1fr; }
          .hero-fl-pax-pop .hero-age-grid { grid-template-columns: 1fr 1fr; }
          .hero-pax-foot { flex-direction: column; align-items: stretch; }
        }
        /* No white browser focus box on the value buttons */
        button.hero-mix-val:focus { outline: none; }
        button.hero-mix-val:focus-visible { outline: 2px solid rgba(245, 197, 24, 0.6); outline-offset: 3px; border-radius: 6px; }

        /* Flights: Multi City rows */
        .wow-luxury-hero-container.hero-tall { height: auto; max-height: none; }
        @media (min-width: 992px) {
          /* Multi City first row: From, To, Departure, Travellers, Cabin Class; later rows line up with the first three */
          .hero-search-fields-grid.four-fields { grid-template-columns: 1.4fr 1.4fr 1fr 1.1fr 1.15fr; }
        }
        .hero-multi-row {
          grid-column: 1 / -1;
          display: grid;
          grid-template-columns: 1.4fr 1.4fr 1fr 2.25fr;
          border-top: 1px solid rgba(255, 255, 255, 0.12);
        }
        .hero-multi-row .search-field-box { border-radius: 0 !important; }
        @media (min-width: 992px) {
          .hero-search-fields-grid.four-fields > .search-field-box:nth-child(5) { border-right: none; }
        }
        .hero-multi-row .search-field-box:nth-last-child(2) { border-right: 1px solid rgba(255, 255, 255, 0.12); }
        .hero-multi-actions {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 8px;
          padding: 8px 10px;
        }
        .hero-add-city, .hero-remove-city {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          border-radius: 999px;
          padding: 6px 12px;
          font-size: 12.5px;
          font-weight: 700;
          cursor: pointer;
          background: transparent;
        }
        .hero-add-city { border: 1px solid #F5C518; color: #F5C518; }
        .hero-add-city:hover { background: rgba(245, 197, 24, 0.15); }
        .hero-remove-city { border: 1px solid rgba(255, 255, 255, 0.25); color: rgba(255, 255, 255, 0.75); }
        .hero-remove-city:hover { color: #fca5a5; border-color: #fca5a5; }
        @media (max-width: 991px) {
          .hero-multi-row { grid-template-columns: 1fr 1fr; gap: 10px; border-top: none; padding-top: 10px; }
          .hero-multi-actions { grid-column: 1 / -1; }
        }
        @media (max-width: 576px) {
          .hero-multi-row { grid-template-columns: 1fr; }
        }

        /* Flights: One Way / Round Trip */
        .hero-trip-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 8px 16px;
          padding: 10px 2px 9px;
        }
        .hero-trip-pills { display: flex; gap: 8px; }
        .hero-trip-pill {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          border: none;
          background: transparent;
          color: rgba(255, 255, 255, 0.75);
          font-size: 13.5px;
          font-weight: 600;
          padding: 5px 13px 5px 8px;
          border-radius: 999px;
          cursor: pointer;
        }
        .hero-trip-pill .dot {
          width: 16px;
          height: 16px;
          border-radius: 50%;
          border: 1.5px solid rgba(255, 255, 255, 0.45);
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .hero-trip-pill:hover { color: #ffffff; }
        .hero-trip-pill.on { background: rgba(245, 197, 24, 0.15); color: #ffffff; font-weight: 800; }
        .hero-trip-pill.on .dot { background: #F5C518; border-color: #F5C518; color: #0b1426; }
        .hero-trip-pill:focus { outline: none; }
        .hero-trip-pill:focus-visible { box-shadow: 0 0 0 2px #F5C518; }
        .hero-trip-tag { font-size: 13.5px; font-weight: 700; color: rgba(255, 255, 255, 0.88); }
        @media (max-width: 576px) { .hero-trip-tag { display: none; } }

        /* ── WHITE CARD (MakeMyTrip style): overrides the navy colours above, same layout ── */
        .hero-search-glass-card {
          background: #ffffff;
          backdrop-filter: none;
          -webkit-backdrop-filter: none;
          border: none;
          box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
          color: #0f172a;
        }
        .hero-search-tabs { border: 1px solid #eef2f7; box-shadow: 0 6px 22px rgba(15, 23, 42, 0.16); }
        .hero-tagline, .hero-trip-tag { color: #334155; }
        .hero-search-fields-grid { border-color: #e2e8f0; }
        .search-field-box { border-right-color: #e2e8f0; }
        .search-field-box:hover, .search-field-box:focus-within { background: #FFF8EC; }
        .search-field-label { color: #475569; }
        .hero-label-chev { color: #EA580C; }
        .search-field-input, .hero-big-val, .hero-mix-val { color: #0f172a; }
        .search-field-input::placeholder { color: #94a3b8; }
        .hero-sub-val { color: #64748b; }
        .hero-empty-val { color: #94a3b8; }
        .hero-duration-box .hero-big-val b { color: #EA580C; }
        .hero-clear { color: #94a3b8; }
        .hero-clear:hover { color: #EA580C; }
        .hero-swap-btn { background: #ffffff; border-color: #e2e8f0; color: #EA580C; box-shadow: 0 2px 10px rgba(15, 23, 42, 0.14); }
        .hero-swap-btn:hover { background: #FFF8EC; }
        .hero-date-native { color-scheme: light; }
        .hero-page-hint { color: #334155; border-color: #e2e8f0; }
        .hero-fl-error { color: #dc2626; }
        .hero-fl-opts { color: #334155; }
        @media (max-width: 991px) {
          .hero-search-fields-grid .search-field-box { border-color: #e2e8f0 !important; }
        }
        .hero-where-pop, .hero-guests-pop {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          color: #0f172a;
          box-shadow: 0 16px 38px rgba(15, 23, 42, 0.22);
        }
        .hero-where-pop li { color: #0f172a; }
        .hero-where-pop li.zone { color: #EA580C; }
        .hero-where-pop li:hover, .hero-where-pop li.on { background: #FFF3E0; }
        .hero-guests-btn { border-color: #F59E0B; color: #EA580C; }
        .hero-cabin-chip { background: #ffffff; border-color: #e2e8f0; color: #334155; }
        .hero-cabin-chip.on { background: #FFF3E0; border-color: #F59E0B; color: #C2410C; }
        .hero-age-grid, .hero-pax-foot { border-top-color: #e2e8f0; }
        .hero-age-grid label { color: #475569; }
        .hero-age-grid select { background: #ffffff; color: #0f172a; border-color: #cbd5e1; }
        .hero-age-note { color: #64748b; }
        .hero-pax-cols .hero-pax-row { border-color: #e2e8f0; }
        button.hero-mix-val:focus-visible { outline-color: rgba(234, 88, 12, 0.5); }
        .hero-multi-row { border-top-color: #e2e8f0; }
        .hero-multi-row .search-field-box:nth-last-child(2) { border-right-color: #e2e8f0; }
        .hero-add-city { border-color: #EA580C; color: #EA580C; }
        .hero-add-city:hover { background: #FFF3E0; }
        .hero-remove-city { border-color: #cbd5e1; color: #475569; }
        .hero-remove-city:hover { color: #dc2626; border-color: #dc2626; }
        .hero-trip-pill { color: #334155; }
        .hero-trip-pill .dot { border-color: #94a3b8; }
        .hero-trip-pill:hover { color: #0f172a; }
        .hero-trip-pill.on { background: #FFF3E0; color: #0f172a; }
        .hero-trip-pill.on .dot { background: #EA580C; border-color: #EA580C; color: #ffffff; }
        .hero-trip-pill:focus-visible { box-shadow: 0 0 0 2px #EA580C; }

        /* ── HOME SEARCH CARD: bright warm cream card and tab bar, brown text, deep orange highlights (chosen 21 Dec). The results-page bar (.hero-compact) keeps its own look. ── */
        .wow-luxury-hero-container:not(.hero-compact) .hero-search-glass-card {
          background: radial-gradient(120% 90% at 50% 0%, #FFFFFF 0%, #FFFCF5 45%, #FFF4DC 100%);
          border: 1px solid rgba(255, 255, 255, 0.9);
          box-shadow: 0 24px 60px rgba(40, 20, 0, 0.45), 0 0 0 1px rgba(245, 197, 24, 0.25), inset 0 1px 0 #ffffff;
        }
        .wow-luxury-hero-container:not(.hero-compact) .hero-search-tabs {
          background: linear-gradient(180deg, #FFFFFF 0%, #FFFAEE 100%);
          border-color: #F6E3BF;
          box-shadow: 0 10px 26px rgba(120, 70, 0, 0.18);
        }
        .wow-luxury-hero-container:not(.hero-compact) .hero-tab-btn { color: #6B4F2A; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-tab-btn svg { color: #7C5A2E; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-tab-btn.active { color: #C2410C; border-bottom-color: #EA580C; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-tab-btn.active svg { color: #C2410C; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-tagline, .wow-luxury-hero-container:not(.hero-compact) .hero-trip-tag { color: #6B4F2A; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-search-fields-grid { border-color: #F1DDB8; background: #FFFFFF; box-shadow: 0 2px 10px rgba(180, 120, 20, 0.08); }
        .wow-luxury-hero-container:not(.hero-compact) .search-field-box { border-right-color: #F1DDB8; }
        .wow-luxury-hero-container:not(.hero-compact) .search-field-box:hover, .wow-luxury-hero-container:not(.hero-compact) .search-field-box:focus-within { background: #FFF7E6; }
        .wow-luxury-hero-container:not(.hero-compact) .search-field-label { color: #8A6A3F; }
        .wow-luxury-hero-container:not(.hero-compact) .search-field-input, .wow-luxury-hero-container:not(.hero-compact) .hero-big-val, .wow-luxury-hero-container:not(.hero-compact) .hero-mix-val { color: #3B2A14; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-sub-val { color: #8A6A3F; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-trip-pill { color: #6B4F2A; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-trip-pill.on { background: #FFEBC2; color: #3B2A14; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-recent-chip { background: #FFFFFF; border-color: #F1DDB8; color: #3B2A14; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-swap-btn { background: #FFFFFF; border-color: #F1DDB8; }
        .wow-luxury-hero-container:not(.hero-compact) .hero-tagline {
          width: max-content; max-width: 100%; margin: 10px auto 8px; padding: 4px 14px; border-radius: 999px;
          background: #FFF1D6; border: 1px solid #F6DDAA; color: #8A4B08;
        }
        @media (max-width: 991px) { .wow-luxury-hero-container:not(.hero-compact) .hero-search-fields-grid .search-field-box { border-color: #EFD9B6 !important; } }

        /* ── RESULTS PAGE (after a search): slim navy header, small service icons, one-line search ── */
        .wow-luxury-hero-container.hero-compact {
          height: auto;
          min-height: 0;
          max-height: none;
          padding: 74px 0 14px;
          background: linear-gradient(180deg, #060B17 0%, #0e1b33 100%);
          overflow: visible;
          z-index: 20;
        }
        .hero-compact .hero-inner-container { flex: none; }
        .hero-compact .hero-search-wrapper { margin: 0 auto; max-width: var(--wg-page-w, 1240px); }
        .hero-compact .hero-search-glass-card { margin-top: 0; padding: 0 228px 12px 12px; border-radius: 14px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35); animation: wgHeroCompactIn .45s cubic-bezier(.2,.8,.2,1); }
        @keyframes wgHeroCompactIn { from { opacity: 0; transform: translateY(-14px) scale(.985); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .hero-compact .hero-search-glass-card { animation: none; } }
        .hero-compact .hero-search-tabs {
          width: auto;
          max-width: none;
          margin: 0 -216px 8px 0;
          padding: 2px 0 0;
          justify-content: flex-start;
          gap: 0;
          background: transparent;
          border: none;
          border-bottom: 1px solid #e2e8f0;
          border-radius: 0;
          box-shadow: none;
        }
        .hero-compact .hero-tab-btn {
          flex-direction: row;
          gap: 6px;
          min-width: 0;
          max-width: none;
          white-space: nowrap;
          font-size: 12.5px;
          padding: 9px 11px 8px;
        }
        .hero-compact .hero-tab-btn svg { width: 17px; height: 17px; }
        .hero-compact .hero-tab-btn:hover svg { transform: none; }
        .hero-compact .hero-tagline, .hero-compact .hero-trip-tag { display: none; }
        .hero-compact .hero-trip-row { padding: 2px 2px 8px; }
        .hero-compact .search-field-box { padding: 7px 12px 6px; }
        .hero-compact .search-field-label { font-size: 11px; }
        .hero-compact .hero-big-val, .hero-compact .hero-mix-val { font-size: 14px; }
        .hero-compact .hero-big-val b, .hero-compact .hero-mix-val b { font-size: 20px; }
        .hero-compact .hero-sub-val { font-size: 11px; }
        .hero-compact .hero-search-cta-col { left: auto; right: 14px; bottom: 26px; transform: none; }
        .hero-compact .hero-search-submit-btn { padding: 12px 24px; font-size: 14.5px; min-width: 196px; }
        @media (max-width: 991px) {
          .hero-compact .hero-search-glass-card { padding: 0 12px 12px; }
          .hero-compact .hero-search-tabs { margin: 0 0 8px; }
          .hero-compact .hero-search-cta-col { position: static; transform: none; margin-top: 10px; text-align: center; }
        }

        /* ─── BOTTOM CONTROLS ROW ────────────────────────────────── */
        .hero-bottom-controls-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          width: 100%;
          padding-top: 6px;
        }

        /* Slide indicators dashes */
        .hero-slide-indicators {
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .hero-indicator-dash {
          width: 24px;
          height: 3px;
          border-radius: 4px;
          background: rgba(255, 255, 255, 0.25);
          transition: all 0.3s ease;
          cursor: pointer;
        }

        .hero-indicator-dash.active {
          width: 40px;
          background: #F5C518;
          box-shadow: 0 0 10px rgba(245, 197, 24, 0.8);
        }

        /* Scroll to explore center */
        .hero-scroll-indicator {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 5px;
          color: rgba(255, 255, 255, 0.7);
          font-size: 10.5px;
          font-weight: 600;
          letter-spacing: 0.8px;
          text-transform: uppercase;
          cursor: pointer;
          transition: opacity 0.2s ease;
        }

        .hero-scroll-indicator:hover {
          color: #ffffff;
        }

        .hero-mouse-icon {
          width: 16px;
          height: 25px;
          border: 1.8px solid rgba(255, 255, 255, 0.7);
          border-radius: 10px;
          position: relative;
        }

        .hero-mouse-wheel {
          width: 2.5px;
          height: 5px;
          background: #F5C518;
          border-radius: 2px;
          position: absolute;
          top: 4px;
          left: 50%;
          transform: translateX(-50%);
          animation: mouseWheelScroll 1.6s infinite;
        }

        @keyframes mouseWheelScroll {
          0% { top: 4px; opacity: 1; }
          100% { top: 12px; opacity: 0; }
        }

        /* ─── VIDEO PREVIEW MODAL ────────────────────────────────── */
        .video-preview-modal-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.88);
          backdrop-filter: blur(16px);
          -webkit-backdrop-filter: blur(16px);
          z-index: 99999;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }

        .video-preview-modal-dialog {
          position: relative;
          width: 100%;
          max-width: 920px;
          background: #091224;
          border: 1px solid rgba(245, 197, 24, 0.4);
          border-radius: 18px;
          overflow: hidden;
          box-shadow: 0 25px 70px rgba(0, 0, 0, 0.85);
        }

        .video-modal-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 14px 20px;
          background: rgba(255, 255, 255, 0.04);
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        }
      `}</style>

      {/* ─── 1. BACKGROUND LAYERS: VIDEO + KEN BURNS PHOTOGRAPHY ─── */}
      {!compact && (
      <div className="hero-media-wrapper">
        {/* Background MP4 Video Loop (Goa Coast) */}
        <video
          ref={videoRef}
          className="hero-video-bg"
          src={introDone ? '/beach.mp4' : undefined}
          autoPlay
          muted={isMuted}
          loop
          playsInline
          onLoadedData={() => setVideoLoaded(true)}
        />

        {/* Dynamic Ken Burns Destination Photos with smooth crossfade */}
        {GOA_DESTINATIONS.map((dest, idx) => {
          const isActive = destIdx === idx;
          // Only download the current photo, the next one (so it's ready in time)
          // and the previous one (still fading out) — not all 7 photos at page load.
          const n = GOA_DESTINATIONS.length;
          const isNear = isActive || idx === (destIdx + 1) % n || idx === (destIdx - 1 + n) % n;
          return (
            <div
              key={dest.id}
              className={`hero-bg-photo ${isActive ? 'active' : ''}`}
              style={isNear ? { backgroundImage: `url(${dest.bgImage})` } : undefined}
            />
          );
        })}

        {/* Cinematic Vignette & Lighting Overlays */}
        <div className="hero-vignette-overlay" />
        <div className="hero-side-gradient" />
      </div>
      )}

      {/* ─── 2. MAIN INNER HERO CONTENT ──────────────────── */}
      <div className="hero-inner-container">
        
        {/* Top Split: Title (Left) + Destination Cards (Right) */}
        {!compact && (
        <div className="hero-main-row">
          
          {/* Left Column: Heading + Typewriter + Preview button */}
          <div className="hero-left-column">
            <div className="hero-badge-pill">
              <Sparkles size={13} />
              <span>{activeDest.eyebrow}</span>
            </div>

            <div className="hero-title-group">
              <span className="hero-serif-discover">Discover</span>
              <span className="hero-serif-destination">
                <TypewriterWord 
                  targetWord={currentWord}
                  onWordDone={handleWordDone}
                />
              </span>
            </div>

            <p className="hero-subtitle">
              {activeDest.tagline}
            </p>
          </div>

        </div>
        )}

        {/* Center Bottom: Floating Frosted-Glass Search Card */}
        <div className="hero-search-wrapper">
          <div className="hero-search-glass-card">
            
                        {/* Service Tabs on Top */}
            <div className="hero-search-tabs" onClickCapture={() => { if (compact && onExitResults) onExitResults(); }}>
              <button
                type="button"
                className={`hero-tab-btn ${!pageTab && searchTab === 'selfdrive' ? 'active' : ''}`}
                onClick={() => {
                  setSearchTab('selfdrive');
                  if (onNavigateTab) onNavigateTab('selfdrive');
                  scrollToResultsSection();
                }}
              >
                <Car size={14} />
                <span>Self Drive Holiday Package</span>
              </button>

              {/* Opens the Craft My Trip builder (its own page, no search fields here) */}
              <button
                type="button"
                className={`hero-tab-btn ${pageTab === 'craftmytrip' ? 'active' : ''}`}
                onClick={() => {
                  if (onNavigateTab) onNavigateTab('craftmytrip');
                  scrollToResultsSection();
                }}
              >
                <Sparkles size={14} />
                <span>Design Your Own Package</span>
              </button>

              <button
                type="button"
                className={`hero-tab-btn ${!pageTab && searchTab === 'packages' ? 'active' : ''}`}
                onClick={() => {
                  setSearchTab('packages');
                  if (onNavigateTab) onNavigateTab('packages');
                  scrollToResultsSection();
                }}
              >
                <Compass size={14} />
                <span>Trip Packages</span>
              </button>

              <button
                type="button"
                className={`hero-tab-btn ${!pageTab && searchTab === 'flights' ? 'active' : ''}`}
                onClick={() => {
                  setSearchTab('flights');
                  if (onNavigateTab) onNavigateTab('flights');
                  else window.location.assign('/flights');
                }}
              >
                <Plane size={14} />
                <span>Flights</span>
              </button>

              <button
                type="button"
                className={`hero-tab-btn ${!pageTab && searchTab === 'hotels' ? 'active' : ''}`}
                onClick={() => {
                  setSearchTab('hotels');
                  if (onNavigateTab) onNavigateTab('hotels');
                  // Hotels: only the search box shows here; the results page opens after "Search Hotels".
                }}
              >
                <Hotel size={14} />
                <span>Hotels</span>
              </button>

              <button
                type="button"
                className={`hero-tab-btn ${!pageTab && searchTab === 'activities' ? 'active' : ''}`}
                onClick={() => {
                  setSearchTab('activities');
                  if (onNavigateTab) onNavigateTab('activities');
                  // Like Hotels: only the search box shows here; the tours list opens after "Search Activities".
                }}
              >
                <MapPin size={14} />
                <span>Sightseeing &amp; Activities</span>
              </button>

              <button
                type="button"
                className="hero-tab-btn"
                data-testid="hero-tab-stranger-trips"
                onClick={() => {
                  if (onNavigateTab) onNavigateTab('stranger-trips');
                  else window.location.assign('/stranger-trips');
                }}
              >
                <Users size={14} />
                <span>Stranger Trips</span>
              </button>

              <button
                type="button"
                className="hero-tab-btn"
                data-testid="hero-tab-fixed-departures"
                onClick={() => { window.location.assign('/fixed-departures'); }}
              >
                {/* Flight + hotel: a plane with a small hotel at its corner */}
                <span className="hero-fd-ic" aria-hidden="true"><Plane className="p" /><Hotel className="h" /></span>
                <span>Fixed Departures</span>
              </button>

              <button
                type="button"
                className={`hero-tab-btn ${!pageTab && searchTab === 'cabs' ? 'active' : ''}`}
                onClick={() => {
                  setSearchTab('cabs');
                  if (onNavigateTab) onNavigateTab('cabs');
                }}
              >
                <Navigation size={14} />
                <span>Taxis &amp; Cabs</span>
              </button>
            </div>

            {!pageTab && searchTab === 'flights' ? (
              <div className="hero-trip-row">
                <div className="hero-trip-pills" role="radiogroup" aria-label="Trip type">
                  {[['oneway', 'One Way'], ['round', 'Round Trip'], ['multi', 'Multi City']].map(([k, l]) => {
                    const trip = flMulti ? 'multi' : (flReturn ? 'round' : 'oneway');
                    const on = k === trip;
                    return (
                      <button type="button" key={k} role="radio" aria-checked={on} className={`hero-trip-pill${on ? ' on' : ''}`}
                        onClick={() => {
                          setFlError('');
                          if (k === 'oneway') { setFlMulti(false); setFlReturn(''); }
                          else if (k === 'round') {
                            setFlMulti(false); setFlFlex('');
                            if (!flReturn) setFlReturn(addDays(flDate && flDate >= todayStr ? flDate : todayStr, 2));
                          } else {
                            setFlMulti(true); setFlReturn(''); setFlFlex('');
                            if (!flExtra.length) setFlExtra([nextLeg(flTo, flDate)]);
                          }
                        }}>
                        <span className="dot">{on && <Check size={10} strokeWidth={4} />}</span>{l}
                      </button>
                    );
                  })}
                </div>
                {compact ? null : (
                  <RecentFlightSearches fallback={<span className="hero-trip-tag">{HERO_TAGLINES.flights}</span>} onPick={(d) => {
                    setFlError('');
                    window.__wowgoaFlightSearch = d;
                    window.dispatchEvent(new CustomEvent('wowgoa:flight-search-sync', { detail: d }));
                    window.dispatchEvent(new CustomEvent('wowgoa:flight-search', { detail: d }));
                    if (onNavigateTab && activeTab !== 'flights') onNavigateTab('flights');
                    goResults(`/flights?${flightResultsQuery(d)}`);
                  }} />
                )}
              </div>
            ) : (
              !pageTab && HERO_TAGLINES[searchTab] && <div className="hero-tagline">{HERO_TAGLINES[searchTab]}</div>
            )}
            {/* Hotel results page: a small heading over the search bar (styled in hotelResultsHeader.css) */}
            {compact && searchTab === 'hotels' && (
              <div className="hero-ht-head"><b>Find your stay in Goa</b><span>Live room prices · 10% WOW GOA cashback on every booking</span></div>
            )}

            {/* Dynamic Search Fields based on Selected Tab */}
            {pageTab ? (
              <div className="hero-page-hint d-flex flex-wrap align-items-center justify-content-between gap-2">
                <span>
                  {pageTab === 'flights' ? 'Search flights to and from Goa just below.' : 'Build your own Goa package step by step just below.'}
                </span>
                <button type="button" className="btn btn-warning btn-sm fw-bold rounded-pill px-3" onClick={scrollToResultsSection}>
                  {pageTab === 'flights' ? 'Go to flight search' : 'Start designing'} ↓
                </button>
              </div>
            ) : (
            <form ref={searchFormRef} onSubmit={handleSearchClick} className={`hero-search-fields-grid${searchTab === 'packages' ? ' three-fields' : ''}${searchTab === 'selfdrive' ? ' sd-fields' : ''}${searchTab === 'hotels' ? ' ht-fields' : ''}${searchTab === 'activities' ? ' act-fields' : ''}${searchTab === 'flights' ? (flMulti ? ' four-fields' : flShowDuration ? ' six-fields' : ' five-fields') : ''}`}>
              
              {/* TAB: FLIGHTS (Nuitee) */}
              {searchTab === 'flights' && (
                <>
                  <HeroAirportField label="From" value={flFrom} onChange={(v) => { setFlFrom(v); setFlError(''); }} />
                  <HeroAirportField label="To" value={flTo} onChange={(v) => { setFlTo(v); setFlError(''); }} className="to-field">
                    <button type="button" className="hero-swap-btn" aria-label="Swap From and To"
                      onClick={(e) => { e.stopPropagation(); setFlFrom(flTo); setFlTo(flFrom); }}>
                      <ArrowLeftRight size={15} />
                    </button>
                  </HeroAirportField>
                  <FlightDateField label="Departure" value={flDate} min={todayStr}
                    fareQuery={flReturn ? null : { from: flFrom.iata, to: flTo.iata, cabin: flCabin, adults: flAdults, child_ages: flChildAges, infant_ages: flInfantAges }}
                    flexMonth={!flMulti && !flReturn ? flFlex : ''}
                    onFlexible={!flMulti && !flReturn ? (m) => { setFlFlex(m); setFlError(''); } : undefined}
                    onChange={(e) => { const v = e.target.value; setFlDate(v); setFlFlex(''); if (flReturn && v && flReturn < v) setFlReturn(''); }} />
                  {!flMulti && <FlightDateField label="Return" value={flReturn} min={flDate || todayStr} rangeStart={flDate}
                    emptyText="Tap to add a return date for a round trip" onClear={() => setFlReturn('')}
                    onChange={(e) => { setFlReturn(e.target.value); setFlFlex(''); }} />}
                  {flShowDuration && (
                    <div className="search-field-box hero-duration-box">
                      <div className="search-field-content">
                        <span className="search-field-label">Duration</span>
                        <div className="hero-big-val">
                          {flTripDays === 0 ? 'Same day' : (<><b>{flTripDays}</b> {flTripDays === 1 ? 'Day' : 'Days'}</>)}
                        </div>
                        <div className="hero-sub-val">Departure to return</div>
                      </div>
                    </div>
                  )}
                  <div className="search-field-box" ref={flPaxRef} style={{ cursor: 'pointer' }} onClick={() => setFlPaxOpen(true)}>
                    <div className="search-field-content">
                      <span className="search-field-label">Travellers <ChevronDown size={13} className="hero-label-chev" /></span>
                      <button type="button" className="hero-mix-val" style={{ cursor: 'pointer' }} aria-expanded={flPaxOpen}
                        onClick={(e) => { e.stopPropagation(); setFlPaxOpen((x) => !x); }}>
                        <b>{flTravellers}</b> Traveller{flTravellers === 1 ? '' : 's'}
                      </button>
                      <div className="hero-sub-val">
                        {[`${flAdults} Adult${flAdults === 1 ? '' : 's'}`,
                          flChildAges.length ? `${flChildAges.length} Child${flChildAges.length === 1 ? '' : 'ren'}` : '',
                          flInfantAges.length ? `${flInfantAges.length} Infant${flInfantAges.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    {flPaxOpen && (
                      <div ref={revealPop} className="hero-guests-pop hero-fl-pax-pop" onClick={(e) => e.stopPropagation()}>
                        <div className="hero-pax-cols">
                        {[
                          ['Adults', 'Age 12+', flAdults, (n) => { setFlAdults(n); setFlInfantAges((a) => a.slice(0, n)); }, 1, 6],
                          ['Children', 'Age 2–11', flChildAges.length, (n) => setFlChildAges((a) => Array.from({ length: n }, (_, i) => a[i] ?? 6)), 0, 6],
                          ['Infants', 'Under 2, on an adult\'s lap', flInfantAges.length, (n) => setFlInfantAges((a) => Array.from({ length: n }, (_, i) => a[i] ?? 1)), 0, flAdults],
                        ].map(([title, hint, val, set, min, max]) => (
                          <div className="hero-pax-row" key={title}>
                            <div>
                              <div className="fw-semibold">{title}</div>
                              <div style={{ fontSize: 11, opacity: 0.65 }}>{hint}</div>
                            </div>
                            <div className="d-flex align-items-center gap-2">
                              <button type="button" className="hero-guests-btn" aria-label={`Fewer ${title}`} disabled={val <= min}
                                onClick={() => set(val - 1)}><Minus size={14} /></button>
                              <span className="fw-bold" style={{ minWidth: 18, textAlign: 'center' }}>{val}</span>
                              <button type="button" className="hero-guests-btn" aria-label={`More ${title}`} disabled={val >= max}
                                onClick={() => set(val + 1)}><Plus size={14} /></button>
                            </div>
                          </div>
                        ))}
                        </div>
                        {(flChildAges.length > 0 || flInfantAges.length > 0) && (
                          <div className="hero-age-grid">
                            {flChildAges.map((age, i) => (
                              <label key={`c${i}`}>Child {i + 1} age
                                <select value={age} onChange={(e) => { const v = Number(e.target.value); setFlChildAges((a) => a.map((x, j) => (j === i ? v : x))); }}>
                                  {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => <option key={n} value={n}>{n} years</option>)}
                                </select>
                              </label>
                            ))}
                            {flInfantAges.map((age, i) => (
                              <label key={`i${i}`}>Infant {i + 1} age
                                <select value={age} onChange={(e) => { const v = Number(e.target.value); setFlInfantAges((a) => a.map((x, j) => (j === i ? v : x))); }}>
                                  <option value={0}>Under 1</option>
                                  <option value={1}>1 year</option>
                                </select>
                              </label>
                            ))}
                            <div className="hero-age-note">Age on the travel date.</div>
                          </div>
                        )}
                        <div className="hero-pax-foot">
                          <span />
                          <button type="button" className="hero-guests-done" onClick={() => setFlPaxOpen(false)}>Done</button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="search-field-box hero-cabin-field" ref={flCabinRef} style={{ cursor: 'pointer' }} onClick={() => setFlCabinOpen(true)}>
                    <div className="search-field-content">
                      <span className="search-field-label">Cabin Class <ChevronDown size={13} className="hero-label-chev" /></span>
                      <button type="button" className="hero-mix-val" style={{ cursor: 'pointer' }} aria-expanded={flCabinOpen} aria-haspopup="dialog"
                        onClick={(e) => { e.stopPropagation(); setFlCabinOpen((x) => !x); }}>
                        <b className="hero-cabin-val">{(FLIGHT_CABINS.find(([k]) => k === flCabin) || FLIGHT_CABINS[0])[1]}</b>
                      </button>
                      <div className="hero-sub-val">{(CABIN_CARDS[flCabin] || CABIN_CARDS.ECONOMY).perks[0]}</div>
                    </div>
                    {flCabinOpen && (
                      <div ref={revealPop} className="hero-guests-pop hero-fl-pax-pop hero-cabin-pop" onClick={(e) => e.stopPropagation()}>
                            <div className="hero-cabin-block in-pop">
                              <div className="hero-cabin-h">Choose cabin class</div>
                              <div className="hero-cabin-cards" role="radiogroup" aria-label="Cabin class">
                                {FLIGHT_CABINS.map(([k, l]) => {
                                  const { Icon, perks } = CABIN_CARDS[k];
                                  const on = flCabin === k;
                                  return (
                                    <button type="button" key={k} role="radio" aria-checked={on} className={`hero-cabin-card${on ? ' on' : ''}`} onClick={() => { setFlCabin(k); setFlCabinOpen(false); }}>
                                      <span className="hero-cabin-radio">{on && <Check size={11} strokeWidth={4} />}</span>
                                      <span className="hero-cabin-txt">
                                        <b>{l}{k === 'ECONOMY' || k === 'PREMIUM_ECONOMY' ? '' : ' Class'}</b>
                                        <small>{perks.join(' · ')}</small>
                                      </span>
                                      <span className="hero-cabin-ic"><Icon size={24} /></span>
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="hero-cabin-note">Perks are what this class usually offers; they differ by airline. Not every class flies on every route.</div>
                            </div>
                        <div className="hero-pax-foot">
                          <span />
                          <button type="button" className="hero-guests-done" onClick={() => setFlCabinOpen(false)}>Done</button>
                        </div>
                      </div>
                    )}
                  </div>

                  {flMulti && flExtra.map((leg, i) => (
                    <div className="hero-multi-row" key={i}>
                      <HeroAirportField label={`From · Flight ${i + 2}`} value={leg.from} onChange={(v) => { updLeg(i, { from: v }); setFlError(''); }} />
                      <HeroAirportField label="To" value={leg.to} onChange={(v) => { updLeg(i, { to: v }); setFlError(''); }} className="to-field">
                        <button type="button" className="hero-swap-btn" aria-label={`Swap From and To of flight ${i + 2}`}
                          onClick={(e) => { e.stopPropagation(); updLeg(i, { from: leg.to, to: leg.from }); }}>
                          <ArrowLeftRight size={15} />
                        </button>
                      </HeroAirportField>
                      <FlightDateField label="Departure" value={leg.date} min={(i === 0 ? flDate : flExtra[i - 1].date) || todayStr}
                        fareQuery={{ from: leg.from.iata, to: leg.to.iata, cabin: flCabin, adults: flAdults, child_ages: flChildAges, infant_ages: flInfantAges }}
                        onChange={(e) => { updLeg(i, { date: e.target.value }); setFlError(''); }} />
                      <div className="hero-multi-actions">
                        {i === flExtra.length - 1 && flExtra.length + 1 < FLIGHT_MAX_LEGS && (
                          <button type="button" className="hero-add-city" onClick={addLeg}><Plus size={14} /> Add another city</button>
                        )}
                        {flExtra.length > 1 && (
                          <button type="button" className="hero-remove-city" onClick={() => removeLeg(i)} aria-label={`Remove flight ${i + 2}`}>
                            <X size={14} /> Remove
                          </button>
                        )}
                      </div>
                    </div>
                  ))}

                  <div className="hero-search-cta-col">
                    <button type="submit" className="hero-search-submit-btn">
                      <Search size={15} />
                      <span>Search Flights</span>
                    </button>
                  </div>
                </>
              )}

              {/* TAB 1: SELF DRIVE (CARS & BIKES) */}
              {searchTab === 'selfdrive' && (
                <>
                  <HeroPlaceField label="Delivery Hub / Pickup" listId="hero-sd-list" value={localDestination}
                    onChange={setLocalDestination} placeholder="e.g. Mopa Airport / Calangute / Panaji"
                    sub="Doorstep delivery across Goa" />

                  <HeroDateField label="Pickup Date" value={localCheckIn} min={todayStr}
                    onChange={(e) => changeStart(e.target.value)} onBlur={fixStart} />

                  <HeroDateField label="Drop-off Date" value={localCheckOut} min={endMin}
                    onChange={(e) => setLocalCheckOut(e.target.value)} onBlur={fixEnd} />

                  <div className="search-field-box hero-duration-box">
                    <div className="search-field-content">
                      <span className="search-field-label">Duration</span>
                      <div className="hero-big-val">
                        {tripNights ? (<><b>{tripNights}</b> {tripNights === 1 ? 'Night' : 'Nights'}</>) : '--'}
                      </div>
                      <div className="hero-sub-val">Pickup to drop-off</div>
                    </div>
                  </div>

                  <div className="hero-search-cta-col">
                    <button type="submit" className="hero-search-submit-btn">
                      <Search size={15} />
                      <span>Find Vehicles</span>
                    </button>
                  </div>
                </>
              )}

              {/* TAB 2: TAXIS & AIRPORT TRANSFERS */}
              {searchTab === 'cabs' && (
                <>
                  <HeroPlaceField label="Pickup Point" listId="hero-cab-from-list" value={transferPickup}
                    onChange={setTransferPickup} placeholder="e.g. Manohar Intl Airport, Mopa (GOX)"
                    sub="Airport, hotel or any address" />

                  <HeroPlaceField label="Drop Destination" listId="hero-cab-to-list" value={transferDropoff}
                    onChange={setTransferDropoff} placeholder="e.g. Candolim / Calangute / Baga"
                    sub="Anywhere in Goa" />

                  <HeroDateField label="Transfer Date" value={localCheckIn} min={todayStr}
                    onChange={(e) => changeStart(e.target.value)} onBlur={fixStart} />

                  <div className="search-field-box">
                    <Car size={17} className="search-field-icon" />
                    <div className="search-field-content">
                      <span className="search-field-label">Service Type</span>
                      <div className="search-field-input" style={{ paddingTop: '2px' }}>
                        Airport Chauffeur Transfer
                      </div>
                      <div className="hero-sub-val">Chauffeur-driven</div>
                    </div>
                  </div>

                  <div className="hero-search-cta-col">
                    <button type="submit" className="hero-search-submit-btn">
                      <Car size={15} />
                      <span>Book Cab</span>
                    </button>
                  </div>
                </>
              )}

              {/* TAB 3: TRIP PACKAGES */}
              {searchTab === 'packages' && (
                <>
                  <HeroPlaceField label="Goa Region / Style" listId="hero-pkg-list" value={pkgWhere}
                    onChange={setPkgWhere} placeholder="e.g. North Goa, Honeymoon, Calangute"
                    sub="A region, a trip style or a place" options={PKG_OPTIONS} first={PKG_FIRST} bold={GOA_ZONES} />

                  <HeroDateField label="Travel Date" value={localCheckIn} min={todayStr}
                    onChange={(e) => changeStart(e.target.value)} onBlur={fixStart} />

                  <HeroChoiceField label="Trip Length" value={pkgLength} options={PKG_LENGTHS}
                    onChange={setPkgLength} sub="Days in Goa" />

                  <div className="hero-search-cta-col">
                    <button type="submit" className="hero-search-submit-btn">
                      <Search size={15} />
                      <span>Explore Packages</span>
                    </button>
                  </div>
                </>
              )}

              {/* TAB 4: HOTELS */}
              {searchTab === 'hotels' && (
                <>
                  <div className="search-field-box" style={{ position: 'relative' }}>
                    <MapPin size={17} className="search-field-icon" />
                    <div className="search-field-content">
                      <span className="search-field-label">Where to stay? <ChevronDown size={13} className="hero-label-chev" /></span>
                      <input 
                        type="text"
                        className="search-field-input"
                        placeholder="All of Goa, or type an area: Calangute, Candolim…"
                        value={hotelWhere}
                        autoComplete="off"
                        role="combobox"
                        aria-expanded={whereOpen}
                        aria-controls="hero-where-list"
                        onFocus={() => setWhereOpen(true)}
                        onBlur={() => setTimeout(() => setWhereOpen(false), 150)}
                        onChange={(e) => { setHotelWhere(e.target.value); setWhereOpen(true); setWhereIdx(-1); }}
                        onKeyDown={(e) => {
                          if (!whereOpen || !whereSuggestions.length) return;
                          if (e.key === 'ArrowDown') { e.preventDefault(); setWhereIdx((i) => (i + 1) % whereSuggestions.length); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); setWhereIdx((i) => (i <= 0 ? whereSuggestions.length - 1 : i - 1)); }
                          else if (e.key === 'Enter' && whereIdx >= 0) { e.preventDefault(); pickWhere(whereSuggestions[whereIdx]); }
                          else if (e.key === 'Escape') setWhereOpen(false);
                        }}
                      />
                      <div className="hero-sub-val">Goa, India</div>
                    </div>
                    {whereOpen && whereSuggestions.length > 0 && (
                      <ul ref={revealPop} id="hero-where-list" role="listbox" className="hero-where-pop">
                        {whereSuggestions.map((s, i) => (
                          <li key={s} role="option" aria-selected={i === whereIdx}
                            className={`${i === whereIdx ? 'on' : ''}${GOA_ZONES.includes(s) ? ' zone' : ''}`}
                            onMouseDown={(e) => { e.preventDefault(); pickWhere(s); }}>
                            <MapPin size={13} /> {s}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <HotelStayDates checkin={startOk(localCheckIn)} checkout={localCheckOut} min={todayStr}
                    onChange={(a, b) => { setLocalCheckIn(a); setLocalCheckOut(b); }} />

                  {/* Nights in their own column (like Self Drive's Duration), not a badge inside Check-out */}
                  <div className="search-field-box hero-duration-box">
                    <div className="search-field-content">
                      <span className="search-field-label">Nights</span>
                      <div className="hero-big-val">
                        {tripNights ? (<><b>{tripNights}</b> {tripNights === 1 ? 'Night' : 'Nights'}</>) : '--'}
                      </div>
                      <div className="hero-sub-val">Total stay</div>
                    </div>
                  </div>

                  <div className="search-field-box" ref={guestsRef} style={{ cursor: 'pointer' }}
                    onClick={() => setGuestsOpen(true)}>
                    <Users size={17} className="search-field-icon" />
                    <div className="search-field-content">
                      <span className="search-field-label">Guests &amp; Rooms <ChevronDown size={13} className="hero-label-chev" /></span>
                      <button type="button" className="hero-mix-val" style={{ cursor: 'pointer' }}
                        aria-expanded={guestsOpen} onClick={(e) => { e.stopPropagation(); setGuestsOpen((x) => !x); }}>
                        <b>{localRooms}</b> Room{localRooms === 1 ? '' : 's'} <b>{localGuests}</b> Adult{localGuests === 1 ? '' : 's'}
                      </button>
                      <div className="hero-sub-val">
                        {localKids.length ? `${localKids.length} Child${localKids.length === 1 ? '' : 'ren'}` : `Prices are for ${localRooms} room${localRooms === 1 ? '' : 's'}`}
                        {localPets ? ' · With pets' : ''}
                      </div>
                    </div>
                    {guestsOpen && (
                      <div ref={revealPop} className="hero-guests-pop wghg-hero">
                        <HotelGuestsPicker
                          value={{ rooms: localRooms, adults: localGuests, children: localKids, pets: localPets }}
                          onApply={(v) => { setLocalRooms(v.rooms); setLocalGuests(v.adults); setLocalKids(v.children); setLocalPets(v.pets); setGuestsOpen(false); }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="hero-search-cta-col">
                    <button type="submit" className="hero-search-submit-btn">
                      <Search size={15} />
                      <span>Search Hotels</span>
                    </button>
                  </div>
                </>
              )}

              {/* TAB 5: SIGHTSEEING & ACTIVITIES */}
              {searchTab === 'activities' && (
                <>
                  <div className="search-field-box" style={{ position: 'relative' }}>
                    <Compass size={17} className="search-field-icon" />
                    <div className="search-field-content">
                      <span className="search-field-label">Experience <ChevronDown size={13} className="hero-label-chev" /></span>
                      <input 
                        type="text"
                        className="search-field-input"
                        placeholder="Anything in Goa, or type: cruise, spice, Dudhsagar…"
                        value={activityType}
                        autoComplete="off"
                        role="combobox"
                        aria-expanded={actOpen === 'exp'}
                        aria-controls="hero-act-list"
                        onFocus={() => setActOpen('exp')}
                        onBlur={() => setTimeout(() => setActOpen((o) => (o === 'exp' ? null : o)), 150)}
                        onChange={(e) => { setActivityType(e.target.value); setActQ(''); setActOpen('exp'); setActIdx(-1); actAttr.current = null; }}
                        onKeyDown={(e) => {
                          if (actOpen !== 'exp' || !actTyped || !actIdeas.length) return;
                          if (e.key === 'ArrowDown') { e.preventDefault(); setActIdx((i) => (i + 1) % actIdeas.length); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); setActIdx((i) => (i <= 0 ? actIdeas.length - 1 : i - 1)); }
                          else if (e.key === 'Enter' && actIdx >= 0) { e.preventDefault(); pickIdea(actIdeas[actIdx]); }
                          else if (e.key === 'Escape') setActOpen(null);
                        }}
                      />
                      <div className="hero-sub-val">Tours, cruises, heritage &amp; more</div>
                    </div>
                    {actOpen === 'exp' && (
                      <div ref={revealPop} id="hero-act-list" className="hero-act-panel" onMouseDown={(e) => e.preventDefault()}>
                        {actData && actData.places.length > 0 && !actTyped && (
                          <>
                            <b className="hero-act-h">Popular places &amp; things to do</b>
                            <div className="hero-act-places">
                              {actData.places.map((p) => (
                                <button type="button" key={p.label} className="hero-act-place" onClick={() => pickIdea(p)} title={`${p.count} tours`}>
                                  <img src={p.photo} alt="" loading="lazy" />
                                  <span>{p.label}</span>
                                  <small>{p.count} tours</small>
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                        {actTyped && actIdeas.length > 0 && (
                          <ul className="hero-act-list" role="listbox">
                            {actIdeas.map((x, i) => (
                              <li key={x.label} role="option" aria-selected={i === actIdx} className={i === actIdx ? 'on' : ''} onClick={() => pickIdea(x)}>
                                <Sparkles size={13} /> {x.label}
                              </li>
                            ))}
                          </ul>
                        )}
                        {actTyped && actSug && (
                          <div className="hero-act-smart">
                            <div className="hero-act-smart-h">
                              <Sparkles size={14} /> <b>Smart search</b>
                              {actSug.loading ? <span><Loader2 size={13} className="hero-act-spin" /> Searching…</span> : <span>{actSug.total} tour{actSug.total === 1 ? '' : 's'} found</span>}
                            </div>
                            {actSug.fixed && actSug.fixed.toLowerCase() !== actTyped && (
                              <button type="button" className="hero-act-fix" onClick={() => setActivityType(actSug.fixed)}>
                                Did you mean <b>{actSug.fixed}</b>?
                              </button>
                            )}
                            {actSug.attractions.length > 0 && (
                              <div className="hero-act-attrs">
                                {actSug.attractions.map((a) => (
                                  <button type="button" key={a.id} className="hero-act-attr"
                                    onClick={() => { actAttr.current = { id: a.id, name: a.name }; setActivityType(a.name); setActQ(''); setActOpen(null); handleSearchClick({ preventDefault() {} }); }}>
                                    {a.photo ? <img src={a.photo} alt="" loading="lazy" /> : <MapPin size={16} />}
                                    <span><b>{a.name}</b><small>Attraction · {a.count} tour{a.count === 1 ? '' : 's'}</small></span>
                                    <ChevronRight size={15} />
                                  </button>
                                ))}
                              </div>
                            )}
                            {actSug.tours.length > 0 && (
                              <ul className="hero-act-tours">
                                {actSug.tours.map((t) => (
                                  <li key={t.id}>
                                    <button type="button" onClick={() => { actOpenTour.current = t.id; setActivityType(t.title); setActQ(''); setActOpen(null); handleSearchClick({ preventDefault() {} }); }}>
                                      {t.photo ? <img src={t.photo} alt="" loading="lazy" /> : <span className="ph" />}
                                      <span className="tx">
                                        <b>{t.title}</b>
                                        <small>
                                          {t.rating > 0 && <><Star size={11} fill="currentColor" className="st" /> {t.rating.toFixed(1)} ({t.reviews.toLocaleString('en-IN')}) · </>}
                                          {t.duration}
                                        </small>
                                      </span>
                                      {t.price > 0 && <span className="pr"><small>from</small>{tourPrice(t.price)}</span>}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {!actSug.loading && actSug.total === 0 && <p className="hero-act-none">No tours found for “{activityType.trim()}”. Try another word, like cruise or spice.</p>}
                            {actSug.total > actSug.tours.length && (
                              <button type="button" className="hero-act-all" onClick={() => { setActOpen(null); handleSearchClick({ preventDefault() {} }); }}>
                                See all {actSug.total} tours for “{actSug.fixed || activityType.trim()}” <ChevronRight size={15} />
                              </button>
                            )}
                          </div>
                        )}
                        {actTrend.length > 0 && !(actSug && actSug.tours.length) && (
                          <>
                            <b className="hero-act-h">Trending in Goa</b>
                            <div className="hero-act-trend">
                              {actTrend.map((t) => (
                                <button type="button" key={t.id} className="hero-act-chip" title={t.title}
                                  onClick={() => { actOpenTour.current = t.id; setActivityType(t.title); setActQ(''); setActOpen(null); handleSearchClick({ preventDefault() {} }); }}>
                                  <img src={t.photo} alt="" loading="lazy" />
                                  <span>{t.title}</span>
                                  <ChevronRight size={15} />
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                        {!actData && !actTyped && (
                          <ul className="hero-act-list" role="listbox">
                            {ACT_IDEAS.map((x) => <li key={x.label} onClick={() => pickIdea(x)}><Sparkles size={13} /> {x.label}</li>)}
                          </ul>
                        )}
                        {actTyped && !actSug && !actIdeas.length && !actTrend.length && (
                          <p className="hero-act-none">Press <b>Search Activities</b> to find “{activityType.trim()}” in Goa.</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* From - To: the days you are in Goa (one shared calendar, like hotels). Same day for one day. */}
                  <HotelStayDates checkin={startOk(localCheckIn)} checkout={localCheckOut >= startOk(localCheckIn) ? localCheckOut : startOk(localCheckIn)} min={todayStr}
                    labels={['From', 'To']} titles={['Select the first day', 'Select the last day']} days
                    onChange={(a, b) => { setLocalCheckIn(a); setLocalCheckOut(b); }} />

                  <div className="search-field-box" ref={actPaxRef} style={{ position: 'relative', cursor: 'pointer' }}
                    onClick={() => setActOpen('pax')}>
                    <Users size={17} className="search-field-icon" />
                    <div className="search-field-content">
                      <span className="search-field-label">Participants <ChevronDown size={13} className="hero-label-chev" /></span>
                      <button type="button" className="hero-mix-val" style={{ cursor: 'pointer' }} aria-expanded={actOpen === 'pax'}
                        onClick={(e) => { e.stopPropagation(); setActOpen((o) => (o === 'pax' ? null : 'pax')); }}>
                        <b>{actAdults + actKids}</b> Traveller{actAdults + actKids === 1 ? '' : 's'}
                      </button>
                      <div className="hero-sub-val">{actAdults} Adult{actAdults === 1 ? '' : 's'}{actKids ? `, ${actKids} Child${actKids === 1 ? '' : 'ren'}` : ''}</div>
                    </div>
                    {actOpen === 'pax' && (
                      <div ref={revealPop} className="hero-act-panel hero-act-pax" onClick={(e) => e.stopPropagation()}>
                        {[
                          { k: 'Adults', sub: 'Age 12+', v: actAdults, set: setActAdults, min: 1 },
                          { k: 'Children', sub: 'Age 2–11', v: actKids, set: setActKids, min: 0 },
                        ].map((r) => (
                          <div key={r.k} className="hero-act-row">
                            <div><b>{r.k}</b><small>{r.sub}</small></div>
                            <div className="hero-act-ctr">
                              <button type="button" aria-label={`Fewer ${r.k}`} disabled={r.v <= r.min} onClick={() => r.set(Math.max(r.min, r.v - 1))}>−</button>
                              <span>{r.v}</span>
                              <button type="button" aria-label={`More ${r.k}`} disabled={actAdults + actKids >= 15} onClick={() => r.set(r.v + 1)}>+</button>
                            </div>
                          </div>
                        ))}
                        <p className="hero-act-note">Up to 15 people. Each tour shows its own age groups and prices.</p>
                        <button type="button" className="hero-act-done" onClick={() => setActOpen(null)}>Done</button>
                      </div>
                    )}
                  </div>

                  <div className="search-field-box" ref={actCatRef} style={{ position: 'relative', cursor: 'pointer' }}
                    onClick={() => setActOpen((o) => (o === 'cat' ? null : 'cat'))}>
                    <Sparkles size={17} className="search-field-icon" />
                    <div className="search-field-content">
                      <span className="search-field-label">Category <ChevronDown size={13} className="hero-label-chev" /></span>
                      <button type="button" className="hero-mix-val hero-act-cat" aria-expanded={actOpen === 'cat'}>{actCat.label}</button>
                      <div className="hero-sub-val">{actCat.id ? 'Only this type' : 'Every type of tour'}</div>
                    </div>
                    {actOpen === 'cat' && (
                      <ul ref={revealPop} role="listbox" className="hero-where-pop" onClick={(e) => e.stopPropagation()}>
                        {ACT_CATS.map((c) => (
                          <li key={c.id} role="option" aria-selected={c.id === actCat.id} className={c.id === actCat.id ? 'on' : ''}
                            onMouseDown={(e) => { e.preventDefault(); setActCat(c); setActOpen(null); }}>
                            {c.id === actCat.id ? <Check size={13} /> : <Compass size={13} />} {c.label}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="hero-search-cta-col">
                    <button type="submit" className="hero-search-submit-btn">
                      <Search size={15} />
                      <span>Search Activities</span>
                    </button>
                  </div>
                </>
              )}

            </form>
            )}
            {!pageTab && searchTab === 'flights' && (() => {
              // Skyscanner-style options under the flight search: nearby airports (not for multi-city) and direct flights.
              const extra = [...new Set([...(NEARBY[flFrom.iata] || []), ...(NEARBY[flTo.iata] || [])])].filter((c) => c !== flFrom.iata && c !== flTo.iata);
              return (
                <div className="hero-fl-opts">
                  {!flMulti && extra.length > 0 && (
                    <label className="hero-fl-opt">
                      <input type="checkbox" checked={flNearby} onChange={(e) => setFlNearby(e.target.checked)} />
                      <span>Add nearby airports <small>(also {extra.map((c) => `${NEARBY_NAME[c] || c} ${c}`).join(', ')})</small></span>
                    </label>
                  )}
                  <label className="hero-fl-opt">
                    <input type="checkbox" checked={flDirect} onChange={(e) => setFlDirect(e.target.checked)} />
                    <span>Direct flights only</span>
                  </label>
                </div>
              );
            })()}
            {!pageTab && searchTab === 'flights' && flError && <div className="hero-fl-error" role="alert">{flError}</div>}

          </div>
        </div>

        {/* ─── 3. BOTTOM CONTROLS: DASHES, SCROLL MOUSE ─── */}
        {!compact && (
        <div className="hero-bottom-controls-row">
          
          {/* Progress Indicators (Left) */}
          <div className="hero-slide-indicators">
            {GOA_DESTINATIONS.map((_, i) => (
              <div 
                key={i} 
                className={`hero-indicator-dash ${destIdx === i ? 'active' : ''}`}
                onClick={() => handleSelectDest(i)}
                title={GOA_DESTINATIONS[i]?.name}
              />
            ))}
          </div>

          {/* Mouse Scroll Indicator (Center) */}
          <div 
            className="hero-scroll-indicator"
            onClick={() => {
              scrollToResultsSection();
            }}
          >
            <div className="hero-mouse-icon">
              <div className="hero-mouse-wheel" />
            </div>
            <span>Scroll to Explore</span>
          </div>

          {/* Empty spacer (Right): keeps the scroll indicator in its position */}
          <div aria-hidden="true" style={{ width: '72px' }} />

        </div>
        )}

      </div>

      {/* ─── 4. VIDEO PREVIEW MODAL ──────────────────────────────── */}
      {showVideoModal && (
        <div 
          className="video-preview-modal-backdrop"
          onClick={() => setShowVideoModal(false)}
        >
          <div 
            className="video-preview-modal-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="video-modal-header">
              <div className="d-flex align-items-center gap-2">
                <Sparkles size={17} style={{ color: '#F5C518' }} />
                <span className="fw-bold text-white" style={{ fontSize: '14.5px' }}>
                  WOW GOA • Destination Cinema Preview ({activeDest.name})
                </span>
              </div>
              <button 
                type="button" 
                className="btn btn-sm btn-dark rounded-circle p-1"
                onClick={() => setShowVideoModal(false)}
              >
                <X size={17} />
              </button>
            </div>
            
            <div style={{ position: 'relative', paddingBottom: '56.25%', height: 0, overflow: 'hidden' }}>
              <video 
                src="/beach.mp4" 
                controls 
                autoPlay 
                style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover' }}
              />
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
