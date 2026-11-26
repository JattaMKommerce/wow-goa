import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen, CheckCircle2, ChevronDown, ChevronRight, Clock, Compass, Edit2, FileText, Image as ImageIcon, LayoutDashboard,
  CreditCard, Loader2, LogOut, MapPin, Menu, Plus, PlusCircle, Power, RefreshCw, ShieldCheck, Trash2, Upload, Wallet, X, XCircle
} from 'lucide-react';
import * as api from '../../services/api';
import VendorWallet from '../../components/vendor/VendorWallet';
import VendorCancellationPolicyManager from '../../components/vendor/VendorCancellationPolicyManager';
import WalletRechargeRequiredModal from '../../components/vendor/WalletRechargeRequiredModal';
import VendorRechargeReminderBanner from '../../components/vendor/VendorRechargeReminderBanner';
import VendorSuspendedBanner from '../../components/vendor/VendorSuspendedBanner';
import VendorNotificationBell from '../../components/vendor/VendorNotificationBell';
import BookingVoucher from '../../components/common/BookingVoucher';
import PMSPaymentSettings from './pms/PMSPaymentSettings';

/**
 * Activities & Sightseeing Vendor portal (role: activity_vendor) — /activity-vendor
 * Same model as the vehicle vendor: list activities (admin approves) -> customers book ->
 * confirm the booking -> 10% WOW GOA platform fee is taken from the wallet.
 */

const ORANGE = '#EA580C';
const NAVY = '#0D1B2E';
const SIDEBAR_GROUPS = [
  { label: 'Overview', items: [{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }] },
  {
    label: 'Activities',
    items: [
      { id: 'activities', label: 'My Activities', icon: Compass },
      { id: 'add_activity', label: 'Add Activity', icon: PlusCircle },
    ],
  },
  { label: 'Bookings', items: [{ id: 'bookings', label: 'All Bookings', icon: BookOpen }] },
  {
    label: 'Finance',
    items: [
      { id: 'wallet', label: 'Wallet', icon: Wallet },
      { id: 'payment_settings', label: 'Payment Settings', icon: CreditCard },
      { id: 'cancellation', label: 'Cancellation Policy', icon: ShieldCheck },
    ],
  },
];
const PAGE_TITLES = Object.fromEntries(SIDEBAR_GROUPS.flatMap((g) => g.items).map((i) => [i.id, i.label]));

// Same look as the vehicle vendor portal sidebar
function SidebarGroup({ group, activeTab, onSelect, badge }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mb-1">
      <button type="button" onClick={() => setOpen(!open)} className="btn w-100 d-flex align-items-center justify-content-between px-3 py-1 border-0"
        style={{ background: 'transparent', fontSize: '0.62rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', color: 'rgba(255,255,255,0.3)' }}>
        <span>{group.label}</span>
        {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
      </button>
      {open && (
        <div className="d-flex flex-column gap-0 px-1">
          {group.items.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button key={id} type="button" onClick={() => onSelect(id)} className="btn w-100 text-start d-flex align-items-center gap-2 py-2 px-3 border-0 rounded-3 mb-1"
                style={{ fontSize: '0.83rem', background: active ? 'linear-gradient(90deg,#FF6333,#FF8A00)' : 'transparent', color: active ? '#fff' : 'rgba(255,255,255,0.65)', boxShadow: active ? '0 4px 12px rgba(255,99,51,0.3)' : 'none', fontWeight: active ? 700 : 400 }}>
                <span style={{ color: active ? '#fff' : '#00B8D9', flexShrink: 0 }}><Icon size={15} /></span>
                <span className="flex-grow-1">{label}</span>
                {badge && badge[id] > 0 && <span className="badge rounded-pill" style={{ background: active ? 'rgba(255,255,255,0.25)' : '#FF6333' }}>{badge[id]}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
const CATEGORIES = ['Water Sports', 'Adventure', 'Sightseeing & Tours', 'Island Trips', 'Heritage & Culture', 'Cruises & Waterways', 'Nightlife & Events'];
const EMPTY_FORM = {
  id: '', title: '', type: 'Activity', category: 'Water Sports', location: 'North Goa', price: '',
  duration: '2-3 Hours', description: '', meeting_point: '', inclusions: '', images: [], is_active: 1,
};
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtDate = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s || '—';
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
const parseImages = (a) => {
  let list = [];
  try { const p = typeof a.images_json === 'string' ? JSON.parse(a.images_json) : a.images_json; if (Array.isArray(p)) list = p; } catch (e) { /* ignore */ }
  const main = a.image_url || a.image;
  if (main && !list.includes(main)) list.unshift(main);
  return list.filter(Boolean);
};

function StatusBadge({ item }) {
  const st = String(item.approval_status || 'Pending').toLowerCase();
  let style = { background: '#fef3c7', color: '#92400e' }; let label = 'Waiting for approval';
  if (st === 'approved' && Number(item.is_active) !== 0) { style = { background: '#dcfce7', color: '#166534' }; label = 'Live'; }
  else if (st === 'approved') { style = { background: '#e5e7eb', color: '#374151' }; label = 'Switched off'; }
  else if (st === 'rejected') { style = { background: '#fee2e2', color: '#b91c1c' }; label = 'Not approved'; }
  return <span className="badge rounded-pill fw-semibold" style={{ ...style, fontSize: '0.7rem' }}>{label}</span>;
}

function bookingStatusStyle(status) {
  const s = String(status || 'Pending').toLowerCase();
  if (s === 'confirmed') return { background: '#dbeafe', color: '#1e40af' };
  if (s === 'completed') return { background: '#dcfce7', color: '#15803d' };
  if (s.includes('cancel') || s === 'rejected') return { background: '#fee2e2', color: '#b91c1c' };
  return { background: '#fef9c3', color: '#a16207' };
}

// ─── Add / edit activity form (modal) ────────────────────────────────────────
function ActivityForm({ initial, onClose, onSaved }) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const addImages = (urls) => setForm((f) => ({ ...f, images: [...f.images, ...urls.filter((u) => u && !f.images.includes(u))].slice(0, 10) }));
  const upload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true); setError('');
    try {
      const urls = [];
      for (const f of files) { const u = await api.uploadImage(f); if (u) urls.push(u); }
      addImages(urls);
    } catch (err) {
      setError(`Photo upload failed: ${err.message || 'please try again'}`);
    } finally {
      setUploading(false); e.target.value = '';
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    const res = await api.activityVendorSave({
      ...form,
      price: Number(form.price),
      image_url: form.images[0] || '',
      images: form.images,
    });
    setSaving(false);
    if (!res.success) { setError(res.error || 'Could not save.'); return; }
    onSaved(res);
  };

  return (
    <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-start justify-content-center p-2 p-md-4"
      style={{ background: 'rgba(13,27,46,0.6)', zIndex: 2000, overflowY: 'auto' }} onClick={onClose}>
      <form className="bg-white rounded-4 shadow-lg w-100 my-3" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="d-flex align-items-center justify-content-between px-4 py-3 border-bottom">
          <h5 className="fw-bold mb-0" style={{ color: NAVY }}>{form.id ? 'Edit activity' : 'Add a new activity'}</h5>
          <button type="button" className="btn btn-sm btn-light rounded-circle" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="p-4">
          <div className="alert alert-warning py-2 small">
            New and edited activities go live after WOW GOA approves them (usually within a day).
          </div>
          {error && <div className="alert alert-danger py-2 small">{error}</div>}
          <div className="row g-3">
            <div className="col-12 col-md-8">
              <label className="form-label small fw-semibold">Activity name *</label>
              <input className="form-control" value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={150} placeholder="e.g. Grand Island Boat Trip with Snorkelling" required />
            </div>
            <div className="col-6 col-md-4">
              <label className="form-label small fw-semibold">Type</label>
              <select className="form-select" value={form.type} onChange={(e) => set('type', e.target.value)}>
                <option value="Activity">Activity / Adventure</option>
                <option value="Sightseeing">Sightseeing tour</option>
              </select>
            </div>
            <div className="col-6 col-md-4">
              <label className="form-label small fw-semibold">Category</label>
              <select className="form-select" value={form.category} onChange={(e) => set('category', e.target.value)}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div className="col-6 col-md-4">
              <label className="form-label small fw-semibold">Price per person (₹) *</label>
              <input type="number" min="1" className="form-control" value={form.price} onChange={(e) => set('price', e.target.value)} required />
            </div>
            <div className="col-6 col-md-4">
              <label className="form-label small fw-semibold">Duration</label>
              <input className="form-control" value={form.duration} onChange={(e) => set('duration', e.target.value)} placeholder="e.g. 3 Hours" />
            </div>
            <div className="col-12 col-md-6">
              <label className="form-label small fw-semibold">Location</label>
              <input className="form-control" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder="e.g. Baga Beach, North Goa" />
            </div>
            <div className="col-12 col-md-6">
              <label className="form-label small fw-semibold">Meeting point</label>
              <input className="form-control" value={form.meeting_point} onChange={(e) => set('meeting_point', e.target.value)} placeholder="Where guests should report" />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Description *</label>
              <textarea className="form-control" rows={4} value={form.description} onChange={(e) => set('description', e.target.value)} required />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">What's included (one per line)</label>
              <textarea className="form-control" rows={3} value={form.inclusions} onChange={(e) => set('inclusions', e.target.value)} placeholder={'Life jackets\nInstructor\nPhotos'} />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Photos (first one is the cover, up to 10)</label>
              <div className="d-flex flex-wrap gap-2 mb-2">
                {form.images.map((u, i) => (
                  <div key={u} className="position-relative" style={{ width: 96, height: 72 }}>
                    <img src={u} alt="" className="w-100 h-100 rounded-2" style={{ objectFit: 'cover', outline: i === 0 ? `2px solid ${ORANGE}` : 'none' }} />
                    <button type="button" className="btn btn-sm btn-dark position-absolute top-0 end-0 p-0 d-flex rounded-circle" style={{ width: 20, height: 20 }}
                      onClick={() => set('images', form.images.filter((x) => x !== u))}><X size={12} className="m-auto" /></button>
                    {i > 0 && (
                      <button type="button" className="btn btn-sm btn-light position-absolute bottom-0 start-0 py-0 px-1" style={{ fontSize: 10 }}
                        onClick={() => set('images', [u, ...form.images.filter((x) => x !== u)])}>Cover</button>
                    )}
                  </div>
                ))}
                {!form.images.length && <div className="text-muted small d-flex align-items-center gap-1"><ImageIcon size={14} /> No photos yet</div>}
              </div>
              <div className="d-flex flex-wrap gap-2">
                <label className="btn btn-outline-secondary btn-sm mb-0">
                  {uploading ? <Loader2 size={14} className="spin me-1" /> : <Upload size={14} className="me-1" />}Upload photos
                  <input type="file" accept="image/*" multiple hidden onChange={upload} disabled={uploading} />
                </label>
                <input className="form-control form-control-sm" style={{ maxWidth: 320 }} placeholder="or paste an image link (https://...)" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} />
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { if (/^https?:\/\//i.test(urlInput.trim())) { addImages([urlInput.trim()]); setUrlInput(''); } }}>Add link</button>
              </div>
            </div>
          </div>
        </div>
        <div className="d-flex justify-content-end gap-2 px-4 py-3 border-top">
          <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn text-white fw-semibold" style={{ background: ORANGE }} disabled={saving || uploading}>
            {saving ? 'Saving…' : (form.id ? 'Save & send for approval' : 'Submit for approval')}
          </button>
        </div>
      </form>
    </div>
  );
}

// ─── Portal ──────────────────────────────────────────────────────────────────
export default function ActivityVendorPortalPage({ currentUser, onLogout, onNavigateHome }) {
  const [tab, setTab] = useState('dashboard');
  const isNarrow = () => typeof window !== 'undefined' && window.innerWidth < 992;
  const [sidebarOpen, setSidebarOpen] = useState(() => !isNarrow());
  const [showProfile, setShowProfile] = useState(false);
  const selectTab = (id) => {
    if (id === 'add_activity') { setTab('activities'); setFormItem({ ...EMPTY_FORM }); }
    else setTab(id);
    if (isNarrow()) setSidebarOpen(false);
  };
  const [activities, setActivities] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formItem, setFormItem] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [voucherBooking, setVoucherBooking] = useState(null);
  const [blocked, setBlocked] = useState({ show: false, balance: 0, negativeBookingCount: 0, maxNegativeBookings: 2 });

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    const [acts, bookRes] = await Promise.all([
      api.activityVendorList(),
      api.apiFetch(`${api.API_BASE}?resource=bookings`).then((r) => r.json()).catch(() => null),
    ]);
    if (acts.success) setActivities(acts.activities || []); else setLoadError(acts.error || 'Could not load your activities.');
    setBookings(Array.isArray(bookRes) ? bookRes : []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const go = (e) => { const t = e?.detail?.tab || e?.detail; if (t === 'wallet') setTab('wallet'); };
    window.addEventListener('navigate-vendor-tab', go);
    window.addEventListener('tripgalileo-navigate', go);
    return () => { window.removeEventListener('navigate-vendor-tab', go); window.removeEventListener('tripgalileo-navigate', go); };
  }, []);

  const stats = useMemo(() => {
    const live = activities.filter((a) => String(a.approval_status).toLowerCase() === 'approved' && Number(a.is_active) !== 0).length;
    const pending = activities.filter((a) => String(a.approval_status).toLowerCase() === 'pending').length;
    const toConfirm = bookings.filter((b) => !['confirmed', 'completed'].includes(String(b.status || '').toLowerCase()) && !String(b.status || '').toLowerCase().includes('cancel')).length;
    const earned = bookings
      .filter((b) => ['confirmed', 'completed'].includes(String(b.status || '').toLowerCase()))
      .reduce((s, b) => s + Number(b.vendor_service_amount || (Number(b.total_amount || 0) * 0.9)), 0);
    return { live, pending, toConfirm, earned };
  }, [activities, bookings]);

  const filteredBookings = useMemo(() => bookings.filter((b) => {
    const s = String(b.status || 'Pending').toLowerCase();
    if (statusFilter === 'all') return true;
    if (statusFilter === 'new') return !['confirmed', 'completed'].includes(s) && !s.includes('cancel');
    if (statusFilter === 'cancelled') return s.includes('cancel');
    return s === statusFilter;
  }), [bookings, statusFilter]);

  const toggleActive = async (a) => {
    setBusyId(a.id);
    const res = await api.activityVendorToggle(a.id, Number(a.is_active) === 0);
    setBusyId(null);
    if (!res.success) alert(res.error || 'Could not update.');
    load();
  };
  const remove = async (a) => {
    if (!window.confirm(`Delete "${a.title}"?`)) return;
    setBusyId(a.id);
    const res = await api.activityVendorDelete(a.id);
    setBusyId(null);
    if (!res.success) alert(res.error || 'Could not delete.');
    else if (res.message) alert(res.message);
    load();
  };
  const editItem = (a) => setFormItem({
    ...EMPTY_FORM,
    id: a.id, title: a.title || '', type: String(a.type).toLowerCase() === 'sightseeing' ? 'Sightseeing' : 'Activity',
    category: a.category || 'Water Sports', location: a.location || '', price: a.price || '', duration: a.duration || '',
    description: a.description || '', meeting_point: a.meeting_point || '', inclusions: a.inclusions || '',
    images: parseImages(a), is_active: a.is_active,
  });

  const updateStatus = async (b, status) => {
    setBusyId(b.id);
    try {
      await api.updateBookingStatus(b.id, status);
      await load();
    } catch (err) {
      if (err.code === 'WALLET_BLOCKED') {
        setBlocked({ show: true, balance: err.balance ?? 0, negativeBookingCount: err.negative_booking_count ?? 0, maxNegativeBookings: err.max_negative_bookings ?? 2 });
      } else {
        alert(err.message || 'Could not update the booking.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const activityName = (b) => b.item_name || b.package_name || 'Activity';
  const guestsOf = (b) => {
    try { const c = typeof b.customizations === 'string' ? JSON.parse(b.customizations) : (b.customizations || {}); return Number(c.num_guests || c.adults || c.guests || 0) || null; } catch (e) { return null; }
  };

  // ─── Tabs ──────────────────────────────────────────────────────────────────
  const renderDashboard = () => (
    <>
      <div className="row g-3 mb-4">
        {[
          ['Live activities', stats.live, '#16a34a', Compass],
          ['Waiting for approval', stats.pending, '#d97706', Clock],
          ['Bookings to confirm', stats.toConfirm, '#2563eb', BookOpen],
          ['Your earnings (confirmed)', inr(stats.earned), ORANGE, Wallet],
        ].map(([label, value, color, Icon]) => (
          <div className="col-6 col-lg-3" key={label}>
            <div className="bg-white rounded-4 border p-3 h-100">
              <div className="d-flex justify-content-between align-items-center mb-1">
                <span className="text-muted small fw-semibold">{label}</span>
                <Icon size={16} color={color} />
              </div>
              <div className="fs-4 fw-bold" style={{ color }}>{value}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-4 border p-4">
        <h6 className="fw-bold mb-3" style={{ color: NAVY }}>How it works</h6>
        <ol className="small text-muted mb-0 ps-3" style={{ lineHeight: 1.9 }}>
          <li><strong>Add your activities</strong> in <em>My Activities</em>. WOW GOA checks and approves them, then customers can book them.</li>
          <li>When a customer books, you get the booking in <em>Bookings</em>. <strong>Confirm</strong> it to accept it.</li>
          <li>On confirming, the <strong>10% WOW GOA platform fee</strong> is taken from your <em>Wallet</em>. You keep 90% of the booking amount.</li>
          <li>Keep your wallet topped up. You can go below ₹0 for up to 2 bookings; after that, confirming is blocked until you recharge.</li>
          <li>Set your refund rules in <em>Cancellation Policy</em>. They print on your customers' vouchers.</li>
        </ol>
      </div>
    </>
  );

  const renderActivities = () => (
    <>
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div className="text-muted small">{activities.length} activit{activities.length === 1 ? 'y' : 'ies'}</div>
        <button type="button" className="btn text-white fw-semibold rounded-pill px-3" style={{ background: ORANGE }} onClick={() => setFormItem({ ...EMPTY_FORM })}>
          <Plus size={16} className="me-1" />Add activity
        </button>
      </div>
      {!activities.length && !loading && (
        <div className="bg-white rounded-4 border p-5 text-center text-muted">
          <Compass size={36} className="mb-2 opacity-50" />
          <div className="fw-semibold">No activities yet</div>
          <div className="small">Add your first tour or activity to start getting bookings.</div>
        </div>
      )}
      <div className="row g-3">
        {activities.map((a) => {
          const img = parseImages(a)[0];
          return (
            <div className="col-12 col-md-6 col-xl-4" key={a.id}>
              <div className="bg-white rounded-4 border h-100 overflow-hidden d-flex flex-column">
                <div style={{ height: 150, background: img ? `url(${img}) center/cover` : '#fed7aa' }} className="d-flex align-items-center justify-content-center">
                  {!img && <Compass size={32} color="#9a3412" />}
                </div>
                <div className="p-3 d-flex flex-column flex-grow-1">
                  <div className="d-flex justify-content-between gap-2 mb-1">
                    <div className="fw-bold" style={{ color: NAVY }}>{a.title}</div>
                    <StatusBadge item={a} />
                  </div>
                  <div className="small text-muted mb-2"><MapPin size={12} /> {a.location} · {a.duration}</div>
                  {String(a.approval_status).toLowerCase() === 'rejected' && a.rejection_reason && (
                    <div className="alert alert-danger py-1 px-2 small mb-2">Reason: {a.rejection_reason}</div>
                  )}
                  <div className="fw-bold mb-3" style={{ color: ORANGE }}>{inr(a.price)} <span className="text-muted fw-normal small">/ person</span></div>
                  <div className="mt-auto d-flex gap-2">
                    <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={() => editItem(a)}><Edit2 size={13} className="me-1" />Edit</button>
                    {String(a.approval_status).toLowerCase() === 'approved' && (
                      <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" disabled={busyId === a.id} onClick={() => toggleActive(a)}>
                        <Power size={13} className="me-1" />{Number(a.is_active) === 0 ? 'Switch on' : 'Switch off'}
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-outline-danger rounded-pill ms-auto" disabled={busyId === a.id} onClick={() => remove(a)}><Trash2 size={13} /></button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );

  const renderBookings = () => (
    <>
      <div className="d-flex flex-wrap gap-2 mb-3">
        {[['all', 'All'], ['new', 'To confirm'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([id, label]) => (
          <button key={id} type="button" className="btn btn-sm rounded-pill fw-semibold"
            style={{ background: statusFilter === id ? ORANGE : '#f1f5f9', color: statusFilter === id ? '#fff' : '#475569' }}
            onClick={() => setStatusFilter(id)}>{label}</button>
        ))}
      </div>
      <div className="bg-white rounded-4 border overflow-hidden">
        {!filteredBookings.length ? (
          <div className="text-center text-muted p-5"><BookOpen size={32} className="mb-2 opacity-50" /><div>No bookings here yet.</div></div>
        ) : (
          <div className="table-responsive">
            <table className="table align-middle mb-0 small" style={{ minWidth: 820 }}>
              <thead className="table-light">
                <tr><th>Booking</th><th>Customer</th><th>Activity &amp; date</th><th className="text-end">Customer paid</th><th className="text-end">Platform fee (10%)</th><th className="text-end">Your share</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {filteredBookings.map((b) => {
                  const s = String(b.status || 'Pending').toLowerCase();
                  const total = Number(b.customer_payment || b.total_amount || 0);
                  const fee = Number(b.wow_goa_platform_fee || total * 0.1);
                  const share = Number(b.vendor_service_amount || total - fee);
                  const g = guestsOf(b);
                  return (
                    <tr key={b.id}>
                      <td className="fw-semibold" style={{ color: '#0369a1' }}>#{b.id}</td>
                      <td><div className="fw-semibold">{b.name || 'Guest'}</div><div className="text-muted">{b.phone}</div></td>
                      <td><div className="fw-semibold">{activityName(b)}</div><div className="text-muted">{fmtDate(b.pickup_date || b.departure_date)}{g ? ` · ${g} guest${g === 1 ? '' : 's'}` : ''}</div></td>
                      <td className="text-end">{inr(total)}</td>
                      <td className="text-end text-danger">− {inr(fee)}</td>
                      <td className="text-end fw-bold text-success">{inr(share)}</td>
                      <td><span className="badge rounded-pill" style={bookingStatusStyle(b.status)}>{b.status || 'Pending'}</span></td>
                      <td className="text-nowrap text-end">
                        {s !== 'confirmed' && s !== 'completed' && !s.includes('cancel') && (
                          <button type="button" className="btn btn-sm btn-primary rounded-pill me-1" disabled={busyId === b.id} onClick={() => updateStatus(b, 'Confirmed')}>
                            {busyId === b.id ? '…' : <><CheckCircle2 size={13} className="me-1" />Confirm</>}
                          </button>
                        )}
                        {s === 'confirmed' && (
                          <button type="button" className="btn btn-sm btn-success rounded-pill me-1" disabled={busyId === b.id} onClick={() => updateStatus(b, 'Completed')}>Mark done</button>
                        )}
                        <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={() => setVoucherBooking(b)}><FileText size={13} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="small text-muted mt-2">Confirming a booking takes the 10% platform fee from your wallet.</div>
    </>
  );

  const content = {
    dashboard: renderDashboard,
    activities: renderActivities,
    bookings: renderBookings,
    wallet: () => <VendorWallet currentUser={currentUser} />,
    // Vendor's own UPI QR / bank details: shown to customers when they book this vendor's activities
    payment_settings: () => <PMSPaymentSettings currentUser={currentUser} />,
    cancellation: () => <VendorCancellationPolicyManager currentUser={currentUser} serviceType="activity" />,
  }[tab] || renderDashboard;

  const vendorName = currentUser?.company_name || currentUser?.name || currentUser?.username || 'Partner';
  const narrow = isNarrow();
  return (
    <div className="d-flex w-100" style={{ height: '100vh', background: '#f0f2f5', overflow: 'hidden' }}>
      {/* Sidebar (same look as the vehicle vendor portal); overlays the page on phones */}
      {sidebarOpen && narrow && (
        <div className="position-fixed top-0 start-0 w-100 h-100" style={{ background: 'rgba(0,0,0,0.45)', zIndex: 1039 }} onClick={() => setSidebarOpen(false)} />
      )}
      <div className={`d-flex flex-column flex-shrink-0 ${narrow ? 'position-fixed top-0 start-0' : ''}`}
        style={{ width: sidebarOpen ? '256px' : '0px', minWidth: sidebarOpen ? '256px' : '0px', height: '100vh', overflowY: 'auto', overflowX: 'hidden', backgroundColor: NAVY, borderRight: '1px solid rgba(255,255,255,0.06)', transition: 'all 0.3s ease', zIndex: 1040 }}>
        <div className="px-3 py-3 d-flex align-items-center gap-2 flex-shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
          <Compass size={22} style={{ color: '#FF6333' }} />
          <div>
            <div className="fw-extrabold text-white" style={{ fontSize: '15px' }}>WOW GOA</div>
            <div className="fw-bold text-uppercase" style={{ fontSize: '0.55rem', letterSpacing: '2px', color: '#00B8D9' }}>Activities PMS</div>
          </div>
        </div>
        <div className="flex-grow-1 py-2">
          {SIDEBAR_GROUPS.map((group) => (
            <SidebarGroup key={group.label} group={group} activeTab={tab} onSelect={selectTab} badge={{ bookings: stats.toConfirm, activities: stats.pending }} />
          ))}
        </div>
        <div className="p-3 flex-shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <button type="button" onClick={onLogout} className="btn w-100 d-flex align-items-center gap-2 py-2 px-3 border-0 rounded-3" style={{ background: 'rgba(255,99,51,0.1)', color: '#FF6333', fontSize: '0.85rem', fontWeight: 600 }}>
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      </div>

      {/* Main */}
      <div className="flex-grow-1 d-flex flex-column" style={{ height: '100vh', minHeight: 0, minWidth: 0, overflow: 'hidden' }}>
        <header className="d-flex align-items-center justify-content-between px-3 px-md-4 flex-shrink-0" style={{ height: '56px', backgroundColor: NAVY, borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
          <div className="d-flex align-items-center gap-3">
            <button type="button" onClick={() => setSidebarOpen(!sidebarOpen)} className="btn btn-sm p-1 border-0 text-white-50" style={{ background: 'transparent' }}><Menu size={20} /></button>
            <div>
              <div className="fw-bold text-white" style={{ fontSize: '14px' }}>{PAGE_TITLES[tab] || 'Activities PMS'}</div>
              <div className="text-white-50" style={{ fontSize: '0.68rem' }}>Wow Goa Vendor Console</div>
            </div>
          </div>
          <div className="d-flex align-items-center gap-3">
            <span className="d-none d-sm-flex align-items-center gap-1 px-3 py-1 rounded-pill" style={{ background: 'rgba(0,184,217,0.1)', color: '#00B8D9', fontSize: '0.7rem', fontWeight: 700 }}>
              <span className="rounded-circle" style={{ width: '6px', height: '6px', background: '#00e676', display: 'inline-block' }} />
              Online
            </span>
            <VendorNotificationBell currentUser={currentUser} vendorType="activity" bookings={bookings} onNavigate={selectTab} />
            <div className="position-relative">
              <button type="button" className="btn p-0 rounded-circle d-flex align-items-center justify-content-center" style={{ width: '36px', height: '36px', border: '2px solid #FF6333', background: 'linear-gradient(135deg,#FFC107,#FF8A00)' }} onClick={() => setShowProfile(!showProfile)}>
                <span className="fw-bold text-dark" style={{ fontSize: '14px' }}>{vendorName[0]?.toUpperCase()}</span>
              </button>
              {showProfile && (
                <div className="position-absolute shadow-lg" style={{ right: 0, top: '48px', minWidth: '200px', background: '#10243A', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)', zIndex: 1050 }}>
                  <div className="text-center px-3 py-3" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                    <div className="fw-bold text-white" style={{ fontSize: '13px' }}>{vendorName}</div>
                    <span className="badge mt-1" style={{ background: 'rgba(0,184,217,0.15)', color: '#00B8D9', fontSize: '0.6rem' }}>ACTIVITIES VENDOR</span>
                  </div>
                  <div className="p-2 d-flex flex-column gap-1">
                    <button type="button" className="btn w-100 d-flex align-items-center gap-2 py-2 px-2 rounded fw-semibold" style={{ color: 'rgba(255,255,255,0.7)', background: 'transparent', fontSize: '0.82rem' }} onClick={() => { setShowProfile(false); if (onNavigateHome) onNavigateHome(); }}>
                      <Compass size={13} /> Go to website
                    </button>
                    <button type="button" className="btn w-100 d-flex align-items-center gap-2 py-2 px-2 rounded fw-bold" style={{ color: '#FF6333', background: 'rgba(255,99,51,0.1)', fontSize: '0.82rem' }} onClick={onLogout}>
                      <LogOut size={13} /> Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="flex-grow-1" style={{ minHeight: 0, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' }}>
          <VendorSuspendedBanner vendorId={currentUser?.id} onRechargeClick={() => setTab('wallet')} />
          <VendorRechargeReminderBanner vendorId={currentUser?.id} onRechargeClick={() => setTab('wallet')} />
          <div className="p-3 p-md-4">
            {['dashboard', 'activities', 'bookings'].includes(tab) && (
              <div className="d-flex justify-content-end mb-3">
                <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill bg-white" onClick={load} disabled={loading}>
                  <RefreshCw size={13} className={`me-1 ${loading ? 'spin' : ''}`} />Refresh
                </button>
              </div>
            )}
            {loadError && <div className="alert alert-danger small"><XCircle size={14} className="me-1" />{loadError}</div>}
            {content()}
          </div>
        </div>
      </div>

      {formItem && (
        <ActivityForm initial={formItem} onClose={() => setFormItem(null)} onSaved={() => { setFormItem(null); setTab('activities'); load(); }} />
      )}
      {voucherBooking && <BookingVoucher booking={voucherBooking} currentUser={currentUser} onClose={() => setVoucherBooking(null)} />}
      <WalletRechargeRequiredModal
        show={blocked.show}
        isOpen={blocked.show}
        balance={blocked.balance}
        negativeBookingCount={blocked.negativeBookingCount}
        maxNegativeBookings={blocked.maxNegativeBookings}
        onClose={() => setBlocked((p) => ({ ...p, show: false }))}
        onAddMoney={() => { setBlocked((p) => ({ ...p, show: false })); setTab('wallet'); }}
      />
      <style>{'.spin{animation:avspin 1s linear infinite}@keyframes avspin{to{transform:rotate(360deg)}}'}</style>
    </div>
  );
}
