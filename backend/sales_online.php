<?php
/**
 * WOW GOA Online Sales = DIRECT BOOKINGS (Part 1).
 *
 *   - A customer sees an ad / post, comes to wowgoa.in (or the app) and books by themselves.
 *     That booking is an Online sale. Bookings never create or change a lead / enquiry.
 *   - Every booking gets: channel (Online / B2B / Vendor), utm_source / utm_medium / utm_campaign
 *     (first touch of the visit, sent by the browser), source_id (lead_sources) and, for Online,
 *     head_user_id = the Online Head at the moment of booking (departments.head_user_id; never
 *     hard-coded). A booking made without utm counts as source "Website"; an unknown utm_source
 *     counts as "Other" and the raw value is kept in utm_source.
 *   - Super Admin edits the source list (names and the utm words that mean each source).
 *
 * Called from BookingService::createBooking (inside its transaction), the Hotelbeds and taxi
 * booking code, and the vendor PMS walk-in path (channel Vendor). Never opened by URL (.htaccess).
 */

require_once __DIR__ . '/sales_actions.php';
require_once __DIR__ . '/db_portable.php';

const WG_ONLINE_CHANNELS = ['Online', 'B2B', 'Vendor'];
const WG_ONLINE_UTM_MAX = ['utm_source' => 100, 'utm_medium' => 100, 'utm_campaign' => 150];
const WG_ONLINE_FALLBACK_SOURCES = ['src_website', 'src_other']; // cannot be switched off

function wgOnlineSchemaReady(PDO $pdo): bool {
    static $ready = null;
    if ($ready !== null) return $ready;
    try {
        $ready = salesTableExists($pdo, 'lead_sources') && salesColumnExists($pdo, 'bookings', 'source_id')
            && salesColumnExists($pdo, 'bookings', 'channel') && salesColumnExists($pdo, 'bookings', 'head_user_id')
            && salesColumnExists($pdo, 'bookings', 'utm_campaign');
    } catch (Throwable $e) { $ready = false; }
    return $ready;
}

/** A utm value as text we can store: printable, single line, cut to length; null when empty. */
function wgOnlineCleanUtm($v, int $max): ?string {
    if (!is_scalar($v)) return null;
    $s = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string)$v) ?? '');
    if ($s === '') return null;
    return function_exists('mb_substr') ? mb_substr($s, 0, $max) : substr($s, 0, $max);
}

/** All sources (cached per request). */
function wgOnlineSources(PDO $pdo, bool $fresh = false): array {
    static $rows = null;
    if ($rows === null || $fresh) {
        $rows = $pdo->query("SELECT * FROM lead_sources ORDER BY sort_order, name")->fetchAll(PDO::FETCH_ASSOC);
    }
    return $rows;
}

function wgOnlineSourceIdByName(PDO $pdo, string $id, string $name): ?string {
    foreach (wgOnlineSources($pdo) as $s) if ($s['id'] === $id) return $s['id'];
    foreach (wgOnlineSources($pdo) as $s) if (strcasecmp($s['name'], $name) === 0) return $s['id'];
    return null;
}

/** utm_source -> lead_sources.id: no utm = Website; a name or match word of an active source; else Other. */
function wgOnlineSourceIdFor(PDO $pdo, ?string $utmSource): ?string {
    $u = strtolower(trim((string)$utmSource));
    if ($u === '') return wgOnlineSourceIdByName($pdo, 'src_website', 'Website');
    foreach (wgOnlineSources($pdo) as $s) {
        if ((int)$s['active'] !== 1 || ($s['channel'] ?? 'Online') !== 'Online') continue;
        if (strtolower($s['name']) === $u) return $s['id'];
        $keys = array_filter(array_map('trim', explode(',', strtolower((string)$s['match_keys']))));
        if (in_array($u, $keys, true)) return $s['id'];
    }
    return wgOnlineSourceIdByName($pdo, 'src_other', 'Other');
}

/** The Online department's current head (active account), or null. */
function wgOnlineHeadId(PDO $pdo): ?string {
    $st = $pdo->prepare("SELECT * FROM departments WHERE code = 'online_sales' LIMIT 1");
    $st->execute();
    $dept = $st->fetch(PDO::FETCH_ASSOC);
    if (!$dept) return null;
    $head = salesDepartmentHead($pdo, $dept);
    if (!$head || strtolower((string)$head['status']) !== 'active') return null;
    return (string)$head['id'];
}

/**
 * Save channel, utm, source and Online Head on a new booking (and its package child rows' channel).
 * Never throws: a booking must not fail because of sales tracking; problems are logged.
 */
function wgOnlineTagBooking(PDO $pdo, string $bookingId, array $payload, string $channel = 'Online'): void {
    if ($bookingId === '' || !wgOnlineSchemaReady($pdo)) return;
    if (!in_array($channel, WG_ONLINE_CHANNELS, true)) $channel = 'Online';
    try {
        $utm = ['utm_source' => null, 'utm_medium' => null, 'utm_campaign' => null];
        $sourceId = null; $headId = null;
        if ($channel === 'Online') {
            foreach (WG_ONLINE_UTM_MAX as $k => $max) $utm[$k] = wgOnlineCleanUtm($payload[$k] ?? null, $max);
            $sourceId = wgOnlineSourceIdFor($pdo, $utm['utm_source']);
            $headId = wgOnlineHeadId($pdo);
        }
        $pdo->prepare("UPDATE bookings SET channel = ?, utm_source = ?, utm_medium = ?, utm_campaign = ?, source_id = ?, head_user_id = ? WHERE id = ?")
            ->execute([$channel, $utm['utm_source'], $utm['utm_medium'], $utm['utm_campaign'], $sourceId, $headId, $bookingId]);
        $pdo->prepare("UPDATE bookings SET channel = ? WHERE parent_booking_id = ?")->execute([$channel, $bookingId]);
    } catch (Throwable $e) {
        error_log('WOWGOA online tag booking ' . $bookingId . ': ' . $e->getMessage());
    }
}

// ---------------------------------------------------------------------------
// Source list (Super Admin edits; every sales screen may read it)
// ---------------------------------------------------------------------------

function salesOnlineAction(PDO $pdo, string $action, array $actor, array $scope, array $p): bool {
    switch ($action) {
        case 'sales_sources_list': salesActSourcesList($pdo, $scope); return true;
        case 'sales_source_save': salesActSourceSave($pdo, $actor, $p); return true;
        case 'sales_bookings_without_head': salesActBookingsWithoutHead($pdo, $actor, $p); return true;
        // Part 2
        case 'sales_online_bookings': salesActOnlineBookings($pdo, $actor, $scope, $p); return true;
        case 'sales_online_booking_get': salesActOnlineBookingGet($pdo, $actor, $scope, $p); return true;
        case 'sales_online_booking_assign': salesActOnlineBookingAssign($pdo, $actor, $scope, $p); return true;
        case 'sales_admin_change_head': salesActAdminChangeHead($pdo, $actor, $p); return true;
        case 'sales_admin_head_history': salesActAdminHeadHistory($pdo, $scope, $p); return true;
        case 'sales_bookings_attach_head': salesActBookingsAttachHead($pdo, $actor, $p); return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Bookings without an active Online Head (Super Admin only). Part 1.1.
// An Online booking gets the Online Head at the moment it is made. If no head was set then,
// or that head's account is no longer an active Sales Head, the booking belongs to nobody.
// Part 2 (change head) will let the Super Admin hand these to the new head.
// ---------------------------------------------------------------------------

/** Ids of the heads saved on Online bookings that are NOT an active Sales Head any more. */
function wgOnlineInactiveHeadIds(PDO $pdo): array {
    $ids = $pdo->query("SELECT DISTINCT head_user_id FROM bookings WHERE channel = 'Online' AND head_user_id IS NOT NULL AND head_user_id <> ''")
        ->fetchAll(PDO::FETCH_COLUMN);
    if (!$ids) return [];
    $active = [];
    foreach (array_chunk($ids, 200) as $chunk) {
        $st = $pdo->prepare('SELECT id FROM users WHERE id IN (' . implode(',', array_fill(0, count($chunk), '?')) . ") AND LOWER(status) = 'active' AND role = 'sales_head'");
        $st->execute(array_values($chunk));
        foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $id) $active[(string)$id] = true;
    }
    // Part 2: after "Change Head" the old head's bookings keep their head. A recorded past head still
    // counts as the booking's head while their account is active; a deactivated one does not.
    $past = wgOnlinePastHeadIds($pdo);
    foreach (array_chunk($past, 200) as $chunk) {
        $st = $pdo->prepare('SELECT id FROM users WHERE id IN (' . implode(',', array_fill(0, count($chunk), '?')) . ") AND LOWER(status) = 'active'");
        $st->execute(array_values($chunk));
        foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $id) $active[(string)$id] = true;
    }
    return array_values(array_filter(array_map('strval', $ids), fn($id) => !isset($active[$id])));
}

/** sales_bookings_without_head { limit?, offset? } - Super Admin only. Online master bookings with no active head. */
function salesActBookingsWithoutHead(PDO $pdo, array $actor, array $p): void {
    if (!salesIsSuper($actor)) salesFail('Forbidden: only the Super Admin can see bookings without a head.', 403);
    if (!wgOnlineSchemaReady($pdo)) salesFail('Online booking tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $limit = max(1, min(500, (int)($p['limit'] ?? 200)));
    $offset = max(0, (int)($p['offset'] ?? 0));

    [$where, $args] = wgOnlineNoHeadWhere($pdo);

    $st = $pdo->prepare("SELECT COUNT(*) AS n, COALESCE(SUM(" . sqlNum('total_amount') . "), 0) AS gbv FROM bookings WHERE $where");
    $st->execute($args);
    $tot = $st->fetch(PDO::FETCH_ASSOC) ?: ['n' => 0, 'gbv' => 0];

    $st = $pdo->prepare("SELECT id, created_at, name, phone, email, type, item_name, total_amount, status, payment_status, utm_source, source_id, head_user_id
        FROM bookings WHERE $where ORDER BY created_at DESC, id DESC LIMIT $limit OFFSET $offset");
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);

    $sourceNames = [];
    foreach (wgOnlineSources($pdo) as $s) $sourceNames[$s['id']] = $s['name'];
    $headNames = [];
    $hids = array_values(array_unique(array_filter(array_column($rows, 'head_user_id'))));
    if ($hids) {
        $hs = $pdo->prepare('SELECT id, name, username, status FROM users WHERE id IN (' . implode(',', array_fill(0, count($hids), '?')) . ')');
        $hs->execute($hids);
        foreach ($hs->fetchAll(PDO::FETCH_ASSOC) as $h) $headNames[(string)$h['id']] = ($h['name'] ?: $h['username']) . ' (' . ($h['status'] ?: 'unknown') . ')';
    }

    $out = [];
    foreach ($rows as $r) {
        $hid = (string)($r['head_user_id'] ?? '');
        $out[] = [
            'id' => $r['id'], 'created_at' => $r['created_at'], 'customer' => $r['name'], 'phone' => $r['phone'], 'email' => $r['email'],
            'type' => $r['type'], 'item_name' => $r['item_name'], 'total_amount' => (float)$r['total_amount'],
            'status' => $r['status'], 'payment_status' => $r['payment_status'],
            'source' => $sourceNames[$r['source_id'] ?? ''] ?? null, 'utm_source' => $r['utm_source'],
            'old_head' => $hid === '' ? null : ($headNames[$hid] ?? $hid),
            'reason' => $hid === '' ? 'No Online Head was set when this booking was made' : 'The saved head is no longer an active Online Head',
        ];
    }
    $head = wgOnlineHeadId($pdo);
    $headUser = $head ? salesLoadUser($pdo, $head) : null;
    salesJson(['success' => true, 'total' => (int)$tot['n'], 'total_value' => round((float)$tot['gbv'], 2),
               'limit' => $limit, 'offset' => $offset, 'bookings' => $out,
               'current_head' => $headUser ? ['id' => $headUser['id'], 'name' => $headUser['name'] ?: $headUser['username']] : null]);
}

function salesSourceOut(array $s): array {
    return ['id' => $s['id'], 'name' => $s['name'], 'channel' => $s['channel'], 'match_keys' => (string)($s['match_keys'] ?? ''),
            'active' => (int)$s['active'] === 1, 'sort_order' => (int)$s['sort_order'],
            'is_fallback' => in_array($s['id'], WG_ONLINE_FALLBACK_SOURCES, true)];
}

function salesActSourcesList(PDO $pdo, array $scope): void {
    if (!wgOnlineSchemaReady($pdo)) salesFail('Sources are not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    salesJson(['success' => true, 'sources' => array_map('salesSourceOut', wgOnlineSources($pdo, true)),
               'can_edit' => salesIsSuper(['role' => $scope['role'] ?? ''])]);
}

/** sales_source_save { id?, name, match_keys, active, sort_order } - Super Admin only. No delete: switch off instead. */
function salesActSourceSave(PDO $pdo, array $actor, array $p): void {
    if (!salesIsSuper($actor)) salesFail('Forbidden: only the Super Admin can change sources.', 403);
    if (!wgOnlineSchemaReady($pdo)) salesFail('Sources are not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $id = trim((string)($p['id'] ?? ''));
    $name = salesText($p['name'] ?? '', 60);
    if (strlen($name) < 2 || !preg_match('/^[\p{L}\p{N} .&\/_-]+$/u', $name)) salesFail('Source name: 2 to 60 letters, numbers, spaces or . & / _ -', 400);
    $keys = [];
    foreach (explode(',', strtolower((string)($p['match_keys'] ?? ''))) as $k) {
        $k = trim($k);
        if ($k === '') continue;
        if (!preg_match('/^[a-z0-9._-]{1,40}$/', $k)) salesFail("utm word \"$k\": use letters, numbers, dot, dash or underscore (up to 40).", 400);
        $keys[$k] = true;
    }
    $keys = array_keys($keys);
    if (count($keys) > 25) salesFail('At most 25 utm words per source.', 400);
    $active = !array_key_exists('active', $p) || !empty($p['active']);
    $sort = max(0, min(999, (int)($p['sort_order'] ?? 50)));

    $all = wgOnlineSources($pdo, true);
    $cur = null;
    foreach ($all as $s) if ($s['id'] === $id) $cur = $s;
    if ($id !== '' && !$cur) salesFail('Source not found.', 404);
    if ($cur && !$active && in_array($cur['id'], WG_ONLINE_FALLBACK_SOURCES, true)) salesFail($cur['name'] . ' is needed for bookings without a known source and cannot be switched off.', 400);
    foreach ($all as $s) {
        if ($cur && $s['id'] === $cur['id']) continue;
        if (strcasecmp($s['name'], $name) === 0) salesFail('Another source already has this name.', 409);
        $theirs = array_filter(array_map('trim', explode(',', strtolower((string)$s['match_keys']))));
        $clash = array_values(array_intersect($keys, array_merge($theirs, [strtolower($s['name'])])));
        if ($clash) salesFail('"' . $clash[0] . '" already means ' . $s['name'] . '.', 409);
    }
    $now = salesNow();
    $keyStr = $keys ? implode(',', $keys) : null;
    if ($cur) {
        $pdo->prepare("UPDATE lead_sources SET name = ?, match_keys = ?, active = ?, sort_order = ?, updated_at = ? WHERE id = ?")
            ->execute([$name, $keyStr, $active ? 1 : 0, $sort, $now, $cur['id']]);
        $sid = $cur['id'];
        salesAudit($pdo, $actor, 'source_update', 'lead_source', $sid, null, ['before' => salesSourceOut($cur), 'name' => $name, 'match_keys' => $keyStr, 'active' => $active]);
    } else {
        $sid = salesNewId('src');
        $pdo->prepare("INSERT INTO lead_sources (id, name, channel, match_keys, active, sort_order, created_at, updated_at) VALUES (?, ?, 'Online', ?, ?, ?, ?, ?)")
            ->execute([$sid, $name, $keyStr, $active ? 1 : 0, $sort, $now, $now]);
        salesAudit($pdo, $actor, 'source_create', 'lead_source', $sid, null, ['name' => $name, 'match_keys' => $keyStr]);
    }
    salesJson(['success' => true, 'id' => $sid, 'sources' => array_map('salesSourceOut', wgOnlineSources($pdo, true))]);
}

// ===========================================================================
// Part 2: Change Online Head, "Online executives" switch, booking assignment
// ===========================================================================
// Rules (all enforced here; React only hides buttons):
//   - Super Admin changes a department head (old head need not be deactivated first). Every change
//     is kept in sales_head_history. Bookings keep the head they were made under; new bookings get
//     the new head automatically (wgOnlineHeadId reads departments.head_user_id).
//   - Setting online_executives_enabled (default OFF, Super Admin only):
//       OFF: the Online Head handles every online booking; nobody can assign; executives see none.
//       ON : the Online Head (or Admin / Super Admin) assigns / re-assigns bookings to active
//            executives of the Online department; each change -> sales_audit_log.
//   - Who sees which online booking: Admin / Super Admin all; the current Online Head all online
//     bookings; an executive only bookings handled by them (and only while the switch is ON).

const WG_ONLINE_MASTER = "channel = 'Online' AND (parent_booking_id IS NULL OR parent_booking_id = '')";

/** The department that owns the Online channel (direct website bookings). */
function wgOnlineDept(PDO $pdo): ?array {
    $st = $pdo->prepare("SELECT * FROM departments WHERE code = 'online_sales' LIMIT 1");
    $st->execute();
    $d = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    return $d ?: null;
}

/** Is the "Online executives enabled" switch ON for this department? (default OFF) */
function wgOnlineExecutivesEnabled(?array $dept): bool {
    if (!$dept) return false;
    $s = json_decode((string)($dept['settings'] ?? ''), true);
    return is_array($s) && !empty($s['online_executives_enabled']);
}

/** What the caller may do with online bookings, or a 403. */
function wgOnlineBookingAccess(PDO $pdo, array $actor, array $scope): array {
    if (!wgOnlineSchemaReady($pdo)) salesFail('Online booking tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $dept = wgOnlineDept($pdo);
    if (!$dept) salesFail('The Online Sales department does not exist.', 404);
    $on = wgOnlineExecutivesEnabled($dept);
    if ($scope['all']) return ['mode' => 'all', 'dept' => $dept, 'on' => $on, 'can_assign' => $on];
    if ((string)$scope['department_id'] !== (string)$dept['id']) salesFail('Forbidden: online bookings belong to the Online Sales department.', 403);
    if (!$scope['self_only']) {
        if ((string)($dept['head_user_id'] ?? '') !== (string)$actor['id']) salesFail('Forbidden: you are not the current Online Head.', 403);
        return ['mode' => 'head', 'dept' => $dept, 'on' => $on, 'can_assign' => $on];
    }
    if (!$on) salesFail('Online executives are switched off: the Online Head handles every online booking.', 403);
    return ['mode' => 'exec', 'dept' => $dept, 'on' => true, 'can_assign' => false];
}

/** id => "Name" for a list of user ids. */
function wgOnlineUserNames(PDO $pdo, array $ids): array {
    $ids = array_values(array_unique(array_filter(array_map('strval', $ids), fn($x) => $x !== '')));
    $out = [];
    foreach (array_chunk($ids, 200) as $chunk) {
        $st = $pdo->prepare('SELECT id, name, username FROM users WHERE id IN (' . implode(',', array_fill(0, count($chunk), '?')) . ')');
        $st->execute($chunk);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) $out[(string)$u['id']] = $u['name'] ?: $u['username'];
    }
    return $out;
}

/** Active executives of the department (for the assign list). */
function wgOnlineExecutives(PDO $pdo, string $deptId): array {
    $st = $pdo->prepare("SELECT id, name, username FROM users WHERE department_id = ? AND role = 'sales_executive' AND LOWER(status) = 'active' ORDER BY name, username");
    $st->execute([$deptId]);
    return array_map(fn($u) => ['id' => $u['id'], 'name' => $u['name'] ?: $u['username']], $st->fetchAll(PDO::FETCH_ASSOC));
}

function wgOnlineBookingRow(array $b, array $names, array $sourceNames, bool $on): array {
    $hid = (string)($b['head_user_id'] ?? '');
    $by = (string)($b['handled_by_user_id'] ?? '');
    $ab = (string)($b['assigned_by'] ?? '');
    return [
        'id' => $b['id'], 'created_at' => $b['created_at'], 'customer' => $b['name'], 'phone' => $b['phone'], 'email' => $b['email'],
        'type' => $b['type'], 'item_name' => $b['item_name'], 'total_amount' => (float)$b['total_amount'],
        'status' => $b['status'], 'payment_status' => $b['payment_status'],
        'source' => $sourceNames[$b['source_id'] ?? ''] ?? null, 'utm_source' => $b['utm_source'], 'utm_campaign' => $b['utm_campaign'],
        'head' => $hid === '' ? null : ['id' => $hid, 'name' => $names[$hid] ?? $hid],
        // OFF: every booking is shown under the Head, so no "handled by" is shown at all.
        'handled_by' => ($on && $by !== '') ? ['id' => $by, 'name' => $names[$by] ?? $by] : null,
        'assigned_by' => ($on && $ab !== '') ? ['id' => $ab, 'name' => $names[$ab] ?? $ab] : null,
        'assigned_at' => $on ? ($b['assigned_at'] ?? null) : null,
    ];
}

/**
 * sales_online_bookings { from?, to? (YYYY-MM-DD), view?: all|unassigned|assigned, handled_by?, q?, limit?, offset? }
 * Admin / Super Admin: all online bookings. Online Head: all. Executive (switch ON): only theirs.
 */
function salesActOnlineBookings(PDO $pdo, array $actor, array $scope, array $p): void {
    $acc = wgOnlineBookingAccess($pdo, $actor, $scope);
    $where = [WG_ONLINE_MASTER];
    $args = [];
    if ($acc['mode'] === 'exec') { $where[] = 'handled_by_user_id = ?'; $args[] = (string)$actor['id']; }
    $ymd = fn($v) => (is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) && strtotime($v) !== false) ? $v : null;
    if ($f = $ymd($p['from'] ?? null)) { $where[] = 'created_at >= ?'; $args[] = $f . ' 00:00:00'; }
    if ($t = $ymd($p['to'] ?? null)) { $where[] = 'created_at < ?'; $args[] = date('Y-m-d', strtotime($t . ' +1 day')) . ' 00:00:00'; }
    $view = (string)($p['view'] ?? 'all');
    if ($acc['mode'] !== 'exec' && $acc['on']) {
        if ($view === 'unassigned') $where[] = "(handled_by_user_id IS NULL OR handled_by_user_id = '')";
        if ($view === 'assigned') $where[] = "handled_by_user_id IS NOT NULL AND handled_by_user_id <> ''";
        $hb = trim((string)($p['handled_by'] ?? ''));
        if ($hb !== '') { $where[] = 'handled_by_user_id = ?'; $args[] = $hb; }
    }
    $q = trim((string)($p['q'] ?? ''));
    if ($q !== '') {
        $like = '%' . str_replace(['%', '_'], '', substr($q, 0, 60)) . '%';
        $where[] = '(id LIKE ? OR name LIKE ? OR phone LIKE ? OR email LIKE ?)';
        array_push($args, $like, $like, $like, $like);
    }
    $w = implode(' AND ', $where);
    $limit = max(1, min(500, (int)($p['limit'] ?? 100)));
    $offset = max(0, (int)($p['offset'] ?? 0));

    $st = $pdo->prepare("SELECT COUNT(*) AS n, COALESCE(SUM(" . sqlNum('total_amount') . "), 0) AS gbv FROM bookings WHERE $w");
    $st->execute($args);
    $tot = $st->fetch(PDO::FETCH_ASSOC) ?: ['n' => 0, 'gbv' => 0];
    $st->closeCursor();
    $st = $pdo->prepare("SELECT * FROM bookings WHERE $w ORDER BY created_at DESC, id DESC LIMIT $limit OFFSET $offset");
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);

    $sourceNames = [];
    foreach (wgOnlineSources($pdo) as $s) $sourceNames[$s['id']] = $s['name'];
    $names = wgOnlineUserNames($pdo, array_merge(array_column($rows, 'head_user_id'), array_column($rows, 'handled_by_user_id'), array_column($rows, 'assigned_by')));
    $head = salesDepartmentHead($pdo, $acc['dept']);
    salesJson([
        'success' => true, 'mode' => $acc['mode'], 'executives_enabled' => $acc['on'], 'can_assign' => $acc['can_assign'],
        'executives' => $acc['can_assign'] ? wgOnlineExecutives($pdo, (string)$acc['dept']['id']) : [],
        'current_head' => $head ? ['id' => $head['id'], 'name' => $head['name'] ?: $head['username']] : null,
        'total' => (int)$tot['n'], 'total_value' => round((float)$tot['gbv'], 2), 'limit' => $limit, 'offset' => $offset,
        'bookings' => array_map(fn($b) => wgOnlineBookingRow($b, $names, $sourceNames, $acc['on']), $rows),
    ]);
}

/** Loads one online master booking or fails (404). */
function wgOnlineLoadBooking(PDO $pdo, string $id): array {
    if ($id === '') salesFail('Booking id is required.', 400);
    $st = $pdo->prepare("SELECT * FROM bookings WHERE id = ? AND " . WG_ONLINE_MASTER);
    $st->execute([$id]);
    $b = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    if (!$b) salesFail('Online booking not found.', 404);
    return $b;
}

/** sales_online_booking_get { booking_id } - same rules as the list; another executive's booking -> 403. */
function salesActOnlineBookingGet(PDO $pdo, array $actor, array $scope, array $p): void {
    $acc = wgOnlineBookingAccess($pdo, $actor, $scope);
    $b = wgOnlineLoadBooking($pdo, trim((string)($p['booking_id'] ?? '')));
    if ($acc['mode'] === 'exec' && (string)($b['handled_by_user_id'] ?? '') !== (string)$actor['id']) {
        salesFail('Forbidden: this booking is not assigned to you.', 403);
    }
    $hist = [];
    $st = $pdo->prepare("SELECT actor_id, action, details, created_at FROM sales_audit_log WHERE target_type = 'booking' AND target_id = ? AND action IN ('booking_assign', 'attach_head') ORDER BY created_at, id");
    $st->execute([$b['id']]);
    $logs = $st->fetchAll(PDO::FETCH_ASSOC);
    $ids = [$b['head_user_id'] ?? '', $b['handled_by_user_id'] ?? '', $b['assigned_by'] ?? ''];
    foreach ($logs as $l) { $d = json_decode((string)$l['details'], true) ?: []; array_push($ids, $l['actor_id'], (string)($d['from'] ?? ''), (string)($d['to'] ?? '')); }
    $names = wgOnlineUserNames($pdo, $ids);
    foreach ($logs as $l) {
        $d = json_decode((string)$l['details'], true) ?: [];
        $hist[] = ['at' => $l['created_at'], 'by' => $names[$l['actor_id']] ?? $l['actor_id'], 'action' => $l['action'],
                   'from' => ($d['from'] ?? '') !== '' ? ($names[$d['from']] ?? $d['from']) : null,
                   'to' => ($d['to'] ?? '') !== '' ? ($names[$d['to']] ?? $d['to']) : null];
    }
    $sourceNames = [];
    foreach (wgOnlineSources($pdo) as $s) $sourceNames[$s['id']] = $s['name'];
    salesJson(['success' => true, 'executives_enabled' => $acc['on'], 'can_assign' => $acc['can_assign'],
               'booking' => wgOnlineBookingRow($b, $names, $sourceNames, $acc['on']), 'assignment_history' => $acc['on'] ? $hist : []]);
}

/**
 * sales_online_booking_assign { booking_id | booking_ids[], user_id }  user_id '' = back to the Head.
 * Online Head / Admin / Super Admin, only while Online executives are ON. Target: an active executive
 * of the Online department. Saves handled_by_user_id, assigned_by, assigned_at; logs every change.
 */
function salesActOnlineBookingAssign(PDO $pdo, array $actor, array $scope, array $p): void {
    $acc = wgOnlineBookingAccess($pdo, $actor, $scope);
    if ($acc['mode'] === 'exec') salesFail('Forbidden: only the Online Head can assign bookings.', 403);
    if (!$acc['on']) salesFail('Online executives are switched off, so bookings cannot be assigned. The Super Admin can switch them on in Settings.', 403);
    $ids = is_array($p['booking_ids'] ?? null) ? $p['booking_ids'] : [($p['booking_id'] ?? '')];
    $ids = array_values(array_unique(array_filter(array_map(fn($x) => trim((string)$x), $ids), fn($x) => $x !== '')));
    if (!$ids) salesFail('Choose at least one booking.', 400);
    if (count($ids) > 100) salesFail('At most 100 bookings at a time.', 400);
    $deptId = (string)$acc['dept']['id'];
    $to = trim((string)($p['user_id'] ?? ''));
    $toUser = null;
    if ($to !== '') {
        $toUser = salesLoadUser($pdo, $to);
        if (!$toUser || $toUser['role'] !== 'sales_executive') salesFail('Choose a Sales Executive.', 400);
        if ((string)$toUser['department_id'] !== $deptId) salesFail('Forbidden: this executive is not in the Online Sales department.', 403);
        if (strtolower((string)$toUser['status']) !== 'active') salesFail('This executive account is not active.', 400);
    }
    $now = salesNow();
    $changed = 0; $same = 0; $changedIds = [];
    $pdo->beginTransaction();
    try {
        $sel = $pdo->prepare("SELECT id, handled_by_user_id FROM bookings WHERE id = ? AND " . WG_ONLINE_MASTER);
        $upd = $pdo->prepare("UPDATE bookings SET handled_by_user_id = ?, assigned_by = ?, assigned_at = ? WHERE id = ?");
        foreach ($ids as $id) {
            $sel->execute([$id]);
            $row = $sel->fetch(PDO::FETCH_ASSOC);
            $sel->closeCursor();
            if (!$row) { $pdo->rollBack(); salesFail("Online booking $id not found. Nothing was changed.", 404); }
            $from = (string)($row['handled_by_user_id'] ?? '');
            if ($from === $to) { $same++; continue; }
            $upd->execute([$to === '' ? null : $to, (string)$actor['id'], $now, $id]);
            salesAudit($pdo, $actor, 'booking_assign', 'booking', $id, $deptId, ['from' => $from, 'to' => $to]);
            $changedIds[] = [$id, $from, $to];
            $changed++;
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('WOWGOA online assign: ' . $e->getMessage());
        salesFail('Could not save the assignment. Nothing was changed.', 500);
    }
    if (!empty($changedIds)) { // Part 5: activity log
        require_once __DIR__ . '/booking_vendor_sends.php';
        $nm = wgOnlineUserNames($pdo, array_merge(array_column($changedIds, 1), array_column($changedIds, 2)));
        foreach ($changedIds as [$bid, $fromId, $toId]) {
            wgBookingActivity($pdo, (string)$actor['id'], $bid, 'booking_assigned', ($fromId === '' ? 'Online Head' : ($nm[$fromId] ?? $fromId)) . ' → ' . ($toId === '' ? 'Online Head' : ($nm[$toId] ?? $toId)), $fromId === '' ? 'assigned' : 're_assigned');
        }
    }
    if ($toUser && $changed > 0) {
        require_once __DIR__ . '/sales_pipeline.php';
        salesNotify($pdo, (string)$toUser['id'], $changed === 1 ? 'Online booking assigned to you' : "$changed online bookings assigned to you",
            'Assigned by ' . ($actor['name'] ?? $actor['username'] ?? 'the Online Head') . '. Open Online Bookings in /sales.', 'booking', $changed === 1 ? $ids[0] : null, 'sales_executive');
    }
    salesJson(['success' => true, 'changed' => $changed, 'unchanged' => $same,
               'handled_by' => $toUser ? ['id' => $toUser['id'], 'name' => $toUser['name'] ?: $toUser['username']] : null]);
}

/**
 * sales_admin_change_head - Super Admin only.
 *   { department_id? (default Online Sales), new_head_user_id | new_head {name, username, email, phone},
 *     old_head_action: 'remove' (default: keeps their account, no Online Sales access) | 'executive', note? }
 * The old head does not have to be deactivated first. Bookings keep their head; new bookings get the
 * new one. Executives whose manager was the old head (or nobody) now report to the new head.
 */
function salesActAdminChangeHead(PDO $pdo, array $actor, array $p): void {
    if (!salesIsSuper($actor)) salesFail('Forbidden: only the Super Admin can change a department head.', 403);
    if (!salesTableExists($pdo, 'sales_head_history')) salesFail('Head history is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $deptId = trim((string)($p['department_id'] ?? ''));
    $dept = $deptId !== '' ? salesLoadDepartment($pdo, $deptId) : wgOnlineDept($pdo);
    if (!$dept) salesFail('Department not found.', 404);
    if ((int)$dept['is_active'] !== 1) salesFail('This department is not active yet.', 400);
    $deptId = (string)$dept['id'];
    $old = salesDepartmentHead($pdo, $dept);
    $oldAction = (string)($p['old_head_action'] ?? 'remove');
    if (!in_array($oldAction, ['remove', 'executive'], true)) salesFail('Old head: choose "remove" or "executive".', 400);
    $note = salesText($p['note'] ?? '', 255);

    $create = is_array($p['new_head'] ?? null) && !empty($p['new_head']);
    $newUser = null; $v = null;
    if ($create) {
        $v = salesValidateNewHead($pdo, $p['new_head']);
    } else {
        $nid = trim((string)($p['new_head_user_id'] ?? ''));
        if ($nid === '') salesFail('Choose the new head, or enter the details of a new person.', 400);
        $newUser = salesLoadUser($pdo, $nid);
        if (!$newUser) salesFail('That account was not found.', 404);
        if ($old && (string)$old['id'] === $nid) salesFail('This person is already the head of this department.', 400);
        if (strtolower((string)$newUser['status']) !== 'active') salesFail('Only an active account can become head.', 400);
        if (!in_array($newUser['role'], ['sales_head', 'sales_executive'], true)) salesFail('Choose a Sales Head or Sales Executive account.', 400);
        $nd = (string)($newUser['department_id'] ?? '');
        if ($newUser['role'] === 'sales_executive' && $nd !== $deptId) salesFail('This executive belongs to another department.', 400);
        if ($newUser['role'] === 'sales_head' && $nd !== '' && $nd !== $deptId) salesFail('This person is the head of another department.', 400);
    }

    $now = salesNow();
    $temp = $create ? wgTemporaryPassword() : null;
    $moved = 0;
    $pdo->beginTransaction();
    try {
        if ($create) {
            $newId = salesInsertHeadUser($pdo, $actor, $deptId, $v, $temp);
        } else {
            $newId = (string)$newUser['id'];
            $pdo->prepare("UPDATE users SET role = 'sales_head', department_id = ?, manager_id = NULL WHERE id = ?")->execute([$deptId, $newId]);
        }
        if ($old) {
            if ($oldAction === 'executive') {
                $pdo->prepare("UPDATE users SET role = 'sales_executive', manager_id = ? WHERE id = ?")->execute([$newId, $old['id']]);
            } else {
                // keeps the account (and its sign-in); without a department it has no Online Sales access
                $pdo->prepare("UPDATE users SET department_id = NULL, manager_id = NULL WHERE id = ?")->execute([$old['id']]);
            }
        }
        $st = $pdo->prepare("UPDATE users SET manager_id = ? WHERE department_id = ? AND role = 'sales_executive' AND id <> ?
                             AND (manager_id IS NULL OR manager_id = '' OR manager_id = ?)");
        $st->execute([$newId, $deptId, $old['id'] ?? '', $old['id'] ?? '']);
        $moved = $st->rowCount();
        $pdo->prepare("UPDATE departments SET head_user_id = ?, updated_at = ? WHERE id = ?")->execute([$newId, $now, $deptId]);
        $pdo->prepare("INSERT INTO sales_head_history (id, department_id, old_head_user_id, new_head_user_id, old_head_action, changed_by, changed_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            ->execute([salesNewId('shh'), $deptId, $old['id'] ?? null, $newId, $old ? $oldAction : null, (string)$actor['id'], $now, $note !== '' ? $note : null]);
        salesAudit($pdo, $actor, 'change_head', 'department', $deptId, $deptId,
            ['old_head' => $old['id'] ?? null, 'new_head' => $newId, 'old_head_action' => $old ? $oldAction : null, 'new_account' => $create, 'executives_moved' => $moved]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('WOWGOA sales: change head failed: ' . $e->getMessage());
        salesFail('Could not change the head. Nothing was changed.', 500);
    }
    if (function_exists('wgAccountAudit')) {
        wgAccountAudit($pdo, 'change_sales_head', 'success', $actor, 'users', $newId, 'sales_head');
        if ($old) wgAccountAudit($pdo, $oldAction === 'executive' ? 'sales_head_to_executive' : 'sales_head_removed', 'success', $actor, 'users', (string)$old['id'], $oldAction === 'executive' ? 'sales_executive' : 'sales_head');
    }
    $out = ['success' => true, 'head' => salesPublicUser(salesLoadUser($pdo, $newId)),
            'old_head' => $old ? salesPublicUser(salesLoadUser($pdo, (string)$old['id'])) : null,
            'old_head_action' => $old ? $oldAction : null, 'executives_moved' => $moved,
            'message' => 'Head changed. Existing bookings keep their head; new bookings go to the new head.'];
    if ($temp !== null) {
        $out['temporary_password'] = $temp;
        $out['user'] = $out['head'];
        $mail = wgSendSetPasswordLink($pdo, salesLoadUser($pdo, $newId), $actor, 'new_account'); // Part 2B: a link, never the password
        $out['set_link_emailed'] = $mail['sent'];
        $out['message'] .= ' Give this temporary password to the new head now: it will not be shown again. ' . wgSetLinkNote($mail);
    }
    salesJson($out);
}

/** sales_admin_head_history { department_id? } - Admin / Super Admin. */
function salesActAdminHeadHistory(PDO $pdo, array $scope, array $p): void {
    if (!$scope['all']) salesFail('Forbidden: Admin or Super Admin only.', 403);
    if (!salesTableExists($pdo, 'sales_head_history')) salesJson(['success' => true, 'history' => [], 'migration_needed' => true]);
    $deptId = trim((string)($p['department_id'] ?? ''));
    if ($deptId === '') { $d = wgOnlineDept($pdo); $deptId = (string)($d['id'] ?? ''); }
    $st = $pdo->prepare("SELECT * FROM sales_head_history WHERE department_id = ? ORDER BY changed_at DESC, id DESC LIMIT 200");
    $st->execute([$deptId]);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = wgOnlineUserNames($pdo, array_merge(array_column($rows, 'old_head_user_id'), array_column($rows, 'new_head_user_id'), array_column($rows, 'changed_by')));
    $nm = fn($id) => ($id === null || $id === '') ? null : ['id' => $id, 'name' => $names[$id] ?? $id];
    salesJson(['success' => true, 'department_id' => $deptId, 'history' => array_map(fn($r) => [
        'id' => $r['id'], 'changed_at' => $r['changed_at'], 'old_head' => $nm($r['old_head_user_id']), 'new_head' => $nm($r['new_head_user_id']),
        'old_head_action' => $r['old_head_action'], 'changed_by' => $nm($r['changed_by']), 'note' => $r['note'],
    ], $rows)]);
}

/** Heads that ran the Online department before (from the history): their bookings still have a head. */
function wgOnlinePastHeadIds(PDO $pdo): array {
    if (!salesTableExists($pdo, 'sales_head_history')) return [];
    $d = wgOnlineDept($pdo);
    if (!$d) return [];
    $st = $pdo->prepare("SELECT old_head_user_id AS h FROM sales_head_history WHERE department_id = ? AND old_head_user_id IS NOT NULL
                         UNION SELECT new_head_user_id AS h FROM sales_head_history WHERE department_id = ?");
    $st->execute([$d['id'], $d['id']]);
    return array_values(array_filter(array_map('strval', $st->fetchAll(PDO::FETCH_COLUMN)), fn($x) => $x !== ''));
}

/** WHERE (and its args) for "online bookings without a head". */
function wgOnlineNoHeadWhere(PDO $pdo): array {
    $inactive = wgOnlineInactiveHeadIds($pdo);
    $where = WG_ONLINE_MASTER . " AND (head_user_id IS NULL OR head_user_id = ''";
    if ($inactive) $where .= ' OR head_user_id IN (' . implode(',', array_fill(0, count($inactive), '?')) . ')';
    return [$where . ')', $inactive];
}

/**
 * sales_bookings_attach_head { booking_ids[] | all: true } - Super Admin only.
 * Gives online bookings that have no head to the current Online Head (each one logged).
 */
function salesActBookingsAttachHead(PDO $pdo, array $actor, array $p): void {
    if (!salesIsSuper($actor)) salesFail('Forbidden: only the Super Admin can do this.', 403);
    if (!wgOnlineSchemaReady($pdo)) salesFail('Online booking tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $headId = wgOnlineHeadId($pdo);
    if (!$headId) salesFail('There is no active Online Head. Set one first (Change Head).', 409);
    [$where, $args] = wgOnlineNoHeadWhere($pdo);
    $all = !empty($p['all']);
    $ids = is_array($p['booking_ids'] ?? null) ? array_values(array_unique(array_filter(array_map(fn($x) => trim((string)$x), $p['booking_ids'])))) : [];
    if (!$all && !$ids) salesFail('Choose bookings, or "all".', 400);
    if (count($ids) > 500) salesFail('At most 500 bookings at a time.', 400);
    if (!$all) { $where .= ' AND id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')'; $args = array_merge($args, $ids); }
    $dept = wgOnlineDept($pdo);
    $rows = [];
    $pdo->beginTransaction();
    try {
        $st = $pdo->prepare("SELECT id, head_user_id FROM bookings WHERE $where");
        $st->execute($args);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        $upd = $pdo->prepare("UPDATE bookings SET head_user_id = ? WHERE id = ?");
        foreach ($rows as $r) {
            $upd->execute([$headId, $r['id']]);
            salesAudit($pdo, $actor, 'attach_head', 'booking', (string)$r['id'], (string)($dept['id'] ?? ''), ['from' => (string)($r['head_user_id'] ?? ''), 'to' => $headId]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('WOWGOA attach head: ' . $e->getMessage());
        salesFail('Could not update the bookings. Nothing was changed.', 500);
    }
    salesJson(['success' => true, 'attached' => count($rows), 'head_id' => $headId]);
}
