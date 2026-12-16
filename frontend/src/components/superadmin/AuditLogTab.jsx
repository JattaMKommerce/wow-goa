import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Download, Search, AlertCircle } from 'lucide-react';
import * as api from '../../services/api';

// Super Admin: Audit Log. One list of who did what, merged from every module's audit records
// (sign-in & accounts, Online Sales, B2B, Tribe, tour guides, hotel nearby places). Read only.

const PERIODS = [
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'last_30', label: 'Last 30 days' },
  { id: 'last_90', label: 'Last 90 days' },
  { id: 'this_fy', label: 'This financial year' },
  { id: 'custom', label: 'Choose dates' },
];

const OUTCOME_TONE = { success: 'bg-success', failed: 'bg-danger', locked: 'bg-danger', bad_password: 'bg-danger', denied: 'bg-danger', mfa_needed: 'bg-info' };

const istTime = (utc) => {
  if (!utc) return '';
  const d = new Date(String(utc).replace(' ', 'T') + 'Z');
  return isNaN(d) ? String(utc) : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
};
const actionText = (a) => String(a || '').replace(/_/g, ' ').toLowerCase();
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // spreadsheet formula guard
  return `"${s.replace(/"/g, '""')}"`;
};

export default function AuditLogTab() {
  const [filters, setFilters] = useState({ period: 'last_30', from: '', to: '', source: 'all', q: '' });
  const [applied, setApplied] = useState({ period: 'last_30', source: 'all', q: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api.auditLogList({ ...applied, page })); } catch (e) { setError(e.message); }
    setLoading(false);
  }, [applied, page]);
  useEffect(() => { load(); }, [load]);

  const apply = (e) => {
    if (e) e.preventDefault();
    const next = { period: filters.period, source: filters.source, q: filters.q.trim() };
    if (filters.period === 'custom') { next.from = filters.from; next.to = filters.to; }
    setPage(1); setApplied(next);
  };
  const pickSource = (s) => { setFilters((f) => ({ ...f, source: s })); setPage(1); setApplied((a) => ({ ...a, source: s })); };

  const downloadCsv = () => {
    if (!data || !data.rows.length) return;
    const head = ['Time (India)', 'Area', 'Who', 'Role', 'Action', 'Record', 'Result', 'Details', 'IP'];
    const lines = [head.map(csvCell).join(',')].concat(data.rows.map((r) => [istTime(r.at), r.source_label, r.actor_name || r.actor_id, r.actor_role, r.action,
      [r.target_type, r.target].filter(Boolean).join(' '), r.outcome, r.details, r.ip].map(csvCell).join(',')));
    const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = `wowgoa-audit-log-page${data.page}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const sources = data ? data.sources : {};
  const counts = data ? data.counts : {};

  return (
    <div className="p-2 p-md-3" data-testid="audit-log">
      <form className="row g-2 align-items-end mb-3" onSubmit={apply}>
        <div className="col-6 col-md-auto">
          <label className="form-label small mb-1" htmlFor="audit-period">Period</label>
          <select id="audit-period" className="form-select form-select-sm" data-testid="audit-period" value={filters.period} onChange={(e) => setFilters({ ...filters, period: e.target.value })}>
            {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
        {filters.period === 'custom' && (
          <>
            <div className="col-6 col-md-auto">
              <label className="form-label small mb-1" htmlFor="audit-from">From</label>
              <input id="audit-from" type="date" className="form-control form-control-sm" data-testid="audit-from" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
            </div>
            <div className="col-6 col-md-auto">
              <label className="form-label small mb-1" htmlFor="audit-to">To</label>
              <input id="audit-to" type="date" className="form-control form-control-sm" data-testid="audit-to" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
            </div>
          </>
        )}
        <div className="col-12 col-md">
          <label className="form-label small mb-1" htmlFor="audit-q">Search who, action or record</label>
          <input id="audit-q" className="form-control form-control-sm" data-testid="audit-q" placeholder="e.g. a user id, login, reset_password, a booking id" maxLength={80}
            value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        </div>
        <div className="col-auto d-flex gap-2">
          <button type="submit" className="btn btn-sm btn-dark" data-testid="audit-search"><Search size={14} className="me-1" />Show</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={load} aria-label="Refresh"><RefreshCw size={14} /></button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={downloadCsv} disabled={!data || !data.rows.length} data-testid="audit-csv"><Download size={14} className="me-1" />CSV</button>
        </div>
      </form>

      {data && (
        <div className="d-flex gap-2 flex-wrap mb-3" role="group" aria-label="Area">
          <button type="button" className={`btn btn-sm ${applied.source === 'all' ? 'btn-dark' : 'btn-outline-dark'}`} data-testid="audit-source-all" onClick={() => pickSource('all')}>
            All {applied.source === 'all' ? `(${data.total.toLocaleString('en-IN')})` : ''}
          </button>
          {Object.keys(sources).map((k) => (
            <button key={k} type="button" className={`btn btn-sm ${applied.source === k ? 'btn-dark' : 'btn-outline-dark'}`} data-testid={`audit-source-${k}`} onClick={() => pickSource(k)}>
              {sources[k]}{counts[k] !== undefined ? ` (${counts[k].toLocaleString('en-IN')})` : ''}
            </button>
          ))}
        </div>
      )}

      {error && <div className="alert alert-danger small" data-testid="audit-error"><AlertCircle size={15} className="me-1" />{error}</div>}
      {!data && !error && <div className="text-secondary small">Loading…</div>}

      {data && (
        <>
          <div className="small text-secondary mb-2" data-testid="audit-summary">
            {data.period.label}: {data.total.toLocaleString('en-IN')} records{applied.q ? ` matching “${applied.q}”` : ''}. Times are India time. {loading ? 'Updating…' : ''}
          </div>
          {data.rows.length === 0 ? (
            <div className="border rounded-3 p-4 text-center text-secondary" data-testid="audit-empty">No records for this choice.</div>
          ) : (
            <div className="table-responsive border rounded-3">
              <table className="table table-sm table-hover align-middle mb-0" style={{ fontSize: 13 }}>
                <thead className="table-light">
                  <tr><th style={{ minWidth: 150 }}>Time</th><th>Area</th><th>Who</th><th>Action</th><th>Record</th><th>Result</th><th style={{ minWidth: 220 }}>Details</th></tr>
                </thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={`${r.source}-${r.id}`} data-testid="audit-row">
                      <td className="text-nowrap">{istTime(r.at)}</td>
                      <td><span className="badge bg-light text-dark border">{r.source_label}</span></td>
                      <td>
                        <div className="fw-semibold">{r.actor_name || r.actor_id || '—'}</div>
                        {(r.actor_role || (r.actor_name && r.actor_id)) && <div className="text-secondary" style={{ fontSize: 11 }}>{[r.actor_role, r.actor_name ? r.actor_id : ''].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td>{actionText(r.action)}</td>
                      <td className="text-break" style={{ maxWidth: 180 }}>{[r.target_type, r.target].filter(Boolean).join(' ') || '—'}</td>
                      <td>{r.outcome ? <span className={`badge ${OUTCOME_TONE[r.outcome] || 'bg-secondary'}`}>{actionText(r.outcome)}</span> : '—'}</td>
                      <td className="text-break text-secondary" style={{ maxWidth: 320 }}>{r.details || ''}{r.ip ? <div style={{ fontSize: 11 }}>IP {r.ip}</div> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.pages > 1 && (
            <div className="d-flex justify-content-between align-items-center mt-2 small">
              <button type="button" className="btn btn-sm btn-outline-dark" disabled={page <= 1 || loading} data-testid="audit-prev" onClick={() => setPage(page - 1)}>Newer</button>
              <span data-testid="audit-page">Page {data.page} of {data.pages}</span>
              <button type="button" className="btn btn-sm btn-outline-dark" disabled={page >= data.pages || loading} data-testid="audit-next" onClick={() => setPage(page + 1)}>Older</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
