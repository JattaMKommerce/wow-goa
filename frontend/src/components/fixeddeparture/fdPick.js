// "Change hotel" for a Fixed Departure package: the customer goes to the Hotels page, picks a hotel of
// the same star level there, and comes back to the package. The choice in progress is kept in this tab
// (sessionStorage) for 2 hours, so it survives opening a hotel's own page on the Hotels page.

const KEY = 'wg_fd_pick_v1';
const MAX_AGE = 2 * 60 * 60 * 1000;

/** { pkg, tier, label, stars, title, checkin, checkout, adults, kids, current[, back, note] } or null.
 *  back = page to return to (new Fixed Departures: /fixed-departures/choose-own/{id}); note = line shown on the Hotels page. */
export function getFdPick() {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (!v || !v.pkg || Date.now() - (v.at || 0) > MAX_AGE) return null;
    return v;
  } catch (e) {
    return null;
  }
}

export function clearFdPick() {
  try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
}

/** Leave the package for the Hotels page, with its dates, travellers and the level's star filter. */
export function startFdPick({ pkg, tier, label, stars, title, checkin, checkout, adults, kids, current = '', back = '', note = '' }) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ pkg, tier, label, stars, title, checkin, checkout, adults, kids, current, back, note, at: Date.now() })); } catch (e) { /* ignore */ }
  const rooms = Math.max(1, Math.ceil(adults / 2));
  const q = new URLSearchParams({ in: checkin, out: checkout, ad: String(adults) });
  if (rooms > 1) q.set('rm', String(rooms));
  if (kids > 0) q.set('ch', Array(kids).fill(8).join(','));
  window.location.href = `/hotels?${q.toString()}`;
}

/** Address of the package page, with the picked hotel (or none = just go back). */
export function fdBackUrl(pick, hotelId = '') {
  if (pick.back && /^\/fixed-departures\//.test(pick.back)) return hotelId ? `${pick.back}?hotel=${encodeURIComponent(hotelId)}` : pick.back;
  const q = new URLSearchParams({ tier: pick.tier, ad: String(pick.adults), ch: String(pick.kids) });
  if (hotelId) q.set('hotel', hotelId);
  return `/fixed-departures/${encodeURIComponent(pick.pkg)}?${q.toString()}`;
}

/** Back to the package with this hotel (or without one when hotelId is empty). */
export function finishFdPick(hotelId = '') {
  const pick = getFdPick();
  if (!pick) return;
  clearFdPick();
  window.location.href = fdBackUrl(pick, hotelId);
}

/** Can this hotel be picked for the level (same star level, a hotel or resort)? */
export const fdCanPick = (pick, h) => !!pick && !!h && Number(h.stars) === Number(pick.stars) && (!h.stay_group || h.stay_group === 'hotel');
