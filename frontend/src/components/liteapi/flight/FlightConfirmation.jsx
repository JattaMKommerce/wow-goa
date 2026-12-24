import React, { useEffect, useState } from 'react';
import { ArrowLeft, Mail } from 'lucide-react';
import FlightBookingDetail, { statusInfo } from './FlightBookingDetail';
import GoaHotelBox from './GoaHotelBox';
import './flight.css';

/** Shown after booking: animated tick, booking summary, itinerary PDF, status check and cancel. */
export default function FlightConfirmation({ result, query = null, onNewSearch }) {
  const [booking, setBooking] = useState(result.booking);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'smooth' }); }, []);
  const st = statusInfo(booking);
  const waiting = st.cls !== 'wg-chip-ok' && !String(booking.status).toLowerCase().includes('cancel');

  return (
    <div className="wfx wfx-page">
      <div className="container-xl" style={{ maxWidth: 980 }}>
        <div className="wfx-card wfx-success">
          <svg className="ring" viewBox="0 0 52 52" aria-hidden="true">
            <circle cx="26" cy="26" r="24" fill={waiting ? '#FBF5E6' : '#E8F5EF'} stroke={waiting ? '#C9A24B' : '#0F7B54'} strokeWidth="2" />
            <path d="M15 27 l7 7 l15 -16" fill="none" stroke={waiting ? '#94701F' : '#0F7B54'} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h1 style={{ fontSize: 30, fontWeight: 800, margin: '10px 0 4px' }}>{waiting ? 'Payment received — booking in progress' : 'Your flight is booked!'}</h1>
          <div className="text-muted">
            {waiting
              ? 'The airline is confirming your seats. This usually takes a few minutes. Use “Check status” below, or see it later in My Bookings.'
              : 'Have a wonderful trip. Keep your Booking ID and airline PNR handy at the airport.'}
          </div>
          <div className="small text-muted mt-2"><Mail size={14} /> Booking details were sent to {booking.contact?.email}</div>
        </div>
        <GoaHotelBox q={query} />
        <div className="wfx-card">
          <FlightBookingDetail booking={booking} manageToken={result.manage_token || ''} onUpdate={setBooking} />
        </div>
        <div className="d-flex justify-content-between flex-wrap gap-2">
          <button type="button" className="wg-link" onClick={onNewSearch}><ArrowLeft size={15} /> Search more flights</button>
          <a className="wg-link" href="/customer">Go to My Bookings</a>
        </div>
      </div>
    </div>
  );
}
