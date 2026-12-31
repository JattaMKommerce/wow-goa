<?php
/**
 * WOW GOA Central CRM, part 1: Customer 360 (V3.0 roadmap step 4).
 *
 * One customer = one 10-digit mobile number (the same rule Online Sales uses for leads).
 * Customer 360 brings together everything WOW GOA knows about that number: account, bookings
 * (hotel / vehicle / package / flight, tour guides, Tribe), enquiries and leads, loyalty tier,
 * wallet balance and reviews, with lifetime figures from the shared metrics engine (metrics.php).
 *
 * Who may see a customer (personal data, so as little as needed):
 *   - Super Admin / Admin: any customer.
 *   - Sales Head: customers with a lead in their own department.
 *   - Sales Executive: customers with a lead they own.
 *   - Everyone else: refused.
 * Every opened customer is written to sales_audit_log (who looked, when).
 * Times sent to the screen are UTC. Read-only apart from that audit line. Loaded by api.php for crm_* actions; never opened by URL.
 */

require_once __DIR__ . '/metrics.php';

const WG_CRM_ADMIN_ROLES = ['superadmin', 'super_admin', 'admin'];

function crmSend(array $data, int $code = 200): void {
    if ($code !== 200) http_response_code($code);
    header('Cache-Control: no-store');
    echo json_encode($data);
    exit;
}

function crmPhone10($phone): string {
    $d = preg_replace('/\D/', '', (string)$phone);
    return strlen($d) >= 10 ? substr($d, -10) : '';
}

/** Guide bookings store India time; everything sent to the screen is UTC. */
function crmIstToUtc(string $ts): string {
    if ($ts === '') return '';
    try { return (new DateTimeImmutable($ts, new DateTimeZone('Asia/Kolkata')))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s'); }
    catch (Exception $e) { return $ts; }
}

function crmHas(PDO $pdo, string $table, string $col = ''): bool {
    try { $pdo->query('SELECT ' . ($col !== '' ? $col : '1') . " FROM $table LIMIT 1"); return true; } catch (Exception $e) { return false; }
}

/** ['all' => bool, 'dept' => ?string, 'user' => ?string] or null when refused. */
function crmAccess(?array $actor): ?array {
    $role = strtolower(trim((string)($actor['role'] ?? '')));
    if (in_array($role, WG_CRM_ADMIN_ROLES, true)) return ['all' => true, 'dept' => null, 'user' => null, 'role' => $role];
    $dept = trim((string)($actor['department_id'] ?? ''));
    if ($dept === '') return null;
    if ($role === 'sales_head') return ['all' => false, 'dept' => $dept, 'user' => null, 'role' => $role];
    if ($role === 'sales_executive') return ['all' => false, 'dept' => $dept, 'user' => (string)($actor['id'] ?? ''), 'role' => $role];
    return null;
}

/** Leads condition (SQL + params) limiting a Sales Head / Executive to their own leads. */
function crmLeadScope(array $a): array {
    if ($a['all']) return ['1=1', []];
    if ($a['user'] !== null) return ['sales_owner_id = ?', [$a['user']]];
    return ['sales_department_id = ?', [$a['dept']]];
}

/** Rows of $table whose $col holds mobile $p10 (any format: spaces, +91). Matches on the last 4 digits first. */
function crmRowsByPhone(PDO $pdo, string $table, string $col, string $p10, string $extra = '', array $params = [], string $select = '*', int $limit = 500): array {
    if (!crmHas($pdo, $table, $col)) return [];
    $st = $pdo->prepare("SELECT $select FROM $table WHERE $col LIKE ?" . ($extra !== '' ? " AND ($extra)" : '') . " LIMIT $limit");
    $st->execute(array_merge(['%' . substr($p10, -4)], $params));
    return array_values(array_filter($st->fetchAll(PDO::FETCH_ASSOC), fn($r) => crmPhone10($r[$col] ?? '') === $p10));
}

function crmMayOpen(PDO $pdo, array $a, string $p10): bool {
    if ($a['all']) return true;
    if (!crmHas($pdo, 'leads', 'sales_owner_id')) return false;
    [$w, $p] = crmLeadScope($a);
    return count(crmRowsByPhone($pdo, 'leads', 'phone', $p10, $w, $p, 'id, phone', 200)) > 0;
}

function crmUserNames(PDO $pdo, array $ids): array {
    $ids = array_values(array_unique(array_filter(array_map('strval', $ids))));
    if (!$ids) return [];
    $st = $pdo->prepare('SELECT id, name, username FROM users WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')');
    $st->execute($ids);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) $out[(string)$u['id']] = (string)($u['name'] ?: $u['username']);
    return $out;
}

/** Test bookings are never shown (same rule in the search list and on the customer page). */
function crmIsTestBooking(array $b): bool {
    return stripos((string)($b['booking_channel'] ?? ''), 'test') !== false;
}

/** The number to show: Indian numbers as 10 digits, foreign numbers in full with their country code. */
function crmShowPhone(string $raw, string $p10): string {
    $d = preg_replace('/\D/', '', $raw);
    if (strlen($d) > 10 && !(strlen($d) === 12 && substr($d, 0, 2) === '91') && !(strlen($d) === 11 && $d[0] === '0')) return '+' . $d;
    return $p10;
}

/** Two rows are the same enquiry when one form saved it twice (e.g. AI chat → leads + ai_leads) within a few seconds. */
function crmSameMoment(string $a, string $b): bool {
    $x = strtotime($a); $y = strtotime($b);
    return $x && $y && abs($x - $y) <= 10;
}

/** crm_customer_search: by mobile (4+ digits), or name / email (2+ letters). Up to 20 customers. */
function crmSearch(PDO $pdo, array $a, string $q): array {
    $q = trim($q);
    $digits = preg_replace('/\D/', '', $q);
    $byPhone = strlen($digits) >= 4 && !preg_match('/[a-z@]/i', $q);
    if (!$byPhone && mb_strlen($q) < 2) throw new InvalidArgumentException('Type at least 4 digits of the mobile, or 2 letters of the name or email.');
    $like = $byPhone ? '%' . substr($digits, -10) . '%' : '%' . strtolower($q) . '%';
    $found = []; // p10 => [name, email, bookings, leads, last]
    $note = function (string $p10, ?string $name, ?string $email, string $kind, ?string $when) use (&$found) {
        if ($p10 === '') return;
        $f = $found[$p10] ?? ['phone' => $p10, 'name' => '', 'email' => '', 'bookings' => 0, 'leads' => 0, 'last_seen' => ''];
        if ($when && $when >= $f['last_seen']) { $f['last_seen'] = $when; if (trim((string)$name) !== '') $f['name'] = trim((string)$name); }
        if ($f['name'] === '' && trim((string)$name) !== '') $f['name'] = trim((string)$name);
        if ($f['email'] === '' && strpos((string)$email, '@guest.') === false) $f['email'] = trim((string)$email);
        if ($kind !== '') $f[$kind]++;
        $found[$p10] = $f;
    };
    $phoneCond = "REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') LIKE ?";
    $textCond = 'LOWER(name) LIKE ? OR LOWER(email) LIKE ?';
    $cond = $byPhone ? $phoneCond : $textCond;
    $args = $byPhone ? [$like] : [$like, $like];

    [$lw, $lp] = crmLeadScope($a);
    if (crmHas($pdo, 'leads', 'sales_owner_id') || $a['all']) {
        $st = $pdo->prepare("SELECT phone, name, email, created_at FROM leads WHERE ($cond) AND ($lw) ORDER BY created_at DESC LIMIT 200");
        $st->execute(array_merge($args, $lp));
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $note(crmPhone10($r['phone']), $r['name'], $r['email'], 'leads', $r['created_at']);
    }
    if ($a['all']) {
        $st = $pdo->prepare("SELECT phone, name, email, created_at, booking_channel FROM bookings WHERE ($cond) AND (parent_booking_id IS NULL OR parent_booking_id = '') ORDER BY created_at DESC LIMIT 300");
        $st->execute($args);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) { if (!crmIsTestBooking($r)) $note(crmPhone10($r['phone']), $r['name'], $r['email'], 'bookings', $r['created_at']); }
        $st = $pdo->prepare("SELECT phone, name, email, created_at FROM users WHERE role = 'customer' AND ($cond) LIMIT 100");
        $st->execute($args);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $note(crmPhone10($r['phone']), $r['name'], $r['email'], '', $r['created_at']);
    }
    $list = array_values($found);
    usort($list, fn($x, $y) => strcmp($y['last_seen'], $x['last_seen']));
    // Name, number, email and counts come from the customer page itself, so the list and the page always match.
    $out = [];
    foreach (array_slice($list, 0, 20) as $f) {
        $d = crmCustomer360($pdo, $f['phone']);
        if (!$d['customer']['has_account'] && !$d['bookings'] && !$d['enquiries']) continue;
        $out[] = ['phone' => $f['phone'], 'phone_display' => $d['customer']['phone_display'], 'name' => $d['customer']['name'], 'email' => $d['customer']['email'],
            'bookings' => count($d['bookings']), 'leads' => count($d['enquiries']), 'last_seen' => $f['last_seen']];
    }
    return $out;
}

/** crm_customer_360: everything about one mobile number. */
function crmCustomer360(PDO $pdo, string $p10): array {
    $nowServer = date('Y-m-d H:i:s'); // wallet expiry is written in the server clock (cron_wallet.php)

    // Account
    $acc = crmRowsByPhone($pdo, 'users', 'phone', $p10, "role = 'customer'", [], 'id, name, username, email, phone, city, customer_category, created_at, status');
    $account = $acc ? [
        'id' => $acc[0]['id'], 'name' => $acc[0]['name'] ?: '', 'email' => strpos((string)$acc[0]['email'], '@guest.') !== false ? '' : (string)$acc[0]['email'],
        'phone_raw' => (string)($acc[0]['phone'] ?? ''), 'city' => $acc[0]['city'] ?? '', 'category' => $acc[0]['customer_category'] ?? '', 'joined_at' => $acc[0]['created_at'] ?? '', 'status' => $acc[0]['status'] ?? '',
    ] : null;

    // Bookings (main table, top-level only), then tour guides and Tribe
    $bookings = [];
    $lifetime = ['bookings' => 0, 'gbv' => 0.0, 'contribution' => 0.0, 'paid_verified' => 0.0, 'paid_unverified' => 0.0, 'due' => 0.0, 'pending' => 0, 'cancelled' => 0, 'first' => '', 'last' => ''];
    $names = []; $emails = []; $phones = []; // newest first after krsort
    foreach (crmRowsByPhone($pdo, 'bookings', 'phone', $p10, "parent_booking_id IS NULL OR parent_booking_id = ''") as $b) {
        if (crmIsTestBooking($b)) continue;
        $state = metricsBookingState($b);
        $gbv = (float)($b['total_amount'] ?? 0); $paid = (float)($b['amount_paid'] ?? 0); $contrib = metricsBookingContribution($b);
        $what = trim((string)($b['package_name'] ?? '')) ?: (trim((string)($b['hotel_name'] ?? '')) ?: (trim((string)($b['vehicle_name'] ?? '')) ?: (string)($b['item_name'] ?? '')));
        $travel = $b['check_in_date'] ?? null ?: ($b['pickup_date'] ?? null ?: ($b['departure_date'] ?? null));
        $bookings[] = ['id' => (string)$b['id'], 'product' => metricsProduct($b['type'] ?? null), 'what' => $what, 'state' => $state, 'status' => (string)($b['status'] ?? ''),
            'amount' => round($gbv, 2), 'paid' => round($paid, 2), 'earnings' => $contrib, 'payment_check' => (string)($b['payment_verification_status'] ?? ''),
            'channel' => metricsChannel($b['booking_channel'] ?? null), 'travel_date' => $travel ? substr((string)$travel, 0, 10) : '', 'created_at' => (string)($b['created_at'] ?? '')];
        if (trim((string)($b['name'] ?? '')) !== '') $names[(string)$b['created_at']] = trim((string)$b['name']);
        if (trim((string)($b['email'] ?? '')) !== '') $emails[] = trim((string)$b['email']);
        $phones[(string)$b['created_at']] = (string)$b['phone'];
        if ($state === 'cancelled') { $lifetime['cancelled']++; continue; }
        if (metricsPaymentVerified($b)) $lifetime['paid_verified'] += $paid; else $lifetime['paid_unverified'] += $paid;
        if ($state === 'pending') { $lifetime['pending']++; continue; }
        $lifetime['bookings']++; $lifetime['gbv'] += $gbv; $lifetime['contribution'] += $contrib; $lifetime['due'] += max(0.0, $gbv - $paid);
    }
    foreach (crmRowsByPhone($pdo, 'guide_bookings', 'customer_phone', $p10, '', [], 'booking_code, customer_name, customer_phone, status, total_amount, commission_amount, amount_paid, tour_date, location, created_at') as $g) {
        if (trim((string)$g['customer_name']) !== '') $names[crmIstToUtc((string)$g['created_at'])] = trim((string)$g['customer_name']);
        $ok = in_array(strtoupper((string)$g['status']), WG_METRIC_GUIDE_CONFIRMED, true);
        $bad = in_array(strtoupper((string)$g['status']), ['CANCELLED', 'REJECTED', 'EXPIRED'], true);
        $bookings[] = ['id' => (string)$g['booking_code'], 'product' => 'Tour guides', 'what' => (string)($g['location'] ?? ''), 'state' => $ok ? 'confirmed' : ($bad ? 'cancelled' : 'pending'),
            'status' => (string)$g['status'], 'amount' => round((float)$g['total_amount'], 2), 'paid' => round((float)$g['amount_paid'], 2), 'earnings' => round((float)$g['commission_amount'], 2),
            'payment_check' => '', 'channel' => 'B2C', 'travel_date' => (string)($g['tour_date'] ?? ''), 'created_at' => crmIstToUtc((string)$g['created_at'])];
        if ($ok) { $lifetime['bookings']++; $lifetime['gbv'] += (float)$g['total_amount']; $lifetime['contribution'] += (float)$g['commission_amount']; }
        elseif ($bad) $lifetime['cancelled']++; else $lifetime['pending']++;
    }
    foreach (crmRowsByPhone($pdo, 'tribe_bookings', 'phone', $p10, '', [], 'code, lead_name, phone, status, grand_total, created_at') as $t) {
        if (trim((string)$t['lead_name']) !== '') $names[(string)$t['created_at']] = trim((string)$t['lead_name']);
        $ok = in_array(strtoupper((string)$t['status']), WG_METRIC_TRIBE_CONFIRMED, true);
        $bad = in_array(strtoupper((string)$t['status']), ['CANCELLED', 'EXPIRED', 'PAYMENT_REJECTED', 'RELEASED'], true);
        $bookings[] = ['id' => (string)$t['code'], 'product' => 'Tribe', 'what' => 'Group departure', 'state' => $ok ? 'confirmed' : ($bad ? 'cancelled' : 'pending'),
            'status' => (string)$t['status'], 'amount' => round((float)$t['grand_total'], 2), 'paid' => 0.0, 'earnings' => 0.0,
            'payment_check' => '', 'channel' => 'Groups & Tribe', 'travel_date' => '', 'created_at' => (string)$t['created_at']];
        if ($ok) { $lifetime['bookings']++; $lifetime['gbv'] += (float)$t['grand_total']; }
        elseif ($bad) $lifetime['cancelled']++; else $lifetime['pending']++;
    }
    usort($bookings, fn($x, $y) => strcmp($y['created_at'], $x['created_at']));
    $dates = array_filter(array_column($bookings, 'created_at'));
    $lifetime['first'] = $dates ? min($dates) : ''; // UTC timestamps
    $lifetime['last'] = $dates ? max($dates) : '';
    foreach (['gbv', 'contribution', 'paid_verified', 'paid_unverified', 'due'] as $k) $lifetime[$k] = round($lifetime[$k], 2);
    $lifetime['avg_value'] = $lifetime['bookings'] > 0 ? round($lifetime['gbv'] / $lifetime['bookings'], 2) : 0.0;

    // Enquiries: sales leads, then other enquiry sources
    $leads = [];
    $leadRows = crmRowsByPhone($pdo, 'leads', 'phone', $p10);
    $owners = crmUserNames($pdo, array_column($leadRows, 'sales_owner_id'));
    $open = 0;
    foreach ($leadRows as $l) {
        $stage = (string)($l['sales_stage'] ?? '') ?: (string)($l['status'] ?? '');
        $isOpen = !in_array(strtolower($stage), ['won', 'lost', 'closed', 'completed', 'converted', 'service_done'], true);
        if ($isOpen) $open++;
        $leads[] = ['id' => (string)$l['id'], 'source' => 'Sales lead · ' . ((string)($l['source'] ?? '') ?: 'website'), 'service' => (string)($l['service'] ?? ''),
            'stage' => $stage, 'open' => $isOpen, 'owner' => $owners[(string)($l['sales_owner_id'] ?? '')] ?? '', 'lost_reason' => (string)($l['sales_lost_reason'] ?? ''),
            'won_value' => isset($l['sales_won_value']) ? (float)$l['sales_won_value'] : null, 'created_at' => (string)($l['created_at'] ?? '')];
        if (trim((string)($l['name'] ?? '')) !== '') $names[(string)$l['created_at']] = trim((string)$l['name']);
        if (trim((string)($l['email'] ?? '')) !== '') $emails[] = trim((string)$l['email']);
        $phones[(string)$l['created_at']] = (string)$l['phone'];
    }
    foreach ([['ai_leads', 'AI chat enquiry', 'service', 'status'], ['storefront_leads', 'Supplier website enquiry', 'vendor_title', 'status'], ['custom_enquiries', 'Custom trip enquiry', 'destinations', 'status']] as [$tbl, $label, $svc, $stCol]) {
        foreach (crmRowsByPhone($pdo, $tbl, 'phone', $p10) as $r) {
            $when = (string)($r['created_at'] ?? '');
            $copy = false;
            foreach ($leadRows as $l) if (crmSameMoment($when, (string)($l['created_at'] ?? ''))) { $copy = true; break; }
            if ($copy) continue; // the same enquiry is already listed as a sales lead
            $nm = trim((string)($r['name'] ?? ($r['customer_name'] ?? '')));
            if ($nm !== '') $names[$when] = $nm;
            $leads[] = ['id' => (string)($r['id'] ?? ($r['enquiry_id'] ?? '')), 'source' => $label, 'service' => (string)($r[$svc] ?? ''), 'stage' => (string)($r[$stCol] ?? ''),
                'open' => null, 'owner' => '', 'lost_reason' => '', 'won_value' => null, 'created_at' => (string)($r['created_at'] ?? '')];
        }
    }
    usort($leads, fn($x, $y) => strcmp($y['created_at'], $x['created_at']));

    // Loyalty, wallet, reviews
    $loy = crmRowsByPhone($pdo, 'customer_loyalty', 'customer_phone', $p10, '', [], 'current_tier, qualifying_trips_count, qualifying_spend, tier_achieved_at, customer_phone');
    $loyalty = $loy ? ['tier' => (string)$loy[0]['current_tier'], 'trips' => (int)$loy[0]['qualifying_trips_count'], 'spend' => (float)$loy[0]['qualifying_spend'], 'since' => (string)($loy[0]['tier_achieved_at'] ?? '')] : null;
    $wallet = 0.0;
    foreach (crmRowsByPhone($pdo, 'customer_wallet_transactions', 'customer_phone', $p10, '', [], 'customer_phone, remaining_amount, status, expires_at, transaction_type') as $w) {
        // same rule as cron_wallet.php: only AVAILABLE / PARTIALLY_USED credit that has not expired
        if (!in_array(strtoupper((string)$w['status']), ['AVAILABLE', 'PARTIALLY_USED'], true)) continue;
        if (!empty($w['expires_at']) && (string)$w['expires_at'] <= $nowServer) continue;
        $wallet += (float)$w['remaining_amount'];
    }
    $rev = crmRowsByPhone($pdo, 'customer_reviews', 'customer_phone', $p10, '', [], 'customer_phone, rating');
    $reviews = ['count' => count($rev), 'avg_rating' => $rev ? round(array_sum(array_column($rev, 'rating')) / count($rev), 1) : null];

    krsort($names); krsort($phones);
    $name = $account['name'] ?? '';
    if ($name === '' && $names) $name = reset($names);
    $email = $account['email'] ?? '';
    if ($email === '') foreach ($emails as $e) if (strpos($e, '@guest.') === false) { $email = $e; break; }

    return [
        'customer' => ['phone' => $p10, 'phone_display' => crmShowPhone($account['phone_raw'] ?? ($phones ? (string)reset($phones) : ''), $p10), 'name' => $name, 'email' => $email, 'has_account' => $account !== null, 'account' => $account],
        'lifetime' => $lifetime,
        'open_leads' => $open,
        'loyalty' => $loyalty,
        'wallet_balance' => round($wallet, 2),
        'reviews' => $reviews,
        'bookings' => array_slice($bookings, 0, 200),
        'enquiries' => array_slice($leads, 0, 200),
    ];
}

/** crm_* actions. */
function crmHandleAction(PDO $pdo, string $action, array $payload): void {
    $actor = authenticateRequest($pdo, false);
    if (!$actor) crmSend(['success' => false, 'error' => 'Unauthorized: please sign in.'], 401);
    $a = crmAccess($actor);
    if (!$a) crmSend(['success' => false, 'error' => 'Forbidden: your account cannot open customer records.'], 403);

    switch ($action) {
        case 'crm_customer_search':
            try { $list = crmSearch($pdo, $a, (string)($payload['q'] ?? '')); }
            catch (InvalidArgumentException $e) { crmSend(['success' => false, 'error' => $e->getMessage()], 400); }
            crmSend(['success' => true, 'customers' => $list, 'limited_to' => $a['all'] ? 'all' : ($a['user'] !== null ? 'my_leads' : 'department_leads')]);
        case 'crm_customer_360':
            $p10 = crmPhone10($payload['phone'] ?? '');
            if ($p10 === '') crmSend(['success' => false, 'error' => 'Give the customer\'s 10-digit mobile number.'], 400);
            if (!crmMayOpen($pdo, $a, $p10)) crmSend(['success' => false, 'error' => 'You can open only customers of your own leads.'], 403);
            $data = crmCustomer360($pdo, $p10);
            if (crmHas($pdo, 'sales_audit_log')) {
                try {
                    $pdo->prepare("INSERT INTO sales_audit_log (id, actor_id, actor_role, action, target_type, target_id, department_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                        ->execute(['sal_' . bin2hex(random_bytes(8)), (string)($actor['id'] ?? ''), $a['role'], 'crm_view_customer', 'customer', $p10, $a['dept'], '{}', gmdate('Y-m-d H:i:s')]);
                } catch (Exception $e) { /* the audit line must never block the screen */ }
            }
            crmSend(['success' => true] + $data);
        default:
            crmSend(['success' => false, 'error' => 'Unknown CRM action.'], 404);
    }
}
