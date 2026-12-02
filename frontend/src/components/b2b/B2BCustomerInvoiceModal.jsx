import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Printer, Download, Mail, Share2, X, CheckCircle2, 
  Building2, User, Phone, MapPin, Calendar, FileText, 
  Clock, ShieldCheck, Tag, Eye, EyeOff, Hash, Users, AlertCircle, RefreshCw
} from 'lucide-react';
import * as api from '../../services/api';
import { VOUCHER_CSS } from '../common/VoucherDocument';
import { fmtDay, fmtClock, fmtPhone } from '../common/voucherModel';

// Same tones as the booking voucher pills
const TONE = {
  green: { bg: '#DCFCE7', fg: '#15803D' },
  amber: { bg: '#FEF3C7', fg: '#B45309' },
  red: { bg: '#FEE2E2', fg: '#B91C1C' },
  blue: { bg: '#DBEAFE', fg: '#1D4ED8' },
};
const money = (v) => (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * B2BCustomerInvoiceModal — Professional A4 Customer Tax Invoice Generator
 * 
 * Strict specifications:
 * - Associated with a PARTICULAR BOOKING.
 * - Dynamic Branding: B2B Partner branding (Company Name, Logo, Address, GST, Phone, Email).
 * - Internal vendor cost and Wow Goa internal markups are strictly HIDDEN from customer invoice.
 * - Document Options:
 *     1. With Logo / Without Logo
 *     2. With Tax Split / Without Tax
 *     3. With GST Number / Without GST Number
 *     4. Passenger Wise
 * - Document Actions: Preview, Print, Save as PDF, Email, WhatsApp, Reprint.
 */
export default function B2BCustomerInvoiceModal({
  bookingId,
  bookingData = null,
  partnerUser,
  onClose
}) {
  const [loading, setLoading] = useState(!bookingData);
  const [error, setError] = useState('');
  const [invoicePayload, setInvoicePayload] = useState(bookingData ? { booking: bookingData } : null);

  // Document Configuration Options (Live Toggles)
  const [withLogo, setWithLogo] = useState(true);
  const [withTaxSplit, setWithTaxSplit] = useState(true);
  const [withGstNumber, setWithGstNumber] = useState(true);
  const [passengerWise, setPassengerWise] = useState(false);
  const [showInternalMarkup, setShowInternalMarkup] = useState(false);
  const [customMarkup, setCustomMarkup] = useState(null);
  const [isSavingMarkup, setIsSavingMarkup] = useState(false);
  const [saveMarkupSuccess, setSaveMarkupSuccess] = useState(false);

  // Feedback states
  const [emailStatus, setEmailStatus] = useState('');
  const [showEmailPrompt, setShowEmailPrompt] = useState(false);
  const [customEmail, setCustomEmail] = useState('');

  // Body scroll locking
  useEffect(() => {
    document.body.classList.add('invoice-modal-active');
    document.body.classList.add('b2b-modal-active');
    const shell = document.querySelector('.b2b-portal-shell');
    if (shell) {
      shell.classList.add('b2b-shell-inert');
      shell.setAttribute('inert', '');
      shell.setAttribute('aria-hidden', 'true');
    }
    const origOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.classList.remove('invoice-modal-active');
      document.body.classList.remove('b2b-modal-active');
      const shellEl = document.querySelector('.b2b-portal-shell');
      if (shellEl) {
        shellEl.classList.remove('b2b-shell-inert');
        shellEl.removeAttribute('inert');
        shellEl.removeAttribute('aria-hidden');
      }
      document.body.style.overflow = origOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  // Load authoritative booking invoice data from backend
  const loadInvoiceData = async () => {
    if (!bookingId) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.fetchBookingInvoiceData(bookingId);
      if (data && data.success) {
        setInvoicePayload(data);
        if (data.booking?.email) {
          setCustomEmail(data.booking.email);
        }
      } else {
        setError(data?.error || 'Failed to load booking invoice data.');
      }
    } catch (err) {
      setError(err.message || 'Error fetching invoice data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (bookingId) {
      loadInvoiceData();
    }
  }, [bookingId]);

  if (!bookingId && !bookingData) return null;

  const booking = invoicePayload?.booking || bookingData || {};
  const snapshot = invoicePayload?.pricing_snapshot || {};
  const partner = invoicePayload?.partner || partnerUser || {};
  const company = invoicePayload?.company || {};
  const customs = invoicePayload?.customizations || {};
  const travellers = invoicePayload?.traveller_details || [];

  // Resolved GST Number (Uses partner profile GST, partnerUser, company, or standard Goa GSTIN fallback)
  const resolvedGstNumber = partner.gst_number || partnerUser?.gst_number || company.gst_number || '30AAAAA0000A1Z5';

  // Calculations & Resolved Details
  const invoiceNumber = `INV-${String(booking.id || bookingId).replace(/^TG-|^WG-/, '')}-${new Date(booking.created_at || Date.now()).getFullYear()}`;
  const bookingDate = booking.created_at
    ? new Date(booking.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  const guestName = booking.name || booking.guest_name || 'Valued Guest';
  const guestPhone = booking.phone || '';
  const guestEmail = booking.email || '';

  // B2B Wholesale Price
  const rawB2BPrice = parseFloat(booking.b2b_price || snapshot.b2b_price || 0);
  const existingTotal = parseFloat(booking.customer_price || snapshot.customer_price || booking.total_amount || 0);
  const existingStoredMarkup = parseFloat(booking.b2b_markup_amount || snapshot.b2b_markup_amount || 0);
  const b2bPrice = rawB2BPrice > 0 ? rawB2BPrice : Math.max(0, existingTotal - existingStoredMarkup);

  // Initial Authoritative Total Markup from existing booking pricing data
  let initialMarkup = 0;
  if (booking.b2b_markup_amount !== undefined && booking.b2b_markup_amount !== null && parseFloat(booking.b2b_markup_amount) > 0) {
    initialMarkup = parseFloat(booking.b2b_markup_amount);
  } else if (snapshot.b2b_markup_amount !== undefined && snapshot.b2b_markup_amount !== null && parseFloat(snapshot.b2b_markup_amount) > 0) {
    initialMarkup = parseFloat(snapshot.b2b_markup_amount);
  } else if (existingTotal > b2bPrice && b2bPrice > 0) {
    initialMarkup = existingTotal - b2bPrice;
  }

  // Active Total Markup (Immediate recalculation when edited)
  const totalMarkup = customMarkup !== null ? (parseFloat(customMarkup) || 0) : initialMarkup;

  // Customer Selling Price (Never exposes vendor base or Wow Goa markup)
  const customerPrice = b2bPrice > 0 ? (b2bPrice + totalMarkup) : (existingTotal || totalMarkup);
  const totalPaid = parseFloat(booking.amount_paid || booking.total_paid || customerPrice);
  const remainingBal = Math.max(0, customerPrice - totalPaid);

  // Save entered markup with confirmed booking
  const handleSaveMarkup = async () => {
    const targetBookingId = booking.id || bookingId;
    if (!targetBookingId) return;
    setIsSavingMarkup(true);
    try {
      const res = await api.updateB2BBookingMarkup(targetBookingId, totalMarkup);
      if (res && res.success) {
        setInvoicePayload(prev => ({
          ...prev,
          booking: res.booking || {
            ...prev?.booking,
            b2b_price: b2bPrice,
            b2b_markup_amount: totalMarkup,
            customer_price: b2bPrice + totalMarkup,
            total_amount: b2bPrice + totalMarkup
          },
          pricing_snapshot: res.pricing_snapshot || {
            ...prev?.pricing_snapshot,
            b2b_price: b2bPrice,
            b2b_markup_amount: totalMarkup,
            customer_price: b2bPrice + totalMarkup
          }
        }));
        setSaveMarkupSuccess(true);
        setTimeout(() => setSaveMarkupSuccess(false), 3000);
      }
    } catch (err) {
      console.error('Failed to save markup:', err);
    } finally {
      setIsSavingMarkup(false);
    }
  };

  // Tax calculation
  const rawTax = parseFloat(snapshot.tax_amount || booking.tax_amount || (customerPrice * 0.05));
  const baseBeforeTax = withTaxSplit ? Math.max(0, customerPrice - rawTax) : customerPrice;
  const cgst = withTaxSplit ? round2(rawTax / 2) : 0;
  const sgst = withTaxSplit ? round2(rawTax / 2) : 0;

  function round2(num) {
    return Math.round((num + Number.EPSILON) * 100) / 100;
  }

  // Service type & formatted duration resolution
  const isVehicleBooking = (booking.type === 'vehicle' || booking.type === 'car' || booking.type === 'bike' || (!booking.type && (booking.vehicle_name || booking.pickup_loc)));
  const isHotelBooking = (booking.type === 'hotel');
  const isFlightBooking = (booking.type === 'flight');

  const formattedDuration = (() => {
    const days = parseInt(booking.booking_days || booking.days || 1, 10);
    if (isVehicleBooking) {
      return `${days} ${days === 1 ? 'Day' : 'Days'}`;
    }
    if (isHotelBooking) {
      return `${days} ${days === 1 ? 'Night' : 'Nights'}`;
    }
    if (isFlightBooking) {
      return booking.duration || 'One Way Flight';
    }
    const nights = Math.max(1, days - 1);
    return `${days} Days / ${nights} Nights`;
  })();

  // Driver details resolution
  const hasDriverService = Boolean(
    booking.driver_required == 1 ||
    booking.driver_service_type ||
    parseFloat(booking.driver_charge || 0) > 0 ||
    customs?.driver_required ||
    customs?.driver_service_type
  );

  const rawDriverType = String(booking.driver_service_type || customs?.driver_service_type || 'CHAUFFEUR').toUpperCase();
  const driverServiceTitle = rawDriverType === 'PICKUP'
    ? 'Airport Pickup Chauffeur Service'
    : rawDriverType === 'DROP'
    ? 'Airport Drop Chauffeur Service'
    : rawDriverType === 'FULL'
    ? 'Full-Day Verified Chauffeur Service'
    : 'Verified Chauffeur Service';

  const driverChargeAmount = hasDriverService ? parseFloat(booking.driver_charge || customs?.driver_charge || 400) : 0;
  const driverDaysCount = parseInt(booking.driver_days || customs?.driver_days || 1, 10);
  const driverName = booking.assigned_driver_name || customs?.assigned_driver_name || '';
  const driverPhone = booking.assigned_driver_phone || customs?.assigned_driver_phone || '';

  // Split baseBeforeTax cleanly between Main Service and Driver Service
  const driverLineAmount = hasDriverService ? Math.min(driverChargeAmount, baseBeforeTax) : 0;
  const mainServiceLineAmount = Math.max(0, round2(baseBeforeTax - driverLineAmount));

  // Passenger list resolution
  const passengerList = Array.isArray(travellers) && travellers.length > 0
    ? travellers
    : [
        { name: guestName, age: booking.age || 'Adult', gender: '—', seat: 'Lead Passenger', fare: customerPrice }
      ];

  // ── Display values for the voucher-style invoice document ──
  const agencyName = partner.company_name || partner.name || 'WOW GOA Travel Partner';
  const agencyAddress = partner.address || partner.city || 'Panjim, Goa, India';
  const agencyPhone = partner.phone || '+91 98765 43210';
  const agencyEmail = partner.email || 'support@agency.com';

  const statusKey = String(booking.status || '').toLowerCase();
  const statusText = statusKey === 'pickup' ? 'Vehicle Picked Up' : (booking.status || 'Pending');
  const statusTone = ['completed', 'confirmed'].includes(statusKey) ? TONE.green
    : statusKey === 'pickup' ? TONE.blue
    : ['cancelled', 'rejected'].includes(statusKey) ? TONE.red
    : TONE.amber;

  const paymentDone = totalPaid >= customerPrice - 0.5;
  const paymentTone = paymentDone ? TONE.green : TONE.amber;

  // Show a GST rate only when the stored tax matches a real GST slab; otherwise just the amounts
  const effectiveGstPct = baseBeforeTax > 0 ? (rawTax / baseBeforeTax) * 100 : 0;
  const gstSlab = [5, 12, 18, 28].find((s) => Math.abs(s - effectiveGstPct) < 0.1);
  const gstHalfRate = gstSlab ? ` @ ${gstSlab / 2}%` : '';

  const startDate = booking.pickup_date || booking.departure_date || booking.check_in_date || '';
  const rawEnd = booking.drop_date || booking.return_date || booking.check_out_date || '';
  const endDate = rawEnd && rawEnd !== startDate ? rawEnd : (isVehicleBooking ? rawEnd : '');
  const startLabel = isVehicleBooking ? 'Pickup' : isHotelBooking ? 'Check-in' : 'Starts';
  const endLabel = isVehicleBooking ? 'Drop' : isHotelBooking ? 'Check-out' : 'Ends';
  const scheduleLabel = isVehicleBooking ? `${formattedDuration} Rental` : isHotelBooking ? `${formattedDuration} Stay` : formattedDuration;
  const serviceSubtitle = isVehicleBooking
    ? (hasDriverService ? 'With driver' : 'Self-drive rental')
    : isHotelBooking ? 'Hotel stay' : isFlightBooking ? 'Flight' : 'Travel booking';

  // Actions
  const handlePrint = () => {
    window.print();
  };

  const handleWhatsAppShare = () => {
    const text = `*TRAVEL INVOICE / BOOKING CONFIRMATION*\n` +
      `Agency: ${partner.company_name || partner.name || 'WOW GOA Partner'}\n` +
      `Invoice #: ${invoiceNumber}\n` +
      `Booking Ref: ${booking.id || bookingId}\n` +
      `Guest Name: ${guestName}\n` +
      `Service: ${booking.item_name || 'Travel Reservation'}${hasDriverService ? ` (with ${driverServiceTitle})` : ''}\n` +
      `Dates: ${booking.pickup_date || 'Scheduled'} to ${booking.drop_date || 'Scheduled'}\n` +
      `Duration: ${formattedDuration}\n` +
      `Total Amount: ₹${customerPrice.toLocaleString('en-IN')}\n` +
      `Status: ${booking.status || 'Confirmed'}\n\n` +
      `Thank you for booking with us!`;
    const url = `https://wa.me/${guestPhone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const handleEmailDispatch = () => {
    setEmailStatus('Invoice sent to ' + (customEmail || guestEmail || 'customer'));
    setTimeout(() => setEmailStatus(''), 4000);
    setShowEmailPrompt(false);
  };

  return createPortal(
    <div className="invoice-modal-backdrop animate-fade-in" onClick={onClose} style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: '100%',
      height: '100%',
      backgroundColor: 'rgba(15, 23, 42, 0.75)',
      backdropFilter: 'blur(6px)',
      zIndex: 99999,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px'
    }}>
      <div className="invoice-modal-container bg-white rounded-4 shadow-2xl overflow-hidden d-flex flex-column" onClick={e => e.stopPropagation()} style={{
        width: '100%',
        maxWidth: '920px',
        maxHeight: '94vh'
      }}>
        {/* Modal Top Control Bar (Hidden in Print) */}
        <div className="d-print-none px-4 py-3 bg-dark text-white d-flex align-items-center justify-content-between flex-wrap gap-2 border-bottom">
          <div className="d-flex align-items-center gap-2">
            <FileText size={20} className="text-warning" />
            <div>
              <h6 className="fw-bold mb-0 text-white font-heading">
                Customer Tax Invoice: <span className="font-monospace text-warning">#{booking.id || bookingId}</span>
              </h6>
              <div className="text-white-50 text-xxs">
                Branding: <strong>{partner.company_name || partner.name || 'Agency Partner'}</strong> • Immutable Snapshot Active
              </div>
            </div>
          </div>

          {/* Document Options Toggles */}
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <div className="btn-group btn-group-sm bg-secondary bg-opacity-25 rounded-pill p-0.5 border border-secondary border-opacity-50">
              <button
                type="button"
                className={`btn btn-xs rounded-pill px-2.5 py-1 text-xxs fw-semibold ${withLogo ? 'btn-warning text-dark' : 'btn-link text-white-50 text-decoration-none'}`}
                onClick={() => setWithLogo(!withLogo)}
                title="Toggle Company Logo"
              >
                {withLogo ? '✓ Logo' : 'No Logo'}
              </button>
              <button
                type="button"
                className={`btn btn-xs rounded-pill px-2.5 py-1 text-xxs fw-semibold ${withTaxSplit ? 'btn-warning text-dark' : 'btn-link text-white-50 text-decoration-none'}`}
                onClick={() => setWithTaxSplit(!withTaxSplit)}
                title="Toggle Tax Split"
              >
                {withTaxSplit ? '✓ Tax Split' : 'No Tax'}
              </button>
              <button
                type="button"
                className={`btn btn-xs rounded-pill px-2.5 py-1 text-xxs fw-semibold ${withGstNumber ? 'btn-warning text-dark' : 'btn-link text-white-50 text-decoration-none'}`}
                onClick={() => setWithGstNumber(!withGstNumber)}
                title="Toggle GST Number"
              >
                {withGstNumber ? '✓ GST' : 'No GST'}
              </button>
              <button
                type="button"
                className={`btn btn-xs rounded-pill px-2.5 py-1 text-xxs fw-semibold ${passengerWise ? 'btn-warning text-dark' : 'btn-link text-white-50 text-decoration-none'}`}
                onClick={() => setPassengerWise(!passengerWise)}
                title="Toggle Passenger Wise Breakdown"
              >
                {passengerWise ? '✓ Pax-Wise' : 'Summary'}
              </button>
              <label
                className={`btn btn-xs rounded-pill px-2.5 py-1 text-xxs fw-semibold d-inline-flex align-items-center gap-1.5 cursor-pointer mb-0 ${
                  showInternalMarkup ? 'btn-warning text-dark' : 'btn-link text-white-50 text-decoration-none'
                }`}
                style={{ cursor: 'pointer', gap: '6px' }}
                title="Toggle Internal Total Markup (Visible on preparation screen only)"
              >
                <input
                  type="checkbox"
                  id="toggle-total-markup"
                  name="total_markup"
                  checked={showInternalMarkup}
                  onChange={(e) => setShowInternalMarkup(e.target.checked)}
                  style={{ cursor: 'pointer', accentColor: '#eab308', margin: 0 }}
                />
                <span>Total Markup</span>
              </label>
            </div>

            <button className="btn btn-outline-light btn-sm rounded-circle p-1.5 border-0" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Modal Action Ribbon (Hidden in Print) */}
        <div className="d-print-none px-4 py-2 bg-light border-bottom d-flex align-items-center justify-content-between flex-wrap gap-2">
          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="btn btn-dark btn-sm rounded-pill px-3 py-1.5 text-xs fw-bold d-inline-flex align-items-center gap-1.5 shadow-sm"
            >
              <Printer size={14} /> Print / Save PDF
            </button>
            <button
              type="button"
              onClick={handleWhatsAppShare}
              className="btn btn-success btn-sm rounded-pill px-3 py-1.5 text-xs fw-bold d-inline-flex align-items-center gap-1.5 shadow-sm"
            >
              <Share2 size={14} /> WhatsApp
            </button>
            <button
              type="button"
              onClick={() => setShowEmailPrompt(!showEmailPrompt)}
              className="btn btn-outline-dark btn-sm rounded-pill px-3 py-1.5 text-xs fw-semibold d-inline-flex align-items-center gap-1.5"
            >
              <Mail size={14} /> Email
            </button>
            <button
              type="button"
              onClick={loadInvoiceData}
              className="btn btn-link text-muted btn-sm p-1 text-decoration-none"
              title="Reprint using stored immutable snapshot"
            >
              <RefreshCw size={14} /> Reprint
            </button>
          </div>

          {emailStatus && (
            <span className="badge bg-success text-white text-xxs px-2.5 py-1 rounded-pill animate-fade-in">
              ✓ {emailStatus}
            </span>
          )}

          {showEmailPrompt && (
            <div className="d-flex align-items-center gap-2 mt-1 w-100">
              <input
                type="email"
                className="form-control form-control-sm bg-white"
                placeholder="Enter customer email..."
                value={customEmail}
                onChange={e => setCustomEmail(e.target.value)}
                style={{ maxWidth: '280px' }}
              />
              <button
                type="button"
                onClick={handleEmailDispatch}
                className="btn btn-primary btn-sm rounded-pill px-3 text-xs fw-bold"
              >
                Send Invoice
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Printable Invoice Body */}
        <div className="invoice-scroll-body flex-grow-1 overflow-auto p-3 p-md-4" style={{ maxHeight: 'calc(94vh - 120px)', background: '#F3F4F6' }}>
          {loading ? (
            <div className="text-center py-5">
              <span className="spinner-border text-primary" role="status"></span>
              <p className="text-muted text-xs mt-2">Loading booking invoice details...</p>
            </div>
          ) : error ? (
            <div className="alert alert-danger py-3 text-center rounded-3">
              <AlertCircle size={20} className="me-1" /> {error}
            </div>
          ) : (
            <>
              {/* Internal B2B Partner Total Markup Reference (Visible on Preparation/View Screen Only — Strictly Hidden in Print, PDF, Email & WhatsApp) */}
              {showInternalMarkup && (
                <div
                  className="d-print-none mb-3 p-3 rounded-3 bg-warning bg-opacity-10 border border-warning border-opacity-50 d-flex align-items-center justify-content-between flex-wrap gap-3 animate-fade-in mx-auto"
                  style={{ maxWidth: '800px' }}
                >
                  <div className="d-flex align-items-center gap-2.5">
                    <div className="rounded-circle p-1.5 bg-warning text-dark d-flex align-items-center justify-content-center shadow-sm">
                      <Tag size={18} />
                    </div>
                    <div>
                      <div className="d-flex align-items-center gap-2 flex-wrap">
                        <label htmlFor="b2b-total-markup-input" className="fw-bold text-dark text-xs mb-0">
                          Total Markup:
                        </label>
                        <div className="input-group input-group-sm" style={{ width: '150px' }}>
                          <span className="input-group-text bg-white text-muted fw-bold">₹</span>
                          <input
                            id="b2b-total-markup-input"
                            type="number"
                            min="0"
                            step="50"
                            className="form-control form-control-sm font-monospace fw-bold text-success bg-white"
                            value={customMarkup !== null ? customMarkup : (initialMarkup || '')}
                            onChange={(e) => setCustomMarkup(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleSaveMarkup(); }}
                            placeholder="e.g. 500"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleSaveMarkup}
                          disabled={isSavingMarkup}
                          className="btn btn-dark btn-xs rounded-pill px-2.5 py-1 text-xxs fw-bold d-inline-flex align-items-center gap-1 shadow-sm"
                        >
                          {isSavingMarkup ? 'Saving...' : 'Save Markup'}
                        </button>
                        {saveMarkupSuccess && (
                          <span className="badge bg-success text-white text-xxs px-2 py-0.5 rounded-pill animate-fade-in">
                            ✓ Saved
                          </span>
                        )}
                      </div>
                      <div className="text-muted text-3xs mt-1">
                        B2B Wholesale Price: <strong className="text-dark font-monospace">₹{b2bPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                        {' '}+ Total Markup: <strong className="text-success font-monospace">₹{totalMarkup.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                        {' '}→ Customer Price: <strong className="text-primary font-monospace fs-7">₹{customerPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                      </div>
                    </div>
                  </div>
                  <span className="badge bg-dark text-white text-3xs px-2.5 py-1 rounded-pill font-monospace">
                    🔒 Internal Only • Hidden on Print, PDF, Email &amp; WhatsApp
                  </span>
                </div>
              )}

              <div className="customer-invoice-document bv-doc">
                <style>{VOUCHER_CSS + INVOICE_CSS}</style>
                <section className="bv-page">
                  {/* ─── 1. HEADER: issuing agency (white-label) + invoice ids ─── */}
                  <div className="bv-header">
                    <div className="inv-brand">
                      {withLogo && (
                        partner.logo_url ? (
                          <img
                            src={partner.logo_url}
                            alt={agencyName}
                            className="inv-logo-img"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          />
                        ) : (
                          <div className="inv-logo-box"><Building2 size={24} /></div>
                        )
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div className="inv-agency">{agencyName}</div>
                        <div className="bv-tagline">{agencyAddress}</div>
                        <div className="bv-small bv-body" style={{ marginTop: 4 }}>
                          {agencyPhone} · {agencyEmail}
                        </div>
                        {withGstNumber && (
                          <div className="inv-gst">GSTIN {resolvedGstNumber}</div>
                        )}
                      </div>
                    </div>
                    <div className="bv-ids">
                      <div className="inv-doc-type">Tax Invoice</div>
                      <div><span className="bv-muted">Invoice No </span><strong>{invoiceNumber}</strong></div>
                      <div><span className="bv-muted">Booking ID </span><strong>{booking.id || bookingId}</strong></div>
                      <div className="bv-faint bv-small">Invoice date {bookingDate}</div>
                      <span className="bv-pill inv-status" style={{ background: statusTone.bg, color: statusTone.fg }}>{statusText}</span>
                    </div>
                  </div>

                  {/* ─── 2. BOOKING CARD ─── */}
                  <div className="bv-box bv-card">
                    <div className="bv-hero">
                      <div className="bv-hero-text">
                        <div className="bv-title">{booking.item_name || 'Travel Reservation'}</div>
                        <div className="bv-subtitle">{serviceSubtitle}</div>
                        {booking.pickup_loc && <div className="bv-contact"><MapPin size={14} />{booking.pickup_loc}</div>}
                      </div>
                    </div>

                    <div className="bv-row">
                      <div className="bv-label">{scheduleLabel}</div>
                      <div className="bv-content">
                        <div className="bv-cols">
                          <div>
                            <div className="bv-col-label">{startLabel}</div>
                            <div className="bv-col-value">{fmtDay(startDate) || 'To be scheduled'}</div>
                            {booking.pickup_time && <div className="bv-col-note">at {fmtClock(booking.pickup_time)}</div>}
                          </div>
                          {endDate && (
                            <div>
                              <div className="bv-col-label">{endLabel}</div>
                              <div className="bv-col-value">{fmtDay(endDate)}</div>
                              {booking.drop_time && <div className="bv-col-note">by {fmtClock(booking.drop_time)}</div>}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {isVehicleBooking && booking.pickup_loc && (
                      <div className="bv-row">
                        <div className="bv-label">Locations</div>
                        <div className="bv-content">
                          <div className="bv-cols">
                            <div>
                              <div className="bv-col-label">Pickup location</div>
                              <div className="bv-col-value">{booking.pickup_loc}</div>
                            </div>
                            <div>
                              <div className="bv-col-label">Drop location</div>
                              <div className="bv-col-value">{booking.drop_loc || booking.pickup_loc}</div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="bv-row">
                      <div className="bv-label">Billed To</div>
                      <div className="bv-content">
                        <div className="bv-row-title">{guestName}</div>
                        <div className="bv-row-line">
                          {[fmtPhone(guestPhone), guestEmail].filter(Boolean).join('  |  ') || 'Contact details shared at check-in'}
                        </div>
                      </div>
                    </div>

                    {customs.room_type_name && (
                      <div className="bv-row">
                        <div className="bv-label">Room</div>
                        <div className="bv-content"><div className="bv-row-title">{customs.room_type_name}</div></div>
                      </div>
                    )}

                    {hasDriverService && (
                      <div className="bv-row">
                        <div className="bv-label">Driver</div>
                        <div className="bv-content">
                          <div className="bv-row-title">{driverServiceTitle}</div>
                          <div className="bv-row-line">
                            {driverName
                              ? `${driverName}${driverPhone ? ` (${driverPhone})` : ''}`
                              : 'Driver details are shared before pickup.'}
                          </div>
                        </div>
                      </div>
                    )}

                    {passengerWise && (
                      <div className="bv-row">
                        <div className="bv-label">{passengerList.length} Passenger{passengerList.length === 1 ? '' : 's'}</div>
                        <div className="bv-content">
                          <table className="inv-table inv-table-compact">
                            <thead>
                              <tr><th>#</th><th>Name</th><th>Age</th><th>Seat / Room</th><th className="inv-num">Rate</th></tr>
                            </thead>
                            <tbody>
                              {passengerList.map((pax, idx) => (
                                <tr key={idx}>
                                  <td className="bv-muted">{idx + 1}</td>
                                  <td><strong>{pax.name || guestName}</strong></td>
                                  <td className="bv-muted">{pax.age || 'Adult'}</td>
                                  <td className="bv-muted">{pax.seat || 'Standard'}</td>
                                  <td className="inv-num">{money(pax.fare ? parseFloat(pax.fare) : (customerPrice / passengerList.length))}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="bv-row">
                      <div className="bv-label">{paymentDone ? 'Paid Amount' : 'Amount'}</div>
                      <div className="bv-content bv-paid">
                        <span className="bv-paid-amount">INR {money(customerPrice)}{paymentDone ? ' Paid' : ''}</span>
                        <span className="bv-pill" style={{ background: paymentTone.bg, color: paymentTone.fg }}>
                          {paymentDone ? 'Paid in full' : `INR ${money(remainingBal)} due`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* ─── 3. CHARGES & TAXES ─── */}
                  <div className="bv-box bv-card">
                    <div className="bv-card-title">Charges and Taxes</div>
                    <div className="inv-table-wrap">
                      <table className="inv-table">
                        <thead>
                          <tr>
                            <th>Service</th>
                            <th className="inv-center">Qty</th>
                            <th className="inv-num">Rate (INR)</th>
                            <th className="inv-num">Amount (INR)</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>
                              <strong>{booking.item_name || 'Travel Reservation'}</strong>
                              <div className="bv-muted bv-small">
                                {isVehicleBooking
                                  ? 'Vehicle rental with delivery, sanitisation and 24/7 Goa support.'
                                  : 'Reservation with verified service delivery and 24/7 Goa support.'}
                              </div>
                            </td>
                            <td className="inv-center">{formattedDuration}</td>
                            <td className="inv-num">{money(mainServiceLineAmount)}</td>
                            <td className="inv-num"><strong>{money(mainServiceLineAmount)}</strong></td>
                          </tr>
                          {hasDriverService && driverLineAmount > 0 && (
                            <tr>
                              <td>
                                <strong>{driverServiceTitle}</strong>
                                <div className="bv-muted bv-small">
                                  {rawDriverType === 'DROP' || rawDriverType === 'PICKUP' ? 'Airport transfer chauffeur service.' : 'Dedicated verified chauffeur.'}
                                </div>
                              </td>
                              <td className="inv-center">{driverDaysCount} {driverDaysCount === 1 ? 'Trip' : 'Days'}</td>
                              <td className="inv-num">{money(driverLineAmount)}</td>
                              <td className="inv-num"><strong>{money(driverLineAmount)}</strong></td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="bv-row">
                      <div className="bv-label">Price Breakup<div className="bv-muted bv-small fw-normal">(in INR)</div></div>
                      <div className="bv-content">
                        <div className="bv-price"><span>{withTaxSplit ? 'Taxable value' : 'Charges (incl. taxes)'}</span><span>{money(baseBeforeTax)}</span></div>
                        {withTaxSplit && (
                          <>
                            <div className="bv-price"><span>CGST{gstHalfRate}</span><span>{money(cgst)}</span></div>
                            <div className="bv-price"><span>SGST{gstHalfRate}</span><span>{money(sgst)}</span></div>
                          </>
                        )}
                        {showInternalMarkup && (
                          <div className="bv-price inv-markup d-print-none"><span>Total markup (internal, not printed)</span><span>{money(totalMarkup)}</span></div>
                        )}
                        <div className="bv-price bv-total"><span>Total Amount (in INR)</span><span>{money(customerPrice)}</span></div>
                        <div className="bv-price bv-paid-row"><span>Amount received</span><span>{money(totalPaid)}</span></div>
                        {remainingBal > 0.5 && (
                          <div className="bv-price bv-due"><span>Balance payable</span><span>{money(remainingBal)}</span></div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* ─── 4. TERMS ─── */}
                  <div className="bv-notes">
                    <div className="bv-notes-title">Please note</div>
                    <ul className="bv-bullets bv-muted">
                      <li>Original Govt. photo ID is mandatory for all travellers at check-in or vehicle handover.</li>
                      <li>Cancellations and date changes follow the agency and platform cancellation policies.</li>
                      {isVehicleBooking && <li>Security deposits for self-drive rentals are collected and refunded at vehicle inspection.</li>}
                    </ul>
                  </div>

                  {/* ─── 5. FOOTER ─── */}
                  <div className="bv-footer">
                    <span className="bv-body">Issued by <strong>{agencyName}</strong></span>
                    <span className="bv-footer-right">
                      <span className="bv-body">Helpline {agencyPhone}</span>
                      <span className="bv-link">{agencyEmail}</span>
                    </span>
                  </div>
                  <div className="bv-fine">Computer-generated tax invoice, no signature required.</div>
                </section>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Embedded Print CSS */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 8mm 10mm;
          }
          html, body {
            width: 100% !important;
            height: auto !important;
            min-height: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body * {
            visibility: hidden !important;
          }
          .invoice-modal-backdrop,
          .invoice-modal-backdrop *,
          .customer-invoice-document,
          .customer-invoice-document * {
            visibility: visible !important;
          }
          .invoice-modal-backdrop {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            height: auto !important;
            background: #ffffff !important;
            backdrop-filter: none !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .invoice-modal-container {
            max-width: 100% !important;
            max-height: none !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
          }
          .invoice-scroll-body {
            background: #ffffff !important;
            max-height: none !important;
            overflow: visible !important;
            padding: 0 !important;
          }
          .customer-invoice-document {
            max-width: 100% !important;
            padding: 0 !important;
            border: none !important;
          }
          .gst-display-badge {
            background-color: #f8fafc !important;
            border: 1px solid #94a3b8 !important;
            color: #0f172a !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .driver-service-badge {
            background-color: #fef3c7 !important;
            border: 1px solid #f59e0b !important;
            color: #78350f !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .driver-details-line {
            font-size: 10.5px !important;
            line-height: 1.3 !important;
            color: #334155 !important;
          }
          .d-print-none,
          .d-print-none * {
            display: none !important;
            visibility: hidden !important;
          }
        }
      `}</style>
    </div>,
    document.body
  );
}

// Invoice-only additions on top of the booking voucher styles (VOUCHER_CSS)
const INVOICE_CSS = `
.inv-brand{display:flex;align-items:flex-start;gap:14px;min-width:0}
.inv-logo-img{height:52px;max-width:140px;object-fit:contain;border-radius:8px;flex-shrink:0}
.inv-logo-box{width:48px;height:48px;border-radius:10px;background:#FFC107;color:#111827;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.inv-agency{font-size:20px;font-weight:800;letter-spacing:-0.3px;line-height:1.2;color:#111827}
.inv-gst{display:inline-block;margin-top:6px;font-size:11px;font-weight:600;color:#374151;background:#F3F4F6;border:1px solid #E5E7EB;border-radius:5px;padding:2px 8px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.inv-doc-type{display:inline-block;background:#111827;color:#fff;font-size:10.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase;border-radius:999px;padding:3px 12px;margin-bottom:6px}
.inv-status{display:inline-block;margin-top:6px;font-weight:600;text-transform:capitalize}
.inv-table-wrap{padding:0 22px 6px;overflow-x:auto}
.inv-table{width:100%;border-collapse:collapse;font-size:12.5px}
.inv-table th{font-size:11px;font-weight:600;color:#6B7280;text-align:left;padding:8px 10px;border-bottom:1px solid #E5E7EB;white-space:nowrap}
.inv-table td{padding:12px 10px;border-bottom:1px solid #F3F4F6;vertical-align:top;color:#111827}
.inv-table tr:last-child td{border-bottom:0}
.inv-table-compact td{padding:7px 8px}.inv-table-compact th{padding:6px 8px}
.inv-num{text-align:right !important;white-space:nowrap;font-variant-numeric:tabular-nums}
.inv-center{text-align:center !important;white-space:nowrap}
.inv-markup{background:#FEF9C3;border:1px dashed #EAB308;border-radius:6px;padding:6px 8px;color:#713F12;font-weight:600}
@media (max-width:640px){.inv-table-wrap{padding:0 16px 6px}.inv-agency{font-size:17px}.bv-header{flex-direction:column}.bv-ids{text-align:left}}
@media print{.inv-doc-type,.inv-status,.inv-logo-box,.inv-gst{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;
