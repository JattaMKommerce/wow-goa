import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Bike, Crown, Maximize2, Pause, Play, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';

const REEL_STYLES = `
  @keyframes sdReelPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.85); }
  }
  .sd-spotlight-wrap {
    margin-bottom: 24px;
  }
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
  @media (max-width: 767px) {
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
            loop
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

function SpotlightReelCard({ reel, onJump, onWatchFull }) {
  const cardRef = useRef(null);
  const videoRef = useRef(null);
  const [userPaused, setUserPaused] = useState(false);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    const el = cardRef.current;
    const vid = videoRef.current;
    if (!el || !vid) return undefined;

    const tryPlay = () => {
      if (!userPaused) vid.play().catch(() => {});
    };

    if (typeof IntersectionObserver === 'undefined') {
      tryPlay();
      return undefined;
    }

    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((en) => en.isIntersecting);
        if (visible && !userPaused) vid.play().catch(() => {});
        else vid.pause();
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [userPaused]);

  const togglePlay = (e) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      setUserPaused(false);
      vid.play().catch(() => {});
    } else {
      setUserPaused(true);
      vid.pause();
    }
  };

  const toggleMute = (e) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = !vid.muted;
    setMuted(vid.muted);
  };

  const Icon = reel.icon;

  return (
    <div ref={cardRef} className="sd-spotlight-card" data-testid={`sd-reel-${reel.id}`}>
      <video
        ref={videoRef}
        className="sd-spotlight-video"
        src={reel.videoSrc}
        poster={reel.posterSrc}
        autoPlay
        muted={muted}
        loop
        playsInline
        preload="metadata"
      />
      {/* Light top scrim (keeps badges readable over bright sky) + stronger bottom scrim for the caption;
          the middle of the footage stays untouched and vivid. */}
      <div
        data-testid={`sd-reel-scrim-${reel.id}`}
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
              style={{ animation: userPaused ? 'none' : 'sdReelPulse 1.4s infinite' }}
            />
            {reel.pillLabel}
          </span>
          <span className="sd-spotlight-pill sd-spotlight-pill--glass">
            {reel.perkBadge}
          </span>
        </div>

        <div className="sd-spotlight-ctrls">
          <button type="button" className="sd-spotlight-ctrl" onClick={togglePlay} aria-label={userPaused ? `Play ${reel.title} video` : `Pause ${reel.title} video`} title={userPaused ? 'Play video' : 'Pause video'}>
            {userPaused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button type="button" className="sd-spotlight-ctrl" onClick={toggleMute} aria-label={muted ? 'Unmute video' : 'Mute video'} title={muted ? 'Unmute' : 'Mute'}>
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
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

  const bikeStats = useMemo(() => pickCleanHighlights(twoWheelers, ['Classic 350', 'Himalayan 450', 'Honda Activa 6G'], 250), [twoWheelers]);
  const luxStats = useMemo(() => pickCleanHighlights(luxuryCars, ['BMW 3 Series', 'Mercedes C-Class', 'Fortuner 4x4'], 2500), [luxuryCars]);

  const reels = useMemo(() => [
    {
      id: 'couple-bikes',
      icon: Bike,
      pillLabel: 'COUPLE RIDE · GOA COAST',
      perkBadge: '2 Helmets Included',
      eyebrow: 'Couple Coastal Rides · Two Wheelers',
      title: 'Two Hearts. One Open Goa Road.',
      caption: 'Ride palm-lined coastal roads from Vagator cliffs to Palolem beaches together — verified cruisers & scooters ready in minutes.',
      videoSrc: '/videos/couple-bike-ride.mp4',
      posterSrc: '/videos/couple-bike-poster.jpg',
      badgeBg: 'rgba(255, 96, 38, 0.94)',
      accentText: '#FDBA74',
      ctaBg: '#FFB800',
      ctaColor: '#0B192C',
      ctaLabel: 'Explore Bikes',
      targetRowId: 'sd-row-two-wheelers',
      chips: bikeStats.chips,
      minPrice: bikeStats.minPrice,
    },
    {
      id: 'luxury-cars',
      icon: Crown,
      pillLabel: 'LUXURY SELF-DRIVE',
      perkBadge: 'Self-Drive · No Chauffeur',
      eyebrow: 'Real Luxury Self-Drive · Drive Yourself',
      title: 'Real Luxury. Pure Self-Drive Thrill.',
      caption: 'Take the wheel of BMWs, Mercedes-Benz, Audis & Fortuner 4x4s with doorstep delivery at Mopa, Dabolim or your Goa villa.',
      videoSrc: '/videos/luxury-car-drive.mp4',
      posterSrc: '/videos/luxury-car-poster.jpg',
      badgeBg: 'rgba(124, 58, 237, 0.94)',
      accentText: '#DDD6FE',
      ctaBg: 'linear-gradient(135deg, #7C3AED 0%, #9333EA 100%)',
      ctaColor: '#FFFFFF',
      ctaLabel: 'Explore Luxury Fleet',
      targetRowId: 'sd-row-luxury-cars',
      chips: luxStats.chips,
      minPrice: luxStats.minPrice,
    },
  ], [bikeStats, luxStats]);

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

      <div className="row g-3 g-lg-4">
        {reels.map((reel) => (
          <div className="col-12 col-lg-6" key={reel.id}>
            <SpotlightReelCard
              reel={reel}
              onJump={() => jumpTo(reel.targetRowId)}
              onWatchFull={(r) => setModalReel(r)}
            />
          </div>
        ))}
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
