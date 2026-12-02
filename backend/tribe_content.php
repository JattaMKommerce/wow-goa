<?php
/**
 * WOWGOA Tribe - "Stranger Trips" trip page content (PDF handover §5 trip page, §9 trip builder content).
 *
 *   - Photo gallery: as many photos as the admin wants (up to TRIBE_MAX_GALLERY per trip, to keep the page fast).
 *     The first photo is the cover (also kept in image_url for older screens).
 *   - Highlights, day-by-day itinerary, what is included / not included, pickup and meeting point, policies.
 *   - "Copy from linked trip package": takes the photos and texts of the package the departure is linked to
 *     (packages table, built in the existing Trip Package Builder) so the admin does not type them twice.
 *     It only fills the form; nothing is saved until the admin clicks Save.
 * Content is text only. Prices, seats and rooms stay in the departure / room block rules.
 */

const TRIBE_MAX_GALLERY = 50;
const TRIBE_MAX_ITINERARY_DAYS = 31;
const TRIBE_MAX_LIST_LINES = 40;

function tribeContentEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    foreach ([
        'gallery_json' => 'TEXT',      // ["https://...", "/backend/uploads/..."] first = cover
        'highlights' => 'TEXT',        // one per line
        'itinerary_json' => 'TEXT',    // [{"day":1,"title":"...","details":"..."}]
        'inclusions' => 'TEXT',        // one per line
        'exclusions' => 'TEXT',        // one per line
        'pickup_info' => 'TEXT',
        'policies' => 'TEXT',          // cancellation and trip policies shown before booking (PDF §16)
    ] as $col => $def) {
        if (!tribeColumnExists($pdo, 'tribe_departures', $col)) $pdo->exec("ALTER TABLE tribe_departures ADD COLUMN $col $def");
    }
}

function tribeIsImageUrl(string $u): bool {
    return $u !== '' && strlen($u) <= 500 && (bool)preg_match('#^(https?://|/)[^\s<>"\']+$#i', $u);
}

/** Lines of a list: trimmed, empty lines dropped, at most TRIBE_MAX_LIST_LINES of 300 characters. */
function tribeLines($v): array {
    $raw = is_array($v) ? $v : preg_split('/\r\n|\r|\n/', (string)$v);
    $out = [];
    foreach ($raw as $l) {
        $l = tribeText(preg_replace('/^\s*[-•*✓✔]\s*/u', '', (string)$l), 300);
        if ($l !== '') $out[] = $l;
    }
    if (count($out) > TRIBE_MAX_LIST_LINES) tribeFail('A list can have at most ' . TRIBE_MAX_LIST_LINES . ' lines.');
    return $out;
}

/** Validates the content fields of a departure. Returns column => value for the fields that were sent (or kept). */
function tribeCleanContent(array $p, ?array $existing): array {
    $out = [];
    // Gallery
    if (array_key_exists('gallery', $p)) {
        $g = is_array($p['gallery']) ? $p['gallery'] : [];
        $clean = [];
        foreach ($g as $u) {
            $u = trim((string)$u);
            if ($u === '') continue;
            if (!tribeIsImageUrl($u)) tribeFail('Each photo must be a web address (https://...) or an uploaded file (/uploads/...).');
            if (!in_array($u, $clean, true)) $clean[] = $u;
        }
        if (count($clean) > TRIBE_MAX_GALLERY) tribeFail('A trip can have at most ' . TRIBE_MAX_GALLERY . ' photos.');
        $out['gallery_json'] = $clean ? json_encode($clean) : null;
        $out['image_url'] = $clean[0] ?? null; // cover = first photo
    }
    // Itinerary
    if (array_key_exists('itinerary', $p)) {
        $days = is_array($p['itinerary']) ? $p['itinerary'] : [];
        if (count($days) > TRIBE_MAX_ITINERARY_DAYS) tribeFail('The itinerary can have at most ' . TRIBE_MAX_ITINERARY_DAYS . ' days.');
        $clean = [];
        foreach (array_values($days) as $i => $d) {
            $title = tribeText($d['title'] ?? '', 150);
            $details = tribeText($d['details'] ?? '', 3000);
            if ($title === '' && $details === '') continue;
            if ($title === '') tribeFail('Day ' . ($i + 1) . ' of the itinerary needs a title.');
            $clean[] = ['day' => count($clean) + 1, 'title' => $title, 'details' => $details];
        }
        $out['itinerary_json'] = $clean ? json_encode($clean) : null;
    }
    foreach (['highlights', 'inclusions', 'exclusions'] as $k) {
        if (array_key_exists($k, $p)) { $l = tribeLines($p[$k]); $out[$k] = $l ? implode("\n", $l) : null; }
    }
    if (array_key_exists('pickup_info', $p)) { $v = tribeText($p['pickup_info'], 2000); $out['pickup_info'] = $v !== '' ? $v : null; }
    if (array_key_exists('policies', $p)) { $v = tribeText($p['policies'], 5000); $out['policies'] = $v !== '' ? $v : null; }
    return $out;
}

/** Content for screens (admin and public). */
function tribeContentOut(array $d): array {
    $gallery = json_decode((string)($d['gallery_json'] ?? ''), true);
    if (!is_array($gallery)) $gallery = [];
    if (!$gallery && !empty($d['image_url'])) $gallery = [$d['image_url']]; // departures from before the gallery
    $split = fn($s) => $s === null || $s === '' ? [] : array_values(array_filter(array_map('trim', explode("\n", (string)$s)), 'strlen'));
    $itin = json_decode((string)($d['itinerary_json'] ?? ''), true);
    return [
        'gallery' => array_values($gallery),
        'highlights' => $split($d['highlights'] ?? ''),
        'itinerary' => is_array($itin) ? $itin : [],
        'inclusions' => $split($d['inclusions'] ?? ''),
        'exclusions' => $split($d['exclusions'] ?? ''),
        'pickup_info' => (string)($d['pickup_info'] ?? ''),
        'policies' => (string)($d['policies'] ?? ''),
    ];
}

// ---------------------------------------------------------------------------
// Copy from the linked trip package (packages table). Fills the form only.
// ---------------------------------------------------------------------------

function tribeActPackageContent(PDO $pdo, array $p): void {
    $id = trim((string)($p['package_id'] ?? ''));
    $st = $pdo->prepare('SELECT * FROM packages WHERE id = ?');
    $st->execute([$id]);
    $pkg = $st->fetch(PDO::FETCH_ASSOC);
    if (!$pkg) tribeFail('That trip package was not found.', 404);

    $json = function ($v) { $d = is_string($v) ? json_decode($v, true) : $v; return is_array($d) ? $d : null; };
    // Photos: images_json, then image_url / image
    $gallery = [];
    foreach (array_merge($json($pkg['images_json'] ?? '') ?? [], [$pkg['image_url'] ?? '', $pkg['image'] ?? '']) as $u) {
        $u = is_array($u) ? (string)($u['url'] ?? ($u['src'] ?? '')) : trim((string)$u);
        if (tribeIsImageUrl($u) && !in_array($u, $gallery, true)) $gallery[] = $u;
    }
    // Itinerary: [{day, title, activities | morning / afternoon / evening | description}]
    $itin = [];
    foreach ($json($pkg['day_wise_itinerary'] ?? '') ?? [] as $i => $d) {
        if (!is_array($d)) continue;
        $parts = [];
        foreach (['description' => '', 'activities' => '', 'morning' => 'Morning: ', 'afternoon' => 'Afternoon: ', 'evening' => 'Evening: '] as $k => $label) {
            $v = $d[$k] ?? '';
            if (is_array($v)) $v = implode(', ', array_map('strval', $v));
            $v = trim((string)$v);
            if ($v !== '') $parts[] = $label . $v;
        }
        $title = trim((string)($d['title'] ?? ''));
        if ($title === '' && !$parts) continue;
        $itin[] = ['day' => count($itin) + 1, 'title' => mb_substr($title !== '' ? $title : 'Day ' . ($i + 1), 0, 150), 'details' => mb_substr(implode("\n", $parts), 0, 3000)];
    }
    // Highlights / inclusions / exclusions: JSON lists or {inclusions:[], exclusions:[]}
    $toLines = function ($v) {
        if (!is_array($v)) return [];
        return array_values(array_filter(array_map(fn($x) => trim(is_array($x) ? (string)($x['text'] ?? ($x['title'] ?? ($x['name'] ?? ''))) : (string)$x), $v), 'strlen'));
    };
    $highlights = $toLines($json($pkg['highlights_json'] ?? ''));
    $ie = $json($pkg['inclusions_exclusions_json'] ?? '') ?? [];
    $inc = $toLines($ie['inclusions'] ?? ($ie['included'] ?? []));
    $exc = $toLines($ie['exclusions'] ?? ($ie['excluded'] ?? []));
    tribeJson(['success' => true, 'package' => ['id' => $pkg['id'], 'name' => $pkg['name']], 'content' => [
        'gallery' => array_slice($gallery, 0, TRIBE_MAX_GALLERY),
        'itinerary' => array_slice($itin, 0, TRIBE_MAX_ITINERARY_DAYS),
        'highlights' => array_slice($highlights, 0, TRIBE_MAX_LIST_LINES),
        'inclusions' => array_slice($inc, 0, TRIBE_MAX_LIST_LINES),
        'exclusions' => array_slice($exc, 0, TRIBE_MAX_LIST_LINES),
        'policies' => mb_substr(trim((string)($pkg['cancellation_policy'] ?? '')), 0, 5000),
        'description' => mb_substr(trim((string)($pkg['description'] ?? '')), 0, 5000),
    ]]);
}
