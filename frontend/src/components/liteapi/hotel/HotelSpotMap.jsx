import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/** One hotel on a small map (hotel details page, "Location"). Map tiles: OpenStreetMap. */
export default function HotelSpotMap({ lat, lng, name }) {
  const box = useRef(null);
  useEffect(() => {
    if (!box.current || !Number(lat) || !Number(lng)) return undefined;
    const map = L.map(box.current, { scrollWheelZoom: false, attributionControl: true }).setView([lat, lng], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(map);
    const pin = L.divIcon({ className: 'wghd-pin', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 30] });
    const m = L.marker([lat, lng], { icon: pin, title: name || 'Hotel', alt: name || 'Hotel' }).addTo(map);
    const label = document.createElement('b');
    label.textContent = name || 'Hotel'; // API text: never as HTML
    m.bindTooltip(label, { direction: 'top', offset: [0, -28], permanent: true, className: 'wghd-pin-tip' });
    const t = setTimeout(() => map.invalidateSize(), 120);
    return () => { clearTimeout(t); map.remove(); };
  }, [lat, lng, name]);
  return <div ref={box} className="wghd-map" role="img" aria-label={`Map: ${name || 'hotel'} location`} />;
}
