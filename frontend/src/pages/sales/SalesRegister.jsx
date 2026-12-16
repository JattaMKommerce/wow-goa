import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, UserPlus } from 'lucide-react';
import * as api from '../../services/api';

// Part 2B: Online / Offline sales sign-up. The account starts as "pending": a Head is approved by the
// Super Admin, an executive by their Head (or the Super Admin). The server checks everything again.

const BRAND = '#FF6333';
const MOBILE_RE = /^[6-9][0-9]{9}$/;
export const passwordProblem = (pw) => (
  pw.length < 10 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw)
    ? 'Use at least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.' : ''
);

export default function SalesRegister({ onBackToLogin }) {
  const [opts, setOpts] = useState(null);
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', confirm: '', role: 'executive', channel: 'online', head_user_id: '' });
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.salesRegisterOptions().then((d) => { if (alive) setOpts(d.channels || []); }).catch((e) => { if (alive) { setOpts([]); setError(e.message || 'Could not load the form.'); } });
    return () => { alive = false; };
  }, []);

  const ch = (opts || []).find((c) => c.channel === f.channel);
  // While the options load, Online is shown; afterwards only the channels that have started.
  const openChannels = opts ? opts.filter((c) => c.started) : [{ channel: 'online', started: true }];
  const heads = ch?.heads || [];
  useEffect(() => {
    // pick the only Head of the channel automatically
    setF((x) => ({ ...x, head_user_id: x.role === 'executive' && heads.length === 1 ? heads[0].id : (heads.some((h) => h.id === x.head_user_id) ? x.head_user_id : '') }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.channel, f.role, opts]);

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const phone = f.phone.replace(/\D/g, '').slice(-10);
    if (f.name.trim().length < 2) return setError('Enter your full name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setError('Enter a valid email address.');
    if (!MOBILE_RE.test(phone)) return setError('Enter a valid 10-digit Indian mobile number (it starts with 6, 7, 8 or 9).');
    const pp = passwordProblem(f.password);
    if (pp) return setError(pp);
    if (f.password !== f.confirm) return setError('The two passwords do not match.');
    if (f.role === 'executive' && !f.head_user_id) return setError(heads.length ? 'Choose your Head.' : 'This channel has no Head yet, so executives cannot register for it.');
    setBusy(true);
    try {
      const res = await api.salesRegister({ name: f.name.trim(), email: f.email.trim(), phone, password: f.password, role: f.role, channel: f.channel,
        head_user_id: f.role === 'executive' ? f.head_user_id : '' });
      setDone(res.message || 'Registered. Your account is waiting for approval.');
    } catch (err) {
      setError(err.message || 'Could not register. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center p-3" style={{ background: 'linear-gradient(135deg,#0f172a,#1e293b)' }}>
      <div className="bg-white rounded-4 shadow p-4 w-100" style={{ maxWidth: 480 }}>
        <div className="text-center mb-3">
          <div className="d-inline-flex align-items-center justify-content-center rounded-circle mb-2" style={{ width: 56, height: 56, background: '#fff1ec' }}><UserPlus size={26} color={BRAND} /></div>
          <h1 className="h4 fw-bold mb-1">Join WOW GOA Sales</h1>
          <div className="text-muted small">Your account starts after approval.</div>
        </div>
        {done ? (
          <div data-testid="reg-done">
            <div className="alert alert-success d-flex gap-2 small"><CheckCircle2 size={18} className="flex-shrink-0" /> <span>{done}</span></div>
            <button type="button" className="btn w-100 text-white fw-semibold" style={{ background: BRAND }} onClick={onBackToLogin}>Back to sign in</button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate data-testid="reg-form">
            {error && <div className="alert alert-danger d-flex gap-2 py-2 small" role="alert" data-testid="reg-error"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> <span>{error}</span></div>}
            <div className="mb-2"><label className="form-label small fw-semibold mb-0" htmlFor="reg-name">Full name</label>
              <input id="reg-name" className="form-control" autoComplete="name" maxLength={100} value={f.name} onChange={set('name')} data-testid="reg-name" /></div>
            <div className="row g-2 mb-2">
              <div className="col-12 col-sm-7"><label className="form-label small fw-semibold mb-0" htmlFor="reg-email">Email (your sign-in name)</label>
                <input id="reg-email" type="email" className="form-control" autoComplete="email" maxLength={150} value={f.email} onChange={set('email')} data-testid="reg-email" /></div>
              <div className="col-12 col-sm-5"><label className="form-label small fw-semibold mb-0" htmlFor="reg-phone">Mobile</label>
                <input id="reg-phone" className="form-control" inputMode="numeric" autoComplete="tel" maxLength={14} placeholder="10 digits" value={f.phone} onChange={set('phone')} data-testid="reg-phone" /></div>
            </div>
            <div className="row g-2 mb-1">
              <div className="col-6"><label className="form-label small fw-semibold mb-0" htmlFor="reg-password">Password</label>
                <input id="reg-password" type="password" className="form-control" autoComplete="new-password" value={f.password} onChange={set('password')} data-testid="reg-password" /></div>
              <div className="col-6"><label className="form-label small fw-semibold mb-0" htmlFor="reg-confirm">Password again</label>
                <input id="reg-confirm" type="password" className="form-control" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} data-testid="reg-confirm" /></div>
            </div>
            <div className="form-text mb-2">At least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.</div>
            <div className="row g-2 mb-2 small">
              <div className="col-6">
                <div className="fw-semibold">I am</div>
                <label className="d-flex align-items-center gap-1"><input type="radio" name="reg-role" checked={f.role === 'executive'} onChange={() => setF((x) => ({ ...x, role: 'executive' }))} data-testid="reg-role-executive" /> an Executive</label>
                <label className="d-flex align-items-center gap-1"><input type="radio" name="reg-role" checked={f.role === 'head'} onChange={() => setF((x) => ({ ...x, role: 'head' }))} data-testid="reg-role-head" /> a Head</label>
              </div>
              <div className="col-6">
                <div className="fw-semibold">Channel</div>
                {/* Only channels that have started are offered (Offline appears by itself once the Super Admin starts it). */}
                {openChannels.map((c) => (
                  <label key={c.channel} className="d-flex align-items-center gap-1"><input type="radio" name="reg-channel" checked={f.channel === c.channel} onChange={() => setF((x) => ({ ...x, channel: c.channel }))} data-testid={`reg-channel-${c.channel}`} /> {c.channel === 'online' ? 'Online' : 'Offline'}</label>
                ))}
              </div>
            </div>
            {f.role === 'executive' && (
              <div className="mb-3"><label className="form-label small fw-semibold mb-0" htmlFor="reg-head">Your Head</label>
                {heads.length ? (
                  <select id="reg-head" className="form-select" value={f.head_user_id} onChange={set('head_user_id')} data-testid="reg-head">
                    <option value="">Choose…</option>
                    {heads.map((h) => <option key={h.id} value={h.id}>{h.name} ({ch.department})</option>)}
                  </select>
                ) : <div className="small text-muted" data-testid="reg-no-head">{opts ? `${ch?.department || 'This channel'} has no Head yet, so executives cannot register for it.` : 'Loading…'}</div>}
              </div>
            )}
            {f.role === 'head' && ch?.has_head && <div className="alert alert-warning py-1 small mb-2">{ch.department} already has a Head. Register as an Executive, or contact the Super Admin.</div>}
            <button type="submit" className="btn w-100 text-white fw-semibold mb-2" style={{ background: BRAND }} disabled={busy || !opts} data-testid="reg-submit">{busy ? 'Sending…' : 'Register'}</button>
            <button type="button" className="btn btn-link btn-sm w-100 text-decoration-none" onClick={onBackToLogin}>I already have an account: sign in</button>
          </form>
        )}
      </div>
    </div>
  );
}
