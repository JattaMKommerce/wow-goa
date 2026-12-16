<?php
/**
 * hotelbeds_actions.php
 * POST actions for the Hotelbeds test booking flow (included from api.php).
 *
 *   action=hotelbeds_status                                   -> is it configured, requests used today
 *   action=hotelbeds_search    checkin, checkout, adults, rooms
 *   action=hotelbeds_checkrate rate_key
 *   action=hotelbeds_payment_info                             -> WOW GOA UPI ID for the static QR
 *   action=hotelbeds_book      rate_key, first_name, last_name, phone, email, adults, rooms, remark, utr
 *   action=hotelbeds_cancel    booking_id, reference
 *
 * A confirmed booking is saved in the normal `bookings` table (type=hotel,
 * booking_channel=hotelbeds_test) and the usual voucher email + PDF is sent.
 *
 * Payment: Static QR (UPI). The customer pays WOW GOA's UPI ID and enters the UTR; the booking
 * is saved as status=Pending / payment 'Pending Verification' until an admin approves the UTR
 * (same as the site's other Static QR bookings). Note: Hotelbeds is booked BEFORE the UTR is
 * verified, so a fake UTR still creates a supplier booking - fine for testing, not for live.
 */
require_once __DIR__ . '/HotelbedsService.php';

function hotelbedsRespond(array $res): void {
    if (empty($res['success'])) http_response_code((int)($res['http_code'] ?? 500));
    unset($res['http_code']);
    echo json_encode($res);
    exit();
}

function hotelbedsHandleAction(PDO $pdo, string $action, array $payload): void {
    if ($action === 'hotelbeds_status') {
        hotelbedsRespond(HotelbedsService::status());
    }

    if ($action === 'hotelbeds_search') {
        $res = HotelbedsService::search(
            (string)($payload['checkin'] ?? ''),
            (string)($payload['checkout'] ?? ''),
            (int)($payload['adults'] ?? 2),
            (int)($payload['rooms'] ?? 1)
        );
        if (!empty($res['success'])) {
            // Photos/address for the website cards (1 cached Content API call, best effort).
            $content = !empty($payload['with_content'])
                ? HotelbedsService::content(array_column($res['hotels'], 'code'))
                : [];
            foreach ($res['hotels'] as &$h) {
                $cur = (string)$h['currency'];
                $h['min_rate_inr'] = $h['min_rate'] !== null ? hotelbedsToInr((float)$h['min_rate'], $cur) : null;
                foreach ($h['rooms'] as &$r) {
                    foreach ($r['rates'] as &$rt) {
                        $rt['net_inr'] = $rt['net'] !== null ? hotelbedsToInr((float)$rt['net'], $cur) : null;
                    }
                    unset($rt);
                }
                unset($r);
                $c = $content[$h['code']] ?? null;
                $h['images'] = $c['images'] ?? [];
                $h['address'] = $c['address'] ?? '';
                $h['description'] = $c['description'] ?? '';
            }
            unset($h);
        }
        hotelbedsRespond($res);
    }

    if ($action === 'hotelbeds_payment_info') {
        $upi = hotelbedsPlatformUpi($pdo);
        hotelbedsRespond($upi
            ? ['success' => true] + $upi
            : ['success' => false, 'error' => 'WOW GOA UPI payment is not set up. Add an active "UPI" gateway in Super Admin > Payment Gateways.', 'http_code' => 503]);
    }

    if ($action === 'hotelbeds_checkrate') {
        $res = HotelbedsService::checkRate((string)($payload['rate_key'] ?? ''));
        if (!empty($res['success'])) {
            $res['total_inr'] = hotelbedsToInr((float)$res['total_net'], (string)$res['currency']);
        }
        hotelbedsRespond($res);
    }

    if ($action === 'hotelbeds_book') {
        $phone = preg_replace('/\D/', '', (string)($payload['phone'] ?? ''));
        $email = trim((string)($payload['email'] ?? ''));
        if (strlen($phone) < 10 || strlen($phone) > 15) {
            hotelbedsRespond(['success' => false, 'error' => 'Please enter a valid mobile number.', 'http_code' => 400]);
        }
        if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            hotelbedsRespond(['success' => false, 'error' => 'Please enter a valid email address.', 'http_code' => 400]);
        }
        $utr = strtoupper(preg_replace('/\s+/', '', (string)($payload['utr'] ?? '')));
        if (!preg_match('/^[A-Z0-9]{6,22}$/', $utr)) {
            hotelbedsRespond(['success' => false, 'error' => 'Please pay with the UPI QR and enter the 12-digit UTR / transaction reference.', 'http_code' => 400]);
        }
        $dupe = $pdo->prepare("SELECT id FROM bookings WHERE payment_reference = ? OR customer_payment_utr = ? LIMIT 1");
        $dupe->execute([$utr, $utr]);
        if ($dupe->fetchColumn()) {
            hotelbedsRespond(['success' => false, 'error' => 'This UTR has already been used for another booking.', 'http_code' => 409]);
        }
        if (!hotelbedsPlatformUpi($pdo)) {
            hotelbedsRespond(['success' => false, 'error' => 'WOW GOA UPI payment is not set up.', 'http_code' => 503]);
        }

        // Our booking ID doubles as the Hotelbeds clientReference (max 20 chars).
        $exists = $pdo->prepare("SELECT 1 FROM bookings WHERE id = ? LIMIT 1");
        do {
            $bookingId = 'TG-' . random_int(100000, 999999);
            $exists->execute([$bookingId]);
        } while ($exists->fetchColumn());

        $adults = (int)($payload['adults'] ?? 2);
        $rooms = (int)($payload['rooms'] ?? 1);
        $res = HotelbedsService::book(
            (string)($payload['rate_key'] ?? ''),
            ['first_name' => $payload['first_name'] ?? '', 'last_name' => $payload['last_name'] ?? ''],
            $adults, $rooms, $bookingId, (string)($payload['remark'] ?? '')
        );
        if (empty($res['success'])) hotelbedsRespond($res);

        $b = $res['booking'];
        $totalInr = hotelbedsToInr((float)($b['total_net'] ?? 0), (string)$b['currency']);
        $nights = 0;
        if ($b['check_in'] && $b['check_out']) {
            $nights = (int)(new DateTime($b['check_in']))->diff(new DateTime($b['check_out']))->days;
        }
        $roomName = implode(', ', $b['room_names']) ?: 'Room';
        $location = trim(implode(', ', array_filter([$b['zone'], $b['destination']])), ', ') ?: 'Goa';
        $custom = [
            'supplier' => 'hotelbeds',
            'environment' => HotelbedsService::isTestEnvironment() ? 'test' : 'live',
            'hb_reference' => $b['reference'],
            'hb_status' => $b['status'],
            'hb_hotel_code' => $b['hotel_code'],
            'hb_total_net' => $b['total_net'],
            'hb_currency' => $b['currency'],
            'hb_supplier_name' => $b['supplier_name'],
            'hb_supplier_vat' => $b['supplier_vat'],
            'room_name' => $roomName,
            'board' => $b['board'],
            'adults' => $adults,
            'rooms' => $rooms,
            'category' => $b['category'],
            'cancellation' => $b['cancellation'],
        ];
        $guestName = trim(($payload['first_name'] ?? '') . ' ' . ($payload['last_name'] ?? ''));
        $itemName = $b['hotel_name'] . ' — ' . $roomName;

        try {
            $stmt = $pdo->prepare("INSERT INTO bookings
                (id, name, phone, email, pickup_loc, drop_loc, pickup_date, pickup_time, drop_date, drop_time,
                 item_id, item_name, booking_days, total_amount, amount_paid, remaining_amount, total_paid,
                 status, payment_status, payment_method, customizations, created_at, type, hotel_name,
                 check_in_date, check_out_date, meal_plan, booking_channel, customer_price,
                 payment_reference, customer_payment_utr, payment_verification_status, vendor_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, '2:00 PM', ?, '11:00 AM', ?, ?, ?, ?, ?, 0, 0,
                        'Pending', 'Pending Verification', 'Static QR (UPI)', ?, ?, 'hotel', ?, ?, ?, ?, 'hotelbeds_test', ?,
                        ?, ?, 'Pending Verification', 'hotelbeds')");
            $stmt->execute([
                $bookingId, $guestName, $phone, $email, $location, $location, $b['check_in'], $b['check_out'],
                'hb-' . $b['hotel_code'], $itemName, $nights, $totalInr, $totalInr,
                json_encode($custom, JSON_UNESCAPED_UNICODE), date('Y-m-d H:i:s'), $b['hotel_name'],
                $b['check_in'], $b['check_out'], $b['board'], $totalInr,
                $utr, $utr,
            ]);
            // Online Sales: a customer's own booking -> channel Online, utm source, Online Head
            if (is_file(__DIR__ . '/sales_online.php')) {
                require_once __DIR__ . '/sales_online.php';
                wgOnlineTagBooking($pdo, (string)$bookingId, $payload, 'Online');
            }
        } catch (Throwable $e) {
            // Hotelbeds already confirmed: never lose the reference, report it so it can be cancelled.
            error_log('[Hotelbeds] booking ' . $b['reference'] . ' confirmed but local save failed: ' . $e->getMessage());
            hotelbedsRespond(['success' => true, 'booking_id' => null, 'saved' => false,
                'warning' => 'Confirmed with Hotelbeds but could not be saved locally. Reference: ' . $b['reference'],
                'booking' => $b, 'total_inr' => $totalInr]);
        }

        $emailResult = null;
        if ($email !== '' && function_exists('dispatchBookingVoucherEmail')) {
            try {
                $emailResult = dispatchBookingVoucherEmail($pdo, $bookingId);
            } catch (Throwable $e) {
                $emailResult = ['success' => false, 'error' => $e->getMessage()];
            }
        }

        hotelbedsRespond([
            'success' => true,
            'saved' => true,
            'booking_id' => $bookingId,
            'booking' => $b,
            'total_inr' => $totalInr,
            'payment' => ['method' => 'Static QR (UPI)', 'utr' => $utr, 'status' => 'Pending Verification'],
            'voucher_email' => $emailResult === null ? 'not_sent' : (!empty($emailResult['success']) ? 'sent' : 'failed'),
            'environment' => HotelbedsService::isTestEnvironment() ? 'test' : 'live',
        ]);
    }

    if ($action === 'hotelbeds_cancel') {
        $bookingId = trim((string)($payload['booking_id'] ?? ''));
        $reference = trim((string)($payload['reference'] ?? ''));
        // Both our ID and the Hotelbeds reference must match the same saved booking.
        $stmt = $pdo->prepare("SELECT id, customizations, status FROM bookings WHERE id = ? AND booking_channel = 'hotelbeds_test' LIMIT 1");
        $stmt->execute([$bookingId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        $custom = $row ? json_decode((string)$row['customizations'], true) : null;
        if (!$row || !is_array($custom) || ($custom['hb_reference'] ?? '') !== $reference || $reference === '') {
            hotelbedsRespond(['success' => false, 'error' => 'Booking not found.', 'http_code' => 404]);
        }
        if (strcasecmp((string)$row['status'], 'Cancelled') === 0) {
            hotelbedsRespond(['success' => true, 'already_cancelled' => true, 'booking_id' => $bookingId]);
        }

        $res = HotelbedsService::cancel($reference);
        if (empty($res['success'])) hotelbedsRespond($res);

        $custom['hb_status'] = $res['booking']['status'];
        $custom['hb_cancellation_amount'] = $res['booking']['cancellation_amount'];
        $pdo->prepare("UPDATE bookings SET status = 'Cancelled', cancellation_status = 'Cancelled',
                       cancellation_requested_at = ?, customizations = ? WHERE id = ?")
            ->execute([date('Y-m-d H:i:s'), json_encode($custom, JSON_UNESCAPED_UNICODE), $bookingId]);

        hotelbedsRespond(['success' => true, 'booking_id' => $bookingId, 'booking' => $res['booking']]);
    }

    hotelbedsRespond(['success' => false, 'error' => 'Unknown Hotelbeds action.', 'http_code' => 400]);
}

/** WOW GOA's own UPI (active "upi" row in payment_gateways). Only public, non-sensitive fields. */
function hotelbedsPlatformUpi(PDO $pdo): ?array {
    try {
        $row = $pdo->query("SELECT name, config_json, instructions FROM payment_gateways WHERE type = 'upi' AND is_active = 1 ORDER BY id LIMIT 1")->fetch(PDO::FETCH_ASSOC);
    } catch (Throwable $e) {
        return null;
    }
    if (!$row) return null;
    $cfg = json_decode((string)$row['config_json'], true);
    $upiId = is_array($cfg) ? trim((string)($cfg['upi_id'] ?? '')) : '';
    if (!preg_match('/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/', $upiId)) return null;
    $qr = is_array($cfg) ? trim((string)($cfg['qr_image_url'] ?? ($cfg['qr_url'] ?? ''))) : '';
    return [
        'upi_id' => $upiId,
        'account_name' => is_array($cfg) && !empty($cfg['account_name']) ? (string)$cfg['account_name'] : 'WOW GOA',
        'qr_image_url' => preg_match('#^(https?://|/)#i', $qr) ? $qr : '',
        'instructions' => (string)($row['instructions'] ?? ''),
    ];
}

/** Converts a supplier amount to whole rupees using the site's exchange rates (INR base). */
function hotelbedsToInr(float $amount, string $currency): int {
    $currency = strtoupper(trim($currency));
    if ($amount <= 0) return 0;
    if ($currency === '' || $currency === 'INR') return (int)round($amount);
    require_once __DIR__ . '/ExchangeRateService.php';
    $rate = ExchangeRateService::getRate($currency); // 1 INR = $rate units of $currency
    return $rate > 0 ? (int)round($amount / $rate) : (int)round($amount);
}
