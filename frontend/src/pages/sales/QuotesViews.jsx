import React, { useState } from 'react';
import { FileText, Plus, Send, Check, XCircle, Copy as CopyIcon, Printer, RefreshCw, Pencil, Trash2 } from 'lucide-react';
import { ErrorBox, Empty, Modal, Card, Stat, useSales, useAction, fmtMoney, fmtDate, fmtDateTime, istDate, firstDayOfMonth } from './salesShared';

// CRM part 2: quotations (made from a lead) and lost-business analysis.
// The server works out every total and decides who may see or change a quote; this screen only
// collects the lines and shows what it gets back.

export const QUOTE_STATUS = {
  draft: ['Draft', 'bg-secondary'], sent: ['Sent', 'bg-primary'], accepted: ['Accepted', 'bg-success'],
  rejected: ['Rejected', 'bg-danger'], expired: ['Expired', 'bg-warning text-dark'], revised: ['Revised', 'bg-light text-dark border'],
};
export function QuoteBadge({ status }) {
  const [label, cls] = QUOTE_STATUS[status] || [status, 'bg-light text-dark'];
  return <span className={`badge ${cls}`} data-testid="quote-status">{label}</span>;
}

const GST = [0, 5, 12, 18];
const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v) || 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => 'Rs ' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** Plain-text quote for WhatsApp. */
function quoteText(q) {
  const lines = [
    `*WOW GOA quotation ${q.quote_no}${q.version > 1 ? ' (v' + q.version + ')' : ''}*`, q.title, '',
    `For: ${q.customer_name || 'you'}`,
    q.travel_from ? `Travel: ${fmtDate(q.travel_from)}${q.travel_to ? ' to ' + fmtDate(q.travel_to) : ''}` : '',
    q.adults || q.children ? `People: ${q.adults} adults${q.children ? ', ' + q.children + ' children' : ''}` : '', '',
    ...q.items.map((i) => `• ${i.description}: ${i.qty} x ${money(i.unit_price)} = ${money(i.amount)}`), '',
    `Subtotal: ${money(q.subtotal)}`,
    q.discount > 0 ? `Discount: -${money(q.discount)}` : '',
    q.tax_percent > 0 ? `GST ${q.tax_percent}%: ${money(q.tax_amount)}` : '',
    `*Total: ${money(q.total)}*`,
    `Valid until ${fmtDate(q.valid_until)}`,
    q.notes ? '\nIncluded:\n' + q.notes : '',
  ];
  return lines.filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n').trim();
}

/** Opens a printable copy in a new window (values escaped). */
function printQuote(q) {
  const rows = q.items.map((i) => `<tr><td>${esc(i.description)}</td><td class="r">${esc(i.qty)}</td><td class="r">${esc(money(i.unit_price))}</td><td class="r">${esc(money(i.amount))}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(q.quote_no)}</title><style>
body{font:14px/1.5 Arial,sans-serif;color:#111;margin:32px}h1{font-size:22px;margin:0}table{width:100%;border-collapse:collapse;margin:16px 0}
th,td{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left}.r{text-align:right}.tot td{border:0}.big{font-size:18px;font-weight:bold}
.muted{color:#555}.top{display:flex;justify-content:space-between;gap:16px;border-bottom:3px solid #FF6333;padding-bottom:12px}pre{white-space:pre-wrap;font:inherit}
</style></head><body><div class="top"><div><h1>WOW GOA</h1><div class="muted">Quotation</div></div><div class="r"><b>${esc(q.quote_no)}${q.version > 1 ? ' v' + esc(q.version) : ''}</b><br>
<span class="muted">Date ${esc(fmtDate(q.sent_at || q.created_at))}<br>Valid until ${esc(fmtDate(q.valid_until))}</span></div></div>
<p><b>${esc(q.title)}</b><br>For: ${esc(q.customer_name)}${q.customer_phone ? ' · ' + esc(q.customer_phone) : ''}${q.customer_email ? ' · ' + esc(q.customer_email) : ''}<br>
${q.travel_from ? 'Travel: ' + esc(fmtDate(q.travel_from)) + (q.travel_to ? ' to ' + esc(fmtDate(q.travel_to)) : '') + '<br>' : ''}${q.adults || q.children ? 'People: ' + esc(q.adults) + ' adults' + (q.children ? ', ' + esc(q.children) + ' children' : '') : ''}</p>
<table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody>
<tbody class="tot"><tr><td colspan="3" class="r">Subtotal</td><td class="r">${esc(money(q.subtotal))}</td></tr>
${q.discount > 0 ? `<tr><td colspan="3" class="r">Discount</td><td class="r">-${esc(money(q.discount))}</td></tr>` : ''}
${q.tax_percent > 0 ? `<tr><td colspan="3" class="r">GST ${esc(q.tax_percent)}%</td><td class="r">${esc(money(q.tax_amount))}</td></tr>` : ''}
<tr><td colspan="3" class="r big">Total</td><td class="r big">${esc(money(q.total))}</td></tr></tbody></table>
${q.notes ? `<p><b>Included</b></p><pre>${esc(q.notes)}</pre>` : ''}${q.terms ? `<p><b>Terms</b></p><pre class="muted">${esc(q.terms)}</pre>` : ''}
<p class="muted">Prepared by ${esc(q.created_by_name || 'WOW GOA')}</p><script>window.onload=function(){window.print()}<\/script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}

const emptyLine = () => ({ description: '', qty: 1, unit_price: '' });

/** Create or edit a draft. */
export function QuoteEditor({ lead, quote, onClose, onSaved }) {
  const act = useAction();
  const [f, setF] = useState(() => quote ? {
    title: quote.title, customer_name: quote.customer_name, customer_email: quote.customer_email, travel_from: quote.travel_from || '', travel_to: quote.travel_to || '',
    adults: quote.adults, children: quote.children, items: quote.items.map((i) => ({ description: i.description, qty: i.qty, unit_price: i.unit_price })),
    discount: quote.discount || '', tax_percent: quote.tax_percent, valid_until: quote.valid_until || '', notes: quote.notes, terms: quote.terms,
  } : {
    title: `Goa trip for ${lead?.name || 'you'}`, customer_name: lead?.name || '', customer_email: lead?.email || '', travel_from: '', travel_to: '',
    adults: 2, children: 0, items: [emptyLine()], discount: '', tax_percent: 5, valid_until: istDate(7), notes: '', terms: '',
  });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setLine = (i, k, v) => setF((s) => ({ ...s, items: s.items.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const subtotal = f.items.reduce((t, l) => t + num(l.qty) * num(l.unit_price), 0);
  const tax = Math.round((subtotal - num(f.discount)) * num(f.tax_percent)) / 100;
  const total = subtotal - num(f.discount) + tax;

  const save = async (e) => {
    e?.preventDefault();
    const body = { ...f, items: f.items.map((l) => ({ description: l.description, qty: num(l.qty), unit_price: num(l.unit_price) })) };
    const r = await act.run('sales_quote_save', quote ? { id: quote.id, ...body } : { lead_id: lead.id, ...body });
    if (r) onSaved(r.quote);
  };

  return (
    <Modal title={quote ? `Edit draft ${quote.quote_no}` : 'New quotation'} onClose={onClose} wide testid="quote-editor"
      footer={<>
        <span className="me-auto small">Total <strong data-testid="quote-editor-total">{fmtMoney(total)}</strong> <span className="text-muted">(checked again when saved)</span></span>
        <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
        <button type="submit" form="quote-form" className="btn btn-primary" disabled={act.busy} data-testid="quote-save">Save draft</button>
      </>}>
      <form id="quote-form" onSubmit={save}>
        <ErrorBox error={act.error} />
        <div className="row g-2 mb-2">
          <div className="col-12"><label className="form-label small mb-1" htmlFor="q-title">Title</label><input id="q-title" className="form-control" value={f.title} onChange={set('title')} maxLength={150} /></div>
          <div className="col-sm-6"><label className="form-label small mb-1" htmlFor="q-name">Customer name</label><input id="q-name" className="form-control" value={f.customer_name} onChange={set('customer_name')} maxLength={120} /></div>
          <div className="col-sm-6"><label className="form-label small mb-1" htmlFor="q-email">Customer email</label><input id="q-email" type="email" className="form-control" value={f.customer_email} onChange={set('customer_email')} /></div>
          <div className="col-6 col-sm-3"><label className="form-label small mb-1" htmlFor="q-from">Travel from</label><input id="q-from" type="date" className="form-control" value={f.travel_from} onChange={set('travel_from')} /></div>
          <div className="col-6 col-sm-3"><label className="form-label small mb-1" htmlFor="q-to">Travel to</label><input id="q-to" type="date" className="form-control" value={f.travel_to} onChange={set('travel_to')} /></div>
          <div className="col-6 col-sm-3"><label className="form-label small mb-1" htmlFor="q-adults">Adults</label><input id="q-adults" type="number" min="0" className="form-control" value={f.adults} onChange={set('adults')} /></div>
          <div className="col-6 col-sm-3"><label className="form-label small mb-1" htmlFor="q-children">Children</label><input id="q-children" type="number" min="0" className="form-control" value={f.children} onChange={set('children')} /></div>
        </div>

        <div className="small fw-semibold mb-1">Lines</div>
        <div className="d-grid gap-2 mb-2" data-testid="quote-lines">
          {f.items.map((l, i) => (
            <div key={i} className="d-grid gap-2 align-items-center" style={{ gridTemplateColumns: 'minmax(0,1fr) 70px 110px 36px' }} data-testid="quote-line">
              <input className="form-control" placeholder="Hotel 3 nights, taxi, activity…" aria-label={`Line ${i + 1} description`} value={l.description} onChange={(e) => setLine(i, 'description', e.target.value)} maxLength={200} data-testid="quote-line-desc" />
              <input className="form-control" type="number" min="1" step="1" aria-label={`Line ${i + 1} quantity`} value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} data-testid="quote-line-qty" />
              <input className="form-control" type="number" min="0" step="1" placeholder="Price" aria-label={`Line ${i + 1} price`} value={l.unit_price} onChange={(e) => setLine(i, 'unit_price', e.target.value)} data-testid="quote-line-price" />
              <button type="button" className="btn btn-light btn-sm" aria-label={`Remove line ${i + 1}`} disabled={f.items.length === 1} onClick={() => setF((s) => ({ ...s, items: s.items.filter((_, j) => j !== i) }))}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary mb-3" disabled={f.items.length >= 30} onClick={() => setF((s) => ({ ...s, items: [...s.items, emptyLine()] }))} data-testid="quote-add-line"><Plus size={14} /> Add line</button>

        <div className="row g-2 mb-2">
          <div className="col-6 col-sm-4"><label className="form-label small mb-1" htmlFor="q-discount">Discount (₹)</label><input id="q-discount" type="number" min="0" className="form-control" value={f.discount} onChange={set('discount')} data-testid="quote-discount" /></div>
          <div className="col-6 col-sm-4"><label className="form-label small mb-1" htmlFor="q-gst">GST</label>
            <select id="q-gst" className="form-select" value={f.tax_percent} onChange={set('tax_percent')} data-testid="quote-gst">{GST.map((g) => <option key={g} value={g}>{g}%</option>)}</select></div>
          <div className="col-12 col-sm-4"><label className="form-label small mb-1" htmlFor="q-valid">Valid until</label><input id="q-valid" type="date" className="form-control" value={f.valid_until} onChange={set('valid_until')} /></div>
        </div>
        <div className="small text-muted mb-2">Subtotal {fmtMoney(subtotal)}{num(f.discount) > 0 ? ` − discount ${fmtMoney(num(f.discount))}` : ''}{num(f.tax_percent) > 0 ? ` + GST ${fmtMoney(tax)}` : ''}</div>
        <label className="form-label small mb-1" htmlFor="q-notes">What is included (shown to the customer)</label>
        <textarea id="q-notes" className="form-control mb-2" rows={3} value={f.notes} onChange={set('notes')} maxLength={2000} />
        <label className="form-label small mb-1" htmlFor="q-terms">Terms (leave empty for the standard terms)</label>
        <textarea id="q-terms" className="form-control" rows={2} value={f.terms} onChange={set('terms')} maxLength={2000} />
      </form>
    </Modal>
  );
}

/** One quote: details, and the next step for it. */
export function QuoteView({ id, onClose, onChanged }) {
  const q = useSales('sales_quote_get', { id }, [id]);
  const act = useAction();
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const quote = q.data?.quote;
  const run = async (action, body) => { const r = await act.run(action, body); if (r) { setRejecting(false); onChanged?.(r.quote); if (r.quote.id !== id) onClose(r.quote.id); else q.reload(true); } return r; };
  const copy = async () => { try { await navigator.clipboard.writeText(quoteText(quote)); setNote('Copied: paste it into WhatsApp.'); } catch (e) { setNote('Could not copy. Select the text and copy it.'); } };

  if (editing && quote) return <QuoteEditor quote={quote} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); q.reload(true); onChanged?.(); }} />;
  return (
    <Modal title={quote ? `Quotation ${quote.quote_no}${quote.version > 1 ? ' v' + quote.version : ''}` : 'Quotation'} onClose={() => onClose()} wide testid="quote-view"
      footer={quote && <>
        <button type="button" className="btn btn-outline-secondary me-auto" onClick={() => { if (!printQuote(quote)) setNote('Allow pop-ups to print.'); }} data-testid="quote-print"><Printer size={15} /> Print</button>
        <button type="button" className="btn btn-outline-success" onClick={copy} data-testid="quote-copy"><CopyIcon size={15} /> Copy for WhatsApp</button>
        {quote.status === 'draft' && <button type="button" className="btn btn-outline-primary" onClick={() => setEditing(true)} data-testid="quote-edit"><Pencil size={15} /> Edit</button>}
        {quote.status === 'draft' && <button type="button" className="btn btn-primary" disabled={act.busy} onClick={() => run('sales_quote_send', { id })} data-testid="quote-send"><Send size={15} /> Mark as sent</button>}
        {quote.status === 'sent' && <button type="button" className="btn btn-success" disabled={act.busy} onClick={() => run('sales_quote_decide', { id, decision: 'accepted' })} data-testid="quote-accept"><Check size={15} /> Accepted</button>}
        {quote.status === 'sent' && <button type="button" className="btn btn-outline-danger" onClick={() => setRejecting(true)} data-testid="quote-reject"><XCircle size={15} /> Rejected</button>}
        {['sent', 'expired', 'rejected'].includes(quote.status) && <button type="button" className="btn btn-outline-primary" disabled={act.busy} onClick={() => run('sales_quote_revise', { id })} data-testid="quote-revise"><RefreshCw size={15} /> Revise</button>}
      </>}>
      <ErrorBox error={q.error || act.error} onRetry={q.error ? () => q.reload() : undefined} />
      {!quote && !q.error && <div className="text-muted small">Loading…</div>}
      {quote && (
        <div data-testid="quote-detail">
          {note && <div className="alert alert-info py-2 small">{note}</div>}
          <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
            <QuoteBadge status={quote.status} />
            <span className="small text-muted">Valid until {fmtDate(quote.valid_until)} · by {quote.created_by_name || '—'}{quote.sent_at ? ` · sent ${fmtDateTime(quote.sent_at)}` : ''}</span>
          </div>
          {quote.status === 'expired' && <div className="alert alert-warning py-2 small">Past its valid-until date. Revise it to send a new version.</div>}
          {quote.status === 'accepted' && <div className="alert alert-success py-2 small">Accepted. When the customer pays, open the lead and use <strong>Won / booked</strong> to link the booking; the sale counts from the booking.</div>}
          {quote.status === 'rejected' && <div className="alert alert-light border py-2 small">Rejected: {quote.reject_reason}</div>}
          {rejecting && (
            <div className="border rounded-3 p-2 mb-3 bg-light">
              <label className="form-label small fw-semibold mb-1" htmlFor="quote-reason">Why did the customer say no?</label>
              <input id="quote-reason" className="form-control mb-2" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} placeholder="Found cheaper, dates changed, not travelling…" data-testid="quote-reason" />
              <button type="button" className="btn btn-sm btn-danger" disabled={act.busy || !reason.trim()} onClick={() => run('sales_quote_decide', { id, decision: 'rejected', reason })} data-testid="quote-reject-save">Save</button>
              <button type="button" className="btn btn-sm btn-link" onClick={() => setRejecting(false)}>Cancel</button>
            </div>
          )}
          <div className="fw-semibold">{quote.title}</div>
          <div className="small text-muted mb-2">{quote.customer_name}{quote.customer_phone ? ' · ' + quote.customer_phone : ''}{quote.customer_email ? ' · ' + quote.customer_email : ''}
            {quote.travel_from ? ` · ${fmtDate(quote.travel_from)}${quote.travel_to ? ' to ' + fmtDate(quote.travel_to) : ''}` : ''}{quote.adults || quote.children ? ` · ${quote.adults} adults${quote.children ? ', ' + quote.children + ' children' : ''}` : ''}</div>
          <div className="table-responsive">
            <table className="table table-sm small align-middle">
              <thead><tr><th>Item</th><th className="text-end">Qty</th><th className="text-end">Price</th><th className="text-end">Amount</th></tr></thead>
              <tbody>{quote.items.map((i, k) => <tr key={k}><td>{i.description}</td><td className="text-end">{i.qty}</td><td className="text-end">{fmtMoney(i.unit_price)}</td><td className="text-end">{fmtMoney(i.amount)}</td></tr>)}</tbody>
              <tfoot>
                <tr><td colSpan={3} className="text-end">Subtotal</td><td className="text-end">{fmtMoney(quote.subtotal)}</td></tr>
                {quote.discount > 0 && <tr><td colSpan={3} className="text-end">Discount</td><td className="text-end">−{fmtMoney(quote.discount)}</td></tr>}
                {quote.tax_percent > 0 && <tr><td colSpan={3} className="text-end">GST {quote.tax_percent}%</td><td className="text-end">{fmtMoney(quote.tax_amount)}</td></tr>}
                <tr><td colSpan={3} className="text-end fw-bold">Total</td><td className="text-end fw-bold" data-testid="quote-total">{fmtMoney(quote.total)}</td></tr>
              </tfoot>
            </table>
          </div>
          {quote.notes && <div className="small mb-2"><div className="fw-semibold">Included</div><div style={{ whiteSpace: 'pre-wrap' }}>{quote.notes}</div></div>}
          <details className="small"><summary className="text-muted">Terms</summary><div style={{ whiteSpace: 'pre-wrap' }}>{quote.terms}</div></details>
        </div>
      )}
    </Modal>
  );
}

/** Quotes inside a lead's detail. */
export function LeadQuotes({ lead, open, onChanged }) {
  const list = useSales('sales_quote_list', { lead_id: lead.id }, [lead.id]);
  const [creating, setCreating] = useState(false);
  const [viewId, setViewId] = useState('');
  const quotes = list.data?.quotes || [];
  const changed = () => { list.reload(true); onChanged?.(); };
  return (
    <div className="border rounded-3 p-2 mb-3" data-testid="lead-quotes">
      <div className="d-flex align-items-center justify-content-between mb-1">
        <span className="small fw-semibold"><FileText size={13} /> Quotations</span>
        {open && <button type="button" className="btn btn-sm btn-outline-primary py-0" onClick={() => setCreating(true)} data-testid="quote-new"><Plus size={13} /> New quote</button>}
      </div>
      <ErrorBox error={list.error} />
      {quotes.length === 0 && !list.loading && <div className="small text-muted">No quotes yet.</div>}
      {quotes.map((q) => (
        <button type="button" key={q.id} className="btn btn-light btn-sm w-100 text-start d-flex flex-wrap justify-content-between gap-2 mb-1" onClick={() => setViewId(q.id)} data-testid="lead-quote-row">
          <span>{q.quote_no}{q.version > 1 ? ' v' + q.version : ''} · {fmtMoney(q.total)}</span>
          <span><QuoteBadge status={q.status} /></span>
        </button>
      ))}
      {creating && <QuoteEditor lead={lead} onClose={() => setCreating(false)} onSaved={(q) => { setCreating(false); changed(); setViewId(q.id); }} />}
      {viewId && <QuoteView id={viewId} onClose={(nextId) => { setViewId(nextId || ''); changed(); }} onChanged={changed} />}
    </div>
  );
}

/** Quotations page (menu). */
export function QuotesListView({ isHead }) {
  const [status, setStatus] = useState('all');
  const list = useSales('sales_quote_list', { status }, [status]);
  const [viewId, setViewId] = useState('');
  const quotes = list.data?.quotes || [];
  const s = list.data?.summary;
  return (
    <div data-testid="quotes-list">
      {s && (
        <div className="row g-2 mb-3">
          <Stat label="Quotes shown" value={s.count} testid="quotes-count" />
          <Stat label="Waiting for the customer" value={fmtMoney(s.open_value)} hint="Sent and still valid" testid="quotes-open" />
          <Stat label="Accepted" value={fmtMoney(s.accepted_value)} hint="Link the booking to count the sale" testid="quotes-accepted" />
        </div>
      )}
      <Card title={isHead ? 'Team quotations' : 'My quotations'} actions={
        <select className="form-select form-select-sm" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" data-testid="quotes-filter">
          {['all', 'draft', 'sent', 'expired', 'accepted', 'rejected', 'revised'].map((v) => <option key={v} value={v}>{v === 'all' ? 'All' : QUOTE_STATUS[v][0]}</option>)}
        </select>}>
        <ErrorBox error={list.error} onRetry={() => list.reload()} />
        {quotes.length === 0 && !list.loading && <Empty>No quotations here yet. Make one from a lead: open the lead, then "New quote".</Empty>}
        {quotes.length > 0 && (
          <div className="table-responsive">
            <table className="table table-sm small align-middle mb-0">
              <thead><tr><th>Quote</th><th>Customer</th>{isHead && <th>With</th>}<th className="text-end">Total</th><th>Valid until</th><th>Status</th></tr></thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id} role="button" onClick={() => setViewId(q.id)} data-testid="quote-row">
                    <td className="fw-semibold">{q.quote_no}{q.version > 1 ? ' v' + q.version : ''}</td>
                    <td>{q.lead_name || q.customer_name}</td>
                    {isHead && <td>{q.lead_owner_name || '—'}</td>}
                    <td className="text-end">{fmtMoney(q.total)}</td>
                    <td>{fmtDate(q.valid_until)}</td>
                    <td><QuoteBadge status={q.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {viewId && <QuoteView id={viewId} onClose={(nextId) => { setViewId(nextId || ''); list.reload(true); }} onChanged={() => list.reload(true)} />}
    </div>
  );
}

function Bars({ title, rows, withRate, testid }) {
  const max = Math.max(1, ...rows.map((r) => r.lost));
  return (
    <div className="col-lg-6">
      <Card title={title} testid={testid}>
        {rows.length === 0 ? <Empty>Nothing lost in this period.</Empty> : (
          <div className="d-grid gap-2">
            {rows.map((r) => (
              <div key={r.name} data-testid={`${testid}-row`}>
                <div className="d-flex justify-content-between gap-2 small flex-wrap">
                  <span className="fw-semibold">{r.name}</span>
                  <span>{r.lost} lost{withRate ? ` · ${r.won} won · win rate ${r.win_rate_pct === null ? '—' : r.win_rate_pct + '%'}` : ` · ${r.lost_share_pct}%`}</span>
                </div>
                <div className="progress mt-1" style={{ height: 8 }} role="progressbar" aria-label={`${r.name} lost`} aria-valuenow={r.lost} aria-valuemin="0" aria-valuemax={max}>
                  <div className="progress-bar bg-danger" style={{ width: `${(r.lost * 100) / max}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/** Lost Business page: Sales Head (department), executive (own), Admin (all). */
export function LostBusinessView() {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(istDate());
  const a = useSales('sales_lost_analysis', { period: 'custom', from, to }, [from, to]);
  const d = a.data;
  const T = d?.totals;
  return (
    <div data-testid="lost-business">
      <div className="d-flex flex-wrap gap-2 align-items-end mb-3">
        <div><label className="form-label small mb-1" htmlFor="lost-from">From</label><input id="lost-from" type="date" className="form-control" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="lost-from" /></div>
        <div><label className="form-label small mb-1" htmlFor="lost-to">To</label><input id="lost-to" type="date" className="form-control" value={to} onChange={(e) => setTo(e.target.value)} data-testid="lost-to" /></div>
        {d && <span className="small text-muted ms-auto">{d.scope === 'mine' ? 'Your leads' : d.scope === 'department' ? 'Your department' : 'All departments'} · leads closed {fmtDate(d.period.from)} to {fmtDate(d.period.to)}</span>}
      </div>
      <ErrorBox error={a.error} onRetry={() => a.reload()} />
      {T && (
        <>
          <div className="row g-2 mb-3">
            <Stat label="Leads closed" value={T.closed} hint={`${T.won} won · ${T.lost} lost`} testid="lost-closed" />
            <Stat label="Win rate" value={T.win_rate_pct === null ? '—' : `${T.win_rate_pct}%`} testid="lost-winrate" />
            <Stat label="Lost after a quote" value={T.lost_after_quote} hint={`Quotes worth ${fmtMoney(T.lost_quote_value)}`} tone={T.lost_after_quote ? 'danger' : ''} testid="lost-after-quote" />
            <Stat label="Lost before any quote" value={T.lost_before_quote} testid="lost-before-quote" />
          </div>
          <div className="row g-3 mb-3">
            <Bars title="Why leads were lost" rows={d.by_reason} testid="lost-by-reason" />
            <Bars title="By source" rows={d.by_source} withRate testid="lost-by-source" />
            <Bars title="By service" rows={d.by_service} withRate testid="lost-by-service" />
            {d.by_executive.length > 0 && <Bars title="By executive" rows={d.by_executive} withRate testid="lost-by-exec" />}
          </div>
          <Card title="Quotes the customer rejected" testid="lost-rejected">
            {d.rejected_quotes.length === 0 ? <Empty>No rejected quotes in this period.</Empty> : (
              <ul className="list-unstyled small mb-0">{d.rejected_quotes.map((r) => <li key={r.reason} className="d-flex justify-content-between border-bottom py-1"><span>{r.reason}</span><span>{r.count} · {fmtMoney(r.value)}</span></li>)}</ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
