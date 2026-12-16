<?php
/**
 * WOW GOA - READ-ONLY report: accounts whose password is still the old shared default "Pass@123".
 *
 * COMMAND LINE ONLY. Blocked from the web by backend/.htaccess and by the check below.
 *
 *   php security_report_default_password.php                 # uses the database named in backend/.env
 *   php security_report_default_password.php --sqlite=PATH   # a specific SQLite file (sandbox testing)
 *
 * It only reads (SELECT). It changes nothing, writes nothing, sends nothing.
 * It never prints a password or a hash: only table, account id, role and username.
 *
 * How it checks, for the users table and the drivers table:
 *   - a real password hash (bcrypt / argon)  -> password_verify('Pass@123', hash)
 *   - plain text left in password_hash        -> compared directly (old data from before Phase 0)
 *   - a plain_password column, if it exists   -> compared directly (old data from before Phase 0)
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Forbidden: run from the command line only.');
}

const WG_OLD_DEFAULT_PASSWORD = 'Pass@123';

$sqliteOverride = null;
foreach ($argv as $a) {
    if (strpos($a, '--sqlite=') === 0) $sqliteOverride = substr($a, 9);
}

require_once __DIR__ . '/config.php';

function wgReportConnect($sqliteOverride): PDO {
    if ($sqliteOverride !== null) {
        if (!is_file($sqliteOverride)) { fwrite(STDERR, "SQLite file not found.\n"); exit(2); }
        $pdo = new PDO('sqlite:' . $sqliteOverride);
    } elseif (strtolower((string)DB_CONNECTION) === 'mysql') {
        $pdo = new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS);
    } else {
        $file = __DIR__ . '/database.sqlite';
        if (!is_file($file)) { fwrite(STDERR, "SQLite file not found.\n"); exit(2); }
        $pdo = new PDO('sqlite:' . $file);
    }
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    return $pdo;
}

function wgReportColumns(PDO $pdo, string $table): array {
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            return array_column($pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC), 'name');
        }
        return array_column($pdo->query("SHOW COLUMNS FROM `$table`")->fetchAll(PDO::FETCH_ASSOC), 'Field');
    } catch (Throwable $e) {
        return [];
    }
}

function wgReportIsRealHash($h): bool {
    return (bool)preg_match('/^\$(2[aby]|argon2id?)\$/', (string)$h);
}

$pdo = wgReportConnect($sqliteOverride);
echo "WOW GOA read-only report: accounts that still use the old default password \"Pass@123\"\n";
echo "Database: " . $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) . "   Run at (UTC): " . gmdate('Y-m-d H:i:s') . "\n";
echo "Nothing is changed by this report. No password or hash is printed.\n\n";

$found = [];
$checked = 0;
foreach (['users', 'drivers'] as $table) {
    $cols = wgReportColumns($pdo, $table);
    if (!$cols) { echo "- table $table: not found, skipped\n"; continue; }
    if (!in_array('password_hash', $cols, true) && !in_array('plain_password', $cols, true)) { echo "- table $table: no password columns, skipped\n"; continue; }
    $pick = ['id'];
    foreach (['role', 'username', 'name', 'password_hash', 'plain_password'] as $c) if (in_array($c, $cols, true)) $pick[] = $c;
    $st = $pdo->query('SELECT ' . implode(', ', $pick) . " FROM $table");
    $n = 0;
    while ($r = $st->fetch(PDO::FETCH_ASSOC)) {
        $n++;
        $hash = (string)($r['password_hash'] ?? '');
        $plain = (string)($r['plain_password'] ?? '');
        $hit = false;
        if ($hash !== '' && wgReportIsRealHash($hash)) $hit = password_verify(WG_OLD_DEFAULT_PASSWORD, $hash);
        elseif ($hash !== '') $hit = hash_equals(WG_OLD_DEFAULT_PASSWORD, $hash);
        if (!$hit && $plain !== '') $hit = hash_equals(WG_OLD_DEFAULT_PASSWORD, $plain);
        if ($hit) {
            $found[] = ['table' => $table, 'id' => (string)$r['id'], 'role' => (string)($r['role'] ?? ($table === 'drivers' ? 'driver' : '')),
                        'username' => (string)($r['username'] ?? ($r['name'] ?? ''))];
        }
        if ($n % 200 === 0) fwrite(STDERR, "  ... $table: $n checked\n");
    }
    $st->closeCursor();
    $checked += $n;
    echo "- table $table: $n accounts checked\n";
}

echo "\nAccounts still on \"Pass@123\": " . count($found) . " (of $checked checked)\n";
if ($found) {
    printf("%-8s  %-32s  %-16s  %s\n", 'TABLE', 'ACCOUNT ID', 'ROLE', 'USERNAME');
    foreach ($found as $f) printf("%-8s  %-32s  %-16s  %s\n", $f['table'], $f['id'], $f['role'] !== '' ? $f['role'] : '-', $f['username'] !== '' ? $f['username'] : '-');
    $byRole = [];
    foreach ($found as $f) $byRole[$f['role'] ?: '-'] = ($byRole[$f['role'] ?: '-'] ?? 0) + 1;
    ksort($byRole);
    echo "\nBy role: ";
    echo implode(', ', array_map(fn($k, $v) => "$k $v", array_keys($byRole), $byRole)), "\n";
    echo "\nNext: follow the steps in the deploy checklist, section \"Post-deploy security clean-up\".\n";
} else {
    echo "Nothing to do.\n";
}
