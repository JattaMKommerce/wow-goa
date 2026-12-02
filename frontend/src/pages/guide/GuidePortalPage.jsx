import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, BadgeCheck, CheckCircle2, ChevronDown, ChevronRight, Clock, Compass, Edit2, Eye, FileText, History,
  LayoutDashboard, Loader2, LogOut, Menu, RefreshCw, Save, Send, ShieldCheck, Upload, User, XCircle
} from 'lucide-react';
import { CalendarDays, CreditCard, IndianRupee, Inbox, LifeBuoy, ListChecks, Navigation, Star, Tag, Wallet } from 'lucide-react';
import * as api from '../../services/api';
import VendorWallet from '../../components/vendor/VendorWallet';
import PMSPaymentSettings from '../vendor/pms/PMSPaymentSettings';
import {
  GuideActiveTourSection, GuideAvailabilitySection, GuideBookingsSection, GuideDashboardSection, GuideEarningsSection, GuideRatesSection, GuideReviewsSection
} from '../../components/guides/GuidePortalSections';

/**
 * Tour guide portal (/guide-portal), role "guide".
 * Before approval: application status, own profile, private documents.
 * Approved guides: dashboard, booking requests, bookings, active tour with live GPS, availability,
 * prices, earnings, wallet (WOW GOA commission), own UPI / QR for customer payments, reviews, support.
 */

const NAVY = '#0D1B2E';
const ORANGE = '#FF6333';
const SIDEBAR_PENDING = [
  { label: 'Overview', items: [{ id: 'status', label: 'Application Status', icon: LayoutDashboard }] },
  { label: 'My Account', items: [{ id: 'profile', label: 'My Profile', icon: User }, { id: 'documents', label: 'Documents', icon: FileText }] },
];
const SIDEBAR_APPROVED = [
  { label: 'Overview', items: [{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }] },
  { label: 'Bookings', items: [{ id: 'requests', label: 'Booking Requests', icon: Inbox }, { id: 'upcoming', label: 'Upcoming', icon: CalendarDays }, { id: 'active_tour', label: 'Active Tour', icon: Navigation }, { id: 'past', label: 'Completed & Past', icon: ListChecks }] },
  { label: 'Schedule & Prices', items: [{ id: 'availability', label: 'Availability', icon: CalendarDays }, { id: 'rates', label: 'My Prices', icon: Tag }] },
  { label: 'Money', items: [{ id: 'earnings', label: 'Earnings', icon: IndianRupee }, { id: 'wallet', label: 'Wallet', icon: Wallet }, { id: 'payment_settings', label: 'UPI / QR for Payments', icon: CreditCard }] },
  { label: 'My Account', items: [{ id: 'reviews', label: 'Reviews', icon: Star }, { id: 'profile', label: 'My Profile', icon: User }, { id: 'documents', label: 'Documents', icon: FileText }, { id: 'status', label: 'Account Status', icon: BadgeCheck }, { id: 'support', label: 'Support', icon: LifeBuoy }] },
];
const TITLES = { status: 'Account Status', profile: 'My Profile', documents: 'Documents', dashboard: 'Dashboard', requests: 'Booking Requests', upcoming: 'Upcoming Bookings',
  active_tour: 'Active Tour', past: 'Completed & Past', availability: 'Availability', rates: 'My Prices', earnings: 'Earnings', wallet: 'Wallet', payment_settings: 'UPI / QR for Payments', reviews: 'Reviews', support: 'Support' };

export const GUIDE_STATUS = {
  PENDING_ADMIN_REVIEW: { label: 'Waiting for admin review', color: '#B45309', bg: '#FFFBEB', icon: Clock, text: 'A WOW GOA admin will check your details and documents.' },
  CORRECTIONS_REQUESTED: { label: 'Corrections needed', color: '#C2410C', bg: '#FFF7ED', icon: AlertTriangle, text: 'Please update the items below and resubmit your application.' },
  ADMIN_REJECTED: { label: 'Not approved by admin', color: '#B91C1C', bg: '#FEF2F2', icon: XCircle, text: 'You can correct your application and resubmit it.' },
  PENDING_SUPER_ADMIN: { label: 'Verified - waiting for final approval', color: '#1D4ED8', bg: '#EFF6FF', icon: ShieldCheck, text: 'An admin verified your application. The Super Admin gives the final approval.' },
  APPROVED: { label: 'Approved', color: '#15803D', bg: '#F0FDF4', icon: BadgeCheck, text: 'You are a verified WOW GOA tour guide.' },
  REJECTED: { label: 'Not approved', color: '#B91C1C', bg: '#FEF2F2', icon: XCircle, text: 'You can correct your application and resubmit it.' },
  SUSPENDED: { label: 'Suspended', color: '#475569', bg: '#F1F5F9', icon: AlertTriangle, text: 'Your guide account is suspended. Customers cannot book you. Contact WOW GOA support.' },
};
const DOC_STATUS = {
  PENDING: { label: 'Waiting for check', cls: 'bg-warning-subtle text-warning-emphasis' },
  VERIFIED: { label: 'Verified', cls: 'bg-success-subtle text-success-emphasis' },
  REJECTED: { label: 'Rejected', cls: 'bg-danger-subtle text-danger-emphasis' },
};
const DECISION_LABEL = {
  SUBMITTED: 'Application submitted', RESUBMITTED: 'Application resubmitted', RECOMMEND_APPROVAL: 'Verified by admin',
  ADMIN_REJECTED: 'Not approved by admin', CORRECTIONS_REQUESTED: 'Corrections requested', APPROVED: 'Approved by Super Admin',
  REJECTED: 'Not approved by Super Admin', SUSPENDED: 'Suspended', REACTIVATED: 'Reactivated',
  DOC_VERIFIED: 'Document verified', DOC_REJECTED: 'Document rejected',
};
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDT = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return s || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = Number(m[4]);
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}, ${((h + 11) % 12) + 1}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
};

function SidebarGroup({ group, active, onSelect }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mb-1">
      <button type="button" onClick={() => setOpen(!open)} className="btn w-100 d-flex align-items-center justify-content-between px-3 py-1 border-0"
        style={{ background: 'transparent', fontSize: '0.62rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', color: 'rgba(255,255,255,0.3)' }}>
        <span>{group.label}</span>{open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
      </button>
      {open && group.items.map(({ id, label, icon: Icon }) => {
        const on = active === id;
        return (
          <button key={id} type="button" onClick={() => onSelect(id)} className="btn w-100 text-start d-flex align-items-center gap-2 py-2 px-3 border-0 rounded-3 mb-1 mx-1"
            style={{ width: 'calc(100% - 8px)', fontSize: '0.83rem', background: on ? 'linear-gradient(90deg,#FF6333,#FF8A00)' : 'transparent', color: on ? '#fff' : 'rgba(255,255,255,0.65)', fontWeight: on ? 700 : 400 }}>
            <span style={{ color: on ? '#fff' : '#00B8D9' }}><Icon size={15} /></span>{label}
          </button>
        );
      })}
    </div>
  );
}

function Chips({ options, value, onChange }) {
  return (
    <div className="d-flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className="btn btn-sm rounded-pill"
            style={{ fontSize: '0.76rem', border: `1px solid ${on ? ORANGE : '#d0d7e2'}`, background: on ? '#FFF1EB' : '#fff', color: on ? '#C2410C' : '#334155', fontWeight: on ? 700 : 500 }}>
            {o}
          </button>
        );
      })}
    </div>
  );
}

const LIMITED_FIELDS = ['gender', 'whatsapp', 'address', 'city', 'pincode', 'licence_number', 'experience_years', 'bio', 'languages', 'expertise', 'service_areas', 'categories', 'preferred_locations', 'certifications', 'max_group_size', 'working_days', 'work_start', 'work_end'];
const FULL_EXTRA = ['full_name', 'date_of_birth', 'id_type', 'price_hourly', 'price_half_day', 'price_full_day', 'price_extra_hour'];

export default function GuidePortalPage({ currentUser, onLogout, onNavigateHome }) {
  const isNarrow = () => typeof window !== 'undefined' && window.innerWidth < 992;
  const [narrow, setNarrow] = useState(isNarrow());
  const [sidebarOpen, setSidebarOpen] = useState(!isNarrow());
  const [tab, setTab] = useState('');
  const [tourBooking, setTourBooking] = useState('');
  const [data, setData] = useState(null);
  const [opts, setOpts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [msg, setMsg] = useState(null);

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({});
  const [formErr, setFormErr] = useState({});
  const [saving, setSaving] = useState(false);

  const [docType, setDocType] = useState('id_front');
  const [docFile, setDocFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState('');

  const [resubmitNote, setResubmitNote] = useState('');
  const [resubmitting, setResubmitting] = useState(false);

  useEffect(() => {
    const onResize = () => {
      const n = isNarrow();
      setNarrow((was) => { if (n && !was) setSidebarOpen(false); return n; });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const r = await api.guideMe();
    setLoading(false);
    if (!r?.success) { setError(r?.error || 'Could not load your guide account.'); return; }
    setData(r);
  }, []);
  useEffect(() => { load(); api.guideFormOptions().then((o) => { if (o?.success) setOpts(o); }); }, [load]);

  const guide = data?.guide;
  useEffect(() => {
    if (!guide?.id || !guide.has_photo) return undefined;
    let url = '';
    api.guidePhotoView(guide.id).then((r) => { if (r?.success) { url = r.url; setPhotoUrl(r.url); } });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [guide?.id, guide?.has_photo, data?.documents?.length]);

  const select = (id) => { setTab(id); setEditing(false); setMsg(null); if (isNarrow()) setSidebarOpen(false); };
  const approved = guide?.status === 'APPROVED';
  const currentTab = tab || (approved ? 'dashboard' : 'status');
  const openTour = (id) => { setTourBooking(id); select('active_tour'); };
  const st = GUIDE_STATUS[guide?.status] || GUIDE_STATUS.PENDING_ADMIN_REVIEW;
  const canEditAll = !!data?.can_edit_all;
  const editable = useMemo(() => (canEditAll ? [...LIMITED_FIELDS, ...FULL_EXTRA] : LIMITED_FIELDS), [canEditAll]);

  const startEdit = () => {
    const f = {};
    editable.forEach((k) => { f[k] = Array.isArray(guide[k]) ? [...guide[k]] : (guide[k] ?? ''); });
    setForm(f); setFormErr({}); setEditing(true); setMsg(null);
  };
  const saveProfile = async () => {
    const changed = {};
    editable.forEach((k) => {
      const a = form[k]; const b = guide[k];
      if (JSON.stringify(Array.isArray(a) ? a : String(a ?? '')) !== JSON.stringify(Array.isArray(b) ? b : String(b ?? ''))) changed[k] = a;
    });
    if (!Object.keys(changed).length) { setEditing(false); return; }
    setSaving(true);
    const r = await api.guideProfileUpdate(changed);
    setSaving(false);
    if (r?.success) { setEditing(false); setMsg({ ok: true, text: 'Profile saved.' }); load(); return; }
    setFormErr(r?.fields || {});
    setMsg({ ok: false, text: r?.error || 'Could not save your profile.' });
  };

  const upload = async () => {
    if (!docFile) { setMsg({ ok: false, text: 'Choose a file to upload.' }); return; }
    setUploading(true);
    const r = await api.guideDocumentUpload(docType, docFile);
    setUploading(false);
    if (r?.success) { setDocFile(null); setMsg({ ok: true, text: r.message }); load(); }
    else setMsg({ ok: false, text: r?.error || 'Upload failed.' });
  };
  const removeDoc = async (d) => {
    if (!window.confirm(`Remove this ${d.label.toLowerCase()}? It will no longer be shown.`)) return;
    const r = await api.guideDocumentRemove(d.id);
    if (r?.success) { setMsg({ ok: true, text: `${d.label} removed.` }); load(); } else setMsg({ ok: false, text: r?.error || 'Could not remove it.' });
  };
  const viewDoc = async (id) => {
    setViewing(id);
    const w = window.open('', '_blank');
    const r = await api.guideDocumentView(id);
    setViewing('');
    if (r?.success) { if (w) w.location.href = r.url; else window.location.href = r.url; }
    else { if (w) w.close(); setMsg({ ok: false, text: r?.error || 'Could not open the document.' }); }
  };
  const resubmit = async () => {
    setResubmitting(true);
    const r = await api.guideResubmit(resubmitNote.trim());
    setResubmitting(false);
    if (r?.success) { setResubmitNote(''); setMsg({ ok: true, text: r.message }); load(); }
    else setMsg({ ok: false, text: r?.error || 'Could not resubmit.' });
  };

  const input = (k, label, props = {}) => (
    <div className={props.col || 'col-md-6'} key={k}>
      <label className="form-label small fw-semibold mb-1">{label}</label>
      {props.textarea
        ? <textarea rows={props.rows || 3} className={`form-control form-control-sm ${formErr[k] ? 'is-invalid' : ''}`} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} maxLength={props.maxLength} />
        : props.select
          ? <select className="form-select form-select-sm" value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>{props.select.map((o) => <option key={o} value={o}>{o || 'Select'}</option>)}</select>
          : <input type={props.type || 'text'} className={`form-control form-control-sm ${formErr[k] ? 'is-invalid' : ''}`} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />}
      {formErr[k] && <div className="text-danger" style={{ fontSize: '0.72rem' }}>{formErr[k]}</div>}
    </div>
  );

  // ── Sections ──────────────────────────────────────────────────────────────
  const statusSection = () => {
    const steps = [
      { k: 'sub', label: 'Submitted', done: true },
      { k: 'adm', label: 'Admin review', done: ['PENDING_SUPER_ADMIN', 'APPROVED', 'SUSPENDED', 'REJECTED'].includes(guide.status), now: ['PENDING_ADMIN_REVIEW', 'CORRECTIONS_REQUESTED', 'ADMIN_REJECTED'].includes(guide.status) },
      { k: 'sup', label: 'Final approval', done: ['APPROVED', 'SUSPENDED'].includes(guide.status), now: ['PENDING_SUPER_ADMIN', 'REJECTED'].includes(guide.status) },
      { k: 'live', label: 'Bookable', done: guide.status === 'APPROVED' && guide.is_active === 1 },
    ];
    const Icon = st.icon;
    const lastReason = [...(data.history || [])].reverse().find((h) => h.reason && !['SUBMITTED', 'RESUBMITTED', 'DOC_VERIFIED', 'DOC_REJECTED'].includes(h.decision));
    return (
      <>
        <div className="rounded-4 p-3 p-md-4 mb-3 d-flex gap-3 align-items-start" style={{ background: st.bg, border: `1px solid ${st.color}33` }}>
          <Icon size={28} color={st.color} className="flex-shrink-0" />
          <div className="flex-grow-1">
            <div className="small text-muted">Guide ID <strong className="text-dark">{guide.guide_code}</strong></div>
            <div className="fw-bold fs-5" style={{ color: st.color }}>{st.label}</div>
            <div className="small" style={{ color: '#334155' }}>{st.text}</div>
            {guide.status_reason && <div className="mt-2 small p-2 rounded-3 bg-white border"><strong>Reason from WOW GOA:</strong> {guide.status_reason}</div>}
            {!guide.status_reason && lastReason && guide.status !== 'APPROVED' && guide.status !== 'PENDING_ADMIN_REVIEW' && <div className="mt-2 small p-2 rounded-3 bg-white border"><strong>Note from WOW GOA:</strong> {lastReason.reason}</div>}
          </div>
        </div>

        <div className="bg-white rounded-4 border p-3 mb-3">
          <div className="d-flex justify-content-between position-relative">
            {steps.map((s, i) => (
              <div key={s.k} className="text-center flex-fill position-relative">
                {i > 0 && <div className="position-absolute" style={{ top: 15, right: '50%', width: '100%', height: 3, background: s.done || s.now ? '#16A34A' : '#E2E8F0', zIndex: 0 }} />}
                <div className="mx-auto rounded-circle d-flex align-items-center justify-content-center position-relative" style={{ width: 32, height: 32, zIndex: 1, background: s.done ? '#16A34A' : s.now ? ORANGE : '#E2E8F0', color: '#fff' }}>
                  {s.done ? <CheckCircle2 size={16} /> : <span className="small fw-bold">{i + 1}</span>}
                </div>
                <div className="mt-1" style={{ fontSize: '0.72rem', fontWeight: s.now ? 700 : 500, color: s.now ? ORANGE : '#475569' }}>{s.label}</div>
              </div>
            ))}
          </div>
        </div>

        {data.can_resubmit && (
          <div className="bg-white rounded-4 border p-3 mb-3">
            <div className="fw-bold mb-1" style={{ color: NAVY }}>Resubmit your application</div>
            <p className="small text-muted mb-2">First update your <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => select('profile')}>profile</button> or upload new <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => select('documents')}>documents</button>, then send it back for review.</p>
            <textarea className="form-control form-control-sm mb-2" rows={2} maxLength={1000} placeholder="What did you change? (optional)" value={resubmitNote} onChange={(e) => setResubmitNote(e.target.value)} />
            <button type="button" className="btn btn-sm rounded-pill px-3 text-white fw-bold" style={{ background: ORANGE }} onClick={resubmit} disabled={resubmitting}>
              {resubmitting ? <Loader2 size={13} className="spin me-1" /> : <Send size={13} className="me-1" />}Resubmit for review
            </button>
          </div>
        )}

        <div className="row g-3 mb-3">
          {[['Languages', guide.languages.join(', ')], ['Areas', guide.service_areas.join(', ')], ['Rates', `${inr(guide.price_hourly)}/hr · ${inr(guide.price_full_day)}/day`]].map(([k, v]) => (
            <div className="col-md-4" key={k}><div className="bg-white rounded-4 border p-3 h-100"><div className="small text-muted">{k}</div><div className="fw-semibold small">{v || '-'}</div></div></div>
          ))}
        </div>

        <div className="bg-white rounded-4 border p-3">
          <div className="fw-bold mb-2 d-flex align-items-center gap-2" style={{ color: NAVY }}><History size={15} /> Application history</div>
          {(data.history || []).length === 0 && <div className="small text-muted">No history yet.</div>}
          <ul className="list-unstyled mb-0">
            {[...(data.history || [])].reverse().map((h, i) => (
              <li key={i} className="d-flex gap-2 py-2 border-bottom small">
                <span className="text-muted flex-shrink-0" style={{ minWidth: 150 }}>{fmtDT(h.created_at)}</span>
                <span><strong>{DECISION_LABEL[h.decision] || h.decision}</strong>{h.reason ? <span className="text-muted"> - {h.reason}</span> : null}</span>
              </li>
            ))}
          </ul>
        </div>
        {guide.status === 'APPROVED' && <p className="small text-muted mt-3 mb-0">Use the menu for booking requests, your availability, live tour tracking, earnings and your wallet.</p>}
      </>
    );
  };

  const profileSection = () => {
    if (!editing) {
      const rows = [
        ['Full name', guide.full_name], ['Shown to customers as', guide.display_name], ['Date of birth', guide.date_of_birth], ['Gender', guide.gender],
        ['Mobile', guide.phone], ['WhatsApp', guide.whatsapp], ['Email', guide.email], ['Address', `${guide.address || ''}, ${guide.city || ''} ${guide.pincode || ''}`],
        ['ID proof', `${guide.id_type || ''} ${guide.id_masked || ''}`], ['Licence no.', guide.licence_number], ['Experience', `${guide.experience_years} years`],
        ['Languages', guide.languages.join(', ')], ['Expertise', guide.expertise.join(', ')], ['Areas', guide.service_areas.join(', ')], ['Categories', guide.categories.join(', ')],
        ['Preferred locations', guide.preferred_locations], ['Certifications', guide.certifications],
        ['Rates', `${inr(guide.price_hourly)}/hour · ${inr(guide.price_half_day)} half day · ${inr(guide.price_full_day)} full day · ${inr(guide.price_extra_hour)} extra hour`],
        ['Price approval', guide.pricing_status === 'APPROVED' ? 'Approved' : 'Waiting for WOW GOA approval'],
        ['Max group', guide.max_group_size], ['Working', `${guide.working_days.join(', ')} · ${guide.work_start} - ${guide.work_end}`],
      ];
      return (
        <div className="bg-white rounded-4 border p-3 p-md-4">
          <div className="d-flex justify-content-between align-items-start mb-3 gap-2 flex-wrap">
            <div className="d-flex align-items-center gap-3">
              <div className="rounded-circle overflow-hidden bg-light d-flex align-items-center justify-content-center" style={{ width: 64, height: 64 }}>
                {photoUrl ? <img src={photoUrl} alt="Your profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={28} className="text-muted" />}
              </div>
              <div><div className="fw-bold fs-6" style={{ color: NAVY }}>{guide.full_name}</div><div className="small text-muted">{guide.guide_code}</div></div>
            </div>
            {guide.status !== 'SUSPENDED' && <button type="button" className="btn btn-sm btn-outline-primary rounded-pill px-3" onClick={startEdit}><Edit2 size={13} className="me-1" />Edit profile</button>}
          </div>
          <div className="mb-3 small p-2 rounded-3" style={{ background: '#F8FAFC' }}>{guide.bio}</div>
          {rows.map(([k, v]) => (
            <div key={k} className="d-flex gap-3 py-1 border-bottom small"><span className="text-muted flex-shrink-0" style={{ width: 160 }}>{k}</span><span className="text-break">{v || '-'}</span></div>
          ))}
          {!canEditAll && <p className="small text-muted mt-3 mb-0">After approval, your name, date of birth, ID details and prices can only be changed through WOW GOA support.</p>}
        </div>
      );
    }
    const o = opts || { languages: [], expertise: [], service_areas: [], categories: [], weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], id_types: [] };
    return (
      <div className="bg-white rounded-4 border p-3 p-md-4">
        <div className="fw-bold mb-3" style={{ color: NAVY }}>Edit profile</div>
        <div className="row g-3">
          {canEditAll && input('full_name', 'Full name (as on ID)')}
          {canEditAll && input('date_of_birth', 'Date of birth', { type: 'date' })}
          {canEditAll && input('id_type', 'ID proof type', { select: o.id_types })}
          {input('gender', 'Gender', { select: ['', 'Male', 'Female', 'Other', 'Prefer not to say'] })}
          {input('whatsapp', 'WhatsApp number')}
          {input('licence_number', 'Guide licence number')}
          {input('address', 'Address', { col: 'col-12', textarea: true, rows: 2, maxLength: 500 })}
          {input('city', 'City / town')}
          {input('pincode', 'PIN code')}
          {input('experience_years', 'Years of experience', { type: 'number' })}
          {input('max_group_size', 'Largest group', { type: 'number' })}
          {input('bio', 'Introduction', { col: 'col-12', textarea: true, rows: 4, maxLength: 1500 })}
          {[['languages', 'Languages', o.languages], ['expertise', 'Expertise', o.expertise], ['service_areas', 'Areas you cover', o.service_areas], ['categories', 'Categories', o.categories], ['working_days', 'Working days', o.weekdays]].map(([k, l, list]) => (
            <div className="col-12" key={k}>
              <label className="form-label small fw-semibold mb-1">{l}</label>
              <Chips options={Array.from(new Set([...(list || []), ...(form[k] || [])]))} value={form[k] || []} onChange={(v) => setForm({ ...form, [k]: v })} />
              {formErr[k] && <div className="text-danger" style={{ fontSize: '0.72rem' }}>{formErr[k]}</div>}
            </div>
          ))}
          {input('work_start', 'Start time', { type: 'time', col: 'col-6 col-md-3' })}
          {input('work_end', 'End time', { type: 'time', col: 'col-6 col-md-3' })}
          {canEditAll && ['price_hourly', 'price_half_day', 'price_full_day', 'price_extra_hour'].map((k, i) => input(k, ['Per hour (₹)', 'Half day (₹)', 'Full day (₹)', 'Extra hour (₹)'][i], { type: 'number', col: 'col-6 col-md-3' }))}
          {input('preferred_locations', 'Preferred locations', { textarea: true, rows: 2, maxLength: 500 })}
          {input('certifications', 'Certifications', { textarea: true, rows: 2, maxLength: 1000 })}
        </div>
        <div className="d-flex gap-2 justify-content-end mt-3">
          <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill px-3" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-sm rounded-pill px-3 text-white fw-bold" style={{ background: ORANGE }} onClick={saveProfile} disabled={saving}>
            {saving ? <Loader2 size={13} className="spin me-1" /> : <Save size={13} className="me-1" />}Save
          </button>
        </div>
      </div>
    );
  };

  const docsSection = () => {
    const types = opts?.doc_types || { id_front: 'ID proof (front)', id_back: 'ID proof (back)', licence: 'Guide licence', certificate: 'Certificate', photo: 'Profile photo', gallery: 'Gallery photo' };
    const galleryCount = (data.documents || []).filter((d) => d.doc_type === 'gallery').length;
    return (
      <>
        <div className="alert small py-2 d-flex gap-2" style={{ background: '#EFF6FF', color: '#1E3A8A', border: '1px solid #BFDBFE' }}>
          <ShieldCheck size={15} className="flex-shrink-0 mt-1" /> Your documents are private. Only you and WOW GOA verification staff can open them.
        </div>
        <div className="bg-white rounded-4 border p-3 mb-3">
          <div className="fw-bold mb-2" style={{ color: NAVY }}>Your documents</div>
          {(data.documents || []).length === 0 && <div className="small text-muted">No documents uploaded.</div>}
          {(data.documents || []).map((d) => {
            const ds = DOC_STATUS[d.status] || DOC_STATUS.PENDING;
            return (
              <div key={d.id} className="d-flex align-items-center gap-2 py-2 border-bottom flex-wrap">
                <FileText size={16} className="text-muted" />
                <div className="flex-grow-1 small" style={{ minWidth: 160 }}>
                  <div className="fw-semibold">{d.label}</div>
                  <div className="text-muted text-truncate" style={{ maxWidth: 260 }}>{d.original_name} · {fmtDT(d.uploaded_at)}</div>
                  {d.review_note && <div className="text-danger">{d.review_note}</div>}
                </div>
                <span className={`badge rounded-pill ${ds.cls}`}>{ds.label}</span>
                <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={() => viewDoc(d.id)} disabled={viewing === d.id}>
                  {viewing === d.id ? <Loader2 size={13} className="spin" /> : <Eye size={13} />} View
                </button>
                {['gallery', 'certificate'].includes(d.doc_type) && guide.status !== 'SUSPENDED' && (
                  <button type="button" className="btn btn-sm btn-outline-danger rounded-pill" onClick={() => removeDoc(d)}>Remove</button>
                )}
              </div>
            );
          })}
        </div>
        {guide.status !== 'SUSPENDED' && (
          <div className="bg-white rounded-4 border p-3">
            <div className="fw-bold mb-2" style={{ color: NAVY }}>Upload a document</div>
            <p className="small text-muted">A new upload replaces the previous file of the same type. Certificates and gallery photos are added (up to 8 gallery photos, {galleryCount} used). Everything is checked again by WOW GOA; gallery photos appear on your public profile once verified.</p>
            <div className="row g-2 align-items-end">
              <div className="col-md-4">
                <label className="form-label small fw-semibold mb-1">Document type</label>
                <select className="form-select form-select-sm" value={docType} onChange={(e) => setDocType(e.target.value)}>
                  {Object.entries(types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div className="col-md-5">
                <label className="form-label small fw-semibold mb-1">File (PDF, JPG, PNG, WEBP - max {opts?.max_file_mb || 5} MB)</label>
                <input type="file" className="form-control form-control-sm" accept={['photo', 'gallery'].includes(docType) ? 'image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp,application/pdf'} onChange={(e) => setDocFile(e.target.files?.[0] || null)} key={`${docType}-${data.documents?.length}`} />
              </div>
              <div className="col-md-3">
                <button type="button" className="btn btn-sm w-100 rounded-pill text-white fw-bold" style={{ background: ORANGE }} onClick={upload} disabled={uploading}>
                  {uploading ? <Loader2 size={13} className="spin me-1" /> : <Upload size={13} className="me-1" />}Upload
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  };

  const name = guide?.display_name || currentUser?.name || 'Guide';
  return (
    <div className="d-flex w-100" style={{ height: '100vh', background: '#f0f2f5', overflow: 'hidden' }}>
      {sidebarOpen && narrow && <div className="position-fixed top-0 start-0 w-100 h-100" style={{ background: 'rgba(0,0,0,0.45)', zIndex: 1039 }} onClick={() => setSidebarOpen(false)} />}
      <div className={`d-flex flex-column flex-shrink-0 ${narrow ? 'position-fixed top-0 start-0' : ''}`}
        style={{ width: sidebarOpen ? 256 : 0, minWidth: sidebarOpen ? 256 : 0, height: '100vh', overflowY: 'auto', overflowX: 'hidden', backgroundColor: NAVY, transition: 'all 0.3s ease', zIndex: 1040 }}>
        <div className="px-3 py-3 d-flex align-items-center gap-2" style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          <Compass size={22} style={{ color: ORANGE }} />
          <div>
            <div className="fw-bold text-white" style={{ fontSize: 15 }}>WOW GOA</div>
            <div className="fw-bold text-uppercase" style={{ fontSize: '0.55rem', letterSpacing: '2px', color: '#00B8D9' }}>Tour Guide Portal</div>
          </div>
        </div>
        <div className="flex-grow-1 py-2">{(approved ? SIDEBAR_APPROVED : SIDEBAR_PENDING).map((g) => <SidebarGroup key={g.label} group={g} active={currentTab} onSelect={select} />)}</div>
        <div className="p-3" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <button type="button" onClick={onLogout} className="btn w-100 d-flex align-items-center gap-2 py-2 px-3 border-0 rounded-3" style={{ background: 'rgba(255,99,51,0.1)', color: ORANGE, fontSize: '0.85rem', fontWeight: 600 }}>
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      </div>

      <div className="flex-grow-1 d-flex flex-column" style={{ height: '100vh', minWidth: 0 }}>
        <header className="d-flex align-items-center justify-content-between px-3 px-md-4 flex-shrink-0" style={{ height: 56, backgroundColor: NAVY }}>
          <div className="d-flex align-items-center gap-3">
            <button type="button" onClick={() => setSidebarOpen(!sidebarOpen)} className="btn btn-sm p-1 border-0 text-white-50" aria-label="Menu"><Menu size={20} /></button>
            <div>
              <div className="fw-bold text-white" style={{ fontSize: 14 }}>{TITLES[currentTab]}</div>
              <div className="text-white-50" style={{ fontSize: '0.68rem' }}>{name}{guide ? ` · ${guide.guide_code}` : ''}</div>
            </div>
          </div>
          <div className="d-flex align-items-center gap-2">
            {guide && <span className="badge rounded-pill d-none d-sm-inline" style={{ background: st.bg, color: st.color }}>{st.label}</span>}
            <button type="button" className="btn btn-sm btn-outline-light rounded-pill px-3" onClick={onNavigateHome}>Website</button>
          </div>
        </header>

        <div className="flex-grow-1" style={{ minHeight: 0, overflowY: 'auto' }}>
          <div className="p-3 p-md-4" style={{ maxWidth: 1000 }}>
            <div className="d-flex justify-content-end mb-2">
              <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill bg-white" onClick={load} disabled={loading}><RefreshCw size={13} className={`me-1 ${loading ? 'spin' : ''}`} />Refresh</button>
            </div>
            {msg && <div className={`alert small py-2 ${msg.ok ? 'alert-success' : 'alert-danger'}`}>{msg.text}</div>}
            {error && <div className="alert alert-danger small">{error}</div>}
            {loading && !guide && <div className="text-center py-5 text-muted"><Loader2 className="spin" /> Loading…</div>}
            {guide && currentTab === 'status' && statusSection()}
            {guide && currentTab === 'profile' && profileSection()}
            {guide && currentTab === 'documents' && docsSection()}
            {guide && approved && currentTab === 'dashboard' && <GuideDashboardSection onGo={select} />}
            {guide && approved && currentTab === 'requests' && <GuideBookingsSection filter="requests" title="Waiting for your answer" onOpenTour={openTour} />}
            {guide && approved && currentTab === 'upcoming' && <GuideBookingsSection filter="upcoming" title="Accepted and confirmed" onOpenTour={openTour} />}
            {guide && approved && currentTab === 'past' && <GuideBookingsSection filter="past" title="Completed, cancelled and past" onOpenTour={openTour} />}
            {guide && approved && currentTab === 'active_tour' && <GuideActiveTourSection key={tourBooking} initialBookingId={tourBooking} />}
            {guide && approved && currentTab === 'availability' && <GuideAvailabilitySection guide={guide} />}
            {guide && approved && currentTab === 'rates' && <GuideRatesSection guide={guide} />}
            {guide && approved && currentTab === 'earnings' && <GuideEarningsSection />}
            {guide && approved && currentTab === 'wallet' && <div className="bg-white rounded-4 border"><VendorWallet currentUser={currentUser} /></div>}
            {guide && approved && currentTab === 'payment_settings' && <div className="bg-white rounded-4 border"><div className="small text-muted px-3 pt-3">WOW GOA sends your earnings to this UPI ID or QR code after each tour. Customers pay WOW GOA and never see these details.</div><PMSPaymentSettings currentUser={currentUser} /></div>}
            {guide && approved && currentTab === 'reviews' && <GuideReviewsSection />}
            {guide && currentTab === 'support' && (
              <div className="bg-white rounded-4 border p-3 small">
                <div className="fw-bold mb-1" style={{ color: NAVY }}>WOW GOA guide support</div>
                <p className="mb-2">Questions about a booking, a payment, your wallet or your account? Contact us and mention your Guide ID <strong>{guide.guide_code}</strong>.</p>
                <a className="btn btn-sm btn-success rounded-pill me-2" href="https://wa.me/919916933476" target="_blank" rel="noreferrer">WhatsApp support</a>
                <a className="btn btn-sm btn-outline-dark rounded-pill" href="tel:+919916933476">Call +91 99169 33476</a>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
