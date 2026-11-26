<?php
/**
 * HotelbedsService.php
 * Connector for the Hotelbeds (HBX Group) APItude Hotel Booking API.
 *
 * Configured in backend/.env (never commit these):
 *   HOTELBEDS_API_KEY=...
 *   HOTELBEDS_SECRET=...
 *   HOTELBEDS_BASE_URL=https://api.test.hotelbeds.com   (test environment: no real reservations, no charges)
 *
 * The free evaluation key allows 50 requests per day in total, so searches are cached and
 * every outgoing request is counted (see usage()). One full test booking costs about 3 calls:
 * search -> checkrate -> book (+1 to cancel it again).
 */
class HotelbedsService {
    const TEST_BASE = 'https://api.test.hotelbeds.com';
    const DAILY_LIMIT = 50;
    const SEARCH_CACHE_SECONDS = 300; // rate keys go stale quickly; keep this short
    const TIMEOUT = 45;

    // Goa: centre of the state; a 60 km radius covers North + South Goa.
    const GOA_LAT = 15.40;
    const GOA_LNG = 74.00;
    const GOA_RADIUS_KM = 60;

    /** Test hook: a callable(method, url, ?array body) => [status, body] used instead of curl. */
    public static $transport = null;

    // ── configuration ──────────────────────────────────────────────────────

    private static function env(string $k): string {
        $v = $_ENV[$k] ?? getenv($k);
        return is_string($v) ? trim($v) : '';
    }

    private static function base(): string {
        $url = self::env('HOTELBEDS_BASE_URL');
        return rtrim(preg_match('#^https://[a-z0-9.-]+$#i', $url) ? $url : self::TEST_BASE, '/');
    }

    public static function isTestEnvironment(): bool {
        return stripos(self::base(), 'api.test.hotelbeds.com') !== false;
    }

    public static function isConfigured(): bool {
        return self::env('HOTELBEDS_API_KEY') !== '' && self::env('HOTELBEDS_SECRET') !== '';
    }

    public static function status(): array {
        return self::ok([
            'configured' => self::isConfigured(),
            'has_key' => self::env('HOTELBEDS_API_KEY') !== '',
            'has_secret' => self::env('HOTELBEDS_SECRET') !== '',
            'environment' => self::isTestEnvironment() ? 'test' : 'live',
            'requests_used_today' => self::usage(),
            'daily_limit' => self::DAILY_LIMIT,
        ]);
    }

    // ── API calls ──────────────────────────────────────────────────────────

    /** Availability around Goa. Returns normalised hotels with bookable rates. */
    public static function search(string $checkin, string $checkout, int $adults = 2, int $rooms = 1): array {
        $v = self::validateStay($checkin, $checkout);
        if ($v !== null) return $v;
        if ($adults < 1 || $adults > 4) return self::err('Adults must be between 1 and 4.', 400);
        if ($rooms < 1 || $rooms > 3) return self::err('Rooms must be between 1 and 3.', 400);
        if ($adults < $rooms) return self::err('Each room needs at least one adult.', 400);

        $body = [
            'stay' => ['checkIn' => $checkin, 'checkOut' => $checkout],
            'occupancies' => [['rooms' => $rooms, 'adults' => $adults, 'children' => 0]],
            'geolocation' => ['latitude' => self::GOA_LAT, 'longitude' => self::GOA_LNG,
                              'radius' => self::GOA_RADIUS_KM, 'unit' => 'km'],
            'filter' => ['maxHotels' => 30, 'maxRatesPerRoom' => 3],
        ];

        $cacheFile = self::cachePath('search_' . md5(json_encode($body)));
        $json = null; $cached = false;
        $useCache = !is_callable(self::$transport); // never cache fake test responses
        if ($useCache && is_file($cacheFile) && (time() - filemtime($cacheFile)) < self::SEARCH_CACHE_SECONDS) {
            $json = json_decode((string)@file_get_contents($cacheFile), true);
            $cached = is_array($json);
        }
        if (!$cached) {
            $res = self::request('POST', '/hotel-api/1.0/hotels', $body);
            if (!$res['success']) return $res;
            $json = $res['json'];
            if ($useCache) @file_put_contents($cacheFile, json_encode($json), LOCK_EX);
        }

        $hotels = [];
        foreach ((array)($json['hotels']['hotels'] ?? []) as $h) {
            if (!is_array($h)) continue;
            $hotels[] = self::normalizeHotel($h);
        }
        usort($hotels, function ($a, $b) { return $a['min_rate'] <=> $b['min_rate']; });

        return self::ok([
            'hotels' => $hotels,
            'count' => count($hotels),
            'cached' => $cached,
            'query' => compact('checkin', 'checkout', 'adults', 'rooms'),
        ]);
    }

    const CONTENT_CACHE_SECONDS = 604800; // hotel photos/address rarely change: 7 days
    const PHOTO_BASE = 'https://photos.hotelbeds.com/giata/bigger/';

    /**
     * Photos, address and description for hotel codes (Hotelbeds Content API).
     * Cached per hotel for 7 days; all uncached codes are fetched in ONE request.
     * Best effort: returns [] for anything it can't get, never fails the caller.
     */
    public static function content(array $codes): array {
        $codes = array_values(array_unique(array_filter(array_map('intval', $codes), function ($c) { return $c > 0; })));
        if (!$codes) return [];
        $out = []; $missing = [];
        foreach ($codes as $c) {
            $f = self::cachePath('content_' . $c);
            if (is_file($f) && (time() - filemtime($f)) < self::CONTENT_CACHE_SECONDS) {
                $row = json_decode((string)@file_get_contents($f), true);
                if (is_array($row)) { $out[$c] = $row; continue; }
            }
            $missing[] = $c;
        }
        if ($missing) {
            $q = http_build_query([
                'fields' => 'code,name,description,address,city,images',
                'codes' => implode(',', array_slice($missing, 0, 100)),
                'language' => 'ENG', 'from' => 1, 'to' => min(100, count($missing)),
                'useSecondaryLanguage' => 'false',
            ]);
            $res = self::request('GET', '/hotel-content-api/1.0/hotels?' . $q, null);
            if (!empty($res['success'])) {
                foreach ((array)($res['json']['hotels'] ?? []) as $h) {
                    if (!is_array($h) || empty($h['code'])) continue;
                    $row = self::normalizeContent($h);
                    $out[(int)$h['code']] = $row;
                    if (!is_callable(self::$transport)) {
                        @file_put_contents(self::cachePath('content_' . (int)$h['code']), json_encode($row), LOCK_EX);
                    }
                }
            } else {
                error_log('[Hotelbeds] content lookup failed: ' . ($res['error'] ?? 'unknown'));
            }
        }
        return $out;
    }

    /** Content for one hotel from the local cache only (never calls Hotelbeds, so it can't use quota). */
    public static function cachedContent(int $code): array {
        if ($code <= 0) return [];
        $row = json_decode((string)@file_get_contents(self::cachePath('content_' . $code)), true);
        return is_array($row) ? $row : [];
    }

    private static function normalizeContent(array $h): array {
        $imgs = [];
        foreach ((array)($h['images'] ?? []) as $im) {
            if (!is_array($im) || empty($im['path'])) continue;
            $path = ltrim((string)$im['path'], '/');
            if (!preg_match('#^[A-Za-z0-9/_.-]+$#', $path)) continue;
            $type = (string)($im['imageTypeCode'] ?? '');
            $rank = ($type === 'GEN' ? 0 : ($type === 'HAB' ? 1 : ($type === 'PIS' ? 2 : 3))) * 1000 + (int)($im['visualOrder'] ?? ($im['order'] ?? 999));
            $imgs[] = ['url' => self::PHOTO_BASE . $path, 'rank' => $rank];
        }
        usort($imgs, function ($a, $b) { return $a['rank'] <=> $b['rank']; });
        $txt = function ($v) { return is_array($v) ? trim((string)($v['content'] ?? '')) : trim((string)$v); };
        return [
            'images' => array_slice(array_column($imgs, 'url'), 0, 8),
            'address' => self::title($txt($h['address'] ?? '')),
            'city' => self::title($txt($h['city'] ?? '')),
            'description' => mb_substr($txt($h['description'] ?? ''), 0, 1200),
        ];
    }

    /** Re-validates a rate and returns the final price, cancellation policy and rate comments. */
    public static function checkRate(string $rateKey): array {
        $rateKey = trim($rateKey);
        if ($rateKey === '' || strlen($rateKey) > 1000) return self::err('Missing or invalid rate key.', 400);

        $res = self::request('POST', '/hotel-api/1.0/checkrates', ['rooms' => [['rateKey' => $rateKey]]]);
        if (!$res['success']) return $res;

        $hotel = $res['json']['hotel'] ?? null;
        if (!is_array($hotel)) return self::err('Hotelbeds did not return the rate. Please search again.', 502);
        $norm = self::normalizeHotel($hotel);
        $room = $norm['rooms'][0] ?? null;
        $rate = $room['rates'][0] ?? null;
        if (!$rate) return self::err('This rate is no longer available. Please search again.', 409);

        return self::ok([
            'hotel' => array_diff_key($norm, ['rooms' => 1]),
            'room' => array_diff_key($room, ['rates' => 1]),
            'rate' => $rate,
            'total_net' => isset($hotel['totalNet']) ? (float)$hotel['totalNet'] : $rate['net'],
            'currency' => (string)($hotel['currency'] ?? $norm['currency']),
            'check_in' => (string)($hotel['checkIn'] ?? ''),
            'check_out' => (string)($hotel['checkOut'] ?? ''),
        ]);
    }

    /**
     * Confirms a booking. $guest = [first_name, last_name]; $adults = number of adult paxes.
     * Returns the Hotelbeds reference and the confirmed details.
     */
    public static function book(string $rateKey, array $guest, int $adults, int $rooms, string $clientReference, string $remark = ''): array {
        $rateKey = trim($rateKey);
        if ($rateKey === '' || strlen($rateKey) > 1000) return self::err('Missing or invalid rate key.', 400);
        $first = self::cleanName($guest['first_name'] ?? '');
        $last = self::cleanName($guest['last_name'] ?? '');
        if ($first === '' || $last === '') return self::err('Guest first name and last name are required (letters only).', 400);
        if ($adults < 1 || $adults > 4 || $rooms < 1 || $rooms > 3 || $adults < $rooms) {
            return self::err('Invalid number of adults or rooms.', 400);
        }

        // One adult pax per adult, spread over the rooms (each room gets at least one).
        $paxes = [];
        for ($i = 0; $i < $adults; $i++) {
            $paxes[] = [
                'roomId' => ($i % $rooms) + 1,
                'type' => 'AD',
                'name' => $i === 0 ? $first : $first . ' Guest' . ($i + 1),
                'surname' => $last,
            ];
        }

        $body = [
            'holder' => ['name' => $first, 'surname' => $last],
            'rooms' => [['rateKey' => $rateKey, 'paxes' => $paxes]],
            'clientReference' => substr(preg_replace('/[^A-Za-z0-9-]/', '', $clientReference), 0, 20),
            'tolerance' => 2,
        ];
        $remark = trim(preg_replace('/\s+/', ' ', strip_tags($remark)));
        if ($remark !== '') $body['remark'] = mb_substr($remark, 0, 200);

        $res = self::request('POST', '/hotel-api/1.0/bookings', $body);
        if (!$res['success']) return $res;

        $b = $res['json']['booking'] ?? null;
        if (!is_array($b) || empty($b['reference'])) return self::err('Hotelbeds did not confirm the booking.', 502);
        return self::ok(['booking' => self::normalizeBooking($b)]);
    }

    /** Cancels a booking (real cancellation in the test environment). */
    public static function cancel(string $reference): array {
        $reference = trim($reference);
        if (!preg_match('/^[0-9]{1,3}-[0-9]{3,15}$/', $reference)) return self::err('Invalid Hotelbeds reference.', 400);
        $res = self::request('DELETE', '/hotel-api/1.0/bookings/' . rawurlencode($reference) . '?cancellationFlag=CANCELLATION', null);
        if (!$res['success']) return $res;
        $b = $res['json']['booking'] ?? null;
        if (!is_array($b)) return self::err('Hotelbeds did not confirm the cancellation.', 502);
        return self::ok(['booking' => self::normalizeBooking($b)]);
    }

    // ── normalisation ──────────────────────────────────────────────────────

    private static function normalizeHotel(array $h): array {
        $rooms = [];
        foreach ((array)($h['rooms'] ?? []) as $r) {
            if (!is_array($r)) continue;
            $rates = [];
            foreach ((array)($r['rates'] ?? []) as $rt) {
                if (!is_array($rt) || empty($rt['rateKey'])) continue;
                $rates[] = self::normalizeRate($rt);
            }
            if (!$rates) continue;
            $rooms[] = ['code' => (string)($r['code'] ?? ''), 'name' => self::title($r['name'] ?? 'Room'), 'rates' => $rates];
        }
        return [
            'code' => (int)($h['code'] ?? 0),
            'name' => (string)($h['name'] ?? 'Hotel'),
            'category' => (string)($h['categoryName'] ?? ''),
            'zone' => self::title($h['zoneName'] ?? ''),
            'destination' => self::title($h['destinationName'] ?? ''),
            'latitude' => isset($h['latitude']) ? (float)$h['latitude'] : null,
            'longitude' => isset($h['longitude']) ? (float)$h['longitude'] : null,
            'currency' => (string)($h['currency'] ?? ''),
            'min_rate' => isset($h['minRate']) ? (float)$h['minRate'] : null,
            'max_rate' => isset($h['maxRate']) ? (float)$h['maxRate'] : null,
            'rooms' => $rooms,
        ];
    }

    private static function normalizeRate(array $rt): array {
        $cancel = [];
        foreach ((array)($rt['cancellationPolicies'] ?? []) as $cp) {
            if (is_array($cp)) $cancel[] = ['amount' => (float)($cp['amount'] ?? 0), 'from' => (string)($cp['from'] ?? '')];
        }
        $taxes = [];
        foreach ((array)($rt['taxes']['taxes'] ?? []) as $tx) {
            if (!is_array($tx)) continue;
            $taxes[] = [
                'included' => !empty($tx['included']),
                'amount' => isset($tx['amount']) ? (float)$tx['amount'] : null,
                'currency' => (string)($tx['currency'] ?? ''),
                'type' => (string)($tx['type'] ?? ''),
            ];
        }
        return [
            'rate_key' => (string)$rt['rateKey'],
            'rate_type' => (string)($rt['rateType'] ?? ''),       // BOOKABLE or RECHECK
            'net' => isset($rt['net']) ? (float)$rt['net'] : null,
            'board' => self::title($rt['boardName'] ?? ''),
            'board_code' => (string)($rt['boardCode'] ?? ''),
            'payment_type' => (string)($rt['paymentType'] ?? ''), // AT_WEB (pay Hotelbeds) or AT_HOTEL
            'rooms' => (int)($rt['rooms'] ?? 1),
            'adults' => (int)($rt['adults'] ?? 0),
            'children' => (int)($rt['children'] ?? 0),
            'allotment' => isset($rt['allotment']) ? (int)$rt['allotment'] : null,
            'cancellation' => $cancel,
            'rate_comments' => isset($rt['rateComments']) ? trim((string)$rt['rateComments']) : '',
            'taxes' => $taxes,
        ];
    }

    private static function normalizeBooking(array $b): array {
        $hotel = is_array($b['hotel'] ?? null) ? $b['hotel'] : [];
        $roomNames = []; $board = ''; $cancel = [];
        foreach ((array)($hotel['rooms'] ?? []) as $r) {
            if (!is_array($r)) continue;
            $roomNames[] = self::title($r['name'] ?? 'Room');
            foreach ((array)($r['rates'] ?? []) as $rt) {
                if (!is_array($rt)) continue;
                if ($board === '') $board = self::title($rt['boardName'] ?? '');
                foreach ((array)($rt['cancellationPolicies'] ?? []) as $cp) {
                    if (is_array($cp)) $cancel[] = ['amount' => (float)($cp['amount'] ?? 0), 'from' => (string)($cp['from'] ?? '')];
                }
            }
        }
        $supplier = is_array($hotel['supplier'] ?? null) ? $hotel['supplier'] : [];
        return [
            'reference' => (string)$b['reference'],
            'client_reference' => (string)($b['clientReference'] ?? ''),
            'status' => (string)($b['status'] ?? ''),
            'creation_date' => (string)($b['creationDate'] ?? ''),
            'holder' => trim(($b['holder']['name'] ?? '') . ' ' . ($b['holder']['surname'] ?? '')),
            'hotel_code' => (int)($hotel['code'] ?? 0),
            'hotel_name' => (string)($hotel['name'] ?? ''),
            'category' => (string)($hotel['categoryName'] ?? ''),
            'zone' => self::title($hotel['zoneName'] ?? ''),
            'destination' => self::title($hotel['destinationName'] ?? ''),
            'check_in' => (string)($hotel['checkIn'] ?? ''),
            'check_out' => (string)($hotel['checkOut'] ?? ''),
            'room_names' => array_values(array_unique($roomNames)),
            'board' => $board,
            'cancellation' => $cancel,
            'total_net' => isset($b['totalNet']) ? (float)$b['totalNet'] : (isset($hotel['totalNet']) ? (float)$hotel['totalNet'] : null),
            'pending_amount' => isset($b['pendingAmount']) ? (float)$b['pendingAmount'] : null,
            'currency' => (string)($b['currency'] ?? ($hotel['currency'] ?? '')),
            'cancellation_amount' => isset($b['cancellationAmount']) ? (float)$b['cancellationAmount'] : null,
            // Hotelbeds requires this to be shown on the voucher: "Payable through <name>, acting as agent ..."
            'supplier_name' => (string)($supplier['name'] ?? ''),
            'supplier_vat' => (string)($supplier['vatNumber'] ?? ''),
        ];
    }

    // ── HTTP ───────────────────────────────────────────────────────────────

    private static function request(string $method, string $path, ?array $body): array {
        if (!self::isConfigured()) {
            return self::err('Hotelbeds is not set up yet: add HOTELBEDS_API_KEY and HOTELBEDS_SECRET to backend/.env.', 503);
        }
        if (self::usage() >= self::DAILY_LIMIT) {
            return self::err('Daily Hotelbeds test limit reached (' . self::DAILY_LIMIT . ' requests). Try again tomorrow.', 429);
        }

        $key = self::env('HOTELBEDS_API_KEY');
        $signature = hash('sha256', $key . self::env('HOTELBEDS_SECRET') . time());
        $url = self::base() . $path;

        if (is_callable(self::$transport)) {
            [$status, $raw] = call_user_func(self::$transport, $method, $url, $body);
        } else {
            if (!function_exists('curl_init')) return self::err('PHP curl extension is required for Hotelbeds.', 500);
            $ch = curl_init($url);
            $opts = [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => self::TIMEOUT,
                CURLOPT_CONNECTTIMEOUT => 10,
                CURLOPT_ENCODING => '', // accept + decode gzip
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_HTTPHEADER => [
                    'Api-key: ' . $key,
                    'X-Signature: ' . $signature,
                    'Accept: application/json',
                    'Content-Type: application/json',
                ],
            ];
            if ($body !== null) $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE);
            // Windows PHP often ships without a CA bundle (curl error 60). If none is configured,
            // verify against the Windows certificate store instead. Verification stays ON.
            if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile')
                && defined('CURLSSLOPT_NATIVE_CA')) {
                $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
            }
            curl_setopt_array($ch, $opts);
            $raw = curl_exec($ch);
            $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErrNo = curl_errno($ch);
            $curlErr = curl_error($ch);
            if ($raw === false || $status === 0) {
                error_log('[Hotelbeds] network error ' . $curlErrNo . ': ' . $curlErr);
                if ($curlErrNo === 60 || $curlErrNo === 77) {
                    return self::err('Secure connection to Hotelbeds failed: this PHP has no trusted certificate list (curl error ' . $curlErrNo . '). Set curl.cainfo in php.ini to a cacert.pem file.', 502);
                }
                return self::err('Hotelbeds is not reachable right now. Please try again.', 502);
            }
            self::bumpUsage(); // only requests that actually reached Hotelbeds count towards the daily quota
        }

        $json = json_decode((string)$raw, true);
        if ($status === 401 || $status === 403) {
            $e = is_array($json) ? ($json['error'] ?? '') : '';
            $msg = is_array($e) ? (string)($e['message'] ?? '') : (string)$e;
            if ($status === 403 && stripos((string)$raw, 'quota') !== false) {
                return self::err('Hotelbeds daily quota is used up (50 requests/day on the test key). Try again tomorrow.', 429);
            }
            error_log("[Hotelbeds] auth error $status: " . substr((string)$raw, 0, 300));
            return self::err('Hotelbeds rejected the API key or secret (HTTP ' . $status . '). Check HOTELBEDS_API_KEY / HOTELBEDS_SECRET in backend/.env.' . ($msg ? " ($msg)" : ''), 502);
        }
        if (!is_array($json)) {
            error_log("[Hotelbeds] invalid response $status: " . substr((string)$raw, 0, 300));
            return self::err('Hotelbeds returned an invalid response (HTTP ' . $status . ').', 502);
        }
        if ($status >= 400 || !empty($json['error'])) {
            $e = $json['error'] ?? [];
            $msg = is_array($e) ? trim(($e['code'] ?? '') . ' ' . ($e['message'] ?? '')) : (string)$e;
            error_log("[Hotelbeds] $method $path -> $status: " . substr((string)$raw, 0, 500));
            return self::err('Hotelbeds: ' . ($msg !== '' ? $msg : 'HTTP ' . $status), $status === 404 ? 404 : ($status === 409 ? 409 : 502));
        }
        return ['success' => true, 'json' => $json, 'http_status' => $status];
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private static function validateStay(string $checkin, string $checkout): ?array {
        $ci = DateTime::createFromFormat('!Y-m-d', $checkin);
        $co = DateTime::createFromFormat('!Y-m-d', $checkout);
        if (!$ci || $ci->format('Y-m-d') !== $checkin || !$co || $co->format('Y-m-d') !== $checkout) {
            return self::err('Dates must be in YYYY-MM-DD format.', 400);
        }
        if ($ci < new DateTime('today')) return self::err('Check-in date cannot be in the past.', 400);
        if ($co <= $ci) return self::err('Check-out must be after check-in.', 400);
        if ($ci->diff($co)->days > 30) return self::err('Maximum stay is 30 nights.', 400);
        return null;
    }

    private static function cleanName($s): string {
        $s = trim(preg_replace('/\s+/', ' ', (string)$s));
        return preg_match("/^[\p{L} .'-]{1,50}$/u", $s) ? $s : '';
    }

    private static function title($s): string {
        $s = trim((string)$s);
        return $s === '' ? '' : mb_convert_case(mb_strtolower($s), MB_CASE_TITLE, 'UTF-8');
    }

    private static function cachePath(string $name): string {
        return rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_hotelbeds_' . $name . '.json';
    }

    /** Requests sent today (server-local count; Hotelbeds enforces its own limit too). */
    public static function usage(): int {
        $f = self::cachePath('usage_' . date('Ymd'));
        return is_file($f) ? (int)@file_get_contents($f) : 0;
    }

    private static function bumpUsage(): void {
        $f = self::cachePath('usage_' . date('Ymd'));
        $fh = @fopen($f, 'c+');
        if (!$fh) return;
        if (flock($fh, LOCK_EX)) {
            $n = (int)stream_get_contents($fh);
            ftruncate($fh, 0); rewind($fh);
            fwrite($fh, (string)($n + 1));
            fflush($fh);
            flock($fh, LOCK_UN);
        }
        fclose($fh);
    }

    private static function ok(array $data): array {
        return array_merge(['success' => true, 'environment' => self::isTestEnvironment() ? 'test' : 'live'], $data);
    }

    private static function err(string $msg, int $code): array {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }
}
