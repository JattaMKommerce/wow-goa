<?php
/**
 * fixed_departure_v2.php
 * Fixed Departures, three kinds of package (made by admin and super admin):
 *   no_flight   = "Fixed Departures – No Flight Packages":   fixed dates + Goa hotels (customer reaches Goa by themselves)
 *   with_flight = "Fixed Departures – With Flight Packages": fixed dates + Air IQ going/return flight + Goa hotels
 *                 + free airport pickup and drop (staff choose the car after booking)
 *   choose_own  = "Choose Own Fixed Departures Packages":    a route from a city to Goa; the customer picks the date
 *                 (live Air IQ fares on a calendar) and 2-6 nights; hotel prices are per night; free airport transfers
 *
 * Hotels are typed in by hand (not from the hotel API): 3★, 4★ and 5★, each level needs 3 to 5 hotels to publish.
 * Hotel prices (set by admin): per adult, per child (2-11) and the single-person extra —
 *   for the whole stay in no_flight / with_flight, per night in choose_own. Babies under 2 are not counted.
 * Flight price (with_flight): the Air IQ API fare is kept beside the price the admin uses (admin may change it).
 *
 * Admin actions (admin / super admin only), POST to api.php:
 *   fdx_admin_list       category                  -> packages of that kind
 *   fdx_admin_get        id                        -> one package with its hotels
 *   fdx_admin_save       package {...}, hotels [{...}], [publish]   -> create (no id) or update
 *   fdx_admin_status_set id, status (draft|published|closed)
 *   fdx_admin_delete     id                        -> drafts with no bookings only
 * Air IQ helpers for the maker stay in fixed_departure.php (fd_admin_status / sectors / dates / flights).
 *
 * Public (customers, no login): live packages only, no staff names and no Air IQ cost.
 *   fdx_list   category                         -> package cards (cover, dates, seats, lowest price per level)
 *   fdx_get    id                               -> one package with its hotels
 *
 * Choose Own (customers build the trip step by step; no admin package, packages of category choose_own are no longer made):
 *   fdx_own_cities                              -> Air IQ cities with flights to Goa and back
 *   fdx_own_dates  origin                       -> going dates (city→Goa, next 180 days) and back dates (Goa→city)
 *   fdx_own_fare   origin, date, dir (go|back)  -> the cheapest Air IQ flight that day with seats, over GOI and GOX (API rate, live)
 *   fdx_own_hotel  hotel_id, level, date, nights, adults, children
 *                                               -> live price of a hotel picked on our Hotels page, for the whole group and stay (sell price)
 */
require_once __DIR__ . '/AirIqService.php';

const WG_FDX_CATEGORIES = [
    'no_flight' => 'Fixed Departures – No Flight Packages',
    'with_flight' => 'Fixed Departures – With Flight Packages',
    'choose_own' => 'Choose Own Fixed Departures Packages',
];
const WG_FDX_LEVELS = [3, 4, 5];
const WG_FDX_MIN_HOTELS = 3;
const WG_FDX_MAX_HOTELS = 5;
const WG_FDX_NIGHTS = [2, 3, 4, 5, 6];
const WG_FDX_STATUSES = ['draft', 'published', 'closed'];
const WG_FDX_MAX_PHOTOS = 8;

function wgFdxEnsureTables(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS fdx_packages (
        id VARCHAR(40) PRIMARY KEY,
        category VARCHAR(20) NOT NULL,
        title VARCHAR(160) NOT NULL,
        description TEXT,
        inclusions TEXT,
        photos TEXT,
        origin VARCHAR(3) DEFAULT NULL,
        destination VARCHAR(3) DEFAULT NULL,
        start_date VARCHAR(10) DEFAULT NULL,
        end_date VARCHAR(10) DEFAULT NULL,
        nights INT NOT NULL DEFAULT 0,
        nights_options VARCHAR(40) DEFAULT NULL,
        valid_from VARCHAR(10) DEFAULT NULL,
        valid_to VARCHAR(10) DEFAULT NULL,
        seats_total INT NOT NULL DEFAULT 0,
        seats_sold INT NOT NULL DEFAULT 0,
        onward_json TEXT,
        return_json TEXT,
        flight_api_adult DECIMAL(12,2) NOT NULL DEFAULT 0,
        flight_api_infant DECIMAL(12,2) NOT NULL DEFAULT 0,
        flight_adult DECIMAL(12,2) NOT NULL DEFAULT 0,
        flight_infant DECIMAL(12,2) NOT NULL DEFAULT 0,
        status VARCHAR(12) NOT NULL DEFAULT 'draft',
        created_by VARCHAR(80) DEFAULT NULL,
        updated_by VARCHAR(80) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS fdx_hotels (
        id VARCHAR(40) PRIMARY KEY,
        package_id VARCHAR(40) NOT NULL,
        level INT NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        name VARCHAR(160) NOT NULL,
        area VARCHAR(120) DEFAULT NULL,
        room_type VARCHAR(120) DEFAULT NULL,
        meal VARCHAR(40) DEFAULT NULL,
        description TEXT,
        photos TEXT,
        price_adult DECIMAL(12,2) NOT NULL DEFAULT 0,
        price_child DECIMAL(12,2) NOT NULL DEFAULT 0,
        single_extra DECIMAL(12,2) NOT NULL DEFAULT 0,
        active INT NOT NULL DEFAULT 1
    )$tail");
}

function wgFdxNow(): string { return date('Y-m-d H:i:s'); }

function wgFdxRespond(array $res): void
{
    if (empty($res['success'])) http_response_code((int)($res['http_code'] ?? 500));
    unset($res['http_code'], $res['api_status']);
    echo json_encode($res);
    exit();
}

function wgFdxFail(string $msg, int $code = 400): void
{
    wgFdxRespond(['success' => false, 'error' => $msg, 'http_code' => $code]);
}

function wgFdxText($v, int $max): string
{
    return mb_substr(trim(strip_tags((string)$v)), 0, $max);
}

function wgFdxMoney($v): float
{
    return is_numeric($v) ? max(0.0, round((float)$v, 2)) : 0.0;
}

function wgFdxDate($v): string
{
    $v = trim((string)$v);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) && strtotime($v) ? $v : '';
}

function wgFdxActor($actor): string
{
    return mb_substr((string)($actor['name'] ?? $actor['username'] ?? $actor['email'] ?? $actor['id'] ?? ''), 0, 80);
}

/** Photo addresses: our own uploads (/uploads/... or the full upload link) or http(s) links; at most 8. */
function wgFdxPhotos($list): array
{
    $out = [];
    foreach ((array)$list as $u) {
        $u = trim((string)$u);
        if ($u === '' || mb_strlen($u) > 500) continue;
        if (!preg_match('#^(/(?!/)[A-Za-z0-9._/-]+|https?://[^\s"\'<>]+)$#', $u)) continue;
        if (!in_array($u, $out, true)) $out[] = $u;
        if (count($out) >= WG_FDX_MAX_PHOTOS) break;
    }
    return $out;
}

/** The Air IQ flight the admin picked, kept as it was shown. */
function wgFdxFlight($f): ?array
{
    if (!is_array($f) || empty($f['ticket_id'])) return null;
    $out = [];
    foreach (['ticket_id' => 60, 'airline' => 60, 'flight_number' => 20, 'route' => 20, 'depart_date' => 10, 'depart_time' => 5,
              'arrive_date' => 10, 'arrive_time' => 5, 'cabin_baggage' => 30, 'check_in_baggage' => 30] as $k => $max) {
        $out[$k] = wgFdxText($f[$k] ?? '', $max);
    }
    $out['price'] = wgFdxMoney($f['price'] ?? 0);
    $out['infant_price'] = wgFdxMoney($f['infant_price'] ?? 0);
    $out['seats'] = max(0, (int)($f['seats'] ?? 0));
    $out['demo'] = !empty($f['demo']) || strpos($out['ticket_id'], 'DEMO-') === 0;
    return $out;
}

function wgFdxNightsBetween(string $a, string $b): int
{
    return ($a && $b) ? (int)round((strtotime($b) - strtotime($a)) / 86400) : 0;
}

function wgFdxLoad(PDO $pdo, string $id): ?array
{
    $st = $pdo->prepare('SELECT * FROM fdx_packages WHERE id = ?');
    $st->execute([$id]);
    $r = $st->fetch(PDO::FETCH_ASSOC);
    return $r ?: null;
}

function wgFdxHotelRows(PDO $pdo, string $pkgId): array
{
    $st = $pdo->prepare('SELECT * FROM fdx_hotels WHERE package_id = ? ORDER BY level, sort_order');
    $st->execute([$pkgId]);
    return array_map(function ($h) {
        return [
            'id' => $h['id'], 'level' => (int)$h['level'], 'name' => $h['name'], 'area' => (string)$h['area'],
            'room_type' => (string)$h['room_type'], 'meal' => (string)$h['meal'], 'description' => (string)$h['description'],
            'photos' => json_decode((string)$h['photos'], true) ?: [],
            'price_adult' => (float)$h['price_adult'], 'price_child' => (float)$h['price_child'], 'single_extra' => (float)$h['single_extra'],
            'active' => (int)$h['active'],
        ];
    }, $st->fetchAll(PDO::FETCH_ASSOC));
}

/** Full package for the admin (everything, including the Air IQ fare and staff names). */
function wgFdxView(PDO $pdo, array $r): array
{
    $hotels = wgFdxHotelRows($pdo, $r['id']);
    $count = [3 => 0, 4 => 0, 5 => 0];
    foreach ($hotels as $h) if ($h['active'] && isset($count[$h['level']])) $count[$h['level']]++;
    return [
        'id' => $r['id'], 'category' => $r['category'], 'category_label' => WG_FDX_CATEGORIES[$r['category']] ?? $r['category'],
        'title' => $r['title'], 'description' => (string)$r['description'],
        'inclusions' => json_decode((string)$r['inclusions'], true) ?: [],
        'photos' => json_decode((string)$r['photos'], true) ?: [],
        'origin' => (string)$r['origin'], 'destination' => (string)$r['destination'],
        'start_date' => (string)$r['start_date'], 'end_date' => (string)$r['end_date'], 'nights' => (int)$r['nights'],
        'nights_options' => array_values(array_map('intval', json_decode((string)$r['nights_options'], true) ?: [])),
        'valid_from' => (string)$r['valid_from'], 'valid_to' => (string)$r['valid_to'],
        'seats_total' => (int)$r['seats_total'], 'seats_sold' => (int)$r['seats_sold'],
        'seats_left' => max(0, (int)$r['seats_total'] - (int)$r['seats_sold']),
        'onward' => json_decode((string)$r['onward_json'], true) ?: null,
        'return' => json_decode((string)$r['return_json'], true) ?: null,
        'flight_api_adult' => (float)$r['flight_api_adult'], 'flight_api_infant' => (float)$r['flight_api_infant'],
        'flight_adult' => (float)$r['flight_adult'], 'flight_infant' => (float)$r['flight_infant'],
        'status' => $r['status'], 'created_by' => (string)$r['created_by'], 'updated_by' => (string)$r['updated_by'],
        'created_at' => $r['created_at'], 'updated_at' => $r['updated_at'],
        'hotels' => $hotels, 'hotel_count' => $count,
    ];
}

/** What must be true before a package can go live. Returns the problems (empty = fine). */
function wgFdxPublishProblems(array $v): array
{
    $bad = [];
    $today = date('Y-m-d');
    if (mb_strlen(trim($v['title'])) < 3) $bad[] = 'Give the package a name.';
    if ($v['category'] === 'no_flight') {
        if (!$v['start_date'] || !$v['end_date']) $bad[] = 'Choose the start and end dates.';
        elseif ($v['start_date'] <= $today) $bad[] = 'The start date must be in the future.';
        elseif ($v['end_date'] <= $v['start_date']) $bad[] = 'The end date must be after the start date.';
        if ($v['seats_total'] < 1) $bad[] = 'Enter the number of seats.';
    }
    if ($v['category'] === 'with_flight') {
        if (!$v['onward'] || !$v['return']) $bad[] = 'Choose the going and the return flight.';
        elseif ($v['start_date'] <= $today) $bad[] = 'The going flight must be in the future.';
        if ($v['flight_adult'] <= 0) $bad[] = 'Enter the flight price per person.';
        if ($v['seats_total'] < 1) $bad[] = 'Enter the number of seats.';
    }
    if ($v['category'] === 'choose_own') {
        if (!$v['origin'] || !$v['destination']) $bad[] = 'Choose the route (from city to Goa).';
        if (!$v['nights_options']) $bad[] = 'Tick at least one stay length (2 to 6 nights).';
        if ($v['valid_to'] && $v['valid_to'] < $today) $bad[] = 'The "sell until" date is already over.';
    }
    $names = [3 => '3★', 4 => '4★', 5 => '5★'];
    foreach (WG_FDX_LEVELS as $lvl) {
        $list = array_values(array_filter($v['hotels'], function ($h) use ($lvl) { return $h['active'] && $h['level'] === $lvl; }));
        if (count($list) < WG_FDX_MIN_HOTELS) $bad[] = "{$names[$lvl]} needs at least " . WG_FDX_MIN_HOTELS . ' hotels (now ' . count($list) . ').';
        foreach ($list as $h) {
            if (!$h['photos']) $bad[] = "{$names[$lvl]} \"{$h['name']}\": add at least one photo.";
            if ($h['price_adult'] <= 0) $bad[] = "{$names[$lvl]} \"{$h['name']}\": enter the price per adult.";
        }
    }
    return $bad;
}

function wgFdxSave(PDO $pdo, array $p, $actor): void
{
    $in = is_array($p['package'] ?? null) ? $p['package'] : [];
    $hotelsIn = is_array($p['hotels'] ?? null) ? $p['hotels'] : [];
    $id = (string)($in['id'] ?? '');
    $old = $id !== '' ? wgFdxLoad($pdo, $id) : null;
    if ($id !== '' && !$old) wgFdxFail('Package not found.', 404);

    $cat = $old ? $old['category'] : (string)($in['category'] ?? '');
    if (!isset(WG_FDX_CATEGORIES[$cat])) wgFdxFail('Choose the kind of package.');
    if ($cat === 'choose_own') wgFdxFail('Choose Own trips are built by the customer on the website. No package is needed.');
    $title = wgFdxText($in['title'] ?? '', 160);
    if (mb_strlen($title) < 3) wgFdxFail('Give the package a name (at least 3 letters).');

    $row = [
        'category' => $cat, 'title' => $title,
        'description' => wgFdxText($in['description'] ?? '', 4000),
        'inclusions' => json_encode(array_values(array_slice(array_filter(array_map(function ($x) { return wgFdxText($x, 120); }, (array)($in['inclusions'] ?? []))), 0, 20)), JSON_UNESCAPED_UNICODE),
        'photos' => json_encode(wgFdxPhotos($in['photos'] ?? [])),
        'origin' => null, 'destination' => null, 'start_date' => null, 'end_date' => null, 'nights' => 0,
        'nights_options' => null, 'valid_from' => null, 'valid_to' => null,
        'seats_total' => max(0, min(999, (int)($in['seats_total'] ?? 0))),
        'onward_json' => null, 'return_json' => null,
        'flight_api_adult' => 0, 'flight_api_infant' => 0, 'flight_adult' => 0, 'flight_infant' => 0,
    ];
    if ($cat === 'no_flight') {
        $row['start_date'] = wgFdxDate($in['start_date'] ?? '') ?: null;
        $row['end_date'] = wgFdxDate($in['end_date'] ?? '') ?: null;
        if ($row['start_date'] && $row['end_date'] && $row['end_date'] <= $row['start_date']) wgFdxFail('The end date must be after the start date.');
        $row['nights'] = wgFdxNightsBetween((string)$row['start_date'], (string)$row['end_date']);
    }
    if ($cat === 'with_flight') {
        $on = wgFdxFlight($in['onward'] ?? null);
        $ret = wgFdxFlight($in['return'] ?? null);
        if ($on && $ret && $ret['depart_date'] <= $on['depart_date']) wgFdxFail('The return flight must be after the going flight.');
        $row['onward_json'] = $on ? json_encode($on) : null;
        $row['return_json'] = $ret ? json_encode($ret) : null;
        // route: the codes the admin searched with (from the maker), else read from the flight's route text
        $o = strtoupper(wgFdxText($in['origin'] ?? '', 3));
        $d = strtoupper(wgFdxText($in['destination'] ?? '', 3));
        if ((!preg_match('/^[A-Z]{3}$/', $o) || !preg_match('/^[A-Z]{3}$/', $d)) && $on && preg_match('/([A-Z]{3})\W+([A-Z]{3})/', strtoupper($on['route']), $m)) { $o = $m[1]; $d = $m[2]; }
        if ($on && !in_array($d, AirIqService::GOA, true)) wgFdxFail('The going flight must land in Goa (Dabolim or Mopa).');
        $row['origin'] = preg_match('/^[A-Z]{3}$/', $o) ? $o : null;
        $row['destination'] = preg_match('/^[A-Z]{3}$/', $d) ? $d : null;
        $row['start_date'] = $on ? $on['depart_date'] : null;
        $row['end_date'] = $ret ? $ret['depart_date'] : null;
        $row['nights'] = wgFdxNightsBetween((string)$row['start_date'], (string)$row['end_date']);
        // API fare = going + return as Air IQ showed them; the price used is the admin's (API fare when left empty).
        $row['flight_api_adult'] = ($on ? $on['price'] : 0) + ($ret ? $ret['price'] : 0);
        $row['flight_api_infant'] = ($on ? $on['infant_price'] : 0) + ($ret ? $ret['infant_price'] : 0);
        $row['flight_adult'] = isset($in['flight_adult']) && $in['flight_adult'] !== '' ? wgFdxMoney($in['flight_adult']) : $row['flight_api_adult'];
        $row['flight_infant'] = isset($in['flight_infant']) && $in['flight_infant'] !== '' ? wgFdxMoney($in['flight_infant']) : $row['flight_api_infant'];
    }
    if ($cat === 'choose_own') {
        $o = strtoupper(wgFdxText($in['origin'] ?? '', 3));
        $d = strtoupper(wgFdxText($in['destination'] ?? 'GOI', 3));
        if ($o !== '' && !preg_match('/^[A-Z]{3}$/', $o)) wgFdxFail('Choose the city the flight leaves from.');
        if (!in_array($d, AirIqService::GOA, true)) wgFdxFail('The flight must land in Goa (Dabolim or Mopa).');
        $row['origin'] = $o ?: null;
        $row['destination'] = $d;
        $n = array_values(array_unique(array_filter(array_map('intval', (array)($in['nights_options'] ?? [])), function ($x) { return in_array($x, WG_FDX_NIGHTS, true); })));
        sort($n);
        $row['nights_options'] = json_encode($n);
        $row['valid_from'] = wgFdxDate($in['valid_from'] ?? '') ?: null;
        $row['valid_to'] = wgFdxDate($in['valid_to'] ?? '') ?: null;
        if ($row['valid_from'] && $row['valid_to'] && $row['valid_to'] < $row['valid_from']) wgFdxFail('"Sell until" must be on or after "sell from".');
        $row['seats_total'] = 0;   // seats come live from Air IQ for each date
    }

    // Hotels: typed in by hand, 3★ / 4★ / 5★, at most 5 per level.
    $hotels = [];
    $per = [3 => 0, 4 => 0, 5 => 0];
    foreach (array_slice($hotelsIn, 0, 30) as $h) {
        if (!is_array($h)) continue;
        $lvl = (int)($h['level'] ?? 0);
        if (!in_array($lvl, WG_FDX_LEVELS, true)) wgFdxFail('Each hotel must be 3★, 4★ or 5★.');
        $name = wgFdxText($h['name'] ?? '', 160);
        if (mb_strlen($name) < 2) wgFdxFail("A {$lvl}★ hotel has no name. Type the name or remove the empty hotel.");
        if (++$per[$lvl] > WG_FDX_MAX_HOTELS) wgFdxFail("{$lvl}★ can have at most " . WG_FDX_MAX_HOTELS . ' hotels.');
        $hotels[] = [
            'level' => $lvl, 'sort_order' => $per[$lvl], 'name' => $name,
            'area' => wgFdxText($h['area'] ?? '', 120), 'room_type' => wgFdxText($h['room_type'] ?? '', 120),
            'meal' => wgFdxText($h['meal'] ?? '', 40), 'description' => wgFdxText($h['description'] ?? '', 2000),
            'photos' => json_encode(wgFdxPhotos($h['photos'] ?? [])),
            'price_adult' => wgFdxMoney($h['price_adult'] ?? 0), 'price_child' => wgFdxMoney($h['price_child'] ?? 0),
            'single_extra' => wgFdxMoney($h['single_extra'] ?? 0), 'active' => isset($h['active']) && !$h['active'] ? 0 : 1,
        ];
    }

    $who = wgFdxActor($actor);
    $now = wgFdxNow();
    $publish = !empty($p['publish']);
    $pdo->beginTransaction();
    try {
        if ($old) {
            if ((int)$old['seats_sold'] > 0 && $cat !== 'choose_own' && $row['start_date'] !== $old['start_date']) {
                throw new RuntimeException('Bookings exist on this package, so its dates cannot change. Make a new package instead.');
            }
            $sets = [];
            $vals = [];
            foreach ($row as $k => $v) { $sets[] = "$k = ?"; $vals[] = $v; }
            $sets[] = 'updated_by = ?'; $vals[] = $who;
            $sets[] = 'updated_at = ?'; $vals[] = $now;
            $vals[] = $id;
            $pdo->prepare('UPDATE fdx_packages SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($vals);
            $pdo->prepare('DELETE FROM fdx_hotels WHERE package_id = ?')->execute([$id]);
        } else {
            $id = 'fdx_' . bin2hex(random_bytes(8));
            $row += ['id' => $id, 'status' => 'draft', 'seats_sold' => 0, 'created_by' => $who, 'updated_by' => $who, 'created_at' => $now, 'updated_at' => $now];
            $pdo->prepare('INSERT INTO fdx_packages (' . implode(', ', array_keys($row)) . ') VALUES (' . implode(', ', array_fill(0, count($row), '?')) . ')')
                ->execute(array_values($row));
        }
        $ins = $pdo->prepare('INSERT INTO fdx_hotels (id, package_id, level, sort_order, name, area, room_type, meal, description, photos, price_adult, price_child, single_extra, active)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
        foreach ($hotels as $h) {
            $ins->execute(['fdh_' . bin2hex(random_bytes(8)), $id, $h['level'], $h['sort_order'], $h['name'], $h['area'], $h['room_type'], $h['meal'],
                $h['description'], $h['photos'], $h['price_adult'], $h['price_child'], $h['single_extra'], $h['active']]);
        }
        $pdo->commit();
    } catch (RuntimeException $e) {
        $pdo->rollBack();
        wgFdxFail($e->getMessage());
    }
    // Saved. "Save and publish": goes live only when nothing is missing; otherwise it stays as it was and the list says why.
    $view = wgFdxView($pdo, wgFdxLoad($pdo, $id));
    $view['problems'] = wgFdxPublishProblems($view);
    $published = false;
    if ($publish && !$view['problems']) {
        $pdo->prepare("UPDATE fdx_packages SET status = 'published' WHERE id = ?")->execute([$id]);
        $view['status'] = 'published';
        $published = true;
    }
    // A live package that now misses something goes back to draft, so customers never see half a package.
    if (!$publish && $view['status'] === 'published' && $view['problems']) {
        $pdo->prepare("UPDATE fdx_packages SET status = 'draft' WHERE id = ?")->execute([$id]);
        $view['status'] = 'draft';
    }
    wgFdxRespond(['success' => true, 'package' => $view, 'published' => $published]);
}

/** Can customers see it? Live, and not yet started (fixed dates) / still on sale (choose own). */
function wgFdxOnSale(array $r): bool
{
    if ($r['status'] !== 'published') return false;
    $today = date('Y-m-d');
    if ($r['category'] === 'choose_own') return !$r['valid_to'] || $r['valid_to'] >= $today;
    return $r['start_date'] && $r['start_date'] > $today;
}

/** The customer's copy: active hotels only, no staff names, no Air IQ cost, no ticket ids. */
function wgFdxPublicView(array $v): array
{
    $v['hotels'] = array_values(array_filter($v['hotels'], function ($h) { return $h['active']; }));
    foreach ($v['hotels'] as &$h) unset($h['active']);
    unset($h);
    $levels = [];
    foreach (WG_FDX_LEVELS as $l) {
        $prices = array_map(function ($h) { return $h['price_adult']; }, array_filter($v['hotels'], function ($h) use ($l) { return $h['level'] === $l; }));
        $levels[$l] = ['count' => count($prices), 'from' => $prices ? min($prices) : 0];
    }
    $v['levels'] = $levels;
    $all = array_filter(array_column($levels, 'from'));
    $v['from_price'] = $all ? min($all) : 0;
    foreach (['onward', 'return'] as $k) {
        if ($v[$k]) { unset($v[$k]['ticket_id'], $v[$k]['price'], $v[$k]['infant_price'], $v[$k]['seats']); }
    }
    unset($v['created_by'], $v['updated_by'], $v['created_at'], $v['updated_at'], $v['flight_api_adult'], $v['flight_api_infant'],
          $v['seats_sold'], $v['hotel_count'], $v['problems']);
    return $v;
}

/** Public copy of one Air IQ flight (no ticket id: the booking finds the flight again live). */
function wgFdxPublicFlight(array $f): array
{
    return [
        'airline' => (string)$f['airline'], 'flight_number' => (string)$f['flight_number'],
        'from' => (string)($f['from'] ?? ''), 'to' => (string)($f['to'] ?? ''),
        'depart_date' => (string)$f['depart_date'], 'depart_time' => (string)$f['depart_time'],
        'arrive_date' => (string)$f['arrive_date'], 'arrive_time' => (string)$f['arrive_time'],
        'cabin_baggage' => (string)$f['cabin_baggage'], 'check_in_baggage' => (string)$f['check_in_baggage'],
        'price' => (float)$f['price'], 'infant_price' => (float)$f['infant_price'], 'seats' => (int)$f['seats'],
        'demo' => !empty($f['demo']),
    ];
}

// ── Choose Own (no admin package): the customer builds the trip step by step ─────────────────────────────

const WG_FDX_OWN_DAYS = 180;   // going dates offered: tomorrow up to this many days ahead

/** Air IQ cities with flights to Goa and back: [{ code, name, goa: [GOI|GOX…], back: [GOI|GOX…] }] */
function wgFdxOwnCities(): array
{
    $res = AirIqService::sectors();
    if (empty($res['success'])) return $res;
    $by = [];
    foreach ((array)$res['sectors'] as $s) {
        if (empty($s['to_goa']) || in_array($s['origin'], AirIqService::GOA, true)) continue;
        $c = $s['origin'];
        $name = trim((string)explode('//', (string)$s['sector'])[0]);
        if (strpos((string)$s['sector'], '//') === false) $name = '';   // demo rows: "DEL-GOI"
        if (!isset($by[$c])) $by[$c] = ['code' => $c, 'name' => $name, 'goa' => [], 'back' => []];
        if ($by[$c]['name'] === '' && $name !== '') $by[$c]['name'] = $name;
        if (!in_array($s['destination'], $by[$c]['goa'], true)) $by[$c]['goa'][] = $s['destination'];
    }
    foreach ((array)$res['sectors'] as $s) {
        if (!empty($s['from_goa']) && isset($by[$s['destination']]) && !in_array($s['origin'], $by[$s['destination']]['back'], true)) {
            $by[$s['destination']]['back'][] = $s['origin'];
        }
    }
    $list = array_values(array_filter($by, function ($c) { return $c['back']; }));   // a return flight must exist
    usort($list, function ($a, $b) { return strcmp($a['name'] ?: $a['code'], $b['name'] ?: $b['code']); });
    return ['success' => true, 'cities' => $list, 'demo' => !empty($res['demo'])];
}

/** The city the customer chose, checked against Air IQ's routes, or stop. */
function wgFdxOwnCity(array $p): array
{
    $code = strtoupper(trim((string)($p['origin'] ?? '')));
    if (!preg_match('/^[A-Z]{3}$/', $code)) wgFdxFail('Choose the city you fly from.');
    $all = wgFdxOwnCities();
    if (empty($all['success'])) wgFdxRespond($all);
    foreach ($all['cities'] as $c) if ($c['code'] === $code) return $c + ['demo' => $all['demo']];
    wgFdxFail('There are no flights to Goa from this city right now.', 404);
}

/** Cheapest flight with a seat on one day, over every Goa airport of the route. */
function wgFdxOwnCheapest(array $pairs, string $date): array
{
    $best = null; $count = 0; $demo = false;
    foreach ($pairs as [$a, $b]) {
        $res = AirIqService::search($a, $b, $date, 1);
        if (empty($res['success'])) continue;
        $demo = $demo || !empty($res['demo']);
        foreach ((array)$res['flights'] as $f) {
            $count++;
            if ((int)$f['seats'] < 1 || (float)$f['price'] <= 0) continue;
            if (!$best || (float)$f['price'] < (float)$best['price']) $best = $f + ['from' => $a, 'to' => $b];
        }
    }
    return [$best, $count, $demo];
}

/** Live price of a hotel picked on our Hotels page (Nuitee): same star level, a hotel or resort, cheapest room with our markup,
 *  for all adults and children (2-11) and all nights. */
function wgFdxOwnHotel(PDO $pdo, array $p): array
{
    require_once __DIR__ . '/LiteApiService.php';
    require_once __DIR__ . '/liteapi_actions.php';   // liteapiSell(), hotelbedsToInr()
    $hid = trim((string)($p['hotel_id'] ?? ''));
    if ($hid === '' || !preg_match('/^[A-Za-z0-9_-]{1,40}$/', $hid)) wgFdxFail('Choose a hotel.');
    $level = (int)($p['level'] ?? 0);
    if (!in_array($level, WG_FDX_LEVELS, true)) wgFdxFail('Choose a hotel level.');
    $nights = (int)($p['nights'] ?? 0);
    if (!in_array($nights, WG_FDX_NIGHTS, true)) wgFdxFail('Choose a stay of 2 to 6 nights.');
    $in = wgFdxDate($p['date'] ?? '');
    if (!$in || $in < date('Y-m-d', strtotime('+1 day')) || $in > date('Y-m-d', strtotime('+' . WG_FDX_OWN_DAYS . ' days'))) wgFdxFail('Choose your travel date first.');
    $out = date('Y-m-d', strtotime($in . " +{$nights} days"));
    $adults = max(1, min(9, (int)($p['adults'] ?? 2)));
    $kids = max(0, min(6, (int)($p['children'] ?? 0)));
    $rooms = max(1, (int)ceil($adults / 2));

    $res = LiteApiService::search($in, $out, $adults, false, $rooms, array_fill(0, $kids, 8));
    if (empty($res['success'])) return ['success' => false, 'error' => 'Hotel prices could not be loaded right now. Please try again.', 'http_code' => 502];
    foreach ((array)$res['hotels'] as $h) {
        if ((string)$h['id'] !== $hid) continue;
        if ((int)($h['stars'] ?? 0) !== $level || (($h['stay_group'] ?? 'hotel') !== 'hotel')) {
            return ['success' => false, 'error' => "This is not a {$level}-star hotel. Please choose a {$level}-star hotel.", 'http_code' => 409];
        }
        $best = null;
        foreach ((array)$h['rooms'] as $r) {
            $sell = liteapiSell($pdo, 'hotel', hotelbedsToInr((float)$r['total'], (string)$r['currency']));
            if ($sell > 0 && ($best === null || $sell < $best[0])) $best = [$sell, $r];
        }
        if (!$best) break;
        $total = round($best[0]);
        return ['success' => true, 'hotel' => [
            'id' => (string)$h['id'], 'name' => (string)($h['name'] ?? ''), 'level' => $level, 'photo' => (string)($h['photo'] ?? ''),
            'area' => (string)($h['area'] ?? ''), 'rating' => $h['rating'] ?? null, 'reviews' => (int)($h['review_count'] ?? 0),
            'room' => (string)($best[1]['name'] ?? ''), 'meal' => (string)($best[1]['meal'] ?? ''),
            'price' => $total, 'per_night' => round($total / $nights), 'rooms' => $rooms,
        ], 'checkin' => $in, 'checkout' => $out, 'nights' => $nights, 'adults' => $adults, 'children' => $kids];
    }
    return ['success' => false, 'error' => 'This hotel has no rooms on your dates. Please choose another hotel.', 'http_code' => 409];
}

function wgFdxHandle(PDO $pdo, string $action, array $p): void
{
    // Choose Own (public): cities → dates → fares → hotel price. No package, no login.
    if (strpos($action, 'fdx_own_') === 0) {
        if ($action === 'fdx_own_cities') wgFdxRespond(wgFdxOwnCities());
        if ($action === 'fdx_own_hotel') wgFdxRespond(wgFdxOwnHotel($pdo, $p));
        $city = wgFdxOwnCity($p);
        $first = date('Y-m-d', strtotime('+1 day'));
        $last = date('Y-m-d', strtotime('+' . WG_FDX_OWN_DAYS . ' days'));
        if ($action === 'fdx_own_dates') {
            $go = []; $back = []; $demo = false;
            foreach ($city['goa'] as $g) {
                $r = AirIqService::dates($city['code'], $g);
                if (!empty($r['success'])) { $demo = $demo || !empty($r['demo']); foreach ($r['dates'] as $d) if ($d >= $first && $d <= $last) $go[$d] = true; }
            }
            foreach ($city['back'] as $g) {
                $r = AirIqService::dates($g, $city['code']);
                if (!empty($r['success'])) foreach ($r['dates'] as $d) if ($d > $first && $d <= date('Y-m-d', strtotime($last . ' +6 days'))) $back[$d] = true;
            }
            $go = array_keys($go); $back = array_keys($back); sort($go); sort($back);
            wgFdxRespond(['success' => true, 'origin' => $city['code'], 'going' => $go, 'back' => $back, 'nights_options' => WG_FDX_NIGHTS, 'demo' => $demo || !empty($city['demo'])]);
        }
        if ($action === 'fdx_own_fare') {
            $date = wgFdxDate($p['date'] ?? '');
            $dir = (string)($p['dir'] ?? 'go') === 'back' ? 'back' : 'go';
            if (!$date || $date < $first) wgFdxFail('Choose a date from tomorrow onwards.');
            if ($date > date('Y-m-d', strtotime($last . ($dir === 'back' ? ' +6 days' : '')))) wgFdxFail('Choose a date in the next ' . WG_FDX_OWN_DAYS . ' days.');
            $pairs = $dir === 'go' ? array_map(function ($g) use ($city) { return [$city['code'], $g]; }, $city['goa'])
                                  : array_map(function ($g) use ($city) { return [$g, $city['code']]; }, $city['back']);
            [$best, $count, $demo] = wgFdxOwnCheapest($pairs, $date);
            wgFdxRespond(['success' => true, 'date' => $date, 'dir' => $dir, 'flight' => $best ? wgFdxPublicFlight($best) : null, 'count' => $count, 'demo' => $demo]);
        }
        wgFdxFail('Unknown action.', 404);
    }
    if ($action === 'fdx_list' || $action === 'fdx_get') {
        wgFdxEnsureTables($pdo);
        if ($action === 'fdx_get') {
            $row = wgFdxLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row || !wgFdxOnSale($row)) wgFdxFail('This package is not available any more.', 404);
            wgFdxRespond(['success' => true, 'package' => wgFdxPublicView(wgFdxView($pdo, $row)), 'demo' => !AirIqService::configured()]);
        }
        $cat = (string)($p['category'] ?? '');
        if (!isset(WG_FDX_CATEGORIES[$cat])) wgFdxFail('Choose the kind of package.');
        $st = $pdo->prepare("SELECT * FROM fdx_packages WHERE category = ? AND status = 'published' ORDER BY (start_date IS NULL), start_date, title");
        $st->execute([$cat]);
        $list = [];
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            if (!wgFdxOnSale($r)) continue;
            $v = wgFdxPublicView(wgFdxView($pdo, $r));
            unset($v['description']);
            foreach ($v['hotels'] as &$h) { $h = ['level' => $h['level'], 'photo' => $h['photos'][0] ?? '']; }
            unset($h);
            $list[] = $v;
        }
        wgFdxRespond(['success' => true, 'packages' => $list, 'demo' => !AirIqService::configured()]);
    }
    if (strpos($action, 'fdx_admin_') !== 0) wgFdxFail('Unknown action.', 404);
    $actor = wgRequireRoles($pdo, WG_ADMIN_ROLES);
    wgFdxEnsureTables($pdo);

    switch ($action) {
        case 'fdx_admin_list':
            $cat = (string)($p['category'] ?? '');
            if (!isset(WG_FDX_CATEGORIES[$cat])) wgFdxFail('Choose the kind of package.');
            $st = $pdo->prepare('SELECT * FROM fdx_packages WHERE category = ? ORDER BY (start_date IS NULL), start_date, title');
            $st->execute([$cat]);
            $list = array_map(function ($r) use ($pdo) { return wgFdxView($pdo, $r); }, $st->fetchAll(PDO::FETCH_ASSOC));
            wgFdxRespond(['success' => true, 'packages' => $list, 'air_iq_demo' => !AirIqService::configured()]);

        case 'fdx_admin_get':
            $row = wgFdxLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row) wgFdxFail('Package not found.', 404);
            $v = wgFdxView($pdo, $row);
            $v['problems'] = wgFdxPublishProblems($v);
            wgFdxRespond(['success' => true, 'package' => $v]);

        case 'fdx_admin_save':
            wgFdxSave($pdo, $p, $actor);

        case 'fdx_admin_status_set':
            $row = wgFdxLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row) wgFdxFail('Package not found.', 404);
            $status = (string)($p['status'] ?? '');
            if (!in_array($status, WG_FDX_STATUSES, true)) wgFdxFail('Choose draft, published or closed.');
            if ($status === 'published') {
                $bad = wgFdxPublishProblems(wgFdxView($pdo, $row));
                if ($bad) wgFdxFail("Not live yet. Fix these first:\n• " . implode("\n• ", $bad));
            }
            $pdo->prepare('UPDATE fdx_packages SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?')
                ->execute([$status, wgFdxActor($actor), wgFdxNow(), $row['id']]);
            wgFdxRespond(['success' => true, 'package' => wgFdxView($pdo, wgFdxLoad($pdo, $row['id']))]);

        case 'fdx_admin_delete':
            $row = wgFdxLoad($pdo, (string)($p['id'] ?? ''));
            if (!$row) wgFdxFail('Package not found.', 404);
            if ($row['status'] !== 'draft' || (int)$row['seats_sold'] > 0) wgFdxFail('Only a draft with no bookings can be deleted. Close it instead.');
            $pdo->beginTransaction();
            $pdo->prepare('DELETE FROM fdx_hotels WHERE package_id = ?')->execute([$row['id']]);
            $pdo->prepare('DELETE FROM fdx_packages WHERE id = ?')->execute([$row['id']]);
            $pdo->commit();
            wgFdxRespond(['success' => true]);
    }
    wgFdxFail('Unknown action.', 404);
}
