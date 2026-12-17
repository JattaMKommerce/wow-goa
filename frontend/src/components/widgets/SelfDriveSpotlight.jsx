import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Bike, ChevronLeft, ChevronRight, Crown, Fuel, Gauge, Pause, Play, Settings2, Sparkles, Star, Users } from 'lucide-react';

/*
 * The Self-Drive Spotlight: two photo sliders side by side, two-wheelers on the left and luxury cars
 * on the right. Both slide at the same moment (one shared clock), every few seconds, in an endless loop.
 * Hovering, touching or the pause button stops both; arrows, dots and swipes move both together.
 * The photos, names and prices come from the live fleet (vendor vehicles + the curated defaults).
 */
const SLIDE_MS = 3000;      // time each slide stays
const MAX_SLIDES = 8;       // per side

const STYLES = `
  .sds-wrap { margin-bottom: 28px; }
  .sds-grid { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 22px; }
  .sds-or {
    position: absolute; left: 50%; top: 50%; z-index: 6; transform: translate(-50%, -50%);
    width: 46px; height: 46px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    background: #0B192C; color: #FFB800; font-weight: 900; font-size: 13px; letter-spacing: 0.5px;
    border: 3px solid #fff; box-shadow: 0 10px 24px -6px rgba(11,25,44,0.5);
  }
  .sds-panel {
    position: relative; height: 440px; border-radius: 24px; overflow: hidden; background: #0B192C;
    box-shadow: 0 22px 44px -18px rgba(11,25,44,0.45); isolation: isolate;
  }
  .sds-panel:focus-visible { outline: 3px solid #FFB800; outline-offset: 3px; }
  .sds-slide {
    position: absolute; inset: 0; will-change: transform; overflow: hidden;
    transition: transform 0.55s cubic-bezier(0.77, 0, 0.18, 1);
  }
  .sds-slide img {
    position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;
    transform: scale(1.04); transition: transform 0.55s ease;
  }
  .sds-slide.is-active img { animation: sdsZoom ${SLIDE_MS + 1000}ms ease-out forwards; }
  @keyframes sdsZoom { from { transform: scale(1.04); } to { transform: scale(1.13); } }
  .sds-shade {
    position: absolute; inset: 0; pointer-events: none; z-index: 1;
    background: linear-gradient(180deg, rgba(8,15,28,0.55) 0%, rgba(8,15,28,0.05) 24%, rgba(8,15,28,0) 42%, rgba(8,15,28,0.55) 66%, rgba(8,15,28,0.94) 100%);
  }
  .sds-glow { position: absolute; inset: auto -20% -40% -20%; height: 70%; z-index: 1; pointer-events: none; filter: blur(40px); opacity: 0.45; }
  .sds-top { position: absolute; z-index: 3; top: 18px; left: 18px; right: 18px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .sds-kind {
    display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 14px; border-radius: 999px;
    font-size: 12px; font-weight: 800; letter-spacing: 0.8px; text-transform: uppercase; color: #fff;
    box-shadow: 0 6px 16px -4px rgba(0,0,0,0.4);
  }
  .sds-info { position: absolute; z-index: 3; left: 22px; right: 22px; bottom: 22px; color: #fff; }
  .sds-text { animation: sdsUp 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
  @keyframes sdsUp { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
  .sds-eyebrow { font-size: 11px; font-weight: 800; letter-spacing: 1.4px; text-transform: uppercase; margin-bottom: 4px; }
  .sds-name { font-size: clamp(1.4rem, 2.6vw, 2rem); font-weight: 900; line-height: 1.08; margin: 0 0 10px; color: #fff; text-shadow: 0 2px 14px rgba(0,0,0,0.5); letter-spacing: -0.3px; }
  .sds-specs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
  .sds-spec { display: inline-flex; align-items: center; gap: 5px; height: 27px; padding: 0 10px; border-radius: 8px; font-size: 12px; font-weight: 600; color: #fff; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.2); backdrop-filter: blur(6px); white-space: nowrap; }
  .sds-row { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
  .sds-price small { display: block; font-size: 11px; font-weight: 600; color: rgba(255,255,255,0.7); text-transform: uppercase; letter-spacing: 0.8px; }
  .sds-price b { font-size: 1.65rem; font-weight: 900; line-height: 1; }
  .sds-price span { font-size: 13px; font-weight: 600; color: rgba(255,255,255,0.75); }
  .sds-cta { display: inline-flex; align-items: center; gap: 7px; height: 44px; padding: 0 22px; border: 0; border-radius: 999px; font-size: 14px; font-weight: 800; cursor: pointer; box-shadow: 0 10px 24px -8px rgba(0,0,0,0.55); transition: transform 0.18s ease, filter 0.18s ease; }
  .sds-cta:hover { transform: translateY(-2px); filter: brightness(1.08); }
  .sds-arrow {
    position: absolute; z-index: 4; top: 50%; margin-top: -22px; width: 44px; height: 44px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center; cursor: pointer; color: #fff;
    background: rgba(8,15,28,0.45); border: 1px solid rgba(255,255,255,0.3); backdrop-filter: blur(8px);
    opacity: 0; transition: opacity 0.2s ease, transform 0.2s ease, background 0.2s ease;
  }
  .sds-panel:hover .sds-arrow, .sds-arrow:focus-visible { opacity: 1; }
  .sds-arrow:hover { background: rgba(8,15,28,0.75); transform: scale(1.06); }
  .sds-arrow--prev { left: 14px; }
  .sds-arrow--next { right: 14px; }
  .sds-viewall { font-size: 12px; font-weight: 700; color: rgba(255,255,255,0.85); background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
  .sds-viewall:hover { color: #fff; }
  .sds-play { width: 38px; height: 38px; border-radius: 50%; border: 1px solid rgba(15,23,42,0.15); background: #fff; color: #0B192C; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 6px 16px -6px rgba(11,25,44,0.35); }
  @media (max-width: 991px) { .sds-panel { height: 400px; } }
  @media (max-width: 767px) {
    .sds-grid { grid-template-columns: 1fr; gap: 16px; }
    .sds-or { display: none; }
    .sds-panel { height: 380px; border-radius: 20px; }
    .sds-arrow { opacity: 1; width: 38px; height: 38px; margin-top: -19px; }
    .sds-info { left: 16px; right: 16px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .sds-slide, .sds-slide img { transition: none; }
    .sds-slide.is-active img, .sds-text { animation: none; }
  }
`;

const SIDES = {
  bike: {
    label: 'Two Wheelers',
    icon: Bike,
    kindBg: 'linear-gradient(135deg, #FF6026 0%, #FF9F1C 100%)',
    glow: '#FF6026',
    accent: '#FDBA74',
    ctaBg: '#FFB800',
    ctaColor: '#0B192C',
    barColor: '#FFB800',
    viewAll: 'View all bikes',
    fallbackEyebrow: 'Bike & Scooter',
  },
  car: {
    label: 'Luxury Cars',
    icon: Crown,
    kindBg: 'linear-gradient(135deg, #7C3AED 0%, #C026D3 100%)',
    glow: '#7C3AED',
    accent: '#DDD6FE',
    ctaBg: 'linear-gradient(135deg, #7C3AED 0%, #9333EA 100%)',
    ctaColor: '#fff',
    barColor: '#C4B5FD',
    viewAll: 'View all luxury cars',
    fallbackEyebrow: 'Luxury Self-Drive',
  },
};

// Vendor names arrive in any casing ("kavasaki ninja H2R", "DEFENDAR"): show them in Title Case,
// keeping model codes (with digits) and short acronyms upper-case.
const UPPER_WORDS = new Set(['at', 'mt', 'gt', 'suv', 'bmw', 'ktm', 'rs', 'gs', 'tvs', 'amg']);
function prettyVehicleName(raw) {
  return String(raw || '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => {
      const lower = w.toLowerCase();
      if (/^\d+x\d+$/.test(lower)) return lower.replace('x', '×');
      if (UPPER_WORDS.has(lower) || /\d/.test(w)) return w.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

// Vehicles worth showing: a photo, a real name and a sensible price; one per model.
function pickSlides(list, minPrice) {
  const seen = new Set();
  const out = [];
  (list || []).forEach((v) => {
    if (!v || !v.image || !v.name || !(Number(v.price) >= minPrice)) return;
    const name = prettyVehicleName(v.name);
    if (name.length < 3 || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    out.push({ ...v, displayName: name });
  });
  return out.slice(0, MAX_SLIDES);
}

function specsOf(v) {
  const s = [];
  if (v.engine || v.cc) s.push({ icon: Gauge, text: String(v.engine || `${v.cc}cc`) });
  if (v.transmission) s.push({ icon: Settings2, text: String(v.transmission) });
  if (v.fuel || v.fuel_type) s.push({ icon: Fuel, text: String(v.fuel || v.fuel_type) });
  if (v.seating || v.seats) s.push({ icon: Users, text: String(v.seating || `${v.seats} Seater`) });
  return s.slice(0, 3);
}

/* One side. `tick` is the shared clock; this side shows vehicle tick % its own count. */
function SlidePanel({ kind, slides, tick, dir, paused, onStep, onOpen, onViewAll, setHover, launching }) {
  const side = SIDES[kind];
  const Icon = side.icon;
  const len = slides.length;
  // with only 2 photos, slide through them twice so one can always come in from the right
  const ring = len === 2 ? [...slides, ...slides] : slides;
  const rlen = ring.length;
  const ractive = rlen ? ((tick % rlen) + rlen) % rlen : 0;
  const active = len ? ractive % len : 0;
  const lastPos = useRef({});
  const touch = useRef(null);

  // where each slide sits: 0 on screen, 1 waiting on the right, -1 just left, 2 parked (hidden)
  const posOf = (i) => {
    const d = (i - ractive + rlen) % rlen;
    if (d === 0) return 0;
    if (rlen === 1) return 2;
    if (dir >= 0) return d === 1 ? 1 : d === rlen - 1 ? -1 : 2;
    return d === rlen - 1 ? -1 : d === 1 ? 1 : 2;
  };
  const positions = ring.map((_, i) => posOf(i));
  useEffect(() => {
    const m = {};
    positions.forEach((p, i) => { m[i] = p; });
    lastPos.current = m;
  });

  if (!len) return null;
  const v = slides[active];
  const price = Math.round(Number(v.price) || 0);

  return (
    <div
      className={`sds-panel${paused ? ' sds-paused' : ''}`}
      data-testid={`sds-panel-${kind}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; setHover(true); }}
      onTouchEnd={(e) => {
        const x0 = touch.current;
        touch.current = null;
        setHover(false);
        if (x0 == null) return;
        const dx = e.changedTouches[0].clientX - x0;
        if (Math.abs(dx) > 40) onStep(dx < 0 ? 1 : -1);
      }}
      aria-roledescription="carousel"
      aria-label={side.label}
    >
      {ring.map((s, i) => {
        const pos = positions[i];
        const before = lastPos.current[i];
        const jump = before !== undefined && Math.abs(before - pos) > 1; // wrap-around: move unseen
        const near = pos !== 2;
        return (
          <div
            key={`${s.id || s.displayName}-${i}`}
            className={`sds-slide${pos === 0 ? ' is-active' : ''}`}
            aria-hidden={pos !== 0}
            style={{
              transform: `translateX(${pos === 2 ? 200 : pos * 100}%)`,
              transition: jump || pos === 2 ? 'none' : undefined,
              visibility: pos === 2 ? 'hidden' : 'visible',
            }}
          >
            {near && <img src={s.image} alt={s.displayName} loading={i < 2 ? 'eager' : 'lazy'} draggable={false} />}
          </div>
        );
      })}
      <div className="sds-glow" style={{ background: side.glow }} />
      <div className="sds-shade" />

      <div className="sds-top">
        <span className="sds-kind" style={{ background: side.kindBg }}><Icon size={14} /> {side.label}</span>
      </div>

      {len > 1 && (
        <>
          <button type="button" className="sds-arrow sds-arrow--prev" onClick={() => onStep(-1)} aria-label="Previous"><ChevronLeft size={20} /></button>
          <button type="button" className="sds-arrow sds-arrow--next" onClick={() => onStep(1)} aria-label="Next"><ChevronRight size={20} /></button>
        </>
      )}

      <div className="sds-info">
        <div className="sds-text" key={`t-${active}`}>
          <div className="sds-eyebrow" style={{ color: side.accent }}>
            {v.category || side.fallbackEyebrow}
            {Number(v.rating) > 0 && (
              <span className="ms-2 text-white"><Star size={11} fill="#FFB800" color="#FFB800" style={{ marginTop: -2 }} /> {Number(v.rating).toFixed(1)}</span>
            )}
          </div>
          <h3 className="sds-name">{v.displayName}</h3>
          <div className="sds-specs">
            {specsOf(v).map(({ icon: SpecIcon, text }) => (
              <span key={text} className="sds-spec"><SpecIcon size={12} /> {text}</span>
            ))}
          </div>
        </div>
        <div className="sds-row">
          <div>
            <div className="sds-price text-white">
              <small>{launching ? 'Expected from' : 'Starting at'}</small>
              <b>₹{price.toLocaleString('en-IN')}</b> <span>/day</span>
            </div>
            {onViewAll && <button type="button" className="sds-viewall mt-1" onClick={onViewAll}>{side.viewAll} →</button>}
          </div>
          <button type="button" className="sds-cta" style={{ background: side.ctaBg, color: side.ctaColor }} onClick={() => onOpen(v)}>
            {launching ? 'Notify Me' : 'Book Now'} <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function SelfDriveSpotlight({ twoWheelers = [], luxuryCars = [], onOpenVehicle, onViewAllBikes, onViewAllLuxury, onScrollToRow, launching = false }) {
  const bikes = useMemo(() => pickSlides(twoWheelers, 150), [twoWheelers]);
  const cars = useMemo(() => pickSlides(luxuryCars, 1500), [luxuryCars]);

  const [tick, setTick] = useState(0);     // shared clock: both sides move on it together
  const [dir, setDir] = useState(1);
  const [hover, setHover] = useState(false);
  const [stopped, setStopped] = useState(() => typeof window !== 'undefined' && !!window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [onScreen, setOnScreen] = useState(true);
  const wrapRef = useRef(null);
  const paused = hover || stopped || !onScreen;

  // slide only while the section is on screen and the tab is visible
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((en) => setOnScreen(en.some((x) => x.isIntersecting)), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const onVis = () => setOnScreen(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (paused) return undefined;
    const t = setTimeout(() => { setDir(1); setTick((x) => x + 1); }, SLIDE_MS);
    return () => clearTimeout(t);
  }, [tick, paused]);

  const step = useCallback((d) => { setDir(d); setTick((x) => x + d); }, []);

  const open = (v, rowId) => {
    if (onOpenVehicle) onOpenVehicle(v);
    else if (onScrollToRow) onScrollToRow(rowId);
    else document.getElementById(rowId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  if (!bikes.length && !cars.length) return null;
  const both = bikes.length > 0 && cars.length > 0;

  return (
    <div className="sds-wrap" ref={wrapRef} data-testid="selfdrive-spotlight">
      <style>{STYLES}</style>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-end gap-2 mb-3">
        <div>
          <div className="d-inline-flex align-items-center gap-1 px-3 py-1 rounded-pill fw-bold text-uppercase mb-1" style={{ background: '#FFF7ED', color: '#C2410C', border: '1px solid #FED7AA', fontSize: 11, letterSpacing: 0.8 }}>
            <Sparkles size={12} /> WOW GOA Self-Drive
          </div>
          <h2 className="mb-0" style={{ color: '#0B192C', fontWeight: 900, fontSize: 'clamp(1.3rem, 2.6vw, 1.8rem)', letterSpacing: '-0.3px' }}>
            Two Wheels or Four. <span style={{ background: 'linear-gradient(90deg,#FF6026,#7C3AED)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>Your Goa, Your Ride.</span>
          </h2>
        </div>
        <div className="d-flex align-items-center gap-3">
          <span className="text-muted small">Verified bikes &amp; luxury cars · Airport &amp; hotel delivery</span>
          <button type="button" className="sds-play" onClick={() => setStopped((s) => !s)} aria-label={stopped ? 'Play slides' : 'Pause slides'} title={stopped ? 'Play' : 'Pause'}>
            {stopped ? <Play size={15} /> : <Pause size={15} />}
          </button>
        </div>
      </div>

      <div className="sds-grid" style={both ? undefined : { gridTemplateColumns: '1fr' }}>
        {bikes.length > 0 && (
          <SlidePanel kind="bike" slides={bikes} tick={tick} dir={dir} paused={paused} onStep={step}
            onOpen={(v) => open(v, 'sd-row-two-wheelers')} onViewAll={onViewAllBikes} setHover={setHover} launching={launching} />
        )}
        {cars.length > 0 && (
          <SlidePanel kind="car" slides={cars} tick={tick} dir={dir} paused={paused} onStep={step}
            onOpen={(v) => open(v, 'sd-row-luxury-cars')} onViewAll={onViewAllLuxury} setHover={setHover} launching={launching} />
        )}
        {both && <div className="sds-or" aria-hidden="true">OR</div>}
      </div>
    </div>
  );
}
