import React, { useEffect, useRef } from 'react';
import { Pencil, X } from 'lucide-react';
import { SERVICES } from '../flight/FlightResultsBar';
import '../flight/flightResultsHeader.css';
import './hotelResultsHeader.css';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : `${WEEKDAY[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`; };
const nightsOf = (a, b) => Math.max(1, Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000) || 1);

/**
 * The middle of the compact header on the hotel results page (same look as the flight results header):
 * computers show the WOW GOA service icons (the full hotel search stays open under the header);
 * phones show the search in one short line and "Modify Search".
 */
export default function HotelResultsBar({ area, checkin, checkout, adults, rooms = 1, kids = [], modifyOpen, onModify, onNavigate, current = 'hotels', fields, mini }) {
  // The header height: the Modify Search panel opens just under it.
  const ref = useRef(null);
  useEffect(() => {
    const nav = ref.current && ref.current.closest('nav');
    if (!nav) return undefined;
    const set = () => document.documentElement.style.setProperty('--wgfh-h', `${Math.round(nav.getBoundingClientRect().height)}px`);
    set();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null;
    if (ro) ro.observe(nav);
    window.addEventListener('resize', set);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', set); };
  }, []);

  // Like a travel site's results page: on computers, once the page is scrolled the top menu slides away and the
  // hotel search bar stays pinned at the top (dates and guests can be changed anywhere on the page).
  // --wght-stick = height of what is pinned at the top, so the hotel page tabs and "jump to" sit under it.
  useEffect(() => {
    const nav = ref.current && ref.current.closest('nav');
    const root = document.documentElement;
    const body = document.body;
    body.classList.add('wg-ht-mode');
    let pinned = false;
    let frame = 0;
    const update = () => {
      frame = 0;
      const bar = document.querySelector('.wg-ht-modify');
      const navH = nav ? Math.round(nav.getBoundingClientRect().height) : 64;
      const wide = window.innerWidth >= 900 && bar && bar.offsetHeight > 0;
      const barH = wide ? bar.offsetHeight : 0;
      const next = Boolean(wide) && window.scrollY > navH + 24;
      if (next !== pinned) { pinned = next; body.classList.toggle('wg-ht-pinned', pinned); }
      root.style.setProperty('--wght-stick', `${(pinned ? 0 : navH) + barH}px`);
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    const bar = document.querySelector('.wg-ht-modify');
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
    if (ro && bar) ro.observe(bar);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (ro) ro.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      body.classList.remove('wg-ht-mode', 'wg-ht-pinned');
      root.style.removeProperty('--wght-stick');
    };
  }, []);

  const where = String(area || '').trim() || 'All of Goa';
  const nights = nightsOf(checkin, checkout);
  const n = Number(adults) || 2;
  const rm = Number(rooms) || 1;
  const c = (kids || []).length;
  const kidsWord = c ? `, ${c} Child${c > 1 ? 'ren' : ''}` : '';

  return (
    <div className="wgfh" ref={ref}>
      {onNavigate && (
        <nav className="wgfh-services" aria-label="WOW GOA services">
          {SERVICES.map(([id, label, Icon]) => (
            <button type="button" key={id} title={label} className={id === current ? 'on' : ''} aria-current={id === current ? 'page' : undefined}
              onClick={() => { if (id === 'home' || id === 'fixed-departures') { window.location.assign(id === 'home' ? '/' : '/fixed-departures'); return; } if (id !== current) { onNavigate(id); window.scrollTo({ top: 0 }); } }}>
              <Icon size={20} /><span>{label}</span>
            </button>
          ))}
        </nav>
      )}
      {fields ? (
        // Another service (Sightseeing & Activities) shows its own search in the same bar.
        <button type="button" className="wgfh-fields" onClick={onModify} aria-label="Modify search" aria-expanded={modifyOpen}>
          {fields.map(([label, value], i) => <span key={label} className={`wgfh-f${i === fields.length - 1 ? ' trav' : ''}`}><small>{label}</small><b>{value}</b></span>)}
          <span className="wgfh-mini"><b>{fields[0][1]}</b><span>{mini}</span></span>
        </button>
      ) : (
      <button type="button" className="wgfh-fields" onClick={onModify} aria-label="Modify search" aria-expanded={modifyOpen}>
        <span className="wgfh-f"><small>Where</small><b>{where}</b></span>
        <span className="wgfh-f"><small>Check-in</small><b>{shortDate(checkin)}</b></span>
        <span className="wgfh-f"><small>Check-out</small><b>{shortDate(checkout)}</b></span>
        <span className="wgfh-f trav"><small>Guests</small><b>{rm} Room{rm > 1 ? 's' : ''}, {n} Adult{n > 1 ? 's' : ''}{kidsWord}</b></span>
        {/* phones: one short line */}
        <span className="wgfh-mini">
          <b>{where}</b>
          <span>{shortDate(checkin)} – {shortDate(checkout)} · {nights} night{nights > 1 ? 's' : ''} · {rm > 1 ? `${rm} rooms, ` : ''}{n} adult{n > 1 ? 's' : ''}{c ? `, ${c} child${c > 1 ? 'ren' : ''}` : ''}</span>
        </span>
      </button>
      )}
      <button type="button" className={`wgfh-modify${modifyOpen ? ' on' : ''}`} onClick={onModify} aria-expanded={modifyOpen}>
        {modifyOpen ? <X size={15} /> : <Pencil size={14} />}
        <span>{modifyOpen ? 'Close' : 'Modify Search'}</span>
      </button>
    </div>
  );
}
