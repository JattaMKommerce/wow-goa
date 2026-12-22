import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Coffee, ImageOff, Loader2, MapPin, ShieldCheck, Star, Trophy, X } from 'lucide-react';
import * as api from '../../../services/api';
import { useScrollLock } from '../../../utils/scrollLock';
import { money, shortDate } from '../../hotelbeds/hotelbedsUi';
import { GOA_BEACHES, formatDistance, nearestPlace } from '../../../data/goaPlaces';
import { taxAtHotelText } from './hotelTax';
import { rateWord } from './HotelReviews';
import Thumb from './Thumb';

export const COMPARE_MAX = 4;
const isBreakfast = (b) => /breakfast|half board|full board|all inclusive/i.test(b || '');
// Facilities worth comparing, found in the hotel's own facility list (Nuitee). "—" means the hotel did not list it.
const FACILITIES = [
  ['Swimming pool', /pool/i],
  ['Wi-Fi', /wi-?fi|internet/i],
  ['Parking', /parking/i],
  ['Restaurant', /restaurant/i],
  ['Bar', /\bbar\b|lounge bar/i],
  ['Room service', /room service/i],
  ['Air conditioning', /air.?condition/i],
  ['Spa / massage', /\bspa\b|massage/i],
  ['Gym / fitness', /fitness|gym/i],
  ['Airport shuttle', /airport (shuttle|transfer|pick)|shuttle/i],
  ['Kids play area', /kids? (club|play)|playground|children's play/i],
  ['Lift', /\blift\b|elevator/i],
  ['24-hour front desk', /24.?hour front desk|24.?hour reception/i],
];
const TOPICS = ['Cleanliness', 'Location', 'Service', 'Room Quality', 'Value for Money', 'Food and Beverage'];

function Row({ label, children, cls = '' }) {
  return <tr className={cls}><th scope="row">{label}</th>{children}</tr>;
}

/** One hotel's facts for the table, from the same call the hotel page uses (details + today's rooms). */
function summarise(res, nights) {
  const h = res.hotel || {};
  const rates = (res.rooms || []).filter((r) => r.total > 0);
  const cheapest = rates.reduce((a, r) => (!a || r.total < a.total ? r : a), null);
  const bf = rates.filter((r) => isBreakfast(r.board)).reduce((a, r) => (!a || r.total < a.total ? r : a), null);
  const free = rates.filter((r) => r.refundable).reduce((a, r) => (!a || r.total < a.total ? r : a), null);
  // One line per room name: its cheapest price, and whether any of its prices has breakfast / free cancellation.
  const byRoom = {};
  rates.forEach((r) => {
    const k = String(r.name || 'Room').split(/\s[-\u2013\u2014]\s/)[0];
    const o = byRoom[k] || (byRoom[k] = { name: k, total: r.total, breakfast: false, free: false });
    o.total = Math.min(o.total, r.total);
    o.breakfast = o.breakfast || isBreakfast(r.board);
    o.free = o.free || r.refundable;
  });
  const rooms = Object.values(byRoom).sort((a, b) => a.total - b.total);
  const facText = [...(h.facilities || []), ...(h.food_drink ? Object.keys(h.food_drink).filter((k) => h.food_drink[k] === true) : [])].join(' | ');
  const lat = Number(h.latitude);
  const lng = Number(h.longitude);
  const cats = {};
  (h.categories || []).forEach((c) => { cats[c.name] = Number(c.rating); });
  return {
    name: h.name,
    stars: Number(h.stars) || 0,
    rating: Number(h.rating) || 0,
    reviews: Number(h.review_count) || 0,
    type: h.hotel_type || '',
    city: h.city || '',
    beach: lat && lng ? nearestPlace(lat, lng, GOA_BEACHES) : null,
    night: cheapest ? Math.round(cheapest.total / nights) : 0,
    total: cheapest ? cheapest.total : 0,
    tax: cheapest ? taxAtHotelText(cheapest.tax_at_hotel, cheapest.total, nights, '/night') : '',
    cheapestRoom: cheapest ? String(cheapest.name || '').split(/\s[-\u2013\u2014]\s/)[0] : '',
    cheapestBoard: cheapest ? cheapest.board : '',
    bfNight: bf ? Math.round(bf.total / nights) : 0,
    freeNight: free ? Math.round(free.total / nights) : 0,
    freeUntil: free ? free.free_cancel_until : '',
    rooms,
    fac: FACILITIES.map(([, re]) => re.test(facText)),
    cats,
    checkin: h.checkin_time || '',
    checkout: h.checkout_time || '',
    pets: h.pets_allowed,
    kids: h.child_allowed,
  };
}

/**
 * Side-by-side comparison of saved stays for the dates being searched: price (cheapest, with breakfast,
 * with free cancellation), room types with prices, guest rating and topic scores, nearest beach,
 * facilities, check-in/out and rules. Best value in a row is marked. Data is fetched fresh, never stored.
 */
export default function WishCompare({ stays, query, onOpen, onClose }) {
  useScrollLock(true, 'hotel-compare');
  const [data, setData] = useState({}); // id -> { loading, error, s }
  const nights = Math.max(1, Math.round((new Date(`${query.checkout}T00:00:00`) - new Date(`${query.checkin}T00:00:00`)) / 86400000) || 1);

  useEffect(() => {
    let off = false;
    setData(Object.fromEntries(stays.map((h) => [h.id, { loading: true }])));
    stays.forEach((h) => {
      api.liteapiHotel({
        hotel_id: h.id, checkin: query.checkin, checkout: query.checkout, adults: query.adults,
        rooms: query.rooms || 1, children: query.children || [],
      }).then((res) => {
        if (off) return;
        setData((old) => ({
          ...old,
          [h.id]: res && res.success ? { s: summarise(res, nights) } : { error: (res && res.error) || 'Could not load this stay.' },
        }));
      });
    });
    return () => { off = true; };
  }, [stays.map((h) => h.id).join(','), query.checkin, query.checkout, query.adults, query.rooms, (query.children || []).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ready = stays.map((h) => (data[h.id] && data[h.id].s) || null);
  const best = (vals, low) => {
    const nums = vals.map((v, i) => [v, i]).filter(([v]) => v > 0);
    if (nums.length < 2) return -1;
    return nums.reduce((a, b) => ((low ? b[0] < a[0] : b[0] > a[0]) ? b : a))[1];
  };
  const bestPrice = best(ready.map((s) => (s ? s.night : 0)), true);
  const bestRating = best(ready.map((s) => (s ? s.rating : 0)), false);
  const bestBeach = best(ready.map((s) => (s && s.beach ? 1000 - s.beach.km : 0)), false);
  const topics = TOPICS.filter((t) => ready.some((s) => s && s.cats[t] > 0));

  const cell = (h, fn) => {
    const st = data[h.id] || {};
    if (st.error) return <span className="wgc-no">{st.error}</span>;
    // Not loaded yet (also the very first draw, before the requests start): never read an empty stay.
    if (!st.s) return <span className="wgc-load"><Loader2 size={14} className="la-spin" /> Loading…</span>;
    return fn(st.s);
  };

  return createPortal(
    <div className="wgc" role="dialog" aria-modal="true" aria-label="Compare saved stays">
      <div className="wgc-head">
        <div>
          <b>Compare stays</b>
          <small>{shortDate(query.checkin)} – {shortDate(query.checkout)} · {nights} night{nights > 1 ? 's' : ''} · {query.adults} adult{query.adults > 1 ? 's' : ''}{(query.rooms || 1) > 1 ? ` · ${query.rooms} rooms` : ''} · today&apos;s prices</small>
        </div>
        <button type="button" className="wgg-iconbtn" onClick={onClose} aria-label="Close comparison"><X size={18} /></button>
      </div>
      <div className="wgc-body">
        <table className="wgc-tbl" style={{ '--n': stays.length }}>
          <thead>
            <tr>
              <th scope="col" className="wgc-corner"><span>{stays.length} stays</span><small>Best in each row is marked</small></th>
              {stays.map((h) => (
                <th key={h.id} scope="col" className="wgc-hotel">
                  <div className="ph">{h.photo ? <Thumb src={h.photo} w={420} alt="" loading="lazy" onFail={(e) => { e.currentTarget.style.display = 'none'; }} /> : <ImageOff size={22} />}</div>
                  <b>{h.name}</b>
                  {h.stars > 0 && <span className="st">{Array.from({ length: Math.min(5, h.stars) }).map((_, k) => <Star key={k} size={11} fill="currentColor" />)}</span>}
                  {h.address && <small><MapPin size={11} /> {h.address}</small>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="wgc-sec"><th colSpan={stays.length + 1}>Price for your dates</th></tr>
            <Row label="Lowest price" cls="wgc-price">
              {stays.map((h, i) => <td key={h.id} className={i === bestPrice ? 'best' : ''}>{cell(h, (s) => (s.night ? (
                <>
                  {i === bestPrice && <em className="tag"><Trophy size={11} /> Lowest price</em>}
                  <b className="big">{money(s.night, 'INR')}</b><small>per night · {money(s.total, 'INR')} total</small>
                  {s.tax && <small className="wghd-tax">{s.tax}</small>}
                  <small className="mut">{s.cheapestRoom}{s.cheapestBoard ? ` · ${s.cheapestBoard}` : ''}</small>
                </>
              ) : <span className="wgc-no">Sold out for these dates</span>))}</td>)}
            </Row>
            <Row label="With breakfast">
              {stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.bfNight ? <><Coffee size={13} /> {money(s.bfNight, 'INR')} <small>/ night</small></> : <span className="wgc-no">Not offered</span>))}</td>)}
            </Row>
            <Row label="With free cancellation">
              {stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.freeNight ? <><ShieldCheck size={13} /> {money(s.freeNight, 'INR')} <small>/ night</small>{s.freeUntil && <small className="mut">free till {shortDate(String(s.freeUntil).slice(0, 10))}</small>}</> : <span className="wgc-no">Non-refundable only</span>))}</td>)}
            </Row>
            <Row label="Room options">
              {stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.rooms.length ? (
                <ul className="wgc-rooms">
                  {s.rooms.slice(0, 5).map((r) => (
                    <li key={r.name}><span>{r.name}</span><b>{money(Math.round(r.total / nights), 'INR')}</b>
                      <i>{r.breakfast && <Coffee size={11} aria-label="breakfast option" />}{r.free && <ShieldCheck size={11} aria-label="free cancellation option" />}</i></li>
                  ))}
                  {s.rooms.length > 5 && <li className="more">+{s.rooms.length - 5} more room types</li>}
                </ul>
              ) : <span className="wgc-no">No rooms left</span>))}</td>)}
            </Row>

            <tr className="wgc-sec"><th colSpan={stays.length + 1}>Guest rating</th></tr>
            <Row label="Overall">
              {stays.map((h, i) => <td key={h.id} className={i === bestRating ? 'best' : ''}>{cell(h, (s) => (s.rating ? (
                <>{i === bestRating && <em className="tag"><Trophy size={11} /> Top rated</em>}<span className="sc">{s.rating.toFixed(1)}</span> <b>{rateWord(s.rating)}</b> <small>({s.reviews.toLocaleString('en-IN')} reviews)</small></>
              ) : <span className="wgc-no">No rating yet</span>))}</td>)}
            </Row>
            {topics.map((t) => {
              const bi = best(ready.map((s) => (s && s.cats[t]) || 0), false);
              return (
                <Row key={t} label={t}>
                  {stays.map((h, i) => <td key={h.id} className={i === bi ? 'best' : ''}>{cell(h, (s) => (s.cats[t] ? (
                    <span className="wgc-bar"><i><em style={{ width: `${Math.min(100, s.cats[t] * 10)}%` }} /></i><b>{s.cats[t].toFixed(1)}</b></span>
                  ) : <span className="wgc-no">—</span>))}</td>)}
                </Row>
              );
            })}

            <tr className="wgc-sec"><th colSpan={stays.length + 1}>Location</th></tr>
            <Row label="Area">{stays.map((h) => <td key={h.id}>{cell(h, (s) => h.address || s.city || '—')}</td>)}</Row>
            <Row label="Nearest beach">
              {stays.map((h, i) => <td key={h.id} className={i === bestBeach ? 'best' : ''}>{cell(h, (s) => (s.beach ? <>{formatDistance(s.beach.km)} from {s.beach.name}</> : '—'))}</td>)}
            </Row>
            <Row label="Property type">{stays.map((h) => <td key={h.id}>{cell(h, (s) => s.type || '—')}</td>)}</Row>

            <tr className="wgc-sec"><th colSpan={stays.length + 1}>Facilities</th></tr>
            {FACILITIES.map(([label], fi) => (
              <Row key={label} label={label}>
                {stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.fac[fi] ? <span className="wgc-yes"><Check size={15} /> Yes</span> : <span className="wgc-no">—</span>))}</td>)}
              </Row>
            ))}

            <tr className="wgc-sec"><th colSpan={stays.length + 1}>Rules</th></tr>
            <Row label="Check-in / out">{stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.checkin || s.checkout ? `${s.checkin || '—'} / ${s.checkout || '—'}` : '—'))}</td>)}</Row>
            <Row label="Children">{stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.kids == null ? '—' : s.kids ? 'Allowed' : 'Not allowed'))}</td>)}</Row>
            <Row label="Pets">{stays.map((h) => <td key={h.id}>{cell(h, (s) => (s.pets == null ? '—' : s.pets ? 'Allowed' : 'Not allowed'))}</td>)}</Row>

            <tr className="wgc-go">
              <th scope="row" />
              {stays.map((h) => <td key={h.id}><button type="button" className="wgw-see" onClick={() => onOpen(h)}>VIEW ROOMS</button></td>)}
            </tr>
          </tbody>
        </table>
        <p className="wgc-note">Prices are live for your dates and can change. &ldquo;—&rdquo; means the hotel has not listed it. Distances are straight-line.</p>
      </div>
    </div>,
    document.body
  );
}
