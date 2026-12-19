// Hotel results address: /hotels?in=2026-12-20&out=2026-12-21&ad=2&area=Calangute
// (area is left out for "all of Goa"). Opening, refreshing or sharing it shows the same results.
// "hotel" / "id" are not used here: /hotels?hotel=ID is the old (own-vendor) hotel details page.
// One Nuitee hotel's own page: the same address plus &stay=HOTEL_ID (Back returns to the list).

export const HOTEL_MAX_ADULTS = 6; // per room
export const HOTEL_MAX_ROOMS = 4;
export const HOTEL_MAX_CHILDREN = 4; // per room
// rm = rooms, ad = adults (all rooms), ch = children's ages "5,8", pets=1 = only stays that allow pets.
const MAX_NIGHTS = 30;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const STAY_ID = /^[A-Za-z0-9_-]{2,40}$/;

const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const nightsOf = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);

/** Children's ages (0-17) from an array or "5,8". */
export function childAges(v, max = HOTEL_MAX_ROOMS * HOTEL_MAX_CHILDREN) {
  const list = Array.isArray(v) ? v : String(v || '').split(',').filter((x) => x !== '');
  return list.map((x) => parseInt(x, 10)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 17).slice(0, max);
}

/** "2 Rooms · 4 Adults · 1 Child" */
export function guestsText({ rooms = 1, adults = 2, children = [] }) {
  const c = (children || []).length;
  return `${rooms} Room${rooms === 1 ? '' : 's'} · ${adults} Adult${adults === 1 ? '' : 's'}${c ? ` · ${c} Child${c === 1 ? '' : 'ren'}` : ''}`;
}

export function hotelResultsQuery({ area, checkin, checkout, adults, stay, rooms = 1, children = [], pets = false }) {
  const q = new URLSearchParams();
  q.set('in', checkin);
  q.set('out', checkout);
  q.set('ad', String(adults || 2));
  if (rooms > 1) q.set('rm', String(rooms));
  const ages = childAges(children);
  if (ages.length) q.set('ch', ages.join(','));
  if (pets) q.set('pets', '1');
  const a = String(area || '').trim();
  if (a) q.set('area', a);
  if (stay && STAY_ID.test(stay)) q.set('stay', stay);
  return q.toString();
}

/** The hotel search in the address bar, or null when this is not a (valid) hotel results address. */
export function readHotelResultsUrl(loc = typeof window !== 'undefined' ? window.location : null) {
  try {
    if (!loc || !String(loc.pathname || '').toLowerCase().startsWith('/hotels')) return null;
    const q = new URLSearchParams(loc.search);
    if (q.get('hotel') || q.get('id')) return null;
    const checkin = q.get('in') || '';
    const checkout = q.get('out') || '';
    if (!ISO.test(checkin) || !ISO.test(checkout)) return null;
    const n = nightsOf(checkin, checkout);
    if (!(n >= 1 && n <= MAX_NIGHTS) || checkin < ymd(new Date())) return null;
    const rooms = Math.min(HOTEL_MAX_ROOMS, Math.max(1, parseInt(q.get('rm'), 10) || 1));
    const adults = Math.min(HOTEL_MAX_ADULTS * rooms, Math.max(rooms, parseInt(q.get('ad'), 10) || 2));
    const children = childAges(q.get('ch'), rooms * HOTEL_MAX_CHILDREN);
    const pets = q.get('pets') === '1';
    const area = String(q.get('area') || '').replace(/[<>]/g, '').trim().slice(0, 60);
    const stay = STAY_ID.test(q.get('stay') || '') ? q.get('stay') : '';
    return { checkin, checkout, adults, rooms, children, pets, area, nights: n, stay };
  } catch (e) {
    return null;
  }
}

/** The hotel open on its own page (&stay=ID in the address), or ''. */
export function readStayId(loc = typeof window !== 'undefined' ? window.location : null) {
  try {
    if (!loc || !String(loc.pathname || '').toLowerCase().startsWith('/hotels')) return '';
    const s = new URLSearchParams(loc.search).get('stay') || '';
    return STAY_ID.test(s) ? s : '';
  } catch (e) {
    return '';
  }
}
