import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, AlertCircle, Copy, CheckCircle2, Camera, RefreshCw } from 'lucide-react';
import { salesApi } from '../../services/api';

// Shared pieces of the Online Sales portal. All times from the server are UTC 'Y-m-d H:i:s';
// they are shown in India time.

export const BRAND = '#FF6333';

export const STAGES = [
  { id: 'new', label: 'New', color: '#64748b' },
  { id: 'assigned', label: 'Assigned', color: '#0ea5e9' },
  { id: 'contacted', label: 'Contacted', color: '#6366f1' },
  { id: 'interested', label: 'Interested', color: '#a855f7' },
  { id: 'quote_sent', label: 'Quote sent', color: '#f59e0b' },
  { id: 'won', label: 'Won', color: '#16a34a' },
  { id: 'lost', label: 'Lost', color: '#dc2626' }
];
export const SERVICE_STAGE_LABELS = { won: 'Resolved', lost: 'Closed', quote_sent: 'Solution sent', interested: 'In progress' };
export const stageInfo = (id) => STAGES.find((s) => s.id === id) || STAGES[0];

export const LOST_REASONS = ['Price too high', 'Booked elsewhere', 'Plan cancelled', 'No reply after follow-ups', 'Wrong number', 'Only enquiring', 'Dates not available'];
export const SOURCES = ['Phone call', 'Walk-in', 'WhatsApp', 'Instagram', 'Facebook', 'Referral', 'Email', 'Website', 'Other'];

const toDate = (utc) => (utc ? new Date(String(utc).replace(' ', 'T') + (String(utc).endsWith('Z') ? '' : 'Z')) : null);
export function fmtDateTime(utc) {
  const d = toDate(utc);
  if (!d || isNaN(d)) return '—';
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
}
export function fmtDate(ymdOrUtc) {
  if (!ymdOrUtc) return '—';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(ymdOrUtc) ? new Date(ymdOrUtc + 'T00:00:00+05:30') : toDate(ymdOrUtc);
  if (!d || isNaN(d)) return '—';
  return d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
}
export function fmtAgo(utc) {
  const d = toDate(utc);
  if (!d || isNaN(d)) return '';
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}
export const fmtMoney = (v) => '₹' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const fmtMinutes = (m) => (m === null || m === undefined ? '—' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

/** India date 'YYYY-MM-DD' (today + offset days). */
export function istDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' });
}
/** Value for <input type="datetime-local"> in India time, minutes from now. */
export function istInput(minutesFromNow = 0) {
  const d = new Date(Date.now() + minutesFromNow * 60000);
  return d.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).replace(' ', 'T').slice(0, 16);
}
export const firstDayOfMonth = () => istDate().slice(0, 8) + '01';

export function StageBadge({ stage, service }) {
  const s = stageInfo(stage);
  const label = service && SERVICE_STAGE_LABELS[stage] ? SERVICE_STAGE_LABELS[stage] : s.label;
  return <span className="badge rounded-pill" style={{ background: s.color + '1a', color: s.color, border: `1px solid ${s.color}55` }} data-testid="stage-badge">{label}</span>;
}

export function ResponseBadge({ lead }) {
  const r = lead.response;
  if (!r) return null;
  const map = {
    waiting: ['text-bg-light border', `Reply due · ${fmtMinutes(lead.response_minutes)}`],
    overdue: ['text-bg-warning', `Late · ${fmtMinutes(lead.response_minutes)}`],
    alert: ['text-bg-danger', `Waiting ${fmtMinutes(lead.response_minutes)}`],
    on_time: ['text-bg-success', `Replied in ${fmtMinutes(lead.response_minutes)}`],
    late: ['text-bg-secondary', `Replied in ${fmtMinutes(lead.response_minutes)}`],
    unassigned: ['text-bg-dark', 'Not assigned']
  };
  const [cls, label] = map[r] || ['text-bg-light', r];
  return <span className={`badge ${cls}`} data-testid="response-badge">{label}</span>;
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert-danger py-2 small d-flex align-items-start gap-2" role="alert">
      <AlertCircle size={16} className="mt-1 flex-shrink-0" />
      <div className="flex-grow-1">{error}</div>
      {onRetry && <button type="button" className="btn btn-sm btn-outline-danger py-0" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="text-muted small text-center py-4" data-testid="sales-empty">{children}</div>;
}

export function Card({ title, actions, children, className = '', testid }) {
  return (
    <div className={`bg-white rounded-3 border p-3 ${className}`} data-testid={testid}>
      {(title || actions) && (
        <div className="d-flex align-items-center justify-content-between gap-2 mb-3 flex-wrap">
          {title && <h2 className="h6 fw-bold mb-0">{title}</h2>}
          {actions && <div className="d-flex gap-2 flex-wrap">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function Stat({ label, value, hint, tone, testid }) {
  return (
    <div className="col-6 col-md-4 col-xl-3">
      <div className="bg-white rounded-3 border p-3 h-100" data-testid={testid}>
        <div className="text-muted small">{label}</div>
        <div className={`fs-4 fw-bold ${tone ? 'text-' + tone : ''}`}>{value}</div>
        {hint && <div className="text-muted" style={{ fontSize: 12 }}>{hint}</div>}
      </div>
    </div>
  );
}

/** Centred dialog; full screen on phones. */
export function Modal({ title, onClose, children, footer, wide, testid }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-0 p-sm-3" style={{ zIndex: 2000, background: 'rgba(15,23,42,.55)' }} role="dialog" aria-modal="true" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{'.sales-modal{width:100%;height:100%;max-height:100vh}@media (min-width:576px){.sales-modal{height:auto;max-height:90vh;border-radius:1rem}}'}</style>
      <div className="sales-modal bg-white d-flex flex-column" style={{ maxWidth: wide ? 760 : 480 }} data-testid={testid}>
        <div className="d-flex align-items-center justify-content-between px-3 py-2 border-bottom">
          <h2 className="h6 fw-bold mb-0">{title}</h2>
          <button type="button" className="btn btn-sm btn-light" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="p-3 overflow-auto flex-grow-1">{children}</div>
        {footer && <div className="px-3 py-2 border-top d-flex gap-2 justify-content-end flex-wrap">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

/** One-time password display (the server never shows it again). */
export function PasswordDialog({ title, username, password, onClose, emailed }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title={title} onClose={onClose} testid="sales-password-dialog"
      footer={<button type="button" className="btn btn-primary" onClick={onClose}>I have noted it</button>}>
      <div className="d-flex align-items-center gap-2 mb-2"><CheckCircle2 className="text-success" size={20} /> <span className="small">Username: <code>{username}</code> · Portal: <code>/sales</code></span></div>
      <label className="form-label small fw-semibold">Temporary password</label>
      <div className="input-group mb-2">
        <input className="form-control font-monospace" readOnly value={password} data-testid="sales-one-time-password" onFocus={(e) => e.target.select()} />
        <button type="button" className="btn btn-outline-secondary" onClick={async () => { try { await navigator.clipboard.writeText(password); setCopied(true); } catch (e) {} }}><Copy size={15} /> {copied ? 'Copied' : 'Copy'}</button>
      </div>
      <div className="alert alert-warning py-2 small mb-0">Shown only now. Give it in person or by phone, not by email. They must choose their own password at the first sign-in.{emailed ? ' A set-password link (valid 24 hours) was also emailed to them.' : ''}</div>
    </Modal>
  );
}

/** Load data from an Online Sales action; reload() refreshes; optional polling. */
export function useSales(action, body, deps = [], pollMs = 0) {
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const alive = useRef(true);
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const data = await salesApi(action, bodyRef.current || {});
      if (alive.current) setState({ loading: false, error: '', data });
    } catch (err) {
      if (alive.current) setState((s) => ({ loading: false, error: err.message || 'Could not load.', data: quiet ? s.data : null }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action, ...deps]);
  useEffect(() => {
    alive.current = true;
    load();
    let t = null;
    if (pollMs > 0) t = setInterval(() => { if (!document.hidden) load(true); }, pollMs);
    return () => { alive.current = false; if (t) clearInterval(t); };
  }, [load, pollMs]);
  return { ...state, reload: load };
}

/** Run an action with busy / error state; returns the result or null. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(async (action, body) => {
    setBusy(true); setError('');
    try { return await salesApi(action, body); } catch (err) { setError(err.message || 'Something went wrong.'); return null; } finally { setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

/** Shrinks a photo to at most 1280 px JPEG (keeps uploads small on mobile data). */
export function shrinkImage(src, max = 1280) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('The photo could not be read.'));
    img.src = src;
  });
}

/** Live camera (front camera on phones); falls back to the phone's camera / file picker. */
export function CameraCapture({ value, onChange, facing = 'user', label = 'Take photo', liveOnly = false, onMeta, stamp }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [live, setLive] = useState(false);
  const [err, setErr] = useState('');
  const stop = () => { if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; } setLive(false); };
  useEffect(() => stop, []);
  const start = async () => {
    setErr('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 } }, audio: false });
      streamRef.current = s; setLive(true);
      setTimeout(() => { if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play().catch(() => {}); } }, 0);
    } catch (e) { setErr(liveOnly ? 'Camera not available. Allow camera access for this site (a gallery photo is not accepted here).' : 'Camera not available here. Use "Choose photo" instead.'); }
  };
  const snap = async () => {
    const v = videoRef.current; if (!v) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth || 640; c.height = v.videoHeight || 480;
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    if (stamp) drawStamp(c, typeof stamp === 'function' ? stamp() : stamp);
    onChange(await shrinkImage(c.toDataURL('image/jpeg', 0.9)));
    if (onMeta) onMeta({ source: 'camera', takenAt: Date.now() });
    stop();
  };
  const pick = (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = async () => { try { onChange(await shrinkImage(r.result)); } catch (x) { setErr(x.message); } };
    r.readAsDataURL(f);
  };
  return (
    <div data-testid="camera-capture">
      {err && <div className="text-danger small mb-1">{err}</div>}
      {live ? (
        <div className="mb-2">
          <video ref={videoRef} playsInline muted className="w-100 rounded border" style={{ maxHeight: 280, background: '#000' }} />
          <div className="d-flex gap-2 mt-2"><button type="button" className="btn btn-sm btn-primary" onClick={snap}><Camera size={14} /> Capture</button><button type="button" className="btn btn-sm btn-outline-secondary" onClick={stop}>Cancel</button></div>
        </div>
      ) : value ? (
        <div className="mb-2">
          <img src={value} alt="Captured" className="rounded border" style={{ maxWidth: '100%', maxHeight: 220 }} />
          <div><button type="button" className="btn btn-link btn-sm px-0" onClick={() => onChange('')}><RefreshCw size={13} /> Retake</button></div>
        </div>
      ) : (
        <div className="d-flex gap-2 flex-wrap">
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={start}><Camera size={14} /> {label}</button>
          {!liveOnly && <label className="btn btn-sm btn-outline-secondary mb-0">Choose photo<input type="file" accept="image/*" capture={facing} className="d-none" onChange={pick} data-testid="camera-file" /></label>}
        </div>
      )}
    </div>
  );
}

/** Part 6: writes name / date-time / place on the bottom of the photo (watermark). */
export function drawStamp(canvas, lines) {
  const list = (lines || []).filter(Boolean);
  if (!list.length) return;
  const ctx = canvas.getContext('2d');
  const size = Math.max(14, Math.round(canvas.width / 40));
  const pad = Math.round(size / 2);
  const h = list.length * (size + 4) + pad * 2;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, canvas.height - h, canvas.width, h);
  ctx.fillStyle = '#fff';
  ctx.font = `${size}px sans-serif`;
  list.forEach((t, i) => ctx.fillText(String(t).slice(0, 90), pad, canvas.height - h + pad + (i + 1) * (size + 4) - 4));
}

/** Current GPS position: resolves { lat, lng, accuracy }. */
export function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This device has no location service.')); return; }
    navigator.geolocation.getCurrentPosition(
      // mock: set when the Android app / browser reports a fake (mock) location (p.coords.isMock / p.mocked)
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0), mock: !!(p.mocked || p.coords.isMock || p.coords.mocked) }),
      (e) => reject(new Error(e.code === 1 ? 'Location permission was refused. Allow location for this site and try again.' : 'Could not get your location. Try again outdoors.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 }
    );
  });
}

/** Very small CSV reader (quoted fields, commas, new lines). Returns array of row arrays. */
export function parseCsv(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** Download rows as a CSV file (Excel opens it). */
export function downloadCsv(filename, header, rows) {
  const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const text = '﻿' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
