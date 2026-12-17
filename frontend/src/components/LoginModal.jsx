import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, Lock, User, Eye, EyeOff, Palmtree, 
  TrendingUp, Award, Headphones, ChevronRight, ChevronDown, ShieldAlert 
} from 'lucide-react';
import { lockScroll, unlockScroll } from '../utils/scrollLock';
import ForgotPasswordModal from './ForgotPasswordModal';

// ── Quick Access demo accounts: LOCAL DEVELOPMENT ONLY (Phase 0 security). ─────────
// Shown only when running `npm run dev`; never in the live build. No passwords are kept in the code.
// Optional: put the passwords in the local file frontend/.env.development.local (git ignores *.local,
// and a live build never reads .development files), one line, as JSON:
//   VITE_DEMO_LOGINS=[{"key":"superadmin","user":"superadmin@gmail.com","pass":"..."},{"key":"sales_head","user":"...","pass":"..."}]
// "key" matches an entry below (or give "label" to add a new one); a button then fills username AND password.
const WG_DEMO_LOGINS = [
  { key: 'superadmin', label: 'Superadmin (Full Access)', user: 'superadmin@gmail.com' },
  { key: 'admin', label: 'Admin (Operators)', user: 'admin@gmail.com' },
  { key: 'vendor', label: 'Vehicle Vendor (Fleet Listings)', user: 'vendor@tripgalileo.com' },
  { key: 'hotel_vendor', label: 'Hotel Vendor (Hotel PMS)', user: 'hotel_vendor@tripgalileo.com' },
  { key: 'flight_vendor', label: 'Flight Vendor (Flight PMS)', user: 'flight_vendor@tripgalileo.com' },
  { key: 'activity_vendor', label: '🧭 Activities & Sightseeing Vendor', user: 'activity_vendor@tripgalileo.com' },
  { key: 'subadmin_aaaa', label: '🛡️ Sub-Admin Portal (Account: aaaa)', user: 'aaaa' },
  { key: 'subadmin', label: '🛡️ Sub-Admin Portal (Lead Operations)', user: 'subadmin@tripgalileo.com' },
  { key: 'b2b', label: '💼 B2B Portal (Travel Partner Agency)', user: 'partner_a@agency.com' },
  { key: 'driver', label: '🚗 Driver Portal (WOW GOA Fleet)', user: 'driver@gmail.com' },
  // Online Sales accounts are made in Super Admin → Online Sales, so their usernames come from the local file
  { key: 'sales_head', label: '📈 Sales Head (Online Sales portal)', user: '' },
  { key: 'sales_executive', label: '📞 Sales Executive (Online Sales portal)', user: '' },
];

function wgDemoPanelEnabled() {
  return true; // the drawer also holds the Taxi Dispatch hub link, which stays on the live site
}

function wgDemoAccountsEnabled() {
  return false; // 17 Dec 2026: demo account buttons hidden everywhere (was: local development only)
}

/** The demo list with any usernames / passwords from the local file merged in (development only). */
function wgDemoLogins() {
  if (!import.meta.env.DEV) return [];
  let local = [];
  try { local = JSON.parse(import.meta.env.VITE_DEMO_LOGINS || '[]'); } catch (e) { local = []; }
  const list = WG_DEMO_LOGINS.map((d) => ({ ...d, pass: '' }));
  (Array.isArray(local) ? local : []).forEach((l) => {
    if (!l || typeof l !== 'object') return;
    const k = String(l.key || '').trim();
    const u = String(l.user || '').trim();
    const hit = list.find((d) => (k && d.key === k) || (!k && u && d.user.toLowerCase() === u.toLowerCase()));
    if (hit) { if (u) hit.user = u; hit.pass = String(l.pass || ''); }
    else if (u) list.push({ key: k || u, label: String(l.label || u), user: u, pass: String(l.pass || '') });
  });
  return list;
}

// onClose runs after a successful sign-in and when the box is closed. onDismiss (optional) runs instead of
// onClose only when the visitor closes the box themselves (X button, click outside), e.g. to leave a
// staff page; it must not run after a successful sign-in, or the visitor is sent away from their portal.
export default function LoginModal({ isOpen, onClose, onLogin, onDismiss }) {
  const dismiss = onDismiss || onClose;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showQuickDemo, setShowQuickDemo] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  useEffect(() => {
    if (isOpen) {
      lockScroll('login-modal');
      return () => {
        unlockScroll('login-modal');
      };
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username || !password) {
      setErrorMsg("Please fill out all fields.");
      return;
    }
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const success = await onLogin(username, password);
      if (!success) {
        setErrorMsg("Invalid username or password. Check credentials.");
      } else {
        setErrorMsg('');
        setUsername('');
        setPassword('');
        onClose();
      }
    } catch (err) {
      setErrorMsg(err?.message || "Invalid username or password. Check credentials.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickLogin = async (u, p) => {
    setUsername(u);
    setPassword(p);
    setErrorMsg('');
    setIsSubmitting(true);
    try {
      const success = await onLogin(u, p);
      if (success) {
        setUsername('');
        setPassword('');
        onClose();
      } else {
        setErrorMsg("Invalid username or password. Check credentials.");
      }
    } catch (err) {
      setErrorMsg(err?.message || "Invalid username or password. Check credentials.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div 
      className="modal-backdrop-custom" 
      data-scrollable="true"
      style={{ 
        position: 'fixed', 
        top: 0, 
        left: 0, 
        right: 0, 
        bottom: 0, 
        background: 'rgba(11, 25, 44, 0.65)', 
        backdropFilter: 'blur(8px)', 
        zIndex: 99999,
        overflowY: 'auto',
        overflowX: 'hidden'
      }} 
      onClick={dismiss}
    >
      <div 
        className="login-split-card animate-fade-in-up" 
        data-scrollable="true"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* LEFT COLUMN: BRANDING & FEATURES */}
        <div className="login-left-banner d-none d-md-flex" style={{ position: 'relative', overflow: 'hidden', background: 'none' }}>
          {/* Background Video */}
          <video 
            autoPlay 
            loop 
            muted 
            playsInline 
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              zIndex: 1
            }}
          >
            <source src="/beach.mp4" type="video/mp4" />
          </video>

          {/* Dark Overlay */}
          <div 
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              background: 'linear-gradient(135deg, rgba(11, 25, 44, 0.8) 0%, rgba(11, 25, 44, 0.45) 100%)',
              zIndex: 2
            }}
          />

          {/* Top Logo */}
          <div className="d-flex align-items-center gap-2.5" style={{ position: 'relative', zIndex: 3 }}>
            <div className="bg-white rounded-circle d-flex align-items-center justify-content-center shadow-sm" style={{ width: '40px', height: '40px' }}>
              <Palmtree className="text-warning" size={22} />
            </div>
            <div>
              <h5 className="fw-extrabold text-white mb-0 tracking-wider font-heading" style={{ fontSize: '16px', lineHeight: '1.2' }}>WOW GOA</h5>
              <span className="text-warning text-xxs tracking-wider text-uppercase fw-bold" style={{ fontSize: '9px' }}>Partner Hub</span>
            </div>
          </div>

          {/* Middle Headings */}
          <div className="my-auto text-start" style={{ position: 'relative', zIndex: 3 }}>
            <h1 className="fw-extrabold text-white mb-3 font-heading" style={{ fontSize: '32px', lineHeight: '1.2' }}>
              Grow with<br />WOW GOA
            </h1>
            <p className="text-white-50 small mb-0" style={{ maxWidth: '280px', fontSize: '13px' }}>
              Your partner in creating unforgettable Goa self drive holiday experiences.
            </p>
          </div>

          {/* Bottom Bullet Points */}
          <div className="d-flex justify-content-between align-items-start gap-2 pt-3 border-top border-white border-opacity-10" style={{ position: 'relative', zIndex: 3 }}>
            <div className="text-center" style={{ width: '30%' }}>
              <div className="login-feature-circle mx-auto">
                <TrendingUp size={16} className="text-warning" />
              </div>
              <span className="text-white fw-bold d-block text-xxs mb-1">Grow</span>
              <span className="text-white-50 text-xxs d-block" style={{ fontSize: '9px' }}>Your Business</span>
            </div>
            <div className="text-center" style={{ width: '30%' }}>
              <div className="login-feature-circle mx-auto">
                <Award size={16} className="text-warning" />
              </div>
              <span className="text-white fw-bold d-block text-xxs mb-1">Trusted</span>
              <span className="text-white-50 text-xxs d-block" style={{ fontSize: '9px' }}>Partnerships</span>
            </div>
            <div className="text-center" style={{ width: '30%' }}>
              <div className="login-feature-circle mx-auto">
                <Headphones size={16} className="text-warning" />
              </div>
              <span className="text-white fw-bold d-block text-xxs mb-1">Dedicated</span>
              <span className="text-white-50 text-xxs d-block" style={{ fontSize: '9px' }}>Support</span>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: LOGIN FORM */}
        <div className="login-right-form" data-scrollable="true">
          {/* Close Button */}
          <button type="button" className="login-close-btn" onClick={dismiss} aria-label="Close">
            <X size={18} />
          </button>

          {/* Form Header */}
          <div className="text-center mb-4">
            <div className="bg-warning bg-opacity-10 rounded-circle d-inline-flex align-items-center justify-content-center mb-2.5" style={{ width: '52px', height: '52px', background: 'rgba(255, 159, 28, 0.08)' }}>
              <Lock className="text-warning" size={24} />
            </div>
            <h4 className="fw-extrabold text-primary font-heading mb-0 text-uppercase tracking-wider" style={{ fontSize: '18px' }}>Partner Sign In</h4>
            
            {/* Palm divider decorative */}
            <div className="d-flex align-items-center justify-content-center gap-2 mt-2">
              <span style={{ width: '30px', height: '1px', background: 'linear-gradient(90deg, transparent, #FF9F1C)' }}></span>
              <Palmtree size={14} className="text-warning" />
              <span style={{ width: '30px', height: '1px', background: 'linear-gradient(90deg, #FF9F1C, transparent)' }}></span>
            </div>
          </div>

          {errorMsg && (
            <div className="alert alert-danger py-2 px-3 small d-flex align-items-center gap-2 mb-3 rounded-3" role="alert" style={{ background: 'rgba(220, 53, 69, 0.05)', borderColor: 'rgba(220, 53, 69, 0.15)', color: '#dc3545' }}>
              <ShieldAlert size={15} />
              <span className="text-start">{errorMsg}</span>
            </div>
          )}

          {/* Form fields */}
          <form onSubmit={handleSubmit} className="text-start">
            <div className="mb-3">
              <label className="form-label small fw-bold text-secondary mb-1">Username or Email</label>
              <div className="login-input-group">
                <div className="login-input-addon">
                  <User size={16} />
                </div>
                <input 
                  type="text" 
                  className="login-input-control" 
                  placeholder="Enter your username or email"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="mb-2">
              <div className="d-flex justify-content-between align-items-center mb-1">
                <label className="form-label small fw-bold text-secondary mb-0">Password</label>
              </div>
              <div className="login-input-group">
                <div className="login-input-addon">
                  <Lock size={16} />
                </div>
                <input 
                  type={showPass ? 'text' : 'password'} 
                  className="login-input-control" 
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button 
                  type="button" 
                  className="bg-transparent border-0 px-3 text-muted" 
                  style={{ outline: 'none' }}
                  onClick={() => setShowPass(!showPass)}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="text-end mb-4">
              <a 
                href="#forgot" 
                className="text-xs fw-bold text-warning text-decoration-none cursor-pointer" 
                onClick={(e) => { 
                  e.preventDefault(); 
                  setShowForgotPassword(true); 
                }}
              >
                Forgot Password?
              </a>
            </div>

            <button 
              type="submit" 
              disabled={isSubmitting}
              className="btn btn-amber-gradient w-100 py-2.5 rounded-pill fw-extrabold text-white shadow-sm mb-3 text-uppercase tracking-wider d-flex align-items-center justify-content-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                  <span>Signing In...</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                  <span>→</span>
                </>
              )}
            </button>
          </form>

          {/* Quick Access Drawer - TESTING ONLY, remove before public launch (see WG_DEMO_LOGINS above). */}
          {wgDemoPanelEnabled() && (<>
          <div className="login-deco-divider">
            <span className="text-xxs text-uppercase text-muted fw-bold px-2 bg-white">OR</span>
          </div>

          <div className="text-start">
            <div 
              className="p-3 rounded-3 border d-flex justify-content-between align-items-center cursor-pointer select-none"
              style={{ background: '#f8fafc', borderColor: 'rgba(11,25,44,0.06)', transition: 'all 0.2s ease' }}
              onClick={() => setShowQuickDemo(!showQuickDemo)}
            >
              <div className="d-flex align-items-center gap-2.5">
                <div className="bg-white rounded-circle d-flex align-items-center justify-content-center shadow-sm" style={{ width: '32px', height: '32px' }}>
                  <span style={{ fontSize: '16px' }}>🪄</span>
                </div>
                <div>
                  <h6 className="mb-0 fw-bold text-primary small">{wgDemoAccountsEnabled() ? 'Quick Access Demo Accounts' : 'Other Portals'}</h6>
                  <span className="text-xxs text-muted d-block" style={{ fontSize: '10px' }}>{wgDemoAccountsEnabled() ? (wgDemoLogins().some((d) => d.pass) ? 'Development only: one click fills username and password' : 'Development only: fills in the username') : 'Taxi dispatch and fleet hub'}</span>
                </div>
              </div>
              <div className="text-muted">
                {showQuickDemo ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </div>

            {showQuickDemo && (
              <div 
                className="login-demo-accounts-scroll d-grid gap-1.5 mt-2 p-2 rounded-3 border border-dashed" 
                data-scrollable="true"
                style={{ background: '#fcfdfe' }}
              >
                {wgDemoAccountsEnabled() && wgDemoLogins().map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    disabled={!d.user}
                    title={d.user ? (d.pass ? 'Fills username and password' : 'Fills the username; type the password') : 'Add this account to frontend/.env.development.local'}
                    className="btn btn-xs btn-outline-secondary text-start d-flex justify-content-between align-items-center py-1.5 px-2.5 rounded-2 border-0 small text-dark"
                    style={{ background: '#f1f5f9' }}
                    onClick={() => { setUsername(d.user); setPassword(d.pass || ''); setErrorMsg(''); }}
                  >
                    <span className="fw-bold small" style={{ fontSize: '11px' }}>{d.label}</span>
                    <span className="text-xxs text-muted">{d.user || 'set in .env.development.local'}{d.pass ? ' 🔑' : ''}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-xs text-start d-flex justify-content-between align-items-center py-1.5 px-2.5 rounded-2 small text-dark"
                  style={{ background: '#fff7ed', border: '1px solid #fed7aa' }}
                  onClick={() => {
                    onClose?.();
                    window.location.href = '/taxi-portal';
                  }}
                >
                  <span className="fw-bold small text-dark" style={{ fontSize: '11px' }}>🚕 Taxi Dispatch &amp; Fleet CRM Hub</span>
                  <span className="text-xxs fw-bold" style={{ color: '#ea580c' }}>Open /taxi-portal →</span>
                </button>
              </div>
            )}
          </div>
          </>)}
        </div>

      </div>

      {showForgotPassword && (
        <ForgotPasswordModal
          isOpen={showForgotPassword}
          onClose={() => setShowForgotPassword(false)}
          initialIdentifier={username}
          onSuccessReturnToLogin={(usedId) => {
            if (usedId) setUsername(usedId);
            setPassword('');
            setErrorMsg('Password reset successfully! Please sign in with your new password.');
            setShowForgotPassword(false);
          }}
        />
      )}
    </div>,
    document.body
  );
}
