import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { money } from '../../hotelbeds/hotelbedsUi';
import { taxAtHotelText } from './hotelTax';
import { rateWord } from './HotelReviews';
import Thumb from './Thumb';

const BREAKFAST_MEALS = ['breakfast', 'half_board', 'full_board', 'all_inclusive'];
const kmText = (km) => (km < 1 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);
const stars = (n) => (n > 0 ? <span className="st" aria-label={`${n} star`}>{'★'.repeat(Math.min(5, n))}<i>{'★'.repeat(Math.max(0, 5 - Math.min(5, n)))}</i></span> : null);

/** One column of the comparison: photo, name, stars, price, button, then the same rows for every stay. */
function Col({ c, here, onClick }) {
  return (
    <article className={`wgsc-col${here ? ' here' : ''}`}>
      <div className="wgsc-top">
        <button type="button" className="img" onClick={onClick} aria-label={here ? 'See rooms of this stay' : `View ${c.name}`}>
          {c.photo ? <Thumb src={c.photo} w={520} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
          {here && <em>This stay</em>}
        </button>
        <h3>{c.name}</h3>
        {stars(c.stars)}
        {c.night ? (
          <div className="pr">
            <b>{money(c.night, 'INR')}</b>
            {c.tax && <small>{c.tax}</small>}
            <small>Per night</small>
          </div>
        ) : <div className="pr"><small>Price on dates</small></div>}
        <button type="button" className={`go${here ? ' main' : ''}`} onClick={onClick}>{here ? 'SELECT ROOM' : 'VIEW DETAILS'}</button>
      </div>
      <div className="row rt">{c.rating > 0 ? <><span className="sc">{c.rating.toFixed(1)}</span> <b>{rateWord(c.rating)}</b>{c.reviews > 0 && <small> ({c.reviews.toLocaleString('en-IN')})</small>}</> : <small>No rating yet</small>}</div>
      <div className="row">{c.type || '—'}</div>
      <div className="row">{c.dist || '—'}</div>
      <div className={`row ${c.refund ? 'ok' : 'no'}`}>Free Cancellation</div>
      <div className={`row ${c.breakfast ? 'ok' : 'no'}`}>Breakfast option</div>
      <div className="row">{c.area || '—'}</div>
    </article>
  );
}

/**
 * "Similar Properties" like a comparison table: this stay first (highlighted), then similar stays from
 * the same search, each with price per night, rating, type, distance from this stay, free cancellation and
 * breakfast (crossed out when not offered for these dates). Arrows scroll the row.
 */
export default function SimilarCompare({ current, list, nights = 1, onOpen, onSelectHere }) {
  const box = useRef(null);
  const [edge, setEdge] = useState({ l: true, r: false });
  const check = () => {
    const el = box.current;
    if (!el) return;
    setEdge({ l: el.scrollLeft <= 4, r: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  };
  useEffect(() => { check(); window.addEventListener('resize', check); return () => window.removeEventListener('resize', check); }, [list.length]);
  const move = (d) => { const el = box.current; if (el) el.scrollBy({ left: d * Math.max(260, el.clientWidth * 0.8), behavior: 'smooth' }); };

  const cols = list.map((x) => {
    const h = x.h;
    const rooms = h.rooms || [];
    const cheapest = rooms.reduce((a, r) => (!a || r.total < a.total ? r : a), null);
    return {
      id: h.id, h, name: h.name, photo: h.photo, stars: Number(h.stars) || 0,
      rating: Number(h.rating) || 0, reviews: Number(h.review_count) || 0,
      night: h.min_total ? Math.round(h.min_total / nights) : 0,
      tax: cheapest ? taxAtHotelText(cheapest.tax_at_hotel, cheapest.total, nights, '') : '',
      type: h.property_type || '',
      dist: x.km != null ? `${kmText(x.km)} from ${current.name}` : '',
      refund: !!h.refundable_available || rooms.some((r) => r.refundable),
      breakfast: rooms.some((r) => BREAKFAST_MEALS.includes(r.meal)),
      area: h.area || '',
    };
  });

  return (
    <div className="wgsc">
      <div className="wgsc-arrows">
        <button type="button" onClick={() => move(-1)} disabled={edge.l} aria-label="Previous stays"><ChevronLeft size={20} /></button>
        <button type="button" onClick={() => move(1)} disabled={edge.r} aria-label="Next stays"><ChevronRight size={20} /></button>
      </div>
      <div className="wgsc-row" ref={box} onScroll={check}>
        <Col c={current} here onClick={onSelectHere} />
        {cols.map((c) => <Col key={c.id} c={c} onClick={() => onOpen(c.h)} />)}
      </div>
      <p className="wgsc-note">Prices are for your dates, before taxes paid at the hotel. Distances are straight-line.</p>
    </div>
  );
}
