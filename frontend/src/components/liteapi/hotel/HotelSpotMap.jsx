import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const KIND_ICON = { beach: '🏖', history: '🏰', market: '🛍', airport: '✈', train: '🚆', bus: '🚌' };

/**
 * One hotel on a small map (hotel details page, "Location"). Map tiles: OpenStreetMap.
 * spots  = places ticked in the list ({ name, lat, lng, kind, km }), shown as small pins with their distance.
 * hotels = nearby stays ({ id, name, lat, lng, label }), shown as price tags; a click calls onHotel(id).
 * focus  = name of a spot to bring into view together with the hotel.
 */
export default function HotelSpotMap({ lat, lng, name, spots = [], hotels = [], focus = '', onHotel }) {
  const box = useRef(null);
  const mapRef = useRef(null);
  const spotLayer = useRef(null);
  const hotelLayer = useRef(null);
  const onHotelRef = useRef(onHotel);
  onHotelRef.current = onHotel;

  useEffect(() => {
    if (!box.current || !Number(lat) || !Number(lng)) return undefined;
    const map = L.map(box.current, { scrollWheelZoom: false, attributionControl: true }).setView([lat, lng], 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(map);
    hotelLayer.current = L.layerGroup().addTo(map);
    spotLayer.current = L.layerGroup().addTo(map);
    const pin = L.divIcon({ className: 'wghd-pin', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 30] });
    const m = L.marker([lat, lng], { icon: pin, title: name || 'Hotel', alt: name || 'Hotel', zIndexOffset: 1000 }).addTo(map);
    const label = document.createElement('b');
    label.textContent = name || 'Hotel'; // API text: never as HTML
    m.bindTooltip(label, { direction: 'top', offset: [0, -28], permanent: true, className: 'wghd-pin-tip' });
    mapRef.current = map;
    const t = setTimeout(() => map.invalidateSize(), 120);
    return () => { clearTimeout(t); map.remove(); mapRef.current = null; };
  }, [lat, lng, name]);

  // Ticked places
  useEffect(() => {
    const map = mapRef.current;
    const layer = spotLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    spots.forEach((s) => {
      const icon = L.divIcon({ className: 'wghd-spot', html: `<span>${KIND_ICON[s.kind] || '📍'}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] });
      const mk = L.marker([s.lat, s.lng], { icon, title: s.name, alt: s.name }).addTo(layer);
      const tip = document.createElement('span');
      tip.textContent = s.km != null ? `${s.name} · ${s.km < 1 ? `${Math.round(s.km * 1000)} m` : `${s.km.toFixed(1)} km`}` : s.name;
      mk.bindTooltip(tip, { direction: 'top', offset: [0, -12], permanent: true, className: 'wghd-spot-tip' });
      L.polyline([[lat, lng], [s.lat, s.lng]], { color: '#0E7490', weight: 2, opacity: 0.6, dashArray: '5 6' }).addTo(layer);
    });
    if (spots.length) {
      const b = L.latLngBounds([[lat, lng], ...spots.map((s) => [s.lat, s.lng])]);
      map.fitBounds(b, { padding: [40, 40], maxZoom: 15 });
    }
  }, [spots, lat, lng]);

  // Bring one place into view
  useEffect(() => {
    const map = mapRef.current;
    const s = spots.find((x) => x.name === focus);
    if (!map || !s) return;
    map.fitBounds(L.latLngBounds([[lat, lng], [s.lat, s.lng]]), { padding: [50, 50], maxZoom: 15 });
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nearby stays
  useEffect(() => {
    const map = mapRef.current;
    const layer = hotelLayer.current;
    if (!map || !layer) return;
    layer.clearLayers();
    hotels.forEach((h) => {
      const el = document.createElement('span');
      el.textContent = h.label || '•'; // API text: never as HTML
      const icon = L.divIcon({ className: 'wghd-near', html: el.outerHTML, iconSize: null, iconAnchor: [0, 0] });
      const mk = L.marker([h.lat, h.lng], { icon, title: h.name, alt: h.name, keyboard: true }).addTo(layer);
      const tip = document.createElement('span');
      tip.textContent = h.name;
      mk.bindTooltip(tip, { direction: 'top', offset: [20, -4] });
      mk.on('click', () => { if (onHotelRef.current) onHotelRef.current(h.id); });
    });
    if (hotels.length && !spots.length) {
      map.fitBounds(L.latLngBounds([[lat, lng], ...hotels.map((h) => [h.lat, h.lng])]), { padding: [40, 40], maxZoom: 15 });
    }
  }, [hotels, lat, lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={box} className="wghd-map" role="img" aria-label={`Map: ${name || 'hotel'} location`} />;
}
