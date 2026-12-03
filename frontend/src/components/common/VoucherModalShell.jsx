import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { FileText, MessageSquare, Printer, ShieldCheck, X } from 'lucide-react';
import { lockScroll, unlockScroll } from '../../utils/scrollLock';

/**
 * Shared full-screen WOW GOA corporate voucher modal chrome (navy header/footer bar,
 * Share on WhatsApp, Download PDF, Print Voucher) wrapped around VoucherDocument.
 */
export default function VoucherModalShell({
  bookingId,
  serviceLabel = 'Travel Reservation',
  createdDate = '',
  statusText = 'PENDING',
  statusTone = 'warning', // 'success' | 'warning' | 'danger'
  pdfBusy = '', // '' | 'download' | 'print'
  disableActions = false,
  ariaLabel,
  testId,
  onShareWhatsApp,
  onDownloadPdf,
  onPrintPdf,
  onClose,
  scrollLockId = 'booking-voucher',
  children,
}) {
  useEffect(() => {
    document.body.classList.add('voucher-modal-active');
    document.body.classList.add('b2b-modal-active');
    const shell = document.querySelector('.b2b-portal-shell');
    if (shell) {
      shell.classList.add('b2b-shell-inert');
      shell.setAttribute('inert', '');
      shell.setAttribute('aria-hidden', 'true');
    }

    const stickyHeaders = document.querySelectorAll('.sticky-top, [class*="sticky"]');
    const originals = [];
    stickyHeaders.forEach((el) => {
      originals.push({ el, zIndex: el.style.zIndex });
      el.style.zIndex = '1';
    });

    lockScroll(scrollLockId);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.classList.remove('voucher-modal-active');
      document.body.classList.remove('b2b-modal-active');
      const shellEl = document.querySelector('.b2b-portal-shell');
      if (shellEl) {
        shellEl.classList.remove('b2b-shell-inert');
        shellEl.removeAttribute('inert');
        shellEl.removeAttribute('aria-hidden');
      }
      originals.forEach(({ el, zIndex }) => {
        el.style.zIndex = zIndex;
      });
      unlockScroll(scrollLockId);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, scrollLockId]);

  const badgeClass =
    statusTone === 'success'
      ? 'bg-success text-white'
      : statusTone === 'danger'
        ? 'bg-danger text-white'
        : 'bg-warning text-dark';

  const subtitleParts = [
    bookingId ? { text: `#${String(bookingId).replace(/^#/, '')}`, mono: true } : null,
    serviceLabel ? { text: serviceLabel } : null,
    createdDate ? { text: createdDate } : null,
  ].filter(Boolean);

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || `Voucher ${bookingId || ''}`}
      data-testid={testId}
      className="modal-backdrop-custom voucher-modal-backdrop overflow-hidden"
      data-scrollable="true"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(11, 25, 44, 0.82)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        zIndex: 99999,
        padding: '16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
      onClick={onClose}
    >
      <div
        className="card border-0 shadow-2xl rounded-4 overflow-hidden animate-fade-in-up"
        style={{
          width: '100%',
          maxWidth: '820px',
          height: '92vh',
          maxHeight: 'calc(100vh - 32px)',
          display: 'flex',
          flexDirection: 'column',
          background: '#ffffff',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.45)',
          margin: '0 auto',
          position: 'relative',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ─── Sticky Modal Header (Screen Only) ─── */}
        <div
          className="no-print d-flex flex-wrap flex-sm-nowrap justify-content-between align-items-center px-3 px-md-4 py-2.5 text-white flex-shrink-0 gap-2"
          style={{ background: '#0B192C', borderBottom: '1px solid rgba(255,255,255,0.1)' }}
        >
          <div className="d-flex align-items-center gap-2.5 flex-grow-1" style={{ minWidth: '210px' }}>
            <div
              className="rounded-3 p-1.5 d-flex align-items-center justify-content-center flex-shrink-0"
              style={{ background: 'rgba(255, 184, 0, 0.18)', color: '#FFB800', width: '34px', height: '34px' }}
            >
              <FileText size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <span className="fw-black text-white text-nowrap" style={{ fontSize: '13.5px', letterSpacing: '-0.2px' }}>
                  Booking Reservation Voucher
                </span>
                <span
                  className={`badge text-uppercase px-2 py-0.5 rounded-pill ${badgeClass}`}
                  style={{ fontSize: '9px', fontWeight: 800 }}
                >
                  {statusText}
                </span>
              </div>
              <div className="d-flex align-items-center gap-2 text-white-50 mt-0.5 flex-wrap" style={{ fontSize: '11px' }}>
                {subtitleParts.map((part, idx) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && <span>•</span>}
                    <span className={`text-nowrap ${part.mono ? 'font-monospace text-warning fw-bold' : ''}`}>{part.text}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>

          <div className="d-flex align-items-center justify-content-end gap-2 flex-shrink-0 ms-auto">
            {onShareWhatsApp && (
              <button
                type="button"
                onClick={onShareWhatsApp}
                disabled={disableActions}
                className="btn btn-success btn-sm rounded-pill px-3 py-1.5 fw-bold d-flex align-items-center gap-1.5 shadow-sm text-white"
                style={{ fontSize: '0.78rem', background: '#25D366', borderColor: '#25D366' }}
                title="Send / Share Voucher on WhatsApp"
              >
                <MessageSquare size={14} />
                <span className="d-none d-sm-inline">Share on WhatsApp</span>
                <span className="d-inline d-sm-none">WhatsApp</span>
              </button>
            )}
            {onDownloadPdf && (
              <button
                type="button"
                onClick={onDownloadPdf}
                disabled={Boolean(pdfBusy) || disableActions}
                className="btn btn-warning btn-sm rounded-pill px-3 py-1.5 fw-bold d-flex align-items-center gap-1.5 shadow-sm"
                style={{ fontSize: '0.78rem', background: '#FFB800', borderColor: '#FFB800', color: '#0B192C' }}
              >
                <Printer size={14} />
                <span className="d-none d-sm-inline">{pdfBusy === 'download' ? 'Preparing PDF…' : 'Download PDF'}</span>
                <span className="d-inline d-sm-none">{pdfBusy === 'download' ? '…' : 'PDF'}</span>
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close voucher"
                className="btn btn-sm rounded-circle d-flex align-items-center justify-content-center text-white border-0"
                style={{ width: '32px', height: '32px', background: 'rgba(255,255,255,0.15)', cursor: 'pointer' }}
                title="Close Voucher"
              >
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        {/* ─── Modal Body containing the A4 Document ─── */}
        <div
          className="modal-voucher-scroll-body custom-voucher-scrollbar overflow-y-auto flex-grow-1 p-2 p-md-3"
          data-scrollable="true"
          style={{
            background: '#f1f5f9',
            minHeight: 0,
            flex: '1 1 auto',
            overflowY: 'auto',
            overflowX: 'hidden',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {children}
        </div>

        {/* ─── Sticky Modal Footer (Screen Only) ─── */}
        <div
          className="no-print d-flex flex-wrap flex-sm-nowrap justify-content-between align-items-center px-3 px-md-4 py-2 bg-white border-top flex-shrink-0 gap-2"
          style={{ borderColor: '#e2e8f0' }}
        >
          <div className="text-muted d-none d-sm-flex align-items-center gap-1.5" style={{ fontSize: '11px' }}>
            <ShieldCheck size={14} className="text-success flex-shrink-0" />
            <span className="d-none d-md-inline">Official Travel &amp; Reservation Confirmation Voucher • Verified Corporate Document</span>
            <span className="d-inline d-md-none">Verified WOW GOA Voucher</span>
          </div>
          <div className="d-flex align-items-center justify-content-end gap-2 flex-shrink-0 ms-auto">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="btn btn-outline-secondary btn-sm rounded-pill px-3 py-1 fw-bold"
                style={{ fontSize: '0.75rem' }}
              >
                Close
              </button>
            )}
            {onShareWhatsApp && (
              <button
                type="button"
                onClick={onShareWhatsApp}
                disabled={disableActions}
                className="btn btn-success btn-sm rounded-pill px-3 py-1 fw-bold d-flex align-items-center gap-1.5 text-white"
                style={{ fontSize: '0.75rem', background: '#25D366', borderColor: '#25D366' }}
              >
                <MessageSquare size={13} />
                <span className="d-none d-sm-inline">Share WhatsApp</span>
                <span className="d-inline d-sm-none">WhatsApp</span>
              </button>
            )}
            {onPrintPdf && (
              <button
                type="button"
                onClick={onPrintPdf}
                disabled={Boolean(pdfBusy) || disableActions}
                className="btn btn-dark btn-sm rounded-pill px-3 py-1 fw-bold d-flex align-items-center gap-1.5"
                style={{ fontSize: '0.75rem', background: '#0B192C', borderColor: '#0B192C' }}
              >
                <Printer size={13} />
                <span className="d-none d-sm-inline">{pdfBusy === 'print' ? 'Preparing…' : 'Print Voucher'}</span>
                <span className="d-inline d-sm-none">{pdfBusy === 'print' ? '…' : 'Print'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
