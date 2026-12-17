import React from 'react';
import { AlertTriangle, FlaskConical } from 'lucide-react';

/**
 * Shown only to logged-in admins when Nuitee booking is in a staff test mode.
 * mode 'dummy': the final booking step is simulated (nothing sent to Nuitee, no money taken).
 * mode 'staff': bookings are REAL and charged to WOW GOA's Nuitee account.
 */
export default function StaffBookingNotice({ mode = 'staff' }) {
  if (mode === 'demo') {
    return (
      <div className="alert alert-warning d-flex gap-2 align-items-start small mb-3">
        <FlaskConical size={18} className="flex-shrink-0 mt-1" />
        <div>
          <strong>DEMO MODE: try our booking flow.</strong> Bookings made here are <strong>tests only</strong>:
          nothing is booked with the hotel or airline and <strong>no payment is taken</strong>, so please do not pay anything.
          You will get a demo voucher by email, marked &ldquo;not valid for travel&rdquo;.
        </div>
      </div>
    );
  }
  if (mode === 'dummy') {
    return (
      <div className="alert alert-info d-flex gap-2 align-items-start small mb-3">
        <FlaskConical size={18} className="flex-shrink-0 mt-1" />
        <div>
          <strong>Dummy test booking is ON (only admins can see this).</strong> You can book and cancel to test the whole flow.
          Bookings are <strong>not sent to Nuitee</strong>: no room or ticket is booked and no money is taken.
          They are saved with a reference starting with <strong>DUMMY-</strong>. Any UTR works (6–22 letters / numbers, new one each time).
          Customers still see &ldquo;coming soon&rdquo;.
        </div>
      </div>
    );
  }
  return (
    <div className="alert alert-warning d-flex gap-2 align-items-start small mb-3">
      <AlertTriangle size={18} className="flex-shrink-0 mt-1" />
      <div>
        <strong>Staff test booking is ON (only you can see this).</strong> Bookings made here are <strong>real</strong>:
        the hotel room or flight ticket is really booked and paid from WOW GOA&apos;s Nuitee account at once.
        Choose refundable options and cancel test bookings from the booking screen. Customers still see &ldquo;coming soon&rdquo;.
      </div>
    </div>
  );
}
