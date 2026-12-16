<?php
/**
 * WOW GOA Online Sales - Part 2B: register + approval flow. Loaded by sales_actions.php.
 *
 * Public (no session):
 *   sales_register_options              channels (Online / Offline) and the Head an executive can choose
 *   sales_register                      name, email, mobile, password, role head|executive, channel online|offline,
 *                                       head_user_id (executive). Creates a PENDING account.
 * Signed in:
 *   sales_approvals_list                Super Admin: every pending Head and executive. Head: own department's
 *                                       pending executives. Admin: executives a Head added (existing approval flow).
 *   sales_approval_decide               { user_id, decision approve|reject, reason (required to reject) }
 *                                       Head accounts: Super Admin only. Executives: their own Head or the Super Admin
 *                                       (executives a Head added: Admin or Super Admin, as before).
 *   sales_admin_accounts                Super Admin / Admin: every Online / Offline sales account
 *   sales_admin_account_status          { user_id, status active|inactive }  Super Admin only
 * The earlier actions sales_admin_exec_approvals / sales_admin_exec_decide now use the same code.
 * Every decision: users.approved_by / approved_at / rejection_reason, sales_audit_log, email to the person.
 */

require_once __DIR__ . '/account_setup.php';

const WG_SALES_CHANNELS = ['online' => 'online_sales', 'offline' => 'offline_sales'];
const WG_SALES_REGISTER_PER_HOUR = 10; // per IP address

function salesAccountsPublicAction(PDO $pdo, string $action, array $p): bool {
    switch ($action) {
        case 'sales_register_options': salesActRegisterOptions($pdo); return true;
        case 'sales_register': salesActRegister($pdo, $p); return true;
    }
    return false;
}

function salesAccountsAction(PDO $pdo, string $action, array $actor, array $scope, array $p): bool {
    switch ($action) {
        case 'sales_approvals_list': salesActApprovalsList($pdo, $actor, $scope); return true;
        case 'sales_admin_exec_approvals':
            if (!$scope['all']) salesFail('Forbidden: Admin or Super Admin only.', 403);
            salesActApprovalsList($pdo, $actor, $scope); return true;
        case 'sales_approval_decide': case 'sales_admin_exec_decide': salesActApprovalDecide($pdo, $actor, $scope, $p); return true;
        case 'sales_admin_accounts': salesActAdminAccounts($pdo, $actor, $scope); return true;
        case 'sales_admin_account_status': salesActAdminAccountStatus($pdo, $actor, $p); return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

function salesMail(string $to, string $subject, string $headline, array $lines, ?string $linkUrl = null, string $linkText = ''): bool {
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return false;
    $h = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
    $html = '<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;">'
        . '<h2 style="color:#FF6333;margin-top:0;">WOW GOA</h2><p style="color:#0f172a;font-weight:bold;">' . $h($headline) . '</p>';
    foreach ($lines as $l) $html .= '<p style="color:#334155;">' . $h($l) . '</p>';
    if ($linkUrl) $html .= '<p style="text-align:center;margin:24px 0;"><a href="' . $h($linkUrl) . '" style="background:#FF6333;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;">' . $h($linkText) . '</a></p>'
        . '<p style="color:#64748b;font-size:12px;">' . $h($linkUrl) . '</p>';
    $html .= '</div>';
    $text = $headline . "\n\n" . implode("\n\n", $lines) . ($linkUrl ? "\n\n$linkText: $linkUrl" : '');
    try {
        require_once __DIR__ . '/MailerService.php';
        $r = sendSmtpEmail($to, $subject, $html, $text);
        return is_array($r) ? !empty($r['success']) : (bool)$r;
    } catch (Throwable $e) {
        error_log('WOWGOA sales mail failed: ' . $subject);
        return false;
    }
}

function salesChannelOf(array $dept): string {
    $code = (string)($dept['code'] ?? '');
    $ch = array_search($code, WG_SALES_CHANNELS, true);
    return $ch === false ? $code : (string)$ch;
}

function salesDeptByCode(PDO $pdo, string $code): ?array {
    $st = $pdo->prepare("SELECT * FROM departments WHERE code = ? LIMIT 1");
    $st->execute([$code]);
    $d = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    return $d ?: null;
}

/** The department's head if that account is active, else null. */
function salesActiveHead(PDO $pdo, array $dept): ?array {
    $h = salesDepartmentHead($pdo, $dept);
    return ($h && strtolower((string)$h['status']) === 'active') ? $h : null;
}

// ---------------------------------------------------------------------------
// Register (public)
// ---------------------------------------------------------------------------

function salesActRegisterOptions(PDO $pdo): void {
    $out = [];
    foreach (WG_SALES_CHANNELS as $ch => $code) {
        $d = salesDeptByCode($pdo, $code);
        if (!$d) continue;
        $head = salesActiveHead($pdo, $d);
        $out[] = ['channel' => $ch, 'department' => (string)$d['name'], 'started' => (int)$d['is_active'] === 1,
            'has_head' => (bool)$head, 'heads' => $head ? [['id' => (string)$head['id'], 'name' => (string)($head['name'] ?: 'Sales Head')]] : []];
    }
    salesJson(['success' => true, 'channels' => $out,
        'password_rule' => 'At least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.']);
}

function salesRegisterRecent(PDO $pdo, string $ip): int {
    if ($ip === '' || !salesTableExists($pdo, 'account_security_audit_log')) return 0;
    $st = $pdo->prepare("SELECT COUNT(*) FROM account_security_audit_log WHERE action = 'sales_register' AND ip = ? AND created_at >= ?");
    $st->execute([$ip, gmdate('Y-m-d H:i:s', time() - 3600)]); // created_at is UTC on both engines
    return (int)$st->fetchColumn();
}

function salesActRegister(PDO $pdo, array $p): void {
    $ip = substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
    if (salesRegisterRecent($pdo, $ip) >= WG_SALES_REGISTER_PER_HOUR) salesFail('Too many registrations from this network. Please try again in an hour.', 429);

    $name = salesText($p['name'] ?? '', 100);
    $email = strtolower(trim((string)($p['email'] ?? '')));
    $phone = preg_replace('/\D/', '', (string)($p['phone'] ?? ($p['mobile'] ?? '')));
    if (strlen($phone) === 12 && strpos($phone, '91') === 0) $phone = substr($phone, 2);
    $password = (string)($p['password'] ?? '');
    $role = strtolower(trim((string)($p['role'] ?? '')));
    $channel = strtolower(trim((string)($p['channel'] ?? '')));

    if (strlen($name) < 2) salesFail('Enter your full name.', 400);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 150) salesFail('Enter a valid email address.', 400);
    if (!preg_match('/^[6-9][0-9]{9}$/', $phone)) salesFail('Enter a valid 10-digit Indian mobile number (it starts with 6, 7, 8 or 9).', 400);
    if (($problem = wgPasswordProblem($password, ['email' => $email, 'phone' => $phone])) !== null) salesFail($problem, 400);
    if (!in_array($role, ['head', 'executive'], true)) salesFail('Choose Head or Executive.', 400);
    if (!isset(WG_SALES_CHANNELS[$channel])) salesFail('Choose Online or Offline.', 400);
    $dept = salesDeptByCode($pdo, WG_SALES_CHANNELS[$channel]);
    if (!$dept) salesFail('This channel is not available.', 400);
    // Only a channel that has started takes registrations (Offline opens when the Super Admin starts it).
    if ((int)($dept['is_active'] ?? 0) !== 1) salesFail($dept['name'] . ' is not open for registration yet.', 400);

    $st = $pdo->prepare("SELECT 1 FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? LIMIT 1");
    $st->execute([$email, $email]);
    if ($st->fetchColumn()) salesFail('An account with this email already exists. Sign in, or use "Forgot password".', 409);
    $st = $pdo->prepare("SELECT 1 FROM users WHERE phone <> '' AND (phone = ? OR phone LIKE ? OR phone = ?) LIMIT 1");
    $st->execute([$phone, '%' . $phone, '+91' . $phone]);
    if ($st->fetchColumn()) salesFail('An account with this mobile number already exists.', 409);

    $head = salesActiveHead($pdo, $dept);
    $managerId = null;
    if ($role === 'head') {
        if ($head) salesFail($dept['name'] . ' already has a Head. Register as an Executive, or contact the Super Admin.', 409);
    } else {
        $chosen = trim((string)($p['head_user_id'] ?? ''));
        if (!$head) salesFail($dept['name'] . ' has no Head yet, so executives cannot register for it. Please try again later.', 400);
        if ($chosen === '' || $chosen !== (string)$head['id']) salesFail('Choose your Head.', 400);
        $managerId = (string)$head['id'];
    }

    if (function_exists('wgDbEnsureColumns')) wgDbEnsureColumns($pdo, 'users', ['signup_source' => 'VARCHAR(20) DEFAULT NULL']);
    $dbRole = $role === 'head' ? 'sales_head' : 'sales_executive';
    $id = salesNewId($role === 'head' ? 'sh' : 'se');
    $now = salesNow();
    $pdo->prepare("INSERT INTO users (id, username, name, email, phone, password_hash, plain_password, role, status, kyc_status, admin_id, created_at,
                     department_id, manager_id, is_available, signup_source)
                   VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'pending', 'pending', 'self_register', ?, ?, ?, 1, 'self_register')")
        ->execute([$id, $email, $name, $email, $phone, password_hash($password, PASSWORD_DEFAULT), $dbRole, $now, $dept['id'], $managerId]);
    $self = ['id' => $id, 'role' => $dbRole];
    salesAudit($pdo, $self, 'register_' . $role, 'user', $id, (string)$dept['id'], ['channel' => $channel, 'head' => $managerId]);
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, 'sales_register', 'pending', null, 'users', $id, $dbRole);

    // Tell whoever approves: the Super Admin for a Head, the Head for an executive (email + bell)
    $what = ($role === 'head' ? 'Head' : 'Executive') . " registration: $name ($email, $phone) for {$dept['name']}";
    $link = wgAppUrl() . ($role === 'head' ? '/superadmin' : '/sales');
    if ($role === 'head') {
        $admins = $pdo->query("SELECT id, email, role FROM users WHERE role IN ('superadmin', 'super_admin') AND status = 'active'")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($admins as $a) {
            salesNotify($pdo, $a['id'], 'New Head waiting for approval', $what, 'user', $id, $a['role']);
            salesMail((string)$a['email'], 'New Sales Head registration waiting for approval', 'A new Head registered and is waiting for your approval.',
                [$what . '.', 'Approve or reject it in Super Admin → Online Sales → Pending approvals.'], $link, 'Open pending approvals');
        }
    } else {
        salesNotify($pdo, (string)$head['id'], 'New executive waiting for approval', $what, 'user', $id, 'sales_head');
        salesMail((string)$head['email'], 'New executive registration waiting for your approval', 'A new executive registered under you and is waiting for approval.',
            [$what . '.', 'Approve or reject it in /sales → Pending approvals.'], $link, 'Open pending approvals');
    }
    salesJson(['success' => true, 'status' => 'pending',
        'message' => 'Registered. Your account is waiting for approval. You will get an email when it is approved.']);
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

/** Who may decide on this pending account? Returns null if allowed, else the 403 message. */
function salesApprovalDenied(PDO $pdo, array $actor, array $scope, array $u): ?string {
    $isHeadReq = $u['role'] === 'sales_head';
    $selfReg = (string)($u['signup_source'] ?? '') === 'self_register';
    if (salesIsSuper($actor)) return null;
    if ($isHeadReq) return 'Only the Super Admin can approve or reject a Head.';
    if ($scope['all']) {
        // Admin: executives that a Head added (the earlier approval flow); registrations go to the Head or Super Admin
        return $selfReg ? 'A registered executive is approved by their Head or the Super Admin.' : null;
    }
    if ($scope['self_only']) return 'Only a Head or the Super Admin can approve executives.';
    $dept = salesLoadDepartment($pdo, (string)$scope['department_id']);
    $isTheHead = $dept && (string)$dept['head_user_id'] === (string)$actor['id'];
    if (!$isTheHead || (string)$u['department_id'] !== (string)$scope['department_id']) return 'You can only approve executives of your own department.';
    if (!$selfReg) return 'You added this executive: an Admin or the Super Admin approves them.';
    return null;
}

function salesApprovalRow(PDO $pdo, array $r, array $names, ?string $denied): array {
    return [
        'id' => $r['id'], 'name' => $r['name'], 'email' => $r['email'], 'phone' => $r['phone'], 'username' => $r['username'],
        'kind' => $r['role'] === 'sales_head' ? 'head' : 'executive', 'role' => $r['role'],
        'department_id' => $r['department_id'], 'department_name' => $r['dept_name'], 'channel' => salesChannelOf(['code' => $r['dept_code']]),
        'department_started' => (int)$r['dept_active'] === 1,
        'head_name' => $r['manager_id'] ? ($names[$r['manager_id']] ?? null) : null,
        'source' => (string)($r['signup_source'] ?? '') === 'self_register' ? 'registered' : 'added_by_head',
        'requested_by' => $r['manager_id'] ? ($names[$r['manager_id']] ?? null) : null,
        'created_at' => $r['created_at'], 'can_decide' => $denied === null, 'why_not' => $denied,
    ];
}

function salesActApprovalsList(PDO $pdo, array $actor, array $scope): void {
    if ($scope['self_only']) salesFail('Forbidden: only a Head or the Super Admin sees pending approvals.', 403);
    $where = "u.status = 'pending' AND u.role IN ('sales_head', 'sales_executive')";
    $args = [];
    if (!$scope['all']) { $where .= " AND u.role = 'sales_executive' AND u.department_id = ?"; $args[] = $scope['department_id']; }
    elseif (!salesIsSuper($actor)) { $where .= " AND u.role = 'sales_executive'"; }
    $st = $pdo->prepare("SELECT u.*, d.name AS dept_name, d.code AS dept_code, d.is_active AS dept_active FROM users u
                         LEFT JOIN departments d ON d.id = u.department_id WHERE $where ORDER BY u.created_at LIMIT 500");
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_column($rows, 'manager_id'));
    $out = [];
    foreach ($rows as $r) {
        $row = salesApprovalRow($pdo, $r, $names, salesApprovalDenied($pdo, $actor, $scope, $r));
        // Admin: registrations are not theirs to decide; they only see executives a Head added
        if ($scope['all'] && !salesIsSuper($actor) && $row['source'] === 'registered') continue;
        $out[] = $row;
    }
    salesJson(['success' => true, 'pending' => $out, 'is_super' => salesIsSuper($actor)]);
}

function salesActApprovalDecide(PDO $pdo, array $actor, array $scope, array $p): void {
    $u = salesLoadUser($pdo, (string)($p['user_id'] ?? ''));
    if (!$u || !in_array($u['role'], ['sales_head', 'sales_executive'], true)) salesFail('Account not found.', 404);
    if (($why = salesApprovalDenied($pdo, $actor, $scope, $u)) !== null) {
        salesAudit($pdo, $actor, 'approval_denied', 'user', $u['id'], $u['department_id'], ['reason' => $why]);
        salesFail('Forbidden: ' . $why, 403);
    }
    if (strtolower((string)$u['status']) !== 'pending') salesFail('This account is not waiting for approval.', 400);
    $decision = (string)($p['decision'] ?? '');
    if (!in_array($decision, ['approve', 'reject'], true)) salesFail('Choose approve or reject.', 400);
    $reason = salesText($p['reason'] ?? ($p['note'] ?? ''), 255);
    if ($decision === 'reject' && strlen($reason) < 3) salesFail('Give a reason for the rejection (it is sent to the person).', 400);
    $isHead = $u['role'] === 'sales_head';
    $dept = salesLoadDepartment($pdo, (string)$u['department_id']);
    if (!$dept) salesFail('The department of this account no longer exists.', 409);
    $selfReg = (string)($u['signup_source'] ?? '') === 'self_register';
    $now = salesNow();

    if ($decision === 'approve') {
        if ((int)$dept['is_active'] !== 1) salesFail($dept['name'] . ' has not started yet. Approve this account when it starts, or reject it.', 409);
        $head = salesActiveHead($pdo, $dept);
        if ($isHead && $head) salesFail($dept['name'] . ' already has a Head (' . ($head['name'] ?: $head['username']) . '). Reject this request, or use "Change Head".', 409);
        $pdo->beginTransaction();
        try {
            $pdo->prepare("UPDATE users SET status = 'active', kyc_status = 'verified', approved_at = ?, approved_by = ?, rejection_reason = NULL, manager_id = ? WHERE id = ? AND status = 'pending'")
                ->execute([$now, (string)$actor['id'], $isHead ? null : ($head['id'] ?? $u['manager_id']), $u['id']]);
            if ($isHead) {
                $old = (string)($dept['head_user_id'] ?? '');
                $pdo->prepare("UPDATE departments SET head_user_id = ?, updated_at = ? WHERE id = ?")->execute([$u['id'], $now, $dept['id']]);
                // executives without a working head report to the new one
                $pdo->prepare("UPDATE users SET manager_id = ? WHERE department_id = ? AND role = 'sales_executive' AND (manager_id IS NULL OR manager_id = '' OR manager_id = ?)")
                    ->execute([$u['id'], $dept['id'], $old]);
                if (salesTableExists($pdo, 'sales_head_history')) {
                    $pdo->prepare("INSERT INTO sales_head_history (id, department_id, old_head_user_id, new_head_user_id, old_head_action, changed_by, changed_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
                        ->execute([salesNewId('shh'), $dept['id'], $old !== '' ? $old : null, $u['id'], null, (string)$actor['id'], $now, 'Registration approved']);
                }
            }
            salesAudit($pdo, $actor, 'approve_' . ($isHead ? 'head' : 'executive'), 'user', $u['id'], $dept['id'], ['source' => $selfReg ? 'registered' : 'added_by_head']);
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            error_log('WOWGOA sales approve failed: ' . $e->getMessage());
            salesFail('Could not approve the account. Nothing was changed.', 500);
        }
    } else {
        $pdo->prepare("UPDATE users SET status = 'rejected', rejection_reason = ?, approved_at = NULL, approved_by = ? WHERE id = ? AND status = 'pending'")
            ->execute([$reason, (string)$actor['id'], $u['id']]);
        salesAudit($pdo, $actor, 'reject_' . ($isHead ? 'head' : 'executive'), 'user', $u['id'], $dept['id'], ['reason' => $reason]);
    }
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, 'sales_' . $decision, 'success', $actor, 'users', $u['id'], $u['role']);

    // Email the person. A registered person already chose a password; someone a Head added gets a set-password link.
    $mailed = false;
    $who = $u['name'] ?: $u['username'];
    if ($decision === 'approve') {
        if ($selfReg) {
            $mailed = salesMail((string)$u['email'], 'Your WOWGOA account is approved', 'Your WOWGOA account is approved. You can log in now.',
                ["Hello $who,", 'Sign in at the Online Sales portal with your email address and the password you chose.'], wgAppUrl() . '/sales', 'Log in');
        } else {
            $mail = wgSendSetPasswordLink($pdo, salesLoadUser($pdo, $u['id']), $actor, 'approved');
            $mailed = $mail['sent'];
        }
    } else {
        $mailed = salesMail((string)$u['email'], 'Your WOWGOA account request was not approved', 'Your WOWGOA account request was not approved.',
            ["Hello $who,", "Reason: $reason", 'If you think this is a mistake, please contact WOW GOA.']);
    }
    // The Head hears about decisions on their executives made by someone else
    if (!$isHead && $u['manager_id'] && (string)$u['manager_id'] !== (string)$actor['id']) {
        salesNotify($pdo, (string)$u['manager_id'], $decision === 'approve' ? 'Executive approved' : 'Executive not approved',
            $who . ($decision === 'approve' ? ' is approved and can sign in.' : " was not approved. Reason: $reason"), 'user', $u['id']);
    }
    salesJson(['success' => true, 'status' => $decision === 'approve' ? 'active' : 'rejected', 'email_sent' => $mailed,
        'message' => ($decision === 'approve' ? "$who is approved." : "$who is rejected.") . ($mailed ? ' An email was sent to them.' : ' No email could be sent (check the email settings).')]);
}

// ---------------------------------------------------------------------------
// Super Admin: deactivate / reactivate sales accounts
// ---------------------------------------------------------------------------

function salesActAdminAccounts(PDO $pdo, array $actor, array $scope): void {
    if (!$scope['all']) salesFail('Forbidden: Admin or Super Admin only.', 403);
    $rows = $pdo->query("SELECT u.id, u.username, u.name, u.email, u.phone, u.role, u.status, u.department_id, u.manager_id, u.approved_at, u.created_at,
                                d.name AS dept_name, d.head_user_id FROM users u LEFT JOIN departments d ON d.id = u.department_id
                         WHERE u.role IN ('sales_head', 'sales_executive') AND u.status <> 'pending' ORDER BY d.name, u.role, u.name LIMIT 1000")->fetchAll(PDO::FETCH_ASSOC);
    $out = [];
    foreach ($rows as $r) {
        $out[] = ['id' => $r['id'], 'username' => $r['username'], 'name' => $r['name'], 'email' => $r['email'], 'phone' => $r['phone'],
            'role' => $r['role'], 'status' => strtolower((string)$r['status']), 'department_name' => $r['dept_name'],
            'is_current_head' => (string)$r['head_user_id'] === (string)$r['id'], 'approved_at' => $r['approved_at']];
    }
    salesJson(['success' => true, 'accounts' => $out, 'can_change_status' => salesIsSuper($actor)]);
}

function salesActAdminAccountStatus(PDO $pdo, array $actor, array $p): void {
    if (!salesIsSuper($actor)) salesFail('Forbidden: only the Super Admin can deactivate or reactivate accounts.', 403);
    $u = salesLoadUser($pdo, (string)($p['user_id'] ?? ''));
    if (!$u || !in_array($u['role'], ['sales_head', 'sales_executive'], true)) salesFail('Account not found.', 404);
    if ((string)$u['id'] === (string)$actor['id']) salesFail('You cannot change your own account here.', 403);
    $to = (string)($p['status'] ?? '');
    $cur = strtolower((string)$u['status']);
    if ($to === 'inactive') {
        if ($cur !== 'active') salesFail('Only an active account can be deactivated.', 400);
    } elseif ($to === 'active') {
        if ($cur !== 'inactive') salesFail($cur === 'pending' ? 'This account is waiting for approval: approve it instead.' : 'Only a deactivated account can be reactivated.', 400);
    } else {
        salesFail('Choose active or inactive.', 400);
    }
    $pdo->prepare("UPDATE users SET status = ? WHERE id = ?")->execute([$to, $u['id']]);
    salesAudit($pdo, $actor, $to === 'inactive' ? 'deactivate_account' : 'reactivate_account', 'user', $u['id'], $u['department_id'], ['from' => $cur]);
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, $to === 'inactive' ? 'deactivate' : 'reactivate', 'success', $actor, 'users', $u['id'], $u['role']);
    $note = '';
    if ($to === 'inactive' && $u['role'] === 'sales_head') {
        $note = ' This was a Head: new online bookings will appear under "Bookings without Head" until you reactivate them or use Change Head.';
    }
    salesJson(['success' => true, 'user' => salesPublicUser(salesLoadUser($pdo, $u['id'])),
        'message' => ($u['name'] ?: $u['username']) . ($to === 'inactive' ? ' is deactivated and cannot sign in.' : ' is active again.') . $note]);
}
