import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, LogIn, MapPin, Navigation, User } from 'lucide-react';
import * as api from '../../services/api';

/** Shared pieces for the tour guide screens: maps, customer code login, small UI helpers. */

export const NAVY = '#0D1B2E';
export const ORANGE = '#FF6333';
export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
export const fmtDT = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return s || '-';
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1];
  if (!m[4]) return `${Number(m[3])} ${mo} ${m[1]}`;
  const h = Number(m[4]);
  return `${Number(m[3])} ${mo} ${m[1]}, ${((h + 11) % 12) + 1}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
};
export const fmtTime = (s) => { const t = String(s || '').slice(11, 16); if (!t) return ''; const h = Number(t.slice(0, 2)); return `${((h + 11) % 12) + 1}:${t.slice(3)} ${h < 12 ? 'AM' : 'PM'}`; };
export const hours = (min) => { const h = Number(min || 0) / 60; return `${h % 1 ? h.toFixed(1) : h} h`; };

export const BOOKING_STYLE = {
  REQUESTED: ['#FFFBEB', '#B45309'], PENDING_ASSIGNMENT: ['#FFFBEB', '#B45309'], ASSIGNED: ['#FFFBEB', '#B45309'],
  ACCEPTED: ['#EFF6FF', '#1D4ED8'], CONFIRMED: ['#F0FDF4', '#15803D'], ON_THE_WAY: ['#ECFEFF', '#0E7490'], ARRIVED: ['#ECFEFF', '#0E7490'],
  IN_PROGRESS: ['#ECFEFF', '#0E7490'], COMPLETED: ['#F0FDF4', '#166534'], CANCELLED: ['#F1F5F9', '#475569'], REJECTED: ['#FEF2F2', '#B91C1C'], NO_SHOW: ['#FEF2F2', '#B91C1C'],
};
export function BookingBadge({ status, label }) {
  const [bg, fg] = BOOKING_STYLE[status] || ['#F1F5F9', '#475569'];
  return <span className="badge rounded-pill" style={{ background: bg, color: fg, border: `1px solid ${fg}33`, fontWeight: 700, whiteSpace: 'nowrap', alignSelf: 'flex-start', height: 'fit-content' }}>{label || status}</span>;
}
export function PayBadge({ status, label }) {
  const map = { PAID: 'bg-success-subtle text-success-emphasis', PAYMENT_PENDING: 'bg-info-subtle text-info-emphasis', PAYMENT_FAILED: 'bg-danger-subtle text-danger-emphasis', REFUND_PENDING: 'bg-warning-subtle text-warning-emphasis', REFUNDED: 'bg-secondary-subtle text-secondary-emphasis', PARTIALLY_REFUNDED: 'bg-secondary-subtle text-secondary-emphasis' };
  return <span className={`badge rounded-pill ${map[status] || 'bg-light text-dark border'}`}>{label || status}</span>;
}

/** Private / approved guide photo, loaded through the API. */
export function GuidePhoto({ guideId, hasPhoto, size = 56, round = true }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!guideId || !hasPhoto) return undefined;
    let u = ''; let alive = true;
    api.guidePhotoView(guideId).then((r) => { if (alive && r?.success) { u = r.url; setUrl(r.url); } });
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [guideId, hasPhoto]);
  return (
    <div className={`${round ? 'rounded-circle' : 'rounded-3'} overflow-hidden bg-light d-flex align-items-center justify-content-center flex-shrink-0`} style={{ width: size, height: size }}>
      {url ? <img src={url} alt="Guide" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={size * 0.45} className="text-muted" />}
    </div>
  );
}

// ── Leaflet (same CDN + OpenStreetMap tiles as the cab map) ──
export function loadLeaflet() {
  return new Promise((resolve, reject) => {
    if (window.L) { resolve(window.L); return; }
    if (!document.getElementById('leaflet-cdn-css')) {
      const link = document.createElement('link'); link.id = 'leaflet-cdn-css'; link.rel = 'stylesheet'; link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    let s = document.getElementById('leaflet-cdn-js');
    if (!s) { s = document.createElement('script'); s.id = 'leaflet-cdn-js'; s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; document.head.appendChild(s); }
    const t0 = Date.now();
    const iv = setInterval(() => { if (window.L) { clearInterval(iv); resolve(window.L); } else if (Date.now() - t0 > 15000) { clearInterval(iv); reject(new Error('Map could not load')); } }, 150);
  });
}
const dot = (L, color, label) => L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14],
  html: `<div style="width:28px;height:28px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;color:#fff;font:700 11px Arial">${label}</div>` });

// Names come from users: escape before putting them into map pop-up HTML.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- live-tracking map helpers ---------- */
function ensureMapStyle() {
  if (document.getElementById('gl-map-style')) return;
  const s = document.createElement('style'); s.id = 'gl-map-style';
  s.textContent = `
.gl-pin{position:relative;width:34px;height:34px}
.gl-pin .gl-pulse{position:absolute;left:-10px;top:-10px;width:54px;height:54px;border-radius:50%;background:rgba(255,99,51,.35);animation:glpulse 1.8s ease-out infinite}
.gl-pin .gl-core{position:absolute;inset:0;border-radius:50%;background:${ORANGE};border:3px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;color:#fff;font:800 12px/1 Arial}
.gl-pin.stale .gl-pulse{display:none}.gl-pin.stale .gl-core{background:#94A3B8}
.gl-pin.paused .gl-core{background:#F59E0B}
@keyframes glpulse{0%{transform:scale(.45);opacity:.95}100%{transform:scale(1.35);opacity:0}}
.leaflet-tooltip.gl-tip{background:${NAVY};color:#fff;border:0;border-radius:999px;padding:4px 11px;font:600 12px/1.3 system-ui,-apple-system,Arial;box-shadow:0 3px 10px rgba(0,0,0,.3);white-space:nowrap}
.leaflet-tooltip-top.gl-tip:before{border-top-color:${NAVY}}
.gl-mapbtn{position:absolute;z-index:500;right:10px;top:10px;border:0;border-radius:999px;background:#fff;color:${NAVY};font:600 12px system-ui,Arial;padding:7px 13px;box-shadow:0 2px 10px rgba(0,0,0,.25);cursor:pointer}
.gl-mapbtn:hover{background:#FFF4EE}`;
  document.head.appendChild(s);
}
const guidePin = (L, state, letter = 'G') => L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], tooltipAnchor: [0, -18], popupAnchor: [0, -18],
  html: `<div class="gl-pin ${state}"><span class="gl-pulse"></span><span class="gl-core">${letter}</span></div>` });
const pinState = (s) => (s.stale ? 'stale' : s.tracking === 'PAUSED' ? 'paused' : 'live');
/** Move a marker smoothly to the new point instead of jumping. */
function glide(marker, to, ms = 1400) {
  const from = marker.getLatLng();
  if (marker._glideRaf) cancelAnimationFrame(marker._glideRaf);
  if (Math.abs(from.lat - to[0]) < 1e-7 && Math.abs(from.lng - to[1]) < 1e-7) return;
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms); const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
    marker.setLatLng([from.lat + (to[0] - from.lat) * e, from.lng + (to[1] - from.lng) * e]);
    marker._glideRaf = k < 1 ? requestAnimationFrame(step) : null;
  };
  marker._glideRaf = requestAnimationFrame(step);
}
const kmBetween = (a1, o1, a2, o2) => { const r = (x) => (x * Math.PI) / 180; const d = Math.sin(r(a2 - a1) / 2) ** 2 + Math.cos(r(a1)) * Math.cos(r(a2)) * Math.sin(r(o2 - o1) / 2) ** 2; return 12742 * Math.asin(Math.min(1, Math.sqrt(d))); };
/** Add a point to the trail line (skips tiny GPS jitter, keeps the last 500 points). */
function addTrail(line, pts, lat, lng) {
  const p = pts[pts.length - 1];
  if (p && kmBetween(p[0], p[1], lat, lng) < 0.004) return;
  pts.push([lat, lng]); if (pts.length > 500) pts.shift();
  line.setLatLngs(pts);
}
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const ago = (s) => (s == null ? 'no location yet' : s < 60 ? `updated ${s}s ago` : `updated ${Math.round(s / 60)} min ago`);

/** Live position of the guide for one booking (customer or staff). Polls every 5 seconds. */
export function GuideLiveMap({ bookingId, asCustomer = false, height = 340 }) {
  const box = useRef(null); const map = useRef(null); const gm = useRef(null); const mm = useRef(null); const acc = useRef(null);
  const trail = useRef(null); const pts = useRef([]); const fitted = useRef(false); const followRef = useRef(true);
  const [live, setLive] = useState(null); const [err, setErr] = useState(''); const [follow, setFollow] = useState(true);
  useEffect(() => {
    let alive = true; let timer = null;
    const tick = async () => {
      const r = await api.guideAction('guide_gps_live', { booking_id: bookingId }, asCustomer);
      if (!alive) return;
      if (r?.success) { setLive(r); setErr(''); } else setErr(r?.error || 'Live location unavailable.');
      timer = setTimeout(tick, document.visibilityState === 'hidden' ? 15000 : 5000);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [bookingId, asCustomer]);
  const setFollowing = (v) => { followRef.current = v; setFollow(v); };
  useEffect(() => {
    if (!live || !box.current) return;
    loadLeaflet().then((L) => {
      ensureMapStyle();
      if (map.current && map.current.getContainer() !== box.current) { map.current.remove(); map.current = null; gm.current = null; mm.current = null; acc.current = null; trail.current = null; pts.current = []; fitted.current = false; }
      if (!map.current) {
        map.current = L.map(box.current, { zoomControl: true }).setView([live.lat || live.meeting_lat || 15.4909, live.lng || live.meeting_lng || 73.8278], 15);
        L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR }).addTo(map.current);
        trail.current = L.polyline([], { color: ORANGE, weight: 4, opacity: 0.75, dashArray: '1 7', lineCap: 'round' }).addTo(map.current);
        map.current.on('dragstart', () => setFollowing(false)); // the viewer moved the map: stop auto-following
      }
      if (live.meeting_lat && live.meeting_lng && !mm.current) {
        mm.current = L.marker([live.meeting_lat, live.meeting_lng], { icon: dot(L, NAVY, 'M') }).addTo(map.current).bindTooltip(`Meeting point${live.meeting_point ? ': ' + esc(live.meeting_point) : ''}`);
      }
      if (live.lat && live.lng) {
        const to = [live.lat, live.lng];
        if (!gm.current) {
          gm.current = L.marker(to, { icon: guidePin(L, pinState(live)), zIndexOffset: 1000 }).addTo(map.current)
            .bindTooltip(asCustomer ? 'Your guide' : 'Guide', { permanent: true, direction: 'top', className: 'gl-tip' });
        } else { glide(gm.current, to); gm.current.setIcon(guidePin(L, pinState(live))); }
        const radius = Math.min(Number(live.accuracy) || 0, 400);
        if (radius > 15) {
          if (!acc.current) acc.current = L.circle(to, { radius, color: ORANGE, weight: 1, opacity: 0.4, fillColor: ORANGE, fillOpacity: 0.08, interactive: false }).addTo(map.current);
          else { acc.current.setLatLng(to); acc.current.setRadius(radius); }
        } else if (acc.current) { acc.current.remove(); acc.current = null; }
        addTrail(trail.current, pts.current, live.lat, live.lng);
        if (!fitted.current) {
          fitted.current = true;
          if (mm.current) map.current.fitBounds(L.latLngBounds([to, [live.meeting_lat, live.meeting_lng]]).pad(0.3), { maxZoom: 16 }); else map.current.setView(to, 16);
        } else if (followRef.current && !map.current.getBounds().pad(-0.2).contains(to)) {
          map.current.panTo(to, { animate: true, duration: 1 }); // keep the guide in view while they move
        }
      }
    }).catch(() => setErr('The map could not load. Check your connection.'));
  }, [live, asCustomer]);
  useEffect(() => () => { if (map.current) { map.current.remove(); map.current = null; } }, []);
  const recenter = () => { setFollowing(true); if (map.current && gm.current) map.current.setView(gm.current.getLatLng(), Math.max(map.current.getZoom(), 16), { animate: true }); };

  if (err && !live) return <div className="alert alert-warning small mb-0">{err}</div>;
  if (!live) return <div className="text-muted small py-3 text-center"><Loader2 size={14} className="spin me-1" />Loading live location…</div>;
  if (!live.live) return <div className="alert alert-light border small mb-0 d-flex gap-2 align-items-center"><MapPin size={15} /> {live.message || 'Live location is not available now.'}</div>;
  const age = live.age_seconds;
  const dist = live.lat && live.meeting_lat ? kmBetween(live.lat, live.lng, live.meeting_lat, live.meeting_lng) : null;
  return (
    <div>
      <div style={{ position: 'relative' }}>
        <div ref={box} style={{ height, borderRadius: 12, overflow: 'hidden', border: '1px solid #E2E8F0' }} aria-label="Live map of your guide" />
        {!follow && live.lat && <button type="button" className="gl-mapbtn" onClick={recenter}>◎ Follow guide</button>}
      </div>
      <div className="d-flex flex-wrap justify-content-between small mt-2 gap-2">
        <span><Navigation size={13} className="me-1" style={{ color: ORANGE }} />{live.status_label}{live.tracking === 'PAUSED' ? ' · tracking paused' : ''}{dist != null ? ` · ${dist < 1 ? `${Math.round(dist * 1000)} m` : `${dist.toFixed(1)} km`} from the meeting point` : ''}</span>
        <span className={live.stale ? 'text-danger fw-semibold' : 'text-muted'}>
          {age == null ? 'Waiting for the first location…' : live.stale ? <><AlertTriangle size={13} className="me-1" />Last location {Math.max(1, Math.round(age / 60))} min old - the guide may have weak signal</> : <><span className="rounded-circle me-1" style={{ width: 8, height: 8, background: '#16A34A', display: 'inline-block' }} />Live · {ago(age)}</>}
        </span>
      </div>
    </div>
  );
}

/** Admin map of every guide currently tracking. Pins glide to new positions; the view is only re-fitted when a guide appears. */
export function GuideTrackingMap({ sessions, height = 460, focus = null }) {
  const box = useRef(null); const map = useRef(null); const items = useRef(new Map()); const known = useRef('');
  const fitAll = (L) => {
    const all = [...items.current.values()].map((x) => x.marker.getLatLng());
    if (!map.current || !all.length) return;
    if (all.length === 1) map.current.setView(all[0], 16, { animate: true }); else map.current.fitBounds((L || window.L).latLngBounds(all).pad(0.35), { maxZoom: 16 });
  };
  useEffect(() => {
    if (!box.current) return;
    loadLeaflet().then((L) => {
      ensureMapStyle();
      if (!map.current) {
        map.current = L.map(box.current).setView([15.4909, 73.8278], 10);
        L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTR }).addTo(map.current);
      }
      const seen = new Set();
      (sessions || []).forEach((s) => {
        if (s.lat == null) return;
        seen.add(s.booking_id);
        const to = [s.lat, s.lng]; const name = String(s.guide || '').replace(/\s*\([^)]*\)\s*$/, '');
        const pop = `<b>${esc(s.guide)}</b><br>Booking ${esc(s.booking_code)} · ${esc(String(s.booking_status).replace(/_/g, ' ').toLowerCase())}<br>Customer: ${esc(s.customer)}${s.meeting_point ? `<br>Meeting point: ${esc(s.meeting_point)}` : ''}<br>${s.tracking === 'PAUSED' ? 'Tracking paused · ' : ''}${ago(s.age_seconds)}${s.stale ? '<br><span style="color:#b91c1c">Location is old</span>' : ''}`;
        let it = items.current.get(s.booking_id);
        if (!it) {
          const trail = L.polyline([], { color: ORANGE, weight: 4, opacity: 0.7, dashArray: '1 7', lineCap: 'round' }).addTo(map.current);
          const marker = L.marker(to, { icon: guidePin(L, pinState(s)), zIndexOffset: s.stale ? 400 : 1000 }).addTo(map.current)
            .bindTooltip(esc(name), { permanent: true, direction: 'top', className: 'gl-tip' }).bindPopup(pop);
          it = { marker, trail, pts: [] }; items.current.set(s.booking_id, it);
        } else {
          glide(it.marker, to); it.marker.setIcon(guidePin(L, pinState(s))); it.marker.setZIndexOffset(s.stale ? 400 : 1000); it.marker.setPopupContent(pop);
        }
        addTrail(it.trail, it.pts, s.lat, s.lng);
      });
      // guides that stopped tracking: remove their pin and trail
      [...items.current.keys()].forEach((k) => { if (!seen.has(k)) { const it = items.current.get(k); it.marker.remove(); it.trail.remove(); items.current.delete(k); } });
      const key = [...seen].sort().join('|');
      if (key && key !== known.current && [...seen].some((k) => !known.current.split('|').includes(k))) fitAll(L); // only when a new guide appears
      known.current = key;
    }).catch(() => {});
  }, [sessions]); // eslint-disable-line
  useEffect(() => {
    if (!focus || !map.current) return;
    const it = items.current.get(focus.id);
    if (it) { map.current.setView(it.marker.getLatLng(), Math.max(map.current.getZoom(), 16), { animate: true }); it.marker.openPopup(); }
  }, [focus]);
  useEffect(() => () => { if (map.current) { map.current.remove(); map.current = null; items.current.clear(); } }, []);
  const count = (sessions || []).filter((s) => s.lat != null).length;
  return (
    <div style={{ position: 'relative' }}>
      <div ref={box} style={{ height, borderRadius: 12, overflow: 'hidden', border: '1px solid #E2E8F0' }} aria-label="Live map of guides on tour" />
      {count > 0 && <button type="button" className="gl-mapbtn" onClick={() => fitAll()}>◎ Show {count > 1 ? `all ${count} guides` : 'the guide'}</button>}
    </div>
  );
}

/** Customer sign-in with a code sent to e-mail (same OTP login as the customer portal). */
export function CustomerCodeLogin({ onLoggedIn, title = 'Sign in to book' }) {
  const [step, setStep] = useState('phone');
  const [phone, setPhone] = useState(''); const [email, setEmail] = useState(''); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [sentTo, setSentTo] = useState('');
  const e164 = () => { const d = phone.replace(/\D/g, ''); return d.length >= 10 ? `+91${d.slice(-10)}` : ''; };
  const send = async (e) => {
    e?.preventDefault?.();
    if (!e164()) { setErr('Enter your 10-digit mobile number.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErr('Enter your email - the sign-in code is sent there.'); return; }
    setBusy(true); setErr('');
    const r = await api.sendCustomerOtp(e164(), email.trim()).catch(() => null);
    setBusy(false);
    if (r?.success) { setSentTo(r.masked_email || email.trim()); setStep('code'); } else setErr(r?.error || 'Could not send the code. Please try again.');
  };
  const verify = async (e) => {
    e?.preventDefault?.();
    if (!/^\d{4,6}$/.test(code.trim())) { setErr('Enter the code from your email.'); return; }
    setBusy(true); setErr('');
    const r = await api.verifyCustomerOtp(e164(), email.trim(), code.trim()).catch(() => null);
    setBusy(false);
    if (r?.success && r.customer?.token) {
      try {
        localStorage.setItem('customerUser', JSON.stringify(r.customer));
        window.dispatchEvent(new Event('customer-session-updated'));
      } catch { /* storage blocked */ }
      onLoggedIn?.(r.customer);
    } else setErr(r?.error || 'Incorrect code.');
  };
  return (
    <div className="border rounded-4 p-3 bg-white">
      <div className="fw-bold mb-1 d-flex align-items-center gap-2" style={{ color: NAVY }}><LogIn size={16} /> {title}</div>
      {step === 'phone' ? (
        <form onSubmit={send}>
          <div className="small text-muted mb-2">We send a one-time code to your email. No password needed.</div>
          <div className="row g-2">
            <div className="col-sm-5"><input className="form-control form-control-sm" inputMode="numeric" placeholder="Mobile number" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, '').slice(0, 14))} autoComplete="tel" aria-label="Mobile number" /></div>
            <div className="col-sm-7"><input className="form-control form-control-sm" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" aria-label="Email" /></div>
          </div>
          <button type="submit" className="btn btn-sm rounded-pill px-3 mt-2 text-white fw-bold" style={{ background: ORANGE }} disabled={busy}>{busy ? <Loader2 size={13} className="spin me-1" /> : null}Send code</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <div className="small text-muted mb-2">Enter the code sent to {sentTo}.</div>
          <div className="d-flex gap-2">
            <input className="form-control form-control-sm" style={{ maxWidth: 140 }} inputMode="numeric" placeholder="Code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="Sign-in code" autoFocus />
            <button type="submit" className="btn btn-sm rounded-pill px-3 text-white fw-bold" style={{ background: ORANGE }} disabled={busy}>{busy ? <Loader2 size={13} className="spin me-1" /> : null}Verify</button>
            <button type="button" className="btn btn-sm btn-link" onClick={() => { setStep('phone'); setCode(''); }}>Change</button>
          </div>
        </form>
      )}
      {err && <div className="text-danger small mt-2">{err}</div>}
    </div>
  );
}
