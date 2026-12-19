import React, { useState } from 'react';
import { Minus, Plus, PawPrint } from 'lucide-react';
import { HOTEL_MAX_ADULTS, HOTEL_MAX_ROOMS, HOTEL_MAX_CHILDREN } from './hotelQuery';
import './hotelGuests.css';

// Rooms & Guests popup for the Nuitee hotel search: rooms, adults, children (with each child's
// age, which Nuitee needs for the price) and "travelling with pets". Changes are kept here until
// APPLY, so closing the popup leaves the search as it was.
const AGES = Array.from({ length: 18 }, (_, i) => i);

function Counter({ label, sub, value, min, max, onChange }) {
  return (
    <div className="wghg-row">
      <div>
        <div className="wghg-lbl">{label}</div>
        {sub && <div className="wghg-sub">{sub}</div>}
      </div>
      <div className="wghg-count">
        <button type="button" className="hero-guests-btn" aria-label={`Fewer ${label.toLowerCase()}`}
          disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}><Minus size={14} /></button>
        <span className="wghg-num" aria-live="polite">{value}</span>
        <button type="button" className="hero-guests-btn" aria-label={`More ${label.toLowerCase()}`}
          disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}><Plus size={14} /></button>
      </div>
    </div>
  );
}

export default function HotelGuestsPicker({ value, onApply, className = '', showPets = true }) {
  const [rooms, setRooms] = useState(value.rooms || 1);
  const [adults, setAdults] = useState(value.adults || 2);
  // '' = age not picked yet (must be picked before APPLY)
  const [kids, setKids] = useState(() => (value.children || []).map((a) => String(a)));
  const [pets, setPets] = useState(Boolean(value.pets));
  const [err, setErr] = useState('');

  const maxAdults = rooms * HOTEL_MAX_ADULTS;
  const maxKids = rooms * HOTEL_MAX_CHILDREN;

  const changeRooms = (n) => {
    setRooms(n);
    setAdults((a) => Math.min(n * HOTEL_MAX_ADULTS, Math.max(n, a)));
    setKids((k) => k.slice(0, n * HOTEL_MAX_CHILDREN));
  };
  const changeKids = (n) => {
    setErr('');
    setKids((k) => (n > k.length ? [...k, ...Array(n - k.length).fill('')] : k.slice(0, n)));
  };
  const setAge = (i, v) => { setErr(''); setKids((k) => k.map((x, j) => (j === i ? v : x))); };

  const apply = () => {
    if (kids.some((a) => a === '')) { setErr("Please select each child's age."); return; }
    onApply({ rooms, adults, children: kids.map((a) => parseInt(a, 10)), pets });
  };

  return (
    <div className={`wghg ${className}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Rooms and guests">
      <Counter label="Rooms" sub={`Up to ${HOTEL_MAX_ROOMS}`} value={rooms} min={1} max={HOTEL_MAX_ROOMS} onChange={changeRooms} />
      <Counter label="Adults" sub="Age 18+" value={adults} min={rooms} max={maxAdults} onChange={setAdults} />
      <Counter label="Children" sub="Age 0-17 years" value={kids.length} min={0} max={maxKids} onChange={changeKids} />

      {kids.length > 0 && (
        <div className="wghg-ages">
          <div className="wghg-sub">Age of each child on the check-in day (needed for the right price)</div>
          <div className="wghg-ages-grid">
            {kids.map((a, i) => (
              <label key={i} className="wghg-age">
                <span>Child {i + 1}</span>
                <select value={a} onChange={(e) => setAge(i, e.target.value)} className={a === '' && err ? 'bad' : ''}>
                  <option value="">Age</option>
                  {AGES.map((n) => <option key={n} value={n}>{n === 0 ? 'Under 1' : `${n} yr${n === 1 ? '' : 's'}`}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {rooms > 1 && <div className="wghg-sub wghg-note">Guests are shared across the {rooms} rooms. Prices shown are for all rooms.</div>}

      {showPets && (
        <label className="wghg-pets">
          <input type="checkbox" checked={pets} onChange={(e) => setPets(e.target.checked)} />
          <span><PawPrint size={14} /> Are you travelling with pets?</span>
        </label>
      )}
      {showPets && pets && <div className="wghg-sub wghg-note">We will show only stays that say they allow pets.</div>}

      {err && <div className="wghg-err" role="alert">{err}</div>}
      <button type="button" className="hero-guests-done wghg-apply" onClick={apply}>APPLY</button>
    </div>
  );
}
