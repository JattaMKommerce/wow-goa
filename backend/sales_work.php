<?php
/**
 * WOW GOA Online Sales - team and daily work.
 *
 *   - Executives: the Sales Head adds them; by default Admin / Super Admin approves each one
 *     (setting exec_approval = 'head' makes the head's approval enough). The head deactivates,
 *     reactivates (already-approved people only), sets availability and makes sign-in passwords
 *     (random, shown once, stored only as a hash).
 *   - Tasks with a completion note and optional photo evidence; the head approves or returns them.
 *   - Field visits (off by default): selfie + GPS at check-in / check-out, only after the person's
 *     own consent. Photos are private (deny-all folder, random names) and are deleted after
 *     photo_keep_days by sales_cleanup.php.
 *   - Daily work report: filled in automatically from the day's activity; the person adds notes and
 *     submits; the head approves or returns it.
 *   - Performance, MIS and settings.
 */

const WG_SALES_VISIT_CONSENT_VERSION = '2026-12';

// ---------------------------------------------------------------------------
// Photos (private)
// ---------------------------------------------------------------------------

/** Old place (inside backend/, blocked by .htaccess). Still read, so photos saved before Part 6 keep working. */
function salesPhotoLegacyDir(): string { return __DIR__ . '/private_uploads/sales'; }

/**
 * Part 6: photos are kept OUTSIDE the public web folder: WG_PRIVATE_UPLOAD_DIR/sales if set, else <folder above the
 * web root>/wowgoa_private/sales (on the live host: ~/wowgoa_private/sales). Falls back to the old folder if those
 * cannot be created (the old folder is denied to the web by .htaccess).
 */
function salesPhotoDir(): string {
    static $dir = null;
    if ($dir !== null) return $dir;
    $env = trim((string)getenv('WG_PRIVATE_UPLOAD_DIR'));
    foreach (array_filter([$env !== '' ? rtrim($env, '/\\') . '/sales' : null, dirname(__DIR__, 2) . '/wowgoa_private/sales', salesPhotoLegacyDir()]) as $d) {
        if (!is_dir($d)) @mkdir($d, 0750, true);
        if (is_dir($d) && is_writable($d)) { $dir = $d; break; }
    }
    if ($dir === null) $dir = salesPhotoLegacyDir();
    if (!is_file($dir . '/.htaccess')) @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
    if (!is_file($dir . '/index.html')) @file_put_contents($dir . '/index.html', '');
    return $dir;
}

/** Part 6: smaller JPEG (max 1280 px, quality 70) when the GD extension is there; otherwise the photo is kept as sent. */
function salesCompressPhoto(string $bin): string {
    if (!function_exists('imagecreatefromstring') || !function_exists('imagejpeg')) return $bin;
    $im = @imagecreatefromstring($bin);
    if (!$im) return $bin;
    $w = imagesx($im); $h = imagesy($im); $max = 1280;
    if ($w > $max || $h > $max) {
        $r = min($max / $w, $max / $h);
        $nw = max(1, (int)round($w * $r)); $nh = max(1, (int)round($h * $r));
        $dst = imagecreatetruecolor($nw, $nh);
        imagecopyresampled($dst, $im, 0, 0, 0, 0, $nw, $nh, $w, $h);
        imagedestroy($im); $im = $dst;
    }
    ob_start(); imagejpeg($im, null, 70); $out = (string)ob_get_clean(); imagedestroy($im);
    return ($out !== '' && strlen($out) < strlen($bin)) ? $out : $bin;
}

/** Saves a data:image/jpeg|png;base64 photo; returns the stored name (no path), or fails. */
function salesSavePhoto($dataUrl, bool $required): ?string {
    $dataUrl = (string)$dataUrl;
    if ($dataUrl === '') { if ($required) salesFail('Take the photo first.', 400); return null; }
    if (!preg_match('#^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$#', $dataUrl, $m)) salesFail('The photo could not be read. Please take it again.', 400);
    $bin = base64_decode($m[2], true);
    if ($bin === false || strlen($bin) < 1000) salesFail('The photo could not be read. Please take it again.', 400);
    if (strlen($bin) > 3 * 1024 * 1024) salesFail('The photo is too large (over 3 MB).', 400);
    $info = @getimagesizefromstring($bin);
    if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP], true)) salesFail('Only JPEG, PNG or WebP photos are accepted.', 400);
    $name = bin2hex(random_bytes(16)) . '.img';
    $bin = salesCompressPhoto($bin);
    if (@file_put_contents(salesPhotoDir() . '/' . $name, $bin) === false) salesFail('Could not save the photo.', 500);
    return $name;
}

function salesPhotoDataUrl(?string $name): ?string {
    if (!$name || !preg_match('/^[a-f0-9]{32}\.img$/', $name)) return null;
    $file = salesPhotoDir() . '/' . $name;
    if (!is_file($file)) $file = salesPhotoLegacyDir() . '/' . $name;
    if (!is_file($file)) return null;
    $bin = file_get_contents($file);
    $info = @getimagesizefromstring($bin);
    return 'data:' . ($info['mime'] ?? 'image/jpeg') . ';base64,' . base64_encode($bin);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function salesWorkAction(PDO $pdo, string $action, array $actor, array $scope, array $payload): bool {
    switch ($action) {
        case 'sales_exec_create': salesActExecCreate($pdo, $actor, $scope, $payload); return true;
        case 'sales_exec_update': salesActExecUpdate($pdo, $actor, $scope, $payload); return true;
        case 'sales_exec_password': salesActExecPassword($pdo, $actor, $scope, $payload); return true;
        case 'sales_set_availability': salesActSetAvailability($pdo, $actor, $scope, $payload); return true;
        case 'sales_tasks_list': salesActTasksList($pdo, $actor, $scope, $payload); return true;
        case 'sales_task_create': salesActTaskCreate($pdo, $actor, $scope, $payload); return true;
        case 'sales_task_update': salesActTaskUpdate($pdo, $actor, $scope, $payload); return true;
        case 'sales_task_review': salesActTaskReview($pdo, $actor, $scope, $payload); return true;
        case 'sales_visit_status': salesActVisitStatus($pdo, $actor, $scope, $payload); return true;
        case 'sales_visit_consent': salesActVisitConsent($pdo, $actor, $scope, $payload); return true;
        case 'sales_visit_checkin': salesActVisitCheckin($pdo, $actor, $scope, $payload); return true;
        case 'sales_visit_checkout': salesActVisitCheckout($pdo, $actor, $scope, $payload); return true;
        case 'sales_visits_list': salesActVisitsList($pdo, $actor, $scope, $payload); return true;
        case 'sales_photo': salesActPhoto($pdo, $actor, $scope, $payload); return true;
        case 'sales_report_get': salesActReportGet($pdo, $actor, $scope, $payload); return true;
        case 'sales_report_submit': salesActReportSubmit($pdo, $actor, $scope, $payload); return true;
        case 'sales_reports_list': salesActReportsList($pdo, $actor, $scope, $payload); return true;
        case 'sales_report_review': salesActReportReview($pdo, $actor, $scope, $payload); return true;
        case 'sales_performance': salesActPerformance($pdo, $actor, $scope, $payload); return true;
        case 'sales_mis': salesActMis($pdo, $actor, $scope, $payload); return true;
        case 'sales_settings_get': salesActSettingsGet($pdo, $actor, $scope, $payload); return true;
        case 'sales_settings_save': salesActSettingsSave($pdo, $actor, $scope, $payload); return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Executives
// ---------------------------------------------------------------------------

/** Executive of the caller's department that the caller may manage. */
function salesManagedExec(PDO $pdo, array $actor, array $scope, string $userId): array {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can manage the team.', 403);
    $u = salesLoadUser($pdo, $userId);
    if (!$u || $u['role'] !== 'sales_executive') salesFail('Executive not found.', 404);
    if (!$scope['all'] && (string)$u['department_id'] !== (string)$scope['department_id']) salesFail('Executive not found.', 404);
    return $u;
}

function salesActExecCreate(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can add executives.', 403);
    $dept = salesActorDept($pdo, $scope, $p);
    $settings = salesDeptSettings($dept);
    $name = salesText($p['name'] ?? '', 100);
    $username = strtolower(trim((string)($p['username'] ?? '')));
    $email = strtolower(trim((string)($p['email'] ?? '')));
    $phone = salesPhone10($p['phone'] ?? '');
    if (strlen($name) < 2) salesFail('Enter the full name.', 400);
    if (!preg_match('/^[a-z0-9._-]{3,40}$/', $username)) salesFail('Username: 3 to 40 characters, letters, numbers, dot, dash or underscore.', 400);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) salesFail('Enter a valid email address.', 400);
    if (!preg_match('/^[6-9][0-9]{9}$/', $phone)) salesFail('Enter a valid 10-digit Indian mobile number.', 400);
    $st = $pdo->prepare("SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR (phone <> '' AND (phone = ? OR phone LIKE ?)) LIMIT 1");
    $st->execute([$username, $email, $phone, '%' . $phone]);
    if ($st->fetchColumn()) salesFail('An account with this username, email or mobile number already exists.', 409);
    $head = salesDepartmentHead($pdo, $dept);
    $direct = $scope['all'] || ($settings['exec_approval'] ?? 'admin') === 'head';
    $id = salesNewId('se');
    $now = salesNow();
    $temp = $direct ? wgTemporaryPassword() : null;
    $pdo->prepare("INSERT INTO users (id, username, name, email, phone, password_hash, plain_password, role, status, kyc_status, admin_id, created_at,
                     approved_at, approved_by, department_id, manager_id, is_available)
                   VALUES (?, ?, ?, ?, ?, ?, NULL, 'sales_executive', ?, ?, 'admin', ?, ?, ?, ?, ?, 1)")
        ->execute([$id, $username, $name, $email, $phone, password_hash($temp ?? bin2hex(random_bytes(24)), PASSWORD_DEFAULT),
                   $direct ? 'active' : 'pending', $direct ? 'verified' : 'pending', $now, $direct ? $now : null, $direct ? (string)$actor['id'] : null,
                   $dept['id'], $head['id'] ?? null]);
    salesAudit($pdo, $actor, $direct ? 'create_executive' : 'request_executive', 'user', $id, $dept['id'], ['username' => $username]);
    require_once __DIR__ . '/account_setup.php';
    $mail = $direct ? wgAfterAdminPasswordSet($pdo, $id, $actor, 'new_account') : ['sent' => false, 'to' => '', 'expires_at' => null]; // Part 2B
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, 'create_sales_executive', $direct ? 'success' : 'pending', $actor, 'users', $id, 'sales_executive');
    if (!$direct) {
        foreach ($pdo->query("SELECT id, role FROM users WHERE role IN ('superadmin', 'super_admin', 'admin') AND status = 'active'")->fetchAll(PDO::FETCH_ASSOC) as $a) {
            salesNotify($pdo, $a['id'], 'Sales executive waiting for approval', "$name ($username) was added to {$dept['name']}. Approve in Online Sales.", 'user', $id, $a['role']);
        }
    }
    salesJson(['success' => true, 'user' => salesPublicUser(salesLoadUser($pdo, $id)), 'temporary_password' => $temp, 'set_link_emailed' => $mail['sent'],
        'message' => $direct ? 'Executive added. Give this temporary password to them now: it will not be shown again. ' . wgSetLinkNote($mail)
            : 'Executive added. Admin approval is needed before they can sign in; they will then get a set-password link by email.']);
}

function salesActExecUpdate(PDO $pdo, array $actor, array $scope, array $p): void {
    $u = salesManagedExec($pdo, $actor, $scope, (string)($p['user_id'] ?? ''));
    $sets = []; $vals = []; $log = [];
    if (array_key_exists('is_available', $p)) { $sets[] = 'is_available = ?'; $vals[] = !empty($p['is_available']) ? 1 : 0; $log[] = !empty($p['is_available']) ? 'available' : 'not available'; }
    if (isset($p['name'])) { $n = salesText($p['name'], 100); if (strlen($n) < 2) salesFail('Enter the full name.', 400); $sets[] = 'name = ?'; $vals[] = $n; $log[] = 'name'; }
    $status = (string)($p['status'] ?? '');
    $reassigned = 0;
    if ($status !== '') {
        $cur = strtolower((string)$u['status']);
        if ($status === 'inactive') {
            if ($cur !== 'active') salesFail('Only an active executive can be deactivated.', 400);
            $sets[] = 'status = ?'; $vals[] = 'inactive'; $log[] = 'deactivated';
        } elseif ($status === 'active') {
            if ($cur === 'pending' || $cur === 'rejected' || empty($u['approved_at'])) salesFail('This executive has not been approved yet.', 400);
            if ($cur !== 'inactive') salesFail('Only an inactive executive can be reactivated.', 400);
            $sets[] = 'status = ?'; $vals[] = 'active'; $log[] = 'reactivated';
        } else salesFail('Unknown status.', 400);
    }
    if (!$sets) salesFail('Nothing to change.', 400);
    $vals[] = $u['id'];
    $pdo->prepare("UPDATE users SET " . implode(', ', $sets) . " WHERE id = ?")->execute($vals);
    if ($status === 'inactive') {
        // their open leads go back to the pool (and to the next available executive if auto-assign is on)
        $dept = salesLoadDepartment($pdo, (string)$u['department_id']);
        $st = $pdo->prepare("SELECT * FROM leads WHERE sales_owner_id = ? AND sales_stage IN ('new', 'assigned', 'contacted', 'interested', 'quote_sent')");
        $st->execute([$u['id']]);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $l) {
            $pdo->prepare("UPDATE leads SET sales_owner_id = NULL, sales_stage = CASE WHEN sales_stage = 'assigned' THEN 'new' ELSE sales_stage END WHERE id = ?")->execute([$l['id']]);
            salesLog($pdo, $l['id'], $l['sales_department_id'], $actor['id'], 'assigned', 'released', 'Released: ' . ($u['name'] ?: $u['username']) . ' was deactivated');
            $reassigned++;
            if ($dept && !empty(salesDeptSettings($dept)['auto_assign']) && ($to = salesNextExecutive($pdo, $dept['id']))) {
                salesAssignLead($pdo, $l, $to, null, $dept['id']);
            }
        }
    }
    salesAudit($pdo, $actor, 'update_executive', 'user', $u['id'], $u['department_id'], ['changes' => $log, 'leads_released' => $reassigned]);
    salesJson(['success' => true, 'user' => salesPublicUser(salesLoadUser($pdo, $u['id'])), 'leads_released' => $reassigned]);
}

function salesActExecPassword(PDO $pdo, array $actor, array $scope, array $p): void {
    $u = salesManagedExec($pdo, $actor, $scope, (string)($p['user_id'] ?? ''));
    if (strtolower((string)$u['status']) !== 'active') salesFail('The executive must be active first.', 400);
    $temp = wgTemporaryPassword();
    $pdo->prepare("UPDATE users SET password_hash = ?, plain_password = NULL WHERE id = ?")->execute([password_hash($temp, PASSWORD_DEFAULT), $u['id']]);
    salesAudit($pdo, $actor, 'executive_password', 'user', $u['id'], $u['department_id']);
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, 'sales_exec_password', 'success', $actor, 'users', $u['id'], 'sales_executive');
    require_once __DIR__ . '/account_setup.php';
    $mail = wgAfterAdminPasswordSet($pdo, (string)$u['id'], $actor, 'reset'); // Part 2B
    salesJson(['success' => true, 'temporary_password' => $temp, 'username' => $u['username'], 'set_link_emailed' => $mail['sent'],
        'message' => 'Give this temporary password to the executive now: it will not be shown again. ' . wgSetLinkNote($mail)]);
}

function salesActSetAvailability(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['all']) salesFail('Only sales staff have availability.', 400);
    $v = !empty($p['is_available']) ? 1 : 0;
    $pdo->prepare("UPDATE users SET is_available = ? WHERE id = ?")->execute([$v, $actor['id']]);
    salesJson(['success' => true, 'is_available' => (bool)$v]);
}

// Part 2B: sales_admin_exec_approvals / sales_admin_exec_decide are answered by sales_accounts.php
// (same rules for registered executives, Heads and executives a Head added).

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

function salesTaskOut(array $t, array $names): array {
    return ['id' => $t['id'], 'title' => $t['title'], 'description' => $t['description'], 'priority' => $t['priority'], 'due_at' => $t['due_at'],
        'status' => $t['status'], 'lead_id' => $t['lead_id'], 'assigned_to' => $t['assigned_to'], 'assigned_name' => $names[$t['assigned_to']] ?? null,
        'created_by' => $t['created_by'], 'created_name' => $names[$t['created_by']] ?? null, 'completion_note' => $t['completion_note'],
        'has_evidence' => !empty($t['evidence_photo']), 'completed_at' => $t['completed_at'], 'review_status' => $t['review_status'],
        'review_note' => $t['review_note'], 'reviewed_at' => $t['reviewed_at'], 'created_at' => $t['created_at'],
        'overdue' => $t['due_at'] && in_array($t['status'], ['open', 'in_progress'], true) && $t['due_at'] < salesNow(),
        'booking_id' => $t['booking_id'] ?? null, 'progress_note' => $t['progress_note'] ?? null];
}

function salesLoadTaskFor(PDO $pdo, array $actor, array $scope, string $id): array {
    $st = $pdo->prepare("SELECT * FROM sales_tasks WHERE id = ? LIMIT 1");
    $st->execute([$id]);
    $t = $st->fetch(PDO::FETCH_ASSOC);
    if (!$t) salesFail('Task not found.', 404);
    if (!$scope['all'] && $t['department_id'] !== $scope['department_id']) salesFail('Task not found.', 404);
    if ($scope['self_only'] && $t['assigned_to'] !== $actor['id'] && $t['created_by'] !== $actor['id']) salesFail('Task not found.', 404);
    return $t;
}

function salesActTasksList(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    $view = (string)($p['view'] ?? 'mine');
    $where = ['department_id = ?']; $args = [$dept['id']];
    if ($scope['self_only'] || $view === 'mine') { $where[] = 'assigned_to = ?'; $args[] = $actor['id']; }
    if ($view === 'review') { if ($scope['self_only']) salesFail('Forbidden.', 403); $where[] = "status = 'done' AND (review_status IS NULL OR review_status = '')"; }
    $status = (string)($p['status'] ?? '');
    if ($status === 'open') $where[] = "status IN ('open', 'in_progress')";
    elseif (in_array($status, ['done', 'cancelled'], true)) { $where[] = 'status = ?'; $args[] = $status; }
    if (in_array($p['priority'] ?? '', ['low', 'normal', 'high'], true)) { $where[] = 'priority = ?'; $args[] = $p['priority']; }
    if (($p['booking_id'] ?? '') !== '' && salesColumnExists($pdo, 'sales_tasks', 'booking_id')) { $where[] = 'booking_id = ?'; $args[] = (string)$p['booking_id']; }
    $st = $pdo->prepare("SELECT * FROM sales_tasks WHERE " . implode(' AND ', $where) . " ORDER BY CASE WHEN status IN ('open', 'in_progress') THEN 0 ELSE 1 END, COALESCE(due_at, '9999') ASC, created_at DESC LIMIT 300");
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_merge(array_column($rows, 'assigned_to'), array_column($rows, 'created_by')));
    $members = [];
    if (!$scope['self_only']) {
        $m = $pdo->prepare("SELECT id, name, username FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND status = 'active' ORDER BY role, name");
        $m->execute([$dept['id']]);
        $members = array_map(fn($u) => ['id' => $u['id'], 'name' => $u['name'] ?: $u['username']], $m->fetchAll(PDO::FETCH_ASSOC));
    }
    salesJson(['success' => true, 'tasks' => array_map(fn($t) => salesTaskOut($t, $names), $rows), 'members' => $members]);
}

function salesActTaskCreate(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    $title = salesText($p['title'] ?? '', 200);
    if (strlen($title) < 3) salesFail('Write what needs to be done.', 400);
    $to = $scope['self_only'] ? (string)$actor['id'] : (trim((string)($p['assigned_to'] ?? '')) ?: (string)$actor['id']); // empty = me
    if (!salesActiveMember($pdo, $to, $dept['id'])) salesFail('Choose an active member of the team.', 400);
    $due = null;
    if (trim((string)($p['due_at'] ?? '')) !== '') { $due = salesIstInputToUtc($p['due_at']); if (!$due) salesFail('Choose a valid due date and time.', 400); }
    $prio = in_array($p['priority'] ?? '', ['low', 'normal', 'high'], true) ? $p['priority'] : 'normal';
    $leadId = trim((string)($p['lead_id'] ?? ''));
    if ($leadId !== '') salesLoadLeadFor($pdo, $actor, $scope, $leadId);
    $bookingId = trim((string)($p['booking_id'] ?? '')); // Part 5: optional link to an online booking
    $hasBookingCol = salesColumnExists($pdo, 'sales_tasks', 'booking_id');
    if ($bookingId !== '') {
        if (!$hasBookingCol) salesFail('Work tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
        require_once __DIR__ . '/sales_online.php';
        $bk = wgOnlineLoadBooking($pdo, $bookingId);
        if ($scope['self_only'] && (string)($bk['handled_by_user_id'] ?? '') !== (string)$actor['id']) salesFail('Forbidden: that booking is not yours.', 403);
    }
    $id = salesNewId('tsk'); $now = salesNow();
    $pdo->prepare("INSERT INTO sales_tasks (id, department_id, assigned_to, created_by, lead_id, title, description, priority, due_at, status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)")
        ->execute([$id, $dept['id'], $to, $actor['id'], $leadId ?: null, $title, salesText($p['description'] ?? '', 2000), $prio, $due, $now, $now]);
    if ($bookingId !== '') {
        $pdo->prepare("UPDATE sales_tasks SET booking_id = ? WHERE id = ?")->execute([$bookingId, $id]);
        require_once __DIR__ . '/booking_vendor_sends.php';
        wgBookingActivity($pdo, (string)$actor['id'], $bookingId, 'task_created', $title . ' (for ' . (salesMemberNames($pdo, [$to])[$to] ?? $to) . ')');
    }
    if ($bookingId === '') salesLog($pdo, $leadId ?: null, $dept['id'], (string)$actor['id'], 'task_created', null, $title . ' (for ' . (salesMemberNames($pdo, [$to])[$to] ?? $to) . ')');
    if ($to !== $actor['id']) salesNotify($pdo, $to, 'New task: ' . $title, 'From ' . (salesMemberNames($pdo, [$actor['id']])[$actor['id']] ?? 'your Sales Head') . '.', 'task', $id);
    salesJson(['success' => true, 'id' => $id]);
}

function salesActTaskUpdate(PDO $pdo, array $actor, array $scope, array $p): void {
    $t = salesLoadTaskFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    $isAssignee = $t['assigned_to'] === $actor['id'];
    $isManager = !$scope['self_only'] || $t['created_by'] === $actor['id'];
    $sets = []; $vals = [];
    $status = (string)($p['status'] ?? '');
    if ($status !== '') {
        if ($status === 'cancelled') {
            if (!$isManager) salesFail('Only the person who gave the task can cancel it.', 403);
            if (!in_array($t['status'], ['open', 'in_progress'], true)) salesFail('Only open tasks can be cancelled.', 400);
        } elseif (in_array($status, ['in_progress', 'done', 'open'], true)) {
            if (!$isAssignee) salesFail('Only the person doing the task can change its progress.', 403);
            if ($t['status'] === 'cancelled') salesFail('This task was cancelled.', 400);
            if ($t['status'] === 'done' && $t['review_status'] === 'approved') salesFail('This task is already approved.', 400);
        } else salesFail('Unknown status.', 400);
        if ($status === 'done') {
            $note = salesText($p['completion_note'] ?? '', 2000);
            if (strlen($note) < 3) salesFail('Write what you did (completion note).', 400);
            $photo = salesSavePhoto($p['evidence_photo'] ?? '', false);
            $sets[] = 'completion_note = ?'; $vals[] = $note;
            if ($photo) { $sets[] = 'evidence_photo = ?'; $vals[] = $photo; }
            $sets[] = 'completed_at = ?'; $vals[] = salesNow();
            $sets[] = 'review_status = ?'; $vals[] = null;
            if ($t['created_by'] !== $actor['id']) salesNotify($pdo, $t['created_by'], 'Task done: ' . $t['title'], 'Please review it.', 'task', $t['id']);
        }
        $sets[] = 'status = ?'; $vals[] = $status;
    }
    if ($isManager && $t['status'] !== 'done') {
        if (isset($p['title'])) { $x = salesText($p['title'], 200); if (strlen($x) < 3) salesFail('Write what needs to be done.', 400); $sets[] = 'title = ?'; $vals[] = $x; }
        if (isset($p['description'])) { $sets[] = 'description = ?'; $vals[] = salesText($p['description'], 2000); }
        if (isset($p['priority']) && in_array($p['priority'], ['low', 'normal', 'high'], true)) { $sets[] = 'priority = ?'; $vals[] = $p['priority']; }
        if (array_key_exists('due_at', $p)) { $d = trim((string)$p['due_at']) === '' ? null : salesIstInputToUtc($p['due_at']); if (trim((string)$p['due_at']) !== '' && !$d) salesFail('Choose a valid due date and time.', 400); $sets[] = 'due_at = ?'; $vals[] = $d; }
    }
    $progress = salesText($p['progress_note'] ?? '', 1000); // Part 5: the person doing it (or the giver) adds a note at any time
    if ($progress !== '') {
        if (!$isAssignee && !$isManager) salesFail('Only the person doing the task or its giver can add a note.', 403);
        if (!salesColumnExists($pdo, 'sales_tasks', 'progress_note')) salesFail('Work tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
        $sets[] = 'progress_note = ?'; $vals[] = $progress;
    }
    if (!$sets) salesFail('Nothing to change.', 400);
    $sets[] = 'updated_at = ?'; $vals[] = salesNow(); $vals[] = $t['id'];
    $pdo->prepare("UPDATE sales_tasks SET " . implode(', ', $sets) . " WHERE id = ?")->execute($vals);
    if ($status === 'done' && $t['lead_id']) salesLog($pdo, $t['lead_id'], $t['department_id'], $actor['id'], 'task', 'done', 'Task done: ' . $t['title']);
    // Part 5: activity log (every task change, for My Work / Team Work timelines; booking tasks also on the booking)
    $bk = (string)($t['booking_id'] ?? '');
    $what = $status === 'done' ? ['task_done', 'Task done: ' . $t['title']] : ($status !== '' ? ['task_status', 'Task ' . str_replace('_', ' ', $status) . ': ' . $t['title']] : null);
    if ($progress !== '') $what2 = ['task_note', $t['title'] . ': ' . $progress];
    foreach (array_filter([$what, $what2 ?? null]) as [$type, $txt]) {
        if ($bk !== '') { require_once __DIR__ . '/booking_vendor_sends.php'; wgBookingActivity($pdo, (string)$actor['id'], $bk, $type, $txt); }
        elseif (!($type === 'task_done' && $t['lead_id'])) salesLog($pdo, null, $t['department_id'], (string)$actor['id'], $type, null, $txt); // lead tasks are already logged above
    }
    salesJson(['success' => true]);
}

function salesActTaskReview(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head reviews tasks.', 403);
    $t = salesLoadTaskFor($pdo, $actor, $scope, (string)($p['id'] ?? ''));
    if ($t['status'] !== 'done') salesFail('Only finished tasks can be reviewed.', 400);
    if ($t['assigned_to'] === $actor['id'] && !$scope['all']) salesFail('You cannot approve your own task.', 403);
    $decision = (string)($p['decision'] ?? '');
    $note = salesText($p['note'] ?? '', 250);
    if ($decision === 'approve') {
        $pdo->prepare("UPDATE sales_tasks SET review_status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?")
            ->execute([$actor['id'], salesNow(), $note ?: null, salesNow(), $t['id']]);
    } elseif ($decision === 'return') {
        if (strlen($note) < 3) salesFail('Say what still needs to be done.', 400);
        $pdo->prepare("UPDATE sales_tasks SET status = 'in_progress', review_status = 'returned', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?")
            ->execute([$actor['id'], salesNow(), $note, salesNow(), $t['id']]);
    } else salesFail('Choose approve or return.', 400);
    salesNotify($pdo, $t['assigned_to'], ($decision === 'approve' ? 'Task approved: ' : 'Task returned: ') . $t['title'], $note ?: ($decision === 'approve' ? 'Well done.' : ''), 'task', $t['id']);
    salesJson(['success' => true]);
}

// ---------------------------------------------------------------------------
// Field visits (selfie + GPS), off by default, consent first
// ---------------------------------------------------------------------------

const WG_VISIT_OUTCOMES = ['Interested', 'Booked', 'Follow-up needed', 'Not interested', 'Vendor / hotel checked', 'Other'];

function salesVisitOut(array $v, array $names): array {
    $f = fn($x) => $x !== null && $x !== '' ? (float)$x : null;
    return ['id' => $v['id'], 'user_id' => $v['user_id'], 'user_name' => $names[$v['user_id']] ?? null, 'lead_id' => $v['lead_id'], 'purpose' => $v['purpose'],
        'booking_id' => $v['booking_id'] ?? null, 'customer_name' => $v['customer_name'] ?? null, 'vendor_id' => $v['vendor_id'] ?? null,
        'check_in_at' => $v['check_in_at'], 'check_in_lat' => $f($v['check_in_lat']), 'check_in_lng' => $f($v['check_in_lng']),
        'check_in_accuracy' => $v['check_in_accuracy'] !== null ? (int)$v['check_in_accuracy'] : null, 'check_in_address' => $v['check_in_address'] ?? null,
        'has_check_in_photo' => !empty($v['check_in_photo']), 'check_out_at' => $v['check_out_at'],
        'check_out_lat' => $f($v['check_out_lat']), 'check_out_lng' => $f($v['check_out_lng']), 'check_out_address' => $v['check_out_address'] ?? null,
        'check_out_accuracy' => $v['check_out_accuracy'] !== null ? (int)$v['check_out_accuracy'] : null, 'has_check_out_photo' => !empty($v['check_out_photo']),
        'outcome' => $v['outcome'] ?? null, 'next_step' => $v['next_step'] ?? null, 'duration_min' => isset($v['duration_min']) && $v['duration_min'] !== null ? (int)$v['duration_min'] : null,
        'suspicious' => !empty($v['suspicious_flag']), 'suspicious_reason' => $v['suspicious_reason'] ?? null, 'notes' => $v['notes']];
}

function salesVisitGps(array $p): array {
    $lat = filter_var($p['lat'] ?? null, FILTER_VALIDATE_FLOAT); $lng = filter_var($p['lng'] ?? null, FILTER_VALIDATE_FLOAT);
    if ($lat === false || $lng === false || $lat < -90 || $lat > 90 || $lng < -180 || $lng > 180 || ($lat == 0 && $lng == 0)) salesFail('Location not available. Allow location access and try again.', 400);
    $acc = (int)($p['accuracy'] ?? 0);
    return [round($lat, 7), round($lng, 7), $acc > 0 ? min($acc, 100000) : null];
}

/** Part 6: street address for a GPS point (OpenStreetMap Nominatim, 4 s). Null when it cannot be found. Off with WG_REVERSE_GEOCODE=off. */
function salesReverseGeocode(float $lat, float $lng): ?string {
    if (strtolower((string)getenv('WG_REVERSE_GEOCODE')) === 'off' || !function_exists('curl_init')) return null;
    $ch = curl_init('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=' . rawurlencode((string)$lat) . '&lon=' . rawurlencode((string)$lng));
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 4, CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_HTTPHEADER => ['User-Agent: WOWGOA-Sales/1.0', 'Accept-Language: en']]);
    $raw = curl_exec($ch);
    curl_close($ch);
    $j = is_string($raw) ? json_decode($raw, true) : null;
    $addr = is_array($j) ? trim((string)($j['display_name'] ?? '')) : '';
    return $addr !== '' ? mb_substr($addr, 0, 300) : null;
}

/**
 * Part 6: suspicious when the phone reports a mock (fake) location, the GPS is poor, or the selfie was not taken just now.
 * Returns the reasons (empty = fine).
 */
function salesVisitSuspicion(array $p, ?int $acc, array $settings): array {
    $why = [];
    if (!empty($p['mock'])) $why[] = 'Phone reported a mock (fake) location';
    $limit = (int)($settings['visit_poor_accuracy_m'] ?? 100);
    if ($acc === null) $why[] = 'GPS accuracy unknown';
    elseif ($acc > $limit) $why[] = "Poor GPS accuracy (±{$acc} m)";
    return $why;
}

/** Live-camera rule: the selfie must come from the camera screen and be taken in the last 10 minutes (server time). */
function salesVisitLivePhoto(array $p, bool $required): void {
    if (($p['photo'] ?? '') === '' && !$required) return;
    if (($p['photo_source'] ?? '') !== 'camera') salesFail('Use the live camera for the selfie. Photos from the gallery are not accepted.', 400);
    $ms = (int)($p['photo_taken_at'] ?? 0);
    if ($ms <= 0 || abs(time() - intdiv($ms, 1000)) > 600) salesFail('The selfie is too old. Take a new one now.', 400);
}

function salesVisitsDept(PDO $pdo, array $scope, array $p): array {
    $dept = salesActorDept($pdo, $scope, $p);
    return [$dept, salesDeptSettings($dept)];
}

function salesActVisitStatus(PDO $pdo, array $actor, array $scope, array $p): void {
    [$dept, $settings] = salesVisitsDept($pdo, $scope, $p);
    $c = $pdo->prepare("SELECT visits_consent_at, consent_version FROM sales_consents WHERE user_id = ?");
    $c->execute([$actor['id']]);
    $consent = $c->fetch(PDO::FETCH_ASSOC) ?: null;
    $open = $pdo->prepare("SELECT * FROM sales_visits WHERE user_id = ? AND check_out_at IS NULL ORDER BY check_in_at DESC LIMIT 1");
    $open->execute([$actor['id']]);
    $o = $open->fetch(PDO::FETCH_ASSOC);
    salesJson(['success' => true, 'enabled' => !empty($settings['field_visits_enabled']), 'consent_at' => $consent['visits_consent_at'] ?? null,
        'consent_version' => $consent['consent_version'] ?? null, 'policy_version' => WG_SALES_VISIT_CONSENT_VERSION,
        'open_visit' => $o ? salesVisitOut($o, []) : null, 'photo_keep_days' => (int)$settings['photo_keep_days'],
        'purposes' => array_values((array)$settings['visit_purposes']), 'outcomes' => WG_VISIT_OUTCOMES,
        'poor_accuracy_m' => (int)$settings['visit_poor_accuracy_m'], 'report_cutoff' => $settings['report_cutoff'],
        'server_now_ms' => (int)round(microtime(true) * 1000), 'my_name' => $actor['name'] ?: $actor['username'], 'is_staff' => !$scope['all']]);
}

function salesActVisitConsent(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['all']) salesFail('Only sales staff record visits.', 400);
    if (empty($p['agree'])) {
        $pdo->prepare("DELETE FROM sales_consents WHERE user_id = ?")->execute([$actor['id']]);
        salesAudit($pdo, $actor, 'visit_consent_withdrawn', 'user', $actor['id'], $scope['department_id']);
        salesJson(['success' => true, 'consent_at' => null]);
    }
    $pdo->prepare("DELETE FROM sales_consents WHERE user_id = ?")->execute([$actor['id']]);
    $pdo->prepare("INSERT INTO sales_consents (user_id, visits_consent_at, consent_version) VALUES (?, ?, ?)")->execute([$actor['id'], salesNow(), WG_SALES_VISIT_CONSENT_VERSION]);
    salesAudit($pdo, $actor, 'visit_consent_given', 'user', $actor['id'], $scope['department_id'], ['policy_version' => WG_SALES_VISIT_CONSENT_VERSION]);
    salesJson(['success' => true, 'consent_at' => salesNow()]);
}

function salesActVisitCheckin(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['all']) salesFail('Only sales staff record visits.', 400);
    [$dept, $settings] = salesVisitsDept($pdo, $scope, $p);
    if (empty($settings['field_visits_enabled'])) salesFail('Field visits are switched off for your department.', 403);
    $c = $pdo->prepare("SELECT visits_consent_at FROM sales_consents WHERE user_id = ?");
    $c->execute([$actor['id']]);
    if (!$c->fetchColumn()) salesFail('Please read and accept the field-visit consent first.', 403);
    $open = $pdo->prepare("SELECT id FROM sales_visits WHERE user_id = ? AND check_out_at IS NULL LIMIT 1");
    $open->execute([$actor['id']]);
    if ($open->fetchColumn()) salesFail('You are already checked in. Check out first.', 409);
    $purpose = salesText($p['purpose'] ?? '', 200);
    if (!in_array($purpose, (array)$settings['visit_purposes'], true)) salesFail('Choose the purpose of the visit.', 400);
    [$lat, $lng, $acc] = salesVisitGps($p);
    salesVisitLivePhoto($p, true);
    $leadId = trim((string)($p['lead_id'] ?? ''));
    if ($leadId !== '') salesLoadLeadFor($pdo, $actor, $scope, $leadId);
    $bookingId = trim((string)($p['booking_id'] ?? ''));
    if ($bookingId !== '') {
        require_once __DIR__ . '/sales_online.php';
        $bk = wgOnlineLoadBooking($pdo, $bookingId);
        if ($scope['self_only'] && (string)($bk['handled_by_user_id'] ?? '') !== (string)$actor['id']) salesFail('Forbidden: that booking is not yours.', 403);
    }
    $photo = salesSavePhoto($p['photo'] ?? '', true);
    $why = salesVisitSuspicion($p, $acc, $settings);
    $address = salesReverseGeocode($lat, $lng);
    $id = salesNewId('vis'); $now = salesNow();
    $pdo->prepare("INSERT INTO sales_visits (id, department_id, user_id, lead_id, purpose, check_in_at, check_in_lat, check_in_lng, check_in_accuracy, check_in_photo, created_at,
                   booking_id, customer_name, vendor_id, check_in_address, suspicious_flag, suspicious_reason, notes)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        ->execute([$id, $dept['id'], $actor['id'], $leadId ?: null, $purpose, $now, $lat, $lng, $acc, $photo, $now,
                   $bookingId ?: null, salesText($p['customer_name'] ?? '', 150) ?: null, salesText($p['vendor_id'] ?? '', 80) ?: null,
                   $address, $why ? 1 : 0, $why ? mb_substr(implode('; ', $why), 0, 200) : null, salesText($p['notes'] ?? '', 1000) ?: null]);
    if ($leadId !== '') salesLog($pdo, $leadId, $dept['id'], $actor['id'], 'meeting', 'visit', 'Field visit check-in: ' . $purpose);
    else salesLog($pdo, null, $dept['id'], $actor['id'], 'visit', 'check_in', 'Field visit check-in: ' . $purpose . ($address ? ' at ' . $address : ''));
    if ($bookingId !== '') { require_once __DIR__ . '/booking_vendor_sends.php'; wgBookingActivity($pdo, (string)$actor['id'], $bookingId, 'note', 'Field visit: ' . $purpose); }
    salesJson(['success' => true, 'id' => $id, 'check_in_at' => $now, 'address' => $address, 'suspicious' => (bool)$why, 'suspicious_reason' => $why ? implode('; ', $why) : null]);
}

function salesActVisitCheckout(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['all']) salesFail('Only sales staff record visits.', 400);
    [$dept, $settings] = salesVisitsDept($pdo, $scope, $p);
    $st = $pdo->prepare("SELECT * FROM sales_visits WHERE user_id = ? AND check_out_at IS NULL ORDER BY check_in_at DESC LIMIT 1");
    $st->execute([$actor['id']]);
    $v = $st->fetch(PDO::FETCH_ASSOC);
    if (!$v) salesFail('You are not checked in. Check in at the visit first.', 409);
    if (($p['id'] ?? '') !== '' && (string)$p['id'] !== (string)$v['id']) salesFail('That visit is already closed.', 409);
    $outcome = (string)($p['outcome'] ?? '');
    if (!in_array($outcome, WG_VISIT_OUTCOMES, true)) salesFail('Choose how the visit went (outcome).', 400);
    [$lat, $lng, $acc] = salesVisitGps($p);
    salesVisitLivePhoto($p, false);
    $photo = salesSavePhoto($p['photo'] ?? '', false);
    $now = salesNow();
    $dur = max(0, intdiv(strtotime($now . ' UTC') - strtotime($v['check_in_at'] . ' UTC'), 60));
    $why = salesVisitSuspicion($p, $acc, $settings);
    $reasons = array_filter([$v['suspicious_reason'] ?? null, $why ? 'Check-out: ' . implode('; ', $why) : null]);
    $pdo->prepare("UPDATE sales_visits SET check_out_at = ?, check_out_lat = ?, check_out_lng = ?, check_out_accuracy = ?, check_out_photo = ?, notes = ?,
                   check_out_address = ?, outcome = ?, next_step = ?, duration_min = ?, suspicious_flag = ?, suspicious_reason = ? WHERE id = ?")
        ->execute([$now, $lat, $lng, $acc, $photo, salesText($p['notes'] ?? '', 1000) ?: $v['notes'], salesReverseGeocode($lat, $lng), $outcome,
                   salesText($p['next_step'] ?? '', 300) ?: null, $dur, ($v['suspicious_flag'] || $why) ? 1 : 0, $reasons ? mb_substr(implode('; ', $reasons), 0, 200) : null, $v['id']]);
    salesLog($pdo, $v['lead_id'] ?: null, $dept['id'], $actor['id'], 'visit', 'check_out', 'Field visit check-out: ' . $outcome . " ($dur min)");
    salesJson(['success' => true, 'duration_min' => $dur]);
}

function salesActVisitsList(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    $date = salesValidYmd($p['date'] ?? '') ?? salesIstToday();
    [$s, $e] = salesIstDayRange($date);
    $where = ['department_id = ?', 'check_in_at >= ?', 'check_in_at < ?']; $args = [$dept['id'], $s, $e];
    if ($scope['self_only']) { $where[] = 'user_id = ?'; $args[] = $actor['id']; }
    elseif (($p['user_id'] ?? '') !== '') { $where[] = 'user_id = ?'; $args[] = (string)$p['user_id']; }
    if (!empty($p['suspicious_only'])) $where[] = 'suspicious_flag = 1';
    $st = $pdo->prepare("SELECT * FROM sales_visits WHERE " . implode(' AND ', $where) . " ORDER BY check_in_at DESC LIMIT 300");
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_column($rows, 'user_id'));
    $members = [];
    if (!$scope['self_only']) {
        $m = $pdo->prepare("SELECT id, name, username, role FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND LOWER(status) = 'active' ORDER BY role, name");
        $m->execute([$dept['id']]);
        $members = array_map(fn($u) => ['id' => $u['id'], 'name' => ($u['name'] ?: $u['username']) . ($u['role'] === 'sales_head' ? ' (Head)' : '')], $m->fetchAll(PDO::FETCH_ASSOC));
    }
    salesJson(['success' => true, 'date' => $date, 'visits' => array_map(fn($v) => salesVisitOut($v, $names), $rows), 'members' => $members]);
}

/** A private photo, only for the person, their Sales Head and Admin / Super Admin. Anyone else: 403. */
function salesActPhoto(PDO $pdo, array $actor, array $scope, array $p): void {
    $kind = (string)($p['kind'] ?? '');
    $id = (string)($p['id'] ?? '');
    if ($kind === 'task') {
        $t = salesLoadTaskFor($pdo, $actor, $scope, $id);
        $name = $t['evidence_photo'];
    } elseif ($kind === 'visit_in' || $kind === 'visit_out') {
        $st = $pdo->prepare("SELECT * FROM sales_visits WHERE id = ? LIMIT 1");
        $st->execute([$id]);
        $v = $st->fetch(PDO::FETCH_ASSOC);
        if (!$v) salesFail('Photo not found.', 404);
        if ((!$scope['all'] && $v['department_id'] !== $scope['department_id']) || ($scope['self_only'] && $v['user_id'] !== $actor['id'])) salesFail('Forbidden: this photo is not yours to see.', 403);
        $name = $kind === 'visit_in' ? $v['check_in_photo'] : $v['check_out_photo'];
    } else salesFail('Unknown photo.', 400);
    $url = salesPhotoDataUrl($name ?? null);
    if (!$url) salesFail('Photo not found (it may have been deleted after the keeping period).', 404);
    header('Cache-Control: no-store, private');
    salesJson(['success' => true, 'photo' => $url]);
}

// ---------------------------------------------------------------------------
// Daily work report (filled automatically)
// ---------------------------------------------------------------------------

function salesDaySummary(PDO $pdo, string $userId, string $date): array {
    [$s, $e] = salesIstDayRange($date);
    $sum = ['calls' => 0, 'calls_connected' => 0, 'whatsapp' => 0, 'emails' => 0, 'meetings' => 0, 'notes' => 0, 'stage_changes' => 0,
            'leads_worked' => 0, 'won' => 0, 'won_value' => 0.0, 'lost' => 0, 'tasks_done' => 0, 'visits' => 0, 'followups_set' => 0];
    $st = $pdo->prepare("SELECT type, outcome, lead_id FROM sales_activities WHERE user_id = ? AND created_at >= ? AND created_at < ?");
    $st->execute([$userId, $s, $e]);
    $leads = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $a) {
        if ($a['lead_id'] && in_array($a['type'], ['call', 'whatsapp', 'email', 'meeting', 'note', 'stage', 'followup'], true)) $leads[$a['lead_id']] = 1;
        switch ($a['type']) {
            case 'call': $sum['calls']++; if ($a['outcome'] === 'connected') $sum['calls_connected']++; break;
            case 'whatsapp': $sum['whatsapp']++; break;
            case 'email': $sum['emails']++; break;
            case 'meeting': $sum['meetings']++; break;
            case 'note': $sum['notes']++; break;
            case 'stage': $sum['stage_changes']++; if ($a['outcome'] === 'lost') $sum['lost']++; break;
            case 'followup': if ($a['outcome'] === 'set') $sum['followups_set']++; break;
        }
    }
    $sum['leads_worked'] = count($leads);
    $w = $pdo->prepare("SELECT COUNT(*), SUM(COALESCE(sales_won_value, 0)) FROM leads WHERE sales_owner_id = ? AND sales_stage = 'won' AND sales_closed_at >= ? AND sales_closed_at < ?");
    $w->execute([$userId, $s, $e]);
    [$n, $v] = $w->fetch(PDO::FETCH_NUM);
    $sum['won'] = (int)$n; $sum['won_value'] = round((float)$v, 2);
    $t = $pdo->prepare("SELECT COUNT(*) FROM sales_tasks WHERE assigned_to = ? AND status = 'done' AND completed_at >= ? AND completed_at < ?");
    $t->execute([$userId, $s, $e]); $sum['tasks_done'] = (int)$t->fetchColumn();
    $vv = $pdo->prepare("SELECT COUNT(*) FROM sales_visits WHERE user_id = ? AND check_in_at >= ? AND check_in_at < ?");
    $vv->execute([$userId, $s, $e]); $sum['visits'] = (int)$vv->fetchColumn();
    // Part 6: the day's visits in detail, open / overdue tasks and online-booking work
    $sum['visit_list'] = [];
    $vl = $pdo->prepare("SELECT check_in_at, purpose, outcome, duration_min, check_in_address, suspicious_flag FROM sales_visits WHERE user_id = ? AND check_in_at >= ? AND check_in_at < ? ORDER BY check_in_at");
    try { $vl->execute([$userId, $s, $e]); foreach ($vl->fetchAll(PDO::FETCH_ASSOC) as $x) $sum['visit_list'][] = ['at' => $x['check_in_at'], 'purpose' => $x['purpose'], 'outcome' => $x['outcome'], 'minutes' => $x['duration_min'] !== null ? (int)$x['duration_min'] : null, 'address' => $x['check_in_address'], 'suspicious' => !empty($x['suspicious_flag'])]; } catch (Throwable $ex) {}
    $to = $pdo->prepare("SELECT COUNT(*) FROM sales_tasks WHERE assigned_to = ? AND status IN ('open', 'in_progress')");
    $to->execute([$userId]); $sum['tasks_open'] = (int)$to->fetchColumn();
    $tov = $pdo->prepare("SELECT COUNT(*) FROM sales_tasks WHERE assigned_to = ? AND status IN ('open', 'in_progress') AND due_at IS NOT NULL AND due_at < ?");
    $tov->execute([$userId, salesNow()]); $sum['tasks_overdue'] = (int)$tov->fetchColumn();
    $sum['booking_actions'] = 0;
    if (salesColumnExists($pdo, 'sales_activities', 'booking_id')) {
        $ba = $pdo->prepare("SELECT COUNT(*) FROM sales_activities WHERE user_id = ? AND booking_id IS NOT NULL AND created_at >= ? AND created_at < ?");
        $ba->execute([$userId, $s, $e]); $sum['booking_actions'] = (int)$ba->fetchColumn();
    }
    return $sum;
}

function salesReportOut(array $r, array $names): array {
    return ['id' => $r['id'], 'user_id' => $r['user_id'], 'user_name' => $names[$r['user_id']] ?? null, 'report_date' => $r['report_date'],
        'summary' => json_decode((string)$r['summary_json'], true) ?: [], 'notes' => $r['notes'], 'status' => $r['status'], 'submitted_at' => $r['submitted_at'],
        'reviewed_by_name' => $r['reviewed_by'] ? ($names[$r['reviewed_by']] ?? null) : null, 'reviewed_at' => $r['reviewed_at'], 'review_note' => $r['review_note'],
        'head_comment' => $r['head_comment'] ?? null];
}

function salesActReportGet(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['all']) salesFail('Work reports are for sales staff.', 400);
    $date = salesValidYmd($p['date'] ?? '') ?? salesIstToday();
    if ($date > salesIstToday()) salesFail('That day has not come yet.', 400);
    $st = $pdo->prepare("SELECT * FROM sales_work_reports WHERE user_id = ? AND report_date = ?");
    $st->execute([$actor['id'], $date]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    $names = $r ? salesMemberNames($pdo, [$r['user_id'], $r['reviewed_by']]) : [];
    $dept = salesLoadDepartment($pdo, (string)$scope['department_id']);
    salesJson(['success' => true, 'date' => $date, 'live_summary' => salesDaySummary($pdo, (string)$actor['id'], $date), 'report' => $r ? salesReportOut($r, $names) : null,
               'report_cutoff' => salesDeptSettings($dept)['report_cutoff']]);
}

function salesActReportSubmit(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['all']) salesFail('Work reports are for sales staff.', 400);
    $date = salesValidYmd($p['date'] ?? '');
    $today = salesIstToday();
    if (!$date || $date > $today) salesFail('Choose a valid day.', 400);
    if ($date < (new DateTimeImmutable($today, salesTz()))->modify('-7 days')->format('Y-m-d')) salesFail('Reports can be sent for the last 7 days only.', 400);
    $notes = salesText($p['notes'] ?? '', 3000);
    $st = $pdo->prepare("SELECT * FROM sales_work_reports WHERE user_id = ? AND report_date = ?");
    $st->execute([$actor['id'], $date]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    if ($r && $r['status'] === 'approved') salesFail('This report is already approved.', 400);
    $draft = !empty($p['draft']); // Part 6: save remarks without sending
    if ($draft && $r && $r['status'] === 'submitted') salesFail('This report is already sent.', 400);
    $summary = json_encode(salesDaySummary($pdo, (string)$actor['id'], $date));
    $now = salesNow();
    $status = $draft ? 'draft' : 'submitted';
    if ($r) {
        $pdo->prepare("UPDATE sales_work_reports SET summary_json = ?, notes = ?, status = ?, submitted_at = ?, updated_at = ? WHERE id = ?")->execute([$summary, $notes, $status, $draft ? null : $now, $now, $r['id']]);
        $id = $r['id'];
    } else {
        $id = salesNewId('rep');
        $pdo->prepare("INSERT INTO sales_work_reports (id, user_id, department_id, report_date, summary_json, notes, status, submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            ->execute([$id, $actor['id'], $scope['department_id'], $date, $summary, $notes, $status, $draft ? null : $now, $now, $now]);
    }
    if ($draft) salesJson(['success' => true, 'id' => $id, 'status' => 'draft']);
    if (salesRole($actor) === 'sales_head') { // Part 6: a Head's own report goes to the Super Admin
        foreach ($pdo->query("SELECT id FROM users WHERE role IN ('superadmin', 'super_admin') AND LOWER(COALESCE(status, 'active')) = 'active'")->fetchAll(PDO::FETCH_COLUMN) as $sa) {
            salesNotify($pdo, (string)$sa, 'Head work report: ' . ($actor['name'] ?: $actor['username']), "Report for $date is ready to review (Online Sales > Work reports).", 'report', $id, 'superadmin');
        }
    }
    if (salesRole($actor) === 'sales_executive') {
        $dept = salesLoadDepartment($pdo, (string)$scope['department_id']);
        $head = $dept ? salesDepartmentHead($pdo, $dept) : null;
        if ($head) salesNotify($pdo, $head['id'], 'Work report: ' . ($actor['name'] ?: $actor['username']), "Report for $date is ready to review.", 'report', $id);
    }
    salesJson(['success' => true, 'id' => $id]);
}

function salesActReportsList(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    if ($scope['self_only']) {
        $st = $pdo->prepare("SELECT * FROM sales_work_reports WHERE user_id = ? ORDER BY report_date DESC LIMIT 30");
        $st->execute([$actor['id']]);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        $names = salesMemberNames($pdo, array_merge(array_column($rows, 'user_id'), array_column($rows, 'reviewed_by')));
        salesJson(['success' => true, 'reports' => array_map(fn($r) => salesReportOut($r, $names), $rows)]);
    }
    $date = salesValidYmd($p['date'] ?? '') ?? salesIstToday();
    $st = $pdo->prepare("SELECT * FROM sales_work_reports WHERE department_id = ? AND report_date = ? AND status <> 'draft' ORDER BY submitted_at"); // drafts are private until sent
    $st->execute([$dept['id'], $date]);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $m = $pdo->prepare("SELECT id, name, username FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND status = 'active' ORDER BY role, name");
    $m->execute([$dept['id']]);
    $members = $m->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_merge(array_column($rows, 'user_id'), array_column($rows, 'reviewed_by'), array_column($members, 'id')));
    $sent = array_column($rows, 'user_id');
    $missing = [];
    foreach ($members as $u) if (!in_array($u['id'], $sent, true)) $missing[] = ['id' => $u['id'], 'name' => $u['name'] ?: $u['username'], 'live_summary' => salesDaySummary($pdo, $u['id'], $date)];
    salesJson(['success' => true, 'date' => $date, 'reports' => array_map(fn($r) => salesReportOut($r, $names), $rows), 'not_submitted' => $missing]);
}

function salesActReportReview(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head reviews reports.', 403);
    $st = $pdo->prepare("SELECT * FROM sales_work_reports WHERE id = ? LIMIT 1");
    $st->execute([(string)($p['id'] ?? '')]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    if (!$r || (!$scope['all'] && $r['department_id'] !== $scope['department_id'])) salesFail('Report not found.', 404);
    if ($r['user_id'] === $actor['id'] && !$scope['all']) salesFail('You cannot approve your own report.', 403);
    // A Head's own report is reviewed by the Super Admin / Admin only
    $owner = salesLoadUser($pdo, (string)$r['user_id']);
    if ($owner && $owner['role'] === 'sales_head' && !$scope['all']) salesFail("Forbidden: a Head's report is reviewed by the Super Admin.", 403);
    $decision = (string)($p['decision'] ?? '');
    if ($decision === 'return') $decision = 'clarify';
    $note = salesText($p['note'] ?? '', 500);
    if (!in_array($decision, ['approve', 'comment', 'clarify'], true)) salesFail('Choose Approve, Comment or Ask clarification.', 400);
    if ($decision !== 'comment' && $r['status'] !== 'submitted') salesFail('Only sent reports can be approved or sent back.', 400);
    if ($decision !== 'approve' && strlen($note) < 3) salesFail($decision === 'clarify' ? 'Say what needs to be clarified.' : 'Write the comment.', 400);
    $hasHc = salesColumnExists($pdo, 'sales_work_reports', 'head_comment');
    $newStatus = $decision === 'approve' ? 'approved' : ($decision === 'clarify' ? 'needs_clarification' : $r['status']);
    $pdo->prepare("UPDATE sales_work_reports SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?" . ($hasHc ? ', head_comment = ?' : '') . ", updated_at = ? WHERE id = ?")
        ->execute(array_merge([$newStatus, $actor['id'], salesNow(), mb_substr($note, 0, 250) ?: null], $hasHc ? [$note ?: ($r['head_comment'] ?? null)] : [], [salesNow(), $r['id']]));
    $label = ['approve' => 'approved', 'comment' => 'comment added', 'clarify' => 'needs clarification'][$decision];
    salesNotify($pdo, $r['user_id'], "Work report $label ({$r['report_date']})", $note, 'report', $r['id']);
    salesJson(['success' => true, 'status' => $newStatus]);
}

// ---------------------------------------------------------------------------
// Performance and MIS
// ---------------------------------------------------------------------------

function salesRange(array $p): array {
    $from = salesValidYmd($p['from'] ?? '') ?? (new DateTimeImmutable('first day of this month', salesTz()))->format('Y-m-d');
    $to = salesValidYmd($p['to'] ?? '') ?? salesIstToday();
    if ($to < $from) [$from, $to] = [$to, $from];
    [$s] = salesIstDayRange($from); [, $e] = salesIstDayRange($to);
    return [$from, $to, $s, $e];
}

function salesActPerformance(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    $settings = salesDeptSettings($dept);
    [$from, $to, $s, $e] = salesRange($p);
    $m = $pdo->prepare("SELECT id, name, username, role, status FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND status IN ('active', 'inactive') ORDER BY role, name");
    $m->execute([$dept['id']]);
    $members = $m->fetchAll(PDO::FETCH_ASSOC);
    if ($scope['self_only']) $members = array_values(array_filter($members, fn($u) => $u['id'] === $actor['id']));
    $sLocal = date('Y-m-d H:i:s', strtotime($s . ' UTC')); $eLocal = date('Y-m-d H:i:s', strtotime($e . ' UTC'));
    $rows = []; $tot = ['assigned' => 0, 'contacted' => 0, 'on_time' => 0, 'won' => 0, 'lost' => 0, 'bookings' => 0, 'value' => 0.0, 'revenue' => 0.0, 'calls' => 0, 'whatsapp' => 0];
    foreach ($members as $u) {
        $st = $pdo->prepare("SELECT sales_assigned_at, sales_first_response_at FROM leads WHERE sales_owner_id = ? AND sales_department_id = ? AND sales_assigned_at >= ? AND sales_assigned_at < ?");
        $st->execute([$u['id'], $dept['id'], $s, $e]);
        $assigned = 0; $contacted = 0; $onTime = 0; $mins = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $l) {
            $assigned++;
            if ($l['sales_first_response_at']) {
                $contacted++;
                $mm = salesBusinessMinutes((string)$l['sales_assigned_at'], (string)$l['sales_first_response_at'], $settings);
                $mins[] = $mm;
                if ($mm <= (int)$settings['first_response_minutes']) $onTime++;
            }
        }
        sort($mins);
        $median = $mins ? $mins[intdiv(count($mins), 2)] : null;
        $c = $pdo->prepare("SELECT sales_stage, COUNT(*) FROM leads WHERE sales_owner_id = ? AND sales_department_id = ? AND sales_stage IN ('won', 'lost') AND sales_closed_at >= ? AND sales_closed_at < ? GROUP BY sales_stage");
        $c->execute([$u['id'], $dept['id'], $s, $e]);
        $closed = ['won' => 0, 'lost' => 0];
        foreach ($c->fetchAll(PDO::FETCH_NUM) as [$k, $n]) $closed[$k] = (int)$n;
        $b = $pdo->prepare("SELECT * FROM bookings WHERE (sold_by_user_id = ? OR assist_user_id = ?) AND created_at >= ? AND created_at < ?");
        $b->execute([$u['id'], $u['id'], $sLocal, $eLocal]);
        $bk = 0; $val = 0.0; $rev = 0.0; $assists = 0;
        foreach ($b->fetchAll(PDO::FETCH_ASSOC) as $row) {
            if (salesBookingCancelled($row)) continue;
            if ($row['sold_by_user_id'] === $u['id']) { $bk++; $val += (float)$row['total_amount']; $rev += salesBookingRevenue($row); } else $assists++;
        }
        $a = $pdo->prepare("SELECT type, COUNT(*) FROM sales_activities WHERE user_id = ? AND created_at >= ? AND created_at < ? GROUP BY type");
        $a->execute([$u['id'], $s, $e]);
        $acts = [];
        foreach ($a->fetchAll(PDO::FETCH_NUM) as [$k, $n]) $acts[$k] = (int)$n;
        $t = $pdo->prepare("SELECT COUNT(*) FROM sales_tasks WHERE assigned_to = ? AND status = 'done' AND completed_at >= ? AND completed_at < ?");
        $t->execute([$u['id'], $s, $e]);
        $row = ['id' => $u['id'], 'name' => $u['name'] ?: $u['username'], 'role' => $u['role'], 'status' => $u['status'],
            'assigned' => $assigned, 'contacted' => $contacted, 'on_time' => $onTime, 'on_time_pct' => $contacted ? round(100 * $onTime / $contacted) : null,
            'median_response_minutes' => $median, 'won' => $closed['won'], 'lost' => $closed['lost'],
            'conversion_pct' => $assigned ? round(100 * $closed['won'] / $assigned, 1) : null,
            'bookings' => $bk, 'booking_value' => round($val, 2), 'revenue' => round($rev, 2), 'assists' => $assists,
            'calls' => $acts['call'] ?? 0, 'whatsapp' => $acts['whatsapp'] ?? 0, 'emails' => $acts['email'] ?? 0, 'meetings' => $acts['meeting'] ?? 0,
            'tasks_done' => (int)$t->fetchColumn()];
        $rows[] = $row;
        foreach (['assigned', 'contacted', 'on_time', 'won', 'lost', 'bookings', 'calls', 'whatsapp'] as $k) $tot[$k] += $row[$k];
        $tot['value'] += $row['booking_value']; $tot['revenue'] += $row['revenue'];
    }
    $tot['value'] = round($tot['value'], 2); $tot['revenue'] = round($tot['revenue'], 2);
    $tot['on_time_pct'] = $tot['contacted'] ? round(100 * $tot['on_time'] / $tot['contacted']) : null;
    $tot['conversion_pct'] = $tot['assigned'] ? round(100 * $tot['won'] / $tot['assigned'], 1) : null;
    salesJson(['success' => true, 'from' => $from, 'to' => $to, 'members' => $rows, 'totals' => $tot, 'first_response_minutes' => (int)$settings['first_response_minutes']]);
}

function salesActMis(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: MIS reports are for the Sales Head and Admin.', 403);
    $dept = salesActorDept($pdo, $scope, $p);
    $settings = salesDeptSettings($dept);
    [$from, $to, $s, $e] = salesRange($p);
    $st = $pdo->prepare("SELECT * FROM leads WHERE sales_department_id = ? AND sales_stage <> 'duplicate' AND sales_routed_at >= ? AND sales_routed_at < ?");
    $st->execute([$dept['id'], $s, $e]);
    $leads = $st->fetchAll(PDO::FETCH_ASSOC);
    $funnel = array_fill_keys(WG_SALES_STAGES, 0); $bySource = []; $byService = []; $byDay = []; $lost = []; $mins = [];
    $reach = ['contacted' => 0, 'interested' => 0, 'quote_sent' => 0, 'won' => 0];
    $order = array_flip(WG_SALES_STAGES);
    foreach ($leads as $l) {
        $stg = $l['sales_stage'] ?: 'new';
        $funnel[$stg] = ($funnel[$stg] ?? 0) + 1;
        foreach (array_keys($reach) as $k) if ($stg !== 'lost' && ($order[$stg] ?? 0) >= $order[$k]) $reach[$k]++;
        $src = $l['source'] ?: 'Unknown'; $svc = $l['service'] ?: 'Other';
        $bySource[$src] = $bySource[$src] ?? ['leads' => 0, 'won' => 0, 'value' => 0.0];
        $bySource[$src]['leads']++;
        $byService[$svc] = $byService[$svc] ?? ['leads' => 0, 'won' => 0, 'value' => 0.0];
        $byService[$svc]['leads']++;
        if ($stg === 'won') {
            $bySource[$src]['won']++; $bySource[$src]['value'] += (float)$l['sales_won_value'];
            $byService[$svc]['won']++; $byService[$svc]['value'] += (float)$l['sales_won_value'];
        }
        if ($stg === 'lost' && $l['sales_lost_reason']) { $r = strtolower(trim($l['sales_lost_reason'])); $lost[$r] = ($lost[$r] ?? 0) + 1; }
        $d = salesUtcToIst((string)$l['sales_routed_at']); $day = $d ? $d->format('Y-m-d') : substr((string)$l['created_at'], 0, 10);
        $byDay[$day] = $byDay[$day] ?? ['leads' => 0, 'won' => 0];
        $byDay[$day]['leads']++;
        if ($stg === 'won') $byDay[$day]['won']++;
        if ($l['sales_first_response_at'] && $l['sales_assigned_at']) $mins[] = salesBusinessMinutes((string)$l['sales_assigned_at'], (string)$l['sales_first_response_at'], $settings);
    }
    $dups = $pdo->prepare("SELECT COUNT(*) FROM leads WHERE sales_department_id = ? AND sales_stage = 'duplicate' AND sales_routed_at >= ? AND sales_routed_at < ?");
    $dups->execute([$dept['id'], $s, $e]);
    sort($mins);
    $target = (int)$settings['first_response_minutes'];
    ksort($byDay); arsort($lost);
    $fmt = function (array $m) { $o = []; foreach ($m as $k => $v) $o[] = ['name' => $k] + $v + ['conversion_pct' => $v['leads'] ? round(100 * ($v['won'] ?? 0) / $v['leads'], 1) : null]; usort($o, fn($a, $b) => $b['leads'] <=> $a['leads']); return $o; };
    salesJson(['success' => true, 'from' => $from, 'to' => $to, 'total_leads' => count($leads), 'repeat_enquiries_merged' => (int)$dups->fetchColumn(),
        'funnel' => $funnel, 'reached' => $reach, 'by_source' => $fmt($bySource), 'by_service' => $fmt($byService),
        'by_day' => array_map(fn($k, $v) => ['day' => $k] + $v, array_keys($byDay), $byDay),
        'lost_reasons' => array_map(fn($k, $v) => ['reason' => $k, 'count' => $v], array_keys($lost), $lost),
        'response' => ['answered' => count($mins), 'median_minutes' => $mins ? $mins[intdiv(count($mins), 2)] : null,
            'on_time_pct' => $mins ? round(100 * count(array_filter($mins, fn($x) => $x <= $target)) / count($mins)) : null, 'target_minutes' => $target]]);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function salesActSettingsGet(PDO $pdo, array $actor, array $scope, array $p): void {
    $dept = salesActorDept($pdo, $scope, $p);
    salesJson(['success' => true, 'settings' => salesDeptSettings($dept), 'leads_from' => $dept['leads_from'] ?? null,
        'can_edit' => !$scope['self_only'], 'admin_fields' => $scope['all'] ? ['exec_approval', 'field_visits_enabled', 'photo_keep_days'] : [],
        'super_fields' => salesIsSuper($actor) ? ['online_executives_enabled'] : []]);
}

function salesActSettingsSave(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can change settings.', 403);
    $dept = salesActorDept($pdo, $scope, $p);
    $cur = salesDeptSettings($dept);
    $in = is_array($p['settings'] ?? null) ? $p['settings'] : [];
    $new = $cur; $changed = [];
    $time = fn($v) => preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)$v) ? (string)$v : null;
    if (isset($in['work_start'])) { $v = $time($in['work_start']); if (!$v) salesFail('Working hours: use HH:MM.', 400); $new['work_start'] = $v; }
    if (isset($in['work_end'])) { $v = $time($in['work_end']); if (!$v) salesFail('Working hours: use HH:MM.', 400); $new['work_end'] = $v; }
    if ($new['work_end'] <= $new['work_start']) salesFail('Working hours must end after they start.', 400);
    if (isset($in['first_response_minutes'])) { $v = (int)$in['first_response_minutes']; if ($v < 1 || $v > 480) salesFail('First reply target: 1 to 480 minutes.', 400); $new['first_response_minutes'] = $v; }
    if (isset($in['alert_minutes'])) { $v = (int)$in['alert_minutes']; if ($v < 1 || $v > 1440) salesFail('Alert after: 1 to 1440 minutes.', 400); $new['alert_minutes'] = $v; }
    if ($new['alert_minutes'] < $new['first_response_minutes']) salesFail('The alert must come after the first-reply target.', 400);
    if (array_key_exists('auto_assign', $in)) $new['auto_assign'] = (bool)$in['auto_assign'];
    foreach (['exec_approval', 'field_visits_enabled', 'photo_keep_days'] as $k) {
        if (!array_key_exists($k, $in) || $in[$k] === $cur[$k]) continue;
        if (!$scope['all']) salesFail('Only Admin or Super Admin can change this setting.', 403);
        if ($k === 'exec_approval') { if (!in_array($in[$k], ['admin', 'head'], true)) salesFail('Unknown approval rule.', 400); $new[$k] = $in[$k]; }
        if ($k === 'field_visits_enabled') $new[$k] = (bool)$in[$k];
        if ($k === 'photo_keep_days') { $v = (int)$in[$k]; if ($v < 7 || $v > 365) salesFail('Keep photos: 7 to 365 days.', 400); $new[$k] = $v; }
    }
    // Part 6: report cut-off and GPS limit (Admin / Super Admin); visit purposes (Super Admin only).
    if (array_key_exists('report_cutoff', $in) && $in['report_cutoff'] !== $cur['report_cutoff']) {
        if (!$scope['all']) salesFail('Only Admin or Super Admin can change this setting.', 403);
        $v = $time($in['report_cutoff']); if (!$v) salesFail('Report cut-off: use HH:MM.', 400); $new['report_cutoff'] = $v;
    }
    if (array_key_exists('visit_poor_accuracy_m', $in) && (int)$in['visit_poor_accuracy_m'] !== (int)$cur['visit_poor_accuracy_m']) {
        if (!$scope['all']) salesFail('Only Admin or Super Admin can change this setting.', 403);
        $v = (int)$in['visit_poor_accuracy_m']; if ($v < 10 || $v > 5000) salesFail('Poor GPS limit: 10 to 5000 metres.', 400); $new['visit_poor_accuracy_m'] = $v;
    }
    if (array_key_exists('visit_purposes', $in)) {
        $list = is_array($in['visit_purposes']) ? $in['visit_purposes'] : preg_split('/[\r\n,]+/', (string)$in['visit_purposes']);
        $list = array_values(array_unique(array_filter(array_map(fn($x) => salesText($x, 60), $list), fn($x) => strlen($x) >= 2)));
        if ($list !== array_values((array)$cur['visit_purposes'])) {
            if (!salesIsSuper($actor)) salesFail('Only the Super Admin can change the visit purposes.', 403);
            if (count($list) < 1 || count($list) > 20) salesFail('Visit purposes: 1 to 20 items.', 400);
            $new['visit_purposes'] = $list;
        }
    }
    // Part 2: "Online executives enabled" - Super Admin only (not Admin, not the Head).
    if (array_key_exists('online_executives_enabled', $in) && (bool)$in['online_executives_enabled'] !== (bool)$cur['online_executives_enabled']) {
        if (!salesIsSuper($actor)) salesFail('Only the Super Admin can switch Online executives on or off.', 403);
        $new['online_executives_enabled'] = (bool)$in['online_executives_enabled'];
    }
    foreach ($new as $k => $v) if (($cur[$k] ?? null) !== $v) $changed[$k] = [$cur[$k] ?? null, $v];
    if (!$changed) salesJson(['success' => true, 'settings' => $new, 'changed' => []]);
    $pdo->prepare("UPDATE departments SET settings = ?, updated_at = ? WHERE id = ?")->execute([json_encode($new), salesNow(), $dept['id']]);
    salesAudit($pdo, $actor, 'settings', 'department', $dept['id'], $dept['id'], $changed);
    salesJson(['success' => true, 'settings' => $new, 'changed' => array_keys($changed)]);
}
