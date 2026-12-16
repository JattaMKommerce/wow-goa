<?php
/**
 * WOW GOA Online Sales - Part 4: Online MIS with drill-down, ad spend and targets.
 *
 *   sales_omis_report { level: overview|head|person, head_id?, user_id?, month? | from?,to?, source_id?, product? }
 *       Super Admin / Admin: Level 1 (all Online Heads + overall), Level 2 (a Head's team), Level 3 (a person's bookings).
 *       Online Head: Level 2 and 3 for themselves only.  Executive: Level 3 for themselves only (switch ON).
 *   sales_omis_vendor_failures { filters }   bookings whose last vendor send failed
 *   sales_omis_ad_spend_list / _save / _delete     Super Admin ONLY (others 403)
 *   sales_omis_targets_list / sales_omis_target_save   Super Admin ONLY
 * All numbers come from sales_metrics.php.
 */
require_once __DIR__ . '/sales_metrics.php';

function salesOnlineMisAction(PDO $pdo, string $action, array $actor, array $scope, array $p): bool {
    switch ($action) {
        case 'sales_omis_report': wgActOmisReport($pdo, $actor, $scope, $p); return true;
        case 'sales_omis_vendor_failures': wgActOmisVendorFailures($pdo, $actor, $scope, $p); return true;
        case 'sales_omis_ad_spend_list': wgActAdSpendList($pdo, $actor, $p); return true;
        case 'sales_omis_ad_spend_save': wgActAdSpendSave($pdo, $actor, $p); return true;
        case 'sales_omis_ad_spend_delete': wgActAdSpendDelete($pdo, $actor, $p); return true;
        case 'sales_omis_targets_list': wgActTargetsList($pdo, $actor, $p); return true;
        case 'sales_omis_target_save': wgActTargetSave($pdo, $actor, $p); return true;
    }
    return false;
}

function wgOmisSuperOnly(array $actor, string $what): void {
    if (!salesIsSuper($actor)) salesFail("Forbidden: only the Super Admin can open $what.", 403);
}

function wgOmisSourceNames(PDO $pdo): array {
    $n = [];
    foreach (wgOnlineSources($pdo) as $s) $n[(string)$s['id']] = $s['name'];
    return $n;
}

/** Heads that appear in online bookings (past and current), plus the current Head. */
function wgOmisHeadIds(PDO $pdo, array $dept): array {
    $ids = array_map('strval', $pdo->query("SELECT DISTINCT head_user_id FROM bookings WHERE " . WG_ONLINE_MASTER . " AND head_user_id IS NOT NULL AND head_user_id <> ''")->fetchAll(PDO::FETCH_COLUMN));
    if (!empty($dept['head_user_id'])) array_unshift($ids, (string)$dept['head_user_id']);
    return array_values(array_unique($ids));
}

function wgActOmisReport(PDO $pdo, array $actor, array $scope, array $p): void {
    $acc = wgOnlineBookingAccess($pdo, $actor, $scope);
    $f = wgMetricsFilters($p);
    $on = $acc['on'];
    $me = (string)$actor['id'];
    $level = (string)($p['level'] ?? 'overview');
    $headId = trim((string)($p['head_id'] ?? ''));
    $userId = trim((string)($p['user_id'] ?? ''));
    // What each role may open
    if ($acc['mode'] === 'head') {
        if ($level === 'overview') { $level = 'head'; $headId = $me; }
        if ($headId !== $me) salesFail('Forbidden: you can see only your own team.', 403);
    } elseif ($acc['mode'] === 'exec') {
        if ($level !== 'person') { $level = 'person'; $userId = $me; }
        if ($userId !== $me) salesFail("Forbidden: you can see only your own numbers.", 403);
        $headId = '';
    }
    if (!in_array($level, ['overview', 'head', 'person'], true)) salesFail('Unknown level.', 400);
    $srcNames = wgOmisSourceNames($pdo);
    $products = array_map('strval', $pdo->query("SELECT DISTINCT type FROM bookings WHERE " . WG_ONLINE_MASTER . " AND type IS NOT NULL AND type <> '' ORDER BY type")->fetchAll(PDO::FETCH_COLUMN));
    $base = [
        'success' => true, 'mode' => $acc['mode'], 'level' => $level, 'executives_enabled' => $on,
        'filters' => ['from' => $f['from'], 'to' => $f['to'], 'month' => $f['month'], 'source_id' => $f['source_id'], 'product' => $f['product'], 'head_id' => $f['head_id']],
        'options' => ['sources' => array_map(fn($id, $n) => ['id' => $id, 'name' => $n], array_keys($srcNames), $srcNames), 'products' => $products],
        'can' => ['ad_spend' => salesIsSuper($actor), 'targets' => salesIsSuper($actor), 'see_costs' => $acc['mode'] !== 'exec'],
    ];
    $targets = wgMetricsTargets($pdo, $f['months']);

    if ($level === 'overview') {
        [$w, $a] = wgMetricsWhere($f, $acc, $me, $f['from'], $f['to']);
        $facts = wgMetricsFacts($pdo, $w, $a, $on);
        $groups = wgMetricsGroup($facts, fn($x) => $x['head']);
        $heads = wgOmisHeadIds($pdo, $acc['dept']);
        if ($f['head_id'] !== null) $heads = array_values(array_filter($heads, fn($h) => $h === $f['head_id']));
        foreach ($heads as $h) if (!isset($groups[$h])) $groups[$h] = wgMetricsZero();
        $names = wgOnlineUserNames($pdo, array_keys($groups));
        $rows = [];
        foreach ($groups as $h => $t) {
            $rows[] = ['id' => (string)$h, 'name' => $h === '' ? 'No Online Head' : ($names[$h] ?? $h), 'drill' => $h !== '',
                       'current' => (string)$h === (string)($acc['dept']['head_user_id'] ?? ''), 'totals' => wgMetricsFinish($t, $h === '' ? null : ($targets[$h] ?? null))];
        }
        usort($rows, fn($x, $y) => [$y['current'], $y['totals']['gbv']] <=> [$x['current'], $x['totals']['gbv']]);
        $overall = wgMetricsTotals($facts);
        $sumHeads = array_sum(array_map(fn($r) => $r['totals']['bookings'] + $r['totals']['cancellations'], $rows));
        // this month vs last month (same filters, except the dates)
        $thisM = substr(salesIstToday(), 0, 7);
        $lastM = date('Y-m', strtotime($thisM . '-01 -1 month'));
        $cmp = [];
        foreach (['this_month' => $thisM, 'last_month' => $lastM] as $k => $m) {
            [$w2, $a2] = wgMetricsWhere($f, $acc, $me, $m . '-01', date('Y-m-t', strtotime($m . '-01')));
            $cmp[$k] = ['month' => $m] + wgMetricsTotals(wgMetricsFacts($pdo, $w2, $a2, $on));
        }
        salesJson($base + [
            'breadcrumb' => [['level' => 'overview', 'label' => 'Online Sales']],
            'rows' => $rows, 'overall' => $overall,
            'by_source' => wgMetricsBySource($pdo, $facts, $f), 'by_product' => wgMetricsByProduct($facts),
            'compare' => $cmp, 'vendor_failures' => $overall['vendor_failed'],
            'check' => ['heads_sum_equals_overall' => $sumHeads === $overall['bookings'] + $overall['cancellations']],
        ]);
    }

    // Level 2 and 3 are inside one Head's team
    if ($headId === '' && $acc['mode'] !== 'exec') salesFail('Choose an Online Head.', 400);
    $fh = $f;
    if ($acc['mode'] === 'all') $fh['head_id'] = $headId;
    [$w, $a] = wgMetricsWhere($fh, $acc, $me, $f['from'], $f['to']);
    $facts = wgMetricsFacts($pdo, $w, $a, $on);
    $headName = $headId !== '' ? (wgOnlineUserNames($pdo, [$headId])[$headId] ?? $headId) : null;
    $crumb = [['level' => 'overview', 'label' => 'Online Sales']];
    if ($acc['mode'] === 'exec') $crumb = [];
    if ($headId !== '') $crumb[] = ['level' => 'head', 'label' => $headName, 'head_id' => $headId];

    if ($level === 'head') {
        $groups = $on ? wgMetricsGroup($facts, fn($x) => $x['credit']) : [$headId => wgMetricsZero()];
        if (!$on) foreach ($facts as $x) wgMetricsAdd($groups[$headId], $x);
        if (!isset($groups[$headId])) $groups = [$headId => wgMetricsZero()] + $groups;
        $isCurrent = (string)($acc['dept']['head_user_id'] ?? '') === $headId;
        if ($on && $isCurrent) foreach (wgOnlineExecutives($pdo, (string)$acc['dept']['id']) as $e) if (!isset($groups[(string)$e['id']])) $groups[(string)$e['id']] = wgMetricsZero();
        $names = wgOnlineUserNames($pdo, array_keys($groups));
        $rows = [];
        foreach ($groups as $uid => $t) {
            $uid = (string)$uid;
            $rows[] = ['id' => $uid, 'name' => ($names[$uid] ?? ($uid === '' ? 'Not known' : $uid)) . ($uid === $headId ? ' (Head, own bookings)' : ''),
                       'is_head' => $uid === $headId, 'drill' => $uid !== '', 'totals' => wgMetricsFinish($t, $uid === $headId ? null : ($targets[$uid] ?? null))];
        }
        usort($rows, fn($x, $y) => [$y['is_head'], $y['totals']['gbv']] <=> [$x['is_head'], $x['totals']['gbv']]);
        salesJson($base + [
            'breadcrumb' => $crumb, 'head' => ['id' => $headId, 'name' => $headName],
            'note' => $on ? null : 'Executives not enabled - all bookings handled by Head',
            'rows' => $rows, 'head_total' => wgMetricsTotals($facts, $targets[$headId] ?? null),
        ]);
    }

    // Level 3: one person's bookings (inside the Head's team)
    if ($userId === '') salesFail('Choose a person.', 400);
    $mine = array_values(array_filter($facts, fn($x) => ($on ? $x['credit'] : $x['head']) === $userId));
    $uName = wgOnlineUserNames($pdo, [$userId])[$userId] ?? $userId;
    if ($userId !== $headId) $crumb[] = ['level' => 'person', 'label' => $uName, 'head_id' => $headId, 'user_id' => $userId];
    else $crumb[] = ['level' => 'person', 'label' => $uName . ' (own bookings)', 'head_id' => $headId, 'user_id' => $userId];
    $rows = array_map(fn($x) => wgMetricsBookingRow($x, $srcNames), array_slice($mine, 0, 500));
    if ($acc['mode'] === 'exec') foreach ($rows as &$r) { $r['cost'] = null; $r['profit'] = null; $r['cost_missing'] = null; } unset($r);
    $tot = wgMetricsTotals($mine, $targets[$userId] ?? null);
    if ($acc['mode'] === 'exec') { $tot['cost'] = null; $tot['profit'] = null; }
    salesJson($base + [
        'breadcrumb' => $crumb, 'head' => ['id' => $headId, 'name' => $headName], 'person' => ['id' => $userId, 'name' => $uName],
        'totals' => $tot, 'bookings' => $rows, 'shown' => count($rows), 'total_bookings' => count($mine),
    ]);
}

function wgActOmisVendorFailures(PDO $pdo, array $actor, array $scope, array $p): void {
    $acc = wgOnlineBookingAccess($pdo, $actor, $scope);
    if ($acc['mode'] === 'exec') salesFail('Forbidden.', 403);
    $f = wgMetricsFilters($p);
    [$w, $a] = wgMetricsWhere($f, $acc, (string)$actor['id'], $f['from'], $f['to']);
    $facts = array_values(array_filter(wgMetricsFacts($pdo, $w, $a, $acc['on']), fn($x) => $x['vendor_failed']));
    $src = wgOmisSourceNames($pdo);
    salesJson(['success' => true, 'bookings' => array_map(fn($x) => wgMetricsBookingRow($x, $src), $facts)]);
}

// ---------------------------------------------------------------- ad spend (Super Admin only)

function wgAdSpendReady(PDO $pdo): void {
    if (!salesTableExists($pdo, 'sales_ad_spend') || !salesTableExists($pdo, 'sales_targets')) salesFail('Online MIS is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
}

function wgActAdSpendList(PDO $pdo, array $actor, array $p): void {
    wgOmisSuperOnly($actor, 'ad spend');
    wgAdSpendReady($pdo);
    $month = wgMetricsYm($p['month'] ?? null);
    $sql = "SELECT * FROM sales_ad_spend" . ($month ? " WHERE month = ?" : "") . " ORDER BY month DESC, source_id LIMIT 500";
    $st = $pdo->prepare($sql);
    $st->execute($month ? [$month] : []);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $src = wgOmisSourceNames($pdo);
    $names = wgOnlineUserNames($pdo, array_column($rows, 'created_by'));
    salesJson(['success' => true, 'month' => $month,
        'sources' => array_map(fn($id, $n) => ['id' => $id, 'name' => $n], array_keys($src), $src),
        'rows' => array_map(fn($r) => ['id' => $r['id'], 'month' => $r['month'], 'source_id' => $r['source_id'], 'source' => $src[$r['source_id']] ?? $r['source_id'],
            'amount' => round((float)$r['amount'], 2), 'notes' => $r['notes'], 'by' => $names[$r['created_by']] ?? $r['created_by'],
            'updated_at' => $r['updated_at'] ?: $r['created_at']], $rows)]);
}

function wgActAdSpendSave(PDO $pdo, array $actor, array $p): void {
    wgOmisSuperOnly($actor, 'ad spend');
    wgAdSpendReady($pdo);
    $month = wgMetricsYm($p['month'] ?? null);
    if (!$month) salesFail('Choose the month (YYYY-MM).', 400);
    $sid = trim((string)($p['source_id'] ?? ''));
    if (!isset(wgOmisSourceNames($pdo)[$sid])) salesFail('Choose a booking source.', 400);
    $amt = filter_var($p['amount'] ?? null, FILTER_VALIDATE_FLOAT);
    if ($amt === false || $amt < 0 || $amt > 100000000) salesFail('Amount must be a number from 0 to 10 crore.', 400);
    $notes = salesText($p['notes'] ?? '', 255) ?: null;
    $now = salesNow();
    $st = $pdo->prepare("SELECT * FROM sales_ad_spend WHERE month = ? AND source_id = ?");
    $st->execute([$month, $sid]);
    $old = $st->fetch(PDO::FETCH_ASSOC);
    if ($old) {
        $pdo->prepare("UPDATE sales_ad_spend SET amount = ?, notes = ?, updated_at = ? WHERE id = ?")->execute([round($amt, 2), $notes, $now, $old['id']]);
        $id = $old['id'];
    } else {
        $id = salesNewId('ads');
        $pdo->prepare("INSERT INTO sales_ad_spend (id, month, source_id, amount, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            ->execute([$id, $month, $sid, round($amt, 2), $notes, (string)$actor['id'], $now, $now]);
    }
    salesAudit($pdo, $actor, 'ad_spend_save', 'ad_spend', $id, null, ['month' => $month, 'source_id' => $sid, 'before' => $old ? (float)$old['amount'] : null, 'after' => round($amt, 2)]);
    salesJson(['success' => true, 'id' => $id, 'message' => 'Ad spend saved.']);
}

function wgActAdSpendDelete(PDO $pdo, array $actor, array $p): void {
    wgOmisSuperOnly($actor, 'ad spend');
    wgAdSpendReady($pdo);
    $st = $pdo->prepare("SELECT * FROM sales_ad_spend WHERE id = ?");
    $st->execute([(string)($p['id'] ?? '')]);
    $old = $st->fetch(PDO::FETCH_ASSOC);
    if (!$old) salesFail('Ad spend line not found.', 404);
    $pdo->prepare("DELETE FROM sales_ad_spend WHERE id = ?")->execute([$old['id']]);
    salesAudit($pdo, $actor, 'ad_spend_delete', 'ad_spend', $old['id'], null, ['month' => $old['month'], 'source_id' => $old['source_id'], 'amount' => (float)$old['amount']]);
    salesJson(['success' => true, 'message' => 'Ad spend line removed.']);
}

// ---------------------------------------------------------------- targets (Super Admin only)

function wgActTargetsList(PDO $pdo, array $actor, array $p): void {
    wgOmisSuperOnly($actor, 'targets');
    wgAdSpendReady($pdo);
    $month = wgMetricsYm($p['month'] ?? null) ?: substr(salesIstToday(), 0, 7);
    $dept = wgOnlineDept($pdo);
    if (!$dept) salesFail('The Online Sales department does not exist.', 404);
    $st = $pdo->prepare("SELECT id, name, username, role FROM users WHERE (department_id = ? AND role IN ('sales_head', 'sales_executive') AND LOWER(status) = 'active') OR id = ? ORDER BY CASE WHEN role = 'sales_head' THEN 0 ELSE 1 END, name");
    $st->execute([$dept['id'], (string)($dept['head_user_id'] ?? '')]);
    $people = $st->fetchAll(PDO::FETCH_ASSOC);
    $t = $pdo->prepare("SELECT user_id, target_value FROM sales_targets WHERE month = ?");
    $t->execute([$month]);
    $map = [];
    foreach ($t->fetchAll(PDO::FETCH_ASSOC) as $r) $map[(string)$r['user_id']] = round((float)$r['target_value'], 2);
    salesJson(['success' => true, 'month' => $month, 'people' => array_map(fn($u) => ['id' => $u['id'], 'name' => $u['name'] ?: $u['username'],
        'role' => (string)$u['id'] === (string)($dept['head_user_id'] ?? '') ? 'Online Head' : 'Executive', 'target' => $map[(string)$u['id']] ?? null], $people)]);
}

function wgActTargetSave(PDO $pdo, array $actor, array $p): void {
    wgOmisSuperOnly($actor, 'targets');
    wgAdSpendReady($pdo);
    $month = wgMetricsYm($p['month'] ?? null);
    if (!$month) salesFail('Choose the month (YYYY-MM).', 400);
    $uid = trim((string)($p['user_id'] ?? ''));
    $u = salesLoadUser($pdo, $uid);
    if (!$u || !in_array($u['role'], ['sales_head', 'sales_executive'], true)) salesFail('Choose an Online Head or executive.', 400);
    $raw = trim((string)($p['target_value'] ?? ''));
    $st = $pdo->prepare("SELECT * FROM sales_targets WHERE user_id = ? AND month = ?");
    $st->execute([$uid, $month]);
    $old = $st->fetch(PDO::FETCH_ASSOC);
    if ($raw === '' || (float)$raw == 0.0) {
        if ($old) $pdo->prepare("DELETE FROM sales_targets WHERE id = ?")->execute([$old['id']]);
        salesAudit($pdo, $actor, 'target_clear', 'user', $uid, $u['department_id'] ?? null, ['month' => $month, 'before' => $old ? (float)$old['target_value'] : null]);
        salesJson(['success' => true, 'message' => 'Target cleared.']);
    }
    $v = filter_var($raw, FILTER_VALIDATE_FLOAT);
    if ($v === false || $v < 0 || $v > 1000000000) salesFail('Target must be a number (₹).', 400);
    $now = salesNow();
    if ($old) $pdo->prepare("UPDATE sales_targets SET target_value = ?, updated_at = ? WHERE id = ?")->execute([round($v, 2), $now, $old['id']]);
    else $pdo->prepare("INSERT INTO sales_targets (id, user_id, month, target_value, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        ->execute([salesNewId('tgt'), $uid, $month, round($v, 2), (string)$actor['id'], $now, $now]);
    salesAudit($pdo, $actor, 'target_save', 'user', $uid, $u['department_id'] ?? null, ['month' => $month, 'before' => $old ? (float)$old['target_value'] : null, 'after' => round($v, 2)]);
    salesJson(['success' => true, 'message' => 'Target saved.']);
}
