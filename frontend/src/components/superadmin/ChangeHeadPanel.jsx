import React, { useState, useEffect, useCallback } from 'react';
import { AlertCircle, X, RefreshCw } from 'lucide-react';
import * as api from '../../services/api';

// Part 2 (Super Admin): change a department's head without deactivating the old one first, and the
// history of every change. The server enforces "Super Admin only"; bookings keep their head and new
// bookings go to the new head.

const EMPTY_NEW = { name: '', username: '', email: '', phone: '' };
const when = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '—');

export function ChangeHeadForm({ department, onCancel, onDone }) {
  const [mode, setMode] = useState('existing');
  const [members, setMembers] = useState([]);
  const [userId, setUserId] = useState('');
  const [nw, setNw] = useState(EMPTY_NEW);
  const [oldAction, setOldAction] = useState('remove');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.salesApi('sales_team', { department_id: department.id })
      .then((d) => { if (live) setMembers((d.members || []).filter((m) => m.role === 'sales_executive' && String(m.status).toLowerCase() === 'active')); })
      .catch(() => {});
    return () => { live = false; };
  }, [department.id]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const body = { department_id: department.id, old_head_action: oldAction, note };
    if (mode === 'existing') {
      if (!userId) { setError('Choose the new head.'); return; }
      body.new_head_user_id = userId;
    } else {
      body.new_head = nw;
    }
    setBusy(true);
    try {
      onDone(await api.salesApi('sales_admin_change_head', body));
    } catch (err) {
      setError(err.message || 'Could not change the head.');
    } finally {
      setBusy(false);
    }
  };
  const setN = (k) => (e) => setNw((f) => ({ ...f, [k]: e.target.value }));
  const oldName = department.head ? `${department.head.name} (${department.head.username})` : null;

  return (
    <form onSubmit={submit} className="border rounded-3 p-3 mt-3 bg-light" data-testid="sales-change-head-form">
      <div className="d-flex align-items-center justify-content-between mb-2">
        <div className="fw-semibold">Change head of {department.name}</div>
        <button type="button" className="btn btn-sm btn-link text-secondary" onClick={onCancel} aria-label="Cancel"><X size={16} /></button>
      </div>
      {error && <div className="alert alert-danger py-2 small d-flex gap-2" role="alert"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> {error}</div>}
      <div className="small mb-2">Now: <strong>{oldName || 'no head'}</strong>. Existing bookings keep their head; new bookings go to the new head.</div>

      <div className="d-flex gap-3 small mb-2">
        <label className="d-flex align-items-center gap-1"><input type="radio" name="ch-mode" checked={mode === 'existing'} onChange={() => setMode('existing')} data-testid="ch-mode-existing" /> An executive of this department</label>
        <label className="d-flex align-items-center gap-1"><input type="radio" name="ch-mode" checked={mode === 'new'} onChange={() => setMode('new')} data-testid="ch-mode-new" /> A new person</label>
      </div>
      {mode === 'existing' ? (
        <select className="form-select form-select-sm mb-2" value={userId} onChange={(e) => setUserId(e.target.value)} data-testid="ch-user" aria-label="New head">
          <option value="">Choose…</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.username})</option>)}
        </select>
      ) : (
        <div className="row g-2 mb-2">
          <div className="col-12 col-md-6"><input className="form-control form-control-sm" placeholder="Full name" value={nw.name} onChange={setN('name')} required maxLength={100} data-testid="ch-new-name" /></div>
          <div className="col-12 col-md-6"><input className="form-control form-control-sm" placeholder="Username" value={nw.username} onChange={setN('username')} required autoComplete="off" data-testid="ch-new-username" /></div>
          <div className="col-12 col-md-6"><input type="email" className="form-control form-control-sm" placeholder="Email" value={nw.email} onChange={setN('email')} required autoComplete="off" data-testid="ch-new-email" /></div>
          <div className="col-12 col-md-6"><input className="form-control form-control-sm" placeholder="Mobile (10 digits)" value={nw.phone} onChange={setN('phone')} required inputMode="numeric" autoComplete="off" data-testid="ch-new-phone" /></div>
        </div>
      )}
      {oldName && (
        <div className="small mb-2">
          <div className="fw-semibold">What happens to {department.head.name}?</div>
          <label className="d-flex align-items-center gap-1"><input type="radio" name="ch-old" checked={oldAction === 'remove'} onChange={() => setOldAction('remove')} data-testid="ch-old-remove" /> Leaves the department (account stays active, no Online Sales access)</label>
          <label className="d-flex align-items-center gap-1"><input type="radio" name="ch-old" checked={oldAction === 'executive'} onChange={() => setOldAction('executive')} data-testid="ch-old-executive" /> Stays as an executive under the new head</label>
        </div>
      )}
      <input className="form-control form-control-sm mb-2" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} />
      <div className="d-flex gap-2">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy} data-testid="ch-submit">{busy ? 'Saving…' : 'Change head'}</button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function HeadHistory({ departmentId, reloadKey }) {
  const [state, setState] = useState({ loading: true, error: '', rows: [] });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const d = await api.salesApi('sales_admin_head_history', departmentId ? { department_id: departmentId } : {});
      setState({ loading: false, error: '', rows: d.history || [] });
    } catch (err) {
      setState({ loading: false, error: err.message || 'Could not load the history.', rows: [] });
    }
  }, [departmentId]);
  useEffect(() => { load(); }, [load, reloadKey]);
  return (
    <div className="bg-white border rounded-3 p-3 mt-3" data-testid="sales-head-history">
      <div className="d-flex align-items-center justify-content-between mb-2">
        <div className="fw-semibold small">Online Head changes</div>
        <button type="button" className="btn btn-sm btn-light border py-0" onClick={load} aria-label="Refresh"><RefreshCw size={13} /></button>
      </div>
      {state.error && <div className="alert alert-danger py-1 small">{state.error}</div>}
      {!state.loading && state.rows.length === 0 && <div className="small text-muted">No changes yet.</div>}
      {state.rows.length > 0 && (
        <div className="table-responsive"><table className="table table-sm small mb-0">
          <thead className="table-light"><tr><th>When</th><th>Old head</th><th>New head</th><th className="d-none d-md-table-cell">Old head now</th><th>By</th></tr></thead>
          <tbody>{state.rows.map((h) => (
            <tr key={h.id} data-testid="head-history-row">
              <td>{when(h.changed_at)}</td><td>{h.old_head?.name || '—'}</td><td className="fw-semibold">{h.new_head?.name}</td>
              <td className="d-none d-md-table-cell">{h.old_head_action === 'executive' ? 'executive' : h.old_head_action === 'remove' ? 'left the department' : '—'}</td>
              <td>{h.changed_by?.name}{h.note ? <div className="text-muted">{h.note}</div> : null}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}
