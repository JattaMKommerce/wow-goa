import React, { useState, useEffect } from 'react';
import { ChevronRight, AlertTriangle, Trash2 } from 'lucide-react';
import { Card, ErrorBox, Empty, Modal, useSales, useAction, fmtMoney, fmtDateTime } from './salesShared';
import BookingFullInfo from './BookingFullInfo';

// Part 4: Online MIS with drill-down. Every number comes from the server's one metrics service.
//   Super Admin / Admin: Level 1 (all Online Heads + overall) > Level 2 (a Head's team) > Level 3 (a person's bookings) > full info.
//   Online Head: Level 2 and 3 for their own team.  Executive: their own Level 3.
// Super Admin also gets the Ad spend and Targets tabs (the server refuses everyone else with 403).

const money = (v) => (v === null || v === undefined ? '—' : fmtMoney(v));
const thisMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);

function ProfitCell({ t, seeCosts }) {
  if (!seeCosts) return <span className="text-muted">—</span>;
  if (t.profit === null) return <span className="text-warning" data-testid="omis-cost-not-entered">Cost not entered</span>;
  return <span>{money(t.profit)}{t.cost_missing > 0 && <div className="text-warning" style={{ fontSize: 11 }}>{t.cost_missing} cost missing</div>}</span>;
}

function MetricsTable({ rows, total, totalLabel, onDrill, seeCosts, testid }) {
  return (
    <div className="table-responsive">
      <table className="table table-sm table-hover small align-middle mb-0" data-testid={testid}>
        <thead className="table-light"><tr><th>Name</th><th className="text-end">Bookings</th><th className="text-end">GBV</th><th className="text-end">Received</th><th className="text-end">Pending</th><th className="text-end">Profit</th><th className="text-end">Target</th><th className="text-end">Achieved</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id || 'none'} data-testid={`omis-row-${r.id || 'none'}`} style={{ cursor: r.drill ? 'pointer' : 'default' }} onClick={() => r.drill && onDrill(r)}>
              <td>{r.drill ? <span className="text-primary">{r.name} <ChevronRight size={12} /></span> : r.name}{r.current && <span className="badge text-bg-light border ms-1">current Head</span>}</td>
              <td className="text-end">{r.totals.bookings}{r.totals.cancellations > 0 && <div className="text-muted" style={{ fontSize: 11 }}>+{r.totals.cancellations} cancelled</div>}</td>
              <td className="text-end">{money(r.totals.gbv)}</td><td className="text-end">{money(r.totals.received)}</td><td className="text-end">{money(r.totals.pending)}</td>
              <td className="text-end"><ProfitCell t={r.totals} seeCosts={seeCosts} /></td>
              <td className="text-end">{money(r.totals.target)}</td><td className="text-end">{pct(r.totals.achieved_percent)}</td>
            </tr>
          ))}
          {total && (
            <tr className="fw-bold table-light" data-testid="omis-total-row">
              <td>{totalLabel}</td><td className="text-end">{total.bookings}</td><td className="text-end">{money(total.gbv)}</td><td className="text-end">{money(total.received)}</td>
              <td className="text-end">{money(total.pending)}</td><td className="text-end"><ProfitCell t={total} seeCosts={seeCosts} /></td><td className="text-end">{money(total.target)}</td><td className="text-end">{pct(total.achieved_percent)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Box({ label, value, tone, testid }) {
  return <div className="border rounded-3 px-3 py-2 bg-white"><div className="text-muted small">{label}</div><div className={`fw-bold ${tone ? 'text-' + tone : ''}`} data-testid={testid}>{value}</div></div>;
}

function Overall({ d, onFailures }) {
  const o = d.overall;
  return (
    <>
      <h3 className="h6 fw-bold mt-4">OVERALL ONLINE SALES</h3>
      <div className="d-flex flex-wrap gap-2 mb-3" data-testid="omis-overall">
        <Box label="Bookings" value={o.bookings} testid="omis-o-bookings" />
        <Box label="Average booking value" value={money(o.avg_booking_value)} />
        <Box label="GBV" value={money(o.gbv)} testid="omis-o-gbv" />
        <Box label="Received" value={money(o.received)} tone="success" />
        <Box label="Pending" value={money(o.pending)} tone={o.pending > 0 ? 'danger' : ''} />
        <Box label="Profit" value={o.profit === null ? 'Cost not entered' : money(o.profit)} />
        <Box label="Cancellations / refunds due" value={`${o.cancellations} / ${money(o.refund_due)}`} />
        <Box label="Net revenue (received − refunds due)" value={money(o.net_revenue)} />
        <button type="button" className="border rounded-3 px-3 py-2 bg-white text-start" onClick={onFailures} data-testid="omis-vendor-failures">
          <div className="text-muted small">Vendor send failures</div><div className={`fw-bold ${d.vendor_failures ? 'text-danger' : ''}`}>{d.vendor_failures} <span className="small fw-normal text-primary">list</span></div>
        </button>
      </div>
      {!d.check.heads_sum_equals_overall && <div className="alert alert-danger small py-2">The Heads do not add up to the overall total. Please report this.</div>}
      <div className="row g-3">
        <div className="col-lg-7">
          <div className="small fw-semibold mb-1">By source</div>
          <table className="table table-sm small" data-testid="omis-by-source">
            <thead className="table-light"><tr><th>Source</th><th className="text-end">Bookings</th><th className="text-end">GBV</th><th className="text-end">Ad spend</th><th className="text-end">CAC</th><th className="text-end">ROAS</th></tr></thead>
            <tbody>{d.by_source.map((s) => (
              <tr key={s.source_id || 'none'}><td>{s.source}</td><td className="text-end">{s.bookings}</td><td className="text-end">{money(s.gbv)}</td><td className="text-end">{money(s.ad_spend)}</td>
                <td className="text-end">{s.cac === null ? '-' : money(s.cac)}</td><td className="text-end">{s.roas === null ? '-' : `${s.roas}x`}</td></tr>
            ))}</tbody>
          </table>
          <div className="text-muted" style={{ fontSize: 11 }}>CAC = ad spend ÷ bookings. ROAS = GBV ÷ ad spend. Ad spend counts whole months that overlap the dates.</div>
        </div>
        <div className="col-lg-5">
          <div className="small fw-semibold mb-1">By product</div>
          <table className="table table-sm small" data-testid="omis-by-product">
            <thead className="table-light"><tr><th>Product</th><th className="text-end">Bookings</th><th className="text-end">GBV</th><th className="text-end">Profit</th></tr></thead>
            <tbody>{d.by_product.map((p) => <tr key={p.product}><td className="text-capitalize">{p.product}</td><td className="text-end">{p.bookings}</td><td className="text-end">{money(p.gbv)}</td><td className="text-end">{p.profit === null ? <span className="text-warning">Cost not entered</span> : money(p.profit)}</td></tr>)}</tbody>
          </table>
          <div className="small fw-semibold mb-1">This month vs last month</div>
          <table className="table table-sm small" data-testid="omis-compare">
            <thead className="table-light"><tr><th></th><th className="text-end">{d.compare.this_month.month}</th><th className="text-end">{d.compare.last_month.month}</th></tr></thead>
            <tbody>{[['Bookings', 'bookings', false], ['GBV', 'gbv', true], ['Received', 'received', true], ['Net revenue', 'net_revenue', true]].map(([l, k, m]) => (
              <tr key={k}><td>{l}</td><td className="text-end">{m ? money(d.compare.this_month[k]) : d.compare.this_month[k]}</td><td className="text-end">{m ? money(d.compare.last_month[k]) : d.compare.last_month[k]}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function BookingsList({ d, onOpen }) {
  const t = d.totals;
  const see = d.can.see_costs;
  return (
    <>
      <div className="d-flex flex-wrap gap-2 mb-2">
        <Box label="Bookings" value={t.bookings} testid="omis-p-bookings" /><Box label="GBV" value={money(t.gbv)} testid="omis-p-gbv" />
        <Box label="Received" value={money(t.received)} tone="success" /><Box label="Pending" value={money(t.pending)} />
        {see && <Box label="Profit" value={t.profit === null ? 'Cost not entered' : money(t.profit)} />}
        <Box label="Target / achieved" value={`${money(t.target)} / ${pct(t.achieved_percent)}`} />
      </div>
      {d.bookings.length === 0 ? <Empty>No bookings in these dates.</Empty> : (
        <div className="table-responsive">
          <table className="table table-sm table-hover small align-middle" data-testid="omis-bookings">
            <thead className="table-light"><tr><th>Booking</th><th>Customer</th><th>Product</th><th>Source</th><th className="text-end">GBV</th><th className="text-end">Received</th><th className="text-end">Pending</th>{see && <th className="text-end">Profit</th>}<th></th></tr></thead>
            <tbody>{d.bookings.map((b) => (
              <tr key={b.id} data-testid={`omis-booking-${b.id}`}>
                <td><div className="fw-semibold">{b.id}</div><div className="text-muted">{fmtDateTime(b.created_at)}</div>{b.cancelled && <span className="badge text-bg-secondary">Cancelled</span>}</td>
                <td>{b.customer}</td><td>{b.item_name || b.product}</td><td>{b.source}</td>
                <td className="text-end">{money(b.gbv)}</td><td className="text-end">{money(b.received)}</td><td className="text-end">{money(b.pending)}</td>
                {see && <td className="text-end">{b.cost_missing ? <span className="text-warning">Cost not entered</span> : money(b.profit)}</td>}
                <td>{b.vendor_failed && <AlertTriangle size={13} className="text-danger me-1" aria-label="Vendor send failed" />}<button type="button" className="btn btn-sm btn-light border py-0" onClick={() => onOpen(b.id)} data-testid={`omis-open-${b.id}`}>Full info</button></td>
              </tr>
            ))}</tbody>
          </table>
          {d.total_bookings > d.shown && <div className="small text-muted">Showing the newest {d.shown} of {d.total_bookings}. The totals above count all of them.</div>}
        </div>
      )}
    </>
  );
}

function VendorFailures({ filters, onClose, onOpen }) {
  const r = useSales('sales_omis_vendor_failures', filters, [JSON.stringify(filters)]);
  return (
    <Modal title="Vendor send failures" onClose={onClose} wide testid="omis-failures">
      <ErrorBox error={r.error} />
      {r.data && (r.data.bookings.length === 0 ? <Empty>No failed vendor sends in these dates.</Empty> : (
        <ul className="list-unstyled small mb-0">{r.data.bookings.map((b) => (
          <li key={b.id} className="border-bottom py-1 d-flex justify-content-between gap-2"><span>{b.id} · {b.customer} · {b.item_name || b.product}</span><button type="button" className="btn btn-sm btn-light border py-0" onClick={() => onOpen(b.id)}>Full info</button></li>
        ))}</ul>
      ))}
    </Modal>
  );
}

function MisReport({ onCan }) {
  const [f, setF] = useState({ month: thisMonth(), from: '', to: '', source_id: '', product: '', head_id: null });
  const [range, setRange] = useState(false);
  const [path, setPath] = useState({ level: 'overview' });
  const [open, setOpen] = useState(null);
  const [failures, setFailures] = useState(false);
  const filters = { month: range ? '' : f.month, from: range ? f.from : '', to: range ? f.to : '', source_id: f.source_id, product: f.product, ...(f.head_id !== null ? { head_id: f.head_id } : {}) };
  const body = { ...filters, ...path };
  const r = useSales('sales_omis_report', body, [JSON.stringify(body)]);
  const d = r.data;
  useEffect(() => { if (d?.can && onCan) onCan(d.can); }, [d, onCan]);
  const go = (c) => setPath(c.level === 'overview' ? { level: 'overview' } : c.level === 'head' ? { level: 'head', head_id: c.head_id } : { level: 'person', head_id: c.head_id, user_id: c.user_id });
  return (
    <div data-testid="omis">
      <div className="d-flex flex-wrap gap-2 align-items-end mb-3 small">
        <div className="btn-group btn-group-sm"><button type="button" className={`btn ${!range ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setRange(false)}>Month</button><button type="button" className={`btn ${range ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setRange(true)}>Date range</button></div>
        {!range ? <input type="month" className="form-control form-control-sm w-auto" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} aria-label="Month" data-testid="omis-month" />
          : <><input type="date" className="form-control form-control-sm w-auto" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" /><input type="date" className="form-control form-control-sm w-auto" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" /></>}
        <select className="form-select form-select-sm w-auto" value={f.source_id} onChange={(e) => setF({ ...f, source_id: e.target.value })} aria-label="Source" data-testid="omis-source">
          <option value="">All sources</option>{(d?.options.sources || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className="form-select form-select-sm w-auto" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} aria-label="Product" data-testid="omis-product">
          <option value="">All products</option>{(d?.options.products || []).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        {d?.mode === 'all' && path.level === 'overview' && (
          <select className="form-select form-select-sm w-auto" value={f.head_id === null ? '*' : f.head_id} onChange={(e) => setF({ ...f, head_id: e.target.value === '*' ? null : e.target.value })} aria-label="Online Head">
            <option value="*">All Heads</option>{(d.rows || []).map((h) => <option key={h.id || 'none'} value={h.id}>{h.name}</option>)}
          </select>
        )}
      </div>
      {d?.breadcrumb?.length > 0 && (
        <nav className="small mb-2" aria-label="breadcrumb" data-testid="omis-breadcrumb">
          {d.breadcrumb.map((c, i) => (
            <span key={i}>{i > 0 && <ChevronRight size={12} className="mx-1 text-muted" />}{i < d.breadcrumb.length - 1 ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => go(c)}>{c.label}</button> : <strong>{c.label}</strong>}</span>
          ))}
        </nav>
      )}
      <ErrorBox error={r.error} onRetry={() => r.reload()} />
      {!d && !r.error && <div className="small text-muted">Loading…</div>}
      {d && d.level === 'overview' && (
        <>
          <MetricsTable rows={d.rows} seeCosts onDrill={(row) => setPath({ level: 'head', head_id: row.id })} testid="omis-heads" />
          <Overall d={d} onFailures={() => setFailures(true)} />
        </>
      )}
      {d && d.level === 'head' && (
        <>
          {d.note && <div className="alert alert-light border small py-2" data-testid="omis-execs-off">{d.note}</div>}
          <MetricsTable rows={d.rows} total={d.head_total} totalLabel="Head total (own + executives)" seeCosts={d.can.see_costs}
            onDrill={(row) => setPath({ level: 'person', head_id: d.head.id, user_id: row.id })} testid="omis-team" />
        </>
      )}
      {d && d.level === 'person' && <BookingsList d={d} onOpen={setOpen} />}
      {failures && <VendorFailures filters={filters} onClose={() => setFailures(false)} onOpen={(id) => { setFailures(false); setOpen(id); }} />}
      {open && <BookingFullInfo bookingId={open} onClose={() => { setOpen(null); r.reload(true); }} />}
    </div>
  );
}

function AdSpend() {
  const [month, setMonth] = useState(thisMonth());
  const r = useSales('sales_omis_ad_spend_list', { month }, [month]);
  const act = useAction();
  const [form, setForm] = useState({ source_id: '', amount: '', notes: '' });
  const [msg, setMsg] = useState('');
  const save = async (e) => {
    e.preventDefault();
    const res = await act.run('sales_omis_ad_spend_save', { month, ...form });
    if (res) { setMsg(res.message); setForm({ source_id: '', amount: '', notes: '' }); r.reload(true); }
  };
  const del = async (row) => { if (!window.confirm(`Remove ${row.source} ${fmtMoney(row.amount)} for ${row.month}?`)) return; const res = await act.run('sales_omis_ad_spend_delete', { id: row.id }); if (res) { setMsg(res.message); r.reload(true); } };
  return (
    <div data-testid="omis-ad-spend">
      <ErrorBox error={r.error || act.error} />
      {msg && <div className="alert alert-success py-1 small">{msg}</div>}
      <form className="d-flex flex-wrap gap-2 align-items-end small mb-3" onSubmit={save}>
        <div><label className="form-label mb-0">Month</label><input type="month" className="form-control form-control-sm" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
        <div><label className="form-label mb-0">Source</label><select className="form-select form-select-sm" value={form.source_id} onChange={(e) => setForm({ ...form, source_id: e.target.value })} data-testid="ads-source"><option value="">Choose…</option>{(r.data?.sources || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label className="form-label mb-0">Amount (₹)</label><input className="form-control form-control-sm" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} data-testid="ads-amount" /></div>
        <div className="flex-grow-1"><label className="form-label mb-0">Notes</label><input className="form-control form-control-sm" value={form.notes} maxLength={255} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
        <button type="submit" className="btn btn-sm btn-dark" disabled={act.busy} data-testid="ads-save">Save</button>
      </form>
      <div className="text-muted small mb-2">Saving the same month and source again replaces the amount.</div>
      {r.data && (r.data.rows.length === 0 ? <Empty>No ad spend for {month}.</Empty> : (
        <table className="table table-sm small"><thead className="table-light"><tr><th>Month</th><th>Source</th><th className="text-end">Amount</th><th>Notes</th><th>By</th><th></th></tr></thead>
          <tbody>{r.data.rows.map((x) => <tr key={x.id}><td>{x.month}</td><td>{x.source}</td><td className="text-end">{fmtMoney(x.amount)}</td><td>{x.notes}</td><td>{x.by}<div className="text-muted">{fmtDateTime(x.updated_at)}</div></td><td><button type="button" className="btn btn-sm btn-light border py-0" onClick={() => del(x)} aria-label="Remove"><Trash2 size={12} /></button></td></tr>)}</tbody>
        </table>
      ))}
    </div>
  );
}

function Targets() {
  const [month, setMonth] = useState(thisMonth());
  const r = useSales('sales_omis_targets_list', { month }, [month]);
  const act = useAction();
  const [edit, setEdit] = useState({});
  const [msg, setMsg] = useState('');
  const save = async (p) => { const res = await act.run('sales_omis_target_save', { month, user_id: p.id, target_value: edit[p.id] ?? '' }); if (res) { setMsg(`${p.name}: ${res.message}`); r.reload(true); } };
  return (
    <div data-testid="omis-targets">
      <ErrorBox error={r.error || act.error} />
      {msg && <div className="alert alert-success py-1 small">{msg}</div>}
      <div className="d-flex gap-2 align-items-center small mb-2"><span>Month</span><input type="month" className="form-control form-control-sm w-auto" value={month} onChange={(e) => { setMonth(e.target.value); setEdit({}); }} /></div>
      <div className="text-muted small mb-2">Target = GBV for the month (₹). Empty or 0 clears it. The Head's target is the team's target.</div>
      {r.data && (
        <table className="table table-sm small"><thead className="table-light"><tr><th>Person</th><th>Role</th><th>Target (₹)</th><th></th></tr></thead>
          <tbody>{r.data.people.map((p) => (
            <tr key={p.id}><td>{p.name}</td><td>{p.role}</td>
              <td><input className="form-control form-control-sm" style={{ maxWidth: 160 }} inputMode="decimal" value={edit[p.id] ?? (p.target ?? '')} onChange={(e) => setEdit({ ...edit, [p.id]: e.target.value })} data-testid={`target-${p.id}`} /></td>
              <td><button type="button" className="btn btn-sm btn-outline-dark py-0" disabled={act.busy} onClick={() => save(p)} data-testid={`target-save-${p.id}`}>Save</button></td></tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

export default function OnlineMisView({ title = 'Online MIS' }) {
  const [tab, setTab] = useState('mis');
  const [can, setCan] = useState({});
  const isSuper = !!can.ad_spend; // the server says who may open ad spend / targets (Super Admin only)
  return (
    <Card title={title} testid="online-mis" actions={isSuper && (
      <div className="btn-group btn-group-sm">{[['mis', 'MIS'], ['ads', 'Ad spend'], ['targets', 'Targets']].map(([id, l]) => <button key={id} type="button" className={`btn ${tab === id ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setTab(id)} data-testid={`omis-tab-${id}`}>{l}</button>)}</div>
    )}>
      {tab === 'mis' && <MisReport onCan={setCan} />}
      {tab === 'ads' && isSuper && <AdSpend />}
      {tab === 'targets' && isSuper && <Targets />}
    </Card>
  );
}
