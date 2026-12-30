import React, { useEffect, useRef, useState } from 'react';
import { Search, Star, Clock, MapPin, X, Car, ShieldCheck, SlidersHorizontal, Tag, UserCheck, ChevronRight, Zap, CalendarDays } from 'lucide-react';
import { liteapiExpAttractions, liteapiExpStatus, liteapiExpTours } from '../../../services/api';
import { AttractionHead, AttractionStrip } from './Attractions';
import ExperienceDetail from './ExperienceDetail';
import TourCompare from './TourCompare';
import ActivitySearchLoader from './ActivitySearchLoader';
import { CompareTray } from '../hotel/CompareBox';
import { TOUR_COMPARE_MAX, clearTourCompare, removeTourCompare, toggleTourCompare, useTourCompare } from './tourCompareList';
import { inr, readActSearch } from './expUi';
import FdxPickBar from '../../fixeddeparture/FdxPickBar';
import { getFdxPick, finishFdxPick, sightItem } from '../../fixeddeparture/fdxPick';
import './experience.css';

/**
 * Goa tours & activities (Viator when its key is set, else Nuitee Experiences), shown at the top of the Activities page.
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
const NO_FILTERS = { from: '', to: '', attraction: 0, q: '', category: 0, duration: '', rating_min: 0, free_cancel: false, pickup: false, private: false, price_max: 0, sort: 'popular' };

/** Filters from a "Search Activities" in the big search box: words, category and the From - To days. */
function fromSearch(a) {
  const ok = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : '');
  const from = ok(a.date);
  return { q: String(a.q || ''), attraction: Number(a.attraction) || 0, category: Number(a.category) || 0, from, to: ok(a.date_to) || from };
}
const shortDay = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }); };

function readTourId() {
  try { return new URLSearchParams(window.location.search).get('tour') || ''; } catch { return ''; }
}

export default function LiteApiExperiencesSection({ onOpenChange, onStatus, showResults = true }) {
  const [on, setOn] = useState(null); // null = checking, false = not switched on
  const [tourId, setTourId] = useState(readTourId);
  // Start from the big search box's last "Search Activities" (experience words + category).
  const [f, setF] = useState(() => { const a = readActSearch(); return a ? { ...NO_FILTERS, ...fromSearch(a) } : NO_FILTERS; });
  const [typed, setTyped] = useState(() => String((readActSearch() || {}).q || ''));
  const [res, setRes] = useState(null);
  const [tours, setTours] = useState([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const cmpList = useTourCompare();
  const [comparing, setComparing] = useState(false);
  const reqId = useRef(0);
  const topRef = useRef(null);
  const [attrs, setAttrs] = useState(null); // Goa attractions for the strip above the list
  // Picking sightseeing for a Fixed Departure package: banner + "Add to my package"; the list opens at once.
  const [fdx, setFdx] = useState(() => getFdxPick('sight'));
  const [openTour, setOpenTour] = useState(null); // the tour open on its own page (for the banner's Add button)
  const listOn = showResults || Boolean(fdx);

  useEffect(() => {
    if (!on || !listOn || attrs !== null) return;
    setAttrs([]);
    liteapiExpAttractions().then((r) => { if (r && r.success) setAttrs(r.attractions || []); }).catch(() => {});
  }, [on, listOn, attrs]);

  useEffect(() => {
    let live = true;
    liteapiExpStatus().then((r) => {
      if (!live) return;
      const yes = Boolean(r && r.success && r.enabled);
      setOn(yes);
      if (onStatus) onStatus(yes);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const onPop = () => setTourId(readTourId());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => { if (onOpenChange) onOpenChange(Boolean(on && tourId)); }, [on, tourId, onOpenChange]);

  // A trending tour picked in the search box: open it (once).
  const openAsked = (a) => {
    if (!a || !a.open || !/^[0-9A-Za-z]{1,24}$/.test(String(a.open))) return false;
    try { sessionStorage.setItem('wg_act_search', JSON.stringify({ ...a, open: '' })); } catch { /* ignore */ }
    const u = new URL(window.location.href);
    u.searchParams.set('tour', a.open);
    window.history.pushState({ tour: a.open }, '', u.pathname + u.search);
    setTourId(String(a.open));
    return true;
  };
  useEffect(() => { openAsked(readActSearch()); }, []);

  // A new "Search Activities" while this list is open.
  useEffect(() => {
    const onSearch = (e) => {
      const a = (e && e.detail) || {};
      if (openAsked(a)) return;
      setTyped(String(a.q || ''));
      setTours([]); setRes(null); // a fresh search: show the search loader, not the old list
      setF((x) => ({ ...NO_FILTERS, sort: x.sort, ...fromSearch(a) }));
    };
    window.addEventListener('wowgoa:activity-search', onSearch);
    return () => window.removeEventListener('wowgoa:activity-search', onSearch);
  }, []);

  // Typing: search after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === typed.trim() ? x : { ...x, q: typed.trim() })), 350);
    return () => clearTimeout(t);
  }, [typed]);

  const params = (offset) => ({
    date_from: f.from, date_to: f.to, attraction: f.attraction || '', q: f.q, category: f.category || '', duration: f.duration, rating_min: f.rating_min || '',
    free_cancel: f.free_cancel ? 1 : '', pickup: f.pickup ? 1 : '', private: f.private ? 1 : '', price_max: f.price_max || '',
    sort: f.sort, offset, limit: PAGE,
  });

  useEffect(() => {
    if (!on || !listOn) return;
    const id = ++reqId.current;
    setLoading(true); setErr('');
    // A fresh search shows the search loader: keep it at least 2 seconds so it doesn't just flash.
    const fresh = !tours.length;
    const started = Date.now();
    liteapiExpTours(params(0)).then((r) => {
      if (id !== reqId.current) return;
      const show = () => {
        if (id !== reqId.current) return;
        setLoading(false);
        if (!r || !r.success) { setErr((r && r.error) || 'Could not load tours. Please try again.'); return; }
        setRes(r); setTours(r.tours || []);
      };
      const wait = fresh ? 2000 - (Date.now() - started) : 0;
      if (wait > 0) setTimeout(show, wait); else show();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, f, listOn]);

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
    setComparing(false);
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
  const filtersUsed = f.attraction || f.category || f.duration || f.rating_min || f.free_cancel || f.pickup || f.private || f.price_max || f.q;
  const clearAll = () => { setTyped(''); setF({ ...NO_FILTERS, sort: f.sort, from: f.from, to: f.to }); }; // dates stay: they come from the search box


  if (!on) return null;
  if (tourId) {
    return (
      <>
        {fdx && <FdxPickBar pick={fdx} add={openTour && String(openTour.id) === String(tourId) && openTour.price > 0 ? sightItem(openTour) : null} onCancel={() => setFdx(null)} />}
        <ExperienceDetail id={tourId} onBack={close} onTour={setOpenTour} />
      </>
    );
  }
  if (!listOn) {
    // Like Hotels: the list opens after "Search Activities" in the search box above.
    return (
      <div className="wgx-start">
        <b>Find tours &amp; activities in Goa</b>
        <span>Choose the experience, date and people in the search box above, then press <strong>Search Activities</strong>.</span>
      </div>
    );
  }

  const cats = (res && res.categories) || [];
  const priceTop = res && res.price_max ? res.price_max : 0;
  const feat = (res && res.features) || {};
  const viator = res && res.provider === 'viator';
  const priceSteps = [1000, 2000, 3000, 5000, 10000].filter((x) => !priceTop || x < priceTop);
  const shownCats = showAllCats ? cats : cats.slice(0, 8);

  // Like the hotel results page: filters on the left, one wide card per tour on the right.
  return (
    <section className="wgx wgx-res" ref={topRef}>
      {fdx && <FdxPickBar pick={fdx} onCancel={() => setFdx(null)} />}
      <div className="wgx-top">
        <div>
          <h2>Goa tours &amp; activities</h2>
          <p>{res ? `${res.all_count} experiences across Goa` : 'Boat trips, heritage walks, spice farms and more'}{viator ? '. Book and pay securely on Viator, our tour partner.' : ': live prices, instant options.'}</p>
        </div>
      </div>

      <div className="wgx-layout">
        <aside className={`wgx-side${showFilters ? ' open' : ''}`} aria-label="Filters">
          <div className="wgx-side-head">
            <b>Filters</b>
            {filtersUsed ? <button type="button" onClick={clearAll}>Clear all</button> : null}
            <button type="button" className="wgx-side-x" aria-label="Close filters" onClick={() => setShowFilters(false)}><X size={18} /></button>
          </div>

          <div className="wgx-fs">
            <b>Search in results</b>
            <label className="wgx-search">
              <Search size={16} />
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="cruise, spice, Old Goa…" maxLength={80} />
              {typed && <button type="button" aria-label="Clear search" onClick={() => setTyped('')}><X size={14} /></button>}
            </label>
          </div>

          {cats.length > 0 && (
            <div className="wgx-fs">
              <b>Category</b>
              <Opt on={!f.category} onClick={() => set('category', 0)}>All experiences</Opt>
              {shownCats.map((c) => (
                <Opt key={c.id} on={f.category === c.id} onClick={() => set('category', f.category === c.id ? 0 : c.id)} count={c.count}>{c.name}</Opt>
              ))}
              {cats.length > 8 && <button type="button" className="wgx-more-link" onClick={() => setShowAllCats((x) => !x)}>{showAllCats ? 'Show less' : `Show all ${cats.length}`}</button>}
            </div>
          )}

          <div className="wgx-fs">
            <b>Budget per person</b>
            <Opt on={!f.price_max} onClick={() => set('price_max', 0)}>Any price</Opt>
            {priceSteps.map((x) => <Opt key={x} on={f.price_max === x} onClick={() => set('price_max', x)}>Under {inr(x)}</Opt>)}
          </div>

          <div className="wgx-fs">
            <b>Duration</b>
            {DURATIONS.map(([k, l]) => <Opt key={k || 'any'} on={f.duration === k} onClick={() => set('duration', k)}>{l}</Opt>)}
          </div>

          <div className="wgx-fs">
            <b>Guest rating</b>
            {[0, 4.5, 4, 3.5].map((x) => (
              <Opt key={x} on={f.rating_min === x} onClick={() => set('rating_min', x)}>
                {x ? <><Star size={13} fill="currentColor" className="wgx-star" /> {x}+ {x === 4.5 ? 'Excellent' : x === 4 ? 'Very good' : 'Good'}</> : 'Any rating'}
              </Opt>
            ))}
          </div>

          <div className="wgx-fs">
            <b>Good to have</b>
            <Opt box on={f.free_cancel} onClick={() => set('free_cancel', !f.free_cancel)}><ShieldCheck size={14} /> Free cancellation</Opt>
            {feat.private && <Opt box on={f.private} onClick={() => set('private', !f.private)}><UserCheck size={14} /> Private tour</Opt>}
            {feat.pickup !== false && <Opt box on={f.pickup} onClick={() => set('pickup', !f.pickup)}><Car size={14} /> Hotel pick-up</Opt>}
          </div>

          <button type="button" className="wgx-side-done" onClick={() => setShowFilters(false)}>
            Show {res ? res.total : ''} experiences
          </button>
        </aside>

        <div className="wgx-list">
          {f.from && (
            <div className="wgx-range">
              <CalendarDays size={16} />
              <span>Showing tours that run on <b>{f.to && f.to !== f.from ? `${shortDay(f.from)} – ${shortDay(f.to)}` : shortDay(f.from)}</b>{loading && !res ? ' (checking each tour’s days…)' : ''}</span>
            </div>
          )}
          {f.attraction ? (
            <AttractionHead a={res && res.attraction} total={res ? res.total : 0} onClear={() => set('attraction', 0)} />
          ) : (
            <AttractionStrip list={attrs} onPick={(a) => { set('attraction', a.id); setTimeout(() => topRef.current && topRef.current.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30); }} />
          )}
          <div className="wgx-listbar">
            <div className="wgx-count">
              {loading ? 'Finding experiences…' : res ? <><b>{res.total}</b> {res.total === 1 ? 'experience' : 'experiences'}{filtersUsed ? ' match' : ''}</> : ''}
              {filtersUsed ? <button type="button" onClick={clearAll}>Clear filters</button> : null}
              {res && res.smart && f.q ? (
                <span className="wgx-smart" title="Also finds close spellings and other names">
                  {res.fixed && res.fixed.toLowerCase() !== f.q.toLowerCase() ? <>Showing results for <b>&nbsp;{res.fixed}&nbsp;</b></> : 'Smart search'}
                </span>
              ) : null}
            </div>
            <div className="wgx-listtools">
              <button type="button" className="wgx-fbtn wgx-fbtn-m" onClick={() => setShowFilters(true)}><SlidersHorizontal size={16} /> Filters</button>
              <label className="wgx-sortl">
                <span>Sort by</span>
                <select className="wgx-sort" value={f.sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
                  {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </div>
          </div>

          {err && <div className="wgx-err">{err}</div>}

          {loading && !tours.length ? (
            <>
              <ActivitySearchLoader from={f.from} to={f.to} />
              <div className="wgx-rows">{Array.from({ length: 2 }).map((_, i) => <div key={i} className="wgx-row wgx-skel" />)}</div>
            </>
          ) : (
            <>
              {!loading && res && !tours.length && !err && (
                <div className="wgx-empty">No experiences match. <button type="button" onClick={clearAll}>Clear filters</button></div>
              )}
              <div className={`wgx-rows${loading ? ' dim' : ''}`}>
                {tours.map((t, i) => <TourRow key={t.id} t={t} i={i} onOpen={() => open(t)} range={f.from ? [f.from, f.to || f.from] : null} cmp={cmpList} pick={Boolean(fdx)} />)}
              </div>
              {res && tours.length < res.total && (
                <div className="wgx-more">
                  <button type="button" onClick={loadMore} disabled={more}>{more ? 'Loading…' : `Show more (${res.total - tours.length} left)`}</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {showFilters && <div className="wgx-side-shade" onClick={() => setShowFilters(false)} aria-hidden="true" />}
      <CompareTray list={cmpList} max={TOUR_COMPARE_MAX} title="Compare tours" noun="tour" onCompare={() => setComparing(true)}
        onRemove={removeTourCompare} onClear={clearTourCompare} />
      {comparing && cmpList.length >= 2 && (
        <TourCompare list={cmpList} fresh={tours} range={f.from ? [f.from, f.to || f.from] : null} onClose={() => setComparing(false)} onOpen={open} />
      )}
    </section>
  );
}

/** One filter choice: a round dot (one choice) or a tick box (box). */
function Opt({ on, onClick, children, count, box }) {
  return (
    <button type="button" className={`wgx-opt${on ? ' on' : ''}${box ? ' box' : ''}`} onClick={onClick} aria-pressed={Boolean(on)}>
      <i aria-hidden="true" />
      <span>{children}</span>
      {count != null && <em>{count}</em>}
    </button>
  );
}

/** One tour as a wide row (like a hotel card): photo, details, price and button. */
function TourRow({ t, i, onOpen, range, cmp, pick = false }) {
  const ticked = cmp.some((x) => x.id === String(t.id));
  const full = !ticked && cmp.length >= TOUR_COMPARE_MAX;
  const days = Array.isArray(t.open_dates) ? t.open_dates : null;
  const span = range ? Math.round((new Date(`${range[1]}T00:00:00`) - new Date(`${range[0]}T00:00:00`)) / 86400000) + 1 : 0;
  const [img, setImg] = useState(0);
  const photos = t.photos && t.photos.length ? t.photos : [];
  return (
    <article className="wgx-row" style={{ '--i': i % PAGE }} onClick={onOpen} role="link" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}>
      <div className="wgx-row-ph">
        {photos.length ? <img src={photos[img]} alt={t.title} loading="lazy" onError={() => setImg((x) => (x + 1 < photos.length ? x + 1 : x))} /> : <div className="wgx-noph">No photo</div>}
        {t.deal_percent > 0 && <span className="wgx-deal"><Tag size={12} /> {t.deal_percent}% off</span>}
        {t.badges && t.badges[0] && <span className="wgx-badge">{t.badges[0]}</span>}
      </div>
      <div className="wgx-row-body">
        {t.categories && t.categories[0] && <span className="wgx-cat">{t.categories.slice(0, 2).map((c) => c.name).join(' · ')}</span>}
        <h3>{t.title}</h3>
        <div className="wgx-meta">
          {t.rating > 0 && <span className="wgx-rate"><Star size={13} fill="currentColor" /> {t.rating.toFixed(1)} <em>({t.reviews.toLocaleString('en-IN')} reviews)</em></span>}
          {t.duration && <span><Clock size={13} /> {t.duration}</span>}
          {t.area && <span><MapPin size={13} /> {t.area}</span>}
        </div>
        {t.summary && <p className="wgx-sum">{t.summary}</p>}
        {range && (
          <div className="wgx-open">
            <CalendarDays size={13} />
            {days === null ? <span>Check dates on the tour page</span>
              : days.length >= span && span > 1 ? <span><b>Runs every day</b> of your trip</span>
                : <span>Runs on <b>{days.slice(0, 4).map(shortDay).join(', ')}</b>{days.length > 4 ? ` +${days.length - 4} more` : ''}</span>}
          </div>
        )}
        <div className="wgx-tags">
          {t.free_cancel && <span className="ok"><ShieldCheck size={12} /> Free cancellation</span>}
          {t.private && <span><UserCheck size={12} /> Private tour</span>}
          {t.pickup && <span><Car size={12} /> Pick-up</span>}
          {t.instant && <span><Zap size={12} /> Instant confirmation</span>}
        </div>
      </div>
      <div className="wgx-row-price">
        {t.rating >= 4.5 && t.reviews >= 20 && <span className="wgx-score">{t.rating >= 4.8 ? 'Exceptional' : 'Excellent'}</span>}
        <div className="wgx-row-amt">
          {t.price > 0 ? (
            <>
              <small>From</small>
              {t.old_price > 0 && <s>{inr(t.old_price)}</s>}
              <b>{inr(t.price)}</b>
              <small>{t.price_note || 'per person'}</small>
            </>
          ) : <small>See prices for your date</small>}
        </div>
        {pick && (t.price > 0 ? (
          <button type="button" className="wgx-row-btn wgx-addpkg" onClick={(e) => { e.stopPropagation(); finishFdxPick(sightItem(t)); }}>Add to my package</button>
        ) : <span className="wgx-addno">Open to see the price</span>)}
        <span className="wgx-row-btn">View details <ChevronRight size={16} /></span>
        <label className={`wgx-cmp${ticked ? ' on' : ''}${full ? ' full' : ''}`} title={full ? `You can compare up to ${TOUR_COMPARE_MAX} tours` : 'Add to compare'}
          onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={ticked} disabled={full} onChange={() => toggleTourCompare(t)} />
          {ticked ? 'Added' : 'Compare'}
        </label>
      </div>
    </article>
  );
}
