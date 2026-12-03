<?php
/**
 * WOWGOA Tribe - "Stranger Trips" individual seat booking (PDF handover v1.0, Module A).
 *
 * Follows WOWGOA_Tribe_Developer_Handover.pdf:
 *   - Individuals reserve seats (Model A, fixed departures). One traveller per booking.
 *   - Price (user decision 2 Dec 2026, replacing the PDF's "package includes a shared room"):
 *     trip price per person + the room. Private room (default) = the full room price typed by the admin for
 *     that room type; shared room (optional, pairs) = half of it. All prices are final, taxes included.
 *     The hotel engine's live room rate is shown to staff as a cost only; it is never the customer price.
 *   - Adults 18+ only for launch (PDF §6). Super Admin may raise the minimum age, never lower it below 18.
 *   - Name, date of birth, gender, city, phone and the verified login email are required (PDF §6).
 *     Sharing has NO same-gender guarantee, so every sharer gives explicit consent that the roommate may be of
 *     any gender (PDF §6/§10 consent). The accepted terms version and time are recorded (PDF §6 "Consent").
 *   - A shared booking takes one BED; two sharers fill a room. A sharer without a roommate keeps a whole room and
 *     operations contact them (pay the other half or cancel with a refund); nothing is charged automatically.
 *     Operations approve the final allocation later (Module E).
 *   - Seats can never be oversold: the seat count, beds and rooms are re-checked inside the booking
 *     transaction, and a final guard after the insert undoes the booking if anything is over.
 *
 * Payment is still the Module 2 flow (UPI / bank transfer + UTR, admin approval, 24-hour hold) until the
 * payment gateway module (PDF §14) replaces it. Family Booking (not in the PDF) is switched off by default.
 */

const TRIBE_MIN_ADULT_AGE = 18; // PDF §6: adults 18+ only for launch
const TRIBE_TERMS_VERSION = 'stranger-trips-terms-2026-12-01';
const TRIBE_GENDERS = ['FEMALE' => 'Female', 'MALE' => 'Male', 'OTHER' => 'Other'];
const TRIBE_SHARE_PREFS = ['SAME_GENDER' => 'Same-gender roommates only', 'ANY_GENDER' => 'Shares with any gender (consent given)'];
const TRIBE_DEFAULT_CLOSE_DAYS = 3; // PDF §10: booking close 3 days before departure

const TRIBE_SETTING_DEFAULTS = [
    'stranger_min_age' => '18',
    'family_booking_enabled' => '0', // Family Booking is not in the PDF: off unless Super Admin switches it on
    'influencer_commission_default' => '', // fixed INR per confirmed booking through an influencer link ('' = not set yet)
];
const TRIBE_SETTING_RULES = [
    'stranger_min_age' => ['min' => 18, 'max' => 99, 'label' => 'Minimum traveller age'],
    'family_booking_enabled' => ['min' => 0, 'max' => 1, 'label' => 'Family Booking (0 = off, 1 = on)'],
    'influencer_commission_default' => ['min' => 0, 'max' => 100000, 'label' => 'Default influencer commission per booking'],
];

// ---------------------------------------------------------------------------
// Schema and settings
// ---------------------------------------------------------------------------

function tribeStrangerEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = tribeIsSqlite($pdo) ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_settings (
        setting_key VARCHAR(60) PRIMARY KEY,
        setting_value TEXT,
        updated_by VARCHAR(100) DEFAULT NULL,
        updated_at VARCHAR(19) DEFAULT NULL
    )$tail");
    $add = [
        'tribe_bookings' => [
            'room_option' => 'VARCHAR(20) DEFAULT NULL',   // SHARED | PRIVATE (NULL for family bookings)
            'gender' => 'VARCHAR(10) DEFAULT NULL',
            'city' => 'VARCHAR(80) DEFAULT NULL',
            'share_pref' => 'VARCHAR(20) DEFAULT NULL',    // SAME_GENDER | ANY_GENDER (shared rooms only)
            'terms_version' => 'VARCHAR(60) DEFAULT NULL',
        ],
        'tribe_departures' => [
            'slug' => 'VARCHAR(160) DEFAULT NULL',
            'private_upgrade_price' => 'DECIMAL(12,2) DEFAULT NULL',
        ],
        'tribe_room_blocks' => [
            'room_use' => "VARCHAR(10) NOT NULL DEFAULT 'SHARED'", // SHARED | PRIVATE
            'share_size' => 'INT NOT NULL DEFAULT 2',              // (Module A, no longer used: sharing is always pairs)
            'room_price' => 'DECIMAL(12,2) DEFAULT NULL',          // admin-typed price of ONE room for the whole stay (shared = half each)
        ],
        'tribe_room_allocations' => [
            'alloc_unit' => "VARCHAR(10) NOT NULL DEFAULT 'ROOM'", // ROOM (whole room) | BED (one bed in a shared room)
        ],
    ];
    foreach ($add as $table => $cols) {
        foreach ($cols as $col => $def) {
            if (!tribeColumnExists($pdo, $table, $col)) $pdo->exec("ALTER TABLE $table ADD COLUMN $col $def");
        }
    }
    if (tribeIsSqlite($pdo)) {
        $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tribe_dep_slug ON tribe_departures (slug)');
    } else {
        $st = $pdo->query("SHOW INDEX FROM tribe_departures WHERE Key_name = 'idx_tribe_dep_slug'");
        if (!$st->fetch()) $pdo->exec('CREATE UNIQUE INDEX idx_tribe_dep_slug ON tribe_departures (slug)');
    }
    // Departures saved before Module A get their web address now
    foreach ($pdo->query('SELECT id, title, start_date FROM tribe_departures WHERE slug IS NULL')->fetchAll(PDO::FETCH_ASSOC) as $d) {
        $pdo->prepare('UPDATE tribe_departures SET slug = ? WHERE id = ?')->execute([tribeNewSlug($pdo, $d['title'], $d['start_date'], $d['id']), $d['id']]);
    }
}

/** All Tribe settings with their defaults. */
function tribeSettings(PDO $pdo): array {
    $out = TRIBE_SETTING_DEFAULTS;
    foreach ($pdo->query('SELECT setting_key, setting_value FROM tribe_settings')->fetchAll(PDO::FETCH_ASSOC) as $r) {
        if (array_key_exists($r['setting_key'], $out) && trim((string)$r['setting_value']) !== '') $out[$r['setting_key']] = (string)$r['setting_value'];
    }
    return $out;
}

/** Minimum traveller age: the Super Admin setting, never below 18 (PDF §6). */
function tribeStrangerMinAge(PDO $pdo): int {
    $v = trim(tribeSettings($pdo)['stranger_min_age']);
    return max(TRIBE_MIN_ADULT_AGE, $v === '' ? TRIBE_MIN_ADULT_AGE : (int)$v);
}

function tribeFamilyEnabled(PDO $pdo): bool {
    return trim(tribeSettings($pdo)['family_booking_enabled']) === '1';
}

/** Age in whole years on $onDate (both YYYY-MM-DD). */
function tribeAgeOn(string $dob, string $onDate): int {
    [$y1, $m1, $d1] = array_map('intval', explode('-', $dob));
    [$y2, $m2, $d2] = array_map('intval', explode('-', $onDate));
    $age = $y2 - $y1;
    if ($m2 < $m1 || ($m2 === $m1 && $d2 < $d1)) $age--;
    return $age;
}

/** Default "bookings close" date: TRIBE_DEFAULT_CLOSE_DAYS before the start date (PDF §10). */
function tribeDefaultCloseDate(string $start): string {
    return gmdate('Y-m-d', strtotime($start . ' 00:00:00 UTC') - TRIBE_DEFAULT_CLOSE_DAYS * 86400);
}

// ---------------------------------------------------------------------------
// Web address (PDF §5: /stranger-trips/{trip-slug})
// ---------------------------------------------------------------------------

function tribeSlugify(string $s): string {
    $s = strtolower(trim(preg_replace('/[^A-Za-z0-9]+/', '-', iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s) ?: $s), '-'));
    return substr($s !== '' ? $s : 'trip', 0, 100);
}

/** "goa-beach-tribe-10-mar-2027"; a number is added if another departure already uses it. */
function tribeNewSlug(PDO $pdo, string $title, string $start, ?string $ownId = null): string {
    $base = rtrim(tribeSlugify($title), '-') . '-' . strtolower(gmdate('j-M-Y', strtotime($start . ' 00:00:00 UTC')));
    $chk = $pdo->prepare('SELECT COUNT(*) FROM tribe_departures WHERE slug = ? AND id <> ?');
    for ($i = 1; $i < 100; $i++) {
        $slug = $i === 1 ? $base : "$base-$i";
        $chk->execute([$slug, (string)$ownId]);
        if ((int)$chk->fetchColumn() === 0) return $slug;
    }
    return $base . '-' . bin2hex(random_bytes(3));
}

// ---------------------------------------------------------------------------
// Rooms, beds and seats
// ---------------------------------------------------------------------------

/**
 * Room model (decided by the user on 2 Dec 2026, replacing the PDF's "package includes a shared room"):
 *   - Every held room type has a ROOM PRICE for the whole stay, typed by the admin (tribe_room_blocks.room_price).
 *   - Private room (default): trip price + the full room price. One traveller, whole room.
 *   - Shared room (optional): trip price + HALF the room price. Two travellers per room (pairs only).
 *     There is no same-gender guarantee: every traveller who shares gives explicit consent that the roommate may be
 *     of any gender, so two sharers have always both agreed (PDF §6/§10/§23 consent rule).
 *   - A sharer still without a roommate keeps a whole room; operations contact them (pay the other half, or cancel
 *     with a refund). Nothing is ever charged automatically.
 */
const TRIBE_SHARE_SIZE = 2;

/** Travellers per shared room: pairs, and never more than the hotel allows. Rooms for 1 adult cannot be shared. */
function tribeBlockShare(array $block, ?array $rt = null): int {
    $k = TRIBE_SHARE_SIZE;
    if ($rt && (int)$rt['max_adults'] > 0) $k = min($k, (int)$rt['max_adults']);
    return max(1, $k);
}

/**
 * Shared-room statistics for a block's active BED allocations.
 * Same-gender sharers are grouped strictly by gender; legacy ANY_GENDER rows fill leftover beds if present.
 */
function tribeSharedRoomStats(array $beds, int $k): array {
    $k = max(1, $k);
    $same = [];
    $any = [];
    foreach ($beds as $b) {
        $g = strtoupper((string)($b['gender'] ?? 'OTHER')) ?: 'OTHER';
        if (($b['share_pref'] ?? '') === 'ANY_GENDER') $any[$g][] = $b;
        else $same[$g][] = $b;
    }
    $rooms = 0;
    $leftover = 0;
    $sameFreeByGender = [];
    $waitingIds = [];
    foreach (array_unique(array_merge(array_keys($same), array_keys($any))) as $g) {
        $sameList = $same[$g] ?? [];
        $s = count($sameList);
        $a = count($any[$g] ?? []);
        $r = (int)ceil($s / $k);
        $free = $r * $k - $s;
        $rooms += $r;
        $usedByAny = min($free, $a);
        $remFree = $free - $usedByAny;
        if ($remFree > 0) $sameFreeByGender[$g] = $remFree;
        if ($s > 0 && $free > 0 && $usedByAny === 0) {
            foreach (array_slice($sameList, -($s % $k)) as $row) $waitingIds[$row['booking_id']] = true;
        }
        $leftover += max(0, $a - $free);
    }
    if ($leftover > 0 && ($leftover % $k) !== 0) {
        $allAny = array_values(array_filter($beds, fn($b) => ($b['share_pref'] ?? '') === 'ANY_GENDER'));
        if ($allAny) {
            foreach (array_slice($allAny, -($leftover % $k)) as $row) $waitingIds[$row['booking_id']] = true;
        }
    }
    $rooms += (int)ceil($leftover / $k);
    $halfFree = $k > 1 ? max(0, $rooms * $k - count($beds)) : 0;
    return [
        'rooms_needed' => $rooms,
        'half_free' => $halfFree,
        'same_free_by_gender' => $sameFreeByGender,
        'waiting_ids' => $waitingIds,
    ];
}

/** Fewest shared rooms that can hold these travellers, grouping same-gender sharers by gender. */
function tribeSharedRoomsNeeded(array $beds, int $k): int {
    return tribeSharedRoomStats($beds, $k)['rooms_needed'];
}

/** Active (held / confirmed) BED allocations of a block with each traveller's gender and share preference. */
function tribeBlockBeds(PDO $pdo, string $blockId, bool $lock = false): array {
    $st = $pdo->prepare("SELECT b.id AS booking_id, b.gender, b.share_pref, b.created_at FROM tribe_room_allocations a JOIN tribe_bookings b ON b.id = a.booking_id
        WHERE a.block_id = ? AND a.alloc_unit = 'BED' AND a.status IN ('HELD', 'CONFIRMED') ORDER BY b.created_at, b.id" . ($lock ? tribeLock($pdo) : ''));
    $st->execute([$blockId]);
    return $st->fetchAll(PDO::FETCH_ASSOC);
}

/** Whole rooms taken in a block (private rooms, family rooms). */
function tribeBlockWholeRooms(PDO $pdo, string $blockId, bool $lock = false): int {
    $st = $pdo->prepare("SELECT COUNT(*) FROM tribe_room_allocations WHERE block_id = ? AND alloc_unit <> 'BED' AND status IN ('HELD', 'CONFIRMED')" . ($lock ? tribeLock($pdo) : ''));
    $st->execute([$blockId]);
    return (int)$st->fetchColumn();
}

/** Room price for the whole stay (admin-typed), or null if not set yet. */
function tribeBlockRoomPrice(array $block): ?float {
    $v = $block['room_price'] ?? null;
    return $v === null || $v === '' ? null : round((float)$v, 2);
}

/**
 * What a block can still sell: whole free rooms (for a private booking) and free shared places.
 * When $forGender is supplied, counts same-gender empty beds specifically for that gender.
 */
function tribeBlockAvailability(PDO $pdo, array $block, ?array $rt = null, bool $lock = false, ?string $forGender = null): array {
    if ($block['status'] !== 'ACTIVE' || (int)$block['rooms_blocked'] < 1) return ['rooms_free' => 0, 'shared_places' => 0, 'places' => 0];
    $k = tribeBlockShare($block, $rt);
    $beds = tribeBlockBeds($pdo, $block['id'], $lock);
    $stats = tribeSharedRoomStats($beds, $k);
    $roomsFree = max(0, (int)$block['rooms_blocked'] - tribeBlockWholeRooms($pdo, $block['id'], $lock) - $stats['rooms_needed']);
    if ($forGender !== null && $k > 1) {
        $g = strtoupper(trim($forGender)) ?: 'OTHER';
        $halfFree = $stats['same_free_by_gender'][$g] ?? 0;
    } else {
        $halfFree = $k > 1 ? $stats['half_free'] : 0;
    }
    return ['rooms_free' => $roomsFree, 'shared_places' => $k > 1 ? $roomsFree * $k + $halfFree : 0, 'places' => $roomsFree * max(1, $k) + $halfFree];
}

/** Places a block can still sell (most travellers it can still take if everyone shares). */
function tribeBlockPlacesLeft(PDO $pdo, array $block, ?array $rt = null): int {
    return tribeBlockAvailability($pdo, $block, $rt)['places'];
}

/** Seats left on the departure: the group size limit and the places in held rooms, whichever is smaller. */
function tribeSeatsLeft(PDO $pdo, array $dep, array $blocks): int {
    $places = 0;
    $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ?');
    foreach ($blocks as $b) {
        if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1 || tribeBlockRoomPrice($b) === null) continue;
        $rtSt->execute([$b['room_type_id']]);
        $places += tribeBlockPlacesLeft($pdo, $b, $rtSt->fetch(PDO::FETCH_ASSOC) ?: null);
    }
    if ($dep['max_travellers'] === null || $dep['max_travellers'] === '') return $places;
    return max(0, min($places, (int)$dep['max_travellers'] - tribeSeatsTaken($pdo, $dep['id'])));
}

/** Can this departure take a seat booking right now? '' or the reason. */
function tribeStrangerReason(PDO $pdo, array $dep, array $blocks): string {
    $r = tribeBookableReason($pdo, $dep, $blocks);
    if ($r !== '') return $r;
    if ($dep['max_travellers'] === null || $dep['max_travellers'] === '') return 'This trip is not open for booking yet.';
    $priced = array_filter($blocks, fn($b) => $b['status'] === 'ACTIVE' && (int)$b['rooms_blocked'] > 0 && tribeBlockRoomPrice($b) !== null);
    if (!$priced) return 'This trip is not open for booking yet.'; // rooms held but no room price set yet - not "sold out"
    if (tribeSeatsLeft($pdo, $dep, $blocks) < 1) return 'This trip is sold out.';
    return '';
}

/** Room choices a traveller can book: for each room type, Private (full room price) and Shared (half). */
function tribeStrangerOptions(PDO $pdo, array $dep, array $blocks): array {
    $trip = (float)$dep['trip_price_per_person'];
    $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ?');
    $out = [];
    foreach ($blocks as $b) {
        $price = tribeBlockRoomPrice($b);
        if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1 || $price === null) continue;
        $rtSt->execute([$b['room_type_id']]);
        $rt = $rtSt->fetch(PDO::FETCH_ASSOC);
        if (!$rt) continue;
        $k = tribeBlockShare($b, $rt);
        $av = tribeBlockAvailability($pdo, $b, $rt);
        $base = ['block_id' => $b['id'], 'room_type_id' => $rt['id'], 'room_type_name' => $rt['name'], 'bed_type' => $rt['bed_type'] ?? '', 'view_type' => $rt['view_type'] ?? '', 'room_price' => $price];
        $out[] = $base + ['room_option' => 'PRIVATE', 'share_size' => 1, 'label' => 'Private room', 'room_share' => $price, 'price' => round($trip + $price, 2), 'places_left' => $av['rooms_free']];
        if ($k > 1) {
            $half = round($price / $k, 2);
            $out[] = $base + ['room_option' => 'SHARED', 'share_size' => $k, 'label' => 'Shared room', 'room_share' => $half, 'price' => round($trip + $half, 2), 'places_left' => $av['shared_places']];
        }
    }
    return $out;
}

/** What the public trip page shows about seat booking. */
function tribeStrangerPublicInfo(PDO $pdo, array $dep, array $blocks): array {
    $reason = tribeStrangerReason($pdo, $dep, $blocks);
    return [
        'enabled' => $reason === '',
        'reason' => $reason,
        'min_age' => tribeStrangerMinAge($pdo),
        'options' => tribeStrangerOptions($pdo, $dep, $blocks),
        'genders' => TRIBE_GENDERS,
        'terms_version' => TRIBE_TERMS_VERSION,
    ];
}

// ---------------------------------------------------------------------------
// Quote (never writes)
// ---------------------------------------------------------------------------

/** Prices one seat and checks it can be sold. $p: block_id (or room_type_id) and room_option PRIVATE | SHARED. */
function tribeStrangerQuote(PDO $pdo, array $dep, array $p, bool $lock = false): array {
    $blocks = tribeBlocksFor($pdo, $dep['id'], $lock);
    $reason = tribeStrangerReason($pdo, $dep, $blocks);
    if ($reason !== '') return ['ok' => false, 'errors' => [$reason]];

    $blockId = trim((string)($p['block_id'] ?? ''));
    $rtId = trim((string)($p['room_type_id'] ?? ''));
    $block = null;
    foreach ($blocks as $b) {
        if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1) continue;
        if (($blockId !== '' && $b['id'] === $blockId) || ($blockId === '' && $rtId !== '' && $b['room_type_id'] === $rtId)) $block = $b;
    }
    if (!$block) return ['ok' => false, 'errors' => ['Choose a room option.']];
    $st = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ? AND hotel_id = ?');
    $st->execute([$block['room_type_id'], $dep['hotel_id']]);
    $rt = $st->fetch(PDO::FETCH_ASSOC);
    $price = tribeBlockRoomPrice($block);
    if (!$rt || $price === null) return ['ok' => false, 'errors' => ['That room option is not available on this trip.']];
    $option = strtoupper(trim((string)($p['room_option'] ?? 'PRIVATE'))) ?: 'PRIVATE';
    if (!in_array($option, ['PRIVATE', 'SHARED'], true)) return ['ok' => false, 'errors' => ['Choose a private or a shared room.']];
    $k = tribeBlockShare($block, $rt);
    if ($option === 'SHARED' && $k < 2) return ['ok' => false, 'errors' => ["{$rt['name']} is for one person and cannot be shared."]];

    // Seats (group size) - counted with the lock held when booking
    if ((int)$dep['max_travellers'] - tribeSeatsTaken($pdo, $dep['id']) < 1) return ['ok' => false, 'errors' => ['This trip is full.']];
    $rawGender = strtoupper(trim((string)($p['gender'] ?? '')));
    $forGender = isset(TRIBE_GENDERS[$rawGender]) ? $rawGender : null;
    $av = tribeBlockAvailability($pdo, $block, $rt, $lock, $forGender);
    if ($option === 'PRIVATE' && $av['rooms_free'] < 1) return ['ok' => false, 'errors' => ["No private {$rt['name']} is left on this trip." . ($av['shared_places'] > 0 ? ' A shared room is still available.' : '')]];
    if ($option === 'SHARED' && $av['shared_places'] < 1) {
        return ['ok' => false, 'errors' => [$forGender ? "No same-gender shared place is left in {$rt['name']} right now." : "No shared place is left in {$rt['name']} on this trip."]];
    }

    $trip = round((float)$dep['trip_price_per_person'], 2);
    $roomShare = $option === 'SHARED' ? round($price / $k, 2) : $price;
    $waiting = $option === 'SHARED' && ($forGender
        ? (count(array_filter(tribeBlockBeds($pdo, $block['id'], $lock), fn($b) => ($b['share_pref'] ?? '') !== 'ANY_GENDER' && strtoupper((string)($b['gender'] ?? '')) === $forGender)) % $k) === 0
        : (count(tribeBlockBeds($pdo, $block['id'], $lock)) % $k) === 0); // nobody is waiting for a same-gender roommate yet
    return ['ok' => true, 'errors' => [], 'quote' => [
        'departure_id' => $dep['id'],
        'booking_kind' => 'STRANGER',
        'room_option' => $option,
        'nights' => tribeNights($dep['start_date'], $dep['end_date']),
        'adults' => 1, 'children' => 0, 'infants' => 0, 'travellers' => 1,
        'package' => ['price_per_person' => $trip, 'includes' => 'Trip price'],
        'room_charge' => ['name' => $option === 'SHARED' ? 'Shared room (half of ' . number_format($price, 0) . ')' : 'Private room', 'price' => $roomShare, 'full_room_price' => $price],
        'room' => ['block_id' => $block['id'], 'room_type_id' => $rt['id'], 'room_type_name' => $rt['name'], 'share_size' => $option === 'SHARED' ? $k : 1,
            'label' => $option === 'SHARED' ? 'Shared room' : 'Private room'],
        'rooms' => [['room_type_id' => $rt['id'], 'room_type_name' => $rt['name'], 'block_id' => $block['id'], 'adults' => 1, 'infants' => 0]],
        'trip' => ['price_per_adult' => $trip, 'adults' => 1, 'infants_free' => 0, 'total' => $trip],
        'starts_new_shared_room' => $waiting,
        'total' => round($trip + $roomShare, 2),
        'currency' => 'INR',
        'taxes_included' => true,
        'terms_version' => TRIBE_TERMS_VERSION,
        'notes' => ['Final price per person, taxes included.', 'Full payment is required within ' . TRIBE_HOLD_HOURS . ' hours of booking.'],
    ]];
}

// ---------------------------------------------------------------------------
// Booking
// ---------------------------------------------------------------------------

function tribeActStrangerBook(PDO $pdo, array $p): void {
    $actor = tribeRequireCustomer($pdo);
    $name = tribeText($p['full_name'] ?? '', 120);
    if (mb_strlen($name) < 2) tribeFail('Enter your full name as on your ID.');
    $dob = tribeValidDate($p['date_of_birth'] ?? '');
    if (!$dob) tribeFail('Enter your date of birth.');
    if ($dob >= tribeTodayIst()) tribeFail('Enter a valid date of birth.');
    $gender = strtoupper(trim((string)($p['gender'] ?? '')));
    if (!isset(TRIBE_GENDERS[$gender])) tribeFail('Choose your gender.');
    $city = tribeText($p['city'] ?? '', 80);
    if (mb_strlen($city) < 2) tribeFail('Enter the city you live in.');
    $contactPhone = tribeNormalizePhone($p['contact_phone'] ?? '');
    if ($contactPhone === null) tribeFail('Enter a contact mobile number (10-digit Indian mobile, or an international number starting with +).');
    if (empty($p['accept_terms'])) tribeFail('Please accept the booking terms to continue.');
    $idem = trim((string)($p['idempotency_key'] ?? ''));
    if ($idem !== '' && !preg_match('/^[A-Za-z0-9_-]{8,64}$/', $idem)) tribeFail('Invalid request key.');

    if ($idem !== '') {
        [$own, $ownParams] = tribeOwnerWhere($actor);
        $st = $pdo->prepare("SELECT * FROM tribe_bookings WHERE $own AND idempotency_key = ?");
        $st->execute(array_merge($ownParams, [$idem]));
        $ex = $st->fetch(PDO::FETCH_ASSOC);
        $st = null;
        if ($ex) tribeJson(['success' => true, 'booking' => tribeBookingOut($pdo, $ex, false), 'duplicate' => true]);
    }

    tribeBegin($pdo);
    try {
        $dep = tribeFindPublishedDeparture($pdo, $p, true);
        $minAge = tribeStrangerMinAge($pdo);
        $age = tribeAgeOn($dob, $dep['start_date']);
        if ($age < $minAge) { tribeRollback($pdo); tribeFail("Stranger Trips are for adults. Travellers must be at least $minAge years old on the start date of the trip."); }
        if ($age > 110) { tribeRollback($pdo); tribeFail('Enter a valid date of birth.'); }

        // One active seat per person per trip
        $in = implode(',', array_fill(0, count(TRIBE_ACTIVE_BOOKING_STATUSES), '?'));
        $st = $pdo->prepare("SELECT COUNT(*) FROM tribe_bookings WHERE departure_id = ? AND booking_kind = 'STRANGER' AND customer_email = ? AND status IN ($in)");
        $st->execute(array_merge([$dep['id'], $actor['tribe_email']], TRIBE_ACTIVE_BOOKING_STATUSES));
        if ((int)$st->fetchColumn() > 0) { tribeRollback($pdo); tribeFail('You already have a seat on this trip. See My Trips.', 409); }

        // Shared rooms: a roommate preference is required, and mixed-gender sharing needs explicit consent
        $blockRow = null;
        $wantBlock = trim((string)($p['block_id'] ?? ''));
        $wantType = trim((string)($p['room_type_id'] ?? ''));
        foreach (tribeBlocksFor($pdo, $dep['id'], true) as $b) {
            if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1) continue;
            if (($wantBlock !== '' && $b['id'] === $wantBlock) || ($wantBlock === '' && $wantType !== '' && $b['room_type_id'] === $wantType)) $blockRow = $b;
        }
        if (!$blockRow) { tribeRollback($pdo); tribeFail('Choose a room option.'); }
        // Private room by default; shared rooms pair same-gender travellers only.
        $option = strtoupper(trim((string)($p['room_option'] ?? 'PRIVATE'))) ?: 'PRIVATE';
        $shared = $option === 'SHARED';
        $pref = $shared ? 'SAME_GENDER' : null;

        $q = tribeStrangerQuote($pdo, $dep, array_merge($p, ['block_id' => $blockRow['id'], 'room_option' => $option, 'gender' => $gender]), true); // re-checked and re-priced inside the transaction
        if (!$q['ok']) { tribeRollback($pdo); tribeFail(implode(' ', $q['errors']), 409, ['errors' => $q['errors']]); }
        $quote = $q['quote'];
        if (isset($p['expected_total']) && $p['expected_total'] !== '' && abs((float)$p['expected_total'] - $quote['total']) > 0.009) {
            tribeRollback($pdo);
            tribeFail('The price has changed since you saw it. Please review the new total.', 409, ['quote' => tribeCustomerQuote($quote)]);
        }

        $now = tribeNowUtc();
        $id = tribeId('tbk');
        $code = tribeNewBookingCode($pdo);
        $travellers = ['lead' => $name, 'names' => [$name], 'adults' => 1, 'infants' => 0, 'date_of_birth' => $dob, 'age_on_start' => $age,
            'gender' => $gender, 'city' => $city, 'share_pref' => $pref,
            'same_gender_sharing' => $shared, 'mixed_gender_consent' => null];
        $roomPart = $quote['room_charge']['price'];
        $pdo->prepare('INSERT INTO tribe_bookings (id, code, departure_id, booking_kind, room_option, customer_id, customer_email, lead_name, phone, email, adults, children, infants, travellers_json, preferences, trip_total, room_total, grand_total, price_snapshot_json, status, hold_expires_at, terms_accepted_at, terms_version, gender, city, share_pref, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$id, $code, $dep['id'], 'STRANGER', $quote['room_option'], $actor['id'], $actor['tribe_email'], $name, $contactPhone, $actor['tribe_email'],
                json_encode($travellers), tribeText($p['preferences'] ?? '', 1000),
                $quote['package']['price_per_person'], $roomPart, $quote['total'], json_encode($quote), 'HELD',
                gmdate('Y-m-d H:i:s', time() + TRIBE_HOLD_HOURS * 3600), $now, TRIBE_TERMS_VERSION, $gender, $city, $pref,
                $idem !== '' ? $idem : null, $now, $now]);
        $r = $quote['room'];
        $pdo->prepare('INSERT INTO tribe_room_allocations (id, booking_id, departure_id, block_id, room_type_id, adults, children, infants, status, alloc_unit, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?)')
            ->execute([tribeId('tal'), $id, $dep['id'], $r['block_id'], $r['room_type_id'], 'HELD', $quote['room_option'] === 'PRIVATE' ? 'ROOM' : 'BED', $now, $now]);

        tribeAttachReferral($pdo, $id, $p['ref_code'] ?? '', $actor['tribe_email']); // booked through an influencer's link
        // Final guards: the group size and the held rooms may never be exceeded
        if (tribeSeatsTaken($pdo, $dep['id']) > (int)$dep['max_travellers']) { tribeRollback($pdo); tribeFail('The last seat was just taken by another booking.', 409); }
        $st = $pdo->prepare('SELECT rooms_blocked FROM tribe_room_blocks WHERE id = ?');
        $st->execute([$r['block_id']]);
        if (tribeActiveAllocations($pdo, $r['block_id']) > (int)$st->fetchColumn()) {
            tribeRollback($pdo);
            tribeFail('That place was just taken by another booking. Please choose again.', 409);
        }
        tribeAudit($pdo, $dep['id'], 'booking', $id, 'BOOKING_HELD', ['code' => $code, 'kind' => 'STRANGER', 'room_option' => $quote['room_option'], 'share_pref' => $pref, 'adults' => 1, 'infants' => 0, 'rooms' => 1, 'total' => $quote['total']], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) {
            if (stripos($e->getMessage(), 'unique') !== false || $e->getCode() === '23000') tribeFail('This booking was already submitted.', 409);
            error_log('tribe_stranger_book: ' . $e->getMessage());
            tribeFail('Could not save your booking. Please try again.', 500);
        }
        throw $e;
    }
    $row = tribeLoadBooking($pdo, $id);
    $what = $quote['room_option'] === 'PRIVATE' ? 'private room' : strtolower($quote['room']['label']);
    tribeNotifyCustomer($pdo, $row, 'Your seat is held - please complete payment', "Your seat ({$what}) on {$dep['title']} is held for " . TRIBE_HOLD_HOURS . " hours. Booking {$code}, total INR " . number_format($row['grand_total'], 2) . '. Pay by UPI / bank transfer and submit the UTR in My Trips.');
    tribeNotifyStaff($pdo, 'New Stranger Trips booking ' . $code, "{$name} ({$what}) on {$dep['title']} - awaiting payment.", $id);
    tribeJson(['success' => true, 'booking' => tribeBookingOut($pdo, $row, false)]);
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

function tribeStrangerPublicAction(PDO $pdo, string $action, array $p): void {
    switch ($action) {
        case 'tribe_stranger_quote': {
            $dep = tribeFindPublishedDeparture($pdo, $p);
            $q = tribeStrangerQuote($pdo, $dep, $p);
            tribeJson($q['ok'] ? ['success' => true, 'quote' => tribeCustomerQuote($q['quote'])] : ['success' => false, 'errors' => $q['errors'], 'error' => implode(' ', $q['errors'])], $q['ok'] ? 200 : 400);
        }
        case 'tribe_stranger_book': tribeActStrangerBook($pdo, $p); break;
    }
}

function tribeStrangerAdminAction(PDO $pdo, string $action, array $p, array $actor): void {
    switch ($action) {
        case 'tribe_admin_settings_get':
            tribeJson(['success' => true, 'settings' => tribeSettings($pdo), 'rules' => TRIBE_SETTING_RULES, 'can_edit' => in_array(strtolower((string)($actor['role'] ?? '')), ['superadmin', 'super_admin'], true)]);
        case 'tribe_admin_settings_save': tribeActSaveSettings($pdo, $p, $actor); break;
    }
}

/** Business-rule settings: Super Admin only. */
function tribeActSaveSettings(PDO $pdo, array $p, array $actor): void {
    if (!in_array(strtolower((string)($actor['role'] ?? '')), ['superadmin', 'super_admin'], true)) tribeFail('Only Super Admin can change Tribe business rules.', 403);
    $in = is_array($p['settings'] ?? null) ? $p['settings'] : [];
    $clean = [];
    foreach ($in as $k => $v) {
        if (!array_key_exists($k, TRIBE_SETTING_RULES)) tribeFail('Unknown setting.');
        $v = trim((string)$v);
        $rule = TRIBE_SETTING_RULES[$k];
        if (!preg_match('/^\d+$/', $v) || (int)$v < $rule['min'] || (int)$v > $rule['max']) tribeFail("{$rule['label']} must be a whole number from {$rule['min']} to {$rule['max']}.");
        $clean[$k] = (string)(int)$v;
    }
    if (!$clean) tribeFail('Nothing to save.');
    $old = tribeSettings($pdo);
    tribeBegin($pdo);
    try {
        $now = tribeNowUtc();
        foreach ($clean as $k => $v) {
            $pdo->prepare('DELETE FROM tribe_settings WHERE setting_key = ?')->execute([$k]);
            $pdo->prepare('INSERT INTO tribe_settings (setting_key, setting_value, updated_by, updated_at) VALUES (?, ?, ?, ?)')->execute([$k, $v, $actor['id'], $now]);
            if ((string)$old[$k] !== $v) tribeAudit($pdo, null, 'setting', $k, 'SETTING_CHANGED', ['setting' => $k, 'from' => $old[$k], 'to' => $v], $actor);
        }
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        throw $e;
    }
    tribeJson(['success' => true, 'settings' => tribeSettings($pdo), 'message' => 'Settings saved.']);
}
