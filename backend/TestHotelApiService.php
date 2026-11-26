<?php
/**
 * TestHotelApiService.php
 * READ-ONLY connector to an external DEMO hotel API (someone else's server, sample data only).
 * Used for testing integrations. Never logs in, never books, never sends customer data.
 *
 * Endpoints used (public, no auth):
 *   GET {base}/hotels/search?city=&startDate=&endDate=&roomCount=&page=&size=
 *   GET {base}/hotels/{id}/info
 *
 * Configure in backend/.env (optional):
 *   TEST_HOTEL_API_URL=https://.../api/v1      (default below)
 *   TEST_HOTEL_API_ENABLED=0                   (turns the connector off)
 */
class TestHotelApiService {
    const DEFAULT_BASE = 'https://hotel-booking-api.wittywave-65888691.centralindia.azurecontainerapps.io/api/v1';
    const CACHE_SECONDS = 600; // 10 minutes
    const TIMEOUT = 20; // the demo server sleeps when idle; the first call can take ~15s to wake it

    public static function isEnabled(): bool {
        $flag = $_ENV['TEST_HOTEL_API_ENABLED'] ?? getenv('TEST_HOTEL_API_ENABLED');
        return !($flag === '0' || strtolower((string)$flag) === 'false');
    }

    private static function base(): string {
        $url = $_ENV['TEST_HOTEL_API_URL'] ?? getenv('TEST_HOTEL_API_URL');
        $url = is_string($url) && preg_match('#^https://#i', $url) ? $url : self::DEFAULT_BASE;
        return rtrim($url, '/');
    }

    /** Search hotels by city and dates. Returns ['success'=>bool, 'hotels'=>[...]] or an error. */
    public static function search(string $city, string $checkin, string $checkout, int $rooms = 1): array {
        $city = trim(preg_replace('/\s+/', ' ', $city));
        if ($city === '' || !preg_match('/^[\p{L} .\'-]{2,60}$/u', $city)) {
            return self::err('Please enter a valid city name.', 400);
        }
        $ci = DateTime::createFromFormat('!Y-m-d', $checkin);
        $co = DateTime::createFromFormat('!Y-m-d', $checkout);
        if (!$ci || $ci->format('Y-m-d') !== $checkin || !$co || $co->format('Y-m-d') !== $checkout) {
            return self::err('Dates must be in YYYY-MM-DD format.', 400);
        }
        $today = new DateTime('today');
        if ($ci < $today) return self::err('Check-in date cannot be in the past.', 400);
        if ($co <= $ci) return self::err('Check-out must be after check-in.', 400);
        if ($ci->diff($co)->days > 30) return self::err('Maximum stay is 30 nights.', 400);
        if ($rooms < 1 || $rooms > 10) return self::err('Rooms must be between 1 and 10.', 400);

        $url = self::base() . '/hotels/search?' . http_build_query([
            'city' => $city, 'startDate' => $checkin, 'endDate' => $checkout,
            'roomCount' => $rooms, 'page' => 0, 'size' => 20
        ]);
        $res = self::fetchJson($url);
        if (!$res['success']) return $res;

        $items = $res['json']['data']['content'] ?? [];
        $hotels = [];
        foreach ((array)$items as $item) {
            if (!is_array($item) || empty($item['hotel'])) continue;
            $h = self::normalizeHotel($item['hotel'], $item['hotel']['rooms'] ?? []);
            $h['price_from'] = isset($item['price']) ? (float)$item['price'] : $h['price_from'];
            $hotels[] = $h;
        }
        return self::ok(['hotels' => $hotels, 'count' => count($hotels), 'query' => compact('city', 'checkin', 'checkout', 'rooms')]);
    }

    /** Hotel details + rooms. */
    public static function info(int $hotelId): array {
        if ($hotelId < 1 || $hotelId > 100000000) return self::err('Invalid hotel ID.', 400);
        $res = self::fetchJson(self::base() . '/hotels/' . $hotelId . '/info');
        if (!$res['success']) return $res;
        $hotel = $res['json']['data']['hotel'] ?? null;
        if (!is_array($hotel)) return self::err('Hotel not found.', 404);
        return self::ok(['hotel' => self::normalizeHotel($hotel, $res['json']['data']['room'] ?? [])]);
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    /** Keep only safe, useful fields (the upstream leaks the owner's email + password hash). */
    private static function normalizeHotel(array $h, $rooms): array {
        $contact = is_array($h['contactInfo'] ?? null) ? $h['contactInfo'] : [];
        $lat = $lng = null;
        if (!empty($contact['location']) && preg_match('/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/', (string)$contact['location'], $m)) {
            $lat = (float)$m[1]; $lng = (float)$m[2];
        }
        $outRooms = [];
        foreach ((array)$rooms as $r) {
            if (!is_array($r)) continue;
            $outRooms[] = [
                'id' => (int)($r['id'] ?? 0),
                'type' => (string)($r['type'] ?? 'Room'),
                'price_per_night' => (float)($r['basePrice'] ?? 0),
                'capacity' => (int)($r['capacity'] ?? 0),
                'total_rooms' => (int)($r['totalCount'] ?? 0),
                'amenities' => self::cleanList($r['amenties'] ?? ($r['amenities'] ?? [])),
                'photos' => self::cleanUrls($r['photos'] ?? []),
            ];
        }
        $prices = array_filter(array_column($outRooms, 'price_per_night'));
        return [
            'external_id' => (int)($h['id'] ?? 0),
            'name' => (string)($h['name'] ?? ''),
            'city' => (string)($h['city'] ?? ''),
            'address' => (string)($contact['address'] ?? ''),
            'phone' => (string)($contact['phoneNumber'] ?? ''),
            'email' => (string)($contact['email'] ?? ''),
            'lat' => $lat,
            'lng' => $lng,
            'active' => !empty($h['active']),
            'amenities' => self::cleanList($h['amenties'] ?? ($h['amenities'] ?? [])),
            'photos' => self::cleanUrls($h['photos'] ?? []),
            'rooms' => $outRooms,
            'price_from' => $prices ? (float)min($prices) : null,
            'source' => 'external_test_api',
            'is_test_data' => true,
        ];
    }

    /** Upstream sends ["[wifi, pool, breakfast]"] — turn that into ["wifi","pool","breakfast"]. */
    private static function cleanList($raw): array {
        $out = [];
        foreach ((array)$raw as $entry) {
            foreach (explode(',', trim((string)$entry, " []")) as $part) {
                $part = trim($part, " []\"'");
                if ($part !== '') $out[] = $part;
            }
        }
        return array_values(array_unique($out));
    }

    private static function cleanUrls($raw): array {
        return array_values(array_filter(self::cleanList($raw), function ($u) {
            return (bool)preg_match('#^https://[^\s<>"]+$#i', $u);
        }));
    }

    private static function fetchJson(string $url): array {
        if (!self::isEnabled()) return self::err('Test hotel API is disabled.', 503);

        $cacheFile = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_testhotel_' . md5($url) . '.json';
        if (is_file($cacheFile) && (time() - filemtime($cacheFile)) < self::CACHE_SECONDS) {
            $cached = json_decode((string)@file_get_contents($cacheFile), true);
            if (is_array($cached)) return ['success' => true, 'json' => $cached, 'cached' => true];
        }

        $body = false; $status = 0;
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => self::TIMEOUT,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_HTTPHEADER => ['Accept: application/json'],
                CURLOPT_USERAGENT => 'WOWGOA-TestConnector/1.0',
            ]);
            $body = curl_exec($ch);
            $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
        } else {
            $ctx = stream_context_create(['http' => ['timeout' => self::TIMEOUT, 'ignore_errors' => true,
                'header' => "Accept: application/json\r\nUser-Agent: WOWGOA-TestConnector/1.0\r\n"]]);
            $body = @file_get_contents($url, false, $ctx);
            // PHP 8.4+: http_get_last_response_headers(); older PHP: the auto-created $http_response_header
            $hdrs = function_exists('http_get_last_response_headers')
                ? http_get_last_response_headers()
                : (get_defined_vars()['http_response_header'] ?? null);
            if (isset($hdrs[0]) && preg_match('/\s(\d{3})(\s|$)/', $hdrs[0], $m)) $status = (int)$m[1];
        }

        if ($body === false || $status === 0) return self::err('Test hotel API is not reachable right now.', 502);
        $json = json_decode($body, true);
        if (!is_array($json)) return self::err('Test hotel API returned an invalid response.', 502);
        if ($status === 404 || (!empty($json['apiError']) && stripos((string)($json['apiError']['message'] ?? ''), 'not found') !== false)) {
            return self::err('Hotel not found.', 404);
        }
        if ($status >= 400 || !empty($json['apiError'])) {
            return self::err('Test hotel API error: ' . (string)($json['apiError']['message'] ?? "HTTP $status"), 502);
        }
        @file_put_contents($cacheFile, $body, LOCK_EX);
        return ['success' => true, 'json' => $json, 'cached' => false];
    }

    private static function ok(array $data): array {
        return array_merge(['success' => true, 'is_test_data' => true,
            'notice' => 'Sample data from an external demo API. Not real hotels; do not take real bookings.'], $data);
    }

    private static function err(string $msg, int $code): array {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }
}
