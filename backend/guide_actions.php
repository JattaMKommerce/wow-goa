<?php
/**
 * WOW GOA - Paid Tour Guide module (separate from all other services).
 *
 * Phase 2: database, guide registration, guide login (role "guide"), own profile,
 * private identity documents and the application status a guide can see.
 *
 * Rules kept here:
 *   - A guide is an optional, separately charged service. Nothing here touches hotel, package,
 *     activity, flight, self-drive or taxi bookings.
 *   - New applications start as PENDING_ADMIN_REVIEW and can never be booked until APPROVED.
 *   - Identity documents and the profile photo are stored in backend/private_uploads (no web access)
 *     and served only through this API to the guide or WOW GOA staff.
 *   - Only the last 4 digits of an ID number are kept (no full Aadhaar numbers).
 *   - No bank details are collected (payment model A: customers pay the guide's own UPI / QR).
 *
 * Application statuses:
 *   PENDING_ADMIN_REVIEW -> (admin) PENDING_SUPER_ADMIN | ADMIN_REJECTED | CORRECTIONS_REQUESTED
 *   PENDING_SUPER_ADMIN  -> (super admin) APPROVED | REJECTED
 *   APPROVED <-> SUSPENDED
 *   CORRECTIONS_REQUESTED / ADMIN_REJECTED / REJECTED -> (guide resubmits) PENDING_ADMIN_REVIEW
 * (Admin and Super Admin decisions are built in Phase 3.)
 */

require_once __DIR__ . '/security_guards.php';

// Guide applications and ID documents: WOW GOA Admin and Super Admin only (not sub-admins).
const GUIDE_STAFF_ROLES = ['admin', 'superadmin', 'super_admin'];
const GUIDE_LANGUAGES = ['English', 'Hindi', 'Konkani', 'Marathi', 'Kannada', 'Malayalam', 'Tamil', 'Telugu', 'Gujarati', 'Bengali', 'Urdu', 'Portuguese', 'Russian', 'French', 'German', 'Spanish', 'Italian', 'Hebrew', 'Arabic'];
const GUIDE_EXPERTISE = ['Heritage & Churches', 'Forts & History', 'Beaches', 'Spice Plantations', 'Wildlife & Nature', 'Trekking & Waterfalls', 'Food & Culinary', 'Nightlife', 'Markets & Shopping', 'Photography Tours', 'Temples & Culture', 'Village & Rural Life', 'Adventure', 'Family Tours'];
const GUIDE_AREAS = ['North Goa', 'South Goa', 'Old Goa', 'Panjim', 'Margao', 'Vasco', 'Mapusa', 'Calangute & Baga', 'Anjuna & Vagator', 'Arambol & Mandrem', 'Palolem & Agonda', 'Colva & Benaulim', 'Ponda', 'Dudhsagar'];
const GUIDE_CATEGORIES = ['City Guide', 'Heritage Guide', 'Nature & Trek Guide', 'Food Tour Guide', 'Multilingual Tour Guide', 'Private Day Guide'];
const GUIDE_ID_TYPES = ['Aadhaar', 'Voter ID', 'Passport', 'Driving Licence', 'PAN'];
const GUIDE_DOC_TYPES = ['id_front' => 'ID proof (front)', 'id_back' => 'ID proof (back)', 'licence' => 'Guide licence', 'certificate' => 'Certificate', 'photo' => 'Profile photo', 'gallery' => 'Gallery photo'];
/** Extra photos a guide may show on the public profile (shown to customers after an admin verifies each one). */
const GUIDE_MAX_GALLERY = 8;
const GUIDE_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Settings agreed in Phase 1 (editable later by Super Admin). */
const GUIDE_DEFAULT_SETTINGS = [
    'commission_percent' => '10',
    'tour_buffer_minutes' => '60',
    'accept_deadline_minutes' => '120',
    'min_booking_hours' => '2',
    'cancel_full_refund_hours' => '24',
    'cancel_partial_refund_percent' => '50',
    'cancel_after_start_refund_percent' => '0',
    'gps_retention_days' => '30',
    'gst_percent' => '',            // empty = not charged until the CA confirms the rate
    'gst_confirmed' => '0',
    'payment_model' => 'A_DIRECT_UPI_WALLET_COMMISSION',
    'max_negative_bookings' => '2',
];

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

function guideIsSqlite(PDO $pdo): bool {
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
}

/** All guide tables (SQLite locally, MySQL on live). Safe to call on every request. */
function guideEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $sqlite = guideIsSqlite($pdo);
    $auto = $sqlite ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'BIGINT PRIMARY KEY AUTO_INCREMENT';
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $tables = [
        "tour_guides" => "CREATE TABLE IF NOT EXISTS tour_guides (
            id VARCHAR(40) PRIMARY KEY,
            guide_code VARCHAR(20) NOT NULL UNIQUE,
            user_id VARCHAR(100) NOT NULL UNIQUE,
            full_name VARCHAR(150) NOT NULL,
            display_name VARCHAR(150) NOT NULL,
            date_of_birth VARCHAR(10) DEFAULT NULL,
            gender VARCHAR(20) DEFAULT NULL,
            phone VARCHAR(20) NOT NULL,
            whatsapp VARCHAR(20) DEFAULT NULL,
            email VARCHAR(190) NOT NULL,
            address TEXT,
            city VARCHAR(100) DEFAULT NULL,
            pincode VARCHAR(10) DEFAULT NULL,
            photo_file VARCHAR(80) DEFAULT NULL,
            id_type VARCHAR(30) DEFAULT NULL,
            id_last4 VARCHAR(4) DEFAULT NULL,
            licence_number VARCHAR(60) DEFAULT NULL,
            experience_years INT DEFAULT 0,
            bio TEXT,
            languages TEXT,
            expertise TEXT,
            service_areas TEXT,
            preferred_locations TEXT,
            categories TEXT,
            certifications TEXT,
            price_hourly INT DEFAULT 0,
            price_half_day INT DEFAULT 0,
            price_full_day INT DEFAULT 0,
            price_extra_hour INT DEFAULT 0,
            max_group_size INT DEFAULT 10,
            pricing_status VARCHAR(20) DEFAULT 'PROPOSED',
            working_days TEXT,
            work_start VARCHAR(5) DEFAULT '08:00',
            work_end VARCHAR(5) DEFAULT '19:00',
            status VARCHAR(30) NOT NULL DEFAULT 'PENDING_ADMIN_REVIEW',
            status_reason TEXT,
            is_active INT DEFAULT 0,
            consent_at VARCHAR(19) DEFAULT NULL,
            submitted_at VARCHAR(19) DEFAULT NULL,
            admin_reviewed_at VARCHAR(19) DEFAULT NULL,
            admin_reviewed_by VARCHAR(100) DEFAULT NULL,
            approved_at VARCHAR(19) DEFAULT NULL,
            approved_by VARCHAR(100) DEFAULT NULL,
            suspended_at VARCHAR(19) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL,
            updated_at VARCHAR(19) DEFAULT NULL
        )$tail",
        "guide_documents" => "CREATE TABLE IF NOT EXISTS guide_documents (
            id VARCHAR(40) PRIMARY KEY,
            guide_id VARCHAR(40) NOT NULL,
            doc_type VARCHAR(30) NOT NULL,
            file_name VARCHAR(80) NOT NULL,
            original_name VARCHAR(190) DEFAULT NULL,
            mime VARCHAR(60) DEFAULT NULL,
            size_bytes INT DEFAULT 0,
            status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
            review_note TEXT,
            reviewed_by VARCHAR(100) DEFAULT NULL,
            reviewed_at VARCHAR(19) DEFAULT NULL,
            is_current INT NOT NULL DEFAULT 1,
            uploaded_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (guide_id) REFERENCES tour_guides(id)
        )$tail",
        "guide_application_reviews" => "CREATE TABLE IF NOT EXISTS guide_application_reviews (
            id VARCHAR(40) PRIMARY KEY,
            guide_id VARCHAR(40) NOT NULL,
            stage VARCHAR(30) NOT NULL,
            decision VARCHAR(30) NOT NULL,
            from_status VARCHAR(30) DEFAULT NULL,
            to_status VARCHAR(30) DEFAULT NULL,
            reason TEXT,
            actor_id VARCHAR(100) DEFAULT NULL,
            actor_role VARCHAR(30) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (guide_id) REFERENCES tour_guides(id)
        )$tail",
        "guide_availability" => "CREATE TABLE IF NOT EXISTS guide_availability (
            id VARCHAR(40) PRIMARY KEY,
            guide_id VARCHAR(40) NOT NULL,
            kind VARCHAR(20) NOT NULL DEFAULT 'LEAVE',
            date_from VARCHAR(10) NOT NULL,
            date_to VARCHAR(10) NOT NULL,
            start_time VARCHAR(5) DEFAULT NULL,
            end_time VARCHAR(5) DEFAULT NULL,
            note VARCHAR(255) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (guide_id) REFERENCES tour_guides(id)
        )$tail",
        "guide_bookings" => "CREATE TABLE IF NOT EXISTS guide_bookings (
            id VARCHAR(40) PRIMARY KEY,
            booking_code VARCHAR(20) NOT NULL UNIQUE,
            customer_id VARCHAR(100) NOT NULL,
            customer_name VARCHAR(150) DEFAULT NULL,
            customer_phone VARCHAR(20) DEFAULT NULL,
            customer_email VARCHAR(190) DEFAULT NULL,
            guide_id VARCHAR(40) DEFAULT NULL,
            assignment_method VARCHAR(20) NOT NULL,
            linked_booking_id VARCHAR(100) DEFAULT NULL,
            location VARCHAR(150) DEFAULT NULL,
            meeting_point TEXT,
            meeting_lat DECIMAL(10,7) DEFAULT NULL,
            meeting_lng DECIMAL(10,7) DEFAULT NULL,
            tour_date VARCHAR(10) NOT NULL,
            start_at VARCHAR(19) NOT NULL,
            end_at VARCHAR(19) NOT NULL,
            duration_minutes INT NOT NULL,
            tourists INT NOT NULL DEFAULT 1,
            language VARCHAR(40) DEFAULT NULL,
            experience_type VARCHAR(60) DEFAULT NULL,
            special_requests TEXT,
            price_snapshot TEXT,
            base_fee INT DEFAULT 0,
            extra_hours_fee INT DEFAULT 0,
            extras_fee INT DEFAULT 0,
            tax_percent DECIMAL(5,2) DEFAULT 0,
            tax_amount INT DEFAULT 0,
            total_amount INT DEFAULT 0,
            commission_percent DECIMAL(5,2) DEFAULT 0,
            commission_amount INT DEFAULT 0,
            status VARCHAR(30) NOT NULL DEFAULT 'REQUESTED',
            payment_status VARCHAR(30) NOT NULL DEFAULT 'UNPAID',
            respond_by VARCHAR(19) DEFAULT NULL,
            cancel_reason TEXT,
            cancelled_by VARCHAR(100) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL,
            updated_at VARCHAR(19) DEFAULT NULL,
            FOREIGN KEY (guide_id) REFERENCES tour_guides(id)
        )$tail",
        "guide_booking_events" => "CREATE TABLE IF NOT EXISTS guide_booking_events (
            id VARCHAR(40) PRIMARY KEY,
            booking_id VARCHAR(40) NOT NULL,
            from_status VARCHAR(30) DEFAULT NULL,
            to_status VARCHAR(30) NOT NULL,
            actor_id VARCHAR(100) DEFAULT NULL,
            actor_role VARCHAR(30) DEFAULT NULL,
            reason TEXT,
            created_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (booking_id) REFERENCES guide_bookings(id)
        )$tail",
        "guide_tracking_sessions" => "CREATE TABLE IF NOT EXISTS guide_tracking_sessions (
            id VARCHAR(40) PRIMARY KEY,
            booking_id VARCHAR(40) NOT NULL UNIQUE,
            guide_id VARCHAR(40) NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'NOT_STARTED',
            started_at VARCHAR(19) DEFAULT NULL,
            paused_at VARCHAR(19) DEFAULT NULL,
            ended_at VARCHAR(19) DEFAULT NULL,
            end_reason VARCHAR(60) DEFAULT NULL,
            last_lat DECIMAL(10,7) DEFAULT NULL,
            last_lng DECIMAL(10,7) DEFAULT NULL,
            last_accuracy DECIMAL(8,2) DEFAULT NULL,
            last_device_at VARCHAR(19) DEFAULT NULL,
            last_server_at VARCHAR(19) DEFAULT NULL,
            FOREIGN KEY (booking_id) REFERENCES guide_bookings(id),
            FOREIGN KEY (guide_id) REFERENCES tour_guides(id)
        )$tail",
        "guide_location_logs" => "CREATE TABLE IF NOT EXISTS guide_location_logs (
            id $auto,
            session_id VARCHAR(40) NOT NULL,
            booking_id VARCHAR(40) NOT NULL,
            guide_id VARCHAR(40) NOT NULL,
            lat DECIMAL(10,7) NOT NULL,
            lng DECIMAL(10,7) NOT NULL,
            accuracy DECIMAL(8,2) DEFAULT NULL,
            device_at VARCHAR(19) DEFAULT NULL,
            server_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (session_id) REFERENCES guide_tracking_sessions(id)
        )$tail",
        "guide_payments" => "CREATE TABLE IF NOT EXISTS guide_payments (
            id VARCHAR(40) PRIMARY KEY,
            booking_id VARCHAR(40) NOT NULL,
            kind VARCHAR(20) NOT NULL,
            amount INT NOT NULL DEFAULT 0,
            method VARCHAR(40) DEFAULT NULL,
            reference VARCHAR(120) DEFAULT NULL,
            status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
            idempotency_key VARCHAR(120) DEFAULT NULL UNIQUE,
            note TEXT,
            actor_id VARCHAR(100) DEFAULT NULL,
            created_at VARCHAR(19) NOT NULL,
            FOREIGN KEY (booking_id) REFERENCES guide_bookings(id)
        )$tail",
        "guide_settings" => "CREATE TABLE IF NOT EXISTS guide_settings (
            setting_key VARCHAR(60) PRIMARY KEY,
            setting_value TEXT,
            updated_by VARCHAR(100) DEFAULT NULL,
            updated_at VARCHAR(19) DEFAULT NULL
        )$tail",
    ];
    foreach ($tables as $sql) {
        try { $pdo->exec($sql); } catch (Throwable $e) { error_log('guide schema: ' . $e->getMessage()); }
    }
    // Indexes (CREATE INDEX IF NOT EXISTS is not available on MySQL 5.7, so failures are ignored).
    $indexes = [
        'idx_tg_status' => 'tour_guides (status, is_active)',
        'idx_tg_phone' => 'tour_guides (phone)',
        'idx_gdoc_guide' => 'guide_documents (guide_id, is_current)',
        'idx_grev_guide' => 'guide_application_reviews (guide_id, created_at)',
        'idx_gav_guide' => 'guide_availability (guide_id, date_from, date_to)',
        'idx_gbk_guide_time' => 'guide_bookings (guide_id, start_at, end_at)',
        'idx_gbk_customer' => 'guide_bookings (customer_id, created_at)',
        'idx_gbk_status' => 'guide_bookings (status)',
        'idx_gev_booking' => 'guide_booking_events (booking_id, created_at)',
        'idx_gloc_session' => 'guide_location_logs (session_id, server_at)',
        'idx_gloc_time' => 'guide_location_logs (server_at)',
        'idx_gpay_booking' => 'guide_payments (booking_id, kind)',
    ];
    foreach ($indexes as $name => $on) {
        try { $pdo->exec(($sqlite ? "CREATE INDEX IF NOT EXISTS $name ON " : "CREATE INDEX $name ON ") . $on); } catch (Throwable $e) {}
    }
    // Default settings (never overwrites a value that was already changed).
    try {
        $has = $pdo->prepare('SELECT COUNT(*) FROM guide_settings WHERE setting_key = ?');
        $ins = $pdo->prepare('INSERT INTO guide_settings (setting_key, setting_value, updated_by, updated_at) VALUES (?, ?, ?, ?)');
        foreach (GUIDE_DEFAULT_SETTINGS as $k => $v) {
            $has->execute([$k]);
            if ((int)$has->fetchColumn() === 0) $ins->execute([$k, $v, 'system', guideNow()]);
        }
    } catch (Throwable $e) {}
}

function guideSettings(PDO $pdo): array {
    $out = GUIDE_DEFAULT_SETTINGS;
    try {
        foreach ($pdo->query('SELECT setting_key, setting_value FROM guide_settings')->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $out[$r['setting_key']] = (string)$r['setting_value'];
        }
    } catch (Throwable $e) {}
    return $out;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** All guide times are Goa local time (IST), whatever the server's own timezone is. */
function guideNow(): string { return (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d H:i:s'); }
/** Ids sort in creation order (microsecond time first), so records made in the same second keep their order. */
function guideId(string $p): string { return $p . '_' . sprintf('%014x', (int)round(microtime(true) * 1000000)) . bin2hex(random_bytes(6)); }

function guideJson(array $data, int $code = 200): void {
    if ($code !== 200) http_response_code($code);
    echo json_encode($data);
    exit;
}

function guideFail(string $msg, int $code = 400, array $extra = []): void {
    guideJson(array_merge(['success' => false, 'error' => $msg], $extra), $code);
}

function guideIsStaff(?array $actor): bool {
    return $actor && in_array(strtolower(trim((string)($actor['role'] ?? ''))), GUIDE_STAFF_ROLES, true);
}

function guideStr(array $p, string $k, int $max = 255): string {
    $v = $p[$k] ?? '';
    if (is_array($v)) return '';
    return mb_substr(trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string)$v)), 0, $max);
}

/** A list field sent as JSON text (multipart) or a real array (JSON body), limited to allowed values. */
function guideList(array $p, string $k, ?array $allowed = null, int $maxItems = 20, int $maxLen = 60): array {
    $v = $p[$k] ?? [];
    if (is_string($v)) {
        $d = json_decode($v, true);
        $v = is_array($d) ? $d : array_filter(array_map('trim', explode(',', $v)));
    }
    if (!is_array($v)) return [];
    $out = [];
    foreach ($v as $item) {
        if (!is_scalar($item)) continue;
        $item = mb_substr(trim((string)$item), 0, $maxLen);
        if ($item === '') continue;
        if ($allowed !== null && !in_array($item, $allowed, true)) {
            // Allow "Other: xyz" style free values only for languages / areas (checked by the caller).
            continue;
        }
        if (!in_array($item, $out, true)) $out[] = $item;
        if (count($out) >= $maxItems) break;
    }
    return $out;
}

function guidePhone10(string $raw): string {
    $d = preg_replace('/\D/', '', $raw);
    if (strlen($d) === 12 && strpos($d, '91') === 0) $d = substr($d, 2);
    if (strlen($d) === 11 && $d[0] === '0') $d = substr($d, 1);
    return $d;
}

function guideDisplayName(string $full): string {
    $parts = preg_split('/\s+/', trim($full));
    $first = $parts[0] ?? '';
    $last = count($parts) > 1 ? end($parts) : '';
    return $last !== '' ? $first . ' ' . mb_strtoupper(mb_substr($last, 0, 1)) . '.' : $first;
}

function guideNotify(PDO $pdo, ?string $userId, string $role, string $type, string $title, string $msg, string $refId): void {
    if (!function_exists('createAuthoritativeNotification')) return;
    try { createAuthoritativeNotification($pdo, $userId, $role, $type, $title, $msg, 'tour_guide', $refId); } catch (Throwable $e) {}
}

function guideLogReview(PDO $pdo, string $guideId, string $stage, string $decision, ?string $from, ?string $to, string $reason, ?array $actor): void {
    $st = $pdo->prepare('INSERT INTO guide_application_reviews (id, guide_id, stage, decision, from_status, to_status, reason, actor_id, actor_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $st->execute([guideId('grev'), $guideId, $stage, $decision, $from, $to, mb_substr($reason, 0, 2000), $actor['id'] ?? null, $actor['role'] ?? null, guideNow()]);
}

function guideNewCode(PDO $pdo): string {
    $chk = $pdo->prepare('SELECT COUNT(*) FROM tour_guides WHERE guide_code = ?');
    for ($i = 0; $i < 20; $i++) {
        $code = 'GD-' . random_int(100000, 999999);
        $chk->execute([$code]);
        if ((int)$chk->fetchColumn() === 0) return $code;
    }
    throw new Exception('Could not create a Guide ID. Please try again.');
}

/** Upload limits for one file (bytes). */
const GUIDE_MAX_FILE = 5 * 1024 * 1024;

function guideFileFromRequest(string $field): ?array {
    if (empty($_FILES[$field]) || !is_array($_FILES[$field])) return null;
    $f = $_FILES[$field];
    if (is_array($f['name'] ?? null)) return null; // single files only
    if (($f['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) return null;
    return $f;
}

function guideMimeOf(string $name): string {
    $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
    return ['pdf' => 'application/pdf', 'jpg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp'][$ext] ?? 'application/octet-stream';
}

/** Saves one guide file privately and returns its guide_documents row data. */
function guideStoreDoc(array $file, string $docType): array {
    if ($docType === 'photo' || $docType === 'gallery') {
        $ext = strtolower(pathinfo((string)($file['name'] ?? ''), PATHINFO_EXTENSION));
        if (!in_array($ext, ['jpg', 'jpeg', 'png', 'webp'], true)) throw new Exception(($docType === 'photo' ? 'The profile photo' : 'Gallery photos') . ' must be JPG, PNG or WEBP images.');
    }
    $name = wgStorePrivateUpload($file, 'guides', $docType === 'photo' ? 'photo' : ($docType === 'gallery' ? 'gal' : 'gdoc'), GUIDE_MAX_FILE);
    return [
        'file_name' => $name,
        'original_name' => mb_substr(basename((string)($file['name'] ?? '')), 0, 190),
        'mime' => guideMimeOf($name),
        'size_bytes' => (int)($file['size'] ?? 0),
    ];
}

function guideInsertDoc(PDO $pdo, string $guideId, string $docType, array $info): string {
    $pdo->prepare('UPDATE guide_documents SET is_current = 0 WHERE guide_id = ? AND doc_type = ? AND is_current = 1' . (in_array($docType, ['certificate', 'gallery'], true) ? ' AND 1 = 0' : ''))
        ->execute([$guideId, $docType]);
    $id = guideId('gdoc');
    $pdo->prepare('INSERT INTO guide_documents (id, guide_id, doc_type, file_name, original_name, mime, size_bytes, status, is_current, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
        ->execute([$id, $guideId, $docType, $info['file_name'], $info['original_name'], $info['mime'], $info['size_bytes'], 'PENDING', guideNow()]);
    return $id;
}

function guideDeleteStored(array $names): void {
    foreach ($names as $n) {
        $p = wgPrivateDir('guides') . '/' . basename($n);
        if (is_file($p)) @unlink($p);
    }
}

/**
 * Validates the editable profile fields. $isNew = registration (all required fields checked).
 * $lockedIdentity = an approved guide cannot change name / DOB / ID without a new review.
 */
function guideCleanProfile(array $p, bool $isNew, bool $lockedIdentity = false): array {
    $errors = [];
    $f = [];

    if (!$lockedIdentity) {
        $f['full_name'] = guideStr($p, 'full_name', 150);
        if ($isNew || array_key_exists('full_name', $p)) {
            if (mb_strlen($f['full_name']) < 3 || !preg_match("/^[\\p{L} .'-]+$/u", $f['full_name'])) $errors['full_name'] = 'Enter your full name as on your ID (letters only).';
        }
        $f['date_of_birth'] = guideStr($p, 'date_of_birth', 10);
        if ($isNew || array_key_exists('date_of_birth', $p)) {
            $dob = DateTime::createFromFormat('Y-m-d', $f['date_of_birth']);
            if (!$dob || $dob->format('Y-m-d') !== $f['date_of_birth']) {
                $errors['date_of_birth'] = 'Enter your date of birth.';
            } else {
                $age = (int)$dob->diff(new DateTime('today'))->y;
                if ($age < 18) $errors['date_of_birth'] = 'You must be at least 18 years old to register as a guide.';
                elseif ($age > 85) $errors['date_of_birth'] = 'Please check your date of birth.';
            }
        }
        $f['id_type'] = guideStr($p, 'id_type', 30);
        if ($isNew || array_key_exists('id_type', $p)) {
            if (!in_array($f['id_type'], GUIDE_ID_TYPES, true)) $errors['id_type'] = 'Choose your ID proof type.';
        }
        $last4 = preg_replace('/[^A-Za-z0-9]/', '', guideStr($p, 'id_last4', 20));
        $f['id_last4'] = strtoupper(substr($last4, -4));
        if ($isNew || array_key_exists('id_last4', $p)) {
            if (strlen($last4) !== 4) $errors['id_last4'] = 'Enter only the LAST 4 characters of your ID number.';
        }
    }

    $f['gender'] = guideStr($p, 'gender', 20);
    if ($f['gender'] !== '' && !in_array($f['gender'], ['Male', 'Female', 'Other', 'Prefer not to say'], true)) $f['gender'] = '';

    $f['whatsapp'] = guidePhone10(guideStr($p, 'whatsapp', 20));
    if ($f['whatsapp'] !== '' && !preg_match('/^[6-9]\d{9}$/', $f['whatsapp'])) $errors['whatsapp'] = 'Enter a valid 10-digit WhatsApp number.';

    $f['address'] = guideStr($p, 'address', 500);
    if (($isNew || array_key_exists('address', $p)) && mb_strlen($f['address']) < 10) $errors['address'] = 'Enter your full residential address.';
    $f['city'] = guideStr($p, 'city', 100);
    if (($isNew || array_key_exists('city', $p)) && mb_strlen($f['city']) < 2) $errors['city'] = 'Enter your city or town.';
    $f['pincode'] = preg_replace('/\D/', '', guideStr($p, 'pincode', 10));
    if (($isNew || array_key_exists('pincode', $p)) && !preg_match('/^\d{6}$/', $f['pincode'])) $errors['pincode'] = 'Enter a 6-digit PIN code.';

    $f['licence_number'] = guideStr($p, 'licence_number', 60);

    $exp = $p['experience_years'] ?? '';
    $f['experience_years'] = is_numeric($exp) ? (int)$exp : -1;
    if (($isNew || array_key_exists('experience_years', $p)) && ($f['experience_years'] < 0 || $f['experience_years'] > 60)) $errors['experience_years'] = 'Enter your years of experience (0 to 60).';

    $f['bio'] = guideStr($p, 'bio', 1500);
    if (($isNew || array_key_exists('bio', $p)) && mb_strlen($f['bio']) < 40) $errors['bio'] = 'Write a short introduction about yourself (at least 40 characters).';

    $langs = guideList($p, 'languages', null, 12, 30);
    $langs = array_values(array_filter($langs, function ($l) { return preg_match("/^[\\p{L} ]{2,30}$/u", $l); }));
    $f['languages'] = $langs;
    if (($isNew || array_key_exists('languages', $p)) && !$langs) $errors['languages'] = 'Choose at least one language you can guide in.';

    $f['expertise'] = guideList($p, 'expertise', GUIDE_EXPERTISE, 14);
    if (($isNew || array_key_exists('expertise', $p)) && !$f['expertise']) $errors['expertise'] = 'Choose at least one area of expertise.';
    $f['service_areas'] = guideList($p, 'service_areas', GUIDE_AREAS, 14);
    if (($isNew || array_key_exists('service_areas', $p)) && !$f['service_areas']) $errors['service_areas'] = 'Choose at least one area where you can guide.';
    $f['categories'] = guideList($p, 'categories', GUIDE_CATEGORIES, 6);
    $f['preferred_locations'] = guideStr($p, 'preferred_locations', 500);
    $f['certifications'] = guideStr($p, 'certifications', 1000);

    foreach (['price_hourly' => 'hourly', 'price_half_day' => 'half-day (4 hours)', 'price_full_day' => 'full-day (8 hours)', 'price_extra_hour' => 'additional hour'] as $k => $label) {
        $v = $p[$k] ?? '';
        $f[$k] = is_numeric($v) ? (int)round((float)$v) : -1;
        if (($isNew || array_key_exists($k, $p)) && ($f[$k] < 100 || $f[$k] > 100000)) $errors[$k] = "Enter your $label price in rupees (100 to 1,00,000).";
    }
    $g =$p['max_group_size'] ?? '';
    $f['max_group_size'] = is_numeric($g) ? (int)$g : -1;
    if (($isNew || array_key_exists('max_group_size', $p)) && ($f['max_group_size'] < 1 || $f['max_group_size'] > 60)) $errors['max_group_size'] = 'Enter the largest group you can guide (1 to 60).';

    $days = guideList($p, 'working_days', GUIDE_WEEKDAYS, 7, 3);
    $f['working_days'] = array_values(array_intersect(GUIDE_WEEKDAYS, $days));
    if (($isNew || array_key_exists('working_days', $p)) && !$f['working_days']) $errors['working_days'] = 'Choose the days you usually work.';
    $f['work_start'] = guideStr($p, 'work_start', 5);
    $f['work_end'] = guideStr($p, 'work_end', 5);
    if ($isNew || array_key_exists('work_start', $p) || array_key_exists('work_end', $p)) {
        $re = '/^([01]\d|2[0-3]):[0-5]\d$/';
        if (!preg_match($re, $f['work_start']) || !preg_match($re, $f['work_end'])) $errors['work_start'] = 'Enter your working hours.';
        elseif (strcmp($f['work_end'], $f['work_start']) <= 0) $errors['work_end'] = 'Working hours must end after they start.';
        elseif ((strtotime('2000-01-01 ' . $f['work_end']) - strtotime('2000-01-01 ' . $f['work_start'])) < 2 * 3600) $errors['work_end'] = 'Working hours must be at least 2 hours (minimum booking).';
    }

    // Only keep keys that were sent (profile updates) or everything (registration).
    if (!$isNew) {
        $sent = [];
        foreach ($f as $k => $v) if (array_key_exists($k, $p)) $sent[$k] = $v;
        $f = $sent;
    }
    return [$f, $errors];
}

function guideRowForOwner(array $g): array {
    $dec = function ($v) { $d = json_decode((string)$v, true); return is_array($d) ? $d : []; };
    return [
        'id' => $g['id'],
        'guide_code' => $g['guide_code'],
        'full_name' => $g['full_name'],
        'display_name' => $g['display_name'],
        'date_of_birth' => $g['date_of_birth'],
        'gender' => $g['gender'],
        'phone' => $g['phone'],
        'whatsapp' => $g['whatsapp'],
        'email' => $g['email'],
        'address' => $g['address'],
        'city' => $g['city'],
        'pincode' => $g['pincode'],
        'has_photo' => !empty($g['photo_file']),
        'id_type' => $g['id_type'],
        'id_masked' => $g['id_last4'] ? 'XXXX XXXX ' . $g['id_last4'] : '',
        'licence_number' => $g['licence_number'],
        'experience_years' => (int)$g['experience_years'],
        'bio' => $g['bio'],
        'languages' => $dec($g['languages']),
        'expertise' => $dec($g['expertise']),
        'service_areas' => $dec($g['service_areas']),
        'categories' => $dec($g['categories']),
        'preferred_locations' => $g['preferred_locations'],
        'certifications' => $g['certifications'],
        'price_hourly' => (int)$g['price_hourly'],
        'price_half_day' => (int)$g['price_half_day'],
        'price_full_day' => (int)$g['price_full_day'],
        'price_extra_hour' => (int)$g['price_extra_hour'],
        'max_group_size' => (int)$g['max_group_size'],
        'pricing_status' => $g['pricing_status'],
        'working_days' => $dec($g['working_days']),
        'work_start' => $g['work_start'],
        'work_end' => $g['work_end'],
        'status' => $g['status'],
        'status_reason' => $g['status_reason'],
        'is_active' => (int)$g['is_active'],
        'submitted_at' => $g['submitted_at'],
        'approved_at' => $g['approved_at'],
        'created_at' => $g['created_at'],
    ];
}

function guideLoadByUser(PDO $pdo, string $userId) {
    $st = $pdo->prepare('SELECT * FROM tour_guides WHERE user_id = ? LIMIT 1');
    $st->execute([$userId]);
    return $st->fetch(PDO::FETCH_ASSOC);
}

/** The signed-in guide (role "guide") and their tour_guides row, or an error response. */
function guideRequireSelf(PDO $pdo): array {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) guideFail('Please sign in to your guide account.', 401);
    if (strtolower((string)($actor['role'] ?? '')) !== 'guide') guideFail('This page is only for registered tour guides.', 403);
    $g = guideLoadByUser($pdo, (string)$actor['id']);
    if (!$g) guideFail('Guide profile not found. Please contact WOW GOA support.', 404);
    return [$actor, $g];
}

/** Statuses in which the guide may edit everything and resubmit. */
const GUIDE_EDITABLE_STATUSES = ['PENDING_ADMIN_REVIEW', 'CORRECTIONS_REQUESTED', 'ADMIN_REJECTED', 'REJECTED'];

function guideDocsFor(PDO $pdo, string $guideId, bool $currentOnly = true): array {
    $st = $pdo->prepare('SELECT id, doc_type, original_name, mime, size_bytes, status, review_note, reviewed_at, is_current, uploaded_at FROM guide_documents WHERE guide_id = ?' . ($currentOnly ? ' AND is_current = 1' : '') . ' ORDER BY uploaded_at DESC');
    $st->execute([$guideId]);
    return array_map(function ($d) {
        $d['label'] = GUIDE_DOC_TYPES[$d['doc_type']] ?? $d['doc_type'];
        $d['size_bytes'] = (int)$d['size_bytes'];
        $d['is_current'] = (int)$d['is_current'];
        return $d;
    }, $st->fetchAll(PDO::FETCH_ASSOC));
}

/** Application history the guide is allowed to see (reasons included, staff ids hidden). */
function guideHistoryFor(PDO $pdo, string $guideId): array {
    $st = $pdo->prepare('SELECT stage, decision, from_status, to_status, reason, actor_role, created_at FROM guide_application_reviews WHERE guide_id = ? ORDER BY created_at ASC, id ASC');
    $st->execute([$guideId]);
    return $st->fetchAll(PDO::FETCH_ASSOC);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function guideHandleAction(PDO $pdo, string $action, array $p): void {
    guideEnsureSchema($pdo);

    // Public: options for the registration form (no personal data).
    if ($action === 'guide_form_options') {
        guideJson(['success' => true, 'languages' => GUIDE_LANGUAGES, 'expertise' => GUIDE_EXPERTISE, 'service_areas' => GUIDE_AREAS,
            'categories' => GUIDE_CATEGORIES, 'id_types' => GUIDE_ID_TYPES, 'weekdays' => GUIDE_WEEKDAYS,
            'doc_types' => GUIDE_DOC_TYPES, 'max_file_mb' => GUIDE_MAX_FILE / 1048576,
            'min_booking_hours' => (int)guideSettings($pdo)['min_booking_hours']]);
    }

    if ($action === 'guide_register') guideRegister($pdo, $p);

    if ($action === 'guide_me') {
        [$actor, $g] = guideRequireSelf($pdo);
        guideJson(['success' => true, 'guide' => guideRowForOwner($g), 'documents' => guideDocsFor($pdo, $g['id']),
            'history' => guideHistoryFor($pdo, $g['id']), 'can_edit_all' => in_array($g['status'], GUIDE_EDITABLE_STATUSES, true),
            'can_resubmit' => in_array($g['status'], ['CORRECTIONS_REQUESTED', 'ADMIN_REJECTED', 'REJECTED'], true)]);
    }

    if ($action === 'guide_profile_update') guideProfileUpdate($pdo, $p);
    if ($action === 'guide_document_upload') guideDocumentUpload($pdo);
    if ($action === 'guide_document_view') guideDocumentView($pdo, $p);
    if ($action === 'guide_gallery_photo') guideGalleryPhoto($pdo, $p);
    if ($action === 'guide_document_remove') guideDocumentRemove($pdo, $p);
    if ($action === 'guide_photo_view') guidePhotoView($pdo, $p);
    if ($action === 'guide_resubmit') guideResubmit($pdo, $p);

    // Phase 3: Admin review and Super Admin approval
    if ($action === 'guide_admin_list') guideAdminList($pdo, $p);
    if ($action === 'guide_admin_detail') guideAdminDetail($pdo, $p);
    if ($action === 'guide_document_review') guideDocumentReview($pdo, $p);
    if ($action === 'guide_admin_review') guideAdminReview($pdo, $p);
    if ($action === 'guide_superadmin_decide') guideSuperAdminDecide($pdo, $p);
    if ($action === 'guide_suspend') guideSuspend($pdo, $p);
    if ($action === 'guide_reactivate') guideReactivate($pdo, $p);

    // Phases 4-9: availability, prices, customer bookings, payments, GPS, reports, settings
    require_once __DIR__ . '/guide_booking_actions.php';
    if (gbHandle($pdo, $action, $p)) return;

    guideFail('Unknown guide action.', 404);
}

// ---------------------------------------------------------------------------
// Phase 3: Admin review -> Super Admin final approval, suspension
// ---------------------------------------------------------------------------
//   Admin / Super Admin : list, details, verify documents, recommend / reject / ask for corrections,
//                         suspend an approved guide
//   Super Admin only    : final approve / reject / corrections, reactivate a suspended guide
// Every decision is written to guide_application_reviews (who, when, from -> to, reason)
// and the status change only happens if the application is still in the expected state.

const GUIDE_STATUS_LABELS = [
    'PENDING_ADMIN_REVIEW' => 'Waiting for admin review', 'CORRECTIONS_REQUESTED' => 'Corrections requested',
    'ADMIN_REJECTED' => 'Rejected by admin', 'PENDING_SUPER_ADMIN' => 'Waiting for Super Admin',
    'APPROVED' => 'Approved', 'REJECTED' => 'Rejected by Super Admin', 'SUSPENDED' => 'Suspended',
];

function guideIsSuperAdmin(?array $actor): bool {
    return $actor && in_array(strtolower(trim((string)($actor['role'] ?? ''))), ['superadmin', 'super_admin'], true);
}

function guideRequireStaff(PDO $pdo): array {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) guideFail('Please sign in again.', 401);
    if (!guideIsStaff($actor)) guideFail('Only WOW GOA Admin or Super Admin can manage tour guides.', 403);
    return $actor;
}

function guideLoadById(PDO $pdo, string $id) {
    $st = $pdo->prepare('SELECT * FROM tour_guides WHERE id = ? OR guide_code = ? LIMIT 1');
    $st->execute([$id, $id]);
    return $st->fetch(PDO::FETCH_ASSOC);
}

function guideReason(array $p, string $key, int $min = 10): string {
    $r = guideStr($p, $key, 1000);
    if (mb_strlen($r) < $min) guideFail("Please write a clear reason (at least $min characters). The guide will see it.", 422);
    return $r;
}

/** Changes the status only if it is still $from; logs the decision; returns the fresh row. */
function guideTransition(PDO $pdo, array $g, array $from, string $to, array $actor, string $stage, string $decision, string $reason, array $extraSet = []): array {
    $now = guideNow();
    $set = ['status = ?', 'status_reason = ?', 'updated_at = ?'];
    $vals = [$to, in_array($to, ['CORRECTIONS_REQUESTED', 'ADMIN_REJECTED', 'REJECTED', 'SUSPENDED'], true) ? $reason : null, $now];
    foreach ($extraSet as $col => $v) { $set[] = "$col = ?"; $vals[] = $v; }
    $vals[] = $g['id'];
    $ph = implode(',', array_fill(0, count($from), '?'));
    try {
        $pdo->beginTransaction();
        $st = $pdo->prepare('UPDATE tour_guides SET ' . implode(', ', $set) . " WHERE id = ? AND status IN ($ph)");
        $st->execute(array_merge($vals, $from));
        if ($st->rowCount() !== 1) throw new RuntimeException('stale');
        guideLogReview($pdo, $g['id'], $stage, $decision, $g['status'], $to, $reason, $actor);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        if ($e instanceof RuntimeException && $e->getMessage() === 'stale') {
            guideFail('This application was changed by someone else. Please refresh and check its current status.', 409);
        }
        error_log('guide transition: ' . $e->getMessage());
        guideFail('The decision could not be saved. Please try again.', 500);
    }
    return guideLoadById($pdo, $g['id']);
}

function guideNotifyGuide(PDO $pdo, array $g, string $title, string $msg): void {
    guideNotify($pdo, (string)$g['user_id'], 'guide', 'guide_application', $title, $msg, (string)$g['id']);
}

/** Super Admins get their own notification (other admins do not see it). */
function guideNotifySuperAdmins(PDO $pdo, string $title, string $msg, string $refId): void {
    try {
        $ids = $pdo->query("SELECT id FROM users WHERE role IN ('superadmin', 'super_admin') AND (status IS NULL OR status = '' OR status = 'active')")->fetchAll(PDO::FETCH_COLUMN);
    } catch (Throwable $e) { $ids = []; }
    foreach ($ids as $id) guideNotify($pdo, (string)$id, 'superadmin', 'guide_application', $title, $msg, $refId);
}

/** Row for staff screens: everything except stored file names. */
function guideRowForStaff(array $g): array {
    $r = guideRowForOwner($g);
    $r['user_id'] = $g['user_id'];
    $r['status_label'] = GUIDE_STATUS_LABELS[$g['status']] ?? $g['status'];
    $r['admin_reviewed_at'] = $g['admin_reviewed_at'];
    $r['admin_reviewed_by'] = $g['admin_reviewed_by'];
    $r['approved_by'] = $g['approved_by'];
    $r['suspended_at'] = $g['suspended_at'];
    $r['updated_at'] = $g['updated_at'];
    $r['consent_at'] = $g['consent_at'];
    return $r;
}

function guideAdminList(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    $status = strtoupper(guideStr($p, 'status', 30));
    $q = guideStr($p, 'search', 80);
    $where = []; $vals = [];
    if ($status === 'ACTION') {
        // what needs this person's attention
        $where[] = guideIsSuperAdmin($actor) ? "status IN ('PENDING_ADMIN_REVIEW', 'PENDING_SUPER_ADMIN')" : "status = 'PENDING_ADMIN_REVIEW'";
    } elseif ($status !== '' && $status !== 'ALL') {
        if (!isset(GUIDE_STATUS_LABELS[$status])) guideFail('Unknown status filter.');
        $where[] = 'status = ?'; $vals[] = $status;
    }
    if ($q !== '') {
        $like = '%' . str_replace(['%', '_'], '', $q) . '%'; // wildcards typed by the user are ignored
        $where[] = '(full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR guide_code LIKE ? OR city LIKE ?)';
        array_push($vals, $like, $like, $like, $like, $like);
    }
    $sql = 'SELECT * FROM tour_guides' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY COALESCE(submitted_at, created_at) DESC LIMIT 500';
    $st = $pdo->prepare($sql);
    $st->execute($vals);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    // document counts per guide (current files only)
    $docs = [];
    if ($rows) {
        $ids = array_column($rows, 'id');
        $d = $pdo->prepare('SELECT guide_id, status, COUNT(*) n FROM guide_documents WHERE is_current = 1 AND guide_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') GROUP BY guide_id, status');
        $d->execute($ids);
        foreach ($d->fetchAll(PDO::FETCH_ASSOC) as $x) $docs[$x['guide_id']][$x['status']] = (int)$x['n'];
    }
    $list = array_map(function ($g) use ($docs) {
        $dec = function ($v) { $d = json_decode((string)$v, true); return is_array($d) ? $d : []; };
        return [
            'id' => $g['id'], 'guide_code' => $g['guide_code'], 'full_name' => $g['full_name'], 'city' => $g['city'],
            'phone' => $g['phone'], 'email' => $g['email'], 'experience_years' => (int)$g['experience_years'],
            'languages' => $dec($g['languages']), 'service_areas' => $dec($g['service_areas']),
            'price_hourly' => (int)$g['price_hourly'], 'price_full_day' => (int)$g['price_full_day'],
            'status' => $g['status'], 'status_label' => GUIDE_STATUS_LABELS[$g['status']] ?? $g['status'],
            'is_active' => (int)$g['is_active'], 'has_photo' => !empty($g['photo_file']),
            'submitted_at' => $g['submitted_at'], 'created_at' => $g['created_at'],
            'docs_pending' => $docs[$g['id']]['PENDING'] ?? 0, 'docs_verified' => $docs[$g['id']]['VERIFIED'] ?? 0, 'docs_rejected' => $docs[$g['id']]['REJECTED'] ?? 0,
        ];
    }, $rows);
    $counts = array_fill_keys(array_keys(GUIDE_STATUS_LABELS), 0);
    foreach ($pdo->query('SELECT status, COUNT(*) n FROM tour_guides GROUP BY status')->fetchAll(PDO::FETCH_ASSOC) as $c) $counts[$c['status']] = (int)$c['n'];
    guideJson(['success' => true, 'guides' => $list, 'counts' => $counts, 'total' => array_sum($counts),
        'is_super_admin' => guideIsSuperAdmin($actor), 'status_labels' => GUIDE_STATUS_LABELS]);
}

function guideAdminDetail(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g) guideFail('Guide not found.', 404);
    // history with staff names
    $st = $pdo->prepare('SELECT r.stage, r.decision, r.from_status, r.to_status, r.reason, r.actor_id, r.actor_role, r.created_at, u.name AS actor_name, u.username AS actor_username
        FROM guide_application_reviews r LEFT JOIN users u ON u.id = r.actor_id WHERE r.guide_id = ? ORDER BY r.created_at ASC, r.id ASC');
    $st->execute([$g['id']]);
    $history = array_map(function ($h) {
        $h['actor'] = $h['actor_name'] ?: ($h['actor_username'] ?: $h['actor_role']);
        unset($h['actor_name'], $h['actor_username']);
        return $h;
    }, $st->fetchAll(PDO::FETCH_ASSOC));
    $super = guideIsSuperAdmin($actor);
    $s = $g['status'];
    guideJson(['success' => true, 'guide' => guideRowForStaff($g), 'documents' => guideDocsFor($pdo, $g['id'], false), 'history' => $history,
        'actions' => [
            'verify_documents' => true,
            'admin_review' => $s === 'PENDING_ADMIN_REVIEW',
            'final_decision' => $super && $s === 'PENDING_SUPER_ADMIN',
            'suspend' => $s === 'APPROVED',
            'reactivate' => $super && $s === 'SUSPENDED',
        ],
        'is_super_admin' => $super]);
}

function guideDocumentReview(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    $docId = guideStr($p, 'document_id', 60);
    $decision = strtoupper(guideStr($p, 'decision', 20));
    if (!in_array($decision, ['VERIFIED', 'REJECTED'], true)) guideFail('Choose Verify or Reject.');
    $note = guideStr($p, 'note', 500);
    if ($decision === 'REJECTED' && mb_strlen($note) < 5) guideFail('Say why the document is rejected (the guide will see it).', 422);
    $st = $pdo->prepare('SELECT d.*, g.status AS guide_status FROM guide_documents d JOIN tour_guides g ON g.id = d.guide_id WHERE d.id = ? LIMIT 1');
    $st->execute([$docId]);
    $d = $st->fetch(PDO::FETCH_ASSOC);
    if (!$d) guideFail('Document not found.', 404);
    if ((int)$d['is_current'] !== 1) guideFail('This is an old copy that was replaced. Review the current document instead.', 409);
    $pdo->prepare('UPDATE guide_documents SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
        ->execute([$decision, $decision === 'REJECTED' ? $note : ($note !== '' ? $note : null), (string)$actor['id'], guideNow(), $docId]);
    $label = GUIDE_DOC_TYPES[$d['doc_type']] ?? $d['doc_type'];
    guideLogReview($pdo, $d['guide_id'], 'DOCUMENT', 'DOC_' . $decision, $d['guide_status'], $d['guide_status'], $label . ($note !== '' ? ': ' . $note : ''), $actor);
    guideJson(['success' => true, 'message' => "$label marked " . ($decision === 'VERIFIED' ? 'verified.' : 'rejected.'), 'documents' => guideDocsFor($pdo, $d['guide_id'], false)]);
}

/** Admin stage: recommend for final approval, reject, or ask for corrections. */
function guideAdminReview(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g) guideFail('Guide not found.', 404);
    if ($g['status'] !== 'PENDING_ADMIN_REVIEW') guideFail('This application is not waiting for admin review (now: ' . (GUIDE_STATUS_LABELS[$g['status']] ?? $g['status']) . ').', 409);
    $decision = strtolower(guideStr($p, 'decision', 20));
    $now = guideNow();

    if ($decision === 'recommend') {
        // The photo and the ID proof must be checked first; no current document may still be unchecked.
        $docs = guideDocsFor($pdo, $g['id']);
        $byType = [];
        foreach ($docs as $d) $byType[$d['doc_type']][] = $d['status'];
        foreach (['photo' => 'profile photo', 'id_front' => 'ID proof (front)'] as $t => $label) {
            if (!in_array('VERIFIED', $byType[$t] ?? [], true)) guideFail("Verify the $label before recommending approval.", 422);
        }
        foreach ($docs as $d) if ($d['status'] === 'PENDING') guideFail('Check every document first (' . $d['label'] . ' is not checked yet).', 422);
        $note = guideStr($p, 'reason', 1000);
        $g2 = guideTransition($pdo, $g, ['PENDING_ADMIN_REVIEW'], 'PENDING_SUPER_ADMIN', $actor, 'ADMIN', 'RECOMMEND_APPROVAL',
            $note !== '' ? $note : 'Details and documents verified by admin.', ['admin_reviewed_at' => $now, 'admin_reviewed_by' => (string)$actor['id']]);
        guideNotifySuperAdmins($pdo, 'Tour guide ready for final approval',
            $g['full_name'] . ' (' . $g['guide_code'] . ') was verified by admin and is waiting for your final approval.', $g['id']);
        guideNotifyGuide($pdo, $g, 'Your guide application was verified', 'An admin verified your details. The Super Admin will now give the final approval.');
        guideJson(['success' => true, 'message' => 'Recommended for approval. Sent to the Super Admin.', 'guide' => guideRowForStaff($g2)]);
    }
    if ($decision === 'corrections') {
        $reason = guideReason($p, 'reason');
        $g2 = guideTransition($pdo, $g, ['PENDING_ADMIN_REVIEW'], 'CORRECTIONS_REQUESTED', $actor, 'ADMIN', 'CORRECTIONS_REQUESTED', $reason,
            ['admin_reviewed_at' => $now, 'admin_reviewed_by' => (string)$actor['id']]);
        guideNotifyGuide($pdo, $g, 'Please correct your guide application', $reason);
        guideJson(['success' => true, 'message' => 'Corrections requested. The guide can fix and resubmit.', 'guide' => guideRowForStaff($g2)]);
    }
    if ($decision === 'reject') {
        $reason = guideReason($p, 'reason');
        $g2 = guideTransition($pdo, $g, ['PENDING_ADMIN_REVIEW'], 'ADMIN_REJECTED', $actor, 'ADMIN', 'ADMIN_REJECTED', $reason,
            ['admin_reviewed_at' => $now, 'admin_reviewed_by' => (string)$actor['id']]);
        guideNotifyGuide($pdo, $g, 'Your guide application was not approved', $reason);
        guideJson(['success' => true, 'message' => 'Application rejected. The guide can see the reason and resubmit.', 'guide' => guideRowForStaff($g2)]);
    }
    guideFail('Choose Recommend, Request corrections or Reject.');
}

/** Super Admin stage: final approval. */
function guideSuperAdminDecide(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    if (!guideIsSuperAdmin($actor)) guideFail('Only the Super Admin can give the final approval.', 403);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g) guideFail('Guide not found.', 404);
    if ($g['status'] !== 'PENDING_SUPER_ADMIN') guideFail('This application has not been verified by an admin yet (now: ' . (GUIDE_STATUS_LABELS[$g['status']] ?? $g['status']) . ').', 409);
    $decision = strtolower(guideStr($p, 'decision', 20));
    $now = guideNow();

    if ($decision === 'approve') {
        $note = guideStr($p, 'reason', 1000);
        // The proposed prices were reviewed as part of the application, so they become the approved prices.
        $g2 = guideTransition($pdo, $g, ['PENDING_SUPER_ADMIN'], 'APPROVED', $actor, 'SUPER_ADMIN', 'APPROVED',
            $note !== '' ? $note : 'Approved by Super Admin.', ['is_active' => 1, 'approved_at' => $now, 'approved_by' => (string)$actor['id'], 'pricing_status' => 'APPROVED', 'suspended_at' => null]);
        try { $pdo->prepare("UPDATE users SET kyc_status = 'verified' WHERE id = ?")->execute([$g['user_id']]); } catch (Throwable $e) {}
        guideNotifyGuide($pdo, $g, 'Congratulations - you are an approved WOW GOA guide', 'Your application was approved. Customers can find and book you once guide bookings open.');
        guideJson(['success' => true, 'message' => 'Guide approved and active.', 'guide' => guideRowForStaff($g2)]);
    }
    if ($decision === 'corrections') {
        $reason = guideReason($p, 'reason');
        $g2 = guideTransition($pdo, $g, ['PENDING_SUPER_ADMIN'], 'CORRECTIONS_REQUESTED', $actor, 'SUPER_ADMIN', 'CORRECTIONS_REQUESTED', $reason);
        guideNotifyGuide($pdo, $g, 'Please correct your guide application', $reason);
        guideJson(['success' => true, 'message' => 'Corrections requested. The guide can fix and resubmit.', 'guide' => guideRowForStaff($g2)]);
    }
    if ($decision === 'reject') {
        $reason = guideReason($p, 'reason');
        $g2 = guideTransition($pdo, $g, ['PENDING_SUPER_ADMIN'], 'REJECTED', $actor, 'SUPER_ADMIN', 'REJECTED', $reason);
        guideNotifyGuide($pdo, $g, 'Your guide application was not approved', $reason);
        guideJson(['success' => true, 'message' => 'Application rejected.', 'guide' => guideRowForStaff($g2)]);
    }
    guideFail('Choose Approve, Request corrections or Reject.');
}

function guideSuspend(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g) guideFail('Guide not found.', 404);
    if ($g['status'] !== 'APPROVED') guideFail('Only an approved guide can be suspended.', 409);
    $reason = guideReason($p, 'reason');
    $g2 = guideTransition($pdo, $g, ['APPROVED'], 'SUSPENDED', $actor, guideIsSuperAdmin($actor) ? 'SUPER_ADMIN' : 'ADMIN', 'SUSPENDED', $reason,
        ['is_active' => 0, 'suspended_at' => guideNow()]);
    guideNotifyGuide($pdo, $g, 'Your guide account is suspended', $reason);
    if (!guideIsSuperAdmin($actor)) {
        guideNotifySuperAdmins($pdo, 'Tour guide suspended by admin', $g['full_name'] . ' (' . $g['guide_code'] . ') was suspended: ' . $reason, $g['id']);
    }
    guideJson(['success' => true, 'message' => 'Guide suspended. Customers can no longer book this guide.', 'guide' => guideRowForStaff($g2)]);
}

function guideReactivate(PDO $pdo, array $p): void {
    $actor = guideRequireStaff($pdo);
    if (!guideIsSuperAdmin($actor)) guideFail('Only the Super Admin can reactivate a guide.', 403);
    $g = guideLoadById($pdo, guideStr($p, 'guide_id', 60));
    if (!$g) guideFail('Guide not found.', 404);
    if ($g['status'] !== 'SUSPENDED') guideFail('This guide is not suspended.', 409);
    $reason = guideReason($p, 'reason', 5);
    $g2 = guideTransition($pdo, $g, ['SUSPENDED'], 'APPROVED', $actor, 'SUPER_ADMIN', 'REACTIVATED', $reason, ['is_active' => 1, 'suspended_at' => null]);
    guideNotifyGuide($pdo, $g, 'Your guide account is active again', 'Your WOW GOA guide account was reactivated.');
    guideJson(['success' => true, 'message' => 'Guide reactivated.', 'guide' => guideRowForStaff($g2)]);
}

function guideRegister(PDO $pdo, array $p): void {
    // Abuse limits (Goa time, like the stored records): 10 applications per hour from one network address,
    // and at most 100 per hour across the whole site. The address is kept only as a one-way hash.
    require_once __DIR__ . '/guide_booking_actions.php';
    gbEnsureSchema($pdo);
    $hourAgo = (new DateTime(guideNow()))->modify('-1 hour')->format('Y-m-d H:i:s');
    $ipKey = substr(hash('sha256', (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown') . '|guide-register'), 0, 32);
    $st = $pdo->prepare("SELECT COUNT(*) FROM guide_audit_logs WHERE action = 'GUIDE_REGISTERED' AND details = ? AND created_at >= ?");
    $st->execute(['ip:' . $ipKey, $hourAgo]);
    if ((int)$st->fetchColumn() >= 10) guideFail('Too many applications from this network. Please try again in an hour.', 429);
    $st = $pdo->prepare('SELECT COUNT(*) FROM tour_guides WHERE created_at >= ?');
    $st->execute([$hourAgo]);
    if ((int)$st->fetchColumn() >= 100) guideFail('Too many registrations right now. Please try again in a few minutes.', 429);

    [$f, $errors] = guideCleanProfile($p, true);

    $email = strtolower(guideStr($p, 'email', 190));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) $errors['email'] = 'Enter a valid email address.';
    $phone = guidePhone10(guideStr($p, 'phone', 20));
    if (!preg_match('/^[6-9]\d{9}$/', $phone)) $errors['phone'] = 'Enter a valid 10-digit Indian mobile number.';
    $password = (string)($p['password'] ?? '');
    if (strlen($password) < 8 || !preg_match('/[A-Za-z]/', $password) || !preg_match('/\d/', $password)) {
        $errors['password'] = 'Password must be at least 8 characters with letters and numbers.';
    }
    if (empty($p['consent']) || !in_array((string)$p['consent'], ['1', 'true', 'yes', 'on'], true)) {
        $errors['consent'] = 'Please confirm the declaration and privacy consent.';
    }

    $photo = guideFileFromRequest('photo');
    $idFront = guideFileFromRequest('id_front');
    $idBack = guideFileFromRequest('id_back');
    $licence = guideFileFromRequest('licence');
    $certs = [];
    foreach (['certificate_1', 'certificate_2', 'certificate_3'] as $c) { $cf = guideFileFromRequest($c); if ($cf) $certs[] = $cf; }
    $gallery = [];
    foreach (['gallery_1', 'gallery_2', 'gallery_3', 'gallery_4', 'gallery_5'] as $c) { $gf = guideFileFromRequest($c); if ($gf) $gallery[] = $gf; }
    if (!$photo) $errors['photo'] = 'Upload a clear profile photo of yourself.';
    if (!$idFront) $errors['id_front'] = 'Upload your ID proof (front side).';

    // Duplicates: same email or mobile in any account.
    if (!isset($errors['email'])) {
        $st = $pdo->prepare('SELECT COUNT(*) FROM users WHERE LOWER(email) = ? OR LOWER(username) = ?');
        $st->execute([$email, $email]);
        if ((int)$st->fetchColumn() > 0) $errors['email'] = 'An account with this email already exists. Please sign in instead, or use another email.';
    }
    if (!isset($errors['phone'])) {
        $st = $pdo->prepare('SELECT COUNT(*) FROM tour_guides WHERE phone = ?');
        $st->execute([$phone]);
        $dupe = (int)$st->fetchColumn() > 0;
        if (!$dupe) {
            $st = $pdo->prepare("SELECT COUNT(*) FROM users WHERE role = 'guide' AND (phone = ? OR phone = ? OR phone = ?)");
            $st->execute([$phone, '+91' . $phone, '+91 ' . $phone]);
            $dupe = (int)$st->fetchColumn() > 0;
        }
        if ($dupe) $errors['phone'] = 'A guide is already registered with this mobile number.';
    }

    if ($errors) guideFail('Please correct the highlighted fields.', 422, ['fields' => $errors]);

    $stored = [];
    try {
        $docs = [];
        $docs[] = ['photo', guideStoreDoc($photo, 'photo')];
        $docs[] = ['id_front', guideStoreDoc($idFront, 'id_front')];
        if ($idBack) $docs[] = ['id_back', guideStoreDoc($idBack, 'id_back')];
        if ($licence) $docs[] = ['licence', guideStoreDoc($licence, 'licence')];
        foreach ($certs as $cf) $docs[] = ['certificate', guideStoreDoc($cf, 'certificate')];
        foreach ($gallery as $gf) $docs[] = ['gallery', guideStoreDoc($gf, 'gallery')];
        foreach ($docs as $d) $stored[] = $d[1]['file_name'];
    } catch (Exception $e) {
        guideDeleteStored($stored);
        guideFail($e->getMessage(), 422, ['fields' => ['documents' => $e->getMessage()]]);
    }

    $now = guideNow();
    $userId = 'u-gd-' . bin2hex(random_bytes(6));
    $guideId = guideId('gd');
    try {
        $pdo->beginTransaction();
        $code = guideNewCode($pdo);
        $pdo->prepare("INSERT INTO users (id, username, name, email, phone, city, password_hash, role, status, kyc_status, created_at, admin_id) VALUES (?, ?, ?, ?, ?, ?, ?, 'guide', 'active', 'pending', ?, 'admin')")
            ->execute([$userId, $email, $f['full_name'], $email, $phone, $f['city'], password_hash($password, PASSWORD_DEFAULT), $now]);

        $photoFile = $docs[0][1]['file_name'];
        $pdo->prepare('INSERT INTO tour_guides (id, guide_code, user_id, full_name, display_name, date_of_birth, gender, phone, whatsapp, email, address, city, pincode, photo_file, id_type, id_last4, licence_number,
                experience_years, bio, languages, expertise, service_areas, preferred_locations, categories, certifications,
                price_hourly, price_half_day, price_full_day, price_extra_hour, max_group_size, pricing_status, working_days, work_start, work_end,
                status, is_active, consent_at, submitted_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$guideId, $code, $userId, $f['full_name'], guideDisplayName($f['full_name']), $f['date_of_birth'], $f['gender'] ?: null, $phone, $f['whatsapp'] ?: $phone, $email,
                $f['address'], $f['city'], $f['pincode'], $photoFile, $f['id_type'], $f['id_last4'], $f['licence_number'] ?: null,
                $f['experience_years'], $f['bio'], json_encode($f['languages']), json_encode($f['expertise']), json_encode($f['service_areas']),
                $f['preferred_locations'], json_encode($f['categories']), $f['certifications'],
                $f['price_hourly'], $f['price_half_day'], $f['price_full_day'], $f['price_extra_hour'], $f['max_group_size'], 'PROPOSED',
                json_encode($f['working_days']), $f['work_start'], $f['work_end'],
                'PENDING_ADMIN_REVIEW', 0, $now, $now, $now, $now]);

        foreach ($docs as [$type, $info]) guideInsertDoc($pdo, $guideId, $type, $info);
        guideLogReview($pdo, $guideId, 'SUBMITTED', 'SUBMITTED', null, 'PENDING_ADMIN_REVIEW', 'Application submitted by the guide.', ['id' => $userId, 'role' => 'guide']);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideDeleteStored($stored);
        error_log('guide_register: ' . $e->getMessage());
        guideFail('Registration could not be saved. Please try again.', 500);
    }

    gbAudit($pdo, ['id' => $userId, 'role' => 'guide'], 'GUIDE_REGISTERED', 'guide', $guideId, 'ip:' . $ipKey);
    guideNotify($pdo, 'admin', 'admin', 'guide_application', 'New tour guide application',
        $f['full_name'] . " ($code) applied to become a WOW GOA tour guide and is waiting for review.", $guideId);

    guideJson(['success' => true, 'guide_code' => $code, 'status' => 'PENDING_ADMIN_REVIEW',
        'message' => "Thank you! Your Guide ID is $code. Your application is waiting for WOW GOA admin review. You can sign in at /guide/login to check its status."]);
}

function guideProfileUpdate(PDO $pdo, array $p): void {
    [$actor, $g] = guideRequireSelf($pdo);
    if ($g['status'] === 'SUSPENDED') guideFail('Your guide account is suspended. Please contact WOW GOA support.', 403);
    $editAll = in_array($g['status'], GUIDE_EDITABLE_STATUSES, true);

    // An approved guide may update their introduction and coverage. Identity changes need a new review
    // and price changes need admin approval (Phase 4), so they are not accepted here.
    $approvedAllowed = ['whatsapp', 'address', 'city', 'pincode', 'bio', 'languages', 'expertise', 'service_areas', 'categories', 'preferred_locations', 'certifications', 'working_days', 'work_start', 'work_end', 'max_group_size', 'gender', 'licence_number', 'experience_years'];
    if (!$editAll) {
        foreach (array_keys($p) as $k) {
            if (in_array($k, ['action'], true)) continue;
            if (!in_array($k, $approvedAllowed, true)) {
                guideFail('After approval, your name, date of birth, ID and prices can only be changed through WOW GOA support.', 403, ['field' => $k]);
            }
        }
    }
    [$f, $errors] = guideCleanProfile($p, false, !$editAll);
    if ($errors) guideFail('Please correct the highlighted fields.', 422, ['fields' => $errors]);
    if (!$f) guideFail('Nothing to update.');

    $cols = [];
    $vals = [];
    foreach ($f as $k => $v) {
        $cols[] = "$k = ?";
        $vals[] = is_array($v) ? json_encode($v) : $v;
    }
    if (isset($f['full_name'])) { $cols[] = 'display_name = ?'; $vals[] = guideDisplayName($f['full_name']); }
    if (array_intersect(array_keys($f), ['price_hourly', 'price_half_day', 'price_full_day', 'price_extra_hour'])) { $cols[] = "pricing_status = 'PROPOSED'"; }
    $cols[] = 'updated_at = ?';
    $vals[] = guideNow();
    $vals[] = $g['id'];
    $pdo->prepare('UPDATE tour_guides SET ' . implode(', ', $cols) . ' WHERE id = ?')->execute($vals);
    if (isset($f['full_name']) || isset($f['city'])) {
        $u = []; $uv = [];
        if (isset($f['full_name'])) { $u[] = 'name = ?'; $uv[] = $f['full_name']; }
        if (isset($f['city'])) { $u[] = 'city = ?'; $uv[] = $f['city']; }
        $uv[] = $g['user_id'];
        try { $pdo->prepare('UPDATE users SET ' . implode(', ', $u) . ' WHERE id = ?')->execute($uv); } catch (Throwable $e) {}
    }
    guideJson(['success' => true, 'message' => 'Profile saved.', 'guide' => guideRowForOwner(guideLoadByUser($pdo, $g['user_id']))]);
}

function guideDocumentUpload(PDO $pdo): void {
    [$actor, $g] = guideRequireSelf($pdo);
    if ($g['status'] === 'SUSPENDED') guideFail('Your guide account is suspended. Please contact WOW GOA support.', 403);
    $type = trim((string)($_POST['doc_type'] ?? ''));
    if (!isset(GUIDE_DOC_TYPES[$type])) guideFail('Choose the document type.');
    // Changing the ID proof or photo of an approved guide is allowed, but it is reviewed again by admin (Phase 3).
    $file = guideFileFromRequest('file');
    if (!$file) guideFail('Choose a file to upload.');
    if ($type === 'certificate') {
        $st = $pdo->prepare("SELECT COUNT(*) FROM guide_documents WHERE guide_id = ? AND doc_type = 'certificate' AND is_current = 1");
        $st->execute([$g['id']]);
        if ((int)$st->fetchColumn() >= 5) guideFail('You can keep up to 5 certificates. Contact support to remove an old one.');
    }
    if ($type === 'gallery') {
        $st = $pdo->prepare("SELECT COUNT(*) FROM guide_documents WHERE guide_id = ? AND doc_type = 'gallery' AND is_current = 1");
        $st->execute([$g['id']]);
        if ((int)$st->fetchColumn() >= GUIDE_MAX_GALLERY) guideFail('You can show up to ' . GUIDE_MAX_GALLERY . ' gallery photos. Remove one first.');
    }
    try {
        $info = guideStoreDoc($file, $type);
    } catch (Exception $e) {
        guideFail($e->getMessage(), 422);
    }
    try {
        $pdo->beginTransaction();
        $docId = guideInsertDoc($pdo, $g['id'], $type, $info);
        if ($type === 'photo') $pdo->prepare('UPDATE tour_guides SET photo_file = ?, updated_at = ? WHERE id = ?')->execute([$info['file_name'], guideNow(), $g['id']]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideDeleteStored([$info['file_name']]);
        guideFail('The document could not be saved. Please try again.', 500);
    }
    if ($g['status'] === 'APPROVED') {
        guideNotify($pdo, 'admin', 'admin', 'guide_document', 'Guide uploaded a new document',
            $g['full_name'] . ' (' . $g['guide_code'] . ') uploaded a new ' . GUIDE_DOC_TYPES[$type] . ' for verification.', $g['id']);
    }
    guideJson(['success' => true, 'message' => GUIDE_DOC_TYPES[$type] . ' uploaded. It will be verified by WOW GOA.', 'document_id' => $docId, 'documents' => guideDocsFor($pdo, $g['id'])]);
}

/** The guide (own documents) or WOW GOA staff can open a document. Nobody else, ever. */
function guideDocumentView(PDO $pdo, array $p): void {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) guideFail('Please sign in again.', 401);
    $docId = guideStr($p, 'document_id', 60);
    $st = $pdo->prepare('SELECT d.*, g.user_id FROM guide_documents d JOIN tour_guides g ON g.id = d.guide_id WHERE d.id = ? LIMIT 1');
    $st->execute([$docId]);
    $d = $st->fetch(PDO::FETCH_ASSOC);
    if (!$d) guideFail('Document not found.', 404);
    $isOwner = strtolower((string)$actor['role']) === 'guide' && (string)$d['user_id'] === (string)$actor['id'];
    if (!$isOwner && !guideIsStaff($actor)) guideFail('You cannot open this document.', 403);
    wgStreamPrivateFile('guides', $d['file_name']);
}

/**
 * Profile photo. Owner and staff: always. Anyone else: only once the guide is APPROVED and active
 * (used by the customer guide search in Phase 5).
 */
/**
 * One gallery photo. Customers: only VERIFIED photos of an APPROVED, active guide.
 * The guide and WOW GOA staff can see every photo (to check new uploads).
 */
function guideGalleryPhoto(PDO $pdo, array $p): void {
    $st = $pdo->prepare("SELECT d.file_name, d.status, d.is_current, g.user_id, g.status AS g_status, g.is_active FROM guide_documents d JOIN tour_guides g ON g.id = d.guide_id
        WHERE d.id = ? AND d.doc_type = 'gallery' AND (g.id = ? OR g.guide_code = ?) LIMIT 1");
    $gid = guideStr($p, 'guide_id', 60);
    $st->execute([guideStr($p, 'photo_id', 60), $gid, $gid]);
    $d = $st->fetch(PDO::FETCH_ASSOC);
    if (!$d) guideFail('Photo not found.', 404);
    $public = $d['g_status'] === 'APPROVED' && (int)$d['is_active'] === 1 && $d['status'] === 'VERIFIED' && (int)$d['is_current'] === 1;
    if (!$public) {
        $actor = authenticateRequest($pdo, false);
        $isOwner = $actor && strtolower((string)$actor['role']) === 'guide' && (string)$d['user_id'] === (string)$actor['id'];
        if (!$isOwner && !guideIsStaff($actor)) guideFail('Photo not found.', 404);
    }
    wgStreamPrivateFile('guides', $d['file_name']);
}

/** The guide removes one of their own gallery photos or certificates (kept in history, no longer shown). */
function guideDocumentRemove(PDO $pdo, array $p): void {
    [$actor, $g] = guideRequireSelf($pdo);
    $st = $pdo->prepare("UPDATE guide_documents SET is_current = 0 WHERE id = ? AND guide_id = ? AND is_current = 1 AND doc_type IN ('gallery', 'certificate')");
    $st->execute([guideStr($p, 'document_id', 60), $g['id']]);
    if ($st->rowCount() !== 1) guideFail('Only your gallery photos and certificates can be removed here.', 404);
    guideJson(['success' => true, 'message' => 'Removed.', 'documents' => guideDocsFor($pdo, $g['id'])]);
}

function guidePhotoView(PDO $pdo, array $p): void {
    $gid = guideStr($p, 'guide_id', 60);
    $st = $pdo->prepare('SELECT id, user_id, photo_file, status, is_active FROM tour_guides WHERE id = ? OR guide_code = ? LIMIT 1');
    $st->execute([$gid, $gid]);
    $g = $st->fetch(PDO::FETCH_ASSOC);
    if (!$g || empty($g['photo_file'])) guideFail('Photo not found.', 404);
    $public = $g['status'] === 'APPROVED' && (int)$g['is_active'] === 1;
    if (!$public) {
        $actor = authenticateRequest($pdo, false);
        $isOwner = $actor && strtolower((string)$actor['role']) === 'guide' && (string)$g['user_id'] === (string)$actor['id'];
        if (!$isOwner && !guideIsStaff($actor)) guideFail('Photo not found.', 404);
    }
    wgStreamPrivateFile('guides', $g['photo_file']);
}

function guideResubmit(PDO $pdo, array $p): void {
    [$actor, $g] = guideRequireSelf($pdo);
    if (!in_array($g['status'], ['CORRECTIONS_REQUESTED', 'ADMIN_REJECTED', 'REJECTED'], true)) {
        guideFail('Your application is not waiting for corrections.', 409);
    }
    $note = guideStr($p, 'note', 1000);
    $st = $pdo->prepare("SELECT COUNT(*) FROM guide_documents WHERE guide_id = ? AND is_current = 1 AND doc_type = 'id_front'");
    $st->execute([$g['id']]);
    if ((int)$st->fetchColumn() === 0) guideFail('Upload your ID proof before resubmitting.', 422);
    $from = $g['status'];
    try {
        $pdo->beginTransaction();
        $upd = $pdo->prepare("UPDATE tour_guides SET status = 'PENDING_ADMIN_REVIEW', status_reason = NULL, submitted_at = ?, updated_at = ? WHERE id = ? AND status = ?");
        $upd->execute([guideNow(), guideNow(), $g['id'], $from]);
        if ($upd->rowCount() !== 1) throw new Exception('changed');
        guideLogReview($pdo, $g['id'], 'RESUBMITTED', 'RESUBMITTED', $from, 'PENDING_ADMIN_REVIEW', $note !== '' ? $note : 'Guide resubmitted the application.', $actor);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        guideFail('Your application status changed. Please refresh and try again.', 409);
    }
    guideNotify($pdo, 'admin', 'admin', 'guide_application', 'Tour guide application resubmitted',
        $g['full_name'] . ' (' . $g['guide_code'] . ') corrected and resubmitted their application.', $g['id']);
    guideJson(['success' => true, 'message' => 'Application resubmitted for review.', 'status' => 'PENDING_ADMIN_REVIEW']);
}
