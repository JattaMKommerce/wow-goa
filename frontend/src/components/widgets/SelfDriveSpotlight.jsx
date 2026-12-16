import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Bike, ChevronLeft, ChevronRight, Crown, Maximize2, Sparkles, X } from 'lucide-react';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';

/*
 * The Self-Drive Spotlight: a row of video cards. The first card on the left plays its video once; when
 * it ends, the row slides quickly to the next card, which plays from the start (no video ever repeats
 * on its own). Endless loop; ‹ › arrows, drag or swipe to move; a finished video waits while the
 * visitor touches the row, uses the keyboard in it or watches a video fullscreen (and a moment on hover).
 *
 * To add a video: put the .mp4 (wide 16:9, 720p, a few MB) and a poster .jpg in frontend/public/videos/
 * and add a line to SPOTLIGHT_VIDEOS (kind 'bike' or 'car' picks the colours, button and prices).
 * Only use footage you have the rights to. Mixkit Stock Video Free License (mixkit.co):
 *   luxury-classic-sports-car 5017, luxury-sports-car-driver 44554, luxury-suv-drive 4521,
 *   bike-open-highway 39912, bike-sunset-headlight 39920, bike-cruiser-closeup 39921
 */
const SPOTLIGHT_VIDEOS = [
  { id: 'couple-bikes', kind: 'bike', video: 'couple-bike-ride', poster: 'couple-bike-poster',
    pill: 'COUPLE RIDE · GOA COAST', perk: '2 Helmets Included', eyebrow: 'Couple Coastal Rides · Two Wheelers',
    title: 'Two Hearts. One Open Goa Road.',
    caption: 'Ride palm-lined coastal roads from Vagator cliffs to Palolem beaches together — verified cruisers & scooters ready in minutes.' },
  { id: 'luxury-cars', kind: 'car', video: 'luxury-car-drive', poster: 'luxury-car-poster',
    pill: 'LUXURY SELF-DRIVE', perk: 'Self-Drive · No Chauffeur', eyebrow: 'Real Luxury Self-Drive · Drive Yourself',
    title: 'Real Luxury. Pure Self-Drive Thrill.',
    caption: 'Take the wheel of premium cars and 4x4s with doorstep delivery at Mopa, Dabolim or your Goa villa.' },
  { id: 'bike-open-highway', kind: 'bike', video: 'bike-open-highway', poster: 'bike-open-highway-poster',
    pill: 'SOLO RIDE · OPEN ROADS', perk: 'Airport & Hotel Delivery', eyebrow: 'Cruisers & Adventure Bikes',
    title: 'Throttle Up. The Coast Road Is Calling.',
    caption: 'Pick up a cruiser or adventure bike at the airport or your hotel and ride Goa your way, from the northern cliffs to the southern bays.' },
  { id: 'lux-classic-sports', kind: 'car', video: 'luxury-classic-sports-car', poster: 'luxury-classic-sports-car-poster',
    pill: 'WEEKEND ESCAPES', perk: 'Self-Drive · No Chauffeur', eyebrow: 'Coastal Weekend Drives · Drive Yourself',
    title: 'Windows Down. Volume Up. Goa Awaits.',
    caption: 'Make the weekend count: a head-turning drive along Goa\'s coast roads, delivered to your door.' },
  { id: 'bike-sunset', kind: 'bike', video: 'bike-sunset-headlight', poster: 'bike-sunset-headlight-poster',
    pill: 'GOLDEN HOUR RIDES', perk: 'Helmets Included', eyebrow: 'Sunset Rides · North Goa',
    title: 'Chase the Sunset to Chapora Fort.',
    caption: 'Time your ride for golden hour: Vagator, Chapora and the cliff roads of North Goa look their best as the sun goes down.' },
  { id: 'lux-suv', kind: 'car', video: 'luxury-suv-drive', poster: 'luxury-suv-drive-poster',
    pill: 'PREMIUM SUV', perk: 'Delivered at Mopa & Dabolim', eyebrow: 'Family & Friends · 5 to 7 Seaters',
    title: 'Your Pace. Your Playlist. Your Goa.',
    caption: 'Room for the whole gang and all the luggage: premium SUVs delivered at the airport, ready when you land.' },
  { id: 'bike-cruiser', kind: 'bike', video: 'bike-cruiser-closeup', poster: 'bike-cruiser-closeup-poster',
    pill: 'CRUISER CLASS', perk: 'Verified Bikes', eyebrow: 'Built for the Long Ride',
    title: 'Feel Every Curve from Anjuna to Arambol.',
    caption: 'Comfortable cruisers for long coastal rides, checked and ready, with helmets included.' },
  { id: 'lux-night-driver', kind: 'car', video: 'luxury-sports-car-driver', poster: 'luxury-sports-car-driver-poster',
    pill: 'NIGHT DRIVE', perk: 'Doorstep Delivery', eyebrow: 'After-Dark Cruising · Drive Yourself',
    title: 'Your Keys. Your Night. Your Goa.',
    caption: 'Dinner in Panjim, drinks by the beach, the long way home: with your own wheels the night is yours.' },
];

const REEL_STYLES = `
  @keyframes sdReelPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.85); }
  }
  .sd-spotlight-wrap {
    margin-bottom: 24px;
  }
  /* the gliding row */
  .sd-spot-row {
    position: relative;
  }
  .sd-spot-track {
    display: flex;
    gap: 24px;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 4px 0 14px;
    scrollbar-width: none;
    -ms-overflow-style: none;
    cursor: grab;
    -webkit-user-select: none;
    user-select: none;
  }
  .sd-spot-track::-webkit-scrollbar { display: none; }
  .sd-spot-track.is-dragging { cursor: grabbing; }
  .sd-spot-item {
    flex: 0 0 calc((100% - 24px) / 2);
    min-width: 0;
  }
  .sd-spot-nav {
    position: absolute;
    top: 50%;
    z-index: 4;
    width: 42px;
    height: 42px;
    margin-top: -28px;
    border-radius: 50%;
    border: 1px solid rgba(15, 23, 42, 0.12);
    background: #fff;
    color: #0B192C;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: 0 8px 20px -6px rgba(11, 25, 44, 0.35);
    transition: transform 0.18s ease, box-shadow 0.18s ease;
  }
  .sd-spot-nav:hover { transform: scale(1.07); box-shadow: 0 10px 24px -6px rgba(11, 25, 44, 0.45); }
  .sd-spot-nav:focus-visible { outline: 3px solid #F5B82E; outline-offset: 2px; }
  .sd-spot-nav--prev { left: -14px; }
  .sd-spot-nav--next { right: -14px; }
  .sd-spotlight-card {
    position: relative;
    border-radius: 20px;
    overflow: hidden;
    height: 100%;
    min-height: 360px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background: #10243d;
    border: 1px solid rgba(15, 23, 42, 0.1);
    box-shadow: 0 18px 40px -15px rgba(11, 25, 44, 0.24);
    transition: transform 0.25s ease, box-shadow 0.25s ease;
  }
  .sd-spotlight-card:hover {
    transform: translateY(-2px);
    box-shadow: 0 24px 48px -14px rgba(11, 25, 44, 0.32);
  }
  .sd-spotlight-video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
    filter: brightness(1.06) contrast(1.04) saturate(1.08);
  }
  .sd-spotlight-ctrl {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: rgba(11, 25, 44, 0.56);
    color: #fff;
    border: 1px solid rgba(255, 255, 255, 0.32);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    backdrop-filter: blur(8px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
    transition: background 0.18s ease, transform 0.18s ease;
  }
  .sd-spotlight-ctrl:hover {
    background: rgba(11, 25, 44, 0.85);
    transform: scale(1.06);
  }
  .sd-spotlight-top {
    position: relative;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    padding: 18px 20px 0;
  }
  .sd-spotlight-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .sd-spotlight-ctrls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .sd-spotlight-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 28px;
    padding: 0 12px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.5px;
    line-height: 1;
    white-space: nowrap;
    color: #fff;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
  }
  .sd-spotlight-pill--glass {
    font-weight: 600;
    letter-spacing: 0.2px;
    color: #FDE68A;
    background: rgba(11, 25, 44, 0.62);
    border: 1px solid rgba(255, 255, 255, 0.28);
    backdrop-filter: blur(8px);
  }
  .sd-spotlight-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #fff;
    flex-shrink: 0;
  }
  .sd-spotlight-bottom {
    position: relative;
    z-index: 2;
    padding: 0 20px 20px;
    color: #fff;
  }
  .sd-spotlight-eyebrow {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 1.1px;
    text-transform: uppercase;
    text-shadow: 0 1px 6px rgba(0, 0, 0, 0.55);
  }
  .sd-spotlight-title {
    margin: 0 0 14px;
    color: #fff;
    font-weight: 800;
    font-size: clamp(1.25rem, 2.2vw, 1.55rem);
    line-height: 1.2;
    text-shadow: 0 2px 10px rgba(0, 0, 0, 0.55);
  }
  .sd-spotlight-footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .sd-spotlight-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .sd-spotlight-chip {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    color: #fff;
    background: rgba(15, 23, 42, 0.6);
    border: 1px solid rgba(255, 255, 255, 0.24);
    backdrop-filter: blur(6px);
  }
  .sd-spotlight-chip--price {
    font-weight: 700;
    color: #FEF08A;
    background: rgba(255, 184, 0, 0.22);
    border-color: rgba(255, 184, 0, 0.55);
  }
  .sd-spotlight-cta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 40px;
    padding: 0 18px;
    border: 0;
    border-radius: 999px;
    font-size: 14px;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: 0 8px 20px -6px rgba(0, 0, 0, 0.45);
    transition: transform 0.18s ease, filter 0.18s ease;
  }
  .sd-spotlight-cta:hover {
    transform: translateY(-1px);
    filter: brightness(1.06);
  }
  @media (max-width: 991px) {
    .sd-spot-item { flex-basis: 78%; }
  }
  @media (max-width: 767px) {
    .sd-spot-track { gap: 14px; }
    .sd-spot-item { flex-basis: 88%; }
    .sd-spot-nav { display: none; }
    .sd-spotlight-card {
      min-height: 320px;
    }
    .sd-spotlight-top {
      padding: 14px 14px 0;
    }
    .sd-spotlight-bottom {
      padding: 0 14px 14px;
    }
    .sd-spotlight-ctrl {
      width: 30px;
      height: 30px;
    }
  }
`;

// Vendor-entered names arrive in any casing ("kavasaki ninja H2R", "DEFENDAR").
// Normalise to Title Case for display; keep model codes (with digits) and short acronyms upper-case.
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

function pickCleanHighlights(list, fallbackNames, minReasonablePrice = 200) {
  const valid = (list || []).filter((v) => v && v.name && v.image && Number(v.price) >= minReasonablePrice);
  const pool = valid.length > 0 ? valid : (list || []).filter((v) => v && v.name && Number(v.price) > 0);
  const prices = pool.map((v) => Number(v.price)).filter((n) => Number.isFinite(n) && n >= minReasonablePrice);
  const minPrice = prices.length ? Math.min(...prices) : null;
  // Skip throwaway names like "GT" and duplicates so the chips always read as real models.
  const names = [...new Set(valid.map((v) => prettyVehicleName(v.name)))]
    .filter((n) => n.length >= 4)
    .slice(0, 2);
  return {
    chips: names.length ? names : fallbackNames.slice(0, 2),
    minPrice,
  };
}

function CinemaModal({ reel, onClose, onJump }) {
  useEffect(() => {
    lockScroll('sd-video-cinema');
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => {
      unlockScroll('sd-video-cinema');
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={reel.title}
      data-testid={`sd-video-modal-${reel.id}`}
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(6, 12, 24, 0.9)',
        backdropFilter: 'blur(8px)',
        zIndex: 10600,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        className="card border-0 rounded-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 920, background: '#0B192C', color: '#fff', boxShadow: '0 25px 60px rgba(0,0,0,0.65)' }}
      >
        <div className="d-flex justify-content-between align-items-center px-3 px-md-4 py-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
          <div>
            <div className="fw-bold text-uppercase" style={{ fontSize: 11, color: '#FDBA74', letterSpacing: 1 }}>{reel.eyebrow}</div>
            <div className="fw-bold fs-5 text-white">{reel.title}</div>
          </div>
          <button
            type="button"
            aria-label="Close video"
            data-testid="sd-video-modal-close"
            onClick={onClose}
            className="sd-spotlight-ctrl"
          >
            <X size={17} />
          </button>
        </div>
        <div style={{ background: '#000', aspectRatio: '16 / 9' }}>
          <video
            src={reel.videoSrc}
            poster={reel.posterSrc}
            controls
            autoPlay
            playsInline
            style={{ width: '100%', height: '100%', display: 'block', objectFit: 'contain' }}
          />
        </div>
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 px-3 px-md-4 py-3" style={{ borderTop: '1px solid rgba(255,255,255,0.1)' }}>
          <span className="small" style={{ color: 'rgba(255,255,255,0.78)' }}>{reel.caption}</span>
          <button
            type="button"
            className="btn btn-sm fw-bold rounded-pill px-4 d-inline-flex align-items-center gap-1"
            style={{ background: reel.ctaBg, color: reel.ctaColor, border: 0 }}
            onClick={() => { onClose?.(); onJump?.(); }}
          >
            {reel.ctaLabel} <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/*
 * One video card. Only the row's lead card (`active`) plays, once, from the start; when its video ends
 * the row slides on (onEnded). The other cards wait on their first frame / poster.
 */
function SpotlightReelCard({ reel, onJump, onWatchFull, copy = 0, active = false, rowVisible = false, preload = 'none', onEnded }) {
  const videoRef = useRef(null);
  // visitors who asked their device for less motion see the still picture instead of the video
  const [reduceMotion] = useState(() => typeof window !== 'undefined' && !!window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // becoming the lead: start from the beginning; leaving it: back to the first frame (never a replay)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    try { vid.currentTime = 0; } catch (err) { /* not loaded yet */ }
  }, [active]);

  // always muted; only the lead card plays, while the row is on screen
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = true;
    if (active && rowVisible && !reduceMotion) vid.play().catch(() => {});
    else vid.pause();
  }, [active, rowVisible, reduceMotion]);

  // safety net: a video that fails or stalls (or doesn't play for reduced motion) still lets the row move on
  useEffect(() => {
    if (!active || !rowVisible) return undefined;
    const vid = videoRef.current;
    const left = vid && Number.isFinite(vid.duration) && vid.duration > 0 ? (vid.duration - vid.currentTime) * 1000 : 0;
    const t = setTimeout(() => onEnded?.(), reduceMotion ? 9000 : Math.max(left + 4000, 25000));
    return () => clearTimeout(t);
  }, [active, rowVisible, reduceMotion, onEnded]);

  const Icon = reel.icon;
  const tid = copy === 1 ? reel.id : `${reel.id}-copy${copy}`;

  return (
    <div className="sd-spotlight-card" data-testid={`sd-reel-${tid}`} data-active={active ? 'true' : 'false'}>
      <video
        ref={videoRef}
        className="sd-spotlight-video"
        src={reel.videoSrc}
        poster={reel.posterSrc}
        muted
        playsInline
        preload={preload}
        onEnded={() => { if (active) onEnded?.(); }}
        onError={() => { if (active) onEnded?.(); }}
      />
      {/* Light top scrim (keeps badges readable over bright sky) + stronger bottom scrim for the caption;
          the middle of the footage stays untouched and vivid. */}
      <div
        data-testid={`sd-reel-scrim-${tid}`}
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background: 'linear-gradient(180deg, rgba(10,18,32,0.38) 0%, rgba(10,18,32,0.12) 18%, rgba(10,18,32,0) 32%, rgba(10,18,32,0) 46%, rgba(10,18,32,0.45) 70%, rgba(10,18,32,0.85) 100%)',
        }}
      />

      {/* Top Overlay Badges & Video Controls */}
      <div className="sd-spotlight-top">
        <div className="sd-spotlight-badges">
          <span className="sd-spotlight-pill" style={{ background: reel.badgeBg }}>
            <span
              className="sd-spotlight-dot"
              style={{ animation: reduceMotion ? 'none' : 'sdReelPulse 1.4s infinite' }}
            />
            {reel.pillLabel}
          </span>
          <span className="sd-spotlight-pill sd-spotlight-pill--glass">
            {reel.perkBadge}
          </span>
        </div>

        <div className="sd-spotlight-ctrls">
          <button type="button" className="sd-spotlight-ctrl" onClick={(e) => { e.stopPropagation(); onWatchFull(reel); }} aria-label={`Watch ${reel.title} fullscreen`} title="Watch full video">
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      {/* Bottom Editorial Caption & Action */}
      <div className="sd-spotlight-bottom">
        <div className="sd-spotlight-eyebrow" style={{ color: reel.accentText }}>
          <Icon size={13} /> {reel.eyebrow}
        </div>
        <h3 className="sd-spotlight-title">
          {reel.title}
        </h3>
        <div className="sd-spotlight-footer">
          <div className="sd-spotlight-chips">
            {reel.chips.map((c) => (
              <span key={c} className="sd-spotlight-chip">{c}</span>
            ))}
            {reel.minPrice != null && (
              <span className="sd-spotlight-chip sd-spotlight-chip--price">
                From ₹{Math.round(reel.minPrice).toLocaleString('en-IN')}/day
              </span>
            )}
          </div>
          <button
            type="button"
            className="sd-spotlight-cta"
            style={{ background: reel.ctaBg, color: reel.ctaColor }}
            onClick={onJump}
          >
            {reel.ctaLabel} <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function SelfDriveSpotlight({ twoWheelers = [], luxuryCars = [], onScrollToRow }) {
  const [modalReel, setModalReel] = useState(null);
  const trackRef = useRef(null);
  const dragRef = useRef(null);           // { x, left, moved }
  const draggedRef = useRef(false);       // the last press was a drag, not a click
  const [dragging, setDragging] = useState(false);
  const [lead, setLead] = useState(-1);   // index in loopReels of the card that is playing (-1 until placed)
  const leadRef = useRef(-1);
  const [rowVisible, setRowVisible] = useState(false);
  const hoverRef = useRef(false);         // mouse over the row: a finished video waits a moment before sliding
  const holdRef = useRef(false);          // touching / keyboard focus / video open fullscreen: no slide until released
  const pendingRef = useRef(false);       // a video finished while held: slide once released
  const animUntilRef = useRef(0);         // scroll events before this time are our own slide
  const settleTimerRef = useRef(null);
  const hoverTimerRef = useRef(null);

  const bikeStats = useMemo(() => pickCleanHighlights(twoWheelers, ['Classic 350', 'Himalayan 450', 'Honda Activa 6G'], 250), [twoWheelers]);
  const luxStats = useMemo(() => pickCleanHighlights(luxuryCars, ['BMW 3 Series', 'Mercedes C-Class', 'Fortuner 4x4'], 2500), [luxuryCars]);

  // bikes and cars alternate; each kind has its own colours, button, model names and "from" price
  const reels = useMemo(() => {
    const kinds = {
      bike: {
        icon: Bike,
        badgeBg: 'rgba(255, 96, 38, 0.94)',
        accentText: '#FDBA74',
        ctaBg: '#FFB800',
        ctaColor: '#0B192C',
        ctaLabel: 'Explore Bikes',
        targetRowId: 'sd-row-two-wheelers',
        chips: bikeStats.chips,
        minPrice: bikeStats.minPrice,
      },
      car: {
        icon: Crown,
        badgeBg: 'rgba(124, 58, 237, 0.94)',
        accentText: '#DDD6FE',
        ctaBg: 'linear-gradient(135deg, #7C3AED 0%, #9333EA 100%)',
        ctaColor: '#FFFFFF',
        ctaLabel: 'Explore Luxury Fleet',
        targetRowId: 'sd-row-luxury-cars',
        chips: luxStats.chips,
        minPrice: luxStats.minPrice,
      },
    };
    return SPOTLIGHT_VIDEOS.map((v) => ({
      ...kinds[v.kind],
      id: v.id,
      pillLabel: v.pill,
      perkBadge: v.perk,
      eyebrow: v.eyebrow,
      title: v.title,
      caption: v.caption,
      videoSrc: `/videos/${v.video}.mp4`,
      posterSrc: `/videos/${v.poster}.jpg`,
    }));
  }, [bikeStats, luxStats]);

  // three copies, so the row can slide on forever in both directions without a visible jump
  const n = reels.length;
  const loopReels = useMemo(() => [0, 1, 2].flatMap((copy) => reels.map((r) => ({ reel: r, copy }))), [reels]);

  // where each card starts, in scroll pixels
  const offsets = () => {
    const el = trackRef.current;
    if (!el) return [];
    const items = [...el.querySelectorAll('.sd-spot-item')];
    const base = items.length ? items[0].offsetLeft : 0;
    return items.map((it) => it.offsetLeft - base);
  };

  // quick slide to card `target` (an index in loopReels), which then plays
  const slideTo = useCallback((target, smooth = true) => {
    const el = trackRef.current;
    const off = offsets();
    if (!el || off.length < 3 * n) return;
    const set = off[n] - off[0];
    let i = target;
    // stay in the middle copy: jump instantly to the identical card one copy over, then slide from there
    if (i >= 2 * n) { el.scrollLeft -= set; i -= n; }
    else if (i < n) { el.scrollLeft += set; i += n; }
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    animUntilRef.current = Date.now() + 900;
    el.scrollTo({ left: off[i], behavior: smooth && !reduce ? 'smooth' : 'auto' });
    leadRef.current = i;
    setLead(i);
  }, [n]);

  // the playing card's video has finished: slide on to the next one
  const advance = useCallback(() => {
    clearTimeout(hoverTimerRef.current);
    if (holdRef.current) { pendingRef.current = true; return; }
    if (hoverRef.current) {
      // the visitor may be about to click: give them a moment, then move on
      hoverTimerRef.current = setTimeout(() => {
        if (holdRef.current) pendingRef.current = true;
        else slideTo(leadRef.current + 1);
      }, 2500);
      return;
    }
    pendingRef.current = false;
    slideTo(leadRef.current + 1);
  }, [slideTo]);

  const hold = () => { holdRef.current = true; };
  const release = () => {
    holdRef.current = false;
    if (pendingRef.current) {
      pendingRef.current = false;
      setTimeout(() => { if (!holdRef.current) slideTo(leadRef.current + 1); }, 600);
    }
  };

  // start on the first card (bike), in the middle copy
  useEffect(() => {
    const t = setTimeout(() => {
      const off = offsets();
      if (trackRef.current && off.length >= 3 * n) {
        trackRef.current.scrollLeft = off[n];
        leadRef.current = n;
        setLead(n);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [n]);

  // videos play only while the row is on screen
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setRowVisible(true); return undefined; }
    const io = new IntersectionObserver((entries) => setRowVisible(entries.some((en) => en.isIntersecting)), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // no sliding away while a video is open fullscreen
  useEffect(() => {
    if (modalReel) hold();
    else if (holdRef.current) release();
  }, [modalReel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { clearTimeout(settleTimerRef.current); clearTimeout(hoverTimerRef.current); }, []);

  // after a swipe or drag, snap to the nearest card and play it
  const settle = useCallback(() => {
    const el = trackRef.current;
    const off = offsets();
    if (!el || off.length < 3 * n) return;
    let best = 0;
    off.forEach((o, i) => { if (Math.abs(o - el.scrollLeft) < Math.abs(off[best] - el.scrollLeft)) best = i; });
    if (best === leadRef.current && Math.abs(off[best] - el.scrollLeft) < 2) return;
    slideTo(best);
  }, [n, slideTo]);

  const onScroll = () => {
    if (Date.now() < animUntilRef.current) return;   // our own slide
    clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => { if (!dragRef.current) settle(); }, 180);
  };

  const step = (dir) => {
    if (leadRef.current < 0) return;
    pendingRef.current = false;
    clearTimeout(hoverTimerRef.current);
    slideTo(leadRef.current + dir);
  };

  // drag to scroll with the mouse (touch scrolls natively)
  const onMouseDown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const el = trackRef.current;
    dragRef.current = { x: e.pageX, left: el.scrollLeft, moved: false };
    draggedRef.current = false;
  };
  const onMouseMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.pageX - d.x;
    if (!d.moved && Math.abs(dx) > 5) { d.moved = true; setDragging(true); }
    if (d.moved) {
      e.preventDefault();
      trackRef.current.scrollLeft = d.left - dx * 1.2;
    }
  };
  const endDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    draggedRef.current = d.moved;
    setDragging(false);
    if (d.moved) settle();
  };
  // a drag that ends on a button must not press it
  const onClickCapture = (e) => {
    if (draggedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      draggedRef.current = false;
    }
  };

  const jumpTo = (targetRowId) => {
    if (onScrollToRow) {
      onScrollToRow(targetRowId);
      return;
    }
    document.getElementById(targetRowId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className="sd-spotlight-wrap" data-testid="selfdrive-video-spotlight">
      <style>{REEL_STYLES}</style>
      <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-end gap-2 mb-3">
        <div>
          <div className="d-inline-flex align-items-center gap-1 px-3 py-1 rounded-pill fw-bold text-uppercase mb-1" style={{ background: '#FFF7ED', color: '#C2410C', border: '1px solid #FED7AA', fontSize: 11, letterSpacing: 0.8 }}>
            <Sparkles size={12} /> WOW GOA Self-Drive Spotlight
          </div>
          <h2 className="mb-0" style={{ color: '#0B192C', fontWeight: 800, fontSize: 'clamp(1.25rem, 2.5vw, 1.65rem)' }}>
            Ride Together at Golden Hour. Drive Luxury on Your Terms.
          </h2>
        </div>
        <span className="text-muted small">Verified bikes &amp; luxury cars · Airport &amp; hotel delivery</span>
      </div>

      <div
        className="sd-spot-row"
        role="region"
        aria-roledescription="carousel"
        aria-label="Self-drive videos"
        onMouseEnter={() => { hoverRef.current = true; }}
        onMouseLeave={() => { hoverRef.current = false; endDrag(); }}
        onFocusCapture={(e) => { if (e.target.matches(':focus-visible')) hold(); }}
        onBlurCapture={() => { if (holdRef.current && !modalReel) release(); }}
      >
        <button type="button" className="sd-spot-nav sd-spot-nav--prev" onClick={() => step(-1)} aria-label="Previous video" data-testid="sd-spot-prev">
          <ChevronLeft size={20} />
        </button>
        <div
          ref={trackRef}
          className={`sd-spot-track${dragging ? ' is-dragging' : ''}`}
          data-testid="sd-spot-track"
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={endDrag}
          onClickCapture={onClickCapture}
          onScroll={onScroll}
          onTouchStart={hold}
          onTouchEnd={release}
          onTouchCancel={release}
        >
          {loopReels.map(({ reel, copy }, idx) => (
            <div className="sd-spot-item" key={`${reel.id}-${copy}`}>
              <SpotlightReelCard
                reel={reel}
                copy={copy}
                active={idx === lead}
                rowVisible={rowVisible}
                preload={idx === lead || idx === lead + 1 ? 'auto' : 'none'}
                onEnded={advance}
                onJump={() => jumpTo(reel.targetRowId)}
                onWatchFull={(r) => setModalReel(r)}
              />
            </div>
          ))}
        </div>
        <button type="button" className="sd-spot-nav sd-spot-nav--next" onClick={() => step(1)} aria-label="Next video" data-testid="sd-spot-next">
          <ChevronRight size={20} />
        </button>
      </div>

      {modalReel && (
        <CinemaModal
          reel={modalReel}
          onClose={() => setModalReel(null)}
          onJump={() => jumpTo(modalReel.targetRowId)}
        />
      )}
    </div>
  );
}
