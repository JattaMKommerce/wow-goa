import React, { useState } from 'react';
import { UserPlus, RefreshCw, KeyRound, Plus, CheckCircle2, Undo2, MapPin, Camera, Image as ImageIcon, LogIn, LogOut as LogOutIcon, ShieldCheck, MessageSquare, AlertTriangle, StickyNote } from 'lucide-react';
import { salesApi } from '../../services/api';
import {
  Card, ErrorBox, Empty, Modal, PasswordDialog, useSales, useAction, fmtDateTime, fmtDate, istDate, istInput, CameraCapture, getPosition, BRAND
} from './salesShared';

const roleLabel = (r) => (r === 'sales_head' ? 'Sales Head' : 'Sales Executive');
const STATUS_CLS = { active: 'text-bg-success', pending: 'text-bg-warning', inactive: 'text-bg-secondary', rejected: 'text-bg-danger' };

// ---------------------------------------------------------------------------
// My Team (Sales Head)
// ---------------------------------------------------------------------------

export function TeamView() {
  const team = useSales('sales_team', {}, []);
  const act = useAction();
  const [adding, setAdding] = useState(false);
  const [pw, setPw] = useState(null);
  const members = team.data?.members || [];
  const run = async (action, body) => { const r = await act.run(action, body); if (r) team.reload(true); return r; };
  return (
    <Card title="My Team" testid="sales-team" actions={<>
      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => team.reload()}><RefreshCw size={14} /> Refresh</button>
      <button type="button" className="btn btn-sm text-white" style={{ background: BRAND }} onClick={() => setAdding(true)} data-testid="team-add-btn"><UserPlus size={14} /> Add executive</button>
    </>}>
      <ErrorBox error={team.error || act.error} onRetry={team.error ? () => team.reload() : null} />
      {team.loading && !team.data && <div className="text-muted small">Loading…</div>}
      {team.data && members.filter((m) => m.role === 'sales_executive').length === 0 && <Empty>No executives yet. Use "Add executive".</Empty>}
      {members.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0 small">
            <thead><tr><th>Name</th><th>Role</th><th className="d-none d-md-table-cell">Mobile</th><th>Status</th><th>Gets new leads</th><th className="text-end">Actions</th></tr></thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} data-testid="team-row">
                  <td><div className="fw-semibold">{m.name || m.username}</div><div className="text-muted">{m.username}</div></td>
                  <td>{roleLabel(m.role)}</td>
                  <td className="d-none d-md-table-cell">{m.phone || '—'}</td>
                  <td><span className={`badge ${STATUS_CLS[m.status] || 'text-bg-light'}`}>{m.status === 'pending' ? 'waiting for Admin' : m.status}</span></td>
                  <td>{m.role === 'sales_executive' && m.status === 'active' ? (
                    <div className="form-check form-switch mb-0"><input className="form-check-input" type="checkbox" checked={!!m.is_available} disabled={act.busy} onChange={(e) => run('sales_exec_update', { user_id: m.id, is_available: e.target.checked })} aria-label="Available" data-testid="team-available" /></div>
                  ) : <span className="text-muted">—</span>}</td>
                  <td className="text-end">
                    {m.role === 'sales_executive' && m.status === 'active' && (
                      <div className="d-inline-flex gap-1">
                        <button type="button" className="btn btn-sm btn-outline-secondary py-0" disabled={act.busy} onClick={async () => { const r = await run('sales_exec_password', { user_id: m.id }); if (r) setPw(r); }} data-testid="team-password"><KeyRound size={13} /> Password</button>
                        <button type="button" className="btn btn-sm btn-outline-danger py-0" disabled={act.busy} onClick={() => { if (window.confirm(`Deactivate ${m.name}? Their open leads go to other executives.`)) run('sales_exec_update', { user_id: m.id, status: 'inactive' }); }} data-testid="team-deactivate">Deactivate</button>
                      </div>
                    )}
                    {m.role === 'sales_executive' && m.status === 'inactive' && m.approved_at && (
                      <button type="button" className="btn btn-sm btn-outline-success py-0" disabled={act.busy} onClick={() => run('sales_exec_update', { user_id: m.id, status: 'active' })} data-testid="team-reactivate">Reactivate</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="small text-muted mt-2">"Gets new leads" off = on leave / busy: automatic sharing skips them. Deactivated people cannot sign in.</div>
      {adding && <AddExecModal onClose={() => setAdding(false)} onDone={(r) => { setAdding(false); team.reload(true); if (r.temporary_password) setPw({ username: r.user.username, temporary_password: r.temporary_password }); }} />}
      {pw && <PasswordDialog title="Sign-in password" username={pw.username} password={pw.temporary_password} emailed={pw.set_link_emailed} onClose={() => setPw(null)} />}
    </Card>
  );
}

function AddExecModal({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', username: '', email: '', phone: '' });
  const act = useAction();
  const [msg, setMsg] = useState(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => { const r = await act.run('sales_exec_create', f); if (r) { if (r.temporary_password) onDone(r); else setMsg(r); } };
  return (
    <Modal title="Add executive" onClose={onClose} testid="add-exec-modal"
      footer={msg ? <button type="button" className="btn btn-primary" onClick={() => onDone(msg)}>OK</button> : <><button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={act.busy} onClick={save} data-testid="add-exec-save">Add</button></>}>
      <ErrorBox error={act.error} />
      {msg ? <div className="alert alert-info small mb-0" data-testid="add-exec-pending">{msg.message}</div> : (
        <div className="row g-2">
          <div className="col-12"><label className="form-label small mb-0">Full name</label><input className="form-control form-control-sm" value={f.name} onChange={set('name')} data-testid="exec-name" /></div>
          <div className="col-12 col-sm-6"><label className="form-label small mb-0">Username</label><input className="form-control form-control-sm" value={f.username} onChange={set('username')} autoComplete="off" data-testid="exec-username" /></div>
          <div className="col-12 col-sm-6"><label className="form-label small mb-0">Mobile</label><input className="form-control form-control-sm" inputMode="tel" value={f.phone} onChange={set('phone')} data-testid="exec-phone" /></div>
          <div className="col-12"><label className="form-label small mb-0">Email</label><input type="email" className="form-control form-control-sm" value={f.email} onChange={set('email')} data-testid="exec-email" /></div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

const PRIO = { high: 'text-bg-danger', normal: 'text-bg-light border', low: 'text-bg-light border text-muted' };

export function TasksView({ isHead, me }) {
  const [view, setView] = useState(isHead ? 'team' : 'mine');
  const [status, setStatus] = useState('open');
  const tasks = useSales('sales_tasks_list', { view, status: view === 'review' ? '' : status }, [view, status], 60000);
  const act = useAction();
  const [creating, setCreating] = useState(false);
  const [finishing, setFinishing] = useState(null);
  const [reviewing, setReviewing] = useState(null);
  const [photo, setPhoto] = useState(null);
  const list = tasks.data?.tasks || [];
  const run = async (a, b) => { const r = await act.run(a, b); if (r) tasks.reload(true); return r; };
  const showPhoto = async (id) => { try { const r = await salesApi('sales_photo', { kind: 'task', id }); setPhoto(r.photo); } catch (e) { act.setError(e.message); } };
  const myId = me?.user?.id;
  return (
    <Card title={isHead ? 'Tasks' : 'My tasks'} testid="sales-tasks" actions={<button type="button" className="btn btn-sm text-white" style={{ background: BRAND }} onClick={() => setCreating(true)} data-testid="task-new-btn"><Plus size={14} /> New task</button>}>
      <div className="d-flex flex-wrap gap-2 mb-3">
        {isHead && <div className="btn-group btn-group-sm">{[['team', 'Team'], ['mine', 'Mine'], ['review', 'To review']].map(([v, l]) => <button key={v} type="button" className={`btn ${view === v ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setView(v)} data-testid={`tasks-view-${v}`}>{l}</button>)}</div>}
        {view !== 'review' && <div className="btn-group btn-group-sm">{[['open', 'Open'], ['done', 'Done'], ['', 'All']].map(([v, l]) => <button key={l} type="button" className={`btn ${status === v ? 'btn-secondary' : 'btn-outline-secondary'}`} onClick={() => setStatus(v)}>{l}</button>)}</div>}
      </div>
      <ErrorBox error={tasks.error || act.error} />
      {tasks.data && list.length === 0 && <Empty>No tasks here.</Empty>}
      <div className="d-flex flex-column gap-2">
        {list.map((t) => (
          <div key={t.id} className={`border rounded-3 p-2 small ${t.overdue ? 'border-danger' : ''}`} data-testid="task-row">
            <div className="d-flex flex-wrap align-items-center gap-2">
              <strong className="flex-grow-1">{t.title}</strong>
              <span className={`badge ${PRIO[t.priority]}`}>{{ low: 'Low', normal: 'Medium', high: 'High' }[t.priority] || t.priority}</span>
              <span className="badge text-bg-light border">{{ open: 'To do', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' }[t.status] || t.status}</span>
              {t.overdue && <span className="badge text-bg-danger">Overdue</span>}
              {t.review_status === 'approved' && <span className="badge text-bg-success">approved</span>}
              {t.review_status === 'returned' && <span className="badge text-bg-warning">returned</span>}
            </div>
            {t.description && <div className="text-muted mt-1" style={{ whiteSpace: 'pre-wrap' }}>{t.description}</div>}
            <div className="text-muted mt-1">For {t.assigned_name}{t.created_by !== t.assigned_to ? ` · from ${t.created_name}` : ''}{t.due_at ? <span className={t.overdue ? 'text-danger fw-semibold' : ''}> · due {fmtDateTime(t.due_at)}</span> : ''}</div>
            {t.booking_id && <div className="mt-1 text-muted">Booking {t.booking_id}</div>}
            {t.progress_note && <div className="mt-1"><span className="text-muted">Note:</span> {t.progress_note}</div>}
            {t.completion_note && <div className="mt-1"><span className="text-muted">Done note:</span> {t.completion_note} {t.has_evidence && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => showPhoto(t.id)}><ImageIcon size={13} /> photo</button>}</div>}
            {t.review_note && <div className="mt-1"><span className="text-muted">Review:</span> {t.review_note}</div>}
            <div className="d-flex flex-wrap gap-1 mt-2">
              {t.assigned_to === myId && t.status === 'open' && <button type="button" className="btn btn-sm btn-outline-primary py-0" disabled={act.busy} onClick={() => run('sales_task_update', { id: t.id, status: 'in_progress' })} data-testid="task-start">Start</button>}
              {t.assigned_to === myId && ['open', 'in_progress'].includes(t.status) && <button type="button" className="btn btn-sm btn-success py-0" onClick={() => setFinishing(t)} data-testid="task-finish">Mark done</button>}
              {(t.assigned_to === myId || isHead || t.created_by === myId) && t.status !== 'cancelled' && <button type="button" className="btn btn-sm btn-outline-secondary py-0" disabled={act.busy} onClick={() => { const n = window.prompt('Add a note to this task:', t.progress_note || ''); if (n && n.trim()) run('sales_task_update', { id: t.id, progress_note: n.trim() }); }} data-testid="task-add-note"><StickyNote size={12} /> Note</button>}
              {(isHead || t.created_by === myId) && ['open', 'in_progress'].includes(t.status) && <button type="button" className="btn btn-sm btn-link text-danger py-0" disabled={act.busy} onClick={() => { if (window.confirm('Cancel this task?')) run('sales_task_update', { id: t.id, status: 'cancelled' }); }}>Cancel</button>}
              {isHead && t.status === 'done' && !t.review_status && t.assigned_to !== myId && <button type="button" className="btn btn-sm btn-outline-success py-0" onClick={() => setReviewing(t)} data-testid="task-review">Review</button>}
            </div>
          </div>
        ))}
      </div>
      {creating && <NewTaskModal members={tasks.data?.members || []} isHead={isHead} onClose={() => setCreating(false)} onDone={() => { setCreating(false); tasks.reload(true); }} />}
      {finishing && <FinishTaskModal task={finishing} onClose={() => setFinishing(null)} onDone={() => { setFinishing(null); tasks.reload(true); }} />}
      {reviewing && <ReviewModal title={`Review: ${reviewing.title}`} onClose={() => setReviewing(null)} onDecide={async (decision, note) => { const r = await run('sales_task_review', { id: reviewing.id, decision, note }); if (r) setReviewing(null); return r; }} busy={act.busy} error={act.error} />}
      {photo && <Modal title="Photo" onClose={() => setPhoto(null)}><img src={photo} alt="Evidence" className="w-100 rounded" /></Modal>}
    </Card>
  );
}

export function NewTaskModal({ members, isHead, onClose, onDone, bookingId = '' }) {
  const [f, setF] = useState({ title: '', description: '', assigned_to: '', due_at: istInput(24 * 60), priority: 'normal', booking_id: bookingId });
  const act = useAction();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => { const r = await act.run('sales_task_create', f); if (r) onDone(); };
  return (
    <Modal title="New task" onClose={onClose} testid="task-modal" footer={<><button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={act.busy} onClick={save} data-testid="task-save">Save</button></>}>
      <ErrorBox error={act.error} />
      <div className="row g-2">
        <div className="col-12"><label className="form-label small mb-0">What needs to be done</label><input className="form-control form-control-sm" value={f.title} onChange={set('title')} data-testid="task-title" /></div>
        <div className="col-12"><label className="form-label small mb-0">Details</label><textarea className="form-control form-control-sm" rows={2} value={f.description} onChange={set('description')} /></div>
        {isHead && <div className="col-12 col-sm-6"><label className="form-label small mb-0">For</label><select className="form-select form-select-sm" value={f.assigned_to} onChange={set('assigned_to')} data-testid="task-assignee"><option value="">Me</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>}
        <div className="col-6 col-sm-3"><label className="form-label small mb-0">Priority</label><select className="form-select form-select-sm" value={f.priority} onChange={set('priority')}><option value="low">Low</option><option value="normal">Medium</option><option value="high">High</option></select></div>
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Due</label><input type="datetime-local" className="form-control form-control-sm" value={f.due_at} onChange={set('due_at')} /></div>
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Online booking (optional)</label><input className="form-control form-control-sm" placeholder="Booking id" value={f.booking_id} onChange={set('booking_id')} disabled={!!bookingId} data-testid="task-booking" /></div>
      </div>
    </Modal>
  );
}

function FinishTaskModal({ task, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState('');
  const act = useAction();
  const save = async () => { const r = await act.run('sales_task_update', { id: task.id, status: 'done', completion_note: note, evidence_photo: photo }); if (r) onDone(); };
  return (
    <Modal title={`Done: ${task.title}`} onClose={onClose} testid="task-finish-modal" footer={<><button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-success" disabled={act.busy} onClick={save} data-testid="task-finish-save">Mark done</button></>}>
      <ErrorBox error={act.error} />
      <label className="form-label small mb-0">What did you do?</label>
      <textarea className="form-control form-control-sm mb-2" rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="task-note" />
      <div className="small text-muted mb-1">Photo evidence (optional)</div>
      <CameraCapture value={photo} onChange={setPhoto} facing="environment" label="Take photo" />
    </Modal>
  );
}

function ReviewModal({ title, onClose, onDecide, busy, error, report = false, canDecide = true }) {
  const [note, setNote] = useState('');
  return (
    <Modal title={title} onClose={onClose} testid="review-modal" footer={<>
      {report && <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => onDecide('comment', note)} data-testid="review-comment"><MessageSquare size={14} /> Comment</button>}
      {canDecide && <button type="button" className="btn btn-outline-warning" disabled={busy} onClick={() => onDecide(report ? 'clarify' : 'return', note)} data-testid="review-return"><Undo2 size={14} /> {report ? 'Ask clarification' : 'Return'}</button>}
      {canDecide && <button type="button" className="btn btn-success" disabled={busy} onClick={() => onDecide('approve', note)} data-testid="review-approve"><CheckCircle2 size={14} /> Approve</button>}
    </>}>
      <ErrorBox error={error} />
      <label className="form-label small mb-0">{report ? 'Comment (needed for Comment and Ask clarification)' : 'Note (needed when returning)'}</label>
      <textarea className="form-control form-control-sm" rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="review-note" />
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Field visits (selfie + GPS)
// ---------------------------------------------------------------------------

const mapUrl = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

/** Part 6: one map with a pin per visit (OpenStreetMap, no key needed). */
function VisitsMap({ visits }) {
  const pts = visits.filter((v) => v.check_in_lat !== null && v.check_in_lng !== null);
  if (!pts.length) return null;
  const lats = pts.map((v) => v.check_in_lat); const lngs = pts.map((v) => v.check_in_lng);
  const pad = 0.01;
  const bbox = [Math.min(...lngs) - pad, Math.min(...lats) - pad, Math.max(...lngs) + pad, Math.max(...lats) + pad].join(',');
  const one = pts.length === 1 ? `&marker=${pts[0].check_in_lat},${pts[0].check_in_lng}` : '';
  return (
    <div className="mb-3" data-testid="visits-map">
      <iframe title="Visits map" className="w-100 rounded border" style={{ height: 260 }} src={`https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik${one}`} />
      <div className="d-flex flex-wrap gap-2 small mt-1">{pts.map((v, i) => <a key={v.id} href={mapUrl(v.check_in_lat, v.check_in_lng)} target="_blank" rel="noreferrer" className={v.suspicious ? 'text-danger' : ''}><MapPin size={12} /> {i + 1}. {v.user_name || 'Visit'} {fmtDateTime(v.check_in_at)}</a>)}</div>
    </div>
  );
}

export function VisitsView({ isHead, isAdmin = false }) {
  const status = useSales('sales_visit_status', {}, []);
  const [date, setDate] = useState(istDate());
  const [who, setWho] = useState('');
  const [onlySusp, setOnlySusp] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const visits = useSales('sales_visits_list', { date, user_id: who, suspicious_only: onlySusp ? 1 : 0 }, [date, who, onlySusp]);
  const act = useAction();
  const [checkin, setCheckin] = useState(false);
  const [checkout, setCheckout] = useState(null);
  const [photo, setPhoto] = useState(null);
  const s = status.data;
  const reload = () => { status.reload(true); visits.reload(true); };
  const show = async (kind, id) => { try { const r = await salesApi('sales_photo', { kind, id }); setPhoto(r.photo); } catch (e) { act.setError(e.message); } };
  const list = visits.data?.visits || [];
  return (
    <div data-testid="sales-visits">
      <ErrorBox error={status.error || act.error} />
      {s && !s.enabled && <div className="alert alert-light border small">Field visits are switched off for this department. Admin can switch them on in Settings.</div>}
      {s && s.enabled && !isAdmin && (
        <Card title="My field visit" className="mb-3" testid="visit-card">
          {!s.consent_at ? (
            <div data-testid="visit-consent">
              <p className="small mb-2"><ShieldCheck size={15} /> For work only: when you <strong>check in or check out</strong> of a visit, WOW GOA records <strong>a live selfie, your GPS location and the time</strong> (server time) at that moment only. There is <strong>no tracking in between</strong> or at any other time. Your Sales Head and the Super Admin can see them. Selfies are deleted after {s.photo_keep_days} days. Without this consent the visit feature stays off. You can withdraw it at any time. (Policy {s.policy_version})</p>
              <button type="button" className="btn btn-sm btn-primary" disabled={act.busy} onClick={async () => { if (await act.run('sales_visit_consent', { agree: true })) reload(); }} data-testid="visit-consent-agree">I agree</button>
            </div>
          ) : s.open_visit ? (
            <div className="small">
              <div className="mb-2">Visit started {fmtDateTime(s.open_visit.check_in_at)} · {s.open_visit.purpose}{s.open_visit.check_in_address ? ` · ${s.open_visit.check_in_address}` : ''}</div>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setCheckout(s.open_visit)} data-testid="visit-checkout-btn"><LogOutIcon size={14} /> End visit</button>
            </div>
          ) : (
            <div className="d-flex flex-wrap gap-2 align-items-center">
              <button type="button" className="btn btn-sm btn-success" onClick={() => setCheckin(true)} data-testid="visit-checkin-btn"><LogIn size={14} /> Start visit</button>
              <button type="button" className="btn btn-sm btn-link text-muted" onClick={async () => { if (window.confirm('Withdraw your consent? You will not be able to start a visit until you agree again.')) { if (await act.run('sales_visit_consent', { agree: false })) reload(); } }}>Withdraw consent</button>
            </div>
          )}
        </Card>
      )}
      <Card title={isHead || isAdmin ? 'Team visits' : 'My visits'} actions={<>
        {(isHead || isAdmin) && <select className="form-select form-select-sm w-auto" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person" data-testid="visits-person"><option value="">Everyone</option>{(visits.data?.members || []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
        {(isHead || isAdmin) && <label className="small d-flex align-items-center gap-1"><input type="checkbox" checked={onlySusp} onChange={(e) => setOnlySusp(e.target.checked)} /> Suspicious only</label>}
        <button type="button" className={`btn btn-sm ${showMap ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setShowMap(!showMap)} data-testid="visits-map-btn"><MapPin size={13} /> Map</button>
        <input type="date" className="form-control form-control-sm w-auto" value={date} max={istDate()} onChange={(e) => setDate(e.target.value)} aria-label="Day" />
      </>}>
        <ErrorBox error={visits.error} />
        {showMap && <VisitsMap visits={list} />}
        {visits.data && list.length === 0 && <Empty>No visits on {fmtDate(date)}.</Empty>}
        {list.map((v) => (
          <div key={v.id} className={`border rounded-3 p-2 mb-2 small ${v.suspicious ? 'border-danger' : ''}`} data-testid="visit-row">
            <div className="d-flex flex-wrap gap-2 align-items-center">
              <span className="fw-semibold flex-grow-1">{isHead || isAdmin ? v.user_name + ' · ' : ''}{v.purpose || 'Visit'}{v.customer_name ? ` · ${v.customer_name}` : ''}{v.booking_id ? ` · booking ${v.booking_id}` : ''}</span>
              {v.suspicious && <span className="badge text-bg-danger" title={v.suspicious_reason || ''} data-testid="visit-suspicious"><AlertTriangle size={11} /> Suspicious</span>}
              {v.outcome && <span className="badge text-bg-light border">{v.outcome}</span>}
              {v.duration_min !== null && <span className="text-muted">{v.duration_min} min</span>}
            </div>
            {v.suspicious && v.suspicious_reason && <div className="text-danger">{v.suspicious_reason}</div>}
            <div><MapPin size={12} /> In {fmtDateTime(v.check_in_at)} · <a href={mapUrl(v.check_in_lat, v.check_in_lng)} target="_blank" rel="noreferrer">map</a>{v.check_in_accuracy ? ` (±${v.check_in_accuracy} m)` : ''}{v.check_in_address ? ` · ${v.check_in_address}` : ''} {v.has_check_in_photo && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => show('visit_in', v.id)} data-testid="visit-selfie"><Camera size={12} /> selfie</button>}</div>
            {v.check_out_at ? <div><MapPin size={12} /> Out {fmtDateTime(v.check_out_at)} · <a href={mapUrl(v.check_out_lat, v.check_out_lng)} target="_blank" rel="noreferrer">map</a>{v.check_out_address ? ` · ${v.check_out_address}` : ''} {v.has_check_out_photo && <button type="button" className="btn btn-link btn-sm p-0" onClick={() => show('visit_out', v.id)}><Camera size={12} /> selfie</button>}</div> : <div className="text-warning">Visit still open</div>}
            {v.next_step && <div><span className="text-muted">Next step:</span> {v.next_step}</div>}
            {v.notes && <div className="text-muted">{v.notes}</div>}
          </div>
        ))}
      </Card>
      {checkin && <VisitModal mode="in" status={s} onClose={() => setCheckin(false)} onDone={() => { setCheckin(false); reload(); }} />}
      {checkout && <VisitModal mode="out" status={s} visit={checkout} onClose={() => setCheckout(null)} onDone={() => { setCheckout(null); reload(); }} />}
      {photo && <Modal title="Selfie" onClose={() => setPhoto(null)}><img src={photo} alt="Selfie" className="w-100 rounded" /></Modal>}
    </div>
  );
}

function VisitModal({ mode, visit, status, onClose, onDone }) {
  const [photo, setPhoto] = useState('');
  const [meta, setMeta] = useState(null);
  const [f, setF] = useState({ purpose: '', customer_name: '', booking_id: '', vendor_id: '', notes: '', outcome: '', next_step: '' });
  const [pos, setPos] = useState(null);
  const [posErr, setPosErr] = useState('');
  const act = useAction();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  // server time for the watermark (the phone clock is not trusted)
  const [offset] = useState(() => (status?.server_now_ms ? status.server_now_ms - Date.now() : 0));
  const serverNow = () => new Date(Date.now() + offset).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  const locate = async () => { setPosErr(''); try { setPos(await getPosition()); } catch (e) { setPosErr(e.message); } };
  const save = async () => {
    if (!pos) { setPosErr('Get your location first.'); return; }
    const base = { ...pos, photo, photo_source: photo ? meta?.source : '', photo_taken_at: photo ? (meta?.takenAt || 0) + offset : 0 };
    const body = mode === 'in' ? { ...base, purpose: f.purpose, customer_name: f.customer_name, booking_id: f.booking_id, vendor_id: f.vendor_id, notes: f.notes }
      : { ...base, id: visit.id, outcome: f.outcome, next_step: f.next_step, notes: f.notes };
    const r = await act.run(mode === 'in' ? 'sales_visit_checkin' : 'sales_visit_checkout', body);
    if (r) onDone();
  };
  const poor = pos && (pos.accuracy === 0 || pos.accuracy > (status?.poor_accuracy_m || 100));
  return (
    <Modal title={mode === 'in' ? 'Start visit (check-in)' : 'End visit (check-out)'} onClose={onClose} testid="visit-modal" footer={<><button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={act.busy} onClick={save} data-testid="visit-save">{mode === 'in' ? 'Check in' : 'Check out'}</button></>}>
      <ErrorBox error={act.error} />
      {mode === 'in' ? (
        <div className="row g-2 mb-2 small">
          <div className="col-12"><label className="form-label mb-0">Purpose</label><select className="form-select form-select-sm" value={f.purpose} onChange={set('purpose')} data-testid="visit-purpose"><option value="">Choose…</option>{(status?.purposes || []).map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
          <div className="col-sm-6"><label className="form-label mb-0">Customer (optional)</label><input className="form-control form-control-sm" value={f.customer_name} onChange={set('customer_name')} maxLength={150} /></div>
          <div className="col-sm-6"><label className="form-label mb-0">Booking id (optional)</label><input className="form-control form-control-sm" value={f.booking_id} onChange={set('booking_id')} data-testid="visit-booking" /></div>
          <div className="col-sm-6"><label className="form-label mb-0">Vendor id (optional)</label><input className="form-control form-control-sm" value={f.vendor_id} onChange={set('vendor_id')} maxLength={80} /></div>
          <div className="col-12"><label className="form-label mb-0">Notes</label><input className="form-control form-control-sm" value={f.notes} onChange={set('notes')} maxLength={1000} /></div>
        </div>
      ) : (
        <div className="row g-2 mb-2 small">
          <div className="col-12"><label className="form-label mb-0">Outcome</label><select className="form-select form-select-sm" value={f.outcome} onChange={set('outcome')} data-testid="visit-outcome"><option value="">Choose…</option>{(status?.outcomes || []).map((o) => <option key={o} value={o}>{o}</option>)}</select></div>
          <div className="col-12"><label className="form-label mb-0">Next step</label><input className="form-control form-control-sm" value={f.next_step} onChange={set('next_step')} maxLength={300} data-testid="visit-next-step" /></div>
          <div className="col-12"><label className="form-label mb-0">Notes</label><textarea className="form-control form-control-sm" rows={2} value={f.notes} onChange={set('notes')} /></div>
        </div>
      )}
      <div className="small fw-semibold mb-1">1. Location</div>
      {pos ? <div className={`small mb-2 ${poor ? 'text-warning' : 'text-success'}`} data-testid="visit-located"><MapPin size={13} /> Got it (±{pos.accuracy} m){poor ? ' - poor GPS: the visit will be marked for the Head to check' : ''}</div> : <button type="button" className="btn btn-sm btn-outline-primary mb-2" onClick={locate} data-testid="visit-locate"><MapPin size={14} /> Get my location</button>}
      {posErr && <div className="text-danger small mb-2">{posErr}</div>}
      <div className="small fw-semibold mb-1">2. Live selfie {mode === 'out' ? '(optional)' : ''}</div>
      <CameraCapture value={photo} onChange={setPhoto} onMeta={setMeta} facing="user" label="Open camera" liveOnly
        stamp={() => [status?.my_name, serverNow(), pos ? `GPS ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} (±${pos.accuracy} m)` : 'GPS not taken yet']} />
      <div className="text-muted" style={{ fontSize: 11 }}>Only the live camera can be used. Name, server date-time and place are printed on the photo; the street address is added by the server.</div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Daily work reports
// ---------------------------------------------------------------------------

const SUMMARY_LABELS = [['calls', 'Calls'], ['calls_connected', 'Calls connected'], ['whatsapp', 'WhatsApp'], ['emails', 'Emails'], ['meetings', 'Meetings'], ['leads_worked', 'Leads worked on'], ['stage_changes', 'Stage changes'], ['followups_set', 'Follow-ups set'], ['won', 'Won'], ['won_value', 'Won value (₹)'], ['lost', 'Lost'], ['tasks_done', 'Tasks done'], ['tasks_open', 'Tasks open'], ['tasks_overdue', 'Tasks overdue'], ['visits', 'Visits'], ['booking_actions', 'Booking actions']];

function SummaryGrid({ s }) {
  return (
    <div className="row g-2 small" data-testid="report-summary">
      {SUMMARY_LABELS.map(([k, l]) => <div key={k} className="col-6 col-sm-4 col-lg-3"><div className="border rounded-2 p-2 h-100"><div className="text-muted" style={{ fontSize: 11 }}>{l}</div><div className="fw-bold">{k === 'won_value' ? Number(s?.[k] || 0).toLocaleString('en-IN') : (s?.[k] ?? 0)}</div></div></div>)}
    </div>
  );
}

export function ReportsView({ isHead, isAdmin = false }) {
  return (
    <div className="d-flex flex-column gap-3" data-testid="sales-reports">
      {!isAdmin && <MyReport />}
      {(isHead || isAdmin) && <TeamReports isAdmin={isAdmin} />}
    </div>
  );
}

const REPORT_STATUS = { draft: 'Draft (not sent)', submitted: 'Sent', approved: 'Approved', needs_clarification: 'Needs clarification', returned: 'Needs clarification' };

function VisitList({ list }) {
  if (!list || !list.length) return null;
  return (
    <div className="small mt-2" data-testid="report-visits"><div className="fw-semibold">Visits</div>
      <ul className="mb-0 ps-3">{list.map((v, i) => <li key={i}>{fmtDateTime(v.at)} · {v.purpose}{v.outcome ? ` → ${v.outcome}` : ''}{v.minutes !== null ? ` (${v.minutes} min)` : ''}{v.address ? ` · ${v.address}` : ''}{v.suspicious ? ' · suspicious' : ''}</li>)}</ul>
    </div>
  );
}

function MyReport() {
  const [date, setDate] = useState(istDate());
  const r = useSales('sales_report_get', { date }, [date]);
  const act = useAction();
  const [notes, setNotes] = useState(null);
  const rep = r.data?.report;
  const locked = rep?.status === 'approved';
  const send = async (draft) => { const res = await act.run('sales_report_submit', { date, notes: notes ?? rep?.notes ?? '', draft }); if (res) { setNotes(null); r.reload(true); } };
  const summary = rep && !['returned', 'needs_clarification', 'draft'].includes(rep.status) ? rep.summary : r.data?.live_summary;
  return (
    <Card title="My daily report" testid="my-report" actions={<input type="date" className="form-control form-control-sm w-auto" max={istDate()} min={istDate(-7)} value={date} onChange={(e) => { setDate(e.target.value); setNotes(null); }} aria-label="Day" />}>
      <ErrorBox error={r.error || act.error} />
      {r.data && (
        <>
          <div className="small text-muted mb-2">Filled in automatically from your visits, tasks, calls, messages and booking work on {fmtDate(date)}.</div>
          <SummaryGrid s={summary} />
          <VisitList list={summary?.visit_list} />
          {rep && <div className="small mt-2">Status: <strong data-testid="report-status">{REPORT_STATUS[rep.status] || rep.status}</strong>{rep.reviewed_by_name ? ` · by ${rep.reviewed_by_name}` : ''}</div>}
          {rep?.head_comment && <div className="alert alert-light border small py-2 mt-2 mb-0" data-testid="report-head-comment"><MessageSquare size={13} /> {rep.head_comment}</div>}
          <label className="form-label small mt-3 mb-0">Your remarks (problems, plans for tomorrow)</label>
          <textarea className="form-control form-control-sm mb-2" rows={3} disabled={locked} value={notes ?? rep?.notes ?? ''} onChange={(e) => setNotes(e.target.value)} data-testid="report-notes" />
          {!locked && (
            <div className="d-flex gap-2">
              {rep?.status !== 'submitted' && <button type="button" className="btn btn-sm btn-outline-secondary" disabled={act.busy} onClick={() => send(true)} data-testid="report-draft">Save draft</button>}
              <button type="button" className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => send(false)} data-testid="report-submit">{rep && rep.status !== 'draft' ? 'Send again' : 'Send report'}</button>
            </div>
          )}
          {r.data.report_cutoff && <div className="text-muted mt-2" style={{ fontSize: 11 }}>Send it before {r.data.report_cutoff} (India time), or your reviewer is alerted.</div>}
        </>
      )}
    </Card>
  );
}

function TeamReports({ isAdmin }) {
  const [date, setDate] = useState(istDate());
  const r = useSales('sales_reports_list', { date }, [date]);
  const act = useAction();
  const [reviewing, setReviewing] = useState(null);
  const [open, setOpen] = useState(null);
  return (
    <Card title={isAdmin ? 'Daily reports (Heads and teams)' : 'Team daily reports'} testid="team-reports" actions={<input type="date" className="form-control form-control-sm w-auto" max={istDate()} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Day" />}>
      <ErrorBox error={r.error || act.error} />
      {r.data && r.data.reports.length === 0 && <Empty>No reports sent for {fmtDate(date)} yet.</Empty>}
      {r.data && r.data.reports.map((rep) => (
        <div key={rep.id} className="border rounded-3 p-2 mb-2 small" data-testid="team-report-row">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <strong className="flex-grow-1">{rep.user_name}</strong>
            <span className="text-muted">visits {rep.summary.visits ?? 0} · tasks done {rep.summary.tasks_done ?? 0} · calls {rep.summary.calls ?? 0}</span>
            <span className="badge text-bg-light border">{REPORT_STATUS[rep.status] || rep.status}</span>
            <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setOpen(open === rep.id ? null : rep.id)}>{open === rep.id ? 'Hide' : 'Details'}</button>
            <button type="button" className="btn btn-sm btn-outline-success py-0" onClick={() => setReviewing(rep)} data-testid="report-review">{rep.status === 'submitted' ? 'Review' : 'Comment'}</button>
          </div>
          {rep.head_comment && <div className="mt-1"><span className="text-muted">Comment:</span> {rep.head_comment}</div>}
          {open === rep.id && <div className="mt-2"><SummaryGrid s={rep.summary} /><VisitList list={rep.summary.visit_list} />{rep.notes && <div className="mt-2" style={{ whiteSpace: 'pre-wrap' }}><span className="text-muted">Remarks:</span> {rep.notes}</div>}</div>}
        </div>
      ))}
      {r.data && r.data.not_submitted.length > 0 && <div className="small text-muted mt-2" data-testid="reports-missing">Not sent yet: {r.data.not_submitted.map((m) => m.name).join(', ')}</div>}
      {reviewing && <ReviewModal report canDecide={reviewing.status === 'submitted'} title={`Report: ${reviewing.user_name}, ${fmtDate(reviewing.report_date)}`} onClose={() => setReviewing(null)} busy={act.busy} error={act.error}
        onDecide={async (decision, note) => { const res = await act.run('sales_report_review', { id: reviewing.id, decision, note }); if (res) { setReviewing(null); r.reload(true); } return res; }} />}
    </Card>
  );
}
