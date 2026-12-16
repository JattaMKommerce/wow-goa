// Small shared helpers for the Nuitee flight screens.
export const hhmm = (iso) => (iso ? String(iso).slice(11, 16) : '');
export const dur = (m) => (m > 0 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : '');
export const dayShift = (a, b) => {
  const d = Math.round((new Date(String(b).slice(0, 10)) - new Date(String(a).slice(0, 10))) / 86400000);
  return d > 0 ? `+${d}` : '';
};
export const paxText = (q) => [
  `${q.adults} adult${q.adults > 1 ? 's' : ''}`,
  q.children ? `${q.children} child${q.children > 1 ? 'ren' : ''}` : '',
  q.infants ? `${q.infants} infant${q.infants > 1 ? 's' : ''}` : '',
].filter(Boolean).join(', ');
