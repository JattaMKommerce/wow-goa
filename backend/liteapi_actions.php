<?php
/**
 * liteapi_actions.php
 * Public POST actions for Nuitee (LiteAPI) hotels on the Hotels page (included from api.php).
 *
 *   action=liteapi_status                                        -> { configured }
 *   action=liteapi_search  checkin, checkout, adults             -> Goa hotels with cheapest price
 *   action=liteapi_hotel   hotel_id, [checkin, checkout, adults] -> details (+ rooms and prices)
 *   action=liteapi_ai_search q                                   -> Goa stays matching a description in any language (AI)
 *
 * Experiences = Goa tours & activities (LiteApiExperiences.php), prices in INR with the "activity" markup:
 *   action=liteapi_exp_status                                    -> { enabled } (switched on for our Nuitee key)
 *   action=liteapi_exp_attractions                               -> Goa attractions (Viator): photo, rating, tour count
 *   action=liteapi_exp_tours   q, attraction, category, price_min, price_max, rating_min, duration, free_cancel, pickup, sort, offset, limit
 *   action=liteapi_exp_tour    tour_id                           -> tour page + reviews + open dates + ticket types
 *   action=liteapi_exp_reviews tour_id, offset
 *   action=liteapi_exp_options tour_id, date, people {adult: 2, child: 1} -> options with time slots and group totals
 *   action=liteapi_payment_info                                  -> WOW GOA UPI ID for the static QR
 *   action=liteapi_prebook offer_id                              -> confirmed price for one room
 *   action=liteapi_book    prebook_id, first_name, last_name, phone, email, remark, utr
 *   action=liteapi_cancel  booking_id, reference
 *
 * Flights (LiteApiFlights.php):
 *   action=liteapi_flight_airports q
 *   action=liteapi_flight_search   from, to, date, [return_date], adults, cabin, [child_ages[]], [infant_ages[]], [legs[] multi-city {from,to,date}]
 *   action=liteapi_flight_day_low  from, to, date, cabin, adults, [child_ages[]], [infant_ages[]], [nearby] -> lowest price that day (all / direct), for the month view
 *   action=liteapi_flight_routes   -> popular cities from / to Goa, each with the lowest fare seen in the last 3 hours (if any)
 *   action=liteapi_flight_fares    from, to, cabin, adults, [child_ages[]], [infant_ages[]], [date] -> lowest one-way fare per day seen in the last 3 hours
 *                                  (with date + economy: first fills the 7 days around date from Nuitee's flexible-date matrix)
 *   action=liteapi_flight_verify   offer_id, [leg_dest[]]       -> price re-check, saved for booking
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

/**
 * WOW GOA markup on Nuitee prices, from the admin Markups rules (same resolver as the rest of the site):
 * a rule for vendor "nuitee" + service hotel/flight, else vendor "nuitee" + all, else a global rule; none = no markup.
 */
function liteapiMarkupRule(PDO $pdo, string $service): array
{
    static $cache = [];
    if (isset($cache[$service])) return $cache[$service];
    $rule = ['type' => 'percentage', 'value' => 0.0];
    if (function_exists('resolveServiceMarkupRule')) {
        try {
            $r = resolveServiceMarkupRule($pdo, 'nuitee', $service, 'b2c');
            if ((int)($r['priority'] ?? 5) >= 5) $r = resolveServiceMarkupRule($pdo, 'nuitee', $service . 's', 'b2c');
            $type = strtolower((string)($r['markup_type'] ?? 'percentage'));
            $rule = ['type' => in_array($type, ['percentage', 'percent', '%'], true) ? 'percentage' : 'fixed',
                     'value' => max(0.0, (float)($r['markup_value'] ?? 0))];
        } catch (Throwable $e) {}
    }
    return $cache[$service] = $rule;
}

/** Customer price (INR, whole rupees) for a Nuitee net amount. Add-ons (bags/seats) get the percentage only. */
function liteapiSell(PDO $pdo, string $service, float $netInr, bool $withFixed = true): float
{
    if ($netInr <= 0) return $netInr;
    $r = liteapiMarkupRule($pdo, $service);
    $sell = $r['type'] === 'fixed' ? $netInr + ($withFixed ? $r['value'] : 0) : $netInr * (1 + $r['value'] / 100);
    return (float)ceil($sell);
}

/** Base fare + taxes in the customer's INR price (marked-up price split in the supplier's base : taxes ratio). */
function liteapiFlightSplit(array &$o): void
{
    $base = (float)($o['base'] ?? 0); $tax = (float)($o['taxes'] ?? 0); $price = (float)($o['price'] ?? 0);
    $o['taxes'] = ($base + $tax) > 0 ? round($price * $tax / ($base + $tax)) : 0;
    $o['base'] = $price - $o['taxes'];
}

/** Marks up every 'price' inside the flight extras lists (bags / seats). */
function liteapiSellExtras(PDO $pdo, $node, string $currency)
{
    if (!is_array($node)) return $node;
    foreach ($node as $k => $v) {
        if ($k === 'price' && is_numeric($v)) $node[$k] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$v, $currency), false);
        elseif (is_array($v)) $node[$k] = liteapiSellExtras($pdo, $v, $currency);
    }
    return $node;
}

function liteapiRespond(array $res): void
{
    if (empty($res['success'])) http_response_code((int)($res['http_code'] ?? 500));
    $ctx = $GLOBALS['wg_flight_ctx'] ?? null;
    if (empty($res['success']) && $ctx && (int)($res['http_code'] ?? 500) >= 409 && empty($res['state'])) {
        $GLOBALS['wg_flight_ctx'] = null;
        require_once __DIR__ . '/flight_booking.php';
        wgFlightLogError($ctx['pdo'], 'nuitee', (string)$ctx['action'], (int)($res['http_code'] ?? 500), (string)($res['error'] ?? 'Error'));
    }
    unset($res['http_code'], $res['api_status'], $res['api_code'], $res['api_description']);
    echo json_encode($res);
    exit();
}

/** Children's ages from the request (array or "5,8"), each 0-17, at most 16. */
function liteapiChildAges($v): array
{
    if (is_string($v)) $v = $v === '' ? [] : explode(',', $v);
    $out = [];
    foreach ((array)$v as $a) {
        if (is_numeric($a) && (int)$a >= 0 && (int)$a <= 17) $out[] = (int)$a;
        if (count($out) >= 16) break;
    }
    return $out;
}

function liteapiHandleAction(PDO $pdo, string $action, array $p): void
{
    // Staff-only live booking (LITEAPI_LIVE_BOOKING=staff or dummy): only a logged-in admin / super admin may book.
    if (LiteApiService::environment() === 'live' && in_array(LiteApiService::liveBookingMode(), ['staff', 'dummy'], true) && function_exists('authenticateRequest')) {
        $actor = authenticateRequest($pdo, false);
        $role = is_array($actor) ? strtolower(trim((string)($actor['role'] ?? ''))) : '';
        LiteApiService::setStaffRequest(in_array($role, ['superadmin', 'super_admin', 'admin'], true));
    }
    if ($action === 'liteapi_status') {
        liteapiRespond(LiteApiService::status());
    }
    if ($action === 'liteapi_search') {
        $res = LiteApiService::search(
            (string)($p['checkin'] ?? ''),
            (string)($p['checkout'] ?? ''),
            (int)($p['adults'] ?? 2),
            !empty($p['include_all']),
            (int)($p['rooms'] ?? 1),
            liteapiChildAges($p['children'] ?? [])
        );
        if (!empty($res['success'])) {
            foreach ($res['hotels'] as &$h) {
                if ($h['min_total'] !== null) {
                    $h['min_total'] = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$h['min_total'], (string)$h['currency']));
                    $h['currency'] = 'INR';
                }
                foreach ($h['rooms'] as &$rm) {
                    $rm['total'] = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$rm['total'], (string)$rm['currency']));
                    $rm['currency'] = 'INR';
                }
                unset($rm);
            }
            unset($h);
            $res['cashback_percent'] = 10;
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_hotel') {
        $res = LiteApiService::hotel(
            (string)($p['hotel_id'] ?? ''),
            (string)($p['checkin'] ?? ''),
            (string)($p['checkout'] ?? ''),
            (int)($p['adults'] ?? 2),
            (int)($p['rooms'] ?? 1),
            liteapiChildAges($p['children'] ?? [])
        );
        if (!empty($res['success']) && is_array($res['rooms'] ?? null)) {
            foreach ($res['rooms'] as &$r) {
                if (isset($r['total']) && is_numeric($r['total'])) {
                    $r['total'] = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$r['total'], (string)($r['currency'] ?? 'INR')));
                    $r['currency'] = 'INR';
                }
            }
            unset($r);
            $res['cashback_percent'] = 10;
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_hotel_flex') {
        $res = LiteApiService::flex(
            (string)($p['hotel_id'] ?? ''),
            (string)($p['checkin'] ?? ''),
            (string)($p['checkout'] ?? ''),
            (int)($p['adults'] ?? 2),
            (int)($p['rooms'] ?? 1),
            liteapiChildAges($p['children'] ?? [])
        );
        if (!empty($res['success'])) {
            foreach ($res['days'] as &$d) {
                if ($d['total'] !== null) {
                    $d['total'] = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$d['total'], (string)$d['currency']));
                    $d['currency'] = 'INR';
                }
            }
            unset($d);
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_hotel_card') {
        liteapiRespond(LiteApiService::card((string)($p['hotel_id'] ?? '')));
    }
    if ($action === 'liteapi_hotel_photo_cats') {
        liteapiRespond(LiteApiService::photoCats((string)($p['hotel_id'] ?? '')));
    }
    if (strpos($action, 'liteapi_exp_') === 0) {
        require_once __DIR__ . '/LiteApiExperiences.php';
        // Viator (Goa tours, book + pay on Viator) when its key is set; EXPERIENCES_PROVIDER=nuitee switches back.
        require_once __DIR__ . '/ViatorExperiences.php';
        $provider = strtolower(trim((string)($_ENV['EXPERIENCES_PROVIDER'] ?? getenv('EXPERIENCES_PROVIDER') ?: '')));
        if ($provider !== 'nuitee' && ViatorExperiences::configured()) {
            if ($action === 'liteapi_exp_status') liteapiRespond(ViatorExperiences::status());
            if ($action === 'liteapi_exp_tours') liteapiRespond(ViatorExperiences::tours($p));
            if ($action === 'liteapi_exp_ideas') liteapiRespond(ViatorExperiences::ideas());
            if ($action === 'liteapi_exp_suggest') liteapiRespond(ViatorExperiences::suggest((string)($p['q'] ?? '')));
            if ($action === 'liteapi_exp_attractions') liteapiRespond(ViatorExperiences::attractions());
            if ($action === 'liteapi_exp_tour') liteapiRespond(ViatorExperiences::tour((string)($p['tour_id'] ?? '')));
            if ($action === 'liteapi_exp_reviews') liteapiRespond(ViatorExperiences::reviews((string)($p['tour_id'] ?? ''), (int)($p['offset'] ?? 0)));
            if ($action === 'liteapi_exp_options') {
                $people = $p['people'] ?? [];
                if (is_string($people)) $people = json_decode($people, true) ?: [];
                liteapiRespond(ViatorExperiences::options((string)($p['tour_id'] ?? ''), (string)($p['date'] ?? ''), is_array($people) ? $people : []));
            }
            liteapiRespond(['success' => false, 'error' => 'Unknown action.', 'http_code' => 400]);
        }
        $sell = function (float $amount, string $currency) use ($pdo) { return liteapiSell($pdo, 'activity', hotelbedsToInr($amount, $currency)); };
        if ($action === 'liteapi_exp_status') liteapiRespond(LiteApiExperiences::status());
        if ($action === 'liteapi_exp_tours') liteapiRespond(LiteApiExperiences::tours($p, $sell));
        if ($action === 'liteapi_exp_tour') liteapiRespond(LiteApiExperiences::tour((string)($p['tour_id'] ?? ''), $sell));
        if ($action === 'liteapi_exp_reviews') liteapiRespond(LiteApiExperiences::reviews((string)($p['tour_id'] ?? ''), (int)($p['offset'] ?? 0)));
        if ($action === 'liteapi_exp_options') {
            $people = $p['people'] ?? [];
            if (is_string($people)) $people = json_decode($people, true) ?: [];
            liteapiRespond(LiteApiExperiences::options((string)($p['tour_id'] ?? ''), (string)($p['date'] ?? ''), is_array($people) ? $people : [], $sell));
        }
    }
    if ($action === 'liteapi_ai_search') {
        liteapiRespond(LiteApiService::aiSearch((string)($p['q'] ?? '')));
    }
    if ($action === 'liteapi_voice' || $action === 'liteapi_voice_say') {
        require_once __DIR__ . '/HotelVoiceAI.php';
        liteapiRespond($action === 'liteapi_voice' ? HotelVoiceAI::turn($p) : HotelVoiceAI::say($p));
    }
    if ($action === 'liteapi_hotel_reviews') {
        liteapiRespond(LiteApiService::reviews((string)($p['hotel_id'] ?? '')));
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
            $res['total_inr'] = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$pb['price'], (string)$pb['currency']));
            $res['prebook']['price'] = $res['total_inr'];
            $res['prebook']['currency'] = 'INR';
            $res['prebook']['created'] = null;
            $res['cashback_inr'] = round($res['total_inr'] * 0.10, 2);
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
    if (LiteApiService::isPublicDemo()) $utr = 'DEMO' . strtoupper(bin2hex(random_bytes(5))); // demo: no payment is asked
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
    $netInr = hotelbedsToInr($price, $currency);
    $totalInr = liteapiSell($pdo, 'hotel', $netInr);
    $cashback = round($totalInr * 0.10, 2);
    $nights = ($checkin && $checkout) ? (int)(new DateTime($checkin))->diff(new DateTime($checkout))->days : 0;
    $hotelName = $b['hotel_name'];
    $info = $pb['hotel_id'] !== '' ? LiteApiService::hotel((string)$pb['hotel_id']) : [];
    if ($hotelName === '') $hotelName = (string)($info['hotel']['name'] ?? '');
    $hotelAddress = trim((string)($info['hotel']['address'] ?? ''));
    $hotelName = $hotelName !== '' ? $hotelName : 'Hotel';
    $env = !empty($b['dummy']) ? 'dummy' : LiteApiService::environment();
    $custom = [
        'supplier' => 'nuitee',
        'environment' => $env,
        'nu_reference' => $b['reference'],
        'nu_status' => $b['status'],
        'nu_hotel_id' => $pb['hotel_id'],
        'hotel_address' => $hotelAddress,
        'hotel_location' => $hotelAddress,
        'nu_hotel_confirmation' => $b['hotel_confirmation_code'],
        'nu_price' => $price,
        'nu_currency' => $currency,
        'supplier_cost_inr' => $netInr,
        'markup_inr' => $totalInr - $netInr,
        'room_name' => $pb['room_name'],
        'board' => $pb['board'],
        'adults' => max(1, (int)($pb['adults'] ?? 0) ?: (int)($p['adults'] ?? 2)),
        'rooms' => max(1, (int)($pb['rooms'] ?? 1)),
        'children' => max(0, (int)($pb['children'] ?? 0)),
        'refundable' => $b['refundable'],
        'cancellation' => $b['cancellation'] ?: $pb['cancellation'],
    ];
    $guestName = trim($first . ' ' . $last);
    $itemName = $hotelName . ' — ' . $pb['room_name'];
    $channel = $env === 'live' ? 'nuitee' : 'nuitee_test'; // test + dummy bookings stay out of the live channel

    try {
        $stmt = $pdo->prepare("INSERT INTO bookings
            (id, name, phone, email, pickup_loc, drop_loc, pickup_date, pickup_time, drop_date, drop_time,
             item_id, item_name, booking_days, total_amount, amount_paid, remaining_amount, total_paid,
             status, payment_status, payment_method, customizations, created_at, type, hotel_name,
             check_in_date, check_out_date, meal_plan, booking_channel, customer_price,
             payment_reference, customer_payment_utr, payment_verification_status, vendor_id,
             cashback_earned, cashback_status)
            VALUES (?, ?, ?, ?, 'Goa', 'Goa', ?, '2:00 PM', ?, '11:00 AM', ?, ?, ?, ?, ?, 0, 0,
                    'Pending', 'Pending Verification', 'Static QR (UPI)', ?, ?, 'hotel', ?, ?, ?, ?, ?, ?,
                    ?, ?, 'Pending Verification', 'nuitee', ?, 'Pending')");
        $stmt->execute([
            $bookingId, $guestName, $phone, $email, $checkin, $checkout,
            'nu-' . $pb['hotel_id'], $itemName, $nights, $totalInr, $totalInr,
            json_encode($custom, JSON_UNESCAPED_UNICODE), date('Y-m-d H:i:s'), $hotelName,
            $checkin, $checkout, $pb['board'], $channel, $totalInr,
            $utr, $utr, $cashback,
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
            'booking' => ['price' => $totalInr, 'currency' => 'INR'] + $b + ['room_name' => $pb['room_name'], 'board' => $pb['board'], 'hotel_name' => $hotelName], 'total_inr' => $totalInr]);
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
        'booking' => ['price' => $totalInr, 'currency' => 'INR'] + $b + ['room_name' => $pb['room_name'], 'board' => $pb['board'], 'hotel_name' => $hotelName, 'checkin' => $checkin, 'checkout' => $checkout],
        'total_inr' => $totalInr,
        'cashback_inr' => $cashback,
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
    $GLOBALS['wg_flight_ctx'] = ['pdo' => $pdo, 'action' => $action]; // provider failures go to the admin error list
    if (in_array($action, ['liteapi_flight_pay_order', 'liteapi_flight_pay_verify', 'liteapi_flight_pay_status', 'liteapi_flight_pay_failed',
        'liteapi_flight_booking', 'liteapi_flight_my_bookings', 'liteapi_flight_cancel_quote', 'liteapi_flight_voucher'], true)) {
        require_once __DIR__ . '/flight_booking.php';
        wgFlightHandle($pdo, $action, $p);
    }
    if ($action === 'liteapi_flight_airports') {
        liteapiRespond(LiteApiFlights::airports((string)($p['q'] ?? '')));
    }
    if ($action === 'liteapi_flight_search') {
        $res = LiteApiFlights::search(
            (string)($p['from'] ?? ''), (string)($p['to'] ?? ''), (string)($p['date'] ?? ''),
            (string)($p['return_date'] ?? ''), (int)($p['adults'] ?? 1), (string)($p['cabin'] ?? 'ECONOMY'),
            is_array($p['child_ages'] ?? null) ? $p['child_ages'] : [], is_array($p['infant_ages'] ?? null) ? $p['infant_ages'] : [],
            is_array($p['legs'] ?? null) ? $p['legs'] : []
        );
        if (!empty($res['success'])) {
            foreach ($res['journeys'] as &$j) {
                foreach ($j['offers'] as &$o) {
                    $o['price'] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$o['price'], (string)($o['currency'] ?? 'INR')));
                    $o['currency'] = 'INR';
                    liteapiFlightSplit($o);
                }
                unset($o);
                $j['price'] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$j['price'], (string)($j['currency'] ?? 'INR')));
                $j['currency'] = 'INR';
            }
            unset($j);
            $res['cashback_percent'] = 10;
            // Fare calendar: remember today's lowest price of a one-way search (real prices only).
            if (($res['trip'] ?? '') === 'oneway' && !empty($res['journeys'])) {
                try {
                    $low = min(array_map(function ($j) { return (float)$j['price']; }, $res['journeys']));
                    LiteApiFlights::rememberFare((string)$res['from'], (string)$res['to'], (string)$res['date'], (string)($res['cabin'] ?? 'ECONOMY'),
                        (int)($res['adults'] ?? 1), (int)($res['children'] ?? 0), (int)($res['infants'] ?? 0), $low);
                } catch (Throwable $e) {}
            }
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_flight_fares') {
        $kids = is_array($p['child_ages'] ?? null) ? count($p['child_ages']) : 0;
        $babies = is_array($p['infant_ages'] ?? null) ? count($p['infant_ages']) : 0;
        // date given (economy only): also ask Nuitee's flexible-date matrix for the 7 days around it,
        // turn the prices into customer prices and save them with the searched ones.
        $cabinReq = strtoupper((string)($p['cabin'] ?? 'ECONOMY'));
        $liveOff = false;
        if (!empty($p['date']) && $cabinReq === 'ECONOMY') {
            try {
                $m = LiteApiFlights::fareMatrix((string)($p['from'] ?? ''), (string)($p['to'] ?? ''), (string)$p['date'],
                    (int)($p['adults'] ?? 1), $kids, $babies);
                if (!empty($m['disabled'])) $liveOff = true;
                if (!empty($m['success'])) {
                    foreach ($m['cells'] as $c) {
                        $sell = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$c['price'], (string)$c['currency']));
                        LiteApiFlights::rememberFare((string)$p['from'], (string)$p['to'], $c['date'], 'ECONOMY',
                            (int)($p['adults'] ?? 1), $kids, $babies, $sell, (int)$m['seen_at']);
                    }
                }
            } catch (Throwable $e) {}
        }
        $cal = LiteApiFlights::fareCalendar((string)($p['from'] ?? ''), (string)($p['to'] ?? ''), (string)($p['cabin'] ?? 'ECONOMY'),
            (int)($p['adults'] ?? 1), $kids, $babies);
        if ($liveOff) $cal['live_off'] = true;   // Nuitee has not switched on the flexible-date prices for this account
        liteapiRespond($cal);
    }
    if ($action === 'liteapi_flight_day_low') {
        // Flexible dates (month view): the lowest price of one day, all flights and direct only. One-way.
        // Runs the normal live search (cached 5 minutes) and saves the day's price for the calendars.
        $from = strtoupper(trim((string)($p['from'] ?? ''))); $to = strtoupper(trim((string)($p['to'] ?? '')));
        $date = (string)($p['date'] ?? '');
        $cabin = strtoupper((string)($p['cabin'] ?? 'ECONOMY'));
        $adults = (int)($p['adults'] ?? 1);
        $kids = is_array($p['child_ages'] ?? null) ? $p['child_ages'] : [];
        $babies = is_array($p['infant_ages'] ?? null) ? $p['infant_ages'] : [];
        $routes = [[$from, $to]];
        if (!empty($p['nearby'])) {   // "Add nearby airports": the other Goa airport too
            foreach ([['GOI', 'GOX'], ['GOX', 'GOI']] as [$g, $other]) {
                if ($from === $g && $to !== $other) $routes[] = [$other, $to];
                if ($to === $g && $from !== $other) $routes[] = [$from, $other];
            }
        }
        $low = null; $direct = null; $count = 0; $fail = null; $okAny = false;
        foreach ($routes as [$a, $b]) {
            $res = LiteApiFlights::search($a, $b, $date, '', $adults, $cabin, $kids, $babies);
            if (empty($res['success'])) { $fail = $fail ?: $res; continue; }
            $okAny = true;
            $routeLow = null;
            foreach ($res['journeys'] as $j) {
                $sell = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$j['price'], (string)($j['currency'] ?? 'INR')));
                $stops = max(array_map(function ($l) { return (int)($l['stops'] ?? 0); }, $j['legs'] ?: [['stops' => 0]]));
                $count++;
                if ($routeLow === null || $sell < $routeLow) $routeLow = $sell;
                if ($stops === 0 && ($direct === null || $sell < $direct)) $direct = $sell;
            }
            if ($routeLow !== null) {
                if ($low === null || $routeLow < $low) $low = $routeLow;
                try {
                    LiteApiFlights::rememberFare($a, $b, (string)$res['date'], (string)$res['cabin'], (int)$res['adults'], (int)$res['children'], (int)$res['infants'], $routeLow);
                } catch (Throwable $e) {}
            }
        }
        if (!$okAny) liteapiRespond($fail ?: ['success' => false, 'error' => 'Could not search this day.']);
        liteapiRespond(['success' => true, 'date' => $date, 'price' => $low !== null ? round($low) : null,
            'direct_price' => $direct !== null ? round($direct) : null, 'flights' => $count]);
    }
    if ($action === 'liteapi_flight_routes') {
        liteapiRespond(LiteApiFlights::popularRoutes());   // popular cities from / to Goa, with recent real prices
    }
    if ($action === 'liteapi_flight_verify') {
        $res = LiteApiFlights::verify((string)($p['offer_id'] ?? ''), is_array($p['leg_dest'] ?? null) ? $p['leg_dest'] : []);
        if (!empty($res['success'])) {
            $j = $res['verify']['journey'];
            $res['total_inr'] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$j['price'], (string)$j['currency']));
            $res['verify']['journey']['price'] = $res['total_inr'];
            $res['verify']['journey']['currency'] = 'INR';
            liteapiFlightSplit($res['verify']['journey']);
            $res['cashback_inr'] = round($res['total_inr'] * 0.10, 2);
        }
        liteapiRespond($res);
    }
    if ($action === 'liteapi_flight_prebook') {
        liteapiFlightPrebook($pdo, $p);
    }
    if ($action === 'liteapi_flight_services') {
        $res = LiteApiFlights::attachServices((string)($p['prebook_id'] ?? ''), is_array($p['selections'] ?? null) ? $p['selections'] : []);
        if (!empty($res['success'])) {
            $cur = (string)$res['currency'];
            $res['extras_inr'] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$res['extras_total'], $cur), false);
            $res['total_inr'] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$res['price'] - (float)$res['extras_total'], $cur)) + $res['extras_inr'];
            $res['price'] = $res['total_inr'];
            $res['extras_total'] = $res['extras_inr'];
            $res['currency'] = 'INR';
            $res['selection'] = liteapiSellExtras($pdo, $res['selection'] ?? [], $cur);
            $res['cashback_inr'] = round($res['total_inr'] * 0.10, 2);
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
function liteapiFlightPrebook(PDO $pdo, array $p): void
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
        $cur = (string)$res['prebook']['currency'];
        $res['total_inr'] = liteapiSell($pdo, 'flight', hotelbedsToInr((float)$res['prebook']['price'], $cur));
        $res['prebook']['price'] = $res['total_inr'];
        $res['prebook']['currency'] = 'INR';
        if (isset($res['bags'])) $res['bags'] = liteapiSellExtras($pdo, $res['bags'], $cur);
        if (isset($res['seats'])) $res['seats'] = liteapiSellExtras($pdo, $res['seats'], $cur);
        $res['cashback_inr'] = round($res['total_inr'] * 0.10, 2);
    }
    liteapiRespond($res);
}

/**
 * Demo mode only (LITEAPI_LIVE_BOOKING=demo): a simulated booking with no payment.
 * Every real flight booking goes through flight_booking.php: verified online payment first, then Nuitee.
 */
function liteapiFlightBook(PDO $pdo, array $p): void
{
    $fail = function (string $msg, int $code = 400) { liteapiRespond(['success' => false, 'error' => $msg, 'http_code' => $code]); };
    if (!LiteApiService::bookingAllowed()) $fail('Online booking for these flights is not switched on yet.', 403);
    if (!LiteApiService::isPublicDemo()) $fail('Please pay online to book this flight.', 400);
    require_once __DIR__ . '/flight_booking.php';
    $prebookId = (string)($p['prebook_id'] ?? '');
    $pb = LiteApiFlights::savedPrebook($prebookId);
    if (!$pb) $fail('This fare hold has expired. Please search again.', 409);
    $bookingId = wgFlightNewBookingId($pdo);
    $res = LiteApiFlights::book($prebookId, $bookingId);
    if (empty($res['success'])) liteapiRespond($res);
    LiteApiFlights::forgetPrebook($prebookId);
    $ref = 'DEMO' . strtoupper(bin2hex(random_bytes(5)));
    $saved = wgFlightSaveBooking($pdo, $pb, $res['booking'], $bookingId, [
        'method' => 'Demo (no payment)', 'reference' => $ref, 'payment_status' => 'Not Required', 'verification' => 'Not Required',
    ], $p);
    if (!$saved) $fail('The demo booking could not be saved.', 500);
    $row = wgFlightLoad($pdo, $bookingId);
    liteapiRespond(['success' => true, 'state' => 'booked', 'booking_id' => $bookingId, 'manage_token' => wgFlightManageToken($bookingId),
        'booking' => wgFlightView($pdo, $row), 'demo' => true]);
}

/** Cancel: only the signed-in owner, the confirmation-page link holder, or staff. Follows the airline's rules via Nuitee. */
function liteapiFlightCancel(PDO $pdo, array $p): void
{
    require_once __DIR__ . '/flight_booking.php';
    [$row, $who] = wgFlightRequireAccess($pdo, $p);
    $custom = json_decode((string)$row['customizations'], true) ?: [];
    $bookingId = (string)$row['id'];
    if (stripos((string)$row['status'], 'cancel') !== false) {
        liteapiRespond(['success' => true, 'already_cancelled' => true, 'booking_id' => $bookingId, 'cancel' => ['status' => 'CANCELLED', 'final' => true],
            'booking' => wgFlightView($pdo, $row, $who === 'staff')]);
    }
    $res = LiteApiFlights::cancel((string)($custom['nu_reference'] ?? ''));
    if (empty($res['success'])) liteapiRespond($res);
    $c = $res['cancel'];
    $custom['nu_status'] = $c['status'];
    $custom['nu_refund_amount'] = $c['refund_amount'];
    $custom['nu_cancellation_fee'] = $c['cancellation_fee'];
    $custom['cancelled_by'] = $who;
    $now = date('Y-m-d H:i:s');
    if ($c['final']) {
        $pdo->prepare("UPDATE bookings SET status = 'Cancelled', cancellation_status = 'Cancelled', cancellation_requested_at = ?, customizations = ? WHERE id = ?")
            ->execute([$now, json_encode($custom, JSON_UNESCAPED_UNICODE), $bookingId]);
    } else {
        // Accepted by Nuitee, waiting for the airline: keep the booking, record the request.
        $custom['nu_cancel_requested_at'] = $now;
        $pdo->prepare("UPDATE bookings SET cancellation_status = 'Requested', cancellation_requested_at = ?, customizations = ? WHERE id = ?")
            ->execute([$now, json_encode($custom, JSON_UNESCAPED_UNICODE), $bookingId]);
    }
    if (function_exists('wgBookingActivity') || is_file(__DIR__ . '/booking_vendor_sends.php')) {
        try {
            require_once __DIR__ . '/booking_vendor_sends.php';
            wgBookingActivity($pdo, $who === 'staff' ? 'staff' : 'customer', $bookingId, 'flight_cancel', 'Flight cancellation ' . ($c['final'] ? 'done' : 'requested') . ' (' . $c['status'] . ')');
        } catch (Throwable $e) { /* log only */ }
    }
    $row = wgFlightLoad($pdo, $bookingId);
    liteapiRespond(['success' => true, 'booking_id' => $bookingId, 'cancel' => $c, 'booking' => wgFlightView($pdo, $row, $who === 'staff')]);
}
