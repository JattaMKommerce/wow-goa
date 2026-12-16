import React, { useState } from 'react';
import { RefreshCw, Download, AlertTriangle } from 'lucide-react';
import {
  Card, Stat, ErrorBox, Empty, useSales, useAction, fmtMoney, fmtMinutes, fmtDateTime, fmtDate, istDate, firstDayOfMonth,
  ResponseBadge, StageBadge, STAGES, downloadCsv
} from './salesShared';

// Dashboard, bookings, performance, MIS and settings for the /sales portal.

export function DashboardView({ me, isHead, onOpen, showLeads = true }) {
  const dash = useSales('sales_dashboard', {}, [], 60000);
  const d = dash.data;
  const u = me.user || {};
  const c = d?.counts || {};
  return (
    <div data-testid="sales-dashboard">
      <div className="bg-white rounded-3 border p-3 p-md-4 mb-3 d-flex flex-wrap align-items-center gap-2">
        <div className="flex-grow-1">
          <div className="text-muted small">Welcome</div>
          <h2 className="h4 fw-bold mb-1" data-testid="sales-welcome-name">{u.name || u.username}</h2>
          <div className="d-flex flex-wrap gap-2 align-items-center small">
            <span className="badge" style={{ background: '#fff1ec', color: '#FF6333' }} data-testid="sales-role-badge">{isHead ? 'Sales Head' : 'Sales Executive'}</span>
            {me.department && <span className="text-muted">{me.department.name}</span>}
            {!isHead && me.head && <span className="text-muted">· Sales Head: {me.head.name}</span>}
            {d && <span className="text-muted">· Working hours {d.settings.work_start}–{d.settings.work_end}{showLeads ? ` · first reply within ${d.settings.first_response_minutes} min` : ''}</span>}
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => dash.reload()} aria-label="Refresh"><RefreshCw size={14} /></button>
      </div>
      <ErrorBox error={dash.error} onRetry={() => dash.reload()} />
      {!d && !dash.error && <div className="text-muted small">Loading…</div>}
      {d && !showLeads && (
        <>
          <div className="alert alert-info py-2 small" data-testid="dash-leads-moved">
            Online Sales now means direct bookings made on the website. Enquiries and leads have moved to Offline Sales.
            The new booking dashboard is coming in the next update.
          </div>
          <div className="row g-3 mb-3" data-testid="dash-stats">
            <Stat label={isHead ? 'Open tasks (team)' : 'My open tasks'} value={c.tasks_open} hint={isHead && c.tasks_to_review ? `${c.tasks_to_review} to review` : ''} />
            {isHead && <Stat label="Work reports to review" value={c.reports_waiting} />}
          </div>
          {!isHead && <div className="small">Work report today: <strong>{d.my_report_today || 'not sent yet'}</strong> <button type="button" className="btn btn-link btn-sm p-0 ms-1" onClick={() => onOpen('work_reports')}>Open</button></div>}
        </>
      )}
      {d && showLeads && (
        <>
          {c.alert > 0 && (
            <div className="alert alert-danger d-flex align-items-center gap-2 py-2" role="alert" data-testid="dash-alert">
              <AlertTriangle size={18} /> <div className="flex-grow-1">{c.alert} lead{c.alert > 1 ? 's are' : ' is'} waiting more than {d.settings.alert_minutes} working minutes for a first reply.</div>
              <button type="button" className="btn btn-sm btn-light" onClick={() => onOpen(isHead ? 'all_leads' : 'my_leads', 'overdue')}>Show</button>
            </div>
          )}
          <div className="row g-3 mb-3" data-testid="dash-stats">
            <Stat label={isHead ? 'Open leads (team)' : 'My open leads'} value={c.open} testid="dash-open" />
            <Stat label="New today" value={c.new_today} />
            <Stat label="Not contacted yet" value={c.not_contacted} tone={c.not_contacted ? 'warning' : ''} />
            <Stat label="Late first reply" value={c.overdue} tone={c.overdue ? 'danger' : ''} testid="dash-overdue" />
            {isHead && <Stat label="Not assigned" value={c.unassigned} tone={c.unassigned ? 'warning' : ''} testid="dash-unassigned" />}
            <Stat label="Follow-ups today" value={c.followups_today} hint={c.followups_overdue ? `${c.followups_overdue} overdue` : ''} tone={c.followups_overdue ? 'danger' : ''} />
            <Stat label="Won this month" value={c.won_month} hint={fmtMoney(c.won_value_month)} tone="success" testid="dash-won" />
            <Stat label={isHead ? 'Open tasks (team)' : 'My open tasks'} value={c.tasks_open} hint={isHead && c.tasks_to_review ? `${c.tasks_to_review} to review` : ''} />
            {isHead && <Stat label="Work reports to review" value={c.reports_waiting} />}
          </div>
          <div className="row g-3">
            <div className="col-12 col-xl-6">
              <Card title="Today's work" testid="dash-today">
                <div className="d-flex flex-wrap gap-3 small">
                  {Object.entries(d.activities_today).map(([k, v]) => <div key={k}><div className="fs-5 fw-bold">{v}</div><div className="text-muted text-capitalize">{k === 'whatsapp' ? 'WhatsApp' : k + 's'}</div></div>)}
                </div>
                {!isHead && <div className="small mt-3">Work report today: <strong>{d.my_report_today || 'not sent yet'}</strong> <button type="button" className="btn btn-link btn-sm p-0 ms-1" onClick={() => onOpen('work_reports')}>Open</button></div>}
              </Card>
            </div>
            <div className="col-12 col-xl-6">
              <Card title="Waiting for a first reply" testid="dash-waiting">
                {d.alerts.length === 0 ? <Empty>Nobody is waiting too long. 👍</Empty> : (
                  <ul className="list-unstyled small mb-0">{d.alerts.map((l) => <li key={l.id} className="d-flex align-items-center gap-2 border-bottom py-1"><span className="flex-grow-1"><strong>{l.name}</strong> · {l.service || l.source}{isHead ? ' · ' + (l.owner_name || '—') : ''}</span><ResponseBadge lead={l} /></li>)}</ul>
                )}
              </Card>
            </div>
            {isHead && (
              <div className="col-12">
                <Card title="Team today" testid="dash-team">
                  <div className="table-responsive"><table className="table table-sm small align-middle mb-0">
                    <thead><tr><th>Name</th><th>Available</th><th>Open</th><th>Late replies</th><th>Won this month</th><th className="d-none d-md-table-cell">Value</th></tr></thead>
                    <tbody>{d.team.map((m) => <tr key={m.id}><td>{m.name}{m.role === 'sales_head' ? ' (you)' : ''}</td><td>{m.is_available ? 'Yes' : <span className="text-muted">No</span>}</td><td>{m.open}</td><td className={m.overdue ? 'text-danger fw-semibold' : ''}>{m.overdue}</td><td>{m.won_month}</td><td className="d-none d-md-table-cell">{fmtMoney(m.value_month)}</td></tr>)}</tbody>
                  </table></div>
                </Card>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function RangePicker({ from, to, setFrom, setTo }) {
  return (
    <div className="d-flex flex-wrap gap-1 align-items-center">
      <input type="date" className="form-control form-control-sm w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
      <span className="small">to</span>
      <input type="date" className="form-control form-control-sm w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
      <button type="button" className="btn btn-sm btn-light border" onClick={() => { setFrom(firstDayOfMonth()); setTo(istDate()); }}>This month</button>
      <button type="button" className="btn btn-sm btn-light border" onClick={() => { setFrom(istDate(-6)); setTo(istDate()); }}>7 days</button>
    </div>
  );
}

export function BookingsView({ isHead }) {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(istDate());
  const r = useSales('sales_bookings', { from, to }, [from, to]);
  const list = r.data?.bookings || [];
  return (
    <Card title={isHead ? 'Team bookings' : 'My bookings'} testid="sales-bookings" actions={<RangePicker from={from} to={to} setFrom={setFrom} setTo={setTo} />}>
      <ErrorBox error={r.error} onRetry={() => r.reload()} />
      {r.data && (
        <div className="row g-3 mb-3">
          <Stat label="Bookings sold" value={r.data.totals.count} testid="bookings-count" />
          <Stat label="Booking value" value={fmtMoney(r.data.totals.value)} />
          <Stat label="WOW GOA revenue" value={fmtMoney(r.data.totals.revenue)} hint="platform fee + markup" tone="success" />
        </div>
      )}
      {r.data && list.length === 0 && <Empty>No bookings credited in these dates. Link a booking from a lead to get the credit.</Empty>}
      {list.length > 0 && (
        <div className="table-responsive"><table className="table table-sm small align-middle mb-0">
          <thead><tr><th>Booking</th><th>Customer</th><th className="d-none d-md-table-cell">What</th><th>Value</th><th className="d-none d-sm-table-cell">Revenue</th><th>Credit</th></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.id} className={b.cancelled ? 'text-muted text-decoration-line-through' : ''}>
              <td><div className="fw-semibold">{b.id}</div><div className="text-muted">{fmtDateTime(b.created_at)}</div></td>
              <td>{b.customer}</td><td className="d-none d-md-table-cell">{b.item || b.type}</td><td>{fmtMoney(b.total_amount)}</td><td className="d-none d-sm-table-cell">{fmtMoney(b.revenue)}</td>
              <td>{b.role === 'sold' ? <span>Sold{isHead ? ' · ' + (b.sold_by_name || '') : ''}{b.assist_name ? <div className="text-muted">helped by {b.assist_name}</div> : ''}</span> : <span className="text-muted">Helped ({b.sold_by_name})</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Card>
  );
}

export function PerformanceView({ isHead }) {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(istDate());
  const r = useSales('sales_performance', { from, to }, [from, to]);
  const rows = r.data?.members || [];
  const t = r.data?.totals;
  const csv = () => downloadCsv(`sales-performance-${from}-to-${to}.csv`,
    ['Name', 'Role', 'Leads given', 'Contacted', 'On-time first reply %', 'Median first reply (min)', 'Won', 'Lost', 'Conversion %', 'Bookings', 'Booking value', 'Revenue', 'Assists', 'Calls', 'WhatsApp', 'Emails', 'Meetings', 'Tasks done'],
    rows.map((m) => [m.name, m.role === 'sales_head' ? 'Sales Head' : 'Executive', m.assigned, m.contacted, m.on_time_pct ?? '', m.median_response_minutes ?? '', m.won, m.lost, m.conversion_pct ?? '', m.bookings, m.booking_value, m.revenue, m.assists, m.calls, m.whatsapp, m.emails, m.meetings, m.tasks_done]));
  return (
    <Card title={isHead ? 'Team performance' : 'My performance'} testid="sales-performance"
      actions={<><RangePicker from={from} to={to} setFrom={setFrom} setTo={setTo} />{rows.length > 0 && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={csv}><Download size={14} /> CSV</button>}</>}>
      <ErrorBox error={r.error} onRetry={() => r.reload()} />
      {t && (
        <div className="row g-3 mb-3">
          <Stat label="Leads given" value={t.assigned} />
          <Stat label="First reply on time" value={t.on_time_pct === null ? '—' : t.on_time_pct + '%'} hint={`target ${r.data.first_response_minutes} min`} />
          <Stat label="Won" value={t.won} hint={t.conversion_pct === null ? '' : t.conversion_pct + '% of leads'} tone="success" />
          <Stat label="Revenue" value={fmtMoney(t.revenue)} hint={`${t.bookings} bookings · ${fmtMoney(t.value)}`} />
        </div>
      )}
      {r.data && rows.length === 0 && <Empty>No data in these dates.</Empty>}
      {rows.length > 0 && (
        <div className="table-responsive"><table className="table table-sm small align-middle mb-0" data-testid="performance-table">
          <thead><tr><th>Name</th><th>Leads</th><th>On-time reply</th><th className="d-none d-md-table-cell">Median reply</th><th>Won</th><th className="d-none d-md-table-cell">Lost</th><th>Conv.</th><th>Bookings</th><th className="d-none d-lg-table-cell">Revenue</th><th className="d-none d-lg-table-cell">Calls / WA</th><th className="d-none d-xl-table-cell">Tasks</th></tr></thead>
          <tbody>{rows.map((m) => (
            <tr key={m.id}><td>{m.name}{m.status === 'inactive' ? <span className="text-muted"> (inactive)</span> : ''}</td><td>{m.assigned}</td><td>{m.on_time_pct === null ? '—' : m.on_time_pct + '%'}</td><td className="d-none d-md-table-cell">{fmtMinutes(m.median_response_minutes)}</td>
              <td>{m.won}</td><td className="d-none d-md-table-cell">{m.lost}</td><td>{m.conversion_pct === null ? '—' : m.conversion_pct + '%'}</td><td>{m.bookings}{m.assists ? <span className="text-muted"> +{m.assists} help</span> : ''}</td>
              <td className="d-none d-lg-table-cell">{fmtMoney(m.revenue)}</td><td className="d-none d-lg-table-cell">{m.calls} / {m.whatsapp}</td><td className="d-none d-xl-table-cell">{m.tasks_done}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="text-muted small mt-2">Revenue = WOW GOA platform fee + markup of bookings sold. Cancelled bookings are not counted. "Help" bookings are shown separately and not added to the seller's total.</div>
    </Card>
  );
}

export function MisView() {
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(istDate());
  const r = useSales('sales_mis', { from, to }, [from, to]);
  const d = r.data;
  const max = d ? Math.max(1, ...Object.values(d.funnel)) : 1;
  const exportAll = () => {
    const rows = [];
    STAGES.forEach((s) => rows.push(['Stage', s.label, d.funnel[s.id] || 0, '', '']));
    d.by_source.forEach((x) => rows.push(['Source', x.name, x.leads, x.won, x.value]));
    d.by_service.forEach((x) => rows.push(['Service', x.name, x.leads, x.won, x.value]));
    d.by_day.forEach((x) => rows.push(['Day', x.day, x.leads, x.won, '']));
    d.lost_reasons.forEach((x) => rows.push(['Lost reason', x.reason, x.count, '', '']));
    downloadCsv(`sales-mis-${from}-to-${to}.csv`, ['Group', 'Name', 'Leads', 'Won', 'Value'], rows);
  };
  return (
    <div data-testid="sales-mis">
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3"><RangePicker from={from} to={to} setFrom={setFrom} setTo={setTo} />{d && <button type="button" className="btn btn-sm btn-outline-secondary ms-auto" onClick={exportAll}><Download size={14} /> Export CSV</button>}</div>
      <ErrorBox error={r.error} onRetry={() => r.reload()} />
      {d && (
        <>
          <div className="row g-3 mb-3">
            <Stat label="Leads" value={d.total_leads} hint={`${d.repeat_enquiries_merged} repeat enquiries merged`} testid="mis-total" />
            <Stat label="Reached quote" value={d.reached.quote_sent} />
            <Stat label="Won" value={d.reached.won} hint={d.total_leads ? Math.round((100 * d.reached.won) / d.total_leads) + '% of leads' : ''} tone="success" />
            <Stat label="First reply on time" value={d.response.on_time_pct === null ? '—' : d.response.on_time_pct + '%'} hint={`median ${fmtMinutes(d.response.median_minutes)}`} />
          </div>
          <div className="row g-3">
            <div className="col-12 col-lg-6">
              <Card title="Where leads are now (by stage)">
                <table className="table table-sm small mb-0"><tbody>{STAGES.map((s) => (
                  <tr key={s.id}><td style={{ width: 110 }}><StageBadge stage={s.id} /></td><td><div className="rounded" style={{ height: 10, width: `${(100 * (d.funnel[s.id] || 0)) / max}%`, minWidth: d.funnel[s.id] ? 4 : 0, background: s.color }} /></td><td className="text-end" style={{ width: 50 }}>{d.funnel[s.id] || 0}</td></tr>
                ))}</tbody></table>
              </Card>
            </div>
            <div className="col-12 col-lg-6">
              <Card title="By source">
                {d.by_source.length === 0 ? <Empty>No leads.</Empty> : <table className="table table-sm small mb-0"><thead><tr><th>Source</th><th className="text-end">Leads</th><th className="text-end">Won</th><th className="text-end">Conv.</th><th className="text-end">Value</th></tr></thead><tbody>{d.by_source.map((x) => <tr key={x.name}><td>{x.name}</td><td className="text-end">{x.leads}</td><td className="text-end">{x.won}</td><td className="text-end">{x.conversion_pct ?? 0}%</td><td className="text-end">{fmtMoney(x.value)}</td></tr>)}</tbody></table>}
              </Card>
            </div>
            <div className="col-12 col-lg-6">
              <Card title="By service">
                {d.by_service.length === 0 ? <Empty>No leads.</Empty> : <table className="table table-sm small mb-0"><thead><tr><th>Service</th><th className="text-end">Leads</th><th className="text-end">Won</th><th className="text-end">Value</th></tr></thead><tbody>{d.by_service.map((x) => <tr key={x.name}><td>{x.name}</td><td className="text-end">{x.leads}</td><td className="text-end">{x.won}</td><td className="text-end">{fmtMoney(x.value)}</td></tr>)}</tbody></table>}
              </Card>
            </div>
            <div className="col-12 col-lg-6">
              <Card title="Why leads were lost">
                {d.lost_reasons.length === 0 ? <Empty>No lost leads in these dates.</Empty> : <table className="table table-sm small mb-0"><tbody>{d.lost_reasons.map((x) => <tr key={x.reason}><td className="text-capitalize">{x.reason}</td><td className="text-end">{x.count}</td></tr>)}</tbody></table>}
              </Card>
            </div>
            <div className="col-12">
              <Card title="Day by day">
                {d.by_day.length === 0 ? <Empty>No leads.</Empty> : <div className="table-responsive"><table className="table table-sm small mb-0"><thead><tr><th>Day</th><th className="text-end">New leads</th><th className="text-end">Won (of those)</th></tr></thead><tbody>{d.by_day.map((x) => <tr key={x.day}><td>{fmtDate(x.day)}</td><td className="text-end">{x.leads}</td><td className="text-end">{x.won}</td></tr>)}</tbody></table></div>}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function SettingsView({ isAdmin }) {
  const r = useSales('sales_settings_get', {}, []);
  const act = useAction();
  const [f, setF] = useState(null);
  const [saved, setSaved] = useState('');
  const s = f || r.data?.settings;
  const set = (k, v) => setF({ ...(f || r.data.settings), [k]: v });
  const save = async () => {
    setSaved('');
    const res = await act.run('sales_settings_save', { settings: f });
    if (res) { setF(null); setSaved(res.changed?.length ? 'Saved.' : 'Nothing changed.'); r.reload(true); }
  };
  return (
    <Card title="Department settings" testid="sales-settings">
      <ErrorBox error={r.error || act.error} />
      {s && (
        <div className="row g-3" style={{ maxWidth: 640 }}>
          <div className="col-6"><label className="form-label small mb-0">Working hours start</label><input type="time" className="form-control form-control-sm" value={s.work_start} onChange={(e) => set('work_start', e.target.value)} data-testid="set-work-start" /></div>
          <div className="col-6"><label className="form-label small mb-0">Working hours end</label><input type="time" className="form-control form-control-sm" value={s.work_end} onChange={(e) => set('work_end', e.target.value)} /></div>
          <div className="col-6"><label className="form-label small mb-0">First reply target (minutes)</label><input type="number" min="1" className="form-control form-control-sm" value={s.first_response_minutes} onChange={(e) => set('first_response_minutes', Number(e.target.value))} data-testid="set-first-response" /></div>
          <div className="col-6"><label className="form-label small mb-0">Alert the Sales Head after (minutes)</label><input type="number" min="1" className="form-control form-control-sm" value={s.alert_minutes} onChange={(e) => set('alert_minutes', Number(e.target.value))} /></div>
          <div className="col-12 form-check ms-2"><input id="set-auto" type="checkbox" className="form-check-input" checked={!!s.auto_assign} onChange={(e) => set('auto_assign', e.target.checked)} /><label htmlFor="set-auto" className="form-check-label small">Share new leads automatically among available executives (round robin)</label></div>
          <div className="col-12"><hr className="my-1" /><div className="small fw-semibold">Set by Admin / Super Admin {isAdmin ? '' : '(view only)'}</div></div>
          <div className="col-12 col-sm-6"><label className="form-label small mb-0">New executives are approved by</label>
            <select className="form-select form-select-sm" disabled={!isAdmin} value={s.exec_approval} onChange={(e) => set('exec_approval', e.target.value)}><option value="admin">Sales Head + Admin</option><option value="head">Sales Head only</option></select></div>
          <div className="col-12 col-sm-6"><label className="form-label small mb-0">Keep visit / task photos (days)</label><input type="number" min="7" max="365" className="form-control form-control-sm" disabled={!isAdmin} value={s.photo_keep_days} onChange={(e) => set('photo_keep_days', Number(e.target.value))} /></div>
          <div className="col-6 col-sm-3"><label className="form-label small mb-0">Daily report cut-off</label><input type="time" className="form-control form-control-sm" disabled={!isAdmin} value={s.report_cutoff || '20:00'} onChange={(e) => set('report_cutoff', e.target.value)} data-testid="set-report-cutoff" /></div>
          <div className="col-6 col-sm-3"><label className="form-label small mb-0">Poor GPS above (m)</label><input type="number" min="10" max="5000" className="form-control form-control-sm" disabled={!isAdmin} value={s.visit_poor_accuracy_m ?? 100} onChange={(e) => set('visit_poor_accuracy_m', Number(e.target.value))} /></div>
          <div className="col-12"><label className="form-label small mb-0">Visit purposes, one per line (Super Admin only)</label><textarea className="form-control form-control-sm" rows={3} disabled={!isAdmin} value={Array.isArray(s.visit_purposes) ? s.visit_purposes.join('\n') : (s.visit_purposes || '')} onChange={(e) => set('visit_purposes', e.target.value.split('\n'))} data-testid="set-visit-purposes" /></div>
          <div className="col-12 form-check ms-2"><input id="set-visits" type="checkbox" className="form-check-input" disabled={!isAdmin} checked={!!s.field_visits_enabled} onChange={(e) => set('field_visits_enabled', e.target.checked)} /><label htmlFor="set-visits" className="form-check-label small">Field visits with selfie and GPS (each person must also give consent)</label></div>
          <div className="col-12"><hr className="my-1" /><div className="small fw-semibold">Set by Super Admin {(r.data?.super_fields || []).includes('online_executives_enabled') ? '' : '(view only)'}</div></div>
          <div className="col-12 form-check ms-2">
            <input id="set-online-execs" type="checkbox" className="form-check-input" disabled={!(r.data?.super_fields || []).includes('online_executives_enabled')}
              checked={!!s.online_executives_enabled} onChange={(e) => set('online_executives_enabled', e.target.checked)} data-testid="set-online-execs" />
            <label htmlFor="set-online-execs" className="form-check-label small">
              Online executives enabled <span className="text-muted">— OFF: the Online Head handles every online booking. ON: the Head can assign online bookings to executives of the department.</span>
            </label>
          </div>
          <div className="col-12 d-flex align-items-center gap-2">
            <button type="button" className="btn btn-sm btn-primary" disabled={!f || act.busy} onClick={save} data-testid="set-save">Save settings</button>
            {saved && <span className="small text-success">{saved}</span>}
          </div>
          {r.data?.leads_from && <div className="col-12 small text-muted">New unassigned website leads come to this department since {r.data.leads_from} (server time).</div>}
        </div>
      )}
    </Card>
  );
}
