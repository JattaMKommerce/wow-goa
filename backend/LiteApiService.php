<?php
/**
 * LiteApiService.php
 * Nuitee LiteAPI: Goa hotel list, hotel details and live room prices. READ-ONLY for now
 * (no booking yet). Key: LITEAPI_KEY in backend/.env (sand_... = test, prod_... = live).
 *
 * Results are cached on disk so the Hotels page stays fast and uses few API calls:
 * hotel list 24 h, hotel details 7 days, room prices 10 minutes.
 * The key is never sent to the browser and never written into an error message.
 */
final class LiteApiService
{
    const BASE = 'https://api.liteapi.travel/v3.0';
    const BOOK_BASE = 'https://book.liteapi.travel/v3.0';
    const BOOK_TIMEOUT = 90;
    const TIMEOUT = 30;
    const LIST_CACHE_SECONDS = 86400;
    const DETAIL_CACHE_SECONDS = 604800;
    const RATES_CACHE_SECONDS = 600;
    const COUNTRY = 'IN';
    const CITY = 'Goa';
    const MAX_HOTELS = 60;          // most hotels in one price request by hotel ID
    const MAX_NIGHTS = 30;
    const ROOMS_PER_HOTEL = 6;      // cheapest room offers kept per hotel in the all-Goa price search
    // All of Goa = two circles (North, South). Hotels outside Goa's map box or in these border towns are dropped.
    const GOA_CIRCLES = [[15.55, 73.85, 40000], [15.15, 74.02, 40000]];
    const GOA_BOX = [14.85, 15.82, 73.65, 74.35]; // lat min, lat max, lng min, lng max
    const NOT_GOA_TOWNS = ['karwar', 'joida', 'dodamarg', 'vengurla', 'banda', 'bhedshi', 'maneri', 'sawantwadi', 'amboli', 'belgaum', 'belagavi', 'khanapur'];
    // The map box is a rectangle, so its top edge takes in a strip of Maharashtra across the Terekhol river
    // (Redi, Shiroda, Aronda, Madura). Stays there are dropped by these two rules.
    const NOT_GOA_ADDRESS_WORDS = ['maharashtra', 'sindhudurg', 'vengurla', 'aronda', 'madura', 'sawantwadi', 'dodamarg'];

    // ── configuration ──────────────────────────────────────────────────────

    private static function env(string $k): string
    {
        $v = $_ENV[$k] ?? getenv($k);
        return is_string($v) ? trim($v) : '';
    }

    private static function key(): string
    {
        return self::env('LITEAPI_KEY');
    }

    public static function isConfigured(): bool
    {
        return (bool)preg_match('/^(sand|prod)_[A-Za-z0-9-]{10,}$/', self::key());
    }

    public static function environment(): string
    {
        return strpos(self::key(), 'prod_') === 0 ? 'live' : 'test';
    }

    public static function status(): array
    {
        return self::ok([
            'configured' => self::isConfigured(),
            'booking_enabled' => self::isConfigured() && self::bookingAllowed(),
            // 'staff' = only admins can book (real bookings, for testing); the page shows a warning.
            'booking_mode' => self::environment() === 'test' ? 'test' : self::liveBookingMode(),
            // Voice assistant (mic on the hotels page): needs the AI key and is not switched off (VOICE_AI=off).
            'voice' => self::groqKey() !== '' && strtolower(self::env('VOICE_AI')) !== 'off',
        ]);
    }

    // ── public calls ───────────────────────────────────────────────────────

    /** Goa hotels with the cheapest price for the dates (hotels with rooms first, cheapest first). */
    public static function search(string $checkin, string $checkout, int $adults, bool $includeAll = false, int $rooms = 1, array $children = []): array
    {
        if ($bad = self::validateStay($checkin, $checkout)) return $bad;
        $occ = self::occupancies($rooms, $adults, $children);
        $rooms = count($occ);
        $adults = array_sum(array_column($occ, 'adults'));
        $children = array_merge([], ...array_map(function ($o) { return $o['children'] ?? []; }, $occ));
        // The first load of the day builds the full Goa list (about 10 Nuitee calls): allow more than PHP's usual 30 s.
        if (function_exists('set_time_limit')) @set_time_limit(150);

        $list = self::hotelList();
        if (empty($list['success'])) return $list;
        $hotels = $list['hotels'];
        $totalListed = count($hotels);

        // One price search for all of Goa (both circles): only hotels with free rooms come back.
        $rates = self::goaRates($checkin, $checkout, $occ);
        if (empty($rates['success'])) return $rates;
        if (!$includeAll) {
            $hotels = array_values(array_filter($hotels, function ($h) use ($rates) { return isset($rates['by_hotel'][$h['id']]); }));
        }

        foreach ($hotels as &$h) {
            $r = $rates['by_hotel'][$h['id']] ?? null;
            $h['min_total'] = $r['min_total'] ?? null;
            $h['currency'] = $r['currency'] ?? 'INR';
            $h['room_count'] = $r ? count($r['rooms']) : 0;
            $h['refundable_available'] = $r ? (bool)array_filter($r['rooms'], function ($x) { return $x['refundable']; }) : false;
            // Short room list for the page filters (meal, cancellation, room name) and "from" price.
            $h['rooms'] = $r ? array_map(function ($x) {
                return [
                    'name' => $x['name'], 'meal' => self::mealKey($x['board']), 'refundable' => $x['refundable'], 'total' => $x['total'], 'currency' => $x['currency'],
                    'free_cancel_until' => $x['free_cancel_until'] ?? '', 'tax_at_hotel' => $x['tax_at_hotel'] ?? 0,
                ];
            }, $r['rooms']) : [];
        }
        unset($h);
        usort($hotels, function ($a, $b) {
            if (($a['min_total'] === null) !== ($b['min_total'] === null)) return $a['min_total'] === null ? 1 : -1;
            return ($a['min_total'] ?? 0) <=> ($b['min_total'] ?? 0);
        });

        return self::ok([
            'checkin' => $checkin, 'checkout' => $checkout, 'adults' => $adults, 'rooms' => $rooms, 'children' => $children,
            'nights' => self::nights($checkin, $checkout),
            'hotels' => $hotels,
            'with_rooms' => count(array_filter($hotels, function ($h) { return $h['min_total'] !== null; })),
            'total_listed' => $totalListed,
            'include_all' => $includeAll,
        ]);
    }

    /** One hotel: photos, description, facilities, times, and (with valid dates) its rooms and prices. */
    public static function hotel(string $hotelId, string $checkin = '', string $checkout = '', int $adults = 2, int $rooms = 1, array $children = []): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{2,40}$/', $hotelId)) return self::err('Invalid hotel.', 400);
        $cacheFile = self::cachePath('hotel_' . $hotelId);
        $data = self::cached($cacheFile, self::DETAIL_CACHE_SECONDS);
        if ($data === null) {
            $res = self::request('GET', '/data/hotel?' . http_build_query(['hotelId' => $hotelId]), null);
            if (empty($res['success'])) return $res;
            $data = is_array($res['json']['data'] ?? null) ? $res['json']['data'] : null;
            if (!$data) return self::err('Hotel not found.', 404);
            self::store($cacheFile, $data);
        }

        $images = [];
        $seen = [];
        // The hotel's main photo first, then Nuitee's own order. Every photo is kept (a few hotels have 200+).
        $list = array_values(array_filter((array)($data['hotelImages'] ?? []), 'is_array'));
        usort($list, function ($x, $y) {
            $dx = empty($x['defaultImage']) ? 1 : 0;
            $dy = empty($y['defaultImage']) ? 1 : 0;
            return $dx <=> $dy ?: ((int)($x['order'] ?? 0) <=> (int)($y['order'] ?? 0));
        });
        // Most hotel photos have no caption, but many are the same picture as one of the room photos
        // (same number in the file name). Those are labelled from the room photo: its class, else "hotel room".
        $aiCats = self::photoCatsStored($hotelId);
        $roomPic = [];
        foreach ((array)($data['rooms'] ?? []) as $rm) {
            foreach ((array)(is_array($rm) ? ($rm['photos'] ?? []) : []) as $ph) {
                if (!is_array($ph)) continue;
                $cls = strtolower(trim(preg_replace('/\s+/', ' ', preg_replace('/[^\p{L}&\' ]+/u', ' ', (string)($ph['imageClass1'] ?? '')))));
                foreach (['url', 'hd_url', 'failoverPhoto'] as $k) {
                    if (preg_match_all('/\d{6,}/', (string)($ph[$k] ?? ''), $m)) {
                        foreach ($m[0] as $num) {
                            if (!isset($roomPic[$num]) || $roomPic[$num] === 'hotel room') $roomPic[$num] = $cls !== '' && $cls !== 'other' ? $cls : 'hotel room';
                        }
                    }
                }
            }
        }
        foreach ($list as $img) {
            $u = (string)($img['urlHd'] ?? '') ?: (string)($img['url'] ?? '');
            if (!self::safeUrl($u) || isset($seen[$u])) continue;
            $seen[$u] = true;
            $cap = self::text($img['caption'] ?? '');
            if ($cap === '' && preg_match('/(\d{6,})\.[a-z]+(?:\?|$)/i', $u, $m) && isset($roomPic[$m[1]])) $cap = $roomPic[$m[1]];
            $images[] = ['url' => $u, 'caption' => $cap, 'cat' => (string)($aiCats[$u] ?? '')];
            if (count($images) >= 400) break;   // the details page groups them by caption (room, pool, lobby…)
        }
        $facilities = array_values(array_unique(array_filter(array_map([self::class, 'text'], (array)($data['hotelFacilities'] ?? [])))));
        $times = (array)($data['checkinCheckoutTimes'] ?? []);
        $sent = (array)($data['sentiment_analysis'] ?? []);

        // Review scores per topic (Cleanliness, Service, Location…), out of 10.
        $categories = [];
        foreach ((array)($sent['categories'] ?? []) as $c) {
            if (!is_array($c) || !is_numeric($c['rating'] ?? null)) continue;
            $categories[] = ['name' => self::text($c['name'] ?? ''), 'rating' => round((float)$c['rating'], 1), 'description' => self::text($c['description'] ?? '')];
        }
        $policies = [];
        foreach ((array)($data['policies'] ?? []) as $pol) {
            if (!is_array($pol)) continue;
            $desc = self::plain((string)($pol['description'] ?? ''));
            if ($desc !== '') $policies[] = ['name' => self::text($pol['name'] ?? ''), 'description' => mb_substr($desc, 0, 600)];
            if (count($policies) >= 20) break;
        }
        $instructions = [];
        foreach ((array)($times['instructions'] ?? []) as $ins) {
            $t = self::plain((string)(is_array($ins) ? ($ins['instruction'] ?? '') : $ins));
            if ($t !== '') $instructions[] = mb_substr($t, 0, 600);
        }

        $hotel = [
            'id' => (string)($data['id'] ?? $hotelId),
            'name' => self::text($data['name'] ?? ''),
            'stars' => (int)round((float)($data['starRating'] ?? 0)),
            'rating' => isset($data['rating']) ? (float)$data['rating'] : null,
            'review_count' => (int)($data['reviewCount'] ?? 0),
            'address' => self::text($data['address'] ?? ''),
            'city' => self::text($data['city'] ?? ''),
            'zip' => self::text($data['zip'] ?? ''),
            'latitude' => isset($data['location']['latitude']) ? (float)$data['location']['latitude'] : null,
            'longitude' => isset($data['location']['longitude']) ? (float)$data['location']['longitude'] : null,
            'description' => self::plain((string)($data['hotelDescription'] ?? '')),
            'important_info' => self::plain((string)($data['hotelImportantInformation'] ?? '')),
            'images' => $images,
            'facilities' => array_slice($facilities, 0, 80),
            'food_drink' => self::foodDrink($data),
            'checkin_time' => self::text($times['checkin_start'] ?? ''),
            'checkout_time' => self::text($times['checkout'] ?? ''),
            'parking' => self::text($data['parking'] ?? ''),
            'pros' => array_slice(array_map([self::class, 'text'], (array)($sent['pros'] ?? [])), 0, 6),
            'cons' => array_slice(array_map([self::class, 'text'], (array)($sent['cons'] ?? [])), 0, 6),
            'categories' => array_slice($categories, 0, 8),
            'checkin_end' => self::text($times['checkin_end'] ?? ''),
            'checkin_instructions' => array_slice($instructions, 0, 8),
            'special_instructions' => mb_substr(self::plain((string)($times['special_instructions'] ?? '')), 0, 1500),
            'policies' => $policies,
            'rule_groups' => self::ruleGroups((array)($data['policyAttributes'] ?? [])),
            'child_allowed' => isset($data['childAllowed']) ? (bool)$data['childAllowed'] : null,
            'pets_allowed' => isset($data['petsAllowed']) ? (bool)$data['petsAllowed'] : null,
            'hotel_type' => self::text($data['hotelType'] ?? ''),
            'room_types' => self::roomTypes((array)($data['rooms'] ?? [])),
        ];

        $out = ['hotel' => $hotel, 'rooms' => null];
        if ($checkin !== '' || $checkout !== '') {
            if ($bad = self::validateStay($checkin, $checkout)) return $bad;
            $occ = self::occupancies($rooms, $adults, $children);
            $adults = array_sum(array_column($occ, 'adults'));
            // All rooms of this one hotel (the list keeps only the cheapest few per hotel).
            $rates = self::rates([$hotelId], $checkin, $checkout, $occ);
            if (empty($rates['success'])) return $rates;
            $rooms = $rates['by_hotel'][$hotelId]['rooms'] ?? [];
            // Link each price to its room type (photos, size, beds) by room name. Nuitee's own roomMapping
            // option drops about half of the price options, so names are matched here instead.
            foreach ($rooms as &$r) $r['room_type_id'] = self::matchRoomType((string)$r['name'], $hotel['room_types']);
            unset($r);
            $out['rooms'] = $rooms;
            $out['checkin'] = $checkin;
            $out['checkout'] = $checkout;
            $out['adults'] = $adults;
            $out['room_count'] = count($occ); // 'rooms' is the price list
            $out['children'] = array_merge([], ...array_map(function ($o) { return $o['children'] ?? []; }, $occ));
            $out['nights'] = self::nights($checkin, $checkout);
        }
        return self::ok($out);
    }

    const MAX_ROOMS = 4;
    const MAX_ADULTS_PER_ROOM = 6;
    const MAX_CHILDREN_PER_ROOM = 4;

    /**
     * Rooms + adults + children's ages -> Nuitee occupancies, one per room. Adults are spread evenly
     * (at least 1 per room), children go round the rooms. Out-of-range values are brought into range.
     */
    public static function occupancies(int $rooms, int $adults, array $childAges): array
    {
        $rooms = max(1, min(self::MAX_ROOMS, $rooms));
        $adults = max($rooms, min($rooms * self::MAX_ADULTS_PER_ROOM, $adults));
        $ages = [];
        foreach ($childAges as $a) {
            if (is_numeric($a) && (int)$a >= 0 && (int)$a <= 17) $ages[] = (int)$a;
            if (count($ages) >= $rooms * self::MAX_CHILDREN_PER_ROOM) break;
        }
        $occ = [];
        for ($i = 0; $i < $rooms; $i++) $occ[$i] = ['adults' => intdiv($adults, $rooms) + ($i < $adults % $rooms ? 1 : 0)];
        foreach ($ages as $k => $age) $occ[$k % $rooms]['children'][] = $age;
        return array_values($occ);
    }

    /** Room types of one hotel (from /data/hotel rooms[]), with their own photos, size, beds and amenities. */
    private static function roomTypes(array $rooms): array
    {
        $out = [];
        foreach ($rooms as $rm) {
            if (!is_array($rm) || empty($rm['id'])) continue;
            $photos = [];
            foreach ((array)($rm['photos'] ?? []) as $ph) {
                if (!is_array($ph)) continue;
                $u = (string)($ph['hd_url'] ?? '') ?: (string)($ph['url'] ?? '') ?: (string)($ph['failoverPhoto'] ?? '');
                if (self::safeUrl($u) && !in_array($u, $photos, true)) $photos[] = $u;
                if (count($photos) >= 100) break;
            }
            $beds = [];
            foreach ((array)($rm['bedTypes'] ?? []) as $b) {
                if (!is_array($b)) continue;
                $q = (int)($b['quantity'] ?? 1);
                $t = self::text($b['bedType'] ?? '');
                if ($t !== '') $beds[] = ($q > 1 ? $q . ' x ' : '') . $t;
            }
            $amen = [];
            foreach ((array)($rm['roomAmenities'] ?? []) as $a) {
                $n = self::text(is_array($a) ? ($a['name'] ?? '') : $a);
                if ($n !== '' && !in_array($n, $amen, true)) $amen[] = $n;
                if (count($amen) >= 40) break;
            }
            $size = is_numeric($rm['roomSizeSquare'] ?? null) && (float)$rm['roomSizeSquare'] > 0
                ? round((float)$rm['roomSizeSquare']) . ' ' . (strtolower((string)($rm['roomSizeUnit'] ?? 'm2')) === 'm2' ? 'sq.m' : self::text($rm['roomSizeUnit'] ?? ''))
                : '';
            $name = self::text($rm['roomName'] ?? 'Room');
            $out[] = [
                'id' => (string)$rm['id'],
                'name' => $name,
                'photos' => $photos,
                'size' => $size,
                'view' => self::roomView((array)($rm['views'] ?? []), $name),
                'beds' => $beds,
                'max_adults' => (int)($rm['maxAdults'] ?? 0),
                'max_occupancy' => (int)($rm['maxOccupancy'] ?? 0),
                'amenities' => $amen,
                'description' => mb_substr(self::plain((string)($rm['description'] ?? '')), 0, 1200),
            ];
            if (count($out) >= 60) break;
        }
        return $out;
    }

    /**
     * Nuitee policyAttributes -> rule groups for the "Property Rules" chips: Must Read, Children, Pets,
     * Payment & Deposit, Wi-Fi & Parking. Only things the hotel said "yes" to (or wrote out) are used:
     * a "false" from Nuitee often only means the hotel did not answer. Empty groups are left out.
     */
    private static function ruleGroups(array $pa): array
    {
        $yes = function ($v) { return $v === true; };
        $amt = function ($a, $cur, $per = '') {
            if (!is_numeric($a) || (float)$a <= 0) return '';
            $cur = self::text($cur);
            return trim(($cur === 'INR' || $cur === '' ? '₹' : $cur . ' ') . rtrim(rtrim(number_format((float)$a, 2, '.', ''), '0'), '.') . ($per ? ' ' . str_replace('_', ' ', strtolower(self::text($per))) : ''));
        };
        $day = function ($s) { $t = strtotime((string)$s); return $t ? date('j M Y', $t) : ''; };
        $g = ['must' => [], 'children' => [], 'pets' => [], 'payment' => [], 'wifi_parking' => []];

        // Must read
        $age = $pa['minimumCheckInAge'] ?? null;
        if (is_numeric($age) && (int)$age > 0) $g['must'][] = 'The main guest must be at least ' . (int)$age . ' years old to check in.';
        foreach ((array)($pa['houseRules'] ?? []) as $r) {
            $t = self::text($r);
            if ($t !== '' && !preg_match('/\b(pets?|children|kids)\b/i', $t)) $g['must'][] = ucfirst($t);    // pets/children go to their own chips
            if ($t !== '' && preg_match('/\bpets?\b/i', $t)) $g['pets'][] = ucfirst($t);
            if ($t !== '' && preg_match('/\b(children|kids)\b/i', $t)) $g['children'][] = ucfirst($t);
        }
        if ($yes($pa['facilities']['nonSmokingProperty'] ?? null)) $g['must'][] = 'This is a non-smoking property.';
        foreach ((array)($pa['facilityClosures'] ?? []) as $c) {
            if (!is_array($c)) continue;
            $until = (string)($c['until'] ?? '');
            if ($until !== '' && strtotime($until) && strtotime($until) < strtotime('today')) continue;   // already open again
            $f = mb_substr(self::text($c['facility'] ?? ''), 0, 220);
            if ($f === '') continue;
            $when = trim($day($c['from'] ?? '') . ($until !== '' ? ' – ' . $day($until) : ''), ' –');
            $g['must'][] = 'Closed for a time: ' . ucfirst($f) . ($when ? " ($when)" : '') . '.';
        }
        if ($yes($pa['renovation']['underway'] ?? null)) {
            $n = self::text($pa['renovation']['notes'] ?? '');
            $g['must'][] = 'Renovation work is going on at the property' . ($n !== '' ? ': ' . mb_substr($n, 0, 220) : '.');
        }
        $rf = $amt($pa['resortFee']['amount'] ?? null, $pa['resortFee']['currency'] ?? '', $pa['resortFee']['period'] ?? '');
        if ($rf !== '') $g['must'][] = "Resort fee paid at the hotel: $rf.";

        // Children
        $ch = (array)($pa['children'] ?? []);
        if ($yes($ch['allowed'] ?? null) && !$g['children']) $g['children'][] = 'Children are welcome.';
        if ($yes($ch['infantsAllowed'] ?? null)) $g['children'][] = 'Infants are welcome.';
        if ($yes($ch['cribAvailable'] ?? null)) {
            $fee = $amt($ch['cribFee'] ?? null, 'INR');
            $max = is_numeric($ch['cribAgeMax'] ?? null) ? ' (for children up to ' . (int)$ch['cribAgeMax'] . ' years)' : '';
            $g['children'][] = 'Cots / cribs are available' . $max . ($fee ? ", $fee" : '') . '.';
        }

        // Pets
        $pe = (array)($pa['pets'] ?? []);
        $terms = self::text($pe['terms'] ?? '');
        if ($terms !== '') $g['pets'] = [ucfirst($terms)];   // the hotel's own words replace the short "No pets" house rule
        elseif ($terms === '' && $yes($pe['allowed'] ?? null) && !$g['pets']) $g['pets'][] = 'Pets are allowed.';
        $pf = $amt($pe['feeAmount'] ?? null, $pe['feeCurrency'] ?? '', $pe['feeBasis'] ?? '');
        if ($pf !== '') $g['pets'][] = "Pet fee: $pf.";
        if (is_numeric($pe['weightLimitLb'] ?? null)) $g['pets'][] = 'Pet weight limit: ' . round((float)$pe['weightLimitLb'] * 0.4536) . ' kg.';

        // Payment & deposit
        $pay = (array)($pa['payment'] ?? []);
        if ($yes($pay['cardsAccepted'] ?? null)) $g['payment'][] = 'Cards are accepted at the hotel.';
        if ($yes($pay['cashAccepted'] ?? null)) $g['payment'][] = 'Cash is accepted at the hotel.';
        $dep = (array)($pa['deposit'] ?? []);
        if ($yes($dep['required'] ?? null)) {
            $da = $amt($dep['amount'] ?? null, $dep['currency'] ?? '', $dep['basis'] ?? '');
            $how = is_string($dep['method'] ?? null) ? self::text($dep['method']) : '';
            $g['payment'][] = 'A security deposit is taken at check-in' . ($da ? " ($da)" : '') . ($how !== '' ? ", by $how" : '') . '.';
        }

        // Wi-Fi & parking
        $w = (array)($pa['wifi'] ?? []);
        if ($yes($w['inRoom'] ?? null)) {
            $wf = $amt($w['feeAmount'] ?? null, 'INR', $w['feePeriod'] ?? '');
            $g['wifi_parking'][] = $yes($w['free'] ?? null) ? 'Free Wi-Fi in rooms.' : 'Wi-Fi in rooms' . ($wf ? " ($wf)" : '') . '.';
        }
        if ($yes($w['freeInPublicAreas'] ?? null)) $g['wifi_parking'][] = 'Free Wi-Fi in public areas.';
        $p = (array)($pa['parking'] ?? []);
        if ($yes($p['selfParking'] ?? null)) {
            $pfee = $amt($p['feeAmount'] ?? null, 'INR', $p['feePeriod'] ?? '');
            $g['wifi_parking'][] = ($yes($p['free'] ?? null) ? 'Free parking' : 'Parking' . ($pfee ? " ($pfee)" : '')) . ' at the property.';
        }
        if ($yes($p['valet'] ?? null)) $g['wifi_parking'][] = 'Valet parking available.';
        if ($yes($p['evCharger'] ?? null)) $g['wifi_parking'][] = 'Electric car charging available.';
        if ($yes($p['reservationRequired'] ?? null)) $g['wifi_parking'][] = 'Parking must be booked in advance.';

        $labels = ['must' => 'Must Read Rules', 'children' => 'Children', 'pets' => 'Pets', 'payment' => 'Payment & Deposit', 'wifi_parking' => 'Wi-Fi & Parking'];
        $out = [];
        foreach ($g as $k => $items) {
            $items = array_values(array_unique($items));
            if ($items) $out[] = ['key' => $k, 'label' => $labels[$k], 'items' => array_slice($items, 0, 12)];
        }
        return $out;
    }

    /**
     * A room's view ("Lake View", "Sea View"…): Nuitee's views[] first (about 6 in 10 rooms have it),
     * else read from the room name ("Deluxe Lake Facing Room" -> "Lake View"). Two views are joined: "Sea View, Pool View".
     */
    private static function roomView(array $views, string $name): string
    {
        $out = [];
        foreach ($views as $v) {
            $t = self::text(is_array($v) ? ($v['view'] ?? '') : $v);
            if ($t === '' || preg_match('/^no\b|without/i', $t)) continue;
            $t = ucwords(strtolower($t));
            if (!in_array($t, $out, true)) $out[] = $t;
            if (count($out) >= 2) break;
        }
        if ($out) return implode(', ', $out);
        if (preg_match('/\b(sea|ocean|beach|pool|garden|city|river|lake|mountain|hill|lagoon|courtyard|park|golf|forest|backwater|bay)[\s-]*(?:facing|view|side|front)\b/i', $name, $m)) {
            return ucfirst(strtolower($m[1])) . ' View';
        }
        return '';
    }

    private static function roomKey(string $s): string
    {
        return trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower($s)));
    }

    /** Words that carry meaning in a room name (offer text after " - " and filler words dropped). */
    private static function roomWords(string $name): array
    {
        $n = strtolower($name);
        // Offer text is dropped: "Deluxe Room - 15% off F&B" / "Deluxe Room with 15% Discount…" -> "deluxe room"
        $n = preg_split('/\s[-\x{2013}\x{2014}]\s|\s(with\s+)?\d+\s*%/u', $n)[0];
        $n = str_replace(['single beds', '2 single', 'two single', 'twin beds'], ' twin ', $n);
        $n = preg_replace('/(\d+)\s*sq\.?\s*ft|\d+\s*sqft/', ' ', $n);
        $words = preg_split('/[^a-z0-9]+/', $n, -1, PREG_SPLIT_NO_EMPTY);
        $stop = ['room', 'rooms', 'with', 'and', 'the', 'a', 'an', 'of', 'bed', 'beds', 'guest', '1', 'one', 'non', 'smoking', 'only', 'in', 'for'];
        $out = [];
        foreach ($words as $w) {
            if (in_array($w, $stop, true)) continue;
            if (substr($w, -1) === 's' && strlen($w) > 4) $w = substr($w, 0, -1);   // suites -> suite, views -> view
            $out[$w] = true;
        }
        return array_keys($out);
    }

    /** The room type whose name best matches a price's room name ('' when none fits well). */
    private static function matchRoomType(string $rateName, array $types): string
    {
        $k = self::roomKey($rateName);
        if ($k === '' || !$types) return '';
        foreach ($types as $t) if (self::roomKey($t['name']) === $k) return $t['id'];
        $rw = self::roomWords($rateName);
        if (!$rw) return '';
        // A different view or bed type is never the same room ("City View" is not "Pool View").
        $views = ['city', 'pool', 'garden', 'sea', 'ocean', 'golf', 'beach', 'river', 'lake', 'mountain', 'hill', 'courtyard', 'lagoon', 'tropical', 'coastal', 'forest', 'jungle'];
        $beds = function (array $w) {
            $b = array_values(array_intersect($w, ['king', 'queen', 'twin', 'double', 'single']));
            if (in_array('double', $b, true)) $b = array_merge($b, ['king', 'queen']);
            return $b;
        };
        $clash = function (array $x, array $y) { return $x && $y && !array_intersect($x, $y); };
        $best = ''; $bestScore = 0.0;
        foreach ($types as $t) {
            $tw = self::roomWords($t['name']);
            if (!$tw) continue;
            if ($clash(array_intersect($rw, $views), array_intersect($tw, $views)) || $clash($beds($rw), $beds($tw))) continue;
            $common = count(array_intersect($rw, $tw));
            if (!$common) continue;
            // share of the price's words found in the room type, lightly penalising extra words in the room type
            $score = $common / count($rw) - 0.05 * (count($tw) - $common);
            if ($score > $bestScore) { $bestScore = $score; $best = $t['id']; }
        }
        return $bestScore >= 0.6 ? $best : '';
    }

    /**
     * Guest reviews of one hotel (latest 200), cached for a day. Names are cut to the first name.
     */
    public static function reviews(string $hotelId): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{2,40}$/', $hotelId)) return self::err('Invalid hotel.', 400);
        $cacheFile = self::cachePath('reviews_' . $hotelId);
        $cached = self::cached($cacheFile, self::LIST_CACHE_SECONDS);
        if ($cached !== null) return self::ok($cached);
        $res = self::request('GET', '/data/reviews?' . http_build_query(['hotelId' => $hotelId, 'limit' => 200]), null, self::BASE, 40);
        if (empty($res['success'])) return $res;
        $list = [];
        foreach ((array)($res['json']['data'] ?? []) as $rv) {
            if (!is_array($rv) || !is_numeric($rv['averageScore'] ?? null)) continue;
            $name = self::text($rv['name'] ?? '');
            $name = $name !== '' ? mb_substr((string)preg_split('/\s+/', $name)[0], 0, 24) : 'Guest';
            $date = (string)($rv['date'] ?? '');
            $list[] = [
                'score' => round((float)$rv['averageScore'], 1),
                'type' => preg_replace('/[^a-z_]/', '', strtolower((string)($rv['type'] ?? ''))),
                'name' => $name,
                'country' => strtoupper(substr(preg_replace('/[^a-z]/i', '', (string)($rv['country'] ?? '')), 0, 2)),
                'date' => preg_match('/^\d{4}-\d{2}-\d{2}/', $date) ? substr($date, 0, 10) : '',
                'headline' => mb_substr(self::text($rv['headline'] ?? ''), 0, 200),
                'pros' => mb_substr(self::text($rv['pros'] ?? ''), 0, 1200),
                'cons' => mb_substr(self::text($rv['cons'] ?? ''), 0, 1200),
            ];
        }
        $out = ['reviews' => $list, 'total' => (int)($res['json']['total'] ?? count($list))];
        self::store($cacheFile, $out);
        return self::ok($out);
    }

    /**
     * TEST key: bookings only on a developer's computer (PHP's built-in server / command line), never on
     * the live website, so real customers can never pay WOW GOA for a fake test booking
     * (override with LITEAPI_TEST_BOOKING=on, e.g. on a private staging server).
     * LIVE (prod_) key: a booking charges WOW GOA's card on file with Nuitee (real money), so it stays
     * off until LITEAPI_LIVE_BOOKING=on is set on purpose.
     */
    /** Set by liteapi_actions.php when the request comes from a logged-in admin / super admin. */
    private static $staffRequest = false;

    public static function setStaffRequest(bool $isStaff): void
    {
        self::$staffRequest = $isStaff;
    }

    /**
     * LITEAPI_LIVE_BOOKING: 'on' = everyone can book, 'staff' = only logged-in admin / super admin (real bookings),
     * 'dummy' = only admin / super admin, and the final book / cancel step is simulated (nothing sent to Nuitee,
     * no money taken) to test the whole flow; else off.
     */
    public static function liveBookingMode(): string
    {
        $m = strtolower(trim(self::env('LITEAPI_LIVE_BOOKING')));
        return in_array($m, ['on', 'staff', 'dummy', 'demo'], true) ? $m : 'off';
    }

    /** True when bookings are simulated (dummy mode with the live key). */
    public static function isDummy(): bool
    {
        return self::environment() === 'live' && in_array(self::liveBookingMode(), ['dummy', 'demo'], true);
    }

    /** 'demo' = every visitor can try the booking flow; bookings are simulated, no payment is asked. */
    public static function isPublicDemo(): bool
    {
        return self::environment() === 'live' && self::liveBookingMode() === 'demo';
    }

    /** Reference of a simulated booking: DUMMY-XXXXXXXX. Such bookings are never sent to Nuitee. */
    public static function dummyReference(): string
    {
        return 'DUMMY-' . strtoupper(bin2hex(random_bytes(4)));
    }

    public static function isDummyReference(string $ref): bool
    {
        return strpos($ref, 'DUMMY-') === 0;
    }

    public static function bookingAllowed(): bool
    {
        if (self::environment() === 'test') {
            return in_array(PHP_SAPI, ['cli-server', 'cli'], true) || strtolower(self::env('LITEAPI_TEST_BOOKING')) === 'on';
        }
        $mode = self::liveBookingMode();
        return $mode === 'on' || $mode === 'demo' || (in_array($mode, ['staff', 'dummy'], true) && self::$staffRequest);
    }

    /** Confirms the price of one room offer. The result is kept on the server for the booking step. */
    public static function prebook(string $offerId): array
    {
        if (!self::bookingAllowed()) return self::err('Online booking for these hotels is not switched on yet.', 403);
        if (!preg_match('#^[A-Za-z0-9_\-+/=.:]{8,6000}$#', $offerId)) return self::err('This room is no longer available. Please choose again.', 400);
        $res = self::request('POST', '/rates/prebook', ['offerId' => $offerId, 'usePaymentSdk' => false], self::BOOK_BASE, self::BOOK_TIMEOUT);
        if (empty($res['success'])) return self::bookingError($res);
        $d = (array)($res['json']['data'] ?? []);
        $prebookId = (string)($d['prebookId'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $prebookId)) return self::err('Could not confirm this price. Please choose the room again.', 502);

        $rate = $d['roomTypes'][0]['rates'][0] ?? [];
        $cp = (array)($rate['cancellationPolicies'] ?? []);
        $info = [
            'prebook_id' => $prebookId,
            'hotel_id' => self::text($d['hotelId'] ?? ''),
            'checkin' => self::text($d['checkin'] ?? ''),
            'checkout' => self::text($d['checkout'] ?? ''),
            'price' => round((float)($d['price'] ?? 0), 2),
            'currency' => self::text($d['currency'] ?? 'INR') ?: 'INR',
            'room_name' => self::text($rate['name'] ?? 'Room'),
            'board' => self::text($rate['boardName'] ?? ''),
            'max_occupancy' => (int)($rate['maxOccupancy'] ?? 0),
            'rooms' => max(1, count((array)($d['roomTypes'][0]['rates'] ?? []))),
            'adults' => (int)array_sum(array_map(function ($x) { return (int)($x['adultCount'] ?? 0); }, (array)($d['roomTypes'][0]['rates'] ?? []))),
            'children' => (int)array_sum(array_map(function ($x) { return (int)($x['childCount'] ?? 0); }, (array)($d['roomTypes'][0]['rates'] ?? []))),
            'refundable' => strtoupper((string)($cp['refundableTag'] ?? '')) === 'RFN',
            'tax_at_hotel' => self::taxAtHotel((array)($d['roomTypes'][0]['rates'] ?? [])),
            'cancellation' => self::cancelRows((array)($cp['cancelPolicyInfos'] ?? [])),
            'price_difference_percent' => (int)($d['priceDifferencePercent'] ?? 0),
            'cancellation_changed' => !empty($d['cancellationChanged']),
            'board_changed' => !empty($d['boardChanged']),
            'created' => time(),
        ];
        if ($info['price'] <= 0) return self::err('Could not confirm this price. Please choose the room again.', 502);
        self::store(self::cachePath('prebook_' . $prebookId), $info);
        return self::ok(['prebook' => $info]);
    }

    /** The price check saved by prebook() (only prebooks made through this server can be booked). */
    public static function savedPrebook(string $prebookId): ?array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $prebookId)) return null;
        return self::cached(self::cachePath('prebook_' . $prebookId), 3600);
    }

    /** Books a confirmed price. holder = {first_name,last_name,email,phone}. */
    public static function book(string $prebookId, array $holder, string $clientReference, string $remark = ''): array
    {
        if (!self::bookingAllowed()) return self::err('Online booking for these hotels is not switched on yet.', 403);
        $h = [
            'firstName' => mb_substr(self::text($holder['first_name'] ?? ''), 0, 50),
            'lastName' => mb_substr(self::text($holder['last_name'] ?? ''), 0, 50),
            'email' => self::text($holder['email'] ?? ''),
            'phone' => self::text($holder['phone'] ?? ''),
        ];
        if ($h['firstName'] === '' || $h['lastName'] === '') return self::err('Please enter the guest\'s first and last name.', 400);
        $remark = mb_substr(self::text($remark), 0, 200);
        // Nuitee needs a guest for every room (occupancy) of the offer: the lead guest's name for each.
        $saved = self::savedPrebook($prebookId) ?: [];
        $guests = [];
        for ($i = 1; $i <= max(1, min(4, (int)($saved['rooms'] ?? 1))); $i++) {
            $g = ['occupancyNumber' => $i, 'firstName' => $h['firstName'], 'lastName' => $h['lastName'], 'email' => $h['email']];
            if ($i === 1 && $remark !== '') $g['remarks'] = $remark;
            $guests[] = $g;
        }
        $body = [
            'prebookId' => $prebookId,
            'holder' => $h,
            'guests' => $guests,
            'payment' => ['method' => 'ACC_CREDIT_CARD'],
            'clientReference' => $clientReference,
        ];
        if (self::isDummy()) {
            // Dummy mode: no call to Nuitee. A made-up confirmation from the checked price.
            $pb = self::savedPrebook($prebookId) ?: [];
            return self::ok(['booking' => [
                'reference' => self::dummyReference(),
                'status' => 'CONFIRMED',
                'hotel_confirmation_code' => 'TEST-' . strtoupper(bin2hex(random_bytes(3))),
                'hotel_name' => '',
                'checkin' => (string)($pb['checkin'] ?? ''),
                'checkout' => (string)($pb['checkout'] ?? ''),
                'price' => (float)($pb['price'] ?? 0),
                'currency' => (string)($pb['currency'] ?? 'INR'),
                'refundable' => !empty($pb['refundable']),
                'cancellation' => (array)($pb['cancellation'] ?? []),
                'sandbox' => true,
                'dummy' => true,
            ]]);
        }
        $res = self::request('POST', '/rates/book', $body, self::BOOK_BASE, self::BOOK_TIMEOUT);
        if (empty($res['success'])) return self::bookingError($res);
        $d = (array)($res['json']['data'] ?? []);
        $ref = (string)($d['bookingId'] ?? '');
        if ($ref === '') return self::err('Nuitee did not confirm the booking. Please contact WOW GOA before trying again.', 502);
        $cp = (array)($d['cancellationPolicies'] ?? []);
        return self::ok(['booking' => [
            'reference' => self::text($ref),
            'status' => strtoupper(self::text($d['status'] ?? '')),
            'hotel_confirmation_code' => self::text($d['hotelConfirmationCode'] ?? ''),
            'hotel_name' => self::text($d['hotel']['name'] ?? ''),
            'checkin' => self::text($d['checkin'] ?? ''),
            'checkout' => self::text($d['checkout'] ?? ''),
            'price' => round((float)($d['price'] ?? 0), 2),
            'currency' => self::text($d['currency'] ?? 'INR') ?: 'INR',
            'refundable' => strtoupper((string)($cp['refundableTag'] ?? '')) === 'RFN',
            'cancellation' => self::cancelRows((array)($cp['cancelPolicyInfos'] ?? [])),
            'sandbox' => !empty($res['json']['sandbox']),
        ]]);
    }

    public static function cancel(string $reference): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $reference)) return self::err('Booking not found.', 404);
        if (self::isDummyReference($reference)) {
            return self::ok(['cancel' => ['status' => 'CANCELLED', 'refund_amount' => null, 'cancellation_fee' => 0.0, 'currency' => 'INR', 'dummy' => true]]);
        }
        $res = self::request('PUT', '/bookings/' . rawurlencode($reference), null, self::BOOK_BASE, self::BOOK_TIMEOUT);
        if (empty($res['success'])) return self::bookingError($res);
        $d = (array)($res['json']['data'] ?? []);
        return self::ok(['cancel' => [
            'status' => strtoupper(self::text($d['status'] ?? 'CANCELLED')),
            'refund_amount' => isset($d['refund_amount']) ? (float)$d['refund_amount'] : null,
            'cancellation_fee' => isset($d['cancellation_fee']) ? (float)$d['cancellation_fee'] : null,
            'currency' => self::text($d['currency'] ?? ''),
        ]]);
    }

    /** Cancellation fee steps of one rate: [{from, pct}], pct = fee / room price (0-100), null when unknown. */
    private static function cancelSteps(array $infos, array $rate): array
    {
        $tot = $rate['retailRate']['total'][0] ?? null;
        $base = is_array($tot) && isset($tot['amount']) ? (float)$tot['amount'] : 0.0;
        $cur = is_array($tot) ? (string)($tot['currency'] ?? '') : '';
        $out = [];
        foreach ($infos as $i) {
            if (!is_array($i) || empty($i['cancelTime'])) continue;
            $amt = (float)($i['amount'] ?? 0);
            $type = strtolower((string)($i['type'] ?? 'amount'));
            if ($type === 'percent') $pct = $amt;
            elseif ($base > 0 && ($cur === '' || (string)($i['currency'] ?? $cur) === $cur)) $pct = $amt / $base * 100;
            else $pct = null;
            $out[] = ['from' => self::text($i['cancelTime']), 'pct' => $pct === null ? null : (int)round(max(0, min(100, $pct)))];
        }
        usort($out, function ($a, $b) { return strcmp($a['from'], $b['from']); });
        return array_slice($out, 0, 6);
    }

    /**
     * Cheapest price of one hotel for the same number of nights starting 1-3 days earlier or later
     * ("Are you flexible with travel dates?"). Uses the same cache as the hotel page prices; the missing
     * dates are asked from Nuitee at the same time (curl_multi). Prices are Nuitee's, the action adds our margin.
     */
    public static function flex(string $hotelId, string $checkin, string $checkout, int $adults = 2, int $rooms = 1, array $children = []): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{2,40}$/', $hotelId)) return self::err('Unknown hotel.', 400);
        if ($bad = self::validateStay($checkin, $checkout)) return $bad;
        if (!self::isConfigured()) return self::err('Nuitee hotels are not set up: add LITEAPI_KEY to backend/.env.', 503);
        $occ = self::occupancies($rooms, $adults, $children);
        $n = self::nights($checkin, $checkout);
        $today = date('Y-m-d');
        // 3 days before and 3 after; days before today are replaced by more days after, so there are always 6 to compare.
        $before = array_values(array_filter([-3, -2, -1], function ($sh) use ($checkin, $today) {
            return date('Y-m-d', strtotime($checkin . ' 12:00:00 UTC') + $sh * 86400) >= $today;
        }));
        $shifts = array_merge($before, [0], range(1, 6 - count($before)));
        $days = [];
        foreach ($shifts as $sh) {
            $ci = date('Y-m-d', strtotime($checkin . ' 12:00:00 UTC') + $sh * 86400);
            $co = date('Y-m-d', strtotime($ci . ' 12:00:00 UTC') + $n * 86400);
            // Same body (and key order) as rates(), so both share one cache file.
            $body = ['hotelIds' => [$hotelId], 'checkin' => $ci, 'checkout' => $co, 'occupancies' => $occ,
                'currency' => 'INR', 'guestNationality' => 'IN', 'timeout' => 15];
            $file = self::cachePath('rates_' . md5(json_encode($body)));
            $days[] = ['shift' => $sh, 'checkin' => $ci, 'checkout' => $co, 'body' => $body, 'file' => $file, 'json' => self::cached($file, self::RATES_CACHE_SECONDS)];
        }
        $todo = array_keys(array_filter($days, function ($d) { return $d['json'] === null; }));
        if ($todo && function_exists('curl_multi_init')) {
            $mh = curl_multi_init();
            $hs = [];
            foreach ($todo as $k) {
                $ch = curl_init(self::BASE . '/hotels/rates');
                $opts = [
                    CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => self::TIMEOUT, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_ENCODING => '',
                    CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($days[$k]['body'], JSON_UNESCAPED_UNICODE),
                    CURLOPT_HTTPHEADER => ['X-API-Key: ' . self::key(), 'Accept: application/json', 'Content-Type: application/json'],
                ];
                if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
                    $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
                }
                curl_setopt_array($ch, $opts);
                curl_multi_add_handle($mh, $ch);
                $hs[$k] = $ch;
            }
            do {
                $st = curl_multi_exec($mh, $running);
                if ($running) curl_multi_select($mh, 1.0);
            } while ($running && $st === CURLM_OK);
            foreach ($hs as $k => $ch) {
                $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                $json = json_decode((string)curl_multi_getcontent($ch), true);
                curl_multi_remove_handle($mh, $ch);
                // 200 = prices; Nuitee answers "no availability" with an error code: that date is shown as sold out.
                if ($code === 200 && is_array($json)) {
                    $days[$k]['json'] = $json;
                    self::store($days[$k]['file'], $json);
                } elseif (is_array($json) && $code >= 400 && $code < 500 && $code !== 401 && $code !== 403 && $code !== 429) {
                    $days[$k]['json'] = ['data' => []];
                } else {
                    error_log('WOWGOA LiteAPI flex: HTTP ' . $code . ' for one date');
                }
            }
            curl_multi_close($mh);
        }
        $out = [];
        foreach ($days as $d) {
            if ($d['json'] === null) continue; // could not ask: leave the date out rather than guess
            $by = self::normRates((array)($d['json']['data'] ?? []));
            $h = $by[$hotelId] ?? null;
            $out[] = ['checkin' => $d['checkin'], 'checkout' => $d['checkout'], 'selected' => $d['shift'] === 0,
                'total' => $h ? $h['min_total'] : null, 'currency' => $h ? $h['currency'] : 'INR',
                // the room that cheapest price is for (rooms are sorted cheapest first)
                'room' => $h ? (string)($h['rooms'][0]['name'] ?? '') : '', 'board' => $h ? (string)($h['rooms'][0]['board'] ?? '') : ''];
        }
        return self::ok(['days' => $out, 'nights' => $n]);
    }

    private static function cancelRows(array $infos): array
    {
        $out = [];
        foreach ($infos as $i) {
            if (!is_array($i)) continue;
            $out[] = ['from' => self::text($i['cancelTime'] ?? ''), 'amount' => (float)($i['amount'] ?? 0), 'currency' => self::text($i['currency'] ?? '')];
        }
        return array_slice($out, 0, 6);
    }

    /** Plain-English booking errors (never the raw supplier message). */
    private static function bookingError(array $res): array
    {
        $st = (int)($res['api_status'] ?? 0);
        $code = (string)($res['api_code'] ?? '');
        if ($st === 408 || $code === '4040') return self::err('This price has expired. Please close and choose the room again.', 409);
        if ($code === '2001') return self::err('Sorry, this room was just sold out. Please choose another room.', 409);
        if ($code === '4005') return self::err('This booking was already sent. Please check My Bookings before trying again.', 409);
        if ($st === 409) return self::err('This booking is still being processed. Please wait a minute and check My Bookings.', 409);
        return $res;
    }

    /** Shared API call for the other Nuitee products (flights). Returns {success, json} or an error. */
    public static function apiCall(string $method, string $path, ?array $body, int $timeout = self::TIMEOUT): array
    {
        return self::request($method, $path, $body, self::BASE, $timeout);
    }

    // ── internals ──────────────────────────────────────────────────────────

    /** Amenity filter key -> Nuitee facility IDs that count as that amenity. */
    const AMENITIES = [
        'wifi' => [47, 107, 584, 761], 'free_wifi' => [107], 'parking' => [2, 46, 161, 675], 'free_parking' => [46],
        'pool' => [301, 104, 194], 'ac' => [109], 'restaurant' => [3], 'bar' => [7], 'room_service' => [5],
        'front_desk' => [8], 'spa' => [54, 55], 'beach' => [302, 916, 220], 'airport_shuttle' => [17, 140, 209, 210],
        'family' => [28], 'pets' => [4], 'lift' => [48], 'laundry' => [22], 'garden' => [14], 'security' => [418],
        'kids_meals' => [176], 'bbq' => [72], 'car_hire' => [75], 'non_smoking' => [16, 108],
        // Nuitee facilities 460 Contactless, 49 Express, 127 Private check-in/check-out
        'easy_checkin' => [460, 49, 127],
    ];

    /** Board name -> meal filter key. */
    private static function mealKey(string $board): string
    {
        $b = strtolower($board);
        if ($b === '' || strpos($b, 'room only') !== false || strpos($b, 'no meal') !== false) return 'room_only';
        if (strpos($b, 'all inclusive') !== false) return 'all_inclusive';
        if (strpos($b, 'full board') !== false) return 'full_board';
        if (strpos($b, 'half board') !== false) return 'half_board';
        if (strpos($b, 'breakfast') !== false) return 'breakfast';
        if (strpos($b, 'dinner') !== false) return 'dinner';
        if (strpos($b, 'lunch') !== false) return 'lunch';
        return 'other';
    }

    /**
     * Every Goa hotel Nuitee lists (about 5,400), slimmed and cached for 24 h.
     * Fetched by map circles, because Nuitee files most Goa hotels under their town (Calangute, Candolim…), not "Goa".
     */
    /** The cached Goa hotel list (same as hotelList), for the Fixed Departure admin to pick hotels from. */
    public static function goaHotels(): array
    {
        return self::hotelList();
    }

    private static function hotelList(): array
    {
        $cacheFile = self::cachePath('goa_catalog_v5');   // v5: lake_view tag
        $hotels = self::cached($cacheFile, self::LIST_CACHE_SECONDS);
        if ($hotels !== null) return self::ok(['hotels' => $hotels]);

        $typeNames = self::hotelTypeNames();
        [$latMin, $latMax, $lngMin, $lngMax] = self::GOA_BOX;
        $rows = [];
        foreach (self::GOA_CIRCLES as [$lat, $lng, $radius]) {
            for ($offset = 0; $offset < 12000; $offset += 1000) {
                $q = http_build_query(['latitude' => $lat, 'longitude' => $lng, 'radius' => $radius, 'limit' => 1000, 'offset' => $offset]);
                $res = self::request('GET', '/data/hotels?' . $q, null, self::BASE, 60);
                if (empty($res['success'])) {
                    if ($rows) break 2;      // keep what we have
                    return $res;
                }
                $page = is_array($res['json']['data'] ?? null) ? $res['json']['data'] : [];
                foreach ($page as $h) if (is_array($h) && !empty($h['id'])) $rows[(string)$h['id']] = $h;
                if (count($page) < 1000) break;
            }
        }

        $hotels = [];
        foreach ($rows as $h) {
            if (!empty($h['deletedAt'])) continue;
            $lat = is_numeric($h['latitude'] ?? null) ? (float)$h['latitude'] : null;
            $lng = is_numeric($h['longitude'] ?? null) ? (float)$h['longitude'] : null;
            if ($lat === null || $lng === null || $lat < $latMin || $lat > $latMax || $lng < $lngMin || $lng > $lngMax) continue;
            $city = self::text($h['city'] ?? '');
            if (in_array(strtolower($city), self::NOT_GOA_TOWNS, true)) continue;
            if (self::acrossNorthBorder($lat, $lng, self::text($h['address'] ?? ''))) continue;
            $photo = (string)($h['main_photo'] ?? '');
            $thumb = (string)($h['thumbnail'] ?? '');
            $type = self::propertyType($typeNames[(int)($h['hotelTypeId'] ?? 0)] ?? '');
            [$area, $district] = self::goaArea($city, $lat, $lng);
            $chain = self::text($h['chain'] ?? '');
            $amenities = self::amenityKeys((array)($h['facilityIds'] ?? []));
            if (self::isLakeStay(self::text($h['name'] ?? ''), (string)($h['hotelDescription'] ?? ''))) $amenities[] = 'lake_view';
            $hotels[] = [
                'id' => (string)$h['id'],
                'name' => self::text($h['name'] ?? ''),
                'stars' => (int)round((float)($h['stars'] ?? 0)),
                'rating' => isset($h['rating']) ? (float)$h['rating'] : null,
                'review_count' => (int)($h['reviewCount'] ?? 0),
                'address' => self::text($h['address'] ?? ''),
                'photo' => self::safeUrl($photo) ? $photo : (self::safeUrl($thumb) ? $thumb : ''),
                // map position: the page works out beach / attraction distances from it
                'latitude' => round($lat, 6),
                'longitude' => round($lng, 6),
                'property_type' => $type,
                'stay_group' => self::stayGroup($type),
                'area' => $area,
                'district' => $district,
                'chain' => strcasecmp($chain, 'Not Available') === 0 ? '' : $chain,
                'amenities' => $amenities,
            ];
        }
        if (!$hotels) return self::err('No Goa hotels found.', 502);
        // Most-reviewed first: the page's default order before prices are known.
        usort($hotels, function ($a, $b) { return $b['review_count'] <=> $a['review_count']; });
        self::store($cacheFile, $hotels);
        return self::ok(['hotels' => $hotels]);
    }

    /**
     * Is this stay by a lake? Nuitee has no "lake view" facility, so we read the name ("Om Lake Resort",
     * "Lakeview Resort") and, when the list sends it, the description ("overlooking the lake", "lake-facing rooms").
     * "Near Arambol Sweet Water Lake" does not count: near is not facing.
     */
    private static function isLakeStay(string $name, string $description): bool
    {
        if (preg_match('/\blake/i', $name)) return true;
        $d = self::plain($description);
        if ($d === '') return false;
        return (bool)(preg_match('/\blake[\s-]*(?:view|facing|front|side)/i', $d)
            || preg_match('/\b(?:overlook(?:s|ing)?|facing|fronting|beside|by|on the (?:banks?|shores?) of)\s+(?:the|a)\s+(?:[A-Z][\w\']*\s+){0,3}[Ll]ake\b/', $d));
    }

    /** Nuitee hotelTypeId -> name (cached 7 days). */
    private static function hotelTypeNames(): array
    {
        $file = self::cachePath('hotel_types');
        $map = self::cached($file, self::DETAIL_CACHE_SECONDS);
        if ($map !== null) return $map;
        $res = self::request('GET', '/data/hotelTypes', null);
        $map = [];
        foreach ((array)($res['json']['data'] ?? []) as $t) if (isset($t['id'])) $map[(int)$t['id']] = self::text($t['name'] ?? '');
        if ($map) self::store($file, $map);
        return $map;
    }

    /** Nuitee type name -> our property type label. */
    private static function propertyType(string $name): string
    {
        $n = strtolower(trim($name));
        $map = [
            'hotels' => 'Hotel', 'resorts' => 'Resort', 'villas' => 'Villa', 'apartments' => 'Apartment', 'aparthotels' => 'Aparthotel',
            'guest houses' => 'Guesthouse', 'bed and breakfasts' => 'Bed & breakfast', 'homestays' => 'Homestay', 'farm stays' => 'Farm stay',
            'country house' => 'Country house', 'country houses' => 'Country house', 'hostel/backpacker accommodation' => 'Hostel', 'hostels' => 'Hostel',
            'holiday homes' => 'Holiday home', 'private vacation home' => 'Holiday home', 'chalets' => 'Cottage', 'cottages' => 'Cottage',
            'inns' => 'Inn', 'lodges' => 'Lodge', 'motels' => 'Motel', 'luxury tents' => 'Luxury tent', 'campsite' => 'Campsite',
            'holiday park' => 'Holiday park', 'houseboat' => 'Houseboat', 'cruises' => 'Cruise',
        ];
        return $map[$n] ?? 'Other';
    }

    /** Property type -> stay group for the tabs on the Hotels page. */
    private static function stayGroup(string $type): string
    {
        if (in_array($type, ['Homestay', 'Guesthouse', 'Bed & breakfast', 'Farm stay', 'Country house'], true)) return 'homestay';
        if (in_array($type, ['Villa', 'Apartment', 'Holiday home', 'Cottage'], true)) return 'villa';
        if ($type === 'Hostel') return 'hostel';
        if (in_array($type, ['Luxury tent', 'Campsite', 'Holiday park', 'Houseboat', 'Cruise'], true)) return 'unique';
        return 'hotel';
    }

    /**
     * Tidy area name + district. Nuitee spells some towns two ways and files some hotels only as "Goa":
     * those get the nearest town by map position. District: North / South Goa.
     */
    /** True for a stay just over Goa's northern border in Maharashtra. */
    private static function acrossNorthBorder(float $lat, float $lng, string $address): bool
    {
        if ($lat > 15.733 && $lng < 73.75) return true;   // coast north of the Terekhol river (Redi, Shiroda)
        if ($lat < 15.73) return false;                   // address words only count near the border: some Goa addresses say "Maharashtra" by mistake
        $address = strtolower($address);
        foreach (self::NOT_GOA_ADDRESS_WORDS as $w) {
            if (preg_match('/\\b' . $w . '\\b/', $address)) return true;
        }
        return false;
    }

    private static function goaArea(string $city, float $lat, float $lng): array
    {
        $same = ['madgaon' => 'Margao', 'vasco da gama' => 'Vasco da Gama', 'alto de porvorim' => 'Porvorim', 'ashvem' => 'Ashwem',
            'uttorda' => 'Utorda', 'arossim-cansaulim' => 'Arossim', 'mobor goa' => 'Mobor', 'marmagao' => 'Mormugao',
            'nagoa-bardez' => 'Nagoa', 'pilerne industrial estates' => 'Pilerne', 'tivim' => 'Thivim', 'camorlim' => 'Camurlim', 'panjim' => 'Panaji'];
        $generic = ['', 'goa', 'north goa', 'south goa', 'ga', 'salcete', 'bardez'];
        $towns = [
            'Calangute' => [15.544, 73.762], 'Candolim' => [15.518, 73.762], 'Baga' => [15.556, 73.754], 'Anjuna' => [15.580, 73.744],
            'Vagator' => [15.600, 73.740], 'Arpora' => [15.565, 73.765], 'Siolim' => [15.620, 73.760], 'Morjim' => [15.630, 73.730],
            'Ashwem' => [15.645, 73.722], 'Mandrem' => [15.660, 73.715], 'Arambol' => [15.687, 73.705], 'Assagao' => [15.594, 73.774],
            'Mapusa' => [15.592, 73.809], 'Porvorim' => [15.530, 73.828], 'Panaji' => [15.496, 73.827], 'Dona Paula' => [15.456, 73.804],
            'Bambolim' => [15.452, 73.849], 'Old Goa' => [15.503, 73.912], 'Ponda' => [15.403, 74.016], 'Vasco da Gama' => [15.396, 73.815],
            'Dabolim' => [15.381, 73.837], 'Bogmalo' => [15.370, 73.834], 'Verna' => [15.355, 73.935], 'Majorda' => [15.308, 73.912],
            'Colva' => [15.279, 73.922], 'Benaulim' => [15.257, 73.925], 'Margao' => [15.273, 73.958], 'Varca' => [15.227, 73.935],
            'Cavelossim' => [15.173, 73.944], 'Agonda' => [15.044, 73.987], 'Palolem' => [15.010, 74.023], 'Canacona' => [15.010, 74.050],
            'Nerul' => [15.512, 73.785], 'Saligao' => [15.557, 73.786], 'Sinquerim' => [15.499, 73.767], 'Pernem' => [15.720, 73.795],
        ];
        $key = strtolower(trim($city));
        if (in_array($key, $generic, true)) {
            $best = 'Goa'; $bestD = INF;
            foreach ($towns as $t => [$tl, $tg]) {
                $d = ($tl - $lat) ** 2 + ($tg - $lng) ** 2;
                if ($d < $bestD) { $bestD = $d; $best = $t; }
            }
            $area = $best;
        } else {
            $area = $same[$key] ?? $city;
        }
        $south = ['canacona', 'colva', 'benaulim', 'palolem', 'agonda', 'varca', 'mormugao', 'dabolim', 'margao', 'majorda', 'cavelossim',
            'vasco da gama', 'betalbatim', 'bogmalo', 'patnem', 'cola', 'utorda', 'quepem', 'sanguem', 'cansaulim', 'sancoale', 'chicalim',
            'cuncolim', 'orlim', 'cabo de rama', 'loutolim', 'arossim', 'velim', 'navelim', 'nuvem', 'curtorim', 'chinchinim', 'mobor', 'verna',
            'betul', 'poinguinim', 'carmona', 'talaulim', 'consua', 'aros', 'azzosim', 'batim', 'cana', 'canca', 'chicolna', 'dramapur', 'maem',
            'molcornem', 'nachinola', 'nagva', 'nogorcem', 'polem', 'queula', 'sodiem', 'tilamola', 'galgibag', 'raia', 'fatorda', 'seraulim',
            'agacaim', 'canaguinim', 'magdal', 'collem', 'cuelim', 'velsao', 'arossim'];
        $north = ['jua', 'madkai', 'siroda', 'borim', 'vichondrem', 'ponda'];
        $a = strtolower($area);
        $district = in_array($a, $north, true) ? 'North Goa'
            : (in_array($a, $south, true) || (!isset($towns[$area]) && $lat < 15.40) ? 'South Goa' : 'North Goa');
        return [$area, $district];
    }

    private static function amenityKeys(array $facilityIds): array
    {
        $ids = array_flip(array_map('intval', $facilityIds));
        $out = [];
        foreach (self::AMENITIES as $key => $list) {
            foreach ($list as $id) if (isset($ids[$id])) { $out[] = $key; break; }
        }
        return $out;
    }

    /** Live prices for up to MAX_HOTELS hotels. by_hotel[id] = { min_total, currency, rooms[] } */
    private static function rates(array $hotelIds, string $checkin, string $checkout, array $occ, bool $cacheOnly = false): array
    {
        $hotelIds = array_values(array_slice(array_unique(array_filter($hotelIds, function ($id) {
            return is_string($id) && preg_match('/^[A-Za-z0-9_-]{2,40}$/', $id);
        })), 0, self::MAX_HOTELS));
        if (!$hotelIds) return self::ok(['by_hotel' => [], 'hit' => false]);

        $body = [
            'hotelIds' => $hotelIds,
            'checkin' => $checkin,
            'checkout' => $checkout,
            'occupancies' => $occ,
            'currency' => 'INR',
            'guestNationality' => 'IN',
            'timeout' => 15,
        ];
        $cacheFile = self::cachePath('rates_' . md5(json_encode($body)));
        $json = self::cached($cacheFile, self::RATES_CACHE_SECONDS);
        if ($json === null && $cacheOnly) return self::ok(['by_hotel' => [], 'hit' => false]);
        if ($json === null) {
            $res = self::request('POST', '/hotels/rates', $body);
            if (empty($res['success'])) return $res;
            $json = $res['json'];
            self::store($cacheFile, $json);
        }

        return self::ok(['by_hotel' => self::normRates((array)($json['data'] ?? [])), 'hit' => true]);
    }

    /**
     * Prices for all of Goa (both circles), the cheapest ROOMS_PER_HOTEL offers per hotel.
     * Only hotels with free rooms come back. Normalised result cached for RATES_CACHE_SECONDS.
     */
    private static function goaRates(string $checkin, string $checkout, array $occ): array
    {
        $cacheFile = self::cachePath('goarates_' . md5($checkin . '|' . $checkout . '|' . json_encode($occ) . '|v4'));
        $by = self::cached($cacheFile, self::RATES_CACHE_SECONDS);
        if ($by !== null) return self::ok(['by_hotel' => $by]);
        $by = [];
        $ok = false;
        $lastErr = null;
        foreach (self::GOA_CIRCLES as [$lat, $lng, $radius]) {
            $body = [
                'checkin' => $checkin, 'checkout' => $checkout, 'occupancies' => $occ,
                'currency' => 'INR', 'guestNationality' => 'IN', 'timeout' => 20,
                'latitude' => $lat, 'longitude' => $lng, 'radius' => $radius, 'limit' => 6000,
                'maxRatesPerHotel' => self::ROOMS_PER_HOTEL,
            ];
            $res = self::request('POST', '/hotels/rates', $body, self::BASE, 60);
            if (empty($res['success'])) { $lastErr = $res; continue; }
            $ok = true;
            $by += self::normRates((array)($res['json']['data'] ?? []));
        }
        if (!$ok) return $lastErr ?: self::err('Could not load hotel prices. Please try again.', 502);
        self::store($cacheFile, $by);
        return self::ok(['by_hotel' => $by]);
    }

    /** Nuitee rates data -> [hotelId => { min_total, currency, rooms[] }] */
    /** Taxes Nuitee marks included:false (not in our price, paid at the hotel), summed over the rooms. */
    private static function taxAtHotel(array $rates): float
    {
        $sum = 0.0;
        foreach ($rates as $rate) {
            foreach ((array)($rate['retailRate']['taxesAndFees'] ?? []) as $t) {
                if (is_array($t) && array_key_exists('included', $t) && $t['included'] === false && is_numeric($t['amount'] ?? null)) {
                    $sum += max(0, (float)$t['amount']);
                }
            }
        }
        return round($sum, 2);
    }

    private static function normRates(array $data): array
    {
        $by = [];
        foreach ($data as $h) {
            $id = (string)($h['hotelId'] ?? '');
            if ($id === '') continue;
            $rooms = [];
            foreach ((array)($h['roomTypes'] ?? []) as $rt) {
                $rate = $rt['rates'][0] ?? null;
                if (!is_array($rate)) continue;
                // offerRetailRate = the price for ALL rooms of the search; retailRate is one room only.
                $total = (is_array($rt['offerRetailRate'] ?? null) && isset($rt['offerRetailRate']['amount'])) ? $rt['offerRetailRate'] : ($rate['retailRate']['total'][0] ?? null);
                if (!is_array($total) || !isset($total['amount'])) continue;
                $cp = (array)($rate['cancellationPolicies'] ?? []);
                $infos = (array)($cp['cancelPolicyInfos'] ?? []);
                $rooms[] = [
                    'name' => self::text($rate['name'] ?? 'Room'),
                    'board' => self::text($rate['boardName'] ?? ''),
                    'max_occupancy' => (int)($rate['maxOccupancy'] ?? 0),
                    'total' => round((float)$total['amount'], 2),
                    'currency' => self::text($total['currency'] ?? 'INR') ?: 'INR',
                    'refundable' => strtoupper((string)($cp['refundableTag'] ?? '')) === 'RFN',
                    'free_cancel_until' => isset($infos[0]['cancelTime']) ? self::text($infos[0]['cancelTime']) : '',
                    // Each fee step as a share of the price: the fee amounts are Nuitee's own money, the page shows our price.
                    'cancel_steps' => self::cancelSteps($infos, $rate),
                    'offer_id' => is_string($rt['offerId'] ?? null) ? $rt['offerId'] : '',
                    // GST etc. NOT in the price: the guest pays it at the hotel (all rooms of the offer)
                    'tax_at_hotel' => self::taxAtHotel((array)($rt['rates'] ?? [])),
                ];
            }
            if (!$rooms) continue;
            usort($rooms, function ($a, $b) { return $a['total'] <=> $b['total']; });
            $by[$id] = ['min_total' => $rooms[0]['total'], 'currency' => $rooms[0]['currency'], 'rooms' => array_slice($rooms, 0, 40)];
        }
        return $by;
    }

    private static function request(string $method, string $path, ?array $body, string $base = self::BASE, int $timeout = self::TIMEOUT): array
    {
        if (!self::isConfigured()) return self::err('Nuitee hotels are not set up: add LITEAPI_KEY to backend/.env.', 503);
        if (!function_exists('curl_init')) return self::err('PHP curl extension is required for Nuitee hotels.', 500);

        $ch = curl_init($base . $path);
        $opts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_ENCODING => '',
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => [
                'X-API-Key: ' . self::key(),
                'Accept: application/json',
                'Content-Type: application/json',
            ],
        ];
        if ($body !== null) $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE);
        // Windows PHP often has no CA bundle: verify with the Windows certificate store. Verification stays ON.
        if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
            $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        curl_setopt_array($ch, $opts);
        $raw = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errNo = curl_errno($ch);
        unset($ch);

        if ($raw === false || $errNo) {
            error_log('WOWGOA LiteAPI: curl error ' . $errNo . ' on ' . $method . ' ' . strtok($path, '?'));
            return self::err('Could not reach the Nuitee service. Please try again.', 502);
        }
        $json = json_decode((string)$raw, true);
        // api_status lets callers tell "this product is not switched on for the account" (403) apart
        if ($status === 401 || $status === 403) return self::err('The Nuitee key in backend/.env is not valid.', 502)
            + ['api_status' => $status, 'api_code' => is_array($json) ? (string)($json['error']['code'] ?? '') : ''];
        if ($status === 429) return self::err('Too many searches right now. Please wait a minute.', 429);
        if ($status >= 400 || !is_array($json)) {
            $apiCode = is_array($json) ? (string)($json['error']['code'] ?? '') : '';
            $apiDesc = is_array($json) ? mb_substr(trim(strip_tags((string)($json['error']['description'] ?? ''))), 0, 400) : '';
            error_log('WOWGOA LiteAPI: HTTP ' . $status . ' code ' . $apiCode . ' on ' . $method . ' ' . preg_replace('#/bookings/.*#', '/bookings/…', (string)strtok($path, '?')));
            return self::err('The Nuitee service did not answer correctly. Please try again.', 502) + ['api_status' => $status, 'api_code' => $apiCode, 'api_description' => $apiDesc];
        }
        return ['success' => true, 'json' => $json];
    }

    private static function validateStay(string $checkin, string $checkout): ?array
    {
        $re = '/^\d{4}-\d{2}-\d{2}$/';
        if (!preg_match($re, $checkin) || !preg_match($re, $checkout)) return self::err('Choose check-in and check-out dates.', 400);
        $today = date('Y-m-d');
        if ($checkin < $today) return self::err('Check-in cannot be in the past.', 400);
        $n = self::nights($checkin, $checkout);
        if ($n < 1) return self::err('Check-out must be after check-in.', 400);
        if ($n > self::MAX_NIGHTS) return self::err('Stays of up to ' . self::MAX_NIGHTS . ' nights only.', 400);
        return null;
    }

    private static function nights(string $a, string $b): int
    {
        $d1 = strtotime($a . ' 00:00:00 UTC'); $d2 = strtotime($b . ' 00:00:00 UTC');
        return ($d1 && $d2) ? (int)round(($d2 - $d1) / 86400) : 0;
    }

    private static function text($v): string
    {
        return is_scalar($v) ? trim(strip_tags((string)$v)) : '';
    }

    /** HTML description -> plain text with paragraph breaks. */
    private static function plain(string $html): string
    {
        $t = preg_replace('#<\s*(br|/p|/li|/h\d)\s*/?>#i', "\n", $html);
        $t = html_entity_decode(strip_tags((string)$t), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $t = preg_replace("/[ \t]+/", ' ', $t);
        $t = preg_replace("/\n\s*\n+/", "\n\n", trim((string)$t));
        return mb_substr((string)$t, 0, 4000);
    }

    private static function safeUrl(string $u): bool
    {
        return (bool)preg_match('#^https://[A-Za-z0-9.-]+/[^\s"\'<>]*$#', $u);
    }

    /**
     * What a results card needs from the hotel's stored data (cached 7 days, no rate call): the first photos
     * for its slider, how many photos the hotel has (hotel + room photos, as on the hotel page) and what
     * guests liked (Nuitee's review summary; empty when there is none).
     */
    // Nuitee policyAttributes.foodAndDrink. Only "true" is trusted: "false" often just means the hotel did not say.
    // Restaurant names and breakfast price are passed on only when Nuitee actually fills them.
    private static function foodDrink(array $data): array
    {
        $fd = (array)($data['policyAttributes']['foodAndDrink'] ?? []);
        $raw = $fd['restaurantNames'] ?? null;
        $names = [];
        foreach (is_array($raw) ? $raw : ($raw !== null && $raw !== '' ? preg_split('/\s*[,;|]\s*/', (string)$raw) : []) as $n) {
            $n = self::text(is_array($n) ? ($n['name'] ?? '') : $n);
            if ($n !== '' && !in_array($n, $names, true)) $names[] = $n;
        }
        $bp = (array)($fd['breakfastPrice'] ?? []);
        $amt = (isset($bp['amount']) && is_numeric($bp['amount']) && (float)$bp['amount'] > 0) ? (float)$bp['amount'] : null;
        return [
            'restaurant' => ($fd['restaurant'] ?? null) === true,
            'bar' => ($fd['bar'] ?? null) === true,
            'room_service' => ($fd['roomService'] ?? null) === true,
            'breakfast_available' => ($fd['breakfastAvailable'] ?? null) === true,
            'breakfast_included' => ($fd['breakfastIncluded'] ?? null) === true,
            'breakfast_type' => self::text($fd['breakfastType'] ?? ''),
            'breakfast_price' => $amt === null ? null : [
                'amount' => $amt, 'currency' => self::text($bp['currency'] ?? ''), 'period' => self::text($bp['period'] ?? ''),
            ],
            'restaurant_names' => array_slice($names, 0, 8),
        ];
    }

    public static function card(string $hotelId): array
    {
        $r = self::hotel($hotelId);
        if (empty($r['success'])) return $r;
        $h = (array)($r['hotel'] ?? []);
        $images = (array)($h['images'] ?? []);
        $count = count($images);
        foreach ((array)($h['room_types'] ?? []) as $t) $count += count((array)($t['photos'] ?? []));
        return self::ok([
            'id' => $hotelId,
            'photos' => array_slice(array_column($images, 'url'), 0, 10),
            'photo_count' => $count,
            'liked' => array_slice((array)($h['pros'] ?? []), 0, 3),
        ]);
    }

    // ── AI photo categories ───────────────────────────────────────────────────────────────────
    // Nuitee leaves about half of the hotel photos without a caption. A vision model (Groq, the same
    // account as Luzia) looks at those once per hotel and files each under one category.
    // Results are kept for 180 days in a folder the web server never serves. A daily cap limits cost.
    const PHOTO_CAT_KEYS = ['room', 'pool', 'facade', 'entrance', 'parking', 'garden', 'spa', 'bathroom', 'views', 'reception', 'common', 'gym', 'dining', 'kitchen', 'kids', 'activities', 'meeting', 'other'];
    const PHOTO_AI_PER_IMAGE = 3;      // photos in one request (model limit)
    const PHOTO_AI_PER_CALL = 8;       // requests per page call (24 photos); the page calls again for the rest
    const PHOTO_AI_DEFAULT_DAILY = 1500;
    const PHOTO_CAT_SECONDS = 15552000; // 180 days

    private static function photoCatDir(): string
    {
        $dir = __DIR__ . '/.photo-cats';
        if (!is_dir($dir)) @mkdir($dir, 0750, true);
        if (!is_file($dir . '/.htaccess')) {
            @file_put_contents($dir . '/.htaccess', "<IfModule mod_authz_core.c>\n  Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n  Deny from all\n</IfModule>\n");
        }
        return $dir;
    }

    private static function photoCatFile(string $hotelId): string
    {
        return self::photoCatDir() . '/' . preg_replace('/[^A-Za-z0-9_-]/', '', $hotelId) . '.json';
    }

    /** url => category key, for the photos already sorted. */
    private static function photoCatsStored(string $hotelId): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{2,40}$/', $hotelId)) return [];
        $v = self::cached(self::photoCatFile($hotelId), self::PHOTO_CAT_SECONDS);
        return is_array($v) ? $v : [];
    }

    /** Groq key: GROQ_API_KEY from the environment, else hannah-secrets.php outside the web folder (the live server's key file). */
    public static function groqKey(): string
    {
        $k = self::env('GROQ_API_KEY');
        if ($k !== '') return $k;
        $files = [];
        $home = (string)(getenv('HOME') ?: '');
        if ($home === '' && function_exists('posix_getpwuid') && function_exists('posix_geteuid')) {
            $home = (string)(posix_getpwuid(posix_geteuid())['dir'] ?? '');
        }
        if ($home !== '') $files[] = rtrim($home, '/') . '/hannah-secrets.php';
        $root = rtrim((string)($_SERVER['DOCUMENT_ROOT'] ?? ''), '/');
        if ($root !== '') $files[] = dirname($root) . '/hannah-secrets.php';
        foreach ($files as $f) {
            if (is_file($f)) {
                $sec = require $f;
                if (is_array($sec) && !empty($sec['GROQ_API_KEY'])) return trim((string)$sec['GROQ_API_KEY']);
            }
        }
        return '';
    }

    /** Takes up to $want requests from today's budget; returns how many may be sent. */
    private static function photoAiBudget(int $want): int
    {
        $limit = (int)(self::env('PHOTO_AI_DAILY_LIMIT') ?: self::PHOTO_AI_DEFAULT_DAILY);
        return self::dailyBudget(self::photoCatDir() . '/_budget.json', $limit, $want);
    }

    /** Daily counter in $file: takes up to $want of today's $limit; returns how many may be used. */
    public static function dailyBudget(string $file, int $limit, int $want): int
    {
        $fh = @fopen($file, 'c+');
        if (!$fh) return 0;
        flock($fh, LOCK_EX);
        $b = json_decode((string)stream_get_contents($fh), true);
        $today = gmdate('Y-m-d');
        if (!is_array($b) || ($b['day'] ?? '') !== $today) $b = ['day' => $today, 'used' => 0];
        $give = max(0, min($want, $limit - (int)$b['used']));
        $b['used'] = (int)$b['used'] + $give;
        ftruncate($fh, 0); rewind($fh); fwrite($fh, json_encode($b));
        flock($fh, LOCK_UN); fclose($fh);
        return $give;
    }

    /**
     * Sorts the next uncaptioned photos of one hotel with the vision model and returns every category known
     * so far: ['cats' => [url => key], 'pending' => photos still to sort, 'ai' => key configured].
     */
    public static function photoCats(string $hotelId): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{2,40}$/', $hotelId)) return self::err('Invalid hotel.', 400);
        $h = self::hotel($hotelId); // no dates: photos and facts only, no rate call
        if (empty($h['success'])) return $h;
        $known = self::photoCatsStored($hotelId);
        $todo = [];
        foreach ((array)($h['hotel']['images'] ?? []) as $im) {
            $cap = strtolower((string)($im['caption'] ?? ''));
            if (in_array($cap, ['', 'other', 'human'], true) && !isset($known[$im['url']])) $todo[] = (string)$im['url'];
        }
        $key = self::groqKey();
        if ($key === '' || !$todo) return self::ok(['cats' => $known, 'pending' => $key === '' ? 0 : count($todo), 'ai' => $key !== '']);

        // one sorter per hotel at a time (two visitors opening the same hotel do not pay twice)
        $lock = @fopen(self::photoCatFile($hotelId) . '.lock', 'c');
        if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) return self::ok(['cats' => $known, 'pending' => count($todo), 'ai' => true, 'busy' => true]);
        $known = self::photoCatsStored($hotelId); // may have grown while waiting
        $todo = array_values(array_filter($todo, function ($u) use ($known) { return !isset($known[$u]); }));

        $batches = array_chunk(array_slice($todo, 0, self::PHOTO_AI_PER_CALL * self::PHOTO_AI_PER_IMAGE), self::PHOTO_AI_PER_IMAGE);
        $batches = array_slice($batches, 0, self::photoAiBudget(count($batches)));
        $done = 0;
        if ($batches) {
            $got = self::photoAiRun($batches, $key);
            foreach ($got as $u => $cat) { $known[$u] = $cat; $done++; }
            if ($done) self::store(self::photoCatFile($hotelId), $known);
        }
        flock($lock, LOCK_UN); fclose($lock);
        return self::ok(['cats' => $known, 'pending' => max(0, count($todo) - $done), 'ai' => true, 'limited' => !$batches]);
    }

    /** Sends the batches in parallel; returns url => key for the photos the model answered. */
    private static function photoAiRun(array $batches, string $key): array
    {
        $model = self::env('GROQ_VISION_MODEL') ?: 'qwen/qwen3.8-27b';
        $sys = 'You sort hotel photos for a travel website. For each photo pick exactly one category key: '
            . 'room (bedroom, hotel room or suite interior), bathroom, pool (swimming pool), '
            . 'facade (building exterior, aerial view of the property), '
            . 'entrance (gate, main door, porch, driveway, signboard at the entrance), '
            . 'parking (car park, parking area, garage), '
            . 'garden (lawn, garden, plants, trees, landscaped grounds), '
            . 'views (balcony, terrace, sea, beach, river or scenery seen from the property), reception (lobby, front desk), '
            . 'common (lounge, corridor, shared seating area), gym, spa (spa, massage, sauna, jacuzzi), '
            . 'dining (restaurant, bar, breakfast, food, drinks), kitchen, kids (children\'s play area), '
            . 'activities (games, sports, entertainment), meeting (conference room, banquet hall), '
            . 'other (anything else: logos, maps, close-ups of people, documents). '
            . 'Reply with JSON only, like {"1":"room","2":"pool"}.';
        $mh = curl_multi_init();
        $handles = [];
        foreach ($batches as $i => $urls) {
            $content = [['type' => 'text', 'text' => 'Photos 1 to ' . count($urls) . ', in order.']];
            foreach ($urls as $u) $content[] = ['type' => 'image_url', 'image_url' => ['url' => $u]];
            $payload = [
                'model' => $model,
                'messages' => [['role' => 'system', 'content' => $sys], ['role' => 'user', 'content' => $content]],
                'temperature' => 0,
                'max_completion_tokens' => 400,
                'response_format' => ['type' => 'json_object'],
            ];
            $ch = curl_init(rtrim(self::env('GROQ_API_BASE') ?: 'https://api.groq.com/openai/v1', '/') . '/chat/completions');
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_SLASHES),
                CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_TIMEOUT => 40,
            ]);
            curl_multi_add_handle($mh, $ch);
            $handles[$i] = $ch;
        }
        do {
            $st = curl_multi_exec($mh, $running);
            if ($running) curl_multi_select($mh, 1.0);
        } while ($running && $st === CURLM_OK);

        $out = [];
        foreach ($handles as $i => $ch) {
            $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $body = (string)curl_multi_getcontent($ch);
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
            if ($code !== 200) { error_log('photo AI: HTTP ' . $code . ' ' . substr($body, 0, 200)); continue; }
            $json = json_decode($body, true);
            $text = (string)($json['choices'][0]['message']['content'] ?? '');
            $text = preg_replace('/<think>.*?<\/think>/s', '', $text);
            if (!preg_match('/\{.*\}/s', $text, $m)) continue;
            $ans = json_decode($m[0], true);
            if (!is_array($ans)) continue;
            foreach ($batches[$i] as $n => $u) {
                $cat = strtolower(trim((string)($ans[(string)($n + 1)] ?? '')));
                $out[$u] = in_array($cat, self::PHOTO_CAT_KEYS, true) ? $cat : 'other';
            }
        }
        curl_multi_close($mh);
        return $out;
    }

    // ── AI Smart Search (Nuitee semantic search, beta) ─────────────────────
    const AI_SEARCH_SECONDS = 86400;        // same words searched again within a day: no new Nuitee call
    const AI_SEARCH_DEFAULT_DAILY = 2000;   // new (uncached) searches a day, env AI_SEARCH_DAILY_LIMIT
    const AI_SEARCH_MIN_GOA = 3;            // fewer Goa stays than this: try again with the words in English

    /**
     * Hotels that match a description in the customer's own words, e.g. "beach ke paas family resort with pool".
     * Nuitee's search understands English and Hinglish only, so text in another script or language is first
     * put into English by the AI (Groq), when its key is set. Only Goa stays from our catalog are returned,
     * best match first: ['matches' => [{id, score, tags, persona, style, story}], 'english' => text used or '', ...].
     */
    public static function aiSearch(string $q): array
    {
        $q = trim((string)preg_replace('/\s+/u', ' ', strip_tags($q)));
        if (mb_strlen($q) < 3) return self::err('Please type a few words about the stay you want.', 400);
        $q = mb_substr($q, 0, 200);
        $list = self::hotelList();
        if (empty($list['success'])) return $list;
        $goa = [];
        foreach ((array)$list['hotels'] as $h) $goa[(string)$h['id']] = true;

        $english = '';
        // Not plain English letters (Devanagari, Cyrillic, accents …): translate first.
        if (preg_match('/[^\x00-\x7F]/u', $q)) $english = self::aiEnglish($q);
        $res = self::semanticGoa($english !== '' ? $english : $q, $goa);
        if (empty($res['success'])) return $res;
        // Few Goa stays (e.g. Spanish or French typed without accents): one more try in English.
        if ($english === '' && count($res['matches']) < self::AI_SEARCH_MIN_GOA) {
            $t = self::aiEnglish($q);
            if ($t !== '' && strcasecmp($t, $q) !== 0) {
                $again = self::semanticGoa($t, $goa);
                if (!empty($again['success']) && count($again['matches']) > count($res['matches'])) { $res = $again; $english = $t; }
            }
        }
        return self::ok(['query' => $q, 'english' => $english, 'matches' => $res['matches'], 'translate' => self::groqKey() !== '']);
    }

    /** Nuitee semantic search for $text in Goa; keeps only our Goa catalog stays, best score first. */
    private static function semanticGoa(string $text, array $goa): array
    {
        $ask = preg_match('/\bgoa\b/i', $text) ? $text : $text . ' in Goa, India';
        $file = self::cachePath('ai_search_' . md5(mb_strtolower($ask)));
        $rows = self::cached($file, self::AI_SEARCH_SECONDS);
        if ($rows === null) {
            $limit = (int)(self::env('AI_SEARCH_DAILY_LIMIT') ?: self::AI_SEARCH_DEFAULT_DAILY);
            if (self::dailyBudget(self::cachePath('ai_search_budget'), $limit, 1) < 1) {
                return self::err('Smart search is busy today. Please use the filters, or try again tomorrow.', 429);
            }
            $r = self::request('GET', '/data/hotels/semantic-search?' . http_build_query(['query' => $ask, 'limit' => 50]), null, self::BASE, 30);
            if (empty($r['success'])) {
                if (in_array((int)($r['api_status'] ?? 0), [401, 403], true)) return self::err('Smart search is not available right now. Please use the filters.', 503);
                return $r;
            }
            $rows = [];
            foreach ((array)($r['json']['data'] ?? []) as $h) {
                if (!is_array($h) || empty($h['id'])) continue;
                $rows[] = [
                    'id' => (string)$h['id'],
                    'score' => round((float)($h['score'] ?? 0), 3),
                    'tags' => array_values(array_slice(array_filter(array_map([self::class, 'text'], (array)($h['tags'] ?? []))), 0, 8)),
                    'persona' => self::text($h['persona'] ?? ''),
                    'style' => self::text($h['style'] ?? ''),
                    'story' => mb_substr(self::text($h['story'] ?? ''), 0, 300),
                ];
            }
            self::store($file, $rows);
        }
        $out = [];
        foreach ($rows as $h) if (isset($goa[$h['id']])) $out[] = $h;
        usort($out, function ($a, $b) { return $b['score'] <=> $a['score']; });
        return ['success' => true, 'matches' => $out];
    }

    /** The customer's search put into short English by the AI (Groq); '' when there is no key or no answer. */
    private static function aiEnglish(string $q): string
    {
        $key = self::groqKey();
        if ($key === '' || !function_exists('curl_init')) return '';
        $file = self::cachePath('ai_en_' . md5($q));
        $c = self::cached($file, 30 * 86400);
        if ($c !== null) return (string)($c['en'] ?? '');
        $limit = (int)(self::env('AI_SEARCH_DAILY_LIMIT') ?: self::AI_SEARCH_DEFAULT_DAILY);
        if (self::dailyBudget(self::cachePath('ai_en_budget'), $limit, 1) < 1) return '';
        $model = self::env('GROQ_TEXT_MODEL') ?: 'openai/gpt-oss-20b';
        $payload = [
            'model' => $model,
            'messages' => [
                ['role' => 'system', 'content' => 'You translate a traveller\'s hotel search, written in any language, into short plain English '
                    . 'for a hotel search engine. Keep place names (beaches, villages) as they are. Do not add anything. '
                    . 'Reply with the English search text only, no quotes, no notes.'],
                ['role' => 'user', 'content' => $q],
            ],
            'temperature' => 0,
            'max_completion_tokens' => 80,
        ];
        // gpt-oss thinks before answering: keep the thinking short and leave tokens for it.
        if (strpos($model, 'gpt-oss') !== false) { $payload['reasoning_effort'] = 'low'; $payload['max_completion_tokens'] = 500; }
        $ch = curl_init(rtrim(self::env('GROQ_API_BASE') ?: 'https://api.groq.com/openai/v1', '/') . '/chat/completions');
        $opts = [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key, 'Content-Type: application/json'],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 15,
        ];
        if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
            $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        curl_setopt_array($ch, $opts);
        $body = (string)curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        unset($ch);
        if ($code !== 200) { error_log('AI search translate: HTTP ' . $code); return ''; }
        $json = json_decode($body, true);
        $en = (string)($json['choices'][0]['message']['content'] ?? '');
        $en = trim((string)preg_replace('/<think>.*?<\/think>/s', '', $en), " \t\n\r\"'");
        $en = mb_substr((string)preg_replace('/\s+/u', ' ', $en), 0, 200);
        // Only English letters are useful to Nuitee; anything else means the model did not translate.
        if ($en === '' || preg_match('/[^\x00-\x7F]/u', $en)) $en = '';
        self::store($file, ['en' => $en]);
        return $en;
    }

    public static function cachePath(string $name): string
    {
        // Test (sand_) and live (prod_) results are cached apart, so switching keys never shows old data.
        return rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_liteapi_' . self::environment() . '_' . preg_replace('/[^a-z0-9_]/i', '', $name) . '.json';
    }

    private static function cached(string $file, int $maxAge)
    {
        if (!is_file($file) || (time() - filemtime($file)) >= $maxAge) return null;
        $v = json_decode((string)@file_get_contents($file), true);
        return is_array($v) ? $v : null;
    }

    private static function store(string $file, array $data): void
    {
        @file_put_contents($file, json_encode($data), LOCK_EX);
    }

    private static function ok(array $data): array
    {
        return array_merge(['success' => true, 'environment' => self::environment()], $data);
    }

    private static function err(string $msg, int $code): array
    {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }
}
