import React, { useEffect, useState } from 'react';
import { KeyRound, CheckCircle2, AlertCircle } from 'lucide-react';
import * as api from '../../services/api';
import { PASSWORD_RULE } from '../../components/security/SetPasswordPrompt';

// Part 2B: /set-password?token=...  (the link emailed when an admin creates an account or resets a
// password). The token is read once and removed from the address bar; it works once, for 24 hours.

const BRAND = '#FF6333';
const weak = (pw) => pw.length < 10 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw);

function readToken() {
  try {
    const t = new URLSearchParams(window.location.search).get('token') || '';
    if (t) window.history.replaceState(null, '', '/set-password'); // keep it out of history and referrers
    return t;
  } catch (e) { return ''; }
}

export default function SetPasswordPage() {
  const [token] = useState(readToken);
  const [state, setState] = useState({ loading: true, error: '', info: null });
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => {
    let alive = true;
    if (!token) { setState({ loading: false, error: 'This link is not complete. Open the link from your email again.', info: null }); return undefined; }
    api.accountLinkCheck(token)
      .then((d) => { if (alive) setState({ loading: false, error: '', info: d }); })
      .catch((e) => { if (alive) setState({ loading: false, error: e.message || 'This link does not work any more.', info: null }); });
    return () => { alive = false; };
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    if (weak(pw)) { setFormError(PASSWORD_RULE); return; }
    if (pw !== pw2) { setFormError('The two passwords do not match.'); return; }
    setBusy(true); setFormError('');
    try {
      setDone(await api.accountSetPassword(token, pw, pw2));
    } catch (err) {
      setFormError(err.message || 'Could not save the password.');
    } finally {
      setBusy(false);
    }
  };

  const signInUrl = (done?.sales_portal || state.info?.sales_portal) ? '/sales' : '/';
  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center p-3" style={{ background: 'linear-gradient(135deg,#0f172a,#1e293b)' }} data-testid="set-password-page">
      <div className="bg-white rounded-4 shadow p-4 w-100" style={{ maxWidth: 420 }}>
        <div className="text-center mb-3">
          <div className="d-inline-flex align-items-center justify-content-center rounded-circle mb-2" style={{ width: 56, height: 56, background: '#fff1ec' }}><KeyRound size={26} color={BRAND} /></div>
          <h1 className="h4 fw-bold mb-1">Set your WOW GOA password</h1>
        </div>
        {state.loading && <div className="text-center small text-muted">Checking the link…</div>}
        {!state.loading && state.error && (
          <div data-testid="sp-invalid">
            <div className="alert alert-danger d-flex gap-2 small"><AlertCircle size={16} className="mt-1 flex-shrink-0" /> <span>{state.error}</span></div>
            <a className="btn btn-light border w-100" href="/">Go to the home page</a>
          </div>
        )}
        {done && (
          <div data-testid="sp-done">
            <div className="alert alert-success d-flex gap-2 small"><CheckCircle2 size={18} className="flex-shrink-0" /> <span>{done.message || 'Your password is saved.'} Sign-in name: <strong>{done.username}</strong></span></div>
            <a className="btn w-100 text-white fw-semibold" style={{ background: BRAND }} href={signInUrl} data-testid="sp-signin">Sign in</a>
          </div>
        )}
        {!state.loading && state.info && !done && (
          <form onSubmit={submit} noValidate data-testid="sp-form">
            <p className="small text-muted text-center">Hello {state.info.name || state.info.username}. Sign-in name: <strong>{state.info.username}</strong></p>
            {formError && <div className="alert alert-danger py-2 small" role="alert" data-testid="sp-error">{formError}</div>}
            <label className="form-label small fw-semibold" htmlFor="sp-new">New password</label>
            <input id="sp-new" type="password" className="form-control mb-2" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="sp-new" />
            <label className="form-label small fw-semibold" htmlFor="sp-confirm">New password again</label>
            <input id="sp-confirm" type="password" className="form-control mb-1" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} data-testid="sp-confirm" />
            <div className="form-text mb-3">{PASSWORD_RULE}</div>
            <button type="submit" className="btn w-100 text-white fw-semibold" style={{ background: BRAND }} disabled={busy} data-testid="sp-save">{busy ? 'Saving…' : 'Save password'}</button>
          </form>
        )}
      </div>
    </div>
  );
}
