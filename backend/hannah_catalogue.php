<?php
/*
 * Hannah's view of what Wow Goa sells right now, read from the website's own database (Wow Goa only).
 * Used by hannah.php: the AI answers "do you have a Thar and how much is it?", "which hotels are in
 * Candolim?", "when is the next Stranger Trip?", "how do I book a guide?" from this. Adding, hiding,
 * repricing or removing anything in Admin is all it takes: nobody edits Hannah's files, and she never
 * learns from what visitors type.
 *
 * What she gets, for the services a question is about:
 * - the items a visitor can see: available cars and bikes, live hotels, published packages, active and
 *   approved activities, Stranger Trips departures open for booking, approved tour guides, Explore
 *   destinations; nothing from vendors whose services are suspended;
 * - their prices exactly as the website shows them: cars, bikes and packages with the markup rules
 *   applied (hannah_markup_price() = getMarkupPrice() in frontend/src/utils/pricingHelper.js), hotels,
 *   activities, trips and guides as listed;
 * - the "services" part of hannah-knowledge.json: how to book each service, and the cab fares (those
 *   live in the website's code, not in the database).
 *
 * Read only: it never writes to the database or creates it (api.php would run its setup on an empty one).
 * Cached for HANNAH_CATALOGUE_TTL seconds in Hannah's cache folder; if the database can't be read, the
 * last good copy is used. Not reachable from the web: backend/.htaccess serves only allow-listed files.
 */
declare(strict_types=1);

const HANNAH_CATALOGUE_TTL = 300;   // seconds: listings and prices are re-read at most every 5 minutes

// words that bring a service into the answer, besides the names of its own items and its "words" in the knowledge file
const HANNAH_SECTION_WORDS = [
    'cars' => ['car', 'suv', 'jeep', 'thar', 'sedan', 'hatchback', 'seater', 'self drive', 'selfdrive', 'four wheeler',
        'vehicle', 'rental', 'rent', 'drive', 'automatic', 'diesel', 'family car', 'deposit', 'licence', 'license'],
    'bikes' => ['bike', 'scooter', 'scooty', 'moped', 'motorcycle', 'motorbike', 'activa', 'bullet', 'enfield', 'two wheeler',
        'vehicle', 'rental', 'rent', 'ride', 'helmet', 'deposit'],
    'hotels' => ['hotel', 'stay', 'resort', 'room', 'villa', 'accommodation', 'homestay', 'lodge', 'check in', 'checkin',
        'pool', 'breakfast', 'star'],
    'packages' => ['package', 'honeymoon', 'holiday', 'itinerary', 'trip', 'vacation', 'family', 'friends trip',
        'advance'],
    'activities' => ['activity', 'activities', 'scuba', 'diving', 'dive', 'parasailing', 'water sport', 'watersport',
        'sightseeing', 'adventure', 'cruise', 'things to do', 'heritage', 'snorkel', 'snorkeling', 'trek',
        'boat', 'party', 'nightlife', 'night life', 'casino', 'club', 'dolphin'],
    'trips' => ['stranger', 'strangers', 'stranger trip', 'tribe', 'group trip', 'group tour', 'solo', 'travel alone',
        'meet new people', 'departure', 'captain', 'next trip', 'upcoming trip'],
    'guides' => ['guide', 'tour guide', 'local guide', 'walking tour', 'heritage walk', 'food trail', 'food walk'],
    'destinations' => ['destination', 'explore', 'international', 'abroad', 'overseas', 'outside goa', 'other places',
        'dubai', 'maldives', 'bali', 'thailand', 'europe'],
];

// too common in item names to say which service a question is about
const HANNAH_NAME_STOP = ['goa', 'goan', 'north', 'south', 'beach', 'with', 'and', 'the', 'for', 'from', 'days', 'nights',
    'day', 'night', 'pack', 'package', 'tour', 'trip', 'experience', 'resort', 'hotel', 'spa', 'automatic', 'manual',
    'seater', 'new', 'best', 'grand', 'luxury', 'classic', 'getaway', 'escape', 'explorer', 'adventure', 'wow',
    'india', 'asia', 'stranger', 'strangers', 'group', 'weekend',
    // places: a question about getting to Baga is not about the hotel named after it
    'baga', 'candolim', 'calangute', 'anjuna', 'vagator', 'panjim', 'panaji', 'benaulim', 'colva', 'palolem', 'arambol',
    'morjim', 'mapusa', 'margao', 'vasco', 'mopa', 'dabolim', 'airport', 'island', 'old', 'coastal', 'sunset', 'culture'];

/**
 * What a question (plus the visitor's last few messages) is about, as prompt text: for each matching
 * service its current items and prices, and how to book it. Nothing specific: a short overview.
 * $services: the "services" part of hannah-knowledge.json ({id: {title, words, prices, note, how}}).
 */
function hannah_catalogue_for(string $about, string $cacheDir, array $services = []): string
{
    $cat = hannah_catalogue($cacheDir);
    $text = ' ' . mb_strtolower((string)preg_replace('/[^\p{L}\p{N}]+/u', ' ', $about)) . ' ';
    $ids = array_values(array_unique(array_merge(array_keys($cat), array_filter(array_keys($services), function ($k) {
        return $k !== '' && $k[0] !== '_';
    }))));
    $picked = [];
    foreach ($ids as $id) {
        $words = array_merge(HANNAH_SECTION_WORDS[$id] ?? [], $cat[$id]['words'] ?? [], (array)($services[$id]['words'] ?? []));
        $words = array_values(array_filter(array_map(function ($w) { return mb_strtolower(trim((string)$w)); }, $words), 'strlen'));
        if (!$words) continue;
        $re = '/\b(' . implode('|', array_map(function ($w) { return preg_quote($w, '/'); }, $words)) . ')(s|es)?\b/u';
        if (preg_match($re, $text)) $picked[] = $id;
    }
    $out = [];
    if (!$picked) {
        // nothing specific: a short overview of what is listed, names and prices
        foreach ($cat as $sec) {
            $names = $sec['short'] ?? ($sec['names'] ?? []);
            if (!$names) { $out[] = $sec['title'] . ': none listed right now.'; continue; }
            $more = count($names) > 10 ? ' and ' . (count($names) - 10) . ' more' : '';
            $out[] = $sec['title'] . ': ' . implode(', ', array_slice($names, 0, 10)) . $more . '.';
        }
        return implode("\n", $out);
    }
    foreach ($picked as $id) {
        $sec = $cat[$id] ?? null;
        $svc = is_array($services[$id] ?? null) ? $services[$id] : [];
        $title = $sec['title'] ?? hannah_clean($svc['title'] ?? ucfirst($id), 80);
        $out[] = $title . ':';
        if ($sec !== null) {
            if (!$sec['lines']) $out[] = '- none listed on the website right now';
            foreach ($sec['lines'] as $l) $out[] = '- ' . $l;
            if (!empty($sec['common'])) $out[] = '(' . $sec['common'] . ')';
        }
        foreach ((array)($svc['prices'] ?? []) as $p) $out[] = '- ' . hannah_clean($p, 300);
        if (!empty($svc['note'])) $out[] = hannah_clean($svc['note'], 500);
        if (!empty($svc['how'])) $out[] = 'How it works: ' . hannah_clean($svc['how'], 600);
    }
    return mb_substr(implode("\n", $out), 0, 9000);
}

/** All database sections: [id => [title, lines, names, words, common]], cached. [] when nothing can be read. */
function hannah_catalogue(string $cacheDir): array
{
    $file = rtrim($cacheDir, '/\\') . '/catalogue-v2.json';
    $old = is_file($file) ? json_decode((string)@file_get_contents($file), true) : null;
    if (is_array($old) && time() - (int)@filemtime($file) < HANNAH_CATALOGUE_TTL) return $old;

    $pdo = hannah_site_db();
    if (!$pdo) return is_array($old) ? $old : [];
    $markups = hannah_rows($pdo, 'SELECT * FROM markups');   // same rows, same order as the website gets them
    $active = "(is_available = 1 OR is_available IS NULL)";
    $today = gmdate('Y-m-d');

    // cars and bikes: the price the listing shows (markup applied) and the deposit, ready to print
    $vehicles = function (array $rows, string $type) use ($markups): array {
        foreach ($rows as &$r) {
            $base = (float)($r['price'] ?? 0);
            $r['_price'] = hannah_markup_price($base, (string)(($r['vendor_id'] ?? '') ?: 'global'), $type, (string)($r['id'] ?? ''), $markups, 'b2c');
            $dep = (float)($r['security_deposit'] ?? 0);
            $r['_deposit'] = $dep > 0 ? hannah_inr($dep) : '';
        }
        return $rows;
    };
    $packages = hannah_site_rows($pdo, 'packages', "(LOWER(status) = 'published' OR status IS NULL OR status = '')");
    foreach ($packages as &$p) {
        $p['_price'] = hannah_markup_price((float)($p['price'] ?? 0), (string)(($p['vendor_id'] ?? '') ?: 'global'), 'packages', (string)($p['id'] ?? ''), $markups, 'b2c');
        $p['_advance'] = ((int)($p['advance_percentage'] ?? 0) ?: 25) . '%';
    }
    unset($p);
    $guides = hannah_rows($pdo, "SELECT * FROM tour_guides WHERE status = 'APPROVED' AND is_active = 1 LIMIT 100");
    foreach ($guides as &$g) $g['name'] = $g['display_name'] ?? '';
    unset($g);

    $vehicleRules = ['km_limit' => '%s', 'fuel_policy' => 'fuel policy %s', '_deposit' => 'refundable security deposit %s, collected at handover and refunded after the return check',
        'delivery_options' => 'pickup or delivery: %s'];
    $cat = [
        'cars' => hannah_section('Self-drive cars (price per day)', $vehicles(hannah_site_rows($pdo, 'cars', $active), 'cars'), 'hannah_car_line',
            $vehicleRules + ['min_age' => 'driver %s+']),
        'bikes' => hannah_section('Bikes and scooters (price per day)', $vehicles(hannah_site_rows($pdo, 'bikes', $active), 'bikes'), 'hannah_bike_line',
            $vehicleRules + ['min_age' => 'rider %s+', 'helmets_included' => '%s helmets included']),
        'hotels' => hannah_section('Hotels (price per night)', hannah_site_rows($pdo, 'hotels', "$active AND (hotel_status = 'Live' OR hotel_status IS NULL OR hotel_status = '')"), 'hannah_hotel_line',
            ['checkin_time' => 'check-in from %s', 'checkout_time' => 'check-out by %s']),
        'packages' => hannah_section('Holiday packages (price per person)', $packages, 'hannah_package_line',
            ['_advance' => 'book by paying in full, or pay a %s advance to hold the booking and the balance later']),
        'activities' => hannah_section('Activities and sightseeing (price per person)', hannah_site_rows($pdo, 'add_ons',
            "(is_active = 1 OR is_active IS NULL) AND (vendor_id IS NULL OR vendor_id = '' OR LOWER(approval_status) = 'approved' OR approval_status IS NULL OR approval_status = '')"), 'hannah_activity_line', []),
        // published departures that haven't started and are still taking bookings
        'trips' => hannah_section('Stranger Trips (group trips) open for booking (price per person, taxes included)', hannah_site_rows($pdo, 'tribe_departures',
            "status = 'PUBLISHED' AND start_date >= '$today' AND (booking_close_date IS NULL OR booking_close_date = '' OR booking_close_date >= '$today')",
            'start_date'), 'hannah_trip_line', []),
        'guides' => hannah_section('Verified tour guides (rates set by each guide, paid directly to the guide)', $guides, 'hannah_guide_line', []),
        'destinations' => hannah_section('Destinations on the Explore page', hannah_site_rows($pdo, 'destinations', '1 = 1'), 'hannah_destination_line', []),
    ];
    $pdo = null;
    if (!is_dir(dirname($file))) @mkdir(dirname($file), 0750, true);
    @file_put_contents($file . '.tmp', json_encode($cat, JSON_UNESCAPED_UNICODE));
    @rename($file . '.tmp', $file);
    return $cat;
}

/**
 * The price a visitor sees: getMarkupPrice() from frontend/src/utils/pricingHelper.js, rule for rule
 * (first matching active rule: this item, this vendor + service, this vendor + all services, all vendors
 * + this service, all vendors + all services). Keep the two in step.
 */
function hannah_markup_price(float $base, string $vendorId, string $type, string $itemId, array $markups, string $channel = 'b2c'): int
{
    if (!$markups) return (int)round($base);
    if ($base <= 0) return 0;
    $s = function ($v): string { return $v === null ? '' : (string)$v; };
    $empty = function ($v): bool { return $v === null || $v === '' || $v === 0 || $v === false; };
    $active = function (array $r): bool {
        return !(($r['is_active'] ?? null) === 0 || ($r['is_active'] ?? null) === false || ($r['status'] ?? null) === 'Inactive');
    };
    $chan = function (array $r) use ($s, $channel): bool {
        $ch = strtolower(trim($s($r['target_channel'] ?? '') ?: 'all'));
        return $ch === '' || $ch === 'all' || $ch === strtolower(trim($channel ?: 'b2c'));
    };
    $vehicle = ['car', 'cars', 'bike', 'bikes', 'vehicle', 'vehicles', 'scooter', 'scooters'];
    $acts = ['activity', 'activities', 'sightseeing'];
    $typeOk = function (array $r) use ($s, $type, $vehicle, $acts): bool {
        $rule = strtolower(trim($s($r['service_type'] ?? '') ?: $s($r['entity_type'] ?? '')));
        $req = strtolower(trim($type));
        if ($rule === '' || $rule === 'all') return true;
        if ($rule === $req || preg_replace('/s$/', '', $rule) === preg_replace('/s$/', '', $req)) return true;
        if (in_array($req, $vehicle, true) && in_array($rule, ['vehicle', 'vehicles', 'car', 'cars', 'bike', 'bikes'], true)) return true;
        if (in_array($req, $acts, true) && in_array($rule, $acts, true)) return true;
        return false;
    };
    $vid = trim($vendorId);
    // JavaScript's String(): null becomes 'null', so a rule without a vendor never equals a vendor id
    $js = function ($v): string { return $v === null ? 'null' : ($v === true ? 'true' : ($v === false ? 'false' : (string)$v)); };
    $notAllSvc = function (array $r): bool { return ($r['service_type'] ?? null) !== 'all' && ($r['entity_type'] ?? null) !== 'all'; };
    $allSvc = function (array $r) use ($empty): bool {
        return ($r['service_type'] ?? null) === 'all' || ($r['entity_type'] ?? null) === 'all' || $empty($r['service_type'] ?? null);
    };
    $globalVendor = function (array $r) use ($empty): bool {
        $v = $r['vendor_id'] ?? null;
        return $v === 'all' || $empty($v) || $v === 'global';
    };
    $itemAll = function (array $r) use ($empty): bool { return ($r['item_id'] ?? null) === 'all' || $empty($r['item_id'] ?? null); };
    $steps = [
        function ($r) use ($active, $chan, $typeOk, $js, $vid, $itemId) {
            return $active($r) && $chan($r) && $typeOk($r) && $js($r['vendor_id'] ?? null) === $vid && $js($r['item_id'] ?? null) === $itemId && ($r['item_id'] ?? null) !== 'all';
        },
        function ($r) use ($active, $chan, $typeOk, $js, $vid, $itemAll, $notAllSvc) {
            return $active($r) && $chan($r) && $typeOk($r) && $js($r['vendor_id'] ?? null) === $vid && $itemAll($r) && $notAllSvc($r);
        },
        function ($r) use ($active, $chan, $js, $vid, $allSvc) {
            return $active($r) && $chan($r) && $js($r['vendor_id'] ?? null) === $vid && $allSvc($r);
        },
        function ($r) use ($active, $chan, $typeOk, $globalVendor, $itemAll, $notAllSvc) {
            return $active($r) && $chan($r) && $typeOk($r) && $globalVendor($r) && $itemAll($r) && $notAllSvc($r);
        },
        function ($r) use ($active, $chan, $globalVendor, $allSvc) {
            return $active($r) && $chan($r) && $globalVendor($r) && $allSvc($r);
        },
    ];
    $rule = null;
    foreach ($steps as $match) {
        foreach ($markups as $m) if ($match($m)) { $rule = $m; break 2; }
    }
    if ($rule !== null) {
        $mType = $s($rule['markup_type'] ?? '') ?: ((float)($rule['amount'] ?? 0) > 0 ? 'fixed' : 'percentage');
        $raw = array_key_exists('markup_value', $rule) ? $rule['markup_value'] : ($mType === 'percentage' ? ($rule['percentage'] ?? null) : ($rule['amount'] ?? null));
        $val = is_numeric($raw) ? (float)$raw : (is_string($raw) && preg_match('/^\s*[-+]?\d*\.?\d+/', $raw, $mm) ? (float)$mm[0] : NAN);
        if (!is_nan($val) && $val > 0) {
            if ($mType === 'flat' || $mType === 'fixed') return (int)round($base + $val);
            if ($mType === 'percentage') return (int)round($base + $base * ($val / 100));
        }
    }
    return (int)round($base);
}

/** ₹ in Indian digit grouping: ₹3,520 / ₹1,25,000 */
function hannah_inr(float $n): string
{
    $n = (int)round($n);
    $s = (string)abs($n);
    if (strlen($s) > 3) {
        $last = substr($s, -3);
        $rest = substr($s, 0, -3);
        $rest = (string)preg_replace('/\B(?=(\d{2})+(?!\d))/', ',', $rest);
        $s = $rest . ',' . $last;
    }
    return ($n < 0 ? '-' : '') . '₹' . $s;
}

/** The website's database, read only; null if it can't be opened. */
function hannah_site_db(): ?PDO
{
    try {
        if (!defined('DB_CONNECTION') && is_file(__DIR__ . '/config.php')) require_once __DIR__ . '/config.php';
        $conn = defined('DB_CONNECTION') ? strtolower((string)DB_CONNECTION) : 'sqlite';
        if ($conn === 'mysql' && defined('DB_HOST') && DB_HOST) {
            try {
                return new PDO('mysql:host=' . DB_HOST . ';port=' . DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS,
                    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 3]);
            } catch (Throwable $e) {
                // same as api.php: SQLite when MySQL is unreachable
            }
        }
        $file = __DIR__ . '/database.sqlite';
        if (!is_file($file)) return null;
        $opts = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 3];
        // read-only flag: Pdo\Sqlite constants from PHP 8.4 (the PDO:: ones are deprecated there)
        $ro = class_exists('Pdo\\Sqlite') ? ['Pdo\\Sqlite::ATTR_OPEN_FLAGS', 'Pdo\\Sqlite::OPEN_READONLY']
            : ['PDO::SQLITE_ATTR_OPEN_FLAGS', 'PDO::SQLITE_OPEN_READONLY'];
        if (defined($ro[0]) && defined($ro[1])) {
            try {
                return new PDO('sqlite:' . $file, null, null, $opts + [constant($ro[0]) => constant($ro[1])]);
            } catch (Throwable $e) {
                // read-only open can fail on some hosts (WAL files); we still only ever SELECT
            }
        }
        return new PDO('sqlite:' . $file, null, null, $opts);
    } catch (Throwable $e) {
        return null;
    }
}

/** Rows of a query; [] when the table doesn't exist (yet). */
function hannah_rows(PDO $pdo, string $sql): array
{
    try {
        $st = $pdo->query($sql);
        return $st ? $st->fetchAll(PDO::FETCH_ASSOC) : [];
    } catch (Throwable $e) {
        return [];
    }
}

/**
 * Visible rows of one table (suspended vendors left out when the table has vendors). [] when the table
 * doesn't exist yet. $order: column to sort by.
 */
function hannah_site_rows(PDO $pdo, string $table, string $where, string $order = ''): array
{
    $notSuspended = "(vendor_id IS NULL OR vendor_id = '' OR vendor_id NOT IN (SELECT vendor_id FROM vendor_wallets WHERE services_suspended = 1))";
    $orderBy = $order !== '' ? " ORDER BY $order" : '';
    foreach (["$where AND $notSuspended", $where] as $w) {
        try {
            $st = $pdo->query("SELECT * FROM $table WHERE $w$orderBy LIMIT 200");
            if ($st) return $st->fetchAll(PDO::FETCH_ASSOC);
        } catch (Throwable $e) {
            // no vendor_wallets table (or an older schema): try without that filter
        }
    }
    return [];
}

/**
 * One section. $rules: fields that are usually the same for every item (km limit, deposit, check-in…):
 * said once for the section when they are, or on each item when they differ.
 */
function hannah_section(string $title, array $rows, callable $line, array $rules): array
{
    $common = [];
    $each = [];
    foreach ($rules as $field => $fmt) {
        $vals = [];
        foreach ($rows as $r) {
            $v = hannah_clean($r[$field] ?? '', 120);
            if ($v !== '' && $v !== '0') $vals[$v] = true;
        }
        if (count($vals) === 1) $common[] = sprintf($fmt, array_key_first($vals));
        elseif (count($vals) > 1) $each[$field] = $fmt;
    }
    $lines = [];
    $short = [];
    $names = [];
    $words = [];
    foreach ($rows as $r) {
        $name = hannah_clean($r['name'] ?? ($r['title'] ?? ''), 90);
        if ($name === '' || isset($names[mb_strtolower($name)])) continue;
        $names[mb_strtolower($name)] = $name;
        $extra = [];
        foreach ($each as $field => $fmt) {
            $v = hannah_clean($r[$field] ?? '', 120);
            if ($v !== '' && $v !== '0') $extra[] = sprintf($fmt, $v);
        }
        $lines[] = mb_substr($line($name, $r) . ($extra ? '; ' . implode('; ', $extra) : ''), 0, 560);
        // for the overview: the name and its price only ('Honda Activa 6G ₹450 per day')
        $short[] = $name . (preg_match('/: ((?:from )?₹[^;]+|price on request)/u', end($lines), $pm) ? ' ' . $pm[1] : '');
        foreach (preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($name)) ?: [] as $w) {
            if (mb_strlen($w) >= 3 && !preg_match('/^\d+$/', $w) && !in_array($w, HANNAH_NAME_STOP, true)) $words[$w] = true;
        }
        if (count($lines) >= 40) break;
    }
    return [
        'title' => $title,
        'lines' => $lines,
        'names' => array_values($names),
        'short' => $short,
        'words' => array_keys($words),
        'common' => $common ? 'For all of them: ' . implode('; ', $common) : '',
    ];
}

function hannah_clean($v, int $max): string
{
    $s = (string)preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string)$v);
    $s = trim((string)preg_replace('/\s+/u', ' ', $s));
    return mb_substr($s, 0, $max);
}

function hannah_join(array $parts): string
{
    return implode(', ', array_values(array_filter(array_map(function ($p) { return hannah_clean($p, 120); }, $parts), 'strlen')));
}

function hannah_list($v, int $max = 5): string
{
    $list = is_string($v) ? json_decode($v, true) : $v;
    if (!is_array($list)) $list = is_string($v) ? array_map('trim', explode(',', str_replace(['[', ']', '"'], '', $v))) : [];
    return hannah_join(array_slice(array_values(array_filter(array_map('strval', $list), 'strlen')), 0, $max));
}

function hannah_seats($v): string
{
    $v = hannah_clean($v, 20);
    return preg_match('/^\d+$/', $v) ? $v . ' seats' : $v;
}

function hannah_price_text($v, string $unit): string
{
    $n = (float)$v;
    return $n > 0 ? hannah_inr($n) . ' ' . $unit : 'price on request';
}

function hannah_car_line(string $name, array $r): string
{
    $d = hannah_join([$r['category'] ?? '', hannah_seats($r['seating'] ?? ''), $r['fuel'] ?? '', $r['transmission'] ?? '', $r['location'] ?? '']);
    return $name . ($d !== '' ? ' (' . $d . ')' : '') . ': ' . hannah_price_text($r['_price'] ?? 0, 'per day');
}

function hannah_bike_line(string $name, array $r): string
{
    $d = hannah_join([$r['category'] ?? '', $r['engine'] ?? '', $r['location'] ?? '']);
    return $name . ($d !== '' ? ' (' . $d . ')' : '') . ': ' . hannah_price_text($r['_price'] ?? 0, 'per day');
}

function hannah_hotel_line(string $name, array $r): string
{
    $stars = (int)($r['stars'] ?? 0);
    $type = hannah_clean($r['property_type'] ?? '', 40);
    $kind = trim(($stars > 0 ? $stars . '-star ' : '') . $type);
    $d = hannah_join([$kind, $r['location'] ?? ($r['area'] ?? '')]);
    $amen = hannah_list($r['amenities'] ?? '', 6);
    return $name . ($d !== '' ? ' (' . $d . ')' : '') . ': from ' . hannah_price_text($r['price'] ?? 0, 'per night')
        . ($amen !== '' ? '; ' . $amen : '');
}

function hannah_yes($v): bool
{
    return in_array(strtolower(trim((string)$v)), ['1', 'yes', 'true', 'included', 'y'], true);
}

// the *_included fields hold what is included ("4-Star Candolim Beach Resort", "Breakfast Included"), or 1/0.
// Flights are left out: the package page works them out from several fields, and many are optional add-ons.
function hannah_package_line(string $name, array $r): string
{
    $inc = [];
    foreach (['hotel_included' => 'stay', 'car_included' => 'car', 'pickup_drop_included' => 'airport pickup and drop',
        'food_included' => 'meals'] as $f => $label) {
        $v = hannah_clean($r[$f] ?? '', 80);
        if ($v === '' || in_array(strtolower($v), ['0', 'no', 'false', 'none', 'null'], true)) continue;
        $inc[] = hannah_yes($v) ? $label : $label . ': ' . $v;
    }
    if (hannah_yes($r['driver_included'] ?? '')) $inc[] = 'driver';
    $places = hannah_clean(str_replace('|', ',', (string)($r['places_included'] ?? '')), 150);
    $d = hannah_join([$r['duration'] ?? '', $r['tag'] ?? '', $r['destination'] ?? '']);
    return $name . ($d !== '' ? ' (' . $d . ')' : '') . ': ' . hannah_price_text($r['_price'] ?? 0, 'per person')
        . ($places !== '' ? '; places: ' . $places : '')
        . ($inc ? '; includes ' . implode('; ', $inc) : '');
}

function hannah_date(string $ymd): string
{
    $t = strtotime($ymd . ' 00:00:00 UTC');
    return $t ? gmdate('j M Y', $t) : $ymd;
}

function hannah_trip_line(string $name, array $r): string
{
    $from = hannah_clean($r['start_date'] ?? '', 10);
    $to = hannah_clean($r['end_date'] ?? '', 10);
    $dates = $from !== '' ? hannah_date($from) . ($to !== '' ? ' to ' . hannah_date($to) : '') : '';
    $close = hannah_clean($r['booking_close_date'] ?? '', 10);
    $about = hannah_clean($r['description'] ?? '', 110);
    return $name . ($dates !== '' ? ' (' . $dates . ')' : '') . ': ' . hannah_price_text($r['trip_price_per_person'] ?? 0, 'per person')
        . ($close !== '' ? '; bookings close ' . hannah_date($close) : '')
        . ($about !== '' ? '; ' . $about : '');
}

function hannah_guide_line(string $name, array $r): string
{
    $years = (int)($r['experience_years'] ?? 0);
    $bits = array_filter([
        $years > 0 ? $years . ($years === 1 ? ' year' : ' years') . ' experience' : '',
        ($l = hannah_list($r['languages'] ?? '')) !== '' ? 'speaks ' . $l : '',
        ($a = hannah_list($r['service_areas'] ?? '')) !== '' ? 'areas: ' . $a : '',
        ($e = hannah_list($r['expertise'] ?? '')) !== '' ? 'expertise: ' . $e : '',
    ], 'strlen');
    $rates = array_filter([
        (int)($r['price_hourly'] ?? 0) > 0 ? hannah_inr((float)$r['price_hourly']) . ' per hour' : '',
        (int)($r['price_half_day'] ?? 0) > 0 ? hannah_inr((float)$r['price_half_day']) . ' half day' : '',
        (int)($r['price_full_day'] ?? 0) > 0 ? hannah_inr((float)$r['price_full_day']) . ' full day' : '',
    ], 'strlen');
    return $name . ($bits ? ' (' . implode('; ', $bits) . ')' : '') . ': ' . ($rates ? implode(', ', $rates) : 'price on request');
}

function hannah_destination_line(string $name, array $r): string
{
    $d = hannah_join([$r['region'] ?? '', $r['tag'] ?? '']);
    $about = hannah_clean($r['description'] ?? '', 90);
    return $name . ($d !== '' ? ' (' . $d . ')' : '') . ($about !== '' ? ': ' . $about : '');
}

function hannah_activity_line(string $name, array $r): string
{
    $d = hannah_join([$r['type'] ?? '', $r['category'] ?? '', $r['location'] ?? '', $r['duration'] ?? '']);
    $about = hannah_clean($r['description'] ?? '', 110);
    return $name . ($d !== '' ? ' (' . $d . ')' : '') . ': ' . hannah_price_text($r['price'] ?? 0, 'per person')
        . ($about !== '' ? '; ' . $about : '');
}
