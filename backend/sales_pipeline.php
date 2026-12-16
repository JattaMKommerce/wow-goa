<?php
/**
 * WOW GOA Online Sales - lead pipeline.
 *
 *   - One lead record: the existing `leads` table. New unassigned website leads (from the
 *     department's "leads from" time on) are routed to Online Sales; repeat enquiries from the same
 *     phone are merged into the open lead; leads are shared among available executives (round robin).
 *   - 7 stages: new, assigned, contacted, interested, quote_sent, won, lost.
 *   - Every call / WhatsApp / email / stage change / assignment is logged in sales_activities.
 *   - First-response timer in working hours; the Sales Head is alerted after alert_minutes.
 *   - Booking credit: bookings.lead_id / sold_by_user_id (100%) / assist_user_id (shown separately).
 *     Revenue = wow_goa_platform_fee + wow_markup_amount.
 *
 * Access: Sales Head = own department, executive = own leads only, Admin / Super Admin = all.
 * Loaded by sales_actions.php; never opened by URL (.htaccess).
 */

const WG_SALES_STAGES = ['new', 'assigned', 'contacted', 'interested', 'quote_sent', 'won', 'lost'];
const WG_SALES_OPEN_STAGES = ['new', 'assigned', 'contacted', 'interested', 'quote_sent'];
const WG_SALES_ACTIVITY_TYPES = ['call', 'whatsapp', 'email', 'meeting', 'note'];
const WG_SALES_CALL_OUTCOMES = ['dialled', 'connected', 'no_answer', 'busy', 'wrong_number', 'callback'];
const WG_SALES_MANUAL_SOURCES = ['Phone call', 'Walk-in', 'WhatsApp', 'Instagram', 'Facebook', 'Referral', 'Email', 'Website', 'CSV import', 'Other'];

// ---------------------------------------------------------------------------
// Time, settings, small helpers
// ---------------------------------------------------------------------------

function salesTz(): DateTimeZone { static $tz = null; return $tz ?: ($tz = new DateTimeZone('Asia/Kolkata')); }

/** UTC 'Y-m-d H:i:s' -> DateTimeImmutable in India time. */
function salesUtcToIst(string $utc): ?DateTimeImmutable {
    if ($utc === '') return null;
    try { return (new DateTimeImmutable($utc, new DateTimeZone('UTC')))->setTimezone(salesTz()); } catch (Throwable $e) { return null; }
}

/** India date 'Y-m-d' -> [start UTC, end UTC) as 'Y-m-d H:i:s'. */
function salesIstDayRange(string $ymd): array {
    $start = new DateTimeImmutable($ymd . ' 00:00:00', salesTz());
    $end = $start->modify('+1 day');
    $u = new DateTimeZone('UTC');
    return [$start->setTimezone($u)->format('Y-m-d H:i:s'), $end->setTimezone($u)->format('Y-m-d H:i:s')];
}

function salesIstToday(): string { return (new DateTimeImmutable('now', salesTz()))->format('Y-m-d'); }

function salesValidYmd($v): ?string {
    $v = trim((string)$v);
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) return null;
    [$y, $m, $d] = array_map('intval', explode('-', $v));
    return checkdate($m, $d, $y) ? $v : null;
}

/** 'YYYY-MM-DDTHH:MM' (India time, from a date-time box) -> UTC 'Y-m-d H:i:s', or null. */
function salesIstInputToUtc($v): ?string {
    $v = trim((string)$v);
    if (!preg_match('/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/', $v)) return null;
    try {
        $d = new DateTimeImmutable(str_replace('T', ' ', $v), salesTz());
        return $d->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
    } catch (Throwable $e) { return null; }
}

function salesPhone10($phone): string {
    $d = preg_replace('/\D/', '', (string)$phone);
    return strlen($d) >= 10 ? substr($d, -10) : '';
}

function salesDeptSettings(?array $dept): array {
    $s = [];
    if ($dept && trim((string)($dept['settings'] ?? '')) !== '') {
        $j = json_decode((string)$dept['settings'], true);
        if (is_array($j)) $s = $j;
    }
    return array_merge(WG_SALES_DEFAULT_SETTINGS, $s);
}

/** Minutes between two UTC times that fall inside working hours (India time). */
function salesBusinessMinutes(string $fromUtc, string $toUtc, array $settings): int {
    $a = salesUtcToIst($fromUtc); $b = salesUtcToIst($toUtc);
    if (!$a || !$b || $b <= $a) return 0;
    [$sh, $sm] = array_map('intval', explode(':', (string)$settings['work_start'] . ':0'));
    [$eh, $em] = array_map('intval', explode(':', (string)$settings['work_end'] . ':0'));
    $total = 0; $day = $a->setTime(0, 0);
    for ($i = 0; $i < 62 && $day <= $b; $i++, $day = $day->modify('+1 day')) {
        $ws = $day->setTime($sh, $sm); $we = $day->setTime($eh, $em);
        $s = $a > $ws ? $a : $ws; $e = $b < $we ? $b : $we;
        if ($e > $s) $total += intdiv($e->getTimestamp() - $s->getTimestamp(), 60);
    }
    return $total;
}

function salesLog(PDO $pdo, ?string $leadId, ?string $deptId, ?string $userId, string $type, ?string $outcome = null, ?string $notes = null): void {
    $pdo->prepare("INSERT INTO sales_activities (id, lead_id, department_id, user_id, type, outcome, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        ->execute([salesNewId('act'), $leadId, $deptId, $userId, $type, $outcome, $notes, salesNow()]);
}

/** In-app notice in the existing notifications table (type sales_*), shown in the /sales bell. */
function salesNotify(PDO $pdo, string $userId, string $title, string $message, ?string $refType = null, ?string $refId = null, string $role = ''): void {
    if ($userId === '') return;
    try {
        $pdo->prepare("INSERT INTO notifications (user_id, title, message, link, is_read, created_at, type, reference_type, reference_id, role) VALUES (?, ?, ?, '/sales', 0, ?, 'sales', ?, ?, ?)")
            ->execute([$userId, salesText($title, 150), salesText($message, 500), salesNow(), $refType, $refId, $role]);
    } catch (Throwable $e) { error_log('WOWGOA sales notify: ' . $e->getMessage()); }
}

/** Active sales member (head or executive) of the department, or null. */
function salesActiveMember(PDO $pdo, string $userId, string $deptId): ?array {
    if ($userId === '') return null;
    $st = $pdo->prepare("SELECT * FROM users WHERE id = ? AND department_id = ? AND role IN ('sales_head', 'sales_executive') AND status = 'active' LIMIT 1");
    $st->execute([$userId, $deptId]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function salesMemberNames(PDO $pdo, array $ids): array {
    $ids = array_values(array_unique(array_filter($ids, fn($x) => (string)$x !== '')));
    if (!$ids) return [];
    $st = $pdo->prepare("SELECT id, name, username FROM users WHERE id IN (" . implode(',', array_fill(0, count($ids), '?')) . ")");
    $st->execute($ids);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $out[$r['id']] = $r['name'] ?: $r['username'];
    return $out;
}

/** Department the caller works in (head / executive), or the one an admin names. */
function salesActorDept(PDO $pdo, array $scope, array $payload): array {
    $deptId = $scope['all'] ? trim((string)($payload['department_id'] ?? 'dept_online_sales')) : (string)$scope['department_id'];
    $dept = salesLoadDepartment($pdo, $deptId);
    if (!$dept) salesFail('Department not found.', 404);
    if ((int)$dept['is_active'] !== 1) salesFail('This department is not active yet.', 400);
    return $dept;
}

// Revenue and "cancelled" come from the shared metrics engine (metrics.php), so every screen agrees.
require_once __DIR__ . '/metrics.php';

function salesBookingRevenue(array $b): float {
    return metricsBookingContribution($b);
}

function salesBookingCancelled(array $b): bool {
    return metricsBookingState($b) === 'cancelled';
}

// ---------------------------------------------------------------------------
// Routing, de-duplication, assignment, alerts
// ---------------------------------------------------------------------------

/** Executive who should get the next lead: available, active, least recently given a lead. */
function salesNextExecutive(PDO $pdo, string $deptId): ?string {
    $st = $pdo->prepare("SELECT id FROM users WHERE department_id = ? AND role = 'sales_executive' AND status = 'active' AND is_available = 1 ORDER BY id");
    $st->execute([$deptId]);
    $execs = $st->fetchAll(PDO::FETCH_COLUMN);
    if (!$execs) return null;
    $st = $pdo->prepare("SELECT sales_owner_id, MAX(sales_assigned_at) AS last_at FROM leads WHERE sales_department_id = ? AND sales_owner_id IS NOT NULL GROUP BY sales_owner_id");
    $st->execute([$deptId]);
    $last = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) $last[$r['sales_owner_id']] = (string)$r['last_at'];
    usort($execs, fn($a, $b) => strcmp($last[$a] ?? '', $last[$b] ?? '') ?: strcmp($a, $b));
    return $execs[0];
}

/** Give a lead to a member. $actor null = automatic. */
function salesAssignLead(PDO $pdo, array $lead, string $toUserId, ?array $actor, string $deptId): void {
    $now = salesNow();
    $stage = (string)($lead['sales_stage'] ?? '');
    $fresh = in_array($stage, ['', 'new', 'assigned'], true);
    $pdo->prepare("UPDATE leads SET sales_owner_id = ?, sales_assigned_at = ?, sales_stage = ?, assigned_to = 'Online Sales', updated_at = ? WHERE id = ?")
        ->execute([$toUserId, $now, $fresh ? 'assigned' : $stage, date('Y-m-d H:i:s'), $lead['id']]);
    $names = salesMemberNames($pdo, [$toUserId, $actor['id'] ?? '']);
    $to = $names[$toUserId] ?? $toUserId;
    salesLog($pdo, $lead['id'], $deptId, $actor['id'] ?? null, 'assigned', $actor ? 'manual' : 'auto',
        'Given to ' . $to . ($actor ? ' by ' . ($names[$actor['id']] ?? 'Sales Head') : ' automatically'));
    if (($actor['id'] ?? '') !== $toUserId) {
        salesNotify($pdo, $toUserId, 'New lead: ' . ($lead['name'] ?: 'Customer'), trim(($lead['service'] ?? '') . ' - please contact the customer.', ' -'), 'lead', (string)$lead['id']);
    }
}

/**
 * Route new website leads to the department (from leads_from on, unassigned, not test, not booked),
 * merge repeat enquiries, auto-assign, and send first-response alerts to the head. Cheap; runs when
 * the portal asks for leads or the dashboard.
 *
 * Online Sales rule (Dec 2026): Online = direct bookings only. Every enquiry form (even one opened
 * from an ad) belongs to OFFLINE, so website enquiries are routed only to departments listed in
 * WG_SALES_ENQUIRY_DEPARTMENTS. Online Sales is not in it; Offline is added when it is built.
 */
const WG_SALES_ENQUIRY_DEPARTMENTS = [];

function salesSyncLeads(PDO $pdo, array $dept): void {
    $settings = salesDeptSettings($dept);
    $deptId = (string)$dept['id'];
    $from = trim((string)($dept['leads_from'] ?? ''));
    if (!in_array((string)($dept['code'] ?? ''), WG_SALES_ENQUIRY_DEPARTMENTS, true)) $from = '';
    if ($from !== '') {
        $st = $pdo->prepare("SELECT * FROM leads WHERE sales_department_id IS NULL AND created_at >= ?
              AND (assigned_to IS NULL OR assigned_to = '' OR assigned_to = 'Unassigned')
              AND (status IS NULL OR status NOT IN ('Booked', 'Completed', 'Cancelled', 'Lost', 'Closed'))
              AND (source IS NULL OR source <> 'Test') ORDER BY created_at LIMIT 100");
        $st->execute([$from]);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $lead) {
            $p10 = salesPhone10($lead['phone'] ?? '');
            $orig = null;
            if ($p10 !== '') {
                $o = $pdo->prepare("SELECT * FROM leads WHERE sales_department_id = ? AND sales_phone10 = ? AND id <> ?
                      AND sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent') ORDER BY sales_routed_at LIMIT 1");
                $o->execute([$deptId, $p10, $lead['id']]);
                $orig = $o->fetch(PDO::FETCH_ASSOC) ?: null;
            }
            $now = salesNow();
            // claim the row (another request may be routing at the same moment)
            $claim = $pdo->prepare("UPDATE leads SET sales_department_id = ?, sales_stage = ?, sales_duplicate_of = ?, sales_phone10 = ?,
                    sales_lead_type = 'sale', sales_routed_at = ?, assigned_to = 'Online Sales' WHERE id = ? AND sales_department_id IS NULL");
            $claim->execute([$deptId, $orig ? 'duplicate' : 'new', $orig['id'] ?? null, $p10 ?: null, $now, $lead['id']]);
            if ($claim->rowCount() !== 1) continue;
            if ($orig) {
                salesLog($pdo, $orig['id'], $deptId, null, 'repeat_enquiry', null,
                    'Enquired again via ' . ($lead['source'] ?: 'website') . ($lead['service'] ? ' (' . $lead['service'] . ')' : '') . ($lead['notes'] ? ': ' . salesText($lead['notes'], 300) : ''));
                if (!empty($orig['sales_owner_id'])) salesNotify($pdo, $orig['sales_owner_id'], 'Repeat enquiry: ' . ($orig['name'] ?: 'Customer'), 'The customer enquired again via ' . ($lead['source'] ?: 'website') . '.', 'lead', (string)$orig['id']);
                continue;
            }
            salesLog($pdo, $lead['id'], $deptId, null, 'routed', null, 'New ' . ($lead['source'] ?: 'website') . ' lead');
            if (!empty($settings['auto_assign'])) {
                $to = salesNextExecutive($pdo, $deptId);
                if ($to) { $lead['sales_stage'] = 'new'; salesAssignLead($pdo, $lead, $to, null, $deptId); }
            }
        }
    }
    // First-response alerts (once per lead) to the Sales Head
    $head = salesDepartmentHead($pdo, $dept);
    if (!$head) return;
    $since = gmdate('Y-m-d H:i:s', time() - 3 * 86400);
    $st = $pdo->prepare("SELECT l.* FROM leads l WHERE l.sales_department_id = ? AND l.sales_owner_id IS NOT NULL AND l.sales_first_response_at IS NULL
          AND l.sales_stage IN ('assigned', 'new') AND l.sales_assigned_at >= ?
          AND NOT EXISTS (SELECT 1 FROM sales_activities a WHERE a.lead_id = l.id AND a.type = 'alert') LIMIT 200");
    $st->execute([$deptId, $since]);
    $now = salesNow();
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $l) {
        if ($l['sales_owner_id'] === $head['id']) continue;
        $mins = salesBusinessMinutes((string)$l['sales_assigned_at'], $now, $settings);
        if ($mins < (int)$settings['alert_minutes']) continue;
        $owner = salesMemberNames($pdo, [$l['sales_owner_id']])[$l['sales_owner_id']] ?? 'executive';
        salesLog($pdo, $l['id'], $deptId, null, 'alert', null, "No reply after $mins working minutes ($owner)");
        salesNotify($pdo, $head['id'], 'Lead waiting: ' . ($l['name'] ?: 'Customer'), "$owner has not contacted this lead for $mins working minutes.", 'lead', (string)$l['id']);
    }
}

// ---------------------------------------------------------------------------
// Lead shape and access
// ---------------------------------------------------------------------------

function salesLeadOut(array $l, array $settings, array $names): array {
    $now = salesNow();
    $stage = (string)($l['sales_stage'] ?: 'new');
    $resp = null; $mins = null;
    $target = (int)$settings['first_response_minutes']; $alert = (int)$settings['alert_minutes'];
    if (!empty($l['sales_first_response_at']) && !empty($l['sales_assigned_at'])) {
        $mins = salesBusinessMinutes((string)$l['sales_assigned_at'], (string)$l['sales_first_response_at'], $settings);
        $resp = $mins <= $target ? 'on_time' : 'late';
    } elseif (in_array($stage, WG_SALES_OPEN_STAGES, true)) {
        if (!empty($l['sales_owner_id']) && !empty($l['sales_assigned_at'])) {
            $mins = salesBusinessMinutes((string)$l['sales_assigned_at'], $now, $settings);
            $resp = $mins >= $alert ? 'alert' : ($mins >= $target ? 'overdue' : 'waiting');
        } elseif (empty($l['sales_owner_id'])) {
            $mins = salesBusinessMinutes((string)($l['sales_routed_at'] ?: $now), $now, $settings);
            $resp = 'unassigned';
        }
    }
    return [
        'id' => $l['id'], 'name' => $l['name'], 'phone' => $l['phone'], 'email' => $l['email'], 'source' => $l['source'],
        'service' => $l['service'], 'budget' => $l['budget'] ?? null, 'pax' => $l['pax'] ?? null, 'notes' => $l['notes'],
        'created_at' => $l['created_at'], 'stage' => $stage, 'lead_type' => $l['sales_lead_type'] ?: 'sale',
        'owner_id' => $l['sales_owner_id'], 'owner_name' => $l['sales_owner_id'] ? ($names[$l['sales_owner_id']] ?? null) : null,
        'routed_at' => $l['sales_routed_at'], 'assigned_at' => $l['sales_assigned_at'], 'first_response_at' => $l['sales_first_response_at'],
        'last_activity_at' => $l['sales_last_activity_at'], 'next_followup_at' => $l['sales_next_followup_at'], 'followup_note' => $l['sales_followup_note'],
        'lost_reason' => $l['sales_lost_reason'], 'won_booking_id' => $l['sales_won_booking_id'],
        'won_value' => $l['sales_won_value'] !== null ? (float)$l['sales_won_value'] : null, 'closed_at' => $l['sales_closed_at'],
        'response' => $resp, 'response_minutes' => $mins,
    ];
}

/** Load a lead the caller may see; $write: may change it (owner, head of the department, admin). */
function salesLoadLeadFor(PDO $pdo, array $actor, array $scope, string $leadId): array {
    $st = $pdo->prepare("SELECT * FROM leads WHERE id = ? LIMIT 1");
    $st->execute([$leadId]);
    $l = $st->fetch(PDO::FETCH_ASSOC);
    if (!$l || empty($l['sales_department_id'])) salesFail('Lead not found.', 404);
    if (!$scope['all'] && $l['sales_department_id'] !== $scope['department_id']) salesFail('Lead not found.', 404);
    if ($scope['self_only'] && (string)$l['sales_owner_id'] !== (string)$actor['id']) salesFail('Forbidden: this lead belongs to someone else.', 403);
    return $l;
}

function salesTouchLead(PDO $pdo, string $leadId, array $extra = []): void {
    $sets = ['sales_last_activity_at = ?', 'updated_at = ?']; $vals = [salesNow(), date('Y-m-d H:i:s')];
    foreach ($extra as $k => $v) { $sets[] = "$k = ?"; $vals[] = $v; }
    $vals[] = $leadId;
    $pdo->prepare("UPDATE leads SET " . implode(', ', $sets) . " WHERE id = ?")->execute($vals);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function salesPipelineAction(PDO $pdo, string $action, array $actor, array $scope, array $payload): bool {
    switch ($action) {
        case 'sales_leads_list': salesActLeadsList($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_get': salesActLeadGet($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_create': salesActLeadCreate($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_assign': salesActLeadAssign($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_stage': salesActLeadStage($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_activity': salesActLeadActivity($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_followup': salesActLeadFollowup($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_type': salesActLeadType($pdo, $actor, $scope, $payload); return true;
        case 'sales_booking_candidates': salesActBookingCandidates($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_link_booking': salesActLinkBooking($pdo, $actor, $scope, $payload); return true;
        case 'sales_lead_unlink_booking': salesActUnlinkBooking($pdo, $actor, $scope, $payload); return true;
        case 'sales_leads_import': salesActImport($pdo, $actor, $scope, $payload); return true;
        case 'sales_bookings': salesActBookings($pdo, $actor, $scope, $payload); return true;
        case 'sales_notifications': salesActNotifications($pdo, $actor, $payload); return true;
        case 'sales_dashboard': salesActDashboard($pdo, $actor, $scope, $payload); return true;
    }
    return false;
}

function salesActLeadsList(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    salesSyncLeads($pdo, $dept);
    $settings = salesDeptSettings($dept);
    $view = (string)($p['view'] ?? 'all');
    $where = ["sales_department_id = ?", "(sales_stage IS NULL OR sales_stage <> 'duplicate')"];
    $args = [$dept['id']];
    if ($scope['self_only'] || $view === 'mine') { $where[] = 'sales_owner_id = ?'; $args[] = $actor['id']; }
    if ($view === 'unassigned') { if ($scope['self_only']) salesFail('Forbidden.', 403); $where[] = "sales_owner_id IS NULL AND sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent')"; }
    if ($view === 'service') $where[] = "sales_lead_type = 'service'";
    elseif (in_array($view, ['all', 'mine', 'unassigned', 'overdue', 'followups'], true)) $where[] = "(sales_lead_type IS NULL OR sales_lead_type <> 'service')";
    if ($view === 'closed') $where[] = "sales_stage IN ('won', 'lost')";
    if (in_array($view, ['overdue', 'followups'], true) || !empty($p['open_only'])) $where[] = "sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent')";
    if ($view === 'overdue') $where[] = "sales_owner_id IS NOT NULL AND sales_first_response_at IS NULL";
    if ($view === 'followups') {
        [, $endToday] = salesIstDayRange(salesIstToday());
        $where[] = "sales_next_followup_at IS NOT NULL AND sales_next_followup_at < ?"; $args[] = $endToday;
    }
    $stage = (string)($p['stage'] ?? '');
    if ($stage !== '' && in_array($stage, WG_SALES_STAGES, true)) { $where[] = 'sales_stage = ?'; $args[] = $stage; }
    $owner = (string)($p['owner_id'] ?? '');
    if ($owner !== '' && !$scope['self_only']) { $where[] = 'sales_owner_id = ?'; $args[] = $owner; }
    $q = trim((string)($p['q'] ?? ''));
    if ($q !== '') {
        $like = '%' . strtolower(salesText($q, 60)) . '%';
        $digits = preg_replace('/\D/', '', $q);
        if (strlen($digits) >= 3) {
            $where[] = "(LOWER(name) LIKE ? OR phone LIKE ? OR LOWER(email) LIKE ? OR LOWER(service) LIKE ?)";
            array_push($args, $like, '%' . $digits . '%', $like, $like);
        } else {
            $where[] = "(LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(service) LIKE ?)";
            array_push($args, $like, $like, $like);
        }
    }
    $order = $view === 'followups' ? 'sales_next_followup_at ASC' : 'COALESCE(sales_routed_at, created_at) DESC';
    $limit = max(1, min(200, (int)($p['limit'] ?? 100)));
    $offset = max(0, (int)($p['offset'] ?? 0));
    $sql = "SELECT * FROM leads WHERE " . implode(' AND ', $where);
    $cnt = $pdo->prepare("SELECT COUNT(*) FROM leads WHERE " . implode(' AND ', $where));
    $cnt->execute($args);
    $total = (int)$cnt->fetchColumn();
    $st = $pdo->prepare("$sql ORDER BY $order LIMIT " . ($view === 'overdue' ? 500 : $limit) . " OFFSET " . ($view === 'overdue' ? 0 : $offset));
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_column($rows, 'sales_owner_id'));
    $leads = array_map(fn($l) => salesLeadOut($l, $settings, $names), $rows);
    if ($view === 'overdue') {
        $leads = array_values(array_filter($leads, fn($l) => in_array($l['response'], ['overdue', 'alert'], true)));
        $total = count($leads);
        $leads = array_slice($leads, $offset, $limit);
    }
    // stage counts for the tabs (same scope, open + closed, no filters)
    $cw = ["sales_department_id = ?", "(sales_stage IS NULL OR sales_stage <> 'duplicate')"]; $ca = [$dept['id']];
    if ($scope['self_only'] || $view === 'mine') { $cw[] = 'sales_owner_id = ?'; $ca[] = $actor['id']; }
    $cw[] = $view === 'service' ? "sales_lead_type = 'service'" : "(sales_lead_type IS NULL OR sales_lead_type <> 'service')";
    $cs = $pdo->prepare("SELECT sales_stage, COUNT(*) FROM leads WHERE " . implode(' AND ', $cw) . " GROUP BY sales_stage");
    $cs->execute($ca);
    $counts = array_fill_keys(WG_SALES_STAGES, 0);
    foreach ($cs->fetchAll(PDO::FETCH_NUM) as [$s, $n]) { $counts[$s ?: 'new'] = ($counts[$s ?: 'new'] ?? 0) + (int)$n; }
    salesJson(['success' => true, 'leads' => $leads, 'total' => $total, 'counts' => $counts, 'settings' => [
        'first_response_minutes' => (int)$settings['first_response_minutes'], 'alert_minutes' => (int)$settings['alert_minutes'],
        'work_start' => $settings['work_start'], 'work_end' => $settings['work_end']]]);
}

function salesActLeadGet(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    $dept = salesLoadDepartment($pdo, $l['sales_department_id']);
    $settings = salesDeptSettings($dept);
    $st = $pdo->prepare("SELECT * FROM sales_activities WHERE lead_id = ? ORDER BY created_at DESC, id DESC LIMIT 200");
    $st->execute([$l['id']]);
    $acts = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_merge(array_column($acts, 'user_id'), [$l['sales_owner_id']]));
    $dups = $pdo->prepare("SELECT id, source, service, created_at FROM leads WHERE sales_duplicate_of = ? ORDER BY created_at");
    $dups->execute([$l['id']]);
    $booking = null;
    if (!empty($l['sales_won_booking_id'])) {
        $b = $pdo->prepare("SELECT * FROM bookings WHERE id = ? LIMIT 1");
        $b->execute([$l['sales_won_booking_id']]);
        if ($row = $b->fetch(PDO::FETCH_ASSOC)) $booking = salesBookingOut($pdo, $row);
    }
    $members = [];
    if (!$scope['self_only']) {
        $m = $pdo->prepare("SELECT id, name, username, role, is_available FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND status = 'active' ORDER BY role, name");
        $m->execute([$l['sales_department_id']]);
        $members = array_map(fn($u) => ['id' => $u['id'], 'name' => $u['name'] ?: $u['username'], 'role' => $u['role'], 'is_available' => (int)$u['is_available'] === 1], $m->fetchAll(PDO::FETCH_ASSOC));
    } else {
        // executives may name a colleague as "assist" on a booking
        $m = $pdo->prepare("SELECT id, name, username, role FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND status = 'active' AND id <> ? ORDER BY name");
        $m->execute([$l['sales_department_id'], $actor['id']]);
        $members = array_map(fn($u) => ['id' => $u['id'], 'name' => $u['name'] ?: $u['username'], 'role' => $u['role']], $m->fetchAll(PDO::FETCH_ASSOC));
    }
    salesJson(['success' => true, 'lead' => salesLeadOut($l, $settings, $names),
        'activities' => array_map(fn($a) => ['id' => $a['id'], 'type' => $a['type'], 'outcome' => $a['outcome'], 'notes' => $a['notes'],
            'user_name' => $a['user_id'] ? ($names[$a['user_id']] ?? null) : null, 'created_at' => $a['created_at']], $acts),
        'repeat_enquiries' => $dups->fetchAll(PDO::FETCH_ASSOC), 'booking' => $booking, 'members' => $members,
        'can_manage' => !$scope['self_only']]);
}

function salesActLeadCreate(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    $name = salesText($p['name'] ?? '', 100);
    $p10 = salesPhone10($p['phone'] ?? '');
    $email = strtolower(trim((string)($p['email'] ?? '')));
    if (strlen($name) < 2) salesFail('Enter the customer name.', 400);
    if ($p10 === '' || !preg_match('/^[6-9]\d{9}$/', $p10)) salesFail('Enter a valid 10-digit mobile number.', 400);
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) salesFail('Enter a valid email address, or leave it empty.', 400);
    $source = in_array($p['source'] ?? '', WG_SALES_MANUAL_SOURCES, true) ? $p['source'] : 'Other';
    $type = ($p['lead_type'] ?? '') === 'service' ? 'service' : 'sale';
    $o = $pdo->prepare("SELECT id, name, sales_owner_id FROM leads WHERE sales_department_id = ? AND sales_phone10 = ? AND sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent') LIMIT 1");
    $o->execute([$dept['id'], $p10]);
    if (($dup = $o->fetch(PDO::FETCH_ASSOC)) && empty($p['force'])) {
        $who = $dup['sales_owner_id'] ? (salesMemberNames($pdo, [$dup['sales_owner_id']])[$dup['sales_owner_id']] ?? 'a colleague') : 'nobody yet';
        salesFail("This customer already has an open lead ({$dup['name']}), handled by $who.", 409, ['existing_lead_id' => $dup['id']]);
    }
    if (!empty($p['force']) && $scope['self_only']) salesFail('Only the Sales Head can add a second open lead for the same customer.', 403);
    $id = 'SL-' . strtoupper(bin2hex(random_bytes(5)));
    $now = salesNow(); $local = date('Y-m-d H:i:s');
    $pdo->prepare("INSERT INTO leads (id, name, phone, email, source, service, assigned_to, status, budget, notes, admin_id, created_at, updated_at,
                    sales_department_id, sales_stage, sales_lead_type, sales_routed_at, sales_phone10, pax)
                   VALUES (?, ?, ?, ?, ?, ?, 'Online Sales', 'New', ?, ?, 'admin', ?, ?, ?, 'new', ?, ?, ?, ?)")
        ->execute([$id, $name, $p10, $email, $source, salesText($p['service'] ?? '', 100), salesText($p['budget'] ?? '', 50), salesText($p['notes'] ?? '', 2000),
                   $local, $local, $dept['id'], $type, $now, $p10, salesText($p['pax'] ?? '', 20)]);
    salesLog($pdo, $id, $dept['id'], $actor['id'], 'created', null, 'Added by hand (' . $source . ')');
    $lead = ['id' => $id, 'name' => $name, 'service' => $p['service'] ?? '', 'sales_stage' => 'new'];
    $assignTo = (string)($p['assign_to'] ?? '');
    if ($scope['self_only']) $assignTo = (string)$actor['id'];
    if ($assignTo === 'auto') $assignTo = (string)(salesNextExecutive($pdo, $dept['id']) ?? '');
    if ($assignTo !== '') {
        if (!salesActiveMember($pdo, $assignTo, $dept['id'])) salesFail('Choose an active member of the team.', 400);
        salesAssignLead($pdo, $lead, $assignTo, $actor, $dept['id']);
    }
    salesJson(['success' => true, 'id' => $id]);
}

function salesActLeadAssign(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can assign leads.', 403);
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    if (!in_array($l['sales_stage'], WG_SALES_OPEN_STAGES, true)) salesFail('Only open leads can be assigned.', 400);
    $to = (string)($p['user_id'] ?? '');
    if ($to === 'auto') $to = (string)(salesNextExecutive($pdo, $l['sales_department_id']) ?? '');
    if ($to === '') salesFail('No available executive. Mark someone as available or choose a person.', 400);
    if (!salesActiveMember($pdo, $to, $l['sales_department_id'])) salesFail('Choose an active member of the team.', 400);
    if ((string)$l['sales_owner_id'] === $to) salesFail('This lead is already with that person.', 400);
    salesAssignLead($pdo, $l, $to, $actor, $l['sales_department_id']);
    salesJson(['success' => true]);
}

function salesActLeadStage(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    $to = (string)($p['stage'] ?? '');
    $from = (string)$l['sales_stage'];
    if (!in_array($to, WG_SALES_STAGES, true) || $to === 'new') salesFail('Choose a stage.', 400);
    if ($to === $from) salesFail('The lead is already at this stage.', 400);
    if ($from === 'duplicate') salesFail('This enquiry was merged into another lead.', 400);
    if (in_array($from, ['won', 'lost'], true) && $scope['self_only']) salesFail('Only the Sales Head can reopen a closed lead.', 403);
    if ($to === 'assigned' && empty($l['sales_owner_id'])) salesFail('Assign the lead to someone first.', 400);
    $extra = ['sales_stage' => $to];
    $note = salesText($p['notes'] ?? '', 500);
    if ($to === 'lost') {
        $reason = salesText($p['lost_reason'] ?? '', 200);
        if (strlen($reason) < 3) salesFail('Say why the lead was lost.', 400);
        $extra['sales_lost_reason'] = $reason; $extra['sales_closed_at'] = salesNow(); $extra['sales_next_followup_at'] = null;
    } elseif ($to === 'won') {
        $value = (float)($p['won_value'] ?? 0);
        if ($value <= 0 && empty($l['sales_won_booking_id'])) salesFail('Link the booking, or enter the sale value.', 400);
        if ($value > 0) $extra['sales_won_value'] = round($value, 2);
        $extra['sales_closed_at'] = salesNow(); $extra['status'] = 'Booked'; $extra['sales_next_followup_at'] = null; $extra['sales_lost_reason'] = null;
    } else {
        if (in_array($from, ['won', 'lost'], true)) { $extra['sales_closed_at'] = null; $extra['sales_lost_reason'] = null; }
        if ($from === 'won' && empty($l['sales_won_booking_id'])) $extra['sales_won_value'] = null;
    }
    if (in_array($to, ['contacted', 'interested', 'quote_sent', 'won'], true) && empty($l['sales_first_response_at']) && (string)$l['sales_owner_id'] === (string)$actor['id']) {
        $extra['sales_first_response_at'] = salesNow();
    }
    salesTouchLead($pdo, $l['id'], $extra);
    salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'stage', $to, 'Stage ' . $from . ' -> ' . $to . ($to === 'lost' ? ' (' . $extra['sales_lost_reason'] . ')' : '') . ($note ? ': ' . $note : ''));
    salesJson(['success' => true]);
}

function salesActLeadActivity(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    $type = (string)($p['type'] ?? '');
    if (!in_array($type, WG_SALES_ACTIVITY_TYPES, true)) salesFail('Choose what you did (call, WhatsApp, email, meeting or note).', 400);
    $outcome = (string)($p['outcome'] ?? '');
    if ($type === 'call' && !in_array($outcome, WG_SALES_CALL_OUTCOMES, true)) salesFail('Choose the call result.', 400);
    if ($type !== 'call') $outcome = in_array($outcome, ['sent', 'replied', 'done'], true) ? $outcome : 'sent';
    $notes = salesText($p['notes'] ?? '', 1000);
    if ($type === 'note' && $notes === '') salesFail('Write the note.', 400);
    $extra = [];
    $isContact = $type !== 'note';
    $isOwner = (string)$l['sales_owner_id'] === (string)$actor['id'];
    if ($isContact && $isOwner && empty($l['sales_first_response_at'])) $extra['sales_first_response_at'] = salesNow();
    $reached = in_array($type, ['whatsapp', 'email', 'meeting'], true) || ($type === 'call' && in_array($outcome, ['connected', 'callback'], true));
    if ($reached && in_array($l['sales_stage'], ['new', 'assigned'], true) && !empty($l['sales_owner_id'])) {
        $extra['sales_stage'] = 'contacted';
    }
    salesTouchLead($pdo, $l['id'], $extra);
    salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], $type, $outcome, $notes ?: null);
    if (isset($extra['sales_stage'])) salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'stage', 'contacted', 'Stage ' . $l['sales_stage'] . ' -> contacted (automatic)');
    salesJson(['success' => true, 'stage' => $extra['sales_stage'] ?? $l['sales_stage']]);
}

function salesActLeadFollowup(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    if (!in_array($l['sales_stage'], WG_SALES_OPEN_STAGES, true)) salesFail('Follow-ups are only for open leads.', 400);
    if (!empty($p['clear'])) {
        salesTouchLead($pdo, $l['id'], ['sales_next_followup_at' => null, 'sales_followup_note' => null]);
        salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'followup', 'cleared', 'Follow-up removed');
        salesJson(['success' => true]);
    }
    $at = salesIstInputToUtc($p['at'] ?? '');
    if (!$at) salesFail('Choose the follow-up date and time.', 400);
    if ($at < gmdate('Y-m-d H:i:s', time() - 300)) salesFail('The follow-up time is in the past.', 400);
    $note = salesText($p['note'] ?? '', 250);
    salesTouchLead($pdo, $l['id'], ['sales_next_followup_at' => $at, 'sales_followup_note' => $note ?: null]);
    $ist = salesUtcToIst($at);
    salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'followup', 'set', 'Follow-up ' . ($ist ? $ist->format('d M Y, h:i A') : $at) . ($note ? ': ' . $note : ''));
    salesJson(['success' => true]);
}

function salesActLeadType(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    $type = ($p['lead_type'] ?? '') === 'service' ? 'service' : 'sale';
    salesTouchLead($pdo, $l['id'], ['sales_lead_type' => $type]);
    salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'note', null, $type === 'service' ? 'Marked as a customer service request' : 'Marked as a sales lead');
    salesJson(['success' => true]);
}

// ---------------------------------------------------------------------------
// Bookings credit
// ---------------------------------------------------------------------------

function salesBookingOut(PDO $pdo, array $b, array $names = []): array {
    $ids = array_filter([$b['sold_by_user_id'] ?? '', $b['assist_user_id'] ?? '']);
    $names = $names + salesMemberNames($pdo, array_values(array_diff($ids, array_keys($names))));
    return [
        'id' => $b['id'], 'customer' => $b['name'], 'phone' => $b['phone'], 'type' => $b['type'],
        'item' => $b['package_name'] ?: ($b['hotel_name'] ?: ($b['vehicle_name'] ?: $b['item_name'])),
        'created_at' => $b['created_at'], 'status' => $b['status'], 'payment_status' => $b['payment_status'],
        'total_amount' => (float)($b['total_amount'] ?? 0), 'revenue' => salesBookingRevenue($b), 'cancelled' => salesBookingCancelled($b),
        'lead_id' => $b['lead_id'] ?? null,
        'sold_by_id' => $b['sold_by_user_id'] ?? null, 'sold_by_name' => !empty($b['sold_by_user_id']) ? ($names[$b['sold_by_user_id']] ?? null) : null,
        'assist_id' => $b['assist_user_id'] ?? null, 'assist_name' => !empty($b['assist_user_id']) ? ($names[$b['assist_user_id']] ?? null) : null,
    ];
}

/** Bookings that may belong to this lead: same mobile number (head / admin may also look up a booking id). */
function salesActBookingCandidates(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['lead_id'] ?? ''));
    $rows = [];
    $p10 = salesPhone10($l['phone'] ?? '');
    if ($p10 !== '') {
        // phones are saved in many formats (+91 98765 43210, 098765-43210 ...): narrow by the last 4 digits,
        // then compare the 10-digit numbers
        $st = $pdo->prepare("SELECT * FROM bookings WHERE phone LIKE ? ORDER BY created_at DESC LIMIT 1000");
        $st->execute(['%' . substr($p10, -4)]);
        $rows = array_slice(array_values(array_filter($st->fetchAll(PDO::FETCH_ASSOC), fn($b) => salesPhone10($b['phone'] ?? '') === $p10)), 0, 20);
    }
    $bid = trim((string)($p['booking_id'] ?? ''));
    if ($bid !== '' && !$scope['self_only']) {
        $st = $pdo->prepare("SELECT * FROM bookings WHERE id = ? LIMIT 1");
        $st->execute([$bid]);
        if (($b = $st->fetch(PDO::FETCH_ASSOC)) && !in_array($b['id'], array_column($rows, 'id'), true)) array_unshift($rows, $b);
    }
    salesJson(['success' => true, 'bookings' => array_map(fn($b) => salesBookingOut($pdo, $b), $rows)]);
}

function salesActLinkBooking(PDO $pdo, array $actor, array $scope, array $p): void {
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['lead_id'] ?? ''));
    if ($l['sales_stage'] === 'lost' || $l['sales_stage'] === 'duplicate') salesFail('Reopen the lead first.', 400);
    $st = $pdo->prepare("SELECT * FROM bookings WHERE id = ? LIMIT 1");
    $st->execute([trim((string)($p['booking_id'] ?? ''))]);
    $b = $st->fetch(PDO::FETCH_ASSOC);
    if (!$b) salesFail('Booking not found.', 404);
    $manager = !$scope['self_only'];
    if (!$manager && salesPhone10($b['phone'] ?? '') !== salesPhone10($l['phone'] ?? '')) salesFail('This booking has a different mobile number. Ask your Sales Head to link it.', 403);
    $seller = (string)($l['sales_owner_id'] ?: $actor['id']);
    if (!salesActiveMember($pdo, $seller, $l['sales_department_id'])) $seller = (string)$actor['id'];
    if (!empty($b['sold_by_user_id']) && $b['sold_by_user_id'] !== $seller && !$manager) salesFail('This booking is already credited to someone else. Ask your Sales Head.', 409);
    if (!empty($b['lead_id']) && $b['lead_id'] !== $l['id'] && !$manager) salesFail('This booking is already linked to another lead.', 409);
    $assist = trim((string)($p['assist_user_id'] ?? ''));
    if ($assist !== '') {
        if ($assist === $seller) salesFail('The helper must be a different person from the seller.', 400);
        if (!salesActiveMember($pdo, $assist, $l['sales_department_id'])) salesFail('The helper must be an active member of the team.', 400);
    }
    $prev = $b['sold_by_user_id'] ?? null;
    $pdo->beginTransaction();
    try {
        // the booking moves away from another lead: that lead is no longer won by it
        if (!empty($b['lead_id']) && $b['lead_id'] !== $l['id']) {
            $old = $pdo->prepare("UPDATE leads SET sales_won_booking_id = NULL, sales_won_value = NULL, sales_stage = 'quote_sent', sales_closed_at = NULL WHERE id = ? AND sales_won_booking_id = ?");
            $old->execute([$b['lead_id'], $b['id']]);
            if ($old->rowCount() === 1) salesLog($pdo, $b['lead_id'], $l['sales_department_id'], $actor['id'], 'booking', 'unlinked', 'Booking ' . $b['id'] . ' moved to lead ' . $l['id'] . '; this lead reopened');
        }
        // this lead had a different booking before: that booking loses the credit
        if (!empty($l['sales_won_booking_id']) && $l['sales_won_booking_id'] !== $b['id']) {
            $pdo->prepare("UPDATE bookings SET lead_id = NULL, sold_by_user_id = NULL, assist_user_id = NULL WHERE id = ? AND lead_id = ?")->execute([$l['sales_won_booking_id'], $l['id']]);
        }
        $pdo->prepare("UPDATE bookings SET lead_id = ?, sold_by_user_id = ?, assist_user_id = ? WHERE id = ?")->execute([$l['id'], $seller, $assist ?: null, $b['id']]);
        $extra = ['sales_won_booking_id' => $b['id'], 'sales_won_value' => round((float)($b['total_amount'] ?? 0), 2), 'sales_stage' => 'won',
                  'sales_closed_at' => salesNow(), 'status' => 'Booked', 'sales_next_followup_at' => null, 'sales_lost_reason' => null];
        if (empty($l['sales_first_response_at']) && (string)$l['sales_owner_id'] === (string)$actor['id']) $extra['sales_first_response_at'] = salesNow();
        salesTouchLead($pdo, $l['id'], $extra);
        $names = salesMemberNames($pdo, [$seller, $assist]);
        salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'booking', 'linked', 'Booking ' . $b['id'] . ' linked: sold by ' . ($names[$seller] ?? $seller)
            . ($assist ? ', helped by ' . ($names[$assist] ?? $assist) : '') . ($prev && $prev !== $seller ? ' (credit moved from ' . (salesMemberNames($pdo, [$prev])[$prev] ?? $prev) . ')' : ''));
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('WOWGOA sales link booking: ' . $e->getMessage());
        salesFail('Could not link the booking. Nothing was saved.', 500);
    }
    salesJson(['success' => true]);
}

function salesActUnlinkBooking(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can remove a booking credit.', 403);
    $l = salesLoadLeadFor($pdo, $actor, $scope, (string)($p['lead_id'] ?? ''));
    if (empty($l['sales_won_booking_id'])) salesFail('No booking is linked.', 400);
    $pdo->prepare("UPDATE bookings SET lead_id = NULL, sold_by_user_id = NULL, assist_user_id = NULL WHERE id = ? AND lead_id = ?")->execute([$l['sales_won_booking_id'], $l['id']]);
    salesTouchLead($pdo, $l['id'], ['sales_won_booking_id' => null, 'sales_won_value' => null, 'sales_stage' => 'quote_sent', 'sales_closed_at' => null]);
    salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'booking', 'unlinked', 'Booking ' . $l['sales_won_booking_id'] . ' credit removed; lead reopened');
    salesJson(['success' => true]);
}

/** Credited bookings: executive = sold or helped; head / admin = whole team. */
function salesActBookings(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    $from = salesValidYmd($p['from'] ?? '') ?? (new DateTimeImmutable('first day of this month', salesTz()))->format('Y-m-d');
    $to = salesValidYmd($p['to'] ?? '') ?? salesIstToday();
    [$fromUtc] = salesIstDayRange($from); [, $toUtc] = salesIstDayRange($to);
    // bookings.created_at uses the server clock (date()); compare on the same clock
    $fromLocal = date('Y-m-d H:i:s', strtotime($fromUtc . ' UTC')); $toLocal = date('Y-m-d H:i:s', strtotime($toUtc . ' UTC'));
    $members = $pdo->prepare("SELECT id FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive')");
    $members->execute([$dept['id']]);
    $ids = $members->fetchAll(PDO::FETCH_COLUMN);
    if ($scope['self_only'] || ($p['view'] ?? '') === 'mine') $ids = [(string)$actor['id']];
    if (!$ids) salesJson(['success' => true, 'bookings' => [], 'totals' => ['count' => 0, 'value' => 0, 'revenue' => 0]]);
    $in = implode(',', array_fill(0, count($ids), '?'));
    $st = $pdo->prepare("SELECT * FROM bookings WHERE (sold_by_user_id IN ($in) OR assist_user_id IN ($in)) AND created_at >= ? AND created_at < ? ORDER BY created_at DESC LIMIT 500");
    $st->execute(array_merge($ids, $ids, [$fromLocal, $toLocal]));
    $out = []; $count = 0; $value = 0; $rev = 0;
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
        $o = salesBookingOut($pdo, $b);
        $o['role'] = in_array((string)$b['sold_by_user_id'], $ids, true) ? 'sold' : 'assist';
        $out[] = $o;
        if (!$o['cancelled'] && $o['role'] === 'sold') { $count++; $value += $o['total_amount']; $rev += $o['revenue']; }
    }
    salesJson(['success' => true, 'from' => $from, 'to' => $to, 'bookings' => $out, 'totals' => ['count' => $count, 'value' => round($value, 2), 'revenue' => round($rev, 2)]]);
}

// ---------------------------------------------------------------------------
// CSV import (Sales Head / Admin)
// ---------------------------------------------------------------------------

function salesActImport(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can import leads.', 403);
    $dept = salesActorDept($pdo, $scope, $p);
    $rows = is_array($p['rows'] ?? null) ? $p['rows'] : [];
    if (!$rows) salesFail('The file has no rows.', 400);
    if (count($rows) > 500) salesFail('At most 500 rows per import.', 400);
    $auto = ($p['assign'] ?? '') === 'auto';
    $added = 0; $dupes = 0; $errors = [];
    $seen = [];
    foreach ($rows as $i => $r) {
        $n = $i + 2; // header is line 1
        if (!is_array($r)) { $errors[] = "Line $n: not readable"; continue; }
        $name = salesText($r['name'] ?? '', 100);
        $p10 = salesPhone10($r['phone'] ?? '');
        if (strlen($name) < 2 || !preg_match('/^[6-9]\d{9}$/', $p10)) { $errors[] = "Line $n: name or mobile missing / wrong"; continue; }
        if (isset($seen[$p10])) { $dupes++; continue; }
        $seen[$p10] = 1;
        $o = $pdo->prepare("SELECT id FROM leads WHERE sales_department_id = ? AND sales_phone10 = ? AND sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent') LIMIT 1");
        $o->execute([$dept['id'], $p10]);
        if ($o->fetchColumn()) { $dupes++; continue; }
        $email = strtolower(trim((string)($r['email'] ?? '')));
        if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) $email = '';
        $id = 'SL-' . strtoupper(bin2hex(random_bytes(5)));
        $now = salesNow(); $local = date('Y-m-d H:i:s');
        $source = salesText($r['source'] ?? '', 50) ?: 'CSV import';
        $pdo->prepare("INSERT INTO leads (id, name, phone, email, source, service, assigned_to, status, notes, admin_id, created_at, updated_at,
                        sales_department_id, sales_stage, sales_lead_type, sales_routed_at, sales_phone10)
                       VALUES (?, ?, ?, ?, ?, ?, 'Online Sales', 'New', ?, 'admin', ?, ?, ?, 'new', 'sale', ?, ?)")
            ->execute([$id, $name, $p10, $email, $source, salesText($r['service'] ?? '', 100), salesText($r['notes'] ?? '', 1000), $local, $local, $dept['id'], $now, $p10]);
        salesLog($pdo, $id, $dept['id'], $actor['id'], 'created', null, 'Imported from a file');
        if ($auto && ($to = salesNextExecutive($pdo, $dept['id']))) salesAssignLead($pdo, ['id' => $id, 'name' => $name, 'service' => $r['service'] ?? '', 'sales_stage' => 'new'], $to, null, $dept['id']);
        $added++;
    }
    salesAudit($pdo, $actor, 'import_leads', 'department', $dept['id'], $dept['id'], ['added' => $added, 'duplicates' => $dupes, 'errors' => count($errors)]);
    salesJson(['success' => true, 'added' => $added, 'duplicates' => $dupes, 'errors' => array_slice($errors, 0, 50)]);
}

// ---------------------------------------------------------------------------
// Notifications and dashboard
// ---------------------------------------------------------------------------

function salesActNotifications(PDO $pdo, array $actor, array $p): void {
    if (!empty($p['mark_read'])) {
        $pdo->prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND type = 'sales'")->execute([$actor['id']]);
    }
    $st = $pdo->prepare("SELECT id, title, message, is_read, created_at, reference_type, reference_id FROM notifications WHERE user_id = ? AND type = 'sales' ORDER BY id DESC LIMIT 30");
    $st->execute([$actor['id']]);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $unread = $pdo->prepare("SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = 'sales' AND is_read = 0");
    $unread->execute([$actor['id']]);
    salesJson(['success' => true, 'notifications' => $rows, 'unread' => (int)$unread->fetchColumn()]);
}

function salesActDashboard(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    salesSyncLeads($pdo, $dept);
    $settings = salesDeptSettings($dept);
    $today = salesIstToday();
    [$dayStart, $dayEnd] = salesIstDayRange($today);
    $monthStart = salesIstDayRange((new DateTimeImmutable('first day of this month', salesTz()))->format('Y-m-d'))[0];
    $self = $scope['self_only'];
    $members = $pdo->prepare("SELECT * FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND status = 'active' ORDER BY role, name");
    $members->execute([$dept['id']]);
    $members = $members->fetchAll(PDO::FETCH_ASSOC);
    $ids = $self ? [(string)$actor['id']] : array_column($members, 'id');

    $open = $pdo->prepare("SELECT * FROM leads WHERE sales_department_id = ? AND sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent')" . ($self ? " AND sales_owner_id = ?" : ""));
    $open->execute($self ? [$dept['id'], $actor['id']] : [$dept['id']]);
    $openRows = $open->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_column($openRows, 'sales_owner_id'));
    $per = [];
    foreach ($ids as $id) $per[$id] = ['open' => 0, 'waiting' => 0, 'overdue' => 0, 'won_month' => 0, 'value_month' => 0.0];
    $c = ['open' => 0, 'not_contacted' => 0, 'overdue' => 0, 'alert' => 0, 'unassigned' => 0, 'followups_today' => 0, 'followups_overdue' => 0];
    $alerts = [];
    foreach ($openRows as $l) {
        $o = salesLeadOut($l, $settings, $names);
        if (($o['lead_type'] ?? 'sale') === 'service') continue;
        $c['open']++;
        if (empty($l['sales_first_response_at']) && $l['sales_owner_id']) $c['not_contacted']++;
        if ($o['response'] === 'unassigned') $c['unassigned']++;
        if (in_array($o['response'], ['overdue', 'alert'], true)) { $c['overdue']++; if ($o['response'] === 'alert') $c['alert']++; if (count($alerts) < 10) $alerts[] = $o; }
        if ($l['sales_next_followup_at']) {
            if ($l['sales_next_followup_at'] < salesNow()) $c['followups_overdue']++;
            elseif ($l['sales_next_followup_at'] < $dayEnd) $c['followups_today']++;
        }
        if ($l['sales_owner_id'] && isset($per[$l['sales_owner_id']])) {
            $per[$l['sales_owner_id']]['open']++;
            if (in_array($o['response'], ['overdue', 'alert'], true)) $per[$l['sales_owner_id']]['overdue']++;
            if ($o['response'] === 'waiting') $per[$l['sales_owner_id']]['waiting']++;
        }
    }
    $nt = $pdo->prepare("SELECT COUNT(*) FROM leads WHERE sales_department_id = ? AND sales_stage <> 'duplicate' AND sales_routed_at >= ? AND sales_routed_at < ?" . ($self ? " AND sales_owner_id = ?" : ""));
    $nt->execute($self ? [$dept['id'], $dayStart, $dayEnd, $actor['id']] : [$dept['id'], $dayStart, $dayEnd]);
    $newToday = (int)$nt->fetchColumn();
    $won = $pdo->prepare("SELECT sales_owner_id, COUNT(*) n, SUM(COALESCE(sales_won_value, 0)) v FROM leads WHERE sales_department_id = ? AND sales_stage = 'won' AND sales_closed_at >= ?" . ($self ? " AND sales_owner_id = ?" : "") . " GROUP BY sales_owner_id");
    $won->execute($self ? [$dept['id'], $monthStart, $actor['id']] : [$dept['id'], $monthStart]);
    $wonCount = 0; $wonValue = 0.0;
    foreach ($won->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $wonCount += (int)$r['n']; $wonValue += (float)$r['v'];
        if ($r['sales_owner_id'] && isset($per[$r['sales_owner_id']])) { $per[$r['sales_owner_id']]['won_month'] = (int)$r['n']; $per[$r['sales_owner_id']]['value_month'] = round((float)$r['v'], 2); }
    }
    $in = implode(',', array_fill(0, count($ids) ?: 1, '?'));
    $acts = $pdo->prepare("SELECT type, COUNT(*) FROM sales_activities WHERE user_id IN ($in) AND created_at >= ? AND created_at < ? AND type IN ('call', 'whatsapp', 'email', 'meeting', 'note') GROUP BY type");
    $acts->execute(array_merge($ids ?: [''], [$dayStart, $dayEnd]));
    $today_acts = array_fill_keys(WG_SALES_ACTIVITY_TYPES, 0);
    foreach ($acts->fetchAll(PDO::FETCH_NUM) as [$t, $n]) $today_acts[$t] = (int)$n;
    $tasks = $pdo->prepare("SELECT COUNT(*) FROM sales_tasks WHERE department_id = ? AND status IN ('open', 'in_progress')" . ($self ? " AND assigned_to = ?" : ""));
    $tasks->execute($self ? [$dept['id'], $actor['id']] : [$dept['id']]);
    $toReview = 0; $reportsWaiting = 0;
    if (!$self) {
        $r = $pdo->prepare("SELECT COUNT(*) FROM sales_tasks WHERE department_id = ? AND status = 'done' AND (review_status IS NULL OR review_status = '') AND assigned_to <> ?");
        $r->execute([$dept['id'], $actor['id']]); $toReview = (int)$r->fetchColumn();
        $r = $pdo->prepare("SELECT COUNT(*) FROM sales_work_reports WHERE department_id = ? AND status = 'submitted' AND user_id <> ?");
        $r->execute([$dept['id'], $actor['id']]); $reportsWaiting = (int)$r->fetchColumn();
    }
    $myReport = $pdo->prepare("SELECT status FROM sales_work_reports WHERE user_id = ? AND report_date = ?");
    $myReport->execute([$actor['id'], $today]);
    $team = [];
    if (!$self) foreach ($members as $m) $team[] = ['id' => $m['id'], 'name' => $m['name'] ?: $m['username'], 'role' => $m['role'], 'is_available' => (int)$m['is_available'] === 1] + ($per[$m['id']] ?? []);
    salesJson(['success' => true, 'today' => $today, 'counts' => $c + ['new_today' => $newToday, 'won_month' => $wonCount, 'won_value_month' => round($wonValue, 2),
        'tasks_open' => (int)$tasks->fetchColumn(), 'tasks_to_review' => $toReview, 'reports_waiting' => $reportsWaiting],
        'activities_today' => $today_acts, 'alerts' => $alerts, 'team' => $team, 'my_report_today' => $myReport->fetchColumn() ?: null,
        'settings' => ['first_response_minutes' => (int)$settings['first_response_minutes'], 'alert_minutes' => (int)$settings['alert_minutes'],
                       'work_start' => $settings['work_start'], 'work_end' => $settings['work_end'], 'field_visits_enabled' => !empty($settings['field_visits_enabled'])]]);
}
