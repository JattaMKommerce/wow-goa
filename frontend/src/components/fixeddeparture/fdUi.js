// Shared bits for the Fixed Departure admin maker and customer pages.

export const TIERS = [
  { id: 'deluxe', label: 'Deluxe', stars: 3 },
  { id: 'premium', label: 'Premium', stars: 4 },
  { id: 'vip', label: 'VIP', stars: 5 },
];

export const MEALS = ['Breakfast', 'Room only', 'Breakfast & dinner', 'All meals', 'All inclusive'];

// City names for the airport codes Air IQ uses most (others show as the code).
export const CITY = {
  GOI: 'Goa (Dabolim)', GOX: 'Goa (Mopa)', DEL: 'Delhi', BOM: 'Mumbai', BLR: 'Bengaluru', HYD: 'Hyderabad', MAA: 'Chennai',
  CCU: 'Kolkata', AMD: 'Ahmedabad', PNQ: 'Pune', JAI: 'Jaipur', LKO: 'Lucknow', COK: 'Kochi', IXC: 'Chandigarh', ATQ: 'Amritsar',
  IDR: 'Indore', NAG: 'Nagpur', BBI: 'Bhubaneswar', PAT: 'Patna', GAU: 'Guwahati', VNS: 'Varanasi', SXR: 'Srinagar', IXB: 'Bagdogra',
  TRV: 'Thiruvananthapuram', CCJ: 'Kozhikode', IXR: 'Ranchi', RPR: 'Raipur', BDQ: 'Vadodara', STV: 'Surat', VTZ: 'Visakhapatnam',
  IXE: 'Mangaluru', CJB: 'Coimbatore', BHO: 'Bhopal', DED: 'Dehradun', UDR: 'Udaipur', JDH: 'Jodhpur', IXJ: 'Jammu', IXZ: 'Port Blair',
};
export const city = (code) => CITY[code] || code || '';
export const cityShort = (code) => (CITY[code] || code || '').replace(/ \(.*\)$/, '');

export const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const parse = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
/** "2026-01-14" -> "Wed, 14 Jan 2026" */
export const niceDate = (s) => { const d = parse(s); return d ? `${DAY[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}` : (s || ''); };
/** "2026-01-14" -> { d: "14 Jan", w: "Wed" } */
export const dateBits = (s) => { const d = parse(s); return d ? { d: `${d.getDate()} ${MON[d.getMonth()]}`, w: DAY[d.getDay()] } : { d: s, w: '' }; };
export const nightsBetween = (a, b) => { const x = parse(a), y = parse(b); return x && y ? Math.round((y - x) / 86400000) : 0; };
