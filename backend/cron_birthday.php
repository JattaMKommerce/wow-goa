<?php
// backend/cron_birthday.php
// Automated Daily Birthday Job for WOW GOA
// Can be run via CLI (`php cron_birthday.php`) or Webhook / Cron URL

// --- Access guard ---------------------------------------------------------------
// From the command line (cPanel cron "php /home/.../cron_birthday.php") it always runs.
// Opened by URL it needs ?key=<CRON_SECRET> (or header "X-Cron-Key"), where CRON_SECRET
// is set in backend/.env. If no CRON_SECRET is configured, URL access is refused.
if (PHP_SAPI !== 'cli') {
    require_once __DIR__ . '/config.php'; // loads backend/.env
    $wgCronSecret = (string)(getenv('CRON_SECRET') ?: '');
    $wgCronKey = (string)($_GET['key'] ?? ($_SERVER['HTTP_X_CRON_KEY'] ?? ''));
    if ($wgCronSecret === '' || !hash_equals($wgCronSecret, $wgCronKey)) {
        http_response_code(403);
        header('Content-Type: application/json; charset=UTF-8');
        echo json_encode(['success' => false, 'error' => 'Forbidden']);
        exit;
    }
}

header("Content-Type: application/json; charset=UTF-8");

require_once __DIR__ . '/config.php';

try {
    $pdo = new PDO("mysql:host=" . DB_HOST . ";port=" . DB_PORT . ";dbname=" . DB_NAME . ";charset=utf8mb4", DB_USER, DB_PASS);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
} catch (Exception $e) {
    try {
        $sqlitePath = __DIR__ . '/database.sqlite';
        $pdo = new PDO("sqlite:$sqlitePath");
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    } catch (Exception $e2) {
        echo json_encode(["success" => false, "error" => "Database connection failed"]);
        exit(1);
    }
}

// Birthday emails (real sending through the site's mail settings) - see birthday_core.php
require_once __DIR__ . '/birthday_core.php';
echo json_encode(wgBdayRun($pdo));
