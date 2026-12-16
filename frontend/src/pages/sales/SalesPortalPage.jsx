import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LayoutDashboard, Users, ListChecks, UserCheck, TrendingUp, ClipboardList, FileText, BarChart3,
  Headphones, Settings, CalendarClock, Briefcase, Award, LogOut, Menu, X, Lock, User, AlertCircle,
  TrendingUp as Logo, MapPin, Bell, Clock, ContactRound as Contact, ReceiptText as FileSignature, TrendingDown
} from 'lucide-react';
import * as api from '../../services/api';
import ForgotPasswordModal from '../../components/ForgotPasswordModal';
import LeadsView from './LeadsView';
import { DashboardView, BookingsView, PerformanceView, MisView, SettingsView } from './SalesViews';
import { TeamView, TasksView, VisitsView, ReportsView } from './TeamWorkViews';
import { fmtAgo } from './salesShared';
import Customer360 from '../../components/crm/Customer360';
import { QuotesListView, LostBusinessView } from './QuotesViews';
import TwoStepLoginPanel from '../../components/security/TwoStepLoginPanel';
import OnlineBookingsView from './OnlineBookingsView';
import OnlineMisView from './OnlineMisView';
import WorkTrackingView from './WorkTrackingView';
import ApprovalsView from './ApprovalsView';
import SalesRegister from './SalesRegister';

// WOW GOA Online Sales portal (/sales). Everything comes from the sales_* API, which the server
// limits by role: a Sales Head sees their own department, an executive only their own work.

const SALES_ROLES = ['sales_head', 'sales_executive'];

// Part 1.1 (Dec 2026): Online Sales = direct bookings only; every enquiry is now OFFLINE.
// These old lead screens are hidden from the Online menu. Their code is kept on purpose:
// it will be reused when Offline Sales is built. Empty this set to show them again.
// Part 2: 'bookings' (bookings credited through a lead) is lead-based too; Online uses 'online_bookings'.
const LEAD_SCREENS_MOVED_TO_OFFLINE = new Set(['all_leads', 'my_leads', 'followups', 'customers', 'quotes', 'lost_business', 'customer_service', 'bookings']);
const SHOW_LEAD_WIDGETS = LEAD_SCREENS_MOVED_TO_OFFLINE.size === 0;
const BRAND = '#FF6333';

const HEAD_MENU = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'team', label: 'My Team', icon: Users },
  { id: 'approvals', label: 'Pending Approvals', icon: UserCheck },
  { id: 'all_leads', label: 'All Leads', icon: ListChecks },
  { id: 'my_leads', label: 'My Leads', icon: UserCheck },
  { id: 'followups', label: 'Follow-ups', icon: CalendarClock },
  { id: 'customers', label: 'Customers', icon: Contact },
  { id: 'quotes', label: 'Quotations', icon: FileSignature },
  { id: 'team_performance', label: 'Team Performance', icon: TrendingUp },
  { id: 'lost_business', label: 'Lost Business', icon: TrendingDown },
  { id: 'online_bookings', label: 'Online Bookings', icon: Briefcase },
  { id: 'online_mis', label: 'Online MIS', icon: BarChart3 },
  { id: 'bookings', label: 'Team Bookings', icon: Briefcase },
  { id: 'team_work', label: 'Team Work', icon: ClipboardList },
  { id: 'tasks', label: 'Tasks', icon: ClipboardList },
  { id: 'work_reports', label: 'Work Reports', icon: FileText },
  { id: 'visits', label: 'Field Visits', icon: MapPin, visitsOnly: true },
  { id: 'mis', label: 'MIS Reports', icon: BarChart3 },
  { id: 'customer_service', label: 'Customer Service', icon: Headphones },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'two_step', label: 'Two-Step Login', icon: Lock }
];

const EXEC_MENU = [
  { id: 'dashboard', label: 'My Dashboard', icon: LayoutDashboard },
  { id: 'my_leads', label: 'My Leads', icon: UserCheck },
  { id: 'followups', label: 'My Follow-ups', icon: CalendarClock },
  { id: 'customers', label: 'My Customers', icon: Contact },
  { id: 'quotes', label: 'My Quotations', icon: FileSignature },
  { id: 'online_bookings', label: 'My Online Bookings', icon: Briefcase, execsOnly: true }, // only while Online executives are ON
  { id: 'online_mis', label: 'My Online Numbers', icon: BarChart3, execsOnly: true },
  { id: 'my_work', label: 'My Work', icon: ClipboardList },
  { id: 'bookings', label: 'My Bookings', icon: Briefcase },
  { id: 'performance', label: 'My Performance', icon: Award },
  { id: 'tasks', label: 'My Tasks', icon: ClipboardList },
  { id: 'work_reports', label: 'Work Reports', icon: FileText },
  { id: 'visits', label: 'Field Visits', icon: MapPin, visitsOnly: true },
  { id: 'customer_service', label: 'Customer Service', icon: Headphones },
  { id: 'two_step', label: 'Two-Step Login', icon: Lock }
];

const roleLabel = (role) => (role === 'sales_head' ? 'Sales Head' : role === 'sales_executive' ? 'Sales Executive' : role);

function SalesLogin({ onLoggedIn }) {
  // Part 2B: /sales/register shows the sign-up form
  const [mode, setMode] = useState(() => (window.location.pathname === '/sales/register' ? 'register' : 'login'));
  const goMode = (m) => { try { window.history.pushState(null, '', m === 'register' ? '/sales/register' : '/sales'); } catch (e) {} setMode(m); };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) { setError('Enter your username and password.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.loginUser(username, password);
      const user = res && res.user ? res.user : res;
      if (!user || !user.role) throw new Error('Invalid username or password.');
      onLoggedIn(user);
    } catch (err) {
      setError(err.message || 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'register') return <SalesRegister onBackToLogin={() => goMode('login')} />;

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center p-3" style={{ background: 'linear-gradient(135deg,#0f172a,#1e293b)' }}>
      <form onSubmit={submit} className="bg-white rounded-4 shadow p-4 w-100" style={{ maxWidth: 400 }} data-testid="sales-login-form">
        <div className="text-center mb-4">
          <div className="d-inline-flex align-items-center justify-content-center rounded-circle mb-2" style={{ width: 56, height: 56, background: '#fff1ec' }}>
            <Logo size={28} color={BRAND} />
          </div>
          <h1 className="h4 fw-bold mb-1">WOW GOA Online Sales</h1>
          <div className="text-muted small">Sign in with your email (or username) and password.</div>
        </div>
        {error && (
          <div className="alert alert-danger d-flex align-items-start gap-2 py-2 small" role="alert">
            <AlertCircle size={16} className="mt-1 flex-shrink-0" /> <span>{error}</span>
          </div>
        )}
        <label className="form-label small fw-semibold" htmlFor="sales-username">Email or username</label>
        <div className="input-group mb-3">
          <span className="input-group-text"><User size={16} /></span>
          <input id="sales-username" className="form-control" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <label className="form-label small fw-semibold" htmlFor="sales-password">Password</label>
        <div className="input-group mb-2">
          <span className="input-group-text"><Lock size={16} /></span>
          <input id="sales-password" type="password" className="form-control" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="text-end mb-3">
          <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => setShowForgot(true)}>Forgot password?</button>
        </div>
        <button type="submit" className="btn w-100 text-white fw-semibold" style={{ background: BRAND }} disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="text-center small mt-3">New to WOW GOA Sales? <button type="button" className="btn btn-link btn-sm p-0 align-baseline text-decoration-none" onClick={() => goMode('register')} data-testid="sales-register-link">Create an account</button></div>
      </form>
      <ForgotPasswordModal isOpen={showForgot} onClose={() => setShowForgot(false)} initialIdentifier={username} onSuccessReturnToLogin={() => setShowForgot(false)} />
    </div>
  );
}

/** Bell with Online Sales notices (new leads, alerts, tasks, approvals). */
function NotificationBell() {
  const [data, setData] = useState({ unread: 0, notifications: [] });
  const [open, setOpen] = useState(false);
  const load = useCallback(async (markRead = false) => {
    try { setData(await api.salesApi('sales_notifications', markRead ? { mark_read: true } : {})); } catch (e) {}
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => clearInterval(t);
  }, [load]);
  return (
    <div className="position-relative">
      <button type="button" className="btn btn-sm btn-light position-relative" onClick={() => { setOpen(!open); if (!open && data.unread) load(true); }} aria-label="Notifications" data-testid="sales-bell">
        <Bell size={18} />
        {data.unread > 0 && <span className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger" data-testid="sales-bell-count">{data.unread}</span>}
      </button>
      {open && (
        <div className="position-absolute end-0 mt-1 bg-white border rounded-3 shadow p-2" style={{ width: 320, maxWidth: '90vw', zIndex: 1060, maxHeight: 420, overflowY: 'auto' }} data-testid="sales-bell-list">
          {data.notifications.length === 0 && <div className="small text-muted p-2">No notices.</div>}
          {data.notifications.map((n) => (
            <div key={n.id} className={`small p-2 rounded ${Number(n.is_read) ? '' : 'bg-light'}`}>
              <div className="fw-semibold">{n.title}</div>
              {n.message && <div className="text-muted">{n.message}</div>}
              <div className="text-muted" style={{ fontSize: 11 }}><Clock size={10} /> {fmtAgo(n.created_at)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function SalesPortalPage({ currentUser, onLogin, onLogout, onOpenOwnPortal }) {
  const isSales = !!currentUser && SALES_ROLES.includes(currentUser.role);
  const [me, setMe] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [section, setSection] = useState('dashboard');
  const [subView, setSubView] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [visitsOn, setVisitsOn] = useState(false);
  const [available, setAvailable] = useState(true);
  // onLogout is a new function on every App render; keep it in a ref so loadMe stays stable.
  const logoutRef = useRef(onLogout);
  logoutRef.current = onLogout;

  const loadMe = useCallback(async () => {
    setLoadError('');
    try {
      const data = await api.salesMe();
      setMe(data);
      setAvailable(data.user?.is_available !== false);
      try { const s = await api.salesApi('sales_settings_get'); setVisitsOn(!!s.settings?.field_visits_enabled); } catch (e) {}
    } catch (err) {
      if (err.status === 401) { if (logoutRef.current) logoutRef.current(); return; }
      setLoadError(err.message || 'Could not load your sales profile.');
    }
  }, []);

  useEffect(() => {
    if (isSales) loadMe(); else setMe(null);
  }, [isSales, currentUser?.id, loadMe]);

  if (!currentUser) return <SalesLogin onLoggedIn={onLogin} />;

  if (!isSales) {
    return (
      <div className="min-vh-100 d-flex align-items-center justify-content-center p-3 bg-light">
        <div className="bg-white rounded-4 border p-4 text-center" style={{ maxWidth: 420 }} data-testid="sales-not-sales">
          <AlertCircle size={32} className="text-warning mb-2" />
          <h1 className="h5 fw-bold">This portal is for the Online Sales team</h1>
          <p className="text-muted small">You are signed in as {currentUser.name || currentUser.username}. {['superadmin', 'admin'].includes(currentUser.role) ? 'Departments, Sales Heads and executive approvals are under Online Sales in your own portal.' : ''}</p>
          <div className="d-flex gap-2 justify-content-center">
            {onOpenOwnPortal && <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onOpenOwnPortal(currentUser)}>Open my portal</button>}
            <button type="button" className="btn btn-sm text-white" style={{ background: BRAND }} onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </div>
    );
  }

  const isHead = currentUser.role === 'sales_head';
  const menu = (isHead ? HEAD_MENU : EXEC_MENU).filter((m) => (!m.visitsOnly || visitsOn) && (!m.execsOnly || !!me?.online_executives_enabled) && !LEAD_SCREENS_MOVED_TO_OFFLINE.has(m.id));
  const active = menu.find((m) => m.id === section) || menu[0];
  const pick = (id, sub = null) => { setSection(id); setSubView(sub); setMenuOpen(false); window.scrollTo(0, 0); };
  const toggleAvailable = async () => {
    try { const r = await api.salesApi('sales_set_availability', { is_available: !available }); setAvailable(!!r.is_available); } catch (e) {}
  };

  const sidebar = (
    <nav className="d-flex flex-column h-100 text-white" style={{ background: '#0f172a', width: 250 }} data-testid="sales-sidebar">
      <div className="p-3 border-bottom border-secondary d-flex align-items-center justify-content-between">
        <div>
          <div className="fw-bold">WOW GOA</div>
          <div className="small" style={{ color: '#94a3b8' }}>Online Sales</div>
        </div>
        <button type="button" className="btn btn-sm text-white d-lg-none" onClick={() => setMenuOpen(false)} aria-label="Close menu"><X size={18} /></button>
      </div>
      <div className="flex-grow-1 overflow-auto py-2">
        {menu.map((m) => {
          const Icon = m.icon;
          const on = m.id === active.id;
          return (
            <button key={m.id} type="button" onClick={() => pick(m.id)}
              className="btn w-100 text-start d-flex align-items-center gap-2 px-3 py-2 rounded-0 border-0"
              style={{ color: on ? '#fff' : '#cbd5e1', background: on ? 'rgba(255,99,51,.18)' : 'transparent', borderLeft: on ? `3px solid ${BRAND}` : '3px solid transparent' }}
              data-testid={`sales-menu-${m.id}`}>
              <Icon size={17} /> <span className="flex-grow-1">{m.label}</span>
            </button>
          );
        })}
      </div>
      <div className="p-3 border-top border-secondary">
        <div className="small fw-semibold text-truncate">{currentUser.name || currentUser.username}</div>
        <div className="small mb-2" style={{ color: '#94a3b8' }}>{roleLabel(currentUser.role)}</div>
        {SHOW_LEAD_WIDGETS && (
        <div className="form-check form-switch small mb-2">
          <input id="sales-avail" className="form-check-input" type="checkbox" checked={available} onChange={toggleAvailable} data-testid="sales-availability" />
          <label htmlFor="sales-avail" className="form-check-label" style={{ color: '#cbd5e1' }}>{available ? 'Available for new leads' : 'Not taking new leads'}</label>
        </div>
        )}
        <button type="button" className="btn btn-sm btn-outline-light w-100 d-flex align-items-center justify-content-center gap-1" onClick={onLogout} data-testid="sales-logout"><LogOut size={14} /> Sign out</button>
      </div>
    </nav>
  );

  let body;
  if (loadError) {
    body = (
      <div className="alert alert-warning d-flex align-items-start gap-2" data-testid="sales-load-error">
        <AlertCircle size={18} className="mt-1 flex-shrink-0" />
        <div className="flex-grow-1">{loadError}</div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={loadMe}>Try again</button>
      </div>
    );
  } else if (!me) {
    body = <div className="text-muted">Loading…</div>;
  } else {
    switch (active.id) {
      case 'dashboard': body = <DashboardView me={me} isHead={isHead} onOpen={pick} showLeads={SHOW_LEAD_WIDGETS} />; break;
      case 'team': body = <TeamView />; break;
      case 'approvals': body = <ApprovalsView title="Pending approvals: my executives" />; break;
      case 'all_leads': body = <LeadsView key={'all' + subView} me={me} isHead view={subView || 'all'} />; break;
      case 'my_leads': body = <LeadsView key={'mine' + subView} me={me} isHead={false} view={subView || 'mine'} />; break;
      case 'followups': body = <LeadsView key="followups" me={me} isHead={isHead} view="followups" />; break;
      case 'customers': body = <Customer360 />; break;
      case 'quotes': body = <QuotesListView isHead={isHead} />; break;
      case 'lost_business': body = <LostBusinessView />; break;
      case 'customer_service': body = <LeadsView key="service" me={me} isHead={isHead} view="service" />; break;
      case 'team_performance': case 'performance': body = <PerformanceView isHead={isHead} />; break;
      case 'bookings': body = <BookingsView isHead={isHead} />; break;
      case 'online_bookings': body = <OnlineBookingsView />; break;
      case 'online_mis': body = <OnlineMisView title={isHead ? 'Online MIS: my team' : 'My online numbers'} />; break;
      case 'team_work': body = <WorkTrackingView mode="team" />; break;
      case 'my_work': body = <WorkTrackingView mode="mine" />; break;
      case 'tasks': body = <TasksView isHead={isHead} me={me} />; break;
      case 'work_reports': body = <ReportsView isHead={isHead} />; break;
      case 'visits': body = <VisitsView isHead={isHead} />; break;
      case 'mis': body = <MisView />; break;
      case 'settings': body = <SettingsView isAdmin={false} />; break;
      case 'two_step': body = <TwoStepLoginPanel />; break;
      default: body = null;
    }
  }

  return (
    <div className="d-flex min-vh-100 bg-light" data-testid="sales-portal">
      <div className="d-none d-lg-block position-sticky top-0 vh-100">{sidebar}</div>
      {menuOpen && (
        <div className="d-lg-none position-fixed top-0 start-0 w-100 h-100" style={{ zIndex: 1050, background: 'rgba(15,23,42,.5)' }} onClick={() => setMenuOpen(false)}>
          <div className="h-100" style={{ width: 250 }} onClick={(e) => e.stopPropagation()}>{sidebar}</div>
        </div>
      )}
      <main className="flex-grow-1" style={{ minWidth: 0 }}>
        <header className="bg-white border-bottom px-3 py-2 d-flex align-items-center gap-2 position-sticky top-0" style={{ zIndex: 10 }}>
          <button type="button" className="btn btn-sm btn-light d-lg-none" onClick={() => setMenuOpen(true)} aria-label="Open menu" data-testid="sales-menu-toggle"><Menu size={18} /></button>
          <h1 className="h6 fw-bold mb-0 flex-grow-1">{active.label}</h1>
          {me && me.department && <span className="small text-muted d-none d-sm-inline">{me.department.name}</span>}
          {me && <NotificationBell />}
        </header>
        <div className="p-2 p-sm-3 p-md-4">{body}</div>
      </main>
    </div>
  );
}
