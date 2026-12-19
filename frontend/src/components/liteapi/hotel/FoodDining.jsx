import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Coffee, ConciergeBell, GlassWater, Images, Utensils, Wine, X } from 'lucide-react';
import { useScrollLock } from '../../../utils/scrollLock';
import Thumb from './Thumb';

// Food and Dining details for one hotel, built only from what Nuitee gives:
// policyAttributes.foodAndDrink (backend: hotel.food_drink), the food facilities, dining photos and the
// meal plans of the live room prices. Nuitee has no cuisines, meal timings or veg/non-veg data, so none are shown.

const has = (list, re) => list.some((t) => re.test(t));
// Bar and drinks facilities ("Bar", "Pool bar", "Wine/champagne", "Happy hour"…). "Snack bar" is food, not a bar.
const BAR_RE = /\bbar\b|\bpubs?\b|wine|champagne|happy hour|cocktail|beer|liquor|drinks/i;
export const isBarItem = (t) => BAR_RE.test(t) && !/snack bar/i.test(t);
/** Bar and drinks items from all the hotel's facilities (some sit under activities, e.g. pub crawls). */
export const barItems = (hotel) => [...new Set(((hotel && hotel.facilities) || []).filter(isBarItem))];
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

/** What the hotel offers, merged from foodAndDrink flags and facility names. Only "yes" answers are used. */
export function foodFacts(hotel, foodItems = []) {
  const fd = (hotel && hotel.food_drink) || {};
  const fac = (hotel && hotel.facilities) || [];
  const all = [...fac, ...foodItems];
  const restaurant = !!fd.restaurant || has(all, /restaurant/i);
  const bar = !!fd.bar || all.some(isBarItem);
  const roomService = !!fd.room_service || has(all, /room service/i);
  const breakfast = !!fd.breakfast_available || !!fd.breakfast_included || !!fd.breakfast_type || has(all, /breakfast/i);
  return {
    restaurant, bar, roomService, breakfast,
    breakfastIncluded: !!fd.breakfast_included,
    breakfastType: fd.breakfast_type || '',
    breakfastPrice: fd.breakfast_price || null,
    names: fd.restaurant_names || [],
    any: restaurant || bar || roomService || breakfast || (fd.restaurant_names || []).length > 0,
  };
}

/** Meals covered by the room prices on sale now ("Room with Breakfast" etc.). */
export function mealPlans(rates, boardTitle) {
  const out = [];
  (rates || []).forEach((r) => {
    const t = boardTitle(r.board);
    if (t && !out.includes(t)) out.push(t);
  });
  const order = ['Room Only', 'Room with Breakfast', 'Room with Breakfast + Lunch/Dinner', 'Room with All Meals', 'All Inclusive'];
  return out.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
}

export default function FoodDining({ title, hotel, foodItems = [], photos = [], plans = [], startAt = '', onPhoto, onRooms, onClose }) {
  useScrollLock(true, 'hotel-food');
  const body = useRef(null);
  useEffect(() => {
    const el = startAt && body.current && body.current.querySelector(`[data-s="${startAt}"]`);
    if (el) body.current.scrollTo({ top: el.offsetTop - 8, behavior: 'auto' });
  }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const f = foodFacts(hotel, foodItems);
  const chips = [
    f.restaurant && { k: 'r', Icon: Utensils, t: 'Restaurant' },
    f.bar && { k: 'b', Icon: Wine, t: 'Bar' },
    f.roomService && { k: 's', Icon: ConciergeBell, t: 'Room service' },
    f.breakfast && { k: 'f', Icon: Coffee, t: 'Breakfast available' },
  ].filter(Boolean);
  const bf = [
    f.breakfastType && `${cap(f.breakfastType)} breakfast`,
    f.breakfastIncluded && 'The hotel says breakfast is included. Check the meal plan of the room you pick.',
    f.breakfastPrice && `Breakfast price: ${f.breakfastPrice.currency} ${f.breakfastPrice.amount}${f.breakfastPrice.period ? ` ${f.breakfastPrice.period.replace(/_/g, ' ')}` : ''}`,
  ].filter(Boolean);
  const withMeals = plans.filter((p) => p !== 'Room Only');
  const bars = barItems(hotel);
  const eats = foodItems.filter((t) => !isBarItem(t));

  return createPortal(
    <div className="wghd-pop wgam wgfd" role="dialog" aria-modal="true" aria-label={`Food and Dining at ${title}`} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box">
        <div className="h">
          <div className="wgrd-t"><b>Food and Dining</b><small>{title}</small></div>
          <button type="button" className="wgg-iconbtn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="b wgam-body" ref={body}>
          {photos.length > 0 && (
            <section className="wgam-sec">
              <h4><Images size={16} /> Restaurant, Bar &amp; Dining Photos <small>({photos.length})</small></h4>
              <div className="wgfd-ph">
                {photos.map((u, i) => (
                  <button key={u} type="button" onClick={() => onPhoto(i)} aria-label={`Dining photo ${i + 1}`}>
                    <Thumb src={u} w={420} alt="" loading="lazy" onFail={(e) => { e.currentTarget.parentElement.style.display = 'none'; }} />
                  </button>
                ))}
              </div>
            </section>
          )}

          {(chips.length > 0 || f.names.length > 0) && (
            <section className="wgam-sec" data-s="facts">
              <h4><Utensils size={16} /> At this property</h4>
              {chips.length > 0 && (
                <div className="wgfd-chips">{chips.map(({ k, Icon, t }) => <span key={k}><Icon size={15} /> {t}</span>)}</div>
              )}
              {f.names.length > 0 && (
                <p className="wgfd-names"><b>Restaurant{f.names.length > 1 ? 's' : ''}:</b> {f.names.join(', ')}</p>
              )}
            </section>
          )}

          {(f.bar || bars.length > 0) && (
            <section className="wgam-sec" data-s="bar">
              <h4><Wine size={16} /> Bar &amp; Drinks {bars.length > 0 && <small>({bars.length})</small>}</h4>
              {bars.length > 0
                ? <ul>{bars.map((t) => <li key={t}><GlassWater size={13} /> {t}</li>)}</ul>
                : <p className="wgfd-names">The hotel has a bar on site.</p>}
            </section>
          )}

          {(bf.length > 0 || plans.length > 0) && (
            <section className="wgam-sec">
              <h4><Coffee size={16} /> Breakfast &amp; Meal Plans</h4>
              {bf.length > 0 && <ul>{bf.map((t) => <li key={t}><Check size={13} /> {t}</li>)}</ul>}
              {plans.length > 0 && (
                <>
                  <div className="wgfd-sub">Meal plans on sale for your dates</div>
                  <div className="wgfd-plans">{plans.map((p) => <span key={p} className={p === 'Room Only' ? '' : 'meal'}>{p}</span>)}</div>
                  {withMeals.length > 0 && onRooms && (
                    <button type="button" className="wghd-link" onClick={onRooms}>See rooms with meals <ChevronRight size={14} /></button>
                  )}
                </>
              )}
            </section>
          )}

          {eats.length > 0 && (
            <section className="wgam-sec" data-s="food">
              <h4><Utensils size={16} /> Food Facilities <small>({eats.length})</small></h4>
              <ul>{eats.map((t) => <li key={t}><Check size={13} /> {t}</li>)}</ul>
            </section>
          )}

          <p className="wgfd-note">Details as shared by the hotel. Cuisines, meal timings and veg/non-veg details are not shared by the hotel; please ask the hotel directly.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
