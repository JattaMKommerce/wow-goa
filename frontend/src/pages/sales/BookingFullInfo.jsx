import React, { useState } from 'react';
import { Send, Pencil, Trash2, Plus, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { ErrorBox, Modal, useSales, useAction, fmtMoney, fmtDateTime } from './salesShared';

// Part 3: booking FULL INFO. The server decides what each person sees (403 / missing blocks):
//   Super Admin / Admin: everything, edit supplier costs, send to the vendor again.
//   Online Head: everything, costs read-only.   Executive: own booking, no cost / profit.
//
// Built to grow: the screen is a list of SECTIONS. Each section shows only when its block is in the reply.
// The after-booking steps (vendor confirms, voucher, trip status, feedback, cancellation / refund) will be one more
// entry here, e.g. { id: 'status', title: 'Trip status', show: (d) => !!d.status_steps, Body: StatusSteps }, and their
// events go into the same timeline (which already shows any event kind) - nothing else on this screen changes.

const money = (v) => (v === null || v === undefined ? '—' : fmtMoney(v));
const Row = ({ label, children, testid }) => (
  <div className="d-flex gap-2 small py-1 border-bottom"><div className="text-muted" style={{ minWidth: 130 }}>{label}</div><div className="flex-grow-1" data-testid={testid}>{children || '—'}</div></div>
);

function Summary({ d }) {
  const b = d.booking;
  return (
    <>
      <Row label="Booking">{b.id} · {b.status || '—'}</Row>
      <Row label="Booked on">{fmtDateTime(b.created_at)}</Row>
      <Row label="Product">{b.product || b.item_name} <span className="text-muted">({b.type || 'booking'})</span></Row>
      {b.dates.map((x) => <Row key={x.label} label={x.label}>{x.value}</Row>)}
      {b.days && <Row label="Days">{b.days}</Row>}
      {(b.pickup || b.drop) && <Row label="Place">{[b.pickup, b.drop].filter(Boolean).join(' → ')}</Row>}
      <Row label="Booking value (GBV)" testid="bi-gbv">{money(d.money.gbv)}</Row>
    </>
  );
}

function Customer({ d }) {
  const c = d.customer;
  return (
    <>
      <Row label="Name">{c.name}</Row>
      <Row label="Mobile">{c.phone}</Row>
      <Row label="Email">{c.email}</Row>
      {c.country && <Row label="Country">{c.country}</Row>}
    </>
  );
}

function SalesInfo({ d }) {
  const s = d.sales;
  return (
    <>
      <Row label="Channel">{s.channel}</Row>
      <Row label="Source" testid="bi-source">{s.source}{s.utm_source ? <span className="text-muted"> · utm {s.utm_source}{s.utm_medium ? ` / ${s.utm_medium}` : ''}</span> : null}</Row>
      {s.utm_campaign && <Row label="Campaign">{s.utm_campaign}</Row>}
      <Row label="Online Head">{s.head?.name || <span className="text-danger">none</span>}</Row>
      {s.executives_enabled && <Row label="Executive" testid="bi-executive">{s.handled_by?.name || 'Not assigned (Online Head)'}</Row>}
    </>
  );
}

function Payments({ d }) {
  const m = d.money;
  return (
    <>
      <div className="d-flex flex-wrap gap-2 mb-2 small">
        <div className="border rounded-3 px-3 py-2"><div className="text-muted">GBV</div><div className="fw-bold">{money(m.gbv)}</div></div>
        <div className="border rounded-3 px-3 py-2"><div className="text-muted">Received (verified)</div><div className="fw-bold text-success" data-testid="bi-received">{money(m.received)}</div></div>
        <div className="border rounded-3 px-3 py-2"><div className="text-muted">Pending</div><div className={`fw-bold ${m.pending > 0 ? 'text-danger' : ''}`} data-testid="bi-pending">{money(m.pending)}</div></div>
        {m.cancelled && <div className="border rounded-3 px-3 py-2"><div className="text-muted">Refund due</div><div className="fw-bold" data-testid="bi-refund-due">{money(m.refund_due)}</div></div>}
      </div>
      {m.payments.length === 0 ? <div className="small text-muted mb-2">No payment recorded yet.</div> : (
        <div className="table-responsive">
          <table className="table table-sm small mb-2">
            <thead className="table-light"><tr><th>Date</th><th>What</th><th>Amount</th><th>Mode</th><th>Reference</th><th>Verified</th></tr></thead>
            <tbody>{m.payments.map((p, i) => (
              <tr key={i} data-testid={`bi-payment-${i}`}>
                <td>{fmtDateTime(p.at)}</td><td>{p.label}</td><td>{money(p.amount)}</td><td>{p.mode || '—'}</td><td>{p.reference || '—'}</td>
                <td>{p.verified ? <span className="text-success">Yes</span> : <span className="text-danger">No</span>}<div className="text-muted">{p.state}</div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {m.remaining_due_at_checkin > 0 && <div className="small text-muted">₹ still to collect at check-in: {money(m.remaining_due_at_checkin)}</div>}
      {m.refunds.map((r, i) => (
        <div key={i} className="alert alert-warning py-2 small mb-0 mt-2" data-testid="bi-refund">
          <strong>Cancelled</strong>{r.at ? ` on ${fmtDateTime(r.at)}` : ''}{r.reason ? `: ${r.reason}` : ''}. {r.state}: {money(r.amount)}{r.percent !== null ? ` (${r.percent}%)` : ''}.
          {r.note && <div>{r.note}</div>}
        </div>
      ))}
      <div className="small text-muted mt-2">Received counts only payments a staff member or the system confirmed, and wallet credit. A customer screenshot is never counted.</div>
    </>
  );
}

function CostForm({ d, line, onSaved, onCancel }) {
  const vendors = d.options?.vendors || [];
  const types = d.options?.service_types || {};
  const [f, setF] = useState(() => ({
    vendor_id: line ? (line.vendor_id || '') : (vendors.some((v) => v.id === d.vendor.vendor_id) ? d.vendor.vendor_id : ''),
    vendor_name: line && !line.vendor_id ? line.vendor_name : '',
    service_type: line ? line.service_type : (types[d.booking.type] ? d.booking.type : (d.booking.type === 'car' || d.booking.type === 'bike' ? 'vehicle' : 'other')),
    amount: line ? String(line.amount) : '', note: line?.note || '',
  }));
  const act = useAction();
  const save = async (e) => {
    e.preventDefault();
    const res = await act.run('sales_booking_cost_save', { booking_id: d.booking.id, id: line?.id, vendor_id: f.vendor_id, vendor_name: f.vendor_id ? '' : f.vendor_name,
      service_type: f.service_type, amount: f.amount, note: f.note });
    if (res) onSaved(res);
  };
  return (
    <form className="border rounded-3 p-2 mb-2 bg-light" onSubmit={save} data-testid="bi-cost-form">
      <ErrorBox error={act.error} />
      <div className="row g-2 small">
        <div className="col-sm-6">
          <label className="form-label mb-0">Vendor</label>
          <select className="form-select form-select-sm" value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })} data-testid="bi-cost-vendor">
            <option value="">Other supplier (type the name)</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>
        {!f.vendor_id && (
          <div className="col-sm-6"><label className="form-label mb-0">Supplier name</label>
            <input className="form-control form-control-sm" value={f.vendor_name} maxLength={150} onChange={(e) => setF({ ...f, vendor_name: e.target.value })} data-testid="bi-cost-vendor-name" /></div>
        )}
        <div className="col-sm-3"><label className="form-label mb-0">Service</label>
          <select className="form-select form-select-sm" value={f.service_type} onChange={(e) => setF({ ...f, service_type: e.target.value })} data-testid="bi-cost-type">
            {Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="col-sm-3"><label className="form-label mb-0">Amount (₹)</label>
          <input className="form-control form-control-sm" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="bi-cost-amount" /></div>
        <div className="col-sm-6"><label className="form-label mb-0">Note (optional)</label>
          <input className="form-control form-control-sm" value={f.note} maxLength={255} onChange={(e) => setF({ ...f, note: e.target.value })} data-testid="bi-cost-note" /></div>
      </div>
      <div className="d-flex gap-2 mt-2">
        <button type="submit" className="btn btn-sm btn-dark" disabled={act.busy} data-testid="bi-cost-save">{act.busy ? 'Saving…' : line ? 'Save change' : 'Add cost'}</button>
        <button type="button" className="btn btn-sm btn-light border" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Costs({ d, setData, setMsg }) {
  const c = d.costs;
  const [form, setForm] = useState(null); // null | 'new' | line
  const act = useAction();
  const done = (res) => { setForm(null); setData(res); setMsg(res.message || ''); };
  const del = async (line) => {
    if (!window.confirm(`Remove the cost line ${line.vendor_name} ${fmtMoney(line.amount)}?`)) return;
    const res = await act.run('sales_booking_cost_delete', { booking_id: d.booking.id, id: line.id });
    if (res) done(res);
  };
  if (!c.ready) return <div className="small text-muted">Supplier costs are not set up on this server yet.</div>;
  return (
    <>
      <ErrorBox error={act.error} />
      <div className="d-flex flex-wrap gap-2 mb-2 small">
        <div className="border rounded-3 px-3 py-2"><div className="text-muted">Supplier cost</div><div className="fw-bold" data-testid="bi-cost-total">{c.entered ? money(c.total) : '—'}</div></div>
        <div className="border rounded-3 px-3 py-2"><div className="text-muted">Profit (GBV − cost)</div>
          {c.entered
            ? <div className={`fw-bold ${c.profit < 0 ? 'text-danger' : 'text-success'}`} data-testid="bi-profit">{money(c.profit)}{c.margin_percent !== null ? <span className="text-muted fw-normal"> · {c.margin_percent}%</span> : null}</div>
            : <div className="fw-bold text-warning" data-testid="bi-cost-not-entered">Cost not entered</div>}
        </div>
      </div>
      {c.lines.length > 0 && (
        <div className="table-responsive">
          <table className="table table-sm small mb-2">
            <thead className="table-light"><tr><th>Vendor</th><th>Service</th><th>Amount</th><th className="d-none d-sm-table-cell">Entered by</th>{d.can.edit_costs && <th></th>}</tr></thead>
            <tbody>{c.lines.map((l) => (
              <tr key={l.id} data-testid={`bi-cost-row-${l.id}`}>
                <td>{l.vendor_name}{l.note ? <div className="text-muted">{l.note}</div> : null}</td><td>{l.service_label}</td><td>{money(l.amount)}</td>
                <td className="d-none d-sm-table-cell">{l.created_by}<div className="text-muted">{fmtDateTime(l.updated_at || l.created_at)}</div></td>
                {d.can.edit_costs && (
                  <td className="text-nowrap">
                    <button type="button" className="btn btn-sm btn-light border py-0 me-1" onClick={() => setForm(l)} aria-label="Edit" data-testid={`bi-cost-edit-${l.id}`}><Pencil size={12} /></button>
                    <button type="button" className="btn btn-sm btn-light border py-0" onClick={() => del(l)} disabled={act.busy} aria-label="Remove" data-testid={`bi-cost-del-${l.id}`}><Trash2 size={12} /></button>
                  </td>
                )}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {d.can.edit_costs && (form
        ? <CostForm key={form === 'new' ? 'new' : form.id} d={d} line={form === 'new' ? null : form} onSaved={done} onCancel={() => setForm(null)} />
        : <button type="button" className="btn btn-sm btn-outline-dark" onClick={() => setForm('new')} data-testid="bi-cost-add"><Plus size={13} /> Add supplier cost</button>)}
      {!d.can.edit_costs && <div className="small text-muted">Only an Admin or the Super Admin can enter supplier costs.</div>}
    </>
  );
}

const SEND_LABEL = { auto: 'Sent automatically', manual: 'Sent again by hand' };
function Vendor({ d, setData, setMsg, reload }) {
  const v = d.vendor;
  const act = useAction();
  const resend = async () => {
    const res = await act.run('sales_booking_vendor_resend', { booking_id: d.booking.id });
    if (res) { setData(res); setMsg(res.message || ''); } else reload();
  };
  const tone = v.status === 'failed' ? 'danger' : v.status === 'sent' ? 'success' : 'secondary';
  return (
    <>
      <ErrorBox error={act.error} />
      <Row label="Vendor">{v.vendor_name}</Row>
      <div className={`alert alert-${tone === 'secondary' ? 'light border' : tone} py-2 small my-2`} data-testid="bi-vendor-status" data-status={v.status}>{v.summary}</div>
      {v.login_note && <div className="small text-warning-emphasis mb-2 d-flex gap-1"><AlertTriangle size={14} className="flex-shrink-0 mt-1" /> {v.login_note}</div>}
      {v.sends.length > 0 && (
        <ul className="small ps-3 mb-2">{v.sends.map((s, i) => (
          <li key={i} data-testid={`bi-vendor-send-${i}`}>
            {fmtDateTime(s.at)} · {s.status === 'failed' ? <span className="text-danger">Failed</span> : <span className="text-success">{SEND_LABEL[s.method] || 'Sent'}</span>}
            {s.trigger === 'payment_verified' ? ' (payment verified)' : ''}{s.by ? ` · ${s.by}` : ''}{s.error ? ` · ${s.error}` : ''}
            {s.source === 'notification_history' ? <span className="text-muted"> (from the vendor's notifications)</span> : null}
          </li>
        ))}</ul>
      )}
      {d.can.resend_vendor && v.vendor_id && (
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={resend} disabled={act.busy} data-testid="bi-vendor-resend"><Send size={13} /> {act.busy ? 'Sending…' : 'Send to vendor again'}</button>
      )}
    </>
  );
}

// Part 5: add a note or log a call (shows in the timeline and in the person's activity log)
function NoteForm({ d, setData, setMsg }) {
  const [f, setF] = useState({ kind: 'note', outcome: 'connected', text: '' });
  const act = useAction();
  const save = async (e) => {
    e.preventDefault();
    const res = await act.run('sales_booking_note', { booking_id: d.booking.id, ...f });
    if (res) { setData(res); setMsg(res.message || ''); setF({ ...f, text: '' }); }
  };
  return (
    <form onSubmit={save} className="small" data-testid="bi-note-form">
      <ErrorBox error={act.error} />
      <div className="d-flex flex-wrap gap-2 mb-2">
        <select className="form-select form-select-sm w-auto" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} data-testid="bi-note-kind"><option value="note">Note</option><option value="call">Call</option></select>
        {f.kind === 'call' && <select className="form-select form-select-sm w-auto" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}><option value="connected">Connected</option><option value="no_answer">No answer</option><option value="busy">Busy</option><option value="switched_off">Switched off</option><option value="call_back">Call back later</option></select>}
      </div>
      <textarea className="form-control form-control-sm mb-2" rows={2} maxLength={1000} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder={f.kind === 'call' ? 'What was said on the call' : 'Note'} data-testid="bi-note-text" />
      <button type="submit" className="btn btn-sm btn-outline-dark" disabled={act.busy} data-testid="bi-note-save">{f.kind === 'call' ? 'Log call' : 'Add note'}</button>
    </form>
  );
}

const EVENT_ICON = { vendor_failed: <AlertTriangle size={13} className="text-danger" />, payment: <CheckCircle2 size={13} className="text-success" />, cancelled: <AlertTriangle size={13} className="text-warning" /> };
function Timeline({ d }) {
  // Any event kind is shown, so later steps (trip status, voucher, feedback, Part 5 activities) appear here without changes.
  if (!d.timeline.length) return <div className="small text-muted">Nothing yet.</div>;
  return (
    <ul className="list-unstyled small mb-0" data-testid="bi-timeline">{d.timeline.map((e, i) => (
      <li key={i} className="d-flex gap-2 py-1 border-bottom" data-testid={`bi-event-${i}`} data-kind={e.kind}>
        <span className="mt-1">{EVENT_ICON[e.kind] || <Clock size={13} className="text-muted" />}</span>
        <div><div>{e.label}</div><div className="text-muted">{fmtDateTime(e.at)}{e.by ? ` · ${e.by}` : ''}</div></div>
      </li>
    ))}</ul>
  );
}

export const SECTIONS = [
  { id: 'summary', title: 'Booking', Body: Summary },
  { id: 'customer', title: 'Customer', Body: Customer },
  { id: 'sales', title: 'Source and team', Body: SalesInfo },
  { id: 'money', title: 'Payments', Body: Payments },
  { id: 'costs', title: 'Supplier cost and profit', show: (d) => !!d.costs, Body: Costs },
  { id: 'vendor', title: 'Vendor service', Body: Vendor },
  // later: { id: 'status', title: 'Trip status', show: (d) => !!d.status_steps, Body: StatusSteps },
  { id: 'notes', title: 'Add a note or log a call', show: (d) => !!d.can.add_note, Body: NoteForm },
  { id: 'timeline', title: 'Timeline', Body: Timeline },
];

export default function BookingFullInfo({ bookingId, onClose }) {
  const r = useSales('sales_booking_info', { booking_id: bookingId }, [bookingId]);
  const [override, setOverride] = useState(null);
  const [msg, setMsg] = useState('');
  const d = override || r.data;
  const setData = (x) => setOverride(x);
  const reload = () => { setOverride(null); r.reload(true); };
  return (
    <Modal title={`Booking ${bookingId}: full info`} onClose={onClose} wide testid="booking-info">
      <ErrorBox error={r.error} onRetry={r.error ? () => r.reload() : undefined} />
      {!d && !r.error && <div className="small text-muted">Loading…</div>}
      {msg && <div className="alert alert-success py-1 small" data-testid="bi-msg">{msg}</div>}
      {d && SECTIONS.filter((s) => !s.show || s.show(d)).map(({ id, title, Body }) => (
        <section key={id} className="mb-3" data-testid={`bi-section-${id}`}>
          <h3 className="h6 fw-bold mb-2">{title}</h3>
          <Body d={d} setData={setData} setMsg={setMsg} reload={reload} />
        </section>
      ))}
    </Modal>
  );
}
