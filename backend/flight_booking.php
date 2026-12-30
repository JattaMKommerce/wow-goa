<?php
/**
 * flight_booking.php — Nuitee flight booking with a verified online payment (18 Dec 2026).
 *
 * Rule: a flight is booked with Nuitee ONLY after the payment is verified on this server.
 *   1. liteapi_flight_pay_order   prebook_id, [gst_name, gstin]  -> Razorpay order (amount computed here, never by the browser)
 *   2. browser pays with Razorpay Checkout
 *   3. liteapi_flight_pay_verify  order_id, razorpay_* fields     -> signature + payment checked with Razorpay -> Nuitee book -> booking saved
 *      (razorpay_webhook does the same if the browser closed before step 3)
 *   If Nuitee fails after payment: the payment is refunded in full and nothing is marked confirmed.
 *
 * Razorpay keys: backend .env (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET), or the active
 * "razorpay" gateway in Super Admin > Payment Gateways (key_id, key_secret, webhook_secret). Secrets never leave the server.
 * Local only (php -S) with simulated Nuitee bookings and no Razorpay keys: a "local test payment" replaces Razorpay.
 *
 * Also here: booking view / status refresh / cancel quote for the customer (owner) and staff,
 * customer "my flights", admin list + revenue + payment issues + provider errors, admin refund, itinerary PDF.
 */

require_once __DIR__ . '/LiteApiFlights.php';

const WG_FLIGHT_CHANNELS = ['nuitee_flight', 'nuitee_flight_test'];

// ── tables ────────────────────────────────────────────────────────────────

function wgFlightEnsureTables(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS payment_orders (
        id VARCHAR(40) PRIMARY KEY,
        provider VARCHAR(20) NOT NULL,
        provider_order_id VARCHAR(64) DEFAULT NULL,
        product VARCHAR(20) NOT NULL,
        prebook_id VARCHAR(100) DEFAULT NULL,
        booking_id VARCHAR(40) DEFAULT NULL,
        amount DECIMAL(12,2) NOT NULL,
        currency VARCHAR(3) NOT NULL,
        status VARCHAR(30) NOT NULL,
        payment_id VARCHAR(64) DEFAULT NULL,
        refund_id VARCHAR(64) DEFAULT NULL,
        refund_amount DECIMAL(12,2) DEFAULT NULL,
        contact_json TEXT,
        last_error TEXT,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS provider_errors (
        id VARCHAR(40) PRIMARY KEY,
        provider VARCHAR(20) NOT NULL,
        action VARCHAR(60) NOT NULL,
        http_code INT DEFAULT NULL,
        message TEXT,
        created_at VARCHAR(19) NOT NULL
    )$tail");
    // Searchable PNR + supplier reference on bookings (the full details stay in customizations).
    foreach (['pnr' => 'VARCHAR(60)', 'supplier_reference' => 'VARCHAR(80)'] as $col => $type) {
        try { $pdo->query("SELECT $col FROM bookings LIMIT 0"); }
        catch (Throwable $e) {
            try { $pdo->exec("ALTER TABLE bookings ADD COLUMN $col $type DEFAULT NULL"); } catch (Throwable $e2) { error_log('[flight] add column ' . $col . ' failed'); }
        }
    }
}

function wgFlightNow(): string { return date('Y-m-d H:i:s'); }

/** Provider failures shown to staff in the admin "Provider errors" list. Never stores keys or card data. */
function wgFlightLogError(PDO $pdo, string $provider, string $action, int $code, string $message): void
{
    try {
        wgFlightEnsureTables($pdo);
        $pdo->prepare('INSERT INTO provider_errors (id, provider, action, http_code, message, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute(['pe-' . bin2hex(random_bytes(8)), $provider, substr($action, 0, 60), $code, mb_substr($message, 0, 500), wgFlightNow()]);
    } catch (Throwable $e) {
        error_log('[flight] provider error log failed');
    }
}

// ── Razorpay ──────────────────────────────────────────────────────────────

function wgEnvValue(string $k): string
{
    $v = $_ENV[$k] ?? getenv($k);
    return is_string($v) ? trim($v) : '';
}

/** Keys from .env, else the active Razorpay gateway set up by Super Admin. Null when not set up. */
function wgRazorpayConfig(PDO $pdo): ?array
{
    static $cache = false;
    if ($cache !== false) return $cache;
    $id = wgEnvValue('RAZORPAY_KEY_ID'); $secret = wgEnvValue('RAZORPAY_KEY_SECRET'); $hook = wgEnvValue('RAZORPAY_WEBHOOK_SECRET');
    if ($id === '' || $secret === '') {
        try {
            $st = $pdo->query("SELECT config_json FROM payment_gateways WHERE LOWER(type) = 'razorpay' AND is_active = 1 ORDER BY created_at DESC LIMIT 1");
            $cfg = $st ? json_decode((string)$st->fetchColumn(), true) : null;
            if (is_array($cfg)) {
                $id = trim((string)($cfg['key_id'] ?? '')); $secret = trim((string)($cfg['key_secret'] ?? ''));
                if ($hook === '') $hook = trim((string)($cfg['webhook_secret'] ?? ''));
            }
        } catch (Throwable $e) { /* table missing: not set up */ }
    }
    $cache = ($id !== '' && $secret !== '' && preg_match('/^rzp_(test|live)_[A-Za-z0-9]+$/', $id)) ? ['key_id' => $id, 'key_secret' => $secret, 'webhook_secret' => $hook] : null;
    return $cache;
}

function wgRazorpayCall(array $cfg, string $method, string $path, ?array $body = null): array
{
    $ch = curl_init('https://api.razorpay.com/v1' . $path);
    $opts = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_USERPWD => $cfg['key_id'] . ':' . $cfg['key_secret'],
        CURLOPT_TIMEOUT => 30,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
    ];
    if ($body !== null) $opts[CURLOPT_POSTFIELDS] = json_encode($body);
    curl_setopt_array($ch, $opts);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    $json = is_string($raw) ? json_decode($raw, true) : null;
    $ok = $code >= 200 && $code < 300 && is_array($json);
    $msg = $ok ? '' : ((string)($json['error']['description'] ?? '') ?: ($err !== '' ? 'Network error' : 'HTTP ' . $code));
    return ['ok' => $ok, 'code' => $code, 'json' => is_array($json) ? $json : [], 'error' => $msg];
}

/** Local machine only: simulated Nuitee bookings and no Razorpay keys -> a test payment button. Never on the live server. */
function wgFlightLocalTestPay(PDO $pdo): bool
{
    return PHP_SAPI === 'cli-server'
        && (LiteApiService::isDummy() || LiteApiService::environment() === 'test')
        && wgRazorpayConfig($pdo) === null;
}

// ── shared money / save ───────────────────────────────────────────────────

/** Customer price of a held fare (+ extras), the same sums as shown on the checkout. */
function wgFlightTotals(PDO $pdo, array $pb): array
{
    $cur = (string)($pb['currency'] ?? 'INR');
    $netInr = hotelbedsToInr((float)$pb['price'], $cur);
    $extrasNetInr = hotelbedsToInr(max(0.0, (float)$pb['price'] - (float)($pb['base_price'] ?? $pb['price'])), $cur);
    $fareInr = liteapiSell($pdo, 'flight', max(0, $netInr - $extrasNetInr));
    $extrasInr = liteapiSell($pdo, 'flight', $extrasNetInr, false);
    // Base fare / taxes split of the chosen offer (shown in the price summary), scaled to the customer fare.
    $j = (array)($pb['journey'] ?? []);
    $base = (float)($j['base'] ?? 0); $taxes = (float)($j['taxes'] ?? 0);
    $taxInr = ($base + $taxes) > 0 ? round($fareInr * $taxes / ($base + $taxes)) : 0;
    return [
        'total_inr' => $fareInr + $extrasInr,
        'fare_inr' => $fareInr,
        'base_inr' => $fareInr - $taxInr,
        'taxes_inr' => $taxInr,
        'extras_inr' => $extrasInr,
        'net_inr' => $netInr,
    ];
}

function wgFlightOurStatus(string $nu): string
{
    $nu = strtoupper($nu);
    if (strpos($nu, 'CANCEL') === 0) return 'Cancelled';
    if (in_array($nu, ['CONFIRMED', 'BOOKED', 'TICKETED'], true)) return 'Confirmed';
    return 'Pending'; // CREATED / PENDING_CONFIRMATION: paid, waiting for the airline
}

function wgFlightNewBookingId(PDO $pdo): string
{
    wgFlightEnsureTables($pdo);
    $a = $pdo->prepare('SELECT 1 FROM bookings WHERE id = ? LIMIT 1');
    $b = $pdo->prepare('SELECT 1 FROM payment_orders WHERE booking_id = ? LIMIT 1');
    do {
        $id = 'TG-' . random_int(100000, 999999);
        $a->execute([$id]); $b->execute([$id]);
    } while ($a->fetchColumn() || $b->fetchColumn());
    return $id;
}

/**
 * Saves a Nuitee flight booking in `bookings`. $pay: method, reference, payment_status, verification, amount_paid (INR), gst.
 * Returns the booking id, or null if the save failed (the Nuitee reference is then logged so it is never lost).
 */
function wgFlightSaveBooking(PDO $pdo, array $pb, array $b, string $bookingId, array $pay, array $p): ?string
{
    wgFlightEnsureTables($pdo);
    $j = (array)$pb['journey'];
    $segs = (array)($j['segments'] ?? []);
    $c = (array)$pb['contact'];
    $price = $b['price'] > 0 ? (float)$b['price'] : (float)$pb['price'];
    $currency = $b['price'] > 0 ? (string)$b['currency'] : (string)$pb['currency'];
    $tot = wgFlightTotals($pdo, $pb);
    $totalInr = isset($pay['amount_paid']) ? (float)$pay['amount_paid'] : (float)$tot['total_inr'];
    $netInr = hotelbedsToInr($price, $currency);
    $cashback = round($totalInr * 0.10, 2);
    $out = array_values(array_filter($segs, function ($s) { return ($s['direction'] ?? '') !== 'INBOUND'; })) ?: $segs;
    $in = array_values(array_filter($segs, function ($s) { return ($s['direction'] ?? '') === 'INBOUND'; }));
    $o1 = $out[0]; $oN = $out[count($out) - 1];
    $lastSeg = $in ? $in[count($in) - 1] : $oN;
    $route = LiteApiFlights::route($segs);
    $itemName = trim(($o1['airline'] ?: 'Flight') . ' ' . $o1['flight_no']) . ' · ' . $route;
    $types = array_count_values(array_column((array)$pb['passengers'], 'type'));
    $env = !empty($b['dummy']) ? 'dummy' : LiteApiService::environment();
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
        'supplier_cost_inr' => $netInr,
        'markup_inr' => $totalInr - $netInr,
        'extras_inr' => $tot['extras_inr'],
        'base_inr' => $tot['base_inr'],
        'taxes_inr' => $tot['taxes_inr'],
        'route' => $route,
        'segments' => $segs,
        'fare_family' => $j['fare_family'] ?? '',
        'checked_kg' => $j['checked_kg'] ?? 0,
        'cabin_kg' => $j['cabin_kg'] ?? 0,
        'refundable' => !empty($j['refundable']),
        'changeable' => !empty($j['changeable']),
        'terms' => $j['terms'] ?? [],
        'adults' => (int)($types['ADT'] ?? 0),
        'children' => (int)($types['CHD'] ?? 0),
        'infants' => (int)($types['INF'] ?? 0),
        'num_guests' => count((array)$pb['passengers']),
        'passengers' => $pb['passengers'],
        'extras' => $pb['selection'] ?? [],
        'payment_order_id' => $pay['order_id'] ?? null,
        'gst' => $pay['gst'] ?? null,
    ];
    $channel = $env === 'live' ? 'nuitee_flight' : 'nuitee_flight_test'; // test + dummy bookings stay out of the live channel
    $status = wgFlightOurStatus((string)$b['status']);
    try {
        $stmt = $pdo->prepare("INSERT INTO bookings
            (id, name, phone, email, pickup_loc, drop_loc, pickup_date, pickup_time, drop_date, drop_time,
             item_id, item_name, booking_days, total_amount, amount_paid, remaining_amount, total_paid,
             status, payment_status, payment_method, customizations, created_at, type, booking_channel, customer_price,
             payment_reference, customer_payment_utr, payment_verification_status, vendor_id,
             cashback_earned, cashback_status, pnr, supplier_reference)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?,
                    ?, ?, ?, ?, ?, 'flight', ?, ?,
                    ?, ?, ?, 'nuitee', ?, 'Pending', ?, ?)");
        $paid = $pay['payment_status'] === 'Paid' ? $totalInr : 0;
        $stmt->execute([
            $bookingId, trim(($c['first_name'] ?? '') . ' ' . ($c['last_name'] ?? '')), (string)($c['phone'] ?? ''), (string)($c['email'] ?? ''),
            $o1['from'], $oN['to'],
            substr((string)$o1['depart'], 0, 10), substr((string)$o1['depart'], 11, 5),
            substr((string)$lastSeg['arrive'], 0, 10), substr((string)$lastSeg['arrive'], 11, 5),
            'nuf-' . preg_replace('/[^A-Z0-9]/', '', strtoupper((string)$o1['flight_no'])), $itemName,
            $totalInr, $paid, $paid,
            $status, $pay['payment_status'], $pay['method'], json_encode($custom, JSON_UNESCAPED_UNICODE), wgFlightNow(), $channel, $totalInr,
            $pay['reference'], $pay['reference'], $pay['verification'], $cashback,
            $b['pnr'] !== '' ? substr($b['pnr'], 0, 60) : null, substr((string)$b['reference'], 0, 80),
        ]);
        if (is_file(__DIR__ . '/sales_online.php')) {
            require_once __DIR__ . '/sales_online.php';
            wgOnlineTagBooking($pdo, $bookingId, $p, 'Online');
        }
    } catch (Throwable $e) {
        error_log('[Nuitee flight] booking ' . $b['reference'] . ' made but local save failed: ' . $e->getMessage());
        wgFlightLogError($pdo, 'wowgoa', 'save_booking', 500, 'Nuitee booking ' . $b['reference'] . ' made but not saved: ' . $e->getMessage());
        return null;
    }
    if (function_exists('dispatchBookingVoucherEmail')) {
        try { dispatchBookingVoucherEmail($pdo, $bookingId); } catch (Throwable $e) { /* the booking stays saved */ }
    }
    return $bookingId;
}

// ── access ────────────────────────────────────────────────────────────────

function wgFlightManageToken(string $bookingId): string
{
    $secret = function_exists('wgAuthSecret') ? wgAuthSecret() : null;
    return $secret ? substr(hash_hmac('sha256', 'flight-manage|' . $bookingId, $secret), 0, 40) : '';
}

function wgFlightLoad(PDO $pdo, string $bookingId): ?array
{
    $bookingId = trim(ltrim($bookingId, '#'));
    if ($bookingId === '' || strlen($bookingId) > 40) return null;
    $st = $pdo->prepare("SELECT * FROM bookings WHERE id = ? AND booking_channel IN ('nuitee_flight', 'nuitee_flight_test') LIMIT 1");
    $st->execute([$bookingId]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

/** 'staff' | 'owner' | '' — owner = signed-in customer with the booking's phone / email, or the manage token from the confirmation page. */
function wgFlightAccess(PDO $pdo, array $row, array $p): string
{
    $actor = authenticateRequest($pdo, false);
    if ($actor && wgIsStaff($actor)) return 'staff';
    if ($actor) {
        require_once __DIR__ . '/VoucherData.php';
        if (voucherUserCanSeeBooking($actor, $row)) return 'owner';
    }
    $tok = (string)($p['manage_token'] ?? '');
    $want = wgFlightManageToken((string)$row['id']);
    if ($tok !== '' && $want !== '' && hash_equals($want, $tok)) return 'owner';
    return '';
}

function wgFlightRequireAccess(PDO $pdo, array $p, bool $staffOnly = false): array
{
    $row = wgFlightLoad($pdo, (string)($p['booking_id'] ?? ''));
    $who = $row ? wgFlightAccess($pdo, $row, $p) : '';
    if (!$row || $who === '' || ($staffOnly && $who !== 'staff')) liteapiRespond(['success' => false, 'error' => 'Booking not found.', 'http_code' => 404]);
    return [$row, $who];
}

// ── views ─────────────────────────────────────────────────────────────────

/** What the customer (and staff) see of a flight booking. No passport numbers or birth dates are stored. */
function wgFlightView(PDO $pdo, array $row, bool $staff = false): array
{
    $c = json_decode((string)$row['customizations'], true) ?: [];
    $segs = (array)($c['segments'] ?? []);
    $depart = $segs ? (string)$segs[0]['depart'] : (string)$row['pickup_date'];
    $cancelled = stripos((string)$row['status'], 'cancel') !== false;
    $past = $depart !== '' && strtotime(substr($depart, 0, 16)) < time();
    $order = null;
    if (!empty($c['payment_order_id'])) {
        $st = $pdo->prepare('SELECT provider, status, refund_id, refund_amount FROM payment_orders WHERE id = ?');
        $st->execute([$c['payment_order_id']]);
        $order = $st->fetch(PDO::FETCH_ASSOC) ?: null;
    }
    $refund = null;
    if (!empty($c['customer_refund'])) $refund = $c['customer_refund'];
    elseif ($order && $order['refund_id']) $refund = ['status' => $order['status'] === 'refunded' ? 'Refunded' : 'Refund started', 'amount' => (float)$order['refund_amount'], 'reference' => $order['refund_id']];
    elseif (isset($c['nu_refund_amount']) && $c['nu_refund_amount'] !== null && $cancelled) $refund = ['status' => 'Refund due', 'amount' => null, 'reference' => ''];
    $v = [
        'booking_id' => $row['id'],
        'status' => $row['status'],
        'nu_status' => $c['nu_status'] ?? '',
        'environment' => $c['environment'] ?? '',
        'pnr' => $c['pnr'] ?? ($row['pnr'] ?? ''),
        'booking_ref' => $c['nu_booking_ref'] ?? '',
        'ticket_limit' => $c['ticket_limit'] ?? '',
        'ticketed_at' => $c['ticketed_at'] ?? '',
        'route' => $c['route'] ?? $row['item_name'],
        'segments' => $segs,
        'passengers' => array_map(function ($x) { return ['type' => $x['type'] ?? 'ADT', 'title' => $x['title'] ?? '', 'first_name' => $x['first_name'] ?? '', 'last_name' => $x['last_name'] ?? '']; }, (array)($c['passengers'] ?? [])),
        'extras' => (array)($c['extras'] ?? []),
        'fare_family' => $c['fare_family'] ?? '',
        'checked_kg' => (float)($c['checked_kg'] ?? 0),
        'cabin_kg' => (float)($c['cabin_kg'] ?? 0),
        'refundable' => !empty($c['refundable']),
        'changeable' => !empty($c['changeable']),
        'terms' => (array)($c['terms'] ?? []),
        'total_inr' => (float)$row['total_amount'],
        'base_inr' => isset($c['base_inr']) ? (float)$c['base_inr'] : null,
        'taxes_inr' => isset($c['taxes_inr']) ? (float)$c['taxes_inr'] : null,
        'extras_inr' => (float)($c['extras_inr'] ?? 0),
        'payment' => ['method' => $row['payment_method'], 'status' => $row['payment_status'], 'reference' => (string)$row['payment_reference']],
        'contact' => ['name' => $row['name'], 'email' => $row['email'], 'phone' => $row['phone']],
        'gst' => $c['gst'] ?? null,
        'created_at' => $row['created_at'],
        'depart' => $depart,
        'upcoming' => !$past && !$cancelled,
        'cancellation' => [
            'status' => $row['cancellation_status'] ?? '',
            'requested_at' => $row['cancellation_requested_at'] ?? '',
            'refund_amount' => $c['nu_refund_amount'] ?? null,
            'fee' => $c['nu_cancellation_fee'] ?? null,
        ],
        'refund' => $refund,
        'can_cancel' => !$cancelled && !$past && stripos((string)($row['cancellation_status'] ?? ''), 'request') === false,
    ];
    if ($staff) {
        $v['supplier_reference'] = $c['nu_reference'] ?? '';
        $v['supplier_cost_inr'] = (float)($c['supplier_cost_inr'] ?? 0);
        $v['markup_inr'] = (float)($c['markup_inr'] ?? 0);
        $v['payment_order'] = $order;
        $v['channel'] = $row['booking_channel'];
    }
    return $v;
}

function wgFlightOrderResult(PDO $pdo, array $order): void
{
    $st = (string)$order['status'];
    if ($st === 'booked' && $order['booking_id']) {
        $row = wgFlightLoad($pdo, (string)$order['booking_id']);
        if ($row) {
            liteapiRespond(['success' => true, 'state' => 'booked', 'booking_id' => $row['id'], 'manage_token' => wgFlightManageToken((string)$row['id']),
                'booking' => wgFlightView($pdo, $row)]);
        }
        liteapiRespond(['success' => false, 'state' => 'saved_failed', 'error' => 'Your payment is received and the flight is booked, but we could not save it here. WOW GOA will contact you. Reference: ' . $order['id'], 'http_code' => 500]);
    }
    if (in_array($st, ['booking_failed', 'refund_initiated', 'refunded', 'refund_failed'], true)) {
        $msg = 'Your payment was received but the airline booking could not be completed, so nothing was booked. ';
        if ($st === 'refund_initiated' || $st === 'refunded') $msg .= 'A full refund of ' . number_format((float)$order['amount'], 0) . ' INR has been started (' . $order['refund_id'] . '). It reaches your account in 5–7 working days.';
        elseif ($order['provider'] === 'local_test') $msg .= '(Local test payment: nothing to refund.)';
        else $msg .= 'WOW GOA will refund you in full. Reference: ' . $order['id'] . '.';
        liteapiRespond(['success' => false, 'state' => $st, 'error' => $msg, 'http_code' => 502]);
    }
    if ($st === 'paid') liteapiRespond(['success' => true, 'state' => 'processing', 'message' => 'Payment received. Booking your flight…']);
    liteapiRespond(['success' => true, 'state' => $st === 'created' ? 'awaiting_payment' : $st]);
}

// ── payment + booking ─────────────────────────────────────────────────────

function wgFlightLoadOrder(PDO $pdo, string $id): ?array
{
    wgFlightEnsureTables($pdo);
    if (!preg_match('/^po_[a-f0-9]{20}$/', $id)) return null;
    $st = $pdo->prepare("SELECT * FROM payment_orders WHERE id = ? AND product = 'flight'");
    $st->execute([$id]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function wgFlightPayOrder(PDO $pdo, array $p): void
{
    $fail = function (string $msg, int $code = 400) { liteapiRespond(['success' => false, 'error' => $msg, 'http_code' => $code]); };
    wgFlightEnsureTables($pdo);
    if (!LiteApiService::bookingAllowed()) $fail('Online booking for these flights is not switched on yet.', 403);
    if (LiteApiService::isPublicDemo()) $fail('Demo mode: no payment is taken.', 400);
    $pb = LiteApiFlights::savedPrebook((string)($p['prebook_id'] ?? ''));
    if (!$pb) $fail('This fare hold has expired. Please search again.', 409);

    $gstName = trim((string)($p['gst_name'] ?? ''));
    $gstin = strtoupper(preg_replace('/\s+/', '', (string)($p['gstin'] ?? '')));
    $gst = null;
    if ($gstin !== '' || $gstName !== '') {
        if (!preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', $gstin)) $fail('Please enter a valid 15-character GSTIN, or leave the GST fields empty.');
        if (mb_strlen($gstName) < 2 || mb_strlen($gstName) > 100) $fail('Please enter the company name for the GST invoice.');
        $gst = ['name' => $gstName, 'gstin' => $gstin];
    }
    $tot = wgFlightTotals($pdo, $pb);
    $amount = (float)$tot['total_inr'];
    if ($amount <= 0) $fail('Could not work out the price. Please search again.', 409);

    // One booking per held fare: an order that already booked (or is booking) is returned, never paid twice.
    $st = $pdo->prepare("SELECT * FROM payment_orders WHERE prebook_id = ? AND product = 'flight' ORDER BY created_at DESC");
    $st->execute([(string)$pb['prebook_id']]);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $o) {
        if (in_array($o['status'], ['paid', 'booked'], true)) wgFlightOrderResult($pdo, $o);
    }

    $provider = wgRazorpayConfig($pdo) ? 'razorpay' : (wgFlightLocalTestPay($pdo) ? 'local_test' : '');
    if ($provider === '') $fail('Online payment is not set up yet. Please contact WOW GOA to book this flight.', 503);

    $orderId = 'po_' . bin2hex(random_bytes(10));
    $bookingId = wgFlightNewBookingId($pdo);
    $c = (array)$pb['contact'];
    $contact = ['contact' => $c, 'gst' => $gst, 'tag' => array_intersect_key($p, array_flip(['utm_source', 'utm_medium', 'utm_campaign', 'ref', 'source']))];
    $rzpOrder = null;
    if ($provider === 'razorpay') {
        $cfg = wgRazorpayConfig($pdo);
        $res = wgRazorpayCall($cfg, 'POST', '/orders', [
            'amount' => (int)round($amount * 100), 'currency' => 'INR', 'receipt' => $bookingId, 'payment_capture' => 1,
            'notes' => ['booking_id' => $bookingId, 'product' => 'flight', 'route' => mb_substr((string)($pb['journey']['route'] ?? ''), 0, 200)],
        ]);
        if (!$res['ok'] || empty($res['json']['id'])) {
            wgFlightLogError($pdo, 'razorpay', 'create_order', $res['code'], $res['error']);
            $fail('Could not start the payment. Please try again.', 502);
        }
        $rzpOrder = (string)$res['json']['id'];
    }
    $now = wgFlightNow();
    $pdo->prepare("INSERT INTO payment_orders (id, provider, provider_order_id, product, prebook_id, booking_id, amount, currency, status, contact_json, created_at, updated_at)
        VALUES (?, ?, ?, 'flight', ?, ?, ?, 'INR', 'created', ?, ?, ?)")
        ->execute([$orderId, $provider, $rzpOrder, (string)$pb['prebook_id'], $bookingId, $amount, json_encode($contact, JSON_UNESCAPED_UNICODE), $now, $now]);

    $out = ['success' => true, 'order_id' => $orderId, 'provider' => $provider, 'amount' => $amount, 'currency' => 'INR', 'totals' => $tot];
    if ($provider === 'razorpay') {
        $out['razorpay'] = [
            'key' => $cfg['key_id'], 'order_id' => $rzpOrder, 'amount' => (int)round($amount * 100), 'currency' => 'INR',
            'name' => 'WOW GOA', 'description' => 'Flight ' . (string)($pb['journey']['route'] ?? ''),
            'prefill' => ['name' => trim(($c['first_name'] ?? '') . ' ' . ($c['last_name'] ?? '')), 'email' => (string)($c['email'] ?? ''), 'contact' => (string)($c['phone'] ?? '')],
        ];
    }
    liteapiRespond($out);
}

function wgFlightPayVerify(PDO $pdo, array $p): void
{
    $fail = function (string $msg, int $code = 400) { liteapiRespond(['success' => false, 'error' => $msg, 'http_code' => $code]); };
    $order = wgFlightLoadOrder($pdo, (string)($p['order_id'] ?? ''));
    if (!$order) $fail('Payment not found.', 404);
    if ($order['status'] !== 'created') wgFlightOrderResult($pdo, $order);

    if ($order['provider'] === 'local_test') {
        if (!wgFlightLocalTestPay($pdo)) $fail('Test payments are not allowed here.', 403);
        wgFlightFinalize($pdo, $order, 'LOCALTEST-' . strtoupper(bin2hex(random_bytes(5))), 'Test payment (local)');
        wgFlightOrderResult($pdo, wgFlightLoadOrder($pdo, $order['id']));
    }

    $cfg = wgRazorpayConfig($pdo);
    if (!$cfg) $fail('Online payment is not set up.', 503);
    $payId = (string)($p['razorpay_payment_id'] ?? '');
    $rzpOrder = (string)($p['razorpay_order_id'] ?? '');
    $sig = (string)($p['razorpay_signature'] ?? '');
    if (!preg_match('/^pay_[A-Za-z0-9]+$/', $payId) || $rzpOrder !== (string)$order['provider_order_id']) $fail('Payment details do not match. If money was taken, it will be refunded.');
    $want = hash_hmac('sha256', $rzpOrder . '|' . $payId, $cfg['key_secret']);
    if (!hash_equals($want, $sig)) {
        wgFlightLogError($pdo, 'razorpay', 'bad_signature', 400, 'Signature mismatch for order ' . $order['id']);
        $fail('Payment could not be verified. If money was taken, it will be refunded.');
    }
    if (!wgFlightCheckPayment($pdo, $cfg, $order, $payId)) $fail('Payment is not complete yet. Please wait a moment and check again.', 409);
    wgFlightFinalize($pdo, $order, $payId, 'Razorpay');
    wgFlightOrderResult($pdo, wgFlightLoadOrder($pdo, $order['id']));
}

/** Asks Razorpay itself: the payment belongs to this order, has the right amount and is captured (captures it if only authorised). */
function wgFlightCheckPayment(PDO $pdo, array $cfg, array $order, string $payId): bool
{
    $res = wgRazorpayCall($cfg, 'GET', '/payments/' . rawurlencode($payId));
    if (!$res['ok']) { wgFlightLogError($pdo, 'razorpay', 'fetch_payment', $res['code'], $res['error']); return false; }
    $pay = $res['json'];
    $paise = (int)round((float)$order['amount'] * 100);
    if ((string)($pay['order_id'] ?? '') !== (string)$order['provider_order_id'] || (int)($pay['amount'] ?? 0) !== $paise || strtoupper((string)($pay['currency'] ?? '')) !== 'INR') {
        wgFlightLogError($pdo, 'razorpay', 'payment_mismatch', 400, 'Payment ' . $payId . ' does not match order ' . $order['id']);
        return false;
    }
    $status = (string)($pay['status'] ?? '');
    if ($status === 'authorized') {
        $cap = wgRazorpayCall($cfg, 'POST', '/payments/' . rawurlencode($payId) . '/capture', ['amount' => $paise, 'currency' => 'INR']);
        if (!$cap['ok']) { wgFlightLogError($pdo, 'razorpay', 'capture', $cap['code'], $cap['error']); return false; }
        $status = (string)($cap['json']['status'] ?? '');
    }
    return $status === 'captured';
}

/** Verified payment -> Nuitee booking. Runs once per order (claimed atomically); a failure is refunded in full. */
function wgFlightFinalize(PDO $pdo, array $order, string $paymentId, string $method): void
{
    $claim = $pdo->prepare("UPDATE payment_orders SET status = 'paid', payment_id = ?, updated_at = ? WHERE id = ? AND status = 'created'");
    $claim->execute([$paymentId, wgFlightNow(), $order['id']]);
    if ($claim->rowCount() !== 1) return; // already handled (browser + webhook both arrived)

    $setStatus = function (string $status, string $err = '', ?string $bookingId = null) use ($pdo, $order) {
        $pdo->prepare('UPDATE payment_orders SET status = ?, last_error = ?, booking_id = COALESCE(?, booking_id), updated_at = ? WHERE id = ?')
            ->execute([$status, $err !== '' ? mb_substr($err, 0, 500) : null, $bookingId, wgFlightNow(), $order['id']]);
    };
    $pb = LiteApiFlights::savedPrebook((string)$order['prebook_id']);
    $res = $pb ? null : ['success' => false, 'error' => 'The fare hold expired before the payment finished.'];
    if ($pb) {
        LiteApiService::setStaffRequest(true); // the payment is verified; the order was only created when booking was allowed
        $res = LiteApiFlights::book((string)$order['prebook_id'], (string)$order['booking_id']);
    }
    if (empty($res['success'])) {
        $err = (string)($res['error'] ?? 'Nuitee booking failed.');
        wgFlightLogError($pdo, 'nuitee', 'flight_book_after_payment', (int)($res['http_code'] ?? 502), $err . ' (order ' . $order['id'] . ')');
        $setStatus('booking_failed', $err);
        wgFlightRefundOrder($pdo, array_merge($order, ['payment_id' => $paymentId]), (float)$order['amount'], 'Airline booking failed');
        return;
    }
    $b = $res['booking'];
    LiteApiFlights::forgetPrebook((string)$order['prebook_id']);
    $extra = json_decode((string)$order['contact_json'], true) ?: [];
    $saved = wgFlightSaveBooking($pdo, $pb, $b, (string)$order['booking_id'], [
        'method' => $method, 'reference' => $paymentId, 'payment_status' => 'Paid', 'verification' => 'Verified',
        'amount_paid' => (float)$order['amount'], 'gst' => $extra['gst'] ?? null, 'order_id' => $order['id'],
    ], (array)($extra['tag'] ?? []));
    // 'booked' either way: the ticket exists. If the save failed, the order keeps the Nuitee reference for staff.
    $setStatus('booked', $saved ? '' : 'Booked with Nuitee (' . $b['reference'] . ') but not saved in bookings.');
}

/** Full / part refund of an order's payment. Records the result on the order. */
function wgFlightRefundOrder(PDO $pdo, array $order, float $amount, string $reason): array
{
    if ($order['provider'] === 'local_test') {
        $pdo->prepare("UPDATE payment_orders SET status = 'refunded', refund_id = ?, refund_amount = ?, updated_at = ? WHERE id = ?")
            ->execute(['LOCALTEST-REFUND', $amount, wgFlightNow(), $order['id']]);
        return ['ok' => true, 'refund_id' => 'LOCALTEST-REFUND'];
    }
    $cfg = wgRazorpayConfig($pdo);
    if (!$cfg || empty($order['payment_id'])) {
        $pdo->prepare("UPDATE payment_orders SET status = 'refund_failed', updated_at = ? WHERE id = ?")->execute([wgFlightNow(), $order['id']]);
        return ['ok' => false, 'error' => 'Online payment is not set up.'];
    }
    $res = wgRazorpayCall($cfg, 'POST', '/payments/' . rawurlencode((string)$order['payment_id']) . '/refund',
        ['amount' => (int)round($amount * 100), 'speed' => 'normal', 'notes' => ['reason' => mb_substr($reason, 0, 200), 'order' => $order['id']]]);
    if (!$res['ok'] || empty($res['json']['id'])) {
        wgFlightLogError($pdo, 'razorpay', 'refund', $res['code'], $res['error'] . ' (order ' . $order['id'] . ')');
        $pdo->prepare("UPDATE payment_orders SET status = 'refund_failed', updated_at = ? WHERE id = ?")->execute([wgFlightNow(), $order['id']]);
        return ['ok' => false, 'error' => $res['error'] ?: 'Refund failed.'];
    }
    $pdo->prepare("UPDATE payment_orders SET status = 'refund_initiated', refund_id = ?, refund_amount = COALESCE(refund_amount, 0) + ?, updated_at = ? WHERE id = ?")
        ->execute([(string)$res['json']['id'], $amount, wgFlightNow(), $order['id']]);
    return ['ok' => true, 'refund_id' => (string)$res['json']['id']];
}

/** Razorpay webhook: payment.captured / order.paid finish a booking whose browser closed; refunds are recorded. */
function wgRazorpayWebhook(PDO $pdo, string $raw): void
{
    header('Content-Type: application/json');
    wgFlightEnsureTables($pdo);
    $cfg = wgRazorpayConfig($pdo);
    $sig = (string)($_SERVER['HTTP_X_RAZORPAY_SIGNATURE'] ?? '');
    if (!$cfg || $cfg['webhook_secret'] === '' || $sig === '' || !hash_equals(hash_hmac('sha256', $raw, $cfg['webhook_secret']), $sig)) {
        http_response_code(400);
        echo json_encode(['ok' => false]);
        exit;
    }
    $ev = json_decode($raw, true) ?: [];
    $event = (string)($ev['event'] ?? '');
    $pay = (array)($ev['payload']['payment']['entity'] ?? []);
    if (in_array($event, ['payment.captured', 'order.paid'], true) && !empty($pay['order_id'])) {
        $st = $pdo->prepare("SELECT * FROM payment_orders WHERE provider = 'razorpay' AND provider_order_id = ? LIMIT 1");
        $st->execute([(string)$pay['order_id']]);
        $order = $st->fetch(PDO::FETCH_ASSOC);
        if ($order && $order['status'] === 'created' && (int)($pay['amount'] ?? 0) === (int)round((float)$order['amount'] * 100) && ($pay['status'] ?? '') === 'captured'
            && strtoupper((string)($pay['currency'] ?? '')) === strtoupper((string)$order['currency'])) {
            if ($order['product'] === 'membership') {
                // WOW GOA Membership whose browser closed before it was verified
                require_once __DIR__ . '/membership.php';
                wgMemFinalize($pdo, $order, (string)$pay['id']);
            } else {
                wgFlightFinalize($pdo, $order, (string)$pay['id'], 'Razorpay');
            }
        }
    } elseif ($event === 'payment.failed' && !empty($pay['order_id'])) {
        $pdo->prepare("UPDATE payment_orders SET last_error = ?, updated_at = ? WHERE provider = 'razorpay' AND provider_order_id = ? AND status = 'created'")
            ->execute([mb_substr((string)($pay['error_description'] ?? 'Payment failed'), 0, 300), wgFlightNow(), (string)$pay['order_id']]);
    } elseif ($event === 'refund.processed') {
        $rf = (array)($ev['payload']['refund']['entity'] ?? []);
        if (!empty($rf['id'])) {
            $pdo->prepare("UPDATE payment_orders SET status = 'refunded', updated_at = ? WHERE refund_id = ?")->execute([wgFlightNow(), (string)$rf['id']]);
        }
    }
    echo json_encode(['ok' => true]);
    exit;
}

// ── customer + staff actions ──────────────────────────────────────────────

/** Latest status from Nuitee (PNR, confirmed / cancelled). Simulated bookings keep their stored values. */
function wgFlightRefresh(PDO $pdo, array $row): array
{
    $c = json_decode((string)$row['customizations'], true) ?: [];
    $ref = (string)($c['nu_reference'] ?? '');
    if ($ref === '' || LiteApiService::isDummyReference($ref)) return $row;
    $res = LiteApiFlights::retrieve($ref);
    if (empty($res['success'])) {
        wgFlightLogError($pdo, 'nuitee', 'flight_retrieve', (int)($res['http_code'] ?? 502), (string)($res['error'] ?? 'Retrieve failed') . ' (' . $row['id'] . ')');
        return $row;
    }
    $b = $res['booking'];
    $c['nu_status'] = $b['status'] ?: ($c['nu_status'] ?? '');
    if ($b['pnr'] !== '') $c['pnr'] = $b['pnr'];
    if ($b['ticket_limit'] !== '') $c['ticket_limit'] = $b['ticket_limit'];
    if ($b['ticketed_at'] !== '') $c['ticketed_at'] = $b['ticketed_at'];
    if ($b['cancellation']) {
        $c['nu_refund_amount'] = $b['cancellation']['refund_amount'];
        $c['nu_cancellation_fee'] = $b['cancellation']['cancellation_fee'];
    }
    $c['nu_refreshed_at'] = wgFlightNow();
    $status = (string)$row['status'];
    $newStatus = wgFlightOurStatus((string)$c['nu_status']);
    if ($newStatus === 'Cancelled' || ($newStatus === 'Confirmed' && $status === 'Pending')) $status = $newStatus;
    $pdo->prepare('UPDATE bookings SET status = ?, pnr = ?, customizations = ?' . ($status === 'Cancelled' ? ", cancellation_status = 'Cancelled'" : '') . ' WHERE id = ?')
        ->execute([$status, ($c['pnr'] ?? '') !== '' ? substr((string)$c['pnr'], 0, 60) : null, json_encode($c, JSON_UNESCAPED_UNICODE), $row['id']]);
    return wgFlightLoad($pdo, (string)$row['id']) ?: $row;
}

function wgFlightHandle(PDO $pdo, string $action, array $p): void
{
    wgFlightEnsureTables($pdo);

    if ($action === 'liteapi_flight_pay_order') wgFlightPayOrder($pdo, $p);
    if ($action === 'liteapi_flight_pay_verify') wgFlightPayVerify($pdo, $p);
    if ($action === 'liteapi_flight_pay_status') {
        $order = wgFlightLoadOrder($pdo, (string)($p['order_id'] ?? ''));
        if (!$order) liteapiRespond(['success' => false, 'error' => 'Payment not found.', 'http_code' => 404]);
        wgFlightOrderResult($pdo, $order);
    }
    if ($action === 'liteapi_flight_pay_failed') {
        $order = wgFlightLoadOrder($pdo, (string)($p['order_id'] ?? ''));
        if ($order && $order['status'] === 'created') {
            $pdo->prepare('UPDATE payment_orders SET last_error = ?, updated_at = ? WHERE id = ?')
                ->execute([mb_substr(trim((string)($p['reason'] ?? 'Payment failed or cancelled')), 0, 300), wgFlightNow(), $order['id']]);
        }
        liteapiRespond(['success' => true]);
    }

    if ($action === 'liteapi_flight_booking') {
        [$row, $who] = wgFlightRequireAccess($pdo, $p);
        if (!empty($p['refresh'])) $row = wgFlightRefresh($pdo, $row);
        liteapiRespond(['success' => true, 'booking' => wgFlightView($pdo, $row, $who === 'staff')]);
    }

    if ($action === 'liteapi_flight_my_bookings') {
        $actor = authenticateRequest($pdo, true);
        $phone = substr(preg_replace('/\D/', '', (string)($actor['phone'] ?? '')), -10);
        if (strlen($phone) !== 10 && preg_match('/^c_(\d{10})$/', (string)($actor['id'] ?? ''), $m)) $phone = $m[1];
        $email = strtolower(trim((string)($actor['email'] ?? '')));
        if (strlen($phone) !== 10 && $email === '') liteapiRespond(['success' => true, 'bookings' => []]);
        $st = $pdo->prepare("SELECT * FROM bookings WHERE booking_channel IN ('nuitee_flight', 'nuitee_flight_test')
            AND ((? <> '' AND phone LIKE ?) OR (? <> '' AND LOWER(email) = ?)) ORDER BY created_at DESC LIMIT 100");
        $st->execute([$phone, '%' . $phone, $email, $email]);
        require_once __DIR__ . '/VoucherData.php';
        $out = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $row) if (voucherUserCanSeeBooking($actor, $row)) $out[] = wgFlightView($pdo, $row);
        liteapiRespond(['success' => true, 'bookings' => $out]);
    }

    if ($action === 'liteapi_flight_cancel_quote') {
        [$row] = wgFlightRequireAccess($pdo, $p);
        $c = json_decode((string)$row['customizations'], true) ?: [];
        $res = LiteApiFlights::cancelQuote((string)($c['nu_reference'] ?? ''), !empty($c['refundable']));
        if (empty($res['success'])) liteapiRespond($res);
        liteapiRespond(['success' => true, 'quote' => $res['quote'], 'paid_inr' => (float)$row['total_amount']]);
    }

    if ($action === 'liteapi_flight_voucher') {
        [$row] = wgFlightRequireAccess($pdo, $p);
        require_once __DIR__ . '/VoucherData.php';
        try {
            $pdf = VoucherPdf::buildBookingVoucher(voucherBuildPdfData($pdo, $row, voucherContext($pdo, $row)));
        } catch (Throwable $e) {
            error_log('[flight voucher] ' . $row['id'] . ': ' . $e->getMessage());
            liteapiRespond(['success' => false, 'error' => 'Could not create the PDF.', 'http_code' => 500]);
        }
        header('Content-Type: application/pdf');
        header('Content-Disposition: attachment; filename="WOWGOA_Flight_' . preg_replace('/[^A-Za-z0-9-]/', '', (string)$row['id']) . '.pdf"');
        header('Content-Length: ' . strlen($pdf));
        header('Cache-Control: private, no-store');
        echo $pdf;
        exit;
    }

    // ── admin ──
    if (strpos($action, 'admin_flight_') === 0) {
        $actor = authenticateRequest($pdo, true);
        if (!wgIsStaff($actor)) liteapiRespond(['success' => false, 'error' => 'Staff only.', 'http_code' => 403]);
        $isAdmin = in_array(wgActorRole($actor), WG_ADMIN_ROLES, true);

        if ($action === 'admin_flight_bookings') {
            $q = trim((string)($p['q'] ?? ''));
            $status = trim((string)($p['status'] ?? ''));
            $sql = "SELECT * FROM bookings WHERE booking_channel IN ('nuitee_flight', 'nuitee_flight_test')";
            $args = [];
            if ($q !== '') {
                $sql .= ' AND (id LIKE ? OR pnr LIKE ? OR supplier_reference LIKE ? OR name LIKE ? OR phone LIKE ? OR email LIKE ? OR payment_reference LIKE ?)';
                $like = '%' . str_replace(['%', '_'], '', $q) . '%';
                $args = array_fill(0, 7, $like);
            }
            if ($status !== '' && in_array($status, ['Confirmed', 'Pending', 'Cancelled'], true)) { $sql .= ' AND status = ?'; $args[] = $status; }
            $sql .= ' ORDER BY created_at DESC LIMIT 300';
            $st = $pdo->prepare($sql);
            $st->execute($args);
            $rows = $st->fetchAll(PDO::FETCH_ASSOC);
            $list = []; $sum = ['count' => 0, 'confirmed' => 0, 'pending' => 0, 'cancelled' => 0, 'cancel_requests' => 0, 'revenue_inr' => 0, 'supplier_cost_inr' => 0, 'markup_inr' => 0];
            foreach ($rows as $r) {
                $v = wgFlightView($pdo, $r, true);
                if (!$isAdmin) unset($v['supplier_cost_inr'], $v['markup_inr']);
                $list[] = $v;
                $sum['count']++;
                $s = strtolower((string)$r['status']);
                if (isset($sum[$s])) $sum[$s]++;
                if (stripos((string)($r['cancellation_status'] ?? ''), 'request') !== false) $sum['cancel_requests']++;
                if ($s !== 'cancelled' && $r['booking_channel'] === 'nuitee_flight') {
                    $sum['revenue_inr'] += (float)$r['total_amount'];
                    $sum['supplier_cost_inr'] += (float)($v['supplier_cost_inr'] ?? 0);
                    $sum['markup_inr'] += (float)($v['markup_inr'] ?? 0);
                }
            }
            if (!$isAdmin) unset($sum['revenue_inr'], $sum['supplier_cost_inr'], $sum['markup_inr']);
            $issues = $pdo->query("SELECT id, provider, booking_id, amount, status, payment_id, refund_id, refund_amount, last_error, created_at, updated_at
                FROM payment_orders WHERE product = 'flight' AND status IN ('paid', 'booking_failed', 'refund_initiated', 'refund_failed', 'refunded')
                ORDER BY updated_at DESC LIMIT 100")->fetchAll(PDO::FETCH_ASSOC);
            liteapiRespond(['success' => true, 'bookings' => $list, 'summary' => $sum, 'payment_issues' => $issues, 'can_see_money' => $isAdmin, 'payment_provider' => wgRazorpayConfig($pdo) ? 'razorpay' : (wgFlightLocalTestPay($pdo) ? 'local_test' : 'none')]);
        }
        if ($action === 'admin_flight_errors') {
            $rows = $pdo->query('SELECT * FROM provider_errors ORDER BY created_at DESC LIMIT 150')->fetchAll(PDO::FETCH_ASSOC);
            liteapiRespond(['success' => true, 'errors' => $rows]);
        }
        if ($action === 'admin_flight_refund') {
            if (!$isAdmin) liteapiRespond(['success' => false, 'error' => 'Only Admin or Super Admin can send refunds.', 'http_code' => 403]);
            [$row] = wgFlightRequireAccess($pdo, $p, true);
            $c = json_decode((string)$row['customizations'], true) ?: [];
            $order = !empty($c['payment_order_id']) ? wgFlightLoadOrder($pdo, (string)$c['payment_order_id']) : null;
            if (!$order || empty($order['payment_id'])) liteapiRespond(['success' => false, 'error' => 'This booking was not paid online; refund it by hand.', 'http_code' => 400]);
            $amount = round((float)($p['amount'] ?? 0), 2);
            $already = (float)($order['refund_amount'] ?? 0);
            if ($amount <= 0 || $amount + $already > (float)$order['amount'] + 0.001) liteapiRespond(['success' => false, 'error' => 'Refund must be more than 0 and not more than what is left of the payment (' . number_format((float)$order['amount'] - $already, 2) . ' INR).', 'http_code' => 400]);
            $r = wgFlightRefundOrder($pdo, $order, $amount, 'Cancellation refund ' . $row['id']);
            if (!$r['ok']) liteapiRespond(['success' => false, 'error' => 'Refund failed: ' . ($r['error'] ?? ''), 'http_code' => 502]);
            $c['customer_refund'] = ['status' => 'Refund started', 'amount' => $amount + $already, 'reference' => $r['refund_id'], 'at' => wgFlightNow(), 'by' => (string)($actor['id'] ?? '')];
            $pdo->prepare('UPDATE bookings SET customizations = ? WHERE id = ?')->execute([json_encode($c, JSON_UNESCAPED_UNICODE), $row['id']]);
            liteapiRespond(['success' => true, 'refund_id' => $r['refund_id']]);
        }
    }

    liteapiRespond(['success' => false, 'error' => 'Action not found', 'http_code' => 404]);
}
