import React, { useState } from 'react';
import { Filter, MapPin, Search, Star } from 'lucide-react';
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
  non_smoking: 'Non-Smoking Rooms',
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
const STAR_BOXES = [['5', '5'], ['4', '4'], ['3', '3'], ['2', '2'], ['lt2', '<2']];
const RATING_BANDS = [['excellent', 'Excellent', 9, 99, 'success'], ['very_good', 'Very Good', 8, 9, 'success'], ['good', 'Good', 7, 8, 'primary']];
const BEACH_OPTIONS = [['any', 'Any distance', Infinity], ['0.5', 'Within 500 m', 0.5], ['1', 'Within 1 km', 1], ['3', 'Within 3 km', 3], ['5', 'Within 5 km', 5]];
export const LOCATION_KM = 2;   // "Near X" = within 2 km
export const ATTRACTION_KM = 3; // "Attractions nearby" = within 3 km

export const EMPTY_FILTERS = {
  name: '', address: '', room: '', stars: [], meals: [], cancel: [], ratings: [], amenities: [], types: [],
  beach: 'any', locations: [], attractions: [], priceMin: null, priceMax: null,
  group: 'all', areas: [], dorm: false,
};

export function activeFilterCount(f) {
  let n = 0;
  ['name', 'address', 'room'].forEach((k) => { if (f[k].trim()) n += 1; });
  ['stars', 'meals', 'cancel', 'ratings', 'amenities', 'types', 'locations', 'attractions', 'areas'].forEach((k) => { n += f[k].length; });
  if (f.group !== 'all') n += 1;
  if (f.dorm) n += 1;
  if (f.beach !== 'any') n += 1;
  if (f.priceMin != null || f.priceMax != null) n += 1;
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

/** Adds map-based info to a hotel: nearest beach, places within LOCATION_KM, attraction types within ATTRACTION_KM. */
export function enrichHotel(h) {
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
  return { ...h, beach, nearPlaces, attractions };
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
    && (!f.cancel.length || (f.cancel.includes('free') && r.refundable) || (f.cancel.includes('nonref') && !r.refundable))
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
    if (!hay.includes(words)) return false;
  }
  if (f.group !== 'all' && (h.stay_group || 'hotel') !== f.group) return false;
  if (f.areas.length && !f.areas.includes(h.area)) return false;
  if (f.stars.length && !f.stars.includes(starKey(h))) return false;
  if (f.ratings.length && !f.ratings.includes(ratingKey(h))) return false;
  if (f.amenities.length && !f.amenities.every((a) => (h.amenities || []).includes(a))) return false;
  if (f.types.length && !f.types.includes(h.property_type || 'Other')) return false;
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
export default function LiteApiHotelFilters({ hotels, f, setF, priceBounds, histogram }) {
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
  const n = activeFilterCount(f);

  return (
    <div className="la-filters">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div className="fw-bold fs-5 d-flex align-items-center gap-2"><Filter size={18} /> Filter your results</div>
        {n > 0 && <button type="button" className="btn btn-link p-0 la-f-more" onClick={() => setF(EMPTY_FILTERS)}>Clear all ({n})</button>}
      </div>

      <Section title="Search by Property Name">
        <SearchBox value={f.name} onChange={(v) => set({ name: v })} placeholder="eg. Taj, ITC, Marriott" />
      </Section>

      <Section title="Star Rating">
        <div className="d-flex gap-2">
          {STAR_BOXES.map(([v, label]) => (
            <button key={v} type="button" onClick={() => toggle('stars', v)} title={`${count((h) => starKey(h) === v)} hotels`}
              className={`la-star-box flex-fill ${f.stars.includes(v) ? 'on' : ''}`}>
              {label} <Star size={15} fill="#f4b400" color="#f4b400" />
            </button>
          ))}
        </div>
      </Section>

      <Section title="Search by Address">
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

      <Section title="Search By Price Range">
        <PriceRange bounds={priceBounds} f={f} set={set} histogram={histogram} />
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
          { value: 'nonref', label: 'Non-Refundable', count: count((h) => (h.rooms || []).some((r) => !r.refundable)) },
        ]} selected={f.cancel} onToggle={(v) => toggle('cancel', v)} />
      </Section>

      <Section title="Guest Rating">
        {RATING_BANDS.map(([v, label, min, , tone]) => (
          <label key={v} className="d-flex align-items-center gap-2 la-f-check">
            <input type="checkbox" className="form-check-input mt-0" checked={f.ratings.includes(v)} onChange={() => toggle('ratings', v)} />
            <span className={`la-rating-tag border-${tone} text-${tone}-emphasis`}>{label}</span>
            <span className="small text-muted">{min}+</span>
            <span className="ms-auto small text-muted">{count((h) => ratingKey(h) === v)}</span>
          </label>
        ))}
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
