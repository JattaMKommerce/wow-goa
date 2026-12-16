<?php
/**
 * WOW GOA shared metrics engine (V3.0, step "one financial truth").
 *
 * Every business number is defined ONCE here, so the Super Admin, Online Sales, and later the
 * CFO / Business MIS / Founder screens, all show the same figures. Read-only: never writes.
 *
 * Rules (also returned to the screen by metricsDefinitions()):
 *   - A booking is counted once: rows inside a package (parent_booking_id set) copy the parent's
 *     amount, so only the main booking counts. Test channels (booking_channel containing "test")
 *     are left out.
 *   - Booking state: Cancelled (status Cancelled / Rejected / Refunded, or the cancellation is
 *     Approved / Cancelled / Completed / Refunded),
 *     Pending (status empty, Pending or Payment Verification), otherwise Confirmed.
 *   - Booking value (GBV) = total_amount of confirmed bookings.
 *   - WOW GOA earnings (contribution) = wow_goa_platform_fee + wow_markup_amount (the same figure
 *     Online Sales credits to the seller). Tour guides: the commission. Tribe: not recorded yet.
 *   - Money in: amount_paid. Counted as verified only when payment_verification_status is
 *     Verified, Approved or Not Required; never from a customer's screenshot alone.
 *   - Periods are India time (Asia/Kolkata) days. Each table's own clock is respected:
 *     bookings and leads use the server clock, Tribe and sales close times are UTC, guides are India time.
 *
 * Loaded by api.php for metrics_* actions; never opened by URL (.htaccess).
 */

const WG_METRIC_ROLES = ['superadmin', 'super_admin', 'admin'];
const WG_METRIC_TZ = 'Asia/Kolkata';
const WG_METRIC_VERIFIED = ['verified', 'approved', 'not required'];
const WG_METRIC_GUIDE_CONFIRMED = ['CONFIRMED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED'];
const WG_METRIC_TRIBE_CONFIRMED = ['CONFIRMED', 'COMPLETED'];

/** Product line shown for a bookings.type value. */
function metricsProduct(?string $type): string {
    $t = strtolower(trim((string)$type));
    if ($t === 'hotel') return 'Hotels';
    if ($t === 'package') return 'Packages';
    if (in_array($t, ['vehicle', 'car', 'bike'], true)) return 'Vehicles';
    if ($t === 'driver') return 'Drivers';
    if ($t === 'flight') return 'Flights';
    if (in_array($t, ['sightseeing', 'activity'], true)) return 'Activities';
    return 'Other';
}

/** Sales channel shown for a booking. */
function metricsChannel(?string $channel): string {
    $c = strtoupper(trim((string)$channel));
    return $c === 'B2B' ? 'B2B' : 'B2C';
}

/** The one definition of what WOW GOA earns on a booking. Used by Online Sales too. */
function metricsBookingContribution(array $b): float {
    return round((float)($b['wow_goa_platform_fee'] ?? 0) + (float)($b['wow_markup_amount'] ?? 0), 2);
}

/** confirmed | pending | cancelled */
function metricsBookingState(array $b): string {
    $s = strtolower(trim((string)($b['status'] ?? '')));
    $c = strtolower(trim((string)($b['cancellation_status'] ?? '')));
    if (strpos($s, 'cancel') === 0 || in_array($s, ['rejected', 'refunded'], true)
        || in_array($c, ['approved', 'cancelled', 'completed', 'refunded'], true)) return 'cancelled';
    if ($s === '' || $s === 'pending' || $s === 'payment verification') return 'pending';
    return 'confirmed';
}

function metricsPaymentVerified(array $b): bool {
    return in_array(strtolower(trim((string)($b['payment_verification_status'] ?? ''))), WG_METRIC_VERIFIED, true);
}

/** Definitions shown beside the numbers, so every screen explains them the same way. */
function metricsDefinitions(): array {
    return [
        ['key' => 'gbv', 'label' => 'Booking value', 'unit' => 'inr', 'definition' => 'Total amount of confirmed bookings (hotel, vehicle, package, flight, activity, guide and Tribe). Bookings inside a package count once, through the package.'],
        ['key' => 'contribution', 'label' => 'WOW GOA earnings', 'unit' => 'inr', 'definition' => 'Platform fee + markup on confirmed bookings, plus guide commission. This is the same figure Online Sales credits to the seller. Tribe margin is not recorded yet.'],
        ['key' => 'bookings', 'label' => 'Confirmed bookings', 'unit' => 'count', 'definition' => 'Bookings that are not pending and not cancelled.'],
        ['key' => 'avg_value', 'label' => 'Average booking', 'unit' => 'inr', 'definition' => 'Booking value ÷ confirmed bookings.'],
        ['key' => 'cash_verified', 'label' => 'Money received (verified)', 'unit' => 'inr', 'definition' => 'Amount paid on bookings whose payment is Verified, Approved or Not Required. A customer screenshot alone never counts.'],
        ['key' => 'cash_unverified', 'label' => 'Money awaiting verification', 'unit' => 'inr', 'definition' => 'Amount the customer says they paid that is not verified yet.'],
        ['key' => 'customer_due', 'label' => 'Still due from customers', 'unit' => 'inr', 'definition' => 'Booking value minus amount paid, on confirmed bookings.'],
        ['key' => 'vendor_payable', 'label' => 'Owed to suppliers', 'unit' => 'inr', 'definition' => 'Supplier share (vendor service amount) on confirmed bookings not yet settled.'],
        ['key' => 'pending_value', 'label' => 'Pending bookings value', 'unit' => 'inr', 'definition' => 'Total amount of bookings still pending (not counted in booking value).'],
        ['key' => 'cancelled', 'label' => 'Cancelled bookings', 'unit' => 'count', 'definition' => 'Bookings cancelled, with the refund amount and the fee WOW GOA kept.'],
        ['key' => 'b2b_agents', 'label' => 'Producing travel agents', 'unit' => 'count', 'definition' => 'B2B partners with at least one confirmed booking in the period.'],
        ['key' => 'suppliers', 'label' => 'Suppliers with bookings', 'unit' => 'count', 'definition' => 'Different supplier accounts (vendor logins or the supplier list) on confirmed bookings in the period.'],
        ['key' => 'leads', 'label' => 'Leads and conversion', 'unit' => 'count', 'definition' => 'Leads received in the period; won and lost are leads closed in the period. Conversion = won ÷ (won + lost).'],
    ];
}

/**
 * Period in India time: preset this_month | last_month | last_30 | last_90 | this_fy | custom.
 * Returns ['from','to'] (India dates, to inclusive), the label, and [start,end) in India time.
 */
function metricsPeriod(array $p): array {
    $tz = new DateTimeZone(WG_METRIC_TZ);
    $today = new DateTimeImmutable('today', $tz);
    $preset = (string)($p['period'] ?? 'this_month');
    switch ($preset) {
        case 'last_month':
            $start = $today->modify('first day of last month'); $end = $today->modify('first day of this month'); $label = 'Last month'; break;
        case 'last_30':
            $start = $today->modify('-29 days'); $end = $today->modify('+1 day'); $label = 'Last 30 days'; break;
        case 'last_90':
            $start = $today->modify('-89 days'); $end = $today->modify('+1 day'); $label = 'Last 90 days'; break;
        case 'this_fy':
            $y = (int)$today->format('n') >= 4 ? (int)$today->format('Y') : (int)$today->format('Y') - 1;
            $start = new DateTimeImmutable(sprintf('%04d-04-01', $y), $tz); $end = $today->modify('+1 day');
            $label = sprintf('Financial year %d-%02d', $y, ($y + 1) % 100); break;
        case 'custom':
            $f = DateTimeImmutable::createFromFormat('!Y-m-d', (string)($p['from'] ?? ''), $tz);
            $t = DateTimeImmutable::createFromFormat('!Y-m-d', (string)($p['to'] ?? ''), $tz);
            if (!$f || !$t || $f->format('Y-m-d') !== (string)$p['from'] || $t->format('Y-m-d') !== (string)$p['to']) {
                throw new InvalidArgumentException('Choose a valid From and To date.');
            }
            if ($t < $f) throw new InvalidArgumentException('To date is before From date.');
            if ($f->diff($t)->days > 1100) throw new InvalidArgumentException('Choose at most 3 years.');
            $start = $f; $end = $t->modify('+1 day'); $label = $f->format('j M Y') . ' – ' . $t->format('j M Y'); break;
        case 'this_month':
            $start = $today->modify('first day of this month'); $end = $today->modify('+1 day'); $label = 'This month'; break;
        default:
            throw new InvalidArgumentException('Unknown period.');
    }
    return ['preset' => $preset, 'label' => $label, 'from' => $start->format('Y-m-d'), 'to' => $end->modify('-1 day')->format('Y-m-d'), 'start' => $start, 'end' => $end];
}

/** India-time instant as a string in the given clock (server default, UTC or India). */
function metricsClock(DateTimeImmutable $t, string $clock): string {
    $tz = $clock === 'utc' ? new DateTimeZone('UTC') : ($clock === 'ist' ? new DateTimeZone(WG_METRIC_TZ) : new DateTimeZone(date_default_timezone_get()));
    return $t->setTimezone($tz)->format('Y-m-d H:i:s');
}

/** India-time month key (Y-m) of a stored timestamp written in the given clock. */
function metricsMonthOf(?string $ts, string $clock): string {
    if (!$ts) return '';
    $tz = $clock === 'utc' ? new DateTimeZone('UTC') : ($clock === 'ist' ? new DateTimeZone(WG_METRIC_TZ) : new DateTimeZone(date_default_timezone_get()));
    try { return (new DateTimeImmutable($ts, $tz))->setTimezone(new DateTimeZone(WG_METRIC_TZ))->format('Y-m'); }
    catch (Exception $e) { return ''; }
}

function metricsTableExists(PDO $pdo, string $t): bool {
    try { $pdo->query("SELECT 1 FROM $t LIMIT 1"); return true; } catch (Exception $e) { return false; }
}

function metricsHasColumn(PDO $pdo, string $t, string $c): bool {
    try { $pdo->query("SELECT $c FROM $t LIMIT 1"); return true; } catch (Exception $e) { return false; }
}

/** Ids of real supplier accounts (vendor users and the vendors table): stray ids on old bookings are not counted. */
function metricsSupplierIds(PDO $pdo): array {
    $ids = [];
    try { foreach ($pdo->query("SELECT id FROM users WHERE role LIKE '%vendor%'")->fetchAll(PDO::FETCH_COLUMN) as $id) $ids[(string)$id] = true; } catch (Exception $e) {}
    if (metricsTableExists($pdo, 'vendors')) foreach ($pdo->query('SELECT id FROM vendors')->fetchAll(PDO::FETCH_COLUMN) as $id) $ids[(string)$id] = true;
    return $ids;
}

/** Empty totals bucket. */
function metricsBucket(): array {
    return ['bookings' => 0, 'gbv' => 0.0, 'contribution' => 0.0];
}

/**
 * All figures for one period. $period from metricsPeriod(). Also a 6-month trend ending with the
 * period's last month. Pure read; same result on SQLite and MySQL (sums are done in PHP).
 */
function metricsSummary(PDO $pdo, array $period): array {
    $start = $period['start'];
    $end = $period['end'];
    $trendStart = $end->modify('-1 day')->modify('first day of this month')->modify('-5 months');
    $months = [];
    for ($m = $trendStart; $m < $end; $m = $m->modify('+1 month')) $months[$m->format('Y-m')] = metricsBucket() + ['label' => $m->format('M Y')];
    $loadFrom = min($start, $trendStart);

    $t = [
        'gbv' => 0.0, 'contribution' => 0.0, 'bookings' => 0, 'cash_verified' => 0.0, 'cash_unverified' => 0.0,
        'customer_due' => 0.0, 'vendor_payable' => 0.0, 'pending_value' => 0.0, 'pending' => 0,
        'cancelled' => 0, 'refunds' => 0.0, 'cancel_fee_kept' => 0.0,
    ];
    $byProduct = [];
    $byChannel = ['B2C' => metricsBucket(), 'B2B' => metricsBucket()];
    $agents = [];
    $suppliers = [];
    $realSuppliers = metricsSupplierIds($pdo);
    $add = function (array &$bucket, float $gbv, float $contrib): void {
        $bucket['bookings']++; $bucket['gbv'] += $gbv; $bucket['contribution'] += $contrib;
    };

    // 1. Main bookings table (server clock)
    $cols = ['id', 'type', 'status', 'cancellation_status', 'total_amount', 'amount_paid', 'wow_goa_platform_fee', 'wow_markup_amount',
             'vendor_service_amount', 'vendor_payout_status', 'payment_verification_status', 'cancellation_refund_amount',
             'cancellation_platform_fee', 'booking_channel', 'b2b_partner_id', 'vendor_id', 'parent_booking_id', 'created_at'];
    $cols = array_values(array_filter($cols, fn($c) => metricsHasColumn($pdo, 'bookings', $c)));
    $st = $pdo->prepare('SELECT ' . implode(',', $cols) . ' FROM bookings WHERE created_at >= ? AND created_at < ?');
    $st->execute([metricsClock($loadFrom, 'server'), metricsClock($end, 'server')]);
    $inPeriodFrom = metricsClock($start, 'server');
    while ($b = $st->fetch(PDO::FETCH_ASSOC)) {
        if (trim((string)($b['parent_booking_id'] ?? '')) !== '') continue;            // counted through its package
        if (stripos((string)($b['booking_channel'] ?? ''), 'test') !== false) continue;  // test bookings
        $state = metricsBookingState($b);
        $gbv = (float)($b['total_amount'] ?? 0);
        $contrib = metricsBookingContribution($b);
        $month = metricsMonthOf($b['created_at'] ?? null, 'server');
        if ($state === 'confirmed' && isset($months[$month])) $add($months[$month], $gbv, $contrib);
        if ((string)$b['created_at'] < $inPeriodFrom) continue;                           // trend-only row

        $paid = (float)($b['amount_paid'] ?? 0);
        if ($state === 'cancelled') {
            $t['cancelled']++;
            $t['refunds'] += (float)($b['cancellation_refund_amount'] ?? 0);
            $t['cancel_fee_kept'] += (float)($b['cancellation_platform_fee'] ?? 0);
            continue;
        }
        if (metricsPaymentVerified($b)) $t['cash_verified'] += $paid; else $t['cash_unverified'] += $paid;
        if ($state === 'pending') { $t['pending']++; $t['pending_value'] += $gbv; continue; }

        $t['bookings']++; $t['gbv'] += $gbv; $t['contribution'] += $contrib;
        $t['customer_due'] += max(0.0, $gbv - $paid);
        if (strtolower(trim((string)($b['vendor_payout_status'] ?? ''))) !== 'settled') $t['vendor_payable'] += (float)($b['vendor_service_amount'] ?? 0);
        $prod = metricsProduct($b['type'] ?? null);
        $byProduct[$prod] = $byProduct[$prod] ?? metricsBucket();
        $add($byProduct[$prod], $gbv, $contrib);
        $ch = metricsChannel($b['booking_channel'] ?? null);
        $add($byChannel[$ch], $gbv, $contrib);
        if ($ch === 'B2B' && trim((string)($b['b2b_partner_id'] ?? '')) !== '') $agents[(string)$b['b2b_partner_id']] = true;
        $vid = trim((string)($b['vendor_id'] ?? ''));
        if ($vid !== '' && isset($realSuppliers[$vid])) $suppliers[$vid] = true;
    }

    // 2. Tour guides (India-time clock): booking value = total, earnings = commission
    if (metricsTableExists($pdo, 'guide_bookings')) {
        $st = $pdo->prepare('SELECT status, total_amount, commission_amount, amount_paid, payment_status, created_at FROM guide_bookings WHERE created_at >= ? AND created_at < ?');
        $st->execute([metricsClock($loadFrom, 'ist'), metricsClock($end, 'ist')]);
        $from = metricsClock($start, 'ist');
        while ($g = $st->fetch(PDO::FETCH_ASSOC)) {
            if (!in_array(strtoupper((string)$g['status']), WG_METRIC_GUIDE_CONFIRMED, true)) continue;
            $gbv = (float)$g['total_amount']; $contrib = round((float)$g['commission_amount'], 2);
            $month = metricsMonthOf($g['created_at'], 'ist');
            if (isset($months[$month])) $add($months[$month], $gbv, $contrib);
            if ((string)$g['created_at'] < $from) continue;
            $t['bookings']++; $t['gbv'] += $gbv; $t['contribution'] += $contrib;
            $byProduct['Tour guides'] = $byProduct['Tour guides'] ?? metricsBucket();
            $add($byProduct['Tour guides'], $gbv, $contrib);
            $add($byChannel['B2C'], $gbv, $contrib);
        }
    }

    // 3. Tribe group departures (UTC clock): booking value = grand total; margin not recorded yet
    if (metricsTableExists($pdo, 'tribe_bookings')) {
        $st = $pdo->prepare('SELECT status, grand_total, created_at FROM tribe_bookings WHERE created_at >= ? AND created_at < ?');
        $st->execute([metricsClock($loadFrom, 'utc'), metricsClock($end, 'utc')]);
        $from = metricsClock($start, 'utc');
        $byChannel['Groups & Tribe'] = $byChannel['Groups & Tribe'] ?? metricsBucket();
        while ($r = $st->fetch(PDO::FETCH_ASSOC)) {
            if (!in_array(strtoupper((string)$r['status']), WG_METRIC_TRIBE_CONFIRMED, true)) continue;
            $gbv = (float)$r['grand_total'];
            $month = metricsMonthOf($r['created_at'], 'utc');
            if (isset($months[$month])) $add($months[$month], $gbv, 0.0);
            if ((string)$r['created_at'] < $from) continue;
            $t['bookings']++; $t['gbv'] += $gbv;
            $byProduct['Tribe'] = $byProduct['Tribe'] ?? metricsBucket();
            $add($byProduct['Tribe'], $gbv, 0.0);
            $add($byChannel['Groups & Tribe'], $gbv, 0.0);
        }
    }

    // 4. Leads: received (server clock) and closed won / lost (UTC, set by Online Sales)
    $leads = ['received' => 0, 'won' => 0, 'lost' => 0, 'conversion_pct' => null];
    if (metricsTableExists($pdo, 'leads')) {
        $st = $pdo->prepare('SELECT COUNT(*) FROM leads WHERE created_at >= ? AND created_at < ?');
        $st->execute([metricsClock($start, 'server'), metricsClock($end, 'server')]);
        $leads['received'] = (int)$st->fetchColumn();
        if (metricsHasColumn($pdo, 'leads', 'sales_closed_at')) {
            $st = $pdo->prepare("SELECT sales_stage, COUNT(*) n FROM leads WHERE sales_closed_at >= ? AND sales_closed_at < ? AND sales_stage IN ('won','lost') GROUP BY sales_stage");
            $st->execute([metricsClock($start, 'utc'), metricsClock($end, 'utc')]);
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $leads[$r['sales_stage']] = (int)$r['n'];
        }
        $closed = $leads['won'] + $leads['lost'];
        $leads['conversion_pct'] = $closed > 0 ? round($leads['won'] * 100 / $closed, 1) : null;
    }

    $round = function (array $a): array {
        foreach ($a as $k => $v) if (is_float($v)) $a[$k] = round($v, 2);
        return $a;
    };
    $t = $round($t);
    $t['avg_value'] = $t['bookings'] > 0 ? round($t['gbv'] / $t['bookings'], 2) : 0.0;
    $t['contribution_pct'] = $t['gbv'] > 0 ? round($t['contribution'] * 100 / $t['gbv'], 1) : null;
    $t['b2b_agents'] = count($agents);
    $t['suppliers'] = count($suppliers);

    $list = function (array $buckets) use ($round): array {
        $out = [];
        foreach ($buckets as $name => $b) if ($b['bookings'] > 0) $out[] = ['name' => (string)$name] + $round($b);
        usort($out, fn($a, $b) => $b['gbv'] <=> $a['gbv']);
        return $out;
    };
    $trend = [];
    foreach ($months as $key => $b) $trend[] = ['month' => $key] + $round($b);

    return [
        'period' => ['preset' => $period['preset'], 'label' => $period['label'], 'from' => $period['from'], 'to' => $period['to'], 'timezone' => WG_METRIC_TZ],
        'totals' => $t,
        'leads' => $leads,
        'by_product' => $list($byProduct),
        'by_channel' => $list($byChannel),
        'trend' => $trend,
    ];
}

/** metrics_* actions. Super Admin and Admin only. */
function metricsHandleAction(PDO $pdo, string $action, array $payload): void {
    $send = function (array $data, int $code = 200): void {
        if ($code !== 200) http_response_code($code);
        header('Cache-Control: no-store');
        echo json_encode($data);
        exit;
    };
    $actor = authenticateRequest($pdo, false);
    if (!$actor) $send(['success' => false, 'error' => 'Unauthorized: please sign in.'], 401);
    $role = strtolower(trim((string)($actor['role'] ?? '')));
    if (!in_array($role, WG_METRIC_ROLES, true)) $send(['success' => false, 'error' => 'Forbidden: only Admin and Super Admin can see business metrics.'], 403);

    switch ($action) {
        case 'metrics_definitions':
            $send(['success' => true, 'definitions' => metricsDefinitions()]);
        case 'metrics_summary':
            try { $period = metricsPeriod($payload); }
            catch (InvalidArgumentException $e) { $send(['success' => false, 'error' => $e->getMessage()], 400); }
            $send(['success' => true, 'definitions' => metricsDefinitions()] + metricsSummary($pdo, $period));
        default:
            $send(['success' => false, 'error' => 'Unknown metrics action.'], 404);
    }
}
