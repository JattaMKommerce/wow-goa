import { showInr } from '../../utils/displayCurrency';
import React, { useState } from 'react';
import { Filter, Map as MapIcon, MapPin, Search, Star } from 'lucide-react';
import { GOA_ATTRACTIONS, GOA_BEACHES, distanceKm } from '../../data/goaPlaces';

/**
 * Left sidebar filters for the Nuitee hotel list (TBO-style), plus the matching logic.
 * Hotel-level filters: name, address, stars, guest rating, amenities, property type, beach distance,
 * locations, attractions, price. Room-level filters (meal, cancellation, room name) pick the
 * cheapest room that matches, and that room's price is shown on the card.
 */

export const AMENITY_LABELS = {
  front_desk: '24-Hour Front Desk', wifi: 'Wifi', parking: 'Parking', pool: 'Swimming Pool', bar: 'Bar',
  restaurant: 'Restaurant', free_wifi: 'Free Wifi', free_parking: 'Free Parking', ac: 'Air Conditioning',
  room_service: 'Room Service', spa: 'Spa & Massage', beach: 'Beach Access', airport_shuttle: 'Airport Shuttle',
  family: 'Family Rooms', pets: 'Pets Allowed', lift: 'Lift / Elevator', laundry: 'Laundry', garden: 'Garden',
  security: '24-Hour Security', kids_meals: 'Kids Meals', bbq: 'BBQ Facilities', car_hire: 'Car Hire',
  non_smoking: 'Non-Smoking Rooms', easy_checkin: 'Contactless / Express Check-in',
  lake_view: 'Lake View',
};
export const MEAL_LABELS = {
  room_only: 'Room Only', breakfast: 'Breakfast', half_board: 'Half Board', full_board: 'Full Board',
  all_inclusive: 'All Inclusive All Meal', dinner: 'Dinner', lunch: 'Lunch', other: 'Other meal plans',
};
const MEAL_ORDER = Object.keys(MEAL_LABELS);
const PROPERTY_ORDER = ['Hotel', 'Resort', 'Villa', 'Apartment', 'Aparthotel', 'Holiday home', 'Cottage', 'Homestay', 'Guesthouse',
  'Bed & breakfast', 'Farm stay', 'Country house', 'Hostel', 'Inn', 'Lodge', 'Motel', 'Luxury tent', 'Campsite', 'Holiday park',
  'Houseboat', 'Cruise', 'Other'];

/** Stay groups (tabs above the list). Set by the server from the property type. */
export const STAY_GROUPS = [
  ['all', 'All stays'], ['hotel', 'Hotels & Resorts'], ['homestay', 'Homestays'], ['villa', 'Villas & Apartments'],
  ['hostel', 'Hostels & Dorms'], ['unique', 'Unique stays'],
];

/** Room names that mean a bed in a shared dormitory. */
export const DORM_RE = /dorm|bunk|bed in|shared room|mixed room|female room|male room|capsule|pod\b/i;
export const isDormRoom = (r) => DORM_RE.test(String(r && r.name ? r.name : ''));
// Guest rating slider: 1 to 10 in steps of 0.5; quick buttons use the same words as the hotel cards.
const RATING_LO = 1;
const RATING_HI = 10;
const RATING_STEP = 0.5;
const RATING_QUICK = [[9, 'Exceptional'], [8, 'Excellent'], [7, 'Very Good'], [6, 'Good']];
const RATING_BANDS = [['excellent', 'Excellent', 9, 99, 'success'], ['very_good', 'Very Good', 8, 9, 'success'], ['good', 'Good', 7, 8, 'primary']];
const BEACH_OPTIONS = [['any', 'Any distance', Infinity], ['0.5', 'Within 500 m', 0.5], ['1', 'Within 1 km', 1], ['3', 'Within 3 km', 3], ['5', 'Within 5 km', 5]];
export const LOCATION_KM = 2;   // "Near X" = within 2 km
export const ATTRACTION_KM = 3; // "Attractions nearby" = within 3 km

export const EMPTY_FILTERS = {
  name: '', address: '', room: '', stars: [], meals: [], cancel: [], ratings: [], amenities: [], types: [],
  beach: 'any', locations: [], attractions: [], priceMin: null, priceMax: null, ratingMin: null, ratingMax: null,
  group: 'all', areas: [], dorm: false, brands: [], reviews100: false,
};

// Hotel chain names from Nuitee, merged where one brand is spelt several ways. '' = independent / unknown.
const BRAND_ALIASES = [
  [/^fab ?hotels?$/i, 'FabHotels'],
  [/^(the indian hotels co(mpany)? ltd|taj hotels.*|ihcl)$/i, 'Taj (IHCL)'],
  [/^royal orchid( hotels)?$/i, 'Royal Orchid'],
  [/^oyo( rooms)?$/i, 'OYO'],
  [/^treebo( hotels)?$/i, 'Treebo'],
];
export function brandName(chain) {
  const c = String(chain || '').trim();
  if (!c || /^(independent|not available|none|n\/a)$/i.test(c)) return '';
  const hit = BRAND_ALIASES.find(([re]) => re.test(c));
  return hit ? hit[1] : c;
}
const dayBefore = (ymd) => {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/** One chip per active filter: { key, label, remove(old) -> new filters }. Used for "Applied Filters". */
export function filterChips(f) {
  const out = [];
  const arr = (k, label) => (v) => out.push({ key: `${k}:${v}`, label: label(v), remove: (o) => ({ ...o, [k]: o[k].filter((x) => x !== v) }) });
  if (f.address.trim()) out.push({ key: 'address', label: f.address.trim(), remove: (o) => ({ ...o, address: '' }) });
  if (f.name.trim()) out.push({ key: 'name', label: `"${f.name.trim()}"`, remove: (o) => ({ ...o, name: '' }) });
  if (f.room.trim()) out.push({ key: 'room', label: `Room: ${f.room.trim()}`, remove: (o) => ({ ...o, room: '' }) });
  if (f.group !== 'all') out.push({ key: 'group', label: (STAY_GROUPS.find((g) => g[0] === f.group) || [, f.group])[1], remove: (o) => ({ ...o, group: 'all' }) });
  f.stars.forEach(arr('stars', (v) => (v === 'lt2' ? 'Under 2 star' : `${v} star`)));
  if (f.priceMin != null || f.priceMax != null) {
    const r = (n) => showInr(n, { approx: false });
    out.push({ key: 'price', label: f.priceMax == null ? `${r(f.priceMin)}+ / night` : `${r(f.priceMin || 0)} – ${r(f.priceMax)} / night`, remove: (o) => ({ ...o, priceMin: null, priceMax: null }) });
  }
  f.meals.forEach(arr('meals', (v) => MEAL_LABELS[v] || v));
  f.cancel.forEach(arr('cancel', (v) => ({ free: 'Free cancellation', late: 'Free cancellation till 1 day before', nonref: 'Non-refundable' }[v] || v)));
  f.ratings.forEach(arr('ratings', (v) => (RATING_BANDS.find((b) => b[0] === v) || [, v])[1]));
  if (f.ratingMin != null || f.ratingMax != null) {
    const lo = f.ratingMin ?? RATING_LO;
    out.push({ key: 'rating', label: f.ratingMax == null ? `Rating ${lo}+` : `Rating ${lo} – ${f.ratingMax}`, remove: (o) => ({ ...o, ratingMin: null, ratingMax: null }) });
  }
  if (f.reviews100) out.push({ key: 'reviews100', label: '100+ reviews', remove: (o) => ({ ...o, reviews100: false }) });
  f.amenities.forEach(arr('amenities', (v) => AMENITY_LABELS[v] || v));
  f.types.forEach(arr('types', (v) => v));
  f.brands.forEach(arr('brands', (v) => v));
  f.areas.forEach(arr('areas', (v) => v));
  f.locations.forEach(arr('locations', (v) => `Near ${v}`));
  f.attractions.forEach(arr('attractions', (v) => (GOA_ATTRACTIONS[v] ? GOA_ATTRACTIONS[v].label : v)));
  if (f.beach !== 'any') out.push({ key: 'beach', label: `Beach ${(BEACH_OPTIONS.find((b) => b[0] === f.beach) || [, f.beach])[1].toLowerCase()}`, remove: (o) => ({ ...o, beach: 'any' }) });
  if (f.dorm) out.push({ key: 'dorm', label: 'Dormitory beds', remove: (o) => ({ ...o, dorm: false }) });
  return out;
}

export function activeFilterCount(f) {
  let n = 0;
  ['name', 'address', 'room'].forEach((k) => { if (f[k].trim()) n += 1; });
  ['stars', 'meals', 'cancel', 'ratings', 'amenities', 'types', 'locations', 'attractions', 'areas', 'brands'].forEach((k) => { n += f[k].length; });
  if (f.reviews100) n += 1;
  if (f.group !== 'all') n += 1;
  if (f.dorm) n += 1;
  if (f.beach !== 'any') n += 1;
  if (f.priceMin != null || f.priceMax != null) n += 1;
  if (f.ratingMin != null || f.ratingMax != null) n += 1;
  return n;
}

// All named places (beaches + attractions), each once.
const ALL_PLACES = (() => {
  const seen = new Set();
  const out = [];
  [GOA_BEACHES, ...Object.values(GOA_ATTRACTIONS).map((a) => a.places)].forEach((list) => list.forEach((p) => {
    if (!seen.has(p.name)) { seen.add(p.name); out.push(p); }
  }));
  return out;
})();

/** Adds map-based info to a hotel: nearest beach, places within LOCATION_KM, attraction types within ATTRACTION_KM.
 *  With the check-in date, each room also gets late_free: free cancellation until at least 1 day before check-in. */
export function enrichHotel(h, checkin = '') {
  const has = typeof h.latitude === 'number' && typeof h.longitude === 'number';
  let beach = null;
  const nearPlaces = [];
  const attractions = [];
  if (has) {
    GOA_BEACHES.forEach((b) => {
      const km = distanceKm(h.latitude, h.longitude, b.lat, b.lng);
      if (!beach || km < beach.km) beach = { name: b.name, km };
    });
    ALL_PLACES.forEach((p) => { if (distanceKm(h.latitude, h.longitude, p.lat, p.lng) <= LOCATION_KM) nearPlaces.push(p.name); });
    Object.entries(GOA_ATTRACTIONS).forEach(([key, a]) => {
      if (a.places.some((p) => distanceKm(h.latitude, h.longitude, p.lat, p.lng) <= ATTRACTION_KM)) attractions.push(key);
    });
  }
  const lastFreeDay = /^\d{4}-\d{2}-\d{2}$/.test(String(checkin)) ? dayBefore(checkin) : '';
  const rooms = lastFreeDay && Array.isArray(h.rooms)
    ? h.rooms.map((r) => ({ ...r, late_free: Boolean(r.refundable && r.free_cancel_until && String(r.free_cancel_until).slice(0, 10) >= lastFreeDay) }))
    : h.rooms;
  return { ...h, rooms, beach, nearPlaces, attractions, brand: brandName(h.chain) };
}

const starKey = (h) => (Number(h.stars) >= 2 ? String(Math.min(5, Number(h.stars))) : 'lt2');
const ratingKey = (h) => {
  const r = Number(h.rating) || 0;
  const band = RATING_BANDS.find(([, , min, max]) => r >= min && r < max);
  return band ? band[0] : '';
};

/** Rooms of a hotel that match the room filters (meal, cancellation, room name). */
export function matchingRooms(h, f) {
  const q = f.room.trim().toLowerCase();
  const hostel = h.property_type === 'Hostel';
  return (h.rooms || []).filter((r) => (
    (!f.dorm || hostel || isDormRoom(r))
    && (!f.meals.length || f.meals.includes(r.meal))
    && (!f.cancel.length || (f.cancel.includes('free') && r.refundable) || (f.cancel.includes('late') && r.late_free) || (f.cancel.includes('nonref') && !r.refundable))
    && (!q || String(r.name).toLowerCase().includes(q))
  ));
}
export const roomFiltersOn = (f) => Boolean(f.meals.length || f.cancel.length || f.room.trim() || f.dorm);

/** The hotel with the price to show for the current room filters: { ...h, show_total, show_room } or null if it does not match. */
export function applyRoomFilters(h, f) {
  if (!roomFiltersOn(f)) return { ...h, show_total: h.min_total || null, show_room: null };
  const rooms = matchingRooms(h, f);
  if (!rooms.length) return null;
  const best = rooms.reduce((a, b) => (b.total < a.total ? b : a));
  return { ...h, show_total: best.total, show_room: best };
}

/** Hotel-level filters (everything except price and room filters). */
export function hotelMatches(h, f) {
  const name = f.name.trim().toLowerCase();
  const addr = f.address.trim().toLowerCase();
  if (name && !String(h.name).toLowerCase().includes(name)) return false;
  if (addr) {
    // Matches the address, the hotel name, or a beach / place within LOCATION_KM ("Calangute" -> near Calangute Beach).
    const words = addr.replace(/,?\s*goa\s*$/, '').replace(/\b(beach|market)\b/g, '').trim() || addr;
    const hay = [h.address, h.name, h.area, h.district, ...(h.nearPlaces || []), h.beach && h.beach.km <= LOCATION_KM ? h.beach.name : '']
      .join(' | ').toLowerCase();
    // Whole words from the start: "Baga" must not match "Rajbaga" (Canacona).
    const re = new RegExp(`(^|[^a-z0-9])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    if (!re.test(hay)) return false;
  }
  if (f.group !== 'all' && (h.stay_group || 'hotel') !== f.group) return false;
  if (f.areas.length && !f.areas.includes(h.area)) return false;
  if (f.stars.length && !f.stars.includes(starKey(h))) return false;
  if (f.ratings.length && !f.ratings.includes(ratingKey(h))) return false;
  if (f.ratingMin != null && !(Number(h.rating) >= f.ratingMin)) return false;
  if (f.ratingMax != null && !(Number(h.rating) <= f.ratingMax)) return false;
  if (f.amenities.length && !f.amenities.every((a) => (h.amenities || []).includes(a))) return false;
  if (f.types.length && !f.types.includes(h.property_type || 'Other')) return false;
  if (f.brands.length && !f.brands.includes(h.brand || '')) return false;
  if (f.reviews100 && !(Number(h.review_count) >= 100)) return false;
  const maxBeach = (BEACH_OPTIONS.find((o) => o[0] === f.beach) || BEACH_OPTIONS[0])[2];
  if (maxBeach !== Infinity && !(h.beach && h.beach.km <= maxBeach)) return false;
  if (f.locations.length && !f.locations.some((p) => h.nearPlaces.includes(p))) return false;
  if (f.attractions.length && !f.attractions.some((a) => h.attractions.includes(a))) return false;
  return true;
}

// ── UI pieces ──────────────────────────────────────────────────────────────

function Section({ title, children, action }) {
  return (
    <div className="la-f-section">
      <div className="d-flex justify-content-between align-items-center mb-2">
        <div className="la-f-title">{title}</div>
        {action}
      </div>
      {children}
    </div>
  );
}

function SearchBox({ value, onChange, placeholder, icon }) {
  return (
    <div className="position-relative">
      {icon && <span className="position-absolute top-50 translate-middle-y text-danger" style={{ left: 12 }}>{icon}</span>}
      <input type="text" className="form-control la-f-input" style={{ paddingLeft: icon ? 34 : 14 }}
        value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      <Search size={18} className="position-absolute top-50 translate-middle-y text-secondary" style={{ right: 12 }} />
    </div>
  );
}

function CheckList({ options, selected, onToggle, limit = 0, name }) {
  const [all, setAll] = useState(false);
  const list = limit && !all ? options.slice(0, limit) : options;
  return (
    <>
      {list.map((o) => (
        <label key={o.value} className="d-flex align-items-start gap-2 la-f-check">
          <input type="checkbox" className="form-check-input mt-1 flex-shrink-0" checked={selected.includes(o.value)}
            onChange={() => onToggle(o.value)} name={name} />
          <span className="flex-grow-1">{o.label}</span>
          {o.count != null && <span className="text-muted small">{o.count}</span>}
        </label>
      ))}
      {limit > 0 && options.length > limit && (
        <button type="button" className="btn btn-link p-0 la-f-more" onClick={() => setAll((x) => !x)}>
          {all ? 'View less' : `View More (${options.length - limit})`}
        </button>
      )}
    </>
  );
}

const inr = (n) => Math.round(n).toLocaleString('en-IN');

/** Guest rating, like the budget: how many stays at each score (bars), a two-handle slider and quick buttons. */
function RatingRange({ hotels, f, set }) {
  const lo = RATING_LO;
  const hi = RATING_HI;
  const bins = Math.round((hi - lo) / RATING_STEP);
  const bars = new Array(bins).fill(0);
  let rated = 0;
  hotels.forEach((h) => {
    const r = Number(h.rating);
    if (!(r > 0)) return;
    rated += 1;
    bars[Math.min(bins - 1, Math.max(0, Math.floor((r - lo) / RATING_STEP)))] += 1;
  });
  if (!rated) return <div className="small text-muted">No guest ratings for these stays yet.</div>;
  const min = f.ratingMin ?? lo;
  const max = f.ratingMax ?? hi;
  const pct = (v) => ((v - lo) / (hi - lo)) * 100;
  const peak = Math.max(1, ...bars);
  const setMin = (v) => { const x = Math.min(Math.max(lo, Number(v) || lo), max); set({ ratingMin: x <= lo ? null : x }); };
  const setMax = (v) => { const x = Math.max(Math.min(hi, Number(v) || hi), min); set({ ratingMax: x >= hi ? null : x }); };
  const shown = hotels.filter((h) => { const r = Number(h.rating); return r > 0 && r >= min && r <= max; }).length;
  return (
    <>
      <div className="d-flex flex-wrap gap-1 mb-2 la-rq">
        {RATING_QUICK.map(([v, word]) => {
          const on = f.ratingMin === v && f.ratingMax == null;
          return (
            <button key={v} type="button" className={`la-rq-btn${on ? ' on' : ''}`} aria-pressed={on}
              onClick={() => set(on ? { ratingMin: null, ratingMax: null } : { ratingMin: v, ratingMax: null })}>
              <b>{v}+</b> {word}
            </button>
          );
        })}
      </div>
      <div className="d-flex align-items-end gap-1 la-hist la-hist-rt">
        {bars.map((c, i) => {
          const from = lo + i * RATING_STEP;
          const inside = from + RATING_STEP > min && from < max;
          const tone = from >= 8 ? 'g' : from >= 6 ? 'b' : 'o';
          return <div key={i} className={`flex-grow-1 ${tone}${inside ? ' on' : ''}`} style={{ height: c ? `${18 + (c / peak) * 82}%` : 0 }} title={`${from}–${from + RATING_STEP}: ${c} stays`} />;
        })}
      </div>
      <div className="la-range">
        <div className="la-track" />
        <div className="la-track-fill" style={{ left: `${pct(min)}%`, width: `${pct(max) - pct(min)}%` }} />
        <input type="range" min={lo} max={hi} step={RATING_STEP} value={min} onChange={(e) => setMin(e.target.value)} aria-label="Lowest guest rating" />
        <input type="range" min={lo} max={hi} step={RATING_STEP} value={max} onChange={(e) => setMax(e.target.value)} aria-label="Highest guest rating" />
      </div>
      <div className="d-flex justify-content-between small text-muted mt-1"><span>{lo}</span><span>5</span><span>{hi}</span></div>
      <div className="la-rt-now">
        <span className="sc">{min.toFixed(1)}</span><span className="to">to</span><span className="sc">{max.toFixed(1)}</span>
        <small>{min > lo || max < hi ? `${shown} stays` : `${rated} rated stays`}</small>
      </div>
      {(min > lo || max < hi) && <div className="small text-muted mt-1">Stays with no guest rating yet are hidden.</div>}
    </>
  );
}

function PriceRange({ bounds, f, set, histogram }) {
  const [lo, hi] = bounds;
  if (!(hi > lo)) return <div className="small text-muted">No prices for these dates.</div>;
  const min = f.priceMin ?? lo;
  const max = f.priceMax ?? hi;
  const pct = (v) => ((v - lo) / (hi - lo)) * 100;
  const step = Math.max(100, Math.round((hi - lo) / 100 / 100) * 100);
  const setMin = (v) => { const n = Math.min(Math.max(lo, Number(v) || lo), max); set({ priceMin: n <= lo ? null : n }); };
  const setMax = (v) => { const n = Math.max(Math.min(hi, Number(v) || hi), min); set({ priceMax: n >= hi ? null : n }); };
  const peak = Math.max(1, ...histogram);
  return (
    <>
      <div className="d-flex align-items-end gap-1 la-hist">
        {histogram.map((c, i) => {
          const from = lo + ((hi - lo) * i) / histogram.length;
          const inside = from + (hi - lo) / histogram.length > min && from < max;
          return <div key={i} className={`flex-grow-1 ${inside ? 'on' : ''}`} style={{ height: c ? `${18 + (c / peak) * 82}%` : 0 }} />;
        })}
      </div>
      <div className="la-range">
        <div className="la-track" />
        <div className="la-track-fill" style={{ left: `${pct(min)}%`, width: `${pct(max) - pct(min)}%` }} />
        <input type="range" min={lo} max={hi} step={step} value={min} onChange={(e) => setMin(e.target.value)} aria-label="Minimum price" />
        <input type="range" min={lo} max={hi} step={step} value={max} onChange={(e) => setMax(e.target.value)} aria-label="Maximum price" />
      </div>
      <div className="d-flex justify-content-between small text-muted mt-1"><span>Min</span><span>Max</span></div>
      <div className="d-flex gap-2">
        <input className="form-control form-control-sm la-f-input" inputMode="numeric" value={inr(min)}
          onChange={(e) => set({ priceMin: e.target.value.replace(/\D/g, '') === '' ? null : Number(e.target.value.replace(/\D/g, '')) })}
          onBlur={(e) => setMin(e.target.value.replace(/\D/g, ''))} aria-label="Minimum price per night" />
        <input className="form-control form-control-sm la-f-input" inputMode="numeric" value={inr(max)}
          onChange={(e) => set({ priceMax: e.target.value.replace(/\D/g, '') === '' ? null : Number(e.target.value.replace(/\D/g, '')) })}
          onBlur={(e) => setMax(e.target.value.replace(/\D/g, ''))} aria-label="Maximum price per night" />
      </div>
      <div className="small text-muted mt-1">Per night, in ₹</div>
    </>
  );
}

/** The sidebar. hotels = enriched hotels (all of them, for the counts). */
// Price per night ranges (₹), shown with how many stays fall in each.
const PRICE_BANDS = [[0, 2000], [2000, 4000], [4000, 7000], [7000, 12000], [12000, null]];
const rupee = (n) => showInr(n, { approx: false });

export default function LiteApiHotelFilters({ hotels, f, setF, priceBounds, histogram, nights = 1, onExploreMap, onClear, compareBox = null }) {
  const set = (patch) => setF((old) => ({ ...old, ...patch }));
  const toggle = (key, value) => setF((old) => ({
    ...old, [key]: old[key].includes(value) ? old[key].filter((x) => x !== value) : [...old[key], value],
  }));
  const [amenityQ, setAmenityQ] = useState('');

  const count = (fn) => hotels.filter(fn).length;
  const mealsPresent = MEAL_ORDER.filter((m) => hotels.some((h) => (h.rooms || []).some((r) => r.meal === m)));
  const amenityKeys = Object.keys(AMENITY_LABELS).filter((a) => hotels.some((h) => (h.amenities || []).includes(a)));
  const amenityOpts = amenityKeys
    .map((a) => ({ value: a, label: AMENITY_LABELS[a], count: count((h) => (h.amenities || []).includes(a)) }))
    .filter((o) => !amenityQ.trim() || o.label.toLowerCase().includes(amenityQ.trim().toLowerCase()));
  const typeOpts = PROPERTY_ORDER
    .map((t) => ({ value: t, label: t, count: count((h) => (h.property_type || 'Other') === t) }))
    .filter((o) => o.count > 0);
  const placeCounts = {};
  hotels.forEach((h) => h.nearPlaces.forEach((p) => { placeCounts[p] = (placeCounts[p] || 0) + 1; }));
  const locationOpts = Object.entries(placeCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([p, c]) => ({ value: p, label: `Near ${p}`, count: c }));
  const attractionOpts = Object.entries(GOA_ATTRACTIONS)
    .map(([k, a]) => ({ value: k, label: a.label, count: count((h) => h.attractions.includes(k)) }))
    .filter((o) => o.count > 0);
  const areaCounts = {};
  hotels.forEach((h) => { if (h.area) areaCounts[h.area] = (areaCounts[h.area] || 0) + 1; });
  const areaOpts = Object.entries(areaCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([a, c]) => ({ value: a, label: a, count: c }));
  const dormCount = count((h) => h.property_type === 'Hostel' || (h.rooms || []).some(isDormRoom));
  const brandCounts = {};
  hotels.forEach((h) => { if (h.brand) brandCounts[h.brand] = (brandCounts[h.brand] || 0) + 1; });
  const brandOpts = Object.entries(brandCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([b, c]) => ({ value: b, label: b, count: c }));
  const hasAmenity = (a) => (h) => (h.amenities || []).includes(a);
  const n = activeFilterCount(f);

  return (
    <div className="la-filters">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div className="fw-bold fs-5 d-flex align-items-center gap-2"><Filter size={18} /> Filter your results</div>
        {n > 0 && <button type="button" className="btn btn-link p-0 la-f-more" onClick={() => (onClear ? onClear() : setF(EMPTY_FILTERS))}>Clear all ({n})</button>}
      </div>

      {onExploreMap && (
        <button type="button" className="wgh-mapcard" onClick={onExploreMap}>
          <span><MapIcon size={15} /> Explore on map</span>
        </button>
      )}

      {compareBox}

      <Section title="Search for hotel">
        <SearchBox value={f.name} onChange={(v) => set({ name: v })} placeholder="eg. Taj, ITC, Marriott" />
      </Section>

      <Section title="Your budget (per night)">
        <PriceRange bounds={priceBounds} f={f} set={set} histogram={histogram} />
      </Section>

      <Section title="Guest rating">
        <RatingRange hotels={hotels} f={f} set={set} />
        <label className="d-flex align-items-center gap-2 la-f-check mt-2">
          <input type="checkbox" className="form-check-input mt-0" checked={f.reviews100} onChange={() => set({ reviews100: !f.reviews100 })} />
          <span className="flex-grow-1">100+ guest reviews</span>
          <span className="ms-auto small text-muted">{count((h) => Number(h.review_count) >= 100)}</span>
        </label>
      </Section>

      {(() => {
        // Popular filters: one click for the most used choices (only those with stays).
        const n = Math.max(1, nights || 1);
        const opts = [
          { key: 'free', label: 'Free cancellation', on: f.cancel.includes('free'), click: () => toggle('cancel', 'free'), count: count((h) => (h.rooms || []).some((r) => r.refundable)) },
          { key: 'bf', label: 'Breakfast included', on: f.meals.includes('breakfast'), click: () => toggle('meals', 'breakfast'), count: count((h) => (h.rooms || []).some((r) => r.meal === 'breakfast')) },
          { key: 'exc', label: 'Guest rating 9+ (Exceptional)', on: f.ratingMin === 9 && f.ratingMax == null, click: () => set(f.ratingMin === 9 && f.ratingMax == null ? { ratingMin: null, ratingMax: null } : { ratingMin: 9, ratingMax: null }), count: count((h) => Number(h.rating) >= 9) },
          { key: 'beach', label: 'Within 1 km of a beach', on: f.beach === '1', click: () => set({ beach: f.beach === '1' ? 'any' : '1' }), count: count((h) => h.beach && h.beach.km <= 1) },
          { key: 'lake', label: 'Lake view', on: f.amenities.includes('lake_view'), click: () => toggle('amenities', 'lake_view'), count: count(hasAmenity('lake_view')) },
          { key: 'pool', label: 'Swimming pool', on: f.amenities.includes('pool'), click: () => toggle('amenities', 'pool'), count: count((h) => (h.amenities || []).includes('pool')) },
          { key: 'ci', label: 'Contactless / Express check-in', on: f.amenities.includes('easy_checkin'), click: () => toggle('amenities', 'easy_checkin'), count: count((h) => (h.amenities || []).includes('easy_checkin')) },
          { key: 'late', label: 'Free cancellation till 1 day before check-in', on: f.cancel.includes('late'), click: () => toggle('cancel', 'late'), count: count((h) => (h.rooms || []).some((r) => r.late_free)) },
          { key: 'rev', label: '100+ guest reviews', on: f.reviews100, click: () => set({ reviews100: !f.reviews100 }), count: count((h) => Number(h.review_count) >= 100) },
          { key: 'fpark', label: 'Free parking', on: f.amenities.includes('free_parking'), click: () => toggle('amenities', 'free_parking'), count: count(hasAmenity('free_parking')) },
          { key: 'family', label: 'Family rooms', on: f.amenities.includes('family'), click: () => toggle('amenities', 'family'), count: count(hasAmenity('family')) },
          { key: 'pets', label: 'Pets allowed', on: f.amenities.includes('pets'), click: () => toggle('amenities', 'pets'), count: count(hasAmenity('pets')) },
          { key: 'shuttle', label: 'Airport shuttle', on: f.amenities.includes('airport_shuttle'), click: () => toggle('amenities', 'airport_shuttle'), count: count(hasAmenity('airport_shuttle')) },
        ].filter((o) => o.count > 0);
        const bands = PRICE_BANDS.map(([lo, hi]) => ({
          lo, hi,
          label: hi == null ? `${rupee(lo)}+` : `${rupee(lo)} – ${rupee(hi)}`,
          on: f.priceMin === (lo || null) && f.priceMax === hi && !(lo === 0 && hi == null),
          count: count((h) => { if (!h.min_total) return false; const p = h.min_total / n; return p >= lo && (hi == null || p < hi); }),
        })).filter((b) => b.count > 0);
        return (
          <>
            {opts.length > 0 && (
              <Section title="Popular filters">
                {opts.map((o) => (
                  <label key={o.key} className="d-flex align-items-start gap-2 la-f-check">
                    <input type="checkbox" className="form-check-input mt-1 flex-shrink-0" checked={o.on} onChange={o.click} />
                    <span className="flex-grow-1">{o.label}</span>
                    <span className="text-muted small">({o.count})</span>
                  </label>
                ))}
              </Section>
            )}
            {bands.length > 0 && (
              <Section title="Price per night">
                {bands.map((b) => (
                  <label key={b.label} className="d-flex align-items-start gap-2 la-f-check">
                    <input type="checkbox" className="form-check-input mt-1 flex-shrink-0" checked={b.on}
                      onChange={() => set(b.on ? { priceMin: null, priceMax: null } : { priceMin: b.lo || null, priceMax: b.hi })} />
                    <span className="flex-grow-1">{b.label}</span>
                    <span className="text-muted small">({b.count})</span>
                  </label>
                ))}
              </Section>
            )}
          </>
        );
      })()}

      <Section title="Search for locality">
        <SearchBox value={f.address} onChange={(v) => set({ address: v })} placeholder="eg. Candolim, Calangute" icon={<MapPin size={16} />} />
      </Section>

      {areaOpts.length > 0 && (
        <Section title="Area">
          <CheckList options={areaOpts} selected={f.areas} onToggle={(v) => toggle('areas', v)} limit={8} />
        </Section>
      )}

      <Section title="Room Type">
        <label className="d-flex align-items-start gap-2 la-f-check">
          <input type="checkbox" className="form-check-input mt-1 flex-shrink-0" checked={f.dorm} onChange={() => set({ dorm: !f.dorm })} />
          <span className="flex-grow-1">Dormitory / shared beds<div className="small text-muted">Hostels and beds in shared rooms</div></span>
          <span className="text-muted small">{dormCount}</span>
        </label>
      </Section>

      <Section title={<>Search by Room Name <span className="badge rounded-pill bg-success ms-1 fw-normal">Try this</span></>}>
        <SearchBox value={f.room} onChange={(v) => set({ room: v })} placeholder="eg. Junior suite, Sea view" />
      </Section>

      {mealsPresent.length > 0 && (
        <Section title="Meal Preferences">
          <CheckList options={mealsPresent.map((m) => ({ value: m, label: MEAL_LABELS[m], count: count((h) => (h.rooms || []).some((r) => r.meal === m)) }))}
            selected={f.meals} onToggle={(v) => toggle('meals', v)} />
        </Section>
      )}

      <Section title="Cancellation Policies">
        <CheckList options={[
          { value: 'free', label: 'Free Cancellation', count: count((h) => (h.rooms || []).some((r) => r.refundable)) },
          { value: 'late', label: 'Free cancellation till 1 day before check-in', count: count((h) => (h.rooms || []).some((r) => r.late_free)) },
          { value: 'nonref', label: 'Non-Refundable', count: count((h) => (h.rooms || []).some((r) => !r.refundable)) },
        ]} selected={f.cancel} onToggle={(v) => toggle('cancel', v)} />
      </Section>

      {amenityKeys.length > 0 && (
        <Section title="Hotel Amenities">
          <div className="mb-2"><SearchBox value={amenityQ} onChange={setAmenityQ} placeholder="e.g. 24-Hour Front Desk" /></div>
          <CheckList options={amenityOpts} selected={f.amenities} onToggle={(v) => toggle('amenities', v)} limit={amenityQ ? 0 : 5} />
        </Section>
      )}

      {typeOpts.length > 0 && (
        <Section title="Property Types">
          <CheckList options={typeOpts} selected={f.types} onToggle={(v) => toggle('types', v)} limit={6} />
        </Section>
      )}

      {brandOpts.length > 0 && (
        <Section title="Hotel Chains">
          <CheckList options={brandOpts} selected={f.brands} onToggle={(v) => toggle('brands', v)} limit={6} />
        </Section>
      )}

      <Section title="Distance to the Beach">
        {BEACH_OPTIONS.map(([v, label, km]) => (
          <label key={v} className="d-flex align-items-center gap-2 la-f-check">
            <input type="radio" className="form-check-input mt-0" name="la-beach" checked={f.beach === v} onChange={() => set({ beach: v })} />
            <span className="flex-grow-1">{label}</span>
            {km !== Infinity && <span className="small text-muted">{count((h) => h.beach && h.beach.km <= km)}</span>}
          </label>
        ))}
      </Section>

      {locationOpts.length > 0 && (
        <Section title="Locations">
          <CheckList options={locationOpts} selected={f.locations} onToggle={(v) => toggle('locations', v)} limit={5} />
        </Section>
      )}

      {attractionOpts.length > 0 && (
        <Section title={`Attractions Nearby (${ATTRACTION_KM} km)`}>
          <CheckList options={attractionOpts} selected={f.attractions} onToggle={(v) => toggle('attractions', v)} />
        </Section>
      )}

      <div className="text-muted mt-2" style={{ fontSize: 11 }}>Distances are approximate, in a straight line.</div>
    </div>
  );
}
