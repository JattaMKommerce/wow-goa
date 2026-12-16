import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Save, X } from 'lucide-react';
import * as api from '../../services/api';

// Online Sales sources (Meta, Google, ...). Each booking gets a source from its utm_source: a source's
// name or one of its "utm words" (e.g. fb, facebook -> Meta). No utm = Website, unknown = Other.
// Only the Super Admin may change the list; sources are switched off, never deleted.

const EMPTY = { id: '', name: '', match_keys: '', active: true, sort_order: 50 };

function SourceForm({ initial, onCancel, onSaved }) {
  const [f, setF] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const data = await api.salesApi('sales_source_save', { ...f, sort_order: Number(f.sort_order) || 0 });
      onSaved(data.sources || []);
    } catch (err) {
      setError(err.message || 'Could not save the source.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="border rounded-3 p-3 bg-light mb-3" data-testid="source-form">
      <div className="row g-2">
        <div className="col-12 col-md-3">
          <label className="form-label small mb-1">Name</label>
          <input className="form-control form-control-sm" value={f.name} onChange={set('name')} maxLength={60} required data-testid="source-name" />
        </div>
        <div className="col-12 col-md-5">
          <label className="form-label small mb-1">utm words (comma separated)</label>
          <input className="form-control form-control-sm" value={f.match_keys} onChange={set('match_keys')} placeholder="facebook, fb" data-testid="source-keys" />
        </div>
        <div className="col-6 col-md-2">
          <label className="form-label small mb-1">Order</label>
          <input type="number" className="form-control form-control-sm" value={f.sort_order} onChange={set('sort_order')} min={0} max={999} />
        </div>
        <div className="col-6 col-md-2 d-flex align-items-end">
          <div className="form-check mb-1">
            <input id="src-active" type="checkbox" className="form-check-input" checked={f.active} onChange={set('active')} disabled={initial.is_fallback} />
            <label htmlFor="src-active" className="form-check-label small">Active</label>
          </div>
        </div>
      </div>
      {error && <div className="alert alert-danger py-1 small mt-2 mb-0">{error}</div>}
      <div className="d-flex gap-2 mt-2">
        <button type="submit" className="btn btn-sm btn-primary d-flex align-items-center gap-1" disabled={busy} data-testid="source-save"><Save size={14} /> Save</button>
        <button type="button" className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1" onClick={onCancel}><X size={14} /> Cancel</button>
      </div>
    </form>
  );
}

export default function LeadSourcesPanel() {
  const [state, setState] = useState({ loading: true, error: '', sources: [], canEdit: false });
  const [editing, setEditing] = useState(null);
  const load = useCallback(async () => {
    try {
      const data = await api.salesApi('sales_sources_list');
      setState({ loading: false, error: '', sources: data.sources || [], canEdit: !!data.can_edit });
    } catch (err) {
      setState({ loading: false, error: err.message || 'Could not load sources.', sources: [], canEdit: false });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="bg-white border rounded-3 p-3" data-testid="sales-sources">
      <div className="d-flex align-items-center justify-content-between mb-2">
        <div>
          <div className="fw-semibold">Booking sources</div>
          <div className="small text-muted">Ad links carry <code>?utm_source=…</code>. A booking without one counts as Website; an unknown word counts as Other (the word is kept on the booking).</div>
        </div>
        {state.canEdit && !editing && (
          <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setEditing(EMPTY)} data-testid="source-add"><Plus size={14} /> Add source</button>
        )}
      </div>
      {editing && <SourceForm initial={editing} onCancel={() => setEditing(null)} onSaved={(sources) => { setEditing(null); setState((s) => ({ ...s, sources })); }} />}
      {state.error && <div className="alert alert-danger py-2 small">{state.error}</div>}
      {state.loading ? <div className="small text-muted">Loading…</div> : (
        <div className="table-responsive">
          <table className="table table-sm align-middle small mb-0">
            <thead><tr><th>Source</th><th>utm words</th><th>Status</th><th>Order</th><th /></tr></thead>
            <tbody>
              {state.sources.map((s) => (
                <tr key={s.id} data-testid="source-row">
                  <td className="fw-semibold">{s.name}{s.is_fallback && <span className="text-muted fw-normal"> (always on)</span>}</td>
                  <td>{s.match_keys ? s.match_keys.split(',').map((k) => <code key={k} className="me-1">{k}</code>) : <span className="text-muted">—</span>}</td>
                  <td><span className={`badge ${s.active ? 'text-bg-success' : 'text-bg-secondary'}`}>{s.active ? 'Active' : 'Off'}</span></td>
                  <td>{s.sort_order}</td>
                  <td className="text-end">
                    {state.canEdit && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setEditing({ ...s })} data-testid="source-edit">Edit</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
