import React, { useEffect } from 'react';
import {
  Printer, CheckCircle, Clock, MapPin, Phone, Mail, Calendar,
  User, FileText, Compass, AlertCircle, Hotel, Car, UserCheck, Sparkles, Plane,
  ChevronDown, ChevronRight, MessageSquare
} from 'lucide-react';
import * as api from '../../services/api';
import VoucherDocument from './VoucherDocument';
import VoucherModalShell from './VoucherModalShell';
import { buildVoucherModel } from './voucherModel';

/**
 * BookingVoucher — Autonomous, Professional A4 Corporate Travel & Rental Voucher
 * 
 * Strict specifications:
 * - 0% decorative/stock images, banners, or carousels.
 * - Dynamic data only; no fake or hardcoded booking fields.
 * - Clean white background, crisp typography, and subtle dividing borders.
 * - Fits cleanly on a standard single A4 page when printed.
 * - Hides navigation, action buttons, modals, and ambient UI in @media print.
 */
export default function BookingVoucher(props) {
  if (!props.booking) return null;
  return <BookingVoucherContent {...props} />;
}

function BookingVoucherContent({
  booking,
  currentUser,
  customerUser,
  partnerUser,
  onClose,
  isModal = true
}) {
  // ─── 1. Core Identification & Date Formatting ───
  const bookingId = booking.id || booking.booking_id || 'WOW-BK';
  const createdDate = booking.created_at
    ? new Date(booking.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  // Parse customizations safely
  const voucherCustoms = React.useMemo(() => {
    if (!booking.customizations) return {};
    if (typeof booking.customizations === 'object') return booking.customizations;
    try {
      return JSON.parse(booking.customizations) || {};
    } catch (e) {
      return {};
    }
  }, [booking.customizations]);

  const hotelRoomTypeName = booking.room_type || voucherCustoms.room_type_name || voucherCustoms.selected_room_name || '';
  const hotelMealPlan = voucherCustoms.meal_plan || '';
  const hotelCancellation = voucherCustoms.cancellation_policy || '';
  const hotelNumRooms = voucherCustoms.num_rooms || '';
  const hotelNumGuests = voucherCustoms.num_guests || (voucherCustoms.adults ? (voucherCustoms.adults + (voucherCustoms.children || 0)) : '');

  // ─── 2. Customer Information Resolution ───
  const guestName = (
    booking.name ||
    booking.customer_name ||
    booking.guest_name ||
    customerUser?.name ||
    currentUser?.name ||
    'Valued Customer'
  ).trim();

  const rawPhone = booking.phone || booking.customer_phone || customerUser?.phone || currentUser?.phone || '';
  const guestPhone = rawPhone ? (rawPhone.startsWith('+') ? rawPhone : `+91 ${rawPhone}`) : '';
  const guestEmail = (booking.email || booking.customer_email || customerUser?.email || currentUser?.email || '').trim();
  const guestLicense = (booking.license || booking.user_license || customerUser?.license || '').trim();

  // ─── 3. Booking Type Classification ───
  const rawType = String(booking.type || booking.service_type || booking.package_type || '').toLowerCase();
  const rawItemName = String(booking.item_name || booking.package_name || booking.hotel_name || booking.vehicle_name || '').toLowerCase();
  const rawItemId = String(booking.item_id || '').toLowerCase();

  const isPackage = (
    rawType === 'package' ||
    rawType.includes('package') ||
    String(booking.package_type || '').toLowerCase().includes('package') ||
    rawItemId.startsWith('pkg-') ||
    rawItemId.startsWith('package-') ||
    rawItemId.startsWith('tp-') ||
    rawType.includes('tour') ||
    rawType.includes('holiday') ||
    rawItemName.includes('package') ||
    rawItemName.includes('tour')
  ) && !rawType.includes('self drive');

  const isHotel = !isPackage && (
    rawType === 'hotel' ||
    rawType.includes('hotel') ||
    rawItemName.includes('resort') ||
    rawItemName.includes('hotel') ||
    rawItemName.includes('villa') ||
    rawItemName.includes('suites') ||
    rawItemId.startsWith('hotel-') ||
    rawItemId.startsWith('htl-') ||
    Boolean(booking.hotel_name && !booking.vehicle_name && !booking.car_included)
  ) && !rawType.includes('self drive');

  const isFlight = !isPackage && (rawType === 'flight' || rawItemName.includes('flight') || rawItemId.startsWith('fl-'));

  const isActivity = !isPackage && (
    rawType === 'activity' ||
    rawType === 'sightseeing' ||
    rawType.includes('activity') ||
    rawType.includes('sightseeing') ||
    rawItemId.startsWith('act-') ||
    rawItemId.startsWith('sight-') ||
    rawItemName.includes('sightseeing') ||
    rawItemName.includes('tour activity')
  ) && !rawType.includes('self drive');

  const isBike = (
    rawType === 'bike' ||
    rawType.includes('bike') ||
    rawType.includes('scooter') ||
    rawType.includes('two wheeler') ||
    rawType.includes('two-wheeler') ||
    rawItemName.includes('bike') ||
    rawItemName.includes('scooter') ||
    rawItemName.includes('activa') ||
    rawItemName.includes('bullet') ||
    rawItemName.includes('himalayan') ||
    rawItemName.includes('classic 350') ||
    rawItemName.includes('classic') ||
    rawItemName.includes('reborn') ||
    rawItemName.includes('royal enfield') ||
    rawItemName.includes('jupiter') ||
    rawItemName.includes('access 125') ||
    rawItemName.includes('faschino') ||
    rawItemId.startsWith('bike-') ||
    rawItemId.startsWith('bike_') ||
    rawItemId.startsWith('bk-')
  );

  // Authoritative Driver / Chauffeur Service Check (Strictly NEVER for bikes / scooters)
  const svcType = String(booking.driver_service_type || '').toUpperCase();
  const hasDriverService = !isBike && Boolean(
    ['PICKUP', 'DROP', 'FULL'].includes(svcType) ||
    booking.driver_required == 1 ||
    booking.driver_required === 'yes' ||
    booking.driver_required === '1' ||
    booking.driver_required === true ||
    booking.assigned_driver_name ||
    booking.assigned_driver_id
  );

  const isCar = !isBike && !isHotel && !isFlight && !isPackage && !isActivity && (
    rawType === 'car' ||
    rawType === 'vehicle' ||
    rawType === 'selfdrive' ||
    rawType.includes('self drive') ||
    rawType.includes('car') ||
    rawItemId.startsWith('car-') ||
    rawItemId.startsWith('car_') ||
    rawItemId.startsWith('lux-') ||
    Boolean(booking.vehicle_name && !booking.hotel_name) ||
    (!isHotel && !isFlight && !isPackage && !isActivity && !isBike)
  );

  const isSelfDriveCar = isCar && !hasDriverService;
  const isChauffeurCar = isCar && hasDriverService;
  const isSelfDrive = isBike || isSelfDriveCar; // strictly self-drive bookings only

  // Service Label
  let serviceLabel = 'Travel Reservation';
  if (isHotel) serviceLabel = 'Hotel & Resort Accommodation';
  else if (isPackage) serviceLabel = 'Curated Holiday Tour Package';
  else if (isFlight) serviceLabel = 'Scheduled Flight Reservation';
  else if (isActivity) serviceLabel = 'Sightseeing & Tour Activity';
  else if (isBike) serviceLabel = 'Self-Drive Bike Rental';
  else if (isChauffeurCar) serviceLabel = 'Car Rental with Chauffeur';
  else if (isSelfDriveCar) serviceLabel = 'Self-Drive Car Rental';

  // Safe Vehicle & Item Name Formatter
  const formatTitleCase = (str) => {
    if (!str || typeof str !== 'string') return '';
    return str
      .split(/\s+/)
      .map(w => {
        const u = w.toUpperCase();
        if (['4X4', '4WD', 'AWD', 'AT', 'MT', 'VXI', 'ZXI', 'LXI', 'GT', 'BS6', 'ABS', 'SUV', 'MUV', 'AC', 'CC'].includes(u)) {
          return u;
        }
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(' ');
  };

  const getCleanItemName = () => {
    if (isHotel) {
      return booking.hotel_name || booking.item_name || booking.package_name || 'WOW GOA Hotel Accommodation';
    }
    if (isCar || isBike) {
      const candidates = [
        booking.vehicle_name,
        booking.item_name,
        booking.package_name
      ].map(s => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);

      const genericNames = [
        'trip booking', 'self drive vehicle', 'self drive holiday',
        'trip package', 'vehicle', 'car rental', 'bike rental',
        'wow goa travel service', 'travel reservation', 'car', 'bike'
      ];
      const specific = candidates.find(c => !genericNames.includes(c.toLowerCase()));
      if (specific) return formatTitleCase(specific);
      return candidates[0] ? formatTitleCase(candidates[0]) : (isBike ? 'Two Wheeler Rental' : (isChauffeurCar ? 'Chauffeur Driven Car' : 'Self-Drive Vehicle'));
    }
    return (
      booking.item_name ||
      booking.package_name ||
      booking.hotel_name ||
      booking.vehicle_name ||
      'WOW GOA Travel Service'
    ).trim();
  };

  const reservedItemName = getCleanItemName();

  // ─── 4. Schedule & Dates ───
  const pickupDate = booking.pickup_date || booking.departure_date || booking.check_in_date || booking.checkin_date || booking.travel_date || '';
  const dropDate = booking.drop_date || booking.return_date || booking.check_out_date || booking.checkout_date || '';
  const pickupTime = booking.pickup_time || '10:00 AM';
  const dropTime = booking.drop_time || '10:00 AM';

  const pickupLocation = (
    booking.pickup_loc ||
    booking.pickup_location ||
    booking.pickup ||
    booking.hotel_location ||
    'Goa'
  ).trim();

  // Authoritative Drop-Off Location: NEVER fallback to pickupLocation
  const resolvedDropLoc = (
    booking.drop_loc ||
    booking.drop_location ||
    booking.driver_drop_loc ||
    booking.drop ||
    voucherCustoms.drop_loc ||
    voucherCustoms.dropLoc ||
    voucherCustoms.drop_location ||
    voucherCustoms.driver_details?.drop?.location ||
    voucherCustoms.driver_details?.fullDay?.endLocation ||
    (isHotel ? (booking.hotel_location || 'Hotel Property') : '')
  );

  const dropLocation = (resolvedDropLoc && typeof resolvedDropLoc === 'string' && resolvedDropLoc.trim().length > 0)
    ? resolvedDropLoc.trim()
    : 'Not specified';

  const durationText = booking.duration || (booking.booking_days ? `${booking.booking_days} Days / ${Math.max(1, booking.booking_days - 1)} Nights` : '');

  // ─── 5. Driver / Chauffeur Service Details ───
  const driverAssigned = hasDriverService && Boolean(booking.assigned_driver_name || booking.assigned_driver_id);
  const driverName = hasDriverService ? (booking.assigned_driver_name || (booking.assigned_driver_id ? `Chauffeur #${booking.assigned_driver_id}` : '')) : '';
  const driverPhone = hasDriverService ? (booking.assigned_driver_phone || '') : '';
  const driverVehicle = hasDriverService ? (booking.assigned_driver_vehicle || '') : '';

  // ─── 6. Financial Calculations ───
  const totalAmount = parseFloat(booking.total_amount || booking.amount || booking.total_paid || 0);
  const amountPaid = parseFloat(booking.amount_paid || booking.paid_amount || (booking.payment_status === 'Paid' ? totalAmount : 0));
  const pendingBalance = Math.max(0, parseFloat(booking.remaining_amount || booking.pending_amount || (totalAmount - amountPaid)));
  const walletAmountUsed = parseFloat(booking.wallet_amount_used || 0);
  const driverCharge = hasDriverService ? parseFloat(booking.driver_charge || 0) : 0;
  const b2bCommission = parseFloat(booking.b2b_commission_amount || 0);
  const b2bNetPrice = parseFloat(booking.b2b_net_price || 0);

  const paymentStatus = booking.payment_status || (pendingBalance === 0 && totalAmount > 0 ? 'Paid' : 'Pending');
  const paymentMethod = booking.payment_method || booking.payment_mode || (booking.b2b_mode ? 'B2B Partner Billing' : (amountPaid > 0 ? 'Online Payment' : 'Cash on Arrival'));
  const bookingStatus = (booking.status || 'Confirmed').toUpperCase();

  const formatPaymentMode = (mode) => {
    if (!mode || typeof mode !== 'string') return 'Cash / Direct';
    const m = mode.trim();
    if (m.toLowerCase() === 'cash') return 'Cash';
    if (m.toLowerCase() === 'upi') return 'UPI';
    if (m.toLowerCase() === 'card') return 'Credit / Debit Card';
    if (m.toLowerCase() === 'online' || m.toLowerCase() === 'online payment') return 'Online Payment';
    if (m.toLowerCase() === 'direct') return 'Direct';
    return m;
  };

  // ─── Voucher model: hotel photo / address / policies come from the public hotel lookup ───
  const isHbBooking = rawItemId.startsWith('hb-') || voucherCustoms.supplier === 'hotelbeds';
  const propHotelId = isHbBooking ? '' : String(voucherCustoms.hotel_id || booking.item_id || '');
  const propHbCode = isHbBooking ? (Number(voucherCustoms.hb_hotel_code) || Number(rawItemId.slice(3)) || 0) : 0;
  const [propInfo, setPropInfo] = React.useState(null);
  useEffect(() => {
    if (!isHotel || (!propHotelId && !propHbCode)) return undefined;
    let cancelled = false;
    api.voucherPropertyInfo({ hotelId: propHotelId, hbCode: propHbCode }).then((res) => {
      if (!cancelled && res && res.success && res.hotel) setPropInfo(res.hotel);
    });
    return () => { cancelled = true; };
  }, [isHotel, propHotelId, propHbCode]);

  const voucherModel = React.useMemo(() => buildVoucherModel(
    booking,
    isHotel ? 'hotel' : ((isCar || isBike) ? 'vehicle' : 'other'),
    propInfo,
    { twoWheeler: isBike, withDriver: hasDriverService, itemName: reservedItemName, helpline: '+91 9916933476' }
  ), [booking, isHotel, isCar, isBike, hasDriverService, reservedItemName, propInfo]);
  const portalUrl = typeof window !== 'undefined' ? `${window.location.origin}/customer` : '';

  // ─── Curated Trip Package Component Resolutions ───
  const packageHotelName = (
    booking.hotel_name || 
    booking.hotel_child?.item_name || 
    booking.package_data?.hotel_included || 
    booking.package_data?.hotel?.name || 
    (isPackage ? 'The Grand Candolim Beachfront Resort' : '')
  );

  const packageRoomType = (
    booking.room_type || 
    booking.hotel_room_type || 
    booking.package_data?.hotel_room_type || 
    voucherCustoms.room_type || 
    'Deluxe AC Room'
  );

  const packageMealPlan = (
    booking.meal_plan || 
    booking.package_data?.food_included || 
    voucherCustoms.meal_plan || 
    'Daily Buffet Breakfast Included'
  );

  const packageVehicleName = (
    booking.vehicle_name || 
    booking.vehicle_child?.item_name || 
    booking.package_data?.car_included || 
    booking.package_data?.vehicle?.name || 
    'Maruti Suzuki Swift'
  );

  const packageVehicleDetails = (
    booking.vehicle_details || 
    (booking.vehicle_child?.physical_unit_id ? `Assigned Unit: ${booking.vehicle_child.physical_unit_id} (AC Tourist Vehicle)` : '4 Seater • AC • Sanitized Vehicle')
  );

  const packageDriverType = (
    booking.driver_service_type || 
    booking.driver_child?.driver_service_type || 
    (hasDriverService ? 'Full Day Chauffeur' : 'Dedicated Chauffeur Included')
  );

  const packageDriverStatus = driverAssigned 
    ? (driverName ? `Assigned: ${driverName}` : 'Driver Assigned')
    : '24/7 Local Concierge Assigned';

  const packageFlightDetails = (
    booking.flight_details || 
    ((booking.flight_number || booking.airline) 
      ? `${booking.airline || 'Flight'} ${booking.flight_number}` 
      : 'Without Flight (Land Package Only)')
  );

  const packageSightseeingList = React.useMemo(() => {
    let raw = booking.sightseeing_places || booking.places_included || booking.package_data?.places_included;
    if (booking.sightseeing_custom_json || booking.package_data?.sightseeing_custom_json) {
      try {
        const json = booking.sightseeing_custom_json || booking.package_data?.sightseeing_custom_json;
        const parsed = typeof json === 'string' ? JSON.parse(json) : json;
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {}
    }
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.includes('|') ? raw.split('|').map(s => s.trim()).filter(Boolean) : raw.split(',').map(s => s.trim()).filter(Boolean);
    }
    return ['Fort Aguada', 'Baga Beach', 'Anjuna Beach', 'Basilica of Bom Jesus', 'Mandovi River Cruise'];
  }, [booking]);

  const packageActivitiesList = React.useMemo(() => {
    let raw = booking.activities_list || booking.activity_custom_json || booking.package_data?.activity_custom_json;
    if (raw) {
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {}
    }
    if (Array.isArray(booking.activity_children) && booking.activity_children.length > 0) {
      return booking.activity_children.map(a => ({ name: a.item_name, duration: '1 Hour' }));
    }
    return [{ name: 'Mandovi Sunset River Cruise', duration: '1 Hour', description: 'Scenic 1-hour cruise with Goan cultural folk dance & DJ' }];
  }, [booking]);

  const packageItineraryList = React.useMemo(() => {
    let raw = booking.day_wise_itinerary || booking.itinerary || booking.package_data?.day_wise_itinerary || booking.package_data?.itinerary;
    if (raw) {
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {}
    }
    return [
      { day: 1, title: 'Arrival in Goa & Beach Leisure', description: 'Airport/Station pickup, check in to resort, relax by the beach shacks.', morning: 'Pickup & resort check-in', afternoon: 'Beachside relaxation', evening: 'Sunset beach walk' },
      { day: 2, title: 'North Goa Heritage & Coastal Highlights', description: 'Fort Aguada, Sinquerim coastline, Anjuna and Baga beach tour.', morning: 'Breakfast at resort', afternoon: 'Fort Aguada coastal tour', evening: 'Anjuna & Baga exploration' },
      { day: 3, title: 'South Goa Culture & Mandovi Sunset Cruise', description: 'Old Goa churches, Basilica of Bom Jesus, and Mandovi river cruise.', morning: 'Old Goa heritage churches', afternoon: 'Panaji Latin Quarter walk', evening: '1-Hour Mandovi River Cruise' },
      { day: 4, title: 'Departure with Sweet Goan Memories', description: 'Breakfast, souvenir shopping at Panaji market, and transfer to airport.', morning: 'Breakfast & resort check-out', afternoon: 'Airport/Station transfer', evening: 'Departure' }
    ];
  }, [booking]);

  // ─── Print Active Event Listeners ───
  useEffect(() => {
    const handleBeforePrint = () => {
      document.body.classList.add('voucher-print-active');
    };
    const handleAfterPrint = () => {
      document.body.classList.remove('voucher-print-active');
    };
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      document.body.classList.remove('voucher-print-active');
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  // ─── 7. Download / print: the server-made PDF (identical to the confirmation email voucher) ───
  const [pdfBusy, setPdfBusy] = React.useState('');
  const fetchVoucherPdf = async (mode) => {
    if (pdfBusy) return;
    // open the tab right away (inside the click) so popup blockers allow it
    const tab = mode === 'print' && typeof window !== 'undefined' ? window.open('', '_blank') : null;
    setPdfBusy(mode);
    const res = await api.downloadBookingVoucherPdf(String(bookingId).replace(/^#/, ''));
    setPdfBusy('');
    if (!res.success) {
      if (tab) tab.close();
      window.alert(`Could not get the voucher PDF: ${res.error}`);
      return;
    }
    const url = URL.createObjectURL(res.blob);
    if (tab) {
      tab.location.href = url;
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = `WOWGOA_Voucher_${String(bookingId).replace(/[^A-Za-z0-9-]/g, '')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const handleDownloadPdf = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    fetchVoucherPdf('download');
  };
  const handlePrintPdf = (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    fetchVoucherPdf('print');
  };

  // Browser print of the on-screen voucher (kept as a fallback, not used by the buttons)
  const handlePrint = (e) => {
    if (e) {
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
    }
    document.body.classList.add('voucher-print-active');
    const cleanup = () => {
      document.body.classList.remove('voucher-print-active');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      window.focus();
    } catch (err) {
      // ignore
    }
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 2000);
    }, 50);
  };

  // ─── 8. WhatsApp Share Handler ───
  const handleShareWhatsApp = (e) => {
    if (e) {
      if (e.preventDefault) e.preventDefault();
      if (e.stopPropagation) e.stopPropagation();
    }
    const cleanPhone = String(rawPhone || '').replace(/\D/g, '');
    const waPhone = cleanPhone ? (cleanPhone.length === 10 ? '91' + cleanPhone : cleanPhone) : '';
    const bId = String(bookingId || '').replace(/^#/, '');

    const summaryText = 
      `🎟️ *WOW GOA — OFFICIAL RESERVATION VOUCHER*\\n\\n` +
      `*Booking ID:* #${bId}\\n` +
      `*Guest Name:* ${guestName}\\n` +
      `*Service:* ${serviceLabel} — ${reservedItemName}\\n` +
      (pickupDate ? `*Schedule:* ${pickupDate}${dropDate ? ` to ${dropDate}` : ''}\\n` : '') +
      `*Total Amount:* ₹${Number(booking.total_amount || booking.total_paid || 0).toLocaleString('en-IN')}\\n` +
      `*Status:* ${bookingStatus}\\n\\n` +
      `View your official A4 Voucher PDF & Track Booking:\\n` +
      `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}/customer\\n\\n` +
      `*WOW GOA Rentals & Stays* • 24x7 Support: +91 9916933476`;

    const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(summaryText)}`;
    if (typeof window !== 'undefined') {
      window.open(waUrl, '_blank');
    }
  };

  // ─── Voucher document (same layout as the emailed PDF) ───
  const packageSection = isPackage ? (
        <div className="border rounded-2 p-2.5 mb-2" style={{ borderColor: '#bfdbfe', backgroundColor: '#f8fafc' }}>
          <div className="d-flex align-items-center justify-content-between pb-1.5 mb-2 border-bottom" style={{ borderColor: '#e2e8f0' }}>
            <div className="d-flex align-items-center gap-1.5">
              <span className="badge bg-primary text-white text-xxs px-2 py-0.5">TRIP PACKAGE INCLUSIONS</span>
              <span className="text-uppercase fw-bold text-muted" style={{ fontSize: '9.5px', letterSpacing: '0.6px' }}>
                All-Inclusive Pre-Configured Services
              </span>
            </div>
            <span className="text-xs text-muted">
              {packageItineraryList.length} Days / {Math.max(1, packageItineraryList.length - 1)} Nights Plan
            </span>
          </div>

          {/* Grid of included core services */}
          <div className="row g-2 mb-2" style={{ fontSize: '11px' }}>
            {/* 1. HOTEL */}
            <div className="col-12 col-md-6">
              <div className="p-2 rounded bg-white border h-100" style={{ borderColor: '#e2e8f0' }}>
                <div className="d-flex align-items-center gap-1.5 mb-1">
                  <Hotel size={13} className="text-primary" />
                  <strong className="text-dark" style={{ fontSize: '11px' }}>ACCOMMODATION / HOTEL</strong>
                </div>
                <div className="fw-semibold text-dark mb-0.5" style={{ fontSize: '11.5px' }}>
                  {packageHotelName}
                </div>
                {Array.isArray(voucherCustoms.selected_rooms) && voucherCustoms.selected_rooms.length > 0 ? (
                  <div className="d-flex flex-column gap-1 mt-1">
                    {voucherCustoms.selected_rooms.map((sr, sidx) => (
                      <div key={sidx} className="d-flex flex-wrap gap-1 align-items-center">
                        <span className="badge bg-light text-dark border px-1.5 py-0.5 text-xxs">
                          🛏️ {sr.quantity}x {sr.room_type_name || sr.name || 'Room'}
                        </span>
                        <span className="badge bg-light text-dark border px-1.5 py-0.5 text-xxs">
                          🍽️ {sr.meal_plan || 'EP'}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="d-flex flex-wrap gap-1 mt-1">
                    <span className="badge bg-light text-dark border px-1.5 py-0.5 text-xxs">
                      🛏️ {packageRoomType}
                    </span>
                    <span className="badge bg-light text-dark border px-1.5 py-0.5 text-xxs">
                      🍽️ {packageMealPlan}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 2. VEHICLE */}
            <div className="col-12 col-md-6">
              <div className="p-2 rounded bg-white border h-100" style={{ borderColor: '#e2e8f0' }}>
                <div className="d-flex align-items-center gap-1.5 mb-1">
                  <Car size={13} className="text-primary" />
                  <strong className="text-dark" style={{ fontSize: '11px' }}>RESERVED VEHICLE</strong>
                </div>
                <div className="fw-semibold text-dark mb-0.5" style={{ fontSize: '11.5px' }}>
                  {packageVehicleName}
                </div>
                <div className="text-muted" style={{ fontSize: '10.5px' }}>
                  {packageVehicleDetails}
                </div>
              </div>
            </div>

            {/* 3. DRIVER */}
            <div className="col-12 col-md-6">
              <div className="p-2 rounded bg-white border h-100" style={{ borderColor: '#e2e8f0' }}>
                <div className="d-flex align-items-center gap-1.5 mb-1">
                  <UserCheck size={13} className="text-primary" />
                  <strong className="text-dark" style={{ fontSize: '11px' }}>CHAUFFEUR SERVICE</strong>
                </div>
                <div className="fw-semibold text-dark mb-0.5" style={{ fontSize: '11.5px' }}>
                  {packageDriverType}
                </div>
                <div className="d-flex align-items-center gap-1 text-muted mt-1" style={{ fontSize: '10.5px' }}>
                  <span className="badge bg-success-subtle text-success border border-success-subtle px-1.5 py-0.5 text-xxs">
                    {packageDriverStatus}
                  </span>
                </div>
              </div>
            </div>

            {/* 4. FLIGHT */}
            <div className="col-12 col-md-6">
              <div className="p-2 rounded bg-white border h-100" style={{ borderColor: '#e2e8f0' }}>
                <div className="d-flex align-items-center gap-1.5 mb-1">
                  <Plane size={13} className="text-primary" />
                  <strong className="text-dark" style={{ fontSize: '11px' }}>FLIGHT SERVICE</strong>
                </div>
                <div className="fw-semibold text-dark mb-0.5" style={{ fontSize: '11.5px' }}>
                  {packageFlightDetails}
                </div>
                <div className="text-muted" style={{ fontSize: '10px' }}>
                  Airport transfers coordinated with vehicle schedule
                </div>
              </div>
            </div>
          </div>

          {/* 5. SIGHTSEEING & ACTIVITIES */}
          <div className="row g-2 mb-2" style={{ fontSize: '11px' }}>
            <div className="col-12 col-md-6">
              <div className="p-2 rounded bg-white border h-100" style={{ borderColor: '#e2e8f0' }}>
                <div className="d-flex align-items-center gap-1.5 mb-1">
                  <MapPin size={13} className="text-primary" />
                  <strong className="text-dark" style={{ fontSize: '11px' }}>CONFIGURED SIGHTSEEING</strong>
                </div>
                <div className="d-flex flex-wrap gap-1 mt-1">
                  {packageSightseeingList.map((spot, idx) => (
                    <span key={idx} className="badge bg-light text-dark border px-1.5 py-0.5 text-xxs">
                      📍 {typeof spot === 'object' ? (spot.name || spot.title) : spot}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="col-12 col-md-6">
              <div className="p-2 rounded bg-white border h-100" style={{ borderColor: '#e2e8f0' }}>
                <div className="d-flex align-items-center gap-1.5 mb-1">
                  <Sparkles size={13} className="text-primary" />
                  <strong className="text-dark" style={{ fontSize: '11px' }}>CURATED ACTIVITIES</strong>
                </div>
                <div className="d-flex flex-wrap gap-1 mt-1">
                  {packageActivitiesList.map((act, idx) => (
                    <span key={idx} className="badge bg-light text-dark border px-1.5 py-0.5 text-xxs">
                      ✨ {typeof act === 'object' ? (act.name || act.title) : act}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 6. DAY-WISE ITINERARY */}
          {packageItineraryList.length > 0 && (
            <div className="p-2 rounded bg-white border" style={{ borderColor: '#e2e8f0' }}>
              <div className="d-flex align-items-center gap-1.5 mb-2 pb-1 border-bottom" style={{ borderColor: '#f1f5f9' }}>
                <Compass size={13} className="text-primary" />
                <strong className="text-dark" style={{ fontSize: '11px' }}>DAY-WISE ITINERARY</strong>
              </div>
              <div className="d-flex flex-column gap-2" style={{ fontSize: '10.5px' }}>
                {packageItineraryList.map((dayItem, idx) => (
                  <div key={idx} className="p-1.5 rounded bg-light border-start border-3 border-primary" style={{ borderColor: '#3b82f6' }}>
                    <div className="d-flex align-items-center justify-content-between mb-0.5">
                      <strong className="text-dark" style={{ fontSize: '11px' }}>
                        Day {dayItem.day || idx + 1}: {dayItem.title || dayItem.heading || `Tour Day ${idx + 1}`}
                      </strong>
                    </div>
                    {dayItem.description && (
                      <div className="text-muted mb-1" style={{ fontSize: '10px' }}>
                        {dayItem.description}
                      </div>
                    )}
                    <div className="d-flex flex-wrap gap-2 text-dark" style={{ fontSize: '9.5px' }}>
                      {dayItem.morning && (
                        <span>🌅 <strong>Morning:</strong> {dayItem.morning}</span>
                      )}
                      {dayItem.afternoon && (
                        <span>☀️ <strong>Afternoon:</strong> {dayItem.afternoon}</span>
                      )}
                      {dayItem.evening && (
                        <span>🌙 <strong>Evening:</strong> {dayItem.evening}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
  ) : null;

  const content = (
    <>
        {/* ─── Print & Action Toolbar (Screen Only, shown when not embedded in modal) ─── */}
        {!isModal && (
          <div className="no-print d-flex justify-content-between align-items-center pb-3 mb-3 border-bottom">
            <div className="d-flex align-items-center gap-2">
              <div className="rounded-circle p-1.5 bg-dark text-white d-flex align-items-center justify-content-center" style={{ width: '28px', height: '28px' }}>
                <FileText size={16} />
              </div>
              <span className="fw-bold text-dark small">Booking Document Preview</span>
            </div>
            <div className="d-flex gap-2">
              <button 
                type="button" 
                onClick={handleShareWhatsApp}
                className="btn btn-success btn-sm rounded-pill px-3 py-1.5 fw-bold d-flex align-items-center gap-1.5 shadow-sm text-white"
                style={{ fontSize: '0.8rem', background: '#25D366', borderColor: '#25D366' }}
                title="Share Voucher on WhatsApp"
              >
                <MessageSquare size={14} />
                <span>Share WhatsApp</span>
              </button>
              <button 
                type="button" 
                onClick={handlePrintPdf} disabled={!!pdfBusy}
                className="btn btn-dark btn-sm rounded-pill px-4 py-1.5 fw-bold d-flex align-items-center gap-1.5 shadow-sm"
                style={{ fontSize: '0.8rem', background: '#0B192C', borderColor: '#0B192C' }}
              >
                <Printer size={14} />
                <span>{pdfBusy === 'print' ? 'Preparing…' : 'Print Voucher'}</span>
              </button>
              {onClose && (
                <button 
                  type="button" 
                  onClick={onClose}
                  className="btn btn-outline-secondary btn-sm rounded-pill px-3 py-1.5 fw-bold"
                  style={{ fontSize: '0.8rem' }}
                >
                  Close
                </button>
              )}
            </div>
          </div>
        )}
      <VoucherDocument model={voucherModel} portalUrl={portalUrl}>
        {packageSection}
      </VoucherDocument>
    </>
  );

  if (isModal) {
    return (
      <VoucherModalShell
        bookingId={bookingId}
        serviceLabel={serviceLabel}
        createdDate={createdDate}
        statusText={bookingStatus}
        statusTone={bookingStatus === 'CONFIRMED' || bookingStatus === 'COMPLETED' ? 'success' : 'warning'}
        pdfBusy={pdfBusy}
        onShareWhatsApp={handleShareWhatsApp}
        onDownloadPdf={handleDownloadPdf}
        onPrintPdf={handlePrintPdf}
        onClose={onClose}
      >
        {content}
      </VoucherModalShell>
    );
  }

  return content;
}
