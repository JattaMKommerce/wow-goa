import { showInr } from '../../../utils/displayCurrency';
import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './hotel.css';

const GOA_CENTER = [15.4, 73.95];
const inr = (n) => showInr(n, { approx: false });

// Popup card, built from DOM nodes (hotel names and addresses come from the API: never put in as HTML).
function popupCard(h, price, priceLabel, onOpen) {
  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  const card = el('div', 'wgh-pop');
  if (h.photo) {
    const img = el('img', 'wgh-pop-img');
    img.src = h.photo; img.alt = ''; img.loading = 'lazy';
    img.onerror = () => img.remove();
    card.appendChild(img);
  }
  const body = el('div', 'wgh-pop-body');
  if (h.stars > 0) body.appendChild(el('div', 'wgh-pop-stars', '★'.repeat(Math.min(5, h.stars))));
  body.appendChild(el('div', 'wgh-pop-name', h.name || 'Hotel'));
  const where = [h.area, h.district].filter(Boolean).join(' · ');
  if (where) body.appendChild(el('div', 'wgh-pop-area', where));
  if (h.rating) body.appendChild(el('div', 'wgh-pop-rate', `${Number(h.rating).toFixed(1)}${h.review_count ? ` · ${h.review_count} reviews` : ''}`));
  const row = el('div', 'wgh-pop-row');
  row.appendChild(el('div', 'wgh-pop-price', price ? `${inr(price)} ${priceLabel}` : 'Sold out for these dates'));
  const btn = el('button', 'wgh-pop-btn', 'View rooms');
  btn.type = 'button';
  btn.onclick = () => onOpen(h);
  row.appendChild(btn);
  body.appendChild(row);
  card.appendChild(body);
  return card;
}

// Hover card (photo, name, stars, price), DOM nodes only.
function hoverCard(h, price, priceLabel) {
  const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
  const card = el('div', 'wgh-hov');
  if (h.photo) {
    const img = el('img', 'wgh-hov-img');
    img.src = h.photo; img.alt = ''; img.loading = 'lazy';
    img.onerror = () => img.remove();
    card.appendChild(img);
  }
  const body = el('div', 'wgh-hov-body');
  body.appendChild(el('div', 'wgh-hov-name', h.name || 'Hotel'));
  const where = [h.area, h.district].filter(Boolean).join(' · ');
  if (where) body.appendChild(el('div', 'wgh-hov-area', where));
  if (h.stars > 0) body.appendChild(el('div', 'wgh-hov-stars', '★'.repeat(Math.min(5, h.stars))));
  body.appendChild(el('div', 'wgh-hov-price', price ? inr(price) : 'Sold out'));
  if (price) body.appendChild(el('div', 'wgh-hov-per', priceLabel === 'total' ? 'Total stay' : 'Per night'));
  card.appendChild(body);
  return card;
}

// Map pin (bed symbol). Fixed SVG, no API text inside.
const PIN_SVG = (fill) => `<svg width="28" height="36" viewBox="0 0 28 36" aria-hidden="true">
  <path d="M14 35s11-11.2 11-20.5C25 7.6 20.1 3 14 3S3 7.6 3 14.5C3 23.8 14 35 14 35z" fill="${fill}" stroke="#fff" stroke-width="2"/>
  <path d="M8 11v8M8 16.5h12V19M12.8 16.5v-3h5.2a2 2 0 0 1 2 2v1" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="10.4" cy="14.2" r="1.5" fill="#fff"/>
</svg>`;
const pinIcon = (sold) => L.divIcon({
  className: `wgh-mpin${sold ? ' sold' : ''}`,
  html: PIN_SVG(sold ? '#94A3B8' : '#F97316'),
  iconSize: [28, 36],
  iconAnchor: [14, 35],
});

/**
 * Hotels on a Goa map: stays close together are one numbered bubble (click = zoom in); a single stay is a
 * small pin (hover shows the price; a click shows the price tag) (per night or total, like the list); a click opens
 * a small card with "View rooms". Map tiles: OpenStreetMap.
 */
export default function HotelMap({ hotels, nights, priceView, onOpen, focusArea = null, focusHotel = null, className = 'wgh-map', zoomPosition = 'topleft' }) {
  const box = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const areaRef = useRef(null);        // highlighted area circle
  const focusAreaRef = useRef(focusArea);
  focusAreaRef.current = focusArea;
  const drawRef = useRef(() => {});
  const markersRef = useRef(new Map()); // stay id -> its single pin (when drawn on its own)

  useEffect(() => {
    const map = L.map(box.current, { scrollWheelZoom: true, zoomControl: false }).setView(GOA_CENTER, 10);
    L.control.zoom({ position: zoomPosition }).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // If the box changes size (opening animation, phone rotation), let the map fill it again.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.invalidateSize()) : null;
    if (ro) ro.observe(box.current);
    return () => { if (ro) ro.disconnect(); map.remove(); mapRef.current = null; };
  }, []);

  // Stays on the map, rebuilt when the list / price view changes; drawn (grouped) at each zoom.
  const itemsRef = useRef([]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return undefined;
    const label = priceView === 'total' ? `total` : '/ night';
    const n = Math.max(1, nights || 1);
    itemsRef.current = hotels.map((h) => {
      const lat = Number(h.latitude);
      const lng = Number(h.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
      const price = h.show_total ? (priceView === 'total' ? h.show_total : h.show_total / n) : null;
      return { h, lat, lng, price };
    }).filter(Boolean);

    const single = ({ h, lat, lng, price }) => {
      const priceText = price ? inr(price) : 'Sold out';
      // Small pin first; the clicked one turns into its price tag.
      const pin = pinIcon(!price);
      const tag = L.divIcon({
        className: 'wgh-pin-wrap',
        html: `<span class="wgh-pin on${price ? '' : ' sold'}">${priceText}</span>`,
        iconSize: null,
      });
      const m = L.marker([lat, lng], { icon: pin, title: h.name || '', riseOnHover: true, keyboard: true });
      m.bindTooltip(hoverCard(h, price, label), { direction: 'top', offset: [0, -34], opacity: 1, className: 'wgh-hov-wrap' });
      markersRef.current.set(h.id, m);
      m.bindPopup(() => popupCard(h, price, label, (x) => openRef.current && openRef.current(x)),
        { maxWidth: 260, minWidth: 220, className: 'wgh-pop-wrap', offset: [0, -40], autoPanPadding: [20, 20] });
      m.on('popupopen', () => { m.closeTooltip(); m.setIcon(tag); m.setZIndexOffset(1000); });
      m.on('popupclose', () => { m.setIcon(pin); m.setZIndexOffset(0); });
      return m;
    };

    const group = (list) => {
      const prices = list.map((x) => x.price).filter(Boolean);
      const from = prices.length ? Math.min(...prices) : null;
      const size = list.length < 10 ? 34 : list.length < 100 ? 40 : 46;
      // the bubble sits on the group's first stay (an average point drifts into the next bubble)
      const { lat, lng } = list[0];
      const icon = L.divIcon({
        className: 'wgh-clu-wrap',
        html: `<span class="wgh-clu" style="width:${size}px;height:${size}px">${list.length}</span>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const m = L.marker([lat, lng], { icon, keyboard: true, title: `${list.length} stays` });
      const tip = document.createElement('div');
      tip.className = 'wgh-tip';
      tip.textContent = `${list.length} stays${from ? ` · from ${inr(from)} ${label}` : ''} · click to zoom in`;
      m.bindTooltip(tip, { direction: 'top', offset: [0, -size / 2], opacity: 1, className: 'wgh-tip-wrap' });
      m.on('click', () => {
        const b = L.latLngBounds(list.map((x) => [x.lat, x.lng]));
        if (b.getNorthEast().equals(b.getSouthWest())) map.setView(b.getCenter(), Math.min(map.getMaxZoom(), map.getZoom() + 3));
        else map.fitBounds(b, { padding: [50, 50], maxZoom: 18 });
      });
      return m;
    };

    // Stays within GAP px (on screen) of a group's first stay join that group; from zoom 16 every
    // stay has its own pin. Bubble centres are then far enough apart not to cover each other.
    const GAP = 52;
    const draw = () => {
      layer.clearLayers();
      markersRef.current = new Map();
      const z = map.getZoom();
      const groups = [];
      itemsRef.current.forEach((it) => {
        const pt = map.project([it.lat, it.lng], z);
        const g = z >= 16 ? null : groups.find((x) => Math.abs(x.pt.x - pt.x) < GAP && Math.abs(x.pt.y - pt.y) < GAP);
        if (g) g.list.push(it); else groups.push({ pt, list: [it] });
      });
      groups.forEach(({ list }) => layer.addLayer(list.length === 1 ? single(list[0]) : group(list)));
    };
    drawRef.current = draw;
    map.on('zoomend', draw);

    const pts = itemsRef.current.map((x) => [x.lat, x.lng]);
    if (focusAreaRef.current && areaRef.current) map.fitBounds(areaRef.current.getBounds(), { padding: [24, 24], animate: false });
    else if (pts.length) map.fitBounds(pts, { padding: [36, 36], maxZoom: 14, animate: false });
    else map.setView(GOA_CENTER, 10, { animate: false });
    draw();
    return () => { map.off('zoomend', draw); };
  }, [hotels, nights, priceView]);

  // A picked area: dashed circle around it, map moves there.
  const areaKey = focusArea ? `${focusArea.name}|${focusArea.lat}|${focusArea.lng}` : '';
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (areaRef.current) { areaRef.current.remove(); areaRef.current = null; }
    if (!focusArea) return;
    areaRef.current = L.circle([focusArea.lat, focusArea.lng], {
      radius: (focusArea.km || 2) * 1000, color: '#EA580C', weight: 2, dashArray: '6 6', fillColor: '#F97316', fillOpacity: 0.1, interactive: false,
    }).addTo(map);
    map.flyToBounds(areaRef.current.getBounds(), { padding: [24, 24], duration: 0.8 });
  }, [areaKey]);

  // A stay picked in the search box: zoom to it and open its card.
  const hotelKey = focusHotel ? `${focusHotel.id}|${focusHotel.n}` : '';
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusHotel) return;
    const it = itemsRef.current.find((x) => x.h.id === focusHotel.id);
    if (!it) return;
    map.setView([it.lat, it.lng], 17, { animate: false });
    drawRef.current();
    const m = markersRef.current.get(it.h.id);
    if (m) m.openPopup();
  }, [hotelKey]);

  return <div ref={box} className={className} aria-label="Map of hotels" />;
}
