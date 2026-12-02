<?php
/**
 * WOW GOA - Tour guide bookings (Phases 4-9). Loaded by guide_actions.php.
 *
 *   Phase 4  availability (leave / blocked dates), price-change requests approved by staff, settings
 *   Phase 5  public guide search / profile / quote / availability check, customer booking requests
 *            (customer picks a guide, or asks WOW GOA to assign one), admin assignment
 *   Phase 6  payments. Each booking keeps the model it was made with (column pay_model):
 *            WOWGOA (default): the customer pays WOW GOA's UPI / QR and enters the UTR (+ optional screenshot);
 *              WOW GOA staff confirm it -> CONFIRMED. WOW GOA keeps the commission; after the tour the guide's
 *              share becomes a payout (DUE) that staff send to the guide's UPI and record with a payout UTR.
 *              Refunds are sent by WOW GOA. The customer never sees the guide's UPI.
 *            GUIDE (older bookings): the customer paid the guide's own UPI; the guide confirmed; commission
 *              from the guide wallet. Cancellation refunds 100 / 50 / 0 % in both models.
 *   Privacy  phone numbers are exchanged only from contact_window_hours before the tour until it ends;
 *            before that guide and customer use the booking chat, where contact details are hidden.
 *   Phase 7  live GPS tracking only during an authorised booking window, stopped on completion / cancel
 *   Phase 9  notifications, reports, audit log; housekeeping (response deadlines, GPS retention, alerts)
 *
 * Guide bookings live in their own tables (guide_bookings, guide_booking_events, guide_payments,
 * guide_tracking_sessions, guide_location_logs, guide_reviews, guide_audit_logs) and never change
 * hotel, package, activity, taxi or flight bookings.
 */

const GB_HOLDING = ['REQUESTED', 'ASSIGNED', 'ACCEPTED', 'CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
const GB_ACTIVE_TOUR = ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
const GB_FINAL = ['COMPLETED', 'CANCELLED', 'REJECTED', 'NO_SHOW'];
const GB_STATUS_LABELS = [
    'REQUESTED' => 'Waiting for the guide to accept', 'PENDING_ASSIGNMENT' => 'WOW GOA is choosing a guide',
    'ASSIGNED' => 'Guide assigned - waiting for acceptance', 'ACCEPTED' => 'Accepted - waiting for payment',
    'CONFIRMED' => 'Confirmed', 'ON_THE_WAY' => 'Guide on the way', 'ARRIVED' => 'Guide at the meeting point',
    'IN_PROGRESS' => 'Tour in progress', 'COMPLETED' => 'Completed', 'CANCELLED' => 'Cancelled',
    'REJECTED' => 'Not accepted', 'NO_SHOW' => 'No-show',
];
const GB_PAY_LABELS = [
    'UNPAID' => 'Not paid', 'PAYMENT_PENDING' => 'Payment sent - being checked', 'PAID' => 'Paid',
    'PAYMENT_FAILED' => 'Payment not received', 'REFUND_PENDING' => 'Refund due', 'PARTIALLY_REFUNDED' => 'Partly refunded',
    'REFUNDED' => 'Refunded',
];
const GB_EXTRA_SETTINGS = [
    'payment_rule' => 'FULL',            // FULL = whole amount before the tour; ADVANCE = advance_percent now, rest at the tour
    'advance_percent' => '30',
    'complete_grace_minutes' => '60',    // admin alert if a tour is not completed this long after its end
    'max_advance_days' => '90',
    'min_lead_hours' => '3',
    'max_tour_hours' => '12',
    'price_change_approver' => 'ADMIN',  // ADMIN (admin or super admin) or SUPER_ADMIN
    'email_notifications' => '1',
    'gps_update_seconds' => '10',
    'gps_stale_seconds' => '60',
    'payment_model' => 'WOWGOA',         // WOWGOA = customer pays WOW GOA, guide paid out after the tour; GUIDE = customer pays the guide
    'contact_window_hours' => '2',       // phone numbers are shown from this many hours before the tour until it ends
    'last_maintenance_at' => '',
];

// ---------------------------------------------------------------------------
// Schema additions (idempotent)
// ---------------------------------------------------------------------------

function gbColumns(PDO $pdo, string $table): array {
    try {
        if (guideIsSqlite($pdo)) return array_map('strtolower', array_column($pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC), 'name'));
        return array_map('strtolower', array_column($pdo->query("SHOW COLUMNS FROM $table")->fetchAll(PDO::FETCH_ASSOC), 'Field'));
    } catch (Throwable $e) { return []; }
}

function gbEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = guideIsSqlite($pdo) ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $adds = [
        'tour_guides' => ['proposed_prices' => 'TEXT', 'price_request_at' => 'VARCHAR(19) DEFAULT NULL', 'price_review_note' => 'TEXT'],
        'guide_bookings' => [
            'amount_due_now' => 'INT DEFAULT 0', 'amount_paid' => 'INT DEFAULT 0', 'balance_due' => 'INT DEFAULT 0',
            'utr_reference' => 'VARCHAR(60) DEFAULT NULL', 'payment_submitted_at' => 'VARCHAR(19) DEFAULT NULL',
            'payment_confirmed_at' => 'VARCHAR(19) DEFAULT NULL', 'commission_status' => "VARCHAR(20) DEFAULT 'NONE'",
            'refund_percent' => 'INT DEFAULT 0', 'refund_amount' => 'INT DEFAULT 0', 'refunded_at' => 'VARCHAR(19) DEFAULT NULL',
            'accepted_at' => 'VARCHAR(19) DEFAULT NULL', 'confirmed_at' => 'VARCHAR(19) DEFAULT NULL', 'started_at' => 'VARCHAR(19) DEFAULT NULL',
            'arrived_at' => 'VARCHAR(19) DEFAULT NULL', 'completed_at' => 'VARCHAR(19) DEFAULT NULL', 'cancelled_at' => 'VARCHAR(19) DEFAULT NULL',
            'alert_flags' => 'TEXT',
            'pay_model' => "VARCHAR(10) DEFAULT 'GUIDE'", 'payment_proof' => 'VARCHAR(80) DEFAULT NULL',
            'payout_amount' => 'INT DEFAULT 0', 'payout_status' => "VARCHAR(12) DEFAULT 'NONE'", 'payout_ref' => 'VARCHAR(60) DEFAULT NULL',
            'payout_at' => 'VARCHAR(19) DEFAULT NULL',
        ],
    ];
    foreach ($adds as $table => $cols) {
        $have = gbColumns($pdo, $table);
        if (!$have) continue;
        foreach ($cols as $c => $def) if (!in_array($c, $have, true)) { try { $pdo->exec("ALTER TABLE $table ADD COLUMN $c $def"); } catch (Throwable $e) {} }
    }
    foreach ([
        "CREATE TABLE IF NOT EXISTS guide_reviews (
            id VARCHAR(40) PRIMARY KEY, booking_id VARCHAR(40) NOT NULL UNIQUE, guide_id VARCHAR(40) NOT NULL, customer_id VARCHAR(100) NOT NULL,
            customer_name VARCHAR(150) DEFAULT NULL, rating INT NOT NULL, comment TEXT, status VARCHAR(20) NOT NULL DEFAULT 'PUBLISHED', created_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (booking_id) REFERENCES guide_bookings(id), FOREIGN KEY (guide_id) REFERENCES tour_guides(id))$tail",
        "CREATE TABLE IF NOT EXISTS guide_audit_logs (
            id VARCHAR(40) PRIMARY KEY, actor_id VARCHAR(100) DEFAULT NULL, actor_role VARCHAR(30) DEFAULT NULL, action VARCHAR(60) NOT NULL,
            entity_type VARCHAR(30) NOT NULL, entity_id VARCHAR(60) DEFAULT NULL, details TEXT, created_at VARCHAR(19) NOT NULL)$tail",
        "CREATE TABLE IF NOT EXISTS guide_booking_messages (
            id VARCHAR(40) PRIMARY KEY, booking_id VARCHAR(40) NOT NULL, sender_role VARCHAR(10) NOT NULL, sender_id VARCHAR(100) DEFAULT NULL,
            body TEXT NOT NULL, original_body TEXT, masked INT NOT NULL DEFAULT 0, created_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (booking_id) REFERENCES guide_bookings(id))$tail",
        "CREATE TABLE IF NOT EXISTS guide_chat_reads (
            booking_id VARCHAR(40) NOT NULL, role VARCHAR(10) NOT NULL, last_read_at VARCHAR(19) DEFAULT NULL, notified_at VARCHAR(19) DEFAULT NULL,
            PRIMARY KEY (booking_id, role))$tail",
    ] as $sql) { try { $pdo->exec($sql); } catch (Throwable $e) { error_log('guide schema: ' . $e->getMessage()); } }
    foreach (['idx_gmsg_booking' => 'guide_booking_messages (booking_id, created_at)', 'idx_gb_payout' => 'guide_bookings (payout_status)', 'idx_grevw_guide' => 'guide_reviews (guide_id, created_at)', 'idx_gaud_entity' => 'guide_audit_logs (entity_type, entity_id)', 'idx_gaud_time' => 'guide_audit_logs (created_at)'] as $n => $on) {
        try { $pdo->exec((guideIsSqlite($pdo) ? "CREATE INDEX IF NOT EXISTS $n ON " : "CREATE INDEX $n ON ") . $on); } catch (Throwable $e) {}
    }
    try {
        $has = $pdo->prepare('SELECT COUNT(*) FROM guide_settings WHERE setting_key = ?');
        $ins = $pdo->prepare('INSERT INTO guide_settings (setting_key, setting_value, updated_by, updated_at) VALUES (?, ?, ?, ?)');
        foreach (GB_EXTRA_SETTINGS as $k => $v) { $has->execute([$k]); if ((int)$has->fetchColumn() === 0) $ins->execute([$k, $v, 'system', guideNow()]); }
    } catch (Throwable $e) {}
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function gbSettings(PDO $pdo): array {
    $s = array_merge(GB_EXTRA_SETTINGS, guideSettings($pdo));
    if (($s['payment_model'] ?? 'WOWGOA') !== 'GUIDE') { $s['payment_model'] = 'WOWGOA'; $s['payment_rule'] = 'FULL'; } // paid to WOW GOA: full amount before the tour
    return $s;
}
function gbIsWowgoa(array $b): bool { return ($b['pay_model'] ?? 'GUIDE') === 'WOWGOA'; }
/** Short name for the other party: "Rohan Gaonkar" -> "Rohan G." */
function gbShortName(string $n): string { return function_exists('guideDisplayName') ? guideDisplayName($n) : $n; }
/** The guide's share of a booking: total minus tax minus WOW GOA commission. */
function gbGuideShare(array $b): int { return max(0, (int)$b['total_amount'] - (int)$b['tax_amount'] - (int)$b['commission_amount']); }

/** Phone numbers are exchanged only from N hours before the tour until it ends, for a paid, running booking. */
function gbContact(array $b, array $s): array {
    $h = max(0, gbInt($s, 'contact_window_hours', 2));
    $opens = date('Y-m-d H:i:s', strtotime($b['start_at']) - $h * 3600);
    $now = guideNow();
    $open = in_array($b['status'], ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'], true) && $now >= $opens && $now <= $b['end_at'];
    return ['open' => $open, 'opens_at' => $opens, 'closes_at' => $b['end_at'], 'hours_before' => $h];
}

/** WOW GOA's own UPI / QR (the same account vendors pay wallet recharges to). */
function gbCompanyPayTo(PDO $pdo): array {
    try {
        // Saved in Admin Portal > Payment Gateways under the signed-in admin's id. Prefer the account that
        // get_admin_payment_methods uses (first admin), then any Super Admin / Admin that has a UPI or QR.
        $first = (string)$pdo->query("SELECT id FROM users WHERE role IN ('admin', 'superadmin') LIMIT 1")->fetchColumn();
        $rows = $pdo->query("SELECT m.id, m.vendor_id, m.method_type, m.display_name, m.account_name, m.upi_id, m.qr_image_url, u.role
            FROM vendor_payment_methods m JOIN users u ON u.id = m.vendor_id
            WHERE u.role IN ('admin', 'superadmin', 'super_admin') AND (m.status IS NULL OR m.status = '' OR m.status = 'Active')
              AND ((m.upi_id IS NOT NULL AND m.upi_id != '') OR (m.qr_image_url IS NOT NULL AND m.qr_image_url != ''))
            ORDER BY m.created_at DESC")->fetchAll(PDO::FETCH_ASSOC);
        if (!$rows) return [];
        usort($rows, function ($a, $b) use ($first) {
            $ra = [$a['vendor_id'] === $first ? 0 : 1, $a['role'] === 'admin' ? 1 : 0]; $rb = [$b['vendor_id'] === $first ? 0 : 1, $b['role'] === 'admin' ? 1 : 0];
            return $ra <=> $rb;
        });
        $owner = $rows[0]['vendor_id']; // one account only, so the customer never sees two different "WOW GOA" UPIs
        return array_values(array_map(function ($m) { unset($m['vendor_id'], $m['role']); return $m; }, array_filter($rows, function ($m) use ($owner) { return $m['vendor_id'] === $owner; })));
    } catch (Throwable $e) { return []; }
}
/** The guide's own UPI / QR: where the customer paid (old model) or where WOW GOA sends the payout. */
function gbGuidePayTo(PDO $pdo, array $g): array {
    try {
        $st = $pdo->prepare("SELECT id, method_type, display_name, account_name, upi_id, qr_image_url FROM vendor_payment_methods WHERE vendor_id = ? AND (status IS NULL OR status = '' OR status = 'Active') ORDER BY created_at DESC");
        $st->execute([$g['user_id']]);
        return array_values(array_filter($st->fetchAll(PDO::FETCH_ASSOC), function ($m) { return !empty($m['upi_id']) || !empty($m['qr_image_url']); }));
    } catch (Throwable $e) { return []; }
}

/** WOW GOA model: the guide's share of the money WOW GOA keeps becomes a payout. Call inside a transaction. */
function gbMarkPayoutDue(PDO $pdo, array $b, int $retained): int {
    if (!gbIsWowgoa($b) || (int)$b['total_amount'] <= 0 || $retained <= 0) {
        $pdo->prepare("UPDATE guide_bookings SET payout_status = 'NONE', payout_amount = 0 WHERE id = ? AND payout_status IN ('NONE', 'DUE')")->execute([$b['id']]);
        return 0;
    }
    $amt = (int)round($retained * gbGuideShare($b) / (int)$b['total_amount']);
    $pdo->prepare("UPDATE guide_bookings SET payout_status = ?, payout_amount = ? WHERE id = ? AND payout_status IN ('NONE', 'DUE')")->execute([$amt > 0 ? 'DUE' : 'NONE', $amt, $b['id']]);
    return $amt;
}
function gbInt(array $s, string $k, int $def): int { return is_numeric($s[$k] ?? null) ? (int)$s[$k] : $def; }

function gbAudit(PDO $pdo, ?array $actor, string $action, string $type, ?string $id, $details = ''): void {
    try {
        $pdo->prepare('INSERT INTO guide_audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([guideId('gaud'), $actor['id'] ?? null, $actor['role'] ?? null, $action, $type, $id, is_string($details) ? mb_substr($details, 0, 4000) : json_encode($details), guideNow()]);
    } catch (Throwable $e) {}
}

function gbEvent(PDO $pdo, string $bookingId, ?string $from, string $to, ?array $actor, string $reason = ''): void {
    $pdo->prepare('INSERT INTO guide_booking_events (id, booking_id, from_status, to_status, actor_id, actor_role, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([guideId('gev'), $bookingId, $from, $to, $actor['id'] ?? 'system', $actor['role'] ?? 'system', mb_substr($reason, 0, 1000), guideNow()]);
}

function gbActor(PDO $pdo, bool $required = true): ?array {
    $a = authenticateRequest($pdo, false);
    if ((!$a || empty($a['id'])) && $required) guideFail('Please sign in to continue.', 401);
    return $a ?: null;
}
function gbRole(?array $a): string { return strtolower(trim((string)($a['role'] ?? ''))); }

function gbRequireCustomer(PDO $pdo): array {
    $a = gbActor($pdo);
    if (gbRole($a) !== 'customer') guideFail('Please sign in with your customer account to book a guide.', 403);
    return $a;
}

function gbLoadBooking(PDO $pdo, string $id) {
    $id = trim(ltrim($id, '#'));
    $st = $pdo->prepare('SELECT * FROM guide_bookings WHERE id = ? OR booking_code = ? LIMIT 1');
    $st->execute([$id, $id]);
    return $st->fetch(PDO::FETCH_ASSOC);
}

function gbPhone10(string $s): string { $d = preg_replace('/\D/', '', $s); return strlen($d) >= 10 ? substr($d, -10) : $d; }

/** Customer owns the booking: same customer id, or the same verified phone number. */
function gbCustomerOwns(array $actor, array $b): bool {
    if (gbRole($actor) !== 'customer') return false;
    if ((string)$b['customer_id'] === (string)$actor['id']) return true;
    $p = gbPhone10((string)($actor['phone'] ?? ''));
    if ($p === '' && preg_match('/^c_(\d{10})$/', (string)$actor['id'], $m)) $p = $m[1];
    return strlen($p) === 10 && $p === gbPhone10((string)$b['customer_phone']);
}

function gbGuideOfActor(PDO $pdo, ?array $actor) {
    if (gbRole($actor) !== 'guide') return null;
    return guideLoadByUser($pdo, (string)$actor['id']) ?: null;
}

function gbNewCode(PDO $pdo): string {
    $chk = $pdo->prepare('SELECT COUNT(*) FROM guide_bookings WHERE booking_code = ?');
    for ($i = 0; $i < 25; $i++) { $c = 'GB-' . random_int(100000, 999999); $chk->execute([$c]); if ((int)$chk->fetchColumn() === 0) return $c; }
    throw new Exception('Could not create a booking number.');
}

function gbFlags(array $b): array { $f = json_decode((string)($b['alert_flags'] ?? ''), true); return is_array($f) ? $f : []; }

// Notifications: in-app always; e-mail to customers when switched on in settings.
function gbNotifyUser(PDO $pdo, string $userId, string $role, string $title, string $msg, string $bookingId): void {
    if (!function_exists('createAuthoritativeNotification')) return;
    try { createAuthoritativeNotification($pdo, $userId, $role, 'guide_booking', $title, $msg, 'guide_booking', $bookingId); } catch (Throwable $e) {}
}
function gbNotifyStaff(PDO $pdo, string $title, string $msg, string $bookingId): void { gbNotifyUser($pdo, 'admin', 'admin', $title, $msg, $bookingId); }
function gbNotifyGuide(PDO $pdo, array $b, string $title, string $msg): void {
    if (empty($b['guide_id'])) return;
    $st = $pdo->prepare('SELECT user_id FROM tour_guides WHERE id = ?'); $st->execute([$b['guide_id']]);
    $uid = (string)$st->fetchColumn();
    if ($uid !== '') gbNotifyUser($pdo, $uid, 'guide', $title, $msg, $b['id']);
}
function gbNotifyCustomer(PDO $pdo, array $b, string $title, string $msg): void {
    gbNotifyUser($pdo, (string)$b['customer_id'], 'customer', $title, $msg, $b['id']);
    $s = gbSettings($pdo);
    $email = trim((string)($b['customer_email'] ?? ''));
    if (($s['email_notifications'] ?? '1') === '1' && $email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) && function_exists('sendSmtpEmail')) {
        try {
            $html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#0D1B2E"><h2 style="color:#FF6333;margin:0 0 8px">WOW GOA - Tour guide booking ' . htmlspecialchars($b['booking_code']) . '</h2>'
                . '<p><strong>' . htmlspecialchars($title) . '</strong></p><p>' . nl2br(htmlspecialchars($msg)) . '</p>'
                . '<p style="color:#64748b">Open "My Guide Bookings" on wowgoa.in for details.</p></div>';
            @sendSmtpEmail($email, 'WOW GOA guide booking ' . $b['booking_code'] . ': ' . $title, $html, $title . "\n\n" . $msg);
        } catch (Throwable $e) {}
    }
}

// ---------------------------------------------------------------------------
// Prices and availability
// ---------------------------------------------------------------------------

/** Price for a tour of $minutes with a guide's (approved) prices. All amounts whole rupees. */
function gbPrice(array $g, int $minutes, array $s, int $extras = 0): array {
    $h = $minutes / 60;
    $hourly = (int)$g['price_hourly']; $half = (int)$g['price_half_day']; $full = (int)$g['price_full_day']; $extra = (int)$g['price_extra_hour'];
    if ($h <= 4) {
        $base = (int)min(round($h * $hourly), $half > 0 ? $half : PHP_INT_MAX); $extraFee = 0; $plan = $base === $half && $h >= 3 ? 'Half day' : 'Hourly';
    } elseif ($h <= 8) {
        $viaHalf = $half + (int)round(($h - 4) * $extra);
        if ($full > 0 && $full <= $viaHalf) { $base = $full; $extraFee = 0; $plan = 'Full day'; }
        else { $base = $half; $extraFee = (int)round(($h - 4) * $extra); $plan = 'Half day + extra hours'; }
    } else {
        $base = $full; $extraFee = (int)round(($h - 8) * $extra); $plan = 'Full day + extra hours';
    }
    $sub = $base + $extraFee + $extras;
    $taxPct = is_numeric($s['gst_percent'] ?? '') ? (float)$s['gst_percent'] : 0.0;
    $tax = (int)round($sub * $taxPct / 100);
    $total = $sub + $tax;
    $commPct = is_numeric($s['commission_percent'] ?? '') ? (float)$s['commission_percent'] : 10.0;
    $commission = (int)round($sub * $commPct / 100);
    $advance = ($s['payment_rule'] ?? 'FULL') === 'ADVANCE' ? (int)round($total * gbInt($s, 'advance_percent', 30) / 100) : $total;
    return ['plan' => $plan, 'hours' => round($h, 2), 'base_fee' => $base, 'extra_hours_fee' => $extraFee, 'extras_fee' => $extras,
        'subtotal' => $sub, 'tax_percent' => $taxPct, 'tax_amount' => $tax, 'total' => $total,
        'commission_percent' => $commPct, 'commission_amount' => $commission, 'amount_due_now' => $advance, 'balance_due' => $total - $advance,
        'payment_rule' => $s['payment_rule'] ?? 'FULL',
        'rates' => ['hourly' => $hourly, 'half_day' => $half, 'full_day' => $full, 'extra_hour' => $extra]];
}

function gbDecode($v): array { $d = json_decode((string)$v, true); return is_array($d) ? $d : []; }

/** Parses date + start time + duration; returns [start, end, minutes] (IST strings) or an error text. */
function gbSlot(array $p, array $s) {
    $date = guideStr($p, 'tour_date', 10); $time = guideStr($p, 'start_time', 5);
    $dur = $p['duration_hours'] ?? '';
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $time)) return 'Choose the tour date and start time.';
    if (!is_numeric($dur)) return 'Choose how many hours you need the guide.';
    $minutes = (int)round((float)$dur * 60);
    $minH = gbInt($s, 'min_booking_hours', 2); $maxH = gbInt($s, 'max_tour_hours', 12);
    if ($minutes < $minH * 60) return "The minimum booking is $minH hours.";
    if ($minutes > $maxH * 60) return "The longest booking is $maxH hours.";
    if ($minutes % 30 !== 0) return 'Choose the duration in half hours.';
    $tz = new DateTimeZone('Asia/Kolkata');
    $start = DateTime::createFromFormat('Y-m-d H:i', "$date $time", $tz);
    if (!$start || $start->format('Y-m-d H:i') !== "$date $time") return 'Invalid date or time.';
    $now = new DateTime('now', $tz);
    if ($start < (clone $now)->modify('+' . gbInt($s, 'min_lead_hours', 3) . ' hours')) return 'Please book at least ' . gbInt($s, 'min_lead_hours', 3) . ' hours ahead.';
    if ($start > (clone $now)->modify('+' . gbInt($s, 'max_advance_days', 90) . ' days')) return 'Bookings open ' . gbInt($s, 'max_advance_days', 90) . ' days ahead.';
    $end = (clone $start)->modify("+$minutes minutes");
    return [$start->format('Y-m-d H:i:s'), $end->format('Y-m-d H:i:s'), $minutes, $date];
}

/**
 * Can this guide take this slot? Returns '' when yes, otherwise the reason.
 * $ignoreBookingId lets a booking be re-checked against everything except itself.
 */
function gbGuideAvailable(PDO $pdo, array $g, string $start, string $end, string $location, string $language, int $tourists, array $s, string $ignoreBookingId = ''): string {
    if ($g['status'] !== 'APPROVED' || (int)$g['is_active'] !== 1) return 'This guide is not available for bookings.';
    if ($location !== '' && !in_array($location, gbDecode($g['service_areas']), true)) return "This guide does not cover $location.";
    if ($language !== '' && !in_array($language, gbDecode($g['languages']), true)) return "This guide does not guide in $language.";
    if ($tourists > (int)$g['max_group_size']) return 'This guide takes groups of up to ' . (int)$g['max_group_size'] . ' people.';
    $date = substr($start, 0, 10);
    $dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(int)(new DateTime($date))->format('N') - 1];
    if (!in_array($dow, gbDecode($g['working_days']), true)) return "This guide does not work on {$dow}days.";
    if (substr($end, 0, 10) !== $date) return 'The tour must end on the same day.';
    $t1 = substr($start, 11, 5); $t2 = substr($end, 11, 5);
    if (strcmp($t1, (string)$g['work_start']) < 0 || strcmp($t2, (string)$g['work_end']) > 0) return "This guide works {$g['work_start']} - {$g['work_end']}.";
    // leave / blocked dates
    $st = $pdo->prepare('SELECT * FROM guide_availability WHERE guide_id = ? AND date_from <= ? AND date_to >= ?');
    $st->execute([$g['id'], $date, $date]);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $l) {
        if (empty($l['start_time']) || empty($l['end_time'])) return 'The guide is not available on this date.';
        if (strcmp($t1, $l['end_time']) < 0 && strcmp($l['start_time'], $t2) < 0) return 'The guide is not available at this time.';
    }
    // other bookings, with the buffer between tours
    $buffer = gbInt($s, 'tour_buffer_minutes', 60);
    $from = (new DateTime($start))->modify('-1 day')->format('Y-m-d H:i:s');
    $to = (new DateTime($end))->modify('+1 day')->format('Y-m-d H:i:s');
    $ph = implode(',', array_fill(0, count(GB_HOLDING), '?'));
    $st = $pdo->prepare("SELECT id, status, start_at, end_at, respond_by FROM guide_bookings WHERE guide_id = ? AND status IN ($ph) AND start_at < ? AND end_at > ?");
    $st->execute(array_merge([$g['id']], GB_HOLDING, [$to, $from]));
    $now = guideNow();
    $ns = strtotime($start); $ne = strtotime($end);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
        if ($b['id'] === $ignoreBookingId) continue;
        if (in_array($b['status'], ['REQUESTED', 'ASSIGNED'], true) && !empty($b['respond_by']) && $b['respond_by'] < $now) continue; // expired request
        $bs = strtotime($b['start_at']); $be = strtotime($b['end_at']);
        if ($ns < $be + $buffer * 60 && $bs < $ne + $buffer * 60) return 'The guide is already booked around this time.';
    }
    return '';
}

/** Serialises bookings for one guide: MySQL row lock, SQLite write lock. Call inside a transaction. */
function gbLockGuide(PDO $pdo, string $guideId): void {
    if (guideIsSqlite($pdo)) $pdo->prepare('UPDATE tour_guides SET updated_at = updated_at WHERE id = ?')->execute([$guideId]);
    else $pdo->prepare('SELECT id FROM tour_guides WHERE id = ? FOR UPDATE')->execute([$guideId]);
}

// ---------------------------------------------------------------------------
// Wallet commission (same rules as BookingService: block when balance < 0 and the negative limit is reached)
// ---------------------------------------------------------------------------

function gbMaxNegative(PDO $pdo, array $s): int {
    try { $r = $pdo->query('SELECT max_negative_bookings FROM global_settings LIMIT 1')->fetch(PDO::FETCH_ASSOC); if ($r && (int)$r['max_negative_bookings'] > 0) return (int)$r['max_negative_bookings']; } catch (Throwable $e) {}
    return max(1, gbInt($s, 'max_negative_bookings', 2));
}

function gbWallet(PDO $pdo, string $vendorId): array {
    $st = $pdo->prepare('SELECT * FROM vendor_wallets WHERE vendor_id = ? LIMIT 1');
    $st->execute([$vendorId]);
    $w = $st->fetch(PDO::FETCH_ASSOC);
    if (!$w) {
        $pdo->prepare("INSERT INTO vendor_wallets (id, vendor_id, balance, reserved_commission, minimum_balance, negative_booking_count, created_at, updated_at) VALUES (?, ?, 0, 0, 5000, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)")
            ->execute(['wall_' . bin2hex(random_bytes(8)), $vendorId]);
        $st->execute([$vendorId]);
        $w = $st->fetch(PDO::FETCH_ASSOC);
    }
    return $w;
}

/** Returns null when charged, or an error array (WALLET_BLOCKED). Must run inside the caller's transaction. */
function gbChargeCommission(PDO $pdo, array $b, string $guideUserId, array $s): ?array {
    $fee = (int)$b['commission_amount'];
    if ($fee <= 0) return null;
    $w = gbWallet($pdo, $guideUserId);
    $bal = (float)$w['balance']; $neg = (int)($w['negative_booking_count'] ?? 0); $max = gbMaxNegative($pdo, $s);
    if ($bal < 0 && $neg >= $max) {
        return ['success' => false, 'code' => 'WALLET_BLOCKED', 'error' => 'Wallet recharge required. Your wallet balance is -₹' . number_format(abs($bal), 2) . ' and you have reached the limit of ' . $max . ' bookings with a negative balance. Recharge your wallet to confirm this booking.',
            'balance' => $bal, 'negative_booking_count' => $neg, 'max_negative_bookings' => $max];
    }
    $after = round($bal - $fee, 2);
    $newNeg = $after < 0 ? ($bal >= 0 ? 1 : $neg + 1) : 0;
    $pdo->prepare('UPDATE vendor_wallets SET balance = ?, negative_booking_count = ?, updated_at = CURRENT_TIMESTAMP WHERE vendor_id = ?')->execute([$after, $newNeg, $guideUserId]);
    $pdo->prepare("INSERT INTO wallet_transactions (id, vendor_id, amount, type, reference_id, status, description, balance_before, balance_after, admin_id, created_at) VALUES (?, ?, ?, 'debit', ?, 'Completed', ?, ?, ?, 'admin', CURRENT_TIMESTAMP)")
        ->execute(['tx_gd_' . bin2hex(random_bytes(8)), $guideUserId, $fee, $b['booking_code'], "WOW GOA commission for guide booking #{$b['booking_code']}", $bal, $after]);
    $pdo->prepare("INSERT INTO wallet_transactions (id, vendor_id, amount, type, reference_id, status, description, balance_before, balance_after, admin_id, created_at) VALUES (?, ?, ?, 'platform_revenue', ?, 'Completed', ?, NULL, NULL, 'superadmin', CURRENT_TIMESTAMP)")
        ->execute(['rev_gd_' . bin2hex(random_bytes(8)), $guideUserId, $fee, $b['booking_code'], "WOW GOA guide commission from {$guideUserId} for booking #{$b['booking_code']}"]);
    $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'COMMISSION', ?, 'WALLET', ?, 'COMPLETED', ?, ?, ?, ?)")
        ->execute([guideId('gpay'), $b['id'], $fee, $b['booking_code'], 'commission:' . $b['id'], $b['commission_percent'] . '% commission', $guideUserId, guideNow()]);
    return null;
}

/** Gives back part of the commission when a paid booking is refunded. Runs inside the caller's transaction. */
function gbReverseCommission(PDO $pdo, array $b, int $percent, array $actor): int {
    if (($b['commission_status'] ?? '') !== 'CHARGED' || $percent <= 0) return 0;
    $amt = (int)round((int)$b['commission_amount'] * $percent / 100);
    if ($amt <= 0) return 0;
    $st = $pdo->prepare('SELECT user_id FROM tour_guides WHERE id = ?'); $st->execute([$b['guide_id']]); $uid = (string)$st->fetchColumn();
    $w = gbWallet($pdo, $uid);
    $bal = (float)$w['balance']; $after = round($bal + $amt, 2);
    $pdo->prepare('UPDATE vendor_wallets SET balance = ?, negative_booking_count = ?, updated_at = CURRENT_TIMESTAMP WHERE vendor_id = ?')->execute([$after, $after >= 0 ? 0 : (int)$w['negative_booking_count'], $uid]);
    $pdo->prepare("INSERT INTO wallet_transactions (id, vendor_id, amount, type, reference_id, status, description, balance_before, balance_after, admin_id, created_at) VALUES (?, ?, ?, 'credit', ?, 'Completed', ?, ?, ?, 'admin', CURRENT_TIMESTAMP)")
        ->execute(['tx_gdr_' . bin2hex(random_bytes(8)), $uid, $amt, $b['booking_code'], "Commission returned ($percent%) - guide booking #{$b['booking_code']} cancelled", $bal, $after]);
    $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'COMMISSION_REVERSAL', ?, 'WALLET', ?, 'COMPLETED', ?, ?, ?, ?)")
        ->execute([guideId('gpay'), $b['id'], $amt, $b['booking_code'], 'commission_reversal:' . $b['id'], "$percent% returned", $actor['id'] ?? 'system', guideNow()]);
    return $amt;
}

// ---------------------------------------------------------------------------
// Booking state changes
// ---------------------------------------------------------------------------

/** Moves a booking from one of $from to $to (if it is still there), logs the event. */
function gbMove(PDO $pdo, array $b, array $from, string $to, ?array $actor, string $reason, array $set = [], bool $ownTx = true): array {
    $cols = ['status = ?', 'updated_at = ?']; $vals = [$to, guideNow()];
    foreach ($set as $c => $v) { $cols[] = "$c = ?"; $vals[] = $v; }
    $vals[] = $b['id'];
    $ph = implode(',', array_fill(0, count($from), '?'));
    if ($ownTx) $pdo->beginTransaction();
    try {
        $st = $pdo->prepare('UPDATE guide_bookings SET ' . implode(', ', $cols) . " WHERE id = ? AND status IN ($ph)");
        $st->execute(array_merge($vals, $from));
        if ($st->rowCount() !== 1) throw new RuntimeException('stale');
        gbEvent($pdo, $b['id'], $b['status'], $to, $actor, $reason);
        if ($ownTx) $pdo->commit();
    } catch (Throwable $e) {
        if ($ownTx && $pdo->inTransaction()) $pdo->rollBack();
        if ($e instanceof RuntimeException && $e->getMessage() === 'stale') guideFail('This booking was just changed. Please refresh and try again.', 409);
        throw $e;
    }
    return gbLoadBooking($pdo, $b['id']);
}

/** Ends the GPS session of a booking (completed / cancelled). Later location updates are refused. */
function gbCloseTracking(PDO $pdo, string $bookingId, string $state, string $reason): void {
    $pdo->prepare("UPDATE guide_tracking_sessions SET status = ?, ended_at = ?, end_reason = ? WHERE booking_id = ? AND status IN ('NOT_STARTED', 'ACTIVE', 'PAUSED')")
        ->execute([$state, guideNow(), $reason, $bookingId]);
}

/** Refund rule for a cancellation by $by (customer | guide | admin_guide_fault | admin_customer_fault | platform). */
function gbRefundPercent(array $b, string $by, array $s): int {
    if (!in_array($b['payment_status'], ['PAID'], true)) return 0;
    if (in_array($by, ['guide', 'admin_guide_fault', 'platform', 'guide_no_show'], true)) return 100;
    if ($by === 'customer_no_show') return gbInt($s, 'cancel_after_start_refund_percent', 0);
    $hours = (strtotime($b['start_at']) - strtotime(guideNow())) / 3600;
    if ($hours >= gbInt($s, 'cancel_full_refund_hours', 24)) return 100;
    if ($hours > 0) return gbInt($s, 'cancel_partial_refund_percent', 50);
    return gbInt($s, 'cancel_after_start_refund_percent', 0);
}

/** Cancels (or marks no-show) with the refund rule, returns commission, closes tracking. One transaction. */
function gbCancel(PDO $pdo, array $b, array $actor, string $by, string $reason, string $to = 'CANCELLED'): array {
    $s = gbSettings($pdo);
    $pct = gbRefundPercent($b, $by, $s);
    $paid = (int)$b['amount_paid'];
    $refund = (int)round($paid * $pct / 100);
    $allowed = $to === 'NO_SHOW' ? ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED'] : ['REQUESTED', 'PENDING_ASSIGNMENT', 'ASSIGNED', 'ACCEPTED', 'CONFIRMED', 'ON_THE_WAY', 'ARRIVED'];
    $pdo->beginTransaction();
    try {
        $set = ['cancel_reason' => $reason, 'cancelled_by' => ($actor['id'] ?? 'system') . ':' . $by, 'cancelled_at' => guideNow(), 'refund_percent' => $pct, 'refund_amount' => $refund];
        if ($refund > 0) $set['payment_status'] = 'REFUND_PENDING';
        $b2 = gbMove($pdo, $b, $allowed, $to, $actor, $reason, $set, false);
        $wow = gbIsWowgoa($b);
        if ($wow) {
            // WOW GOA kept the commission from the payment: give back the refunded part of it (for the reports)
            if (($b['commission_status'] ?? '') === 'RETAINED' && $pct > 0 && ($back = (int)round((int)$b['commission_amount'] * $pct / 100)) > 0) {
                $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'COMMISSION_REVERSAL', ?, 'RETAINED', ?, 'COMPLETED', ?, ?, ?, ?)")
                    ->execute([guideId('gpay'), $b['id'], $back, $b['booking_code'], 'commission_reversal:' . $b['id'], "$pct% of the commission given back with the refund", $actor['id'] ?? 'system', guideNow()]);
                $pdo->prepare("UPDATE guide_bookings SET commission_status = ? WHERE id = ?")->execute([$pct >= 100 ? 'REVERSED' : 'PARTLY_REVERSED', $b['id']]);
            }
            // the guide still gets their share of whatever the customer is not refunded (late cancellation, customer no-show)
            if ($b['payment_status'] === 'PAID') gbMarkPayoutDue($pdo, $b, $paid - $refund);
        } else {
            $returned = gbReverseCommission($pdo, $b, $pct, $actor);
            if ($returned > 0) $pdo->prepare("UPDATE guide_bookings SET commission_status = ? WHERE id = ?")->execute([$pct >= 100 ? 'REVERSED' : 'PARTLY_REVERSED', $b['id']]);
        }
        if ($refund > 0) {
            $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'REFUND', ?, ?, NULL, 'PENDING', ?, ?, ?, ?)")
                ->execute([guideId('gpay'), $b['id'], $refund, $wow ? 'WOWGOA_TO_CUSTOMER' : 'GUIDE_TO_CUSTOMER', 'refund:' . $b['id'], "$pct% refund due from " . ($wow ? 'WOW GOA' : 'the guide'), $actor['id'] ?? 'system', guideNow()]);
        }
        gbCloseTracking($pdo, $b['id'], 'STOPPED', $to === 'NO_SHOW' ? 'no_show' : 'cancelled');
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    return [gbLoadBooking($pdo, $b['id']), $pct, $refund];
}

// ---------------------------------------------------------------------------
// What each party may see
// ---------------------------------------------------------------------------

function gbGuidePublic(array $g, array $rating = []): array {
    return ['id' => $g['id'], 'guide_code' => $g['guide_code'], 'name' => $g['display_name'], 'has_photo' => !empty($g['photo_file']),
        'experience_years' => (int)$g['experience_years'], 'bio' => $g['bio'], 'languages' => gbDecode($g['languages']),
        'expertise' => gbDecode($g['expertise']), 'service_areas' => gbDecode($g['service_areas']), 'categories' => gbDecode($g['categories']),
        'preferred_locations' => $g['preferred_locations'], 'certifications' => $g['certifications'],
        'price_hourly' => (int)$g['price_hourly'], 'price_half_day' => (int)$g['price_half_day'], 'price_full_day' => (int)$g['price_full_day'],
        'price_extra_hour' => (int)$g['price_extra_hour'], 'max_group_size' => (int)$g['max_group_size'],
        'working_days' => gbDecode($g['working_days']), 'work_start' => $g['work_start'], 'work_end' => $g['work_end'],
        'verified' => $g['status'] === 'APPROVED', 'licensed' => !empty($g['licence_number']),
        'rating' => isset($rating['avg']) ? round((float)$rating['avg'], 1) : null, 'reviews' => (int)($rating['n'] ?? 0)];
}

function gbRatings(PDO $pdo, array $ids): array {
    if (!$ids) return [];
    $st = $pdo->prepare("SELECT guide_id, AVG(rating) avg, COUNT(*) n FROM guide_reviews WHERE status = 'PUBLISHED' AND guide_id IN (" . implode(',', array_fill(0, count($ids), '?')) . ') GROUP BY guide_id');
    $st->execute($ids);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $out[$r['guide_id']] = $r;
    return $out;
}

/** Booking as seen by $view: customer | guide | staff. Contact details only once the booking is confirmed. */
function gbView(PDO $pdo, array $b, string $view): array {
    $g = !empty($b['guide_id']) ? guideLoadById($pdo, $b['guide_id']) : null;
    $s = gbSettings($pdo);
    $contact = gbContact($b, $s);
    $wow = gbIsWowgoa($b);
    $out = [
        'id' => $b['id'], 'booking_code' => $b['booking_code'], 'status' => $b['status'], 'status_label' => GB_STATUS_LABELS[$b['status']] ?? $b['status'],
        'payment_status' => $b['payment_status'], 'payment_label' => GB_PAY_LABELS[$b['payment_status']] ?? $b['payment_status'],
        'assignment_method' => $b['assignment_method'], 'location' => $b['location'], 'meeting_point' => $b['meeting_point'],
        'meeting_lat' => $b['meeting_lat'] !== null ? (float)$b['meeting_lat'] : null, 'meeting_lng' => $b['meeting_lng'] !== null ? (float)$b['meeting_lng'] : null,
        'tour_date' => $b['tour_date'], 'start_at' => $b['start_at'], 'end_at' => $b['end_at'], 'duration_minutes' => (int)$b['duration_minutes'],
        'tourists' => (int)$b['tourists'], 'language' => $b['language'], 'experience_type' => $b['experience_type'], 'special_requests' => $b['special_requests'],
        'base_fee' => (int)$b['base_fee'], 'extra_hours_fee' => (int)$b['extra_hours_fee'], 'extras_fee' => (int)$b['extras_fee'],
        'tax_percent' => (float)$b['tax_percent'], 'tax_amount' => (int)$b['tax_amount'], 'total_amount' => (int)$b['total_amount'],
        'amount_due_now' => (int)$b['amount_due_now'], 'amount_paid' => (int)$b['amount_paid'], 'balance_due' => (int)$b['balance_due'],
        'utr_reference' => $b['utr_reference'], 'refund_percent' => (int)$b['refund_percent'], 'refund_amount' => (int)$b['refund_amount'],
        'respond_by' => $b['respond_by'], 'cancel_reason' => $b['cancel_reason'], 'linked_booking_id' => $b['linked_booking_id'],
        'created_at' => $b['created_at'], 'confirmed_at' => $b['confirmed_at'], 'completed_at' => $b['completed_at'],
        'customer_name' => $view === 'guide' ? gbShortName((string)$b['customer_name']) : $b['customer_name'],
        'pay_model' => $wow ? 'WOWGOA' : 'GUIDE', 'contact' => $contact,
        'guide' => $g ? ['id' => $g['id'], 'guide_code' => $g['guide_code'], 'name' => $g['display_name'], 'has_photo' => !empty($g['photo_file']),
            'languages' => gbDecode($g['languages']), 'experience_years' => (int)$g['experience_years']] : null,
    ];
    // Phone numbers: staff always; guide and customer only inside the contact window (2 h before the tour until it ends).
    // Before that they talk in the booking chat, so neither side can take the other off WOW GOA.
    if ($g && $view === 'staff') { $out['guide']['full_name'] = $g['full_name']; $out['guide']['phone'] = $g['phone']; $out['guide']['whatsapp'] = $g['whatsapp']; }
    if ($g && $view === 'customer' && $contact['open']) { $out['guide']['phone'] = $g['phone']; $out['guide']['whatsapp'] = $g['whatsapp']; }
    if ($view === 'staff' || ($view === 'guide' && $contact['open'])) { $out['customer_phone'] = $b['customer_phone']; }
    if ($view === 'staff') $out['customer_email'] = $b['customer_email'];
    if ($view === 'staff' || $view === 'guide') {
        $out['commission_percent'] = (float)$b['commission_percent']; $out['commission_amount'] = (int)$b['commission_amount']; $out['commission_status'] = $b['commission_status'];
        $out['guide_earning'] = gbGuideShare($b);
        $out['payout_status'] = $b['payout_status'] ?? 'NONE'; $out['payout_amount'] = (int)($b['payout_amount'] ?? 0); $out['payout_ref'] = $b['payout_ref'] ?? null; $out['payout_at'] = $b['payout_at'] ?? null;
    }
    if ($view === 'guide' && $wow) unset($out['utr_reference']); // WOW GOA checks the customer's payment, not the guide
    if ($view === 'staff') {
        $out['customer_id'] = $b['customer_id']; $out['cancelled_by'] = $b['cancelled_by']; $out['alert_flags'] = gbFlags($b);
        if ($g && $wow && in_array($b['payout_status'] ?? 'NONE', ['DUE', 'PAID'], true)) $out['payout_to'] = gbGuidePayTo($pdo, $g);
    }
    if ($view === 'staff' || $view === 'customer') $out['has_payment_proof'] = !empty($b['payment_proof']);
    // How to pay, once the guide has accepted: WOW GOA's UPI / QR (or, for older bookings, the guide's own)
    if ($g && $view !== 'guide' && in_array($b['status'], ['ACCEPTED', 'CONFIRMED'], true) && in_array($b['payment_status'], ['UNPAID', 'PAYMENT_FAILED', 'PAYMENT_PENDING'], true)) {
        $out['pay_to'] = $wow ? gbCompanyPayTo($pdo) : gbGuidePayTo($pdo, $g);
    }
    // booking chat: open while the booking is accepted / running; unread count for the viewer
    $out['chat'] = ['open' => in_array($b['status'], GB_CHAT_OPEN, true), 'unread' => $view === 'staff' ? 0 : gbChatUnread($pdo, $b['id'], $view)];
    // live tracking availability
    try {
        $st = $pdo->prepare('SELECT status, started_at, ended_at, last_server_at FROM guide_tracking_sessions WHERE booking_id = ?');
        $st->execute([$b['id']]);
        $out['tracking'] = $st->fetch(PDO::FETCH_ASSOC) ?: null;
    } catch (Throwable $e) { $out['tracking'] = null; }
    // review
    try {
        $st = $pdo->prepare('SELECT rating, comment, created_at FROM guide_reviews WHERE booking_id = ?');
        $st->execute([$b['id']]);
        $out['review'] = $st->fetch(PDO::FETCH_ASSOC) ?: null;
    } catch (Throwable $e) { $out['review'] = null; }
    return $out;
}

function gbEvents(PDO $pdo, string $bookingId, bool $withActors): array {
    $st = $pdo->prepare('SELECT from_status, to_status, actor_role, actor_id, reason, created_at FROM guide_booking_events WHERE booking_id = ? ORDER BY created_at, id');
    $st->execute([$bookingId]);
    return array_map(function ($e) use ($withActors) { if (!$withActors) unset($e['actor_id']); return $e; }, $st->fetchAll(PDO::FETCH_ASSOC));
}

// ---------------------------------------------------------------------------
// Housekeeping (runs at most once a minute on guide requests, and from guide_cron.php)
// ---------------------------------------------------------------------------

function gbMaintenance(PDO $pdo, bool $force = false): array {
    $s = gbSettings($pdo);
    $now = guideNow();
    if (!$force && !empty($s['last_maintenance_at']) && strtotime($now) - strtotime($s['last_maintenance_at']) < 60) return [];
    try { $pdo->prepare("UPDATE guide_settings SET setting_value = ?, updated_at = ? WHERE setting_key = 'last_maintenance_at'")->execute([$now, $now]); } catch (Throwable $e) {}
    $sys = ['id' => 'system', 'role' => 'system'];
    $done = ['expired_requests' => 0, 'returned_to_assignment' => 0, 'unpaid_cancelled' => 0, 'overdue_alerts' => 0, 'suspended_alerts' => 0, 'gps_rows_deleted' => 0];
    // 1. Guide did not answer in time
    foreach ($pdo->query("SELECT * FROM guide_bookings WHERE status IN ('REQUESTED', 'ASSIGNED') AND respond_by IS NOT NULL AND respond_by < " . $pdo->quote($now))->fetchAll(PDO::FETCH_ASSOC) as $b) {
        try {
            if ($b['status'] === 'REQUESTED') {
                $b2 = gbMove($pdo, $b, ['REQUESTED'], 'REJECTED', $sys, 'The guide did not respond within the time limit.', ['cancel_reason' => 'The guide did not respond in time.']);
                gbNotifyCustomer($pdo, $b2, 'Your guide did not respond', 'Your request ' . $b['booking_code'] . ' was not accepted in time. You can choose another guide, or let WOW GOA assign one for you.');
                gbNotifyStaff($pdo, 'Guide request expired', "Booking {$b['booking_code']}: the selected guide did not respond in time.", $b['id']);
                $done['expired_requests']++;
            } else {
                gbMove($pdo, $b, ['ASSIGNED'], 'PENDING_ASSIGNMENT', $sys, 'The assigned guide did not respond in time.', ['guide_id' => null, 'respond_by' => null]);
                gbNotifyStaff($pdo, 'Assigned guide did not respond', "Booking {$b['booking_code']} needs another guide.", $b['id']);
                $done['returned_to_assignment']++;
            }
        } catch (Throwable $e) {}
    }
    // 2. Accepted but never paid, and the tour time has come
    foreach ($pdo->query("SELECT * FROM guide_bookings WHERE status = 'ACCEPTED' AND payment_status IN ('UNPAID', 'PAYMENT_FAILED') AND start_at < " . $pdo->quote($now))->fetchAll(PDO::FETCH_ASSOC) as $b) {
        try {
            [$b2] = gbCancel($pdo, $b, $sys, 'platform', 'Not paid before the tour start time.');
            gbNotifyCustomer($pdo, $b2, 'Guide booking cancelled', "Booking {$b['booking_code']} was cancelled because the payment was not completed before the tour.");
            gbNotifyGuide($pdo, $b2, 'Booking cancelled - not paid', "Booking {$b['booking_code']} was cancelled because the customer did not pay.");
            $done['unpaid_cancelled']++;
        } catch (Throwable $e) {}
    }
    // 3. Tour not completed long after its end time: tell admin once (never auto-complete)
    $grace = gbInt($s, 'complete_grace_minutes', 60);
    $cut = (new DateTime($now))->modify("-$grace minutes")->format('Y-m-d H:i:s');
    foreach ($pdo->query("SELECT * FROM guide_bookings WHERE status IN ('ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS') AND end_at < " . $pdo->quote($cut))->fetchAll(PDO::FETCH_ASSOC) as $b) {
        $f = gbFlags($b);
        if (!empty($f['overdue_alert'])) continue;
        $f['overdue_alert'] = $now;
        $pdo->prepare('UPDATE guide_bookings SET alert_flags = ? WHERE id = ?')->execute([json_encode($f), $b['id']]);
        gbNotifyStaff($pdo, 'Tour not completed', "Booking {$b['booking_code']} ended at {$b['end_at']} but the guide has not completed it. Please check with the guide.", $b['id']);
        gbNotifyGuide($pdo, $b, 'Please complete your tour', "Booking {$b['booking_code']} is past its end time. Tap Complete tour when you finish.");
        gbAudit($pdo, $sys, 'OVERDUE_ALERT', 'booking', $b['id'], 'Not completed ' . $grace . ' minutes after the end time');
        $done['overdue_alerts']++;
    }
    // 4. Guide no longer approved / active, with open bookings
    foreach ($pdo->query("SELECT b.*, g.status AS g_status, g.is_active AS g_active FROM guide_bookings b JOIN tour_guides g ON g.id = b.guide_id WHERE b.status IN ('REQUESTED', 'ASSIGNED', 'ACCEPTED', 'CONFIRMED') AND (g.status != 'APPROVED' OR g.is_active != 1)")->fetchAll(PDO::FETCH_ASSOC) as $b) {
        try {
            if ($b['status'] === 'REQUESTED') {
                $b2 = gbMove($pdo, $b, ['REQUESTED'], 'REJECTED', $sys, 'The guide is no longer available.', ['cancel_reason' => 'The guide is no longer available.']);
                gbNotifyCustomer($pdo, $b2, 'Guide not available', "The guide for {$b['booking_code']} is no longer available. You can choose another guide or let WOW GOA assign one.");
            } elseif ($b['status'] === 'ASSIGNED') {
                gbMove($pdo, $b, ['ASSIGNED'], 'PENDING_ASSIGNMENT', $sys, 'The assigned guide is no longer available.', ['guide_id' => null, 'respond_by' => null]);
                gbNotifyStaff($pdo, 'Booking needs another guide', "Booking {$b['booking_code']}: the assigned guide is no longer available.", $b['id']);
            } else {
                $f = gbFlags($b);
                if (!empty($f['guide_unavailable_alert'])) continue;
                $f['guide_unavailable_alert'] = $now;
                $pdo->prepare('UPDATE guide_bookings SET alert_flags = ? WHERE id = ?')->execute([json_encode($f), $b['id']]);
                gbNotifyStaff($pdo, 'Booked guide suspended', "Booking {$b['booking_code']} ({$b['start_at']}) belongs to a guide who is suspended or inactive. Contact the customer and cancel or rearrange.", $b['id']);
                gbAudit($pdo, $sys, 'GUIDE_UNAVAILABLE_ALERT', 'booking', $b['id'], 'Guide status ' . $b['g_status']);
            }
            $done['suspended_alerts']++;
        } catch (Throwable $e) {}
    }
    // 5. GPS history retention
    $days = gbInt($s, 'gps_retention_days', 30);
    $old = (new DateTime($now))->modify("-$days days")->format('Y-m-d H:i:s');
    try { $st = $pdo->prepare('DELETE FROM guide_location_logs WHERE server_at < ?'); $st->execute([$old]); $done['gps_rows_deleted'] = $st->rowCount(); } catch (Throwable $e) {}
    return $done;
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

function gbHandle(PDO $pdo, string $action, array $p): bool {
    gbEnsureSchema($pdo);
    $map = [
        // public / customer
        'guide_search' => 'gbSearch', 'guide_public_profile' => 'gbPublicProfile', 'guide_quote' => 'gbQuote', 'guide_check_availability' => 'gbCheckAvailability',
        'guide_book_request' => 'gbBookRequest', 'guide_customer_bookings' => 'gbCustomerBookings', 'guide_booking_detail' => 'gbBookingDetail',
        'guide_payment_submit' => 'gbPaymentSubmit', 'guide_booking_cancel' => 'gbBookingCancel', 'guide_booking_let_admin_assign' => 'gbLetAdminAssign',
        'guide_review_submit' => 'gbReviewSubmit', 'guide_gps_live' => 'gbGpsLive', 'guide_public_options' => 'gbPublicOptions',
        'guide_chat_list' => 'gbChatList', 'guide_chat_send' => 'gbChatSend', 'guide_payment_proof' => 'gbPaymentProofView',
        // guide
        'guide_bookings_mine' => 'gbGuideBookings', 'guide_booking_respond' => 'gbGuideRespond', 'guide_payment_confirm' => 'gbPaymentConfirm',
        'guide_booking_status' => 'gbGuideStatus', 'guide_refund_done' => 'gbRefundDone', 'guide_earnings' => 'gbEarnings', 'guide_reviews_mine' => 'gbMyReviews',
        'guide_availability_list' => 'gbAvailabilityList', 'guide_availability_add' => 'gbAvailabilityAdd', 'guide_availability_delete' => 'gbAvailabilityDelete',
        'guide_price_request' => 'gbPriceRequest', 'guide_gps_start' => 'gbGpsStart', 'guide_gps_update' => 'gbGpsUpdate',
        'guide_gps_pause' => 'gbGpsPause', 'guide_gps_resume' => 'gbGpsResume', 'guide_dashboard' => 'gbGuideDashboard',
        // staff
        'guide_admin_bookings' => 'gbAdminBookings', 'guide_admin_eligible' => 'gbAdminEligible', 'guide_admin_assign' => 'gbAdminAssign',
        'guide_admin_booking_action' => 'gbAdminBookingAction', 'guide_admin_price_requests' => 'gbAdminPriceRequests', 'guide_admin_price_review' => 'gbAdminPriceReview',
        'guide_admin_reports' => 'gbAdminReports', 'guide_admin_tracking' => 'gbAdminTracking', 'guide_gps_history' => 'gbGpsHistory',
        'guide_settings_get' => 'gbSettingsGet', 'guide_settings_update' => 'gbSettingsUpdate', 'guide_admin_audit' => 'gbAdminAudit',
        'guide_maintenance_run' => 'gbMaintenanceRun',
    ];
    if (!isset($map[$action])) return false;
    gbMaintenance($pdo);
    ($map[$action])($pdo, $p);
    return true;
}

// ---------------------------------------------------------------------------
// Phase 5: public search, profile, quote
// ---------------------------------------------------------------------------

function gbPublicOptions(PDO $pdo, array $p): void {
    $s = gbSettings($pdo);
    guideJson(['success' => true, 'locations' => GUIDE_AREAS, 'languages' => GUIDE_LANGUAGES, 'expertise' => GUIDE_EXPERTISE,
        'min_booking_hours' => gbInt($s, 'min_booking_hours', 2), 'max_tour_hours' => gbInt($s, 'max_tour_hours', 12),
        'min_lead_hours' => gbInt($s, 'min_lead_hours', 3), 'max_advance_days' => gbInt($s, 'max_advance_days', 90),
        'payment_rule' => $s['payment_rule'], 'advance_percent' => gbInt($s, 'advance_percent', 30), 'payment_model' => $s['payment_model'], 'contact_window_hours' => gbInt($s, 'contact_window_hours', 2),
        'gst_percent' => is_numeric($s['gst_percent']) ? (float)$s['gst_percent'] : 0,
        'cancellation' => ['full_refund_hours' => gbInt($s, 'cancel_full_refund_hours', 24), 'partial_percent' => gbInt($s, 'cancel_partial_refund_percent', 50), 'after_start_percent' => gbInt($s, 'cancel_after_start_refund_percent', 0)]]);
}

function gbSearch(PDO $pdo, array $p): void {
    $s = gbSettings($pdo);
    $location = guideStr($p, 'location', 60); $language = guideStr($p, 'language', 30); $expertise = guideStr($p, 'expertise', 60);
    $minExp = is_numeric($p['min_experience'] ?? null) ? (int)$p['min_experience'] : 0;
    $maxPrice = is_numeric($p['max_hourly'] ?? null) ? (int)$p['max_hourly'] : 0;
    $tourists = max(1, (int)($p['tourists'] ?? 1));
    $sort = guideStr($p, 'sort', 20);
    $slot = null;
    if (!empty($p['tour_date']) && !empty($p['start_time']) && !empty($p['duration_hours'])) {
        $slot = gbSlot($p, $s);
        if (is_string($slot)) guideFail($slot, 422);
    }
    $rows = $pdo->query("SELECT * FROM tour_guides WHERE status = 'APPROVED' AND is_active = 1")->fetchAll(PDO::FETCH_ASSOC);
    $ratings = gbRatings($pdo, array_column($rows, 'id'));
    $out = [];
    foreach ($rows as $g) {
        if ($location !== '' && !in_array($location, gbDecode($g['service_areas']), true)) continue;
        if ($language !== '' && !in_array($language, gbDecode($g['languages']), true)) continue;
        if ($expertise !== '' && !in_array($expertise, gbDecode($g['expertise']), true)) continue;
        if ((int)$g['experience_years'] < $minExp) continue;
        if ($maxPrice > 0 && (int)$g['price_hourly'] > $maxPrice) continue;
        if ($tourists > (int)$g['max_group_size']) continue;
        $card = gbGuidePublic($g, $ratings[$g['id']] ?? []);
        if ($slot) {
            $why = gbGuideAvailable($pdo, $g, $slot[0], $slot[1], $location, $language, $tourists, $s);
            if ($why !== '') continue;
            $card['quote'] = gbPrice($g, $slot[2], $s);
            unset($card['quote']['commission_amount'], $card['quote']['commission_percent']);
        }
        $out[] = $card;
    }
    usort($out, function ($a, $b) use ($sort) {
        if ($sort === 'price') return $a['price_hourly'] <=> $b['price_hourly'];
        if ($sort === 'experience') return $b['experience_years'] <=> $a['experience_years'];
        return [($b['rating'] ?? 0), $b['reviews'], $b['experience_years']] <=> [($a['rating'] ?? 0), $a['reviews'], $a['experience_years']];
    });
    guideJson(['success' => true, 'guides' => $out, 'count' => count($out), 'checked_availability' => (bool)$slot]);
}

function gbPublicGuide(PDO $pdo, string $id): array {
    $g = guideLoadById($pdo, $id);
    if (!$g || $g['status'] !== 'APPROVED' || (int)$g['is_active'] !== 1) guideFail('This guide is not available.', 404);
    return $g;
}

function gbPublicProfile(PDO $pdo, array $p): void {
    $g = gbPublicGuide($pdo, guideStr($p, 'guide_id', 60));
    $r = gbRatings($pdo, [$g['id']]);
    $st = $pdo->prepare("SELECT rating, comment, customer_name, created_at FROM guide_reviews WHERE guide_id = ? AND status = 'PUBLISHED' ORDER BY created_at DESC LIMIT 20");
    $st->execute([$g['id']]);
    $reviews = array_map(function ($x) { $parts = preg_split('/\s+/', trim((string)$x['customer_name'])); $x['customer_name'] = ($parts[0] ?? 'Guest') . (count($parts) > 1 ? ' ' . mb_substr(end($parts), 0, 1) . '.' : ''); return $x; }, $st->fetchAll(PDO::FETCH_ASSOC));
    $completed = (int)$pdo->query("SELECT COUNT(*) FROM guide_bookings WHERE status = 'COMPLETED' AND guide_id = " . $pdo->quote($g['id']))->fetchColumn();
    $photos = [];
    if (!empty($g['photo_file'])) $photos[] = ['id' => 'profile', 'kind' => 'profile'];
    $st = $pdo->prepare("SELECT id FROM guide_documents WHERE guide_id = ? AND doc_type = 'gallery' AND is_current = 1 AND status = 'VERIFIED' ORDER BY uploaded_at, id");
    $st->execute([$g['id']]);
    foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $pid) $photos[] = ['id' => $pid, 'kind' => 'gallery'];
    guideJson(['success' => true, 'guide' => gbGuidePublic($g, $r[$g['id']] ?? []), 'reviews_list' => $reviews, 'completed_tours' => $completed, 'photos' => $photos]);
}

function gbQuote(PDO $pdo, array $p): void {
    $s = gbSettings($pdo);
    $g = gbPublicGuide($pdo, guideStr($p, 'guide_id', 60));
    $hours = $p['duration_hours'] ?? '';
    if (!is_numeric($hours) || (float)$hours < gbInt($s, 'min_booking_hours', 2) || (float)$hours > gbInt($s, 'max_tour_hours', 12)) guideFail('Choose between ' . gbInt($s, 'min_booking_hours', 2) . ' and ' . gbInt($s, 'max_tour_hours', 12) . ' hours.', 422);
    $q = gbPrice($g, (int)round((float)$hours * 60), $s);
    unset($q['commission_amount'], $q['commission_percent']);
    guideJson(['success' => true, 'quote' => $q]);
}

function gbCheckAvailability(PDO $pdo, array $p): void {
    $s = gbSettings($pdo);
    $g = gbPublicGuide($pdo, guideStr($p, 'guide_id', 60));
    $slot = gbSlot($p, $s);
    if (is_string($slot)) guideJson(['success' => true, 'available' => false, 'reason' => $slot]);
    $why = gbGuideAvailable($pdo, $g, $slot[0], $slot[1], guideStr($p, 'location', 60), guideStr($p, 'language', 30), max(1, (int)($p['tourists'] ?? 1)), $s);
    $q = gbPrice($g, $slot[2], $s); unset($q['commission_amount'], $q['commission_percent']);
    guideJson(['success' => true, 'available' => $why === '', 'reason' => $why, 'quote' => $q, 'start_at' => $slot[0], 'end_at' => $slot[1]]);
}

// ---------------------------------------------------------------------------
// Phase 5: customer booking request
// ---------------------------------------------------------------------------

function gbBookRequest(PDO $pdo, array $p): void {
    $actor = gbRequireCustomer($pdo);
    $s = gbSettings($pdo);
    // at most 10 requests per customer per hour
    $since = (new DateTime(guideNow()))->modify('-1 hour')->format('Y-m-d H:i:s');
    $st = $pdo->prepare('SELECT COUNT(*) FROM guide_bookings WHERE customer_id = ? AND created_at >= ?'); $st->execute([(string)$actor['id'], $since]);
    if ((int)$st->fetchColumn() >= 10) guideFail('Too many requests. Please try again later.', 429);

    $errors = [];
    $name = guideStr($p, 'customer_name', 150);
    if (mb_strlen($name) < 2) $errors['customer_name'] = 'Enter your name.';
    $phone = gbPhone10((string)($actor['phone'] ?? ''));
    if ($phone === '' && preg_match('/^c_(\d{10})$/', (string)$actor['id'], $m)) $phone = $m[1];
    if (strlen($phone) !== 10) $phone = gbPhone10(guideStr($p, 'customer_phone', 20));
    if (!preg_match('/^\d{10}$/', $phone)) $errors['customer_phone'] = 'Enter your 10-digit mobile number.';
    $email = strtolower(guideStr($p, 'customer_email', 190));
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) $errors['customer_email'] = 'Enter a valid email or leave it empty.';
    $location = guideStr($p, 'location', 60);
    if (!in_array($location, GUIDE_AREAS, true)) $errors['location'] = 'Choose where you want the tour.';
    $meeting = guideStr($p, 'meeting_point', 300);
    if (mb_strlen($meeting) < 5) $errors['meeting_point'] = 'Enter the meeting point (hotel name, landmark).';
    $lat = $p['meeting_lat'] ?? null; $lng = $p['meeting_lng'] ?? null;
    if ($lat !== null && $lat !== '' && (!is_numeric($lat) || !is_numeric($lng) || abs((float)$lat) > 90 || abs((float)$lng) > 180)) $errors['meeting_point'] = 'Invalid map location.';
    $tourists = (int)($p['tourists'] ?? 0);
    if ($tourists < 1 || $tourists > 60) $errors['tourists'] = 'Enter the number of people (1 to 60).';
    $language = guideStr($p, 'language', 30);
    if ($language !== '' && !in_array($language, GUIDE_LANGUAGES, true)) $errors['language'] = 'Choose a language from the list.';
    $exp = guideStr($p, 'experience_type', 60);
    if ($exp !== '' && !in_array($exp, GUIDE_EXPERTISE, true)) $exp = '';
    $special = guideStr($p, 'special_requests', 1000);
    $slot = gbSlot($p, $s);
    if (is_string($slot)) $errors['tour_date'] = $slot;
    // optional link to one of the customer's own WOW GOA bookings
    $linked = trim(ltrim(guideStr($p, 'linked_booking_id', 100), '#'));
    if ($linked !== '') {
        try { $st = $pdo->prepare('SELECT phone FROM bookings WHERE id = ? LIMIT 1'); $st->execute([$linked]); $bp = $st->fetchColumn(); }
        catch (Throwable $e) { $bp = false; }
        if ($bp === false || gbPhone10((string)$bp) !== $phone) $errors['linked_booking_id'] = 'That booking number is not one of your bookings.';
    }
    if ($errors) guideFail('Please correct the highlighted fields.', 422, ['fields' => $errors]);

    $guideId = guideStr($p, 'guide_id', 60);
    $method = $guideId !== '' ? 'CUSTOMER_SELECT' : 'ADMIN_ASSIGN';
    $now = guideNow();
    $id = guideId('gb');
    $pdo->beginTransaction();
    try {
        $code = gbNewCode($pdo);
        $priceSet = [];
        $g = null;
        if ($method === 'CUSTOMER_SELECT') {
            $g = guideLoadById($pdo, $guideId);
            if (!$g) throw new DomainException('This guide is not available.');
            gbLockGuide($pdo, $g['id']);
            $g = guideLoadById($pdo, $g['id']); // fresh after the lock
            $why = gbGuideAvailable($pdo, $g, $slot[0], $slot[1], $location, $language, $tourists, $s);
            if ($why !== '') throw new DomainException($why);
            $q = gbPrice($g, $slot[2], $s);
            $respondBy = (new DateTime($now))->modify('+' . gbInt($s, 'accept_deadline_minutes', 120) . ' minutes');
            if ($respondBy->format('Y-m-d H:i:s') > $slot[0]) $respondBy = new DateTime($slot[0]);
            $priceSet = $q + ['respond_by' => $respondBy->format('Y-m-d H:i:s'), 'status' => 'REQUESTED'];
        } else {
            $priceSet = ['status' => 'PENDING_ASSIGNMENT', 'respond_by' => null];
        }
        $snapshot = $g ? json_encode(['guide_rates' => $priceSet['rates'], 'plan' => $priceSet['plan'], 'commission_percent' => $priceSet['commission_percent'], 'tax_percent' => $priceSet['tax_percent'], 'payment_rule' => $priceSet['payment_rule'], 'at' => $now]) : null;
        $pdo->prepare('INSERT INTO guide_bookings (id, booking_code, customer_id, customer_name, customer_phone, customer_email, guide_id, assignment_method, linked_booking_id, location, meeting_point, meeting_lat, meeting_lng,
                tour_date, start_at, end_at, duration_minutes, tourists, language, experience_type, special_requests, price_snapshot, base_fee, extra_hours_fee, extras_fee, tax_percent, tax_amount, total_amount,
                commission_percent, commission_amount, amount_due_now, balance_due, status, payment_status, respond_by, commission_status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$id, $code, (string)$actor['id'], $name, $phone, $email ?: null, $g['id'] ?? null, $method, $linked ?: null, $location, $meeting,
                ($lat !== null && $lat !== '') ? (float)$lat : null, ($lng !== null && $lng !== '') ? (float)$lng : null,
                $slot[3], $slot[0], $slot[1], $slot[2], $tourists, $language ?: null, $exp ?: null, $special ?: null, $snapshot,
                $priceSet['base_fee'] ?? 0, $priceSet['extra_hours_fee'] ?? 0, 0, $priceSet['tax_percent'] ?? 0, $priceSet['tax_amount'] ?? 0, $priceSet['total'] ?? 0,
                $priceSet['commission_percent'] ?? 0, $priceSet['commission_amount'] ?? 0, $priceSet['amount_due_now'] ?? 0, $priceSet['balance_due'] ?? 0,
                $priceSet['status'], 'UNPAID', $priceSet['respond_by'], 'NONE', $now, $now]);
        $pdo->prepare('UPDATE guide_bookings SET pay_model = ? WHERE id = ?')->execute([$s['payment_model'] === 'GUIDE' ? 'GUIDE' : 'WOWGOA', $id]);
        gbEvent($pdo, $id, null, $priceSet['status'], $actor, $method === 'CUSTOMER_SELECT' ? 'Customer requested this guide.' : 'Customer asked WOW GOA to assign a guide.');
        $pdo->commit();
    } catch (DomainException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideFail($e->getMessage(), 409, ['fields' => ['guide_id' => $e->getMessage()]]);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('guide booking: ' . $e->getMessage());
        guideFail('Your request could not be saved. Please try again.', 500);
    }
    $b = gbLoadBooking($pdo, $id);
    if ($method === 'CUSTOMER_SELECT') {
        gbNotifyGuide($pdo, $b, 'New booking request', gbShortName($name) . " requested you for {$b['tour_date']} " . substr($b['start_at'], 11, 5) . " ({$tourists} people, {$location}). Please accept or decline by " . substr((string)$b['respond_by'], 11, 5) . '.');
    } else {
        gbNotifyStaff($pdo, 'Guide assignment needed', "{$name} asked WOW GOA to assign a guide for {$b['tour_date']} " . substr($b['start_at'], 11, 5) . " in {$location} ({$tourists} people).", $id);
    }
    gbNotifyCustomer($pdo, $b, 'Guide request received', $method === 'CUSTOMER_SELECT' ? 'Your guide will accept or decline soon. You pay only after the guide accepts.' : 'WOW GOA will assign a suitable guide and let you know. You pay only after the guide accepts.');
    guideJson(['success' => true, 'booking' => gbView($pdo, $b, 'customer'), 'message' => $method === 'CUSTOMER_SELECT' ? 'Request sent to the guide.' : 'Request sent. WOW GOA will assign a guide.']);
}

function gbAccessBooking(PDO $pdo, array $p, string $key = 'booking_id'): array {
    $actor = gbActor($pdo);
    $b = gbLoadBooking($pdo, guideStr($p, $key, 60));
    if (!$b) guideFail('Booking not found.', 404);
    if (guideIsStaff($actor)) return [$actor, $b, 'staff'];
    if (gbCustomerOwns($actor, $b)) return [$actor, $b, 'customer'];
    $g = gbGuideOfActor($pdo, $actor);
    if ($g && (string)$b['guide_id'] === (string)$g['id']) return [$actor, $b, 'guide'];
    guideFail('Booking not found.', 404);
    return [];
}

function gbCustomerBookings(PDO $pdo, array $p): void {
    $actor = gbRequireCustomer($pdo);
    $phone = gbPhone10((string)($actor['phone'] ?? ''));
    if ($phone === '' && preg_match('/^c_(\d{10})$/', (string)$actor['id'], $m)) $phone = $m[1];
    $st = $pdo->prepare('SELECT * FROM guide_bookings WHERE customer_id = ? OR (? != \'\' AND customer_phone = ?) ORDER BY start_at DESC LIMIT 100');
    $st->execute([(string)$actor['id'], $phone, $phone]);
    guideJson(['success' => true, 'bookings' => array_map(function ($b) use ($pdo) { return gbView($pdo, $b, 'customer'); }, $st->fetchAll(PDO::FETCH_ASSOC))]);
}

function gbBookingDetail(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    guideJson(['success' => true, 'booking' => gbView($pdo, $b, $view), 'events' => gbEvents($pdo, $b['id'], $view === 'staff'), 'view' => $view]);
}

function gbLetAdminAssign(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    if ($view !== 'customer') guideFail('Only the customer can ask for this.', 403);
    if ($b['status'] !== 'REJECTED') guideFail('This request is still active.', 409);
    if (strtotime($b['start_at']) < strtotime(guideNow()) + 3600) guideFail('The tour time is too close. Please make a new request.', 409);
    $b2 = gbMove($pdo, $b, ['REJECTED'], 'PENDING_ASSIGNMENT', $actor, 'Customer agreed that WOW GOA assigns another guide.',
        ['guide_id' => null, 'assignment_method' => 'ADMIN_ASSIGN', 'respond_by' => null, 'cancel_reason' => null]);
    gbNotifyStaff($pdo, 'Guide assignment needed', "Customer agreed that WOW GOA assigns a guide for {$b['booking_code']}.", $b['id']);
    guideJson(['success' => true, 'booking' => gbView($pdo, $b2, 'customer'), 'message' => 'WOW GOA will assign a guide and let you know.']);
}

// ---------------------------------------------------------------------------
// Admin assignment
// ---------------------------------------------------------------------------

function gbRequireStaffActor(PDO $pdo): array {
    $a = gbActor($pdo);
    if (!guideIsStaff($a)) guideFail('Only WOW GOA Admin or Super Admin can do this.', 403);
    return $a;
}

function gbAdminEligible(PDO $pdo, array $p): void {
    gbRequireStaffActor($pdo);
    $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60));
    if (!$b) guideFail('Booking not found.', 404);
    $s = gbSettings($pdo);
    $rows = $pdo->query("SELECT * FROM tour_guides WHERE status = 'APPROVED' AND is_active = 1")->fetchAll(PDO::FETCH_ASSOC);
    $ratings = gbRatings($pdo, array_column($rows, 'id'));
    $out = [];
    foreach ($rows as $g) {
        $why = gbGuideAvailable($pdo, $g, $b['start_at'], $b['end_at'], (string)$b['location'], (string)$b['language'], (int)$b['tourists'], $s, $b['id']);
        $card = gbGuidePublic($g, $ratings[$g['id']] ?? []);
        $card['full_name'] = $g['full_name']; $card['phone'] = $g['phone'];
        $card['available'] = $why === ''; $card['reason'] = $why;
        $card['quote_total'] = gbPrice($g, (int)$b['duration_minutes'], $s)['total'];
        $out[] = $card;
    }
    usort($out, function ($x, $y) { return [$y['available'], $y['rating'] ?? 0, $y['experience_years']] <=> [$x['available'], $x['rating'] ?? 0, $x['experience_years']]; });
    guideJson(['success' => true, 'guides' => $out]);
}

function gbAdminAssign(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    $s = gbSettings($pdo);
    $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60));
    if (!$b) guideFail('Booking not found.', 404);
    if ($b['status'] !== 'PENDING_ASSIGNMENT') guideFail('This booking is not waiting for a guide (now: ' . (GB_STATUS_LABELS[$b['status']] ?? $b['status']) . ').', 409);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g) guideFail('Guide not found.', 404);
    $pdo->beginTransaction();
    try {
        gbLockGuide($pdo, $g['id']);
        $g = guideLoadById($pdo, $g['id']);
        $why = gbGuideAvailable($pdo, $g, $b['start_at'], $b['end_at'], (string)$b['location'], (string)$b['language'], (int)$b['tourists'], $s, $b['id']);
        if ($why !== '') throw new DomainException($why);
        $q = gbPrice($g, (int)$b['duration_minutes'], $s, (int)$b['extras_fee']);
        $respondBy = (new DateTime(guideNow()))->modify('+' . gbInt($s, 'accept_deadline_minutes', 120) . ' minutes');
        if ($respondBy->format('Y-m-d H:i:s') > $b['start_at']) $respondBy = new DateTime($b['start_at']);
        $snapshot = json_encode(['guide_rates' => $q['rates'], 'plan' => $q['plan'], 'commission_percent' => $q['commission_percent'], 'tax_percent' => $q['tax_percent'], 'payment_rule' => $q['payment_rule'], 'at' => guideNow()]);
        $b2 = gbMove($pdo, $b, ['PENDING_ASSIGNMENT'], 'ASSIGNED', $actor, 'Assigned ' . $g['display_name'] . ' (' . $g['guide_code'] . ').' . (guideStr($p, 'note', 300) !== '' ? ' ' . guideStr($p, 'note', 300) : ''), [
            'guide_id' => $g['id'], 'respond_by' => $respondBy->format('Y-m-d H:i:s'), 'price_snapshot' => $snapshot,
            'base_fee' => $q['base_fee'], 'extra_hours_fee' => $q['extra_hours_fee'], 'tax_percent' => $q['tax_percent'], 'tax_amount' => $q['tax_amount'],
            'total_amount' => $q['total'], 'commission_percent' => $q['commission_percent'], 'commission_amount' => $q['commission_amount'],
            'amount_due_now' => $q['amount_due_now'], 'balance_due' => $q['balance_due']], false);
        gbAudit($pdo, $actor, 'ASSIGN_GUIDE', 'booking', $b['id'], ['guide_id' => $g['id']]);
        $pdo->commit();
    } catch (DomainException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideFail($e->getMessage(), 409);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    gbNotifyGuide($pdo, $b2, 'WOW GOA assigned you a tour', "Booking {$b2['booking_code']}: {$b2['tour_date']} " . substr($b2['start_at'], 11, 5) . " in {$b2['location']} ({$b2['tourists']} people). Please accept or decline.");
    gbNotifyCustomer($pdo, $b2, 'Guide assigned', 'WOW GOA assigned ' . $g['display_name'] . ' to your tour. You will be asked to pay once the guide accepts.');
    guideJson(['success' => true, 'message' => 'Guide assigned. Waiting for the guide to accept.', 'booking' => gbView($pdo, $b2, 'staff')]);
}

// ---------------------------------------------------------------------------
// Guide: accept / decline, payment, tour status
// ---------------------------------------------------------------------------

function gbRequireGuideBooking(PDO $pdo, array $p): array {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60));
    if (!$b || (string)$b['guide_id'] !== (string)$g['id']) guideFail('Booking not found.', 404);
    return [$actor, $g, $b];
}

function gbGuideRespond(PDO $pdo, array $p): void {
    [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    $s = gbSettings($pdo);
    $decision = strtolower(guideStr($p, 'decision', 10));
    if (!in_array($b['status'], ['REQUESTED', 'ASSIGNED'], true)) guideFail('This request is no longer waiting for your answer (' . (GB_STATUS_LABELS[$b['status']] ?? $b['status']) . ').', 409);
    if (!empty($b['respond_by']) && $b['respond_by'] < guideNow()) guideFail('The time to answer this request has passed.', 409);
    if ($decision === 'accept') {
        if ($g['status'] !== 'APPROVED' || (int)$g['is_active'] !== 1) guideFail('Your account is not active for bookings.', 403);
        $pdo->beginTransaction();
        try {
            gbLockGuide($pdo, $g['id']);
            $why = gbGuideAvailable($pdo, guideLoadById($pdo, $g['id']), $b['start_at'], $b['end_at'], '', '', (int)$b['tourists'], $s, $b['id']);
            if ($why !== '') throw new DomainException($why);
            $b2 = gbMove($pdo, $b, ['REQUESTED', 'ASSIGNED'], 'ACCEPTED', $actor, 'Guide accepted.', ['accepted_at' => guideNow(), 'respond_by' => null], false);
            $pdo->commit();
        } catch (DomainException $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            guideFail($e->getMessage(), 409);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
        $hasPay = count(gbGuidePayTo($pdo, $g)) > 0;
        if (gbIsWowgoa($b2)) {
            gbNotifyCustomer($pdo, $b2, 'Your guide accepted', "{$g['display_name']} accepted booking {$b2['booking_code']}. Please pay ₹" . number_format((int)$b2['amount_due_now']) . " to WOW GOA (UPI shown in My Guide Bookings) and enter the UTR number.");
            guideJson(['success' => true, 'message' => 'Accepted. The customer now pays WOW GOA; you will see when it is confirmed.' . ($hasPay ? '' : ' Add your UPI / QR in Payment Settings so WOW GOA can pay you after the tour.'), 'booking' => gbView($pdo, $b2, 'guide'), 'needs_payment_method' => !$hasPay]);
        }
        gbNotifyCustomer($pdo, $b2, 'Your guide accepted', "{$g['display_name']} accepted booking {$b2['booking_code']}. Please pay ₹" . number_format((int)$b2['amount_due_now']) . " to the guide's UPI shown in My Guide Bookings and enter the UTR number.");
        guideJson(['success' => true, 'message' => 'Accepted. The customer will now pay you.' . ($hasPay ? '' : ' Add your UPI / QR in Payment Settings so the customer can pay you.'), 'booking' => gbView($pdo, $b2, 'guide'), 'needs_payment_method' => !$hasPay]);
    }
    if ($decision === 'reject') {
        $reason = guideStr($p, 'reason', 500);
        if (mb_strlen($reason) < 3) guideFail('Please give a short reason.', 422);
        if ($b['status'] === 'ASSIGNED') {
            $b2 = gbMove($pdo, $b, ['ASSIGNED'], 'PENDING_ASSIGNMENT', $actor, 'Guide declined: ' . $reason, ['guide_id' => null, 'respond_by' => null]);
            gbNotifyStaff($pdo, 'Guide declined an assignment', "Booking {$b['booking_code']} needs another guide. Reason: $reason", $b['id']);
        } else {
            $b2 = gbMove($pdo, $b, ['REQUESTED'], 'REJECTED', $actor, 'Guide declined: ' . $reason, ['respond_by' => null, 'cancel_reason' => 'The guide declined: ' . $reason]);
            gbNotifyCustomer($pdo, $b2, 'Guide not available', "{$g['display_name']} cannot take booking {$b['booking_code']}. You can choose another guide, or let WOW GOA assign one.");
        }
        guideJson(['success' => true, 'message' => 'Declined.', 'booking' => gbView($pdo, $b2, 'guide')]);
    }
    guideFail('Choose Accept or Decline.');
}

/** Customer: "I have paid" with the UPI transaction reference (UTR). */
function gbPaymentSubmit(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    if ($view !== 'customer') guideFail('Only the customer can submit the payment.', 403);
    if ($b['status'] !== 'ACCEPTED' || !in_array($b['payment_status'], ['UNPAID', 'PAYMENT_FAILED'], true)) guideFail('This booking is not waiting for payment.', 409);
    $utr = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', guideStr($p, 'utr', 60)));
    if (strlen($utr) < 8 || strlen($utr) > 30) guideFail('Enter the UPI transaction reference (UTR), 8 to 30 letters or numbers.', 422);
    $wow = gbIsWowgoa($b);
    // optional payment screenshot, stored privately (staff and the customer can open it)
    $proof = null;
    if (!empty($_FILES['proof']) && ($_FILES['proof']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
        require_once __DIR__ . '/security_guards.php';
        $ext = strtolower(pathinfo((string)($_FILES['proof']['name'] ?? ''), PATHINFO_EXTENSION));
        if (!in_array($ext, ['jpg', 'jpeg', 'png', 'webp', 'avif', 'pdf'], true)) guideFail('The screenshot must be a JPG, PNG, WEBP or PDF.', 422);
        try { $proof = wgStorePrivateUpload($_FILES['proof'], 'guide_payments', 'pay', 6291456); }
        catch (Throwable $e) { guideFail($e->getMessage(), 422); }
    }
    $pdo->beginTransaction();
    try {
        $dup = $pdo->prepare("SELECT booking_id FROM guide_payments WHERE kind = 'PAYMENT' AND reference = ? AND status != 'FAILED' LIMIT 1");
        $dup->execute([$utr]);
        $other = $dup->fetchColumn();
        if ($other !== false && $other !== $b['id']) throw new DomainException('This UTR was already used for another booking.');
        $pdo->prepare("UPDATE guide_payments SET status = 'SUPERSEDED' WHERE booking_id = ? AND kind = 'PAYMENT' AND status = 'PENDING'")->execute([$b['id']]);
        $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'PAYMENT', ?, 'UPI_DIRECT', ?, 'PENDING', ?, ?, ?, ?)")
            ->execute([guideId('gpay'), $b['id'], (int)$b['amount_due_now'], $utr, 'pay:' . $b['id'] . ':' . $utr . ':' . bin2hex(random_bytes(4)), $wow ? 'Customer says paid to WOW GOA' : 'Customer says paid to the guide', (string)$actor['id'], guideNow()]);
        $set = ['payment_status' => 'PAYMENT_PENDING', 'utr_reference' => $utr, 'payment_submitted_at' => guideNow()];
        if ($proof) $set['payment_proof'] = $proof;
        $b2 = gbMove($pdo, $b, ['ACCEPTED'], 'ACCEPTED', $actor, 'Customer submitted payment UTR ' . $utr . ($proof ? ' with a screenshot' : ''), $set, false);
        $pdo->commit();
    } catch (DomainException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideFail($e->getMessage(), 409);
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideFail('This payment was already submitted.', 409);
    }
    if ($wow) {
        gbNotifyStaff($pdo, 'Guide booking payment to check', "Booking {$b['booking_code']}: ₹" . number_format((int)$b['amount_due_now']) . " paid to WOW GOA with UTR $utr" . ($proof ? ' (screenshot attached)' : '') . '. Check the bank / UPI account and confirm.', $b['id']);
        guideJson(['success' => true, 'message' => 'Thank you. WOW GOA will check your payment and confirm the booking.', 'booking' => gbView($pdo, $b2, 'customer')]);
    }
    gbNotifyGuide($pdo, $b2, 'Customer says they paid', "Booking {$b['booking_code']}: ₹" . number_format((int)$b['amount_due_now']) . " with UTR $utr. Check your UPI app and confirm the payment.");
    guideJson(['success' => true, 'message' => 'Thank you. The guide will confirm the payment.', 'booking' => gbView($pdo, $b2, 'customer')]);
}

/** Guide confirms the money arrived (or not). Confirming charges the commission and confirms the booking. */
function gbPaymentConfirm(PDO $pdo, array $p, ?array $overrideActor = null): void {
    if ($overrideActor) { $actor = $overrideActor; $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60)); $g = guideLoadById($pdo, (string)$b['guide_id']); }
    else [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    if (!$b) guideFail('Booking not found.', 404);
    $wow = gbIsWowgoa($b);
    if ($wow && !$overrideActor) guideFail('WOW GOA checks the customer payment for this booking. You will be told when it is confirmed.', 403);
    $s = gbSettings($pdo);
    $received = in_array(strtolower(guideStr($p, 'received', 10)), ['1', 'yes', 'true'], true);
    if ($b['status'] !== 'ACCEPTED' || !in_array($b['payment_status'], ['PAYMENT_PENDING', 'UNPAID', 'PAYMENT_FAILED'], true)) guideFail('This booking is not waiting for a payment confirmation.', 409);
    if (!$received) {
        if ($b['payment_status'] !== 'PAYMENT_PENDING') guideFail('The customer has not submitted a payment yet.', 409);
        $pdo->beginTransaction();
        $who = $overrideActor ? 'WOW GOA' : 'Guide';
        $b2 = gbMove($pdo, $b, ['ACCEPTED'], 'ACCEPTED', $actor, "$who: payment not received" . (guideStr($p, 'reason', 300) !== '' ? ' - ' . guideStr($p, 'reason', 300) : ''), ['payment_status' => 'PAYMENT_FAILED'], false);
        $pdo->prepare("UPDATE guide_payments SET status = 'FAILED' WHERE booking_id = ? AND kind = 'PAYMENT' AND status = 'PENDING'")->execute([$b['id']]);
        $pdo->commit();
        gbNotifyCustomer($pdo, $b2, 'Payment not received', ($overrideActor ? 'WOW GOA' : 'The guide') . " could not find your payment for {$b['booking_code']}. Please check the UPI ID and the UTR number and submit again.");
        guideJson(['success' => true, 'message' => 'The customer was asked to check the payment.', 'booking' => gbView($pdo, $b2, $overrideActor ? 'staff' : 'guide')]);
    }
    $pdo->beginTransaction();
    try {
        // re-read inside the transaction so two confirmations cannot both charge
        gbLockGuide($pdo, $g['id']);
        $b = gbLoadBooking($pdo, $b['id']);
        if ($b['status'] !== 'ACCEPTED') throw new DomainException('stale');
        if ($wow) {
            // WOW GOA received the money and keeps its commission; the guide is paid out after the tour
            if ((int)$b['commission_amount'] > 0) $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'COMMISSION', ?, 'RETAINED', ?, 'COMPLETED', ?, ?, ?, ?)")
                ->execute([guideId('gpay'), $b['id'], (int)$b['commission_amount'], $b['booking_code'], 'commission:' . $b['id'], $b['commission_percent'] . '% commission kept from the customer payment', (string)$actor['id'], guideNow()]);
        } else {
            $block = gbChargeCommission($pdo, $b, (string)$g['user_id'], $s);
            if ($block) { $pdo->rollBack(); http_response_code(402); echo json_encode($block); exit; }
        }
        $pdo->prepare("UPDATE guide_payments SET status = 'COMPLETED' WHERE booking_id = ? AND kind = 'PAYMENT' AND status = 'PENDING'")->execute([$b['id']]);
        if ($b['payment_status'] !== 'PAYMENT_PENDING') {
            $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'PAYMENT', ?, 'DIRECT', ?, 'COMPLETED', ?, ?, ?, ?)")
                ->execute([guideId('gpay'), $b['id'], (int)$b['amount_due_now'], guideStr($p, 'reference', 60) ?: null, 'pay:' . $b['id'] . ':direct', 'Payment received (confirmed by ' . gbRole($actor) . ')', (string)$actor['id'], guideNow()]);
        }
        $b2 = gbMove($pdo, $b, ['ACCEPTED'], 'CONFIRMED', $actor, 'Payment received; commission charged.', [
            'payment_status' => 'PAID', 'amount_paid' => (int)$b['amount_due_now'], 'payment_confirmed_at' => guideNow(), 'confirmed_at' => guideNow(),
            'commission_status' => (int)$b['commission_amount'] > 0 ? ($wow ? 'RETAINED' : 'CHARGED') : 'NONE'], false);
        $pdo->prepare("INSERT INTO guide_tracking_sessions (id, booking_id, guide_id, status) VALUES (?, ?, ?, 'NOT_STARTED')")->execute([guideId('gts'), $b['id'], $g['id']]);
        $pdo->commit();
    } catch (DomainException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideFail('This booking was just changed. Please refresh.', 409);
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('guide payment confirm: ' . $e->getMessage());
        guideFail('The payment could not be confirmed. Please try again.', 500);
    }
    $c = gbContact($b2, $s);
    gbNotifyCustomer($pdo, $b2, 'Guide booking confirmed', "Booking {$b2['booking_code']} is confirmed. Your guide: {$g['display_name']}. Meeting point: {$b2['meeting_point']} on {$b2['tour_date']} at " . substr($b2['start_at'], 11, 5) . ". Your guide's phone number appears in My Guide Bookings " . $c['hours_before'] . " hours before the tour; until then you can chat with your guide there.");
    if ($wow) gbNotifyGuide($pdo, $b2, 'Booking confirmed', "Booking {$b2['booking_code']} is paid and confirmed ({$b2['tour_date']} " . substr($b2['start_at'], 11, 5) . "). You will be paid ₹" . number_format(gbGuideShare($b2)) . ' after the tour.');
    guideJson(['success' => true, 'message' => 'Payment confirmed. The booking is confirmed.', 'booking' => gbView($pdo, $b2, $overrideActor ? 'staff' : 'guide')]);
}

function gbGuideStatus(PDO $pdo, array $p): void {
    [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    $op = strtolower(guideStr($p, 'op', 20));
    $now = guideNow();
    $start = strtotime($b['start_at']); $t = strtotime($now);
    if ($op === 'on_the_way') {
        if ($t < $start - 3 * 3600) guideFail('You can start heading to the meeting point up to 3 hours before the tour.', 409);
        $b2 = gbMove($pdo, $b, ['CONFIRMED'], 'ON_THE_WAY', $actor, 'Guide on the way.');
        gbNotifyCustomer($pdo, $b2, 'Your guide is on the way', "{$g['display_name']} is heading to {$b['meeting_point']}.");
    } elseif ($op === 'arrived') {
        if ($t < $start - 3 * 3600) guideFail('Too early for this booking.', 409);
        $b2 = gbMove($pdo, $b, ['CONFIRMED', 'ON_THE_WAY'], 'ARRIVED', $actor, 'Guide at the meeting point.', ['arrived_at' => $now]);
        gbNotifyCustomer($pdo, $b2, 'Your guide has arrived', "{$g['display_name']} is at {$b['meeting_point']}.");
    } elseif ($op === 'start') {
        if ($t < $start - 3600) guideFail('The tour can start at most 1 hour before its booked time.', 409);
        $b2 = gbMove($pdo, $b, ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED'], 'IN_PROGRESS', $actor, 'Tour started.', ['started_at' => $now]);
        gbNotifyCustomer($pdo, $b2, 'Your tour has started', 'Enjoy your tour!');
    } elseif ($op === 'complete') {
        if ($b['status'] !== 'IN_PROGRESS') guideFail('Start the tour before completing it.', 409);
        $set = ['completed_at' => $now];
        if ((int)$b['balance_due'] > 0) {
            if (!in_array(strtolower(guideStr($p, 'balance_received', 5)), ['1', 'yes', 'true'], true)) guideFail('Confirm that you received the remaining ₹' . number_format((int)$b['balance_due']) . ' before completing.', 422);
            $set['amount_paid'] = (int)$b['amount_paid'] + (int)$b['balance_due']; $set['balance_due'] = 0;
        }
        $pdo->beginTransaction();
        try {
            $b2 = gbMove($pdo, $b, ['IN_PROGRESS'], 'COMPLETED', $actor, 'Tour completed.', $set, false);
            $payout = $b['payment_status'] === 'PAID' ? gbMarkPayoutDue($pdo, $b2, (int)$b2['amount_paid']) : 0;
            if (isset($set['amount_paid'])) $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'PAYMENT', ?, 'DIRECT', NULL, 'COMPLETED', ?, 'Balance received at the tour', ?, ?)")
                ->execute([guideId('gpay'), $b['id'], (int)$b['balance_due'], 'balance:' . $b['id'], (string)$actor['id'], $now]);
            gbCloseTracking($pdo, $b['id'], 'COMPLETED', 'tour_completed');
            $pdo->commit();
        } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
        gbNotifyCustomer($pdo, $b2, 'Tour completed', "Thank you for touring with {$g['display_name']}. Please rate your guide in My Guide Bookings.");
        if ($payout > 0) gbNotifyStaff($pdo, 'Guide payout due', "Booking {$b['booking_code']} completed: pay ₹" . number_format($payout) . " to {$g['full_name']} ({$g['guide_code']}).", $b['id']);
    } elseif ($op === 'customer_no_show') {
        if ($t < $start + 30 * 60) guideFail('You can report a no-show 30 minutes after the start time.', 409);
        if (!in_array($b['status'], ['ARRIVED'], true)) guideFail('Mark that you arrived at the meeting point first.', 409);
        [$b2] = gbCancel($pdo, $b, $actor, 'customer_no_show', 'Customer did not come to the meeting point.', 'NO_SHOW');
        gbNotifyStaff($pdo, 'Customer no-show reported', "Booking {$b['booking_code']}: the guide reported that the customer did not come.", $b['id']);
        gbNotifyCustomer($pdo, $b2, 'Marked as no-show', "The guide waited at {$b['meeting_point']} but could not meet you. Contact WOW GOA support if this is wrong.");
    } else {
        guideFail('Unknown tour step.');
    }
    guideJson(['success' => true, 'booking' => gbView($pdo, $b2, 'guide')]);
}

function gbRefundDone(PDO $pdo, array $p, ?array $overrideActor = null): void {
    if ($overrideActor) { $actor = $overrideActor; $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60)); }
    else [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    if (!$b || $b['payment_status'] !== 'REFUND_PENDING') guideFail('No refund is due on this booking.', 409);
    if (gbIsWowgoa($b) && !$overrideActor) guideFail('WOW GOA sends this refund to the customer.', 403);
    $ref = guideStr($p, 'reference', 60);
    if (mb_strlen($ref) < 6) guideFail('Enter the UPI reference of the refund.', 422);
    $full = (int)$b['refund_amount'] >= (int)$b['amount_paid'];
    $pdo->beginTransaction();
    $pdo->prepare("UPDATE guide_bookings SET payment_status = ?, refunded_at = ?, updated_at = ? WHERE id = ? AND payment_status = 'REFUND_PENDING'")->execute([$full ? 'REFUNDED' : 'PARTIALLY_REFUNDED', guideNow(), guideNow(), $b['id']]);
    $pdo->prepare("UPDATE guide_payments SET status = 'COMPLETED', reference = ? WHERE booking_id = ? AND kind = 'REFUND' AND status = 'PENDING'")->execute([$ref, $b['id']]);
    gbEvent($pdo, $b['id'], $b['status'], $b['status'], $actor, 'Refund of ₹' . (int)$b['refund_amount'] . ' sent (ref ' . $ref . ')');
    $pdo->commit();
    gbNotifyCustomer($pdo, gbLoadBooking($pdo, $b['id']), 'Refund sent', '₹' . number_format((int)$b['refund_amount']) . " was refunded for {$b['booking_code']} (reference $ref).");
    guideJson(['success' => true, 'message' => 'Refund recorded.']);
}

/** Cancel: customer (refund rule by time), guide (100 % refund), staff (chooses who is at fault). */
function gbBookingCancel(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    $reason = guideStr($p, 'reason', 500);
    if (mb_strlen($reason) < 3) guideFail('Please give a short reason.', 422);
    if (in_array($b['status'], array_merge(GB_FINAL, ['IN_PROGRESS']), true)) guideFail('This booking can no longer be cancelled (' . (GB_STATUS_LABELS[$b['status']] ?? $b['status']) . ').', 409);
    $by = $view === 'customer' ? 'customer' : ($view === 'guide' ? 'guide' : 'platform');
    [$b2, $pct, $refund] = gbCancel($pdo, $b, $actor, $by, ($view === 'customer' ? 'Cancelled by customer: ' : ($view === 'guide' ? 'Cancelled by guide: ' : 'Cancelled by WOW GOA: ')) . $reason);
    $wow = gbIsWowgoa($b);
    $msgRefund = $refund > 0 ? " A refund of ₹" . number_format($refund) . " ($pct%) is due from " . ($wow ? 'WOW GOA' : 'the guide') . '.' : '';
    if ($view !== 'customer') gbNotifyCustomer($pdo, $b2, 'Guide booking cancelled', "Booking {$b['booking_code']} was cancelled." . $msgRefund);
    if ($view !== 'guide') gbNotifyGuide($pdo, $b2, 'Booking cancelled', "Booking {$b['booking_code']} was cancelled." . ($refund > 0 && !$wow ? " Please refund ₹" . number_format($refund) . " to the customer and record it." : '') . ((int)($b2['payout_amount'] ?? 0) > 0 ? ' You will still be paid ₹' . number_format((int)$b2['payout_amount']) . ' for this late cancellation.' : ''));
    if ($view !== 'staff') gbNotifyStaff($pdo, 'Guide booking cancelled', "Booking {$b['booking_code']} cancelled by the $view." . $msgRefund, $b['id']);
    guideJson(['success' => true, 'message' => 'Booking cancelled.' . $msgRefund, 'refund_percent' => $pct, 'refund_amount' => $refund, 'booking' => gbView($pdo, $b2, $view)]);
}

function gbReviewSubmit(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    if ($view !== 'customer') guideFail('Only the customer can review this tour.', 403);
    if ($b['status'] !== 'COMPLETED') guideFail('You can review the guide after the tour is completed.', 409);
    $rating = (int)($p['rating'] ?? 0);
    if ($rating < 1 || $rating > 5) guideFail('Choose 1 to 5 stars.', 422);
    $comment = guideStr($p, 'comment', 1000);
    try {
        $pdo->prepare("INSERT INTO guide_reviews (id, booking_id, guide_id, customer_id, customer_name, rating, comment, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?)")
            ->execute([guideId('grw'), $b['id'], $b['guide_id'], (string)$actor['id'], $b['customer_name'], $rating, $comment ?: null, guideNow()]);
    } catch (PDOException $e) {
        guideFail('You already reviewed this tour.', 409);
    }
    gbNotifyGuide($pdo, $b, 'New review', "You received $rating stars for booking {$b['booking_code']}.");
    guideJson(['success' => true, 'message' => 'Thank you for your review.']);
}

// ---------------------------------------------------------------------------
// Guide portal data
// ---------------------------------------------------------------------------

function gbGuideBookings(PDO $pdo, array $p): void {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    $f = strtolower(guideStr($p, 'filter', 20));
    $where = ['guide_id = ?']; $vals = [$g['id']];
    if ($f === 'requests') $where[] = "status IN ('REQUESTED', 'ASSIGNED')";
    elseif ($f === 'upcoming') $where[] = "status IN ('ACCEPTED', 'CONFIRMED')";
    elseif ($f === 'active') $where[] = "status IN ('ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS')";
    elseif ($f === 'past') $where[] = "status IN ('COMPLETED', 'CANCELLED', 'REJECTED', 'NO_SHOW')";
    $order = $f === 'past' ? 'start_at DESC' : 'start_at ASC';
    $st = $pdo->prepare('SELECT * FROM guide_bookings WHERE ' . implode(' AND ', $where) . " ORDER BY $order LIMIT 200");
    $st->execute($vals);
    guideJson(['success' => true, 'bookings' => array_map(function ($b) use ($pdo) { return gbView($pdo, $b, 'guide'); }, $st->fetchAll(PDO::FETCH_ASSOC))]);
}

function gbGuideDashboard(PDO $pdo, array $p): void {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    $q = function ($sql) use ($pdo, $g) { $st = $pdo->prepare($sql); $st->execute([$g['id']]); return $st->fetchColumn(); };
    $w = gbWallet($pdo, (string)$g['user_id']);
    $r = gbRatings($pdo, [$g['id']])[$g['id']] ?? [];
    $hasPay = (int)$pdo->query("SELECT COUNT(*) FROM vendor_payment_methods WHERE vendor_id = " . $pdo->quote($g['user_id']) . " AND ((upi_id IS NOT NULL AND upi_id != '') OR (qr_image_url IS NOT NULL AND qr_image_url != ''))")->fetchColumn();
    guideJson(['success' => true, 'stats' => [
        'requests' => (int)$q("SELECT COUNT(*) FROM guide_bookings WHERE guide_id = ? AND status IN ('REQUESTED', 'ASSIGNED')"),
        'upcoming' => (int)$q("SELECT COUNT(*) FROM guide_bookings WHERE guide_id = ? AND status IN ('ACCEPTED', 'CONFIRMED')"),
        'active' => (int)$q("SELECT COUNT(*) FROM guide_bookings WHERE guide_id = ? AND status IN ('ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS')"),
        'completed' => (int)$q("SELECT COUNT(*) FROM guide_bookings WHERE guide_id = ? AND status = 'COMPLETED'"),
        'earned' => (int)$q("SELECT COALESCE(SUM(total_amount - tax_amount - commission_amount), 0) FROM guide_bookings WHERE guide_id = ? AND status = 'COMPLETED'"),
        'payments_to_check' => (int)$q("SELECT COUNT(*) FROM guide_bookings WHERE guide_id = ? AND payment_status = 'PAYMENT_PENDING' AND pay_model = 'GUIDE'"),
        'refunds_due' => (int)$q("SELECT COUNT(*) FROM guide_bookings WHERE guide_id = ? AND payment_status = 'REFUND_PENDING' AND pay_model = 'GUIDE'"),
        'payout_due' => (int)$q("SELECT COALESCE(SUM(payout_amount), 0) FROM guide_bookings WHERE guide_id = ? AND payout_status = 'DUE'"),
        'payout_paid' => (int)$q("SELECT COALESCE(SUM(payout_amount), 0) FROM guide_bookings WHERE guide_id = ? AND payout_status = 'PAID'"),
        'wallet_balance' => (float)$w['balance'], 'rating' => isset($r['avg']) ? round((float)$r['avg'], 1) : null, 'reviews' => (int)($r['n'] ?? 0),
        'has_payment_method' => $hasPay > 0, 'pricing_status' => $g['pricing_status'], 'proposed_prices' => gbDecode($g['proposed_prices'] ?? ''),
        'price_review_note' => $g['price_review_note'] ?? null,
    ]]);
}

function gbEarnings(PDO $pdo, array $p): void {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    $st = $pdo->prepare("SELECT b.booking_code, b.tour_date, b.status, b.total_amount, b.tax_amount, b.commission_amount, b.commission_status, b.amount_paid, b.refund_amount, b.payment_status, b.pay_model, b.payout_status, b.payout_amount, b.payout_ref, b.payout_at,
            (SELECT COALESCE(SUM(CASE WHEN gp.kind = 'COMMISSION' THEN gp.amount WHEN gp.kind = 'COMMISSION_REVERSAL' THEN -gp.amount ELSE 0 END), 0) FROM guide_payments gp WHERE gp.booking_id = b.id) AS commission_net
        FROM guide_bookings b WHERE b.guide_id = ? AND b.status IN ('CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_SHOW') AND b.amount_paid > 0 ORDER BY b.tour_date DESC LIMIT 500");
    $st->execute([$g['id']]);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $months = [];
    foreach ($rows as &$r) {
        $comm = (int)$r['commission_net'];
        $r['commission_net'] = $comm;
        $r['net'] = (int)$r['amount_paid'] - (int)$r['refund_amount'] - (int)$r['tax_amount'] - $comm;
        $m = substr($r['tour_date'], 0, 7);
        $months[$m] = ($months[$m] ?? 0) + $r['net'];
    }
    unset($r);
    krsort($months);
    $due = 0; $paidOut = 0;
    foreach ($rows as $r) { if ($r['payout_status'] === 'DUE') $due += (int)$r['payout_amount']; if ($r['payout_status'] === 'PAID') $paidOut += (int)$r['payout_amount']; }
    guideJson(['success' => true, 'rows' => $rows, 'months' => $months, 'total_net' => array_sum($months), 'payout_due' => $due, 'payout_paid' => $paidOut, 'payout_to' => gbGuidePayTo($pdo, $g)]);
}

function gbMyReviews(PDO $pdo, array $p): void {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    $st = $pdo->prepare("SELECT r.rating, r.comment, r.created_at, b.booking_code FROM guide_reviews r JOIN guide_bookings b ON b.id = r.booking_id WHERE r.guide_id = ? ORDER BY r.created_at DESC");
    $st->execute([$g['id']]);
    guideJson(['success' => true, 'reviews' => $st->fetchAll(PDO::FETCH_ASSOC)]);
}

// ---------------------------------------------------------------------------
// Phase 4: availability and price changes
// ---------------------------------------------------------------------------

function gbGuideForAvailability(PDO $pdo, array $p): array {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if ($g) return [$actor, $g];
    if (guideIsStaff($actor)) { $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60)); if ($g) return [$actor, $g]; guideFail('Guide not found.', 404); }
    guideFail('This is only for tour guides.', 403);
    return [];
}

function gbAvailabilityList(PDO $pdo, array $p): void {
    [$actor, $g] = gbGuideForAvailability($pdo, $p);
    $from = guideStr($p, 'from', 10) ?: substr(guideNow(), 0, 10);
    $to = guideStr($p, 'to', 10) ?: (new DateTime($from))->modify('+60 days')->format('Y-m-d');
    $st = $pdo->prepare('SELECT id, kind, date_from, date_to, start_time, end_time, note FROM guide_availability WHERE guide_id = ? AND date_to >= ? AND date_from <= ? ORDER BY date_from');
    $st->execute([$g['id'], $from, $to]);
    $leaves = $st->fetchAll(PDO::FETCH_ASSOC);
    $ph = implode(',', array_fill(0, count(GB_HOLDING), '?'));
    $st = $pdo->prepare("SELECT booking_code, status, start_at, end_at, location FROM guide_bookings WHERE guide_id = ? AND status IN ($ph) AND tour_date BETWEEN ? AND ? ORDER BY start_at");
    $st->execute(array_merge([$g['id']], GB_HOLDING, [$from, $to]));
    guideJson(['success' => true, 'leaves' => $leaves, 'bookings' => $st->fetchAll(PDO::FETCH_ASSOC),
        'working_days' => gbDecode($g['working_days']), 'work_start' => $g['work_start'], 'work_end' => $g['work_end']]);
}

function gbAvailabilityAdd(PDO $pdo, array $p): void {
    [$actor, $g] = gbGuideForAvailability($pdo, $p);
    if (gbRole($actor) !== 'guide') guideFail('Only the guide can add leave days.', 403);
    $from = guideStr($p, 'date_from', 10); $to = guideStr($p, 'date_to', 10) ?: $from;
    $re = '/^\d{4}-\d{2}-\d{2}$/';
    if (!preg_match($re, $from) || !preg_match($re, $to) || $to < $from) guideFail('Choose the first and last day.', 422);
    if ($from < substr(guideNow(), 0, 10)) guideFail('Leave cannot start in the past.', 422);
    if ((strtotime($to) - strtotime($from)) / 86400 > 180) guideFail('Add at most 180 days at a time.', 422);
    $t1 = guideStr($p, 'start_time', 5); $t2 = guideStr($p, 'end_time', 5);
    if ($t1 !== '' || $t2 !== '') {
        if (!preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t1) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t2) || strcmp($t2, $t1) <= 0) guideFail('Choose a valid time range, or leave both times empty for whole days.', 422);
    }
    // Booked tours in this period must be handled first.
    $st = $pdo->prepare("SELECT booking_code, start_at, end_at FROM guide_bookings WHERE guide_id = ? AND status IN ('ACCEPTED', 'CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'REQUESTED', 'ASSIGNED') AND tour_date BETWEEN ? AND ?");
    $st->execute([$g['id'], $from, $to]);
    $clash = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
        if ($t1 === '' || (strcmp(substr($b['start_at'], 11, 5), $t2) < 0 && strcmp($t1, substr($b['end_at'], 11, 5)) < 0)) $clash[] = $b['booking_code'];
    }
    if ($clash) guideFail('You have bookings in this period (' . implode(', ', $clash) . '). Answer or cancel them first.', 409, ['bookings' => $clash]);
    $id = guideId('gav');
    $pdo->prepare('INSERT INTO guide_availability (id, guide_id, kind, date_from, date_to, start_time, end_time, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$id, $g['id'], 'LEAVE', $from, $to, $t1 ?: null, $t2 ?: null, guideStr($p, 'note', 200) ?: null, guideNow()]);
    guideJson(['success' => true, 'message' => 'Leave added. Customers cannot book you then.', 'id' => $id]);
}

function gbAvailabilityDelete(PDO $pdo, array $p): void {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    $st = $pdo->prepare('DELETE FROM guide_availability WHERE id = ? AND guide_id = ?');
    $st->execute([guideStr($p, 'id', 60), $g['id']]);
    if ($st->rowCount() !== 1) guideFail('Leave entry not found.', 404);
    guideJson(['success' => true, 'message' => 'Leave removed.']);
}

function gbPriceRequest(PDO $pdo, array $p): void {
    $actor = gbActor($pdo);
    $g = gbGuideOfActor($pdo, $actor);
    if (!$g) guideFail('This is only for tour guides.', 403);
    if ($g['status'] !== 'APPROVED') guideFail('Price changes are for approved guides. Before approval you can edit prices in your profile.', 409);
    $new = [];
    foreach (['price_hourly', 'price_half_day', 'price_full_day', 'price_extra_hour'] as $k) {
        $v = $p[$k] ?? '';
        if (!is_numeric($v) || (int)$v < 100 || (int)$v > 100000) guideFail('Enter all four prices (₹100 to ₹1,00,000).', 422, ['field' => $k]);
        $new[$k] = (int)round((float)$v);
    }
    if ($new['price_half_day'] > $new['price_full_day']) guideFail('The half-day price cannot be more than the full-day price.', 422);
    $reason = guideStr($p, 'reason', 500);
    $new['reason'] = $reason; $new['current'] = ['price_hourly' => (int)$g['price_hourly'], 'price_half_day' => (int)$g['price_half_day'], 'price_full_day' => (int)$g['price_full_day'], 'price_extra_hour' => (int)$g['price_extra_hour']];
    $pdo->prepare("UPDATE tour_guides SET proposed_prices = ?, price_request_at = ?, pricing_status = 'CHANGE_PENDING', price_review_note = NULL, updated_at = ? WHERE id = ?")
        ->execute([json_encode($new), guideNow(), guideNow(), $g['id']]);
    gbAudit($pdo, $actor, 'PRICE_CHANGE_REQUESTED', 'guide', $g['id'], $new);
    gbNotifyUser($pdo, 'admin', 'admin', 'Guide price change request', "{$g['full_name']} ({$g['guide_code']}) asked to change prices.", $g['id']);
    guideJson(['success' => true, 'message' => 'Sent for approval. Your current prices stay until it is approved.']);
}

function gbAdminPriceRequests(PDO $pdo, array $p): void {
    gbRequireStaffActor($pdo);
    $rows = $pdo->query("SELECT id, guide_code, full_name, price_hourly, price_half_day, price_full_day, price_extra_hour, proposed_prices, price_request_at FROM tour_guides WHERE pricing_status = 'CHANGE_PENDING' ORDER BY price_request_at")->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as &$r) $r['proposed_prices'] = gbDecode($r['proposed_prices']);
    unset($r);
    $s = gbSettings($pdo);
    guideJson(['success' => true, 'requests' => $rows, 'approver' => $s['price_change_approver']]);
}

function gbAdminPriceReview(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    $s = gbSettings($pdo);
    if (($s['price_change_approver'] ?? 'ADMIN') === 'SUPER_ADMIN' && !guideIsSuperAdmin($actor)) guideFail('Price changes are approved by the Super Admin.', 403);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g || $g['pricing_status'] !== 'CHANGE_PENDING') guideFail('No price change is waiting for this guide.', 409);
    $decision = strtolower(guideStr($p, 'decision', 10));
    $note = guideStr($p, 'note', 500);
    $prop = gbDecode($g['proposed_prices']);
    if ($decision === 'approve') {
        $st = $pdo->prepare("UPDATE tour_guides SET price_hourly = ?, price_half_day = ?, price_full_day = ?, price_extra_hour = ?, pricing_status = 'APPROVED', proposed_prices = NULL, price_review_note = ?, updated_at = ? WHERE id = ? AND pricing_status = 'CHANGE_PENDING'");
        $st->execute([$prop['price_hourly'], $prop['price_half_day'], $prop['price_full_day'], $prop['price_extra_hour'], $note ?: 'Approved', guideNow(), $g['id']]);
        if ($st->rowCount() !== 1) guideFail('Already handled.', 409);
        gbAudit($pdo, $actor, 'PRICE_CHANGE_APPROVED', 'guide', $g['id'], $prop);
        guideNotify($pdo, (string)$g['user_id'], 'guide', 'guide_application', 'New prices approved', 'Your new prices are now live. Existing bookings keep their agreed price.', $g['id']);
        guideJson(['success' => true, 'message' => 'New prices approved. Existing bookings keep their price.']);
    }
    if ($decision === 'reject') {
        if (mb_strlen($note) < 5) guideFail('Write why (the guide will see it).', 422);
        $st = $pdo->prepare("UPDATE tour_guides SET pricing_status = 'APPROVED', proposed_prices = NULL, price_review_note = ?, updated_at = ? WHERE id = ? AND pricing_status = 'CHANGE_PENDING'");
        $st->execute([$note, guideNow(), $g['id']]);
        if ($st->rowCount() !== 1) guideFail('Already handled.', 409);
        gbAudit($pdo, $actor, 'PRICE_CHANGE_REJECTED', 'guide', $g['id'], ['proposed' => $prop, 'note' => $note]);
        guideNotify($pdo, (string)$g['user_id'], 'guide', 'guide_application', 'Price change not approved', $note, $g['id']);
        guideJson(['success' => true, 'message' => 'Price change rejected.']);
    }
    guideFail('Choose Approve or Reject.');
}

// ---------------------------------------------------------------------------
// Phase 7: GPS tracking
// ---------------------------------------------------------------------------

function gbTrackingWindowOk(array $b): bool {
    $t = strtotime(guideNow());
    return $t >= strtotime($b['start_at']) - 3 * 3600 && $t <= strtotime($b['end_at']) + 3 * 3600;
}

function gbSession(PDO $pdo, string $bookingId) {
    $st = $pdo->prepare('SELECT * FROM guide_tracking_sessions WHERE booking_id = ? LIMIT 1');
    $st->execute([$bookingId]);
    return $st->fetch(PDO::FETCH_ASSOC);
}

function gbGpsStart(PDO $pdo, array $p): void {
    [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    if (!in_array($b['status'], ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'], true)) guideFail('Tracking is only for confirmed bookings.', 409);
    if (!gbTrackingWindowOk($b)) guideFail('Tracking can start up to 3 hours before the tour.', 409);
    $s = gbSession($pdo, $b['id']);
    if (!$s) { $pdo->prepare("INSERT INTO guide_tracking_sessions (id, booking_id, guide_id, status) VALUES (?, ?, ?, 'NOT_STARTED')")->execute([guideId('gts'), $b['id'], $g['id']]); $s = gbSession($pdo, $b['id']); }
    if (in_array($s['status'], ['COMPLETED', 'STOPPED'], true)) guideFail('Tracking for this booking has ended.', 409);
    $pdo->prepare("UPDATE guide_tracking_sessions SET status = 'ACTIVE', started_at = COALESCE(started_at, ?), paused_at = NULL WHERE id = ?")->execute([guideNow(), $s['id']]);
    if ($b['status'] === 'CONFIRMED') { $b = gbMove($pdo, $b, ['CONFIRMED'], 'ON_THE_WAY', $actor, 'Guide started live tracking and is on the way.'); gbNotifyCustomer($pdo, $b, 'Your guide is on the way', "{$g['display_name']} started live tracking. Open My Guide Bookings to see the live map."); }
    guideJson(['success' => true, 'message' => 'Live tracking started.', 'session' => gbSession($pdo, $b['id']), 'update_seconds' => gbInt(gbSettings($pdo), 'gps_update_seconds', 10), 'booking' => gbView($pdo, $b, 'guide')]);
}

function gbGpsUpdate(PDO $pdo, array $p): void {
    [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    $s = gbSession($pdo, $b['id']);
    if (!$s || $s['status'] !== 'ACTIVE') guideFail('Tracking is not active for this booking.', 409, ['tracking' => $s['status'] ?? 'NONE']);
    if (in_array($b['status'], GB_FINAL, true) || !gbTrackingWindowOk($b)) {
        gbCloseTracking($pdo, $b['id'], 'STOPPED', 'outside_booking');
        guideFail('Tracking stopped: this booking is over.', 409, ['tracking' => 'STOPPED']);
    }
    $lat = $p['lat'] ?? null; $lng = $p['lng'] ?? null; $acc = $p['accuracy'] ?? null;
    if (!is_numeric($lat) || !is_numeric($lng) || abs((float)$lat) > 90 || abs((float)$lng) > 180 || ((float)$lat == 0.0 && (float)$lng == 0.0)) guideFail('Invalid location.', 422);
    $lat = round((float)$lat, 7); $lng = round((float)$lng, 7);
    $acc = is_numeric($acc) ? min(99999, max(0, round((float)$acc, 2))) : null;
    $now = guideNow();
    // ignore floods: at most one point every 3 seconds
    if (!empty($s['last_server_at']) && strtotime($now) - strtotime($s['last_server_at']) < 3) guideJson(['success' => true, 'stored' => false, 'throttled' => true]);
    // reject impossible jumps (faster than 250 km/h since the last point)
    if ($s['last_lat'] !== null && !empty($s['last_server_at'])) {
        $dt = max(1, strtotime($now) - strtotime($s['last_server_at']));
        $km = gbDistanceKm((float)$s['last_lat'], (float)$s['last_lng'], $lat, $lng);
        if ($km / ($dt / 3600) > 250 && $km > 1) guideFail('Location jump ignored.', 422, ['ignored' => true]);
    }
    $device = guideStr($p, 'device_time', 25);
    $deviceAt = $device !== '' && strtotime($device) ? (new DateTime($device))->setTimezone(new DateTimeZone('Asia/Kolkata'))->format('Y-m-d H:i:s') : null;
    $pdo->prepare('INSERT INTO guide_location_logs (session_id, booking_id, guide_id, lat, lng, accuracy, device_at, server_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$s['id'], $b['id'], $g['id'], $lat, $lng, $acc, $deviceAt, $now]);
    $pdo->prepare('UPDATE guide_tracking_sessions SET last_lat = ?, last_lng = ?, last_accuracy = ?, last_device_at = ?, last_server_at = ? WHERE id = ?')
        ->execute([$lat, $lng, $acc, $deviceAt, $now, $s['id']]);
    guideJson(['success' => true, 'stored' => true, 'server_at' => $now]);
}

function gbDistanceKm(float $a1, float $o1, float $a2, float $o2): float {
    $r = 6371; $dLat = deg2rad($a2 - $a1); $dLon = deg2rad($o2 - $o1);
    $x = sin($dLat / 2) ** 2 + cos(deg2rad($a1)) * cos(deg2rad($a2)) * sin($dLon / 2) ** 2;
    return 2 * $r * asin(min(1, sqrt($x)));
}

function gbGpsPause(PDO $pdo, array $p): void {
    [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    $st = $pdo->prepare("UPDATE guide_tracking_sessions SET status = 'PAUSED', paused_at = ? WHERE booking_id = ? AND status = 'ACTIVE'");
    $st->execute([guideNow(), $b['id']]);
    if ($st->rowCount() !== 1) guideFail('Tracking is not active.', 409);
    guideJson(['success' => true, 'message' => 'Tracking paused.']);
}

function gbGpsResume(PDO $pdo, array $p): void {
    [$actor, $g, $b] = gbRequireGuideBooking($pdo, $p);
    if (in_array($b['status'], GB_FINAL, true) || !gbTrackingWindowOk($b)) guideFail('This booking is over.', 409);
    $st = $pdo->prepare("UPDATE guide_tracking_sessions SET status = 'ACTIVE', paused_at = NULL WHERE booking_id = ? AND status = 'PAUSED'");
    $st->execute([$b['id']]);
    if ($st->rowCount() !== 1) guideFail('Tracking is not paused.', 409);
    guideJson(['success' => true, 'message' => 'Tracking resumed.']);
}

/** Live location: the booking's customer (only while the tour is running) or staff. */
function gbGpsLive(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    $s = gbSession($pdo, $b['id']);
    $set = gbSettings($pdo);
    if ($view === 'customer' && (!in_array($b['status'], GB_ACTIVE_TOUR, true) || !$s || !in_array($s['status'], ['ACTIVE', 'PAUSED'], true))) {
        guideJson(['success' => true, 'live' => false, 'status' => $b['status'], 'tracking' => $s['status'] ?? 'NOT_STARTED',
            'message' => in_array($b['status'], GB_FINAL, true) ? 'Live tracking has ended.' : 'Live location appears when your guide starts tracking.']);
    }
    if ($view === 'guide') guideFail('Use the Active Tour screen.', 403);
    $age = !empty($s['last_server_at']) ? strtotime(guideNow()) - strtotime($s['last_server_at']) : null;
    guideJson(['success' => true, 'live' => !empty($s) && in_array($s['status'], ['ACTIVE', 'PAUSED'], true), 'status' => $b['status'], 'status_label' => GB_STATUS_LABELS[$b['status']] ?? $b['status'],
        'tracking' => $s['status'] ?? 'NOT_STARTED', 'lat' => isset($s['last_lat']) ? (float)$s['last_lat'] : null, 'lng' => isset($s['last_lng']) ? (float)$s['last_lng'] : null,
        'accuracy' => isset($s['last_accuracy']) ? (float)$s['last_accuracy'] : null, 'last_update' => $s['last_server_at'] ?? null, 'age_seconds' => $age,
        'stale' => $age === null || $age > gbInt($set, 'gps_stale_seconds', 60), 'meeting_point' => $b['meeting_point'],
        'meeting_lat' => $b['meeting_lat'] !== null ? (float)$b['meeting_lat'] : null, 'meeting_lng' => $b['meeting_lng'] !== null ? (float)$b['meeting_lng'] : null]);
}

function gbGpsHistory(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    if (!guideIsSuperAdmin($actor)) guideFail('Only the Super Admin can view tracking history.', 403);
    $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60));
    if (!$b) guideFail('Booking not found.', 404);
    $st = $pdo->prepare('SELECT lat, lng, accuracy, device_at, server_at FROM guide_location_logs WHERE booking_id = ? ORDER BY server_at, id LIMIT 5000');
    $st->execute([$b['id']]);
    gbAudit($pdo, $actor, 'GPS_HISTORY_VIEWED', 'booking', $b['id'], '');
    guideJson(['success' => true, 'points' => array_map(function ($r) { $r['lat'] = (float)$r['lat']; $r['lng'] = (float)$r['lng']; return $r; }, $st->fetchAll(PDO::FETCH_ASSOC)), 'session' => gbSession($pdo, $b['id'])]);
}

function gbAdminTracking(PDO $pdo, array $p): void {
    gbRequireStaffActor($pdo);
    $set = gbSettings($pdo);
    $rows = $pdo->query("SELECT s.*, b.booking_code, b.status AS booking_status, b.meeting_point, b.meeting_lat, b.meeting_lng, b.start_at, b.end_at, b.customer_name, g.full_name, g.guide_code
        FROM guide_tracking_sessions s JOIN guide_bookings b ON b.id = s.booking_id JOIN tour_guides g ON g.id = s.guide_id WHERE s.status IN ('ACTIVE', 'PAUSED') ORDER BY s.last_server_at DESC")->fetchAll(PDO::FETCH_ASSOC);
    $now = strtotime(guideNow());
    $out = array_map(function ($r) use ($now, $set) {
        $age = $r['last_server_at'] ? $now - strtotime($r['last_server_at']) : null;
        return ['booking_id' => $r['booking_id'], 'booking_code' => $r['booking_code'], 'booking_status' => $r['booking_status'], 'tracking' => $r['status'],
            'guide' => $r['full_name'] . ' (' . $r['guide_code'] . ')', 'customer' => $r['customer_name'], 'meeting_point' => $r['meeting_point'],
            'lat' => $r['last_lat'] !== null ? (float)$r['last_lat'] : null, 'lng' => $r['last_lng'] !== null ? (float)$r['last_lng'] : null,
            'last_update' => $r['last_server_at'], 'age_seconds' => $age, 'stale' => $age === null || $age > gbInt($set, 'gps_stale_seconds', 60), 'start_at' => $r['start_at'], 'end_at' => $r['end_at']];
    }, $rows);
    guideJson(['success' => true, 'sessions' => $out]);
}

// ---------------------------------------------------------------------------
// Admin: bookings, overrides, reports, settings, audit
// ---------------------------------------------------------------------------

function gbAdminBookings(PDO $pdo, array $p): void {
    gbRequireStaffActor($pdo);
    $f = strtoupper(guideStr($p, 'filter', 30));
    $q = guideStr($p, 'search', 80);
    $where = []; $vals = [];
    $groups = [
        'NEEDS_ACTION' => "(status = 'PENDING_ASSIGNMENT' OR payment_status = 'REFUND_PENDING' OR alert_flags LIKE '%alert%' OR (payment_status = 'PAYMENT_PENDING' AND pay_model = 'WOWGOA') OR payout_status = 'DUE')",
        'PAYMENT_CHECK' => "payment_status = 'PAYMENT_PENDING' AND pay_model = 'WOWGOA'", 'PAYOUTS' => "payout_status = 'DUE'",
        'ASSIGN' => "status = 'PENDING_ASSIGNMENT'", 'WAITING_GUIDE' => "status IN ('REQUESTED', 'ASSIGNED')", 'WAITING_PAYMENT' => "status = 'ACCEPTED'",
        'UPCOMING' => "status = 'CONFIRMED'", 'ACTIVE' => "status IN ('ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS')", 'COMPLETED' => "status = 'COMPLETED'",
        'CANCELLED' => "status IN ('CANCELLED', 'REJECTED', 'NO_SHOW')", 'REFUNDS' => "payment_status IN ('REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED')",
    ];
    if (isset($groups[$f])) $where[] = $groups[$f];
    if ($q !== '') { $like = '%' . str_replace(['%', '_'], '', $q) . '%'; $where[] = '(booking_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR location LIKE ?)'; array_push($vals, $like, $like, $like, $like); }
    $st = $pdo->prepare('SELECT * FROM guide_bookings' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY start_at DESC LIMIT 300');
    $st->execute($vals);
    $counts = [];
    foreach ($groups as $k => $cond) $counts[$k] = (int)$pdo->query("SELECT COUNT(*) FROM guide_bookings WHERE $cond")->fetchColumn();
    $counts['ALL'] = (int)$pdo->query('SELECT COUNT(*) FROM guide_bookings')->fetchColumn();
    guideJson(['success' => true, 'bookings' => array_map(function ($b) use ($pdo) { return gbView($pdo, $b, 'staff'); }, $st->fetchAll(PDO::FETCH_ASSOC)), 'counts' => $counts]);
}

/** Staff overrides, always with a reason and an audit record. */
function gbAdminBookingAction(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    $b = gbLoadBooking($pdo, guideStr($p, 'booking_id', 60));
    if (!$b) guideFail('Booking not found.', 404);
    $op = strtolower(guideStr($p, 'op', 30));
    $reason = guideStr($p, 'reason', 500);
    if (mb_strlen($reason) < 5) guideFail('Write the reason for this change (it is kept in the audit log).', 422);
    gbAudit($pdo, $actor, 'BOOKING_' . strtoupper($op), 'booking', $b['id'], ['reason' => $reason, 'status_before' => $b['status'], 'payment_before' => $b['payment_status']]);
    switch ($op) {
        case 'cancel':
            $fault = strtolower(guideStr($p, 'fault', 20));
            $by = ['guide' => 'admin_guide_fault', 'customer' => 'customer', 'platform' => 'platform'][$fault] ?? 'platform';
            if (in_array($b['status'], array_merge(GB_FINAL, ['IN_PROGRESS']), true)) guideFail('This booking can no longer be cancelled.', 409);
            [$b2, $pct, $refund] = gbCancel($pdo, $b, $actor, $by, 'Cancelled by WOW GOA: ' . $reason);
            gbNotifyCustomer($pdo, $b2, 'Guide booking cancelled', "Booking {$b['booking_code']} was cancelled by WOW GOA." . ($refund > 0 ? " Refund due: ₹" . number_format($refund) . " ($pct%)." : ''));
            gbNotifyGuide($pdo, $b2, 'Booking cancelled by WOW GOA', "Booking {$b['booking_code']} was cancelled." . ($refund > 0 && !gbIsWowgoa($b) ? " Please refund ₹" . number_format($refund) . ' to the customer.' : ''));
            guideJson(['success' => true, 'message' => 'Cancelled.' . ($refund > 0 ? " Refund due ₹$refund ($pct%)." : ''), 'booking' => gbView($pdo, $b2, 'staff')]);
        case 'guide_no_show':
            if (strtotime(guideNow()) < strtotime($b['start_at']) + 1800) guideFail('A no-show can be recorded 30 minutes after the start time.', 409);
            [$b2, $pct, $refund] = gbCancel($pdo, $b, $actor, 'guide_no_show', 'Guide did not come: ' . $reason, 'NO_SHOW');
            gbNotifyCustomer($pdo, $b2, 'We are sorry - your guide did not come', "Booking {$b['booking_code']}: a full refund of ₹" . number_format($refund) . ' is due to you.');
            gbNotifyGuide($pdo, $b2, 'Recorded as guide no-show', "Booking {$b['booking_code']} was recorded as a guide no-show." . (gbIsWowgoa($b) ? ' The customer gets a full refund and there is no payout for this tour.' : ' Please refund ₹' . number_format($refund) . ' to the customer.'));
            guideJson(['success' => true, 'message' => 'Guide no-show recorded; full refund due.', 'booking' => gbView($pdo, $b2, 'staff')]);
        case 'customer_no_show':
            if (strtotime(guideNow()) < strtotime($b['start_at']) + 1800) guideFail('A no-show can be recorded 30 minutes after the start time.', 409);
            [$b2] = gbCancel($pdo, $b, $actor, 'customer_no_show', 'Customer did not come: ' . $reason, 'NO_SHOW');
            guideJson(['success' => true, 'message' => 'Customer no-show recorded.', 'booking' => gbView($pdo, $b2, 'staff')]);
        case 'complete':
            if (!in_array($b['status'], ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'], true)) guideFail('Only a running tour can be completed.', 409);
            if (strtotime(guideNow()) < strtotime($b['end_at'])) guideFail('The tour has not reached its end time yet.', 409);
            $pdo->beginTransaction();
            $b2 = gbMove($pdo, $b, ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'], 'COMPLETED', $actor, 'Completed by WOW GOA: ' . $reason, ['completed_at' => guideNow()], false);
            if ($b['payment_status'] === 'PAID') gbMarkPayoutDue($pdo, $b2, (int)$b2['amount_paid']);
            gbCloseTracking($pdo, $b['id'], 'COMPLETED', 'completed_by_admin');
            $pdo->commit();
            $b2 = gbLoadBooking($pdo, $b['id']);
            guideJson(['success' => true, 'message' => 'Marked completed.', 'booking' => gbView($pdo, $b2, 'staff')]);
        case 'confirm_payment':
            $p['received'] = '1';
            gbPaymentConfirm($pdo, $p, $actor);
        case 'reject_payment':
            $p['received'] = '0';
            gbPaymentConfirm($pdo, $p, $actor);
        case 'refund_done':
            gbRefundDone($pdo, $p, $actor);
        case 'payout_done':
            // WOW GOA sent the guide's share to the guide's UPI; record the payout UTR (never the customer's UTR)
            if (($b['payout_status'] ?? '') !== 'DUE') guideFail('No payout is due on this booking.', 409);
            $ref = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', guideStr($p, 'reference', 60)));
            if (strlen($ref) < 6) guideFail('Enter the UPI / bank reference (UTR) of the payout to the guide.', 422);
            if (!empty($b['utr_reference']) && strcasecmp($ref, (string)$b['utr_reference']) === 0) guideFail("This is the customer's payment UTR. Send the guide's share and enter the new payout UTR.", 422);
            $pdo->beginTransaction();
            try {
                $st = $pdo->prepare("UPDATE guide_bookings SET payout_status = 'PAID', payout_ref = ?, payout_at = ?, updated_at = ? WHERE id = ? AND payout_status = 'DUE'");
                $st->execute([$ref, guideNow(), guideNow(), $b['id']]);
                if ($st->rowCount() !== 1) throw new DomainException('stale');
                $pdo->prepare("INSERT INTO guide_payments (id, booking_id, kind, amount, method, reference, status, idempotency_key, note, actor_id, created_at) VALUES (?, ?, 'PAYOUT', ?, 'WOWGOA_TO_GUIDE', ?, 'COMPLETED', ?, ?, ?, ?)")
                    ->execute([guideId('gpay'), $b['id'], (int)$b['payout_amount'], $ref, 'payout:' . $b['id'], 'Guide payout: ' . $reason, (string)$actor['id'], guideNow()]);
                gbEvent($pdo, $b['id'], $b['status'], $b['status'], $actor, 'Guide paid ₹' . (int)$b['payout_amount'] . ' (ref ' . $ref . ')');
                $pdo->commit();
            } catch (DomainException $e) { if ($pdo->inTransaction()) $pdo->rollBack(); guideFail('This payout was just recorded. Please refresh.', 409); }
            catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
            gbNotifyGuide($pdo, $b, 'Payment sent to you', 'WOW GOA sent ₹' . number_format((int)$b['payout_amount']) . " for booking {$b['booking_code']} (reference $ref).");
            guideJson(['success' => true, 'message' => 'Payout recorded.', 'booking' => gbView($pdo, gbLoadBooking($pdo, $b['id']), 'staff')]);
        case 'add_extra':
            $amt = (int)($p['amount'] ?? 0);
            if ($amt < 1 || $amt > 50000) guideFail('Enter the extra amount (₹1 to ₹50,000).', 422);
            if (!in_array($b['status'], ['REQUESTED', 'ASSIGNED', 'ACCEPTED'], true) || $b['payment_status'] !== 'UNPAID') guideFail('Extras can only be added before payment.', 409);
            $g = guideLoadById($pdo, (string)$b['guide_id']);
            if (!$g) guideFail('Assign a guide first.', 409);
            $q = gbPrice($g, (int)$b['duration_minutes'], gbSettings($pdo), (int)$b['extras_fee'] + $amt);
            // keep the snapshot rates of the booking (not today's prices)
            $snap = gbDecode($b['price_snapshot']);
            if (!empty($snap['guide_rates'])) {
                $q = gbPrice(['price_hourly' => $snap['guide_rates']['hourly'], 'price_half_day' => $snap['guide_rates']['half_day'], 'price_full_day' => $snap['guide_rates']['full_day'], 'price_extra_hour' => $snap['guide_rates']['extra_hour']],
                    (int)$b['duration_minutes'], array_merge(gbSettings($pdo), ['commission_percent' => $snap['commission_percent'], 'gst_percent' => $snap['tax_percent'], 'payment_rule' => $snap['payment_rule']]), (int)$b['extras_fee'] + $amt);
            }
            $b2 = gbMove($pdo, $b, [$b['status']], $b['status'], $actor, "Extra charge ₹$amt approved: $reason", ['extras_fee' => $q['extras_fee'], 'tax_amount' => $q['tax_amount'], 'total_amount' => $q['total'],
                'commission_amount' => $q['commission_amount'], 'amount_due_now' => $q['amount_due_now'], 'balance_due' => $q['balance_due']]);
            gbNotifyCustomer($pdo, $b2, 'Extra charge added', "An extra charge of ₹" . number_format($amt) . " was added to {$b['booking_code']}: $reason. New total ₹" . number_format($q['total']) . '.');
            guideJson(['success' => true, 'message' => 'Extra charge added.', 'booking' => gbView($pdo, $b2, 'staff')]);
    }
    guideFail('Unknown action.');
}

function gbAdminReports(PDO $pdo, array $p): void {
    gbRequireStaffActor($pdo);
    $one = function ($sql) use ($pdo) { return $pdo->query($sql)->fetchColumn(); };
    $from = guideStr($p, 'from', 10) ?: (new DateTime(guideNow()))->modify('-90 days')->format('Y-m-d');
    $to = guideStr($p, 'to', 10) ?: substr(guideNow(), 0, 10);
    $range = 'tour_date BETWEEN ' . $pdo->quote($from) . ' AND ' . $pdo->quote($to);
    $statusCounts = [];
    foreach ($pdo->query("SELECT status, COUNT(*) n FROM guide_bookings WHERE $range GROUP BY status")->fetchAll(PDO::FETCH_ASSOC) as $r) $statusCounts[$r['status']] = (int)$r['n'];
    $guideCounts = [];
    foreach ($pdo->query('SELECT status, COUNT(*) n FROM tour_guides GROUP BY status')->fetchAll(PDO::FETCH_ASSOC) as $r) $guideCounts[$r['status']] = (int)$r['n'];
    $money = $pdo->query("SELECT COALESCE(SUM(amount_paid), 0) paid, COALESCE(SUM(refund_amount), 0) refunds, COALESCE(SUM(tax_amount), 0) tax FROM guide_bookings WHERE $range AND amount_paid > 0")->fetch(PDO::FETCH_ASSOC);
    $comm = (int)$one("SELECT COALESCE(SUM(amount), 0) FROM guide_payments WHERE kind = 'COMMISSION' AND booking_id IN (SELECT id FROM guide_bookings WHERE $range)")
        - (int)$one("SELECT COALESCE(SUM(amount), 0) FROM guide_payments WHERE kind = 'COMMISSION_REVERSAL' AND booking_id IN (SELECT id FROM guide_bookings WHERE $range)");
    $locations = $pdo->query("SELECT location, COUNT(*) n FROM guide_bookings WHERE $range GROUP BY location ORDER BY n DESC LIMIT 10")->fetchAll(PDO::FETCH_ASSOC);
    $top = $pdo->query("SELECT g.full_name, g.guide_code, COUNT(b.id) tours, COALESCE(SUM(b.total_amount), 0) revenue, (SELECT ROUND(AVG(r.rating), 1) FROM guide_reviews r WHERE r.guide_id = g.id) rating
        FROM tour_guides g JOIN guide_bookings b ON b.guide_id = g.id WHERE b.status = 'COMPLETED' AND b.$range GROUP BY g.id, g.full_name, g.guide_code ORDER BY tours DESC LIMIT 10")->fetchAll(PDO::FETCH_ASSOC);
    guideJson(['success' => true, 'from' => $from, 'to' => $to, 'report' => [
        'guides' => $guideCounts, 'guides_total' => array_sum($guideCounts),
        'bookings' => $statusCounts, 'bookings_total' => array_sum($statusCounts),
        'active_tours' => (int)$one("SELECT COUNT(*) FROM guide_bookings WHERE status IN ('ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS')"),
        'active_tracking' => (int)$one("SELECT COUNT(*) FROM guide_tracking_sessions WHERE status IN ('ACTIVE', 'PAUSED')"),
        'customer_payments' => (int)$money['paid'], 'refunds' => (int)$money['refunds'], 'taxes' => (int)$money['tax'],
        'wowgoa_commission' => $comm, 'guide_earnings' => (int)$money['paid'] - (int)$money['refunds'] - (int)$money['tax'] - $comm,
        'refunds_pending' => (int)$one("SELECT COUNT(*) FROM guide_bookings WHERE payment_status = 'REFUND_PENDING'"),
        'payouts_due' => (int)$one("SELECT COALESCE(SUM(payout_amount), 0) FROM guide_bookings WHERE payout_status = 'DUE'"),
        'payouts_due_count' => (int)$one("SELECT COUNT(*) FROM guide_bookings WHERE payout_status = 'DUE'"),
        'payouts_paid' => (int)$one("SELECT COALESCE(SUM(payout_amount), 0) FROM guide_bookings WHERE payout_status = 'PAID' AND $range"),
        'popular_locations' => $locations, 'top_guides' => $top,
        'avg_rating' => ($v = $one("SELECT AVG(rating) FROM guide_reviews WHERE status = 'PUBLISHED'")) !== null ? round((float)$v, 2) : null,
        'reviews' => (int)$one('SELECT COUNT(*) FROM guide_reviews'),
    ]]);
}

const GB_EDITABLE_SETTINGS = [
    'commission_percent' => [0, 50], 'tour_buffer_minutes' => [0, 240], 'accept_deadline_minutes' => [15, 1440], 'min_booking_hours' => [1, 8],
    'cancel_full_refund_hours' => [1, 168], 'cancel_partial_refund_percent' => [0, 100], 'cancel_after_start_refund_percent' => [0, 100],
    'gps_retention_days' => [1, 365], 'advance_percent' => [10, 100], 'complete_grace_minutes' => [15, 720], 'max_advance_days' => [7, 365],
    'min_lead_hours' => [0, 72], 'max_tour_hours' => [2, 16], 'gps_update_seconds' => [5, 60], 'gps_stale_seconds' => [20, 600], 'max_negative_bookings' => [1, 10],
    'contact_window_hours' => [0, 24],
];

function gbSettingsGet(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    $s = gbSettings($pdo);
    unset($s['last_maintenance_at']);
    guideJson(['success' => true, 'settings' => $s, 'can_edit' => guideIsSuperAdmin($actor), 'limits' => GB_EDITABLE_SETTINGS]);
}

function gbSettingsUpdate(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    if (!guideIsSuperAdmin($actor)) guideFail('Only the Super Admin can change guide settings.', 403);
    $in = is_array($p['settings'] ?? null) ? $p['settings'] : [];
    $cur = gbSettings($pdo);
    $changes = [];
    foreach ($in as $k => $v) {
        if (isset(GB_EDITABLE_SETTINGS[$k])) {
            [$min, $max] = GB_EDITABLE_SETTINGS[$k];
            if (!is_numeric($v) || (float)$v < $min || (float)$v > $max) guideFail("$k must be between $min and $max.", 422);
            $v = (string)(0 + $v);
        } elseif ($k === 'gst_percent') {
            if ($v !== '' && (!is_numeric($v) || (float)$v < 0 || (float)$v > 28)) guideFail('GST must be empty (not charged) or between 0 and 28.', 422);
            $v = (string)$v;
        } elseif ($k === 'payment_rule') {
            if (!in_array($v, ['FULL', 'ADVANCE'], true)) guideFail('Payment rule must be FULL or ADVANCE.', 422);
        } elseif ($k === 'payment_model') {
            if (!in_array($v, ['WOWGOA', 'GUIDE'], true)) guideFail('Payment model must be WOWGOA or GUIDE.', 422);
        } elseif ($k === 'price_change_approver') {
            if (!in_array($v, ['ADMIN', 'SUPER_ADMIN'], true)) guideFail('Approver must be ADMIN or SUPER_ADMIN.', 422);
        } elseif ($k === 'email_notifications' || $k === 'gst_confirmed') {
            $v = in_array((string)$v, ['1', 'true'], true) ? '1' : '0';
        } else {
            continue;
        }
        if ((string)($cur[$k] ?? '') === (string)$v) continue;
        $changes[$k] = ['from' => $cur[$k] ?? null, 'to' => $v];
        $st = $pdo->prepare('UPDATE guide_settings SET setting_value = ?, updated_by = ?, updated_at = ? WHERE setting_key = ?');
        $st->execute([$v, (string)$actor['id'], guideNow(), $k]);
        if ($st->rowCount() === 0) $pdo->prepare('INSERT INTO guide_settings (setting_key, setting_value, updated_by, updated_at) VALUES (?, ?, ?, ?)')->execute([$k, $v, (string)$actor['id'], guideNow()]);
    }
    if ((float)(($changes['cancel_partial_refund_percent']['to'] ?? $cur['cancel_partial_refund_percent'])) > 100) guideFail('Invalid refund percent.', 422);
    if ($changes) gbAudit($pdo, $actor, 'SETTINGS_CHANGED', 'settings', 'guide', $changes);
    guideJson(['success' => true, 'message' => $changes ? 'Settings saved. New bookings use them; existing bookings keep their agreed terms.' : 'Nothing changed.', 'changes' => $changes]);
}

function gbAdminAudit(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    if (!guideIsSuperAdmin($actor)) guideFail('Only the Super Admin can view the audit log.', 403);
    $rows = $pdo->query('SELECT a.*, u.name AS actor_name, u.username AS actor_username FROM guide_audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC, a.id DESC LIMIT 300')->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as &$r) { $r['actor'] = $r['actor_name'] ?: ($r['actor_username'] ?: $r['actor_role']); unset($r['actor_name'], $r['actor_username']); }
    unset($r);
    guideJson(['success' => true, 'entries' => $rows]);
}

function gbMaintenanceRun(PDO $pdo, array $p): void {
    $actor = gbRequireStaffActor($pdo);
    if (!guideIsSuperAdmin($actor)) guideFail('Super Admin only.', 403);
    guideJson(['success' => true, 'result' => gbMaintenance($pdo, true)]);
}

// ---------------------------------------------------------------------------
// Booking chat: guide <-> customer (and WOW GOA support) without sharing contact details
// ---------------------------------------------------------------------------

const GB_CHAT_OPEN = ['REQUESTED', 'ASSIGNED', 'ACCEPTED', 'CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'];
const GB_CHAT_HIDDEN = '[hidden by WOW GOA]';

/**
 * Hides phone numbers, e-mails, UPI IDs, links and social handles in a chat message.
 * Returns [text, number of things hidden]. Short numbers (prices, times, group sizes) stay.
 */
function gbMaskContact(string $t): array {
    $n = 0;
    $rules = [
        '/[A-Z0-9._%+\-]+@[A-Z0-9\-]+(?:\.[A-Z0-9\-]+)*/iu',                                            // e-mail and UPI IDs (name@okhdfc)
        '/[A-Z0-9._%+\-]+\s*(?:\(at\)|\[at\]|\{at\})\s*[A-Z0-9\-]+(?:\s*(?:\.|\(dot\)|\[dot\]|\sdot\s)\s*[A-Z0-9\-]+)*/iu', // name (at) gmail (dot) com
        '/\b[A-Z0-9._%+\-]+\s+at\s+[A-Z0-9\-]+\s+dot\s+[A-Z]{2,}\b/iu',                                 // name at gmail dot com
        '/\b(?:https?:\/\/|www\.)\S+/iu',                                                                   // links
        '/\b(?:wa\.me|t\.me|api\.whatsapp\.com|chat\.whatsapp\.com|instagram\.com|facebook\.com|fb\.me)\/?\S*/iu',
        '/\b[A-Z0-9\-]{2,}\.(?:com|in|net|org|co|io|me|app|link|ly|info|biz)\b\S*/iu',                    // bare domains
        '/(?<![\w@])@[A-Z0-9._]{3,}/iu',                                                                   // @handles
        '/\+?\d(?:[\s\-.()]{0,3}\d){6,}/u',                                                                                                                                 // 7+ digits, with or without spaces / dashes (dates with / stay)
        '/[०-९]{4,}/u',                                                                                     // Devanagari digits
        '/\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple|ek|do|teen|char|paanch|panch|chhe|saat|aath|nau|shunya)\b[\s,.\-]*){5,}/iu', // spelled-out numbers
    ];
    foreach ($rules as $re) {
        $t = preg_replace_callback($re, function ($m) use (&$n) { $n++; return GB_CHAT_HIDDEN; }, $t);
    }
    return [$t, $n];
}

function gbChatAccess(PDO $pdo, array $p): array {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    if ($view === 'guide' && in_array($b['status'], ['REJECTED'], true)) guideFail('This request is closed.', 403);
    return [$actor, $b, $view];
}

function gbChatUnread(PDO $pdo, string $bookingId, string $role): int {
    try {
        $st = $pdo->prepare('SELECT last_read_at FROM guide_chat_reads WHERE booking_id = ? AND role = ?');
        $st->execute([$bookingId, $role]);
        $last = (string)($st->fetchColumn() ?: '');
        $st = $pdo->prepare('SELECT COUNT(*) FROM guide_booking_messages WHERE booking_id = ? AND sender_role != ? AND created_at > ?');
        $st->execute([$bookingId, $role, $last]);
        return (int)$st->fetchColumn();
    } catch (Throwable $e) { return 0; }
}

function gbChatTouch(PDO $pdo, string $bookingId, string $role, string $col): void {
    $now = guideNow();
    $up = $pdo->prepare("UPDATE guide_chat_reads SET $col = ? WHERE booking_id = ? AND role = ?");
    $up->execute([$now, $bookingId, $role]);
    if ($up->rowCount() === 0) {
        try { $pdo->prepare("INSERT INTO guide_chat_reads (booking_id, role, $col) VALUES (?, ?, ?)")->execute([$bookingId, $role, $now]); } catch (Throwable $e) {}
    }
}

function gbChatList(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbChatAccess($pdo, $p);
    $st = $pdo->prepare('SELECT id, sender_role, body, original_body, masked, created_at FROM guide_booking_messages WHERE booking_id = ? ORDER BY created_at, id LIMIT 500');
    $st->execute([$b['id']]);
    $rows = array_map(function ($m) use ($view) {
        $out = ['id' => $m['id'], 'from' => $m['sender_role'], 'body' => $m['body'], 'masked' => (int)$m['masked'] > 0, 'at' => $m['created_at']];
        if ($view === 'staff' && (int)$m['masked'] > 0) $out['original'] = $m['original_body']; // staff see what was typed (disputes)
        return $out;
    }, $st->fetchAll(PDO::FETCH_ASSOC));
    if ($view !== 'staff') gbChatTouch($pdo, $b['id'], $view, 'last_read_at');
    $g = !empty($b['guide_id']) ? guideLoadById($pdo, $b['guide_id']) : null;
    guideJson(['success' => true, 'messages' => $rows, 'me' => $view, 'open' => in_array($b['status'], GB_CHAT_OPEN, true),
        'names' => ['customer' => $view === 'staff' ? $b['customer_name'] : gbShortName((string)$b['customer_name']), 'guide' => $g ? $g['display_name'] : 'Guide', 'staff' => 'WOW GOA support'],
        'contact' => gbContact($b, gbSettings($pdo))]);
}

function gbChatSend(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbChatAccess($pdo, $p);
    if (!in_array($b['status'], GB_CHAT_OPEN, true)) guideFail('This chat is closed because the booking is ' . strtolower(GB_STATUS_LABELS[$b['status']] ?? $b['status']) . '.', 409);
    if ($view !== 'staff' && empty($b['guide_id'])) guideFail('The chat opens when a guide is assigned.', 409);
    $raw = trim(str_replace("\r", '', (string)($p['body'] ?? '')));
    $raw = preg_replace('/\n{3,}/', "\n\n", $raw);
    if ($raw === '') guideFail('Write a message.', 422);
    if (mb_strlen($raw) > 1000) guideFail('Keep messages under 1000 characters.', 422);
    // at most 30 messages per person per booking per hour
    $since = date('Y-m-d H:i:s', strtotime(guideNow()) - 3600);
    $st = $pdo->prepare('SELECT COUNT(*) FROM guide_booking_messages WHERE booking_id = ? AND sender_role = ? AND created_at >= ?');
    $st->execute([$b['id'], $view, $since]);
    if ((int)$st->fetchColumn() >= 30) guideFail('Too many messages. Please wait a little.', 429);
    // staff can write anything; guide and customer cannot share contact details
    [$body, $n] = $view === 'staff' ? [$raw, 0] : gbMaskContact($raw);
    // numbers split over several messages ("98765" then "43210"): check the sender's last few minutes together
    // (only runs of 3+ digits count, so times like 10:30 and small numbers never trigger it)
    $runs = function (string $t): int { preg_match_all('/\d(?:[\s\-.]?\d){2,}/u', $t, $m); return array_sum(array_map(function ($x) { return strlen(preg_replace('/\D/', '', $x)); }, $m[0])); };
    if ($view !== 'staff' && $n === 0 && $runs($raw) >= 3) {
        $st = $pdo->prepare('SELECT original_body, body FROM guide_booking_messages WHERE booking_id = ? AND sender_role = ? AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 4');
        $st->execute([$b['id'], $view, date('Y-m-d H:i:s', strtotime(guideNow()) - 900)]);
        $recent = 0;
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $m) $recent += $runs((string)($m['original_body'] ?: $m['body']));
        if ($recent >= 3 && $recent + $runs($raw) >= 9) { $body = preg_replace('/\d(?:[\s\-.]?\d){2,}/u', GB_CHAT_HIDDEN, $raw); $n = 1; }
    }
    $now = guideNow();
    $pdo->prepare('INSERT INTO guide_booking_messages (id, booking_id, sender_role, sender_id, body, original_body, masked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([guideId('gmsg'), $b['id'], $view, (string)($actor['id'] ?? ''), $body, $n > 0 ? $raw : null, $n, $now]);
    if ($n > 0) gbAudit($pdo, $actor, 'CHAT_CONTACT_HIDDEN', 'booking', $b['id'], ['from' => $view, 'hidden' => $n]);
    if ($view !== 'staff') gbChatTouch($pdo, $b['id'], $view, 'last_read_at');
    // tell the other side (at most once every 10 minutes per booking)
    $notify = function (string $role, callable $send) use ($pdo, $b, $now) {
        $st = $pdo->prepare('SELECT notified_at FROM guide_chat_reads WHERE booking_id = ? AND role = ?');
        $st->execute([$b['id'], $role]);
        $last = (string)($st->fetchColumn() ?: '');
        if ($last !== '' && strtotime($now) - strtotime($last) < 600) return;
        gbChatTouch($pdo, $b['id'], $role, 'notified_at');
        $send();
    };
    $preview = mb_substr($body, 0, 120);
    $g = !empty($b['guide_id']) ? guideLoadById($pdo, $b['guide_id']) : null;
    if ($view !== 'customer') $notify('customer', function () use ($pdo, $b, $preview, $view, $g) { gbNotifyCustomer($pdo, $b, 'New message from ' . ($view === 'staff' ? 'WOW GOA support' : ($g['display_name'] ?? 'your guide')), "Booking {$b['booking_code']}: \"$preview\". Reply in My Guide Bookings."); });
    if ($view !== 'guide') $notify('guide', function () use ($pdo, $b, $preview, $view) { gbNotifyGuide($pdo, $b, 'New message from ' . ($view === 'staff' ? 'WOW GOA support' : gbShortName((string)$b['customer_name'])), "Booking {$b['booking_code']}: \"$preview\""); });
    guideJson(['success' => true, 'hidden' => $n, 'message' => $n > 0 ? 'Sent. Contact details were hidden - please keep all contact and payments on WOW GOA.' : 'Sent.']);
}

/** The customer's payment screenshot: staff, and the customer who uploaded it. */
function gbPaymentProofView(PDO $pdo, array $p): void {
    [$actor, $b, $view] = gbAccessBooking($pdo, $p);
    if ($view === 'guide' || empty($b['payment_proof'])) guideFail('No screenshot for this booking.', 404);
    require_once __DIR__ . '/security_guards.php';
    wgStreamPrivateFile('guide_payments', (string)$b['payment_proof']);
}
