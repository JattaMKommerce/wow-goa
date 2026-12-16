<?php
/**
 * WOWGOA Tribe - Module 1: fixed-date departures and hotel room blocks (Admin / Super Admin only).
 *
 * What this module does
 *   - Admin creates, edits, publishes, closes and cancels fixed-date Tribe departures.
 *   - Admin holds ("blocks") rooms of the departure's hotel, per room type, for the departure dates.
 *     A block is checked with the same rules as a hotel booking (checkInventoryAvailability in api.php:
 *     sold out, stop-sale, calendar limits, other bookings, other Tribe blocks) and from then on
 *     normal hotel bookings cannot take those rooms (see tribe_inventory.php).
 *   - Admin releases unused blocked rooms by hand (never automatic).
 *
 * What it never does
 *   - No row is written to `bookings`, so no vendor notification, platform fee, wallet deduction,
 *     settlement or payout can come from a block.
 *   - The hotel block price is stored for records only. Nothing is charged or paid from it.
 *   - No customer booking, payment, sharing or refund rule exists yet (Modules 2-5).
 *
 * Dates: departure dates are Goa calendar dates (YYYY-MM-DD, IST). "Today" is worked out in IST.
 * Timestamps are stored in UTC like the rest of the system.
 */

require_once __DIR__ . '/tribe_inventory.php';
require_once __DIR__ . '/tribe_family.php'; // Module 2: Family Booking + room price confirmation
require_once __DIR__ . '/tribe_stranger.php'; // Stranger Trips seat booking (PDF Module A) + Tribe settings
require_once __DIR__ . '/tribe_content.php'; // Trip page content: photo gallery, itinerary, inclusions, policies
require_once __DIR__ . '/tribe_voucher.php'; // Booking voucher (same design as other services) + booking emails
require_once __DIR__ . '/tribe_influencer.php'; // Instagram influencers: application, links, fixed commission

const TRIBE_STAFF_ROLES = ['admin', 'superadmin', 'super_admin'];
const TRIBE_STATUSES = ['DRAFT', 'PUBLISHED', 'CLOSED', 'CANCELLED'];
const TRIBE_STATUS_LABELS = ['DRAFT' => 'Draft', 'PUBLISHED' => 'Published', 'CLOSED' => 'Sales closed', 'CANCELLED' => 'Cancelled'];
const TRIBE_MAX_NIGHTS = 30;
const TRIBE_MAX_BLOCK_ROOMS = 200;
const TRIBE_MAX_SEATS = 50; // a Stranger Trip group (the bus) is at most 50 seats; a full trip can be increased up to this

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function tribeJson(array $data, int $code = 200): void {
    if ($code !== 200) http_response_code($code);
    echo json_encode($data);
    exit;
}

/** Any refusal undoes an open Tribe transaction first, so nothing half-done is ever kept. */
function tribeFail(string $msg, int $code = 400, array $extra = []): void {
    $open = tribeOpenTx();
    if ($open) tribeRollback($open);
    tribeJson(array_merge(['success' => false, 'error' => $msg], $extra), $code);
}

/** The connection with a Tribe transaction still open (set by tribeBegin, cleared by commit / rollback), or null. */
function tribeOpenTx($set = false): ?PDO {
    static $open = null;
    if ($set !== false) $open = $set; // a PDO to mark open, null to mark closed
    return $open;
}

function tribeIsSqlite(PDO $pdo): bool {
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
}

function tribeNowUtc(): string {
    return gmdate('Y-m-d H:i:s');
}

/** Today's date in Goa (IST). */
function tribeTodayIst(): string {
    return (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
}

function tribeId(string $prefix): string {
    return $prefix . '-' . bin2hex(random_bytes(6));
}

/** Strict YYYY-MM-DD that is a real calendar date. */
function tribeValidDate($v): ?string {
    $s = trim((string)$v);
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $s)) return null;
    [$y, $m, $d] = array_map('intval', explode('-', $s));
    return checkdate($m, $d, $y) ? $s : null;
}

function tribeNights(string $start, string $end): int {
    return (int)round((strtotime($end . ' 00:00:00 UTC') - strtotime($start . ' 00:00:00 UTC')) / 86400);
}

function tribeDayBefore(string $date): string {
    return gmdate('Y-m-d', strtotime($date . ' 00:00:00 UTC') - 86400);
}

/** Optional money value: '' / null -> null, otherwise a number 0..10,000,000 with 2 decimals. */
function tribeMoney($v, string $label): ?float {
    if ($v === null || $v === '') return null;
    if (!is_numeric($v)) tribeFail("$label must be a number.");
    $n = round((float)$v, 2);
    if ($n < 0 || $n > 10000000) tribeFail("$label must be between 0 and 1,00,00,000.");
    return $n;
}

function tribeText($v, int $max): string {
    $s = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', (string)$v));
    return mb_substr($s, 0, $max);
}

/** Another request holds the lock we need (same rooms / same trip). Answered as a friendly HTTP 409. */
class TribeBusyException extends Exception {}

/** SQLite "database is locked" / busy, MySQL lock-wait timeout or deadlock. */
function tribeIsLockError(Throwable $e): bool {
    $m = strtolower($e->getMessage());
    foreach (['database is locked', 'database table is locked', 'sqlite_busy', 'lock wait timeout', 'deadlock'] as $needle) {
        if (strpos($m, $needle) !== false) return true;
    }
    return $e instanceof TribeBusyException;
}

/**
 * SQLite: BEGIN IMMEDIATE so two requests cannot take the same rooms at once. MySQL: normal transaction
 * (rows locked with FOR UPDATE). A busy database is retried a few times with a short random pause;
 * if it is still busy, TribeBusyException is thrown (-> HTTP 409, never a raw database error).
 */
function tribeBegin(PDO $pdo): void {
    $attempts = 4;
    for ($i = 1; ; $i++) {
        try {
            if (tribeIsSqlite($pdo)) $pdo->exec('BEGIN IMMEDIATE');
            else $pdo->beginTransaction();
            tribeOpenTx($pdo);
            return;
        } catch (PDOException $e) {
            if (!tribeIsLockError($e)) throw $e;
            if ($i >= $attempts) throw new TribeBusyException('busy', 0, $e);
            usleep(random_int(60000, 200000) * $i);
        }
    }
}

/**
 * SQLite only: Tribe uses its own connection. The shared request connection can keep an older read open
 * (from earlier start-up queries), and SQLite then refuses a write lock at once instead of waiting.
 * A fresh connection waits properly (busy_timeout). MySQL keeps using the shared connection.
 */
function tribeConnection(PDO $pdo): PDO {
    if (!tribeIsSqlite($pdo)) return $pdo;
    $path = __DIR__ . '/database.sqlite';
    if (!is_file($path)) return $pdo;
    try {
        $c = new PDO('sqlite:' . $path);
        $c->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $c->exec('PRAGMA busy_timeout = 5000');
        return $c;
    } catch (Throwable $e) {
        return $pdo;
    }
}

function tribeCommit(PDO $pdo): void {
    if (tribeIsSqlite($pdo)) $pdo->exec('COMMIT');
    else $pdo->commit();
    tribeOpenTx(null);
}

function tribeRollback(PDO $pdo): void {
    if (!tribeOpenTx()) return; // nothing open (already committed or rolled back)
    tribeOpenTx(null);
    try {
        if (tribeIsSqlite($pdo)) $pdo->exec('ROLLBACK');
        elseif ($pdo->inTransaction()) $pdo->rollBack();
    } catch (Throwable $e) {}
}

function tribeLock(PDO $pdo): string {
    return tribeIsSqlite($pdo) ? '' : ' FOR UPDATE';
}

// ---------------------------------------------------------------------------
// Schema (SQLite locally, MySQL / MariaDB on live). Safe to call on every request.
// The same tables are in backend/migrations/tribe_module1_mysql.sql for review before go-live.
// ---------------------------------------------------------------------------

function tribeEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $sqlite = tribeIsSqlite($pdo);
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';

    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_departures (
        id VARCHAR(40) PRIMARY KEY,
        code VARCHAR(20) NOT NULL UNIQUE,
        title VARCHAR(150) NOT NULL,
        description TEXT,
        image_url VARCHAR(500) DEFAULT NULL,
        package_id VARCHAR(100) DEFAULT NULL,
        hotel_id VARCHAR(100) NOT NULL,
        start_date VARCHAR(10) NOT NULL,
        end_date VARCHAR(10) NOT NULL,
        trip_price_per_person DECIMAL(12,2) DEFAULT NULL,
        max_travellers INT DEFAULT NULL,
        booking_close_date VARCHAR(10) DEFAULT NULL,
        room_release_reminder_date VARCHAR(10) DEFAULT NULL,
        internal_notes TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
        status_reason TEXT,
        published_at VARCHAR(19) DEFAULT NULL,
        created_by VARCHAR(100) DEFAULT NULL,
        updated_by VARCHAR(100) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL" . ($sqlite ? '' : ",
        KEY idx_tribe_dep_status (status),
        KEY idx_tribe_dep_dates (start_date, end_date)") . "
    )$tail");

    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_room_blocks (
        id VARCHAR(40) PRIMARY KEY,
        departure_id VARCHAR(40) NOT NULL,
        hotel_id VARCHAR(100) NOT NULL,
        room_type_id VARCHAR(100) NOT NULL,
        rooms_blocked INT NOT NULL DEFAULT 0,
        rooms_released INT NOT NULL DEFAULT 0,
        hotel_cost_per_night DECIMAL(12,2) DEFAULT NULL,
        notes TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        created_by VARCHAR(100) DEFAULT NULL,
        updated_by VARCHAR(100) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL,
        UNIQUE (departure_id, room_type_id)" . ($sqlite ? '' : ",
        KEY idx_tribe_block_inv (hotel_id, room_type_id, status)") . "
    )$tail");

    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_audit_log (
        id VARCHAR(40) PRIMARY KEY,
        departure_id VARCHAR(40) DEFAULT NULL,
        entity_type VARCHAR(30) NOT NULL,
        entity_id VARCHAR(40) NOT NULL,
        action VARCHAR(40) NOT NULL,
        details TEXT,
        actor_id VARCHAR(100) DEFAULT NULL,
        actor_role VARCHAR(30) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL" . ($sqlite ? '' : ",
        KEY idx_tribe_audit_dep (departure_id, created_at)") . "
    )$tail");

    if ($sqlite) {
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_dep_status ON tribe_departures (status)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_dep_dates ON tribe_departures (start_date, end_date)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_block_inv ON tribe_room_blocks (hotel_id, room_type_id, status)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_audit_dep ON tribe_audit_log (departure_id, created_at)');
    }
    tribeFamilyEnsureSchema($pdo); // Module 2 tables and the price-confirmation columns
    tribeStrangerEnsureSchema($pdo); // Module 3: tribe_settings + room_option
    tribeContentEnsureSchema($pdo); // trip page content (gallery, itinerary, ...)
    tribeInfluencerEnsureSchema($pdo); // influencers, their link clicks, booking referral + commission columns
    if (!tribeColumnExists($pdo, 'tribe_departures', 'captain_id')) {
        $pdo->exec('ALTER TABLE tribe_departures ADD COLUMN captain_id VARCHAR(40) DEFAULT NULL');
    }
}

// ---------------------------------------------------------------------------
// Access, audit, loading
// ---------------------------------------------------------------------------

function tribeIsStaff(?array $actor): bool {
    return $actor && in_array(strtolower(trim((string)($actor['role'] ?? ''))), TRIBE_STAFF_ROLES, true);
}

function tribeRequireStaff(PDO $pdo): array {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) tribeFail('Please sign in again.', 401);
    if (!tribeIsStaff($actor)) tribeFail('Only WOW GOA Admin or Super Admin can manage Tribe departures.', 403);
    return $actor;
}

function tribeAudit(PDO $pdo, ?string $departureId, string $entityType, string $entityId, string $action, array $details, array $actor): void {
    $st = $pdo->prepare('INSERT INTO tribe_audit_log (id, departure_id, entity_type, entity_id, action, details, actor_id, actor_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $st->execute([tribeId('tlog'), $departureId, $entityType, $entityId, $action, json_encode($details), $actor['id'] ?? null, $actor['role'] ?? null, tribeNowUtc()]);
}

function tribeLoadDeparture(PDO $pdo, string $id, bool $lock = false): ?array {
    if ($id === '') return null;
    $st = $pdo->prepare('SELECT * FROM tribe_departures WHERE id = ?' . ($lock ? tribeLock($pdo) : ''));
    $st->execute([$id]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function tribeLoadCaptain(PDO $pdo, ?string $captainId): ?array {
    $id = trim((string)$captainId);
    if ($id === '') return null;
    $st = $pdo->prepare('SELECT id, full_name, instagram_handle, instagram_url, city, phone, status FROM tribe_influencers WHERE id = ? LIMIT 1');
    $st->execute([$id]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function tribeLoadHotel(PDO $pdo, string $hotelId): ?array {
    $st = $pdo->prepare('SELECT id, name, city, area, vendor_id, is_available, hotel_status FROM hotels WHERE id = ?');
    $st->execute([$hotelId]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function tribeRoomTypes(PDO $pdo, string $hotelId): array {
    $st = $pdo->prepare('SELECT id, name, total_rooms, max_adults, max_children, max_occupancy, selling_price, price, status, stop_sell FROM hotel_room_types WHERE hotel_id = ? ORDER BY name');
    $st->execute([$hotelId]);
    return $st->fetchAll(PDO::FETCH_ASSOC);
}

function tribeBlocksFor(PDO $pdo, string $departureId, bool $lock = false): array {
    $st = $pdo->prepare('SELECT * FROM tribe_room_blocks WHERE departure_id = ? ORDER BY created_at' . ($lock ? tribeLock($pdo) : ''));
    $st->execute([$departureId]);
    return $st->fetchAll(PDO::FETCH_ASSOC);
}

/** Rooms of a block given to Tribe travellers (held or confirmed). Releasing below this number is refused. */
function tribeAllocatedRooms(PDO $pdo, string $blockId): int {
    return tribeActiveAllocations($pdo, $blockId);
}

/** True when the departure has any active Tribe booking (held, payment submitted / rejected, or confirmed). */
function tribeDepartureHasBookings(PDO $pdo, string $departureId): bool {
    $in = implode(',', array_fill(0, count(TRIBE_ACTIVE_BOOKING_STATUSES), '?'));
    $st = $pdo->prepare("SELECT COUNT(*) FROM tribe_bookings WHERE departure_id = ? AND status IN ($in)");
    $st->execute(array_merge([$departureId], TRIBE_ACTIVE_BOOKING_STATUSES));
    return (int)$st->fetchColumn() > 0;
}

// ---------------------------------------------------------------------------
// Availability (always through the hotel's own rules in checkInventoryAvailability)
// ---------------------------------------------------------------------------

/** Can $rooms rooms of the room type be held for these dates (ignoring blocks in $excludeBlockIds)? */
function tribeCheckHold(PDO $pdo, string $hotelId, string $roomTypeId, string $start, string $end, int $rooms, array $excludeBlockIds, bool $forUpdate): array {
    tribeInventoryExclude($excludeBlockIds);
    try {
        return checkInventoryAvailability($pdo, 'hotel', $hotelId, $start, $end, null, $roomTypeId, max(1, $rooms), $forUpdate);
    } finally {
        tribeInventoryExclude([]);
    }
}

/** Largest number of rooms that could be held right now (0..total_rooms), same rules as above. */
function tribeMaxHoldable(PDO $pdo, string $hotelId, string $roomTypeId, string $start, string $end, int $totalRooms, array $excludeBlockIds): int {
    $lo = 0;
    $hi = max(0, min($totalRooms, TRIBE_MAX_BLOCK_ROOMS));
    while ($lo < $hi) {
        $mid = intdiv($lo + $hi + 1, 2);
        $res = tribeCheckHold($pdo, $hotelId, $roomTypeId, $start, $end, $mid, $excludeBlockIds, false);
        if (!empty($res['available'])) $lo = $mid; else $hi = $mid - 1;
    }
    return $lo;
}

// ---------------------------------------------------------------------------
// Output shapes
// ---------------------------------------------------------------------------

function tribeDepartureOut(array $d, ?array $hotel = null, array $blocks = [], ?array $captain = null): array {
    $today = tribeTodayIst();
    $roomsHeld = 0;
    foreach ($blocks as $b) if (($b['status'] ?? '') === 'ACTIVE') $roomsHeld += (int)$b['rooms_blocked'];
    $closeDate = $d['booking_close_date'] ?: tribeDefaultCloseDate($d['start_date']);
    $reminder = $d['room_release_reminder_date'] ?? null;
    return [
        'id' => $d['id'],
        'code' => $d['code'],
        'title' => $d['title'],
        'description' => $d['description'] ?? '',
        'image_url' => $d['image_url'] ?? '',
        'package_id' => $d['package_id'] ?? '',
        'hotel_id' => $d['hotel_id'],
        'hotel_name' => $hotel['name'] ?? null,
        'hotel_city' => $hotel['city'] ?? null,
        'captain_id' => $d['captain_id'] ?? null,
        'captain_name' => $captain['full_name'] ?? null,
        'captain_handle' => $captain['instagram_handle'] ?? null,
        'start_date' => $d['start_date'],
        'end_date' => $d['end_date'],
        'nights' => tribeNights($d['start_date'], $d['end_date']),
        'trip_price_per_person' => $d['trip_price_per_person'] !== null && $d['trip_price_per_person'] !== '' ? (float)$d['trip_price_per_person'] : null,
        'private_upgrade_price' => ($d['private_upgrade_price'] ?? null) !== null && $d['private_upgrade_price'] !== '' ? (float)$d['private_upgrade_price'] : null,
        'slug' => $d['slug'] ?? null,
        'public_path' => !empty($d['slug']) ? '/stranger-trips/' . $d['slug'] : null,
        'max_travellers' => $d['max_travellers'] !== null && $d['max_travellers'] !== '' ? (int)$d['max_travellers'] : null,
        'booking_close_date' => $d['booking_close_date'] ?: null,
        'effective_booking_close_date' => $closeDate,
        'room_release_reminder_date' => $reminder ?: null,
        'release_reminder_due' => $reminder && $today >= $reminder && $roomsHeld > 0 && $d['status'] !== 'CANCELLED',
        'internal_notes' => $d['internal_notes'] ?? '',
        'status' => $d['status'],
        'status_label' => TRIBE_STATUS_LABELS[$d['status']] ?? $d['status'],
        'status_reason' => $d['status_reason'] ?? '',
        'is_past' => $d['end_date'] <= $today,
        'has_started' => $d['start_date'] <= $today,
        'rooms_held' => $roomsHeld,
        'published_at' => $d['published_at'] ?? null,
        'created_at' => $d['created_at'],
        'updated_at' => $d['updated_at'],
        'content' => tribeContentOut($d),
    ];
}

// ---------------------------------------------------------------------------
// Validation of departure fields
// ---------------------------------------------------------------------------

/** Validates the editable fields. $existing is null for a new departure. Returns the clean column values. */
function tribeCleanDepartureInput(PDO $pdo, array $p, ?array $existing): array {
    $today = tribeTodayIst();
    $title = tribeText($p['title'] ?? ($existing['title'] ?? ''), 150);
    if (mb_strlen($title) < 3) tribeFail('Please enter a trip title (at least 3 characters).');

    $start = tribeValidDate($p['start_date'] ?? ($existing['start_date'] ?? ''));
    $end = tribeValidDate($p['end_date'] ?? ($existing['end_date'] ?? ''));
    if (!$start || !$end) tribeFail('Please choose a valid start date and end (check-out) date.');
    $nights = tribeNights($start, $end);
    if ($nights < 1) tribeFail('The end (check-out) date must be after the start date.');
    if ($nights > TRIBE_MAX_NIGHTS) tribeFail('A Tribe departure can be at most ' . TRIBE_MAX_NIGHTS . ' nights.');
    $datesChanged = !$existing || $existing['start_date'] !== $start || $existing['end_date'] !== $end;
    if ($datesChanged && $start <= $today) tribeFail('The start date must be after today (' . $today . ', Goa time).');

    $hotelId = tribeText($p['hotel_id'] ?? ($existing['hotel_id'] ?? ''), 100);
    if ($hotelId === '') tribeFail('Please choose the hotel for this departure.');
    if (!tribeLoadHotel($pdo, $hotelId)) tribeFail('That hotel is not in WOW GOA\'s own hotel inventory.');

    $packageId = tribeText($p['package_id'] ?? ($existing['package_id'] ?? ''), 100);
    if ($packageId !== '') {
        $st = $pdo->prepare('SELECT id FROM packages WHERE id = ?');
        $st->execute([$packageId]);
        if (!$st->fetchColumn()) tribeFail('The linked trip package was not found.');
    }

    $captainId = array_key_exists('captain_id', $p)
        ? tribeText($p['captain_id'], 40)
        : trim((string)($existing['captain_id'] ?? ''));
    if ($captainId !== '') {
        $st = $pdo->prepare("SELECT id FROM tribe_influencers WHERE id = ? AND status = 'APPROVED'");
        $st->execute([$captainId]);
        if (!$st->fetchColumn()) tribeFail('The selected Trip Captain must be an approved Captain / Influencer.');
    }

    $price = array_key_exists('trip_price_per_person', $p) ? tribeMoney($p['trip_price_per_person'], 'Trip price per person')
        : ($existing && $existing['trip_price_per_person'] !== null ? (float)$existing['trip_price_per_person'] : null);
    $upgrade = array_key_exists('private_upgrade_price', $p) ? tribeMoney($p['private_upgrade_price'], 'Private room upgrade')
        : ($existing && ($existing['private_upgrade_price'] ?? null) !== null ? (float)$existing['private_upgrade_price'] : null);

    $maxTrav = $p['max_travellers'] ?? ($existing['max_travellers'] ?? null);
    if ($maxTrav === '' || $maxTrav === null) $maxTrav = null;
    else {
        if (!is_numeric($maxTrav) || (int)$maxTrav != $maxTrav || (int)$maxTrav < 1) tribeFail('Maximum travellers must be a whole number from 1 to ' . TRIBE_MAX_SEATS . ', or left empty.');
        $maxTrav = (int)$maxTrav;
        // At most 50 seats. An older departure saved with more keeps its number as long as it is not changed.
        $unchanged = $existing && $existing['max_travellers'] !== null && $existing['max_travellers'] !== '' && (int)$existing['max_travellers'] === $maxTrav;
        if ($maxTrav > TRIBE_MAX_SEATS && !$unchanged) tribeFail('Maximum travellers must be a whole number from 1 to ' . TRIBE_MAX_SEATS . ', or left empty.');
    }

    $close = $p['booking_close_date'] ?? ($existing['booking_close_date'] ?? null);
    if ($close === '' || $close === null) $close = null;
    else {
        $close = tribeValidDate($close);
        if (!$close) tribeFail('Booking close date is not a valid date.');
        if ($close >= $start) tribeFail('Bookings must close before the start date.');
    }

    $reminder = $p['room_release_reminder_date'] ?? ($existing['room_release_reminder_date'] ?? null);
    if ($reminder === '' || $reminder === null) $reminder = null;
    else {
        $reminder = tribeValidDate($reminder);
        if (!$reminder) tribeFail('Room release reminder date is not a valid date.');
        if ($reminder > $start) tribeFail('The room release reminder must be on or before the start date.');
    }

    $image = tribeText($p['image_url'] ?? ($existing['image_url'] ?? ''), 500);
    if ($image !== '' && !preg_match('#^(https?://|/)[^\s<>"\']+$#i', $image)) tribeFail('Image must be a web address (https://...) or a site path (/uploads/...).');

    $v = [
        'title' => $title,
        'description' => tribeText($p['description'] ?? ($existing['description'] ?? ''), 5000),
        'image_url' => $image !== '' ? $image : null,
        'package_id' => $packageId !== '' ? $packageId : null,
        'hotel_id' => $hotelId,
        'captain_id' => $captainId !== '' ? $captainId : null,
        'start_date' => $start,
        'end_date' => $end,
        'trip_price_per_person' => $price,
        'private_upgrade_price' => $upgrade,
        'max_travellers' => $maxTrav,
        'booking_close_date' => $close,
        'room_release_reminder_date' => $reminder,
        'internal_notes' => tribeText($p['internal_notes'] ?? ($existing['internal_notes'] ?? ''), 5000),
    ];
    // Trip page content (gallery replaces the single cover image: its first photo becomes image_url)
    return array_merge($v, tribeCleanContent($p, $existing));
}

/** Everything that must be true before customers can see a departure. Returns a list of problems. */
function tribePublishProblems(PDO $pdo, array $dep, array $blocks): array {
    $today = tribeTodayIst();
    $problems = [];
    if ($dep['trip_price_per_person'] === null || $dep['trip_price_per_person'] === '' || (float)$dep['trip_price_per_person'] <= 0) {
        $problems[] = 'Set the trip price per person (final, taxes included, without the room).';
    }
    if ($dep['max_travellers'] === null || $dep['max_travellers'] === '') $problems[] = 'Set the maximum group size (number of seats).';
    if ($dep['start_date'] <= $today) $problems[] = 'The start date has already passed.';
    $close = $dep['booking_close_date'] ?: tribeDefaultCloseDate($dep['start_date']);
    if ($close < $today) $problems[] = 'The booking close date has already passed.';
    $held = 0;
    $rtName = $pdo->prepare('SELECT name FROM hotel_room_types WHERE id = ?');
    foreach ($blocks as $b) {
        if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1) continue;
        $held += (int)$b['rooms_blocked'];
        if (tribeBlockRoomPrice($b) === null) { $rtName->execute([$b['room_type_id']]); $problems[] = 'Set the room price for the stay for ' . ($rtName->fetchColumn() ?: $b['room_type_id']) . '.'; }
    }
    if ($held < 1) $problems[] = 'Hold at least one hotel room for this departure.';
    // Family Booking (off by default) prices rooms from the hotel engine: only then must room prices be confirmed
    if (tribeFamilyEnabled($pdo)) {
        foreach (tribeUnconfirmedBlocks($pdo, $dep, $blocks) as $u) {
            $problems[] = $u['stale']
                ? "The room price for {$u['name']} has changed since it was confirmed. Confirm it again."
                : "Confirm the room price for {$u['name']}.";
        }
    }
    return $problems;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Entry point for every tribe_* action. Any error that escapes an action is answered here:
 * busy database -> HTTP 409 with a friendly message; anything else -> a generic message (details only in
 * the server error log). Raw database errors never reach the browser.
 */
function tribeHandleAction(PDO $pdo, string $action, array $p): void {
    $pdo = tribeConnection($pdo);
    try {
        tribeDispatch($pdo, $action, $p);
    } catch (Throwable $e) {
        $open = tribeOpenTx();
        if ($open) tribeRollback($open);
        if (tribeIsLockError($e)) {
            tribeJson(['success' => false, 'busy' => true, 'error' => 'Someone else is booking or updating this trip right now. Please try again in a moment.'], 409);
        }
        error_log('tribe action ' . $action . ' failed: ' . get_class($e) . ': ' . $e->getMessage());
        tribeJson(['success' => false, 'error' => 'Something went wrong. Please try again, or contact our helpline if it keeps happening.'], 500);
    }
}

function tribeDispatch(PDO $pdo, string $action, array $p): void {
    tribeEnsureSchema($pdo);
    tribeExpireHolds($pdo); // unpaid holds older than TRIBE_HOLD_HOURS give their rooms back

    // Public / customer actions (Module 2). Each checks its own sign-in where needed.
    if (strpos($action, 'tribe_admin_') !== 0) {
        tribeVoucherAction($pdo, $action, $p); // own booking only (or staff)
        tribeInfluencerPublicAction($pdo, $action, $p); // influencer application / sign-in / dashboard / link clicks
        tribeFamilyPublicAction($pdo, $action, $p);
        tribeStrangerPublicAction($pdo, $action, $p);
        tribeFail('Unknown Tribe action.', 404);
    }

    $actor = tribeRequireStaff($pdo); // every tribe_admin_* action: Admin / Super Admin only
    tribeFamilyAdminAction($pdo, $action, $p, $actor);
    tribeStrangerAdminAction($pdo, $action, $p, $actor);
    tribeInfluencerAdminAction($pdo, $action, $p, $actor);

    switch ($action) {
        case 'tribe_admin_options':          tribeActOptions($pdo); break;
        case 'tribe_admin_list_departures':  tribeActList($pdo, $p); break;
        case 'tribe_admin_get_departure':    tribeActGet($pdo, $p); break;
        case 'tribe_admin_save_departure':   tribeActSaveDeparture($pdo, $p, $actor); break;
        case 'tribe_admin_set_status':       tribeActSetStatus($pdo, $p, $actor); break;
        case 'tribe_admin_delete_departure': tribeActDelete($pdo, $p, $actor); break;
        case 'tribe_admin_save_block':       tribeActSaveBlock($pdo, $p, $actor); break;
        case 'tribe_admin_release_block':    tribeActReleaseBlock($pdo, $p, $actor); break;
        case 'tribe_admin_package_content':  tribeActPackageContent($pdo, $p); break;
        case 'tribe_admin_all_bookings':     tribeActAllBookings($pdo, $p); break;
        case 'tribe_admin_increase_seats':   tribeActIncreaseSeats($pdo, $p, $actor); break;
    }
    tribeFail('Unknown Tribe action.', 404);
}

/** Hotels (WOW GOA's own inventory), their room types, and packages that can be linked. */
function tribeActOptions(PDO $pdo): void {
    $hotels = $pdo->query('SELECT id, name, city, area, is_available, hotel_status FROM hotels ORDER BY name')->fetchAll(PDO::FETCH_ASSOC);
    $out = [];
    foreach ($hotels as $h) {
        $out[] = [
            'id' => $h['id'], 'name' => $h['name'], 'city' => $h['city'] ?: $h['area'],
            'is_available' => (int)$h['is_available'] === 1, 'hotel_status' => $h['hotel_status'],
            'room_types' => array_map(fn($r) => [
                'id' => $r['id'], 'name' => $r['name'], 'total_rooms' => (int)$r['total_rooms'],
                'max_adults' => (int)$r['max_adults'], 'max_children' => (int)$r['max_children'], 'max_occupancy' => (int)$r['max_occupancy'],
                'selling_price' => (float)($r['selling_price'] ?: $r['price']),
                'is_active' => strcasecmp((string)$r['status'], 'Active') === 0 && (int)$r['stop_sell'] !== 1,
            ], tribeRoomTypes($pdo, $h['id'])),
        ];
    }
    $pkgs = $pdo->query("SELECT id, name, duration, status FROM packages ORDER BY name")->fetchAll(PDO::FETCH_ASSOC);
    $captains = $pdo->query("SELECT id, full_name, instagram_handle, city, ref_code FROM tribe_influencers WHERE status = 'APPROVED' ORDER BY full_name ASC")->fetchAll(PDO::FETCH_ASSOC);
    tribeJson(['success' => true, 'hotels' => $out, 'packages' => $pkgs, 'captains' => $captains, 'today_ist' => tribeTodayIst(), 'statuses' => TRIBE_STATUS_LABELS]);
}

function tribeActList(PDO $pdo, array $p): void {
    $status = strtoupper(trim((string)($p['status'] ?? '')));
    $sql = 'SELECT d.*, h.name AS hotel_name, h.city AS hotel_city, c.full_name AS captain_name, c.instagram_handle AS captain_handle FROM tribe_departures d LEFT JOIN hotels h ON h.id = d.hotel_id LEFT JOIN tribe_influencers c ON c.id = d.captain_id';
    $params = [];
    if (in_array($status, TRIBE_STATUSES, true)) { $sql .= ' WHERE d.status = ?'; $params[] = $status; }
    $sql .= ' ORDER BY d.start_date DESC, d.created_at DESC';
    $st = $pdo->prepare($sql);
    $st->execute($params);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);

    $held = [];
    foreach ($pdo->query("SELECT departure_id, SUM(rooms_blocked) AS n FROM tribe_room_blocks WHERE status = 'ACTIVE' GROUP BY departure_id")->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $held[$r['departure_id']] = (int)$r['n'];
    }
    // Booking counts per departure, so staff see new bookings and payments to verify straight from the list
    $counts = [];
    foreach ($pdo->query("SELECT departure_id, status, COUNT(*) AS n, COALESCE(SUM(adults + children + infants), 0) AS people FROM tribe_bookings GROUP BY departure_id, status")->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $c = $counts[$r['departure_id']] ?? ['travellers' => 0, 'to_verify' => 0, 'awaiting_payment' => 0, 'confirmed' => 0];
        if (in_array($r['status'], TRIBE_ACTIVE_BOOKING_STATUSES, true)) $c['travellers'] += (int)$r['people'];
        if ($r['status'] === 'PAYMENT_SUBMITTED') $c['to_verify'] += (int)$r['n'];
        if (in_array($r['status'], ['HELD', 'PAYMENT_REJECTED'], true)) $c['awaiting_payment'] += (int)$r['n'];
        if ($r['status'] === 'CONFIRMED') $c['confirmed'] += (int)$r['n'];
        $counts[$r['departure_id']] = $c;
    }
    $out = [];
    foreach ($rows as $d) {
        $fakeBlocks = isset($held[$d['id']]) ? [['status' => 'ACTIVE', 'rooms_blocked' => $held[$d['id']]]] : [];
        $cap = !empty($d['captain_id']) ? ['full_name' => $d['captain_name'] ?? null, 'instagram_handle' => $d['captain_handle'] ?? null] : null;
        $o = tribeDepartureOut($d, ['name' => $d['hotel_name'], 'city' => $d['hotel_city']], $fakeBlocks, $cap);
        $o['booking_counts'] = $counts[$d['id']] ?? ['travellers' => 0, 'to_verify' => 0, 'awaiting_payment' => 0, 'confirmed' => 0];
        // seats that can really be sold now (fewer than the group size when the held rooms are short)
        $o['seats_left'] = in_array($d['status'], ['DRAFT', 'PUBLISHED', 'CLOSED'], true) ? tribeSeatsLeft($pdo, $d, tribeBlocksFor($pdo, $d['id'])) : null;
        unset($o['content']); // the list does not need photos / itinerary
        $out[] = $o;
    }
    tribeJson(['success' => true, 'departures' => $out, 'today_ist' => tribeTodayIst()]);
}

/**
 * Every Tribe booking across all departures (staff), newest first, for the "All bookings" screen.
 * filter: '' | to_verify | awaiting_payment | confirmed | closed ; q: booking code, name, phone or email.
 */
function tribeActAllBookings(PDO $pdo, array $p): void {
    $where = []; $params = [];
    $filter = (string)($p['filter'] ?? '');
    $map = ['to_verify' => ['PAYMENT_SUBMITTED'], 'awaiting_payment' => ['HELD', 'PAYMENT_REJECTED'], 'confirmed' => ['CONFIRMED'], 'closed' => ['CANCELLED', 'EXPIRED']];
    if (isset($map[$filter])) { $where[] = 'b.status IN (' . implode(',', array_fill(0, count($map[$filter]), '?')) . ')'; $params = array_merge($params, $map[$filter]); }
    $q = tribeText($p['q'] ?? '', 100);
    if ($q !== '') {
        $like = '%' . strtolower($q) . '%'; // bound parameter: a typed % or _ only widens the search
        $digits = preg_replace('/\D/', '', $q);
        $where[] = "(LOWER(b.code) LIKE ? OR LOWER(b.lead_name) LIKE ? OR LOWER(COALESCE(b.email, '')) LIKE ? OR LOWER(d.code) LIKE ?" . (strlen($digits) >= 4 ? ' OR b.phone LIKE ?' : '') . ')';
        array_push($params, $like, $like, $like, $like);
        if (strlen($digits) >= 4) $params[] = '%' . $digits . '%';
    }
    $sql = 'SELECT b.*, d.title AS dep_title, d.code AS dep_code, d.start_date AS dep_start, d.end_date AS dep_end FROM tribe_bookings b JOIN tribe_departures d ON d.id = b.departure_id'
        . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . " ORDER BY CASE b.status WHEN 'PAYMENT_SUBMITTED' THEN 0 ELSE 1 END, b.created_at DESC LIMIT 300";
    $st = $pdo->prepare($sql);
    $st->execute($params);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
        $o = tribeBookingOut($pdo, $b, true);
        $o['departure'] = ['id' => $b['departure_id'], 'title' => $b['dep_title'], 'code' => $b['dep_code'], 'start_date' => $b['dep_start'], 'end_date' => $b['dep_end']];
        $out[] = $o;
    }
    $tot = [];
    foreach ($pdo->query('SELECT status, COUNT(*) AS n FROM tribe_bookings GROUP BY status')->fetchAll(PDO::FETCH_ASSOC) as $r) $tot[$r['status']] = (int)$r['n'];
    tribeJson(['success' => true, 'bookings' => $out, 'totals' => [
        'all' => array_sum($tot), 'to_verify' => $tot['PAYMENT_SUBMITTED'] ?? 0,
        'awaiting_payment' => ($tot['HELD'] ?? 0) + ($tot['PAYMENT_REJECTED'] ?? 0), 'confirmed' => $tot['CONFIRMED'] ?? 0,
        'closed' => ($tot['CANCELLED'] ?? 0) + ($tot['EXPIRED'] ?? 0),
    ]]);
}

/** One departure with its blocks, live availability per room type, publish checklist and history. */
/**
 * Adds $add rooms of one room type to this departure's hold, inside the caller's open transaction.
 * Same rules as tribeActSaveBlock when it raises a hold (active room type, free at the hotel for these dates).
 * A room price for the stay is needed for every held room type: the given one, or the one already set.
 * Any refusal (tribeFail) rolls back the whole transaction.
 */
function tribeAddRoomsInTx(PDO $pdo, array $dep, string $rtId, int $add, ?float $roomPrice, array $actor): void {
    if ($add < 1) return;
    $st = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ? AND hotel_id = ?');
    $st->execute([$rtId, $dep['hotel_id']]);
    $rt = $st->fetch(PDO::FETCH_ASSOC);
    if (!$rt) tribeFail('That room type does not belong to this departure\'s hotel.');
    if (strcasecmp((string)$rt['status'], 'Active') !== 0 || (int)$rt['stop_sell'] === 1) tribeFail("Room type '{$rt['name']}' is not active or is on stop-sell.");

    $block = null;
    foreach (tribeBlocksFor($pdo, $dep['id'], true) as $b) if ($b['room_type_id'] === $rtId) $block = $b;
    $current = $block && $block['status'] === 'ACTIVE' ? (int)$block['rooms_blocked'] : 0;
    $total = $current + $add;
    if ($total > TRIBE_MAX_BLOCK_ROOMS) tribeFail('At most ' . TRIBE_MAX_BLOCK_ROOMS . " rooms of '{$rt['name']}' can be held.");
    $res = tribeCheckHold($pdo, $dep['hotel_id'], $rtId, $dep['start_date'], $dep['end_date'], $total, $block ? [$block['id']] : [], true);
    if (empty($res['available'])) tribeFail("Cannot hold $add more '{$rt['name']}' room(s): " . ($res['reason'] ?? 'not available for these dates.'), 409);

    $oldPrice = $block ? tribeBlockRoomPrice($block) : null;
    $price = $roomPrice ?? $oldPrice;
    if ($price === null || $price <= 0) tribeFail("Enter the room price for the stay for '{$rt['name']}'.");

    $now = tribeNowUtc();
    if ($block) {
        $pdo->prepare("UPDATE tribe_room_blocks SET rooms_blocked = ?, status = 'ACTIVE', room_price = ?, updated_by = ?, updated_at = ? WHERE id = ?")
            ->execute([$total, $price, $actor['id'], $now, $block['id']]);
        $blockId = $block['id'];
    } else {
        $blockId = tribeId('tblk');
        $pdo->prepare("INSERT INTO tribe_room_blocks (id, departure_id, hotel_id, room_type_id, rooms_blocked, rooms_released, hotel_cost_per_night, notes, status, room_price, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, NULL, '', 'ACTIVE', ?, ?, ?, ?, ?)")
            ->execute([$blockId, $dep['id'], $dep['hotel_id'], $rtId, $total, $price, $actor['id'], $actor['id'], $now, $now]);
    }
    $details = ['room_type_id' => $rtId, 'room_type' => $rt['name'], 'from_rooms' => $current, 'to_rooms' => $total, 'with_seat_increase' => true];
    if ((string)$price !== (string)$oldPrice) $details['room_price'] = ['from' => $oldPrice, 'to' => $price];
    tribeAudit($pdo, $dep['id'], 'room_block', $blockId, 'ROOMS_HELD', $details, $actor);
}

/**
 * "Trip full" → Increase seats: raises the group size (never lowers it) up to TRIBE_MAX_SEATS and,
 * in the same step, can hold more hotel rooms for the new travellers:
 *   rooms: [{room_type_id, add, room_price?}, ...]
 * Seats and rooms are saved together or not at all. The answer carries the departure's room warnings.
 */
function tribeActIncreaseSeats(PDO $pdo, array $p, array $actor): void {
    $id = (string)($p['id'] ?? '');
    $new = $p['max_travellers'] ?? null;
    if (!is_numeric($new) || (int)$new != $new) tribeFail('Enter the new number of seats.');
    $new = (int)$new;
    $roomLines = [];
    foreach (is_array($p['rooms'] ?? null) ? $p['rooms'] : [] as $r) {
        if (!is_array($r)) continue;
        $rtId = trim((string)($r['room_type_id'] ?? ''));
        $add = $r['add'] ?? 0;
        if ($rtId === '' || $add === '' || $add === null || (int)$add === 0) continue;
        if (!is_numeric($add) || (int)$add != $add || (int)$add < 0) tribeFail('Rooms to add must be a whole number.');
        $price = isset($r['room_price']) && $r['room_price'] !== '' ? tribeMoney($r['room_price'], 'Room price for the stay') : null;
        $roomLines[$rtId] = ['add' => (int)$add, 'price' => $price];
    }
    tribeBegin($pdo);
    try {
        $dep = tribeLoadDeparture($pdo, $id, true);
        if (!$dep) { tribeRollback($pdo); tribeFail('Departure not found.', 404); }
        if ($dep['status'] === 'CANCELLED') { tribeRollback($pdo); tribeFail('This departure is cancelled.'); }
        if ($dep['start_date'] <= tribeTodayIst()) { tribeRollback($pdo); tribeFail('This departure has already started.'); }
        $old = $dep['max_travellers'] !== null && $dep['max_travellers'] !== '' ? (int)$dep['max_travellers'] : null;
        if ($old === null) { tribeRollback($pdo); tribeFail('Set the group size on the departure first.'); }
        // Same number of seats is allowed when rooms are added (seats greyed out for lack of rooms)
        if ($new === $old && !$roomLines) { tribeRollback($pdo); tribeFail("Enter more than $old seats, or add rooms."); }
        if ($new < $old) { tribeRollback($pdo); tribeFail("The number of seats cannot go below $old here."); }
        if ($new > $old && $old >= TRIBE_MAX_SEATS) { tribeRollback($pdo); tribeFail('This trip already has the maximum of ' . TRIBE_MAX_SEATS . ' seats.'); }
        if ($new > $old && $new > TRIBE_MAX_SEATS) { tribeRollback($pdo); tribeFail('A trip can have at most ' . TRIBE_MAX_SEATS . ' seats.'); }
        if ($new > $old) {
            $pdo->prepare('UPDATE tribe_departures SET max_travellers = ?, updated_by = ?, updated_at = ? WHERE id = ?')
                ->execute([$new, $actor['id'], tribeNowUtc(), $dep['id']]);
            tribeAudit($pdo, $dep['id'], 'departure', $dep['id'], 'SEATS_INCREASED', ['max_travellers' => ['from' => $old, 'to' => $new], 'seats_taken' => tribeSeatsTaken($pdo, $dep['id'])], $actor);
        }
        foreach ($roomLines as $rtId => $line) tribeAddRoomsInTx($pdo, $dep, (string)$rtId, $line['add'], $line['price'], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        throw $e;
    }
    $dep = tribeLoadDeparture($pdo, $id);
    tribeJson(array_merge(['success' => true], tribeDepartureDetail($pdo, $dep)));
}

function tribeActGet(PDO $pdo, array $p): void {
    $dep = tribeLoadDeparture($pdo, (string)($p['id'] ?? ''));
    if (!$dep) tribeFail('Departure not found.', 404);
    tribeJson(array_merge(['success' => true], tribeDepartureDetail($pdo, $dep)));
}

function tribeDepartureDetail(PDO $pdo, array $dep): array {
    $hotel = tribeLoadHotel($pdo, $dep['hotel_id']);
    $blocks = tribeBlocksFor($pdo, $dep['id']);
    $ownBlockIds = array_column($blocks, 'id');
    $byType = [];
    foreach ($blocks as $b) $byType[$b['room_type_id']] = $b;

    $canChangeRooms = $dep['status'] !== 'CANCELLED' && $dep['start_date'] > tribeTodayIst();
    $roomTypes = [];
    foreach ($hotel ? tribeRoomTypes($pdo, $hotel['id']) : [] as $rt) {
        $b = $byType[$rt['id']] ?? null;
        $isActive = strcasecmp((string)$rt['status'], 'Active') === 0 && (int)$rt['stop_sell'] !== 1;
        if (!$b && !$isActive) continue; // inactive room types are only shown if they already have a block
        $total = (int)$rt['total_rooms'];
        // Most rooms this departure could hold in total (its own block not counted against itself)
        $maxHold = ($canChangeRooms && $isActive) ? tribeMaxHoldable($pdo, $dep['hotel_id'], $rt['id'], $dep['start_date'], $dep['end_date'], $total, $ownBlockIds) : null;
        $allTribe = tribeBlockedRoomsFor($pdo, $dep['hotel_id'], $rt['id'], $dep['start_date'], $dep['end_date']);
        // Module 2: live room cost for the stay (hotel engine) and its confirmation state
        $fullRt = null;
        $price = null;
        if ($b && $b['status'] === 'ACTIVE' && (int)$b['rooms_blocked'] > 0) {
            $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ?');
            $rtSt->execute([$rt['id']]);
            $fullRt = $rtSt->fetch(PDO::FETCH_ASSOC);
            if ($fullRt) $price = tribeBlockPriceState($pdo, $dep, $b, $fullRt);
        }
        $roomTypes[] = [
            'room_type_id' => $rt['id'],
            'room_type_name' => $rt['name'],
            'total_rooms' => $total,
            'max_adults' => (int)$rt['max_adults'],
            'max_children' => (int)$rt['max_children'],
            'max_occupancy' => (int)$rt['max_occupancy'],
            'selling_price_per_night' => (float)($rt['selling_price'] ?: $rt['price']),
            'room_type_active' => $isActive,
            'block' => $b ? [
                'id' => $b['id'],
                'rooms_blocked' => (int)$b['rooms_blocked'],
                'rooms_released' => (int)$b['rooms_released'],
                'rooms_allocated' => tribeAllocatedRooms($pdo, $b['id']),
                'room_price' => tribeBlockRoomPrice($b),
                'share_size' => tribeBlockShare($b, $rt),
                'beds_taken' => count(tribeBlockBeds($pdo, $b['id'])),
                'private_rooms_taken' => tribeBlockWholeRooms($pdo, $b['id']),
                'sharers_waiting' => (function () use ($pdo, $b, $rt) { $k = tribeBlockShare($b, $rt); return $k > 1 ? count(tribeSharedRoomStats(tribeBlockBeds($pdo, $b['id']), $k)['waiting_ids']) : 0; })(),
                'places_total' => $b['status'] === 'ACTIVE' ? (int)$b['rooms_blocked'] * tribeBlockShare($b, $rt) : 0,
                'places_left' => tribeBlockPlacesLeft($pdo, $b, $rt),
                'hotel_cost_per_night' => $b['hotel_cost_per_night'] !== null ? (float)$b['hotel_cost_per_night'] : null,
                'notes' => $b['notes'] ?? '',
                'status' => $b['status'],
                'updated_at' => $b['updated_at'],
            ] : null,
            'held_by_this_departure' => $b && $b['status'] === 'ACTIVE' ? (int)$b['rooms_blocked'] : 0,
            'held_by_all_tribe_departures' => $allTribe, // overlapping Tribe departures, this one included
            'max_holdable' => $maxHold,
            'price' => $price ? [
                'live_room_cost' => $price['live_room_cost'],
                'priced_for_adults' => $price['priced_for_adults'],
                'nights' => $price['live_breakdown']['nights'] ?? null,
                'room_nights_subtotal' => $price['live_breakdown']['room_nights_subtotal'] ?? null,
                'markup_amount' => $price['live_breakdown']['markup_amount'] ?? null,
                'gst' => $price['live_breakdown']['gst'] ?? null,
                'gst_rate_effective' => $price['live_breakdown']['gst_rate_effective'] ?? null,
                'confirmed' => $price['confirmed'],
                'stale' => $price['stale'],
                'confirmed_room_cost' => $price['confirmed_room_cost'],
                'confirmed_at' => $price['confirmed_at'],
                'error' => $price['error'],
            ] : null,
        ];
    }

    $st = $pdo->prepare('SELECT entity_type, action, details, actor_role, created_at FROM tribe_audit_log WHERE departure_id = ? ORDER BY created_at DESC LIMIT 100');
    $st->execute([$dep['id']]);
    $history = array_map(function ($h) { $h['details'] = json_decode($h['details'] ?? '{}', true) ?: []; return $h; }, $st->fetchAll(PDO::FETCH_ASSOC));

    // Places = the most travellers the held rooms can take if everyone shares (2 per room); fewer if some book private rooms
    $capacity = 0; $roomsHeld = 0;
    foreach ($roomTypes as $r) { $capacity += $r['block']['places_total'] ?? 0; $roomsHeld += $r['held_by_this_departure']; }
    $warnings = [];
    $out = tribeDepartureOut($dep, $hotel, $blocks, tribeLoadCaptain($pdo, $dep['captain_id'] ?? null));
    if ($out['max_travellers'] !== null && $capacity > 0 && $out['max_travellers'] > $capacity) {
        $warnings[] = "Maximum group size ({$out['max_travellers']}) is more than the held rooms can take even if everyone shares ({$capacity}). Only {$capacity} seat(s) can be sold.";
    }
    if ($out['max_travellers'] !== null && $roomsHeld > 0 && $out['max_travellers'] > $roomsHeld) {
        $warnings[] = "With {$roomsHeld} room(s) held, only {$roomsHeld} traveller(s) can have a private room; the group size of {$out['max_travellers']} is reached only if others share.";
    }
    if ($hotel && (int)$hotel['is_available'] !== 1) $warnings[] = 'This hotel is marked unavailable, so no rooms can be held there.';
    if ($out['release_reminder_due']) $warnings[] = 'The room release reminder date has been reached. Release rooms you will not need so the hotel can sell them.';

    return [
        'departure' => $out,
        'hotel' => $hotel ? ['id' => $hotel['id'], 'name' => $hotel['name'], 'city' => $hotel['city'] ?: $hotel['area'], 'is_available' => (int)$hotel['is_available'] === 1] : null,
        'room_types' => $roomTypes,
        'can_change_rooms' => $canChangeRooms,
        'publish_problems' => $dep['status'] === 'CANCELLED' ? [] : tribePublishProblems($pdo, $dep, $blocks),
        'sleeping_capacity' => $capacity,
        'warnings' => $warnings,
        'history' => $history,
        'bookings' => tribeAdminBookingsFor($pdo, $dep['id']),
        'seats_taken' => tribeSeatsTaken($pdo, $dep['id']),
        'has_bookings' => tribeDepartureHasBookings($pdo, $dep['id']),
        'children_enabled' => TRIBE_CHILDREN_ENABLED,
        'family_booking_enabled' => tribeFamilyEnabled($pdo),
        'seats_left' => tribeSeatsLeft($pdo, $dep, $blocks),
    ];
}

function tribeActSaveDeparture(PDO $pdo, array $p, array $actor): void {
    $id = trim((string)($p['id'] ?? ''));
    tribeBegin($pdo);
    try {
        $existing = $id !== '' ? tribeLoadDeparture($pdo, $id, true) : null;
        if ($id !== '' && !$existing) { tribeRollback($pdo); tribeFail('Departure not found.', 404); }
        if ($existing && $existing['status'] === 'CANCELLED') { tribeRollback($pdo); tribeFail('A cancelled departure cannot be edited.'); }

        $v = tribeCleanDepartureInput($pdo, $p, $existing);
        $now = tribeNowUtc();

        if ($existing) {
            $blocks = tribeBlocksFor($pdo, $existing['id'], true);
            $active = array_values(array_filter($blocks, fn($b) => $b['status'] === 'ACTIVE' && (int)$b['rooms_blocked'] > 0));
            if ($v['hotel_id'] !== $existing['hotel_id'] && $active) {
                tribeRollback($pdo);
                tribeFail('Release all held rooms before changing the hotel.');
            }
            $datesChanged = $v['start_date'] !== $existing['start_date'] || $v['end_date'] !== $existing['end_date'];
            // Module 2: booked travellers were priced for these dates and this hotel
            if (($datesChanged || $v['hotel_id'] !== $existing['hotel_id']) && tribeDepartureHasBookings($pdo, $existing['id'])) {
                tribeRollback($pdo);
                tribeFail('This departure has bookings, so its dates and hotel cannot change.');
            }
            if ($datesChanged && $existing['start_date'] <= tribeTodayIst()) {
                tribeRollback($pdo);
                tribeFail('This departure has already started, so its dates cannot change.');
            }
            // New dates: every held room must still be free for the new dates (this departure's own blocks ignored)
            if ($datesChanged && $active) {
                $ownIds = array_column($blocks, 'id');
                foreach ($active as $b) {
                    $res = tribeCheckHold($pdo, $existing['hotel_id'], $b['room_type_id'], $v['start_date'], $v['end_date'], (int)$b['rooms_blocked'], $ownIds, true);
                    if (empty($res['available'])) {
                        tribeRollback($pdo);
                        tribeFail('The held rooms are not free for the new dates: ' . ($res['reason'] ?? 'not available') . ' Release or reduce rooms first, or pick other dates.', 409);
                    }
                }
            }
            if ($existing['status'] === 'PUBLISHED' && ($v['trip_price_per_person'] === null || $v['trip_price_per_person'] <= 0)) {
                tribeRollback($pdo);
                tribeFail('A published departure needs a trip price. Unpublish it first to remove the price.');
            }
            if ($existing['status'] === 'PUBLISHED' && $v['max_travellers'] === null) {
                tribeRollback($pdo);
                tribeFail('A published departure needs a maximum group size.');
            }
            if ($v['max_travellers'] !== null && $v['max_travellers'] < tribeSeatsTaken($pdo, $existing['id'])) {
                tribeRollback($pdo);
                tribeFail('The group size cannot be smaller than the ' . tribeSeatsTaken($pdo, $existing['id']) . ' seat(s) already booked.');
            }
            // Prices of booked travellers are kept in their booking; a new price applies to new bookings only
            // Web address: follows the title / start date until first published, then never changes (shared links keep working)
            if (empty($existing['published_at']) && ($v['title'] !== $existing['title'] || $v['start_date'] !== $existing['start_date'] || empty($existing['slug']))) {
                $v['slug'] = tribeNewSlug($pdo, $v['title'], $v['start_date'], $existing['id']);
            }
            $changes = [];
            foreach ($v as $k => $val) {
                $old = $existing[$k] ?? null;
                if ((string)$old !== (string)$val) $changes[$k] = ['from' => $old, 'to' => $val];
            }
            $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($v)));
            $st = $pdo->prepare("UPDATE tribe_departures SET $sets, updated_by = ?, updated_at = ? WHERE id = ?");
            $st->execute(array_merge(array_values($v), [$actor['id'], $now, $existing['id']]));
            if ($changes) tribeAudit($pdo, $existing['id'], 'departure', $existing['id'], 'UPDATED', $changes, $actor);
            $depId = $existing['id'];
        } else {
            $depId = tribeId('tdep');
            $code = tribeNewCode($pdo);
            $v['slug'] = tribeNewSlug($pdo, $v['title'], $v['start_date'], $depId);
            $cols = array_merge(['id', 'code'], array_keys($v), ['status', 'created_by', 'updated_by', 'created_at', 'updated_at']);
            $vals = array_merge([$depId, $code], array_values($v), ['DRAFT', $actor['id'], $actor['id'], $now, $now]);
            $st = $pdo->prepare('INSERT INTO tribe_departures (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')');
            $st->execute($vals);
            tribeAudit($pdo, $depId, 'departure', $depId, 'CREATED', ['code' => $code, 'title' => $v['title'], 'start_date' => $v['start_date'], 'end_date' => $v['end_date'], 'hotel_id' => $v['hotel_id']], $actor);
        }
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) {
            error_log('tribe_admin_save_departure: ' . $e->getMessage());
            tribeFail('Could not save the departure. Please try again.', 500);
        }
        throw $e;
    }
    tribeJson(array_merge(['success' => true, 'message' => 'Departure saved.'], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $depId))));
}

function tribeNewCode(PDO $pdo): string {
    $chk = $pdo->prepare('SELECT COUNT(*) FROM tribe_departures WHERE code = ?');
    for ($i = 0; $i < 20; $i++) {
        $code = 'TRB-' . random_int(100000, 999999);
        $chk->execute([$code]);
        if ((int)$chk->fetchColumn() === 0) return $code;
    }
    throw new Exception('Could not create a departure code. Please try again.');
}

/**
 * Status changes: publish, unpublish (back to draft), close sales, reopen, cancel.
 * Cancelling releases every held room. No booking, payment or refund is touched (none exist yet).
 */
function tribeActSetStatus(PDO $pdo, array $p, array $actor): void {
    $id = trim((string)($p['id'] ?? ''));
    $to = strtoupper(trim((string)($p['status'] ?? '')));
    $reason = tribeText($p['reason'] ?? '', 1000);
    if (!in_array($to, TRIBE_STATUSES, true)) tribeFail('Unknown status.');

    $allowed = [
        'DRAFT' => ['PUBLISHED', 'CANCELLED'],
        'PUBLISHED' => ['DRAFT', 'CLOSED', 'CANCELLED'],
        'CLOSED' => ['PUBLISHED', 'CANCELLED'],
        'CANCELLED' => [],
    ];

    tribeBegin($pdo);
    try {
        $dep = tribeLoadDeparture($pdo, $id, true);
        if (!$dep) { tribeRollback($pdo); tribeFail('Departure not found.', 404); }
        $from = $dep['status'];
        if ($from === $to) { tribeRollback($pdo); tribeFail('The departure is already ' . strtolower(TRIBE_STATUS_LABELS[$to]) . '.'); }
        if (!in_array($to, $allowed[$from] ?? [], true)) {
            tribeRollback($pdo);
            tribeFail('A departure that is ' . strtolower(TRIBE_STATUS_LABELS[$from]) . ' cannot be changed to ' . strtolower(TRIBE_STATUS_LABELS[$to]) . '.');
        }
        $blocks = tribeBlocksFor($pdo, $id, true);
        if ($to === 'PUBLISHED') {
            $problems = tribePublishProblems($pdo, $dep, $blocks);
            if ($problems) { tribeRollback($pdo); tribeFail('This departure is not ready to publish.', 400, ['publish_problems' => $problems]); }
        }
        if ($to === 'DRAFT' && tribeDepartureHasBookings($pdo, $id)) {
            tribeRollback($pdo);
            tribeFail('This departure has bookings, so it cannot go back to draft. Close sales instead.');
        }
        if ($to === 'CANCELLED') {
            if (mb_strlen($reason) < 3) { tribeRollback($pdo); tribeFail('Please give a reason for cancelling this departure.'); }
            if (tribeDepartureHasBookings($pdo, $id)) { tribeRollback($pdo); tribeFail('This departure has bookings. Cancelling with bookings is not available yet.'); }
        }

        $now = tribeNowUtc();
        $pub = $to === 'PUBLISHED' && empty($dep['published_at']) ? $now : $dep['published_at'];
        $pdo->prepare('UPDATE tribe_departures SET status = ?, status_reason = ?, published_at = ?, updated_by = ?, updated_at = ? WHERE id = ?')
            ->execute([$to, $reason !== '' ? $reason : null, $pub, $actor['id'], $now, $id]);

        if ($to === 'CANCELLED') {
            $upd = $pdo->prepare("UPDATE tribe_room_blocks SET rooms_released = rooms_released + rooms_blocked, rooms_blocked = 0, status = 'RELEASED', updated_by = ?, updated_at = ? WHERE id = ?");
            foreach ($blocks as $b) {
                if ($b['status'] !== 'ACTIVE') continue;
                $upd->execute([$actor['id'], $now, $b['id']]);
                tribeAudit($pdo, $id, 'room_block', $b['id'], 'RELEASED', ['room_type_id' => $b['room_type_id'], 'rooms' => (int)$b['rooms_blocked'], 'reason' => 'Departure cancelled'], $actor);
            }
        }
        tribeAudit($pdo, $id, 'departure', $id, 'STATUS_' . $to, ['from' => $from, 'to' => $to, 'reason' => $reason], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) {
            error_log('tribe_admin_set_status: ' . $e->getMessage());
            tribeFail('Could not change the status. Please try again.', 500);
        }
        throw $e;
    }
    tribeJson(array_merge(['success' => true, 'message' => 'Status changed to ' . TRIBE_STATUS_LABELS[$to] . '.'], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $id))));
}

/** Only a draft that was never published can be deleted (anything else is cancelled instead, to keep history). */
function tribeActDelete(PDO $pdo, array $p, array $actor): void {
    $id = trim((string)($p['id'] ?? ''));
    tribeBegin($pdo);
    try {
        $dep = tribeLoadDeparture($pdo, $id, true);
        if (!$dep) { tribeRollback($pdo); tribeFail('Departure not found.', 404); }
        if ($dep['status'] !== 'DRAFT' || !empty($dep['published_at'])) {
            tribeRollback($pdo);
            tribeFail('Only a draft that was never published can be deleted. Cancel this departure instead.');
        }
        $pdo->prepare('DELETE FROM tribe_room_blocks WHERE departure_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM tribe_departures WHERE id = ?')->execute([$id]);
        tribeAudit($pdo, $id, 'departure', $id, 'DELETED', ['code' => $dep['code'], 'title' => $dep['title']], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) {
            error_log('tribe_admin_delete_departure: ' . $e->getMessage());
            tribeFail('Could not delete the departure. Please try again.', 500);
        }
        throw $e;
    }
    tribeJson(['success' => true, 'message' => 'Draft departure deleted.']);
}

/**
 * Hold rooms of one room type for the departure, or change how many are held.
 * Increasing is checked against the hotel's live availability (same rules as a hotel booking).
 * Decreasing is a release and is refused below the rooms already given to travellers.
 */
function tribeActSaveBlock(PDO $pdo, array $p, array $actor): void {
    $depId = trim((string)($p['departure_id'] ?? ''));
    $rtId = trim((string)($p['room_type_id'] ?? ''));
    $rooms = $p['rooms'] ?? null;
    if (!is_numeric($rooms) || (int)$rooms != $rooms || (int)$rooms < 0 || (int)$rooms > TRIBE_MAX_BLOCK_ROOMS) {
        tribeFail('Rooms must be a whole number from 0 to ' . TRIBE_MAX_BLOCK_ROOMS . '.');
    }
    $rooms = (int)$rooms;
    $costGiven = array_key_exists('hotel_cost_per_night', $p);
    $cost = $costGiven ? tribeMoney($p['hotel_cost_per_night'], 'Hotel price per room per night') : null;
    $notesGiven = array_key_exists('notes', $p);
    $notes = tribeText($p['notes'] ?? '', 1000);
    // Stranger Trips: price of ONE room of this type for the whole stay (final, incl. taxes). Private = full price,
    // shared = half each. Bookings already made keep the price they were sold at.
    $priceGiven = array_key_exists('room_price', $p);
    $roomPrice = $priceGiven ? tribeMoney($p['room_price'], 'Room price for the stay') : null;

    tribeBegin($pdo);
    try {
        $dep = tribeLoadDeparture($pdo, $depId, true);
        if (!$dep) { tribeRollback($pdo); tribeFail('Departure not found.', 404); }
        if ($dep['status'] === 'CANCELLED') { tribeRollback($pdo); tribeFail('This departure is cancelled.'); }

        $st = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ? AND hotel_id = ?');
        $st->execute([$rtId, $dep['hotel_id']]);
        $rt = $st->fetch(PDO::FETCH_ASSOC);
        if (!$rt) { tribeRollback($pdo); tribeFail('That room type does not belong to this departure\'s hotel.'); }

        $blocks = tribeBlocksFor($pdo, $depId, true);
        $block = null;
        foreach ($blocks as $b) if ($b['room_type_id'] === $rtId) $block = $b;
        $current = $block && $block['status'] === 'ACTIVE' ? (int)$block['rooms_blocked'] : 0;
        $now = tribeNowUtc();

        $oldPrice = $block ? tribeBlockRoomPrice($block) : null;
        $newPrice = $priceGiven ? $roomPrice : $oldPrice;
        if ($priceGiven && $roomPrice !== null && $roomPrice <= 0) { tribeRollback($pdo); tribeFail('The room price must be more than 0.'); }

        if ($rooms > $current) {
            if ($dep['start_date'] <= tribeTodayIst()) { tribeRollback($pdo); tribeFail('This departure has already started. No more rooms can be held.'); }
            $rtActive = strcasecmp((string)$rt['status'], 'Active') === 0 && (int)$rt['stop_sell'] !== 1;
            if (!$rtActive) { tribeRollback($pdo); tribeFail("Room type '{$rt['name']}' is not active or is on stop-sell."); }
            // Check the full new total, leaving this block out so it is not counted against itself
            $res = tribeCheckHold($pdo, $dep['hotel_id'], $rtId, $dep['start_date'], $dep['end_date'], $rooms, $block ? [$block['id']] : [], true);
            if (empty($res['available'])) {
                tribeRollback($pdo);
                tribeFail('Cannot hold ' . $rooms . ' room(s): ' . ($res['reason'] ?? 'not available for these dates.'), 409);
            }
        } elseif ($rooms < $current) {
            $allocated = tribeAllocatedRooms($pdo, $block['id']);
            if ($rooms < $allocated) { tribeRollback($pdo); tribeFail("$allocated room(s) are already given to travellers. You cannot hold fewer than that."); }
        }

        $newCost = $costGiven ? $cost : ($block['hotel_cost_per_night'] ?? null);
        $newNotes = $notesGiven ? $notes : ($block['notes'] ?? '');
        $status = $rooms > 0 ? 'ACTIVE' : 'RELEASED';

        if ($block) {
            $released = (int)$block['rooms_released'] + max(0, $current - $rooms);
            $pdo->prepare('UPDATE tribe_room_blocks SET rooms_blocked = ?, rooms_released = ?, hotel_cost_per_night = ?, notes = ?, status = ?, room_price = ?, updated_by = ?, updated_at = ? WHERE id = ?')
                ->execute([$rooms, $released, $newCost, $newNotes, $status, $newPrice, $actor['id'], $now, $block['id']]);
            $blockId = $block['id'];
        } else {
            if ($rooms === 0) { tribeRollback($pdo); tribeFail('Enter how many rooms to hold.'); }
            $blockId = tribeId('tblk');
            $pdo->prepare('INSERT INTO tribe_room_blocks (id, departure_id, hotel_id, room_type_id, rooms_blocked, rooms_released, hotel_cost_per_night, notes, status, room_price, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$blockId, $depId, $dep['hotel_id'], $rtId, $rooms, $newCost, $newNotes, $status, $newPrice, $actor['id'], $actor['id'], $now, $now]);
        }

        $auditAction = $rooms > $current ? 'ROOMS_HELD' : ($rooms < $current ? 'RELEASED' : 'UPDATED');
        $details = ['room_type_id' => $rtId, 'room_type' => $rt['name'], 'from_rooms' => $current, 'to_rooms' => $rooms];
        if ((string)$newPrice !== (string)$oldPrice) $details['room_price'] = ['from' => $oldPrice, 'to' => $newPrice];
        if ($costGiven && (string)$newCost !== (string)($block['hotel_cost_per_night'] ?? '')) $details['hotel_cost_per_night'] = $newCost;
        if ($notesGiven && $newNotes !== ($block['notes'] ?? '')) $details['notes_changed'] = true;
        tribeAudit($pdo, $depId, 'room_block', $blockId, $auditAction, $details, $actor);

        // A published departure must keep at least one held room
        if ($dep['status'] === 'PUBLISHED' && $rooms === 0) {
            $left = 0;
            foreach ($blocks as $b) if ($b['id'] !== $blockId && $b['status'] === 'ACTIVE') $left += (int)$b['rooms_blocked'];
            if ($left < 1) { tribeRollback($pdo); tribeFail('A published departure must keep at least one held room. Unpublish or close it first.'); }
        }
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) {
            error_log('tribe_admin_save_block: ' . $e->getMessage());
            tribeFail('Could not save the rooms. Please try again.', 500);
        }
        throw $e;
    }
    tribeJson(array_merge(['success' => true, 'message' => 'Rooms updated.'], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $depId))));
}

/** Give some held rooms back to the hotel's normal sale (manual only). */
function tribeActReleaseBlock(PDO $pdo, array $p, array $actor): void {
    $blockId = trim((string)($p['block_id'] ?? ''));
    $n = $p['rooms'] ?? null;
    if (!is_numeric($n) || (int)$n != $n || (int)$n < 1) tribeFail('Enter how many rooms to release (1 or more).');
    $st = $pdo->prepare('SELECT * FROM tribe_room_blocks WHERE id = ?');
    $st->execute([$blockId]);
    $block = $st->fetch(PDO::FETCH_ASSOC);
    if (!$block || $block['status'] !== 'ACTIVE') tribeFail('No held rooms found for this room type.', 404);
    $newTotal = (int)$block['rooms_blocked'] - (int)$n;
    if ($newTotal < 0) tribeFail('You can release at most ' . (int)$block['rooms_blocked'] . ' room(s).');
    // Same rules as changing the number of rooms
    tribeActSaveBlock($pdo, ['departure_id' => $block['departure_id'], 'room_type_id' => $block['room_type_id'], 'rooms' => $newTotal], $actor);
}
