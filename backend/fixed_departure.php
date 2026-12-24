<?php
/**
 * fixed_departure.php
 * Fixed Departure packages: an Air IQ flight on a set date + a Goa hotel in three levels
 *   deluxe  = 3-star hotel
 *   premium = 4-star hotel
 *   vip     = 5-star hotel
 * Packages are made by admin and super admin. The price per person of each level is typed
 * by the admin (flight + hotel + margin), it is not a live price.
 *
 * Admin actions (admin / super admin only), POST to api.php:
 *   fd_admin_status                                   -> Air IQ set up? sample data? booking on?
 *   fd_admin_sectors                                  -> Air IQ routes (to / from Goa marked)
 *   fd_admin_dates     origin, destination            -> dates with seats
 *   fd_admin_flights   origin, destination, date      -> flights with seats and fare
 *   fd_admin_hotels    tier (deluxe|premium|vip), q, [checkin, checkout, meal, hotel_id]
 *                                                     -> Goa hotels of that star level (+ live API cost for 2 adults with dates)
 *   fd_admin_list      [status]                       -> packages with their levels
 *   fd_admin_get       id                             -> one package
 *   fd_admin_save      package {...}, tiers [{...}]   -> create (no id) or update
 *   fd_admin_status_set id, status (draft|published|closed)
 *   fd_admin_delete    id                             -> drafts only
 *
 * Public (customers, no login): only published packages that have not left yet; no cost price, no staff names.
 *   fd_list                                           -> packages
 *   fd_get             id                             -> one package
 *   fd_hotel_options   id, tier, adults, children, [q], [offset], [hotel_id]
 *                      -> other Goa hotels of the same star level the customer may switch to, with the
 *                         extra cost = live price of that hotel - live price of the package hotel
 *                         (same dates, travellers and meal when possible; a cheaper hotel costs nothing extra)
 */
require_once __DIR__ . '/AirIqService.php';
require_once __DIR__ . '/LiteApiService.php';

const WG_FD_TIERS = ['deluxe' => 3, 'premium' => 4, 'vip' => 5];
const WG_FD_TIER_NAMES = ['deluxe' => 'Deluxe', 'premium' => 'Premium', 'vip' => 'VIP'];
const WG_FD_STATUSES = ['draft', 'published', 'closed'];

function wgFdEnsureTables(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS fd_packages (
        id VARCHAR(40) PRIMARY KEY,
        title VARCHAR(160) NOT NULL,
        origin VARCHAR(3) NOT NULL,
        origin_city VARCHAR(80) DEFAULT NULL,
        destination VARCHAR(3) NOT NULL,
        depart_date VARCHAR(10) NOT NULL,
        return_date VARCHAR(10) NOT NULL,
        nights INT NOT NULL DEFAULT 0,
        onward_json TEXT,
        return_json TEXT,
        flight_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
        seats_total INT NOT NULL DEFAULT 0,
        seats_sold INT NOT NULL DEFAULT 0,
        description TEXT,
        inclusions TEXT,
        photo VARCHAR(500) DEFAULT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'draft',
        created_by VARCHAR(80) DEFAULT NULL,
        updated_by VARCHAR(80) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS fd_package_tiers (
        id VARCHAR(40) PRIMARY KEY,
        package_id VARCHAR(40) NOT NULL,
        tier VARCHAR(10) NOT NULL,
        hotel_id VARCHAR(40) NOT NULL,
        hotel_name VARCHAR(200) NOT NULL,
        hotel_stars INT NOT NULL DEFAULT 0,
        hotel_photo VARCHAR(500) DEFAULT NULL,
        hotel_area VARCHAR(120) DEFAULT NULL,
        room_name VARCHAR(120) DEFAULT NULL,
        meal VARCHAR(40) DEFAULT NULL,
        price_adult DECIMAL(12,2) NOT NULL DEFAULT 0,
        price_child DECIMAL(12,2) NOT NULL DEFAULT 0,
        single_extra DECIMAL(12,2) NOT NULL DEFAULT 0,
        active INT NOT NULL DEFAULT 1,
        UNIQUE (package_id, tier)
    )$tail");
}

function wgFdNow(): string { return date('Y-m-d H:i:s'); }

function wgFdRespond(array $res): void
{
    if (empty($res['success'])) http_response_code((int)($res['http_code'] ?? 500));
    unset($res['http_code'], $res['api_status']);
    echo json_encode($res);
    exit();
}

function wgFdFail(string $msg, int $code = 400): void
{
    wgFdRespond(['success' => false, 'error' => $msg, 'http_code' => $code]);
}

function wgFdText($v, int $max): string
{
    return mb_substr(trim(strip_tags((string)$v)), 0, $max);
}

function wgFdMoney($v): float
{
    return is_numeric($v) ? max(0.0, round((float)$v, 2)) : 0.0;
}

function wgFdActorName($actor): string
{
    return mb_substr((string)($actor['name'] ?? $actor['username'] ?? $actor['email'] ?? $actor['id'] ?? ''), 0, 80);
}

/** The flight the admin picked, kept as shown when the package was made. */
function wgFdFlight($f): ?array
{
    if (!is_array($f) || empty($f['ticket_id'])) return null;
    $out = [];
    foreach (['ticket_id' => 60, 'airline' => 60, 'flight_number' => 20, 'route' => 20, 'depart_date' => 10, 'depart_time' => 5,
              'arrive_date' => 10, 'arrive_time' => 5, 'cabin_baggage' => 30, 'check_in_baggage' => 30] as $k => $max) {
        $out[$k] = wgFdText($f[$k] ?? '', $max);
    }
    $out['price'] = wgFdMoney($f['price'] ?? 0);
    $out['infant_price'] = wgFdMoney($f['infant_price'] ?? 0);
    $out['seats'] = max(0, (int)($f['seats'] ?? 0));
    $out['demo'] = !empty($f['demo']) || strpos($out['ticket_id'], 'DEMO-') === 0;
    return $out;
}

function wgFdLoad(PDO $pdo, string $id): ?array
{
    $st = $pdo->prepare('SELECT * FROM fd_packages WHERE id = ?');
    $st->execute([$id]);
    $row = $st->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function wgFdView(PDO $pdo, array $row): array
{
    $st = $pdo->prepare('SELECT * FROM fd_package_tiers WHERE package_id = ?');
    $st->execute([$row['id']]);
    $tiers = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $t) {
        $tiers[$t['tier']] = [
            'tier' => $t['tier'], 'label' => WG_FD_TIER_NAMES[$t['tier']] ?? $t['tier'],
            'hotel_id' => $t['hotel_id'], 'hotel_name' => $t['hotel_name'], 'hotel_stars' => (int)$t['hotel_stars'],
            'hotel_photo' => $t['hotel_photo'], 'hotel_area' => $t['hotel_area'], 'room_name' => $t['room_name'], 'meal' => $t['meal'],
            'price_adult' => (float)$t['price_adult'], 'price_child' => (float)$t['price_child'], 'single_extra' => (float)$t['single_extra'],
            'active' => (bool)$t['active'],
        ];
    }
    $ordered = [];
    foreach (array_keys(WG_FD_TIERS) as $k) if (isset($tiers[$k])) $ordered[] = $tiers[$k];
    $prices = array_map(function ($t) { return $t['price_adult']; }, array_filter($ordered, function ($t) { return $t['active'] && $t['price_adult'] > 0; }));
    return [
        'id' => $row['id'], 'title' => $row['title'],
        'origin' => $row['origin'], 'origin_city' => $row['origin_city'], 'destination' => $row['destination'],
        'depart_date' => $row['depart_date'], 'return_date' => $row['return_date'], 'nights' => (int)$row['nights'],
        'onward' => json_decode((string)$row['onward_json'], true) ?: null,
        'return' => json_decode((string)$row['return_json'], true) ?: null,
        'flight_cost' => (float)$row['flight_cost'],
        'seats_total' => (int)$row['seats_total'], 'seats_sold' => (int)$row['seats_sold'],
        'seats_left' => max(0, (int)$row['seats_total'] - (int)$row['seats_sold']),
        'description' => (string)$row['description'],
        'inclusions' => array_values(array_filter(array_map('trim', explode("\n", (string)$row['inclusions'])))),
        'photo' => $row['photo'], 'status' => $row['status'],
        'from_price' => $prices ? min($prices) : 0,
        'tiers' => $ordered,
        'created_by' => $row['created_by'], 'updated_by' => $row['updated_by'],
        'created_at' => $row['created_at'], 'updated_at' => $row['updated_at'],
    ];
}

/**
 * Goa hotels and resorts of one star level from the cached Nuitee list, matching $q (name or area).
 * With the package dates ($o checkin + checkout): each hotel's live API cost for 2 adults in 1 room
 * for the whole stay (what WOW GOA pays, in INR; cheapest room with the chosen meal when there is one),
 * and hotels with rooms on those dates come first. $o hotel_id = just that hotel.
 */
function wgFdHotels(string $tier, string $q, int $limit = 40, array $o = []): array
{
    $stars = WG_FD_TIERS[$tier] ?? 0;
    if (!$stars) return ['success' => false, 'error' => 'Choose Deluxe, Premium or VIP.', 'http_code' => 400];
    $all = LiteApiService::goaHotels();
    if (empty($all['success'])) return ['success' => false, 'error' => 'The hotel list could not be loaded. Please try again.', 'http_code' => 502];

    // Live API prices for the package dates (2 adults, 1 room).
    $in = AirIqService::ymd((string)($o['checkin'] ?? ''));
    $outD = AirIqService::ymd((string)($o['checkout'] ?? ''));
    $rates = null; $nights = 0; $priceNote = '';
    if ($in && $outD && $outD > $in) {
        $res = LiteApiService::search($in, $outD, 2, false, 1, []);
        if (!empty($res['success'])) {
            require_once __DIR__ . '/hotelbeds_actions.php';   // hotelbedsToInr()
            $want = wgFdMealKey((string)($o['meal'] ?? ''));
            $nights = (int)$res['nights'];
            $rates = [];
            foreach ($res['hotels'] as $h) {
                $best = null; $any = null;
                foreach ((array)$h['rooms'] as $r) {
                    $inr = (float)hotelbedsToInr((float)$r['total'], (string)$r['currency']);
                    if ($inr <= 0) continue;
                    if ($any === null || $inr < $any[0]) $any = [$inr, $r];
                    if ($want !== '' && $r['meal'] === $want && ($best === null || $inr < $best[0])) $best = [$inr, $r];
                }
                $pick = $best ?: $any;
                if ($pick) $rates[(string)$h['id']] = ['cost' => round($pick[0]), 'cost_pp' => round($pick[0] / 2), 'cost_meal' => $pick[1]['meal'], 'cost_room' => $pick[1]['name'], 'same_meal' => (bool)$best];
            }
        } else {
            $priceNote = 'Live hotel prices could not be loaded right now.';
        }
    }

    $q = mb_strtolower(trim($q));
    $only = trim((string)($o['hotel_id'] ?? ''));
    $out = [];
    foreach ((array)$all['hotels'] as $h) {
        if ($only !== '' && (string)$h['id'] !== $only) continue;
        if ((int)($h['stars'] ?? 0) !== $stars) continue;
        if ($only === '' && ($h['stay_group'] ?? '') !== 'hotel') continue;   // hotels and resorts only, no villas / flats / homestays
        if ($q !== '' && mb_strpos(mb_strtolower(($h['name'] ?? '') . ' ' . ($h['area'] ?? '') . ' ' . ($h['address'] ?? '')), $q) === false) continue;
        $row = [
            'id' => (string)$h['id'], 'name' => (string)($h['name'] ?? ''), 'stars' => (int)$h['stars'],
            'rating' => $h['rating'] ?? null, 'reviews' => (int)($h['review_count'] ?? 0),
            'area' => (string)($h['area'] ?? ''), 'address' => (string)($h['address'] ?? ''), 'photo' => (string)($h['photo'] ?? ''),
        ];
        if ($rates !== null) $row += ($rates[$row['id']] ?? ['cost' => null]);
        $out[] = $row;
    }
    // Best known first; with dates, hotels that have rooms come first.
    usort($out, function ($a, $b) use ($rates) {
        $ra = $rates !== null && ($a['cost'] ?? null) !== null; $rb = $rates !== null && ($b['cost'] ?? null) !== null;
        return [$rb, $b['reviews'], (float)$b['rating']] <=> [$ra, $a['reviews'], (float)$a['rating']];
    });
    return ['success' => true, 'total' => count($out), 'hotels' => array_slice($out, 0, max(1, min(100, $limit))),
            'priced' => $rates !== null, 'nights' => $nights, 'with_rooms' => $rates !== null ? count(array_filter($out, function ($h) { return ($h['cost'] ?? null) !== null; })) : null,
            'price_note' => $priceNote];
}

/** One hotel from the Goa list by id (to check its star level on save). */
function wgFdHotelById(string $id): ?array
{
    $all = LiteApiService::goaHotels();
    foreach ((array)($all['hotels'] ?? []) as $h) if ((string)$h['id'] === $id) return $h;
    return null;
}

function wgFdSave(PDO $pdo, array $p, $actor): void
{
    $pk = is_array($p['package'] ?? null) ? $p['package'] : $p;
    $id = trim((string)($pk['id'] ?? ''));
    $old = $id !== '' ? wgFdLoad($pdo, $id) : null;
    if ($id !== '' && !$old) wgFdFail('Package not found.', 404);

    $title = wgFdText($pk['title'] ?? '', 160);
    $origin = strtoupper(wgFdText($pk['origin'] ?? '', 3));
    $dest = strtoupper(wgFdText($pk['destination'] ?? 'GOI', 3));
    $depart = AirIqService::ymd((string)($pk['depart_date'] ?? ''));
    $return = AirIqService::ymd((string)($pk['return_date'] ?? ''));
    if ($title === '') wgFdFail('Give the package a name.');
    if (!preg_match('/^[A-Z]{3}$/', $origin)) wgFdFail('Choose the city the guests fly from.');
    if (!in_array($dest, AirIqService::GOA, true)) wgFdFail('The flight must land in Goa (GOI or GOX).');
    if (!$depart || !$return) wgFdFail('Choose the going and coming back dates.');
    if ($return <= $depart) wgFdFail('The coming back date must be after the going date.');
    $nights = (int)round((strtotime($return) - strtotime($depart)) / 86400);
    if ($nights > 30) wgFdFail('A package can be at most 30 nights.');

    $seats = (int)($pk['seats_total'] ?? 0);
    $sold = $old ? (int)$old['seats_sold'] : 0;
    if ($seats < 1 || $seats > 500) wgFdFail('Seats must be between 1 and 500.');
    if ($seats < $sold) wgFdFail("$sold seats are already sold, so seats cannot be less than $sold.");

    $photo = trim((string)($pk['photo'] ?? ''));
    if ($photo !== '' && !preg_match('#^(https?://|/)[^\s"<>]+$#i', $photo)) wgFdFail('The photo must be a web link.');

    $status = in_array($pk['status'] ?? '', WG_FD_STATUSES, true) ? $pk['status'] : ($old['status'] ?? 'draft');

    // Levels: deluxe / premium / vip, each a hotel of the right star level + price per person.
    $tiers = [];
    foreach ((array)($p['tiers'] ?? []) as $t) {
        if (!is_array($t)) continue;
        $k = (string)($t['tier'] ?? '');
        if (!isset(WG_FD_TIERS[$k])) wgFdFail('Unknown level: ' . wgFdText($k, 20));
        if (isset($tiers[$k])) wgFdFail(WG_FD_TIER_NAMES[$k] . ' is listed twice.');
        $hid = wgFdText($t['hotel_id'] ?? '', 40);
        if ($hid === '') wgFdFail('Choose a hotel for ' . WG_FD_TIER_NAMES[$k] . '.');
        $h = wgFdHotelById($hid);
        $keep = $old ? wgFdOldTier($pdo, $old['id'], $k) : null;
        if (!$h && !($keep && $keep['hotel_id'] === $hid)) wgFdFail('The ' . WG_FD_TIER_NAMES[$k] . ' hotel was not found in our Goa hotel list.');
        $stars = $h ? (int)$h['stars'] : (int)$keep['hotel_stars'];
        if ($stars !== WG_FD_TIERS[$k]) wgFdFail(WG_FD_TIER_NAMES[$k] . ' needs a ' . WG_FD_TIERS[$k] . '-star hotel. This one is ' . $stars . '-star.');
        $price = wgFdMoney($t['price_adult'] ?? 0);
        $active = !array_key_exists('active', $t) || !empty($t['active']);
        if ($active && $price <= 0) wgFdFail('Type the price per adult for ' . WG_FD_TIER_NAMES[$k] . '.');
        $tiers[$k] = [
            'hotel_id' => $hid,
            'hotel_name' => $h ? mb_substr((string)$h['name'], 0, 200) : $keep['hotel_name'],
            'hotel_stars' => $stars,
            'hotel_photo' => $h ? mb_substr((string)($h['photo'] ?? ''), 0, 500) : $keep['hotel_photo'],
            'hotel_area' => $h ? mb_substr((string)($h['area'] ?? ''), 0, 120) : $keep['hotel_area'],
            'room_name' => wgFdText($t['room_name'] ?? '', 120),
            'meal' => wgFdText($t['meal'] ?? '', 40),
            'price_adult' => $price,
            'price_child' => wgFdMoney($t['price_child'] ?? 0),
            'single_extra' => wgFdMoney($t['single_extra'] ?? 0),
            'active' => $active ? 1 : 0,
        ];
    }
    if ($status === 'published') wgFdCheckPublish($depart, $tiers);

    $onward = wgFdFlight($pk['onward'] ?? null);
    $back = wgFdFlight($pk['return'] ?? null);
    $now = wgFdNow();
    $who = wgFdActorName($actor);
    $row = [
        'title' => $title, 'origin' => $origin, 'origin_city' => wgFdText($pk['origin_city'] ?? '', 80), 'destination' => $dest,
        'depart_date' => $depart, 'return_date' => $return, 'nights' => $nights,
        'onward_json' => $onward ? json_encode($onward) : null, 'return_json' => $back ? json_encode($back) : null,
        'flight_cost' => wgFdMoney($pk['flight_cost'] ?? (($onward['price'] ?? 0) + ($back['price'] ?? 0))),
        'seats_total' => $seats, 'description' => wgFdText($pk['description'] ?? '', 4000),
        'inclusions' => wgFdText($pk['inclusions'] ?? '', 2000), 'photo' => $photo !== '' ? mb_substr($photo, 0, 500) : null,
        'status' => $status, 'updated_by' => $who, 'updated_at' => $now,
    ];

    $pdo->beginTransaction();
    try {
        if ($old) {
            $sets = implode(', ', array_map(function ($k) { return "$k = ?"; }, array_keys($row)));
            $pdo->prepare("UPDATE fd_packages SET $sets WHERE id = ?")->execute(array_merge(array_values($row), [$id]));
        } else {
            $id = 'fd-' . bin2hex(random_bytes(8));
            $row = ['id' => $id] + $row + ['seats_sold' => 0, 'created_by' => $who, 'created_at' => $now];
            $cols = implode(', ', array_keys($row));
            $qs = implode(', ', array_fill(0, count($row), '?'));
            $pdo->prepare("INSERT INTO fd_packages ($cols) VALUES ($qs)")->execute(array_values($row));
        }
        $pdo->prepare('DELETE FROM fd_package_tiers WHERE package_id = ?')->execute([$id]);
        $ins = $pdo->prepare('INSERT INTO fd_package_tiers (id, package_id, tier, hotel_id, hotel_name, hotel_stars, hotel_photo, hotel_area, room_name, meal, price_adult, price_child, single_extra, active)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        foreach ($tiers as $k => $t) {
            $ins->execute(array_merge(['fdt-' . bin2hex(random_bytes(8)), $id, $k], array_values($t)));
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('[fd] save failed: ' . $e->getMessage());
        wgFdFail('The package could not be saved. Please try again.', 500);
    }
    wgFdRespond(['success' => true, 'package' => wgFdView($pdo, wgFdLoad($pdo, $id))]);
}

function wgFdOldTier(PDO $pdo, string $pkgId, string $tier): ?array
{
    $st = $pdo->prepare('SELECT * FROM fd_package_tiers WHERE package_id = ? AND tier = ?');
    $st->execute([$pkgId, $tier]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    return $r ?: null;
}

/** A package shown to customers needs a future date and at least one level with a price. */
function wgFdCheckPublish(string $depart, array $tiers): void
{
    if ($depart <= date('Y-m-d')) wgFdFail('This date has passed, so the package cannot be published.');
    foreach ($tiers as $t) if (!empty($t['active']) && $t['price_adult'] > 0) return;
    wgFdFail('Add at least one level (Deluxe, Premium or VIP) with a hotel and price before publishing.');
}

/** What a customer may see of a package. */
function wgFdPublicView(array $v): array
{
    $flight = function ($f) {
        if (!$f) return null;
        unset($f['ticket_id'], $f['price'], $f['infant_price'], $f['seats']);
        return $f;
    };
    $v['onward'] = $flight($v['onward']);
    $v['return'] = $flight($v['return']);
    $v['tiers'] = array_values(array_filter($v['tiers'], function ($t) { return $t['active'] && $t['price_adult'] > 0; }));
    // Rating, reviews, amenities and district from our Goa hotel list, for hotel cards like the Hotels page.
    static $byId = null;
    if ($byId === null) {
        $byId = [];
        $all = LiteApiService::goaHotels();
        foreach ((array)($all['hotels'] ?? []) as $h) $byId[(string)$h['id']] = $h;
    }
    foreach ($v['tiers'] as &$t) {
        $h = $byId[(string)$t['hotel_id']] ?? null;
        $t['rating'] = $h && isset($h['rating']) ? (float)$h['rating'] : null;
        $t['reviews'] = $h ? (int)($h['review_count'] ?? 0) : 0;
        $t['amenities'] = $h ? array_values((array)($h['amenities'] ?? [])) : [];
        $t['district'] = $h ? (string)($h['district'] ?? '') : '';
    }
    unset($t);
    unset($v['flight_cost'], $v['seats_sold'], $v['created_by'], $v['updated_by'], $v['created_at'], $v['updated_at'], $v['status']);
    $v['demo'] = !AirIqService::configured();
    return $v;
}

/** The admin's meal words -> LiteApiService meal keys. */
function wgFdMealKey(string $meal): string
{
    $m = strtolower($meal);
    if (strpos($m, 'inclusive') !== false) return 'all_inclusive';
    if (strpos($m, 'all meals') !== false) return 'full_board';
    if (strpos($m, 'dinner') !== false) return 'half_board';
    if (strpos($m, 'breakfast') !== false) return 'breakfast';
    if (strpos($m, 'room only') !== false) return 'room_only';
    return '';
}

/**
 * Hotels the customer may switch to in one level, priced against the package hotel with live prices.
 * The difference is for the whole group and the whole stay; never below zero.
 */
function wgFdHotelOptions(PDO $pdo, array $p): array
{
    require_once __DIR__ . '/liteapi_actions.php';   // liteapiSell(), hotelbedsToInr()
    $row = wgFdLoad($pdo, (string)($p['id'] ?? ''));
    if (!$row || $row['status'] !== 'published' || $row['depart_date'] <= date('Y-m-d')) return ['success' => false, 'error' => 'This package is not available.', 'http_code' => 404];
    $tierKey = (string)($p['tier'] ?? '');
    $tier = wgFdOldTier($pdo, $row['id'], $tierKey);
    if (!$tier || !(int)$tier['active']) return ['success' => false, 'error' => 'Choose a hotel level first.', 'http_code' => 400];
    $stars = WG_FD_TIERS[$tierKey];
    $adults = max(1, min(9, (int)($p['adults'] ?? 2)));
    $kids = max(0, min(6, (int)($p['children'] ?? 0)));
    $rooms = max(1, (int)ceil($adults / 2));

    $res = LiteApiService::search($row['depart_date'], $row['return_date'], $adults, false, $rooms, array_fill(0, $kids, 8));
    if (empty($res['success'])) return ['success' => false, 'error' => 'Hotel prices could not be loaded right now. Please try again.', 'http_code' => 502];

    $want = wgFdMealKey((string)$tier['meal']);
    $priceOf = function (array $h) use ($pdo, $want) {
        $best = null; $bestAny = null;
        foreach ((array)$h['rooms'] as $r) {
            $sell = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$r['total'], (string)$r['currency']));
            if ($sell <= 0) continue;
            if ($bestAny === null || $sell < $bestAny[0]) $bestAny = [$sell, $r];
            if ($want !== '' && $r['meal'] === $want && ($best === null || $sell < $best[0])) $best = [$sell, $r];
        }
        $pick = $best ?: $bestAny;
        return $pick ? ['price' => $pick[0], 'meal' => $pick[1]['meal'], 'room' => $pick[1]['name'], 'same_meal' => (bool)$best] : null;
    };

    $mainLive = null;
    $list = [];
    foreach ($res['hotels'] as $h) {
        if ((string)$h['id'] === (string)$tier['hotel_id']) { $mainLive = $priceOf($h); continue; }
        if ((int)$h['stars'] !== $stars || ($h['stay_group'] ?? '') !== 'hotel' || $h['min_total'] === null) continue;
        $list[] = $h;
    }
    // The package hotel has no live price (sold out on the hotel API): measure from the cheapest hotel of this level instead.
    $base = $mainLive ? $mainLive['price'] : null;
    if ($base === null) {
        foreach ($list as $h) { $l = $priceOf($h); if ($l && $l['same_meal'] && ($base === null || $l['price'] < $base)) $base = $l['price']; }
        if ($base === null) foreach ($list as $h) { $l = $priceOf($h); if ($l && ($base === null || $l['price'] < $base)) $base = $l['price']; }
    }
    if ($base === null) return ['success' => false, 'error' => 'Hotel changes are not open for these dates right now. Please call us to change your hotel.', 'http_code' => 409];

    $only = trim((string)($p['hotel_id'] ?? ''));
    $q = mb_strtolower(trim((string)($p['q'] ?? '')));
    $out = [];
    foreach ($list as $h) {
        if ($only !== '' && (string)$h['id'] !== $only) continue;
        if ($q !== '' && mb_strpos(mb_strtolower($h['name'] . ' ' . ($h['area'] ?? '') . ' ' . ($h['address'] ?? '')), $q) === false) continue;
        $live = $priceOf($h);
        if (!$live) continue;
        $out[] = [
            'id' => (string)$h['id'], 'name' => (string)$h['name'], 'stars' => (int)$h['stars'], 'photo' => (string)($h['photo'] ?? ''),
            'area' => (string)($h['area'] ?? ''), 'rating' => $h['rating'] ?? null, 'reviews' => (int)($h['review_count'] ?? 0),
            'room' => $live['room'], 'meal' => $live['meal'], 'same_meal' => $live['same_meal'],
            'extra' => (float)max(0, round($live['price'] - $base)),
        ];
    }
    usort($out, function ($a, $b) { return [$a['extra'], -$a['reviews']] <=> [$b['extra'], -$b['reviews']]; });
    $offset = max(0, (int)($p['offset'] ?? 0));
    return ['success' => true, 'total' => count($out), 'hotels' => array_slice($out, $offset, 30), 'offset' => $offset,
            'adults' => $adults, 'children' => $kids, 'rooms' => $rooms, 'main_id' => (string)$tier['hotel_id'], 'base' => $mainLive ? 'package_hotel' : 'cheapest_in_level'];
}

function wgFdHandle(PDO $pdo, string $action, array $p): void
{
    if ($action === 'fd_hotel_options') {
        wgFdEnsureTables($pdo);
        wgFdRespond(wgFdHotelOptions($pdo, $p));
    }
    if ($action === 'fd_list' || $action === 'fd_get') {
        wgFdEnsureTables($pdo);
        $today = date('Y-m-d');
        if ($action === 'fd_get') {
            $row = wgFdLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row || $row['status'] !== 'published') wgFdFail('This package is not available.', 404);
            wgFdRespond(['success' => true, 'package' => wgFdPublicView(wgFdView($pdo, $row)), 'open' => $row['depart_date'] > $today]);
        }
        $st = $pdo->prepare("SELECT * FROM fd_packages WHERE status = 'published' AND depart_date > ? ORDER BY depart_date, title");
        $st->execute([$today]);
        $list = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $v = wgFdPublicView(wgFdView($pdo, $r));
            if ($v['tiers']) $list[] = $v;
        }
        wgFdRespond(['success' => true, 'packages' => $list, 'demo' => !AirIqService::configured()]);
    }
    if (strpos($action, 'fd_admin_') !== 0) wgFdFail('Unknown action.', 404);
    $actor = wgRequireRoles($pdo, WG_ADMIN_ROLES);
    wgFdEnsureTables($pdo);

    switch ($action) {
        case 'fd_admin_status':
            wgFdRespond(AirIqService::status());

        case 'fd_admin_sectors':
            wgFdRespond(AirIqService::sectors());

        case 'fd_admin_dates':
            wgFdRespond(AirIqService::dates((string)($p['origin'] ?? ''), (string)($p['destination'] ?? '')));

        case 'fd_admin_flights':
            wgFdRespond(AirIqService::search((string)($p['origin'] ?? ''), (string)($p['destination'] ?? ''), (string)($p['date'] ?? ''),
                (int)($p['adult'] ?? 1), (int)($p['child'] ?? 0), (int)($p['infant'] ?? 0), (string)($p['airline'] ?? '')));

        case 'fd_admin_hotels':
            wgFdRespond(wgFdHotels((string)($p['tier'] ?? ''), (string)($p['q'] ?? ''), (int)($p['limit'] ?? 40), $p));

        case 'fd_admin_list':
            $status = (string)($p['status'] ?? '');
            if ($status !== '' && in_array($status, WG_FD_STATUSES, true)) {
                $st = $pdo->prepare('SELECT * FROM fd_packages WHERE status = ? ORDER BY depart_date, title');
                $st->execute([$status]);
            } else {
                $st = $pdo->query('SELECT * FROM fd_packages ORDER BY depart_date, title');
            }
            $list = array_map(function ($r) use ($pdo) { return wgFdView($pdo, $r); }, $st->fetchAll(PDO::FETCH_ASSOC));
            wgFdRespond(['success' => true, 'packages' => $list, 'air_iq_demo' => !AirIqService::configured()]);

        case 'fd_admin_get':
            $row = wgFdLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row) wgFdFail('Package not found.', 404);
            wgFdRespond(['success' => true, 'package' => wgFdView($pdo, $row)]);

        case 'fd_admin_save':
            wgFdSave($pdo, $p, $actor);

        case 'fd_admin_status_set':
            $row = wgFdLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row) wgFdFail('Package not found.', 404);
            $status = (string)($p['status'] ?? '');
            if (!in_array($status, WG_FD_STATUSES, true)) wgFdFail('Choose draft, published or closed.');
            if ($status === 'published') {
                $st = $pdo->prepare('SELECT * FROM fd_package_tiers WHERE package_id = ?');
                $st->execute([$row['id']]);
                $tiers = [];
                foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $t) $tiers[$t['tier']] = ['active' => (int)$t['active'], 'price_adult' => (float)$t['price_adult']];
                wgFdCheckPublish($row['depart_date'], $tiers);
            }
            $pdo->prepare('UPDATE fd_packages SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?')
                ->execute([$status, wgFdActorName($actor), wgFdNow(), $row['id']]);
            wgFdRespond(['success' => true, 'package' => wgFdView($pdo, wgFdLoad($pdo, $row['id']))]);

        case 'fd_admin_delete':
            $row = wgFdLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row) wgFdFail('Package not found.', 404);
            if ($row['status'] !== 'draft' || (int)$row['seats_sold'] > 0) wgFdFail('Only a draft with no bookings can be deleted. Close it instead.');
            $pdo->beginTransaction();
            $pdo->prepare('DELETE FROM fd_package_tiers WHERE package_id = ?')->execute([$row['id']]);
            $pdo->prepare('DELETE FROM fd_packages WHERE id = ?')->execute([$row['id']]);
            $pdo->commit();
            wgFdRespond(['success' => true]);
    }
    wgFdFail('Unknown action.', 404);
}
