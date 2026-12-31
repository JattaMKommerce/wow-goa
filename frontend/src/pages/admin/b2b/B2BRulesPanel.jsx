import React, { useState } from 'react';
import { Plus, Edit3, X, Save, Info, Power } from 'lucide-react';
import * as api from '../../../services/api';

// B2B Settings & Rules: how much a travel agent (B2B partner) earns on each booking.
// The server picks the rate in this order (resolveB2BPricingRule in api.php):
//   1. a rule for that agent + that service   2. a rule for all agents + that service
//   3. the agent's own default rate (partner profile)   4. the "All services" rule   5. 10% / 10%.

const SERVICES = [
  ['all', 'All services'],
  ['hotel', 'Hotels'],
  ['vehicle', 'Cars & bikes'],
  ['package', 'Trip packages'],
  ['flight', 'Flights'],
  ['craft', 'Design Your Own trip'],
];
const serviceName = (s) => (SERVICES.find(([k]) => k === s) || [s, s || 'All services'])[1];
const EMPTY = { partner_id: 'all', service_type: 'hotel', commission_percent: '10', net_discount_percent: '10', is_active: 1, notes: '' };

export default function B2BRulesPanel({ rules = [], partners = [], onSaved }) {
  const [form, setForm] = useState(null); // null = closed
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const partnerName = (id) => {
    if (!id || id === 'all') return 'All agents';
    const p = partners.find(x => String(x.id) === String(id));
    return p ? (p.company_name || p.name || id) : (id);
  };
  const globalAll = rules.find(r => r.partner_id === 'all' && r.service_type === 'all' && Number(r.is_active) === 1);
  const baseComm = globalAll ? Number(globalAll.commission_percent) : 10;
  const baseNet = globalAll ? Number(globalAll.net_discount_percent) : 10;

  const open = (r) => {
    setErr(''); setMsg('');
    if (r) {
      setEditing(true);
      setForm({ partner_id: r.partner_id || 'all', service_type: r.service_type || 'all', commission_percent: String(r.commission_percent), net_discount_percent: String(r.net_discount_percent), is_active: Number(r.is_active) === 1 ? 1 : 0, notes: r.notes || '' });
    } else {
      setEditing(false);
      setForm({ ...EMPTY });
    }
  };

  const save = async (data) => {
    const c = Number(data.commission_percent), n = Number(data.net_discount_percent);
    if (!Number.isFinite(c) || c < 0 || c > 50 || !Number.isFinite(n) || n < 0 || n > 50) {
      setErr('Please enter percentages between 0 and 50.');
      return false;
    }
    setSaving(true); setErr('');
    try {
      await api.saveB2BPricingRule({ ...data, commission_percent: c, net_discount_percent: n });
      setMsg(`Saved: ${partnerName(data.partner_id)} · ${serviceName(data.service_type)} → ${c}% commission, ${n}% net discount${Number(data.is_active) === 1 ? '' : ' (switched off)'}.`);
      if (onSaved) await onSaved();
      return true;
    } catch (e) {
      setErr(e.message || 'Could not save the rule.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (await save(form)) setForm(null);
  };

  const sorted = [...rules].sort((a, b) =>
    (a.partner_id === 'all' ? 0 : 1) - (b.partner_id === 'all' ? 0 : 1)
    || (a.service_type === 'all' ? -1 : b.service_type === 'all' ? 1 : String(a.service_type).localeCompare(String(b.service_type))));

  return (
    <div className="card border-0 shadow-sm rounded-4 p-4 mb-3 bg-white">
      <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-2">
        <div>
          <h5 className="fw-bold mb-1 text-dark font-heading">Global B2B Rules & Commission Rates</h5>
          <p className="text-muted small mb-0">How much a travel agent earns on each booking: <b>commission</b> (we pay them a share after the trip) or <b>net discount</b> (they buy from us cheaper and add their own profit).</p>
        </div>
        <button type="button" className="btn btn-warning fw-bold d-inline-flex align-items-center gap-1" onClick={() => open(null)}>
          <Plus size={16} /> Add rule
        </button>
      </div>

      <div className="alert alert-light border d-flex gap-2 small mb-3" role="note">
        <Info size={16} className="flex-shrink-0 mt-1 text-primary" />
        <div>
          <div><b>Right now:</b> any service without its own rule pays <b>{baseComm}% commission</b> and <b>{baseNet}% net discount</b>{globalAll ? ' (from the "All services" rule).' : ' (system default; no rules saved yet).'}</div>
          <div className="text-muted mt-1">Which rule wins: a rule for one agent beats a rule for all agents; a rule for one service beats "All services".</div>
        </div>
      </div>

      {msg && <div className="alert alert-success py-2 small" role="status">{msg}</div>}
      {err && !form && <div className="alert alert-danger py-2 small" role="alert">{err}</div>}

      {form && (
        <form onSubmit={submit} className="border rounded-3 p-3 mb-3" style={{ background: '#fffbeb' }}>
          <div className="d-flex justify-content-between align-items-center mb-2">
            <b>{editing ? 'Edit rule' : 'New rule'}</b>
            <button type="button" className="btn btn-sm btn-link text-secondary p-0" onClick={() => setForm(null)} aria-label="Close"><X size={18} /></button>
          </div>
          <div className="row g-2">
            <div className="col-md-4">
              <label className="form-label small fw-bold mb-1" htmlFor="b2br-partner">Agent</label>
              <select id="b2br-partner" className="form-select form-select-sm" value={form.partner_id} disabled={editing} onChange={e => setForm({ ...form, partner_id: e.target.value })}>
                <option value="all">All agents</option>
                {partners.map(p => <option key={p.id} value={p.id}>{p.company_name || p.name || p.id}</option>)}
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-bold mb-1" htmlFor="b2br-service">Service</label>
              <select id="b2br-service" className="form-select form-select-sm" value={form.service_type} disabled={editing} onChange={e => setForm({ ...form, service_type: e.target.value })}>
                {SERVICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <div className="col-md-2 col-6">
              <label className="form-label small fw-bold mb-1" htmlFor="b2br-comm">Commission %</label>
              <input id="b2br-comm" type="number" step="0.5" min="0" max="50" className="form-control form-control-sm" value={form.commission_percent} onChange={e => setForm({ ...form, commission_percent: e.target.value })} required />
            </div>
            <div className="col-md-2 col-6">
              <label className="form-label small fw-bold mb-1" htmlFor="b2br-net">Net discount %</label>
              <input id="b2br-net" type="number" step="0.5" min="0" max="50" className="form-control form-control-sm" value={form.net_discount_percent} onChange={e => setForm({ ...form, net_discount_percent: e.target.value })} required />
            </div>
            <div className="col-md-9">
              <label className="form-label small fw-bold mb-1" htmlFor="b2br-notes">Note (optional)</label>
              <input id="b2br-notes" type="text" className="form-control form-control-sm" placeholder="e.g. Hotels have a small margin" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
            </div>
            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check mb-1">
                <input id="b2br-on" type="checkbox" className="form-check-input" checked={Number(form.is_active) === 1} onChange={e => setForm({ ...form, is_active: e.target.checked ? 1 : 0 })} />
                <label className="form-check-label small" htmlFor="b2br-on">Rule is on</label>
              </div>
            </div>
          </div>
          {editing && <div className="small text-muted mt-2">To use a different agent or service, close this and add a new rule.</div>}
          {err && <div className="alert alert-danger py-2 small mt-2 mb-0" role="alert">{err}</div>}
          <div className="d-flex gap-2 justify-content-end mt-3">
            <button type="button" className="btn btn-light btn-sm" onClick={() => setForm(null)}>Cancel</button>
            <button type="submit" className="btn btn-dark btn-sm d-inline-flex align-items-center gap-1" disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save rule'}</button>
          </div>
        </form>
      )}

      <div className="table-responsive">
        <table className="table table-hover align-middle mb-0 small">
          <thead className="table-light text-muted text-uppercase" style={{ fontSize: '0.72rem' }}>
            <tr>
              <th>Agent</th>
              <th>Service</th>
              <th>Commission %</th>
              <th>Net discount %</th>
              <th>Status</th>
              <th>Note</th>
              <th className="text-end">Change</th>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr><td colSpan={7} className="text-center text-muted py-4">No rules saved yet: every B2B booking uses {baseComm}% commission and {baseNet}% net discount. Click <b>Add rule</b> to set a different rate for hotels, cars or packages.</td></tr>
            )}
            {sorted.map(r => {
              const on = Number(r.is_active) === 1;
              return (
                <tr key={r.id || `${r.partner_id}-${r.service_type}`} className={on ? '' : 'text-muted'}>
                  <td className="fw-semibold">{partnerName(r.partner_id)}</td>
                  <td>{serviceName(r.service_type)}</td>
                  <td className="fw-bold text-success">{Number(r.commission_percent)}%</td>
                  <td className="fw-bold text-primary">{Number(r.net_discount_percent)}%</td>
                  <td>{on ? <span className="badge bg-success-subtle text-success border border-success-subtle">On</span> : <span className="badge bg-light text-secondary border">Off</span>}</td>
                  <td className="text-muted">{r.notes || '—'}</td>
                  <td className="text-end text-nowrap">
                    <button type="button" className="btn btn-sm btn-outline-dark me-1 d-inline-flex align-items-center gap-1" onClick={() => open(r)}><Edit3 size={13} /> Edit</button>
                    <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" disabled={saving}
                      onClick={() => save({ partner_id: r.partner_id, service_type: r.service_type, commission_percent: r.commission_percent, net_discount_percent: r.net_discount_percent, notes: r.notes || '', is_active: on ? 0 : 1 })}>
                      <Power size={13} /> {on ? 'Switch off' : 'Switch on'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
