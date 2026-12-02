import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BadgeCheck, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock, Languages, Loader2, MapPin, Search, ShieldCheck, SlidersHorizontal, Star, Users, X } from 'lucide-react';
import * as api from '../../services/api';
import { CustomerCodeLogin, GuidePhoto, NAVY, ORANGE, fmtDT, inr } from '../../components/guides/GuideShared';

/**
 * Public "Hire a Tour Guide" page (/hire-guide).
 * Guides are an optional, separately charged service: nothing here is added to hotels, packages or activities.
 * Only approved, active guides are listed; availability and prices are checked on the server.
 */

const todayPlus = (d) => { const t = new Date(Date.now() + d * 864e5 + 5.5 * 3600e3); return t.toISOString().slice(0, 10); };
const TIMES = Array.from({ length: 29 }, (_, i) => { const m = 6 * 60 + i * 30; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 ? '30' : '00'}`; });

function Stars({ value, count }) {
  if (!count) return <span className="small text-muted">New guide</span>;
  return <span className="small"><Star size={13} fill="#F59E0B" color="#F59E0B" className="me-1" /><strong>{value}</strong> <span className="text-muted">({count})</span></span>;
}

function BookingModal({ guide, filters, options, onClose }) {
  const auto = !guide;
  const [f, setF] = useState({ tour_date: filters.tour_date || todayPlus(2), start_time: filters.start_time || '09:00', duration_hours: filters.duration_hours || 4,
    tourists: filters.tourists || 2, location: filters.location || (guide ? guide.service_areas[0] : ''), language: filters.language || '', experience_type: filters.expertise || '',
    meeting_point: '', special_requests: '', customer_name: '', customer_email: '', linked_booking_id: '' });
  const [check, setCheck] = useState(null); const [checking, setChecking] = useState(false);
  const [customer, setCustomer] = useState(api.getSignedInCustomer());
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [fields, setFields] = useState({}); const [done, setDone] = useState(null);
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setFields((x) => ({ ...x, [k]: undefined })); };
  useEffect(() => { if (customer && !f.customer_name) set('customer_name', customer.name && customer.name !== 'Traveler' ? customer.name : ''); if (customer?.email && !f.customer_email) set('customer_email', customer.email); }, [customer]); // eslint-disable-line
  useEffect(() => {
    if (auto) return undefined;
    setChecking(true);
    const t = setTimeout(async () => {
      const r = await api.guideAction('guide_check_availability', { guide_id: guide.id, tour_date: f.tour_date, start_time: f.start_time, duration_hours: f.duration_hours, tourists: f.tourists, location: f.location, language: f.language });
      setChecking(false); setCheck(r?.success ? r : { available: false, reason: r?.error || 'Could not check availability.' });
    }, 300);
    return () => clearTimeout(t);
  }, [auto, guide, f.tour_date, f.start_time, f.duration_hours, f.tourists, f.location, f.language]);

  const submit = async () => {
    setBusy(true); setErr(''); setFields({});
    const r = await api.guideAction('guide_book_request', { ...f, guide_id: guide ? guide.id : '' }, true);
    setBusy(false);
    if (r?.success) { setDone(r); return; }
    if (r?.httpStatus === 401 || r?.httpStatus === 403) { setCustomer(null); setErr('Please sign in again.'); return; }
    setFields(r?.fields || {}); setErr(r?.error || 'Could not send your request.');
  };
  const q = check?.quote;
  return (
    <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-start justify-content-center p-2 p-md-4" style={{ background: 'rgba(13,27,46,.55)', zIndex: 2000, overflowY: 'auto' }} role="dialog" aria-modal="true" aria-label="Book a guide">
      <div className="bg-white rounded-4 shadow-lg w-100" style={{ maxWidth: 760 }}>
        <div className="d-flex justify-content-between align-items-center px-3 px-md-4 py-3 border-bottom">
          <div className="d-flex gap-2 align-items-center">
            {guide && <GuidePhoto guideId={guide.id} hasPhoto={guide.has_photo} size={40} />}
            <div><div className="fw-bold" style={{ color: NAVY }}>{guide ? `Book ${guide.name}` : 'Let WOW GOA choose a guide for you'}</div><div className="small text-muted">You pay only after the guide accepts</div></div>
          </div>
          <button type="button" className="btn btn-sm btn-light rounded-circle" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="p-3 p-md-4">
          {done ? (
            <div className="text-center py-3">
              <CheckCircle2 size={44} color="#16A34A" className="mb-2" />
              <div className="fw-bold fs-5" style={{ color: NAVY }}>Request sent - {done.booking.booking_code}</div>
              <p className="small text-muted">{done.message} We will notify you{f.customer_email ? ` by email and` : ''} in My Guide Bookings.</p>
              <a className="btn rounded-pill text-white fw-bold px-4" style={{ background: ORANGE }} href="/my-guide-bookings">Go to My Guide Bookings</a>
            </div>
          ) : (
            <>
              {err && <div className="alert alert-danger small py-2">{err}</div>}
              <div className="row g-2">
                <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1">Date</label><input type="date" className={`form-control form-control-sm ${fields.tour_date ? 'is-invalid' : ''}`} min={todayPlus(0)} max={todayPlus(options.max_advance_days || 90)} value={f.tour_date} onChange={(e) => set('tour_date', e.target.value)} /></div>
                <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1">Start</label><select className="form-select form-select-sm" value={f.start_time} onChange={(e) => set('start_time', e.target.value)}>{TIMES.map((t) => <option key={t}>{t}</option>)}</select></div>
                <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1">Hours</label><select className="form-select form-select-sm" value={f.duration_hours} onChange={(e) => set('duration_hours', Number(e.target.value))}>
                  {Array.from({ length: ((options.max_tour_hours || 12) - (options.min_booking_hours || 2)) * 2 + 1 }, (_, i) => (options.min_booking_hours || 2) + i / 2).map((h) => <option key={h} value={h}>{h} h</option>)}</select></div>
                <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1">People</label><input type="number" min={1} max={60} className={`form-control form-control-sm ${fields.tourists ? 'is-invalid' : ''}`} value={f.tourists} onChange={(e) => set('tourists', Number(e.target.value))} /></div>
                <div className="col-md-6"><label className="form-label small fw-semibold mb-1">Area</label><select className={`form-select form-select-sm ${fields.location ? 'is-invalid' : ''}`} value={f.location} onChange={(e) => set('location', e.target.value)}>
                  <option value="">Choose</option>{(guide ? guide.service_areas : options.locations || []).map((l) => <option key={l}>{l}</option>)}</select></div>
                <div className="col-md-6"><label className="form-label small fw-semibold mb-1">Language</label><select className="form-select form-select-sm" value={f.language} onChange={(e) => set('language', e.target.value)}>
                  <option value="">Any</option>{(guide ? guide.languages : options.languages || []).map((l) => <option key={l}>{l}</option>)}</select></div>
                <div className="col-12"><label className="form-label small fw-semibold mb-1">Meeting point</label><input className={`form-control form-control-sm ${fields.meeting_point ? 'is-invalid' : ''}`} maxLength={300} placeholder="Hotel name or landmark, e.g. Hotel Mandovi lobby, Panjim" value={f.meeting_point} onChange={(e) => set('meeting_point', e.target.value)} />{fields.meeting_point && <div className="invalid-feedback d-block">{fields.meeting_point}</div>}</div>
                <div className="col-md-6"><label className="form-label small fw-semibold mb-1">Type of tour (optional)</label><select className="form-select form-select-sm" value={f.experience_type} onChange={(e) => set('experience_type', e.target.value)}>
                  <option value="">Any</option>{(guide ? guide.expertise : options.expertise || []).map((l) => <option key={l}>{l}</option>)}</select></div>
                <div className="col-md-6"><label className="form-label small fw-semibold mb-1">Your WOW GOA booking no. (optional)</label><input className={`form-control form-control-sm ${fields.linked_booking_id ? 'is-invalid' : ''}`} placeholder="e.g. TG-123456" value={f.linked_booking_id} onChange={(e) => set('linked_booking_id', e.target.value.slice(0, 40))} />{fields.linked_booking_id && <div className="invalid-feedback d-block">{fields.linked_booking_id}</div>}</div>
                <div className="col-12"><label className="form-label small fw-semibold mb-1">Special requests (optional)</label><textarea className="form-control form-control-sm" rows={2} maxLength={1000} value={f.special_requests} onChange={(e) => set('special_requests', e.target.value)} placeholder="Kids, elderly, wheelchair, places you want to see…" /></div>
              </div>

              {!auto && (
                <div className={`rounded-3 p-3 mt-3 small ${check?.available ? 'bg-success-subtle' : 'bg-light'}`} aria-live="polite">
                  {checking || !check ? <span className="text-muted"><Loader2 size={13} className="spin me-1" />Checking availability…</span>
                    : check.available ? (
                      <>
                        <div className="fw-bold text-success mb-1"><CheckCircle2 size={14} className="me-1" />Available</div>
                        <div className="d-flex justify-content-between"><span>{q.plan} · {q.hours} h</span><span>{inr(q.base_fee + q.extra_hours_fee)}</span></div>
                        {q.tax_amount > 0 && <div className="d-flex justify-content-between"><span>GST {q.tax_percent}%</span><span>{inr(q.tax_amount)}</span></div>}
                        <div className="d-flex justify-content-between fw-bold border-top mt-1 pt-1"><span>Total, paid directly to the guide</span><span>{inr(q.total)}</span></div>
                        {q.balance_due > 0 && <div className="text-muted">Advance {inr(q.amount_due_now)} after the guide accepts; {inr(q.balance_due)} at the tour.</div>}
                      </>
                    ) : <div className="text-danger"><X size={14} className="me-1" />{check.reason}</div>}
                </div>
              )}
              {auto && <div className="rounded-3 p-3 mt-3 small bg-light">WOW GOA picks a verified guide who matches your area, language and time. You see the guide and the price before you pay, and you can still cancel.</div>}

              <div className="mt-3">
                {!customer ? <CustomerCodeLogin onLoggedIn={(c) => setCustomer(c)} /> : (
                  <div className="row g-2">
                    <div className="col-md-6"><label className="form-label small fw-semibold mb-1">Your name</label><input className={`form-control form-control-sm ${fields.customer_name ? 'is-invalid' : ''}`} value={f.customer_name} onChange={(e) => set('customer_name', e.target.value)} maxLength={150} autoComplete="name" /></div>
                    <div className="col-md-6"><label className="form-label small fw-semibold mb-1">Email for updates</label><input type="email" className={`form-control form-control-sm ${fields.customer_email ? 'is-invalid' : ''}`} value={f.customer_email} onChange={(e) => set('customer_email', e.target.value)} autoComplete="email" /></div>
                    <div className="col-12 small text-muted">Signed in as {customer.phone}. Cancellation: full refund {options.cancellation?.full_refund_hours || 24}+ hours before the tour, {options.cancellation?.partial_percent ?? 50}% within {options.cancellation?.full_refund_hours || 24} hours, no refund after it starts.</div>
                  </div>
                )}
              </div>
              <div className="d-flex justify-content-end gap-2 mt-3">
                <button type="button" className="btn btn-light rounded-pill px-3" onClick={onClose}>Cancel</button>
                <button type="button" className="btn rounded-pill px-4 text-white fw-bold" style={{ background: ORANGE }} disabled={busy || !customer || (!auto && !check?.available)} onClick={submit}>
                  {busy && <Loader2 size={14} className="spin me-1" />}{auto ? 'Request a guide' : 'Send booking request'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Guide profile in a Facebook-style viewer: the guide's photos large on the left (dark, with a soft
 * blurred backdrop), the complete profile on the right. On phones the photos are on top, details below.
 */
const to12h = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); if (!m) return t || ''; const h = Number(m[1]); return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`; };
const dayRange = (days) => {
  const all = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const d = all.filter((x) => (days || []).includes(x));
  if (d.length === 7) return 'Every day';
  if (d.length === 6 && !d.includes('Sun')) return 'Mon - Sat';
  if (d.length === 5 && !d.includes('Sat') && !d.includes('Sun')) return 'Mon - Fri';
  return d.join(', ');
};
const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? '' : 's'}`;

function Chips({ items, tone = 'orange' }) {
  const c = tone === 'orange' ? ['#FFF4EE', '#C2410C', '#FED7C3'] : ['#EFF6FF', '#1D4ED8', '#BFDBFE'];
  return <div className="d-flex flex-wrap gap-1">{(items || []).map((x) => <span key={x} className="rounded-pill px-2 py-1" style={{ background: c[0], color: c[1], border: `1px solid ${c[2]}`, fontSize: 12, fontWeight: 600 }}>{x}</span>)}</div>;
}

function ProfileModal({ guide, onClose, onBook }) {
  const [data, setData] = useState(null);
  const [idx, setIdx] = useState(0);
  const [urls, setUrls] = useState({});
  const [moreBio, setMoreBio] = useState(false);
  const made = React.useRef([]);
  useEffect(() => { api.guideAction('guide_public_profile', { guide_id: guide.id }).then((r) => setData(r?.success ? r : { error: r?.error, photos: [] })); }, [guide.id]);
  const photos = useMemo(() => (data?.photos?.length ? data.photos : (guide.has_photo ? [{ id: 'profile', kind: 'profile' }] : [])), [data, guide.has_photo]);
  const count = photos.length;
  const go = useCallback((d) => setIdx((i) => (count ? (i + d + count) % count : 0)), [count]);
  // load the shown photo and its neighbours (private files come through the API as blob URLs)
  useEffect(() => {
    if (!count) return;
    [idx, (idx + 1) % count, (idx - 1 + count) % count].forEach((i) => {
      const ph = photos[i];
      if (!ph || urls[ph.id] !== undefined) return;
      setUrls((u) => ({ ...u, [ph.id]: null }));
      const req = ph.kind === 'profile' ? api.guidePhotoView(guide.id) : api.guideGalleryPhoto(guide.id, ph.id);
      req.then((r) => { if (r?.success) { made.current.push(r.url); setUrls((u) => ({ ...u, [ph.id]: r.url })); } else setUrls((u) => ({ ...u, [ph.id]: '' })); });
    });
  }, [idx, count, photos, guide.id, urls]);
  useEffect(() => () => made.current.forEach((u) => URL.revokeObjectURL(u)), []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
    document.addEventListener('keydown', onKey);
    const html = document.documentElement; const pb = document.body.style.overflow; const ph = html.style.overflow;
    document.body.style.overflow = 'hidden'; html.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = pb; html.style.overflow = ph; };
  }, [go, onClose]);
  const touch = React.useRef(null);
  const g = data?.guide || guide;
  const current = photos[idx];
  const src = current ? urls[current.id] : '';
  const bio = String(g.bio || '');
  const longBio = bio.length > 260;
  const details = [
    [Users, 'Group size', `Up to ${plural(g.max_group_size, 'person').replace('persons', 'people')}`],
    [CalendarDays, 'Works', dayRange(g.working_days)],
    [Clock, 'Hours', `${to12h(g.work_start)} - ${to12h(g.work_end)}`],
    [BadgeCheck, 'Guide type', (g.categories || []).join(', ')],
    [MapPin, 'Favourite places', g.preferred_locations],
    [ShieldCheck, 'Certifications', g.certifications],
  ].filter(([, , v]) => v && String(v).trim() !== '');
  // ── styling only below: same data, same handlers ─────────────────────────
  const IVORY = '#FFFBF5';
  const LINE = '#F1E7DA';
  const section = (title, body) => (
    <div className="gv-card mb-3">
      <div className="gv-title">{title}</div>{body}
    </div>
  );
  return (
    <div className="position-fixed top-0 start-0 w-100 h-100 gv-overlay" style={{ zIndex: 1990 }} role="dialog" aria-modal="true" aria-label={`${g.name} - photos and profile`}>
      <style>{`
        .gv-overlay { background: rgba(13,27,46,.72); display: flex; align-items: center; justify-content: center; padding: 24px; }
        .gv-wrap { display: flex; width: min(1180px, 100%); height: min(760px, 100%); border-radius: 20px; overflow: hidden; background: ${IVORY}; box-shadow: 0 30px 80px rgba(0,0,0,.45); }
        .gv-photo { flex: 1 1 58%; min-width: 0; position: relative; display: flex; flex-direction: column; overflow: hidden; background: linear-gradient(160deg, #0D1B2E 0%, #16324F 100%); }
        .gv-backdrop { position: absolute; inset: -40px; background-size: cover; background-position: center; filter: blur(40px) saturate(1.1) brightness(.55); transform: scale(1.12); opacity: .85; }
        .gv-stage { position: absolute; inset: 64px 76px 18px; display: flex; align-items: center; justify-content: center; }
        .gv-stage img { max-width: 100%; max-height: 100%; width: auto; height: auto; border-radius: 16px; box-shadow: 0 18px 40px rgba(0,0,0,.45); user-select: none; background: #fff; }
        .gv-chipbtn { background: rgba(255,255,255,.14); color: #fff; border: 1px solid rgba(255,255,255,.22); backdrop-filter: blur(8px); }
        .gv-arrow { position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%; border: 1px solid rgba(255,255,255,.25); background: rgba(255,255,255,.14); color: #fff; display: flex; align-items: center; justify-content: center; backdrop-filter: blur(8px); z-index: 3; transition: background .15s; }
        .gv-arrow:hover { background: ${ORANGE}; border-color: ${ORANGE}; }
        .gv-thumbs { z-index: 3; }
        .gv-thumb { width: 52px; height: 52px; border-radius: 10px; overflow: hidden; border: 2px solid rgba(255,255,255,.25); padding: 0; background: #1f2937; flex: 0 0 auto; transition: transform .15s; }
        .gv-thumb.on { border-color: ${ORANGE}; transform: translateY(-2px); }
        .gv-info { flex: 0 0 42%; max-width: 480px; min-width: 360px; background: ${IVORY}; display: flex; flex-direction: column; min-height: 0; }
        .gv-head { background: #fff; border-bottom: 1px solid ${LINE}; padding: 22px 24px 18px; }
        .gv-name { font-size: 22px; font-weight: 800; color: ${NAVY}; line-height: 1.2; overflow-wrap: anywhere; }
        .gv-meta { color: #64748B; font-size: 13px; }
        .gv-badge { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
        .gv-body { flex: 1 1 auto; overflow-y: auto; padding: 18px 20px 8px; }
        .gv-card { background: #fff; border: 1px solid ${LINE}; border-radius: 16px; padding: 16px 18px; }
        .gv-title { font-size: 11.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: ${NAVY}; margin-bottom: 10px; display: flex; align-items: center; gap: 8px; }
        .gv-title::before { content: ''; width: 4px; height: 14px; border-radius: 4px; background: ${ORANGE}; }
        .gv-price { border: 1px solid ${LINE}; border-radius: 12px; padding: 10px 12px; background: ${IVORY}; height: 100%; }
        .gv-price .k { font-size: 12px; color: #64748B; }
        .gv-price .v { font-size: 18px; font-weight: 800; color: ${NAVY}; font-variant-numeric: tabular-nums; }
        .gv-foot { background: #fff; border-top: 1px solid ${LINE}; padding: 14px 20px; display: flex; align-items: center; justify-content: space-between; gap: 12px; box-shadow: 0 -8px 20px rgba(13,27,46,.05); }
        .gv-book { background: ${ORANGE}; color: #fff; border: 0; border-radius: 999px; padding: 11px 26px; font-weight: 800; white-space: nowrap; box-shadow: 0 8px 18px rgba(255,99,51,.35); transition: transform .12s, box-shadow .12s; }
        .gv-book:hover { color: #fff; transform: translateY(-1px); box-shadow: 0 10px 22px rgba(255,99,51,.45); }
        @media (max-width: 991px) {
          .gv-overlay { padding: 0; align-items: stretch; }
          .gv-wrap { flex-direction: column; width: 100%; height: 100%; border-radius: 0; overflow-y: auto; }
          .gv-photo { flex: 0 0 auto; height: 44vh; min-height: 260px; }
          .gv-stage { inset: 58px 56px 74px; }
          .gv-info { flex: 1 0 auto; max-width: none; min-width: 0; }
          .gv-body { overflow: visible; padding: 16px; }
          .gv-foot { position: sticky; bottom: 0; }
          .gv-arrow { width: 38px; height: 38px; }
        }
        @media (max-width: 575px) {
          .gv-photo { height: 40vh; }
          .gv-stage { inset: 54px 48px 70px; }
          .gv-head { padding: 18px 16px 14px; }
          .gv-name { font-size: 20px; }
          .gv-book { padding: 10px 20px; }
        }
      `}</style>
      <div className="gv-wrap">
        <section className="gv-photo" onTouchStart={(e) => { touch.current = e.touches[0].clientX; }} onTouchEnd={(e) => { if (touch.current == null) return; const dx = e.changedTouches[0].clientX - touch.current; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); touch.current = null; }}>
          {src ? <div className="gv-backdrop" style={{ backgroundImage: `url(${src})` }} aria-hidden="true" /> : null}
          <div className="d-flex justify-content-between align-items-center p-3 position-relative" style={{ zIndex: 3 }}>
            <button type="button" className="btn btn-sm rounded-circle d-flex align-items-center justify-content-center gv-chipbtn" style={{ width: 38, height: 38 }} onClick={onClose} aria-label="Close"><X size={18} /></button>
            {count > 0 && <span className="rounded-pill px-3 py-1 small fw-semibold gv-chipbtn" aria-live="polite">{idx + 1} / {count}</span>}
          </div>
          {/* the photo always fits inside the stage (tall and wide photos alike), never under the arrows */}
          <div className="gv-stage" style={{ zIndex: 2 }}>
            {!count && <div className="text-white-50 small">No photos yet</div>}
            {count > 0 && (src
              ? <img src={src} alt={`${g.name} - photo ${idx + 1} of ${count}`} className="gv-img" draggable={false} />
              : src === '' ? <div className="text-white-50 small">Photo not available</div> : <Loader2 className="spin" color="#fff" />)}
          </div>
          {count > 1 && <>
            <button type="button" className="gv-arrow" style={{ left: 18 }} onClick={() => go(-1)} aria-label="Previous photo"><ChevronLeft size={24} /></button>
            <button type="button" className="gv-arrow" style={{ right: 18 }} onClick={() => go(1)} aria-label="Next photo"><ChevronRight size={24} /></button>
          </>}
          {count > 1 && (
            <div className="gv-thumbs d-flex gap-2 justify-content-center px-3 pb-3 overflow-auto position-absolute start-0 end-0" style={{ bottom: 0 }} role="tablist" aria-label="Photos">
              {photos.map((ph, i) => (
                <button key={ph.id} type="button" role="tab" aria-selected={i === idx} className={`gv-thumb ${i === idx ? 'on' : ''}`} onClick={() => setIdx(i)} aria-label={`Photo ${i + 1}`}>
                  {urls[ph.id] ? <img src={urls[ph.id]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: i === idx ? 1 : 0.6 }} /> : null}
                </button>
              ))}
            </div>
          )}
        </section>

        <aside className="gv-info">
          <div className="gv-head">
            <div className="d-flex gap-3 align-items-center">
              <div className="rounded-circle flex-shrink-0" style={{ padding: 3, background: `linear-gradient(135deg, ${ORANGE}, #FFB020)` }}>
                <div className="rounded-circle" style={{ padding: 2, background: '#fff' }}><GuidePhoto guideId={g.id} hasPhoto={g.has_photo} size={64} /></div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="gv-name d-flex align-items-center gap-2 flex-wrap">{g.name}{g.verified && <BadgeCheck size={20} color="#16A34A" aria-label="Verified by WOW GOA" />}</div>
                <div className="gv-meta mt-1">{plural(g.experience_years, 'year')} of experience{data && !data.error ? ` · ${plural(data.completed_tours, 'tour')} with WOW GOA` : ''}</div>
                <div className="d-flex flex-wrap gap-1 mt-2">
                  {g.verified && <span className="gv-badge" style={{ background: '#ECFDF3', color: '#15803D' }}><ShieldCheck size={12} />Verified by WOW GOA</span>}
                  <span className="gv-badge" style={{ background: '#FFF7ED', color: '#B45309' }}><Star size={12} fill={g.reviews ? '#F59E0B' : 'none'} color="#F59E0B" />{g.reviews ? `${g.rating} · ${plural(g.reviews, 'review')}` : 'New guide'}</span>
                  {g.licensed && <span className="gv-badge" style={{ background: '#EFF6FF', color: '#1D4ED8' }}>Licensed</span>}
                </div>
              </div>
            </div>
          </div>

          <div className="gv-body">
            {data?.error && <div className="alert alert-warning small py-2">{data.error}</div>}
            {bio && section('About', <>
              <p className="mb-0" style={{ fontSize: 14, overflowWrap: 'anywhere', wordBreak: 'break-word', whiteSpace: 'pre-line', lineHeight: 1.65, color: '#334155' }}>{longBio && !moreBio ? `${bio.slice(0, 260).trim()}…` : bio}</p>
              {longBio && <button type="button" className="btn btn-link btn-sm p-0 mt-1 fw-semibold text-decoration-none" style={{ color: ORANGE }} onClick={() => setMoreBio(!moreBio)}>{moreBio ? 'Show less' : 'Read more'}</button>}
            </>)}
            {section('Prices', (
              <div className="row g-2">
                {[['Per hour', g.price_hourly], ['Half day · 4 h', g.price_half_day], ['Full day · 8 h', g.price_full_day], ['Extra hour', g.price_extra_hour]].map(([k, v]) => (
                  <div className="col-6" key={k}><div className="gv-price"><div className="k">{k}</div><div className="v">{inr(v)}</div></div></div>
                ))}
              </div>
            ))}
            <div className="row g-3 mb-3">
              <div className="col-sm-6"><div className="gv-card h-100"><div className="gv-title">Speaks</div><Chips items={g.languages} tone="blue" /></div></div>
              <div className="col-sm-6"><div className="gv-card h-100"><div className="gv-title">Areas covered</div><Chips items={g.service_areas} /></div></div>
            </div>
            {section('Expertise', <Chips items={g.expertise} />)}
            {details.length > 0 && section('Details', (
              <div className="row g-3" style={{ fontSize: 13.5 }}>
                {details.map(([Icon, k, v]) => (
                  <div key={k} className={k === 'Favourite places' || k === 'Certifications' ? 'col-12' : 'col-sm-6'}>
                    <div className="d-flex gap-2 align-items-start">
                      <span className="rounded-3 d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 30, height: 30, background: '#FFF4EE' }}><Icon size={15} color={ORANGE} /></span>
                      <div style={{ minWidth: 0 }}><div style={{ fontSize: 12, color: '#64748B' }}>{k}</div><div style={{ color: NAVY, fontWeight: 600, overflowWrap: 'anywhere' }}>{v}</div></div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
            {section(`Reviews${g.reviews ? ` (${g.reviews})` : ''}`, (
              <>
                {!data && <Loader2 size={14} className="spin" />}
                {data?.reviews_list?.length === 0 && <div style={{ fontSize: 13.5, color: '#64748B' }}>No reviews yet - be the first to tour with {g.name}.</div>}
                {(data?.reviews_list || []).map((r, i) => (
                  <div key={i} className="py-2" style={{ fontSize: 13.5, borderTop: i ? `1px solid ${LINE}` : 0 }}>
                    <div className="d-flex justify-content-between gap-2"><span className="fw-semibold" style={{ color: NAVY }}>{r.customer_name}</span><span style={{ color: '#94A3B8', fontSize: 12 }}>{fmtDT(r.created_at)}</span></div>
                    <div className="my-1">{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={12} fill={n <= r.rating ? '#F59E0B' : 'none'} color="#F59E0B" />)}</div>
                    {r.comment && <div style={{ overflowWrap: 'anywhere', color: '#334155' }}>{r.comment}</div>}
                  </div>
                ))}
              </>
            ))}
            <div className="d-flex gap-2 px-1 pb-2" style={{ fontSize: 12.5, color: '#64748B' }}><ShieldCheck size={14} className="flex-shrink-0 mt-1" color="#15803D" />ID and documents checked by WOW GOA. The guide's phone number is shared once your booking is confirmed.</div>
          </div>

          <div className="gv-foot">
            <div style={{ minWidth: 0 }}>
              <div style={{ color: NAVY, fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{inr(g.price_hourly)}<span style={{ fontSize: 13, fontWeight: 500, color: '#64748B' }}> / hour</span></div>
              <div style={{ fontSize: 12, color: '#64748B' }}>Pay only after the guide accepts</div>
            </div>
            <button type="button" className="gv-book" onClick={() => onBook(g)}>Book {g.name}</button>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function HireGuidePage({ onNavigateHome }) {
  const [options, setOptions] = useState({ locations: [], languages: [], expertise: [] });
  const [filters, setFilters] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return { location: q.get('area') || '', language: '', expertise: q.get('type') || '', tour_date: '', start_time: '09:00', duration_hours: 4, tourists: 2, min_experience: 0, max_hourly: '', sort: 'rating' };
  });
  const [useDate, setUseDate] = useState(false);
  const [guides, setGuides] = useState(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState(null); const [booking, setBooking] = useState(undefined); const [showFilters, setShowFilters] = useState(false);
  useEffect(() => { api.guideAction('guide_public_options').then((r) => { if (r?.success) setOptions(r); }); }, []);
  const search = useCallback(async () => {
    setLoading(true); setErr('');
    const p = { ...filters };
    if (!useDate) { delete p.tour_date; delete p.start_time; delete p.duration_hours; }
    const r = await api.guideAction('guide_search', p);
    setLoading(false);
    if (r?.success) setGuides(r.guides); else { setErr(r?.error || 'Search failed.'); setGuides([]); }
  }, [filters, useDate]);
  useEffect(() => { const t = setTimeout(search, 250); return () => clearTimeout(t); }, [search]);
  const set = (k, v) => setFilters((p) => ({ ...p, [k]: v }));
  const customer = api.getSignedInCustomer();
  const sel = (k, label, list) => (
    <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1 text-white-50">{label}</label>
      <select className="form-select form-select-sm" value={filters[k]} onChange={(e) => set(k, e.target.value)}><option value="">Any</option>{list.map((x) => <option key={x}>{x}</option>)}</select></div>
  );
  const bookingFilters = useMemo(() => (useDate ? filters : { ...filters, tour_date: '' }), [filters, useDate]);

  return (
    <div style={{ minHeight: '100vh', background: '#F4F6FA' }}>
      <div style={{ background: 'linear-gradient(160deg,#0D1B2E 0%,#13304F 70%)' }}>
        <div className="container py-3 d-flex justify-content-between align-items-center">
          <button type="button" className="btn btn-link text-white text-decoration-none p-0 d-flex align-items-center gap-2" onClick={onNavigateHome}><ArrowLeft size={16} /><span className="fw-bold">WOW GOA</span></button>
          <a className="btn btn-sm btn-outline-light rounded-pill px-3" href="/my-guide-bookings">{customer ? 'My guide bookings' : 'Sign in'}</a>
        </div>
        <div className="container pb-4 text-white">
          <h1 className="fw-bold fs-2 mb-1" style={{ color: '#fff' }}>Hire a Tour Guide</h1>
          <p className="text-white-50 mb-3">Verified local guides for heritage walks, food trails, beaches and hidden Goa. Optional, booked separately, paid directly to your guide.</p>
          <div className="row g-2 align-items-end">
            {sel('location', 'Area', options.locations || [])}
            {sel('language', 'Language', options.languages || [])}
            <div className="col-6 col-md-2"><label className="form-label small fw-semibold mb-1 text-white-50">People</label><input type="number" min={1} max={60} className="form-control form-control-sm" value={filters.tourists} onChange={(e) => set('tourists', Number(e.target.value) || 1)} /></div>
            <div className="col-6 col-md-4 d-flex gap-2">
              <button type="button" className="btn btn-sm btn-outline-light rounded-pill flex-fill" onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}><SlidersHorizontal size={13} className="me-1" />More</button>
              <button type="button" className="btn btn-sm rounded-pill text-white fw-bold flex-fill" style={{ background: ORANGE }} onClick={search}><Search size={13} className="me-1" />Search</button>
            </div>
          </div>
          {showFilters && (
            <div className="row g-2 mt-1">
              {sel('expertise', 'Tour type', options.expertise || [])}
              <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1 text-white-50">Min. experience</label><select className="form-select form-select-sm" value={filters.min_experience} onChange={(e) => set('min_experience', Number(e.target.value))}>{[0, 2, 5, 10].map((n) => <option key={n} value={n}>{n ? `${n}+ years` : 'Any'}</option>)}</select></div>
              <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1 text-white-50">Max. ₹ per hour</label><input type="number" min={0} className="form-control form-control-sm" value={filters.max_hourly} onChange={(e) => set('max_hourly', e.target.value)} /></div>
              <div className="col-6 col-md-3"><label className="form-label small fw-semibold mb-1 text-white-50">Sort</label><select className="form-select form-select-sm" value={filters.sort} onChange={(e) => set('sort', e.target.value)}><option value="rating">Top rated</option><option value="price">Lowest price</option><option value="experience">Most experienced</option></select></div>
            </div>
          )}
          <div className="form-check form-switch mt-2">
            <input className="form-check-input" type="checkbox" id="g-usedate" checked={useDate} onChange={(e) => { setUseDate(e.target.checked); if (e.target.checked && !filters.tour_date) set('tour_date', todayPlus(2)); }} />
            <label className="form-check-label small text-white-50" htmlFor="g-usedate">Only show guides free on a date</label>
          </div>
          {useDate && (
            <div className="row g-2 mt-1">
              <div className="col-6 col-md-3"><input type="date" className="form-control form-control-sm" aria-label="Tour date" min={todayPlus(0)} value={filters.tour_date} onChange={(e) => set('tour_date', e.target.value)} /></div>
              <div className="col-3 col-md-2"><select className="form-select form-select-sm" aria-label="Start time" value={filters.start_time} onChange={(e) => set('start_time', e.target.value)}>{TIMES.map((t) => <option key={t}>{t}</option>)}</select></div>
              <div className="col-3 col-md-2"><select className="form-select form-select-sm" aria-label="Hours" value={filters.duration_hours} onChange={(e) => set('duration_hours', Number(e.target.value))}>{[2, 3, 4, 5, 6, 8, 10, 12].map((h) => <option key={h} value={h}>{h} h</option>)}</select></div>
            </div>
          )}
        </div>
      </div>

      <div className="container py-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div className="small text-muted">{loading ? 'Searching…' : guides ? `${guides.length} verified guide${guides.length === 1 ? '' : 's'}` : ''}</div>
          <button type="button" className="btn btn-sm btn-outline-dark rounded-pill" onClick={() => setBooking(null)}>Not sure? Let WOW GOA choose a guide</button>
        </div>
        {err && <div className="alert alert-warning small">{err}</div>}
        {guides && guides.length === 0 && !loading && <div className="bg-white rounded-4 border p-4 text-center text-muted">No guide matches these filters{useDate ? ' at that time' : ''}. Try another area, language or time - or let WOW GOA choose a guide for you.</div>}
        <div className="row g-3">
          {(guides || []).map((g) => (
            <div className="col-md-6 col-lg-4" key={g.id}>
              <div className="bg-white rounded-4 border shadow-sm h-100 p-3 d-flex flex-column">
                <div className="d-flex gap-3 mb-2">
                  <button type="button" className="btn p-0 border-0 rounded-circle flex-shrink-0" onClick={() => setProfile(g)} aria-label={`See ${g.name}'s details`} title="See all details">
                    <GuidePhoto guideId={g.id} hasPhoto={g.has_photo} size={64} />
                  </button>
                  <div className="flex-grow-1" style={{ minWidth: 0 }}>
                    <button type="button" className="btn p-0 border-0 fw-bold text-start" style={{ color: NAVY }} onClick={() => setProfile(g)}>{g.name} {g.verified && <BadgeCheck size={15} color="#16A34A" aria-label="Verified by WOW GOA" />}</button>
                    <div className="small text-muted">{g.experience_years} yr{g.experience_years === 1 ? '' : 's'} experience{g.licensed ? ' · licensed' : ''}</div>
                    <Stars value={g.rating} count={g.reviews} />
                  </div>
                </div>
                <div className="small mb-1"><Languages size={13} className="me-1 text-muted" />{g.languages.join(', ')}</div>
                <div className="small mb-1"><MapPin size={13} className="me-1 text-muted" />{g.service_areas.join(', ')}</div>
                <div className="small mb-2 text-muted">{g.expertise.slice(0, 3).join(' · ')}</div>
                <div className="small text-muted mb-3" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{g.bio}</div>
                <div className="mt-auto d-flex justify-content-between align-items-end">
                  <div>{g.quote ? <><div className="fw-bold fs-6">{inr(g.quote.total)}</div><div className="small text-muted">for {g.quote.hours} h</div></> : <><div className="fw-bold fs-6">{inr(g.price_hourly)}<span className="small fw-normal text-muted">/hour</span></div><div className="small text-muted">{inr(g.price_full_day)} full day</div></>}</div>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-sm btn-light rounded-pill" onClick={() => setProfile(g)}>Profile</button>
                    <button type="button" className="btn btn-sm rounded-pill text-white fw-bold" style={{ background: ORANGE }} onClick={() => setBooking(g)}>Book</button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="row g-3 mt-4 small">
          {[[ShieldCheck, 'Verified guides', 'ID and documents checked by WOW GOA, approved by our Super Admin.'], [Clock, 'Pay after acceptance', 'Request first; pay WOW GOA securely once the guide accepts.'], [CalendarDays, 'Fair cancellation', 'Full refund 24+ hours before, 50% within 24 hours.'], [Users, 'Live tracking', 'Follow your guide on the map on the day of the tour.']].map(([Icon, t, d]) => (
            <div className="col-6 col-md-3" key={t}><div className="bg-white rounded-4 border p-3 h-100"><Icon size={18} color={ORANGE} className="mb-1" /><div className="fw-bold" style={{ color: NAVY }}>{t}</div><div className="text-muted">{d}</div></div></div>
          ))}
        </div>
      </div>
      {profile && <ProfileModal guide={profile} onClose={() => setProfile(null)} onBook={(g) => { setProfile(null); setBooking(g); }} />}
      {booking !== undefined && <BookingModal guide={booking} filters={bookingFilters} options={options} onClose={() => setBooking(undefined)} />}
    </div>
  );
}
