import React, { useState } from 'react';
import { 
  Compass, MapPin, Phone, Mail, Clock, ShieldCheck, 
  Car, Bike, Building2, Package, Sparkles, Navigation, 
  CreditCard, CheckCircle2, HelpCircle, ExternalLink, 
  X, FileText, ChevronRight, MessageSquare, Globe, Download, QrCode
} from 'lucide-react';
import { useSiteConfig } from '../context/SiteConfigContext';

// compact: one thin strip (policies, phone, WhatsApp, copyright) — used on the flight results page.
export default function Footer({ setActiveTab, compact = false }) {
  const { liveConfig } = useSiteConfig();
  const [activeInfoModal, setActiveInfoModal] = useState(null);

  const phone = liveConfig?.phone || '+91 76765 73476';
  const cleanPhone = phone.replace(/\D/g, '');
  const email = liveConfig?.email || 'support@wowgoa.in';
  const address = liveConfig?.address || 'Calangute - Baga Main Road, North Goa, 403516';
  const whatsappUrl = `https://wa.me/${cleanPhone || '917676573476'}?text=${encodeURIComponent('Hi Wow Goa Concierge, I would like to inquire about cabs, vehicle rentals and holiday bookings in Goa.')}`;

  const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const baseUrl = isLocal 
    ? `http://192.168.1.23:${(typeof window !== 'undefined' && window.location.port) || '5173'}` 
    : (typeof window !== 'undefined' ? window.location.origin : 'https://wowgoa.in');
  const apkDownloadUrl = `${baseUrl}/download/wowgoa-cabs.apk`;
  const footerQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(apkDownloadUrl)}`;

  // Policies data for interactive modal
  const infoModalsData = {
    privacy: {
      title: 'Privacy Policy',
      subtitle: 'How Wow Goa protects your personal information',
      content: (
        <div>
          <p className="text-secondary small">Wow Goa is committed to safeguarding customer personal and booking data in strict adherence to data protection standards.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">1. Information We Collect</h6>
          <p className="text-muted small">We collect your name, phone number, email address, driving license / identity verification for vehicle rentals, and booking preferences to facilitate reservations.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">2. Secure Document Verification</h6>
          <p className="text-muted small">Driving licenses and government IDs provided for self-drive rentals are strictly encrypted and used solely for lawful rental agreements and Goa RTO compliance.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">3. Payment Information Security</h6>
          <p className="text-muted small">All payments are processed via PCI-DSS compliant secure payment gateways (UPI, RuPay, Visa, Mastercard). We never store raw card numbers or UPI PINs.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">4. Zero Spam Promise</h6>
          <p className="text-muted small">Your contact details are never shared with third-party telemarketers. You will only receive critical booking updates and vouchers.</p>
        </div>
      )
    },
    terms: {
      title: 'Terms of Service',
      subtitle: 'General rental guidelines and reservation rules',
      content: (
        <div>
          <h6 className="fw-bold mt-2 mb-1 text-dark">1. Driving License & Age Requirement</h6>
          <p className="text-muted small">The driver must hold a valid Indian or International Driving Permit (IDP) and be at least 21 years of age for self-drive car and bike rentals in Goa.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">2. Vehicle Handover & Inspection</h6>
          <p className="text-muted small">Both host and customer perform a physical video and checklist inspection of vehicle condition, fuel level, and odometer reading before sign-off.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">3. Speed Limits & Traffic Laws</h6>
          <p className="text-muted small">Drivers must adhere to Goa traffic police regulations, seatbelt/helmet mandates, and state speed limits (typically 70 km/h on highways). Fines incurred during the rental period are the customer's responsibility.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">4. Fuel Policy</h6>
          <p className="text-muted small">Vehicles are typically provided with equal-level fuel policy (return with the same fuel level as handed over). Fuel stations are readily available across North and South Goa.</p>
        </div>
      )
    },
    cancellation: {
      title: 'Cancellation & Refund Policy',
      subtitle: 'Transparent, customer-friendly cancellation guarantees',
      content: (
        <div>
          <div className="p-3 bg-light rounded-3 mb-3 border">
            <div className="d-flex align-items-center gap-2 mb-1">
              <ShieldCheck className="text-success" size={20} />
              <strong className="text-dark small">Guaranteed Direct Host Refunds</strong>
            </div>
            <p className="text-muted mb-0" style={{ fontSize: '0.8rem' }}>
              We understand plans can change. Cancellations made well in advance qualify for immediate refunds as per the vendor's policy tier.
            </p>
          </div>
          <h6 className="fw-bold mt-2 mb-1 text-dark">Standard Cancellation Schedule</h6>
          <ul className="text-muted small ps-3 mb-3">
            <li className="mb-1"><strong>More than 24 hours before pickup:</strong> 90% - 100% refund (as per vendor policy).</li>
            <li className="mb-1"><strong>12 to 24 hours before pickup:</strong> 50% refund on advance booking amount.</li>
            <li className="mb-1"><strong>Less than 12 hours / No-Show:</strong> Non-refundable to protect host reservation slot.</li>
          </ul>
          <h6 className="fw-bold mt-2 mb-1 text-dark">Refund Processing Time</h6>
          <p className="text-muted small">Approved refunds are processed instantly and credited back to your original source account (UPI / Bank) within 24 to 48 banking hours.</p>
        </div>
      )
    },
    deposit: {
      title: 'Security Deposit & Damage Policy',
      subtitle: 'Zero surprise deductions & instant checkout refund',
      content: (
        <div>
          <h6 className="fw-bold mt-2 mb-1 text-dark">1. Refundable Security Deposit</h6>
          <p className="text-muted small">Many vehicles require a modest refundable deposit (typically ₹1,000 for bikes, ₹2,000–₹5,000 for standard cars, and ₹10,000 for luxury vehicles).</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">2. Instant Refund Handover</h6>
          <p className="text-muted small">Security deposits are inspected and refunded on the spot upon returning the vehicle in good order at drop-off.</p>
          <h6 className="fw-bold mt-3 mb-1 text-dark">3. Fair Wear & Tear Protection</h6>
          <p className="text-muted small">Minor road dust, light mud, and standard usage are never penalized. Transparent video verification protects you from arbitrary claims.</p>
        </div>
      )
    },
    faqs: {
      title: 'Frequently Asked Questions',
      subtitle: 'Quick answers for hassle-free Goa exploration',
      content: (
        <div className="accordion accordion-flush" id="footerFaqAccordion">
          <div className="mb-2">
            <strong className="d-block text-dark small mb-1">Q: Can I get delivery directly at Mopa or Dabolim Airport?</strong>
            <p className="text-muted small">Yes! Most partner hosts provide doorstep delivery directly at Goa International Airport (Mopa / GOX) and Dabolim Airport (GOI) with meet &amp; greet assistance.</p>
          </div>
          <div className="mb-2">
            <strong className="d-block text-dark small mb-1">Q: Are there any hidden fees or extra kilometer charges?</strong>
            <p className="text-muted small">No! All verified listings display transparent per-day rates with unlimited or specified daily kilometer allowances clearly shown before booking.</p>
          </div>
            <div className="mb-2">
              <strong className="d-block text-dark small mb-1">Q: How do I track or modify my confirmed booking?</strong>
              <p className="text-muted small">You can track your booking anytime using your Booking ID and mobile number via the "My Bookings" link in the top menu or directly with our 24/7 support team.</p>
            </div>
        </div>
      )
    }
  };

  const handleNavClick = (e, tabId) => {
    e.preventDefault();
    if (typeof setActiveTab === 'function') {
      setActiveTab(tabId);
    }
    const pathMap = {
      'taxi': '/taxi',
      'cars': '/cars',
      'bikes': '/bikes',
      'hotels': '/hotels',
      'packages': '/packages',
      'activities': '/activities',
      'craftmytrip': '/craft',
      'customer': '/customer',
      'b2b': '/b2b',
      'portal': '/portal'
    };
    const target = pathMap[tabId] || `/${tabId}`;
    try {
      window.history.pushState({}, '', target);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch (_) {}
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      {compact ? (
        <footer className="wg-slim-footer">
          <div className="wg-slim-in">
            <nav className="wg-slim-links" aria-label="Policies">
              <button type="button" onClick={() => setActiveInfoModal('cancellation')}>Cancellation &amp; Refund</button>
              <button type="button" onClick={() => setActiveInfoModal('terms')}>Terms of Service</button>
              <button type="button" onClick={() => setActiveInfoModal('privacy')}>Privacy Policy</button>
            </nav>
            <div className="wg-slim-contact">
              <a href={`tel:${phone}`}><Phone size={14} /> {phone}</a>
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="wa"><MessageSquare size={14} /> Chat on WhatsApp</a>
            </div>
            <div className="wg-slim-copy">&copy; 2026 Wow Goa. All rights reserved.</div>
          </div>
        </footer>
      ) : (
      <footer className="premium-footer" style={{ background: '#07101D', color: '#CBD5E1', borderTop: '1px solid rgba(255, 255, 255, 0.08)' }}>
        <div className="container py-5">
          {/* 5-Column Detailed Info Grid */}
          <div className="row g-4 text-start">
            {/* Col 1: Brand & Highlights */}
            <div className="col-lg-3 col-md-6">
              <a 
                className="d-flex align-items-center text-decoration-none mb-3" 
                href="/" 
                onClick={(e) => handleNavClick(e, 'cars')}
              >
                <span className="wg-brand wg-brand-lg">
                  <img src="/wowgoa-logo-dark.png" alt="WowGoa.in – Self-Drive Holidays" className="wg-brand-logo" width="168" height="56" loading="lazy" />
                </span>
              </a>
              <p className="small text-muted mb-3" style={{ lineHeight: '1.6', fontSize: '0.85rem' }}>
                Wow Goa is Goa’s premier travel &amp; concierge marketplace. Connect directly with certified local hosts for airport cabs, luxury villas, rentals and tours.
              </p>
              <div className="d-flex flex-column gap-1.5 mb-3 text-xxs text-light">
                <span className="d-flex align-items-center gap-1.5 text-muted">
                  <ShieldCheck size={14} className="text-success" /> 100% Verified Fleet &amp; Clean RC
                </span>
                <span className="d-flex align-items-center gap-1.5 text-muted">
                  <Clock size={14} className="text-warning" /> 24/7 Roadside Assistance
                </span>
                <span className="d-flex align-items-center gap-1.5 text-muted">
                  <CheckCircle2 size={14} className="text-info" /> Instant Security Deposit Return
                </span>
              </div>
              <div className="d-flex gap-2">
                <a href="https://www.facebook.com" target="_blank" rel="noopener noreferrer" aria-label="Facebook" className="btn btn-sm btn-dark rounded-circle p-2 text-white border-secondary">
                  <i className="bi bi-facebook fs-6"></i>
                </a>
                <a href="https://www.instagram.com" target="_blank" rel="noopener noreferrer" aria-label="Instagram" className="btn btn-sm btn-dark rounded-circle p-2 text-white border-secondary">
                  <i className="bi bi-instagram fs-6"></i>
                </a>
                <a href="https://www.youtube.com" target="_blank" rel="noopener noreferrer" aria-label="YouTube" className="btn btn-sm btn-dark rounded-circle p-2 text-white border-secondary">
                  <i className="bi bi-youtube fs-6"></i>
                </a>
                <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" className="btn btn-sm btn-success rounded-circle p-2 text-white border-0">
                  <i className="bi bi-whatsapp fs-6"></i>
                </a>
              </div>
            </div>

            {/* Col 2: Services & Rentals */}
            <div className="col-lg-2 col-md-6 col-6">
              <h6 className="text-white fw-bold text-uppercase fs-7 mb-3 pb-1 border-bottom border-secondary d-inline-block" style={{ letterSpacing: '0.5px' }}>
                Rentals &amp; Stays
              </h6>
              <ul className="list-unstyled mb-0">
                <li className="mb-2">
                  <a href="/taxi" onClick={(e) => handleNavClick(e, 'taxi')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Car size={13} className="text-warning" />
                    <span>Airport Taxis &amp; Chauffeurs</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Car size={13} className="text-warning" />
                    <span>Self-Drive Cars</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/bikes" onClick={(e) => handleNavClick(e, 'bikes')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Bike size={13} className="text-warning" />
                    <span>Bikes &amp; Scooters</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/hotels" onClick={(e) => handleNavClick(e, 'hotels')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Building2 size={13} className="text-warning" />
                    <span>Luxury Hotels &amp; Villas</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/packages" onClick={(e) => handleNavClick(e, 'packages')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Package size={13} className="text-warning" />
                    <span>Goa Tour Packages</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/activities" onClick={(e) => handleNavClick(e, 'activities')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Compass size={13} className="text-warning" />
                    <span>Sightseeing &amp; Water Sports</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/craft" onClick={(e) => handleNavClick(e, 'craftmytrip')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Sparkles size={13} className="text-warning" />
                    <span>Craft My Trip</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/visa" onClick={(e) => handleNavClick(e, 'visa')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Globe size={13} className="text-warning" />
                    <span>Goa Tourist e-Visa</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/membership" className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Globe size={13} className="text-warning" />
                    <span>WOW GOA Membership</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/community" className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Globe size={13} className="text-warning" />
                    <span>Travellers' Community</span>
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 3: Popular Goa Hubs */}
            <div className="col-lg-2 col-md-6 col-6">
              <h6 className="text-white fw-bold text-uppercase fs-7 mb-3 pb-1 border-bottom border-secondary d-inline-block" style={{ letterSpacing: '0.5px' }}>
                Delivery Hubs
              </h6>
              <ul className="list-unstyled mb-0">
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Navigation size={13} className="text-info" />
                    <span>Mopa Airport (GOX)</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Navigation size={13} className="text-info" />
                    <span>Dabolim Airport (GOI)</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Navigation size={13} className="text-info" />
                    <span>Madgaon Railway Station</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <Navigation size={13} className="text-info" />
                    <span>Thivim Railway Station</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <MapPin size={13} className="text-info" />
                    <span>Calangute &amp; Baga</span>
                  </a>
                </li>
                <li className="mb-2">
                  <a href="/cars" onClick={(e) => handleNavClick(e, 'cars')} className="footer-link d-flex align-items-center gap-1.5 text-decoration-none">
                    <MapPin size={13} className="text-info" />
                    <span>Panjim &amp; Candolim</span>
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 4: Trust, Safety & Policies */}
            <div className="col-lg-2 col-md-6 col-6">
              <h6 className="text-white fw-bold text-uppercase fs-7 mb-3 pb-1 border-bottom border-secondary d-inline-block" style={{ letterSpacing: '0.5px' }}>
                Trust &amp; Policies
              </h6>
              <ul className="list-unstyled mb-0">
                <li className="mb-2">
                  <button 
                    type="button" 
                    className="btn btn-link p-0 text-start footer-link text-decoration-none"
                    onClick={() => setActiveInfoModal('cancellation')}
                  >
                    Cancellation &amp; Refund
                  </button>
                </li>
                <li className="mb-2">
                  <button 
                    type="button" 
                    className="btn btn-link p-0 text-start footer-link text-decoration-none"
                    onClick={() => setActiveInfoModal('deposit')}
                  >
                    Deposit &amp; Damage Policy
                  </button>
                </li>
                <li className="mb-2">
                  <button 
                    type="button" 
                    className="btn btn-link p-0 text-start footer-link text-decoration-none"
                    onClick={() => setActiveInfoModal('terms')}
                  >
                    Terms of Service
                  </button>
                </li>
                <li className="mb-2">
                  <button 
                    type="button" 
                    className="btn btn-link p-0 text-start footer-link text-decoration-none"
                    onClick={() => setActiveInfoModal('privacy')}
                  >
                    Privacy Policy
                  </button>
                </li>
                <li className="mb-2">
                  <button 
                    type="button" 
                    className="btn btn-link p-0 text-start footer-link text-decoration-none"
                    onClick={() => setActiveInfoModal('faqs')}
                  >
                    FAQs &amp; Guidelines
                  </button>
                </li>
                <li className="mt-2.5 pt-2 border-top border-secondary">
                  <a 
                    href="/taxi/login" 
                    className="footer-link d-flex align-items-center gap-1.5 text-decoration-none text-muted"
                    style={{ fontSize: '12px' }}
                  >
                    <Car size={13} className="text-warning" />
                    <span>Taxi Fleet Partner Login</span>
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 5: Contact & 24/7 Helpline */}
            <div className="col-lg-3 col-md-6 col-12">
              <h6 className="text-white fw-bold text-uppercase fs-7 mb-3 pb-1 border-bottom border-secondary d-inline-block" style={{ letterSpacing: '0.5px' }}>
                Contact &amp; Helpline
              </h6>
              <div className="mb-2.5">
                <div className="text-muted small d-flex align-items-start gap-2">
                  <MapPin size={16} className="text-warning flex-shrink-0 mt-1" />
                  <span>{address}</span>
                </div>
              </div>
              <div className="mb-2.5">
                <a href={`tel:${phone}`} className="text-white text-decoration-none small d-flex align-items-center gap-2 hover-opacity-100">
                  <Phone size={16} className="text-warning flex-shrink-0" />
                  <span className="fw-bold">{phone}</span>
                </a>
              </div>
              <div className="mb-2.5">
                <a href={`mailto:${email}`} className="text-muted text-decoration-none small d-flex align-items-center gap-2 hover-opacity-100">
                  <Mail size={16} className="text-warning flex-shrink-0" />
                  <span>{email}</span>
                </a>
              </div>
              <div className="mb-3">
                <div className="text-muted small d-flex align-items-center gap-2">
                  <Clock size={16} className="text-warning flex-shrink-0" />
                  <span><strong>24/7</strong> Support &amp; Roadside Dispatch</span>
                </div>
              </div>
              <a 
                href={whatsappUrl} 
                target="_blank" 
                rel="noopener noreferrer" 
                className="btn btn-sm btn-outline-success text-white w-100 rounded-pill py-2 fw-bold d-flex align-items-center justify-content-center gap-2 shadow-xs"
                style={{ borderColor: '#25D366' }}
              >
                <MessageSquare size={16} className="text-success" />
                <span>Chat on WhatsApp</span>
              </a>
            </div>
          </div>

          {/* ── DEDICATED TAXI APK DOWNLOAD & QR CODE CARD ── */}
          <div className="mt-5 p-4 rounded-4" style={{ background: 'linear-gradient(135deg, rgba(255,159,28,0.12) 0%, rgba(30,62,98,0.4) 100%)', border: '1px solid rgba(255,159,28,0.3)' }}>
            <div className="row align-items-center gy-3">
              <div className="col-lg-8 col-md-7">
                <div className="d-flex align-items-center gap-2 mb-1.5">
                  <span className="badge bg-warning text-dark px-2 py-0.5 rounded-pill fw-bold" style={{ fontSize: '10px' }}>
                    ANDROID APK
                  </span>
                  <span className="text-warning small fw-bold">Strictly Cabs &amp; Airport Transfers</span>
                </div>
                <h4 className="fw-bold text-white mb-1" style={{ fontSize: '1.25rem' }}>
                  Download WOW GOA Cabs App (Direct APK)
                </h4>
                <p className="text-white-50 small mb-3" style={{ maxWidth: '580px' }}>
                  Point your mobile camera at the QR code to download the standalone taxi booking app directly to your phone. Zero website clutter, live chauffeur GPS tracking, and instant ride OTP.
                </p>
                <div className="d-flex flex-wrap align-items-center gap-2.5">
                  <a 
                    href={apkDownloadUrl}
                    download="wowgoa-cabs.apk"
                    className="btn btn-warning btn-sm fw-bold px-3 py-2 rounded-pill d-inline-flex align-items-center gap-1.5 shadow-sm text-dark"
                  >
                    <Download size={15} strokeWidth={2.5} />
                    <span>Download Taxi APK</span>
                  </a>
                  <a 
                    href="/download"
                    onClick={(e) => {
                      e.preventDefault();
                      if (setActiveTab) setActiveTab('download-apk');
                      window.history.pushState(null, '', '/download');
                    }}
                    className="btn btn-outline-light btn-sm fw-semibold px-3 py-2 rounded-pill d-inline-flex align-items-center gap-1.5"
                  >
                    <QrCode size={15} />
                    <span>View QR &amp; Install Guide</span>
                  </a>
                </div>
              </div>

              {/* QR Code display */}
              <div className="col-lg-4 col-md-5 text-center text-md-end">
                <div className="d-inline-flex flex-column align-items-center p-2.5 bg-white rounded-3 shadow">
                  <img 
                    src={footerQrUrl} 
                    alt="Scan to Download WOW GOA Cabs APK" 
                    style={{ width: '130px', height: '130px', display: 'block', borderRadius: '6px' }}
                  />
                  <span className="text-dark fw-bold mt-1.5" style={{ fontSize: '10.5px' }}>
                    📸 Scan with phone camera
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Payment Badges & Copyright Row */}
          <div className="border-top border-secondary pt-4 mt-4">
            <div className="row align-items-center gy-3">
              <div className="col-md-6 text-center text-md-start">
                <div className="d-flex flex-wrap align-items-center justify-content-center justify-content-md-start gap-2">
                  <span className="small text-muted me-1">Secure Payments:</span>
                  <span className="badge bg-dark border border-secondary text-light fw-normal py-1.5 px-2">UPI / GPay</span>
                  <span className="badge bg-dark border border-secondary text-light fw-normal py-1.5 px-2">PhonePe</span>
                  <span className="badge bg-dark border border-secondary text-light fw-normal py-1.5 px-2">Paytm</span>
                  <span className="badge bg-dark border border-secondary text-light fw-normal py-1.5 px-2">RuPay</span>
                  <span className="badge bg-dark border border-secondary text-light fw-normal py-1.5 px-2">Visa / MC</span>
                  <span className="badge bg-dark border border-secondary text-light fw-normal py-1.5 px-2">NetBanking</span>
                </div>
              </div>
              <div className="col-md-6 text-center text-md-end">
                <p className="small text-muted mb-0">
                  &copy; 2026 Wow Goa. All rights reserved. Registered Tourism Network in Goa.
                </p>
              </div>
            </div>
          </div>
        </div>
      </footer>
      )}

      {/* Interactive Info / Policy Modal */}
      {activeInfoModal && infoModalsData[activeInfoModal] && (
        <div 
          className="modal show d-block" 
          tabIndex="-1" 
          style={{ background: 'rgba(0, 0, 0, 0.7)', zIndex: 1060 }}
          onClick={() => setActiveInfoModal(null)}
        >
          <div 
            className="modal-dialog modal-dialog-centered modal-dialog-scrollable" 
            style={{ maxWidth: '580px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-content rounded-4 border-0 shadow-lg overflow-hidden">
              <div className="modal-header bg-dark text-white p-3.5 border-bottom border-secondary">
                <div className="d-flex align-items-center gap-2.5">
                  <div className="rounded-circle p-2 bg-warning text-dark">
                    <FileText size={18} />
                  </div>
                  <div>
                    <h5 className="modal-title fw-bold text-white fs-6 mb-0">{infoModalsData[activeInfoModal].title}</h5>
                    <p className="text-white-50 text-xxs mb-0">{infoModalsData[activeInfoModal].subtitle}</p>
                  </div>
                </div>
                <button 
                  type="button" 
                  className="btn-close btn-close-white" 
                  aria-label="Close"
                  onClick={() => setActiveInfoModal(null)}
                />
              </div>
              <div className="modal-body p-4 text-start">
                {infoModalsData[activeInfoModal].content}
              </div>
              <div className="modal-footer bg-light p-3 border-top">
                <button 
                  type="button" 
                  className="btn btn-dark btn-sm rounded-pill px-4 fw-semibold"
                  onClick={() => setActiveInfoModal(null)}
                >
                  Close Window
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
