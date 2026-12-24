// Tours ticked "Compare" on the activities results (at most TOUR_COMPARE_MAX). Kept for this browser tab only.
import { useSyncExternalStore } from 'react';

export const TOUR_COMPARE_MAX = 4;
const KEY = 'wg_tour_compare_v1';
const subs = new Set();
let cache = null;

function read() {
  if (cache) return cache;
  try {
    const v = JSON.parse(window.sessionStorage.getItem(KEY) || '[]');
    cache = Array.isArray(v) ? v.filter((x) => x && x.id).slice(0, TOUR_COMPARE_MAX) : [];
  } catch (e) { cache = []; }
  return cache;
}
function write(list) {
  cache = list.slice(0, TOUR_COMPARE_MAX);
  try { window.sessionStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) { /* storage blocked */ }
  subs.forEach((f) => f());
}
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

export const useTourCompare = () => useSyncExternalStore(subscribe, read, () => []);

const slim = (t) => ({
  id: String(t.id),
  name: String(t.title || 'Tour'),
  photo: (t.photos && t.photos[0]) || '',
  price: Number(t.price) || 0,
  old_price: Number(t.old_price) || 0,
  price_note: t.price_note || '',
  rating: Number(t.rating) || 0,
  reviews: Number(t.reviews) || 0,
  duration: t.duration || '',
  area: t.area || '',
  categories: (t.categories || []).slice(0, 2).map((c) => c.name),
  free_cancel: Boolean(t.free_cancel),
  private: Boolean(t.private),
  pickup: Boolean(t.pickup),
  instant: Boolean(t.instant),
  open_dates: Array.isArray(t.open_dates) ? t.open_dates : null,
});

/** Tick / untick a tour. Returns false when the list is already full. */
export function toggleTourCompare(t) {
  const list = read();
  const id = String(t.id);
  if (list.some((x) => x.id === id)) { write(list.filter((x) => x.id !== id)); return true; }
  if (list.length >= TOUR_COMPARE_MAX) return false;
  write([...list, slim(t)]);
  return true;
}

export const removeTourCompare = (id) => write(read().filter((x) => x.id !== String(id)));
export const clearTourCompare = () => write([]);
