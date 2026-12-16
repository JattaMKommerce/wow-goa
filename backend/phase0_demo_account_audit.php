<?php
/**
 * WOW GOA — Phase 0 demo / shared-password account audit.
 *
 * COMMAND LINE ONLY (blocked from the web by backend/.htaccess and by the check below).
 *
 *   php phase0_demo_account_audit.php                       # READ ONLY report
 *   php phase0_demo_account_audit.php --disable=ID1,ID2     # disable exactly these account ids
 *   php phase0_demo_account_audit.php --sqlite=PATH         # use a specific SQLite file (sandbox)
 *
 * The report lists:
 *   - every known demo account (by username / email / id used by the old demo code), and
 *   - every staff / vendor / partner / driver account whose CURRENT password is one of the
 *     passwords that were published in the old code (it never says which one),
 * together with signs of real use (last activity, bookings, leads, wallet entries), so you can
 * decide which ones are safe to disable.
 *
 * --disable only changes status (users: 'disabled', drivers: 'Suspended'). It never deletes an
 * account or any of its data, and it can be undone by setting the status back to active.
 * It never prints a password.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Forbidden: run from the command line only.');
}

$disable = [];
$sqliteOverride = null;
foreach ($argv as $a) {
    if (strpos($a, '--disable=') === 0) $disable = array_values(array_filter(array_map('trim', explode(',', substr($a, 10)))));
    if (strpos($a, '--sqlite=') === 0) $sqliteOverride = substr($a, 9);
}

require_once __DIR__ . '/config.php';
if ($sqliteOverride !== null) {
    $pdo = new PDO('sqlite:' . $sqliteOverride);
} elseif (strtolower((string)DB_CONNECTION) === 'mysql') {
    $pdo = new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS);
} else {
    $pdo = new PDO('sqlite:' . __DIR__ . '/database.sqlite');
}
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

// Passwords that appeared in the old code / login screen (checked against the stored hash only).
$published = ['superadmin123', 'superadmin', 'admin@2026', 'Admin@2026', 'admin', 'Admin@Goa2026', 'subadmin@2026',
    'Hotel@Goa2026', 'hotel@goa2026', 'hotel@2026', 'hotel123', 'Flight@Goa2026', 'flight@goa2026', 'flight@2026', 'flight123',
    'Vendor@Goa2026', 'vendor@goa2026', 'vendor@2026', 'Vendor@Fleet26', 'aaaa@2004', 'aaaa@2026', 'aaaa', '123456789',
    'Partner@Goa2026', 'Activity@Goa2026', 'Driver@2004', 'Driver@123', 'Ops@Goa2026', 'Pass@123', '1234'];
$demoUsernames = ['superadmin', 'admin', 'vendor', 'hotel_vendor', 'flight_vendor', 'activity_vendor', 'aaaa', 'rahul_subadmin', 'partner_a', 'driver', 'goa_operations'];
$demoEmails = ['superadmin@gmail.com', 'admin@gmail.com', 'vendor@tripgalileo.com', 'hotel_vendor@tripgalileo.com', 'flight_vendor@tripgalileo.com',
    'activity_vendor@tripgalileo.com', 'aaaa@gmail.com', 'subadmin@tripgalileo.com', 'partner_a@agency.com', 'driver@gmail.com', 'driver@wowgoa.com', 'operations@wowgoa.com'];
$demoIds = ['u-1', 'u-2', 'u-3', 'u-4', 'u-5', 'u-6', 'u-sub-1', 'u-1788847828887', 'u-act-demo-1', 'u-b2b-demo-a', 'u-drv-1',
    'drv-1', 'drv-suresh', 'drv-ramesh', 'drv-anil'];

function auCount(PDO $pdo, string $sql, array $args): string {
    try { $st = $pdo->prepare($sql); $st->execute($args); return (string)(int)$st->fetchColumn(); } catch (Throwable $e) { return '-'; }
}
function auUsesPublished(array $row, array $published): bool {
    $h = (string)($row['password_hash'] ?? '');
    $plain = (string)($row['plain_password'] ?? '');
    foreach ($published as $pw) {
        if ($plain !== '' && hash_equals($plain, $pw)) return true;
        if (preg_match('/^\$(2[aby]|argon2id?)\$/', $h) && password_verify($pw, $h)) return true;
        if ($h !== '' && !preg_match('/^\$/', $h) && hash_equals($h, $pw)) return true;
    }
    return false;
}

$rows = [];
$userCols = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
    ? array_column($pdo->query("PRAGMA table_info(users)")->fetchAll(PDO::FETCH_ASSOC), 'name')
    : array_column($pdo->query("SHOW COLUMNS FROM users")->fetchAll(PDO::FETCH_ASSOC), 'Field');
$plainSel = in_array('plain_password', $userCols, true) ? 'plain_password' : "'' AS plain_password";
$lastSel = in_array('last_active_at', $userCols, true) ? 'last_active_at' : "'' AS last_active_at";
foreach ($pdo->query("SELECT id, username, name, email, role, status, created_at, $lastSel, password_hash, $plainSel FROM users WHERE role IS NULL OR role <> 'customer'")->fetchAll(PDO::FETCH_ASSOC) as $u) {
    $isDemo = in_array(strtolower((string)$u['username']), $demoUsernames, true) || in_array(strtolower((string)$u['email']), $demoEmails, true) || in_array((string)$u['id'], $demoIds, true)
        || preg_match('/^test[_-]/i', (string)$u['id']) || preg_match('/^test[_-]/i', (string)$u['username']); // accounts left by automated test scripts
    $weak = auUsesPublished($u, $published);
    if (!$isDemo && !$weak) continue;
    $rows[] = [
        'table' => 'users', 'id' => $u['id'], 'username' => $u['username'], 'role' => $u['role'], 'status' => $u['status'],
        'demo_name' => $isDemo ? 'yes' : 'no', 'published_password' => $weak ? 'YES' : 'no',
        'last_active' => $u['last_active_at'] ?: '-', 'created' => $u['created_at'] ?: '-',
        'bookings' => auCount($pdo, "SELECT COUNT(*) FROM bookings WHERE vendor_id = ? OR b2b_partner_id = ?", [$u['id'], $u['id']]),
        'leads' => auCount($pdo, "SELECT COUNT(*) FROM leads WHERE LOWER(TRIM(assigned_to)) IN (LOWER(?), LOWER(?), LOWER(?))", [(string)$u['username'], (string)$u['id'], trim((string)($u['name'] ?? '')) ?: (string)$u['id']]),
        'wallet_tx' => auCount($pdo, "SELECT COUNT(*) FROM wallet_transactions WHERE vendor_id = ?", [$u['id']]),
    ];
}
$drvCols = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
    ? array_column($pdo->query("PRAGMA table_info(drivers)")->fetchAll(PDO::FETCH_ASSOC), 'name')
    : array_column($pdo->query("SHOW COLUMNS FROM drivers")->fetchAll(PDO::FETCH_ASSOC), 'Field');
$dPlain = in_array('plain_password', $drvCols, true) ? 'plain_password' : "'' AS plain_password";
foreach ($pdo->query("SELECT id, email, name, status, created_at, password_hash, $dPlain FROM drivers")->fetchAll(PDO::FETCH_ASSOC) as $d) {
    $isDemo = in_array((string)$d['id'], $demoIds, true) || in_array(strtolower((string)$d['email']), $demoEmails, true);
    $weak = auUsesPublished($d, $published);
    if (!$isDemo && !$weak) continue;
    $rows[] = [
        'table' => 'drivers', 'id' => $d['id'], 'username' => $d['email'], 'role' => 'driver', 'status' => $d['status'],
        'demo_name' => $isDemo ? 'yes' : 'no', 'published_password' => $weak ? 'YES' : 'no',
        'last_active' => '-', 'created' => $d['created_at'] ?: '-',
        'bookings' => auCount($pdo, "SELECT COUNT(*) FROM bookings WHERE assigned_driver_id = ?", [$d['id']]),
        'leads' => '-', 'wallet_tx' => '-',
    ];
}

echo "Phase 0 demo / shared-password account audit (" . ($disable ? 'DISABLE MODE' : 'READ ONLY') . ")\n\n";
echo str_pad('table', 8) . str_pad('id', 22) . str_pad('username/email', 34) . str_pad('role', 15) . str_pad('status', 10)
    . str_pad('demo', 6) . str_pad('pub.pw', 8) . str_pad('last active', 21) . str_pad('bookings', 9) . str_pad('leads', 7) . "wallet\n";
foreach ($rows as $r) {
    echo str_pad($r['table'], 8) . str_pad(substr((string)$r['id'], 0, 21), 22) . str_pad(substr((string)$r['username'], 0, 33), 34)
        . str_pad((string)$r['role'], 15) . str_pad((string)$r['status'], 10) . str_pad($r['demo_name'], 6) . str_pad($r['published_password'], 8)
        . str_pad(substr((string)$r['last_active'], 0, 19), 21) . str_pad($r['bookings'], 9) . str_pad($r['leads'], 7) . $r['wallet_tx'] . "\n";
}
echo "\n" . count($rows) . " account(s) listed. 'pub.pw = YES' means its current password is one that was published in the old code:\n"
    . "if the account is really used, reset its password (Super Admin > Reset password) instead of disabling it.\n";

if ($disable) {
    $known = [];
    foreach ($rows as $r) $known[$r['id']] = $r['table'];
    $pdo->beginTransaction();
    foreach ($disable as $id) {
        if (!isset($known[$id])) { echo "SKIPPED $id: not in the list above (only listed accounts can be disabled here)\n"; continue; }
        if ($known[$id] === 'users') $pdo->prepare("UPDATE users SET status = 'disabled' WHERE id = ?")->execute([$id]);
        else $pdo->prepare("UPDATE drivers SET status = 'Suspended' WHERE id = ?")->execute([$id]);
        echo "DISABLED {$known[$id]}:$id (no data deleted; set status back to active to undo)\n";
    }
    $pdo->commit();
}
