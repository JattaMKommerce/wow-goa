<?php
/**
 * liteapi_actions.php
 * Public POST actions for Nuitee (LiteAPI) hotels on the Hotels page (included from api.php).
 *
 *   action=liteapi_status                                        -> { configured }
 *   action=liteapi_search  checkin, checkout, adults             -> Goa hotels with cheapest price
 *   action=liteapi_hotel   hotel_id, [checkin, checkout, adults] -> details (+ rooms and prices)
 *   action=liteapi_payment_info                                  -> WOW GOA UPI ID for the static QR
 *   action=liteapi_prebook offer_id                              -> confirmed price for one room
 *   action=liteapi_book    prebook_id, first_name, last_name, phone, email, remark, utr
 *   action=liteapi_cancel  booking_id, reference
 *
 * Flights (LiteApiFlights.php):
 *   action=liteapi_flight_airports q
 *   action=liteapi_flight_search   from, to, date, [return_date], adults, cabin, [child_ages[]], [infant_ages[]]
 *   action=liteapi_flight_verify   offer_id                     -> price re-check, saved for booking
 *   action=liteapi_flight_prebook  offer_id, passengers[], first_name, last_name, phone, email -> fare held + extras
 *   action=liteapi_flight_services prebook_id, selections[{passenger_index, service_id}]   -> new total
 *   action=liteapi_flight_book     prebook_id, utr
 *   action=liteapi_flight_cancel   booking_id, reference
 *
 * Booking works like the Hotelbeds test flow: the customer pays WOW GOA's UPI and enters the UTR,
 * the hotel is booked with Nuitee, and the booking is saved as Pending / 'Pending Verification'
 * until an admin approves the UTR. Booking is allowed with the TEST key only (see
 * LiteApiService::bookingAllowed) because a live Nuitee booking charges WOW GOA's card at once.
 */
require_once __DIR__ . '/LiteApiService.php';
require_once __DIR__ . '/hotelbeds_actions.php'; // hotelbedsPlatformUpi(), hotelbedsToInr()

function liteapiRespond(array $res): void
{
    if (empty($res['success'])) http_response_code((int)($res['http_code'] ?? 500));
    unset($res['http_code'], $res['api_status'], $res['api_code'], $res['api_description']);
    echo json_encode($res);
    exit();
}

function liteapiHandleAction(PDO $pdo, string $action, array $p): void
{
    if ($action === 'liteapi_status') {
        liteapiRespond(LiteApiService::status());
    }
    if ($action === 'liteapi_search') {
        liteapiRespond(LiteApiService::search(
            (string)($p['checkin'] ?? ''),
            (string)($p['checkout'] ?? ''),
            (int)($p['adults'] ?? 2)
        ));
    }
    if ($action === 'liteapi_hotel') {
        liteapiRespond(LiteApiService::hotel(
            (string)($p['hotel_id'] ?? ''),
            (string)($p['checkin'] ?? ''),
            (string)($p['checkout'] ?? ''),
            (int)($p['adults'] ?? 2)
        ));
    }
    if ($action === 'liteapi_payment_info') {
        $upi = hotelbedsPlatformUpi($pdo);
        liteapiRespond($upi
            ? ['success' => true] + $upi
            : ['success' => false, 'error' => 'WOW GOA UPI payment is not set up. Add an active "UPI" gateway in Super Admin > Payment Gateways.', 'http_code' => 503]);
    }

    if ($action === 'liteapi_prebook') {
        $res = LiteApiService::prebook((string)($p['offer_id'] ?? ''));
        if (!empty($res['success'])) {
            $pb = $res['prebook'];
            $res['total_inr'] = hotelbedsToInr((float)$pb['price'], (string)$pb['currency']);
            $res['prebook']['created'] = null;
        }
        liteapiRespond($res);
    }

    if (strpos($action, 'liteapi_flight_') === 0) {
        liteapiFlightAction($pdo, $action, $p);
    }

    if ($action === 'liteapi_book') {
        liteapiBook($pdo, $p);
    }

    if ($action === 'liteapi_cancel') {
        liteapiCancel($pdo, $p);
    }

    liteapiRespond(['success' => false, 'error' => 'Action not found', 'http_code' => 404]);
}

function liteapiBook(PDO $pdo, array $p): void
{
    if (!LiteApiService::bookingAllowed()) {
        liteapiRespond(['success' => false, 'error' => 'Online booking for these hotels is not switched on yet.', 'http_code' => 403]);
    }
    $first = trim((string)($p['first_name'] ?? ''));
    $last = trim((string)($p['last_name'] ?? ''));
    $phone = preg_replace('/\D/', '', (string)($p['phone'] ?? ''));
    $email = trim((string)($p['email'] ?? ''));
    if ($first === '' || $last === '') liteapiRespond(['success' => false, 'error' => 'Please enter the guest\'s first and last name.', 'http_code' => 400]);
    if (strlen($phone) < 10 || strlen($phone) > 15) liteapiRespond(['success' => false, 'error' => 'Please enter a valid mobile number.', 'http_code' => 400]);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) liteapiRespond(['success' => false, 'error' => 'Please enter a valid email address (the voucher is sent there).', 'http_code' => 400]);
    $utr = strtoupper(preg_replace('/\s+/', '', (string)($p['utr'] ?? '')));
    if (!preg_match('/^[A-Z0-9]{6,22}$/', $utr)) {
        liteapiRespond(['success' => false, 'error' => 'Please pay with the UPI QR and enter the 12-digit UTR / transaction reference.', 'http_code' => 400]);
    }
    $pb = LiteApiService::savedPrebook((string)($p['prebook_id'] ?? ''));
    if (!$pb) liteapiRespond(['success' => false, 'error' => 'This price has expired. Please close and choose the room again.', 'http_code' => 409]);

    $dupe = $pdo->prepare("SELECT id FROM bookings WHERE payment_reference = ? OR customer_payment_utr = ? LIMIT 1");
    $dupe->execute([$utr, $utr]);
    if ($dupe->fetchColumn()) liteapiRespond(['success' => false, 'error' => 'This UTR has already been used for another booking.', 'http_code' => 409]);
    if (!hotelbedsPlatformUpi($pdo)) liteapiRespond(['success' => false, 'error' => 'WOW GOA UPI payment is not set up.', 'http_code' => 503]);

    $exists = $pdo->prepare("SELECT 1 FROM bookings WHERE id = ? LIMIT 1");
    do {
        $bookingId = 'TG-' . random_int(100000, 999999);
        $exists->execute([$bookingId]);
    } while ($exists->fetchColumn());

    $res = LiteApiService::book((string)$pb['prebook_id'], ['first_name' => $first, 'last_name' => $last, 'email' => $email, 'phone' => $phone],
        $bookingId, (string)($p['remark'] ?? ''));
    if (empty($res['success'])) liteapiRespond($res);
    $b = $res['booking'];

    $checkin = $b['checkin'] ?: $pb['checkin'];
    $checkout = $b['checkout'] ?: $pb['checkout'];
    $price = $b['price'] > 0 ? $b['price'] : (float)$pb['price'];
    $currency = $b['price'] > 0 ? $b['currency'] : $pb['currency'];
    $totalInr = hotelbedsToInr($price, $currency);
    $nights = ($checkin && $checkout) ? (int)(new DateTime($checkin))->diff(new DateTime($checkout))->days : 0;
    $hotelName = $b['hotel_name'];
    if ($hotelName === '' && $pb['hotel_id'] !== '') {
        $info = LiteApiService::hotel((string)$pb['hotel_id']);
        $hotelName = (string)($info['hotel']['name'] ?? '');
    }
    $hotelName = $hotelName !== '' ? $hotelName : 'Hotel';
    $env = LiteApiService::environment();
    $custom = [
        'supplier' => 'nuitee',
        'environment' => $env,
        'nu_reference' => $b['reference'],
        'nu_status' => $b['status'],
        'nu_hotel_id' => $pb['hotel_id'],
        'nu_hotel_confirmation' => $b['hotel_confirmation_code'],
        'nu_price' => $price,
        'nu_currency' => $currency,
        'room_name' => $pb['room_name'],
        'board' => $pb['board'],
        'adults' => max(1, (int)($p['adults'] ?? 2)),
        'rooms' => 1,
        'refundable' => $b['refundable'],
        'cancellation' => $b['cancellation'] ?: $pb['cancellation'],
    ];
    $guestName = trim($first . ' ' . $last);
    $itemName = $hotelName . ' — ' . $pb['room_name'];
    $channel = $env === 'live' ? 'nuitee' : 'nuitee_test';

    try {
        $stmt = $pdo->prepare("INSERT INTO bookings
            (id, name, phone, email, pickup_loc, drop_loc, pickup_date, pickup_time, drop_date, drop_time,
             item_id, item_name, booking_days, total_amount, amount_paid, remaining_amount, total_paid,
             status, payment_status, payment_method, customizations, created_at, type, hotel_name,
             check_in_date, check_out_date, meal_plan, booking_channel, customer_price,
             payment_reference, customer_payment_utr, payment_verification_status, vendor_id)
            VALUES (?, ?, ?, ?, 'Goa', 'Goa', ?, '2:00 PM', ?, '11:00 AM', ?, ?, ?, ?, ?, 0, 0,
                    'Pending', 'Pending Verification', 'Static QR (UPI)', ?, ?, 'hotel', ?, ?, ?, ?, ?, ?,
                    ?, ?, 'Pending Verification', 'nuitee')");
        $stmt->execute([
            $bookingId, $guestName, $phone, $email, $checkin, $checkout,
            'nu-' . $pb['hotel_id'], $itemName, $nights, $totalInr, $totalInr,
            json_encode($custom, JSON_UNESCAPED_UNICODE), date('Y-m-d H:i:s'), $hotelName,
            $checkin, $checkout, $pb['board'], $channel, $totalInr,
            $utr, $utr,
        ]);
        if (is_file(__DIR__ . '/sales_online.php')) {
            require_once __DIR__ . '/sales_online.php';
            wgOnlineTagBooking($pdo, (string)$bookingId, $p, 'Online');
        }
    } catch (Throwable $e) {
        // Nuitee already confirmed: never lose the reference, report it so it can be cancelled.
        error_log('[Nuitee] booking ' . $b['reference'] . ' confirmed but local save failed: ' . $e->getMessage());
        liteapiRespond(['success' => true, 'saved' => false, 'booking_id' => null,
            'warning' => 'Confirmed with Nuitee but could not be saved here. Nuitee reference: ' . $b['reference'] . '. Please contact WOW GOA.',
            'booking' => $b + ['room_name' => $pb['room_name'], 'board' => $pb['board'], 'hotel_name' => $hotelName], 'total_inr' => $totalInr]);
    }

    $emailResult = null;
    if (function_exists('dispatchBookingVoucherEmail')) {
        try { $emailResult = dispatchBookingVoucherEmail($pdo, $bookingId); }
        catch (Throwable $e) { $emailResult = ['success' => false]; }
    }

    liteapiRespond([
        'success' => true,
        'saved' => true,
        'booking_id' => $bookingId,
        'booking' => $b + ['room_name' => $pb['room_name'], 'board' => $pb['board'], 'hotel_name' => $hotelName, 'checkin' => $checkin, 'checkout' => $checkout],
        'total_inr' => $totalInr,
        'payment' => ['method' => 'Static QR (UPI)', 'utr' => $utr, 'status' => 'Pending Verification'],
        'voucher_email' => $emailResult === null ? 'not_sent' : (!empty($emailResult['success']) ? 'sent' : 'failed'),
    ]);
}

function liteapiCancel(PDO $pdo, array $p): void
{
    $bookingId = trim((string)($p['booking_id'] ?? ''));
    $reference = trim((string)($p['reference'] ?? ''));
    // Both our ID and the Nuitee reference must match the same saved booking.
    $stmt = $pdo->prepare("SELECT id, customizations, status FROM bookings WHERE id = ? AND booking_channel IN ('nuitee_test', 'nuitee') LIMIT 1");
    $stmt->execute([$bookingId]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    $custom = $row ? json_decode((string)$row['customizations'], true) : null;
    if (!$row || !is_array($custom) || $reference === '' || !hash_equals((string)($custom['nu_reference'] ?? ''), $reference)) {
        liteapiRespond(['success' => false, 'error' => 'Booking not found.', 'http_code' => 404]);
    }
    if (stripos((string)$row['status'], 'cancel') !== false) {
        liteapiRespond(['success' => true, 'already_cancelled' => true, 'booking_id' => $bookingId]);
    }
    $res = LiteApiService::cancel($reference);
    if (empty($res['success'])) liteapiRespond($res);

    $custom['nu_status'] = $res['cancel']['status'];
    $custom['nu_refund_amount'] = $res['cancel']['refund_amount'];
    $custom['nu_cancellation_fee'] = $res['cancel']['cancellation_fee'];
    $pdo->prepare("UPDATE bookings SET status = 'Cancelled', cancellation_status = 'Cancelled',
                   cancellation_requested_at = ?, customizations = ? WHERE id = ?")
        ->execute([date('Y-m-d H:i:s'), json_encode($custom, JSON_UNESCAPED_UNICODE), $bookingId]);
    liteapiRespond(['success' => true, 'booking_id' => $bookingId, 'cancel' => $res['cancel']]);
}


function liteapiFlightAction(PDO $pdo, string $action, array $p): void
{
    require_once __DIR__ . '/LiteApiFlights.php';
    if ($action === 'liteapi_flight_airports') {
        liteapiRespond(LiteApiFlights::airports((string)($p['q'] ?? '')));
    }
    if ($action === 'liteapi_flight_search') {
        liteapiRespond(LiteApiFlights::search(
            (string)($p['from'] ?? ''), (string)($p['to'] ?? ''), (string)($p['date'] ?? ''),
            (string)($p['return_date'] ?? ''), (int)($p['adults'] ?? 1), (string)($p['cabin'] ?? 'ECONOMY'),
            is_array($p['child_ages'] ?? null) ? $p['child_ages'] : [], is_array($p['infant_ages'] ?? null) ? $p['infant_ages'] : []
        ));
    }
    if ($action === 'liteapi_flight_verify') {
        $res = LiteApiFlights::verify((string)($p['offer_id'] ?? ''));
        if (!empty($res['success'])) {
            $j = $res['verify']['journey'];
            $res['total_inr'] = hotelbedsToInr((float)$j['price'], (string)$j['currency']);
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_flight_prebook') {
        liteapiFlightPrebook($p);
    }
    if ($action === 'liteapi_flight_services') {
        $res = LiteApiFlights::attachServices((string)($p['prebook_id'] ?? ''), is_array($p['selections'] ?? null) ? $p['selections'] : []);
        if (!empty($res['success'])) {
            $res['total_inr'] = hotelbedsToInr((float)$res['price'], (string)$res['currency']);
            $res['extras_inr'] = hotelbedsToInr((float)$res['extras_total'], (string)$res['currency']);
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_flight_book') {
        liteapiFlightBook($pdo, $p);
    }
    if ($action === 'liteapi_flight_cancel') {
        liteapiFlightCancel($pdo, $p);
    }
    liteapiRespond(['success' => false, 'error' => 'Action not found', 'http_code' => 404]);
}

/** Travellers + contact -> Nuitee prebook (fare held) -> extras on offer. */
function liteapiFlightPrebook(array $p): void
{
    $fail = function (string $msg, int $code = 400) { liteapiRespond(['success' => false, 'error' => $msg, 'http_code' => $code]); };
    if (!LiteApiService::bookingAllowed()) $fail('Online booking for these flights is not switched on yet.', 403);
    $offerId = (string)($p['offer_id'] ?? '');
    $v = LiteApiFlights::savedVerify($offerId);
    if (!$v) $fail('This fare has expired. Please search again.', 409);
    $segs = (array)($v['journey']['segments'] ?? []);
    if (!$segs) $fail('This fare has expired. Please search again.', 409);
    $departDate = substr((string)$segs[0]['depart'], 0, 10);
    $lastDate = substr((string)$segs[count($segs) - 1]['arrive'], 0, 10);

    $first = trim((string)($p['first_name'] ?? ''));
    $last = trim((string)($p['last_name'] ?? ''));
    $email = trim((string)($p['email'] ?? ''));
    $phone = preg_replace('/\D/', '', (string)($p['phone'] ?? ''));
    if (strlen($phone) === 12 && strpos($phone, '91') === 0) $phone = substr($phone, 2);
    $nameRe = "/^[A-Za-z][A-Za-z '\-]{0,39}$/";
    if (!preg_match($nameRe, $first) || !preg_match($nameRe, $last)) $fail('Please enter the contact first and last name in English letters.');
    if (!preg_match('/^[6-9]\d{9}$/', $phone)) $fail('Please enter a valid 10-digit Indian mobile number.');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $fail('Please enter a valid email address (the ticket details are sent there).');

    $pax = is_array($p['passengers'] ?? null) ? array_values($p['passengers']) : [];
    if (!$pax || count($pax) > LiteApiFlights::MAX_ADULTS + LiteApiFlights::MAX_CHILDREN + LiteApiFlights::MAX_ADULTS) $fail('Please fill in the details of every traveller.');
    $ageOn = function (string $dob) use ($departDate) { return (int)(new DateTime($dob))->diff(new DateTime($departDate))->y; };
    $clean = []; $count = ['ADT' => 0, 'CHD' => 0, 'INF' => 0];
    foreach ($pax as $i => $x) {
        $n = $i + 1;
        $type = strtoupper(trim((string)($x['type'] ?? 'ADT')));
        if (!isset($count[$type])) $fail("Traveller $n: unknown traveller type.");
        $label = ['ADT' => 'Adult', 'CHD' => 'Child', 'INF' => 'Infant'][$type];
        $t = strtoupper(trim((string)($x['title'] ?? '')));
        $fn = trim((string)($x['first_name'] ?? ''));
        $ln = trim((string)($x['last_name'] ?? ''));
        $dob = trim((string)($x['birthday'] ?? ''));
        $g = strtoupper(trim((string)($x['gender'] ?? '')));
        $nat = strtoupper(trim((string)($x['nationality'] ?? 'IN')));
        $titles = $type === 'ADT' ? ['MR', 'MRS', 'MS'] : ['MR', 'MISS'];
        if (!in_array($t, $titles, true)) $fail("Traveller $n ($label): choose a title.");
        if (!preg_match($nameRe, $fn) || !preg_match($nameRe, $ln)) $fail("Traveller $n ($label): enter first and last name in English letters, as on the ID.");
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dob) || !strtotime($dob) || $dob < '1900-01-01' || $dob > $departDate) $fail("Traveller $n ($label): enter a valid date of birth.");
        $age = $ageOn($dob);
        if ($type === 'ADT' && $age < 12) $fail("Traveller $n: adults must be 12 or older on the travel date.");
        if ($type === 'CHD' && ($age < 2 || $age > 11)) $fail("Traveller $n: a child must be 2 to 11 years old on the travel date.");
        if ($type === 'INF' && $age > 1) $fail("Traveller $n: an infant must be under 2 years old on the travel date.");
        if (!in_array($g, ['M', 'F'], true)) $fail("Traveller $n ($label): choose male or female.");
        if (!preg_match('/^[A-Z]{2}$/', $nat)) $fail("Traveller $n ($label): choose the nationality.");
        $row = ['type' => $type, 'title' => $t, 'first_name' => $fn, 'last_name' => $ln, 'birthday' => $dob, 'gender' => $g, 'nationality' => $nat];
        $doc = strtoupper(preg_replace('/\s+/', '', (string)($x['document_number'] ?? '')));
        if (!empty($v['document_required']) || $doc !== '') {
            $exp = trim((string)($x['document_expiry'] ?? ''));
            if (!preg_match('/^[A-Z0-9]{5,15}$/', $doc)) $fail("Traveller $n ($label): enter the passport number.");
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $exp) || $exp <= $lastDate) $fail("Traveller $n ($label): the passport must be valid after the trip.");
            $row += ['document_number' => $doc, 'document_expiry' => $exp, 'document_country' => $nat];
        }
        $count[$type]++;
        $clean[] = $row;
    }
    if ($count['ADT'] < 1) $fail('At least one adult must travel.');
    if ($count['INF'] > $count['ADT']) $fail('Each infant must travel on an adult\'s lap: no more infants than adults.');
    // Nuitee wants adults first, then children, then infants.
    usort($clean, function ($a, $b) { return LiteApiFlights::PAX_TYPES[$a['type']] <=> LiteApiFlights::PAX_TYPES[$b['type']]; });

    $res = LiteApiFlights::prebook($offerId, ['first_name' => $first, 'last_name' => $last, 'email' => $email, 'phone' => $phone], $clean);
    if (!empty($res['success'])) {
        $res['total_inr'] = hotelbedsToInr((float)$res['prebook']['price'], (string)$res['prebook']['currency']);
    }
    liteapiRespond($res);
}

/** Held fare (+ extras) + UTR -> Nuitee booking -> saved as Pending / payment Pending Verification. */
function liteapiFlightBook(PDO $pdo, array $p): void
{
    $fail = function (string $msg, int $code = 400) { liteapiRespond(['success' => false, 'error' => $msg, 'http_code' => $code]); };
    if (!LiteApiService::bookingAllowed()) $fail('Online booking for these flights is not switched on yet.', 403);
    $prebookId = (string)($p['prebook_id'] ?? '');
    $pb = LiteApiFlights::savedPrebook($prebookId);
    if (!$pb) $fail('This fare hold has expired. Please search again.', 409);
    $utr = strtoupper(preg_replace('/\s+/', '', (string)($p['utr'] ?? '')));
    if (!preg_match('/^[A-Z0-9]{6,22}$/', $utr)) $fail('Please pay with the UPI QR and enter the 12-digit UTR / transaction reference.');
    $dupe = $pdo->prepare("SELECT id FROM bookings WHERE payment_reference = ? OR customer_payment_utr = ? LIMIT 1");
    $dupe->execute([$utr, $utr]);
    if ($dupe->fetchColumn()) $fail('This UTR has already been used for another booking.', 409);
    if (!hotelbedsPlatformUpi($pdo)) $fail('WOW GOA UPI payment is not set up.', 503);

    $exists = $pdo->prepare("SELECT 1 FROM bookings WHERE id = ? LIMIT 1");
    do {
        $bookingId = 'TG-' . random_int(100000, 999999);
        $exists->execute([$bookingId]);
    } while ($exists->fetchColumn());

    $res = LiteApiFlights::book($prebookId, $bookingId);
    if (empty($res['success'])) liteapiRespond($res);
    $b = $res['booking'];
    LiteApiFlights::forgetPrebook($prebookId);

    $j = (array)$pb['journey'];
    $segs = (array)($j['segments'] ?? []);
    $c = (array)$pb['contact'];
    $price = $b['price'] > 0 ? $b['price'] : (float)$pb['price'];
    $currency = $b['price'] > 0 ? $b['currency'] : (string)$pb['currency'];
    $totalInr = hotelbedsToInr($price, $currency);
    $out = array_values(array_filter($segs, function ($s) { return $s['direction'] === 'OUTBOUND'; })) ?: $segs;
    $in = array_values(array_filter($segs, function ($s) { return $s['direction'] === 'INBOUND'; }));
    $o1 = $out[0]; $oN = $out[count($out) - 1];
    $route = LiteApiFlights::route($segs);
    $itemName = trim(($o1['airline'] ?: 'Flight') . ' ' . $o1['flight_no']) . ' · ' . $route;
    $types = array_count_values(array_column((array)$pb['passengers'], 'type'));
    $env = LiteApiService::environment();
    $custom = [
        'supplier' => 'nuitee',
        'product' => 'flight',
        'environment' => $env,
        'nu_reference' => $b['reference'],
        'nu_booking_ref' => $b['booking_ref'],
        'nu_status' => $b['status'],
        'nu_payment_status' => $b['payment_status'],
        'pnr' => $b['pnr'],
        'ticket_limit' => $b['ticket_limit'],
        'nu_price' => $price,
        'nu_fare_amount' => $b['fare_amount'],
        'nu_extras_amount' => $b['extras_amount'],
        'nu_currency' => $currency,
        'route' => $route,
        'segments' => $segs,
        'fare_family' => $j['fare_family'] ?? '',
        'checked_kg' => $j['checked_kg'] ?? 0,
        'cabin_kg' => $j['cabin_kg'] ?? 0,
        'refundable' => !empty($j['refundable']),
        'terms' => $j['terms'] ?? [],
        'adults' => (int)($types['ADT'] ?? 0),
        'children' => (int)($types['CHD'] ?? 0),
        'infants' => (int)($types['INF'] ?? 0),
        'num_guests' => count((array)$pb['passengers']),
        'passengers' => $pb['passengers'],
        'extras' => $pb['selection'] ?? [],
    ];
    $channel = $env === 'live' ? 'nuitee_flight' : 'nuitee_flight_test';
    $lastSeg = $in ? $in[count($in) - 1] : $oN;

    try {
        $stmt = $pdo->prepare("INSERT INTO bookings
            (id, name, phone, email, pickup_loc, drop_loc, pickup_date, pickup_time, drop_date, drop_time,
             item_id, item_name, booking_days, total_amount, amount_paid, remaining_amount, total_paid,
             status, payment_status, payment_method, customizations, created_at, type, booking_channel, customer_price,
             payment_reference, customer_payment_utr, payment_verification_status, vendor_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0,
                    'Pending', 'Pending Verification', 'Static QR (UPI)', ?, ?, 'flight', ?, ?,
                    ?, ?, 'Pending Verification', 'nuitee')");
        $stmt->execute([
            $bookingId, trim(($c['first_name'] ?? '') . ' ' . ($c['last_name'] ?? '')), (string)($c['phone'] ?? ''), (string)($c['email'] ?? ''),
            $o1['from'], $oN['to'],
            substr((string)$o1['depart'], 0, 10), substr((string)$o1['depart'], 11, 5),
            substr((string)$lastSeg['arrive'], 0, 10), substr((string)$lastSeg['arrive'], 11, 5),
            'nuf-' . preg_replace('/[^A-Z0-9]/', '', strtoupper((string)$o1['flight_no'])), $itemName,
            $totalInr, $totalInr,
            json_encode($custom, JSON_UNESCAPED_UNICODE), date('Y-m-d H:i:s'), $channel, $totalInr,
            $utr, $utr,
        ]);
        if (is_file(__DIR__ . '/sales_online.php')) {
            require_once __DIR__ . '/sales_online.php';
            wgOnlineTagBooking($pdo, (string)$bookingId, $p, 'Online');
        }
    } catch (Throwable $e) {
        error_log('[Nuitee flight] booking ' . $b['reference'] . ' made but local save failed: ' . $e->getMessage());
        liteapiRespond(['success' => true, 'saved' => false, 'booking_id' => null,
            'warning' => 'Booked with Nuitee but could not be saved here. Nuitee reference: ' . $b['booking_ref'] . '. Please contact WOW GOA.',
            'booking' => $b + ['route' => $route], 'total_inr' => $totalInr]);
    }

    $emailResult = null;
    if (function_exists('dispatchBookingVoucherEmail')) {
        try { $emailResult = dispatchBookingVoucherEmail($pdo, $bookingId); }
        catch (Throwable $e) { $emailResult = ['success' => false]; }
    }
    liteapiRespond([
        'success' => true,
        'saved' => true,
        'booking_id' => $bookingId,
        'booking' => $b + ['route' => $route],
        'total_inr' => $totalInr,
        'extras' => $pb['selection'] ?? [],
        'payment' => ['method' => 'Static QR (UPI)', 'utr' => $utr, 'status' => 'Pending Verification'],
        'voucher_email' => $emailResult === null ? 'not_sent' : (!empty($emailResult['success']) ? 'sent' : 'failed'),
    ]);
}

function liteapiFlightCancel(PDO $pdo, array $p): void
{
    $bookingId = trim((string)($p['booking_id'] ?? ''));
    $reference = trim((string)($p['reference'] ?? ''));
    $stmt = $pdo->prepare("SELECT id, customizations, status FROM bookings WHERE id = ? AND booking_channel IN ('nuitee_flight_test', 'nuitee_flight') LIMIT 1");
    $stmt->execute([$bookingId]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    $custom = $row ? json_decode((string)$row['customizations'], true) : null;
    if (!$row || !is_array($custom) || $reference === '' || !hash_equals((string)($custom['nu_reference'] ?? ''), $reference)) {
        liteapiRespond(['success' => false, 'error' => 'Booking not found.', 'http_code' => 404]);
    }
    if (stripos((string)$row['status'], 'cancel') !== false) {
        liteapiRespond(['success' => true, 'already_cancelled' => true, 'booking_id' => $bookingId, 'cancel' => ['status' => 'CANCELLED', 'final' => true]]);
    }
    $res = LiteApiFlights::cancel($reference);
    if (empty($res['success'])) liteapiRespond($res);
    $c = $res['cancel'];
    $custom['nu_status'] = $c['status'];
    $custom['nu_refund_amount'] = $c['refund_amount'];
    $custom['nu_cancellation_fee'] = $c['cancellation_fee'];
    if ($c['final']) {
        $pdo->prepare("UPDATE bookings SET status = 'Cancelled', cancellation_status = 'Cancelled', cancellation_requested_at = ?, customizations = ? WHERE id = ?")
            ->execute([date('Y-m-d H:i:s'), json_encode($custom, JSON_UNESCAPED_UNICODE), $bookingId]);
    } else {
        // Accepted by Nuitee, waiting for the airline: keep the booking, record the request.
        $custom['nu_cancel_requested_at'] = date('Y-m-d H:i:s');
        $pdo->prepare("UPDATE bookings SET cancellation_status = 'Requested', cancellation_requested_at = ?, customizations = ? WHERE id = ?")
            ->execute([date('Y-m-d H:i:s'), json_encode($custom, JSON_UNESCAPED_UNICODE), $bookingId]);
    }
    liteapiRespond(['success' => true, 'booking_id' => $bookingId, 'cancel' => $c]);
}
