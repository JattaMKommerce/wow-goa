import React, { useState } from 'react';
import { Search, UserCheck, Info, FileText } from 'lucide-react';
import { Card, ErrorBox, Empty, useSales, useAction, fmtMoney } from './salesShared';
import BookingFullInfo from './BookingFullInfo';

// Part 2: Online bookings (direct website bookings). The server decides who sees what:
//   Super Admin / Admin and the Online Head: every online booking.
//   Executive: only bookings assigned to them, and only while "Online executives" is ON.
// Assigning is offered only when the server says can_assign (switch ON, Head / Admin / Super Admin).

const PAGE = 100;
const when = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '—');

export default function OnlineBookingsView({ title }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(null);
  const r = useSales('sales_online_bookings', { q: query, view, limit: PAGE, offset }, [query, view, offset]);
  const act = useAction();
  const [msg, setMsg] = useState('');
  const d = r.data;
  const rows = d?.bookings || [];
  const on = !!d?.executives_enabled;
  const isExec = d?.mode === 'exec';

  const assign = async (bookingId, userId) => {
    setMsg('');
    const res = await act.run('sales_online_booking_assign', { booking_id: bookingId, user_id: userId });
    if (res) { setMsg(res.changed ? `Saved: ${bookingId} → ${res.handled_by?.name || 'Online Head'}.` : 'No change.'); r.reload(true); }
  };

  return (
    <Card title={title || (isExec ? 'My online bookings' : 'Online bookings')} testid="online-bookings"
      actions={(
        <form className="d-flex gap-1" onSubmit={(e) => { e.preventDefault(); setOffset(0); setQuery(q.trim()); }}>
          <input className="form-control form-control-sm" style={{ width: 200 }} placeholder="Booking id, name, phone" value={q} onChange={(e) => setQ(e.target.value)} data-testid="online-bookings-search" />
          <button type="submit" className="btn btn-sm btn-light border" aria-label="Search"><Search size={14} /></button>
        </form>
      )}>
      <ErrorBox error={r.error || act.error} onRetry={r.error ? () => r.reload() : undefined} />
      {d && !isExec && !on && (
        <div className="alert alert-info py-2 small d-flex gap-2 align-items-start" data-testid="online-execs-off">
          <Info size={16} className="mt-1 flex-shrink-0" />
          <div>Online executives are <strong>off</strong>: the Online Head{d.current_head ? ` (${d.current_head.name})` : ''} handles every online booking. Only the Super Admin can switch executives on (Settings).</div>
        </div>
      )}
      {d && isExec && <div className="small text-muted mb-2">Bookings the Online Head assigned to you.</div>}
      {msg && <div className="alert alert-success py-1 small" data-testid="online-assign-msg">{msg}</div>}
      {d && (
        <div className="d-flex flex-wrap align-items-center gap-3 mb-2 small">
          <div className="border rounded-3 px-3 py-2"><div className="text-muted">Bookings</div><div className="fs-5 fw-bold" data-testid="online-bookings-total">{d.total}</div></div>
          <div className="border rounded-3 px-3 py-2"><div className="text-muted">Booking value</div><div className="fs-5 fw-bold">{fmtMoney(d.total_value)}</div></div>
          {!isExec && on && (
            <div className="btn-group btn-group-sm" role="group" aria-label="Filter">
              {[['all', 'All'], ['unassigned', 'With the Head'], ['assigned', 'With an executive']].map(([id, label]) => (
                <button key={id} type="button" className={`btn ${view === id ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => { setOffset(0); setView(id); }} data-testid={`online-view-${id}`}>{label}</button>
              ))}
            </div>
          )}
        </div>
      )}
      {d && rows.length === 0 && <Empty>{isExec ? 'No online bookings are assigned to you yet.' : 'No online bookings found.'}</Empty>}
      {rows.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm small align-middle mb-0">
            <thead className="table-light"><tr>
              <th>Booking</th><th>Customer</th><th className="d-none d-md-table-cell">What</th><th>Value</th><th className="d-none d-lg-table-cell">Source</th>
              {!isExec && <th className="d-none d-sm-table-cell">Online Head</th>}
              {on && <th>Handled by</th>}
              <th></th>
            </tr></thead>
            <tbody>{rows.map((b) => (
              <tr key={b.id} data-testid={`online-row-${b.id}`}>
                <td><div className="fw-semibold">{b.id}</div><div className="text-muted">{when(b.created_at)}</div></td>
                <td>{b.customer}<div className="text-muted">{b.phone}</div></td>
                <td className="d-none d-md-table-cell">{b.item_name || b.type}<div className="text-muted">{b.status}</div></td>
                <td>{fmtMoney(b.total_amount)}</td>
                <td className="d-none d-lg-table-cell">{b.source || '—'}{b.utm_campaign ? <div className="text-muted">{b.utm_campaign}</div> : null}</td>
                {!isExec && <td className="d-none d-sm-table-cell">{b.head?.name || <span className="text-danger">none</span>}</td>}
                {on && (
                  <td>
                    {d.can_assign ? (
                      <select className="form-select form-select-sm" style={{ minWidth: 150 }} value={b.handled_by?.id || ''} disabled={act.busy}
                        onChange={(e) => assign(b.id, e.target.value)} data-testid={`online-assign-${b.id}`} aria-label={`Assign ${b.id}`}>
                        <option value="">Online Head</option>
                        {(d.executives || []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        {b.handled_by && !(d.executives || []).some((x) => x.id === b.handled_by.id) && <option value={b.handled_by.id}>{b.handled_by.name} (not active)</option>}
                      </select>
                    ) : (
                      <span className="d-flex align-items-center gap-1"><UserCheck size={13} /> {b.handled_by?.name || 'Online Head'}</span>
                    )}
                  </td>
                )}
                <td><button type="button" className="btn btn-sm btn-light border py-0" onClick={() => setOpen(b.id)} aria-label={`Full info of ${b.id}`} title="Full info" data-testid={`online-open-${b.id}`}><FileText size={13} /> Full info</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {d && d.total > PAGE && (
        <div className="d-flex justify-content-between align-items-center mt-2 small">
          <button type="button" className="btn btn-sm btn-light border" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</button>
          <span className="text-muted">{offset + 1}–{Math.min(offset + PAGE, d.total)} of {d.total}</span>
          <button type="button" className="btn btn-sm btn-light border" disabled={offset + PAGE >= d.total} onClick={() => setOffset(offset + PAGE)}>Next</button>
        </div>
      )}
      {open && <BookingFullInfo bookingId={open} onClose={() => { setOpen(null); r.reload(true); }} />}
    </Card>
  );
}
