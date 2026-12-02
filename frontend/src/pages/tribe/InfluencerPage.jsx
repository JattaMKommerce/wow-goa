import React, { useCallback, useEffect, useState } from 'react';
import { Camera, CheckCircle2, Copy, ExternalLink, Link2, Loader2, LogOut, MousePointerClick, Users, Wallet } from 'lucide-react';
import * as api from '../../services/api';
import { NAVY, ORANGE } from '../../components/guides/GuideShared';
import { fmtDay } from '../../components/common/voucherModel';

/**
 * WOWGOA Tribe - influencer page (/stranger-trips/influencers).
 *   Not signed in: how it works + application form + sign-in.
 *   Signed in: status; once approved, a personal link for every upcoming Stranger Trip to post on Instagram,
 *   clicks, bookings and the fixed commission per confirmed booking. Influencers never see travellers' details.
 */

const inr = (v) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const CONTENT = ['Travel', 'Lifestyle', 'Food', 'Adventure', 'Fashion', 'Fitness', 'Other'];
const istDay = (utc) => { if (!utc) return ''; const d = new Date(String(utc).replace(' ', 'T') + 'Z'); return Number.isNaN(d.getTime()) ? utc : d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }); };

function Alert({ kind = 'info', children }) {
  const t = { info: ['#EEF2FF', '#3730A3'], warn: ['#FFFBEB', '#92400E'], error: ['#FEF2F2', '#991B1B'], ok: ['#ECFDF3', '#166534'] }[kind];
  return <div className="rounded-3 small mb-3" style={{ background: t[0], color: t[1], padding: '10px 14px' }} role={kind === 'error' ? 'alert' : undefined}>{children}</div>;
}

const EMPTY = {
  full_name: '', email: '', phone: '', city: '', instagram_handle: '', instagram_url: '', followers: '', content_type: '', other_links: '', about: '',
  upi_id: '', account_name: '', account_number: '', ifsc: '', bank_name: '', password: '', password2: '',
};

function ApplyForm({ onDone }) {
  const [f, setF] = useState(EMPTY);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (f.password !== f.password2) { setErr('The two passwords do not match.'); return; }
    setBusy(true);
    const { password2, ...rest } = f;
    const r = await api.tribeInfluencerApply({ ...rest, accept_terms: terms ? 1 : 0 });
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not send your application.'); return; }
    api.setInfluencerToken(r.token);
    onDone();
  };
  const L = (id, label, el, hint) => (
    <div className="mb-2">
      <label className="form-label small fw-semibold mb-1" htmlFor={id}>{label}</label>
      {el}
      {hint && <div className="form-text mt-0">{hint}</div>}
    </div>
  );
  return (
    <form onSubmit={submit} data-testid="influencer-apply-form">
      <div className="row g-2">
        <div className="col-md-6">{L('inf-name', 'Full name', <input id="inf-name" className="form-control" value={f.full_name} onChange={set('full_name')} maxLength={120} required />)}</div>
        <div className="col-md-6">{L('inf-city', 'City', <input id="inf-city" className="form-control" value={f.city} onChange={set('city')} maxLength={80} required />)}</div>
        <div className="col-md-6">{L('inf-email', 'Email (you sign in with this)', <input id="inf-email" type="email" className="form-control" value={f.email} onChange={set('email')} maxLength={190} required />)}</div>
        <div className="col-md-6">{L('inf-phone', 'Mobile number', <input id="inf-phone" type="tel" className="form-control" value={f.phone} onChange={set('phone')} maxLength={20} required />)}</div>
      </div>
      <div className="fw-bold small mt-3 mb-1 d-flex align-items-center gap-1"><Camera size={15} /> Your Instagram</div>
      <div className="row g-2">
        <div className="col-md-6">{L('inf-handle', 'Instagram username', <div className="input-group"><span className="input-group-text">@</span><input id="inf-handle" className="form-control" value={f.instagram_handle} onChange={set('instagram_handle')} maxLength={31} required /></div>)}</div>
        <div className="col-md-6">{L('inf-followers', 'Followers', <input id="inf-followers" type="number" min="0" className="form-control" value={f.followers} onChange={set('followers')} required />, 'No minimum. Every creator is welcome.')}</div>
        <div className="col-md-6">{L('inf-url', 'Profile link (optional)', <input id="inf-url" className="form-control" placeholder="https://instagram.com/yourname" value={f.instagram_url} onChange={set('instagram_url')} maxLength={300} />)}</div>
        <div className="col-md-6">{L('inf-content', 'Main type of content', (
          <select id="inf-content" className="form-select" value={f.content_type} onChange={set('content_type')} required>
            <option value="">Choose…</option>
            {CONTENT.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        ))}</div>
        <div className="col-12">{L('inf-links', 'Other channels (optional)', <input id="inf-links" className="form-control" placeholder="YouTube, blog…" value={f.other_links} onChange={set('other_links')} maxLength={500} />)}</div>
        <div className="col-12">{L('inf-about', 'Why do you want to promote Stranger Trips?', <textarea id="inf-about" className="form-control" rows={3} value={f.about} onChange={set('about')} maxLength={1000} required />)}</div>
      </div>
      <div className="fw-bold small mt-3 mb-1 d-flex align-items-center gap-1"><Wallet size={15} /> Where we pay your commission <span className="fw-normal text-muted">(optional)</span></div>
      <div className="text-muted small mb-2">A UPI ID, a bank account, or both. You can skip this now and add it later from your dashboard. Only WOW GOA's admin team can see these details.</div>
      <div className="row g-2">
        <div className="col-md-6">{L('inf-upi', 'UPI ID', <input id="inf-upi" className="form-control" placeholder="name@okbank" value={f.upi_id} onChange={set('upi_id')} maxLength={80} />)}</div>
        <div className="col-md-6">{L('inf-acname', 'Account holder name', <input id="inf-acname" className="form-control" value={f.account_name} onChange={set('account_name')} maxLength={120} />)}</div>
        <div className="col-md-4">{L('inf-acno', 'Account number', <input id="inf-acno" className="form-control" inputMode="numeric" value={f.account_number} onChange={set('account_number')} maxLength={20} />)}</div>
        <div className="col-md-4">{L('inf-ifsc', 'IFSC', <input id="inf-ifsc" className="form-control text-uppercase" value={f.ifsc} onChange={set('ifsc')} maxLength={11} />)}</div>
        <div className="col-md-4">{L('inf-bank', 'Bank name', <input id="inf-bank" className="form-control" value={f.bank_name} onChange={set('bank_name')} maxLength={80} />)}</div>
      </div>
      <div className="fw-bold small mt-3 mb-1">Your sign-in password</div>
      <div className="row g-2">
        <div className="col-md-6">{L('inf-pw', 'Password', <input id="inf-pw" type="password" autoComplete="new-password" className="form-control" value={f.password} onChange={set('password')} required />, 'At least 8 characters, with letters and numbers.')}</div>
        <div className="col-md-6">{L('inf-pw2', 'Password again', <input id="inf-pw2" type="password" autoComplete="new-password" className="form-control" value={f.password2} onChange={set('password2')} required />)}</div>
      </div>
      <div className="rounded-3 small my-3" style={{ background: '#F8FAFC', padding: '10px 12px' }}>
        <div className="fw-semibold mb-1">Influencer terms</div>
        <ul className="mb-0 ps-3 text-muted">
          <li>Mark your posts as an ad or paid partnership (#ad), as the advertising rules in India require.</li>
          <li>Show the trips honestly: real prices, real dates and what is included. No fake offers or fake urgency.</li>
          <li>You earn a fixed amount for each booking through your link that WOW GOA confirms (payment verified). Followers pay the normal price.</li>
          <li>Commission is paid by WOW GOA to your UPI / bank account. WOW GOA may suspend links that break these terms.</li>
        </ul>
      </div>
      <div className="form-check mb-3">
        <input className="form-check-input" type="checkbox" id="inf-terms" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
        <label className="form-check-label small" htmlFor="inf-terms">I accept the influencer terms.</label>
      </div>
      {err && <Alert kind="error">{err}</Alert>}
      <button type="submit" className="btn w-100 text-white fw-bold rounded-pill" style={{ background: ORANGE }} disabled={busy || !terms}>{busy ? 'Sending…' : 'Send my application'}</button>
    </form>
  );
}

function SignIn({ onDone }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    const r = await api.tribeInfluencerLogin(email.trim(), pw);
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not sign in.'); return; }
    api.setInfluencerToken(r.token);
    onDone();
  };
  return (
    <form onSubmit={submit} data-testid="influencer-signin-form">
      <div className="mb-2"><label className="form-label small fw-semibold mb-1" htmlFor="inf-login-email">Email</label><input id="inf-login-email" type="email" className="form-control" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
      <div className="mb-3"><label className="form-label small fw-semibold mb-1" htmlFor="inf-login-pw">Password</label><input id="inf-login-pw" type="password" autoComplete="current-password" className="form-control" value={pw} onChange={(e) => setPw(e.target.value)} required /></div>
      {err && <Alert kind="error">{err}</Alert>}
      <button type="submit" className="btn btn-dark w-100 rounded-pill fw-bold" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

/** Where commission is paid: optional at sign-up, added or changed here by the influencer. */
function PayoutBox({ payout, onSaved }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ upi_id: '', account_name: '', account_number: '', ifsc: '', bank_name: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(''); setMsg('');
    const r = await api.tribeInfluencerSavePayout(f);
    setBusy(false);
    if (!r.success) { setErr(r.error || 'Could not save.'); return; }
    setMsg(r.message || 'Saved.'); setOpen(false); setF({ upi_id: '', account_name: '', account_number: '', ifsc: '', bank_name: '' });
    onSaved(r.influencer);
  };
  const current = [payout.upi_id && `UPI ${payout.upi_id}`, payout.bank].filter(Boolean).join(' · ');
  return (
    <div className="bg-white rounded-4 shadow-sm" style={{ padding: '14px 16px' }} data-testid="payout-box">
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <div>
          <div className="fw-bold small d-flex align-items-center gap-1"><Wallet size={15} /> Where we pay your commission</div>
          <div className="small text-muted">{current || 'Not added yet.'}</div>
        </div>
        <button type="button" className="btn btn-sm btn-outline-dark rounded-pill" onClick={() => setOpen((v) => !v)}>{payout.missing ? 'Add payout details' : 'Change'}</button>
      </div>
      {payout.missing && !open && <div className="small mt-2" style={{ color: '#B45309' }}>Add a UPI ID or bank account so WOW GOA can pay your commission.</div>}
      {msg && <div className="small text-success mt-2">{msg}</div>}
      {open && (
        <form className="mt-3" onSubmit={save}>
          <div className="row g-2">
            <div className="col-md-6"><label className="form-label small mb-1" htmlFor="pay-upi">UPI ID</label><input id="pay-upi" className="form-control form-control-sm" placeholder="name@okbank" value={f.upi_id} onChange={set('upi_id')} maxLength={80} /></div>
            <div className="col-md-6"><label className="form-label small mb-1" htmlFor="pay-acname">Account holder name</label><input id="pay-acname" className="form-control form-control-sm" value={f.account_name} onChange={set('account_name')} maxLength={120} /></div>
            <div className="col-md-4"><label className="form-label small mb-1" htmlFor="pay-acno">Account number</label><input id="pay-acno" className="form-control form-control-sm" inputMode="numeric" value={f.account_number} onChange={set('account_number')} maxLength={20} /></div>
            <div className="col-md-4"><label className="form-label small mb-1" htmlFor="pay-ifsc">IFSC</label><input id="pay-ifsc" className="form-control form-control-sm text-uppercase" value={f.ifsc} onChange={set('ifsc')} maxLength={11} /></div>
            <div className="col-md-4"><label className="form-label small mb-1" htmlFor="pay-bank">Bank name</label><input id="pay-bank" className="form-control form-control-sm" value={f.bank_name} onChange={set('bank_name')} maxLength={80} /></div>
          </div>
          {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
          <button type="submit" className="btn btn-sm btn-dark rounded-pill mt-2" disabled={busy}>{busy ? 'Saving…' : 'Save payout details'}</button>
        </form>
      )}
    </div>
  );
}

function Stat({ icon, label, value, tone }) {
  return (
    <div className="col-6 col-lg">
      <div className="bg-white rounded-4 shadow-sm h-100" style={{ padding: '12px 14px' }}>
        <div className="text-muted small d-flex align-items-center gap-1">{icon}{label}</div>
        <div className="fw-bold fs-5" style={{ color: tone || NAVY }}>{value}</div>
      </div>
    </div>
  );
}

function Dashboard({ onSignOut }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState('');
  const load = useCallback(async () => {
    const r = await api.tribeInfluencerMe();
    if (r.success) setData(r);
    else if (r.httpStatus === 401) { api.setInfluencerToken(''); onSignOut(); }
    else setErr(r.error || 'Could not load your account.');
  }, [onSignOut]);
  useEffect(() => { load(); }, [load]);
  if (err) return <Alert kind="error">{err}</Alert>;
  if (!data) return <div className="text-muted py-5 text-center"><Loader2 size={18} className="me-2" />Loading…</div>;
  const me = data.influencer;
  const s = data.stats;
  const origin = window.location.origin;
  const copy = async (text, key) => {
    try { await navigator.clipboard.writeText(text); } catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    setCopied(key); setTimeout(() => setCopied(''), 2000);
  };
  return (
    <div data-testid="influencer-dashboard">
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <div className="fw-bold fs-4" style={{ color: NAVY }}>Hi {me.full_name}</div>
          <div className="text-muted small">@{me.instagram_handle} · {me.email}</div>
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill d-inline-flex align-items-center gap-1" onClick={() => { api.setInfluencerToken(''); onSignOut(); }}><LogOut size={14} /> Sign out</button>
      </div>
      {me.status === 'PENDING' && <Alert kind="warn"><strong>Your application is under review.</strong> We will email you when it is approved. Then your personal trip links appear here.</Alert>}
      {me.status === 'REJECTED' && <Alert kind="error"><strong>Your application was not approved.</strong> {me.review_note} {me.reapply_after && <>You can apply again from {istDay(me.reapply_after)}.</>}</Alert>}
      {me.status === 'SUSPENDED' && <Alert kind="error"><strong>Your account is suspended.</strong> {me.review_note} Your links do not earn commission while suspended.</Alert>}
      {me.status === 'APPROVED' && (
        <Alert kind="ok"><CheckCircle2 size={15} className="me-1" />You are approved. Your code is <strong data-testid="inf-code">{me.ref_code}</strong>. You earn <strong>{inr(me.commission_per_booking)}</strong> for every booking through your link that WOW GOA confirms.</Alert>
      )}
      <div className="row g-2 mb-4">
        <Stat icon={<MousePointerClick size={13} />} label="Link clicks" value={s.clicks} />
        <Stat icon={<Users size={13} />} label="Bookings" value={s.bookings} />
        <Stat icon={<CheckCircle2 size={13} />} label="Confirmed" value={s.confirmed} tone="#15803D" />
        <Stat icon={<Wallet size={13} />} label="Earned, not paid yet" value={inr(s.earned_unpaid)} tone="#B45309" />
        <Stat icon={<Wallet size={13} />} label="Paid to you" value={inr(s.paid)} tone="#15803D" />
      </div>

      {me.status === 'APPROVED' && (
        <>
          <h2 className="fw-bold fs-5 mb-2" style={{ color: NAVY }}>Your trip links</h2>
          <div className="text-muted small mb-3">Post these on Instagram (bio, stories, reels). Bookings through your link count for you.</div>
          {data.trips.length === 0 && <Alert>No trips are open right now. New trips appear here automatically.</Alert>}
          <div className="row g-3 mb-4">
            {data.trips.map((t) => {
              const link = origin + t.link_path;
              return (
                <div className="col-md-6" key={t.code}>
                  <div className="bg-white rounded-4 shadow-sm h-100 overflow-hidden" data-testid={`inf-trip-${t.code}`}>
                    {t.image_url ? <img src={t.image_url} alt="" style={{ width: '100%', height: 120, objectFit: 'cover' }} onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <div style={{ height: 6, background: ORANGE }} />}
                    <div style={{ padding: '12px 14px' }}>
                      <div className="fw-bold" style={{ color: NAVY }}>{t.title}</div>
                      <div className="text-muted small">{fmtDay(t.start_date)} · {t.duration_label} · {t.status_label}{t.from_price ? ` · from ${inr(t.from_price)}` : ''}</div>
                      <div className="input-group input-group-sm mt-2">
                        <span className="input-group-text"><Link2 size={14} /></span>
                        <input className="form-control" readOnly value={link} aria-label={`Your link for ${t.title}`} onFocus={(e) => e.target.select()} />
                        <button type="button" className="btn btn-dark" onClick={() => copy(link, t.code)}>{copied === t.code ? 'Copied!' : <><Copy size={13} className="me-1" />Copy</>}</button>
                      </div>
                      <div className="d-flex justify-content-between align-items-center mt-2 small">
                        <span className="text-muted">{t.clicks} click{t.clicks === 1 ? '' : 's'} · {t.bookings} booking{t.bookings === 1 ? '' : 's'} · {t.confirmed} confirmed</span>
                        <a href={t.link_path} target="_blank" rel="noreferrer" className="d-inline-flex align-items-center gap-1">Open <ExternalLink size={12} /></a>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <h2 className="fw-bold fs-5 mb-2" style={{ color: NAVY }}>Bookings through your links</h2>
      {data.bookings.length === 0 ? <div className="text-muted small mb-4">No bookings yet.</div> : (
        <div className="bg-white rounded-4 shadow-sm table-responsive mb-4">
          <table className="table align-middle mb-0 small">
            <thead className="table-light"><tr><th className="ps-3">Booking</th><th>Trip</th><th>Booked</th><th>Status</th><th className="text-end pe-3">Your commission</th></tr></thead>
            <tbody>
              {data.bookings.map((b) => (
                <tr key={b.code}>
                  <td className="ps-3">{b.code}</td>
                  <td>{b.trip}</td>
                  <td>{istDay(b.booked_at)}</td>
                  <td>{b.status_label}</td>
                  <td className="text-end pe-3">{b.commission === null ? <span className="text-muted">after confirmation</span> : <>{inr(b.commission)} <span className={`badge ${b.commission_status === 'PAID' ? 'bg-success' : 'bg-warning text-dark'}`}>{b.commission_status === 'PAID' ? 'Paid' : 'Unpaid'}</span></>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PayoutBox payout={me.payout} onSaved={(inf) => setData((d) => ({ ...d, influencer: inf }))} />
    </div>
  );
}

export default function InfluencerPage({ Shell }) {
  const [signedIn, setSignedIn] = useState(() => !!api.getInfluencerToken());
  const [tab, setTab] = useState('apply');
  const hero = (
    <div className="mb-2">
      <div className="text-uppercase fw-bold small mb-1" style={{ color: '#FDBA74', letterSpacing: 1 }}>WOWGOA Tribe · Stranger Trips · Influencers</div>
      <h1 className="fw-bold mb-1" style={{ color: '#fff', fontSize: 'clamp(1.6rem, 4vw, 2.2rem)' }}>Promote Stranger Trips on Instagram and earn</h1>
      <p className="mb-0" style={{ color: 'rgba(255,255,255,.75)', maxWidth: 640 }}>Get your own link for every trip. Earn a fixed amount for every booking WOW GOA confirms through your link.</p>
    </div>
  );
  return (
    <Shell hero={hero}>
      {signedIn ? <Dashboard onSignOut={() => setSignedIn(false)} /> : (
        <div className="row g-4">
          <div className="col-lg-5">
            <h2 className="fw-bold fs-5 mb-3" style={{ color: NAVY }}>How it works</h2>
            <ol className="list-unstyled small">
              {[['Apply', 'Fill the form with your Instagram details. No minimum followers.'], ['Get approved', 'Our team reviews your profile and emails you.'], ['Share your links', 'Every Stranger Trip gets your personal link. Post it on Instagram.'], ['Earn', 'A fixed amount for every booking through your link that WOW GOA confirms. Followers pay the normal price.']].map(([t, d], i) => (
                <li key={t} className="d-flex mb-3" style={{ gap: 10 }}>
                  <span className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold text-white flex-shrink-0" style={{ width: 28, height: 28, background: ORANGE }}>{i + 1}</span>
                  <span><span className="fw-semibold d-block">{t}</span><span className="text-muted">{d}</span></span>
                </li>
              ))}
            </ol>
          </div>
          <div className="col-lg-7">
            <div className="bg-white rounded-4 shadow-sm" style={{ padding: '16px 18px' }}>
              <div className="d-flex gap-2 mb-3" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'apply'} className={`btn btn-sm rounded-pill ${tab === 'apply' ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setTab('apply')}>Apply</button>
                <button type="button" role="tab" aria-selected={tab === 'signin'} className={`btn btn-sm rounded-pill ${tab === 'signin' ? 'btn-dark' : 'btn-outline-secondary'}`} onClick={() => setTab('signin')}>Already applied? Sign in</button>
              </div>
              {tab === 'apply' ? <ApplyForm onDone={() => setSignedIn(true)} /> : <SignIn onDone={() => setSignedIn(true)} />}
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}
