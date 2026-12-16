<?php
/**
 * WOW GOA - temporary passwords and set-password links (Online Sales Part 2B rule, all accounts).
 *
 * Rule: anyone given a temporary password (a new Head from Change Head, or any account an admin
 * creates or sets a password for) must choose their own password at the first sign-in, before they
 * can do anything else. A password is never sent by email: the person gets a set-password link
 * that works once and expires after 24 hours.
 *
 *  - users.must_change_password = 1 marks an account that still has a temporary password.
 *    Login then returns 403 status "password_change_required" with a short-lived one-time ticket
 *    instead of a session, and authenticateRequest() refuses any older session of that account.
 *  - account_setup_links keeps only a SHA-256 hash of each link / ticket (never the token itself).
 *
 * Public actions (no session): account_password_link_check { token }, account_set_password { token, new_password }.
 * Schema: created by security_migrate.php --apply, or on first use (wgAccountSetupEnsure, called
 * before the action runs, never inside an open transaction).
 */

const WG_SET_LINK_HOURS = 24;          // emailed set-password link
const WG_FIRST_LOGIN_MINUTES = 30;     // ticket handed out at a sign-in with a temporary password

/** Actions that may set a temporary password or send a link: the schema is made ready before they run. */
const WG_ACCOUNT_SETUP_ACTIONS = [
    'superadmin_reset_password', 'register_user', 'add_user', 'superadmin_create_user', 'update_user', 'superadmin_update_user',
    'save_b2b_partner', 'set_vendor_password', 'sales_admin_create_head', 'sales_admin_change_head', 'sales_exec_create',
    'sales_exec_password', 'sales_approval_decide', 'sales_admin_exec_decide', 'account_set_password', 'account_password_link_check',
];

function wgAccountSetupTableExists(PDO $pdo, string $table): bool {
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            $st = $pdo->prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?");
            $st->execute([$table]);
            return (bool)$st->fetchColumn();
        }
        $st = $pdo->prepare("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?");
        $st->execute([$table]);
        return (int)$st->fetchColumn() > 0;
    } catch (Throwable $e) {
        return false;
    }
}

function wgAccountSetupUserColumns(PDO $pdo): array {
    if (function_exists('wgDbColumns')) return wgDbColumns($pdo, 'users');
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            return array_map(static fn($c) => strtolower((string)$c['name']), $pdo->query("PRAGMA table_info(users)")->fetchAll(PDO::FETCH_ASSOC));
        }
        return array_map('strtolower', $pdo->query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'")->fetchAll(PDO::FETCH_COLUMN));
    } catch (Throwable $e) {
        return [];
    }
}

/** Dry run ($apply = false) lists what is missing; $apply = true creates it. Only adds, never removes. */
function wgAccountSetupSchemaSteps(PDO $pdo, bool $apply): array {
    $steps = [];
    $isSqlite = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
    $cols = wgAccountSetupUserColumns($pdo);
    if (in_array('must_change_password', $cols, true)) {
        $steps[] = 'ok      column users.must_change_password exists';
    } elseif ($apply) {
        $pdo->exec("ALTER TABLE users ADD COLUMN must_change_password INT NOT NULL DEFAULT 0");
        $steps[] = 'DONE    column users.must_change_password added (0 for every existing account)';
    } else {
        $steps[] = 'NEEDED  column users.must_change_password (temporary passwords must be changed at first sign-in)';
    }
    if (wgAccountSetupTableExists($pdo, 'account_setup_links')) {
        $steps[] = 'ok      table account_setup_links exists';
    } elseif ($apply) {
        $tail = $isSqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
        $pdo->exec("CREATE TABLE IF NOT EXISTS account_setup_links (
            id VARCHAR(40) PRIMARY KEY,
            user_id VARCHAR(50) NOT NULL,
            token_hash CHAR(64) NOT NULL,
            purpose VARCHAR(20) NOT NULL,
            created_by VARCHAR(50) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL,
            expires_at VARCHAR(19) NOT NULL,
            used_at VARCHAR(19) DEFAULT NULL
        )$tail");
        $pdo->exec("CREATE UNIQUE INDEX idx_account_setup_links_hash ON account_setup_links (token_hash)");
        $pdo->exec("CREATE INDEX idx_account_setup_links_user ON account_setup_links (user_id)");
        $steps[] = 'DONE    table account_setup_links created (empty)';
    } else {
        $steps[] = 'NEEDED  table account_setup_links (one-time set-password links, stored as hashes)';
    }
    return $steps;
}

function wgAccountSetupReady(PDO $pdo): bool {
    return in_array('must_change_password', wgAccountSetupUserColumns($pdo), true) && wgAccountSetupTableExists($pdo, 'account_setup_links');
}

/** Creates the column and table if missing. Call BEFORE any transaction (MySQL DDL commits implicitly). */
function wgAccountSetupEnsure(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    if ($pdo->inTransaction()) return;
    $done = true;
    if (wgAccountSetupReady($pdo)) return;
    try {
        wgAccountSetupSchemaSteps($pdo, true);
    } catch (Throwable $e) {
        error_log('WOWGOA account setup schema: ' . $e->getMessage());
    }
}

/** The public site address for links in emails: APP_URL in backend/.env, never the request's Host header. */
function wgAppUrl(): string {
    $u = trim((string)($_ENV['APP_URL'] ?? (getenv('APP_URL') ?: '')));
    if (!preg_match('~^https?://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._/-]*)?$~', $u)) $u = 'https://wowgoa.in';
    return rtrim($u, '/');
}

/** null when the password is acceptable, otherwise the reason in plain words. */
function wgPasswordProblem(string $pw, array $user = []): ?string {
    if (strlen($pw) < 10 || strlen($pw) > 128 || !preg_match('/[A-Z]/', $pw) || !preg_match('/[a-z]/', $pw)
        || !preg_match('/[0-9]/', $pw) || !preg_match('/[^A-Za-z0-9]/', $pw)) {
        return 'Use at least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.';
    }
    $low = strtolower($pw);
    foreach ([strtok(strtolower((string)($user['email'] ?? '')), '@'), strtolower((string)($user['username'] ?? '')), preg_replace('/\D/', '', (string)($user['phone'] ?? ''))] as $part) {
        $part = (string)$part;
        if (strlen($part) >= 4 && strpos($low, $part) !== false) return 'The password must not contain your name, email or mobile number.';
    }
    return null;
}

function wgMarkTemporaryPassword(PDO $pdo, string $userId): void {
    if ($userId === '' || !in_array('must_change_password', wgAccountSetupUserColumns($pdo), true)) return;
    // Customers sign in with a one-time code (OTP), never through the password step, so they are never marked:
    // a mark would lock their OTP sessions out.
    $pdo->prepare("UPDATE users SET must_change_password = 1 WHERE id = ? AND LOWER(COALESCE(role, '')) <> 'customer'")->execute([$userId]);
}

function wgClearTemporaryPassword(PDO $pdo, string $userId): void {
    if ($userId === '' || !in_array('must_change_password', wgAccountSetupUserColumns($pdo), true)) return;
    $pdo->prepare("UPDATE users SET must_change_password = 0 WHERE id = ?")->execute([$userId]);
}

/** A new one-time token for the user; older unused tokens of the same purpose stop working. Returns the token. */
function wgNewAccountToken(PDO $pdo, string $userId, string $purpose, int $seconds, ?string $createdBy): string {
    $token = bin2hex(random_bytes(32));
    $now = gmdate('Y-m-d H:i:s');
    $pdo->prepare("UPDATE account_setup_links SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL")->execute([$now, $userId, $purpose]);
    $pdo->prepare("INSERT INTO account_setup_links (id, user_id, token_hash, purpose, created_by, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)")
        ->execute(['asl_' . bin2hex(random_bytes(8)), $userId, hash('sha256', $token), $purpose, $createdBy, $now, gmdate('Y-m-d H:i:s', time() + $seconds)]);
    return $token;
}

function wgMaskEmail(string $email): string {
    if (strpos($email, '@') === false) return '';
    [$n, $d] = explode('@', $email, 2);
    return (strlen($n) > 2 ? $n[0] . str_repeat('*', strlen($n) - 2) . substr($n, -1) : $n . '***') . '@' . $d;
}

/**
 * Emails the account holder a 24-hour set-password link (never a password).
 * Returns ['sent' => bool, 'to' => masked address or '', 'expires_at' => UTC time or null].
 */
function wgSendSetPasswordLink(PDO $pdo, array $user, ?array $actor, string $why = 'new_account'): array {
    $email = trim((string)($user['email'] ?? ''));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || !wgAccountSetupTableExists($pdo, 'account_setup_links')) {
        return ['sent' => false, 'to' => '', 'expires_at' => null];
    }
    $token = wgNewAccountToken($pdo, (string)$user['id'], 'set_link', WG_SET_LINK_HOURS * 3600, isset($actor['id']) ? (string)$actor['id'] : null);
    $expires = gmdate('Y-m-d H:i:s', time() + WG_SET_LINK_HOURS * 3600);
    $link = wgAppUrl() . '/set-password?token=' . $token;
    $name = htmlspecialchars((string)($user['name'] ?: ($user['username'] ?? '')), ENT_QUOTES, 'UTF-8');
    $login = htmlspecialchars((string)($user['username'] ?? $email), ENT_QUOTES, 'UTF-8');
    $intro = [
        'new_account' => 'A WOW GOA account was created for you.',
        'reset' => 'An administrator reset your WOW GOA password.',
        'approved' => 'Your WOWGOA account is approved.',
    ][$why] ?? 'Please set your WOW GOA password.';
    $safeLink = htmlspecialchars($link, ENT_QUOTES, 'UTF-8');
    $html = '<div style="font-family:sans-serif;max-width:520px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;">'
        . '<h2 style="color:#FF6333;margin-top:0;">WOW GOA</h2>'
        . "<p style=\"color:#334155;\">Hello <strong>$name</strong>,</p>"
        . "<p style=\"color:#334155;\">$intro Choose your own password with this link:</p>"
        . "<p style=\"text-align:center;margin:24px 0;\"><a href=\"$safeLink\" style=\"background:#FF6333;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;\">Set my password</a></p>"
        . '<p style="color:#64748b;font-size:13px;">The link works once and expires in 24 hours. Your sign-in name: <strong>' . $login . '</strong></p>'
        . '<p style="color:#94a3b8;font-size:12px;">If you did not expect this email, ignore it. WOW GOA never sends passwords by email.</p></div>';
    $text = "Hello " . ($user['name'] ?: ($user['username'] ?? '')) . ",\n\n$intro Choose your own password with this link (works once, expires in 24 hours):\n$link\n\nSign-in name: " . ($user['username'] ?? $email) . "\nWOW GOA never sends passwords by email.";
    $ok = false;
    try {
        require_once __DIR__ . '/MailerService.php';
        $r = sendSmtpEmail($email, 'Set your WOW GOA password', $html, $text);
        $ok = is_array($r) ? !empty($r['success']) : (bool)$r;
    } catch (Throwable $e) {
        error_log('WOWGOA set-password link email failed');
    }
    return ['sent' => $ok, 'to' => wgMaskEmail($email), 'expires_at' => $expires];
}

/** After an admin sets or generates someone's password: mark it temporary and email them a set-password link. */
function wgAfterAdminPasswordSet(PDO $pdo, string $userId, ?array $actor, string $why = 'new_account', bool $sendLink = true): array {
    wgMarkTemporaryPassword($pdo, $userId);
    if (!$sendLink) return ['sent' => false, 'to' => '', 'expires_at' => null];
    if (!in_array('must_change_password', wgAccountSetupUserColumns($pdo), true)) return ['sent' => false, 'to' => '', 'expires_at' => null];
    $chk = $pdo->prepare("SELECT must_change_password FROM users WHERE id = ? LIMIT 1");
    $chk->execute([$userId]);
    $marked = (int)$chk->fetchColumn();
    $chk->closeCursor();
    if ($marked !== 1) return ['sent' => false, 'to' => '', 'expires_at' => null]; // customers: no link
    $st = $pdo->prepare("SELECT id, username, name, email, phone, role, status FROM users WHERE id = ? LIMIT 1");
    $st->execute([$userId]);
    $u = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    if (!$u) return ['sent' => false, 'to' => '', 'expires_at' => null];
    return wgSendSetPasswordLink($pdo, $u, $actor, $why);
}

/** Plain-words note for the admin screen after a temporary password was issued. */
function wgSetLinkNote(array $mail): string {
    return 'They must choose their own password at the first sign-in.'
        . ($mail['sent'] ? ' A set-password link (valid 24 hours) was emailed to ' . $mail['to'] . '.' : ' No link was emailed (no email address or email is not set up).');
}

/** Login step: an account with a temporary password gets a one-time ticket instead of a session. */
function wgFirstLoginGate(PDO $pdo, array $user): ?array {
    if (empty($user['must_change_password']) || empty($user['id'])) return null;
    if (!wgAccountSetupTableExists($pdo, 'account_setup_links')) return null;
    $ticket = wgNewAccountToken($pdo, (string)$user['id'], 'first_login', WG_FIRST_LOGIN_MINUTES * 60, null);
    http_response_code(403);
    return [
        'success' => false,
        'status' => 'password_change_required',
        'change_token' => $ticket,
        'username' => (string)($user['username'] ?? ''),
        'error' => 'You signed in with a temporary password. Choose your own password to continue.',
    ];
}

function wgAccountLinkRow(PDO $pdo, string $token): ?array {
    if (!preg_match('/^[a-f0-9]{64}$/', $token) || !wgAccountSetupTableExists($pdo, 'account_setup_links')) return null;
    $st = $pdo->prepare("SELECT l.*, u.username, u.name, u.email, u.phone, u.role, u.status AS user_status, u.password_hash
                         FROM account_setup_links l JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? LIMIT 1");
    $st->execute([hash('sha256', $token)]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    return $r ?: null;
}

function wgAccountSetupOut(array $data, int $code = 200): void {
    http_response_code($code);
    echo json_encode($data);
    exit;
}

/** account_password_link_check / account_set_password. No session needed: the token is the proof. */
function wgAccountSetupHandleAction(PDO $pdo, string $action, array $p): void {
    $token = strtolower(trim((string)($p['token'] ?? ($p['change_token'] ?? ''))));
    $row = wgAccountLinkRow($pdo, $token);
    $bad = 'This link has expired or was already used. Ask your administrator for a new one, or use "Forgot password".';
    if (!$row || $row['used_at'] !== null || (string)$row['expires_at'] < gmdate('Y-m-d H:i:s')) {
        if ($row && $row['purpose'] === 'first_login') $bad = 'This step has expired. Sign in again with your temporary password.';
        wgAccountSetupOut(['success' => false, 'valid' => false, 'error' => $bad], 400);
    }
    if (strtolower((string)$row['user_status']) !== 'active') {
        wgAccountSetupOut(['success' => false, 'valid' => false, 'error' => 'This account is not active. Please contact the administrator.'], 403);
    }
    if ($action === 'account_password_link_check') {
        wgAccountSetupOut(['success' => true, 'valid' => true, 'name' => (string)$row['name'], 'username' => (string)$row['username'],
            'purpose' => (string)$row['purpose'], 'expires_at' => (string)$row['expires_at'],
            'sales_portal' => in_array((string)$row['role'], ['sales_head', 'sales_executive'], true)]);
    }

    $pw = (string)($p['new_password'] ?? '');
    $user = ['email' => $row['email'], 'username' => $row['username'], 'phone' => $row['phone']];
    if (($problem = wgPasswordProblem($pw, $user)) !== null) wgAccountSetupOut(['success' => false, 'error' => $problem], 400);
    if (isset($p['confirm_password']) && (string)$p['confirm_password'] !== $pw) wgAccountSetupOut(['success' => false, 'error' => 'The two passwords do not match.'], 400);
    if (!empty($row['password_hash']) && password_verify($pw, (string)$row['password_hash'])) {
        wgAccountSetupOut(['success' => false, 'error' => 'Choose a new password, not the temporary one.'], 400);
    }
    $now = gmdate('Y-m-d H:i:s');
    $pdo->beginTransaction();
    try {
        // one-time: only the request that marks the link used may change the password
        $use = $pdo->prepare("UPDATE account_setup_links SET used_at = ? WHERE id = ? AND used_at IS NULL");
        $use->execute([$now, $row['id']]);
        if ($use->rowCount() !== 1) throw new RuntimeException('link already used');
        $pdo->prepare("UPDATE users SET password_hash = ?, plain_password = NULL, must_change_password = 0 WHERE id = ?")
            ->execute([password_hash($pw, PASSWORD_DEFAULT), $row['user_id']]);
        $pdo->prepare("UPDATE account_setup_links SET used_at = ? WHERE user_id = ? AND used_at IS NULL")->execute([$now, $row['user_id']]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        wgAccountSetupOut(['success' => false, 'error' => $bad], 400);
    }
    if (function_exists('wgAccountAudit')) {
        wgAccountAudit($pdo, $row['purpose'] === 'first_login' ? 'first_login_password' : 'set_password_link', 'success',
            ['id' => $row['user_id'], 'role' => $row['role']], 'users', $row['user_id'], strtolower((string)$row['role']));
    }
    wgAccountSetupOut(['success' => true, 'username' => (string)$row['username'],
        'sales_portal' => in_array((string)$row['role'], ['sales_head', 'sales_executive'], true),
        'message' => 'Your password is saved. Sign in with your new password.']);
}
