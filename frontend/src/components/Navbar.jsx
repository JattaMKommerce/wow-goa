import React, { useState, useEffect, useRef } from 'react';
import { LogOut, User, ChevronDown, Wallet, Ticket, LifeBuoy, ChevronRight } from 'lucide-react';
import { useSiteConfig } from '../context/SiteConfigContext';
import { fetchCustomerWallet } from '../services/api';
import './navbarAccount.css';
import { SiteCurrencyButton, SiteLanguageButton } from './common/LangCurrencyPicker';

// "Raj Dalabanjan" -> "RD"; an email or phone gives its first letter/digit.
const initialsOf = (u) => {
  const raw = String(u?.name || u?.username || '').trim();
  if (!raw) return '?';
  if (raw.includes('@') || /^\+?\d[\d\s]+$/.test(raw)) return raw.replace(/^\+/, '').charAt(0).toUpperCase();
  const parts = raw.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};
const firstNameOf = (u) => {
  const raw = String(u?.name || u?.username || '').trim();
  if (!raw || raw.includes('@') || /^\+?\d[\d\s]+$/.test(raw)) return 'My Account';
  return raw.split(/\s+/)[0];
};
const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

// flightResults: the flight results page uses a compact header: logo, the search (centerSlot), My Bookings and Sign In only.
// A customer who signed in on the My Bookings page (email code) is kept in localStorage 'customerUser'.
const readPortalCustomer = () => {
  try {
    const c = JSON.parse(localStorage.getItem('customerUser') || 'null');
    return c && (c.role === 'customer' || !c.role) && (c.id || c.phone || c.email || c.name) ? { ...c, role: 'customer' } : null;
  } catch (e) { return null; }
};

export default function Navbar({ activeTab, setActiveTab, currentUser: appUser, triggerOpenLogin, onOpenLogin, onLogout, isOverHero = true, flightResults = false, centerSlot = null }) {
  // The header shows the site login; if there is none, the My Bookings login (so the customer sees their account, not "Sign In").
  const [portalCustomer, setPortalCustomer] = useState(readPortalCustomer);
  useEffect(() => {
    const sync = () => setPortalCustomer(readPortalCustomer());
    window.addEventListener('storage', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);
  useEffect(() => { setPortalCustomer(readPortalCustomer()); }, [activeTab, appUser]);
  const currentUser = appUser || portalCustomer;
  const handleSignOut = () => {
    try { localStorage.removeItem('customerUser'); sessionStorage.removeItem('customer_login_phone'); } catch (e) {}
    setPortalCustomer(null);
    if (onLogout) onLogout();
  };
  const [isScrolled, setIsScrolled] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);
  const moreCloseTimerRef = useRef(null);

  // Account menu: the wallet balance is loaded only when the customer opens the menu.
  const isCustomer = currentUser && (currentUser.role === 'customer' || currentUser.role === 'user');
  const [wallet, setWallet] = useState(null); // null = not loaded, 'loading', or a number
  useEffect(() => { setWallet(null); }, [currentUser?.id, currentUser?.username]);
  const loadWallet = () => {
    if (!isCustomer || wallet !== null) return;
    const phone = currentUser.phone || currentUser.username || '';
    const id = currentUser.id || '';
    setWallet('loading');
    fetchCustomerWallet(phone, id)
      .then((w) => setWallet(Number(w?.available_balance) || 0))
      .catch(() => setWallet(null));
  };
  // Opens a tab of the customer area (My Bookings page): bookings, wallet, profile, support.
  const goAccount = (tab) => {
    setActiveTab('customer');
    window.history.replaceState({}, '', `/customer?tab=${tab}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const isHoverDesktop = () =>
    typeof window !== 'undefined' &&
    window.innerWidth >= 1200 &&
    Boolean(window.matchMedia?.('(hover: hover)').matches);

  const clearMoreTimer = () => {
    if (moreCloseTimerRef.current) {
      clearTimeout(moreCloseTimerRef.current);
      moreCloseTimerRef.current = null;
    }
  };

  const openMore = () => {
    clearMoreTimer();
    setMoreOpen(true);
  };

  const scheduleCloseMore = () => {
    clearMoreTimer();
    moreCloseTimerRef.current = setTimeout(() => {
      setMoreOpen(false);
    }, 150);
  };

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 25);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const handleOutside = (e) => {
      if (moreRef.current && !moreRef.current.contains(e.target)) {
        setMoreOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      clearMoreTimer();
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    setMoreOpen(false);
  }, [activeTab]);
  const { liveConfig } = useSiteConfig();
  const headerLinks = liveConfig?.menus?.header || [];
  const handleOpenLogin = triggerOpenLogin || onOpenLogin;

  // Filter core primary links
  const coreCategoryIds = ['selfdrive', 'packages', 'hotels', 'flights'];
  const primaryLinks = headerLinks.filter(l => coreCategoryIds.includes(l.id));

  // Determine if any item inside the "More" dropdown is active
  const isMoreActive = activeTab === 'activities' || 
    activeTab === 'craftmytrip' || 
    activeTab === 'craft' || 
    activeTab === 'visa' || 
    activeTab === 'download-apk' || 
    (activeTab === 'portal' && (!currentUser || currentUser.role === 'driver'));

  return (
    <nav className={`navbar navbar-expand-xl navbar-dark premium-navbar ${isOverHero ? "over-hero" : ""} ${isScrolled ? "scrolled" : ""}${flightResults ? " wg-flight-nav" : ""}`}>
      <div className="container-fluid px-xl-5 px-lg-4 px-3" style={{ maxWidth: '1440px' }}>
        <a className="navbar-brand d-flex align-items-center notranslate" translate="no" href="/" onClick={(e) => { e.preventDefault(); setActiveTab('selfdrive'); }}>
          <span className="wg-brand">
            {/* white-letter logo for the navy bar; the original (teal letters) for the white results-page header */}
            <img src="/wowgoa-logo-dark.png" alt="WowGoa.in – Self-Drive Holidays" className="wg-brand-logo wg-logo-on-dark" width="138" height="46" />
            <img src="/wowgoa-logo.png" alt="" aria-hidden="true" className="wg-brand-logo wg-logo-on-light" width="138" height="46" />
          </span>
        </a>
        {flightResults && centerSlot}
        <button className="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#navbarNav">
          <span className="navbar-toggler-icon"></span>
        </button>

        <div className="collapse navbar-collapse justify-content-end" id="navbarNav">
          <ul className="navbar-nav align-items-center gap-1">
            {/* 1. Self Drive */}
            {primaryLinks.filter(l => l.id === 'selfdrive').map(link => {
              const isActive = activeTab === 'selfdrive' || activeTab === 'home';
              return (
                <li key={link.id} className="nav-item">
                  <a 
                    className={`nav-link ${isActive ? 'active' : ''}`} 
                    href={link.href} 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab(link.id);
                      setTimeout(() => {
                        window.scrollTo({ top: 0, behavior: 'smooth' }); // menu click: show this service's search box at the top
                      }, 50);
                    }}
                  >
                    {link.label}
                  </a>
                </li>
              );
            })}

            {/* 2. Cabs & Taxi */}
            <li className="nav-item">
              <a 
                className={`nav-link ${activeTab === 'cabs' ? 'active' : ''}`}
                style={{ color: activeTab === 'cabs' ? '#ff9f1c' : '#ffffff', fontWeight: 700 }}
                href="/cabs" 
                onClick={(e) => {
                  e.preventDefault();
                  setActiveTab('cabs');
                  setTimeout(() => { window.scrollTo({ top: 0, behavior: 'smooth' }); }, 50);
                }}
              >
                <span>🚕 Cabs & Taxi</span>
              </a>
            </li>

            {/* 3. Other Core Links (Trip Packages, Hotels, Flights) */}
            {primaryLinks.filter(l => l.id !== 'selfdrive').map(link => {
              const isActive = activeTab === link.id || activeTab === link.href.replace('/', '');
              return (
                <li key={link.id} className="nav-item">
                  <a 
                    className={`nav-link ${isActive ? 'active' : ''}`} 
                    href={link.href} 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab(link.id);
                      setTimeout(() => {
                        window.scrollTo({ top: 0, behavior: 'smooth' }); // menu click: show this service's search box at the top
                      }, 50);
                    }}
                  >
                    {link.label}
                  </a>
                </li>
              );
            })}

            {/* 4. More Services Dropdown */}
            <li
              className="nav-item dropdown"
              ref={moreRef}
              onMouseEnter={() => { if (isHoverDesktop()) openMore(); }}
              onMouseLeave={() => { if (isHoverDesktop()) scheduleCloseMore(); }}
            >
              <a
                className={`nav-link d-inline-flex align-items-center gap-1 wg-more-toggle ${isMoreActive || moreOpen ? 'active' : ''}`}
                style={{ color: isMoreActive ? '#ff9f1c' : (moreOpen ? '#ffffff' : 'rgba(255,255,255,0.85)'), fontWeight: isMoreActive ? 700 : 500 }}
                href="#more"
                onClick={(e) => {
                  e.preventDefault();
                  if (isHoverDesktop()) openMore();
                  else setMoreOpen((o) => !o);
                }}
                id="moreServicesDropdown"
                role="button"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
              >
                <span>More</span>
                <ChevronDown
                  size={14}
                  className="opacity-75 flex-shrink-0"
                  style={{ transition: 'transform .2s ease', transform: moreOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                />
              </a>
              {/* Dark "More" menu: hover-bridge + single chevron + smooth fade/slide */}
              <style>{`
                .wg-more-toggle::after { display: none !important; }
                .wg-more-menu { animation: wgMoreFadeIn .16s ease-out; transform-origin: top right; }
                .wg-more-menu::before { content: ''; position: absolute; top: -12px; left: 0; right: 0; height: 14px; background: transparent; }
                @keyframes wgMoreFadeIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
                .wg-more-menu .dropdown-item { gap: 12px; border-radius: 8px; margin: 1px 6px; width: auto; transition: background .15s ease; }
                .wg-more-menu .dropdown-item:hover, .wg-more-menu .dropdown-item:focus, .wg-more-menu .dropdown-item:active {
                  background: rgba(255, 255, 255, 0.11) !important; color: #fff !important;
                }
                .wg-more-menu .dropdown-item:focus-visible { outline: 2px solid rgba(255, 99, 51, 0.8); outline-offset: -2px; }
                .wg-more-menu .dropdown-item > span:first-child { min-width: 0; }
                .wg-more-menu .dropdown-item .badge { flex-shrink: 0; }
              `}</style>
              <ul
                className={`dropdown-menu dropdown-menu-end shadow-lg border-0 py-2 wg-more-menu${moreOpen ? ' show' : ''}`}
                aria-labelledby="moreServicesDropdown"
                onClick={(e) => {
                  if (e.target.closest('.dropdown-item')) {
                    setMoreOpen(false);
                  }
                }}
                style={{
                  minWidth: '285px',
                  marginTop: '6px',
                  background: 'rgba(11, 25, 44, 0.98)',
                  backdropFilter: 'blur(12px)',
                  borderRadius: '12px',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  boxShadow: '0 16px 36px rgba(0,0,0,0.52)'
                }}
              >
                {/* Sightseeing & Activities */}
                <li>
                  <a 
                    className={`dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white ${activeTab === 'activities' ? 'bg-primary' : ''}`}
                    href="/activities" 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab('activities');
                      setTimeout(() => {
                        window.scrollTo({ top: 0, behavior: 'smooth' }); // menu click: show this service's search box at the top
                      }, 50);
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>🏖️</span>
                      <span style={{ fontSize: '13px' }}>Sightseeing & Activities</span>
                    </span>
                  </a>
                </li>

                {/* Craft My Trip */}
                <li>
                  <a 
                    className={`dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white ${(activeTab === 'craftmytrip' || activeTab === 'craft') ? 'bg-primary' : ''}`}
                    href="/craft" 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab('craftmytrip');
                      setTimeout(() => {
                        window.scrollTo({ top: 0, behavior: 'smooth' }); // menu click: show this service's search box at the top
                      }, 50);
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>✨</span>
                      <span style={{ fontSize: '13px' }}>Craft My Trip</span>
                    </span>
                    <span className="badge rounded-pill bg-warning text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Custom</span>
                  </a>
                </li>

                {/* Tour guides: optional, separately charged service */}
                <li>
                  <a className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white" href="/hire-guide">
                    <span className="d-flex align-items-center gap-2">
                      <span>🧭</span>
                      <span style={{ fontSize: '13px' }}>Hire a Tour Guide</span>
                    </span>
                    <span className="badge rounded-pill bg-success px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Verified</span>
                  </a>
                </li>

                {/* WOWGOA Tribe: fixed-date group trips. PDF handover §1: navigation label "Stranger Trips" */}
                <li>
                  <a className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white" href="/stranger-trips">
                    <span className="d-flex align-items-center gap-2">
                      <span>🌴</span>
                      <span style={{ fontSize: '13px' }}>Stranger Trips</span>
                    </span>
                    <span className="badge rounded-pill bg-warning text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Group trips</span>
                  </a>
                </li>

                {/* Fixed Departures: flight on a set date + Goa hotel (Deluxe / Premium / VIP) */}
                <li>
                  <a className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white" href="/fixed-departures">
                    <span className="d-flex align-items-center gap-2">
                      <span>✈️🏨</span>
                      <span style={{ fontSize: '13px' }}>Fixed Departures</span>
                    </span>
                    <span className="badge rounded-pill bg-info text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Flight + Hotel</span>
                  </a>
                </li>

                <li>
                  <a className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white" href="/stranger-trips/captain">
                    <span className="d-flex align-items-center gap-2">
                      <span>🧭</span>
                      <span style={{ color: '#fdba74', fontWeight: 600, fontSize: '13px' }}>Captain &amp; Creator Portal</span>
                    </span>
                    <span className="badge rounded-pill bg-light text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Tribe</span>
                  </a>
                </li>

                {/* WOW GOA Membership (more Jenny questions + Community) and the Community */}
                <li>
                  <a className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white" href="/membership">
                    <span className="d-flex align-items-center gap-2">
                      <span>👑</span>
                      <span style={{ fontSize: '13px' }}>Membership</span>
                    </span>
                    <span className="badge rounded-pill bg-warning text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>From ₹499</span>
                  </a>
                </li>
                <li>
                  <a className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white" href="/community">
                    <span className="d-flex align-items-center gap-2">
                      <span>💬</span>
                      <span style={{ fontSize: '13px' }}>Community</span>
                    </span>
                    <span className="badge rounded-pill bg-light text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Travellers</span>
                  </a>
                </li>

                <li><hr className="dropdown-divider my-1 border-secondary opacity-25" /></li>

                {/* Goa Tourist Visa */}
                <li>
                  <a 
                    className={`dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white ${activeTab === 'visa' ? 'bg-primary' : ''}`}
                    href="/visa" 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab('visa');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>🛂</span>
                      <span style={{ color: '#38bdf8', fontWeight: 600, fontSize: '13px' }}>Goa Tourist Visa</span>
                    </span>
                    <span className="badge rounded-pill bg-info text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>e-Visa</span>
                  </a>
                </li>

                <li><hr className="dropdown-divider my-1 border-secondary opacity-25" /></li>

                {/* B2B Partner Portal */}
                <li>
                  <a 
                    className={`dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white ${activeTab === 'b2b' ? 'bg-primary' : ''}`}
                    href="/b2b" 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab('b2b');
                      window.history.pushState(null, '', '/b2b');
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>💼</span>
                      <span style={{ color: '#38bdf8', fontWeight: 600, fontSize: '13px' }}>B2B Partner Portal</span>
                    </span>
                    <span className="badge rounded-pill bg-info text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Agent Hub</span>
                  </a>
                </li>

                {/* Taxi Dispatch & Fleet CRM */}
                <li>
                  <a 
                    className="dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white"
                    href="/taxi-portal" 
                    onClick={(e) => {
                      e.preventDefault();
                      window.location.href = '/taxi-portal';
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>🚕</span>
                      <span style={{ color: '#ff9f1c', fontWeight: 600, fontSize: '13px' }}>Taxi Dispatch & Fleet CRM</span>
                    </span>
                    <span className="badge rounded-pill bg-warning text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 900 }}>Fleet</span>
                  </a>
                </li>

                {/* Taxi APK Download */}
                <li>
                  <a 
                    className={`dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white ${activeTab === 'download-apk' ? 'bg-primary' : ''}`}
                    href="/download" 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab('download-apk');
                      window.history.pushState(null, '', '/download');
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>📲</span>
                      <span style={{ color: '#ff9f1c', fontWeight: 600, fontSize: '13px' }}>Taxi Customer App</span>
                    </span>
                    <span className="badge rounded-pill bg-warning text-dark px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 900 }}>APK</span>
                  </a>
                </li>

                {/* Driver Companion App */}
                <li>
                  <a 
                    className={`dropdown-item d-flex align-items-center justify-content-between py-2 px-3 text-white ${activeTab === 'portal' ? 'bg-primary' : ''}`}
                    href="/driver" 
                    onClick={(e) => {
                      e.preventDefault();
                      setActiveTab('portal');
                    }}
                  >
                    <span className="d-flex align-items-center gap-2">
                      <span>👨‍✈️</span>
                      <span style={{ color: '#4ade80', fontWeight: 600, fontSize: '13px' }}>Driver Companion App</span>
                    </span>
                    <span className="badge rounded-pill bg-success text-white px-2 py-0.5" style={{ fontSize: '9px', fontWeight: 800 }}>Partner</span>
                  </a>
                </li>
              </ul>
            </li>

            {/* 5. Customer Bookings Link */}
            <li className="nav-item wg-keep">
              <a 
                className={`nav-link ${activeTab === 'customer' ? 'active' : ''}`} 
                href="/customer" 
                onClick={(e) => {
                  e.preventDefault();
                  setActiveTab('customer');
                }}
              >
                <span>🎫 My Bookings</span>
              </a>
            </li>

            {/* 6. B2B Partner Portal Link */}
            <li className="nav-item">
              <a 
                className={`nav-link ${activeTab === 'b2b' ? 'active' : ''}`} 
                style={{ color: activeTab === 'b2b' ? '#38bdf8' : 'rgba(255,255,255,0.92)', fontWeight: 600 }}
                href="/b2b" 
                onClick={(e) => {
                  e.preventDefault();
                  setActiveTab('b2b');
                  window.history.pushState(null, '', '/b2b');
                }}
              >
                <span>💼 B2B Portal</span>
              </a>
            </li>



            {/* Custom Trip Enquiry Button */}
            <li className="nav-item ms-lg-1 me-1">
              <button 
                type="button" 
                className="btn btn-enquire-nav" 
                onClick={() => {
                  setActiveTab('custom-trip');
                  setTimeout(() => {
                    window.scrollTo({ top: 0, behavior: 'smooth' }); // menu click: show this service's search box at the top
                  }, 50);
                }}
              >
                Enquire Package
              </button>
            </li>

            {/* Language + currency pickers */}
            <li className="nav-item ms-lg-1 d-flex align-items-center gap-2 wg-keep">
              <SiteLanguageButton />
              <SiteCurrencyButton />
            </li>

            {/* Conditional Authentication Display */}
            {currentUser ? (
              <li className="nav-item ms-lg-2 dropdown wg-keep">
                <a className="nav-link wg-acct-btn d-flex align-items-center gap-2 text-white py-1 px-2" href="#" onClick={(e) => { e.preventDefault(); loadWallet(); }} id="profileDropdown" role="button" data-bs-toggle="dropdown" aria-expanded="false" aria-label={`Account menu for ${currentUser.name || currentUser.username || 'you'}`}>
                  <span className="wg-acct-avatar" aria-hidden="true">{initialsOf(currentUser)}</span>
                  <span className="wg-acct-name">{firstNameOf(currentUser)}</span>
                  <ChevronDown size={14} className="wg-acct-chev" aria-hidden="true" />
                </a>
                <ul className="dropdown-menu dropdown-menu-end border-0 mt-2 wg-acct-menu" aria-labelledby="profileDropdown">
                  <li className="wg-acct-head">
                    <span className="wg-acct-avatar lg" aria-hidden="true">{initialsOf(currentUser)}</span>
                    <div className="min-w-0">
                      <div className="wg-acct-full">{currentUser.name || currentUser.username}</div>
                      {(currentUser.email || currentUser.phone) && (
                        <div className="wg-acct-sub">{currentUser.email || currentUser.phone}</div>
                      )}
                      {!isCustomer && <span className="badge bg-primary text-uppercase mt-1" style={{ fontSize: '9px' }}>{currentUser.role}</span>}
                    </div>
                  </li>
                  {isCustomer && (
                    <>
                      <li>
                        <button type="button" className="wg-acct-wallet" onClick={() => goAccount('wallet')}>
                          <span className="ic"><Wallet size={18} /></span>
                          <span className="min-w-0">
                            <small>WOW Wallet balance</small>
                            <b>{wallet === null || wallet === 'loading' ? 'Checking…' : rupees(wallet)}</b>
                          </span>
                          <ChevronRight size={16} className="ms-auto" />
                        </button>
                      </li>
                      <li><button type="button" className="dropdown-item wg-acct-item" onClick={() => goAccount('bookings')}><Ticket size={15} /> My Bookings</button></li>
                      <li><button type="button" className="dropdown-item wg-acct-item" onClick={() => goAccount('profile')}><User size={15} /> My Profile</button></li>
                      <li><button type="button" className="dropdown-item wg-acct-item" onClick={() => goAccount('support')}><LifeBuoy size={15} /> Help &amp; Support</button></li>
                    </>
                  )}
                  {(currentUser.role === 'subadmin' || currentUser.role === 'sub_admin') && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-purple" 
                        style={{ fontSize: '13px', color: '#7c3aed' }}
                        href="/sub-admin"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          window.history.pushState(null, '', '/sub-admin');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>🛡️ Sub-Admin Portal</span>
                      </a>
                    </li>
                  )}
                  {['admin', 'superadmin'].includes(currentUser.role) && (
                    <>
                      <li>
                        <a 
                          className="dropdown-item d-flex align-items-center gap-2 py-2 fw-semibold text-dark" 
                          style={{ fontSize: '13px' }}
                          href="/admin"
                          onClick={(e) => {
                            e.preventDefault();
                            setActiveTab('portal');
                            window.history.pushState(null, '', '/admin');
                            window.dispatchEvent(new PopStateEvent('popstate'));
                          }}
                        >
                          <span>⚙️ Admin Panel</span>
                        </a>
                      </li>
                      <li>
                        <a 
                          className="dropdown-item d-flex align-items-center gap-2 py-1.5 text-muted" 
                          style={{ fontSize: '12px' }}
                          href="/sub-admin"
                          onClick={(e) => {
                            e.preventDefault();
                            setActiveTab('portal');
                            window.history.pushState(null, '', '/sub-admin');
                            window.dispatchEvent(new PopStateEvent('popstate'));
                          }}
                        >
                          <span>🛡️ View Sub-Admin Desk</span>
                        </a>
                      </li>
                    </>
                  )}
                  {currentUser.role === 'b2b' && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-primary" 
                        style={{ fontSize: '13px' }}
                        href="/b2b"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('b2b');
                          window.history.pushState(null, '', '/b2b');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>💼 B2B Partner Hub</span>
                      </a>
                    </li>
                  )}
                  {currentUser.role === 'driver' && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-warning" 
                        style={{ fontSize: '13px' }}
                        href="/driver"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('driver');
                          window.history.pushState(null, '', '/driver');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>🚗 Driver Portal</span>
                      </a>
                    </li>
                  )}
                  {(currentUser.role === 'customer' || currentUser.role === 'user') && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-primary" 
                        style={{ fontSize: '13px' }}
                        href="/customer"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('customer');
                        }}
                      >
                        <span>👤 Customer Dashboard</span>
                      </a>
                    </li>
                  )}
                  {currentUser.role === 'vendor' && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-dark" 
                        style={{ fontSize: '13px' }}
                        href="/vendor"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          window.history.pushState(null, '', '/vendor');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>🚗 Vehicle Vendor Portal</span>
                      </a>
                    </li>
                  )}
                  {currentUser.role === 'hotel_vendor' && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-dark" 
                        style={{ fontSize: '13px' }}
                        href="/hotel-vendor"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          window.history.pushState(null, '', '/hotel-vendor');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>🏨 Hotel Vendor Portal</span>
                      </a>
                    </li>
                  )}
                  {currentUser.role === 'flight_vendor' && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-dark" 
                        style={{ fontSize: '13px' }}
                        href="/flight-vendor"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          window.history.pushState(null, '', '/flight-vendor');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>✈️ Flight Vendor Portal</span>
                      </a>
                    </li>
                  )}
                  {currentUser.role === 'activity_vendor' && (
                    <li>
                      <a
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-dark"
                        style={{ fontSize: '13px' }}
                        href="/activity-vendor"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          window.history.pushState(null, '', '/activity-vendor');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>🧭 Activities Vendor Portal</span>
                      </a>
                    </li>
                  )}
                  {currentUser.role === 'guide' && (
                    <li>
                      <a
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-dark"
                        style={{ fontSize: '13px' }}
                        href="/guide-portal"
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          window.history.pushState(null, '', '/guide-portal');
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>🧑‍🏫 Tour Guide Portal</span>
                      </a>
                    </li>
                  )}
                  {(currentUser.role === 'taxi_vendor' || currentUser.role === 'chauffeur' || currentUser.role === 'chauffer') && (
                    <li>
                      <a 
                        className="dropdown-item d-flex align-items-center gap-2 py-2 fw-bold text-dark" 
                        style={{ fontSize: '13px' }}
                        href={(currentUser.role === 'chauffeur' || currentUser.role === 'chauffer') ? '/chauffeur' : '/taxi-vendor'}
                        onClick={(e) => {
                          e.preventDefault();
                          setActiveTab('portal');
                          const dest = (currentUser.role === 'chauffeur' || currentUser.role === 'chauffer') ? '/chauffeur' : '/taxi-vendor';
                          window.history.pushState(null, '', dest);
                          window.dispatchEvent(new PopStateEvent('popstate'));
                        }}
                      >
                        <span>{(currentUser.role === 'chauffeur' || currentUser.role === 'chauffer') ? '👔 Chauffeur Portal' : '🚕 Taxi & Cab Vendor Portal'}</span>
                      </a>
                    </li>
                  )}
                  <li><hr className="dropdown-divider my-1" /></li>
                  <li>
                    <button 
                      className="dropdown-item text-danger d-flex align-items-center gap-2 py-2 fw-bold" 
                      style={{ fontSize: '13px' }}
                      onClick={handleSignOut}
                    >
                      <LogOut size={14} /> Sign Out
                    </button>
                  </li>
                </ul>
              </li>
            ) : (
              <li className="nav-item ms-lg-1 d-flex align-items-center gap-2 wg-keep">
                <a
                  href="/chauffeur"
                  onClick={(e) => {
                    e.preventDefault();
                    setActiveTab('chauffeur');
                    window.history.pushState(null, '', '/chauffeur');
                    window.dispatchEvent(new PopStateEvent('popstate'));
                  }}
                  className="btn btn-outline-light btn-sm rounded-pill px-2.5 py-1 text-xs fw-bold wg-driver-app"
                  style={{ fontSize: '11px', borderColor: 'rgba(255,255,255,0.3)', whiteSpace: 'nowrap' }}
                  title="Chauffeur & Driver Portal"
                >
                  👨‍✈️ Driver App
                </a>
                <button
                  type="button"
                  className="btn btn-premium-nav"
                  onClick={handleOpenLogin}
                >
                  Sign In
                </button>
              </li>
            )}
          </ul>
        </div>
      </div>

    </nav>
  );
}

