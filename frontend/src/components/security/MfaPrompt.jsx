import React, { useEffect, useRef, useState } from 'react';

/**
 * Two-step login code prompt. Mounted once (main.jsx). loginUser() and b2bLogin() call
 * askMfaCode(verify) when the server answers mfa_required, so every sign-in page gets it.
 * verify(code) must resolve with the result, or throw Error(message) to show it and let the
 * person try again. askMfaCode resolves with that result, or null when cancelled.
 */
let hostOpen = null;

export function askMfaCode(verify, message) {
  if (!hostOpen) {
    // no host mounted (should not happen): plain browser prompt as a fallback
    return (async () => {
      for (let i = 0; i < 5; i++) {
        const code = window.prompt(message || 'Enter the 6-digit code from your authenticator app');
        if (code === null) return null;
        try { return await verify(code.trim()); } catch (e) { window.alert(e.message); if (e.fatal) return null; }
      }
      return null;
    })();
  }
  return hostOpen(verify, message);
}

export default function MfaPromptHost() {
  const [req, setReq] = useState(null); // { verify, message, resolve }
  const [code, setCode] = useState('');
  const [useBackup, setUseBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    hostOpen = (verify, message) => new Promise((resolve) => {
      setCode(''); setError(''); setUseBackup(false); setBusy(false);
      setReq({ verify, message, resolve });
    });
    return () => { hostOpen = null; };
  }, []);

  useEffect(() => { if (req && inputRef.current) inputRef.current.focus(); }, [req, useBackup]);

  if (!req) return null;

  const close = (value) => { const r = req; setReq(null); r.resolve(value); };
  const submit = async (e) => {
    e.preventDefault();
    const c = code.trim();
    if (!c) { setError(useBackup ? 'Type one of your backup codes.' : 'Type the 6-digit code.'); return; }
    setBusy(true); setError('');
    try {
      const result = await req.verify(c);
      close(result);
    } catch (err) {
      setBusy(false);
      if (err && err.fatal) { close(null); return; }
      setError((err && err.message) || 'That code did not work.');
      setCode('');
    }
  };

  return (
    <div data-testid="mfa-prompt" role="dialog" aria-modal="true" aria-labelledby="mfa-title"
      style={{ position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(9,19,31,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <form onSubmit={submit} style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 380, padding: 24, boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
        <div style={{ fontSize: 30, lineHeight: 1 }}>🔐</div>
        <h5 id="mfa-title" style={{ margin: '10px 0 6px', fontWeight: 700, color: '#0D1B2E' }}>Two-step login</h5>
        <p style={{ fontSize: 14, color: '#475569', margin: '0 0 14px' }}>
          {useBackup ? 'Type one of the backup codes you saved when you set up two-step login. Each code works once.'
            : 'Open your authenticator app and type the 6-digit code shown for WOW GOA.'}
        </p>
        <input
          ref={inputRef}
          data-testid="mfa-code"
          className="form-control form-control-lg text-center"
          style={{ letterSpacing: useBackup ? 2 : 8, fontWeight: 600 }}
          inputMode={useBackup ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          maxLength={useBackup ? 9 : 6}
          placeholder={useBackup ? 'xxxx-xxxx' : '123456'}
          value={code}
          onChange={(e) => setCode(useBackup ? e.target.value : e.target.value.replace(/\D/g, ''))}
          disabled={busy}
        />
        {error && <div data-testid="mfa-error" className="text-danger small mt-2">{error}</div>}
        <button type="submit" data-testid="mfa-submit" className="btn btn-primary w-100 mt-3" disabled={busy}>
          {busy ? 'Checking…' : 'Verify and sign in'}
        </button>
        <div className="d-flex justify-content-between mt-3" style={{ fontSize: 13 }}>
          <button type="button" data-testid="mfa-toggle-backup" className="btn btn-link p-0" style={{ fontSize: 13 }} disabled={busy}
            onClick={() => { setUseBackup(!useBackup); setCode(''); setError(''); }}>
            {useBackup ? 'Use the app code' : 'Lost your phone? Use a backup code'}
          </button>
          <button type="button" data-testid="mfa-cancel" className="btn btn-link p-0 text-secondary" style={{ fontSize: 13 }} disabled={busy} onClick={() => close(null)}>
            Cancel
          </button>
        </div>
        <p style={{ fontSize: 12, color: '#94a3b8', margin: '12px 0 0' }}>No phone and no backup codes? Ask the Super Admin to reset your two-step login.</p>
      </form>
    </div>
  );
}
