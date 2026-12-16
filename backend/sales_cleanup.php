<?php
/**
 * WOW GOA Online Sales - delete private photos (field-visit selfies, task evidence) older than each
 * department's photo_keep_days (default 180). Part 6: also run every day by cron (selfies auto-delete). Command line only; blocked from the web by .htaccess.
 *
 *   php sales_cleanup.php            dry run: lists what would be deleted
 *   php sales_cleanup.php --apply    deletes the files and clears the references
 *   php sales_cleanup.php --apply --sqlite=FILE   (local testing)
 *
 * Suggested cron (daily 03:30): php ~/public_html/backend/sales_cleanup.php --apply
 */
if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Command line only.\n"); }

$apply = in_array('--apply', $argv, true);
$sqliteFile = null;
foreach ($argv as $a) if (strpos($a, '--sqlite=') === 0) $sqliteFile = substr($a, 9);

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/sales_actions.php';
require_once __DIR__ . '/sales_schema.php';
require_once __DIR__ . '/sales_pipeline.php';
require_once __DIR__ . '/sales_work.php';

if ($sqliteFile) {
    $pdo = new PDO('sqlite:' . $sqliteFile);
} elseif (strtolower((string)DB_CONNECTION) === 'mysql') {
    $pdo = new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS);
} else {
    $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
}
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
if (!salesPipelineSchemaReady($pdo)) exit("Online Sales is not set up here (run sales_migrate.php first).\n");

echo "Online Sales photo clean-up - " . ($apply ? "APPLY" : "DRY RUN") . "\n";
$dir = salesPhotoDir();
$deleted = 0;
foreach ($pdo->query("SELECT * FROM departments")->fetchAll(PDO::FETCH_ASSOC) as $dept) {
    $days = max(7, (int)salesDeptSettings($dept)['photo_keep_days']);
    $before = gmdate('Y-m-d H:i:s', time() - $days * 86400);
    $jobs = [
        ['sales_visits', 'check_in_photo', 'check_in_at'],
        ['sales_visits', 'check_out_photo', 'check_in_at'],
        ['sales_tasks', 'evidence_photo', 'completed_at'],
    ];
    foreach ($jobs as [$table, $col, $dateCol]) {
        $st = $pdo->prepare("SELECT id, $col AS photo FROM $table WHERE department_id = ? AND $col IS NOT NULL AND $dateCol < ?");
        $st->execute([$dept['id'], $before]);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            echo "  {$dept['code']}: $table $col {$r['id']} (older than $days days)\n";
            if (!$apply) continue;
            if (preg_match('/^[a-f0-9]{32}\.img$/', (string)$r['photo'])) {
                foreach (array_unique([$dir, salesPhotoLegacyDir()]) as $d) if (is_file("$d/{$r['photo']}")) @unlink("$d/{$r['photo']}");
            }
            $pdo->prepare("UPDATE $table SET $col = NULL WHERE id = ?")->execute([$r['id']]);
            $deleted++;
        }
    }
}
echo $apply ? "Done: $deleted photo(s) deleted.\n" : "Dry run finished. Run with --apply to delete.\n";
