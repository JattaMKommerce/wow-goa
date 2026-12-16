<?php
/**
 * WOW GOA two-step login (V3.0): a 6-digit code from an authenticator app (Google Authenticator,
 * Microsoft Authenticator, Authy ...) after the password. Switched on per account by the account
 * owner; nobody is forced, so nobody is locked out by surprise.
 *
 * - Library file: blocked from the web by backend/.htaccess; used by api.php.
 * - Table user_mfa is created ONLY by the command-line setup (php security_migrate.php --apply).
 *   Until then everything here is switched off and sign-in works exactly as before.
 * - The app secret is stored encrypted (AES-256-GCM, key derived from AUTH_SECRET). If AUTH_SECRET is
 *   ever changed, people with two-step login on must set it up again (a Super Admin can reset it).
 * - 10 one-time backup codes per account, stored only as keyed hashes.
 * - 5 wrong codes lock the code step for 15 minutes.
 * - Every step is written to account_security_audit_log (never a code, secret or password).
 */

const WG_MFA_TICKET_TTL = 300;      // seconds to type the code after the password
const WG_MFA_MAX_FAILS = 5;
const WG_MFA_LOCK_MINUTES = 15;
const WG_MFA_SETUP_TTL = 900;       // a started set-up must be confirmed within 15 minutes
const WG_MFA_ISSUER = 'WOW GOA';
const WG_MFA_BACKUP_COUNT = 10;
const WG_MFA_SUPER_ROLES = ['superadmin', 'super_admin'];
const WG_MFA_NO_MFA_ROLES = ['customer', 'driver', 'guest', 'tribe_influencer'];

function wgMfaSend($code, array $body) {
    http_response_code($code);
    echo json_encode($body);
    exit();
}

function wgMfaNow() { return gmdate('Y-m-d H:i:s'); }

function wgMfaTableExists($pdo, $table) {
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

/** True once the command-line setup has created user_mfa. */
function wgMfaReady($pdo) {
    static $ready = null;
    if ($ready === null) $ready = wgMfaTableExists($pdo, 'user_mfa');
    return $ready;
}

/** Setup steps for security_migrate.php. Creates only what is missing; never drops or changes data. */
function wgMfaSchemaSteps($pdo, $apply) {
    $steps = [];
    if (wgMfaTableExists($pdo, 'user_mfa')) {
        $steps[] = 'ok      table user_mfa exists';
        return $steps;
    }
    if (!$apply) {
        $steps[] = 'NEEDED  table user_mfa (two-step login)';
        return $steps;
    }
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS user_mfa (
        user_id VARCHAR(100) PRIMARY KEY,
        enabled INT NOT NULL DEFAULT 0,
        secret_enc TEXT DEFAULT NULL,
        pending_enc TEXT DEFAULT NULL,
        pending_at VARCHAR(19) DEFAULT NULL,
        backup_hashes TEXT DEFAULT NULL,
        last_step BIGINT NOT NULL DEFAULT 0,
        fail_count INT NOT NULL DEFAULT 0,
        locked_until VARCHAR(19) DEFAULT NULL,
        enabled_at VARCHAR(19) DEFAULT NULL,
        updated_at VARCHAR(19) DEFAULT NULL
    )$tail");
    $steps[] = 'DONE    table user_mfa created';
    return $steps;
}

// ─── Crypto helpers ───────────────────────────────────────────────────────────

function wgMfaServerKey($purpose) {
    $secret = function_exists('wgAuthSecret') ? wgAuthSecret() : null;
    if ($secret === null) return null;
    return hash_hmac('sha256', 'wowgoa-mfa|' . $purpose, $secret, true);
}

function wgMfaEncrypt($plain) {
    $key = wgMfaServerKey('secret-v1');
    if ($key === null) return null;
    $iv = random_bytes(12);
    $tag = '';
    $ct = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
    if ($ct === false) return null;
    return 'v1:' . base64_encode($iv . $tag . $ct);
}

function wgMfaDecrypt($stored) {
    $key = wgMfaServerKey('secret-v1');
    if ($key === null || !is_string($stored) || strpos($stored, 'v1:') !== 0) return null;
    $raw = base64_decode(substr($stored, 3), true);
    if ($raw === false || strlen($raw) < 29) return null;
    $plain = openssl_decrypt(substr($raw, 28), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, substr($raw, 0, 12), substr($raw, 12, 16));
    return $plain === false ? null : $plain;
}

function wgMfaBase32Encode($bin) {
    $alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $bits = '';
    foreach (str_split($bin) as $c) $bits .= str_pad(decbin(ord($c)), 8, '0', STR_PAD_LEFT);
    $out = '';
    foreach (str_split($bits, 5) as $chunk) $out .= $alpha[bindec(str_pad($chunk, 5, '0'))];
    return $out;
}

function wgMfaBase32Decode($b32) {
    $alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    $b32 = strtoupper(preg_replace('/[\s=-]/', '', (string)$b32));
    $bits = '';
    for ($i = 0; $i < strlen($b32); $i++) {
        $p = strpos($alpha, $b32[$i]);
        if ($p === false) return null;
        $bits .= str_pad(decbin($p), 5, '0', STR_PAD_LEFT);
    }
    $out = '';
    foreach (str_split($bits, 8) as $byte) if (strlen($byte) === 8) $out .= chr(bindec($byte));
    return $out;
}

/** RFC 6238 code (SHA-1, 30 seconds, 6 digits) for one time step. */
function wgMfaTotp($secretBin, $step) {
    $msg = pack('N*', 0) . pack('N*', $step);
    $h = hash_hmac('sha1', $msg, $secretBin, true);
    $o = ord($h[19]) & 0x0f;
    $num = ((ord($h[$o]) & 0x7f) << 24) | (ord($h[$o + 1]) << 16) | (ord($h[$o + 2]) << 8) | ord($h[$o + 3]);
    return str_pad((string)($num % 1000000), 6, '0', STR_PAD_LEFT);
}

/** The matching time step (one step either side for clock drift), or null. A step at or below $lastStep is a replay. */
function wgMfaMatchStep($secretBin, $code, $lastStep, $now = null) {
    $code = preg_replace('/\s/', '', (string)$code);
    if (!preg_match('/^\d{6}$/', $code)) return null;
    $cur = intdiv($now ?? time(), 30);
    foreach ([0, -1, 1] as $d) {
        $step = $cur + $d;
        if ($step <= (int)$lastStep) continue;
        if (hash_equals(wgMfaTotp($secretBin, $step), $code)) return $step;
    }
    return null;
}

function wgMfaBackupHash($code) {
    $key = wgMfaServerKey('backup-v1');
    $norm = strtolower(preg_replace('/[^a-z0-9]/i', '', (string)$code));
    return $key === null ? null : hash_hmac('sha256', $norm, $key);
}

/** 10 new codes like "k7mq-3xpa". Returns [plain codes, JSON of hashes]. */
function wgMfaNewBackupCodes() {
    $alpha = 'abcdefghjkmnpqrstuvwxyz23456789';
    $codes = [];
    $hashes = [];
    while (count($codes) < WG_MFA_BACKUP_COUNT) {
        $c = '';
        for ($i = 0; $i < 8; $i++) $c .= $alpha[random_int(0, strlen($alpha) - 1)];
        $c = substr($c, 0, 4) . '-' . substr($c, 4);
        if (in_array($c, $codes, true)) continue;
        $codes[] = $c;
        $hashes[] = wgMfaBackupHash($c);
    }
    return [$codes, json_encode($hashes)];
}

// ─── Account rows ─────────────────────────────────────────────────────────────

function wgMfaRow($pdo, $userId) {
    if (!wgMfaReady($pdo) || (string)$userId === '') return null;
    $st = $pdo->prepare("SELECT * FROM user_mfa WHERE user_id = ?");
    $st->execute([(string)$userId]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function wgMfaIsOn($pdo, $userId) {
    $row = wgMfaRow($pdo, $userId);
    return $row && (int)$row['enabled'] === 1 && !empty($row['secret_enc']);
}

function wgMfaBackupLeft($row) {
    $list = json_decode((string)($row['backup_hashes'] ?? ''), true);
    return is_array($list) ? count($list) : 0;
}

function wgMfaLockedUntil($row) {
    $until = (string)($row['locked_until'] ?? '');
    return ($until !== '' && $until > wgMfaNow()) ? $until : null;
}

/**
 * Check a 6-digit app code or a backup code for an account that has two-step login on.
 * Counts wrong codes and locks after WG_MFA_MAX_FAILS. Returns 'app', 'backup', 'locked' or false.
 */
function wgMfaCheckAnyCode($pdo, array $row, $code, $allowBackup = true) {
    if (wgMfaLockedUntil($row)) return 'locked';
    $uid = (string)$row['user_id'];
    $code = trim((string)$code);
    $secret = wgMfaDecrypt($row['secret_enc'] ?? '');
    if ($secret !== null) {
        $step = wgMfaMatchStep($secret, $code, (int)$row['last_step']);
        if ($step !== null) {
            $pdo->prepare("UPDATE user_mfa SET last_step = ?, fail_count = 0, locked_until = NULL, updated_at = ? WHERE user_id = ?")
                ->execute([$step, wgMfaNow(), $uid]);
            return 'app';
        }
    }
    if ($allowBackup && preg_match('/^[a-z0-9]{4}-?[a-z0-9]{4}$/i', $code)) {
        $h = wgMfaBackupHash($code);
        $list = json_decode((string)($row['backup_hashes'] ?? ''), true);
        if ($h !== null && is_array($list)) {
            foreach ($list as $i => $stored) {
                if (is_string($stored) && hash_equals($stored, $h)) {
                    array_splice($list, $i, 1);
                    $pdo->prepare("UPDATE user_mfa SET backup_hashes = ?, fail_count = 0, locked_until = NULL, updated_at = ? WHERE user_id = ?")
                        ->execute([json_encode(array_values($list)), wgMfaNow(), $uid]);
                    return 'backup';
                }
            }
        }
    }
    $fails = (int)$row['fail_count'] + 1;
    if ($fails >= WG_MFA_MAX_FAILS) {
        $pdo->prepare("UPDATE user_mfa SET fail_count = 0, locked_until = ?, updated_at = ? WHERE user_id = ?")
            ->execute([gmdate('Y-m-d H:i:s', time() + WG_MFA_LOCK_MINUTES * 60), wgMfaNow(), $uid]);
    } else {
        $pdo->prepare("UPDATE user_mfa SET fail_count = ?, updated_at = ? WHERE user_id = ?")->execute([$fails, wgMfaNow(), $uid]);
    }
    return false;
}

// ─── Sign-in ticket (between the password step and the code step) ─────────────

function wgMfaMakeTicket(array $user, $via) {
    $key = wgMfaServerKey('ticket-v1');
    if ($key === null) return null;
    $p = [
        'u' => (string)$user['id'],
        'v' => $via === 'b2b' ? 'b2b' : 'login',
        'x' => time() + WG_MFA_TICKET_TTL,
        'n' => bin2hex(random_bytes(8)),
        // ties the ticket to the current password: a password change cancels open tickets
        'p' => substr(hash('sha256', (string)($user['password_hash'] ?? '')), 0, 16),
    ];
    $b64 = rtrim(strtr(base64_encode(json_encode($p)), '+/', '-_'), '=');
    return 'mfa.' . $b64 . '.' . hash_hmac('sha256', $b64, $key);
}

function wgMfaReadTicket($ticket) {
    $key = wgMfaServerKey('ticket-v1');
    if ($key === null || !is_string($ticket) || strlen($ticket) > 1024) return null;
    $parts = explode('.', $ticket);
    if (count($parts) !== 3 || $parts[0] !== 'mfa') return null;
    [, $b64, $sig] = $parts;
    if (!preg_match('/^[A-Za-z0-9_-]+$/', $b64) || !preg_match('/^[0-9a-f]{64}$/', $sig)) return null;
    if (!hash_equals(hash_hmac('sha256', $b64, $key), $sig)) return null;
    $pad = strlen($b64) % 4;
    $p = json_decode(base64_decode(strtr($b64, '-_', '+/') . ($pad ? str_repeat('=', 4 - $pad) : '')), true);
    if (!is_array($p) || empty($p['u']) || !isset($p['x']) || (int)$p['x'] < time()) return null;
    return $p;
}

/**
 * Called by both sign-in actions (login, b2b_login) after the password and account status are checked
 * and before a token is made. Returns null when no code is needed, otherwise the JSON answer to send:
 * success false (older screens then simply show the message) with mfa_required and a 5-minute ticket.
 */
function wgMfaGate($pdo, array $user, $via) {
    $role = strtolower(trim((string)($user['role'] ?? '')));
    if (in_array($role, WG_MFA_NO_MFA_ROLES, true) || empty($user['id'])) return null;
    if (!wgMfaIsOn($pdo, $user['id'])) return null;
    $ticket = wgMfaMakeTicket($user, $via);
    if ($ticket === null) {
        http_response_code(500);
        return ["success" => false, "error" => "Login is temporarily unavailable: server authentication is not configured (AUTH_SECRET)."];
    }
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, 'login_password_ok', 'mfa_needed', $user, 'users', $user['id'], $role);
    http_response_code(200);
    return [
        "success" => false,
        "mfa_required" => true,
        "mfa_ticket" => $ticket,
        "expires_in" => WG_MFA_TICKET_TTL,
        "error" => "Enter the 6-digit code from your authenticator app to finish signing in.",
    ];
}

/** Finish a sign-in after the code: the same steps a normal sign-in does, then the token. */
function wgMfaFinishLogin($pdo, array $user, $via) {
    unset($user['password_hash'], $user['plain_password']);
    $now = date('Y-m-d H:i:s');
    try {
        $pdo->prepare("UPDATE users SET is_online = 1, last_active_at = ? WHERE id = ?")->execute([$now, $user['id']]);
        $user['is_online'] = 1;
        $user['last_active_at'] = $now;
    } catch (Throwable $e) {}
    if ($via === 'b2b' && function_exists('recordB2BAuditLog')) {
        recordB2BAuditLog($pdo, $user['id'], $user['id'], null, 'B2B_LOGIN', null, ['login_time' => date('c'), 'two_step' => true], "Partner agency logged in");
    }
    $token = generateAuthToken($user);
    if (!$token) wgMfaSend(500, ["success" => false, "error" => "Login is temporarily unavailable: server authentication is not configured (AUTH_SECRET)."]);
    if (function_exists('wgHubTrack')) wgHubTrack('login', $user);
    $msg = $via === 'b2b' ? "B2B Partner authentication successful." : "Login successful";
    wgMfaSend(200, ["success" => true, "message" => $msg, "user" => $user, "token" => $token]);
}

// ─── Actions ──────────────────────────────────────────────────────────────────

function wgMfaActor($pdo) {
    $actor = authenticateRequest($pdo, false);
    if (!$actor) wgMfaSend(401, ["success" => false, "error" => "Please sign in."]);
    $role = strtolower(trim((string)($actor['role'] ?? '')));
    if (in_array($role, WG_MFA_NO_MFA_ROLES, true) || !array_key_exists('password_hash', $actor)) {
        wgMfaSend(403, ["success" => false, "error" => "Two-step login is for staff, partner and vendor accounts."]);
    }
    return $actor;
}

function wgMfaRequireReady($pdo) {
    if (!wgMfaReady($pdo)) {
        wgMfaSend(503, ["success" => false, "error" => "Two-step login is not set up on this server yet (run security_migrate.php)."]);
    }
}

function wgMfaStatusOut($pdo, array $actor) {
    $row = wgMfaRow($pdo, $actor['id']);
    $on = $row && (int)$row['enabled'] === 1 && !empty($row['secret_enc']);
    return [
        "available" => wgMfaReady($pdo),
        "enabled" => $on,
        "enabled_at" => $on ? $row['enabled_at'] : null,
        "backup_codes_left" => $on ? wgMfaBackupLeft($row) : 0,
        "recommended" => in_array(wgActorRole($actor), WG_ADMIN_ROLES, true),
    ];
}

/** Returns true when it handled the action (it always exits in that case). */
function wgMfaHandleAction($pdo, $action, array $payload) {
    switch ($action) {
        case 'mfa_verify_login': {
            wgMfaRequireReady($pdo);
            $t = wgMfaReadTicket((string)($payload['mfa_ticket'] ?? ''));
            if (!$t) wgMfaSend(401, ["success" => false, "mfa_expired" => true, "error" => "This sign-in has expired. Please enter your password again."]);
            $st = $pdo->prepare("SELECT * FROM users WHERE id = ? LIMIT 1");
            $st->execute([$t['u']]);
            $user = $st->fetch(PDO::FETCH_ASSOC);
            $status = strtolower((string)($user['status'] ?? ''));
            if (!$user || ($status !== '' && $status !== 'active')
                || !hash_equals((string)$t['p'], substr(hash('sha256', (string)($user['password_hash'] ?? '')), 0, 16))) {
                wgMfaSend(401, ["success" => false, "mfa_expired" => true, "error" => "This sign-in has expired. Please enter your password again."]);
            }
            $row = wgMfaRow($pdo, $user['id']);
            if (!$row || (int)$row['enabled'] !== 1) wgMfaFinishLogin($pdo, $user, $t['v']); // switched off meanwhile by a Super Admin
            $res = wgMfaCheckAnyCode($pdo, $row, (string)($payload['code'] ?? ''));
            $role = wgActorRole($user);
            if ($res === 'locked') {
                wgAccountAudit($pdo, 'login_code', 'locked', $user, 'users', $user['id'], $role);
                wgMfaSend(429, ["success" => false, "error" => "Too many wrong codes. Wait " . WG_MFA_LOCK_MINUTES . " minutes and try again."]);
            }
            if ($res === false) {
                $fresh = wgMfaRow($pdo, $user['id']);
                $locked = $fresh && wgMfaLockedUntil($fresh);
                wgAccountAudit($pdo, 'login_code', $locked ? 'locked' : 'failed', $user, 'users', $user['id'], $role);
                if ($locked) wgMfaSend(429, ["success" => false, "error" => "Too many wrong codes. Wait " . WG_MFA_LOCK_MINUTES . " minutes and try again."]);
                wgMfaSend(401, ["success" => false, "error" => "That code is not right. Check the time on your phone and try the newest code."]);
            }
            wgAccountAudit($pdo, $res === 'backup' ? 'login_backup_code' : 'login_code', 'success', $user, 'users', $user['id'], $role);
            wgMfaFinishLogin($pdo, $user, $t['v']);
        }

        case 'mfa_status': {
            $actor = wgMfaActor($pdo);
            wgMfaSend(200, ["success" => true] + wgMfaStatusOut($pdo, $actor));
        }

        case 'mfa_setup_start': {
            wgMfaRequireReady($pdo);
            $actor = wgMfaActor($pdo);
            if (wgMfaIsOn($pdo, $actor['id'])) wgMfaSend(409, ["success" => false, "error" => "Two-step login is already on. Turn it off first to move it to a new phone."]);
            if (!wgVerifyAndUpgradePassword($pdo, 'users', $actor, (string)($payload['password'] ?? ''))) {
                wgAccountAudit($pdo, 'mfa_setup_start', 'bad_password', $actor, 'users', $actor['id'], wgActorRole($actor));
                wgMfaSend(401, ["success" => false, "error" => "Your current password is not right."]);
            }
            $secretBin = random_bytes(20);
            $enc = wgMfaEncrypt($secretBin);
            if ($enc === null) wgMfaSend(500, ["success" => false, "error" => "Server authentication is not configured (AUTH_SECRET)."]);
            $now = wgMfaNow();
            if (wgMfaRow($pdo, $actor['id'])) {
                $pdo->prepare("UPDATE user_mfa SET pending_enc = ?, pending_at = ?, updated_at = ? WHERE user_id = ?")->execute([$enc, $now, $now, $actor['id']]);
            } else {
                $pdo->prepare("INSERT INTO user_mfa (user_id, enabled, pending_enc, pending_at, last_step, fail_count, updated_at) VALUES (?, 0, ?, ?, 0, 0, ?)")
                    ->execute([$actor['id'], $enc, $now, $now]);
            }
            $b32 = wgMfaBase32Encode($secretBin);
            $label = (string)($actor['email'] ?: ($actor['username'] ?: $actor['id']));
            $uri = 'otpauth://totp/' . rawurlencode(WG_MFA_ISSUER . ':' . $label) . '?secret=' . $b32 . '&issuer=' . rawurlencode(WG_MFA_ISSUER) . '&algorithm=SHA1&digits=6&period=30';
            wgAccountAudit($pdo, 'mfa_setup_start', 'success', $actor, 'users', $actor['id'], wgActorRole($actor));
            wgMfaSend(200, ["success" => true, "secret" => trim(chunk_split($b32, 4, ' ')), "otpauth_uri" => $uri, "account_label" => $label, "issuer" => WG_MFA_ISSUER]);
        }

        case 'mfa_setup_confirm': {
            wgMfaRequireReady($pdo);
            $actor = wgMfaActor($pdo);
            $row = wgMfaRow($pdo, $actor['id']);
            if ($row && (int)$row['enabled'] === 1) wgMfaSend(409, ["success" => false, "error" => "Two-step login is already on."]);
            if (!$row || empty($row['pending_enc']) || (string)$row['pending_at'] < gmdate('Y-m-d H:i:s', time() - WG_MFA_SETUP_TTL)) {
                wgMfaSend(400, ["success" => false, "error" => "The set-up has expired. Please start again."]);
            }
            $secret = wgMfaDecrypt($row['pending_enc']);
            $step = $secret === null ? null : wgMfaMatchStep($secret, (string)($payload['code'] ?? ''), 0);
            if ($step === null) {
                wgAccountAudit($pdo, 'mfa_setup_confirm', 'failed', $actor, 'users', $actor['id'], wgActorRole($actor));
                wgMfaSend(400, ["success" => false, "error" => "That code is not right. Type the 6-digit code your app shows now."]);
            }
            [$codes, $hashes] = wgMfaNewBackupCodes();
            $now = wgMfaNow();
            $pdo->prepare("UPDATE user_mfa SET enabled = 1, secret_enc = pending_enc, pending_enc = NULL, pending_at = NULL, backup_hashes = ?, last_step = ?, fail_count = 0, locked_until = NULL, enabled_at = ?, updated_at = ? WHERE user_id = ?")
                ->execute([$hashes, $step, $now, $now, $actor['id']]);
            wgAccountAudit($pdo, 'mfa_enabled', 'success', $actor, 'users', $actor['id'], wgActorRole($actor));
            wgMfaSend(200, ["success" => true, "backup_codes" => $codes] + wgMfaStatusOut($pdo, $actor));
        }

        case 'mfa_disable':
        case 'mfa_backup_codes': {
            wgMfaRequireReady($pdo);
            $actor = wgMfaActor($pdo);
            $row = wgMfaRow($pdo, $actor['id']);
            if (!$row || (int)$row['enabled'] !== 1) wgMfaSend(400, ["success" => false, "error" => "Two-step login is not on for your account."]);
            $role = wgActorRole($actor);
            if (!wgVerifyAndUpgradePassword($pdo, 'users', $actor, (string)($payload['password'] ?? ''))) {
                wgAccountAudit($pdo, $action, 'bad_password', $actor, 'users', $actor['id'], $role);
                wgMfaSend(401, ["success" => false, "error" => "Your current password is not right."]);
            }
            $res = wgMfaCheckAnyCode($pdo, $row, (string)($payload['code'] ?? ''), $action === 'mfa_disable');
            if ($res === 'locked') wgMfaSend(429, ["success" => false, "error" => "Too many wrong codes. Wait " . WG_MFA_LOCK_MINUTES . " minutes and try again."]);
            if ($res === false) {
                wgAccountAudit($pdo, $action, 'failed', $actor, 'users', $actor['id'], $role);
                wgMfaSend(400, ["success" => false, "error" => $action === 'mfa_disable' ? "That code is not right." : "Type the 6-digit code your app shows now (backup codes cannot be used here)."]);
            }
            if ($action === 'mfa_disable') {
                $pdo->prepare("DELETE FROM user_mfa WHERE user_id = ?")->execute([$actor['id']]);
                wgAccountAudit($pdo, 'mfa_disabled', 'success', $actor, 'users', $actor['id'], $role);
                wgMfaSend(200, ["success" => true] + wgMfaStatusOut($pdo, $actor));
            }
            [$codes, $hashes] = wgMfaNewBackupCodes();
            $pdo->prepare("UPDATE user_mfa SET backup_hashes = ?, updated_at = ? WHERE user_id = ?")->execute([$hashes, wgMfaNow(), $actor['id']]);
            wgAccountAudit($pdo, 'mfa_backup_codes_new', 'success', $actor, 'users', $actor['id'], $role);
            wgMfaSend(200, ["success" => true, "backup_codes" => $codes] + wgMfaStatusOut($pdo, $actor));
        }

        case 'mfa_admin_list':
        case 'mfa_admin_reset': {
            wgMfaRequireReady($pdo);
            $actor = authenticateRequest($pdo, false);
            if (!$actor) wgMfaSend(401, ["success" => false, "error" => "Please sign in."]);
            if (!in_array(wgActorRole($actor), WG_MFA_SUPER_ROLES, true)) wgMfaSend(403, ["success" => false, "error" => "Only a Super Admin can do this."]);
            if ($action === 'mfa_admin_list') {
                $rows = $pdo->query("SELECT m.user_id, m.enabled_at, m.locked_until, m.backup_hashes, u.name, u.username, u.email, u.role FROM user_mfa m LEFT JOIN users u ON u.id = m.user_id WHERE m.enabled = 1 ORDER BY m.enabled_at DESC")->fetchAll(PDO::FETCH_ASSOC);
                $out = array_map(fn($r) => [
                    'user_id' => $r['user_id'], 'name' => $r['name'] ?: ($r['username'] ?: $r['user_id']), 'username' => $r['username'], 'email' => $r['email'],
                    'role' => $r['role'], 'enabled_at' => $r['enabled_at'], 'locked' => wgMfaLockedUntil($r) !== null, 'backup_codes_left' => wgMfaBackupLeft($r),
                ], $rows);
                wgMfaSend(200, ["success" => true, "accounts" => $out]);
            }
            $target = trim((string)($payload['user_id'] ?? ''));
            if ($target === '') wgMfaSend(400, ["success" => false, "error" => "Choose an account."]);
            if ($target === (string)$actor['id']) wgMfaSend(400, ["success" => false, "error" => "Use My Two-Step Login to turn off your own."]);
            $st = $pdo->prepare("SELECT id, role FROM users WHERE id = ?");
            $st->execute([$target]);
            $tu = $st->fetch(PDO::FETCH_ASSOC);
            if (!$tu || !wgMfaIsOn($pdo, $target)) wgMfaSend(404, ["success" => false, "error" => "That account does not have two-step login on."]);
            $pdo->prepare("DELETE FROM user_mfa WHERE user_id = ?")->execute([$target]);
            wgAccountAudit($pdo, 'mfa_reset_by_super_admin', 'success', $actor, 'users', $target, $tu['role']);
            wgMfaSend(200, ["success" => true, "message" => "Two-step login was turned off for that account. They sign in with their password and can set it up again."]);
        }
    }
    wgMfaSend(404, ["success" => false, "error" => "Unknown action."]);
}
