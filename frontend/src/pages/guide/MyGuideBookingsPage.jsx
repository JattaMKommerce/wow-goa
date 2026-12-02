import React from 'react';
import { ArrowLeft } from 'lucide-react';
import CustomerGuideBookings from '../../components/guides/CustomerGuideBookings';

/** /my-guide-bookings - the customer's tour guide bookings (sign-in with an e-mailed code). */
export default function MyGuideBookingsPage({ onNavigateHome }) {
  return (
    <div style={{ minHeight: '100vh', background: '#F4F6FA' }}>
      <div style={{ background: 'linear-gradient(160deg,#0D1B2E 0%,#13304F 70%)' }}>
        <div className="container py-3 d-flex justify-content-between align-items-center" style={{ maxWidth: 900 }}>
          <button type="button" className="btn btn-link text-white text-decoration-none p-0 d-flex align-items-center gap-2" onClick={onNavigateHome}><ArrowLeft size={16} /><span className="fw-bold">WOW GOA</span></button>
          <a className="btn btn-sm btn-outline-light rounded-pill px-3" href="/hire-guide">Hire a guide</a>
        </div>
        <div className="container pb-4" style={{ maxWidth: 900 }}><h1 className="fw-bold fs-3 mb-0" style={{ color: '#fff' }}>My Guide Bookings</h1></div>
      </div>
      <div className="container py-4" style={{ maxWidth: 900 }}><CustomerGuideBookings compact /></div>
    </div>
  );
}
