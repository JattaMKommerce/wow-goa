import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, KeyRound, RefreshCw, Copy, Download, AlertCircle } from 'lucide-react';
import * as api from '../../services/api';
import { qrSvgPath } from './qr';

// Two-step login settings for the signed-in account (any staff, partner or vendor account), plus,
// for a Super Admin, the list of accounts that have it on with a reset for a lost phone.

const istTime = (utc) => {
  if (!utc) return '—';
  const d = new Date(String(utc).replace(' ', 'T') + 'Z');
  return isNaN(d) ? utc : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

function QrCode({ text }) {
  const qr = qrSvgPath(text);
  if (!qr) return null;
  return (
    <svg data-testid="mfa-qr" viewBox={`0 0 ${qr.size} ${qr.size}`} width="196" height="196" role="img" aria-label="QR code to scan with your authenticator app"
      style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8 }} shapeRendering="crispEdges">
      <path d={qr.d} fill="#000" />
    </svg>
  );
}

function BackupCodes({ codes, onDone }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `WOW GOA two-step login backup codes\nEach code works once.\n\n${codes.join('\n')}\n`;
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); } catch (e) { setCopied(false); } };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'wowgoa-backup-codes.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="border border-warning rounded-3 p-3 bg-warning-subtle" data-testid="mfa-backup-codes">
      <div className="fw-semibold mb-1">Save your backup codes now</div>
      <div className="small mb-2">If you lose your phone, each of these codes lets you sign in once. They are shown only this time.</div>
      <div className="d-grid gap-1 mb-3" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', fontFamily: 'monospace', fontSize: 15 }}>
        {codes.map((c) => <div key={c} className="bg-white rounded px-2 py-1 text-center" data-testid="mfa-backup-code">{c}</div>)}
      </div>
      <div className="d-flex gap-2 flex-wrap mb-2">
        <button type="button" className="btn btn-sm btn-outline-dark" onClick={copy}><Copy size={14} className="me-1" />{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="btn btn-sm btn-outline-dark" onClick={download}><Download size={14} className="me-1" />Download</button>
      </div>
      <label className="form-check small">
        <input type="checkbox" className="form-check-input" data-testid="mfa-saved-check" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span className="form-check-label">I have saved these codes somewhere safe</span>
      </label>
      <button type="button" className="btn btn-dark btn-sm mt-2" data-testid="mfa-done" disabled={!saved} onClick={onDone}>Done</button>
    </div>
  );
}

function PasswordAndCode({ title, note, needCode, codeHint, submitLabel, danger, onSubmit, onCancel, testid }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onSubmit(password, code.trim()); } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="border rounded-3 p-3" data-testid={testid}>
      <div className="fw-semibold mb-1">{title}</div>
      {note && <div className="small text-secondary mb-2">{note}</div>}
      <div className="row g-2">
        <div className="col-sm-6">
          <label className="form-label small mb-1" htmlFor={`${testid}-pw`}>Your current password</label>
          <input id={`${testid}-pw`} type="password" className="form-control" autoComplete="current-password" data-testid={`${testid}-password`}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {needCode && (
          <div className="col-sm-6">
            <label className="form-label small mb-1" htmlFor={`${testid}-code`}>{codeHint || 'Code from your app'}</label>
            <input id={`${testid}-code`} className="form-control" inputMode="numeric" autoComplete="one-time-code" data-testid={`${testid}-code`}
              value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
        )}
      </div>
      {error && <div className="text-danger small mt-2" data-testid={`${testid}-error`}>{error}</div>}
      <div className="d-flex gap-2 mt-3">
        <button type="submit" className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-dark'}`} disabled={busy} data-testid={`${testid}-submit`}>{busy ? 'Please wait…' : submitLabel}</button>
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function SuperAdminResets() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    setError('');
    try { setRows((await api.mfaAdminList()).accounts || []); } catch (e) { setError(e.message); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const reset = async (r) => {
    if (!window.confirm(`Turn off two-step login for ${r.name}? Use this only after checking it is really them (for example by phone). They will sign in with the password only until they set it up again.`)) return;
    setMsg(''); setError('');
    try { const res = await api.mfaAdminReset(r.user_id); setMsg(res.message); load(); } catch (e) { setError(e.message); }
  };
  return (
    <div className="border rounded-3 p-3 mt-4" data-testid="mfa-admin">
      <div className="d-flex justify-content-between align-items-center mb-2">
        <div className="fw-semibold">Accounts with two-step login on</div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={load} aria-label="Refresh list"><RefreshCw size={14} /></button>
      </div>
      <div className="small text-secondary mb-2">Someone lost their phone and their backup codes? Check it is really them, then reset here. Every reset goes into the Audit Log.</div>
      {msg && <div className="alert alert-success py-2 small">{msg}</div>}
      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {rows === null ? <div className="small text-secondary">Loading…</div> : rows.length === 0 ? (
        <div className="small text-secondary" data-testid="mfa-admin-empty">Nobody has switched it on yet.</div>
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead><tr><th>Account</th><th>Role</th><th>On since</th><th>Backup codes</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.user_id} data-testid="mfa-admin-row">
                  <td><div className="fw-semibold">{r.name}</div><div className="small text-secondary">{r.email || r.username}</div></td>
                  <td className="small">{r.role}</td>
                  <td className="small">{istTime(r.enabled_at)}</td>
                  <td className="small">{r.backup_codes_left} left{r.locked ? <span className="badge bg-danger ms-1">locked</span> : null}</td>
                  <td className="text-end"><button type="button" className="btn btn-sm btn-outline-danger" data-testid="mfa-admin-reset" onClick={() => reset(r)}>Reset</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function TwoStepLoginPanel({ isSuperAdmin = false }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState(''); // '', 'start', 'scan', 'codes', 'off', 'newcodes'
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState([]);
  const [stepError, setStepError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try { setStatus(await api.mfaStatus()); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true); setStepError('');
    try {
      const res = await api.mfaSetupConfirm(code.trim());
      setCodes(res.backup_codes || []); setSetup(null); setCode(''); setMode('codes'); setStatus(res);
    } catch (err) { setStepError(err.message); }
    setBusy(false);
  };

  if (error) return <div className="p-3"><div className="alert alert-danger"><AlertCircle size={16} className="me-1" />{error}</div></div>;
  if (!status) return <div className="p-3 text-secondary">Loading…</div>;

  return (
    <div className="p-2 p-md-3" style={{ maxWidth: 820 }} data-testid="mfa-panel">
      <div className="d-flex align-items-center gap-2 mb-2">
        {status.enabled ? <ShieldCheck size={22} className="text-success" /> : <ShieldOff size={22} className="text-secondary" />}
        <h5 className="m-0">Two-step login</h5>
        <span className={`badge ${status.enabled ? 'bg-success' : 'bg-secondary'}`} data-testid="mfa-state">{status.enabled ? 'On' : 'Off'}</span>
      </div>
      <p className="text-secondary small">
        After your password, WOW GOA also asks for a 6-digit code from an authenticator app on your phone (Google Authenticator,
        Microsoft Authenticator or Authy). Someone who learns your password still cannot sign in without your phone.
      </p>

      {!status.available && (
        <div className="alert alert-info small" data-testid="mfa-unavailable">Two-step login is not switched on for this server yet. The administrator runs the setup step first.</div>
      )}

      {status.available && !status.enabled && mode === '' && (
        <div className="border rounded-3 p-3">
          {status.recommended && <div className="alert alert-warning py-2 small mb-3">Recommended for your account: Admin accounts can see and change everything.</div>}
          <ol className="small mb-3 ps-3">
            <li>Install an authenticator app on your phone.</li>
            <li>Scan the QR code we show you (or type the key).</li>
            <li>Type the 6-digit code from the app, then save your backup codes.</li>
          </ol>
          <button type="button" className="btn btn-dark" data-testid="mfa-start" onClick={() => setMode('start')}><KeyRound size={16} className="me-1" />Set up two-step login</button>
        </div>
      )}

      {mode === 'start' && (
        <PasswordAndCode testid="mfa-start-form" title="Step 1 of 3: confirm it is you" submitLabel="Continue"
          onCancel={() => setMode('')}
          onSubmit={async (password) => { const res = await api.mfaSetupStart(password); setSetup(res); setMode('scan'); }} />
      )}

      {mode === 'scan' && setup && (
        <form onSubmit={confirm} className="border rounded-3 p-3" data-testid="mfa-scan">
          <div className="fw-semibold mb-2">Step 2 of 3: add WOW GOA to your app</div>
          <div className="d-flex gap-4 flex-wrap align-items-start">
            <QrCode text={setup.otpauth_uri} />
            <div style={{ minWidth: 240, flex: 1 }}>
              <div className="small mb-1">In the app choose <b>Add account → Scan a QR code</b>. Can't scan? Choose <b>Enter a setup key</b> and type:</div>
              <div className="bg-light rounded px-2 py-2 mb-1" style={{ fontFamily: 'monospace', fontSize: 15, wordBreak: 'break-all' }} data-testid="mfa-secret">{setup.secret}</div>
              <div className="small text-secondary mb-2">Account: {setup.account_label} · Type: time-based</div>
              <a className="small d-inline-block mb-3" href={setup.otpauth_uri}>On this phone? Open it in your authenticator app</a>
              <label className="form-label small mb-1 d-block" htmlFor="mfa-confirm-code">Step 3 of 3: type the 6-digit code the app shows</label>
              <div className="d-flex gap-2">
                <input id="mfa-confirm-code" className="form-control" style={{ maxWidth: 160, letterSpacing: 4 }} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                  data-testid="mfa-confirm-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
                <button type="submit" className="btn btn-dark" disabled={busy || code.length !== 6} data-testid="mfa-confirm">{busy ? 'Checking…' : 'Turn on'}</button>
              </div>
              {stepError && <div className="text-danger small mt-2" data-testid="mfa-confirm-error">{stepError}</div>}
              <button type="button" className="btn btn-link btn-sm px-0 mt-2" onClick={() => { setMode(''); setSetup(null); setCode(''); setStepError(''); }}>Cancel</button>
            </div>
          </div>
        </form>
      )}

      {mode === 'codes' && codes.length > 0 && <BackupCodes codes={codes} onDone={() => { setCodes([]); setMode(''); load(); }} />}

      {status.enabled && mode === '' && (
        <div className="border rounded-3 p-3">
          <div className="small mb-3">
            On since {istTime(status.enabled_at)} · <span data-testid="mfa-backup-left">{status.backup_codes_left}</span> backup codes left
            {status.backup_codes_left <= 3 && <span className="text-danger ms-1">— make new ones soon</span>}
          </div>
          <div className="d-flex gap-2 flex-wrap">
            <button type="button" className="btn btn-sm btn-outline-dark" data-testid="mfa-new-codes" onClick={() => setMode('newcodes')}>New backup codes</button>
            <button type="button" className="btn btn-sm btn-outline-danger" data-testid="mfa-turn-off" onClick={() => setMode('off')}>Turn off</button>
          </div>
        </div>
      )}

      {mode === 'newcodes' && (
        <PasswordAndCode testid="mfa-newcodes-form" title="Make new backup codes" note="Your old backup codes stop working." needCode codeHint="6-digit code from your app" submitLabel="Make new codes"
          onCancel={() => setMode('')}
          onSubmit={async (pw, c) => { const res = await api.mfaNewBackupCodes(pw, c); setStatus(res); setCodes(res.backup_codes || []); setMode('codes'); }} />
      )}

      {mode === 'off' && (
        <PasswordAndCode testid="mfa-off-form" title="Turn off two-step login" note="Your account will be protected by the password only." needCode codeHint="Code from your app (or a backup code)" submitLabel="Turn off" danger
          onCancel={() => setMode('')}
          onSubmit={async (pw, c) => { const res = await api.mfaDisable(pw, c); setStatus(res); setMode(''); }} />
      )}

      {isSuperAdmin && status.available && <SuperAdminResets />}
    </div>
  );
}
