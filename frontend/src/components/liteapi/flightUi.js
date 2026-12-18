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

// Route title for a search / booking: "GOI → BOM", "GOI → BOM → GOI" (round trip) or "GOI → BOM → DEL → GOI" (multi-city).
export const tripTitle = (q) => {
  const legs = Array.isArray(q.legs_req) ? q.legs_req : [];
  if (legs.length > 1) return [legs[0].from, ...legs.map((l) => l.to)].join(' → ');
  return `${q.from} → ${q.to}${q.return_date ? ` → ${q.from}` : ''}`;
};
// Segments grouped by leg (old data without 'leg': OUTBOUND = 0, INBOUND = 1) + whether it is multi-city.
export const legGroups = (segments) => {
  const groups = [];
  (segments || []).forEach((s) => {
    const k = s.leg != null ? Number(s.leg) : (s.direction === 'INBOUND' ? 1 : 0);
    (groups[k] = groups[k] || []).push(s);
  });
  const list = groups.filter(Boolean);
  const multi = !(segments || []).some((s) => s.direction === 'INBOUND') && list.length > 1;
  return { list, multi };
};
// Dates line: "30 Dec", "30 Dec – 2 Jan" (round trip) or each flight's date (multi-city).
export const tripDates = (q, fmt = (d) => d) => {
  const legs = Array.isArray(q.legs_req) ? q.legs_req : [];
  if (legs.length > 1) return legs.map((l) => fmt(l.date)).join(' · ');
  return `${fmt(q.date)}${q.return_date ? ` – ${fmt(q.return_date)}` : ''}`;
};
