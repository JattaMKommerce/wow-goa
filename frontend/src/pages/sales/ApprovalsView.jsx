import React, { useState } from 'react';
import { CheckCircle2, XCircle, RefreshCw, UserCheck, UserX } from 'lucide-react';
import { Card, ErrorBox, Empty, Modal, useSales, useAction, fmtDateTime } from './salesShared';

// Part 2B: pending sign-up approvals. The server decides who sees what and who may decide:
// Super Admin = every Head and executive; Head = executives of their own department;
// Admin = executives a Head added. Rejecting needs a reason (it is emailed to the person).

export default function ApprovalsView({ title = 'Pending approvals', onChanged }) {
  const r = useSales('sales_approvals_list', {}, []);
  const act = useAction();
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const rows = r.data?.pending || [];

  const decide = async (u, decision, why = '') => {
    setMsg('');
    const res = await act.run('sales_approval_decide', { user_id: u.id, decision, reason: why });
    if (res) {
      setMsg(res.message || 'Saved.');
      setRejecting(null); setReason('');
      r.reload(true);
      if (onChanged) onChanged();
    }
  };

  return (
    <Card title={title} testid="approvals"
      actions={<button type="button" className="btn btn-sm btn-light border" onClick={() => r.reload()} aria-label="Refresh"><RefreshCw size={14} /></button>}>
      <ErrorBox error={r.error || (!rejecting && act.error)} onRetry={r.error ? () => r.reload() : undefined} />
      {msg && <div className="alert alert-success py-1 small" data-testid="approvals-msg">{msg}</div>}
      {r.loading && !r.data && <div className="small text-muted">Loading…</div>}
      {r.data && rows.length === 0 && <Empty><span data-testid="approvals-empty">Nobody is waiting for approval.</span></Empty>}
      {rows.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm align-middle small mb-0">
            <thead className="table-light"><tr><th>Person</th><th>Wants to be</th><th className="d-none d-md-table-cell">Registered</th><th className="text-end">Decision</th></tr></thead>
            <tbody>{rows.map((u) => (
              <tr key={u.id} data-testid={`approval-row-${u.id}`}>
                <td><div className="fw-semibold">{u.name}</div><div className="text-muted">{u.email} · {u.phone}</div></td>
                <td>
                  <span className={`badge ${u.kind === 'head' ? 'text-bg-primary' : 'text-bg-secondary'}`}>{u.kind === 'head' ? 'Head' : 'Executive'}</span>
                  <div className="text-muted">{u.department_name}{u.kind === 'executive' && u.head_name ? ` · under ${u.head_name}` : ''}</div>
                  {u.source === 'added_by_head' && <div className="text-muted">Added by {u.requested_by || 'the Head'}</div>}
                  {!u.department_started && <div className="text-warning">Department not started yet</div>}
                </td>
                <td className="d-none d-md-table-cell">{fmtDateTime(u.created_at)}</td>
                <td className="text-end">
                  {u.can_decide ? (
                    <div className="d-inline-flex gap-1">
                      <button type="button" className="btn btn-sm btn-success" disabled={act.busy} onClick={() => decide(u, 'approve')} data-testid={`approve-${u.id}`}><CheckCircle2 size={14} /> Approve</button>
                      <button type="button" className="btn btn-sm btn-outline-danger" disabled={act.busy} onClick={() => { act.setError(''); setReason(''); setRejecting(u); }} data-testid={`reject-${u.id}`}><XCircle size={14} /> Reject</button>
                    </div>
                  ) : <span className="text-muted" data-testid={`approval-why-${u.id}`}>{u.why_not}</span>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {rejecting && (
        <Modal title={`Reject ${rejecting.name}`} onClose={() => setRejecting(null)} testid="reject-dialog"
          footer={(
            <>
              <button type="button" className="btn btn-light border" onClick={() => setRejecting(null)}>Cancel</button>
              <button type="button" className="btn btn-danger" disabled={act.busy || reason.trim().length < 3} onClick={() => decide(rejecting, 'reject', reason.trim())} data-testid="reject-confirm">Reject</button>
            </>
          )}>
          <ErrorBox error={act.error} />
          <label className="form-label small fw-semibold" htmlFor="reject-reason">Reason (sent to {rejecting.email})</label>
          <textarea id="reject-reason" className="form-control" rows={3} maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="reject-reason" />
          <div className="form-text">At least 3 characters.</div>
        </Modal>
      )}
    </Card>
  );
}

// Super Admin: deactivate / reactivate Online and Offline sales accounts (Admin sees the list).
export function SalesAccountsPanel() {
  const r = useSales('sales_admin_accounts', {}, []);
  const act = useAction();
  const [msg, setMsg] = useState('');
  const rows = r.data?.accounts || [];
  const toggle = async (u) => {
    const to = u.status === 'active' ? 'inactive' : 'active';
    if (to === 'inactive' && !window.confirm(`Deactivate ${u.name}? They will not be able to sign in.`)) return;
    setMsg('');
    const res = await act.run('sales_admin_account_status', { user_id: u.id, status: to });
    if (res) { setMsg(res.message); r.reload(true); }
  };
  return (
    <Card title="Sales accounts" testid="sales-accounts">
      <ErrorBox error={r.error || act.error} />
      {msg && <div className="alert alert-success py-1 small" data-testid="accounts-msg">{msg}</div>}
      {r.data && rows.length === 0 && <Empty>No sales accounts yet.</Empty>}
      {rows.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm align-middle small mb-0">
            <thead className="table-light"><tr><th>Name</th><th>Role</th><th className="d-none d-md-table-cell">Department</th><th>Status</th><th className="text-end"></th></tr></thead>
            <tbody>{rows.map((u) => (
              <tr key={u.id} data-testid={`acct-row-${u.id}`}>
                <td><div className="fw-semibold">{u.name}</div><div className="text-muted">{u.username}</div></td>
                <td>{u.role === 'sales_head' ? 'Head' : 'Executive'}{u.is_current_head && <span className="badge text-bg-light border ms-1">current</span>}</td>
                <td className="d-none d-md-table-cell">{u.department_name || '—'}</td>
                <td><span className={`badge ${u.status === 'active' ? 'text-bg-success' : u.status === 'rejected' ? 'text-bg-danger' : 'text-bg-secondary'}`}>{u.status}</span></td>
                <td className="text-end">
                  {r.data?.can_change_status && (u.status === 'active' || u.status === 'inactive') && (
                    <button type="button" className={`btn btn-sm ${u.status === 'active' ? 'btn-outline-danger' : 'btn-outline-success'}`} disabled={act.busy} onClick={() => toggle(u)} data-testid={`acct-toggle-${u.id}`}>
                      {u.status === 'active' ? <><UserX size={14} /> Deactivate</> : <><UserCheck size={14} /> Reactivate</>}
                    </button>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
