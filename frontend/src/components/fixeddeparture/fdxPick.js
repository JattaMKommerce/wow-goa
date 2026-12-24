// Fixed Departures (new pages): leave a package for our Sightseeing or Self Drive page, pick there, come back.
//  - The package page keeps its choices (date, hotel, travellers, picked add-ons) per package in this tab
//    (sessionStorage, 2 hours), so they are still there when the customer comes back.
//  - While a pick is open, the Sightseeing / Self Drive page shows a banner and an "Add to my package" button.
// The hotel pick ("choose a different hotel", Choose Own packages) uses fdPick.js, the Hotels page already knows it.

const PICK = 'wg_fdx_pick_v1';
const STATE = 'wg_fdx_state_v1_';
const MAX_AGE = 2 * 60 * 60 * 1000;
export const MAX_SIGHTS = 5;

const read = (key) => {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) || 'null');
    return v && Date.now() - (v.at || 0) <= MAX_AGE ? v : null;
  } catch (e) {
    return null;
  }
};
const write = (key, v) => { try { sessionStorage.setItem(key, JSON.stringify({ ...v, at: Date.now() })); } catch (e) { /* ignore */ } };

/** Saved choices of one package page, or null. */
export const loadFdxState = (pkgId) => (pkgId ? read(STATE + pkgId) : null);
export const saveFdxState = (pkgId, s) => { if (pkgId) write(STATE + pkgId, s); };

/** The open pick ({ kind: 'sight' | 'drive', pkgId, back, title, checkin, checkout, people, days }), or null. kind filters. */
export function getFdxPick(kind = '') {
  const v = read(PICK);
  if (!v || !v.pkgId || !/^\/fixed-departures\//.test(v.back || '')) return null;
  return !kind || v.kind === kind ? v : null;
}
export const clearFdxPick = () => { try { sessionStorage.removeItem(PICK); } catch (e) { /* ignore */ } };

/** Leave the package for the Sightseeing (kind 'sight') or Self Drive (kind 'drive') page. */
export function startFdxPick(kind, { pkgId, back, title, checkin = '', checkout = '', people = 1, days = 1 }) {
  write(PICK, { kind, pkgId, back, title, checkin, checkout, people, days });
  if (kind === 'sight') {
    // The tours list opens with the trip's days, so it shows tours that run while the customer is in Goa.
    try { sessionStorage.setItem('wg_act_search', JSON.stringify({ q: '', date: checkin, date_to: checkout || checkin })); } catch (e) { /* ignore */ }
    window.location.href = '/activities';
  } else {
    window.location.href = '/self-drive';
  }
}

/** A tour from the Sightseeing page, as kept in the package. */
export const sightItem = (t) => ({
  id: String(t.id), title: String(t.title || ''), photo: (t.photos && t.photos[0]) || t.photo || '',
  price: Number(t.price) || 0, note: t.price_note || 'per person', duration: t.duration || '',
});
/** A vehicle from the Self Drive page, as kept in the package. */
export const driveItem = (v) => ({
  id: String(v.id), name: String(v.name || ''), photo: v.image || '', price: Number(v.price) || 0,
  type: v.type || '', category: v.category || '', seating: v.seating || '', transmission: v.transmission || '',
});

/** Back to the package; with an item it is added (a tour) or set (a vehicle) first. Nothing = just go back. */
export function finishFdxPick(item = null) {
  const pick = getFdxPick();
  if (!pick) return;
  if (item) {
    const s = loadFdxState(pick.pkgId) || {};
    if (pick.kind === 'sight') {
      const list = (s.sights || []).filter((x) => x.id !== item.id);
      s.sights = [...list, item].slice(-MAX_SIGHTS);
      s.addSight = true;
    } else {
      s.drive = item;
      s.addDrive = true;
    }
    saveFdxState(pick.pkgId, s);
  }
  clearFdxPick();
  window.location.href = pick.back;
}
