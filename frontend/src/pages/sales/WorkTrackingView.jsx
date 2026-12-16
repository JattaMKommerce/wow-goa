import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card, ErrorBox, Empty, useSales, fmtDateTime, istDate, firstDayOfMonth } from './salesShared';

// Part 5: work tracking.
//   Executive: "My Work" (own boxes, lists, timeline).
//   Sales Head: "Team Work" (a row per person: own work + each executive; click -> their lists + timeline).
//   Super Admin / Admin: "Head Work" (a row per Head; click -> Head + team; click -> person).
// The server refuses anything outside the caller's team (403).

const BOXES = [['done', 'Done', 'success'], ['doing', 'Doing', 'primary'], ['todo', 'To do', 'secondary'], ['overdue', 'Overdue', 'danger']];
const PRIO = { low: 'Low', normal: 'Medium', high: 'High' };
const TYPE_LABEL = { call: 'Call', whatsapp: 'WhatsApp', email: 'Email', meeting: 'Meeting', note: 'Note', stage: 'Stage change', followup: 'Follow-up', task: 'Task', task_created: 'Task created', task_done: 'Task done', task_note: 'Task note', task_status: 'Task status', booking_assigned: 'Booking assigned', supplier_cost: 'Supplier cost', vendor_send: 'Vendor send', payment_verified: 'Payment verified', visit: 'Field visit' };

function Filters({ f, setF, showStatus }) {
  return (
    <div className="d-flex flex-wrap gap-2 align-items-center small mb-3">
      <input type="date" className="form-control form-control-sm w-auto" value={f.from} max={f.to} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" />
      <span>to</span>
      <input type="date" className="form-control form-control-sm w-auto" value={f.to} max={istDate()} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
      <select className="form-select form-select-sm w-auto" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} aria-label="Priority" data-testid="wt-priority">
        <option value="">All priorities</option>{Object.entries(PRIO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {showStatus && (
        <select className="form-select form-select-sm w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status" data-testid="wt-status">
          <option value="">All statuses</option>{BOXES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      )}
    </div>
  );
}

function BoxRow({ boxes, testid }) {
  return (
    <div className="d-flex flex-wrap gap-2 mb-3" data-testid={testid}>
      {BOXES.map(([k, l, tone]) => <div key={k} className="border rounded-3 px-3 py-2 bg-white" style={{ minWidth: 100 }}><div className="text-muted small">{l}</div><div className={`fs-5 fw-bold text-${tone}`} data-testid={`${testid}-${k}`}>{boxes[k]}</div></div>)}
    </div>
  );
}

function Person({ userId, f }) {
  const body = { user_id: userId || '', from: f.from, to: f.to, priority: f.priority, status: f.status };
  const r = useSales('sales_wt_person', body, [JSON.stringify(body)]);
  const d = r.data;
  return (
    <div data-testid="wt-person">
      <ErrorBox error={r.error} />
      {d && (
        <>
          <div className="small fw-semibold mb-2">{d.person.name} <span className="text-muted fw-normal">({d.person.role === 'sales_head' ? 'Sales Head' : 'Executive'})</span></div>
          <BoxRow boxes={d.boxes} testid="wt-boxes" />
          <div className="row g-3">
            <div className="col-lg-7">
              {BOXES.map(([k, l, tone]) => d.lists[k].length > 0 && (
                <div key={k} className="mb-3" data-testid={`wt-list-${k}`}>
                  <div className={`small fw-semibold text-${tone} mb-1`}>{l} ({d.lists[k].length})</div>
                  {d.lists[k].map((t) => (
                    <div key={t.id} className="border rounded-3 p-2 mb-1 small">
                      <div className="d-flex gap-2"><strong className="flex-grow-1">{t.title}</strong><span className="badge text-bg-light border">{PRIO[t.priority] || t.priority}</span></div>
                      <div className="text-muted">{t.created_by !== t.assigned_to ? `From ${t.created_name} · ` : ''}{t.due_at ? `due ${fmtDateTime(t.due_at)}` : 'no due date'}{t.completed_at ? ` · done ${fmtDateTime(t.completed_at)}` : ''}{t.booking_id ? ` · booking ${t.booking_id}` : ''}</div>
                      {t.progress_note && <div><span className="text-muted">Note:</span> {t.progress_note}</div>}
                      {t.completion_note && <div><span className="text-muted">Done note:</span> {t.completion_note}</div>}
                    </div>
                  ))}
                </div>
              ))}
              {BOXES.every(([k]) => d.lists[k].length === 0) && <Empty>No tasks for these filters.</Empty>}
            </div>
            <div className="col-lg-5">
              <div className="small fw-semibold mb-1">Activity timeline</div>
              {d.timeline.length === 0 ? <div className="small text-muted">No activity in these dates.</div> : (
                <ul className="list-unstyled small mb-0" data-testid="wt-timeline" style={{ maxHeight: 480, overflow: 'auto' }}>{d.timeline.map((a, i) => (
                  <li key={i} className="border-bottom py-1"><span className="fw-semibold">{TYPE_LABEL[a.type] || a.type}</span>{a.outcome ? <span className="text-muted"> ({String(a.outcome).replace(/_/g, ' ')})</span> : null}{a.notes ? `: ${a.notes}` : ''}
                    <div className="text-muted">{fmtDateTime(a.at)}{a.booking_id ? ` · booking ${a.booking_id}` : a.lead_id ? ` · lead ${a.lead_id}` : ''}</div></li>
                ))}</ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function People({ headId, f, onPick, onHead }) {
  const body = { head_id: headId || '', from: f.from, to: f.to, priority: f.priority };
  const r = useSales('sales_wt_people', body, [JSON.stringify(body)]);
  const d = r.data;
  return (
    <div data-testid="wt-people">
      <ErrorBox error={r.error} />
      {d?.note && <div className="alert alert-light border small py-2" data-testid="wt-execs-off">{d.note}</div>}
      {d && (d.rows.length === 0 ? <Empty>No one here yet.</Empty> : (
        <div className="table-responsive">
          <table className="table table-sm table-hover small align-middle">
            <thead className="table-light"><tr><th>{d.level === 'heads' ? 'Sales Head' : 'Person'}</th>{BOXES.map(([k, l]) => <th key={k} className="text-end">{l}</th>)}<th className="text-end">Activities</th></tr></thead>
            <tbody>{d.rows.map((row) => (
              <tr key={row.id} style={{ cursor: 'pointer' }} onClick={() => (d.level === 'heads' ? onHead(row) : onPick(row))} data-testid={`wt-row-${row.id}`}>
                <td className="text-primary">{row.name}{row.department ? <span className="text-muted"> · {row.department}</span> : null} <ChevronRight size={12} /></td>
                {BOXES.map(([k, , tone]) => <td key={k} className={`text-end ${k === 'overdue' && row.boxes[k] > 0 ? 'text-danger fw-bold' : ''}`}><span className={k === 'overdue' ? '' : `text-${tone}`}>{row.boxes[k]}</span></td>)}
                <td className="text-end">{row.activities}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/** mode: 'mine' (executive), 'team' (Sales Head), 'heads' (Super Admin / Admin). */
export default function WorkTrackingView({ mode }) {
  const [f, setF] = useState({ from: firstDayOfMonth(), to: istDate(), priority: '', status: '' });
  const [head, setHead] = useState(null);     // Super Admin: chosen Head
  const [person, setPerson] = useState(null); // chosen person
  const title = mode === 'mine' ? 'My Work' : mode === 'team' ? 'Team Work' : 'Head Work';
  const crumbs = [];
  if (mode !== 'mine') crumbs.push({ label: title, onClick: () => { setHead(null); setPerson(null); } });
  if (head) crumbs.push({ label: head.name, onClick: () => setPerson(null) });
  if (person) crumbs.push({ label: person.name });
  return (
    <Card title={title} testid={`wt-${mode}`}>
      {crumbs.length > 1 && (
        <nav className="small mb-2" data-testid="wt-breadcrumb">{crumbs.map((c, i) => (
          <span key={i}>{i > 0 && <ChevronRight size={12} className="mx-1 text-muted" />}{i < crumbs.length - 1 ? <button type="button" className="btn btn-link btn-sm p-0" onClick={c.onClick}>{c.label}</button> : <strong>{c.label}</strong>}</span>
        ))}</nav>
      )}
      <Filters f={f} setF={setF} showStatus={mode === 'mine' || !!person} />
      {mode === 'mine' && <Person f={f} />}
      {mode !== 'mine' && person && <Person userId={person.id} f={f} />}
      {mode === 'team' && !person && <People f={f} onPick={setPerson} />}
      {mode === 'heads' && !person && !head && <People f={f} onHead={setHead} onPick={setPerson} />}
      {mode === 'heads' && !person && head && <People headId={head.id} f={f} onPick={setPerson} />}
    </Card>
  );
}
