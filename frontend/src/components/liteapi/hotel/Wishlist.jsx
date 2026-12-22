import React, { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Columns3, Heart, ImageOff, MapPin, Star, Trash2, X } from 'lucide-react';
import { useScrollLock } from '../../../utils/scrollLock';
import Thumb from './Thumb';

// The comparison table loads only when someone opens it.
const WishCompare = lazy(() => import('./WishCompare'));
const COMPARE_MAX = 4;

// The hotel wishlist is kept in this browser (no login needed). Only facts about the stay are saved,
// never a price: prices change every day, so the list always asks for today's price.
const KEY = 'wg_hotel_wishlist_v1';
const EVT = 'wowgoa:wishlist';
const MAX = 100;

let cache = null;
function read() {
  if (cache) return cache;
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || '[]');
    cache = Array.isArray(v) ? v.filter((x) => x && x.id) : [];
  } catch (e) { cache = []; }
  return cache;
}
function write(list) {
  cache = list.slice(0, MAX);
  try { window.localStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) { /* storage full or blocked */ }
  window.dispatchEvent(new Event(EVT));
}
function subscribe(cb) {
  const onStorage = (e) => { if (e.key === KEY) { cache = null; cb(); } };
  window.addEventListener(EVT, cb);
  window.addEventListener('storage', onStorage); // other tabs
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener('storage', onStorage); };
}

export function useWishlist() {
  return useSyncExternalStore(subscribe, read, () => []);
}

/** Facts worth keeping about a stay (from a results card or the hotel page). */
function slim(h) {
  return {
    id: String(h.id),
    name: String(h.name || 'Stay'),
    photo: h.photo || (h.images && h.images[0] && (h.images[0].url || h.images[0])) || '',
    stars: Number(h.stars) || 0,
    rating: Number(h.rating) || 0,
    reviews: Number(h.review_count || h.reviews) || 0,
    address: String(h.area || h.address || h.city || ''),
    saved_at: Date.now(),
  };
}

function toast(text) {
  window.dispatchEvent(new CustomEvent('wowgoa:wishlist-toast', { detail: { text, at: Date.now() } }));
}

export function toggleWishlist(h) {
  const list = read();
  const id = String(h.id);
  if (list.some((x) => x.id === id)) {
    write(list.filter((x) => x.id !== id));
    toast(`${h.name || 'Stay'} removed from your Wishlist`);
    return false;
  }
  write([slim(h), ...list]);
  toast(`${h.name || 'Stay'} added to your Wishlist`);
  return true;
}

export function openWishlist() { window.dispatchEvent(new Event('wowgoa:wishlist-open')); }

/** Heart button. variant 'icon' (round, on photos) or 'text' ("Add to Wishlist"). */
export function WishHeart({ hotel, variant = 'icon', className = '' }) {
  const list = useWishlist();
  const on = Boolean(hotel && hotel.id && list.some((x) => x.id === String(hotel.id)));
  if (!hotel || !hotel.id) return null;
  const label = on ? `Remove ${hotel.name || 'stay'} from Wishlist` : `Add ${hotel.name || 'stay'} to Wishlist`;
  const click = (e) => { e.preventDefault(); e.stopPropagation(); toggleWishlist(hotel); };
  if (variant === 'text') {
    return (
      <button type="button" className={`wgw-textbtn${on ? ' on' : ''} ${className}`} onClick={click} aria-pressed={on} aria-label={label}>
        <Heart size={16} fill={on ? 'currentColor' : 'none'} /> {on ? 'Saved to Wishlist' : 'Add to Wishlist'}
      </button>
    );
  }
  return (
    <button type="button" className={`wgw-heart${on ? ' on' : ''} ${className}`} onClick={click} aria-pressed={on} aria-label={label} title={on ? 'Saved — click to remove' : 'Add to Wishlist'}>
      <Heart size={18} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}

/** "Wishlist (N)" button for bars. */
export function WishlistButton({ className = '' }) {
  const n = useWishlist().length;
  return (
    <button type="button" className={`wgw-open ${className}`} onClick={openWishlist} aria-label={`Open Wishlist, ${n} saved`}>
      <Heart size={15} fill={n ? 'currentColor' : 'none'} /> <span>Wishlist</span>{n > 0 && <b>{n}</b>}
    </button>
  );
}

function Toast() {
  const [t, setT] = useState(null);
  useEffect(() => {
    let timer = null;
    const on = (e) => { setT(e.detail); clearTimeout(timer); timer = setTimeout(() => setT(null), 2600); };
    window.addEventListener('wowgoa:wishlist-toast', on);
    return () => { window.removeEventListener('wowgoa:wishlist-toast', on); clearTimeout(timer); };
  }, []);
  if (!t) return null;
  return createPortal(
    <div className="wgw-toast" role="status" key={t.at}>
      <Heart size={15} fill="currentColor" /> <span>{t.text}</span>
      <button type="button" onClick={() => { setT(null); openWishlist(); }}>View</button>
    </div>,
    document.body
  );
}

function Panel({ onOpen, onClose, onCompare, canCompare }) {
  const list = useWishlist();
  useScrollLock(true, 'hotel-wishlist');
  // Stays ticked for "Compare": the first few saved ones to start with, at most COMPARE_MAX.
  const [picked, setPicked] = useState(() => list.slice(0, COMPARE_MAX).map((h) => h.id));
  const ticked = picked.filter((id) => list.some((h) => h.id === id));
  const flip = (id) => setPicked((v) => (v.includes(id) ? v.filter((x) => x !== id) : v.length >= COMPARE_MAX ? v : [...v, id]));
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="wgw-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="wgw-panel" role="dialog" aria-modal="true" aria-label="Your Wishlist">
        <div className="wgw-head">
          <div><b><Heart size={17} fill="currentColor" /> Your Wishlist</b><small>{list.length} saved stay{list.length === 1 ? '' : 's'} in Goa</small></div>
          <button type="button" className="wgg-iconbtn" onClick={onClose} aria-label="Close Wishlist"><X size={18} /></button>
        </div>
        <div className="wgw-body">
          {list.length === 0 ? (
            <div className="wgw-empty">
              <Heart size={34} />
              <b>No saved stays yet</b>
              <p>Tap the heart on any hotel to save it here. Your list is kept on this device.</p>
            </div>
          ) : list.map((h) => (
            <article key={h.id} className="wgw-item">
              <button type="button" className="wgw-ph" onClick={() => onOpen(h)} aria-label={`Open ${h.name}`}>
                {h.photo ? <Thumb src={h.photo} w={240} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.display = 'none'; }} /> : <ImageOff size={22} />}
              </button>
              <div className="wgw-info">
                <b>{h.name}</b>
                <div className="wgw-meta">
                  {h.stars > 0 && <span className="st">{Array.from({ length: Math.min(5, h.stars) }).map((_, k) => <Star key={k} size={11} fill="currentColor" />)}</span>}
                  {h.rating > 0 && <span className="rt">{h.rating.toFixed(1)}</span>}
                  {h.reviews > 0 && <small>({h.reviews} reviews)</small>}
                </div>
                {h.address && <small className="ad"><MapPin size={11} /> {h.address}</small>}
                <div className="wgw-acts">
                  <button type="button" className="wgw-see" onClick={() => onOpen(h)}>VIEW PRICES</button>
                  <button type="button" className="wgw-del" onClick={() => toggleWishlist(h)} aria-label={`Remove ${h.name}`}><Trash2 size={14} /> Remove</button>
                </div>
                {canCompare && list.length > 1 && (
                  <label className={`wgw-cmp${ticked.includes(h.id) ? ' on' : ''}`}>
                    <input type="checkbox" className="form-check-input m-0" checked={ticked.includes(h.id)}
                      disabled={!ticked.includes(h.id) && ticked.length >= COMPARE_MAX} onChange={() => flip(h.id)} />
                    Compare
                  </label>
                )}
              </div>
            </article>
          ))}
        </div>
        {canCompare && list.length > 1 && (
          <div className="wgw-cmpbar">
            <button type="button" className="wgw-cmpgo" disabled={ticked.length < 2}
              onClick={() => onCompare(list.filter((h) => ticked.includes(h.id)))}>
              <Columns3 size={16} /> Compare {ticked.length} stays
            </button>
            <small>{ticked.length < 2 ? 'Tick at least 2 stays to compare.' : `Price, rooms, facilities and rating side by side (up to ${COMPARE_MAX}).`}</small>
          </div>
        )}
        {list.length > 0 && <p className="wgw-foot">Prices change daily, so open a stay to see today&apos;s price for your dates.</p>}
      </aside>
    </div>,
    document.body
  );
}

/**
 * Mount once on the hotel pages: the toast, the panel opened by openWishlist(), and the side-by-side
 * comparison of ticked stays (needs query = { checkin, checkout, adults, rooms, children } for prices).
 */
export function WishlistHost({ onOpen, query = null }) {
  const [open, setOpen] = useState(false);
  const [compare, setCompare] = useState(null); // stays being compared, or null
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener('wowgoa:wishlist-open', on);
    return () => window.removeEventListener('wowgoa:wishlist-open', on);
  }, []);
  return (
    <>
      <Toast />
      {open && !compare && (
        <Panel onClose={() => setOpen(false)} onOpen={(h) => { setOpen(false); onOpen(h); }}
          canCompare={Boolean(query)} onCompare={(stays) => setCompare(stays)} />
      )}
      {compare && query && (
        <Suspense fallback={null}>
          <WishCompare stays={compare} query={query} onClose={() => setCompare(null)}
            onOpen={(h) => { setCompare(null); setOpen(false); onOpen(h); }} />
        </Suspense>
      )}
    </>
  );
}
