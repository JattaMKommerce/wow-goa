import React from 'react';
import { BedDouble, ChevronRight } from 'lucide-react';

const GOA = ['GOI', 'GOX'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDays = (s, n) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return iso(d); };
const short = (s) => { const d = new Date(`${s}T00:00:00`); return `${d.getDate()} ${MON[d.getMonth()]}`; };

/**
 * "Need a hotel in Goa?" — shown when the trip flies INTO Goa (one way or round trip).
 * Opens our Hotels page with the same dates and travellers: round trip = arrival to return day,
 * one way = 3 nights from the arrival day (the customer can change it there).
 * q: the flight search ({ trip, to, date, return_date, adults, child_ages, infant_ages }).
 */
export default function GoaHotelBox({ q, compact = false }) {
  if (!q || q.trip === 'multi' || !GOA.includes(q.to) || !q.date) return null;
  const checkin = q.date;
  const checkout = q.return_date && q.return_date > q.date ? q.return_date : plusDays(q.date, 3);
  const nights = Math.round((new Date(`${checkout}T00:00:00`) - new Date(`${checkin}T00:00:00`)) / 86400000);
  const adults = Math.max(1, Number(q.adults) || 1);
  const kids = [...(q.child_ages || []), ...(q.infant_ages || [])].map(Number).filter((n) => Number.isFinite(n));
  const qs = new URLSearchParams({ in: checkin, out: checkout, ad: String(adults) });
  const rooms = Math.max(1, Math.ceil(adults / 2));
  if (rooms > 1) qs.set('rm', String(rooms));
  if (kids.length) qs.set('ch', kids.join(','));
  const who = `${adults} adult${adults > 1 ? 's' : ''}${kids.length ? `, ${kids.length} child${kids.length > 1 ? 'ren' : ''}` : ''}`;

  return (
    <a className={`wgf-hotel-box${compact ? ' compact' : ''}`} href={`/hotels?${qs.toString()}`}>
      <span className="ic"><BedDouble size={20} /></span>
      <span className="tx">
        <b>Need a hotel in Goa?</b>
        <small>{short(checkin)} – {short(checkout)} · {nights} night{nights === 1 ? '' : 's'} · {who}{q.return_date ? '' : ' · change dates on the next page'}</small>
      </span>
      <span className="go">See hotels <ChevronRight size={15} /></span>
    </a>
  );
}
