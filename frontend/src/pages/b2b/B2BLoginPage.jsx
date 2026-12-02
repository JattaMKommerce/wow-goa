import React, { useState } from 'react';
import { Building2, Lock, User, ArrowRight, ShieldCheck, AlertCircle, Compass, Eye, EyeOff, Hotel, Car, Sparkles, Wallet, Users, BarChart3, Mail, MessageCircle, ArrowLeft } from 'lucide-react';
import * as api from '../../services/api';
import ForgotPasswordModal from '../../components/ForgotPasswordModal';

// What partners can do in the portal (real portal sections: inventory, custom trips, wallet, customers, reports)
const FEATURES = [
  [Hotel, 'Hotels & resorts', 'Book Goa stays for your clients from one place.'],
  [Car, 'Self-drive & rides', 'Add self-drive cars and transfers to any trip.'],
  [Sparkles, 'Custom trips', 'Build complete itineraries with stays, rides and experiences.'],
  [Wallet, 'Partner wallet', 'Pay for bookings from your prepaid agency wallet.'],
  [Users, 'Your customers', 'Keep your clients and their bookings organised.'],
  [BarChart3, 'Reports', 'Track bookings and spending for your agency.'],
];

export default function B2BLoginPage({ onLoginSuccess, onNavigateHome, onNavigateRegister }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!username || !password) {
      setError('Please enter your agency username/email and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.b2bLogin(username, password);
      if (res && res.user) {
        onLoginSuccess(res.user);
      } else {
        setError('Login failed: Invalid server response.');
      }
    } catch (err) {
      setError(err.message || 'Authentication failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="b2bl-page min-vh-100 d-flex flex-column">
      <style>{`
        .b2bl-page { position: relative; overflow: hidden; color: #fff;
          background: radial-gradient(1200px 600px at 85% -10%, rgba(255,193,7,.16), transparent 60%),
                      radial-gradient(900px 500px at -10% 110%, rgba(255,99,51,.18), transparent 60%),
                      linear-gradient(140deg, #08121F 0%, #0D1B2E 45%, #13294A 100%); }
        .b2bl-page::before { content: ''; position: absolute; inset: 0; pointer-events: none; opacity: .35;
          background-image: radial-gradient(rgba(255,255,255,.08) 1px, transparent 1px); background-size: 26px 26px;
          mask-image: linear-gradient(180deg, rgba(0,0,0,.9), transparent 85%); -webkit-mask-image: linear-gradient(180deg, rgba(0,0,0,.9), transparent 85%); }
        .b2bl-page > * { position: relative; z-index: 1; }
        .b2bl-logo { width: 40px; height: 40px; border-radius: 12px; background: linear-gradient(135deg, #FFC107, #FF9F1C); color: #0D1B2E;
          display: flex; align-items: center; justify-content: center; box-shadow: 0 6px 18px rgba(255,193,7,.35); }
        .b2bl-tag { background: rgba(255,193,7,.14); color: #FFC94D; border: 1px solid rgba(255,193,7,.35); font-size: 10px; font-weight: 800;
          letter-spacing: .08em; padding: 3px 9px; border-radius: 999px; }
        .b2bl-back { color: #E2E8F0; border: 1px solid rgba(255,255,255,.22); background: rgba(255,255,255,.04); border-radius: 999px;
          padding: 7px 16px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; transition: all .2s; }
        .b2bl-back:hover { background: rgba(255,255,255,.12); color: #fff; border-color: rgba(255,255,255,.4); }
        .b2bl-eyebrow { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
          color: #FFC94D; background: rgba(255,193,7,.1); border: 1px solid rgba(255,193,7,.28); padding: 6px 12px; border-radius: 999px; }
        .b2bl-title { font-size: clamp(30px, 3.4vw, 44px); line-height: 1.12; font-weight: 800; letter-spacing: -.02em; margin: 18px 0 14px; color: #fff !important; }
        .b2bl-title span { background: linear-gradient(90deg, #FFC107, #FF8A3D); -webkit-background-clip: text; background-clip: text; color: transparent; }
        .b2bl-lead { color: #B6C2D4; font-size: 16px; max-width: 520px; line-height: 1.6; }
        .b2bl-feat { display: flex; gap: 12px; align-items: flex-start; padding: 14px; border-radius: 14px; height: 100%;
          background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); transition: background .2s, border-color .2s; }
        .b2bl-feat:hover { background: rgba(255,255,255,.07); border-color: rgba(255,193,7,.3); }
        .b2bl-feat-ic { width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
          background: rgba(255,193,7,.14); color: #FFC94D; }
        .b2bl-feat b { display: block; font-size: 14px; color: #fff; margin-bottom: 2px; }
        .b2bl-feat small { color: #94A3B8; font-size: 12.5px; line-height: 1.45; display: block; }
        .b2bl-card { background: #fff; color: #0D1B2E; border-radius: 22px; overflow: hidden; max-width: 460px; width: 100%;
          box-shadow: 0 30px 80px rgba(0,0,0,.45), 0 0 0 1px rgba(255,255,255,.06); }
        .b2bl-card-bar { height: 5px; background: linear-gradient(90deg, #FFC107, #FF6333); }
        .b2bl-card-ic { width: 52px; height: 52px; border-radius: 15px; background: linear-gradient(135deg, #0D1B2E, #1E3E62); color: #FFC107;
          display: flex; align-items: center; justify-content: center; box-shadow: 0 8px 20px rgba(13,27,46,.25); }
        .b2bl-card h1 { font-size: 24px; font-weight: 800; color: #0D1B2E; margin: 16px 0 4px; letter-spacing: -.01em; }
        .b2bl-card .b2bl-sub { color: #64748B; font-size: 14px; margin: 0; }
        .b2bl-label { font-size: 12px; font-weight: 700; color: #334155; margin-bottom: 6px; display: block; }
        .b2bl-field { position: relative; }
        .b2bl-field > svg { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: #94A3B8; pointer-events: none; transition: color .2s; }
        .b2bl-input { width: 100%; height: 50px; border-radius: 12px; border: 1.5px solid #E2E8F0; background: #F8FAFC; padding: 0 46px 0 44px;
          font-size: 15px; color: #0D1B2E; outline: none; transition: border-color .2s, box-shadow .2s, background .2s; }
        .b2bl-input::placeholder { color: #A0AEC0; }
        .b2bl-input:focus { border-color: #FFB300; background: #fff; box-shadow: 0 0 0 4px rgba(255,193,7,.18); }
        .b2bl-field:focus-within > svg { color: #E59A00; }
        .b2bl-eye { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); border: 0; background: transparent; color: #64748B;
          width: 36px; height: 36px; border-radius: 9px; display: flex; align-items: center; justify-content: center; }
        .b2bl-eye:hover { background: #EEF2F7; color: #0D1B2E; }
        .b2bl-forgot { color: #E8590C; font-size: 13px; font-weight: 700; text-decoration: none; }
        .b2bl-forgot:hover { color: #C2410C; text-decoration: underline; }
        .b2bl-submit { height: 52px; border: 0; border-radius: 14px; width: 100%; font-weight: 800; font-size: 16px; color: #0D1B2E;
          background: linear-gradient(135deg, #FFC107 0%, #FFA41B 100%); box-shadow: 0 10px 24px rgba(255,166,27,.35);
          display: flex; align-items: center; justify-content: center; gap: 8px; transition: transform .15s, box-shadow .2s, filter .2s; }
        .b2bl-submit:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 14px 30px rgba(255,166,27,.45); filter: saturate(1.05); }
        .b2bl-submit:disabled { opacity: .75; }
        .b2bl-or { display: flex; align-items: center; gap: 12px; color: #94A3B8; font-size: 12px; margin: 22px 0 14px; }
        .b2bl-or::before, .b2bl-or::after { content: ''; flex: 1; height: 1px; background: #E2E8F0; }
        .b2bl-register { height: 48px; width: 100%; border-radius: 14px; border: 1.5px solid #0D1B2E; background: #fff; color: #0D1B2E;
          font-weight: 700; font-size: 14px; display: flex; align-items: center; justify-content: center; gap: 8px; transition: all .2s; }
        .b2bl-register:hover { background: #0D1B2E; color: #fff; }
        .b2bl-foot { background: #F8FAFC; border-top: 1px solid #EEF2F7; padding: 16px 28px; font-size: 12.5px; color: #64748B; }
        .b2bl-foot a { color: #0D1B2E; font-weight: 700; text-decoration: none; }
        .b2bl-foot a:hover { color: #E8590C; }
        .b2bl-alert { background: #FEF2F2; border: 1px solid #FECACA; color: #B91C1C; border-radius: 12px; padding: 10px 12px; font-size: 13px; }
        @media (max-width: 991.98px) { .b2bl-title { margin-top: 12px; } }
        @media (max-width: 575.98px) {
          .b2bl-card { border-radius: 18px; }
          .b2bl-card-body { padding: 24px 20px !important; }
          .b2bl-foot { padding: 14px 20px; }
          .b2bl-back span { display: none; }
        }
      `}</style>

      {/* Top bar */}
      <div className="container py-3 d-flex justify-content-between align-items-center">
        <button type="button" className="d-flex align-items-center gap-2 border-0 bg-transparent p-0 text-white" onClick={onNavigateHome} aria-label="WOW GOA home">
          <div className="b2bl-logo"><Compass size={22} /></div>
          <span className="fw-bold fs-5 font-heading" style={{ letterSpacing: '.02em' }}>WOW GOA</span>
          <span className="b2bl-tag">B2B PORTAL</span>
        </button>
        <button type="button" className="b2bl-back" onClick={onNavigateHome}>
          <ArrowLeft size={15} /><span>Back to Main Website</span>
        </button>
      </div>

      {/* Main */}
      <div className="container flex-grow-1 d-flex align-items-center py-4 py-lg-5">
        <div className="row w-100 g-4 g-xl-5 align-items-center justify-content-center mx-0">
          {/* Left: partner network */}
          <div className="col-lg-6 col-xl-7 order-2 order-lg-1">
            <div className="d-none d-lg-block">
              <div className="b2bl-eyebrow"><ShieldCheck size={14} />WOW GOA Partner Network</div>
              <h2 className="b2bl-title font-heading">Book Goa for your clients,<br /><span>all in one partner portal.</span></h2>
              <p className="b2bl-lead mb-4">For travel agents and corporate partners: stays, rides and complete trips, paid from your agency wallet and tracked in one place.</p>
            </div>
            <div className="row g-3">
              {FEATURES.map(([Icon, title, text]) => (
                <div className="col-sm-6" key={title}>
                  <div className="b2bl-feat">
                    <div className="b2bl-feat-ic"><Icon size={18} /></div>
                    <div><b>{title}</b><small>{text}</small></div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right: sign-in card */}
          <div className="col-lg-6 col-xl-5 order-1 order-lg-2 d-flex justify-content-center justify-content-lg-end">
            <div className="b2bl-card animate-fade-in">
              <div className="b2bl-card-bar" />
              <div className="b2bl-card-body p-4 p-sm-5 pb-sm-4">
                <div className="b2bl-card-ic"><Building2 size={26} /></div>
                <h1 className="font-heading">B2B Partner Portal</h1>
                <p className="b2bl-sub">Travel Agent &amp; Corporate Business Channel Login</p>

                {error && (
                  <div className="b2bl-alert d-flex align-items-center gap-2 mt-3" role="alert">
                    <AlertCircle size={16} className="flex-shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="mt-4">
                  <div className="mb-3">
                    <label className="b2bl-label" htmlFor="b2b-username">Agency username or email</label>
                    <div className="b2bl-field">
                      <User size={18} />
                      <input
                        id="b2b-username"
                        type="text"
                        className="b2bl-input"
                        placeholder="e.g. partner_agency or email@agency.com"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        autoComplete="username"
                        required
                      />
                    </div>
                  </div>

                  <div className="mb-2">
                    <label className="b2bl-label" htmlFor="b2b-password">Password</label>
                    <div className="b2bl-field">
                      <Lock size={18} />
                      <input
                        id="b2b-password"
                        type={showPassword ? 'text' : 'password'}
                        className="b2bl-input"
                        placeholder="Enter partner account password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="current-password"
                        required
                      />
                      <button type="button" className="b2bl-eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  <div className="text-end mb-4">
                    <a
                      href="#forgot"
                      className="b2bl-forgot"
                      onClick={(e) => {
                        e.preventDefault();
                        setShowForgotPassword(true);
                      }}
                    >
                      Forgot Password?
                    </a>
                  </div>

                  <button type="submit" disabled={loading} className="b2bl-submit font-heading">
                    {loading ? (
                      <>
                        <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                        <span>Authenticating Agency...</span>
                      </>
                    ) : (
                      <>
                        <span>Enter B2B Portal</span>
                        <ArrowRight size={18} />
                      </>
                    )}
                  </button>
                </form>

                <div className="b2bl-or">New to WOW GOA Partner Network?</div>
                <button type="button" className="b2bl-register" onClick={onNavigateRegister}>
                  Register as Partner / Vendor <ArrowRight size={16} />
                </button>
              </div>

              <div className="b2bl-foot">
                <div className="d-flex align-items-center gap-2 mb-2" style={{ color: '#166534', fontWeight: 600 }}>
                  <ShieldCheck size={16} />
                  <span>Verified B2B Business Channel • 256-Bit SSL Encrypted</span>
                </div>
                <div className="d-flex flex-wrap gap-3">
                  <span className="d-inline-flex align-items-center gap-1"><Mail size={14} /><a href="mailto:b2b@wowgoa.in">b2b@wowgoa.in</a></span>
                  <span className="d-inline-flex align-items-center gap-1"><MessageCircle size={14} />WhatsApp <a href="https://wa.me/919999988888" target="_blank" rel="noreferrer">+91 99999 88888</a></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="container py-3 text-center" style={{ color: '#7C8BA1', fontSize: 12 }}>
        &copy; {new Date().getFullYear()} WOW GOA B2B Travel Platform. All Rights Reserved.
      </div>

      {showForgotPassword && (
        <ForgotPasswordModal
          isOpen={showForgotPassword}
          onClose={() => setShowForgotPassword(false)}
          initialIdentifier={username}
          onSuccessReturnToLogin={(usedId) => {
            if (usedId) setUsername(usedId);
            setPassword('');
            setShowForgotPassword(false);
          }}
        />
      )}
    </div>
  );
}
