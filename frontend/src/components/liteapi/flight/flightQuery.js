// Flight search <-> results link (/flights?from=GOI&to=BOM&date=…).
// Shared by the hero search box, the results page and the compact results header.
// Keys: from, to, date, ret, ad, ca (child ages), ia (infant ages), cabin, fn / tn (city names), legs (multi-city),
// nb=1 (add nearby airports), dir=1 (direct flights only), mo=YYYY-MM (flexible dates: whole month, one way).

// Airports close to each other: "Add nearby airports" searches these too.
export const NEARBY = { GOI: ['GOX'], GOX: ['GOI'], BOM: ['NMI'], NMI: ['BOM'] };
export const NEARBY_NAME = { GOI: 'Dabolim', GOX: 'Mopa', BOM: 'Mumbai', NMI: 'Navi Mumbai' };

export const CABINS = [['ECONOMY', 'Economy'], ['PREMIUM_ECONOMY', 'Premium Economy'], ['BUSINESS', 'Business'], ['FIRST', 'First']];
export const cabinName = (k) => (CABINS.find(([c]) => c === k) || CABINS[0])[1];

export const cityOf = (label, code) => (String(label || '').replace(/\s*\([A-Z]{3}\)\s*$/, '').trim() || code);

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const toQuery = (d) => {
  const q = new URLSearchParams();
  q.set('from', d.from.iata); q.set('to', d.to.iata); q.set('date', d.date);
  if (d.return_date) q.set('ret', d.return_date);
  q.set('ad', String(d.adults || 1));
  if ((d.child_ages || []).length) q.set('ca', d.child_ages.join('.'));
  if ((d.infant_ages || []).length) q.set('ia', d.infant_ages.join('.'));
  if (d.cabin && d.cabin !== 'ECONOMY') q.set('cabin', d.cabin);
  q.set('fn', cityOf(d.from.label, d.from.iata)); q.set('tn', cityOf(d.to.label, d.to.iata));
  if (Array.isArray(d.legs) && d.legs.length > 1) q.set('legs', d.legs.map((l) => `${l.from.iata}.${l.to.iata}.${l.date}`).join('_'));
  else if (d.nearby) q.set('nb', '1');
  if (d.direct) q.set('dir', '1');
  if (d.month && !d.return_date && !(Array.isArray(d.legs) && d.legs.length > 1)) q.set('mo', d.month);
  return q.toString();
};

// Same trip (ignores the city names): used to tell whether Back / Forward changed the search.
export const searchKey = (d) => {
  if (!d || !d.from || !d.to) return '';
  const q = new URLSearchParams(toQuery(d));
  q.delete('fn'); q.delete('tn');
  return q.toString();
};

export const fromQuery = (search) => {
  const q = new URLSearchParams(search || '');
  const code = (v) => (/^[A-Za-z]{3}$/.test(v || '') ? v.toUpperCase() : '');
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  const from = code(q.get('from')); const to = code(q.get('to')); const date = day(q.get('date'));
  if (!from || !to || !date) return null;
  const nums = (v) => String(v || '').split('.').filter((x) => x !== '').map(Number).filter((n) => Number.isFinite(n)).slice(0, 6);
  const name = (v, c) => `${String(v || c).replace(/[^\p{L} .'-]/gu, '').slice(0, 40) || c} (${c})`;
  const legs = String(q.get('legs') || '').split('_').filter(Boolean).slice(0, 4).map((x) => {
    const [a, b, dt] = x.split('.');
    return code(a) && code(b) && day(dt) ? { from: { iata: code(a), label: `${code(a)} (${code(a)})` }, to: { iata: code(b), label: `${code(b)} (${code(b)})` }, date: dt } : null;
  }).filter(Boolean);
  return {
    from: { iata: from, label: name(q.get('fn'), from) }, to: { iata: to, label: name(q.get('tn'), to) },
    date: date < todayIso() ? todayIso() : date, return_date: day(q.get('ret')),
    adults: Math.min(6, Math.max(1, Number(q.get('ad')) || 1)), child_ages: nums(q.get('ca')), infant_ages: nums(q.get('ia')),
    cabin: CABINS.some(([k]) => k === q.get('cabin')) ? q.get('cabin') : 'ECONOMY',
    ...(legs.length > 1 ? { legs } : {}),
    nearby: legs.length < 2 && q.get('nb') === '1', direct: q.get('dir') === '1',
    ...(legs.length < 2 && !day(q.get('ret')) && /^\d{4}-\d{2}$/.test(q.get('mo') || '') && q.get('mo') >= todayIso().slice(0, 7) ? { month: q.get('mo') } : {}),
  };
};

// The search on screen right now (set by the results page each time it searches).
export const currentFlightSearch = () => {
  if (typeof window === 'undefined') return null;
  return window.__wowgoaFlightCurrent || fromQuery(window.location.search);
};

// Recent flight searches (this browser only): newest first, at most 5, past dates left out.
const RECENT_KEY = 'wg_recent_flights';
export const recentFlights = () => {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return (Array.isArray(list) ? list : []).filter((d) => d && d.from && d.to && d.date >= todayIso()).slice(0, 5);
  } catch (e) { return []; }
};
export const saveRecentFlight = (d) => {
  try {
    if (!d || !d.from || !d.to) return;
    const key = searchKey(d);
    const keep = [d, ...recentFlights().filter((x) => searchKey(x) !== key)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(keep));
    window.dispatchEvent(new CustomEvent('wowgoa:flight-recent'));
  } catch (e) { /* storage off */ }
};
