<?php
/**
 * WOW GOA - B2B audit log rows that contain a typed password (Part 2B finding).
 *
 * COMMAND LINE ONLY. Blocked from the web by backend/.htaccess and by the check below.
 *
 *   php security_report_b2b_audit_passwords.php                     # READ-ONLY report (default)
 *   php security_report_b2b_audit_passwords.php --sqlite=PATH       # a specific SQLite file (sandbox testing)
 *   php security_report_b2b_audit_passwords.php --blank-passwords --i-have-a-backup
 *        # CLEAN-UP: sets only the "password" entry inside the logged values to "" (empty).
 *        # Both flags are needed. Take a database backup first.
 *
 * The report lists only row id, partner id, date and action. It never prints a password or a logged value.
 * The same SQL is in deliverables/postdeploy_b2b_audit_passwords_FIND.sql and _CLEANUP.sql.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Forbidden: run from the command line only.');
}

$blank = in_array('--blank-passwords', $argv, true);
$backupConfirmed = in_array('--i-have-a-backup', $argv, true);
$sqliteOverride = null;
foreach ($argv as $a) {
    if (strpos($a, '--sqlite=') === 0) $sqliteOverride = substr($a, 9);
}
if ($blank && !$backupConfirmed) {
    fwrite(STDERR, "Refused: --blank-passwords changes data. Take a database backup, then add --i-have-a-backup.\n");
    exit(2);
}

require_once __DIR__ . '/config.php';

function wgAuditConnect($sqliteOverride): PDO {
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

const WG_AUDIT_FIND_SQL = "SELECT id AS row_id, partner_id, created_at AS logged_at, action FROM b2b_audit_logs
    WHERE (new_value LIKE '%\"password\":\"%' AND new_value NOT LIKE '%\"password\":\"\"%')
       OR (old_value LIKE '%\"password\":\"%' AND old_value NOT LIKE '%\"password\":\"\"%')
    ORDER BY created_at, id";

function wgAuditFind(PDO $pdo): array {
    return $pdo->query(WG_AUDIT_FIND_SQL)->fetchAll(PDO::FETCH_ASSOC);
}

function wgAuditPrint(array $rows): void {
    echo "Rows with a typed password: " . count($rows) . "\n";
    if (!$rows) return;
    printf("%-28s  %-28s  %-19s  %s\n", 'ROW ID', 'PARTNER ID', 'LOGGED AT', 'ACTION');
    foreach ($rows as $r) printf("%-28s  %-28s  %-19s  %s\n", $r['row_id'], $r['partner_id'], $r['logged_at'], $r['action']);
}

$pdo = wgAuditConnect($sqliteOverride);
$driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
echo "WOW GOA: B2B audit log rows that contain a typed password\n";
echo "Database: $driver   Run at (UTC): " . gmdate('Y-m-d H:i:s') . "\n";
try {
    $rows = wgAuditFind($pdo);
} catch (Throwable $e) {
    echo "The table b2b_audit_logs was not found: nothing to check.\n";
    exit(0);
}

if (!$blank) {
    echo "READ-ONLY: nothing is changed. No password or logged value is printed.\n\n";
    wgAuditPrint($rows);
    if ($rows) echo "\nClean-up (after a backup): see the deploy checklist, section \"Post-deploy security clean-up\".\n";
    exit(0);
}

// ---------- CLEAN-UP (both flags given) ----------
echo "CLEAN-UP: only the \"password\" entry inside the logged values is set to \"\".\n\n";
echo "Before:\n";
wgAuditPrint($rows);
if (!$rows) { echo "Nothing to do.\n"; exit(0); }
if ($driver === 'sqlite') {
    $sql = "UPDATE b2b_audit_logs SET %1\$s = json_set(%1\$s, '$.password', '')
            WHERE json_valid(%1\$s) AND json_type(%1\$s, '$.password') = 'text' AND json_extract(%1\$s, '$.password') <> ''";
} else {
    $sql = "UPDATE b2b_audit_logs SET %1\$s = JSON_SET(%1\$s, '$.password', '')
            WHERE JSON_VALID(%1\$s) AND JSON_TYPE(JSON_EXTRACT(%1\$s, '$.password')) = 'STRING'
              AND JSON_UNQUOTE(JSON_EXTRACT(%1\$s, '$.password')) <> ''";
}
$pdo->beginTransaction();
try {
    $n = 0;
    foreach (['new_value', 'old_value'] as $col) $n += $pdo->exec(sprintf($sql, $col));
    $pdo->commit();
} catch (Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, "Clean-up failed, nothing was changed: " . $e->getMessage() . "\n");
    exit(1);
}
echo "\nValues changed: $n\n\nAfter:\n";
wgAuditPrint(wgAuditFind($pdo));
