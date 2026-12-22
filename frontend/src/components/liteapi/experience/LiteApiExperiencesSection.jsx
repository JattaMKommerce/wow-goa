import React, { useEffect, useRef, useState } from 'react';
import { Search, Star, Clock, MapPin, X, Car, ShieldCheck, SlidersHorizontal, Tag } from 'lucide-react';
import { liteapiExpStatus, liteapiExpTours } from '../../../services/api';
import ExperienceDetail from './ExperienceDetail';
import { inr } from './expUi';
import './experience.css';

/**
 * Goa tours & activities from Nuitee Experiences, shown at the top of the Activities page.
 * Renders nothing until Experiences is switched on for our Nuitee key (liteapi_exp_status).
 * A tour opens in place (?tour=ID in the address, so Back works); onOpenChange tells the page to hide its own list.
 */

const SORTS = [
  ['popular', 'Popular'],
  ['price', 'Price: low to high'],
  ['price_desc', 'Price: high to low'],
  ['rating', 'Top rated'],
  ['duration', 'Shortest'],
];
const DURATIONS = [
  ['', 'Any length'],
  ['short', 'Up to 3 hours'],
  ['half', '3–6 hours'],
  ['full', 'Full day'],
  ['multi', 'More than a day'],
];
const PAGE = 24;
const NO_FILTERS = { q: '', category: 0, duration: '', rating_min: 0, free_cancel: false, pickup: false, price_max: 0, sort: 'popular' };

function readTourId() {
  try { return new URLSearchParams(window.location.search).get('tour') || ''; } catch { return ''; }
}

export default function LiteApiExperiencesSection({ onOpenChange }) {
  const [on, setOn] = useState(null); // null = checking, false = not switched on
  const [tourId, setTourId] = useState(readTourId);
  const [f, setF] = useState(NO_FILTERS);
  const [typed, setTyped] = useState('');
  const [res, setRes] = useState(null);
  const [tours, setTours] = useState([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const reqId = useRef(0);
  const topRef = useRef(null);

  useEffect(() => {
    let live = true;
    liteapiExpStatus().then((r) => { if (live) setOn(Boolean(r && r.success && r.enabled)); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const onPop = () => setTourId(readTourId());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => { if (onOpenChange) onOpenChange(Boolean(on && tourId)); }, [on, tourId, onOpenChange]);

  // Typing: search after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === typed.trim() ? x : { ...x, q: typed.trim() })), 350);
    return () => clearTimeout(t);
  }, [typed]);

  const params = (offset) => ({
    q: f.q, category: f.category || '', duration: f.duration, rating_min: f.rating_min || '',
    free_cancel: f.free_cancel ? 1 : '', pickup: f.pickup ? 1 : '', price_max: f.price_max || '',
    sort: f.sort, offset, limit: PAGE,
  });

  useEffect(() => {
    if (!on) return;
    const id = ++reqId.current;
    setLoading(true); setErr('');
    liteapiExpTours(params(0)).then((r) => {
      if (id !== reqId.current) return;
      setLoading(false);
      if (!r || !r.success) { setErr((r && r.error) || 'Could not load tours. Please try again.'); return; }
      setRes(r); setTours(r.tours || []);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, f]);

  const loadMore = () => {
    if (more || !res) return;
    setMore(true);
    const id = reqId.current;
    liteapiExpTours(params(tours.length)).then((r) => {
      setMore(false);
      if (id !== reqId.current || !r || !r.success) return;
      setTours((x) => [...x, ...(r.tours || [])]);
    });
  };

  const open = (t) => {
    const u = new URL(window.location.href);
    u.searchParams.set('tour', t.id);
    window.history.pushState({ tour: t.id }, '', u.pathname + u.search);
    setTourId(String(t.id));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const close = () => {
    const u = new URL(window.location.href);
    u.searchParams.delete('tour');
    window.history.pushState({}, '', u.pathname + u.search);
    setTourId('');
    setTimeout(() => topRef.current && topRef.current.scrollIntoView({ block: 'start' }), 30);
  };

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const filtersUsed = f.category || f.duration || f.rating_min || f.free_cancel || f.pickup || f.price_max || f.q;
  const clearAll = () => { setTyped(''); setF({ ...NO_FILTERS, sort: f.sort }); };

  if (!on) return null;
  if (tourId) return <ExperienceDetail id={tourId} onBack={close} />;

  const cats = (res && res.categories) || [];
  const priceTop = res && res.price_max ? res.price_max : 0;
  const priceSteps = [1000, 2000, 3000, 5000, 10000].filter((x) => !priceTop || x < priceTop);

  return (
    <section className="wgx" ref={topRef}>
      <div className="wgx-head">
        <div>
          <h2>Goa tours &amp; activities</h2>
          <p>{res ? `${res.all_count} experiences across Goa` : 'Boat trips, water sports, Dudhsagar, spice farms and more'}: live prices, instant options.</p>
        </div>
      </div>

      <div className="wgx-bar">
        <label className="wgx-search">
          <Search size={17} />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search: dolphin, scuba, Dudhsagar, cruise, spice farm…" maxLength={80} />
          {typed && <button type="button" aria-label="Clear search" onClick={() => setTyped('')}><X size={15} /></button>}
        </label>
        <select className="wgx-sort" value={f.sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
          {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button type="button" className={`wgx-fbtn${showFilters ? ' on' : ''}`} onClick={() => setShowFilters((x) => !x)}>
          <SlidersHorizontal size={16} /> Filters
        </button>
      </div>

      {cats.length > 0 && (
        <div className="wgx-cats">
          <button type="button" className={!f.category ? 'on' : ''} onClick={() => set('category', 0)}>All</button>
          {cats.map((c) => (
            <button type="button" key={c.id} className={f.category === c.id ? 'on' : ''} onClick={() => set('category', f.category === c.id ? 0 : c.id)}>
              {c.name} <span>{c.count}</span>
            </button>
          ))}
        </div>
      )}

      {showFilters && (
        <div className="wgx-filters">
          <div>
            <b>Duration</b>
            <div className="wgx-chips">
              {DURATIONS.map(([k, l]) => <button type="button" key={k || 'any'} className={f.duration === k ? 'on' : ''} onClick={() => set('duration', k)}>{l}</button>)}
            </div>
          </div>
          <div>
            <b>Budget per person</b>
            <div className="wgx-chips">
              <button type="button" className={!f.price_max ? 'on' : ''} onClick={() => set('price_max', 0)}>Any</button>
              {priceSteps.map((x) => <button type="button" key={x} className={f.price_max === x ? 'on' : ''} onClick={() => set('price_max', x)}>Under {inr(x)}</button>)}
            </div>
          </div>
          <div>
            <b>Guest rating</b>
            <div className="wgx-chips">
              {[0, 3.5, 4, 4.5].map((x) => <button type="button" key={x} className={f.rating_min === x ? 'on' : ''} onClick={() => set('rating_min', x)}>{x ? `${x}+` : 'Any'}</button>)}
            </div>
          </div>
          <div>
            <b>Good to have</b>
            <div className="wgx-chips">
              <button type="button" className={f.free_cancel ? 'on' : ''} onClick={() => set('free_cancel', !f.free_cancel)}><ShieldCheck size={14} /> Free cancellation</button>
              <button type="button" className={f.pickup ? 'on' : ''} onClick={() => set('pickup', !f.pickup)}><Car size={14} /> Hotel pick-up</button>
            </div>
          </div>
        </div>
      )}

      <div className="wgx-count">
        {loading ? 'Finding experiences…' : res ? <><b>{res.total}</b> {res.total === 1 ? 'experience' : 'experiences'}{filtersUsed ? ' match' : ''}</> : ''}
        {filtersUsed ? <button type="button" onClick={clearAll}>Clear filters</button> : null}
      </div>

      {err && <div className="wgx-err">{err}</div>}

      {loading && !tours.length ? (
        <div className="wgx-grid">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="wgx-card wgx-skel" />)}</div>
      ) : (
        <>
          {!loading && res && !tours.length && !err && (
            <div className="wgx-empty">No experiences match. <button type="button" onClick={clearAll}>Clear filters</button></div>
          )}
          <div className={`wgx-grid${loading ? ' dim' : ''}`}>
            {tours.map((t, i) => <TourCard key={t.id} t={t} i={i} onOpen={() => open(t)} />)}
          </div>
          {res && tours.length < res.total && (
            <div className="wgx-more">
              <button type="button" onClick={loadMore} disabled={more}>{more ? 'Loading…' : `Show more (${res.total - tours.length} left)`}</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function TourCard({ t, i, onOpen }) {
  const [img, setImg] = useState(0);
  const photos = t.photos && t.photos.length ? t.photos : [];
  return (
    <article className="wgx-card" style={{ '--i': i % PAGE }} onClick={onOpen} role="link" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>
      <div className="wgx-ph">
        {photos.length ? <img src={photos[img]} alt={t.title} loading="lazy" onError={() => setImg((x) => (x + 1 < photos.length ? x + 1 : x))} /> : <div className="wgx-noph">No photo</div>}
        {t.deal_percent > 0 && <span className="wgx-deal"><Tag size={12} /> {t.deal_percent}% off</span>}
        {t.badges && t.badges[0] && <span className="wgx-badge">{t.badges[0]}</span>}
      </div>
      <div className="wgx-body">
        {t.categories && t.categories[0] && <span className="wgx-cat">{t.categories[0].name}</span>}
        <h3>{t.title}</h3>
        <div className="wgx-meta">
          {t.rating > 0 && <span className="wgx-rate"><Star size={13} fill="currentColor" /> {t.rating.toFixed(1)} <em>({t.reviews.toLocaleString('en-IN')})</em></span>}
          {t.duration && <span><Clock size={13} /> {t.duration}</span>}
          {t.area && <span><MapPin size={13} /> {t.area}</span>}
        </div>
        <div className="wgx-tags">
          {t.free_cancel && <span className="ok"><ShieldCheck size={12} /> Free cancellation</span>}
          {t.pickup && <span><Car size={12} /> Pick-up</span>}
        </div>
        <div className="wgx-price">
          {t.price > 0 ? (
            <>
              <small>From</small>
              {t.old_price > 0 && <s>{inr(t.old_price)}</s>}
              <b>{inr(t.price)}</b>
              <small>{t.price_note || 'per person'}</small>
            </>
          ) : <small>See prices for your date</small>}
        </div>
      </div>
    </article>
  );
}
