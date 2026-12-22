import { showInr } from '../../../utils/displayCurrency';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Building2, List, MapPin, Search, SlidersHorizontal, X } from 'lucide-react';
import HotelMap from './HotelMap';
import LiteApiHotelFilters, { EMPTY_FILTERS, filterChips, hotelMatches } from '../LiteApiHotelFilters';
import { MAP_AREAS } from './mapAreas';
import './hotelMapExplorer.css';

const inr = (n) => showInr(n, { approx: false });

/**
 * Full-screen hotel map: the map on the left, the same filters on the right (or the main areas),
 * a search box for areas and stay names on top. Uses the page's filter state, so closing it
 * ("View List") shows the list with the same filters.
 */
export default function HotelMapExplorer({
  hotels, allHotels, f, setF, onClear, priceBounds, histogram, nights, priceView, onOpen, onClose,
}) {
  const [panel, setPanel] = useState('filters'); // 'filters' | 'areas'
  const [sideOpen, setSideOpen] = useState(false); // phones: the panel slides up over the map
  const [q, setQ] = useState('');
  const [sugOpen, setSugOpen] = useState(false);
  const [sugIdx, setSugIdx] = useState(-1);
  const [focusHotel, setFocusHotel] = useState(null);
  const searchRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const n = Math.max(1, nights || 1);

  // Esc closes (the search list first); the page behind does not scroll.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('wgmx-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = old; document.body.classList.remove('wgmx-open'); };
  }, []);
  useEffect(() => {
    if (!sugOpen) return undefined;
    const close = (e) => { if (searchRef.current && !searchRef.current.contains(e.target)) setSugOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [sugOpen]);

  const areaDef = MAP_AREAS.find((a) => a.name.toLowerCase() === f.address.trim().toLowerCase()) || null;
  // The outline follows the stays that are really in that area (middle point, radius that covers
  // most of them), not just the beach point, which can leave half the circle in the sea.
  const area = useMemo(() => {
    if (!areaDef) return null;
    const g = { ...EMPTY_FILTERS, address: areaDef.name };
    const pts = allHotels.filter((h) => Number(h.latitude) && Number(h.longitude) && hotelMatches(h, g))
      .map((h) => [Number(h.latitude), Number(h.longitude)]);
    if (pts.length < 3) return areaDef;
    const mid = (arr) => { const x = [...arr].sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };
    const lat = mid(pts.map((p) => p[0]));
    const lng = mid(pts.map((p) => p[1]));
    const km = (p) => Math.hypot((p[0] - lat) * 111, (p[1] - lng) * 111 * Math.cos((lat * Math.PI) / 180));
    const d = pts.map(km).sort((p, q) => p - q);
    const r = d[Math.floor(d.length * 0.85)] + 0.3;
    return { ...areaDef, lat, lng, km: Math.min(4, Math.max(0.8, r)) };
  }, [areaDef, allHotels]);

  // Main areas with live numbers: stays with a price, lowest price, photo of the best-rated stay there.
  const areaStats = useMemo(() => MAP_AREAS.map((a) => {
    const g = { ...EMPTY_FILTERS, address: a.name };
    const list = allHotels.filter((h) => h.min_total && hotelMatches(h, g));
    const from = list.length ? Math.min(...list.map((h) => h.min_total)) / n : null;
    const best = list.filter((h) => h.photo)
      .sort((x, y) => (Number(y.rating) || 0) * Math.log10(10 + (y.review_count || 0)) - (Number(x.rating) || 0) * Math.log10(10 + (x.review_count || 0)))[0];
    return { ...a, count: list.length, from, photo: best ? best.photo : '' };
  }).filter((a) => a.count > 0), [allHotels, n]);

  // Search box: areas first, then stay names.
  const suggestions = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    const areas = areaStats.filter((a) => a.name.toLowerCase().includes(t)).slice(0, 4).map((a) => ({ type: 'area', key: `a:${a.name}`, a }));
    const stays = allHotels.filter((h) => String(h.name || '').toLowerCase().includes(t))
      .sort((x, y) => (y.review_count || 0) - (x.review_count || 0)).slice(0, 6).map((h) => ({ type: 'stay', key: `h:${h.id}`, h }));
    return [...areas, ...stays];
  }, [q, areaStats, allHotels]);

  const pickArea = (a) => {
    setF((old) => ({ ...old, address: a.name }));
    setQ(''); setSugOpen(false); setSugIdx(-1);
    setPanel('filters');
  };
  const pickStay = (h) => {
    // Not in the current results (filtered out): show it by its name instead of the other filters.
    if (!hotels.some((x) => x.id === h.id)) setF({ ...EMPTY_FILTERS, name: h.name });
    setFocusHotel((old) => ({ id: h.id, n: old ? old.n + 1 : 1 }));
    setQ(''); setSugOpen(false); setSugIdx(-1);
  };
  const pick = (s) => (s.type === 'area' ? pickArea(s.a) : pickStay(s.h));

  const chips = filterChips(f);
  const onMap = hotels.filter((h) => Number(h.latitude) && Number(h.longitude)).length;

  // Straight under <body>: a parent with a CSS animation / transform would otherwise trap a fixed box.
  return createPortal((
    <div className="wgmx" role="dialog" aria-modal="true" aria-label="Hotels on the map">
      <div className="wgmx-box">
        <div className="wgmx-mapcol">
          <HotelMap hotels={hotels} nights={nights} priceView={priceView} onOpen={onOpen} className="wgmx-map"
            focusArea={area} focusHotel={focusHotel} zoomPosition="bottomright" />

          <div className="wgmx-top">
            <div className="wgmx-search" ref={searchRef}>
              <Search size={17} />
              <input type="text" value={q} placeholder="Search an area or a stay in Goa"
                aria-label="Search an area or a stay" aria-autocomplete="list" aria-expanded={sugOpen && suggestions.length > 0}
                onChange={(e) => { setQ(e.target.value); setSugOpen(true); setSugIdx(-1); }}
                onFocus={() => setSugOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && sugOpen && q) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setSugOpen(false); return; }
                  if (!suggestions.length) return;
                  if (e.key === 'ArrowDown') { e.preventDefault(); setSugIdx((i) => Math.min(suggestions.length - 1, i + 1)); }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setSugIdx((i) => Math.max(0, i - 1)); }
                  if (e.key === 'Enter') { e.preventDefault(); pick(suggestions[Math.max(0, sugIdx)]); }
                }} />
              {q && <button type="button" className="wgmx-x" aria-label="Clear search" onClick={() => { setQ(''); setSugOpen(false); }}><X size={15} /></button>}
              {sugOpen && suggestions.length > 0 && (
                <ul className="wgmx-sug" role="listbox">
                  {suggestions.map((s, i) => (
                    <li key={s.key} role="option" aria-selected={i === sugIdx} className={i === sugIdx ? 'on' : ''}
                      onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
                      {s.type === 'area' ? (
                        <><MapPin size={15} /><span><b>{s.a.name}</b><small>{s.a.region} · {s.a.count} stays</small></span></>
                      ) : (
                        <><Building2 size={15} /><span><b>{s.h.name}</b><small>{[s.h.area, s.h.district].filter(Boolean).join(' · ')}</small></span></>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {sugOpen && q.trim() && suggestions.length === 0 && <div className="wgmx-sug none">No area or stay matches "{q.trim()}".</div>}
            </div>
            <button type="button" className="wgmx-btn" onClick={onClose}><List size={16} /> View List</button>
            <button type="button" className={`wgmx-btn${panel === 'areas' ? ' on' : ''}`} aria-pressed={panel === 'areas'}
              onClick={() => { setPanel((p) => (p === 'areas' ? 'filters' : 'areas')); setSideOpen(true); }}>
              <MapPin size={16} /> View Main Areas
            </button>
            <button type="button" className="wgmx-btn wgmx-only-phone" onClick={() => { setPanel('filters'); setSideOpen((x) => !x); }}>
              <SlidersHorizontal size={16} /> Filters{chips.length ? ` (${chips.length})` : ''}
            </button>
          </div>

          <div className="wgmx-count">{onMap.toLocaleString('en-IN')} stays on the map · prices {priceView === 'total' ? `for ${n} night${n === 1 ? '' : 's'}` : 'per night'}</div>
        </div>

        <button type="button" className="wgmx-close" aria-label="Close map" onClick={onClose}><X size={20} /></button>
        <aside className={`wgmx-side${sideOpen ? ' open' : ''}`} aria-label={panel === 'areas' ? 'Main areas' : 'Filters'}>
          <button type="button" className="wgmx-hide wgmx-only-phone" onClick={() => setSideOpen(false)}>Show map</button>

          {panel === 'areas' ? (
            <>
              <button type="button" className="wgmx-back" onClick={() => setPanel('filters')}><ArrowLeft size={15} /> Back to filters</button>
              <h3 className="wgmx-h">Main areas in Goa</h3>
              <p className="wgmx-sub">Live stays and prices for your dates. Click an area to see it on the map.</p>
              <div className="wgmx-areas">
                {areaStats.map((a) => (
                  <button type="button" key={a.name} className={`wgmx-area${area && area.name === a.name ? ' on' : ''}`}
                    onClick={() => { pickArea(a); setSideOpen(false); }}>
                    {a.photo ? <img src={a.photo} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <span className="ph"><MapPin size={20} /></span>}
                    <span className="t">
                      <b>{a.name}</b>
                      <small>{a.region}</small>
                      <span className="d">{a.blurb}</span>
                      <span className="m">{a.count} stays{a.from ? <> · from <strong>{inr(a.from)}</strong>/night</> : null}</span>
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              {chips.length > 0 && (
                <div className="wgmx-applied">
                  <div className="wgmx-applied-h"><b>Applied filters</b><button type="button" onClick={onClear}>Clear all</button></div>
                  <div className="wgmx-chips">
                    {chips.map((c) => (
                      <button type="button" key={c.key} onClick={() => setF(c.remove)} aria-label={`Remove ${c.label}`}>{c.label} <X size={12} /></button>
                    ))}
                  </div>
                </div>
              )}
              <LiteApiHotelFilters hotels={allHotels} f={f} setF={setF} onClear={onClear} priceBounds={priceBounds} histogram={histogram} nights={nights} />
            </>
          )}
        </aside>
      </div>
    </div>
  ), document.body);
}
