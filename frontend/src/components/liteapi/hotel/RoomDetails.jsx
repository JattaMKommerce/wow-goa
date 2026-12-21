import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { BedDouble, Check, ChevronLeft, ChevronRight, Eye, Maximize2, Ruler, Users, X } from 'lucide-react';
import { PhotoViewer } from './HotelGallery';
import Thumb from './Thumb';

// Nuitee gives room amenities as one flat list. We sort them into groups by keyword (first match wins).
const AMENITY_GROUPS = [
  ['Bathroom', /bath|shower|toilet|bidet|towel|toiletr|hairdryer|hair dryer|slipper|robe/i],
  ['Beds & Blanket', /bed|linen|pillow|blanket|sofa ?bed|mattress|crib|cot\b/i],
  ['Kitchen & Appliances', /kitchen|fridge|refrigerator|microwave|kettle|coffee|tea|minibar|mini-bar|stove|oven|toaster|dishwasher|cookware|dining|electric kettle|water/i],
  ['Media & Technology', /tv|television|cable|satellite|wi-?fi|internet|phone|telephone|radio|streaming|netflix|usb|socket|laptop|computer|ipod|dvd|cd player/i],
  ['Safety & Security', /safe|smoke|alarm|fire|extinguisher|security|key card|lock|cctv/i],
  ['Room Features', /air ?condition|heating|fan|balcony|terrace|view|desk|wardrobe|closet|sofa|seating|iron|soundproof|window|floor|carpet|private entrance|patio|garden|pool|hot tub|jacuzzi|blackout/i],
  ['Basic Facilities', /housekeeping|cleaning|wake|room service|daily|non-smoking|smoking|laundry|clothes/i],
];
const VIEW_RE = /\b(sea|ocean|beach|pool|garden|city|river|lake|mountain|hill|lagoon|courtyard|park|golf|forest|backwater)[\s-]*(facing|view)|(\w+)\s+view\b/i;
const FIRST = 6; // amenities shown per group before "+N More"

function roomView(name) {
  const m = String(name || '').match(VIEW_RE);
  if (!m) return '';
  const word = (m[1] || m[3] || '').toLowerCase();
  if (!word || ['no', 'with', 'partial', 'a'].includes(word)) return '';
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} view`;
}

function groupAmenities(list) {
  const by = {};
  (list || []).forEach((a) => {
    const g = AMENITY_GROUPS.find(([, re]) => re.test(a));
    const k = g ? g[0] : 'Other';
    (by[k] = by[k] || []).push(a);
  });
  return [...AMENITY_GROUPS.map(([k]) => k), 'Other'].filter((k) => by[k]).map((k) => ({ label: k, items: by[k] }));
}

function AmenityGroup({ label, items }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <div className="wgrd-ag">
      <h5>{label}</h5>
      <ul>{shown.map((a) => <li key={a}><Check size={13} /> {a}</li>)}</ul>
      {items.length > FIRST && (
        <button type="button" className="wgrd-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : `+${items.length - FIRST} More`}
        </button>
      )}
    </div>
  );
}

/** White "More details" box for one room type: photo slider, room facts, description, grouped amenities. */
export default function RoomDetails({ room, hotelName, onClose, onSelect }) {
  const photos = room.photos || [];
  const [i, setI] = useState(0);
  const [big, setBig] = useState(false);
  const groups = useMemo(() => groupAmenities(room.amenities), [room.amenities]);
  const view = room.view || roomView(room.name);
  const adults = room.max_adults || room.max_occupancy;
  const n = photos.length;
  const go = (d) => setI((x) => (x + d + n) % n);

  useEffect(() => {
    const onKey = (e) => {
      if (big) return;
      if (e.key === 'Escape') onClose();
      if (n > 1 && e.key === 'ArrowRight') go(1);
      if (n > 1 && e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return createPortal(
    <div className="wghd-pop wgrd" role="dialog" aria-modal="true" aria-label={room.name} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box">
        <div className="h">
          <div className="wgrd-t"><b>{room.name}</b>{hotelName && <small>{hotelName}</small>}</div>
          <button type="button" className="wgg-iconbtn" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="b">
          {n > 0 && (
            <div className="wgrd-slide">
              <Thumb key={photos[i]} src={photos[i]} w={1300} alt={`${room.name} photo ${i + 1}`} onClick={() => setBig(true)} />
              {n > 1 && <button type="button" className="wgrd-nav l" onClick={() => go(-1)} aria-label="Previous photo"><ChevronLeft size={22} /></button>}
              {n > 1 && <button type="button" className="wgrd-nav r" onClick={() => go(1)} aria-label="Next photo"><ChevronRight size={22} /></button>}
              <span className="wgrd-count">{i + 1} / {n}</span>
              <button type="button" className="wgrd-zoom" onClick={() => setBig(true)} aria-label="View photo full screen"><Maximize2 size={15} /></button>
            </div>
          )}
          {n > 1 && (
            <div className="wgrd-thumbs">
              {photos.map((u, k) => (
                <button key={`${u}-${k}`} type="button" className={k === i ? 'on' : ''} onClick={() => setI(k)} aria-label={`Photo ${k + 1}`} aria-current={k === i}>
                  <Thumb src={u} w={160} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}

          {(room.size || view || (room.beds && room.beds.length) || adults) ? (
            <ul className="wgrd-facts">
              {room.size && <li><Ruler size={16} /><span><small>Room size</small>{room.size}</span></li>}
              {view && <li><Eye size={16} /><span><small>View</small>{view}</span></li>}
              {room.beds && room.beds.length > 0 && <li><BedDouble size={16} /><span><small>Beds</small>{room.beds.join(', ')}</span></li>}
              {adults ? <li><Users size={16} /><span><small>Sleeps</small>Max {adults} adults</span></li> : null}
            </ul>
          ) : null}

          {room.description && (
            <>
              <h4>About this room</h4>
              <p className="wghd-pre">{room.description}</p>
            </>
          )}

          {groups.length > 0 && (
            <>
              <h4>Room Amenities</h4>
              <div className="wgrd-amen">{groups.map((g) => <AmenityGroup key={g.label} label={g.label} items={g.items} />)}</div>
            </>
          )}
          {!room.description && !groups.length && <p className="wgrd-empty">The hotel has not shared more details for this room.</p>}
        </div>
        {onSelect && (
          <div className="wgrd-foot">
            <button type="button" className="wgg-select" onClick={onSelect}>SELECT ROOM</button>
          </div>
        )}
      </div>
      {big && n > 0 && (
        <PhotoViewer title={hotelName || room.name} label={room.name} photos={photos} index={i} onIndex={setI} onClose={() => setBig(false)} />
      )}
    </div>,
    document.body
  );
}
