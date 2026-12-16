<?php
/**
 * WOW GOA two-step login - database setup. COMMAND LINE ONLY (blocked from the web by
 * backend/.htaccess and by the check below).
 *
 *   php security_migrate.php                 dry run: lists what is missing, changes nothing
 *   php security_migrate.php --apply         creates what is missing (safe to run again)
 *   php security_migrate.php --sqlite=FILE   use this SQLite file instead of the configured database
 *
 * What it adds (nothing is removed, renamed or overwritten):
 *   - table user_mfa (one row per account that sets up two-step login; empty to start with)
 *   - table account_security_audit_log, if it is not there yet (normally it already is)
 *   - column users.must_change_password (0 for everyone) and table account_setup_links (empty): Part 2B,
 *     temporary passwords must be replaced at the first sign-in; set-password links are stored as hashes
 * Nobody's sign-in changes until they switch two-step login on themselves.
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
require_once __DIR__ . '/security_mfa.php';
require_once __DIR__ . '/account_setup.php';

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

echo "Two-step login + account setup - " . ($apply ? "APPLY" : "DRY RUN (nothing is changed)") . "\n";
echo "Database: $where\n\n";

$countUsers = function () use ($pdo) {
    try { return (int)$pdo->query("SELECT COUNT(*) FROM users")->fetchColumn(); } catch (Throwable $e) { return null; }
};
$before = $countUsers();
$steps = [];
try {
    $steps = wgMfaSchemaSteps($pdo, $apply);
    $steps = array_merge($steps, wgAccountSetupSchemaSteps($pdo, $apply));
    if (wgMfaTableExists($pdo, 'account_security_audit_log')) {
        $steps[] = 'ok      table account_security_audit_log exists';
    } elseif ($apply) {
        $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
        $pdo->exec("CREATE TABLE IF NOT EXISTS account_security_audit_log (
            id VARCHAR(40) PRIMARY KEY, action VARCHAR(60) NOT NULL, outcome VARCHAR(20) NOT NULL,
            target_table VARCHAR(20) DEFAULT NULL, target_id VARCHAR(100) DEFAULT NULL, target_role VARCHAR(30) DEFAULT NULL,
            actor_id VARCHAR(100) DEFAULT NULL, actor_role VARCHAR(30) DEFAULT NULL, ip VARCHAR(45) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL)$tail");
        $steps[] = 'DONE    table account_security_audit_log created';
    } else {
        $steps[] = 'NEEDED  table account_security_audit_log';
    }
} catch (Throwable $e) {
    fwrite(STDERR, "FAILED: " . $e->getMessage() . "\nRe-run after fixing; finished steps are skipped.\n");
    exit(1);
}
foreach ($steps as $s) echo "  $s\n";
$after = $countUsers();
echo "\nUsers before: $before, after: $after" . ($before === $after ? " (unchanged, as expected)" : " (CHANGED - please report this)") . "\n";
if ($apply) {
    $ok = wgMfaTableExists($pdo, 'user_mfa') && wgMfaTableExists($pdo, 'account_security_audit_log') && wgAccountSetupReady($pdo);
    echo $ok ? "Done: two-step login and account setup tables are in place.\n" : "NOT complete: run again and send the output.\n";
    exit($ok ? 0 : 1);
}
$needed = count(array_filter($steps, fn($s) => strpos($s, 'NEEDED') === 0));
echo $needed ? "$needed step(s) needed. Run again with --apply (back up the database first).\n" : "Nothing to do.\n";
exit(0);
