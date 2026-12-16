<?php
/**
 * WOWGOA Tribe - Module 2: Family Booking (+ room price confirmation for Module 1 room blocks).
 *
 * Pricing (approved decisions P1/P4)
 *   price = trip price per person x adults            (infants under 5 free; children disabled until
 *                                                      management confirms the child rate)
 *         + room cost from the EXISTING hotel engine  (BookingService::calculateAuthoritativeHotelPrice:
 *                                                      nightly selling / weekend / calendar override rates,
 *                                                      extra-adult charges, WOW GOA markup, GST)
 *   The hotel engine's ₹250 platform fee, driver charge and wallet use are NOT part of the room cost.
 *   GST is taken from the engine (currently 18%) in ONE place: tribeRoomCostFromEngine().
 *
 * Money safety
 *   - A Tribe booking lives only in tribe_bookings / tribe_room_allocations. No row is written to `bookings`,
 *     so no vendor notification, platform fee, wallet deduction, cashback, settlement or payout code can run.
 *   - Payment: the customer pays WOW GOA by UPI / bank transfer (existing payment details) and submits the UTR.
 *     Only Admin / Super Admin can approve it; approving also approves the room allocation.
 *   - No refund or cancellation-fee rule exists yet: paid bookings cannot be cancelled online.
 *
 * Holds: an unpaid booking holds its rooms for TRIBE_HOLD_HOURS. Expired holds are released whenever any
 * Tribe action runs (there is no cron job). A booking whose UTR was submitted is never expired automatically.
 */

const TRIBE_HOLD_HOURS = 24;
const TRIBE_MAX_ADULTS_PER_BOOKING = 30;
const TRIBE_MAX_ROOM_LINES = 10;
const TRIBE_BOOKING_STATUS_LABELS = [
    'HELD' => 'Awaiting payment',
    'PAYMENT_SUBMITTED' => 'Payment submitted - being verified',
    'PAYMENT_REJECTED' => 'Payment not verified - please resubmit',
    'CONFIRMED' => 'Confirmed',
    'EXPIRED' => 'Hold expired',
    'CANCELLED' => 'Cancelled',
];
const TRIBE_ACTIVE_BOOKING_STATUSES = ['HELD', 'PAYMENT_SUBMITTED', 'PAYMENT_REJECTED', 'CONFIRMED'];
const TRIBE_CHILDREN_ENABLED = false; // switched on only after management confirms the child rate

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

function tribeColumnExists(PDO $pdo, string $table, string $col): bool {
    if (tribeIsSqlite($pdo)) {
        foreach ($pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC) as $c) if ($c['name'] === $col) return true;
        return false;
    }
    $st = $pdo->prepare("SHOW COLUMNS FROM $table LIKE ?");
    $st->execute([$col]);
    return (bool)$st->fetch();
}

function tribeFamilyEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $sqlite = tribeIsSqlite($pdo);
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';

    // Room price confirmation on Module 1 room blocks
    foreach ([
        'price_confirmed_at' => 'VARCHAR(19) DEFAULT NULL',
        'price_confirmed_by' => 'VARCHAR(100) DEFAULT NULL',
        'confirmed_room_cost' => 'DECIMAL(12,2) DEFAULT NULL',
        'confirmed_price_json' => 'TEXT',
    ] as $col => $def) {
        if (!tribeColumnExists($pdo, 'tribe_room_blocks', $col)) $pdo->exec("ALTER TABLE tribe_room_blocks ADD COLUMN $col $def");
    }

    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_bookings (
        id VARCHAR(40) PRIMARY KEY,
        code VARCHAR(20) NOT NULL UNIQUE,
        departure_id VARCHAR(40) NOT NULL,
        booking_kind VARCHAR(20) NOT NULL DEFAULT 'FAMILY',
        customer_id VARCHAR(100) NOT NULL,
        lead_name VARCHAR(120) NOT NULL,
        phone VARCHAR(30) DEFAULT NULL,
        email VARCHAR(190) DEFAULT NULL,
        adults INT NOT NULL DEFAULT 1,
        children INT NOT NULL DEFAULT 0,
        infants INT NOT NULL DEFAULT 0,
        travellers_json TEXT,
        preferences TEXT,
        trip_total DECIMAL(12,2) NOT NULL DEFAULT 0,
        room_total DECIMAL(12,2) NOT NULL DEFAULT 0,
        grand_total DECIMAL(12,2) NOT NULL DEFAULT 0,
        price_snapshot_json TEXT,
        status VARCHAR(30) NOT NULL DEFAULT 'HELD',
        status_reason TEXT,
        hold_expires_at VARCHAR(19) DEFAULT NULL,
        payment_utr VARCHAR(60) DEFAULT NULL,
        payment_submitted_at VARCHAR(19) DEFAULT NULL,
        payment_verified_at VARCHAR(19) DEFAULT NULL,
        payment_verified_by VARCHAR(100) DEFAULT NULL,
        terms_accepted_at VARCHAR(19) DEFAULT NULL,
        idempotency_key VARCHAR(64) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL,
        UNIQUE (customer_id, idempotency_key)" . ($sqlite ? '' : ",
        KEY idx_tribe_bk_dep (departure_id, status),
        KEY idx_tribe_bk_cust (customer_id)") . "
    )$tail");

    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_room_allocations (
        id VARCHAR(40) PRIMARY KEY,
        booking_id VARCHAR(40) NOT NULL,
        departure_id VARCHAR(40) NOT NULL,
        block_id VARCHAR(40) NOT NULL,
        room_type_id VARCHAR(100) NOT NULL,
        adults INT NOT NULL DEFAULT 1,
        children INT NOT NULL DEFAULT 0,
        infants INT NOT NULL DEFAULT 0,
        room_no VARCHAR(20) DEFAULT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'HELD',
        approved_by VARCHAR(100) DEFAULT NULL,
        approved_at VARCHAR(19) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL" . ($sqlite ? '' : ",
        KEY idx_tribe_alloc_block (block_id, status),
        KEY idx_tribe_alloc_booking (booking_id)") . "
    )$tail");

    if ($sqlite) {
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_bk_dep ON tribe_bookings (departure_id, status)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_bk_cust ON tribe_bookings (customer_id)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_alloc_block ON tribe_room_allocations (block_id, status)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_alloc_booking ON tribe_room_allocations (booking_id)');
    }
    tribeFamilyEnsureOwnerColumn($pdo); // ownership by verified email (added after the table exists)
}

// ---------------------------------------------------------------------------
// Room cost from the existing hotel engine (no duplicated pricing rules)
// ---------------------------------------------------------------------------

/**
 * THE single place that decides which parts of the hotel engine's result make up a Tribe room cost.
 * Included: room nights (selling / weekend / calendar override), extra-adult charges, WOW GOA markup, GST.
 * Excluded: the ₹250 platform fee, driver charges, wallet use.
 * GST comes from the engine (currently a flat 18%). If the CA confirms another rate, it changes in the
 * hotel engine for every hotel booking, or here for Tribe only - review this function.
 */
function tribeRoomCostFromEngine(array $calc): array {
    $subtotal = (float)($calc['room_nights_subtotal'] ?? 0) + (float)($calc['extra_adult_charge'] ?? 0) + (float)($calc['extra_child_charge'] ?? 0);
    $markup = (float)($calc['markup_amount'] ?? 0);
    $withMarkup = (float)($calc['room_total_with_markup'] ?? ($subtotal + $markup));
    $gst = (float)($calc['gst'] ?? 0);
    return [
        'room_nights_subtotal' => round((float)($calc['room_nights_subtotal'] ?? 0), 2),
        'extra_adult_charge' => round((float)($calc['extra_adult_charge'] ?? 0), 2),
        'markup_amount' => round($markup, 2),
        'room_total_with_markup' => round($withMarkup, 2),
        'gst' => round($gst, 2),
        'gst_rate_effective' => $withMarkup > 0 ? round($gst / $withMarkup * 100, 2) : 0,
        'room_cost' => round($withMarkup + $gst, 2),
        'excluded_platform_fee' => (float)($calc['platform_fee'] ?? 0),
        'source' => 'BookingService::calculateAuthoritativeHotelPrice',
    ];
}

/**
 * Prices room lines for the departure's stay. $lines: [['room_type_id' => .., 'quantity' => n, 'adults' => n], ...].
 * Every room type must belong to the departure's hotel (checked here, so the engine's "first active room type"
 * fallback can never be used).
 */
function tribeEngineRoomCost(PDO $pdo, array $dep, array $lines): array {
    $st = $pdo->prepare('SELECT id FROM hotel_room_types WHERE id = ? AND hotel_id = ?');
    $sel = [];
    foreach ($lines as $l) {
        $st->execute([$l['room_type_id'], $dep['hotel_id']]);
        if (!$st->fetchColumn()) throw new Exception('Room type ' . $l['room_type_id'] . ' does not belong to this hotel.');
        $sel[] = ['room_type_id' => $l['room_type_id'], 'quantity' => (int)$l['quantity'], 'adults' => (int)$l['adults'], 'children' => 0, 'meal_plan' => 'EP'];
    }
    $calc = BookingService::calculateAuthoritativeHotelPrice($pdo, ['selected_rooms' => $sel, 'wallet_amount_used' => 0, 'driver_required' => 0], $dep['hotel_id'], $dep['start_date'], $dep['end_date']);
    foreach ($calc['selected_rooms'] ?? [] as $i => $r) {
        if (($r['room_type_id'] ?? '') !== $sel[$i]['room_type_id']) throw new Exception('The hotel engine priced a different room type. Booking stopped for safety.');
    }
    $cost = tribeRoomCostFromEngine($calc);
    $cost['lines'] = array_map(fn($r) => [
        'room_type_id' => $r['room_type_id'], 'room_type_name' => $r['room_type_name'], 'quantity' => (int)$r['quantity'],
        'adults' => (int)$r['adults'], 'nightly_rate_weekday' => (float)$r['nightly_rate'],
        'room_nights_subtotal' => (float)$r['room_nights_subtotal'], 'extra_adult_charge' => (float)$r['extra_adult_charge'],
    ], $calc['selected_rooms'] ?? []);
    $cost['nights'] = (int)($calc['nights'] ?? tribeNights($dep['start_date'], $dep['end_date']));
    return $cost;
}

/** Cost of ONE room of a type for the whole stay at its standard occupancy (what the admin confirms). */
function tribeOneRoomCost(PDO $pdo, array $dep, array $rt): array {
    $adults = max(1, min((int)($rt['base_occupancy'] ?: 2), (int)($rt['max_adults'] ?: 2)));
    $c = tribeEngineRoomCost($pdo, $dep, [['room_type_id' => $rt['id'], 'quantity' => 1, 'adults' => $adults]]);
    $c['priced_for_adults'] = $adults;
    return $c;
}

/** Price confirmation state of a block: confirmed only if the confirmed cost still equals today's live cost. */
function tribeBlockPriceState(PDO $pdo, array $dep, array $block, array $rt): array {
    $live = null; $err = '';
    try { $live = tribeOneRoomCost($pdo, $dep, $rt); } catch (Throwable $e) { $err = $e->getMessage(); }
    $confirmedCost = ($block['confirmed_room_cost'] ?? null) !== null && ($block['confirmed_room_cost'] ?? '') !== '' ? (float)$block['confirmed_room_cost'] : null;
    $wasConfirmed = !empty($block['price_confirmed_at']) && $confirmedCost !== null;
    $stale = $wasConfirmed && $live && abs($live['room_cost'] - $confirmedCost) > 0.009;
    return [
        'live_room_cost' => $live['room_cost'] ?? null,
        'live_breakdown' => $live,
        'priced_for_adults' => $live['priced_for_adults'] ?? null,
        'confirmed' => $wasConfirmed && !$stale && $live !== null,
        'stale' => (bool)$stale,
        'confirmed_room_cost' => $confirmedCost,
        'confirmed_at' => $block['price_confirmed_at'] ?? null,
        'error' => $err,
    ];
}

/** Names of active blocks (with rooms) whose price is not confirmed, or confirmed at an old price. */
function tribeUnconfirmedBlocks(PDO $pdo, array $dep, array $blocks): array {
    $out = [];
    $st = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ?');
    foreach ($blocks as $b) {
        if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1) continue;
        $st->execute([$b['room_type_id']]);
        $rt = $st->fetch(PDO::FETCH_ASSOC);
        if (!$rt) { $out[] = ['name' => $b['room_type_id'], 'stale' => false]; continue; }
        $s = tribeBlockPriceState($pdo, $dep, $b, $rt);
        if (!$s['confirmed']) $out[] = ['name' => $rt['name'], 'stale' => $s['stale']];
    }
    return $out;
}

// ---------------------------------------------------------------------------
// Counting rooms and seats
// ---------------------------------------------------------------------------

/**
 * Rooms of a block in use (held or confirmed): whole rooms (family / private) plus the fewest shared rooms the
 * shared-bed travellers need, given who agreed to share with whom (Stranger Trips, tribe_stranger.php).
 */
function tribeActiveAllocations(PDO $pdo, string $blockId, bool $lock = false): int {
    $whole = tribeBlockWholeRooms($pdo, $blockId, $lock);
    $beds = tribeBlockBeds($pdo, $blockId, $lock);
    if (!$beds) return $whole;
    $st = $pdo->prepare('SELECT b.room_use, b.share_size, r.max_adults FROM tribe_room_blocks b LEFT JOIN hotel_room_types r ON r.id = b.room_type_id WHERE b.id = ?');
    $st->execute([$blockId]);
    $b = $st->fetch(PDO::FETCH_ASSOC) ?: ['room_use' => 'SHARED', 'share_size' => 2, 'max_adults' => 2];
    return $whole + tribeSharedRoomsNeeded($beds, tribeBlockShare($b, ['max_adults' => $b['max_adults']]));
}

function tribeSeatsTaken(PDO $pdo, string $departureId): int {
    $in = implode(',', array_fill(0, count(TRIBE_ACTIVE_BOOKING_STATUSES), '?'));
    $st = $pdo->prepare("SELECT COALESCE(SUM(adults + children + infants), 0) FROM tribe_bookings WHERE departure_id = ? AND status IN ($in)");
    $st->execute(array_merge([$departureId], TRIBE_ACTIVE_BOOKING_STATUSES));
    return (int)$st->fetchColumn();
}

/** Releases unpaid holds older than TRIBE_HOLD_HOURS. Bookings with a submitted UTR are left for an admin. */
function tribeExpireHolds(PDO $pdo): void {
    $now = tribeNowUtc();
    $st = $pdo->prepare("SELECT * FROM tribe_bookings WHERE status IN ('HELD', 'PAYMENT_REJECTED') AND hold_expires_at IS NOT NULL AND hold_expires_at < ?");
    $st->execute([$now]);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    if (!$rows) return;
    foreach ($rows as $b) {
        tribeBegin($pdo);
        try {
            $upd = $pdo->prepare("UPDATE tribe_bookings SET status = 'EXPIRED', status_reason = ?, updated_at = ? WHERE id = ? AND status IN ('HELD', 'PAYMENT_REJECTED')");
            $upd->execute(['Payment was not completed within ' . TRIBE_HOLD_HOURS . ' hours.', $now, $b['id']]);
            if ($upd->rowCount() > 0) {
                $pdo->prepare("UPDATE tribe_room_allocations SET status = 'RELEASED', updated_at = ? WHERE booking_id = ? AND status = 'HELD'")->execute([$now, $b['id']]);
                tribeAudit($pdo, $b['departure_id'], 'booking', $b['id'], 'HOLD_EXPIRED', ['code' => $b['code']], ['id' => 'system', 'role' => 'system']);
            }
            tribeCommit($pdo);
            if ($upd->rowCount() > 0) {
                tribeNotifyCustomer($pdo, $b, 'Booking hold expired', "Your Tribe booking {$b['code']} was released because payment was not completed in time.");
            }
        } catch (Throwable $e) {
            tribeRollback($pdo);
            error_log('tribeExpireHolds: ' . $e->getMessage());
        }
    }
}

// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------

function tribeIntIn($v, int $min, int $max): ?int {
    if ($v === null || $v === '') return null;
    if (!is_numeric($v) || (int)$v != $v) return null;
    $n = (int)$v;
    return ($n < $min || $n > $max) ? null : $n;
}

/** Can this departure take bookings right now (any kind)? Returns '' or the reason it cannot. */
function tribeBookableReason(PDO $pdo, array $dep, array $blocks): string {
    $today = tribeTodayIst();
    if ($dep['status'] !== 'PUBLISHED') return $dep['status'] === 'CLOSED' ? 'Bookings for this trip are closed.' : 'This trip is not open for booking.';
    if ($dep['start_date'] <= $today) return 'This trip has already started.';
    $close = $dep['booking_close_date'] ?: tribeDefaultCloseDate($dep['start_date']);
    if ($close < $today) return 'Bookings for this trip closed on ' . $close . '.';
    if ($dep['trip_price_per_person'] === null || (float)$dep['trip_price_per_person'] <= 0) return 'The trip price is not set yet.';
    return '';
}

/**
 * Family Booking (not in the PDF handover): only when Super Admin has switched it on. It prices rooms from the
 * hotel engine on top of the trip price, so every held room needs its room price confirmed.
 */
function tribeFamilyReason(PDO $pdo, array $dep, array $blocks): string {
    if (!tribeFamilyEnabled($pdo)) return 'Family booking is not available. Each traveller books their own seat.';
    $r = tribeBookableReason($pdo, $dep, $blocks);
    if ($r !== '') return $r;
    if (tribeUnconfirmedBlocks($pdo, $dep, $blocks)) return 'Room prices for this trip are being confirmed. Please check back soon.';
    return '';
}

/**
 * Validates a Family Booking request and prices it. Never writes anything.
 * Returns ['ok' => bool, 'errors' => [...], 'quote' => [...]].
 */
function tribeFamilyQuote(PDO $pdo, array $dep, array $p, bool $lock = false): array {
    $errors = [];
    $blocks = tribeBlocksFor($pdo, $dep['id'], $lock);
    $reason = tribeFamilyReason($pdo, $dep, $blocks);
    if ($reason !== '') return ['ok' => false, 'errors' => [$reason]];

    $adults = tribeIntIn($p['adults'] ?? null, 1, TRIBE_MAX_ADULTS_PER_BOOKING);
    if ($adults === null) $errors[] = 'Enter the number of adults (1 to ' . TRIBE_MAX_ADULTS_PER_BOOKING . ').';
    $children = tribeIntIn($p['children'] ?? 0, 0, 20);
    if ($children === null) $errors[] = 'Children must be a whole number.';
    elseif ($children > 0 && !TRIBE_CHILDREN_ENABLED) $errors[] = 'Children (5-11 years) cannot be booked online yet. Please contact our helpline.';
    $infants = tribeIntIn($p['infants'] ?? 0, 0, 20);
    if ($infants === null) $errors[] = 'Infants must be a whole number.';
    elseif ($adults !== null && $infants > $adults) $errors[] = 'Each infant must travel with an adult (at most one infant per adult).';

    // Requested rooms
    $reqLines = [];
    $rawRooms = $p['rooms'] ?? [];
    if (!is_array($rawRooms) || !$rawRooms) $errors[] = 'Choose at least one room.';
    else {
        if (count($rawRooms) > TRIBE_MAX_ROOM_LINES) $errors[] = 'Too many room types selected.';
        foreach ($rawRooms as $r) {
            $rtId = trim((string)($r['room_type_id'] ?? ''));
            $qty = tribeIntIn($r['quantity'] ?? null, 0, 50);
            if ($rtId === '' || $qty === null) { $errors[] = 'Each room choice needs a room type and a whole-number quantity.'; continue; }
            if ($qty === 0) continue;
            $reqLines[$rtId] = ($reqLines[$rtId] ?? 0) + $qty;
        }
        if (!$reqLines && !$errors) $errors[] = 'Choose at least one room.';
    }
    if ($errors) return ['ok' => false, 'errors' => $errors];

    // Room types must be held for this departure, with enough rooms left
    $blockByType = [];
    foreach ($blocks as $b) if ($b['status'] === 'ACTIVE' && (int)$b['rooms_blocked'] > 0) $blockByType[$b['room_type_id']] = $b;
    $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ? AND hotel_id = ?');
    $rooms = []; // one entry per physical room
    $totalRooms = 0;
    foreach ($reqLines as $rtId => $qty) {
        if (!isset($blockByType[$rtId])) { $errors[] = 'One of the chosen room types is not available on this trip.'; continue; }
        $rtSt->execute([$rtId, $dep['hotel_id']]);
        $rt = $rtSt->fetch(PDO::FETCH_ASSOC);
        if (!$rt) { $errors[] = 'One of the chosen room types is not available on this trip.'; continue; }
        $left = (int)$blockByType[$rtId]['rooms_blocked'] - tribeActiveAllocations($pdo, $blockByType[$rtId]['id'], $lock);
        if ($qty > $left) { $errors[] = $left > 0 ? "Only $left {$rt['name']} room(s) left on this trip." : "{$rt['name']} is sold out on this trip."; continue; }
        $maxA = max(1, (int)$rt['max_adults']);
        $base = max(1, min((int)($rt['base_occupancy'] ?: 2), $maxA));
        for ($i = 0; $i < $qty; $i++) {
            $rooms[] = ['room_type_id' => $rtId, 'room_type_name' => $rt['name'], 'block_id' => $blockByType[$rtId]['id'],
                'base' => $base, 'max' => $maxA, 'extra' => (float)$rt['extra_adult_charge'], 'adults' => 0, 'infants' => 0];
        }
        $totalRooms += $qty;
    }
    if ($errors) return ['ok' => false, 'errors' => $errors];

    // Capacity: every room needs an adult; adults per room up to the hotel's max adults (infants do not count)
    $capacity = array_sum(array_column($rooms, 'max'));
    if ($totalRooms > $adults) $errors[] = "You chose $totalRooms rooms for $adults adult(s). Each room needs at least one adult.";
    if ($adults > $capacity) $errors[] = "These rooms sleep at most $capacity adult(s). Add another room for $adults adults.";
    if ($errors) return ['ok' => false, 'errors' => $errors];

    // Seats
    $people = $adults + $children + $infants;
    if ($dep['max_travellers'] !== null && $dep['max_travellers'] !== '') {
        $left = (int)$dep['max_travellers'] - tribeSeatsTaken($pdo, $dep['id']);
        if ($people > $left) return ['ok' => false, 'errors' => [$left > 0 ? "Only $left traveller place(s) left on this trip." : 'This trip is full.']];
    }

    // Spread the family across the rooms: 1 adult each, then up to standard occupancy, then extra places (cheapest first)
    $rem = $adults;
    foreach ($rooms as &$r) { $r['adults'] = 1; $rem--; }
    unset($r);
    while ($rem > 0) {
        $moved = false;
        foreach ($rooms as &$r) { if ($rem > 0 && $r['adults'] < $r['base']) { $r['adults']++; $rem--; $moved = true; } }
        unset($r);
        if (!$moved) break;
    }
    if ($rem > 0) {
        $order = array_keys($rooms);
        usort($order, fn($a, $b) => $rooms[$a]['extra'] <=> $rooms[$b]['extra']);
        while ($rem > 0) {
            $moved = false;
            foreach ($order as $k) { if ($rem > 0 && $rooms[$k]['adults'] < $rooms[$k]['max']) { $rooms[$k]['adults']++; $rem--; $moved = true; } }
            if (!$moved) break;
        }
    }
    $remInf = $infants;
    while ($remInf > 0) {
        foreach ($rooms as &$r) { if ($remInf > 0 && $r['infants'] < $r['adults']) { $r['infants']++; $remInf--; } }
        unset($r);
    }

    // Room cost from the hotel engine, one line per room type with the adults placed in those rooms
    $lines = [];
    foreach ($rooms as $r) {
        if (!isset($lines[$r['room_type_id']])) $lines[$r['room_type_id']] = ['room_type_id' => $r['room_type_id'], 'quantity' => 0, 'adults' => 0];
        $lines[$r['room_type_id']]['quantity']++;
        $lines[$r['room_type_id']]['adults'] += $r['adults'];
    }
    try {
        $roomCost = tribeEngineRoomCost($pdo, $dep, array_values($lines));
    } catch (Throwable $e) {
        error_log('tribeFamilyQuote engine: ' . $e->getMessage());
        return ['ok' => false, 'errors' => ['The room price could not be calculated. Please try again or contact us.']];
    }

    $tripPrice = round((float)$dep['trip_price_per_person'], 2);
    $tripTotal = round($tripPrice * $adults, 2);
    $grand = round($tripTotal + $roomCost['room_cost'], 2);
    return ['ok' => true, 'errors' => [], 'quote' => [
        'departure_id' => $dep['id'],
        'nights' => tribeNights($dep['start_date'], $dep['end_date']),
        'adults' => $adults, 'children' => $children, 'infants' => $infants, 'travellers' => $people,
        'trip' => ['price_per_adult' => $tripPrice, 'adults' => $adults, 'infants_free' => $infants, 'total' => $tripTotal],
        'rooms' => array_map(fn($r) => ['room_type_id' => $r['room_type_id'], 'room_type_name' => $r['room_type_name'], 'block_id' => $r['block_id'], 'adults' => $r['adults'], 'infants' => $r['infants']], $rooms),
        'room_cost' => $roomCost,
        'total' => $grand,
        'currency' => 'INR',
        'notes' => ['Prices include taxes.', 'Infants under 5 travel free and share a bed.', 'Full payment is required within ' . TRIBE_HOLD_HOURS . ' hours of booking.'],
    ]];
}

/**
 * What a customer may see of a quote: rooms before GST, GST and totals. The WOW GOA markup and the hotel's
 * raw nightly subtotals stay internal (kept in the stored snapshot and in the staff view only).
 */
function tribeCustomerQuote(array $q): array {
    unset($q['room']['block_id']);
    if (!isset($q['room_cost'])) { // Stranger Trips seat quote: package (+ upgrade) only, no hotel cost inside
        foreach ($q['rooms'] ?? [] as $i => $r) unset($q['rooms'][$i]['block_id']);
        return $q;
    }
    $rc = $q['room_cost'] ?? [];
    $q['room_cost'] = [
        'room_total_before_gst' => $rc['room_total_with_markup'] ?? null,
        'gst' => $rc['gst'] ?? null,
        'gst_rate_effective' => $rc['gst_rate_effective'] ?? null,
        'room_cost' => $rc['room_cost'] ?? null,
        'nights' => $rc['nights'] ?? null,
        'lines' => array_map(fn($l) => ['room_type_id' => $l['room_type_id'], 'room_type_name' => $l['room_type_name'], 'quantity' => $l['quantity'], 'adults' => $l['adults'], 'has_extra_adult' => ($l['extra_adult_charge'] ?? 0) > 0], $rc['lines'] ?? []),
    ];
    foreach ($q['rooms'] ?? [] as $i => $r) unset($q['rooms'][$i]['block_id']);
    return $q;
}

// ---------------------------------------------------------------------------
// Notifications (existing in-app notifications + existing email sender)
// ---------------------------------------------------------------------------

function tribeNotifyCustomer(PDO $pdo, array $b, string $title, string $msg): void {
    if (function_exists('createAuthoritativeNotification')) {
        try { createAuthoritativeNotification($pdo, (string)$b['customer_id'], 'customer', 'tribe_booking', $title, $msg, 'tribe_booking', (string)$b['id']); } catch (Throwable $e) {}
    }
    // Email with the booking summary; the confirmation email carries the voucher PDF (tribe_voucher.php)
    if (!empty($b['email'])) tribeSendBookingEmail($pdo, $b, $title, $msg);
}

function tribeNotifyStaff(PDO $pdo, string $title, string $msg, string $refId): void {
    if (!function_exists('createAuthoritativeNotification')) return;
    try {
        $ids = $pdo->query("SELECT id, role FROM users WHERE role IN ('admin', 'superadmin', 'super_admin') AND (status IS NULL OR status = '' OR status = 'active')")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($ids as $u) createAuthoritativeNotification($pdo, (string)$u['id'], (string)$u['role'], 'tribe_booking', $title, $msg, 'tribe_booking', $refId);
    } catch (Throwable $e) {}
}

function tribeEmail(string $to, string $subject, string $html): void {
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return;
    try {
        require_once __DIR__ . '/MailerService.php';
        if (function_exists('sendSmtpEmail')) @sendSmtpEmail($to, $subject, $html);
    } catch (Throwable $e) {
        error_log('tribeEmail: ' . $e->getMessage());
    }
}

// ---------------------------------------------------------------------------
// Output shapes
// ---------------------------------------------------------------------------

function tribeAllocationsFor(PDO $pdo, string $bookingId): array {
    $st = $pdo->prepare('SELECT a.*, r.name AS room_type_name FROM tribe_room_allocations a LEFT JOIN hotel_room_types r ON r.id = a.room_type_id WHERE a.booking_id = ? ORDER BY a.created_at, a.id');
    $st->execute([$bookingId]);
    return $st->fetchAll(PDO::FETCH_ASSOC);
}

function tribeBookingOut(PDO $pdo, array $b, bool $forStaff): array {
    $allocs = tribeAllocationsFor($pdo, $b['id']);
    $out = [
        'id' => $b['id'], 'code' => $b['code'], 'departure_id' => $b['departure_id'], 'booking_kind' => $b['booking_kind'], 'room_option' => $b['room_option'] ?? null,
        'lead_name' => $b['lead_name'], 'adults' => (int)$b['adults'], 'children' => (int)$b['children'], 'infants' => (int)$b['infants'],
        'travellers' => json_decode($b['travellers_json'] ?? '[]', true) ?: [],
        'preferences' => $b['preferences'] ?? '',
        'trip_total' => (float)$b['trip_total'], 'room_total' => (float)$b['room_total'], 'grand_total' => (float)$b['grand_total'],
        'price' => $forStaff ? (json_decode($b['price_snapshot_json'] ?? '{}', true) ?: []) : tribeCustomerQuote(json_decode($b['price_snapshot_json'] ?? '{}', true) ?: []),
        'status' => $b['status'], 'status_label' => TRIBE_BOOKING_STATUS_LABELS[$b['status']] ?? $b['status'], 'status_reason' => $b['status_reason'] ?? '',
        'hold_expires_at' => $b['hold_expires_at'], 'payment_utr' => $b['payment_utr'], 'payment_submitted_at' => $b['payment_submitted_at'],
        'payment_verified_at' => $b['payment_verified_at'],
        'can_submit_payment' => in_array($b['status'], ['HELD', 'PAYMENT_REJECTED'], true),
        'can_cancel' => in_array($b['status'], ['HELD', 'PAYMENT_REJECTED'], true),
        'rooms' => array_map(fn($a) => [
            'id' => $a['id'], 'room_type_id' => $a['room_type_id'], 'room_type_name' => $a['room_type_name'],
            'adults' => (int)$a['adults'], 'infants' => (int)$a['infants'], 'room_no' => $a['room_no'], 'status' => $a['status'],
            'unit' => $a['alloc_unit'] ?? 'ROOM', // BED = one place in a shared room (roommates are allocated by operations)
        ], $allocs),
        'gender' => $b['gender'] ?? null,
        'city' => $b['city'] ?? null,
        'share_pref' => $b['share_pref'] ?? null,
        'share_pref_label' => isset($b['share_pref']) && isset(TRIBE_SHARE_PREFS[$b['share_pref']]) ? TRIBE_SHARE_PREFS[$b['share_pref']] : null,
        'terms_version' => $b['terms_version'] ?? null,
        'created_at' => $b['created_at'],
    ];
    if ($forStaff) {
        $out['customer_id'] = $b['customer_id'];
        $out['customer_email'] = $b['customer_email'] ?? null;
        $out['phone'] = $b['phone'];
        $out['email'] = $b['email'];
        $out['payment_verified_by'] = $b['payment_verified_by'];
        $out['ref_code'] = $b['ref_code'] ?? null;
        $out['commission_amount'] = isset($b['commission_amount']) && $b['commission_amount'] !== null ? (float)$b['commission_amount'] : null;
        $out['commission_status'] = $b['commission_status'] ?? null;
        if (!empty($b['influencer_id'])) { $inf = tribeLoadInfluencer($pdo, $b['influencer_id']); $out['influencer'] = $inf ? ['name' => $inf['full_name'], 'handle' => $inf['instagram_handle']] : null; }
    }
    return $out;
}

/** First name only, for the public seat map (never the surname, phone or email). */
function tribeSeatFirstName(string $name): string {
    $parts = preg_split('/\s+/u', trim($name)) ?: [];
    $first = '';
    foreach ($parts as $w) {
        $w = trim($w, ". \t");
        if ($w === '' || in_array(mb_strtolower($w), ['mr', 'mrs', 'ms', 'miss', 'dr', 'shri', 'smt'], true)) continue;
        $first = $w;
        break;
    }
    if ($first === '') return '';
    $first = mb_substr($first, 0, 16);
    return mb_strtoupper(mb_substr($first, 0, 1)) . mb_strtolower(mb_substr($first, 1));
}

/**
 * Public "bus" seat map: one entry per seat, given in booking order (seat 1 = first booking).
 *   BOOKED   - paid and confirmed: first name + city
 *   RESERVED - booked but payment not confirmed yet: no name
 *   FREE     - can be booked now
 *   CLOSED   - within the group size but cannot be sold now (not enough rooms held, or bookings closed)
 */
function tribeSeatMapOut(PDO $pdo, array $dep, int $seatsLeft): array {
    $total = $dep['max_travellers'] !== null && $dep['max_travellers'] !== '' ? (int)$dep['max_travellers'] : 0;
    $in = implode(',', array_fill(0, count(TRIBE_ACTIVE_BOOKING_STATUSES), '?'));
    $st = $pdo->prepare("SELECT status, lead_name, city, adults, children, infants, travellers_json FROM tribe_bookings WHERE departure_id = ? AND status IN ($in) ORDER BY created_at ASC, id ASC");
    $st->execute(array_merge([$dep['id']], TRIBE_ACTIVE_BOOKING_STATUSES));
    $seats = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
        $count = (int)$b['adults'] + (int)$b['children'] + (int)$b['infants'];
        $trav = json_decode((string)($b['travellers_json'] ?? ''), true) ?: [];
        $names = is_array($trav['names'] ?? null) ? array_values($trav['names']) : [];
        $city = mb_convert_case(tribeText((string)($b['city'] ?: ($trav['city'] ?? '')), 40), MB_CASE_TITLE, 'UTF-8');
        for ($i = 0; $i < $count; $i++) {
            if ($b['status'] === 'CONFIRMED') {
                $first = tribeSeatFirstName((string)($names[$i] ?? ($i === 0 ? $b['lead_name'] : '')));
                $seats[] = ['state' => 'BOOKED', 'name' => $first !== '' ? $first : 'Traveller', 'city' => $city];
            } else {
                $seats[] = ['state' => 'RESERVED'];
            }
        }
    }
    $taken = count($seats);
    $total = max($total, $taken);
    $free = max(0, min($seatsLeft, $total - $taken));
    for ($i = 0; $i < $free; $i++) $seats[] = ['state' => 'FREE'];
    while (count($seats) < $total) $seats[] = ['state' => 'CLOSED'];
    foreach ($seats as $n => &$s) $s = ['no' => $n + 1] + $s;
    unset($s);
    return [
        'total' => $total,
        'booked' => count(array_filter($seats, fn($s) => $s['state'] === 'BOOKED')),
        'reserved' => count(array_filter($seats, fn($s) => $s['state'] === 'RESERVED')),
        'free' => $free,
        'seats' => $seats,
    ];
}

function tribePublicDepartureOut(PDO $pdo, array $dep): array {
    $hotel = tribeLoadHotel($pdo, $dep['hotel_id']);
    $blocks = tribeBlocksFor($pdo, $dep['id']);
    $stranger = tribeStrangerPublicInfo($pdo, $dep, $blocks);
    $family = tribeFamilyEnabled($pdo);
    $reason = $family ? tribeFamilyReason($pdo, $dep, $blocks) : 'Family booking is not available.';
    $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ?');
    $rooms = [];
    $fromPrice = null;
    foreach ($family ? $blocks : [] as $b) {
        if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1) continue;
        $rtSt->execute([$b['room_type_id']]);
        $rt = $rtSt->fetch(PDO::FETCH_ASSOC);
        if (!$rt) continue;
        $state = tribeBlockPriceState($pdo, $dep, $b, $rt);
        $cost = $reason === '' ? $state['live_room_cost'] : null; // prices only once every room price is confirmed
        if ($cost !== null) $fromPrice = $fromPrice === null ? $cost : min($fromPrice, $cost);
        $rooms[] = [
            'room_type_id' => $rt['id'], 'name' => $rt['name'], 'description' => $rt['description'] ?? '',
            'max_adults' => (int)$rt['max_adults'], 'standard_occupancy' => max(1, min((int)($rt['base_occupancy'] ?: 2), (int)$rt['max_adults'])),
            'extra_adult_charge_per_night' => (float)$rt['extra_adult_charge'],
            'bed_type' => $rt['bed_type'] ?? '', 'view_type' => $rt['view_type'] ?? '',
            'room_cost_for_stay' => $cost, 'priced_for_adults' => $state['priced_for_adults'],
            'rooms_left' => max(0, (int)$b['rooms_blocked'] - tribeActiveAllocations($pdo, $b['id'])),
        ];
    }
    $nights = tribeNights($dep['start_date'], $dep['end_date']);
    $roomTypes = [];
    foreach ($stranger['options'] as $o) $roomTypes[$o['label']] = true;
    $cap = !empty($dep['captain_id']) ? tribeLoadCaptain($pdo, (string)$dep['captain_id']) : null;
    $seatsLeft = tribeSeatsLeft($pdo, $dep, $blocks);
    return [
        'id' => $dep['id'], 'code' => $dep['code'], 'slug' => $dep['slug'] ?? null,
        'title' => $dep['title'], 'description' => $dep['description'] ?? '', 'image_url' => $dep['image_url'] ?? '',
        'content' => tribeContentOut($dep), // gallery, highlights, itinerary, inclusions, exclusions, pickup, policies
        'hotel_id' => $dep['hotel_id'], 'hotel_name' => $hotel['name'] ?? '', 'hotel_city' => $hotel['city'] ?? ($hotel['area'] ?? ''),
        'captain' => ($cap && ($cap['status'] ?? '') === 'APPROVED') ? ['name' => $cap['full_name'], 'handle' => $cap['instagram_handle']] : null,
        'start_date' => $dep['start_date'], 'end_date' => $dep['end_date'], 'nights' => $nights,
        'duration_label' => ($nights + 1) . 'D/' . $nights . 'N',
        'booking_close_date' => $dep['booking_close_date'] ?: tribeDefaultCloseDate($dep['start_date']),
        // True departure status (PDF §5): never "Open" unless a seat can really be booked right now
        'status_label' => $stranger['enabled'] ? 'Open for booking' : ($dep['status'] === 'CLOSED' || strpos($stranger['reason'], 'Bookings for this trip closed') === 0 ? 'Bookings closed' : ($stranger['reason'] === 'This trip is sold out.' ? 'Sold out' : 'Not open yet')),
        // PDF §5: price per person, group size, live seats, room types - never invented scarcity
        'price_per_person' => (float)$dep['trip_price_per_person'] ?: null,
        'trip_price_per_person' => (float)$dep['trip_price_per_person'] ?: null,
        'private_upgrade_price' => null, // Module A upgrade price is no longer used (room price per room type instead)
        'from_price' => $stranger['options'] ? min(array_column($stranger['options'], 'price')) : null, // cheapest seat (usually shared)
        'private_from_price' => ($pr = array_filter($stranger['options'], fn($o) => $o['room_option'] === 'PRIVATE')) ? min(array_column($pr, 'price')) : null,
        'group_size_max' => $dep['max_travellers'] !== null && $dep['max_travellers'] !== '' ? (int)$dep['max_travellers'] : null,
        'seats_left' => $seatsLeft,
        // bus seat map: first name + city of confirmed travellers only (no surname, phone or email)
        'seat_map' => tribeSeatMapOut($pdo, $dep, $stranger['enabled'] ? $seatsLeft : 0),
        'room_types' => array_keys($roomTypes),
        'bookable' => $stranger['enabled'], 'not_bookable_reason' => $stranger['reason'],
        'hold_hours' => TRIBE_HOLD_HOURS,
        'stranger' => $stranger,
        // Family Booking (off unless Super Admin switched it on)
        'family' => ['enabled' => $family && $reason === '', 'reason' => $reason, 'room_cost_from' => $fromPrice, 'children_enabled' => TRIBE_CHILDREN_ENABLED],
        'children_enabled' => TRIBE_CHILDREN_ENABLED,
        'rooms' => $rooms,
    ];
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Ownership fix: Tribe bookings belong to the customer's VERIFIED email (the email the OTP code was sent to).
 * The customer login id is not stable (after any normal booking it becomes that booking's id), so it is only
 * kept for bookings saved before this fix.
 */
function tribeFamilyEnsureOwnerColumn(PDO $pdo): void {
    // tribe_bookings may not exist yet on the very first run; it is created right after by tribeFamilyEnsureSchema
    try { $pdo->query('SELECT 1 FROM tribe_bookings LIMIT 1'); } catch (Throwable $e) { return; }
    if (!tribeColumnExists($pdo, 'tribe_bookings', 'customer_email')) {
        $pdo->exec('ALTER TABLE tribe_bookings ADD COLUMN customer_email VARCHAR(190) DEFAULT NULL');
    }
    if (tribeIsSqlite($pdo)) $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_bk_email ON tribe_bookings (customer_email)');
    else {
        $st = $pdo->query("SHOW INDEX FROM tribe_bookings WHERE Key_name = 'idx_tribe_bk_email'");
        if (!$st->fetch()) $pdo->exec('CREATE INDEX idx_tribe_bk_email ON tribe_bookings (customer_email)');
    }
}

/** The signed-in customer's verified email (lower case), or '' if the sign-in carries none. */
function tribeCustomerEmail(array $actor): string {
    foreach ([$actor['email'] ?? '', $actor['username'] ?? ''] as $e) {
        $e = strtolower(trim((string)$e));
        if ($e !== '' && filter_var($e, FILTER_VALIDATE_EMAIL)) return $e;
    }
    return '';
}

function tribeRequireCustomer(PDO $pdo): array {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) tribeFail('Please sign in with your mobile number and email to continue.', 401);
    if (strtolower((string)($actor['role'] ?? '')) !== 'customer') tribeFail('Please sign in with a customer account to book a Tribe trip.', 403);
    $actor['tribe_email'] = tribeCustomerEmail($actor);
    if ($actor['tribe_email'] === '') tribeFail('Please sign in again with your email address to continue.', 401);
    return $actor;
}

/** SQL condition + params: bookings owned by this customer (verified email, or the old login id for older rows). */
function tribeOwnerWhere(array $actor, string $alias = ''): array {
    $a = $alias !== '' ? $alias . '.' : '';
    return ["({$a}customer_email = ? OR (COALESCE({$a}customer_email, '') = '' AND {$a}customer_id = ?))", [$actor['tribe_email'], (string)$actor['id']]];
}

/** Contact phone: Indian mobile (+91 and 10 digits starting 6-9) or an international number in +country format. */
function tribeNormalizePhone($v): ?string {
    $raw = trim((string)$v);
    $d = preg_replace('/\D/', '', $raw);
    if (strlen($d) === 12 && strpos($d, '91') === 0) $d = substr($d, 2);
    elseif (strlen($d) === 11 && $d[0] === '0') $d = substr($d, 1);
    if (preg_match('/^[6-9]\d{9}$/', $d)) return '+91' . $d;
    if (strpos($raw, '+') === 0 && strpos($raw, '+91') !== 0) {
        $all = preg_replace('/\D/', '', $raw);
        if (strlen($all) >= 8 && strlen($all) <= 15) return '+' . $all;
    }
    return null;
}

function tribeFindPublishedDeparture(PDO $pdo, array $p, bool $lock = false): array {
    $key = trim((string)($p['departure_id'] ?? ($p['code'] ?? '')));
    if ($key === '') tribeFail('Trip not found.', 404);
    $st = $pdo->prepare('SELECT * FROM tribe_departures WHERE (id = ? OR code = ? OR slug = ?)' . ($lock ? tribeLock($pdo) : ''));
    $st->execute([$key, strtoupper($key), strtolower($key)]); // codes are TRB-######; web addresses (slugs) are lower case
    $dep = $st->fetch(PDO::FETCH_ASSOC);
    if (!$dep || !in_array($dep['status'], ['PUBLISHED', 'CLOSED'], true)) tribeFail('Trip not found.', 404);
    return $dep;
}

/** Split a JSON array, comma-separated string, or PHP array into unique trimmed strings. */
function tribeParsePublicList($raw): array {
    $items = [];
    if (is_array($raw)) {
        $items = $raw;
    } elseif (is_string($raw) && trim($raw) !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) $items = $decoded;
        else $items = preg_split('/\s*,\s*|\r\n|\r|\n/', trim($raw)) ?: [];
    }
    $out = [];
    foreach ($items as $item) {
        if (is_array($item)) $item = $item['url'] ?? ($item['src'] ?? ($item['image'] ?? ($item['name'] ?? ($item['label'] ?? ''))));
        if (!is_scalar($item)) continue;
        $val = trim((string)$item);
        if ($val !== '' && !in_array($val, $out, true)) $out[] = $val;
    }
    return $out;
}

/** Format 24-hour/clock string cleanly (e.g. 14:00 -> 02:00 PM) for customer display. */
function tribeHotelClock(?string $raw): string {
    $v = trim((string)$raw);
    if ($v === '') return '';
    $ts = strtotime('2000-01-01 ' . $v);
    return $ts ? date('h:i A', $ts) : $v;
}

/** Public-only property details, amenities, nearby highlights, and trip-room specs for a departure hotel. */
function tribePublicHotelOut(PDO $pdo, array $dep): array {
    $st = $pdo->prepare('SELECT * FROM hotels WHERE id = ? LIMIT 1');
    $st->execute([$dep['hotel_id']]);
    $h = $st->fetch(PDO::FETCH_ASSOC);
    if (!$h) tribeFail('Hotel details are not available yet.', 404);

    $images = array_values(array_unique(array_merge(
        tribeParsePublicList($h['images_json'] ?? ''),
        tribeParsePublicList($h['image'] ?? '')
    )));
    $amenities = array_values(array_unique(array_merge(
        tribeParsePublicList($h['amenities'] ?? ''),
        tribeParsePublicList($h['facilities_json'] ?? '')
    )));

    $addrParts = [];
    foreach (['address', 'location', 'area', 'city', 'state'] as $k) {
        $v = trim((string)($h[$k] ?? ''));
        if ($v !== '' && stripos(implode(', ', $addrParts), $v) === false) $addrParts[] = $v;
    }
    $pin = trim((string)($h['pincode'] ?? ''));
    if ($pin !== '' && stripos(implode(', ', $addrParts), $pin) === false) $addrParts[] = $pin;

    $policies = [];
    if (!empty($h['policies_json']) && is_file(__DIR__ . '/VoucherData.php')) {
        try {
            require_once __DIR__ . '/VoucherData.php';
            if (function_exists('voucherVendorHotelPolicies')) {
                [$policies] = voucherVendorHotelPolicies((string)$h['policies_json']);
            }
        } catch (Throwable $e) {
            $policies = [];
        }
    }

    $nearby = [];
    if (is_file(__DIR__ . '/hotel_destinations.php')) {
        try {
            require_once __DIR__ . '/hotel_destinations.php';
            $destRows = HotelDestinationsService::getApprovedDestinationsForHotel($pdo, (string)$h['id']);
            foreach ($destRows as $d) {
                $nearby[] = [
                    'id' => $d['id'] ?? '',
                    'name' => $d['destination_name'] ?? '',
                    'category' => $d['destination_category'] ?? '',
                    'distance_value' => $d['distance_value'] ?? null,
                    'distance_unit' => $d['distance_unit'] ?? '',
                    'travel_mode' => $d['travel_mode'] ?? '',
                    'walking_time_minutes' => isset($d['walking_time_minutes']) ? (int)$d['walking_time_minutes'] : null,
                    'driving_time_minutes' => isset($d['driving_time_minutes']) ? (int)$d['driving_time_minutes'] : null,
                    'description' => $d['description'] ?? '',
                    'image' => $d['image'] ?? '',
                ];
            }
        } catch (Throwable $e) {}
    }

    $blocks = tribeBlocksFor($pdo, $dep['id']);
    $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ? LIMIT 1');
    $rooms = [];
    $seenRt = [];
    foreach ($blocks as $b) {
        if (($b['status'] ?? '') !== 'ACTIVE' || (int)($b['rooms_blocked'] ?? 0) < 1) continue;
        $rtId = (string)$b['room_type_id'];
        $rtSt->execute([$rtId]);
        $rt = $rtSt->fetch(PDO::FETCH_ASSOC);
        if (!$rt) continue;
        $modeLabel = (($b['room_use'] ?? '') === 'SHARED' && !empty($b['share_size']))
            ? "Shared (same gender, up to {$b['share_size']} travellers)"
            : ((($b['room_use'] ?? '') === 'PRIVATE') ? 'Private room' : '');
        if (isset($seenRt[$rtId])) {
            if ($modeLabel !== '' && !in_array($modeLabel, $rooms[$seenRt[$rtId]]['stay_modes'], true)) {
                $rooms[$seenRt[$rtId]]['stay_modes'][] = $modeLabel;
            }
            continue;
        }
        $rtImgs = tribeParsePublicList($rt['images_json'] ?? '');
        if (!$rtImgs && $images) $rtImgs = array_slice($images, 0, 2);
        $seenRt[$rtId] = count($rooms);
        $rooms[] = [
            'id' => $rt['id'],
            'name' => $rt['name'] ?? '',
            'description' => trim((string)($rt['description'] ?? '')),
            'bed_type' => trim((string)($rt['bed_type'] ?? '')),
            'room_size' => !empty($rt['room_size']) ? (int)$rt['room_size'] : null,
            'room_size_unit' => trim((string)($rt['room_size_unit'] ?? 'sqft')) ?: 'sqft',
            'view_type' => trim((string)($rt['view_type'] ?? '')),
            'max_adults' => !empty($rt['max_adults']) ? (int)$rt['max_adults'] : null,
            'max_occupancy' => !empty($rt['max_occupancy']) ? (int)$rt['max_occupancy'] : null,
            'images' => $rtImgs,
            'amenities' => tribeParsePublicList($rt['amenities_json'] ?? ''),
            'stay_modes' => $modeLabel !== '' ? [$modeLabel] : [],
        ];
    }

    $reviews = [];
    $reviewsSummary = null;
    try {
        $revSt = $pdo->prepare("SELECT id, guest_name, rating, cleanliness, service, location_rating, comment, reply, replied_at, created_at FROM hotel_reviews WHERE hotel_id = ? AND (status = 'Approved' OR status IS NULL OR status = '') ORDER BY created_at DESC LIMIT 20");
        $revSt->execute([$h['id']]);
        $reviews = $revSt->fetchAll(PDO::FETCH_ASSOC) ?: [];
        $rc = count($reviews);
        if ($rc > 0) {
            $sr = $sc = $ss = $sl = 0.0;
            foreach ($reviews as $rv) {
                $sr += (float)($rv['rating'] ?: 5);
                $sc += (float)($rv['cleanliness'] ?: 5);
                $ss += (float)($rv['service'] ?: 5);
                $sl += (float)($rv['location_rating'] ?: 5);
            }
            $overall = round($sr / $rc, 1);
            $reviewsSummary = [
                'overall_rating' => $overall,
                'total_reviews' => $rc,
                'cleanliness' => round($sc / $rc, 1),
                'service' => round($ss / $rc, 1),
                'location' => round($sl / $rc, 1),
                'label' => $overall >= 4.5 ? 'Exceptional' : ($overall >= 4.0 ? 'Very Good' : 'Good'),
            ];
        }
    } catch (Throwable $e) {}

    return [
        'id' => $h['id'],
        'name' => $h['name'] ?? '',
        'property_type' => trim((string)($h['property_type'] ?? '')),
        'stars' => isset($h['stars']) && $h['stars'] !== '' ? max(0, min(5, (int)$h['stars'])) : null,
        'rating' => isset($h['rating']) && $h['rating'] !== '' ? round((float)$h['rating'], 1) : null,
        'badge' => trim((string)($h['badge'] ?? '')),
        'area' => trim((string)($h['area'] ?? '')),
        'location' => trim((string)($h['location'] ?? '')),
        'city' => trim((string)($h['city'] ?? '')),
        'state' => trim((string)($h['state'] ?? '')),
        'pincode' => $pin,
        'address' => implode(', ', $addrParts),
        'description' => trim((string)($h['description'] ?? '')),
        'images' => $images,
        'amenities' => $amenities,
        'checkin_time' => tribeHotelClock($h['checkin_time'] ?? ''),
        'checkout_time' => tribeHotelClock($h['checkout_time'] ?? ''),
        'policies' => $policies,
        'nearby_destinations' => $nearby,
        'rooms' => $rooms,
        'reviews_summary' => $reviewsSummary,
        'reviews' => $reviews,
    ];
}

/** Public and customer actions of Module 2. Admin actions are in tribeFamilyAdminAction(). */
function tribeFamilyPublicAction(PDO $pdo, string $action, array $p): void {
    switch ($action) {
        case 'tribe_public_list': {
            $today = tribeTodayIst();
            $st = $pdo->prepare("SELECT * FROM tribe_departures WHERE status = 'PUBLISHED' AND start_date > ? ORDER BY start_date ASC");
            $st->execute([$today]);
            $out = [];
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $d) {
                $o = tribePublicDepartureOut($pdo, $d);
                unset($o['rooms'], $o['seat_map']); // names are shown on the trip page only
                $o['content'] = ['gallery' => array_slice($o['content']['gallery'], 0, 1), 'highlights' => array_slice($o['content']['highlights'], 0, 3)]; // list cards only need the cover
                $out[] = $o;
            }
            tribeJson(['success' => true, 'departures' => $out]);
        }
        case 'tribe_public_get': {
            $dep = tribeFindPublishedDeparture($pdo, $p);
            tribeJson(['success' => true, 'departure' => tribePublicDepartureOut($pdo, $dep)]);
        }
        case 'tribe_public_hotel': {
            $dep = tribeFindPublishedDeparture($pdo, $p);
            tribeJson(['success' => true, 'hotel' => tribePublicHotelOut($pdo, $dep)]);
        }
        case 'tribe_family_quote': {
            $dep = tribeFindPublishedDeparture($pdo, $p);
            $q = tribeFamilyQuote($pdo, $dep, $p);
            tribeJson($q['ok'] ? ['success' => true, 'quote' => tribeCustomerQuote($q['quote'])] : ['success' => false, 'errors' => $q['errors'], 'error' => implode(' ', $q['errors'])], $q['ok'] ? 200 : 400);
        }
        case 'tribe_family_book': tribeActFamilyBook($pdo, $p); break;
        case 'tribe_my_bookings': {
            $actor = tribeRequireCustomer($pdo);
            [$own, $ownParams] = tribeOwnerWhere($actor, 'b');
            $st = $pdo->prepare("SELECT b.*, d.title AS dep_title, d.start_date AS dep_start, d.end_date AS dep_end, d.code AS dep_code, d.slug AS dep_slug, d.captain_id AS dep_captain_id FROM tribe_bookings b JOIN tribe_departures d ON d.id = b.departure_id WHERE $own ORDER BY b.created_at DESC");
            $st->execute($ownParams);
            $out = [];
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
                $o = tribeBookingOut($pdo, $b, false);
                $cap = !empty($b['dep_captain_id']) ? tribeLoadCaptain($pdo, (string)$b['dep_captain_id']) : null;
                $o['departure'] = [
                    'title' => $b['dep_title'], 'start_date' => $b['dep_start'], 'end_date' => $b['dep_end'],
                    'code' => $b['dep_code'], 'slug' => $b['dep_slug'],
                    'captain' => ($cap && ($cap['status'] ?? '') === 'APPROVED') ? [
                        'name' => $cap['full_name'],
                        'handle' => $cap['instagram_handle'],
                        'phone' => ($b['status'] === 'CONFIRMED') ? $cap['phone'] : null,
                    ] : null,
                ];
                $out[] = $o;
            }
            tribeJson(['success' => true, 'bookings' => $out, 'hold_hours' => TRIBE_HOLD_HOURS]);
        }
        case 'tribe_submit_payment': tribeActSubmitPayment($pdo, $p); break;
        case 'tribe_cancel_my_booking': tribeActCustomerCancel($pdo, $p); break;
        case 'tribe_payment_details': tribeJson(['success' => true, 'methods' => tribePaymentMethods($pdo), 'hold_hours' => TRIBE_HOLD_HOURS]);
    }
}

/**
 * WOW GOA's existing payment details (Super Admin -> Payment Gateways), limited to the fields a customer needs
 * to pay by UPI or bank transfer. Nothing else from the gateway configuration is sent.
 */
function tribePaymentMethods(PDO $pdo): array {
    $out = [];
    try {
        $rows = $pdo->query("SELECT name, type, config_json, instructions FROM payment_gateways WHERE is_active = 1 AND type IN ('upi', 'bank_transfer')")->fetchAll(PDO::FETCH_ASSOC);
    } catch (Throwable $e) { return []; }
    $allowed = ['upi' => ['upi_id', 'payee_name', 'qr_url'], 'bank_transfer' => ['account_name', 'bank_name', 'account_number', 'ifsc', 'branch']];
    foreach ($rows as $r) {
        $cfg = json_decode((string)$r['config_json'], true) ?: [];
        $fields = [];
        foreach ($allowed[$r['type']] as $k) if (isset($cfg[$k]) && is_scalar($cfg[$k]) && trim((string)$cfg[$k]) !== '') $fields[$k] = (string)$cfg[$k];
        if ($fields) $out[] = ['type' => $r['type'], 'name' => $r['name'], 'fields' => $fields, 'instructions' => (string)($r['instructions'] ?? '')];
    }
    return $out;
}

function tribeActFamilyBook(PDO $pdo, array $p): void {
    $actor = tribeRequireCustomer($pdo);
    $lead = tribeText($p['lead_name'] ?? '', 120);
    if (mb_strlen($lead) < 2) tribeFail('Enter the lead traveller\'s full name.');
    $contactPhone = tribeNormalizePhone($p['contact_phone'] ?? '');
    if ($contactPhone === null) tribeFail('Enter a contact mobile number (10-digit Indian mobile, or an international number starting with +).');
    $email = trim((string)($p['email'] ?? ''));
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) tribeFail('Enter a valid email address, or leave it empty.');
    if (empty($p['accept_terms'])) tribeFail('Please accept the booking terms to continue.');
    $names = [];
    foreach (is_array($p['traveller_names'] ?? null) ? $p['traveller_names'] : [] as $n) {
        $n = tribeText($n, 120);
        if ($n !== '') $names[] = $n;
    }
    if (count($names) > TRIBE_MAX_ADULTS_PER_BOOKING) tribeFail('Too many traveller names.');
    $prefs = tribeText($p['preferences'] ?? '', 1000);
    $idem = trim((string)($p['idempotency_key'] ?? ''));
    if ($idem !== '' && !preg_match('/^[A-Za-z0-9_-]{8,64}$/', $idem)) tribeFail('Invalid request key.');

    // Same request sent twice (double click, network retry): return the booking already made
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
        $q = tribeFamilyQuote($pdo, $dep, $p, true); // re-checked and re-priced inside the transaction
        if (!$q['ok']) { tribeRollback($pdo); tribeFail(implode(' ', $q['errors']), 409, ['errors' => $q['errors']]); }
        $quote = $q['quote'];
        // If the customer saw a total, it must still be the total (prices may have changed since)
        if (isset($p['expected_total']) && $p['expected_total'] !== '' && abs((float)$p['expected_total'] - $quote['total']) > 0.009) {
            tribeRollback($pdo);
            tribeFail('The price has changed since you saw it. Please review the new total.', 409, ['quote' => tribeCustomerQuote($quote)]);
        }

        $now = tribeNowUtc();
        $id = tribeId('tbk');
        $code = tribeNewBookingCode($pdo);
        $travellers = ['lead' => $lead, 'names' => $names, 'adults' => $quote['adults'], 'infants' => $quote['infants']];
        $pdo->prepare('INSERT INTO tribe_bookings (id, code, departure_id, booking_kind, customer_id, customer_email, lead_name, phone, email, adults, children, infants, travellers_json, preferences, trip_total, room_total, grand_total, price_snapshot_json, status, hold_expires_at, terms_accepted_at, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$id, $code, $dep['id'], 'FAMILY', $actor['id'], $actor['tribe_email'], $lead, $contactPhone, $email !== '' ? $email : $actor['tribe_email'],
                $quote['adults'], $quote['children'], $quote['infants'], json_encode($travellers), $prefs,
                $quote['trip']['total'], $quote['room_cost']['room_cost'], $quote['total'], json_encode($quote), 'HELD',
                gmdate('Y-m-d H:i:s', time() + TRIBE_HOLD_HOURS * 3600), $now, $idem !== '' ? $idem : null, $now, $now]);
        $ins = $pdo->prepare('INSERT INTO tribe_room_allocations (id, booking_id, departure_id, block_id, room_type_id, adults, children, infants, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)');
        foreach ($quote['rooms'] as $r) {
            $ins->execute([tribeId('tal'), $id, $dep['id'], $r['block_id'], $r['room_type_id'], $r['adults'], $r['infants'], 'HELD', $now, $now]);
        }
        tribeAttachReferral($pdo, $id, $p['ref_code'] ?? '', $actor['tribe_email']); // booked through an influencer's link
        // Final guard: no block may end up with more rooms given out than it holds
        foreach (array_unique(array_column($quote['rooms'], 'block_id')) as $bid) {
            $st = $pdo->prepare('SELECT rooms_blocked FROM tribe_room_blocks WHERE id = ?');
            $st->execute([$bid]);
            if (tribeActiveAllocations($pdo, $bid) > (int)$st->fetchColumn()) {
                tribeRollback($pdo);
                tribeFail('Those rooms were just taken by another booking. Please choose again.', 409);
            }
        }
        tribeAudit($pdo, $dep['id'], 'booking', $id, 'BOOKING_HELD', ['code' => $code, 'adults' => $quote['adults'], 'infants' => $quote['infants'], 'rooms' => count($quote['rooms']), 'total' => $quote['total']], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) {
            if (stripos($e->getMessage(), 'unique') !== false || $e->getCode() === '23000') tribeFail('This booking was already submitted.', 409);
            error_log('tribe_family_book: ' . $e->getMessage());
            tribeFail('Could not save your booking. Please try again.', 500);
        }
        throw $e;
    }
    $row = tribeLoadBooking($pdo, $id);
    tribeNotifyCustomer($pdo, $row, 'Tribe booking held - complete payment', "Your rooms for {$dep['title']} are held for " . TRIBE_HOLD_HOURS . " hours. Booking {$code}, total INR " . number_format($row['grand_total'], 2) . '. Pay by UPI / bank transfer and submit the UTR in your Tribe bookings.');
    tribeNotifyStaff($pdo, 'New Tribe family booking ' . $code, "{$lead}: {$row['adults']} adult(s), {$row['infants']} infant(s) on {$dep['title']} - awaiting payment.", $id);
    tribeJson(['success' => true, 'booking' => tribeBookingOut($pdo, $row, false)]);
}

function tribeNewBookingCode(PDO $pdo): string {
    $chk = $pdo->prepare('SELECT COUNT(*) FROM tribe_bookings WHERE code = ?');
    for ($i = 0; $i < 20; $i++) {
        $code = 'TBK-' . random_int(100000, 999999);
        $chk->execute([$code]);
        if ((int)$chk->fetchColumn() === 0) return $code;
    }
    throw new Exception('Could not create a booking code.');
}

function tribeLoadBooking(PDO $pdo, string $id, bool $lock = false): ?array {
    $st = $pdo->prepare('SELECT * FROM tribe_bookings WHERE id = ?' . ($lock ? tribeLock($pdo) : ''));
    $st->execute([$id]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    return $r ?: null;
}

/** The customer's own booking, or a 404 (never reveals that someone else's booking exists). */
function tribeOwnBooking(PDO $pdo, array $actor, string $id, bool $lock = false): array {
    $b = tribeLoadBooking($pdo, $id, $lock);
    $email = (string)($b['customer_email'] ?? '');
    // Owner = same verified email; bookings saved before the ownership fix fall back to the old login id
    $owns = $b && ($email !== '' ? $email === ($actor['tribe_email'] ?? '') : $b['customer_id'] === $actor['id']);
    if (!$owns) tribeFail('Booking not found.', 404);
    return $b;
}

function tribeActSubmitPayment(PDO $pdo, array $p): void {
    $actor = tribeRequireCustomer($pdo);
    $utr = strtoupper(preg_replace('/\s+/', '', (string)($p['utr'] ?? '')));
    if (!preg_match('/^[A-Z0-9]{6,40}$/', $utr)) tribeFail('Enter the UTR / transaction reference from your payment (6 to 40 letters or numbers).');
    tribeBegin($pdo);
    try {
        $b = tribeOwnBooking($pdo, $actor, (string)($p['booking_id'] ?? ''), true);
        if (!in_array($b['status'], ['HELD', 'PAYMENT_REJECTED'], true)) { tribeRollback($pdo); tribeFail('Payment cannot be submitted for this booking (' . (TRIBE_BOOKING_STATUS_LABELS[$b['status']] ?? $b['status']) . ').'); }
        if ($b['hold_expires_at'] && $b['hold_expires_at'] < tribeNowUtc()) { tribeRollback($pdo); tribeFail('The hold on this booking has expired. Please book again.'); }
        $dup = $pdo->prepare("SELECT COUNT(*) FROM tribe_bookings WHERE payment_utr = ? AND id <> ? AND status IN ('PAYMENT_SUBMITTED', 'CONFIRMED')");
        $dup->execute([$utr, $b['id']]);
        if ((int)$dup->fetchColumn() > 0) { tribeRollback($pdo); tribeFail('This UTR has already been used for another booking.'); }
        $now = tribeNowUtc();
        $pdo->prepare("UPDATE tribe_bookings SET status = 'PAYMENT_SUBMITTED', payment_utr = ?, payment_submitted_at = ?, status_reason = NULL, updated_at = ? WHERE id = ?")->execute([$utr, $now, $now, $b['id']]);
        tribeAudit($pdo, $b['departure_id'], 'booking', $b['id'], 'PAYMENT_SUBMITTED', ['code' => $b['code'], 'utr' => $utr], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) { error_log('tribe_submit_payment: ' . $e->getMessage()); tribeFail('Could not save the payment reference. Please try again.', 500); }
        throw $e;
    }
    $row = tribeLoadBooking($pdo, $b['id']);
    tribeNotifyStaff($pdo, 'Tribe payment to verify: ' . $row['code'], "UTR {$utr} for INR " . number_format($row['grand_total'], 2) . " ({$row['lead_name']}).", $row['id']);
    tribeNotifyCustomer($pdo, $row, 'Payment received - being verified', "We received your payment reference (UTR {$utr}). Our team is verifying it; you will get your confirmation and voucher by email as soon as it is approved.");
    tribeJson(['success' => true, 'booking' => tribeBookingOut($pdo, $row, false), 'message' => 'Thank you. We will verify your payment and confirm your booking.']);
}

function tribeActCustomerCancel(PDO $pdo, array $p): void {
    $actor = tribeRequireCustomer($pdo);
    tribeBegin($pdo);
    try {
        $b = tribeOwnBooking($pdo, $actor, (string)($p['booking_id'] ?? ''), true);
        if (!in_array($b['status'], ['HELD', 'PAYMENT_REJECTED'], true)) {
            tribeRollback($pdo);
            tribeFail($b['status'] === 'PAYMENT_SUBMITTED' || $b['status'] === 'CONFIRMED'
                ? 'This booking has a payment, so it cannot be cancelled online. Please contact our helpline.'
                : 'This booking cannot be cancelled.');
        }
        tribeCancelBookingRows($pdo, $b, 'Cancelled by the customer before payment.');
        tribeAudit($pdo, $b['departure_id'], 'booking', $b['id'], 'CANCELLED', ['code' => $b['code'], 'by' => 'customer'], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) { error_log('tribe_cancel_my_booking: ' . $e->getMessage()); tribeFail('Could not cancel. Please try again.', 500); }
        throw $e;
    }
    tribeJson(['success' => true, 'booking' => tribeBookingOut($pdo, tribeLoadBooking($pdo, $b['id']), false)]);
}

function tribeCancelBookingRows(PDO $pdo, array $b, string $reason): void {
    $now = tribeNowUtc();
    $pdo->prepare("UPDATE tribe_bookings SET status = 'CANCELLED', status_reason = ?, updated_at = ? WHERE id = ?")->execute([$reason, $now, $b['id']]);
    $pdo->prepare("UPDATE tribe_room_allocations SET status = 'RELEASED', updated_at = ? WHERE booking_id = ? AND status IN ('HELD', 'CONFIRMED')")->execute([$now, $b['id']]);
}

// ---------------------------------------------------------------------------
// Admin actions (Admin / Super Admin only - checked by the caller)
// ---------------------------------------------------------------------------

function tribeFamilyAdminAction(PDO $pdo, string $action, array $p, array $actor): void {
    switch ($action) {
        case 'tribe_admin_confirm_block_price': tribeActConfirmBlockPrice($pdo, $p, $actor); break;
        case 'tribe_admin_booking_decision': tribeActBookingDecision($pdo, $p, $actor); break;
        case 'tribe_admin_set_room_no': tribeActSetRoomNo($pdo, $p, $actor); break;
        case 'tribe_admin_cancel_booking': tribeActAdminCancel($pdo, $p, $actor); break;
    }
}

/** Tick or untick "Room price confirmed" for a block. The live price at this moment is saved with the tick. */
function tribeActConfirmBlockPrice(PDO $pdo, array $p, array $actor): void {
    $blockId = trim((string)($p['block_id'] ?? ''));
    $confirm = !empty($p['confirmed']);
    tribeBegin($pdo);
    try {
        $st = $pdo->prepare('SELECT * FROM tribe_room_blocks WHERE id = ?' . tribeLock($pdo));
        $st->execute([$blockId]);
        $b = $st->fetch(PDO::FETCH_ASSOC);
        if (!$b) { tribeRollback($pdo); tribeFail('Room block not found.', 404); }
        $dep = tribeLoadDeparture($pdo, $b['departure_id'], true);
        if (!$dep || $dep['status'] === 'CANCELLED') { tribeRollback($pdo); tribeFail('This departure is cancelled.'); }
        $now = tribeNowUtc();
        if ($confirm) {
            if ($b['status'] !== 'ACTIVE' || (int)$b['rooms_blocked'] < 1) { tribeRollback($pdo); tribeFail('Hold at least one room before confirming its price.'); }
            $rtSt = $pdo->prepare('SELECT * FROM hotel_room_types WHERE id = ?');
            $rtSt->execute([$b['room_type_id']]);
            $rt = $rtSt->fetch(PDO::FETCH_ASSOC);
            if (!$rt) { tribeRollback($pdo); tribeFail('Room type not found.'); }
            try { $cost = tribeOneRoomCost($pdo, $dep, $rt); }
            catch (Throwable $e) { tribeRollback($pdo); tribeFail('The room price could not be calculated: ' . $e->getMessage()); }
            if ($cost['room_cost'] <= 0) { tribeRollback($pdo); tribeFail('The hotel engine returned a zero room price. Check the hotel\'s room prices first.'); }
            $pdo->prepare('UPDATE tribe_room_blocks SET price_confirmed_at = ?, price_confirmed_by = ?, confirmed_room_cost = ?, confirmed_price_json = ?, updated_at = ? WHERE id = ?')
                ->execute([$now, $actor['id'], $cost['room_cost'], json_encode($cost), $now, $b['id']]);
            tribeAudit($pdo, $dep['id'], 'room_block', $b['id'], 'PRICE_CONFIRMED', ['room_type' => $rt['name'], 'room_cost_for_stay' => $cost['room_cost'], 'gst' => $cost['gst'], 'markup' => $cost['markup_amount']], $actor);
        } else {
            if ($dep['status'] === 'PUBLISHED') { tribeRollback($pdo); tribeFail('Close sales or move the departure back to draft before removing a price confirmation.'); }
            $pdo->prepare('UPDATE tribe_room_blocks SET price_confirmed_at = NULL, price_confirmed_by = NULL, confirmed_room_cost = NULL, confirmed_price_json = NULL, updated_at = ? WHERE id = ?')->execute([$now, $b['id']]);
            tribeAudit($pdo, $dep['id'], 'room_block', $b['id'], 'PRICE_UNCONFIRMED', ['room_type_id' => $b['room_type_id']], $actor);
        }
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) { error_log('tribe_admin_confirm_block_price: ' . $e->getMessage()); tribeFail('Could not save. Please try again.', 500); }
        throw $e;
    }
    tribeJson(array_merge(['success' => true], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $b['departure_id']))));
}

/** Approve (payment verified + rooms approved) or reject a submitted payment. */
function tribeActBookingDecision(PDO $pdo, array $p, array $actor): void {
    $decision = strtolower(trim((string)($p['decision'] ?? '')));
    $reason = tribeText($p['reason'] ?? '', 1000);
    if (!in_array($decision, ['approve', 'reject'], true)) tribeFail('Choose approve or reject.');
    if ($decision === 'reject' && mb_strlen($reason) < 3) tribeFail('Please give the reason the payment could not be verified (the customer will see it).');
    tribeBegin($pdo);
    try {
        $b = tribeLoadBooking($pdo, (string)($p['booking_id'] ?? ''), true);
        if (!$b) { tribeRollback($pdo); tribeFail('Booking not found.', 404); }
        if ($b['status'] !== 'PAYMENT_SUBMITTED') { tribeRollback($pdo); tribeFail('Only a booking with a submitted payment can be approved or rejected.'); }
        $now = tribeNowUtc();
        if ($decision === 'approve') {
            $pdo->prepare("UPDATE tribe_bookings SET status = 'CONFIRMED', payment_verified_at = ?, payment_verified_by = ?, status_reason = NULL, hold_expires_at = NULL, updated_at = ? WHERE id = ?")->execute([$now, $actor['id'], $now, $b['id']]);
            $pdo->prepare("UPDATE tribe_room_allocations SET status = 'CONFIRMED', approved_by = ?, approved_at = ?, updated_at = ? WHERE booking_id = ? AND status = 'HELD'")->execute([$actor['id'], $now, $now, $b['id']]);
            tribeAudit($pdo, $b['departure_id'], 'booking', $b['id'], 'PAYMENT_APPROVED', ['code' => $b['code'], 'utr' => $b['payment_utr'], 'amount' => (float)$b['grand_total'], 'rooms_approved' => true], $actor);
            tribeInfluencerOnConfirm($pdo, tribeLoadBooking($pdo, $b['id'])); // fixed commission if booked through an influencer link
        } else {
            // The customer gets a fresh hold window to send the correct reference
            $pdo->prepare("UPDATE tribe_bookings SET status = 'PAYMENT_REJECTED', status_reason = ?, hold_expires_at = ?, updated_at = ? WHERE id = ?")->execute([$reason, gmdate('Y-m-d H:i:s', time() + TRIBE_HOLD_HOURS * 3600), $now, $b['id']]);
            tribeAudit($pdo, $b['departure_id'], 'booking', $b['id'], 'PAYMENT_REJECTED', ['code' => $b['code'], 'utr' => $b['payment_utr'], 'reason' => $reason], $actor);
        }
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) { error_log('tribe_admin_booking_decision: ' . $e->getMessage()); tribeFail('Could not save. Please try again.', 500); }
        throw $e;
    }
    $row = tribeLoadBooking($pdo, $b['id']);
    if ($decision === 'approve') tribeNotifyCustomer($pdo, $row, 'Booking confirmed', "Your payment for {$row['code']} is verified and your booking is confirmed. Your voucher is attached - see you on the trip!");
    else tribeNotifyCustomer($pdo, $row, 'Payment not verified', "We could not verify the payment for {$row['code']}: {$reason} Please submit the correct UTR within " . TRIBE_HOLD_HOURS . ' hours.');
    tribeJson(array_merge(['success' => true], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $row['departure_id']))));
}

/** Optional hotel room number for an allocated room. One room number cannot be given to two active allocations. */
function tribeActSetRoomNo(PDO $pdo, array $p, array $actor): void {
    $roomNo = tribeText($p['room_no'] ?? '', 20);
    if ($roomNo !== '' && !preg_match('/^[A-Za-z0-9 \/-]{1,20}$/', $roomNo)) tribeFail('Room number can use letters, numbers, spaces, / and - only.');
    tribeBegin($pdo);
    try {
        $st = $pdo->prepare('SELECT * FROM tribe_room_allocations WHERE id = ?' . tribeLock($pdo));
        $st->execute([(string)($p['allocation_id'] ?? '')]);
        $a = $st->fetch(PDO::FETCH_ASSOC);
        if (!$a || !in_array($a['status'], ['HELD', 'CONFIRMED'], true)) { tribeRollback($pdo); tribeFail('Room allocation not found.', 404); }
        if ($a['status'] !== 'CONFIRMED') { tribeRollback($pdo); tribeFail('Verify and approve the payment before setting a room number.', 409); }
        // Shared beds: who shares a room is decided in the room allocation step, not here
        if (($a['alloc_unit'] ?? 'ROOM') === 'BED') { tribeRollback($pdo); tribeFail('This traveller has a place in a shared room. Roommates and room numbers are set in the room allocation step.'); }
        if ($roomNo !== '') {
            $dup = $pdo->prepare("SELECT COUNT(*) FROM tribe_room_allocations WHERE departure_id = ? AND room_no = ? AND id <> ? AND status IN ('HELD', 'CONFIRMED')");
            $dup->execute([$a['departure_id'], $roomNo, $a['id']]);
            if ((int)$dup->fetchColumn() > 0) { tribeRollback($pdo); tribeFail("Room $roomNo is already given to another booking on this departure."); }
        }
        $pdo->prepare('UPDATE tribe_room_allocations SET room_no = ?, updated_at = ? WHERE id = ?')->execute([$roomNo !== '' ? $roomNo : null, tribeNowUtc(), $a['id']]);
        tribeAudit($pdo, $a['departure_id'], 'allocation', $a['id'], 'ROOM_NO_SET', ['booking_id' => $a['booking_id'], 'room_no' => $roomNo], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) { error_log('tribe_admin_set_room_no: ' . $e->getMessage()); tribeFail('Could not save. Please try again.', 500); }
        throw $e;
    }
    tribeJson(array_merge(['success' => true], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $a['departure_id']))));
}

/** Staff cancel of an UNPAID booking (no refund involved). Paid bookings wait for the cancellation policy. */
function tribeActAdminCancel(PDO $pdo, array $p, array $actor): void {
    $reason = tribeText($p['reason'] ?? '', 1000);
    if (mb_strlen($reason) < 3) tribeFail('Please give a reason (the customer will see it).');
    tribeBegin($pdo);
    try {
        $b = tribeLoadBooking($pdo, (string)($p['booking_id'] ?? ''), true);
        if (!$b) { tribeRollback($pdo); tribeFail('Booking not found.', 404); }
        if (!in_array($b['status'], ['HELD', 'PAYMENT_REJECTED'], true)) {
            tribeRollback($pdo);
            tribeFail($b['status'] === 'PAYMENT_SUBMITTED'
                ? 'Approve or reject the submitted payment first.'
                : ($b['status'] === 'CONFIRMED' ? 'Paid bookings cannot be cancelled here until the Tribe cancellation and refund policy is approved.' : 'This booking is already closed.'));
        }
        tribeCancelBookingRows($pdo, $b, $reason);
        tribeAudit($pdo, $b['departure_id'], 'booking', $b['id'], 'CANCELLED', ['code' => $b['code'], 'by' => 'staff', 'reason' => $reason], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException) { error_log('tribe_admin_cancel_booking: ' . $e->getMessage()); tribeFail('Could not cancel. Please try again.', 500); }
        throw $e;
    }
    $row = tribeLoadBooking($pdo, $b['id']);
    tribeNotifyCustomer($pdo, $row, 'Booking cancelled', "Your unpaid Tribe booking {$row['code']} was cancelled: {$reason}");
    tribeJson(array_merge(['success' => true], tribeDepartureDetail($pdo, tribeLoadDeparture($pdo, $row['departure_id']))));
}

/** Family bookings of a departure for the admin screen (full contact details: staff only). */
function tribeAdminBookingsFor(PDO $pdo, string $departureId): array {
    $st = $pdo->prepare('SELECT * FROM tribe_bookings WHERE departure_id = ? ORDER BY created_at DESC');
    $st->execute([$departureId]);
    $out = array_map(fn($b) => tribeBookingOut($pdo, $b, true), $st->fetchAll(PDO::FETCH_ASSOC));
    // Sharers still without a same-gender roommate in each block.
    // Operations contact them: pay the other half of the room, or cancel with a refund. Nothing is charged automatically.
    $waiting = [];
    foreach (tribeBlocksFor($pdo, $departureId) as $blk) {
        $waiting += tribeSharedRoomStats(tribeBlockBeds($pdo, $blk['id']), TRIBE_SHARE_SIZE)['waiting_ids'];
    }
    foreach ($out as &$o) $o['waiting_for_roommate'] = isset($waiting[$o['id']]);
    unset($o);
    return $out;
}
