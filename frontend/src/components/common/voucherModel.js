// Builds what the booking voucher shows (same rules as backend/VoucherData.php, which makes the emailed PDF).

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const str = (v) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim());
const first = (...vals) => vals.map(str).find((v) => v !== '') || '';
const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const pad = (n) => String(n).padStart(2, '0');

export const fmtNum = (v) => num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const inr = (v) => `INR ${fmtNum(v)}`;

/** 2026-04-16 -> Thu, 16 Apr 2026 */
export const fmtDay = (v) => {
  const m = str(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return str(v);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${DAYS[d.getDay()]}, ${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

const fmtDate = (v) => fmtDay(v).replace(/^\w+, /, '');

/** 14:00 / 2:00 PM -> 02:00 PM */
export const fmtClock = (v) => {
  const m = str(v).match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!m) return str(v);
  let h = Number(m[1]);
  const ap = m[3] ? m[3].toUpperCase() : (h >= 12 ? 'PM' : 'AM');
  if (!m[3]) h = h % 12 || 12;
  return `${pad(h)}:${m[2]} ${ap}`;
};

/** 9916933476 / 919916933476 / +91 99169 33476 -> +91 9916933476 */
export const fmtPhone = (v) => {
  const raw = str(v);
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+91 ${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2)}`;
  return raw;
};

/** 2026-12-06T23:59:00+05:30 -> 06 Dec 2026, 11:59 PM (the time as written, i.e. hotel local time) */
const fmtLocalStamp = (v) => {
  const m = str(v).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return '';
  return `${fmtDate(`${m[1]}-${m[2]}-${m[3]}`)}, ${fmtClock(`${m[4]}:${m[5]}`)}`;
};

const parseJson = (v) => {
  if (v && typeof v === 'object') return v;
  try {
    const p = JSON.parse(v || '');
    return p && typeof p === 'object' ? p : {};
  } catch (e) {
    return {};
  }
};

const MEALS = { EP: 'Room Only', CP: 'Breakfast included', MAP: 'Breakfast and one main meal included', AP: 'All meals included' };

/**
 * @param b        booking row
 * @param kind     'hotel' | 'vehicle' | 'other'
 * @param prop     public hotel info from the backend (voucher_property_info), optional
 * @param opts     { helpline, twoWheeler, withDriver, itemName }
 */
export function buildVoucherModel(b, kind, prop = null, opts = {}) {
  const c = parseJson(b.customizations);
  const isHotel = kind === 'hotel';
  const isVehicle = kind === 'vehicle';
  const isHB = str(b.item_id).startsWith('hb-') || c.supplier === 'hotelbeds';
  const helpline = opts.helpline || '+91 9916933476';

  const total = num(b.total_amount || b.total_paid || b.amount);
  const paidAmt = num(b.amount_paid) || num(b.total_paid);
  const due = Math.max(num(b.remaining_due_amount), num(b.remaining_amount));
  const wallet = num(b.wallet_amount_used);
  const method = first(b.payment_method, b.payment_mode, 'Online');
  const name = first(b.name, b.customer_name, b.guest_name, 'Guest');

  const pv = str(b.payment_verification_status).toLowerCase();
  const ps = str(b.payment_status).toLowerCase();
  const bs = str(b.status).toLowerCase();
  const isPaid = ['verified', 'approved'].includes(pv) || ['paid', 'completed', 'success', 'captured'].includes(ps);
  const underVerification = !isPaid && (pv.includes('pending') || ps.includes('verification'));
  const payLater = !isPaid && !underVerification && /hotel|arrival|cash on|at property|pay later|handover/i.test(method);
  const cancelled = bs.includes('cancel');
  const confirmedStates = ['confirmed', 'completed', 'checked in', 'checked out', 'checked_in', 'checked_out', 'active', 'ongoing', 'in progress', 'delivered', 'returned'];
  const status = cancelled
    ? 'cancelled'
    : (confirmedStates.includes(bs) || (isHB && str(c.hb_status).toUpperCase() === 'CONFIRMED') ? 'confirmed' : 'pending');

  const createdTs = Date.parse(str(b.created_at).replace(' ', 'T') + (str(b.created_at).length === 19 ? 'Z' : ''));
  const m = {
    bookingId: first(b.id, b.booking_id),
    bookedOn: Number.isFinite(createdTs) ? fmtDate(new Date(createdTs).toISOString().slice(0, 10)) : '',
    status,
    statusNote: status === 'pending'
      ? (underVerification ? 'Your payment is being verified. You will get an update as soon as it is approved.' : 'We will confirm your booking shortly.')
      : '',
    refLabel: '', refValue: '', infoTitle: '', infoLines: [],
    title: '', stars: 0, subtitle: '', address: '', contactPhone: '', contactEmail: '', image: '',
    rows: [], notes: [], priceRows: [], total, paidRows: [], due: null, cancellation: [], policiesTitle: '', policies: [],
    helpline,
  };

  let guestsN = Number(c.num_guests) || ((Number(c.adults) || 0) + (Number(c.children) || 0));
  const guestRow = (label) => ({
    label,
    title: name + (guestsN > 1 ? ` +${guestsN - 1}` : ''),
    lines: [[fmtPhone(b.phone || b.customer_phone), str(b.email || b.customer_email)].filter(Boolean).join('  |  ')],
  });
  const fraud = ['Beware of fraudsters', [`WOW GOA will never ask for your password, OTP, CVV or card details. Contact us only on the official helpline (${helpline}) or support@wowgoa.in.`]];

  let inTime = '02:00 PM';
  let outTime = '11:00 AM';

  if (isHotel) {
    let hotelName = first(b.hotel_name, c.hotel_name);
    if (!hotelName) hotelName = first(b.item_name, 'Hotel stay').split(/\s+[—-]\s+/)[0].trim();
    const roomName = first(c.room_name, c.room_type_name, c.selected_room_name, b.room_type);
    const checkIn = first(b.check_in_date, c.check_in_date, b.pickup_date);
    const checkOut = first(b.check_out_date, c.check_out_date, b.drop_date);
    let nights = Number(c.nights) || Number(b.booking_days) || 0;
    if (nights < 1 && checkIn && checkOut) nights = Math.max(1, Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86400000));
    const rooms = Number(c.num_rooms || c.rooms) || 1;
    let meal;

    if (isHB) {
      m.address = first(prop?.address, b.pickup_loc);
      m.image = str(prop?.image);
      const sm = str(c.category).match(/(\d)/);
      m.stars = sm ? Number(sm[1]) : 0;
      if (str(c.hb_reference)) { m.refLabel = 'Hotel Confirmation No'; m.refValue = str(c.hb_reference); }
      m.infoTitle = 'SUPPLIER INFORMATION';
      m.infoLines = [
        `Payable through ${first(c.hb_supplier_name, 'Hotelbeds')}, acting as agent for the service operating company, details of which can be provided upon request.`
          + (str(c.hb_supplier_vat) ? ` VAT: ${str(c.hb_supplier_vat)}.` : '')
          + (str(c.hb_reference) ? ` Reference: ${str(c.hb_reference)}.` : ''),
      ];
      if (c.environment === 'test') m.infoLines.push('TEST booking made in the Hotelbeds test environment. No real room is reserved.');
      meal = first(c.board, b.meal_plan);
      guestsN = guestsN || Number(c.adults) || 0;
    } else {
      if (prop) {
        m.address = str(prop.address);
        m.stars = Number(prop.stars) || 0;
        m.contactPhone = str(prop.phone);
        m.contactEmail = str(prop.email);
        m.image = str(prop.image);
        if (str(prop.checkin_time)) inTime = str(prop.checkin_time);
        if (str(prop.checkout_time)) outTime = str(prop.checkout_time);
      }
      if (str(c.check_in_time)) inTime = fmtClock(c.check_in_time);
      if (str(c.check_out_time)) outTime = fmtClock(c.check_out_time);
      if (!m.address) m.address = first(c.hotel_location, b.hotel_location, b.pickup_loc);
      meal = first(c.meal_plan, b.meal_plan);
      if (str(b.assigned_room_no)) { m.refLabel = 'Room No'; m.refValue = str(b.assigned_room_no); }
    }
    if (!m.image) m.image = first(b.image);
    m.title = hotelName;

    const mealText = MEALS[str(meal).toUpperCase()] || meal;
    let roomBullets = [];
    if (Array.isArray(c.selected_rooms)) {
      roomBullets = c.selected_rooms.filter((r) => r && typeof r === 'object').map((r) => {
        const a = Number(r.adults);
        const ch = Number(r.children) || 0;
        return `${Math.max(1, Number(r.quantity) || 1)} x ${first(r.room_type_name, r.rate_plan_name, 'Room')}`
          + (r.adults !== undefined ? ` (${a} adult${a === 1 ? '' : 's'}${ch ? `, ${ch} child${ch === 1 ? '' : 'ren'}` : ''})` : '');
      });
      if (roomBullets.length < 2) roomBullets = [];
    }
    if (/breakfast/i.test(mealText)) roomBullets.push('Breakfast included.');
    guestsN = guestsN || 1;

    m.rows.push({ label: `${nights} Night${nights === 1 ? '' : 's'} Stay`, cols: [
      ['Check-in', fmtDay(checkIn), `after ${inTime}`],
      ['Check-out', fmtDay(checkOut), `before ${outTime}`],
    ] });
    m.rows.push(guestRow(`${guestsN} Guest${guestsN === 1 ? '' : 's'}`));
    m.rows.push({ label: `${rooms} Room${rooms === 1 ? '' : 's'}`, title: roomName || 'Room', lines: [mealText], bullets: roomBullets });

    m.notes = [
      'For early check-in, extra bed or airport pickup, contact the property or our helpline in advance.',
      'Passport, Aadhaar, Driving Licence and Govt. ID are accepted as ID proof. Local IDs are accepted as per property policy.',
      'Show this voucher (printed or on your phone) at the front desk on arrival.',
    ];

    const pb = c.authoritative_price_breakdown && typeof c.authoritative_price_breakdown === 'object' ? c.authoritative_price_breakdown : null;
    if (pb) {
      [
        [`Room charges (${nights} night${nights === 1 ? '' : 's'})`, num(pb.room_total_with_markup) || num(pb.room_nights_subtotal)],
        ['Extra adult charges', num(pb.extra_adult_charge)],
        ['Extra child charges', num(pb.extra_child_charge)],
        ['Taxes (GST)', num(pb.gst)],
        ['Convenience fee', num(pb.platform_fee)],
        ['Driver / transfer charges', num(pb.driver_charge)],
      ].forEach(([l, a]) => { if (a > 0) m.priceRows.push([l, a, 'normal']); });
      const sum = m.priceRows.reduce((s, r) => s + r[1], 0);
      if (sum - total > 0.5) m.priceRows.push(['Discount', sum - total, 'discount']);
    } else {
      m.priceRows.push([`Room charges incl. taxes (${nights} night${nights === 1 ? '' : 's'})`, total, 'normal']);
    }

    if (isHB && Array.isArray(c.cancellation) && c.cancellation.length) {
      const net = num(c.hb_total_net);
      c.cancellation.forEach((p, i) => {
        if (!p || typeof p !== 'object') return;
        const when = fmtLocalStamp(p.from);
        const fee = num(p.amount);
        if (when && i === 0) {
          const fromTs = Date.parse(str(p.from));
          m.cancellation.push(Number.isFinite(fromTs) && Number.isFinite(createdTs) && fromTs <= createdTs
            ? 'Non-refundable: this rate cannot be cancelled free of charge.'
            : `Free cancellation until ${when} (hotel local time).`);
        }
        const feeInr = net > 0 ? Math.round(total * fee / net) : 0;
        const pct = net > 0 ? Math.round(fee / net * 100) : 0;
        m.cancellation.push(`${when ? `From ${when}: ` : ''}cancellation fee ${feeInr > 0 ? inr(feeInr) : `${fee} ${str(c.hb_currency)}`}${pct > 0 ? ` (${pct}% of booking amount)` : ''}.`);
      });
      m.cancellation.push('No-show or early departure: no refund.');
    }
  } else if (isVehicle) {
    const days = Number(b.booking_days) || Math.max(1, Math.round((Date.parse(first(b.drop_date, b.return_date)) - Date.parse(str(b.pickup_date))) / 86400000) || 1);
    m.title = opts.itemName || first(b.vehicle_name, b.assigned_vehicle_model, b.item_name, 'Vehicle rental');
    m.subtitle = opts.withDriver ? 'With driver' : 'Self-drive rental';
    const plate = first(b.assigned_vehicle_plate, b.vehicle_number);
    if (plate) { m.refLabel = 'Vehicle No'; m.refValue = plate; }
    m.image = first(b.vehicle_image, b.image);
    const pick = first(b.pickup_loc, b.pickup_location, 'Goa');
    const drop = first(b.drop_loc, b.drop_location, pick);
    m.rows.push({ label: `${days} Day${days === 1 ? '' : 's'} Rental`, cols: [
      ['Pickup', fmtDay(b.pickup_date), `at ${fmtClock(first(b.pickup_time, '10:00 AM'))}`],
      ['Drop', fmtDay(first(b.drop_date, b.return_date)), `by ${fmtClock(first(b.drop_time, '10:00 AM'))}`],
    ] });
    m.rows.push({ label: 'Locations', cols: [['Pickup location', pick, ''], ['Drop location', drop, '']] });
    m.rows.push(guestRow('Customer'));
    const vehLines = [plate ? `Registration: ${plate}` : 'Registration number is shared at handover.'];
    if (opts.withDriver) {
      const drv = str(b.assigned_driver_name);
      vehLines.push(drv ? `Driver: ${drv}${str(b.assigned_driver_phone) ? ` (${str(b.assigned_driver_phone)})` : ''}` : 'Driver details are shared before pickup.');
    }
    m.rows.push({ label: '1 Vehicle', title: m.title, lines: vehLines });
    m.notes = [
      'Carry your original physical Driving Licence and a Govt. photo ID for handover.',
      opts.twoWheeler ? 'Helmets are mandatory for rider and pillion on all two-wheelers in Goa.' : '',
      'Return the vehicle with the same fuel level as at handover.',
      'For airport delivery, our executive meets you outside arrivals.',
    ].filter(Boolean);
    const driverCharge = opts.withDriver ? num(b.driver_charge) : 0;
    const disc = num(b.tier_discount_applied);
    m.priceRows.push([`Rental charges (${days} day${days === 1 ? '' : 's'})`, total - driverCharge + disc, 'normal']);
    if (driverCharge > 0) m.priceRows.push(['Driver charges', driverCharge, 'normal']);
    if (disc > 0) m.priceRows.push(['Member discount', disc, 'discount']);
    const dep = num(b.deposit_amount);
    m.policiesTitle = 'Rental Terms';
    m.policies = [
      ['Documents', ['Original Driving Licence valid for the vehicle class, plus a Govt. photo ID (Aadhaar / Passport / Voter ID).', 'The person who booked must be present at handover.']],
      ['Safety', [opts.twoWheeler ? 'Helmets for rider and pillion at all times.' : 'Seat belts for all passengers at all times.', 'No driving under the influence of alcohol.']],
      ['Fuel, damage and deposit', ['Return with the same fuel level as at handover. Fuel used is chargeable.', `${dep > 0 ? `Refundable security deposit of ${inr(dep)} is collected at handover. ` : ''}Damage, fines and challans during the rental are the renter's responsibility.`]],
      fraud,
    ];
  } else {
    m.title = opts.itemName || first(b.package_name, b.item_name, 'Your booking');
    m.image = first(b.image);
    const start = first(b.departure_date, b.pickup_date, b.check_in_date, b.travel_date);
    const end = first(b.return_date, b.drop_date, b.check_out_date);
    m.address = first(b.pickup_loc);
    const cols = [['Starts', fmtDay(start), str(b.pickup_time) ? `at ${fmtClock(b.pickup_time)}` : '']];
    if (end && end !== start) cols.push(['Ends', fmtDay(end), '']);
    m.rows.push({ label: first(b.duration, 'Schedule'), cols });
    const g = guestsN || 1;
    m.rows.push(guestRow(`${g} Guest${g === 1 ? '' : 's'}`));
    m.notes = [
      'Carry a Govt. photo ID and show this voucher (printed or on your phone).',
      'Please reach the meeting point 15 minutes before the start time.',
    ];
    m.priceRows.push(['Booking charges (incl. taxes)', total, 'normal']);
  }

  // Amount row (page 1)
  const where = isHotel ? 'hotel' : 'handover';
  if (cancelled) m.paid = { label: 'Booking Amount', text: inr(total), pill: 'Cancelled', tone: 'red' };
  else if (isPaid && due > 0.5) m.paid = { label: 'Paid Amount', text: `${inr(paidAmt || total - due)} Paid`, pill: `${inr(due)} due`, tone: 'amber' };
  else if (isPaid) m.paid = { label: 'Paid Amount', text: `${inr(total)} Paid`, pill: 'Payment received', tone: 'green' };
  else if (underVerification) m.paid = { label: 'Amount', text: inr(total), pill: 'Payment under verification', tone: 'amber' };
  else if (payLater) m.paid = { label: 'Amount', text: inr(total), pill: `Pay at ${where}`, tone: 'amber' };
  else m.paid = { label: 'Amount', text: inr(total), pill: 'Payment pending', tone: 'amber' };

  // Paid / due lines under the total (page 2)
  if (wallet > 0) m.paidRows.push(['Paid from WOW GOA wallet', wallet]);
  if (isPaid) {
    const via = (paidAmt > 0 ? paidAmt : total - due) - wallet;
    if (via > 0.5) m.paidRows.push([`Paid via ${method}`, via]);
  } else if (underVerification) {
    m.paidRows.push([`Paid via ${method} (under verification)`, Math.max(0, total - wallet)]);
  }
  if (isPaid && due > 0.5) m.due = [`Balance due ${isHotel ? 'at check-in' : 'at handover'}`, due];
  else if (!isPaid && !underVerification && !cancelled) m.due = [payLater ? `Payable ${isHotel ? 'at check-in' : 'at handover'}` : 'Amount payable', Math.max(0, total - wallet)];

  // Cancellation: the vendor's policy saved on the booking; older bookings use the hotel vendor's current policy
  if (!m.cancellation.length) {
    let snap = parseJson(b.cancellation_policy_snapshot);
    if (!(Array.isArray(snap.rules) && snap.rules.length) && isHotel && !isHB && prop && prop.cancellation_policy) snap = prop.cancellation_policy;
    if (Array.isArray(snap.rules) && snap.rules.length) {
      const word = isHotel ? 'check-in' : (isVehicle ? 'pickup' : 'the start');
      snap.rules.forEach((r) => {
        const t = str(r && r.rule_description);
        if (!t) return;
        const txt = t.replace(/before service/ig, `before ${word}`).replace(/after service starts/ig, `after ${word}`);
        m.cancellation.push(`${txt.charAt(0).toUpperCase()}${txt.slice(1)}.`);
      });
      const hasAfter = m.cancellation.some((t) => /\bafter\b/i.test(t));
      if (!hasAfter && snap.allow_after_service_starts !== undefined && !Number(snap.allow_after_service_starts)) {
        m.cancellation.push(`Cancellations are not allowed after ${isHotel ? 'check-in' : 'the service starts'}.`);
      }
    }
  }
  if (!m.cancellation.length && str(c.cancellation_policy)) m.cancellation.push(str(c.cancellation_policy));
  // The hotel's own cancellation note from their portal (Add / Edit Hotel -> Policies)
  const hotelCancelNote = isHotel && prop ? str(prop.cancel_note) : '';
  if (hotelCancelNote && !m.cancellation.includes(hotelCancelNote)) {
    m.cancellation.push(m.cancellation.length ? `Hotel note: ${hotelCancelNote}` : hotelCancelNote);
  }
  if (!m.cancellation.length) m.cancellation.push(`As per the ${isHotel ? 'property' : 'provider'} cancellation policy. Contact our helpline for help with changes or cancellation.`);
  m.cancellation = m.cancellation.map((t) => t.replace(/\.\.$/, '.'));

  if (isHotel) {
    m.policiesTitle = 'Hotel Policies';
    // Standard sections + what the hotel vendor set in their portal (Add / Edit Hotel -> Policies step)
    const vendorSections = prop && Array.isArray(prop.policies) ? prop.policies : [];
    m.policies = [
      ['Guest profile and ID proof', ['Primary guest should be at least 18 years of age.', 'Every adult guest needs a valid photo ID: Passport, Aadhaar, Driving Licence or Govt. ID. Local IDs as per property policy.']],
      ['Check-in and check-out', [`Check-in after ${inTime}, check-out before ${outTime}.`, 'Early check-in and late check-out depend on availability and may be chargeable.']],
      ...vendorSections,
      ['At the property', ['Extra beds, food and other services not in this booking are paid directly at the property.', 'The property may refuse entry without valid ID or if house rules are not followed.']],
      fraud,
    ];
  } else if (!isVehicle) {
    m.policiesTitle = 'Terms';
    m.policies = [
      ['ID proof', ['Carry a valid Govt. photo ID for every guest.']],
      ['Timings', ['Late arrival may shorten the experience. No-shows are not refunded.']],
      fraud,
    ];
  }
  return m;
}
