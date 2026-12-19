import React from 'react';
import { BedDouble, Building2, Hotel, Palmtree } from 'lucide-react';
import './hotel.css';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const niceDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };

/**
 * Shown while live hotel prices load (no fixed delay: it goes away as soon as the API answers).
 * A small Goa skyline with a searching light passing over it, plus the area, dates and guests.
 */
export default function HotelSearchLoader({ area, checkin, checkout, adults, rooms = 1, kids = 0, nights }) {
  const where = String(area || '').trim() || 'Goa';
  const n = Number(adults) || 2;
  return (
    <div className="wgh-load" role="status" aria-live="polite">
      <div className="wgh-load-sky" aria-hidden="true">
        <span className="wgh-load-b b1"><Building2 size={30} /></span>
        <span className="wgh-load-b b2"><Palmtree size={26} /></span>
        <span className="wgh-load-b b3"><Hotel size={38} /></span>
        <span className="wgh-load-b b4"><BedDouble size={28} /></span>
        <span className="wgh-load-b b5"><Building2 size={24} /></span>
        <i className="wgh-load-beam" />
        <i className="wgh-load-ground" />
      </div>
      <div className="wgh-load-title">Finding stays in {where}</div>
      <div className="wgh-load-sub">
        {niceDate(checkin)} – {niceDate(checkout)} · {nights} night{nights > 1 ? 's' : ''} · {rooms} room{rooms > 1 ? 's' : ''}, {n} adult{n > 1 ? 's' : ''}{kids ? `, ${kids} child${kids > 1 ? 'ren' : ''}` : ''}
      </div>
      <div className="wgh-load-bar"><i /></div>
      <div className="wgh-load-note">Checking live room prices with the hotels. This usually takes a few seconds.</div>
    </div>
  );
}
