import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, AlertCircle, Info } from 'lucide-react';
import * as api from '../../services/api';
import { fmtMoney } from '../../pages/sales/salesShared';

// Super Admin: Business Metrics. Every figure comes from the shared metrics engine
// (backend/metrics.php), so this screen, Online Sales and the later CFO / MIS / Founder screens
// always agree. The definitions shown at the bottom come from the same place.

const PERIODS = [
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'last_30', label: 'Last 30 days' },
  { id: 'last_90', label: 'Last 90 days' },
  { id: 'this_fy', label: 'This financial year' },
  { id: 'custom', label: 'Choose dates' },
];

const fmtCount = (v) => Number(v || 0).toLocaleString('en-IN');
const fmtPct = (v) => (v === null || v === undefined ? '—' : `${v}%`);

function Figure({ label, value, note, tone, testid }) {
  return (
    <div className="col-6 col-lg-3">
      <div className={`h-100 rounded-3 p-3 ${tone === 'dark' ? 'bg-dark text-white' : tone === 'warn' ? 'bg-warning-subtle' : 'bg-light'}`} data-testid={testid}>
        <div className={`small ${tone === 'dark' ? 'text-white-50' : 'text-secondary'}`}>{label}</div>
        <div className="fs-4 fw-bold lh-sm mt-1">{value}</div>
        {note && <div className={`small mt-1 ${tone === 'dark' ? 'text-white-50' : 'text-secondary'}`}>{note}</div>}
      </div>
    </div>
  );
}

function ShareTable({ title, rows, total, testid }) {
  return (
    <div className="col-lg-6">
      <div className="border rounded-3 p-3 h-100" data-testid={testid}>
        <div className="fw-semibold mb-2">{title}</div>
        {rows.length === 0 ? <div className="text-secondary small">No confirmed bookings in this period.</div> : (
          <div className="d-grid gap-2">
            {rows.map((r) => {
              const share = total > 0 ? Math.round((r.gbv * 100) / total) : 0;
              return (
                <div key={r.name} data-testid={`${testid}-row`}>
                  <div className="d-flex justify-content-between gap-2 small flex-wrap">
                    <span className="fw-semibold">{r.name}</span>
                    <span>{fmtMoney(r.gbv)} · {fmtCount(r.bookings)} bookings · earns {fmtMoney(r.contribution)}</span>
                  </div>
                  <div className="progress mt-1" style={{ height: 8 }} role="progressbar" aria-label={`${r.name} share`} aria-valuenow={share} aria-valuemin="0" aria-valuemax="100">
                    <div className="progress-bar bg-dark" style={{ width: `${share}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function Trend({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.gbv));
  return (
    <div className="border rounded-3 p-3" data-testid="metrics-trend">
      <div className="fw-semibold mb-2">Last 6 months: booking value and WOW GOA earnings</div>
      <div className="d-grid gap-2">
        {rows.map((r) => (
          <div key={r.month} className="d-grid align-items-center gap-2" style={{ gridTemplateColumns: '72px minmax(0,1fr)' }} data-testid="metrics-trend-row">
            <span className="small text-secondary">{new Date(`${r.month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</span>
            <div>
              <div className="d-flex align-items-center gap-2">
                <div className="bg-dark rounded-1" style={{ height: 12, width: `${Math.max(r.gbv > 0 ? 1 : 0, (r.gbv * 100) / max)}%` }} />
                <span className="small text-nowrap">{fmtMoney(r.gbv)}</span>
              </div>
              <div className="small text-secondary">{fmtCount(r.bookings)} bookings · earned {fmtMoney(r.contribution)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BusinessMetricsTab() {
  const [period, setPeriod] = useState('this_month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (p, f, t) => {
    if (p === 'custom' && (!f || !t)) return;
    setBusy(true);
    setError('');
    try {
      setData(await api.metricsSummary(p === 'custom' ? { period: p, from: f, to: t } : { period: p }));
    } catch (err) {
      setError(err.message || 'Could not load the figures.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(period, from, to); }, [period, from, to, load]);

  const t = data?.totals;
  return (
    <div className="p-2 p-md-3" data-testid="business-metrics">
      <div className="d-flex flex-wrap gap-2 align-items-end mb-3">
        <div>
          <label htmlFor="metrics-period" className="form-label small mb-1">Period</label>
          <select id="metrics-period" className="form-select" value={period} onChange={(e) => setPeriod(e.target.value)} data-testid="metrics-period">
            {PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
        {period === 'custom' && (
          <>
            <div>
              <label htmlFor="metrics-from" className="form-label small mb-1">From</label>
              <input id="metrics-from" type="date" className="form-control" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="metrics-from" />
            </div>
            <div>
              <label htmlFor="metrics-to" className="form-label small mb-1">To</label>
              <input id="metrics-to" type="date" className="form-control" value={to} onChange={(e) => setTo(e.target.value)} data-testid="metrics-to" />
            </div>
          </>
        )}
        <button type="button" className="btn btn-outline-secondary d-flex align-items-center gap-1" onClick={() => load(period, from, to)} disabled={busy} data-testid="metrics-refresh">
          <RefreshCw size={15} className={busy ? 'spin' : ''} /> Refresh
        </button>
        {data && <div className="small text-secondary ms-auto" data-testid="metrics-period-label">{data.period.label} · {data.period.from} to {data.period.to} (India time)</div>}
      </div>

      {error && <div className="alert alert-danger py-2 small d-flex gap-2" role="alert" data-testid="metrics-error"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> {error}</div>}
      {period === 'custom' && (!from || !to) && <div className="text-secondary small mb-3">Choose a From and To date.</div>}
      {!data && !error && busy && <div className="text-secondary small">Loading figures…</div>}

      {t && (
        <>
          <div className="row g-2 mb-2">
            <Figure tone="dark" label="Booking value" value={fmtMoney(t.gbv)} note={`${fmtCount(t.bookings)} confirmed bookings`} testid="metrics-gbv" />
            <Figure tone="dark" label="WOW GOA earnings" value={fmtMoney(t.contribution)} note={`${fmtPct(t.contribution_pct)} of booking value`} testid="metrics-contribution" />
            <Figure label="Average booking" value={fmtMoney(t.avg_value)} testid="metrics-avg" />
            <Figure label="Leads" value={fmtCount(data.leads.received)} note={`Won ${data.leads.won} · lost ${data.leads.lost} · conversion ${fmtPct(data.leads.conversion_pct)}`} testid="metrics-leads" />
          </div>
          <div className="row g-2 mb-2">
            <Figure label="Money received (verified)" value={fmtMoney(t.cash_verified)} testid="metrics-cash-verified" />
            <Figure tone={t.cash_unverified > 0 ? 'warn' : ''} label="Awaiting payment check" value={fmtMoney(t.cash_unverified)} note="Customer says paid; not verified yet" testid="metrics-cash-unverified" />
            <Figure label="Still due from customers" value={fmtMoney(t.customer_due)} testid="metrics-customer-due" />
            <Figure label="Owed to suppliers" value={fmtMoney(t.vendor_payable)} note="Not settled yet" testid="metrics-vendor-payable" />
          </div>
          <div className="row g-2 mb-3">
            <Figure label="Pending bookings" value={fmtCount(t.pending)} note={`Worth ${fmtMoney(t.pending_value)}`} testid="metrics-pending" />
            <Figure label="Cancelled" value={fmtCount(t.cancelled)} note={`Refunds ${fmtMoney(t.refunds)} · fee kept ${fmtMoney(t.cancel_fee_kept)}`} testid="metrics-cancelled" />
            <Figure label="Producing travel agents" value={fmtCount(t.b2b_agents)} note="B2B partners with a booking" testid="metrics-agents" />
            <Figure label="Suppliers with bookings" value={fmtCount(t.suppliers)} testid="metrics-suppliers" />
          </div>

          <div className="row g-3 mb-3">
            <ShareTable title="By product" rows={data.by_product} total={t.gbv} testid="metrics-by-product" />
            <ShareTable title="By channel" rows={data.by_channel} total={t.gbv} testid="metrics-by-channel" />
          </div>

          <Trend rows={data.trend} />

          <details className="mt-3 border rounded-3 p-3" data-testid="metrics-definitions">
            <summary className="fw-semibold d-flex align-items-center gap-2"><Info size={16} /> How each number is worked out</summary>
            <dl className="mt-2 mb-0 small">
              {data.definitions.map((d) => (
                <div key={d.key} className="mb-2">
                  <dt>{d.label}</dt>
                  <dd className="mb-0 text-secondary">{d.definition}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      )}
    </div>
  );
}
