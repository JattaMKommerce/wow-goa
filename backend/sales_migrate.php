<?php
/**
 * WOW GOA Online Sales - Phase 1 database setup. COMMAND LINE ONLY (blocked from the web by
 * backend/.htaccess and by the check below).
 *
 *   php sales_migrate.php                 dry run: lists what is missing, changes nothing
 *   php sales_migrate.php --apply         creates what is missing (safe to run again)
 *   php sales_migrate.php --sqlite=FILE   use this SQLite file instead of the configured database
 *
 * What it adds (nothing is removed, renamed or overwritten):
 *   - table departments (+ 5 rows: Online Sales active; Offline Sales, B2B, Group / Corporate / MICE,
 *     Influencer inactive)
 *   - columns users.department_id, users.manager_id, users.is_available (default 1), users.signup_source (Part 2B)
 *   - indexes idx_users_department, idx_users_manager
 *   - table sales_audit_log
 * Existing users are untouched: the new columns are empty (NULL) or 1 for everyone.
 * Back up the database first.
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
require_once __DIR__ . '/sales_actions.php';

if ($sqliteOverride !== null) {
    if (!is_file($sqliteOverride)) { fwrite(STDERR, "SQLite file not found: $sqliteOverride\n"); exit(2); }
    $pdo = new PDO('sqlite:' . $sqliteOverride);
    $where = "SQLite file $sqliteOverride";
} elseif (strtolower((string)DB_CONNECTION) === 'mysql') {
    $pdo = new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS);
    $where = 'MySQL database ' . DB_NAME;
} else {
    $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
    $where = 'SQLite file backend/database.sqlite';
}
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

echo "Online Sales setup - " . ($apply ? "APPLY" : "DRY RUN (nothing is changed)") . "\n";
echo "Database: $where\n\n";

$counted = ['users', 'leads', 'bookings'];
$countAll = function () use ($pdo, $counted) {
    $out = [];
    foreach ($counted as $t) { try { $out[$t] = (int)$pdo->query("SELECT COUNT(*) FROM $t")->fetchColumn(); } catch (Throwable $e) { $out[$t] = null; } }
    return $out;
};
$beforeAll = $countAll();
$before = (int)$beforeAll['users'];
try {
    $steps = salesMigrate($pdo, $apply);
} catch (Throwable $e) {
    fwrite(STDERR, "FAILED: " . $e->getMessage() . "\nNothing after the failed step was done. Re-run after fixing; finished steps are skipped.\n");
    exit(1);
}
foreach ($steps as $s) echo "  $s\n";
$after = (int)$pdo->query("SELECT COUNT(*) FROM users")->fetchColumn();

echo "\nUsers before: $before, after: $after" . ($before === $after ? " (unchanged, as expected)" : " (CHANGED - please report this)") . "\n";
$afterAll = $countAll();
foreach (['leads', 'bookings'] as $t) {
    echo ucfirst($t) . " before: {$beforeAll[$t]}, after: {$afterAll[$t]}" . ($beforeAll[$t] === $afterAll[$t] ? " (unchanged, as expected)" : " (CHANGED - please report this)") . "\n";
}
if ($apply) {
    require_once __DIR__ . '/sales_schema.php';
    $ok = salesTableExists($pdo, 'departments') && salesTableExists($pdo, 'sales_audit_log')
        && salesColumnExists($pdo, 'users', 'department_id') && salesColumnExists($pdo, 'users', 'manager_id')
        && salesColumnExists($pdo, 'users', 'is_available') && salesPipelineSchemaReady($pdo);
    echo $ok ? "Done: Online Sales tables and columns are in place.\n" : "NOT complete: run again and send the output.\n";
    exit($ok ? 0 : 1);
}
$needed = count(array_filter($steps, fn($s) => strpos($s, 'NEEDED') === 0));
echo $needed ? "$needed step(s) needed. Run again with --apply to make them.\n" : "Nothing to do: everything is already in place.\n";
