import React from 'react';
import { Mail, MapPin, Phone, Star } from 'lucide-react';
import { fmtNum } from './voucherModel';

// On-screen / printable booking voucher. Same layout as the emailed PDF (backend/VoucherPdf.php).

const TONES = {
  green: { bg: '#DCFCE7', fg: '#15803D' },
  amber: { bg: '#FEF3C7', fg: '#B45309' },
  red: { bg: '#FEE2E2', fg: '#B91C1C' },
};
const BANNERS = {
  confirmed: { bg: '#ECFDF3', edge: '#16A34A', fg: '#166534', l1: 'Thank you for booking with us!', l2: 'Your booking is confirmed' },
  pending: { bg: '#FFFBEB', edge: '#D97706', fg: '#92400E', l1: 'Thank you for booking with us!', l2: 'Your booking request is received' },
  cancelled: { bg: '#FEF2F2', edge: '#DC2626', fg: '#991B1B', l1: 'Booking update', l2: 'This booking has been cancelled' },
};

function Logo({ size = 30 }) {
  return (
    <span style={{ fontSize: size, fontWeight: 800, letterSpacing: '-0.5px', lineHeight: 1 }}>
      <span style={{ color: '#F26B21' }}>wow</span><span style={{ color: '#1E3A8A' }}>goa</span>
    </span>
  );
}

function Header({ m }) {
  return (
    <div className="bv-header">
      <div>
        <Logo />
        <div className="bv-tagline">Rentals · Stays · Experiences</div>
      </div>
      <div className="bv-ids">
        <div><span className="bv-muted">Booking ID </span><strong>{m.bookingId}</strong></div>
        {m.refValue && <div><span className="bv-muted">{m.refLabel} : </span><strong>{m.refValue}</strong></div>}
        {m.bookedOn && <div className="bv-faint bv-small">Booked on {m.bookedOn}</div>}
      </div>
    </div>
  );
}

function Bullets({ items, className = '' }) {
  const list = (items || []).filter((t) => String(t || '').trim());
  if (!list.length) return null;
  return (
    <ul className={`bv-bullets ${className}`}>
      {list.map((t, i) => <li key={i}>{t}</li>)}
    </ul>
  );
}

export default function VoucherDocument({ model: m, portalUrl, children }) {
  const tone = TONES[m.paid?.tone] || TONES.green;
  const banner = BANNERS[m.status] || BANNERS.confirmed;
  const Footer = () => (
    <div className="bv-footer">
      {portalUrl ? <span className="bv-link">Manage your booking: {portalUrl}</span> : <span />}
      <span className="bv-footer-right">
        <span className="bv-body">Helpline {m.helpline}</span>
        <Logo size={17} />
      </span>
    </div>
  );

  return (
    <div className="booking-voucher-document bv-doc">
      <style>{VOUCHER_CSS}</style>

      {/* ───── Page 1: the booking ───── */}
      <section className="bv-page">
        <Header m={m} />

        {m.infoLines.length > 0 && (
          <div className="bv-box bv-info">
            <div className="bv-info-title">{m.infoTitle}</div>
            {m.infoLines.map((t, i) => <div key={i} className="bv-info-line">{i + 1}) {t}</div>)}
          </div>
        )}

        <div className="bv-box bv-card">
          <div className="bv-hero">
            <div className="bv-hero-text">
              <div className="bv-title">{m.title}</div>
              {m.stars > 0 && (
                <div className="bv-stars">
                  {Array.from({ length: Math.min(5, m.stars) }).map((_, i) => <Star key={i} size={15} fill="#F5B301" color="#F5B301" />)}
                </div>
              )}
              {m.subtitle && <div className="bv-subtitle">{m.subtitle}</div>}
              {m.address && <div className="bv-contact"><MapPin size={14} />{m.address}</div>}
              {m.contactPhone && <div className="bv-contact"><Phone size={14} />{m.contactPhone}</div>}
              {m.contactEmail && <div className="bv-contact bv-link"><Mail size={14} />{m.contactEmail}</div>}
            </div>
            {m.image && (
              <img className="bv-photo" src={m.image} alt={m.title} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            )}
          </div>

          {m.rows.map((row, i) => (
            <div className="bv-row" key={i}>
              <div className="bv-label">{row.label}</div>
              <div className="bv-content">
                {row.cols && (
                  <div className="bv-cols">
                    {row.cols.map((col, j) => (
                      <div key={j}>
                        {col[0] && <div className="bv-col-label">{col[0]}</div>}
                        {col[1] && <div className="bv-col-value">{col[1]}</div>}
                        {col[2] && <div className="bv-col-note">{col[2]}</div>}
                      </div>
                    ))}
                  </div>
                )}
                {row.title && <div className="bv-row-title">{row.title}</div>}
                {(row.lines || []).filter(Boolean).map((t, j) => <div key={j} className="bv-row-line">{t}</div>)}
                <Bullets items={row.bullets} />
              </div>
            </div>
          ))}

          {m.paid && (
            <div className="bv-row">
              <div className="bv-label">{m.paid.label}</div>
              <div className="bv-content bv-paid">
                <span className="bv-paid-amount">{m.paid.text}</span>
                {m.paid.pill && <span className="bv-pill" style={{ background: tone.bg, color: tone.fg }}>{m.paid.pill}</span>}
              </div>
            </div>
          )}
        </div>

        {children}

        {m.notes.length > 0 && (
          <div className="bv-notes">
            <div className="bv-notes-title">Please note</div>
            <Bullets items={m.notes} className="bv-muted" />
          </div>
        )}
        <Footer />
      </section>

      {/* ───── Page 2: payment, cancellation, policies ───── */}
      <section className="bv-page bv-page2">
        <div className="bv-print-only"><Header m={m} /></div>
        <div className="bv-banner" style={{ background: banner.bg, borderColor: banner.edge, color: banner.fg }}>
          <span className="bv-banner-edge" style={{ background: banner.edge }} />
          <div className="bv-banner-l1">{banner.l1}</div>
          <div className="bv-banner-l2">{banner.l2}</div>
          {m.statusNote && <div className="bv-banner-note">{m.statusNote}</div>}
        </div>

        <div className="bv-box bv-card">
          <div className="bv-card-title">Payment and Cancellation</div>
          <div className="bv-row bv-row-first">
            <div className="bv-label">Price Breakup<div className="bv-muted bv-small fw-normal">(in INR)</div></div>
            <div className="bv-content">
              {m.priceRows.map(([label, amount, kind], i) => (
                <div key={i} className={`bv-price ${kind === 'discount' ? 'bv-discount' : ''}`}>
                  <span>{label}</span><span>{kind === 'discount' ? '- ' : ''}{fmtNum(amount)}</span>
                </div>
              ))}
              <div className="bv-price bv-total"><span>Total Price (in INR)</span><span>{fmtNum(m.total)}</span></div>
              {m.paidRows.map(([label, amount], i) => (
                <div key={i} className="bv-price bv-paid-row"><span>{label}</span><span>{fmtNum(amount)}</span></div>
              ))}
              {m.due && <div className="bv-price bv-due"><span>{m.due[0]}</span><span>{fmtNum(m.due[1])}</span></div>}
            </div>
          </div>
          <div className="bv-row">
            <div className="bv-label">Cancellation Policy</div>
            <div className="bv-content"><Bullets items={m.cancellation} /></div>
          </div>
        </div>

        {m.policies.length > 0 && (
          <div className="bv-box bv-card bv-policies">
            <div className="bv-card-title">{m.policiesTitle}</div>
            {m.policies.map(([heading, items], i) => (
              <div key={i} className="bv-policy">
                <div className="bv-policy-title">{i + 1}) {heading}</div>
                <Bullets items={items} className="bv-muted" />
              </div>
            ))}
          </div>
        )}
        <Footer />
        <div className="bv-fine">Computer-generated voucher, no signature required.</div>
      </section>
    </div>
  );
}

export const VOUCHER_CSS = `
.bv-doc{max-width:760px;margin:0 auto;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;font-size:13px;line-height:1.4;background:transparent}
.bv-page{background:#fff;border-radius:12px;padding:28px 32px 20px;box-shadow:0 4px 16px rgba(0,0,0,.06);margin-bottom:16px}
.bv-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:20px}
.bv-tagline{font-size:10px;color:#9CA3AF;margin-top:4px}
.bv-ids{text-align:right;font-size:12.5px;line-height:1.6}
.bv-muted{color:#6B7280}.bv-faint{color:#9CA3AF}.bv-small{font-size:11px}.bv-body{color:#4B5563}
.bv-box{border:1px solid #E5E7EB;border-radius:12px;margin-bottom:14px}
.bv-info{padding:14px 18px}
.bv-info-title{font-weight:700;font-size:13.5px;margin-bottom:6px}
.bv-info-line{font-size:11.5px;color:#4B5563;margin-bottom:3px}
.bv-hero{display:flex;justify-content:space-between;gap:18px;padding:20px 22px}
.bv-hero-text{min-width:0;flex:1}
.bv-title{font-size:22px;font-weight:700;color:#1D4ED8;line-height:1.25}
.bv-stars{display:flex;gap:2px;margin-top:6px}
.bv-subtitle{font-size:12.5px;font-weight:600;color:#6B7280;margin-top:4px}
.bv-contact{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;color:#4B5563;margin-top:8px}
.bv-contact svg{flex-shrink:0;color:#9CA3AF;margin-top:2px}
.bv-link{color:#1D4ED8}
.bv-photo{width:180px;height:130px;object-fit:cover;border-radius:8px;flex-shrink:0}
.bv-row{display:grid;grid-template-columns:200px 1fr;gap:12px;border-top:1px solid #E5E7EB;padding:18px 22px}
.bv-row-first{border-top:0;padding-top:4px}
.bv-label{font-weight:700;font-size:13.5px}
.bv-cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.bv-col-label{font-size:11px;color:#6B7280;margin-bottom:2px}
.bv-col-value{font-size:16px}
.bv-col-note{font-size:11.5px;color:#4B5563;margin-top:2px}
.bv-row-title{font-size:15px}
.bv-row-line{font-size:12.5px;color:#4B5563;margin-top:2px}
.bv-bullets{margin:4px 0 0;padding-left:18px;font-size:12.5px;color:#4B5563}
.bv-bullets li{margin-bottom:3px}
.bv-bullets.bv-muted{color:#6B7280;font-size:12px}
.bv-paid{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
.bv-paid-amount{font-size:17.5px;font-weight:700}
.bv-pill{font-size:12px;padding:3px 10px;border-radius:5px}
.bv-notes{margin:18px 0 8px}
.bv-notes-title{font-weight:700;font-size:13.5px;margin-bottom:4px}
.bv-footer{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#EEF2FF;border-radius:10px;padding:10px 16px;margin-top:18px;font-size:11.5px}
.bv-footer-right{display:flex;align-items:center;gap:16px}
.bv-fine{text-align:center;font-size:10px;color:#9CA3AF;margin-top:8px}
.bv-print-only{display:none}
.bv-banner{position:relative;border:1px solid;border-radius:12px;padding:18px 28px;margin-bottom:14px}.bv-banner-edge{position:absolute;left:10px;top:14px;bottom:14px;width:4px;border-radius:2px}
.bv-banner-l1{font-size:13px;color:#4B5563}
.bv-banner-l2{font-size:24px;font-weight:700;line-height:1.25}
.bv-banner-note{font-size:12px;margin-top:4px;color:#4B5563}
.bv-card-title{font-size:18px;font-weight:700;padding:18px 22px 10px}
.bv-price{display:flex;justify-content:space-between;gap:12px;font-size:12.5px;color:#4B5563;margin-bottom:9px}
.bv-discount{color:#15803D}
.bv-total{border-top:1px solid #CBD5E1;padding-top:12px;margin-top:4px;font-size:15px;font-weight:700;color:#111827}
.bv-paid-row{font-size:11.5px;font-weight:700;color:#6B7280;margin-bottom:5px}
.bv-due{font-weight:700;color:#B91C1C}
.bv-policies{padding-bottom:10px}
.bv-policy{padding:0 22px 8px}
.bv-policy-title{font-weight:700;font-size:12.5px}
@media (max-width:640px){
  .bv-page{padding:18px 14px}
  .bv-hero{flex-direction:column-reverse;padding:16px}
  .bv-photo{width:100%;height:170px}
  .bv-row{grid-template-columns:1fr;gap:6px;padding:14px 16px}
  .bv-card-title{padding:14px 16px 8px}.bv-policy{padding:0 16px 8px}
}
@media print{
  .booking-voucher-document.bv-doc{border:0 !important;padding:0 !important;max-width:none !important;font-size:12px !important;break-inside:auto !important;page-break-inside:auto !important}
  .bv-page{box-shadow:none;border-radius:0;padding:0;margin:0}
  .bv-page2{break-before:page;page-break-before:always}
  .bv-print-only{display:block}
  .bv-row,.bv-policy,.bv-banner,.bv-hero{break-inside:avoid;page-break-inside:avoid}
  .bv-banner,.bv-footer,.bv-pill{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
`;
