// Stays ticked "Compare" on the hotel results (at most COMPARE_MAX). Kept for this browser tab only;
// only facts for the table header are kept, never a price (the comparison fetches today's prices).
import { useSyncExternalStore } from 'react';

export const COMPARE_MAX = 4;
const KEY = 'wg_hotel_compare_v1';
const subs = new Set();
let cache = null;

function read() {
  if (cache) return cache;
  try {
    const v = JSON.parse(window.sessionStorage.getItem(KEY) || '[]');
    cache = Array.isArray(v) ? v.filter((x) => x && x.id).slice(0, COMPARE_MAX) : [];
  } catch (e) { cache = []; }
  return cache;
}
function write(list) {
  cache = list.slice(0, COMPARE_MAX);
  try { window.sessionStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) { /* storage blocked */ }
  subs.forEach((f) => f());
}
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

export const useCompareList = () => useSyncExternalStore(subscribe, read, () => []);

const slim = (h) => ({
  id: String(h.id),
  name: String(h.name || 'Stay'),
  photo: h.photo || (h.images && h.images[0] && (h.images[0].url || h.images[0])) || '',
  stars: Number(h.stars) || 0,
});

/** Tick / untick a stay. Returns false when the list is already full. */
export function toggleCompare(h) {
  const list = read();
  const id = String(h.id);
  if (list.some((x) => x.id === id)) { write(list.filter((x) => x.id !== id)); return true; }
  if (list.length >= COMPARE_MAX) return false;
  write([...list, slim(h)]);
  return true;
}

export const removeCompare = (id) => write(read().filter((x) => x.id !== String(id)));
export const clearCompare = () => write([]);
