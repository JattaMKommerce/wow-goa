import React, { Suspense, lazy, useMemo, useState } from 'react';
import { ChevronRight, ExternalLink, MapPin, Search, Sparkles, Umbrella } from 'lucide-react';
import { GOA_LANDMARKS, GOA_TRANSPORT, distanceKm, formatDistance } from '../../../data/goaPlaces';
import { money } from '../../hotelbeds/hotelbedsUi';

const HotelSpotMap = lazy(() => import('./HotelSpotMap'));
const KIND_LABEL = { beach: 'Beach', history: 'Fort / Heritage', market: 'Market', airport: 'Airport', train: 'Railway station', bus: 'Bus stand' };
const FIRST = 8;      // rows shown before "Show more"
const NEAR_KM = 3;    // "Nearby hotels" on the map: stays within this distance
const NEAR_MAX = 25;

const kmText = (km) => (km < 1 ? `${Math.max(100, Math.round(km * 10) * 100)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);

/**
 * Hotel page "Location": address, nearest beach, what guests said about the location (Nuitee review topic),
 * Key Landmarks / Transport lists with distances (tick to show on the map), and nearby stays on the map.
 * Distances are straight-line estimates, not road distance.
 */
export default function HotelLocation({ hotel, geo, nearbyPool = [], nights = 1, onOpenHotel }) {
  const lat = Number(hotel.latitude);
  const lng = Number(hotel.longitude);
  const hasMap = !!(lat && lng);
  const [tab, setTab] = useState('landmarks');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);   // names of ticked places
  const [focus, setFocus] = useState('');
  const [more, setMore] = useState(false);
  const [showNear, setShowNear] = useState(false);

  const withKm = (list) => (hasMap ? list.map((p) => ({ ...p, km: distanceKm(lat, lng, p.lat, p.lng) })).sort((a, b) => a.km - b.km) : []);
  const lists = useMemo(() => ({ landmarks: withKm(GOA_LANDMARKS), transport: withKm(GOA_TRANSPORT) }), [lat, lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = q.trim().toLowerCase();
  // A search looks in both tabs; otherwise the open tab is shown.
  const rows = needle
    ? [...lists.landmarks, ...lists.transport].filter((p) => p.name.toLowerCase().includes(needle) || (KIND_LABEL[p.kind] || '').toLowerCase().includes(needle)).sort((a, b) => a.km - b.km)
    : lists[tab];
  const shown = needle || more ? rows : rows.slice(0, FIRST);
  const all = [...lists.landmarks, ...lists.transport];
  const spots = useMemo(() => all.filter((p) => picked.includes(p.name)), [picked, lists]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (name) => setPicked((v) => (v.includes(name) ? v.filter((x) => x !== name) : [...v, name]));
  const show = (name) => { setPicked((v) => (v.includes(name) ? v : [...v, name])); setFocus(''); setTimeout(() => setFocus(name), 0); };

  const near = useMemo(() => {
    if (!showNear || !hasMap) return [];
    return (nearbyPool || [])
      .filter((h) => h.id !== hotel.id && Number(h.latitude) && Number(h.longitude))
      .map((h) => ({ h, km: distanceKm(lat, lng, Number(h.latitude), Number(h.longitude)) }))
      .filter((x) => x.km <= NEAR_KM)
      .sort((a, b) => a.km - b.km)
      .slice(0, NEAR_MAX)
      .map(({ h }) => ({
        id: h.id, name: h.name, lat: Number(h.latitude), lng: Number(h.longitude),
        label: h.min_total ? money(Math.round(h.min_total / Math.max(1, nights)), 'INR') : (h.name || '').slice(0, 18),
      }));
  }, [showNear, nearbyPool, hotel.id, lat, lng, nights, hasMap]);
  const nearCount = useMemo(() => (hasMap ? (nearbyPool || []).filter((h) => h.id !== hotel.id && Number(h.latitude)
    && distanceKm(lat, lng, Number(h.latitude), Number(h.longitude)) <= NEAR_KM).length : 0), [nearbyPool, hotel.id, lat, lng, hasMap]);

  const locCat = (hotel.categories || []).find((c) => /location/i.test(c.name || ''));
  const openNear = (id) => { const h = (nearbyPool || []).find((x) => x.id === id); if (h && onOpenHotel) onOpenHotel(h); };

  return (
    <div className="wghd-locx">
      <div className="wghd-locx-top">
        {(hotel.address || hotel.city) && <p><MapPin size={15} /> <span><b>Address:</b> {[hotel.address, hotel.city, hotel.zip].filter(Boolean).join(', ')}</span></p>}
        {geo && geo.beach && <p><Umbrella size={15} /> <span>{formatDistance(geo.beach.km)} from {geo.beach.name}</span></p>}
        {locCat && (
          <div className="wghd-locx-said">
            <span className="ic"><Sparkles size={20} /></span>
            <div>
              <b>What guests said</b>
              <p>Location rated <strong>{Number(locCat.rating).toFixed(1)}</strong>/10 by guests{locCat.description ? `. ${locCat.description}` : ''}</p>
            </div>
          </div>
        )}
      </div>

      {hasMap ? (
        <div className="wghd-locx-body">
          <div className="wghd-locx-side">
            <label className="wghd-locx-search">
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a beach, fort, market, airport…" aria-label="Search distance from a place in Goa" />
              <Search size={17} />
            </label>
            {!needle && (
              <div className="wghd-locx-tabs" role="tablist" aria-label="Places">
                {[['landmarks', 'Key Landmarks'], ['transport', 'Transport']].map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setMore(false); }}>{l}</button>
                ))}
              </div>
            )}
            <ul className="wghd-locx-list">
              {shown.map((p) => (
                <li key={p.name}>
                  <label>
                    <input type="checkbox" className="form-check-input m-0" checked={picked.includes(p.name)} onChange={() => toggle(p.name)} />
                    <span><b>{p.name}</b><small>{KIND_LABEL[p.kind]}</small></span>
                  </label>
                  <em>{kmText(p.km)}</em>
                  <button type="button" aria-label={`Show ${p.name} on the map`} onClick={() => show(p.name)}><ChevronRight size={18} /></button>
                </li>
              ))}
              {shown.length === 0 && <li className="none">No place found. Try a beach, fort, market or station name.</li>}
            </ul>
            {!needle && rows.length > FIRST && (
              <button type="button" className="wghd-link" onClick={() => setMore((v) => !v)}>{more ? 'Show less' : `Show all ${rows.length}`}</button>
            )}
            <p className="wghd-locx-note">Straight-line distance. The road distance is usually longer.</p>
          </div>

          <div className="wghd-locx-map">
            <Suspense fallback={<div className="wghd-map d-flex align-items-center justify-content-center text-muted small">Loading map…</div>}>
              <HotelSpotMap lat={lat} lng={lng} name={hotel.name} spots={spots} hotels={near} focus={focus} onHotel={openNear} />
            </Suspense>
            {nearCount > 0 && (
              <label className="wghd-locx-near">
                <input type="checkbox" className="form-check-input m-0" checked={showNear} onChange={(e) => setShowNear(e.target.checked)} />
                Nearby Hotels <small>({Math.min(nearCount, NEAR_MAX)})</small>
              </label>
            )}
            <a className="wghd-locx-gmaps" href={`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`} target="_blank" rel="noopener noreferrer">
              Open in Google Maps <ExternalLink size={13} />
            </a>
          </div>
        </div>
      ) : <div className="wghd-map d-flex align-items-center justify-content-center text-muted small">Map location not available.</div>}
    </div>
  );
}
