import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, MapPin, Star, X } from 'lucide-react';

/** "Top attractions in Goa": photo cards that scroll sideways; a click shows the tours that go there. */
export function AttractionStrip({ list, onPick }) {
  const row = useRef(null);
  if (!list || !list.length) return null;
  const go = (dir) => { if (row.current) row.current.scrollBy({ left: dir * row.current.clientWidth * 0.8, behavior: 'smooth' }); };
  return (
    <div className="wgxa">
      <div className="wgxa-head">
        <b>Top attractions in Goa</b>
        <span>Pick a place to see every tour that goes there</span>
        <div className="wgxa-nav">
          <button type="button" onClick={() => go(-1)} aria-label="Scroll left"><ChevronLeft size={18} /></button>
          <button type="button" onClick={() => go(1)} aria-label="Scroll right"><ChevronRight size={18} /></button>
        </div>
      </div>
      <div className="wgxa-row" ref={row}>
        {list.map((a) => (
          <button key={a.id} type="button" className="wgxa-card" onClick={() => onPick(a)} title={a.full_name}>
            <span className="wgxa-ph">
              {a.photo ? <img src={a.photo} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
              <em>{a.count} tour{a.count === 1 ? '' : 's'}</em>
            </span>
            <span className="wgxa-nm">{a.name}</span>
            <span className="wgxa-meta">
              {a.rating > 0 ? <><Star size={12} fill="currentColor" className="wgx-star" /> {a.rating.toFixed(1)} <small>({a.reviews.toLocaleString('en-IN')})</small></> : <small>New</small>}
              {a.city && <small> · {a.city}</small>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The chosen attraction above its tours: photo, rating, where it is, map link and "Show all tours". */
export function AttractionHead({ a, total, onClear }) {
  if (!a) return null;
  return (
    <div className="wgxah">
      {a.photo && <img src={a.photo} alt="" />}
      <div className="wgxah-in">
        <small>Attraction</small>
        <h3>{a.full_name || a.name}</h3>
        <div className="wgxah-meta">
          {a.rating > 0 && <span><Star size={14} fill="currentColor" className="wgx-star" /> <b>{a.rating.toFixed(1)}</b> ({a.reviews.toLocaleString('en-IN')} reviews)</span>}
          {a.city && <span><MapPin size={14} /> {a.city}, Goa</span>}
          {a.free && <span className="ok">Free to visit</span>}
          <span><b>{total}</b> tour{total === 1 ? '' : 's'} go here</span>
        </div>
        <div className="wgxah-acts">
          {a.map && <a href={a.map} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Open in Google Maps</a>}
          <button type="button" onClick={onClear}><X size={14} /> Show all tours</button>
        </div>
      </div>
    </div>
  );
}
