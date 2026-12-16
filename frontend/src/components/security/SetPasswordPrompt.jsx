import React, { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';

/**
 * Part 2B: "choose your own password" step at the first sign-in with a temporary password.
 * Mounted once (main.jsx). loginUser() and b2bLogin() call askNewPassword(save, info) when the server
 * answers status "password_change_required"; save(newPassword, confirm) must resolve, or throw
 * Error(message) to show it. askNewPassword resolves with the new password, or null when cancelled.
 */
let hostOpen = null;

export const PASSWORD_RULE = 'At least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.';
const weak = (pw) => pw.length < 10 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw);

export function askNewPassword(save, info = {}) {
  if (!hostOpen) {
    return (async () => {
      const pw = window.prompt((info.error || 'Choose your own password.') + '\n' + PASSWORD_RULE);
      if (!pw) return null;
      try { await save(pw, pw); return pw; } catch (e) { window.alert(e.message); return null; }
    })();
  }
  return hostOpen(save, info);
}

export default function SetPasswordPromptHost() {
  const [req, setReq] = useState(null); // { save, info, resolve }
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    hostOpen = (save, info) => new Promise((resolve) => {
      setPw(''); setPw2(''); setError(''); setBusy(false);
      setReq({ save, info, resolve });
    });
    return () => { hostOpen = null; };
  }, []);
  useEffect(() => { if (req && ref.current) ref.current.focus(); }, [req]);

  if (!req) return null;
  const close = (v) => { const r = req; setReq(null); r.resolve(v); };
  const submit = async (e) => {
    e.preventDefault();
    if (weak(pw)) { setError(PASSWORD_RULE); return; }
    if (pw !== pw2) { setError('The two passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      await req.save(pw, pw2);
      close(pw);
    } catch (err) {
      setBusy(false);
      setError((err && err.message) || 'Could not save the password.');
    }
  };

  return (
    <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3" style={{ zIndex: 3000, background: 'rgba(15,23,42,.6)' }} role="dialog" aria-modal="true" aria-labelledby="first-login-title">
      <form onSubmit={submit} className="bg-white rounded-4 shadow p-4 w-100" style={{ maxWidth: 420 }} data-testid="first-login-modal">
        <div className="d-flex align-items-center gap-2 mb-2"><KeyRound size={20} className="text-primary" /><h2 id="first-login-title" className="h5 fw-bold mb-0">Choose your own password</h2></div>
        <p className="small text-muted mb-3">{req.info.error || 'You signed in with a temporary password.'} {req.info.username ? <>Account: <strong>{req.info.username}</strong>.</> : null}</p>
        {error && <div className="alert alert-danger py-2 small" role="alert" data-testid="first-login-error">{error}</div>}
        <label className="form-label small fw-semibold" htmlFor="first-login-new">New password</label>
        <input id="first-login-new" ref={ref} type="password" className="form-control mb-2" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="first-login-new" />
        <label className="form-label small fw-semibold" htmlFor="first-login-confirm">New password again</label>
        <input id="first-login-confirm" type="password" className="form-control mb-1" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} data-testid="first-login-confirm" />
        <div className="form-text mb-3">{PASSWORD_RULE}</div>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-light border flex-fill" onClick={() => close(null)} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary flex-fill" disabled={busy} data-testid="first-login-save">{busy ? 'Saving…' : 'Save and sign in'}</button>
        </div>
      </form>
    </div>
  );
}
