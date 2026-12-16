import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, AlertCircle } from 'lucide-react';
import * as api from '../../services/api';

// Online bookings that have no active Online Head (Super Admin only; the server refuses everyone else).
// A booking gets the Online Head at the moment it is made. If no head was set then, or that head
// is no longer an active Online Head, the booking shows here. A head replaced with "Change Head" (and still
// active) keeps their bookings, so those do not show. Part 2: "Give all to the current Head" (logged).

const PAGE = 100;
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const when = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '—');

export default function BookingsWithoutHeadPanel() {
  const [offset, setOffset] = useState(0);
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const data = await api.salesApi('sales_bookings_without_head', { limit: PAGE, offset });
      setState({ loading: false, error: '', data });
    } catch (err) {
      setState({ loading: false, error: err.message || 'Could not load the list.', data: null });
    }
  }, [offset]);
  useEffect(() => { load(); }, [load]);

  const d = state.data;
  const rows = d?.bookings || [];
  return (
    <div data-testid="no-head-panel">
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <div className="flex-grow-1">
          <h3 className="h6 fw-bold mb-0">Bookings without Head</h3>
          <div className="text-muted small">
            Online bookings that belong to no active Online Head.
            {d && (d.current_head
              ? <> Current Online Head: <strong>{d.current_head.name}</strong>.</>
              : <> <span className="text-danger fw-semibold">There is no active Online Head right now</span>, so new Online bookings also land here.</>)}
          </div>
        </div>
        {d?.current_head && d.total > 0 && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} data-testid="no-head-attach-all"
            onClick={async () => {
              if (!window.confirm(`Give all ${d.total} bookings to ${d.current_head.name}?`)) return;
              setBusy(true); setDone('');
              try { const r = await api.salesApi('sales_bookings_attach_head', { all: true }); setDone(`${r.attached} bookings given to ${d.current_head.name}.`); setOffset(0); load(); }
              catch (err) { setState((s) => ({ ...s, error: err.message || 'Could not update the bookings.' })); }
              finally { setBusy(false); }
            }}>Give all to {d.current_head.name}</button>
        )}
        <button type="button" className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1" onClick={load}><RefreshCw size={14} /> Refresh</button>
      </div>

      {done && <div className="alert alert-success py-2 small" data-testid="no-head-attach-done">{done}</div>}
      {state.error && <div className="alert alert-danger py-2 small d-flex gap-2" role="alert"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> {state.error}</div>}
      {state.loading && !d && <div className="text-muted small">Loading…</div>}

      {d && (
        <>
          <div className="d-flex flex-wrap gap-3 mb-2 small">
            <div className="border rounded-3 px-3 py-2 bg-white"><div className="text-muted">Bookings</div><div className="fs-5 fw-bold" data-testid="no-head-total">{d.total}</div></div>
            <div className="border rounded-3 px-3 py-2 bg-white"><div className="text-muted">Booking value</div><div className="fs-5 fw-bold" data-testid="no-head-value">{money(d.total_value)}</div></div>
          </div>
          {rows.length === 0 ? (
            <div className="text-muted small border rounded-3 p-3 bg-white" data-testid="no-head-empty">Every Online booking has an active Online Head. 👍</div>
          ) : (
            <div className="table-responsive border rounded-3 bg-white">
              <table className="table table-sm small align-middle mb-0">
                <thead className="table-light"><tr>
                  <th>Booking</th><th>Date</th><th>Customer</th><th className="d-none d-md-table-cell">What</th>
                  <th className="text-end">Value</th><th className="d-none d-lg-table-cell">Status</th><th className="d-none d-md-table-cell">Source</th><th>Why</th>
                </tr></thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.id} data-testid="no-head-row">
                      <td className="fw-semibold">{b.id}</td>
                      <td className="text-nowrap">{when(b.created_at)}</td>
                      <td>{b.customer || '—'}<div className="text-muted">{b.phone}</div></td>
                      <td className="d-none d-md-table-cell">{b.item_name || b.type || '—'}</td>
                      <td className="text-end">{money(b.total_amount)}</td>
                      <td className="d-none d-lg-table-cell">{b.status}{b.payment_status ? ` · ${b.payment_status}` : ''}</td>
                      <td className="d-none d-md-table-cell">{b.source || '—'}{b.utm_source ? <div className="text-muted">utm: {b.utm_source}</div> : null}</td>
                      <td>{b.reason}{b.old_head ? <div className="text-muted">Was: {b.old_head}</div> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {d.total > PAGE && (
            <div className="d-flex align-items-center gap-2 mt-2 small">
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</button>
              <span>{offset + 1}–{Math.min(offset + PAGE, d.total)} of {d.total}</span>
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)}>Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
