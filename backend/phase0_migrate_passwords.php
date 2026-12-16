<?php
/**
 * WOW GOA — Phase 0 one-time password migration (remove plain-text passwords).
 *
 * COMMAND LINE ONLY. Blocked from the web by backend/.htaccess and by the check below.
 *
 *   php phase0_migrate_passwords.php               # dry run: reports only, changes nothing
 *   php phase0_migrate_passwords.php --apply       # makes the changes (take a database backup first)
 *   php phase0_migrate_passwords.php --sqlite=PATH # use a specific SQLite file (sandbox testing)
 *
 * What it does, for the users and drivers tables:
 *   A. Real hash + plain copy that matches the hash  -> plain copy removed. Login unchanged.
 *   B. No real hash, plain copy present              -> plain copy hashed into password_hash,
 *                                                       plain copy removed. Login unchanged.
 *   C. Plain text sitting in password_hash            -> hashed, login unchanged.
 *   D. Real hash + plain copy that does NOT match     -> CONFLICT. The hash is kept (it is the
 *      newer password: every screen that writes the plain copy writes the same value to the
 *      hash), the plain copy is removed. Listed by account id so the Super Admin can use
 *      "Reset password" if that person cannot sign in.
 *   E. No password at all (e.g. phone-OTP customers)  -> nothing to do, counted only.
 *
 * It NEVER prints, logs or returns a password. Output lists account ids and roles only.
 * It never deletes an account and never changes anything except password_hash / plain_password.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Forbidden: run from the command line only.');
}

$apply = in_array('--apply', $argv, true);
$sqliteOverride = null;
foreach ($argv as $a) {
    if (strpos($a, '--sqlite=') === 0) $sqliteOverride = substr($a, 9);
}

require_once __DIR__ . '/config.php';

function p0Connect($sqliteOverride) {
    if ($sqliteOverride !== null) {
        if (!is_file($sqliteOverride)) { fwrite(STDERR, "SQLite file not found: $sqliteOverride\n"); exit(2); }
        $pdo = new PDO('sqlite:' . $sqliteOverride);
    } elseif (strtolower((string)DB_CONNECTION) === 'mysql') {
        $pdo = new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS);
    } else {
        $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
    }
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    return $pdo;
}

function p0IsRealHash($h) {
    return (bool)preg_match('/^\$(2[aby]|argon2id?)\$/', (string)$h);
}

function p0Columns(PDO $pdo, $table) {
    $driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
    if ($driver === 'sqlite') {
        return array_column($pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC), 'name');
    }
    return array_column($pdo->query("SHOW COLUMNS FROM `$table`")->fetchAll(PDO::FETCH_ASSOC), 'Field');
}

$pdo = p0Connect($sqliteOverride);
$driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
echo "Phase 0 password migration — " . ($apply ? "APPLY (changes will be saved)" : "DRY RUN (nothing is changed)") . "\n";
echo "Database driver: $driver" . ($sqliteOverride ? " ($sqliteOverride)" : '') . "\n\n";

$totals = [];
$conflicts = [];
$pdo->beginTransaction();
try {
    foreach (['users', 'drivers'] as $table) {
        $cols = p0Columns($pdo, $table);
        if (!in_array('password_hash', $cols, true)) { echo "$table: no password_hash column, skipped\n"; continue; }
        $hasPlain = in_array('plain_password', $cols, true);
        $roleCol = in_array('role', $cols, true) ? 'role' : "'driver'";
        $sql = "SELECT id, $roleCol AS role, password_hash" . ($hasPlain ? ", plain_password" : ", NULL AS plain_password") . " FROM $table";
        $t = ['A_plain_removed' => 0, 'B_plain_hashed' => 0, 'C_hash_column_fixed' => 0, 'D_conflict_hash_kept' => 0, 'E_no_password' => 0, 'already_ok' => 0];
        $setHash = $pdo->prepare("UPDATE $table SET password_hash = ?" . ($hasPlain ? ", plain_password = NULL" : "") . " WHERE id = ?");
        $clearPlain = $hasPlain ? $pdo->prepare("UPDATE $table SET plain_password = NULL WHERE id = ?") : null;

        foreach ($pdo->query($sql)->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $hash = (string)($r['password_hash'] ?? '');
            $plain = (string)($r['plain_password'] ?? '');
            if (p0IsRealHash($hash)) {
                if ($plain === '') { $t['already_ok']++; continue; }
                if (password_verify($plain, $hash)) {
                    $t['A_plain_removed']++;
                } else {
                    $t['D_conflict_hash_kept']++;
                    $conflicts[] = "$table:" . $r['id'] . " (role " . ($r['role'] ?? '?') . ")";
                }
                if ($apply) $clearPlain->execute([$r['id']]);
                continue;
            }
            if ($plain !== '') {
                $t['B_plain_hashed']++;
                if ($apply) $setHash->execute([password_hash($plain, PASSWORD_DEFAULT), $r['id']]);
                continue;
            }
            if ($hash !== '') {
                $t['C_hash_column_fixed']++;
                if ($apply) $setHash->execute([password_hash($hash, PASSWORD_DEFAULT), $r['id']]);
                continue;
            }
            $t['E_no_password']++;
        }
        $totals[$table] = $t;
    }

    // Verification inside the same transaction: nothing may be left in plain text.
    if ($apply) {
        foreach (['users', 'drivers'] as $table) {
            $cols = p0Columns($pdo, $table);
            $left = 0;
            if (in_array('plain_password', $cols, true)) {
                $left += (int)$pdo->query("SELECT COUNT(*) FROM $table WHERE plain_password IS NOT NULL AND plain_password <> ''")->fetchColumn();
            }
            foreach ($pdo->query("SELECT password_hash FROM $table WHERE password_hash IS NOT NULL AND password_hash <> ''")->fetchAll(PDO::FETCH_COLUMN) as $h) {
                if (!p0IsRealHash($h)) $left++;
            }
            if ($left > 0) throw new RuntimeException("$table still has $left plain-text password(s) after migration");
        }
        $pdo->commit();
    } else {
        $pdo->rollBack();
    }
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "FAILED, nothing was changed: " . $e->getMessage() . "\n");
    exit(1);
}

foreach ($totals as $table => $t) {
    echo str_pad($table, 8) . ': ' . json_encode($t) . "\n";
}
echo "\nConflicts (hash kept, plain copy differed) — reset these with Super Admin > Reset password if they cannot sign in:\n";
echo $conflicts ? ('  ' . implode("\n  ", $conflicts) . "\n") : "  none\n";
echo "\n" . ($apply ? "Done: changes saved and verified (no plain-text passwords remain)." : "Dry run only: run again with --apply to make these changes.") . "\n";
