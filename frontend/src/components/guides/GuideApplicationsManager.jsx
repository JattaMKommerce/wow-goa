import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, BadgeCheck, CheckCircle2, Clock, Eye, FileText, History, Loader2, PauseCircle, PlayCircle,
  RefreshCw, Search, Send, ShieldCheck, User, X, XCircle
} from 'lucide-react';
import * as api from '../../services/api';

/**
 * Tour guide applications for WOW GOA Admin and Super Admin.
 * Admin: verify documents, recommend / reject / ask for corrections, suspend.
 * Super Admin: everything an admin can do, plus final approval / rejection and reactivation.
 * The server checks every permission; buttons only appear when the action is allowed.
 */

const NAVY = '#0D1B2E';
const ORANGE = '#FF6333';
const STATUS_STYLE = {
  PENDING_ADMIN_REVIEW: { bg: '#FFFBEB', fg: '#B45309' },
  CORRECTIONS_REQUESTED: { bg: '#FFF7ED', fg: '#C2410C' },
  ADMIN_REJECTED: { bg: '#FEF2F2', fg: '#B91C1C' },
  PENDING_SUPER_ADMIN: { bg: '#EFF6FF', fg: '#1D4ED8' },
  APPROVED: { bg: '#F0FDF4', fg: '#15803D' },
  REJECTED: { bg: '#FEF2F2', fg: '#B91C1C' },
  SUSPENDED: { bg: '#F1F5F9', fg: '#475569' },
};
const DOC_BADGE = {
  PENDING: 'bg-warning-subtle text-warning-emphasis',
  VERIFIED: 'bg-success-subtle text-success-emphasis',
  REJECTED: 'bg-danger-subtle text-danger-emphasis',
};
const DECISIONS = {
  SUBMITTED: 'Application submitted', RESUBMITTED: 'Resubmitted by guide', RECOMMEND_APPROVAL: 'Verified - sent for final approval',
  ADMIN_REJECTED: 'Rejected by admin', CORRECTIONS_REQUESTED: 'Corrections requested', APPROVED: 'Approved by Super Admin',
  REJECTED: 'Rejected by Super Admin', SUSPENDED: 'Suspended', REACTIVATED: 'Reactivated',
  DOC_VERIFIED: 'Document verified', DOC_REJECTED: 'Document rejected',
};
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDT = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return s || '-';
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1];
  if (!m[4]) return `${Number(m[3])} ${mo} ${m[1]}`;
  const h = Number(m[4]);
  return `${Number(m[3])} ${mo} ${m[1]}, ${((h + 11) % 12) + 1}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
};
const age = (dob) => {
  const d = new Date(dob); if (Number.isNaN(d.getTime())) return '';
  return Math.floor((Date.now() - d.getTime()) / (365.25 * 864e5));
};

function StatusBadge({ status, label }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.SUSPENDED;
  return <span className="badge rounded-pill" style={{ background: s.bg, color: s.fg, border: `1px solid ${s.fg}33`, fontWeight: 700 }}>{label || status}</span>;
}

function Row({ k, v }) {
  return <div className="d-flex gap-3 py-1 border-bottom small"><span className="text-muted flex-shrink-0" style={{ width: 150 }}>{k}</span><span className="text-break">{v || '-'}</span></div>;
}

// ── Detail / review modal ─────────────────────────────────────────────────────
function GuideReviewModal({ guideId, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [reason, setReason] = useState('');
  const [docNote, setDocNote] = useState({});
  const [pending, setPending] = useState(null); // { kind, decision, label, needsReason }

  const load = useCallback(async () => {
    const r = await api.guideAdminDetail(guideId);
    if (!r?.success) { setError(r?.error || 'Could not load this guide.'); return; }
    setData(r);
  }, [guideId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!data?.guide?.has_photo) return undefined;
    let u = '';
    api.guidePhotoView(data.guide.id).then((r) => { if (r?.success) { u = r.url; setPhoto(r.url); } });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [data?.guide?.id, data?.guide?.has_photo]);

  const viewDoc = async (id) => {
    const w = window.open('', '_blank');
    const r = await api.guideDocumentView(id);
    if (r?.success) { if (w) w.location.href = r.url; } else { if (w) w.close(); setMsg({ ok: false, text: r?.error || 'Could not open the document.' }); }
  };
  const reviewDoc = async (doc, decision) => {
    const note = (docNote[doc.id] || '').trim();
    if (decision === 'REJECTED' && note.length < 5) { setMsg({ ok: false, text: `Write why "${doc.label}" is rejected (the guide will see it).` }); return; }
    setBusy(doc.id + decision);
    const r = await api.guideDocumentReview(doc.id, decision, note);
    setBusy('');
    setMsg({ ok: !!r?.success, text: r?.success ? r.message : (r?.error || 'Failed.') });
    if (r?.success) { setDocNote({ ...docNote, [doc.id]: '' }); load(); }
  };
  const runDecision = async () => {
    if (!pending) return;
    const text = reason.trim();
    if (pending.needsReason && text.length < (pending.min || 10)) { setMsg({ ok: false, text: `Please write a reason (at least ${pending.min || 10} characters). The guide will see it.` }); return; }
    setBusy('decision');
    const id = data.guide.id;
    let r;
    if (pending.kind === 'admin') r = await api.guideAdminReview(id, pending.decision, text);
    else if (pending.kind === 'final') r = await api.guideSuperAdminDecide(id, pending.decision, text);
    else if (pending.kind === 'suspend') r = await api.guideSuspend(id, text);
    else if (pending.kind === 'reactivate') r = await api.guideReactivate(id, text);
    setBusy('');
    setMsg({ ok: !!r?.success, text: r?.success ? r.message : (r?.error || 'Failed.') });
    if (r?.success) { setPending(null); setReason(''); load(); if (onChanged) onChanged(); }
  };

  const g = data?.guide;
  const a = data?.actions || {};
  const currentDocs = (data?.documents || []).filter((d) => d.is_current === 1);
  const oldDocs = (data?.documents || []).filter((d) => d.is_current !== 1);
  const choices = [];
  if (a.admin_review) {
    choices.push({ kind: 'admin', decision: 'recommend', label: 'Recommend for approval', color: '#16A34A', icon: Send, needsReason: false, hint: 'Sends it to the Super Admin for the final decision. Verify the photo and ID proof first.' });
    choices.push({ kind: 'admin', decision: 'corrections', label: 'Ask for corrections', color: '#C2410C', icon: AlertTriangle, needsReason: true, hint: 'The guide sees your note, fixes the application and resubmits.' });
    choices.push({ kind: 'admin', decision: 'reject', label: 'Reject', color: '#DC2626', icon: XCircle, needsReason: true, hint: 'The guide sees the reason and may resubmit.' });
  }
  if (a.final_decision) {
    choices.push({ kind: 'final', decision: 'approve', label: 'Approve guide', color: '#16A34A', icon: BadgeCheck, needsReason: false, hint: 'Final approval. The guide becomes active and the proposed prices become the approved prices.' });
    choices.push({ kind: 'final', decision: 'corrections', label: 'Ask for corrections', color: '#C2410C', icon: AlertTriangle, needsReason: true, hint: 'The guide fixes the application; it then goes through admin review again.' });
    choices.push({ kind: 'final', decision: 'reject', label: 'Reject', color: '#DC2626', icon: XCircle, needsReason: true, hint: 'Final rejection. The guide sees the reason and may resubmit.' });
  }
  if (a.suspend) choices.push({ kind: 'suspend', decision: 'suspend', label: 'Suspend guide', color: '#475569', icon: PauseCircle, needsReason: true, hint: 'Customers can no longer book this guide. Only the Super Admin can reactivate.' });
  if (a.reactivate) choices.push({ kind: 'reactivate', decision: 'reactivate', label: 'Reactivate guide', color: '#16A34A', icon: PlayCircle, needsReason: true, min: 5, hint: 'The guide becomes active and bookable again.' });

  return (
    <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-start justify-content-center p-2 p-md-4" style={{ background: 'rgba(13,27,46,0.55)', zIndex: 2000, overflowY: 'auto' }} role="dialog" aria-modal="true">
      <div className="bg-white rounded-4 shadow-lg w-100" style={{ maxWidth: 1080 }}>
        <div className="d-flex align-items-center justify-content-between px-3 px-md-4 py-3 border-bottom">
          <div className="d-flex align-items-center gap-3">
            <div className="rounded-circle overflow-hidden bg-light d-flex align-items-center justify-content-center flex-shrink-0" style={{ width: 52, height: 52 }}>
              {photo ? <img src={photo} alt="Guide" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <User size={24} className="text-muted" />}
            </div>
            <div>
              <div className="fw-bold fs-6" style={{ color: NAVY }}>{g ? g.full_name : 'Loading…'}</div>
              {g && <div className="small text-muted d-flex flex-wrap gap-2 align-items-center">{g.guide_code} <StatusBadge status={g.status} label={g.status_label} /></div>}
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-light rounded-circle" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="p-3 p-md-4">
          {error && <div className="alert alert-danger small">{error}</div>}
          {msg && <div className={`alert small py-2 ${msg.ok ? 'alert-success' : 'alert-danger'}`}>{msg.text}</div>}
          {!g && !error && <div className="text-center py-5 text-muted"><Loader2 className="spin" /> Loading…</div>}
          {g && (
            <div className="row g-3">
              <div className="col-lg-7">
                {g.status_reason && <div className="alert alert-warning small py-2"><strong>Current reason:</strong> {g.status_reason}</div>}
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-bold mb-2" style={{ color: NAVY }}>Personal</div>
                  <Row k="Full name" v={g.full_name} />
                  <Row k="Shown to customers" v={g.display_name} />
                  <Row k="Date of birth" v={g.date_of_birth ? `${fmtDT(g.date_of_birth)} (age ${age(g.date_of_birth)})` : ''} />
                  <Row k="Gender" v={g.gender} />
                  <Row k="Mobile / WhatsApp" v={`${g.phone}${g.whatsapp && g.whatsapp !== g.phone ? ' / ' + g.whatsapp : ''}`} />
                  <Row k="Email" v={g.email} />
                  <Row k="Address" v={`${g.address || ''}, ${g.city || ''} ${g.pincode || ''}`} />
                  <Row k="ID proof" v={`${g.id_type || ''} ${g.id_masked || ''}`} />
                  <Row k="Licence no." v={g.licence_number} />
                  <Row k="Consent given" v={fmtDT(g.consent_at)} />
                </div>
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-bold mb-2" style={{ color: NAVY }}>Experience</div>
                  <div className="small p-2 rounded-3 mb-2" style={{ background: '#F8FAFC' }}>{g.bio}</div>
                  <Row k="Experience" v={`${g.experience_years} years`} />
                  <Row k="Languages" v={g.languages.join(', ')} />
                  <Row k="Expertise" v={g.expertise.join(', ')} />
                  <Row k="Areas" v={g.service_areas.join(', ')} />
                  <Row k="Categories" v={g.categories.join(', ')} />
                  <Row k="Preferred places" v={g.preferred_locations} />
                  <Row k="Certifications" v={g.certifications} />
                </div>
                <div className="border rounded-3 p-3">
                  <div className="fw-bold mb-2" style={{ color: NAVY }}>Rates and hours <span className="badge bg-light text-dark border ms-1">{g.pricing_status === 'APPROVED' ? 'Approved prices' : 'Proposed prices'}</span></div>
                  <Row k="Per hour" v={inr(g.price_hourly)} />
                  <Row k="Half day (4 h)" v={inr(g.price_half_day)} />
                  <Row k="Full day (8 h)" v={inr(g.price_full_day)} />
                  <Row k="Extra hour" v={inr(g.price_extra_hour)} />
                  <Row k="Max group" v={`${g.max_group_size} people`} />
                  <Row k="Working" v={`${g.working_days.join(', ')} · ${g.work_start} - ${g.work_end}`} />
                </div>
              </div>

              <div className="col-lg-5">
                <div className="border rounded-3 p-3 mb-3">
                  <div className="fw-bold mb-1 d-flex align-items-center gap-2" style={{ color: NAVY }}><ShieldCheck size={15} /> Documents</div>
                  <div className="small text-muted mb-2">Private files - open them only to verify.</div>
                  {currentDocs.map((d) => (
                    <div key={d.id} className="py-2 border-bottom">
                      <div className="d-flex align-items-center gap-2">
                        <FileText size={15} className="text-muted flex-shrink-0" />
                        <div className="flex-grow-1 small"><div className="fw-semibold">{d.label}</div><div className="text-muted">{fmtDT(d.uploaded_at)}</div></div>
                        <span className={`badge rounded-pill ${DOC_BADGE[d.status] || ''}`}>{d.status === 'PENDING' ? 'Not checked' : d.status === 'VERIFIED' ? 'Verified' : 'Rejected'}</span>
                        <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" onClick={() => viewDoc(d.id)}><Eye size={13} /> View</button>
                      </div>
                      {d.review_note && <div className="small text-danger mt-1">{d.review_note}</div>}
                      <div className="d-flex gap-2 mt-2">
                        <input className="form-control form-control-sm" placeholder="Note (needed to reject)" value={docNote[d.id] || ''} onChange={(e) => setDocNote({ ...docNote, [d.id]: e.target.value })} maxLength={500} />
                        <button type="button" className="btn btn-sm btn-success" disabled={!!busy || d.status === 'VERIFIED'} onClick={() => reviewDoc(d, 'VERIFIED')}>{busy === d.id + 'VERIFIED' ? <Loader2 size={13} className="spin" /> : <CheckCircle2 size={13} />} Verify</button>
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={!!busy || d.status === 'REJECTED'} onClick={() => reviewDoc(d, 'REJECTED')}>Reject</button>
                      </div>
                    </div>
                  ))}
                  {oldDocs.length > 0 && <details className="mt-2 small"><summary className="text-muted">{oldDocs.length} replaced older file(s)</summary>
                    {oldDocs.map((d) => <div key={d.id} className="d-flex justify-content-between py-1"><span>{d.label} · {fmtDT(d.uploaded_at)}</span><button type="button" className="btn btn-link btn-sm p-0" onClick={() => viewDoc(d.id)}>View</button></div>)}
                  </details>}
                </div>

                <div className="border rounded-3 p-3 mb-3" style={{ background: '#FCFCFD' }}>
                  <div className="fw-bold mb-2" style={{ color: NAVY }}>Decision</div>
                  {choices.length === 0 && <div className="small text-muted">No decision is needed from you at this stage ({g.status_label}).</div>}
                  <div className="d-flex flex-wrap gap-2">
                    {choices.map((c) => {
                      const Icon = c.icon; const on = pending && pending.kind === c.kind && pending.decision === c.decision;
                      return (
                        <button key={c.kind + c.decision} type="button" className="btn btn-sm rounded-pill fw-bold d-flex align-items-center gap-1"
                          style={{ border: `1px solid ${c.color}`, background: on ? c.color : '#fff', color: on ? '#fff' : c.color }}
                          onClick={() => { setPending(c); setMsg(null); }}>
                          <Icon size={13} /> {c.label}
                        </button>
                      );
                    })}
                  </div>
                  {pending && (
                    <div className="mt-3">
                      <div className="small text-muted mb-1">{pending.hint}</div>
                      <textarea className="form-control form-control-sm mb-2" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)}
                        placeholder={pending.needsReason ? 'Reason (the guide will see this)' : 'Note (optional)'} />
                      <div className="d-flex gap-2 justify-content-end">
                        <button type="button" className="btn btn-sm btn-light rounded-pill" onClick={() => { setPending(null); setReason(''); }} disabled={busy === 'decision'}>Cancel</button>
                        <button type="button" className="btn btn-sm rounded-pill fw-bold text-white" style={{ background: pending.color }} onClick={runDecision} disabled={busy === 'decision'}>
                          {busy === 'decision' ? <Loader2 size={13} className="spin me-1" /> : null}Confirm: {pending.label}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="border rounded-3 p-3">
                  <div className="fw-bold mb-2 d-flex align-items-center gap-2" style={{ color: NAVY }}><History size={15} /> History</div>
                  <ul className="list-unstyled mb-0 small">
                    {[...(data.history || [])].reverse().map((h, i) => (
                      <li key={i} className="py-2 border-bottom">
                        <div className="d-flex justify-content-between gap-2"><strong>{DECISIONS[h.decision] || h.decision}</strong><span className="text-muted text-nowrap">{fmtDT(h.created_at)}</span></div>
                        <div className="text-muted">{h.actor ? `by ${h.actor}` : ''}{h.reason ? ` - ${h.reason}` : ''}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── List ─────────────────────────────────────────────────────────────────────
export default function GuideApplicationsManager({ currentUser }) {
  const [status, setStatus] = useState('ACTION');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const r = await api.guideAdminList(status, query);
    setLoading(false);
    if (!r?.success) { setError(r?.error || 'Could not load guide applications.'); return; }
    setData(r);
  }, [status, query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => setQuery(search.trim()), 350); return () => clearTimeout(t); }, [search]);

  const counts = data?.counts || {};
  const isSuper = !!data?.is_super_admin;
  const actionCount = (counts.PENDING_ADMIN_REVIEW || 0) + (isSuper ? (counts.PENDING_SUPER_ADMIN || 0) : 0);
  const filters = useMemo(() => [
    { id: 'ACTION', label: isSuper ? 'Needs my action' : 'Waiting for admin review', n: actionCount },
    { id: 'PENDING_SUPER_ADMIN', label: 'Waiting for Super Admin', n: counts.PENDING_SUPER_ADMIN || 0 },
    { id: 'CORRECTIONS_REQUESTED', label: 'Corrections requested', n: counts.CORRECTIONS_REQUESTED || 0 },
    { id: 'APPROVED', label: 'Approved', n: counts.APPROVED || 0 },
    { id: 'SUSPENDED', label: 'Suspended', n: counts.SUSPENDED || 0 },
    { id: 'ADMIN_REJECTED', label: 'Rejected by admin', n: counts.ADMIN_REJECTED || 0 },
    { id: 'REJECTED', label: 'Rejected', n: counts.REJECTED || 0 },
    { id: 'ALL', label: 'All', n: data?.total || 0 },
  ], [counts, isSuper, actionCount, data?.total]);

  return (
    <div className="p-3 p-md-4">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-1" style={{ color: NAVY }}>Tour Guide Applications</h4>
          <div className="small text-muted">
            {isSuper ? 'Admins verify each application; you give the final approval.' : 'Verify the details and documents, then recommend approval to the Super Admin.'}
          </div>
        </div>
        <div className="d-flex gap-2">
          <div className="input-group input-group-sm" style={{ width: 260 }}>
            <span className="input-group-text bg-white"><Search size={14} /></span>
            <input className="form-control" placeholder="Name, phone, email, Guide ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill bg-white" onClick={load} disabled={loading}><RefreshCw size={13} className={loading ? 'spin' : ''} /></button>
        </div>
      </div>

      <div className="d-flex flex-wrap gap-2 mb-3">
        {filters.map((f) => {
          const on = status === f.id;
          return (
            <button key={f.id} type="button" onClick={() => setStatus(f.id)} className="btn btn-sm rounded-pill"
              style={{ border: `1px solid ${on ? ORANGE : '#d0d7e2'}`, background: on ? ORANGE : '#fff', color: on ? '#fff' : '#334155', fontWeight: on ? 700 : 500 }}>
              {f.label} <span className="badge rounded-pill ms-1" style={{ background: on ? 'rgba(255,255,255,0.25)' : '#EEF2F7', color: on ? '#fff' : '#334155' }}>{f.n}</span>
            </button>
          );
        })}
      </div>

      {error && <div className="alert alert-danger small">{error}</div>}
      <div className="bg-white rounded-4 border shadow-sm">
        <div className="table-responsive">
          <table className="table table-hover align-middle mb-0 small">
            <thead className="table-light">
              <tr><th>Guide</th><th>Languages / areas</th><th>Experience</th><th>Rates</th><th>Documents</th><th>Status</th><th>Submitted</th><th /></tr>
            </thead>
            <tbody>
              {loading && !data && <tr><td colSpan={8} className="text-center py-4 text-muted"><Loader2 size={16} className="spin" /> Loading…</td></tr>}
              {data && data.guides.length === 0 && <tr><td colSpan={8} className="text-center py-5 text-muted">No guide applications here.</td></tr>}
              {data && data.guides.map((g) => (
                <tr key={g.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(g.id)}>
                  <td><div className="fw-semibold" style={{ color: NAVY }}>{g.full_name}</div><div className="text-muted">{g.guide_code} · {g.city}</div></td>
                  <td><div>{g.languages.join(', ')}</div><div className="text-muted">{g.service_areas.join(', ')}</div></td>
                  <td>{g.experience_years} yrs</td>
                  <td className="text-nowrap">{inr(g.price_hourly)}/h<br /><span className="text-muted">{inr(g.price_full_day)}/day</span></td>
                  <td className="text-nowrap">
                    {g.docs_verified > 0 && <span className="badge bg-success-subtle text-success-emphasis me-1">{g.docs_verified} ✓</span>}
                    {g.docs_pending > 0 && <span className="badge bg-warning-subtle text-warning-emphasis me-1"><Clock size={10} /> {g.docs_pending}</span>}
                    {g.docs_rejected > 0 && <span className="badge bg-danger-subtle text-danger-emphasis">{g.docs_rejected} ✗</span>}
                  </td>
                  <td><StatusBadge status={g.status} label={g.status_label} /></td>
                  <td className="text-nowrap text-muted">{fmtDT(g.submitted_at || g.created_at)}</td>
                  <td><button type="button" className="btn btn-sm rounded-pill fw-bold text-white" style={{ background: ORANGE }} onClick={(e) => { e.stopPropagation(); setOpenId(g.id); }}>Review</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {openId && <GuideReviewModal guideId={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}
