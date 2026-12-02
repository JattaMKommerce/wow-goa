<?php
/**
 * Tour guide housekeeping - run every 5 minutes from cPanel cron (command line only):
 *   php /home/<account>/public_html/backend/guide_cron.php
 * Expires unanswered requests, cancels unpaid bookings at tour time, alerts admin about tours not completed,
 * flags bookings of suspended guides, and deletes GPS points older than the retention period (30 days).
 * The same checks also run automatically (at most once a minute) whenever guide pages are used.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/config.php';
$dbConnection = defined('DB_CONNECTION') ? strtolower(DB_CONNECTION) : strtolower($_ENV['DB_CONNECTION'] ?? 'sqlite');
if ($dbConnection === 'mysql' && defined('DB_HOST') && DB_HOST) {
    $pdo = new PDO("mysql:host=" . DB_HOST . ";port=" . DB_PORT . ";dbname=" . DB_NAME . ";charset=utf8mb4", DB_USER, DB_PASS);
} else {
    $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
}
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
if (!function_exists('authenticateRequest')) { function authenticateRequest($pdo, $required = false) { return null; } }
// in-app notifications use the same helper as api.php when available
if (!function_exists('createAuthoritativeNotification')) {
    function createAuthoritativeNotification($pdo, $userId, $role, $type, $title, $message, $refType = null, $refId = null, $partnerId = null) {
        $now = gmdate('Y-m-d H:i:s');
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            $pdo->prepare('INSERT INTO notifications (user_id, role, type, title, message, reference_type, reference_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)')->execute([$userId ?: 'admin', $role, $type, $title, $message, $refType, $refId, $now]);
        } else {
            $pdo->prepare('INSERT INTO notifications (id, user_id, role, type, title, message, reference_type, reference_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')->execute(['notif_' . uniqid(), $userId ?: 'admin', $role, $type, $title, $message, $refType, $refId, $now]);
        }
    }
}
if (is_file(__DIR__ . '/MailerService.php')) require_once __DIR__ . '/MailerService.php';
require_once __DIR__ . '/guide_actions.php';
require_once __DIR__ . '/guide_booking_actions.php';
guideEnsureSchema($pdo);
gbEnsureSchema($pdo);
echo json_encode(gbMaintenance($pdo, true)) . "\n";
