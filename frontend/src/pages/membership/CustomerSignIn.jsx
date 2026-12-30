import React, { useState } from 'react';
import { Loader2, Mail, X } from 'lucide-react';
import * as api from '../../services/api';
import './membership.css';

/**
 * Customer sign-in for Membership and the Community (not the staff / partner sign-in).
 * Mobile number + email: the 4-digit code is emailed (same as the customer portal). New visitors can sign in too.
 */
export default function CustomerSignIn({ onClose, onSignedIn }) {
  const [step, setStep] = useState('details');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // +country code allowed for international visitors; a plain 10-digit number is Indian
  const phoneE164 = () => {
    const raw = phone.trim();
    const digits = raw.replace(/\D/g, '');
    if (raw.startsWith('+')) return `+${digits}`;
    return digits.length === 10 ? `+91${digits}` : `+${digits}`;
  };

  const send = async (e) => {
    if (e) e.preventDefault();
    setErr('');
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) { setErr('Please enter your mobile number (international numbers start with +).'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) { setErr('Please enter your email. The sign-in code is sent there.'); return; }
    setBusy(true);
    try {
      const r = await api.sendCustomerOtp(phoneE164(), email.trim());
      if (!r || !r.success) { setErr((r && r.error) || 'Could not send the code. Please try again.'); return; }
      setSentTo(r.masked_email || email.trim());
      setStep('code');
    } finally { setBusy(false); }
  };

  const verify = async (e) => {
    if (e) e.preventDefault();
    setErr('');
    if (!/^\d{4}$/.test(code.trim())) { setErr('Please enter the 4-digit code from your email.'); return; }
    setBusy(true);
    try {
      const r = await api.verifyCustomerOtp(phoneE164(), email.trim(), code.trim());
      if (!r || !r.success || !r.customer || !r.customer.token) { setErr((r && r.error) || 'That code did not work. Please request a new one.'); return; }
      try { localStorage.setItem('customerUser', JSON.stringify(r.customer)); } catch { /* private mode */ }
      onSignedIn(r.customer);
    } finally { setBusy(false); }
  };

  return (
    <div className="wgm-modal" role="dialog" aria-modal="true" aria-label="Sign in">
      <div className="box">
        <div className="hd">
          <h3>{step === 'details' ? 'Sign in' : 'Enter your code'}</h3>
          <button type="button" className="wgm-btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {step === 'details' ? (
          <form onSubmit={send}>
            <p className="wgm-muted" style={{ marginTop: 0 }}>New here? No problem: this also creates your account. We email you a 4-digit code.</p>
            <label className="wgm-label" htmlFor="wgs-phone">Mobile number</label>
            <input id="wgs-phone" className="wgm-input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210  or  +44 7700 900123" maxLength={20} />
            <label className="wgm-label" htmlFor="wgs-email">Email</label>
            <input id="wgs-email" className="wgm-input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" maxLength={120} />
            {err && <div className="wgm-msg" style={{ marginTop: 10 }}>{err}</div>}
            <button type="submit" className="wgm-btn go" style={{ width: '100%', marginTop: 12 }} disabled={busy}>
              {busy ? <Loader2 className="wgm-spin" size={16} /> : <Mail size={16} />} Send me the code
            </button>
          </form>
        ) : (
          <form onSubmit={verify}>
            <p className="wgm-muted" style={{ marginTop: 0 }}>We sent a 4-digit code to <b>{sentTo}</b>. It works for 10 minutes. Check Spam if you don't see it.</p>
            <input className="wgm-input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="1234" aria-label="4-digit code" style={{ fontSize: 22, letterSpacing: 8, textAlign: 'center' }} autoFocus />
            {err && <div className="wgm-msg" style={{ marginTop: 10 }}>{err}</div>}
            <button type="submit" className="wgm-btn go" style={{ width: '100%', marginTop: 12 }} disabled={busy}>
              {busy ? <Loader2 className="wgm-spin" size={16} /> : null} Sign in
            </button>
            <button type="button" className="wgm-btn ghost sm" style={{ width: '100%', marginTop: 6 }} onClick={() => { setStep('details'); setCode(''); setErr(''); }}>Change number or email</button>
          </form>
        )}
      </div>
    </div>
  );
}
