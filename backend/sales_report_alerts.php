<?php
/**
 * WOW GOA Online Sales - Part 6: daily report cut-off alert. Command line only (cron).
 *
 * After each department's report_cutoff (India time, default 20:00), anyone who has not SENT today's work report:
 *   - an executive  -> an alert to their Sales Head
 *   - a Sales Head  -> an alert to every Super Admin
 * Each alert is sent once per person per day (table sales_report_alerts).
 *
 *   php sales_report_alerts.php            dry run: lists who would be alerted
 *   php sales_report_alerts.php --apply    sends the alerts
 *   php sales_report_alerts.php --apply --sqlite=FILE   (local testing)   --now="2026-12-16 21:00"  (India time, testing)
 *
 * Suggested cron (every 30 minutes): php ~/public_html/backend/sales_report_alerts.php --apply
 */
if (PHP_SAPI !== 'cli') { http_response_code(403); exit("Command line only.\n"); }

$apply = in_array('--apply', $argv, true);
$sqliteFile = null; $nowArg = null;
foreach ($argv as $a) {
    if (strpos($a, '--sqlite=') === 0) $sqliteFile = substr($a, 9);
    if (strpos($a, '--now=') === 0) $nowArg = substr($a, 6);
}

require_once __DIR__ . '/config.php';
require_once __DIR__ . '/sales_actions.php';
require_once __DIR__ . '/sales_schema.php';
require_once __DIR__ . '/sales_pipeline.php';

if ($sqliteFile) {
    $pdo = new PDO('sqlite:' . $sqliteFile);
} elseif (strtolower((string)DB_CONNECTION) === 'mysql') {
    $pdo = new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS);
} else {
    $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
}
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
if (!salesPipelineSchemaReady($pdo) || !salesTableExists($pdo, 'sales_report_alerts')) exit("Online Sales is not set up here (run sales_migrate.php --apply first).\n");

$nowIst = $nowArg ? new DateTimeImmutable($nowArg, salesTz()) : new DateTimeImmutable('now', salesTz());
$today = $nowIst->format('Y-m-d');
$hm = $nowIst->format('H:i');
echo "Daily report cut-off alerts - " . ($apply ? 'APPLY' : 'DRY RUN') . " - India time $today $hm\n";

$supers = $pdo->query("SELECT id FROM users WHERE role IN ('superadmin', 'super_admin') AND LOWER(COALESCE(status, 'active')) = 'active'")->fetchAll(PDO::FETCH_COLUMN);
$sent = 0;
foreach ($pdo->query("SELECT * FROM departments WHERE is_active = 1")->fetchAll(PDO::FETCH_ASSOC) as $dept) {
    $cut = (string)salesDeptSettings($dept)['report_cutoff'];
    if ($hm < $cut) { echo "  {$dept['code']}: before the cut-off ($cut), nothing to do.\n"; continue; }
    $head = salesDepartmentHead($pdo, $dept);
    $st = $pdo->prepare("SELECT id, name, username, role FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') AND LOWER(status) = 'active'");
    $st->execute([$dept['id']]);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) {
        $r = $pdo->prepare("SELECT status FROM sales_work_reports WHERE user_id = ? AND report_date = ?");
        $r->execute([$u['id'], $today]);
        $status = $r->fetchColumn();
        if (in_array($status, ['submitted', 'approved'], true)) continue;
        $name = $u['name'] ?: $u['username'];
        $to = $u['role'] === 'sales_executive' ? ($head ? [(string)$head['id']] : []) : array_map('strval', $supers);
        foreach ($to as $rcpt) {
            $chk = $pdo->prepare("SELECT 1 FROM sales_report_alerts WHERE user_id = ? AND report_date = ? AND alerted_user_id = ?");
            $chk->execute([$u['id'], $today, $rcpt]);
            if ($chk->fetchColumn()) continue;
            echo "  {$dept['code']}: $name (" . ($u['role'] === 'sales_head' ? 'Head' : 'executive') . ") has not sent today's report -> alert to $rcpt\n";
            if (!$apply) continue;
            salesNotify($pdo, $rcpt, "Work report not sent: $name", "$name has not sent the work report for $today (cut-off $cut).", 'report_missing', (string)$u['id'], $u['role'] === 'sales_head' ? 'superadmin' : '');
            $pdo->prepare("INSERT INTO sales_report_alerts (id, user_id, report_date, alerted_user_id, created_at) VALUES (?, ?, ?, ?, ?)")
                ->execute([salesNewId('ral'), $u['id'], $today, $rcpt, salesNow()]);
            $sent++;
        }
    }
}
echo $apply ? "Done: $sent alert(s) sent.\n" : "Dry run finished. Run with --apply to send.\n";
