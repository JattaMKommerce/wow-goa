// Online Sales: remember where the visitor came from (utm_source / utm_medium / utm_campaign) and send
// it with every booking request. First touch: the first utm values seen in this browser session win.
// The server maps utm_source to a source (Meta, Google, ...); no utm at all counts as "Website".

const KEY = 'wg_utm_first_touch';
const FIELDS = { utm_source: 100, utm_medium: 100, utm_campaign: 150 };

// Actions that create a booking (customer storefront, packages, cabs, Hotelbeds)
const BOOKING_ACTIONS = new Set(['book', 'create_booking', 'package_book', 'cab_create_booking', 'create_taxi_booking', 'hotelbeds_book']);

export function captureUtmFromUrl() {
  try {
    if (sessionStorage.getItem(KEY)) return;
    const q = new URLSearchParams(window.location.search);
    const found = {};
    Object.entries(FIELDS).forEach(([k, max]) => {
      const v = (q.get(k) || '').trim();
      if (v) found[k] = v.slice(0, max);
    });
    if (Object.keys(found).length) sessionStorage.setItem(KEY, JSON.stringify(found));
  } catch (e) { /* private mode / no storage: booking simply counts as Website */ }
}

export function getStoredUtm() {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return v && typeof v === 'object' ? v : null;
  } catch (e) {
    return null;
  }
}

function actionOf(url, body) {
  try {
    const u = new URL(url, window.location.origin);
    const a = u.searchParams.get('action');
    if (a) return a;
  } catch (e) { /* fall through */ }
  return body && typeof body.action === 'string' ? body.action : '';
}

/** For a booking request with a JSON body, returns the body with the stored utm values added. */
export function withUtmForBooking(url, method, body) {
  if (String(method || 'GET').toUpperCase() !== 'POST' || typeof body !== 'string') return body;
  const trimmed = body.trimStart();
  if (!trimmed.startsWith('{') || body.length > 2000000) return body;
  const utm = getStoredUtm();
  if (!utm) return body;
  let data;
  try { data = JSON.parse(body); } catch (e) { return body; }
  if (!data || typeof data !== 'object' || !BOOKING_ACTIONS.has(actionOf(url, data))) return body;
  let changed = false;
  Object.keys(FIELDS).forEach((k) => {
    if (utm[k] && !data[k]) { data[k] = utm[k]; changed = true; }
  });
  return changed ? JSON.stringify(data) : body;
}
