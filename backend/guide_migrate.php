<?php
/**
 * Tour guide module - create tables (migration) or remove them (rollback).
 *
 *   php guide_migrate.php            create / update the guide tables and default settings
 *   php guide_migrate.php --rollback --yes
 *                                    drop ONLY the guide_* / tour_guides tables, delete users with role 'guide'
 *                                    and the private guide files. Nothing else is touched.
 *
 * Command line only (blocked from the web by backend/.htaccess and the check below).
 * The tables are also created automatically the first time any guide action runs.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require_once __DIR__ . '/config.php';
// Same connection rule as api.php: MySQL when configured, otherwise the local SQLite file.
$pdo = null;
$dbConnection = defined('DB_CONNECTION') ? strtolower(DB_CONNECTION) : strtolower($_ENV['DB_CONNECTION'] ?? 'sqlite');
if ($dbConnection === 'mysql' && defined('DB_HOST') && DB_HOST) {
    $pdo = new PDO("mysql:host=" . DB_HOST . ";port=" . DB_PORT . ";dbname=" . DB_NAME . ";charset=utf8mb4", DB_USER, DB_PASS);
} else {
    if (!is_file(__DIR__ . '/database.sqlite')) { fwrite(STDERR, "database.sqlite not found\n"); exit(1); }
    $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
}
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
if (!function_exists('authenticateRequest')) { function authenticateRequest($pdo, $required = false) { return null; } }
require_once __DIR__ . '/guide_actions.php';
require_once __DIR__ . '/guide_booking_actions.php';

$args = array_slice($argv, 1);
$driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);

if (in_array('--rollback', $args, true)) {
    if (!in_array('--yes', $args, true)) {
        fwrite(STDERR, "Rollback deletes all tour guide data. Run again with --rollback --yes to confirm.\n");
        exit(1);
    }
    // Children first (foreign keys).
    $tables = ['guide_chat_reads', 'guide_booking_messages', 'guide_reviews', 'guide_audit_logs', 'guide_location_logs', 'guide_tracking_sessions', 'guide_payments', 'guide_booking_events', 'guide_bookings',
        'guide_availability', 'guide_application_reviews', 'guide_documents', 'guide_settings', 'tour_guides'];
    foreach ($tables as $t) {
        try { $pdo->exec("DROP TABLE IF EXISTS $t"); echo "dropped $t\n"; } catch (Throwable $e) { echo "could not drop $t: " . $e->getMessage() . "\n"; }
    }
    try {
        $n = $pdo->exec("DELETE FROM users WHERE role = 'guide'");
        echo "removed $n guide login accounts\n";
    } catch (Throwable $e) { echo "users cleanup failed: " . $e->getMessage() . "\n"; }
    try {
        $pdo->exec("DELETE FROM notifications WHERE reference_type IN ('tour_guide', 'guide_booking')");
        echo "removed guide notifications\n";
    } catch (Throwable $e) {}
    $dir = __DIR__ . '/private_uploads/guides';
    $files = is_dir($dir) ? glob($dir . '/*') : [];
    foreach ($files as $f) if (is_file($f)) @unlink($f);
    echo "removed " . count($files) . " private guide files\n";
    echo "Rollback complete ($driver).\n";
    exit(0);
}

guideEnsureSchema($pdo);
gbEnsureSchema($pdo);
$want = ['guide_booking_messages', 'guide_chat_reads', 'guide_reviews', 'guide_audit_logs', 'tour_guides', 'guide_documents', 'guide_application_reviews', 'guide_availability', 'guide_bookings',
    'guide_booking_events', 'guide_tracking_sessions', 'guide_location_logs', 'guide_payments', 'guide_settings'];
$ok = 0;
foreach ($want as $t) {
    try { $pdo->query("SELECT COUNT(*) FROM $t")->fetchColumn(); echo "ok      $t\n"; $ok++; }
    catch (Throwable $e) { echo "MISSING $t: " . $e->getMessage() . "\n"; }
}
echo "$ok / " . count($want) . " guide tables ready ($driver).\n";
exit($ok === count($want) ? 0 : 1);
