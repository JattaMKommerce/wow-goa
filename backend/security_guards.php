<?php
/**
 * Login + ownership checks for actions that were open to anyone:
 *   1. Vendor payment methods (UPI / QR / bank) - add, update, save, delete.
 *      Without this, anyone could swap a vendor's QR and receive the customer's money.
 *   2. Private document uploads (ID proofs etc.) - stored outside the public site and
 *      only served through the API to staff or the owner.
 *
 * Loaded by api.php before the matching actions run. Rules:
 *   - Staff (admin / superadmin) may manage any vendor's records.
 *   - A vendor may manage only their own (fleet demo aliases such as vendor-1 = u-4 included).
 *   - Everyone else is refused.
 */

const WG_GUARD_STAFF_ROLES = ['admin', 'superadmin', 'super_admin'];
const WG_GUARD_VENDOR_ROLES = ['vendor', 'hotel_vendor', 'flight_vendor', 'activity_vendor', 'taxi_vendor', 'guide'];

function wgGuardDeny(int $code, string $msg): void {
    http_response_code($code);
    echo json_encode(['success' => false, 'error' => $msg]);
    exit;
}

/** Canonical owner id: the demo fleet accounts share one wallet / payment setup. */
function wgGuardCanonicalVendor(string $id): string {
    $aliases = ['vendor' => 'u-4', 'vendor-1' => 'u-4', 'vendor-2' => 'u-4', 'vendor-3' => 'u-5', 'hotel_vendor' => 'u-5', 'vendor-4' => 'u-6', 'flight_vendor' => 'u-6'];
    $id = trim($id);
    return $aliases[$id] ?? $id;
}

function wgGuardIsStaff(?array $actor): bool {
    return $actor && in_array(strtolower(trim((string)($actor['role'] ?? ''))), WG_GUARD_STAFF_ROLES, true);
}

/** Signed-in actor, or a 401 response. */
function wgGuardActor(PDO $pdo): array {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) wgGuardDeny(401, 'Please sign in again to continue.');
    return $actor;
}

/** True when $actor may manage records belonging to $ownerId. */
function wgGuardOwns(array $actor, string $ownerId): bool {
    if (wgGuardIsStaff($actor)) return true;
    $role = strtolower(trim((string)($actor['role'] ?? '')));
    if (!in_array($role, WG_GUARD_VENDOR_ROLES, true)) return false;
    $ownerId = trim($ownerId);
    return $ownerId !== '' && wgGuardCanonicalVendor($ownerId) === wgGuardCanonicalVendor((string)$actor['id']);
}

/**
 * Payment-method writes. Runs before the original handlers, which stay unchanged.
 * For new records a vendor's own id is filled in when vendor_id is missing.
 */
function wgGuardPaymentMethodAction(PDO $pdo, string $action, &$payload): void {
    $actor = wgGuardActor($pdo);
    $isStaff = wgGuardIsStaff($actor);
    $role = strtolower(trim((string)($actor['role'] ?? '')));
    if (!$isStaff && !in_array($role, WG_GUARD_VENDOR_ROLES, true)) {
        wgGuardDeny(403, 'Only vendors and WOW GOA admins can change payment methods.');
    }
    if (!is_array($payload)) $payload = [];

    // Approving a hotel payment method is an admin decision.
    if ($action === 'approve_hotel_payment_method') {
        if (!$isStaff) wgGuardDeny(403, 'Only WOW GOA admins can approve payment methods.');
        return;
    }

    $table = in_array($action, ['save_hotel_payment_method'], true) ? 'hotel_payment_methods' : 'vendor_payment_methods';
    $id = trim((string)($payload['id'] ?? ''));

    // Existing record: the stored owner decides, never the vendor_id sent by the browser.
    $existingOwner = null;
    if ($id !== '' && $action !== 'add_vendor_payment_method') {
        try {
            $st = $pdo->prepare("SELECT vendor_id FROM $table WHERE id = ? LIMIT 1");
            $st->execute([$id]);
            $row = $st->fetch(PDO::FETCH_ASSOC);
            if ($row) $existingOwner = (string)($row['vendor_id'] ?? '');
        } catch (Throwable $e) {}
    }
    if ($existingOwner !== null) {
        if (!wgGuardOwns($actor, $existingOwner)) wgGuardDeny(403, 'You can only change your own payment methods.');
        // Keep the record with its owner even if another vendor_id is sent.
        if (!$isStaff) $payload['vendor_id'] = $existingOwner;
        return;
    }

    if (in_array($action, ['update_vendor_payment_method'], true) || ($action === 'delete_vendor_payment_method' && $id !== '')) {
        wgGuardDeny(404, 'Payment method not found.');
    }

    // New record, or delete by vendor_id + upi_id.
    $target = trim((string)($payload['vendor_id'] ?? ''));
    if ($target === '') {
        // No owner sent: the record belongs to the signed-in account (admins' own methods included).
        $payload['vendor_id'] = (string)$actor['id'];
        $target = $payload['vendor_id'];
    }
    if (!wgGuardOwns($actor, $target)) wgGuardDeny(403, 'You can only change your own payment methods.');
    if ($action === 'delete_vendor_payment_method' && trim((string)($payload['upi_id'] ?? '')) === '') {
        wgGuardDeny(400, 'Payment method id is required.');
    }
    // A hotel payment method must belong to one of the vendor's own hotels.
    if ($action === 'save_hotel_payment_method' && !$isStaff) {
        $hid = trim((string)($payload['hotel_id'] ?? ''));
        try {
            $st = $pdo->prepare("SELECT vendor_id FROM hotels WHERE id = ? LIMIT 1");
            $st->execute([$hid]);
            $owner = (string)$st->fetchColumn();
        } catch (Throwable $e) { $owner = ''; }
        if ($owner === '' || !wgGuardOwns($actor, $owner)) wgGuardDeny(403, 'You can only add payment methods to your own hotels.');
    }
}

// ---------------------------------------------------------------------------
// Accounts, wallets and booking payments
// ---------------------------------------------------------------------------

/** Actions guarded by wgGuardMoneyAndAccountAction (checked before the original handlers run). */
const WG_GUARD_MONEY_ACTIONS = [
    'delete_user', 'superadmin_delete_user',
    'top_up_wallet', 'recharge_wallet', 'approve_recharge',
    'verify_booking_payment', 'confirm_booking', 'reject_booking_payment',
    'request_settlement', 'approve_settlement',
];

function wgGuardRole(array $actor): string {
    return strtolower(trim((string)($actor['role'] ?? '')));
}

function wgGuardRequireStaff(array $actor, string $what): void {
    if (!wgGuardIsStaff($actor)) wgGuardDeny(403, "Only WOW GOA Admin or Super Admin can $what.");
}

/** Wallet top-ups are limited to a sane range (whole rupees). */
function wgGuardAmount($v, int $max = 1000000): float {
    if (!is_numeric($v)) wgGuardDeny(400, 'Enter a valid amount.');
    $a = (float)$v;
    if ($a <= 0 || $a > $max) wgGuardDeny(400, 'Amount must be between 1 and ' . number_format($max) . '.');
    return $a;
}

/** The vendor that owns a wallet must be a real vendor-type account (or a known fleet alias). */
function wgGuardVendorExists(PDO $pdo, string $vendorId): bool {
    $canon = wgGuardCanonicalVendor($vendorId);
    try {
        $st = $pdo->prepare('SELECT role FROM users WHERE id = ? LIMIT 1');
        $st->execute([$canon]);
        $role = strtolower((string)$st->fetchColumn());
        return in_array($role, WG_GUARD_VENDOR_ROLES, true);
    } catch (Throwable $e) {
        return false;
    }
}

/** Does this vendor own the booking? (booking vendor id, fleet aliases, or a hotel the vendor owns) */
function wgGuardVendorOwnsBooking(PDO $pdo, array $actor, array $b): bool {
    $vid = trim((string)($b['vendor_id'] ?? ''));
    if ($vid !== '' && wgGuardCanonicalVendor($vid) === wgGuardCanonicalVendor((string)$actor['id'])) return true;
    $item = trim((string)($b['item_id'] ?? ''));
    if ($item !== '') {
        try {
            $st = $pdo->prepare('SELECT vendor_id FROM hotels WHERE id = ? LIMIT 1');
            $st->execute([$item]);
            $owner = (string)$st->fetchColumn();
            if ($owner !== '' && wgGuardCanonicalVendor($owner) === wgGuardCanonicalVendor((string)$actor['id'])) return true;
        } catch (Throwable $e) {}
    }
    return false;
}

function wgGuardMoneyAndAccountAction(PDO $pdo, string $action, &$payload): void {
    if (!is_array($payload)) $payload = [];
    $actor = wgGuardActor($pdo);
    $role = wgGuardRole($actor);
    $isStaff = wgGuardIsStaff($actor);
    $isVendor = in_array($role, WG_GUARD_VENDOR_ROLES, true);

    // ── Delete a user account ───────────────────────────────────────────────
    if ($action === 'delete_user' || $action === 'superadmin_delete_user') {
        wgGuardRequireStaff($actor, 'delete accounts');
        $id = trim((string)($payload['id'] ?? ''));
        if ($id === '') wgGuardDeny(400, 'Missing user ID.');
        if ($id === (string)$actor['id']) wgGuardDeny(403, 'You cannot delete your own account.');
        $st = $pdo->prepare('SELECT id, role FROM users WHERE id = ? LIMIT 1');
        $st->execute([$id]);
        $target = $st->fetch(PDO::FETCH_ASSOC);
        if (!$target) wgGuardDeny(404, 'User not found.');
        $tRole = strtolower((string)$target['role']);
        if (in_array($tRole, ['superadmin', 'super_admin'], true)) wgGuardDeny(403, 'Super Admin accounts cannot be deleted here.');
        if (in_array($tRole, ['admin', 'subadmin', 'sub_admin'], true) && !in_array($role, ['superadmin', 'super_admin'], true)) {
            wgGuardDeny(403, 'Only the Super Admin can delete staff accounts.');
        }
        if ($tRole === 'guide') wgGuardDeny(409, 'Tour guide accounts are managed from Tour Guide management (suspend or reject), so their application history is kept.');
        $payload['id'] = $id;
        return;
    }

    // ── Direct wallet credit (no payment proof): staff only ────────────────
    if ($action === 'top_up_wallet') {
        wgGuardRequireStaff($actor, 'credit vendor wallets');
        $vid = trim((string)($payload['vendor_id'] ?? ''));
        if ($vid === '' || !wgGuardVendorExists($pdo, $vid)) wgGuardDeny(404, 'Vendor not found.');
        $payload['amount'] = (int)round(wgGuardAmount($payload['amount'] ?? null));
        return;
    }

    // ── Vendor asks for a wallet recharge (always waits for admin approval) ─
    if ($action === 'recharge_wallet') {
        if (!$isStaff && !$isVendor) wgGuardDeny(403, 'Only vendors can recharge a vendor wallet.');
        $vid = trim((string)($payload['vendor_id'] ?? ''));
        if ($vid === '') { $vid = (string)$actor['id']; $payload['vendor_id'] = $vid; }
        if (!wgGuardOwns($actor, $vid)) wgGuardDeny(403, 'You can only recharge your own wallet.');
        if (!wgGuardVendorExists($pdo, $vid)) wgGuardDeny(404, 'Vendor not found.');
        wgGuardAmount($payload['amount'] ?? null);
        // There is no verified online gateway: a request that only *says* "Razorpay" / "Stripe"
        // must not credit the wallet instantly. It waits for admin verification like UPI / bank.
        $pm = trim((string)($payload['payment_method'] ?? ''));
        if (in_array(strtolower($pm), ['razorpay', 'stripe'], true)) $payload['payment_method'] = $pm . ' (unverified)';
        $proof = (string)($payload['payment_proof'] ?? ($payload['payment_screenshot'] ?? ''));
        if (strpos($proof, 'private:') === 0 && !wgPrivateFileAllowed($pdo, $actor, $proof)) wgGuardDeny(403, 'Unknown payment proof. Please upload the screenshot again.');
        return;
    }

    // ── Approve / reject a wallet recharge, approve a settlement: staff only ─
    if ($action === 'approve_recharge') { wgGuardRequireStaff($actor, 'approve wallet recharges'); return; }
    if ($action === 'approve_settlement') { wgGuardRequireStaff($actor, 'approve settlements'); return; }

    if ($action === 'request_settlement') {
        if (!$isStaff && !$isVendor) wgGuardDeny(403, 'Only vendors can request a settlement.');
        $vid = trim((string)($payload['vendor_id'] ?? ''));
        if ($vid === '') { $vid = (string)$actor['id']; $payload['vendor_id'] = $vid; }
        if (!wgGuardOwns($actor, $vid)) wgGuardDeny(403, 'You can only request a settlement from your own wallet.');
        wgGuardAmount($payload['amount'] ?? null);
        return;
    }

    // ── Confirm or reject a customer's booking payment (and attach its payment proof) ─
    if (in_array($action, ['verify_booking_payment', 'confirm_booking', 'reject_booking_payment', 'update_booking_payment'], true)) {
        if ($action === 'update_booking_payment') {
            if (!$isStaff && !$isVendor) wgGuardDeny(403, 'Only the booking vendor or WOW GOA Admin can change payment details.');
            $bid = trim(ltrim((string)($payload['id'] ?? ''), '#'));
            if ($bid === '' || strlen($bid) > 100) wgGuardDeny(400, 'Missing booking ID.');
            $st = $pdo->prepare('SELECT * FROM bookings WHERE id = ? LIMIT 1');
            $st->execute([$bid]);
            $b = $st->fetch(PDO::FETCH_ASSOC);
            if (!$b) wgGuardDeny(404, 'Booking not found.');
            if (!$isStaff && !wgGuardVendorOwnsBooking($pdo, $actor, $b)) wgGuardDeny(403, 'This booking does not belong to your account.');
            // A private proof reference may only point at a proof this account is allowed to open.
            $proof = (string)($payload['payment_proof'] ?? '');
            if (strpos($proof, 'private:') === 0 && !wgPrivateFileAllowed($pdo, $actor, $proof)) wgGuardDeny(403, 'Unknown payment proof.');
            // Keep the stored payment method when only a proof is attached.
            if (!array_key_exists('payment_method', $payload) || $payload['payment_method'] === null || $payload['payment_method'] === '') $payload['payment_method'] = $b['payment_method'] ?? null;
            $payload['id'] = $bid;
            return;
        }
        if (!$isStaff && !$isVendor) wgGuardDeny(403, 'Only the booking vendor or WOW GOA Admin can verify payments.');
        $bid = trim(ltrim((string)($payload['booking_id'] ?? ''), '#'));
        if ($bid === '' || strlen($bid) > 100) wgGuardDeny(400, 'Missing booking ID.');
        $st = $pdo->prepare('SELECT * FROM bookings WHERE id = ? LIMIT 1');
        $st->execute([$bid]);
        $b = $st->fetch(PDO::FETCH_ASSOC);
        if (!$b) wgGuardDeny(404, 'Booking not found.');
        if (!$isStaff && !wgGuardVendorOwnsBooking($pdo, $actor, $b)) wgGuardDeny(403, 'This booking does not belong to your account.');

        $status = strtolower(trim((string)($b['status'] ?? '')));
        $pv = strtolower(trim((string)($b['payment_verification_status'] ?? '')));
        $feeDone = strtolower(trim((string)($b['wallet_deduction_status'] ?? ''))) === 'completed';
        if ($action === 'reject_booking_payment') {
            if ($feeDone || in_array($status, ['confirmed', 'completed'], true)) wgGuardDeny(409, 'This booking is already confirmed; its payment can no longer be rejected here.');
            if ($status === 'cancelled') wgGuardDeny(409, 'This booking is cancelled.');
        } else {
            if ($status === 'cancelled') wgGuardDeny(409, 'This booking is cancelled; its payment cannot be confirmed.');
            if (!$isStaff && ($pv === 'rejected' || $status === 'payment rejected')) wgGuardDeny(409, 'This payment was rejected. Ask WOW GOA support to reopen it.');
        }
        // The signed-in account (never the browser's vendor_id) is the one recorded as confirming.
        $payload['booking_id'] = $bid;
        $payload['vendor_id'] = $isStaff ? 'admin' : (string)$actor['id'];
        return;
    }
}

// ---------------------------------------------------------------------------
// Private documents
// ---------------------------------------------------------------------------

/** Folder outside the public website, blocked from direct web access by its own .htaccess. */
function wgPrivateDir(string $sub): string {
    $base = __DIR__ . '/private_uploads';
    $dir = $base . '/' . preg_replace('/[^a-z0-9_-]/i', '', $sub);
    if (!is_dir($dir)) @mkdir($dir, 0750, true);
    if (!is_file($base . '/.htaccess')) {
        @file_put_contents($base . '/.htaccess', "# Private files: never served directly. Read only through api.php.\n<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Order deny,allow\n  Deny from all\n</IfModule>\nOptions -Indexes\n");
    }
    if (!is_file($base . '/index.html')) @file_put_contents($base . '/index.html', '');
    return $dir;
}

/** Saves an uploaded file privately. Returns the stored name, e.g. "doc_65f....jpg". */
function wgStorePrivateUpload(array $file, string $sub, string $prefix = 'doc', int $maxBytes = 8388608): string {
    if (!isset($file['error']) || $file['error'] !== UPLOAD_ERR_OK || empty($file['tmp_name'])) {
        throw new Exception('The file did not upload. Please try again.');
    }
    if ((int)($file['size'] ?? 0) <= 0 || (int)$file['size'] > $maxBytes) {
        throw new Exception('The file is too large (maximum ' . round($maxBytes / 1048576) . ' MB).');
    }
    $ext = strtolower(pathinfo((string)($file['name'] ?? ''), PATHINFO_EXTENSION));
    $allowed = ['pdf' => 'application/pdf', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'avif' => 'image/avif'];
    if (!isset($allowed[$ext])) throw new Exception('Allowed file types: PDF, JPG, PNG, WEBP, AVIF.');
    if (function_exists('finfo_open')) {
        $fi = finfo_open(FILEINFO_MIME_TYPE);
        $mime = $fi ? (string)@finfo_file($fi, $file['tmp_name']) : '';
        $okMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/avif'];
        if ($mime !== '' && !in_array($mime, $okMimes, true)) throw new Exception('This file is not a real PDF or image.');
    }
    $name = $prefix . '_' . bin2hex(random_bytes(12)) . '.' . ($ext === 'jpeg' ? 'jpg' : $ext);
    $dest = wgPrivateDir($sub) . '/' . $name;
    if (!@move_uploaded_file($file['tmp_name'], $dest)) throw new Exception('Could not save the file.');
    return $name;
}

/** Sends a private file to the browser (inline) and stops. */
function wgStreamPrivateFile(string $sub, string $name): void {
    $name = basename($name);
    if (!preg_match('/^[a-z]+_[a-f0-9]{24}\.(pdf|jpg|png|webp|avif)$/', $name)) wgGuardDeny(404, 'File not found.');
    $path = wgPrivateDir($sub) . '/' . $name;
    if (!is_file($path)) wgGuardDeny(404, 'File not found.');
    $types = ['pdf' => 'application/pdf', 'jpg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'avif' => 'image/avif'];
    $ext = pathinfo($name, PATHINFO_EXTENSION);
    header_remove('Content-Type');
    header('Content-Type: ' . $types[$ext]);
    header('Content-Length: ' . filesize($path));
    header('Content-Disposition: inline; filename="' . $name . '"');
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    readfile($path);
    exit;
}

/**
 * upload_document (generic documents table): now needs a signed-in user, saves privately,
 * and a non-staff user may only attach documents to their own account.
 */
function wgGuardUploadDocument(PDO $pdo): void {
    $actor = wgGuardActor($pdo);
    $entityId = trim((string)($_POST['entity_id'] ?? ''));
    if (!isset($_FILES['file']) || $entityId === '' || trim((string)($_POST['entity_type'] ?? '')) === '' || trim((string)($_POST['document_type'] ?? '')) === '') {
        wgGuardDeny(400, 'Missing parameters for document upload.');
    }
    if (!wgGuardIsStaff($actor) && wgGuardCanonicalVendor($entityId) !== wgGuardCanonicalVendor((string)$actor['id'])) {
        wgGuardDeny(403, 'You can only upload documents for your own account.');
    }
    try {
        $name = wgStorePrivateUpload($_FILES['file'], 'documents', 'doc');
    } catch (Exception $e) {
        wgGuardDeny(400, $e->getMessage());
    }
    $ref = 'private:documents/' . $name;
    wgEnsureDocumentsTable($pdo);
    $st = $pdo->prepare("INSERT INTO documents (entity_type, entity_id, document_type, file_url) VALUES (?, ?, ?, ?)");
    $st->execute([mb_substr(trim((string)$_POST['entity_type']), 0, 50), mb_substr($entityId, 0, 100), mb_substr(trim((string)$_POST['document_type']), 0, 100), $ref]);
    $docId = $pdo->lastInsertId();
    echo json_encode(['success' => true, 'message' => 'Document uploaded securely.', 'document_id' => $docId, 'file_url' => $ref]);
    exit;
}

// ---------------------------------------------------------------------------
// Private payment proofs (wallet recharge screenshots, booking payment proofs, subscription receipts)
// ---------------------------------------------------------------------------
// Stored in private_uploads/payment_proofs and referenced as "private:payment_proofs/<name>".
// A small register remembers who uploaded each file, so a vendor can open only their own proofs.

function wgEnsurePrivateFilesTable(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS private_files (
            file_ref VARCHAR(120) PRIMARY KEY,
            owner_id VARCHAR(100) NOT NULL,
            owner_role VARCHAR(30) DEFAULT NULL,
            purpose VARCHAR(30) NOT NULL,
            original_name VARCHAR(190) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL
        )$tail");
    } catch (Throwable $e) {}
}

/** Staff may open any private file; anyone else only files they uploaded (fleet aliases included). */
function wgPrivateFileAllowed(PDO $pdo, array $actor, string $ref): bool {
    if (!preg_match('#^private:payment_proofs/[a-z]+_[a-f0-9]{24}\.(jpg|png|webp|avif)$#', $ref)) return false;
    wgEnsurePrivateFilesTable($pdo);
    $st = $pdo->prepare('SELECT owner_id FROM private_files WHERE file_ref = ? LIMIT 1');
    $st->execute([$ref]);
    $owner = $st->fetchColumn();
    if ($owner === false) return false;
    if (wgGuardIsStaff($actor)) return true;
    $me = wgGuardCanonicalVendor((string)$actor['id']);
    if (wgGuardCanonicalVendor((string)$owner) === $me) return true;
    if (!in_array(wgGuardRole($actor), WG_GUARD_VENDOR_ROLES, true)) return false;
    // A vendor may also see a proof attached to their own booking or their own wallet recharge.
    try {
        $st = $pdo->prepare('SELECT * FROM bookings WHERE payment_proof = ? LIMIT 5');
        $st->execute([$ref]);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) if (wgGuardVendorOwnsBooking($pdo, $actor, $b)) return true;
    } catch (Throwable $e) {}
    try {
        $st = $pdo->prepare('SELECT vendor_id FROM wallet_transactions WHERE payment_proof = ? LIMIT 5');
        $st->execute([$ref]);
        foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $v) if (wgGuardCanonicalVendor((string)$v) === $me) return true;
    } catch (Throwable $e) {}
    return false;
}

/** upload_payment_proof: signed-in vendors and staff upload a screenshot; it is kept private. */
function wgUploadPaymentProof(PDO $pdo, array $payload): void {
    $actor = wgGuardActor($pdo);
    $role = wgGuardRole($actor);
    if (!wgGuardIsStaff($actor) && !in_array($role, WG_GUARD_VENDOR_ROLES, true)) wgGuardDeny(403, 'Only vendors and WOW GOA admins can upload payment proofs.');
    $purpose = strtolower(trim((string)($payload['purpose'] ?? ($_POST['purpose'] ?? 'payment'))));
    if (!in_array($purpose, ['wallet_recharge', 'booking', 'subscription', 'payment'], true)) $purpose = 'payment';
    $file = $_FILES['file'] ?? ($_FILES['image'] ?? null);
    if (!is_array($file) || is_array($file['name'] ?? null)) wgGuardDeny(400, 'Choose a screenshot to upload.');
    $ext = strtolower(pathinfo((string)($file['name'] ?? ''), PATHINFO_EXTENSION));
    if (!in_array($ext, ['jpg', 'jpeg', 'png', 'webp', 'avif'], true)) wgGuardDeny(400, 'Payment proof must be a JPG, PNG, WEBP or AVIF image.');
    // Rate limit: at most 30 proofs per account per hour.
    wgEnsurePrivateFilesTable($pdo);
    try {
        $since = (new DateTime('-1 hour'))->format('Y-m-d H:i:s');
        $st = $pdo->prepare('SELECT COUNT(*) FROM private_files WHERE owner_id = ? AND created_at >= ?');
        $st->execute([(string)$actor['id'], $since]);
        if ((int)$st->fetchColumn() >= 30) wgGuardDeny(429, 'Too many uploads. Please try again later.');
    } catch (Throwable $e) {}
    try {
        $name = wgStorePrivateUpload($file, 'payment_proofs', 'proof', 8 * 1024 * 1024);
    } catch (Exception $e) {
        wgGuardDeny(400, $e->getMessage());
    }
    $ref = 'private:payment_proofs/' . $name;
    $pdo->prepare('INSERT INTO private_files (file_ref, owner_id, owner_role, purpose, original_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([$ref, (string)$actor['id'], $role, $purpose, mb_substr(basename((string)($file['name'] ?? '')), 0, 190), date('Y-m-d H:i:s')]);
    echo json_encode(['success' => true, 'ref' => $ref, 'url' => $ref]);
    exit;
}

/** view_private_file: streams a private payment proof to staff or its uploader. */
function wgViewPrivateFile(PDO $pdo, array $payload): void {
    $actor = wgGuardActor($pdo);
    $ref = trim((string)($payload['ref'] ?? ''));
    if (!wgPrivateFileAllowed($pdo, $actor, $ref)) wgGuardDeny(404, 'File not found.');
    wgStreamPrivateFile('payment_proofs', substr($ref, strlen('private:payment_proofs/')));
}

/** The generic documents table is created by the MySQL setup only; local SQLite copies may not have it. */
function wgEnsureDocumentsTable(PDO $pdo): void {
    if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) !== 'sqlite') return;
    try {
        $pdo->exec("CREATE TABLE IF NOT EXISTS documents (id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type VARCHAR(50), entity_id VARCHAR(50), document_type VARCHAR(100), file_url VARCHAR(255), status VARCHAR(50) DEFAULT 'Pending', uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
    } catch (Throwable $e) {}
}

/** view_document: staff, or the owner of the document, can open it. */
function wgGuardViewDocument(PDO $pdo, array $payload): void {
    $actor = wgGuardActor($pdo);
    wgEnsureDocumentsTable($pdo);
    $id = trim((string)($payload['document_id'] ?? ($payload['id'] ?? '')));
    $st = $pdo->prepare("SELECT * FROM documents WHERE id = ? LIMIT 1");
    $st->execute([$id]);
    $doc = $st->fetch(PDO::FETCH_ASSOC);
    if (!$doc) wgGuardDeny(404, 'File not found.');
    if (!wgGuardIsStaff($actor) && wgGuardCanonicalVendor((string)$doc['entity_id']) !== wgGuardCanonicalVendor((string)$actor['id'])) {
        wgGuardDeny(403, 'You cannot open this document.');
    }
    $url = (string)$doc['file_url'];
    if (strpos($url, 'private:documents/') !== 0) wgGuardDeny(404, 'This older document is not stored privately.');
    wgStreamPrivateFile('documents', substr($url, strlen('private:documents/')));
}

// =============================================================================
// PAYMENT CONFIGURATION HOTFIX
//   - Payment gateways, payment settings, subscription plans and subscription approval: Super Admin only.
//   - The public gateway list returns only active gateways and customer-facing fields.
//   - Razorpay key_secret / webhook_secret (and any other secret) are NEVER returned by any response,
//     not even to Super Admin. When a gateway is edited and a secret field is left blank, the stored
//     secret is kept.
//   - purchase_subscription: signed-in Admin only, always for their own tenant, never activated without
//     an explicit Super Admin approval (there is no server-side payment verification for subscriptions).
//   - Every sensitive change is written to payment_config_audit_log (field NAMES only, never values).
// =============================================================================

const WG_PAYMENT_CONFIG_SUPERADMIN_ACTIONS = [
    'create_payment_gateway', 'update_payment_gateway', 'delete_payment_gateway',
    'update_payment_settings',
    'create_subscription_plan', 'update_subscription_plan', 'delete_subscription_plan',
    'approve_subscription',
];
/** Customer-facing gateway fields per type. Anything not listed here is never sent publicly. */
const WG_GATEWAY_PUBLIC_FIELDS = [
    'bank_transfer' => ['account_name', 'bank_name', 'account_number', 'ifsc', 'branch', 'qr_url'],
    'upi' => ['upi_id', 'payee_name', 'qr_url'],
    'razorpay' => ['key_id'],            // publishable key only
    'manual' => ['display_name', 'payment_link'],
];
/** Fields that are secrets: never returned, kept when left blank on edit. */
const WG_GATEWAY_SECRET_FIELDS = ['key_secret', 'webhook_secret', 'secret', 'api_secret', 'client_secret', 'password', 'token'];

function wgIsSuperAdmin(?array $actor): bool {
    return $actor && in_array(wgGuardRole($actor), ['superadmin', 'super_admin'], true);
}

function wgClientIp(): string {
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
}

function wgEnsurePaymentAuditTable(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS payment_config_audit_log (
        id VARCHAR(40) PRIMARY KEY,
        action VARCHAR(60) NOT NULL,
        outcome VARCHAR(20) NOT NULL,
        target_type VARCHAR(30) DEFAULT NULL,
        target_id VARCHAR(100) DEFAULT NULL,
        changed_fields TEXT,
        actor_id VARCHAR(100) DEFAULT NULL,
        actor_role VARCHAR(30) DEFAULT NULL,
        ip VARCHAR(45) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL
    )$tail");
}

/** Audit entry. $fields holds field NAMES only; secret values are never written anywhere. */
function wgPaymentAudit(PDO $pdo, string $action, string $outcome, ?array $actor, ?string $targetType, $targetId, array $fields = []): void {
    try {
        wgEnsurePaymentAuditTable($pdo);
        $pdo->prepare('INSERT INTO payment_config_audit_log (id, action, outcome, target_type, target_id, changed_fields, actor_id, actor_role, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute(['pcl-' . bin2hex(random_bytes(8)), $action, $outcome, $targetType, $targetId !== null ? (string)$targetId : null,
                json_encode(array_values(array_unique($fields))), $actor['id'] ?? null, $actor ? wgGuardRole($actor) : null, wgClientIp(), gmdate('Y-m-d H:i:s')]);
    } catch (Throwable $e) {
        error_log('payment audit write failed'); // never blocks the request, never logs values
    }
}

function wgGatewayConfigFromPayload(array $payload): array {
    if (isset($payload['config']) && is_array($payload['config'])) return $payload['config'];
    if (isset($payload['config_json']) && is_string($payload['config_json'])) {
        $c = json_decode($payload['config_json'], true);
        if (is_array($c)) return $c;
    }
    return [];
}

function wgIsSecretField(string $key): bool {
    $k = strtolower($key);
    if (in_array($k, WG_GATEWAY_SECRET_FIELDS, true)) return true;
    return (bool)preg_match('/secret|password|token|private/', $k);
}

/**
 * Runs before the original payment-configuration / subscription handlers (which stay in api.php).
 * Refuses everyone who is not allowed, normalises the payload, keeps stored secrets and writes the audit log.
 */
function wgGuardPaymentConfigAction(PDO $pdo, string $action, &$payload): void {
    if (!is_array($payload)) $payload = [];
    $actor = authenticateRequest($pdo, false);

    if ($action === 'purchase_subscription') {
        if (!$actor || empty($actor['id'])) { wgPaymentAudit($pdo, $action, 'DENIED', null, 'subscription', null); wgGuardDeny(401, 'Please sign in again to continue.'); }
        if (!in_array(wgGuardRole($actor), ['admin', 'superadmin', 'super_admin'], true)) {
            wgPaymentAudit($pdo, $action, 'DENIED', $actor, 'subscription', null);
            wgGuardDeny(403, 'Only WOW GOA Admin accounts can buy a subscription.');
        }
        // The subscription always belongs to the signed-in admin's own tenant (never a tenant sent in the request)
        $ownTenant = trim((string)($actor['admin_id'] ?? '')) ?: 'admin';
        $asked = trim((string)($_SERVER['HTTP_X_TENANT_ID'] ?? ($_GET['tenant_id'] ?? ($payload['admin_id'] ?? ''))));
        if ($asked !== '' && $asked !== $ownTenant) {
            wgPaymentAudit($pdo, $action, 'DENIED', $actor, 'subscription', $asked, ['admin_id']);
            wgGuardDeny(403, 'You can only buy a subscription for your own account.');
        }
        $payload['_wg_subscriber'] = $ownTenant;             // used by the handler (cannot come from the client)
        $payload['_wg_status'] = 'pending_verification';     // never active without Super Admin approval
        wgPaymentAudit($pdo, $action, 'ALLOWED', $actor, 'subscription', $ownTenant, ['plan_id', 'payment_method', 'payment_reference']);
        return;
    }

    if (!$actor || empty($actor['id'])) {
        wgPaymentAudit($pdo, $action, 'DENIED', null, null, $payload['id'] ?? null);
        wgGuardDeny(401, 'Please sign in again to continue.');
    }
    if (!wgIsSuperAdmin($actor)) {
        wgPaymentAudit($pdo, $action, 'DENIED', $actor, null, $payload['id'] ?? null);
        wgGuardDeny(403, 'Only Super Admin can change payment settings, payment gateways or subscription plans.');
    }

    switch ($action) {
        case 'create_payment_gateway':
        case 'update_payment_gateway': {
            $cfg = wgGatewayConfigFromPayload($payload);
            $old = [];
            if ($action === 'update_payment_gateway') {
                $st = $pdo->prepare('SELECT * FROM payment_gateways WHERE id = ?');
                $st->execute([$payload['id'] ?? null]);
                $row = $st->fetch(PDO::FETCH_ASSOC);
                if (!$row) wgGuardDeny(404, 'Payment gateway not found.');
                $old = json_decode((string)$row['config_json'], true) ?: [];
                // A blank (or never-sent) secret keeps the stored one. Secrets are never sent to the browser.
                foreach ($old as $k => $v) {
                    if (wgIsSecretField((string)$k) && (!isset($cfg[$k]) || trim((string)$cfg[$k]) === '')) $cfg[$k] = $v;
                }
                // Fields not sent at all (e.g. the on/off toggle) keep their stored value instead of being wiped
                foreach ($old as $k => $v) if (!array_key_exists($k, $cfg)) $cfg[$k] = $v;
                foreach (['name', 'type', 'instructions', 'is_active'] as $f) if (!array_key_exists($f, $payload) && array_key_exists($f, $row)) $payload[$f] = $row[$f];
            }
            $changed = [];
            foreach (array_unique(array_merge(array_keys($old), array_keys($cfg))) as $k) {
                if ((string)($old[$k] ?? '') !== (string)($cfg[$k] ?? '')) $changed[] = 'config.' . $k;
            }
            foreach (['name', 'type', 'instructions', 'is_active'] as $f) if (array_key_exists($f, $payload)) $changed[] = $f;
            $payload['config'] = $cfg;
            unset($payload['config_json']);
            wgPaymentAudit($pdo, $action, 'ALLOWED', $actor, 'payment_gateway', $payload['id'] ?? null, $changed);
            return;
        }
        case 'update_payment_settings': {
            // A blank Razorpay secret keeps the stored one
            if (!isset($payload['razorpay_secret']) || trim((string)$payload['razorpay_secret']) === '') {
                try {
                    $cur = $pdo->query('SELECT razorpay_secret FROM payment_settings LIMIT 1');
                    $payload['razorpay_secret'] = $cur ? ($cur->fetchColumn() ?: null) : null;
                } catch (Throwable $e) {}
            }
            wgPaymentAudit($pdo, $action, 'ALLOWED', $actor, 'payment_settings', null, array_values(array_intersect(array_keys($payload), ['razorpay_enabled', 'upi_enabled', 'razorpay_key', 'razorpay_secret', 'upi_id', 'upi_qr_url'])));
            return;
        }
        case 'approve_subscription': {
            $status = strtolower(trim((string)($payload['status'] ?? '')));
            if (!in_array($status, ['active', 'rejected'], true)) wgGuardDeny(400, 'Choose active or rejected.');
            $st = $pdo->prepare('SELECT status FROM admin_subscriptions WHERE id = ?');
            $st->execute([$payload['id'] ?? null]);
            $cur = $st->fetchColumn();
            if ($cur === false) wgGuardDeny(404, 'Subscription not found.');
            if ($cur !== 'pending_verification') wgGuardDeny(400, 'Only a subscription waiting for verification can be approved or rejected.');
            $payload['status'] = $status;
            $payload['_wg_reviewer'] = (string)$actor['id'];
            wgPaymentAudit($pdo, $action, 'ALLOWED', $actor, 'subscription', $payload['id'] ?? null, ['status:' . $status]);
            return;
        }
        default:
            wgPaymentAudit($pdo, $action, 'ALLOWED', $actor, 'subscription_plan', $payload['id'] ?? null, array_keys(array_diff_key($payload, ['action' => 1])));
            return;
    }
}

/**
 * GET resource=payment_gateways.
 *   Public (and every role except Super Admin): active gateways only, customer-facing fields only.
 *   Super Admin: all gateways (to manage them), every non-secret field, and only a yes/no flag for each secret.
 *   No response ever contains a secret value.
 */
function wgPaymentGatewaysResponse(PDO $pdo): array {
    $actor = authenticateRequest($pdo, false);
    $super = wgIsSuperAdmin($actor);
    $rows = $pdo->query('SELECT id, name, type, config_json, instructions, is_active, created_at FROM payment_gateways ORDER BY created_at DESC')->fetchAll(PDO::FETCH_ASSOC);
    $out = [];
    foreach ($rows as $r) {
        if (!$super && (int)$r['is_active'] !== 1) continue;
        $cfg = json_decode((string)$r['config_json'], true) ?: [];
        $safe = [];
        $secretSet = [];
        if ($super) {
            foreach ($cfg as $k => $v) {
                if (wgIsSecretField((string)$k)) { $secretSet[$k] = trim((string)$v) !== ''; continue; }
                $safe[$k] = $v;
            }
        } else {
            foreach (WG_GATEWAY_PUBLIC_FIELDS[$r['type']] ?? [] as $k) if (isset($cfg[$k]) && is_scalar($cfg[$k])) $safe[$k] = $cfg[$k];
        }
        $item = ['id' => $r['id'], 'name' => $r['name'], 'type' => $r['type'], 'config_json' => json_encode((object)$safe),
            'instructions' => $r['instructions'], 'is_active' => (int)$r['is_active'], 'created_at' => $r['created_at']];
        if ($super) $item['secret_fields_set'] = (object)$secretSet;
        $out[] = $item;
    }
    return $out;
}
