<?php
/**
 * WOW GOA Online Sales - Part 4: the ONE shared metrics service.
 *
 * Every MIS number (all drill-down levels, the bookings list under a person, this month vs last month,
 * by source, by product) is worked out here, from the same per-booking rules, so every screen agrees:
 *   - money:   wgBookingMoney() from Part 3 (Received = verified payments + wallet credit only; Pending = GBV - Received)
 *   - cost:    sum of the booking's supplier-cost lines; profit only for bookings that have a cost entered
 *   - credit:  the booking counts for handled_by_user_id if set (and Online executives are ON), else for head_user_id
 *   - cancelled bookings are not counted in Bookings / GBV / Pending / Profit; they are counted under Cancellations
 *     (their value and the refund due). Net revenue = Received - refund due.
 */
require_once __DIR__ . '/sales_booking_info.php';

function wgMetricsYm($v): ?string {
    return (is_string($v) && preg_match('/^(20\d\d)-(0[1-9]|1[0-2])$/', $v)) ? $v : null;
}
function wgMetricsYmd($v): ?string {
    return (is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) && strtotime($v) !== false) ? $v : null;
}

/** Filters from the request: month (YYYY-MM) or from/to; source_id; product (booking type); head_id. */
function wgMetricsFilters(array $p): array {
    $from = wgMetricsYmd($p['from'] ?? null); $to = wgMetricsYmd($p['to'] ?? null);
    $month = wgMetricsYm($p['month'] ?? null);
    if (!$from || !$to) {
        $m = $month ?: substr(salesIstToday(), 0, 7);
        $from = $m . '-01';
        $to = date('Y-m-t', strtotime($from));
        $month = $m;
    } else $month = null;
    if ($to < $from) [$from, $to] = [$to, $from];
    $months = [];
    for ($d = substr($from, 0, 7) . '-01'; substr($d, 0, 7) <= substr($to, 0, 7); $d = date('Y-m-d', strtotime($d . ' +1 month'))) $months[] = substr($d, 0, 7);
    return [
        'from' => $from, 'to' => $to, 'month' => $month, 'months' => $months,
        'source_id' => trim((string)($p['source_id'] ?? '')), 'product' => trim((string)($p['product'] ?? '')),
        'head_id' => array_key_exists('head_id', $p) && $p['head_id'] !== null ? trim((string)$p['head_id']) : null,
    ];
}

/** WHERE for online master bookings in the caller's scope (same date rule as the Online Bookings list). */
function wgMetricsWhere(array $f, array $acc, string $actorId, string $from, string $to): array {
    $w = [WG_ONLINE_MASTER, 'created_at >= ?', 'created_at < ?'];
    $a = [$from . ' 00:00:00', date('Y-m-d', strtotime($to . ' +1 day')) . ' 00:00:00'];
    if ($f['source_id'] !== '') { $w[] = 'source_id = ?'; $a[] = $f['source_id']; }
    if ($f['product'] !== '') { $w[] = 'type = ?'; $a[] = $f['product']; }
    if ($acc['mode'] === 'head') { $w[] = 'head_user_id = ?'; $a[] = $actorId; }
    if ($acc['mode'] === 'exec') { $w[] = 'handled_by_user_id = ?'; $a[] = $actorId; }
    if ($f['head_id'] !== null && $acc['mode'] === 'all') {
        if ($f['head_id'] === '') $w[] = "(head_user_id IS NULL OR head_user_id = '')";
        else { $w[] = 'head_user_id = ?'; $a[] = $f['head_id']; }
    }
    return [implode(' AND ', $w), $a];
}

/** Who a booking counts for. */
function wgMetricsCredit(array $b, bool $on): string {
    $by = (string)($b['handled_by_user_id'] ?? '');
    return ($on && $by !== '') ? $by : (string)($b['head_user_id'] ?? '');
}

/** One fact row per booking: the numbers every screen adds up. */
function wgMetricsFacts(PDO $pdo, string $where, array $args, bool $on): array {
    $st = $pdo->prepare("SELECT * FROM bookings WHERE $where ORDER BY created_at DESC, id DESC");
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    if (!$rows) return [];
    $costs = [];
    if (wgCostsReady($pdo)) {
        $c = $pdo->prepare("SELECT booking_id, SUM(" . sqlNum('amount') . ") AS total FROM booking_supplier_costs WHERE booking_id IN (SELECT id FROM bookings WHERE $where) GROUP BY booking_id");
        $c->execute($args);
        foreach ($c->fetchAll(PDO::FETCH_ASSOC) as $r) $costs[(string)$r['booking_id']] = round((float)$r['total'], 2);
    }
    $lastSend = [];
    if (wgVendorSendsReady($pdo)) {
        $s = $pdo->prepare("SELECT booking_id, status FROM booking_vendor_sends WHERE booking_id IN (SELECT id FROM bookings WHERE $where) ORDER BY booking_id, id");
        $s->execute($args);
        foreach ($s->fetchAll(PDO::FETCH_ASSOC) as $r) $lastSend[(string)$r['booking_id']] = $r['status'];
    }
    $out = [];
    foreach ($rows as $b) {
        $m = wgBookingMoney($pdo, $b);
        $id = (string)$b['id'];
        $cost = $costs[$id] ?? null;
        $out[] = [
            'id' => $id, 'created_at' => $b['created_at'], 'customer' => $b['name'], 'type' => (string)($b['type'] ?? ''), 'item_name' => $b['item_name'],
            'status' => $b['status'], 'source_id' => (string)($b['source_id'] ?? ''), 'head' => (string)($b['head_user_id'] ?? ''),
            'credit' => wgMetricsCredit($b, $on), 'gbv' => $m['gbv'], 'received' => $m['received'], 'pending' => $m['pending'],
            'refund_due' => $m['refund_due'], 'cancelled' => $m['cancelled'], 'cost' => $cost,
            'profit' => ($cost !== null && !$m['cancelled']) ? round($m['gbv'] - $cost, 2) : null,
            'vendor_failed' => ($lastSend[$id] ?? '') === 'failed',
        ];
    }
    return $out;
}

function wgMetricsZero(): array {
    return ['bookings' => 0, 'gbv' => 0.0, 'received' => 0.0, 'pending' => 0.0, 'cost' => 0.0, 'profit' => 0.0, 'cost_entered' => 0, 'cost_missing' => 0,
            'cancellations' => 0, 'cancelled_value' => 0.0, 'refund_due' => 0.0, 'vendor_failed' => 0];
}

function wgMetricsAdd(array &$t, array $x): void {
    if ($x['cancelled']) {
        $t['cancellations']++; $t['cancelled_value'] += $x['gbv']; $t['refund_due'] += $x['refund_due'];
    } else {
        $t['bookings']++; $t['gbv'] += $x['gbv']; $t['pending'] += $x['pending'];
        if ($x['cost'] !== null) { $t['cost_entered']++; $t['cost'] += $x['cost']; $t['profit'] += $x['gbv'] - $x['cost']; }
        else $t['cost_missing']++;
    }
    $t['received'] += $x['received'];
    if ($x['vendor_failed']) $t['vendor_failed']++;
}

function wgMetricsFinish(array $t, ?float $target = null): array {
    foreach (['gbv', 'received', 'pending', 'cost', 'profit', 'cancelled_value', 'refund_due'] as $k) $t[$k] = round($t[$k], 2);
    $t['avg_booking_value'] = $t['bookings'] > 0 ? round($t['gbv'] / $t['bookings'], 2) : 0.0;
    $t['net_revenue'] = round($t['received'] - $t['refund_due'], 2);
    if ($t['cost_entered'] === 0) $t['profit'] = null; // "Cost not entered" for every booking
    $t['target'] = $target;
    $t['achieved_percent'] = ($target !== null && $target > 0) ? round($t['gbv'] / $target * 100, 1) : null;
    return $t;
}

/** Totals of a list of facts. */
function wgMetricsTotals(array $facts, ?float $target = null): array {
    $t = wgMetricsZero();
    foreach ($facts as $x) wgMetricsAdd($t, $x);
    return wgMetricsFinish($t, $target);
}

/** Group facts by a key function; returns key => totals (without target). */
function wgMetricsGroup(array $facts, callable $key): array {
    $g = [];
    foreach ($facts as $x) { $k = (string)$key($x); if (!isset($g[$k])) $g[$k] = wgMetricsZero(); wgMetricsAdd($g[$k], $x); }
    return $g;
}

/** Targets (user_id => sum over the months). */
function wgMetricsTargets(PDO $pdo, array $months): array {
    if (!$months || !salesTableExists($pdo, 'sales_targets')) return [];
    $st = $pdo->prepare("SELECT user_id, SUM(" . sqlNum('target_value') . ") AS t FROM sales_targets WHERE month IN (" . implode(',', array_fill(0, count($months), '?')) . ") GROUP BY user_id");
    $st->execute($months);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $out[(string)$r['user_id']] = round((float)$r['t'], 2);
    return $out;
}

/** Ad spend per source for the months (source_id => amount). Whole months that overlap the date range are counted. */
function wgMetricsAdSpend(PDO $pdo, array $months, string $sourceId = ''): array {
    if (!$months || !salesTableExists($pdo, 'sales_ad_spend')) return [];
    $sql = "SELECT source_id, SUM(" . sqlNum('amount') . ") AS s FROM sales_ad_spend WHERE month IN (" . implode(',', array_fill(0, count($months), '?')) . ")";
    $args = $months;
    if ($sourceId !== '') { $sql .= ' AND source_id = ?'; $args[] = $sourceId; }
    $st = $pdo->prepare($sql . ' GROUP BY source_id');
    $st->execute($args);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $out[(string)$r['source_id']] = round((float)$r['s'], 2);
    return $out;
}

/** By source: bookings, GBV, ad spend, CAC (spend / bookings), ROAS (GBV / spend); null when there is no spend. */
function wgMetricsBySource(PDO $pdo, array $facts, array $f): array {
    $names = [];
    foreach (wgOnlineSources($pdo) as $s) $names[(string)$s['id']] = $s['name'];
    $g = wgMetricsGroup($facts, fn($x) => $x['source_id']);
    $spend = wgMetricsAdSpend($pdo, $f['months'], $f['source_id']);
    foreach (array_keys($spend) as $sid) if (!isset($g[$sid])) $g[$sid] = wgMetricsZero(); // spend with no bookings still shows
    $out = [];
    foreach ($g as $sid => $t) {
        $t = wgMetricsFinish($t);
        $sp = $spend[$sid] ?? null;
        $out[] = ['source_id' => $sid, 'source' => $sid === '' ? 'Not known' : ($names[$sid] ?? $sid), 'bookings' => $t['bookings'], 'gbv' => $t['gbv'],
                  'received' => $t['received'], 'ad_spend' => $sp,
                  'cac' => ($sp !== null && $sp > 0 && $t['bookings'] > 0) ? round($sp / $t['bookings'], 2) : null,
                  'roas' => ($sp !== null && $sp > 0) ? round($t['gbv'] / $sp, 2) : null];
    }
    usort($out, fn($a, $b) => $b['gbv'] <=> $a['gbv']);
    return $out;
}

function wgMetricsByProduct(array $facts): array {
    $out = [];
    foreach (wgMetricsGroup($facts, fn($x) => $x['type']) as $type => $t) {
        $t = wgMetricsFinish($t);
        $out[] = ['product' => $type === '' ? 'other' : $type, 'bookings' => $t['bookings'], 'gbv' => $t['gbv'], 'received' => $t['received'],
                  'profit' => $t['profit'], 'cost_missing' => $t['cost_missing'], 'cancellations' => $t['cancellations']];
    }
    usort($out, fn($a, $b) => $b['gbv'] <=> $a['gbv']);
    return $out;
}

/** One booking row for the Level 3 list (same numbers as the totals). */
function wgMetricsBookingRow(array $x, array $sourceNames): array {
    return ['id' => $x['id'], 'created_at' => $x['created_at'], 'customer' => $x['customer'], 'product' => $x['type'], 'item_name' => $x['item_name'],
            'status' => $x['cancelled'] ? 'Cancelled' : $x['status'], 'source' => $x['source_id'] === '' ? 'Not known' : ($sourceNames[$x['source_id']] ?? $x['source_id']),
            'gbv' => $x['gbv'], 'received' => $x['received'], 'pending' => $x['pending'], 'cost' => $x['cost'], 'profit' => $x['profit'],
            'cost_missing' => !$x['cancelled'] && $x['cost'] === null, 'cancelled' => $x['cancelled'], 'vendor_failed' => $x['vendor_failed']];
}
