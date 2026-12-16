import React, { useState, useEffect, useCallback } from 'react';
import { Phone, MessageCircle, Mail, Plus, Upload, Search, RefreshCw, X, CalendarClock, UserPlus, Link2, Clock, StickyNote, Headphones } from 'lucide-react';
import { salesApi } from '../../services/api';
import {
  STAGES, LOST_REASONS, SOURCES, StageBadge, ResponseBadge, ErrorBox, Empty, Modal, useSales, useAction,
  fmtDateTime, fmtAgo, fmtMoney, istInput, parseCsv, BRAND
} from './salesShared';
import { LeadQuotes } from './QuotesViews';

// Leads list + detail. view: all | mine | unassigned | overdue | followups | service | closed.

const CALL_RESULTS = [
  ['connected', 'Connected'], ['no_answer', 'No answer'], ['busy', 'Busy'], ['callback', 'Asked to call back'], ['wrong_number', 'Wrong number']
];
const ACTIVITY_LABEL = {
  call: 'Call', whatsapp: 'WhatsApp', email: 'Email', meeting: 'Meeting', note: 'Note', stage: 'Stage', assigned: 'Assigned',
  followup: 'Follow-up', booking: 'Booking', routed: 'New lead', created: 'Added', repeat_enquiry: 'Repeat enquiry', alert: 'Alert', task: 'Task', quote: 'Quote'
};

function waLink(phone, text) {
  const d = String(phone || '').replace(/\D/g, '').slice(-10);
  return `https://wa.me/91${d}?text=${encodeURIComponent(text)}`;
}

export default function LeadsView({ me, view: initialView = 'all', isHead, title }) {
  const [view, setView] = useState(initialView);
  const [stage, setStage] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('');
  const [openId, setOpenId] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showImport, setShowImport] = useState(false);
  useEffect(() => { setView(initialView); setStage(''); }, [initialView]);
  const list = useSales('sales_leads_list', { view, stage, q: query, owner_id: owner }, [view, stage, query, owner], 60000);
  const leads = list.data?.leads || [];
  const counts = list.data?.counts || {};
  const members = list.data?.members || [];

  const subViews = isHead
    ? [['all', 'All'], ['unassigned', 'Not assigned'], ['overdue', 'Late replies'], ['followups', 'Follow-ups due'], ['closed', 'Closed']]
    : [['mine', 'Open'], ['overdue', 'Late replies'], ['followups', 'Follow-ups due'], ['closed', 'Closed']];
  const showSub = ['all', 'mine', 'unassigned', 'overdue', 'followups', 'closed'].includes(initialView) && initialView !== 'service';

  return (
    <div data-testid="sales-leads">
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        {showSub && initialView !== 'followups' && (
          <div className="btn-group btn-group-sm flex-wrap" role="group">
            {subViews.map(([id, label]) => (
              <button key={id} type="button" className={`btn ${view === id ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => { setView(id); setStage(''); }} data-testid={`leads-view-${id}`}>{label}</button>
            ))}
          </div>
        )}
        <form className="d-flex gap-1 flex-grow-1" style={{ minWidth: 200, maxWidth: 360 }} onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
          <input className="form-control form-control-sm" placeholder="Search name, phone, service" value={q} onChange={(e) => setQ(e.target.value)} data-testid="leads-search" />
          <button className="btn btn-sm btn-outline-secondary" type="submit" aria-label="Search"><Search size={14} /></button>
        </form>
        <div className="ms-auto d-flex gap-2">
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => list.reload()} aria-label="Refresh"><RefreshCw size={14} /></button>
          {isHead && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setShowImport(true)} data-testid="leads-import-btn"><Upload size={14} /> Import</button>}
          <button type="button" className="btn btn-sm text-white" style={{ background: BRAND }} onClick={() => setShowAdd(true)} data-testid="leads-add-btn"><Plus size={14} /> Add {initialView === 'service' ? 'request' : 'lead'}</button>
        </div>
      </div>

      {view !== 'closed' && view !== 'followups' && view !== 'overdue' && (
        <div className="d-flex flex-wrap gap-1 mb-2" data-testid="leads-stage-tabs">
          <button type="button" className={`btn btn-sm ${stage === '' ? 'btn-secondary' : 'btn-light border'}`} onClick={() => setStage('')}>All stages</button>
          {STAGES.map((s) => (
            <button key={s.id} type="button" className={`btn btn-sm ${stage === s.id ? 'btn-secondary' : 'btn-light border'}`} onClick={() => setStage(s.id)}>
              {s.label} <span className="badge text-bg-light ms-1">{counts[s.id] || 0}</span>
            </button>
          ))}
        </div>
      )}

      <ErrorBox error={list.error} onRetry={() => list.reload()} />
      {list.loading && !list.data && <div className="text-muted small">Loading…</div>}
      {list.data && leads.length === 0 && <Empty>{view === 'followups' ? 'No follow-ups due today.' : view === 'overdue' ? 'No late replies. Good work!' : 'No leads here yet.'}</Empty>}
      {leads.length > 0 && (
        <div className="bg-white border rounded-3">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0 small">
              <thead className="table-light"><tr><th>Customer</th><th className="d-none d-md-table-cell">Service / source</th><th>Stage</th><th className="d-none d-lg-table-cell">{isHead ? 'With' : 'Reply'}</th><th className="d-none d-sm-table-cell">Follow-up</th><th className="d-none d-xl-table-cell">Came in</th></tr></thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id} role="button" onClick={() => setOpenId(l.id)} data-testid="lead-row">
                    <td><div className="fw-semibold">{l.name || 'Customer'}</div><div className="text-muted">{l.phone}</div><div className="d-lg-none mt-1"><ResponseBadge lead={l} /></div></td>
                    <td className="d-none d-md-table-cell"><div>{l.service || '—'}</div><div className="text-muted">{l.source}</div></td>
                    <td><StageBadge stage={l.stage} service={l.lead_type === 'service'} /></td>
                    <td className="d-none d-lg-table-cell">{isHead && <div>{l.owner_name || <span className="text-muted">Nobody</span>}</div>}<ResponseBadge lead={l} /></td>
                    <td className="d-none d-sm-table-cell">{l.next_followup_at ? <span className={new Date(l.next_followup_at.replace(' ', 'T') + 'Z') < new Date() ? 'text-danger fw-semibold' : ''}>{fmtDateTime(l.next_followup_at)}</span> : <span className="text-muted">—</span>}</td>
                    <td className="d-none d-xl-table-cell text-muted">{fmtAgo(l.routed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.data.total > leads.length && <div className="text-muted small p-2">Showing {leads.length} of {list.data.total}. Use search to narrow down.</div>}
        </div>
      )}

      {openId && <LeadDetail id={openId} me={me} isHead={isHead} onClose={() => setOpenId(null)} onChanged={() => list.reload(true)} />}
      {showAdd && <AddLeadModal isHead={isHead} service={initialView === 'service'} onClose={() => setShowAdd(false)} onDone={(id) => { setShowAdd(false); list.reload(); if (id) setOpenId(id); }} />}
      {showImport && <ImportModal onClose={() => setShowImport(false)} onDone={() => { list.reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function LeadDetail({ id, me, isHead, onClose, onChanged }) {
  const detail = useSales('sales_lead_get', { id }, [id]);
  const act = useAction();
  const [callOpen, setCallOpen] = useState(false);
  const [panel, setPanel] = useState('');
  const d = detail.data;
  const lead = d?.lead;
  const isService = lead?.lead_type === 'service';
  const open = lead && ['new', 'assigned', 'contacted', 'interested', 'quote_sent'].includes(lead.stage);

  const done = async (action, body) => {
    const r = await act.run(action, body);
    if (r) { await detail.reload(true); onChanged(); setPanel(''); }
    return r;
  };
  const myName = me?.user?.name || 'WOW GOA';

  return (
    <Modal title={lead ? (lead.name || 'Customer') : 'Lead'} onClose={onClose} wide testid="lead-detail">
      <ErrorBox error={detail.error} onRetry={() => detail.reload()} />
      {!d && !detail.error && <div className="text-muted small">Loading…</div>}
      {lead && (
        <>
          <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
            <StageBadge stage={lead.stage} service={isService} />
            <ResponseBadge lead={lead} />
            {isService && <span className="badge text-bg-info"><Headphones size={11} /> Customer service</span>}
            <span className="small text-muted ms-auto">With: <strong>{lead.owner_name || 'nobody'}</strong></span>
          </div>
          <div className="small text-muted mb-3">{lead.phone}{lead.email ? ' · ' + lead.email : ''} · {lead.source}{lead.service ? ' · ' + lead.service : ''}</div>

          <ErrorBox error={act.error} />

          {/* Contact buttons log themselves */}
          <div className="d-flex flex-wrap gap-2 mb-3">
            <a className="btn btn-sm btn-success" href={`tel:${lead.phone}`} data-testid="lead-call"
              onClick={() => { act.run('sales_lead_activity', { id, type: 'call', outcome: 'dialled' }).then(() => detail.reload(true)); setCallOpen(true); }}><Phone size={14} /> Call</a>
            <a className="btn btn-sm text-white" style={{ background: '#25D366' }} target="_blank" rel="noreferrer" data-testid="lead-whatsapp"
              href={waLink(lead.phone, `Hello ${lead.name || ''}, this is ${myName} from WOW GOA about your ${lead.service || 'Goa trip'} enquiry.`)}
              onClick={() => done('sales_lead_activity', { id, type: 'whatsapp', outcome: 'sent' })}><MessageCircle size={14} /> WhatsApp</a>
            {lead.email && <a className="btn btn-sm btn-outline-secondary" href={`mailto:${lead.email}?subject=${encodeURIComponent('Your WOW GOA enquiry')}`} onClick={() => done('sales_lead_activity', { id, type: 'email', outcome: 'sent' })}><Mail size={14} /> Email</a>}
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPanel(panel === 'note' ? '' : 'note')} data-testid="lead-log-btn"><StickyNote size={14} /> Log / note</button>
            {open && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPanel(panel === 'followup' ? '' : 'followup')} data-testid="lead-followup-btn"><CalendarClock size={14} /> Follow-up</button>}
            {isHead && open && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPanel(panel === 'assign' ? '' : 'assign')} data-testid="lead-assign-btn"><UserPlus size={14} /> Assign</button>}
          </div>

          {callOpen && (
            <div className="border rounded-3 p-2 mb-3 bg-light" data-testid="call-result">
              <div className="small fw-semibold mb-2">How did the call go?</div>
              <div className="d-flex flex-wrap gap-1">
                {CALL_RESULTS.map(([v, l]) => <button key={v} type="button" className="btn btn-sm btn-outline-dark" disabled={act.busy} onClick={async () => { if (await done('sales_lead_activity', { id, type: 'call', outcome: v })) setCallOpen(false); }} data-testid={`call-${v}`}>{l}</button>)}
                <button type="button" className="btn btn-sm btn-link" onClick={() => setCallOpen(false)}>Later</button>
              </div>
            </div>
          )}

          {panel === 'note' && <NotePanel busy={act.busy} onSave={(b) => done('sales_lead_activity', { id, ...b })} onCancel={() => setPanel('')} />}
          {panel === 'followup' && <FollowupPanel lead={lead} busy={act.busy} onSave={(b) => done('sales_lead_followup', { id, ...b })} onCancel={() => setPanel('')} />}
          {panel === 'assign' && <AssignPanel lead={lead} members={d.members} busy={act.busy} onSave={(uid) => done('sales_lead_assign', { id, user_id: uid })} onCancel={() => setPanel('')} />}
          {panel === 'lost' && <LostPanel busy={act.busy} onSave={(b) => done('sales_lead_stage', { id, stage: 'lost', ...b })} onCancel={() => setPanel('')} />}
          {panel === 'won' && <WonPanel lead={lead} members={d.members} me={me} busy={act.busy} run={act.run} onDone={async () => { await detail.reload(true); onChanged(); setPanel(''); }} onCancel={() => setPanel('')} />}

          {/* Stage */}
          <div className="mb-3">
            <div className="small text-muted mb-1">Move to stage</div>
            <div className="d-flex flex-wrap gap-1" data-testid="lead-stage-buttons">
              {(open ? ['contacted', 'interested', 'quote_sent'] : []).filter((s) => s !== lead.stage).map((s) => (
                <button key={s} type="button" className="btn btn-sm btn-outline-primary" disabled={act.busy} onClick={() => done('sales_lead_stage', { id, stage: s })} data-testid={`stage-${s}`}>{STAGES.find((x) => x.id === s).label}</button>
              ))}
              {open && <button type="button" className="btn btn-sm btn-outline-success" onClick={() => setPanel('won')} data-testid="stage-won">{isService ? 'Resolved' : 'Won / booked'}</button>}
              {open && <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setPanel('lost')} data-testid="stage-lost">{isService ? 'Close' : 'Lost'}</button>}
              {!open && isHead && <button type="button" className="btn btn-sm btn-outline-secondary" disabled={act.busy} onClick={() => done('sales_lead_stage', { id, stage: 'contacted' })} data-testid="stage-reopen">Reopen</button>}
              {!open && !isHead && <span className="small text-muted">Closed. Your Sales Head can reopen it.</span>}
            </div>
          </div>

          {lead.next_followup_at && (
            <div className="alert alert-info py-2 small d-flex align-items-center gap-2"><Clock size={14} /> Follow-up {fmtDateTime(lead.next_followup_at)}{lead.followup_note ? ': ' + lead.followup_note : ''}</div>
          )}
          {lead.stage === 'lost' && lead.lost_reason && <div className="alert alert-light border py-2 small">Lost: {lead.lost_reason}</div>}
          {d.booking && (
            <div className="border rounded-3 p-2 mb-3 small" data-testid="lead-booking">
              <div className="fw-semibold"><Link2 size={13} /> Booking {d.booking.id} · {d.booking.item || d.booking.type}</div>
              <div>{fmtMoney(d.booking.total_amount)} · revenue {fmtMoney(d.booking.revenue)} · {d.booking.status}{d.booking.cancelled ? ' (cancelled)' : ''}</div>
              <div className="text-muted">Sold by {d.booking.sold_by_name || '—'}{d.booking.assist_name ? ` · helped by ${d.booking.assist_name}` : ''}</div>
              {isHead && <button type="button" className="btn btn-link btn-sm px-0 text-danger" onClick={() => { if (window.confirm('Remove this booking credit and reopen the lead?')) done('sales_lead_unlink_booking', { lead_id: id }); }}>Remove credit</button>}
            </div>
          )}
          {!d.booking && lead.stage === 'won' && lead.won_value && <div className="small mb-3">Sale value {fmtMoney(lead.won_value)} (no booking linked)</div>}
          {!isService && <LeadQuotes lead={lead} open={open} onChanged={() => { detail.reload(true); onChanged(); }} />}

          <div className="row g-2 small mb-3">
            {lead.budget && <div className="col-6"><span className="text-muted">Budget:</span> {lead.budget}</div>}
            {lead.pax && <div className="col-6"><span className="text-muted">People:</span> {lead.pax}</div>}
            <div className="col-6"><span className="text-muted">Came in:</span> {fmtDateTime(lead.routed_at)}</div>
            {lead.notes && <div className="col-12"><span className="text-muted">Customer's message:</span> <span style={{ whiteSpace: 'pre-wrap' }}>{lead.notes}</span></div>}
          </div>
          <div className="d-flex justify-content-end mb-2">
            <button type="button" className="btn btn-link btn-sm px-0" onClick={() => done('sales_lead_type', { id, lead_type: isService ? 'sale' : 'service' })}>{isService ? 'This is a sales lead' : 'This is a customer service request'}</button>
          </div>

          {d.repeat_enquiries?.length > 0 && (
            <div className="small mb-3"><span className="text-muted">Repeat enquiries merged here:</span> {d.repeat_enquiries.map((r) => `${r.source} (${r.service || '—'})`).join(', ')}</div>
          )}

          <div className="small fw-semibold mb-2">History</div>
          <ul className="list-unstyled small mb-0" data-testid="lead-timeline">
            {d.activities.map((a) => (
              <li key={a.id} className="border-start border-2 ps-2 pb-2 ms-1">
                <div><strong>{ACTIVITY_LABEL[a.type] || a.type}</strong>{a.outcome && !['sent', 'manual', 'auto', 'set'].includes(a.outcome) ? ` · ${a.outcome.replace('_', ' ')}` : ''} <span className="text-muted">· {fmtDateTime(a.created_at)}{a.user_name ? ' · ' + a.user_name : ''}</span></div>
                {a.notes && <div className="text-muted" style={{ whiteSpace: 'pre-wrap' }}>{a.notes}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

function NotePanel({ busy, onSave, onCancel }) {
  const [type, setType] = useState('note');
  const [outcome, setOutcome] = useState('connected');
  const [notes, setNotes] = useState('');
  return (
    <div className="border rounded-3 p-2 mb-3 bg-light" data-testid="note-panel">
      <div className="d-flex gap-2 mb-2 flex-wrap">
        <select className="form-select form-select-sm w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
          <option value="note">Note</option><option value="call">Call</option><option value="whatsapp">WhatsApp</option><option value="email">Email</option><option value="meeting">Meeting</option>
        </select>
        {type === 'call' && <select className="form-select form-select-sm w-auto" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Call result">{CALL_RESULTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
      </div>
      <textarea className="form-control form-control-sm mb-2" rows={2} placeholder="What happened / what the customer said" value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="note-text" />
      <div className="d-flex gap-2"><button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onSave({ type, outcome: type === 'call' ? outcome : 'done', notes })} data-testid="note-save">Save</button><button type="button" className="btn btn-sm btn-link" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

function FollowupPanel({ lead, busy, onSave, onCancel }) {
  const [at, setAt] = useState(istInput(24 * 60));
  const [note, setNote] = useState(lead.followup_note || '');
  return (
    <div className="border rounded-3 p-2 mb-3 bg-light" data-testid="followup-panel">
      <div className="d-flex flex-wrap gap-1 mb-2">
        {[['In 2 hours', 120], ['Tomorrow', 24 * 60], ['In 3 days', 3 * 24 * 60]].map(([l, m]) => <button key={l} type="button" className="btn btn-sm btn-light border" onClick={() => setAt(istInput(m))}>{l}</button>)}
      </div>
      <input type="datetime-local" className="form-control form-control-sm mb-2" value={at} onChange={(e) => setAt(e.target.value)} data-testid="followup-at" />
      <input className="form-control form-control-sm mb-2" placeholder="What to do (e.g. send the hotel options)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="d-flex gap-2">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onSave({ at, note })} data-testid="followup-save">Save follow-up</button>
        {lead.next_followup_at && <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => onSave({ clear: true })}>Remove</button>}
        <button type="button" className="btn btn-sm btn-link" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function AssignPanel({ lead, members, busy, onSave, onCancel }) {
  const [uid, setUid] = useState('auto');
  return (
    <div className="border rounded-3 p-2 mb-3 bg-light" data-testid="assign-panel">
      <select className="form-select form-select-sm mb-2" value={uid} onChange={(e) => setUid(e.target.value)} data-testid="assign-select">
        <option value="auto">Next available executive (automatic)</option>
        {members.filter((m) => m.id !== lead.owner_id).map((m) => <option key={m.id} value={m.id}>{m.name}{m.role === 'sales_head' ? ' (Sales Head)' : ''}{m.is_available === false ? ' · not available' : ''}</option>)}
      </select>
      <div className="d-flex gap-2"><button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onSave(uid)} data-testid="assign-save">Assign</button><button type="button" className="btn btn-sm btn-link" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

function LostPanel({ busy, onSave, onCancel }) {
  const [reason, setReason] = useState('');
  return (
    <div className="border rounded-3 p-2 mb-3 bg-light" data-testid="lost-panel">
      <div className="d-flex flex-wrap gap-1 mb-2">{LOST_REASONS.map((r) => <button key={r} type="button" className={`btn btn-sm ${reason === r ? 'btn-dark' : 'btn-light border'}`} onClick={() => setReason(r)}>{r}</button>)}</div>
      <input className="form-control form-control-sm mb-2" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="lost-reason" />
      <div className="d-flex gap-2"><button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => onSave({ lost_reason: reason })} data-testid="lost-save">Mark as lost</button><button type="button" className="btn btn-sm btn-link" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

function WonPanel({ lead, members, me, busy, run, onDone, onCancel }) {
  const [cands, setCands] = useState(null);
  const [bookingId, setBookingId] = useState('');
  const [assist, setAssist] = useState('');
  const [value, setValue] = useState('');
  const [err, setErr] = useState('');
  const isHead = me?.user?.role === 'sales_head';
  const load = useCallback(async (bid) => {
    setErr('');
    try { const r = await salesApi('sales_booking_candidates', { lead_id: lead.id, booking_id: bid || '' }); setCands(r.bookings || []); } catch (e) { setErr(e.message); setCands([]); }
  }, [lead.id]);
  useEffect(() => { load(''); }, [load]);
  const link = async (bid) => { const r = await run('sales_lead_link_booking', { lead_id: lead.id, booking_id: bid, assist_user_id: assist }); if (r) onDone(); };
  const helpers = members.filter((m) => m.id !== (lead.owner_id || me?.user?.id));
  return (
    <div className="border rounded-3 p-2 mb-3 bg-light" data-testid="won-panel">
      <div className="small fw-semibold mb-1">Link the booking (gives you the credit)</div>
      <div className="small text-muted mb-2">Bookings with the customer's mobile number:</div>
      {err && <div className="text-danger small mb-1">{err}</div>}
      {cands === null && <div className="small text-muted">Looking…</div>}
      {cands && cands.length === 0 && <div className="small text-muted mb-2">No booking with this mobile number yet.</div>}
      {cands && cands.map((b) => (
        <div key={b.id} className="d-flex align-items-center gap-2 border-bottom py-1 small" data-testid="booking-candidate">
          <div className="flex-grow-1"><strong>{b.id}</strong> · {b.item || b.type} · {fmtMoney(b.total_amount)} · {fmtDateTime(b.created_at)}{b.sold_by_name ? <span className="text-warning"> · credited to {b.sold_by_name}</span> : ''}{b.cancelled ? ' · cancelled' : ''}</div>
          <button type="button" className="btn btn-sm btn-success py-0" disabled={busy} onClick={() => link(b.id)} data-testid="booking-link">Link</button>
        </div>
      ))}
      {helpers.length > 0 && (
        <div className="mt-2"><label className="small text-muted">Helped by (optional, shown separately)</label>
          <select className="form-select form-select-sm" value={assist} onChange={(e) => setAssist(e.target.value)} data-testid="booking-assist"><option value="">Nobody</option>{helpers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        </div>
      )}
      {isHead && (
        <div className="d-flex gap-1 mt-2"><input className="form-control form-control-sm" placeholder="Or find by booking ID" value={bookingId} onChange={(e) => setBookingId(e.target.value)} /><button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => load(bookingId)}>Find</button></div>
      )}
      <div className="small fw-semibold mt-3 mb-1">No booking in the system yet?</div>
      <div className="d-flex gap-1">
        <input type="number" min="1" className="form-control form-control-sm" placeholder="Sale value in ₹" value={value} onChange={(e) => setValue(e.target.value)} data-testid="won-value" />
        <button type="button" className="btn btn-sm btn-outline-success" disabled={busy} onClick={async () => { const r = await run('sales_lead_stage', { id: lead.id, stage: 'won', won_value: value }); if (r) onDone(); }} data-testid="won-save">Mark as won</button>
      </div>
      <button type="button" className="btn btn-sm btn-link px-0 mt-1" onClick={onCancel}>Cancel</button>
    </div>
  );
}

// ---------------------------------------------------------------------------

function AddLeadModal({ isHead, service, onClose, onDone }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', service: '', source: 'Phone call', budget: '', pax: '', notes: '', lead_type: service ? 'service' : 'sale', assign_to: isHead ? 'auto' : '' });
  const act = useAction();
  const [existing, setExisting] = useState(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setExisting(null);
    try {
      const r = await salesApi('sales_lead_create', f);
      onDone(r.id);
    } catch (e) {
      if (e.status === 409) setExisting(e.message); else act.setError(e.message);
    }
  };
  return (
    <Modal title={service ? 'Add customer service request' : 'Add lead'} onClose={onClose} testid="add-lead-modal"
      footer={<><button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={save} data-testid="add-lead-save">Save</button></>}>
      <ErrorBox error={act.error} />
      {existing && <div className="alert alert-warning py-2 small" data-testid="add-lead-duplicate">{existing}</div>}
      <div className="row g-2">
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Customer name</label><input className="form-control form-control-sm" value={f.name} onChange={set('name')} data-testid="add-lead-name" /></div>
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Mobile</label><input className="form-control form-control-sm" inputMode="tel" value={f.phone} onChange={set('phone')} data-testid="add-lead-phone" /></div>
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Email (optional)</label><input type="email" className="form-control form-control-sm" value={f.email} onChange={set('email')} /></div>
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Came from</label><select className="form-select form-select-sm" value={f.source} onChange={set('source')}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select></div>
        <div className="col-12 col-sm-6"><label className="form-label small mb-0">Service</label><input className="form-control form-control-sm" placeholder="Package, hotel, cab…" value={f.service} onChange={set('service')} /></div>
        <div className="col-6 col-sm-3"><label className="form-label small mb-0">Budget</label><input className="form-control form-control-sm" value={f.budget} onChange={set('budget')} /></div>
        <div className="col-6 col-sm-3"><label className="form-label small mb-0">People</label><input className="form-control form-control-sm" value={f.pax} onChange={set('pax')} /></div>
        <div className="col-12"><label className="form-label small mb-0">Notes</label><textarea className="form-control form-control-sm" rows={2} value={f.notes} onChange={set('notes')} /></div>
        {isHead && (
          <div className="col-12"><label className="form-label small mb-0">Give to</label>
            <select className="form-select form-select-sm" value={f.assign_to} onChange={set('assign_to')}><option value="auto">Next available executive</option><option value="">Nobody yet</option></select>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ImportModal({ onClose, onDone }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [auto, setAuto] = useState(true);
  const [result, setResult] = useState(null);
  const act = useAction();
  const read = (e) => {
    setErr(''); setResult(null);
    const file = e.target.files && e.target.files[0]; if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      const data = parseCsv(String(r.result || ''));
      if (data.length < 2) { setErr('The file needs a header row and at least one lead.'); setRows(null); return; }
      const head = data[0].map((h) => h.trim().toLowerCase());
      const col = (...names) => head.findIndex((h) => names.includes(h));
      const iName = col('name', 'customer', 'customer name', 'full name'), iPhone = col('phone', 'mobile', 'mobile number', 'phone number', 'whatsapp');
      if (iName < 0 || iPhone < 0) { setErr('The header row must have "name" and "phone" (or "mobile") columns.'); setRows(null); return; }
      const iEmail = col('email', 'e-mail'), iSvc = col('service', 'interest', 'product'), iSrc = col('source', 'came from'), iNotes = col('notes', 'note', 'message', 'remarks');
      setRows(data.slice(1).map((c) => ({ name: c[iName] || '', phone: c[iPhone] || '', email: iEmail >= 0 ? c[iEmail] : '', service: iSvc >= 0 ? c[iSvc] : '', source: iSrc >= 0 ? c[iSrc] : '', notes: iNotes >= 0 ? c[iNotes] : '' })));
    };
    r.readAsText(file);
  };
  const go = async () => { const r = await act.run('sales_leads_import', { rows, assign: auto ? 'auto' : 'none' }); if (r) { setResult(r); onDone(); } };
  return (
    <Modal title="Import leads from a CSV file" onClose={onClose} testid="import-modal"
      footer={result ? <button type="button" className="btn btn-primary" onClick={onClose}>Close</button> : <><button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!rows || act.busy} onClick={go} data-testid="import-go">Import {rows ? rows.length : ''} leads</button></>}>
      <p className="small text-muted">Columns: <code>name</code>, <code>phone</code> (needed) and optional <code>email</code>, <code>service</code>, <code>source</code>, <code>notes</code>. Excel: File → Save as → CSV. Customers who already have an open lead are skipped.</p>
      <input type="file" accept=".csv,text/csv" className="form-control form-control-sm mb-2" onChange={read} data-testid="import-file" />
      {err && <div className="text-danger small">{err}</div>}
      <ErrorBox error={act.error} />
      {rows && !result && <div className="small mb-2">{rows.length} rows read. First: {rows[0].name} · {rows[0].phone}</div>}
      {!result && <div className="form-check small"><input id="imp-auto" type="checkbox" className="form-check-input" checked={auto} onChange={(e) => setAuto(e.target.checked)} /><label htmlFor="imp-auto" className="form-check-label">Share the new leads among available executives</label></div>}
      {result && <div className="alert alert-success small mb-0" data-testid="import-result">Added {result.added}. Skipped {result.duplicates} already open. {result.errors?.length ? `${result.errors.length} rows had problems: ${result.errors.slice(0, 5).join('; ')}` : ''}</div>}
    </Modal>
  );
}
