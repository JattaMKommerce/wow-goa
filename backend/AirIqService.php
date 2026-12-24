<?php
/**
 * AirIqService.php
 * Air IQ fixed-fare (series) flights for the Fixed Departure packages.
 *
 * Settings in backend/.env (never sent to the browser, never written into an error message):
 *   AIRIQ_URL        base address Air IQ gives with the account (the {{url}} of their Postman docs)
 *   AIRIQ_API_KEY    api-key header
 *   AIRIQ_USERNAME   login user
 *   AIRIQ_PASSWORD   login password
 *   AIRIQ_BOOKING    "on" lets book() buy a real ticket (it is paid from the Air IQ agency wallet). Off by default.
 *
 * Until all four are set, every call answers with SAMPLE flights marked demo => true,
 * so the admin screens can be built and tried.
 *
 * Air IQ calls: POST /login, GET /sectors, POST /availability, POST /search, POST /book, GET /ticket.
 * Every ticket is one-way: a return trip is two tickets.
 */
final class AirIqService
{
    const TIMEOUT = 30;
    const BOOK_TIMEOUT = 90;
    const SECTORS_CACHE_SECONDS = 86400;   // routes, 1 day
    const DATES_CACHE_SECONDS = 1800;      // open dates of a route, 30 minutes
    const SEARCH_CACHE_SECONDS = 300;      // seats + fares, 5 minutes
    const GOA = ['GOI', 'GOX'];            // Dabolim, Mopa (North Goa)

    private static function env(string $k): string
    {
        $v = $_ENV[$k] ?? getenv($k);
        return is_string($v) ? trim($v) : '';
    }

    private static function base(): string
    {
        return rtrim(self::env('AIRIQ_URL'), '/');
    }

    /** All four settings are there and the address looks like a web address. */
    public static function configured(): bool
    {
        return (bool)preg_match('#^https?://#i', self::base())
            && self::env('AIRIQ_API_KEY') !== '' && self::env('AIRIQ_USERNAME') !== '' && self::env('AIRIQ_PASSWORD') !== '';
    }

    public static function bookingAllowed(): bool
    {
        return self::configured() && strtolower(self::env('AIRIQ_BOOKING')) === 'on';
    }

    private static function cachePath(string $name): string
    {
        require_once __DIR__ . '/LiteApiService.php';
        return LiteApiService::cachePath('airiq_' . substr(md5(self::base() . '|' . self::env('AIRIQ_USERNAME')), 0, 6) . '_' . $name);
    }

    // ── public calls ───────────────────────────────────────────────────────

    /** { configured, demo, booking } — for the admin screen. Logs in once to check the settings work. */
    public static function status(): array
    {
        if (!self::configured()) return self::ok(['configured' => false, 'demo' => true, 'booking' => false, 'reason' => self::base() === '' ? 'no_url' : 'missing_settings']);
        $t = self::token();
        if (empty($t['success'])) return self::ok(['configured' => true, 'demo' => false, 'booking' => false, 'reason' => 'login_failed', 'message' => $t['error'] ?? '']);
        return self::ok(['configured' => true, 'demo' => false, 'booking' => self::bookingAllowed(), 'balance' => $t['balance'] ?? null]);
    }

    /** Routes Air IQ sells: [{ origin, destination, sector, to_goa, from_goa }] */
    public static function sectors(): array
    {
        if (!self::configured()) return self::ok(['sectors' => self::demoSectors(), 'demo' => true]);
        $file = self::cachePath('sectors');
        $c = self::cached($file, self::SECTORS_CACHE_SECONDS);
        if ($c === null) {
            $res = self::call('GET', '/sectors');
            if (empty($res['success'])) return $res;
            $c = [];
            foreach ((array)$res['data'] as $s) {
                if (!is_array($s)) continue;
                $o = strtoupper(trim((string)($s['Origin'] ?? $s['origin'] ?? '')));
                $d = strtoupper(trim((string)($s['Destination'] ?? $s['destination'] ?? '')));
                if (!preg_match('/^[A-Z]{3}$/', $o) || !preg_match('/^[A-Z]{3}$/', $d)) continue;
                $c[] = self::sectorRow($o, $d, (string)($s['Sector'] ?? $s['sector'] ?? "$o-$d"));
            }
            self::store($file, $c);
        }
        return self::ok(['sectors' => $c, 'demo' => false]);
    }

    /** Dates with seats on one route: ['2026-01-14', ...] */
    public static function dates(string $origin, string $dest): array
    {
        [$origin, $dest] = [strtoupper(trim($origin)), strtoupper(trim($dest))];
        if (!preg_match('/^[A-Z]{3}$/', $origin) || !preg_match('/^[A-Z]{3}$/', $dest)) return self::err('Choose the from and to airports.', 400);
        if (!self::configured()) return self::ok(['dates' => self::demoDates($origin, $dest), 'demo' => true]);
        $file = self::cachePath("dates_{$origin}_{$dest}");
        $c = self::cached($file, self::DATES_CACHE_SECONDS);
        if ($c === null) {
            $res = self::call('POST', '/availability', ['origin' => $origin, 'destination' => $dest]);
            if (empty($res['success'])) return $res;
            $c = [];
            foreach ((array)$res['data'] as $row) {
                $raw = is_array($row) ? (string)($row['departure_date'] ?? $row['date'] ?? reset($row)) : (string)$row;
                $d = self::ymd($raw);
                if ($d && $d >= date('Y-m-d')) $c[$d] = true;
            }
            $c = array_keys($c);
            sort($c);
            self::store($file, $c);
        }
        return self::ok(['dates' => $c, 'demo' => false]);
    }

    /** Flights on one route and day with seats and fare per adult (Air IQ net fare, in INR). */
    public static function search(string $origin, string $dest, string $date, int $adult = 1, int $child = 0, int $infant = 0, string $airline = ''): array
    {
        [$origin, $dest] = [strtoupper(trim($origin)), strtoupper(trim($dest))];
        if (!preg_match('/^[A-Z]{3}$/', $origin) || !preg_match('/^[A-Z]{3}$/', $dest)) return self::err('Choose the from and to airports.', 400);
        $date = self::ymd($date);
        if (!$date) return self::err('Choose a travel date.', 400);
        $adult = max(1, min(9, $adult));
        $child = max(0, min(9, $child));
        $infant = max(0, min($adult, $infant));
        if (!self::configured()) return self::ok(['flights' => self::demoFlights($origin, $dest, $date), 'demo' => true]);

        $body = ['origin' => $origin, 'destination' => $dest, 'departure_date' => str_replace('-', '/', $date),
                 'adult' => $adult, 'child' => $child, 'infant' => $infant];
        if (preg_match('/^[A-Z0-9]{2}$/i', $airline)) $body['airline_code'] = strtoupper($airline);
        $file = self::cachePath('search_' . md5(json_encode($body)));
        $c = self::cached($file, self::SEARCH_CACHE_SECONDS);
        if ($c === null) {
            $res = self::call('POST', '/search', $body);
            if (empty($res['success'])) return $res;
            $rows = (array)$res['data'];
            if (isset($rows['data']) && is_array($rows['data'])) $rows = $rows['data'];
            $c = [];
            foreach ($rows as $f) if (is_array($f) && !empty($f['ticket_id'])) $c[] = self::flightRow($f);
            usort($c, function ($a, $b) { return $a['price'] <=> $b['price']; });
            self::store($file, $c);
        }
        return self::ok(['flights' => $c, 'demo' => false]);
    }

    /** Ticket and PNR of an Air IQ booking. */
    public static function ticket(string $bookingId): array
    {
        $bookingId = trim($bookingId);
        if ($bookingId === '' || !preg_match('/^[A-Za-z0-9_-]{1,40}$/', $bookingId)) return self::err('Booking number missing.', 400);
        if (!self::configured()) return self::err('Air IQ is not set up yet.', 503);
        $res = self::call('GET', '/ticket?booking_id=' . rawurlencode($bookingId));
        if (empty($res['success'])) return $res;
        return self::ok(['ticket' => $res['data']]);
    }

    /**
     * Buy a ticket. Paid from the Air IQ wallet at once, and Air IQ has no cancel call,
     * so this only runs with AIRIQ_BOOKING=on (switched on later, for the booking part).
     * $pax = ['adult' => [{title, first_name, last_name, ...}], 'child' => [...], 'infant' => [{..., travel_with}]]
     */
    public static function book(string $ticketId, array $pax): array
    {
        if (!self::bookingAllowed()) return self::err('Flight booking is switched off.', 403);
        $adults = array_values((array)($pax['adult'] ?? []));
        $children = array_values((array)($pax['child'] ?? []));
        $infants = array_values((array)($pax['infant'] ?? []));
        if (!$adults || trim($ticketId) === '') return self::err('Passenger details missing.', 400);
        $body = [
            'ticket_id' => trim($ticketId),
            'total_pax' => count($adults) + count($children),
            'adult' => count($adults), 'child' => count($children), 'infant' => count($infants),
            'adult_info' => $adults, 'child_info' => $children, 'infant_info' => $infants,
        ];
        $res = self::call('POST', '/book', $body, self::BOOK_TIMEOUT);
        if (empty($res['success'])) return $res;
        $d = (array)$res['data'];
        $id = (string)($d['booking_id'] ?? ($d['data']['booking_id'] ?? ''));
        if ($id === '') return self::err((string)($d['message'] ?? 'Air IQ did not confirm the booking.'), 502);
        return self::ok(['booking_id' => $id, 'raw' => $d]);
    }

    // ── login + http ───────────────────────────────────────────────────────

    /** Login token, kept on disk until a minute before it runs out (Air IQ gives about 1 hour). */
    private static function token(bool $fresh = false): array
    {
        $file = self::cachePath('token');
        if (!$fresh) {
            $c = self::cached($file, 3600);
            if ($c !== null && (int)($c['until'] ?? 0) > time() + 60) return self::ok($c);
        }
        $res = self::http('POST', '/login', ['Username' => self::env('AIRIQ_USERNAME'), 'Password' => self::env('AIRIQ_PASSWORD')], false, self::TIMEOUT);
        if (empty($res['success'])) {
            $res['error'] = 'Air IQ login failed: ' . ($res['error'] ?? 'unknown error');
            return $res;
        }
        $d = (array)$res['data'];
        $tok = trim((string)($d['token'] ?? ''));
        if ($tok === '') return self::err('Air IQ login failed: no token in the answer.', 502);
        if (stripos($tok, 'bearer ') !== 0) $tok = 'Bearer ' . $tok;
        $c = [
            'token' => $tok,
            'until' => time() + max(300, min(86400, (int)($d['expiration'] ?? 3599))),
            'balance' => isset($d['user']['balance']) ? (float)$d['user']['balance'] : null,
        ];
        @unlink($file);
        self::store($file, $c);
        @chmod($file, 0600);
        return self::ok($c);
    }

    /** A signed-in call; logs in again once if Air IQ says the token ran out. */
    private static function call(string $method, string $path, ?array $body = null, int $timeout = self::TIMEOUT): array
    {
        $t = self::token();
        if (empty($t['success'])) return $t;
        $res = self::http($method, $path, $body, $t['token'], $timeout);
        if (empty($res['success']) && (int)($res['api_status'] ?? 0) === 401) {
            $t = self::token(true);
            if (empty($t['success'])) return $t;
            $res = self::http($method, $path, $body, $t['token'], $timeout);
        }
        return $res;
    }

    /** @param string|false $auth "Bearer ..." or false for the login call */
    private static function http(string $method, string $path, ?array $body, $auth, int $timeout): array
    {
        $headers = ['Accept: application/json', 'api-key: ' . self::env('AIRIQ_API_KEY')];
        if ($auth) $headers[] = 'Authorization: ' . $auth;
        $ch = curl_init(self::base() . $path);
        $opt = [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_CUSTOMREQUEST => $method];
        if ($body !== null && $method !== 'GET') {
            $headers[] = 'Content-Type: application/json';
            $opt[CURLOPT_POSTFIELDS] = json_encode($body);
        }
        $opt[CURLOPT_HTTPHEADER] = $headers;
        curl_setopt_array($ch, $opt);
        $raw = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $cerr = curl_error($ch);
        curl_close($ch);
        $where = $method . ' ' . preg_replace('/\?.*$/', '', $path);
        if ($raw === false) {
            error_log("[airiq] $where network error: $cerr");
            return self::err('Air IQ could not be reached. Please try again.', 502) + ['api_status' => 0];
        }
        $data = json_decode((string)$raw, true);
        if ($status < 200 || $status >= 300) {
            $msg = is_array($data) ? (string)($data['message'] ?? $data['Message'] ?? $data['error'] ?? $data['title'] ?? '') : '';
            error_log("[airiq] $where HTTP $status " . mb_substr($msg !== '' ? $msg : (string)$raw, 0, 200));
            $nice = $status === 401 || $status === 403 ? 'Air IQ did not accept our login.' : ($msg !== '' ? mb_substr($msg, 0, 160) : "Air IQ error ($status).");
            return self::err($nice, $status >= 500 ? 502 : ($status === 401 || $status === 403 ? 502 : 400)) + ['api_status' => $status];
        }
        if (!is_array($data)) {
            error_log("[airiq] $where answer was not JSON");
            return self::err('Air IQ sent an answer we could not read.', 502) + ['api_status' => $status];
        }
        if (isset($data['status']) && $data['status'] === false) {
            return self::err(mb_substr((string)($data['message'] ?? 'Air IQ refused the request.'), 0, 160), 400) + ['api_status' => $status];
        }
        return self::ok(['data' => $data]);
    }

    // ── shaping ────────────────────────────────────────────────────────────

    private static function sectorRow(string $o, string $d, string $sector): array
    {
        return ['origin' => $o, 'destination' => $d, 'sector' => $sector,
                'to_goa' => in_array($d, self::GOA, true), 'from_goa' => in_array($o, self::GOA, true)];
    }

    private static function flightRow(array $f): array
    {
        $num = function ($v) { return is_numeric($v) ? (float)$v : (float)preg_replace('/[^\d.]/', '', (string)$v); };
        return [
            'ticket_id' => (string)$f['ticket_id'],
            'airline' => trim((string)($f['airline'] ?? '')),
            'flight_number' => trim((string)($f['flight_number'] ?? '')),
            'route' => trim((string)($f['flight_route'] ?? '')),
            'depart_date' => self::ymd((string)($f['departure_date'] ?? '')) ?: (string)($f['departure_date'] ?? ''),
            'depart_time' => substr(trim((string)($f['departure_time'] ?? '')), 0, 5),
            'arrive_date' => self::ymd((string)($f['arival_date'] ?? $f['arrival_date'] ?? '')) ?: (string)($f['arival_date'] ?? $f['arrival_date'] ?? ''),
            'arrive_time' => substr(trim((string)($f['arival_time'] ?? $f['arrival_time'] ?? '')), 0, 5),
            'seats' => (int)($f['pax'] ?? 0),
            'price' => round($num($f['price'] ?? 0), 2),
            'infant_price' => round($num($f['infant_price'] ?? 0), 2),
            // Air IQ names: hand_luggage = the cabin bag (e.g. "7"), cabin_baggage = the check-in bag (e.g. "30"), in kg.
            'cabin_baggage' => self::kg($f['hand_luggage'] ?? ''),
            'check_in_baggage' => self::kg($f['cabin_baggage'] ?? ''),
            'international' => !empty($f['isinternational']),
            'inventory' => trim((string)($f['inventory_type'] ?? '')),
        ];
    }

    /** "28-May-2025", "2025/05/28", "2025-05-28", "28/05/2025" -> "2025-05-28" ('' if not a date). */
    /** "7" -> "7 Kg"; text that already has a unit stays as it is. */
    private static function kg($v): string
    {
        $v = trim((string)$v);
        return preg_match('/^\d+(\.\d+)?$/', $v) ? $v . ' Kg' : $v;
    }

    public static function ymd(string $s): string
    {
        $s = trim($s);
        if ($s === '') return '';
        if (preg_match('#^(\d{4})[-/](\d{1,2})[-/](\d{1,2})#', $s, $m)) [$y, $mo, $d] = [(int)$m[1], (int)$m[2], (int)$m[3]];
        elseif (preg_match('#^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{4})#', $s, $m)) {
            $mo = (int)date('n', strtotime('1 ' . $m[2] . ' 2000'));
            [$y, $d] = [(int)$m[3], (int)$m[1]];
        } elseif (preg_match('#^(\d{1,2})[-/](\d{1,2})[-/](\d{4})#', $s, $m)) [$y, $mo, $d] = [(int)$m[3], (int)$m[2], (int)$m[1]];
        else return '';
        return checkdate($mo, $d, $y) ? sprintf('%04d-%02d-%02d', $y, $mo, $d) : '';
    }

    // ── sample data (until Air IQ is set up) ───────────────────────────────

    private static function demoSectors(): array
    {
        $out = [];
        foreach (['DEL', 'BOM', 'BLR', 'HYD', 'MAA', 'CCU', 'AMD', 'PNQ'] as $c) {
            $out[] = self::sectorRow($c, $c === 'BOM' || $c === 'PNQ' ? 'GOX' : 'GOI', '');
            $out[] = self::sectorRow($c === 'BOM' || $c === 'PNQ' ? 'GOX' : 'GOI', $c, '');
        }
        foreach ($out as &$s) $s['sector'] = $s['origin'] . '-' . $s['destination'];
        return $out;
    }

    /** Every Friday and Sunday for the next 90 days. */
    private static function demoDates(string $o, string $d): array
    {
        $out = [];
        for ($i = 3; $i <= 90; $i++) {
            $t = strtotime("+$i days");
            if (in_array((int)date('w', $t), [0, 1, 3, 5], true)) $out[] = date('Y-m-d', $t);   // Sun, Mon, Wed, Fri: every stay of 2-6 nights is possible
        }
        return $out;
    }

    private static function demoFlights(string $o, string $d, string $date): array
    {
        $seed = crc32("$o$d$date");
        $lines = [['IndiGo', '6E'], ['Air India Express', 'IX'], ['Akasa Air', 'QP']];
        $out = [];
        foreach ([[6, 25], [13, 10], [19, 45]] as $i => [$h, $m]) {
            [$name, $code] = $lines[($seed + $i) % 3];
            $mins = 75 + ($seed % 60);
            $dep = strtotime("$date $h:$m");
            $arr = $dep + $mins * 60;
            $out[] = [
                'ticket_id' => 'DEMO-' . $o . $d . date('md', $dep) . $i,
                'airline' => $name, 'flight_number' => $code . ' ' . (100 + ($seed + $i * 37) % 900),
                'route' => "$o-$d", 'depart_date' => $date, 'depart_time' => date('H:i', $dep),
                'arrive_date' => date('Y-m-d', $arr), 'arrive_time' => date('H:i', $arr),
                'seats' => 6 + ($seed + $i) % 25, 'price' => (float)(3800 + (($seed >> ($i + 2)) % 30) * 100),
                'infant_price' => 1500.0, 'cabin_baggage' => '7 Kg', 'check_in_baggage' => '15 Kg',
                'international' => false, 'inventory' => 'demo', 'demo' => true,
            ];
        }
        usort($out, function ($a, $b) { return $a['price'] <=> $b['price']; });
        return $out;
    }

    // ── small helpers ──────────────────────────────────────────────────────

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
        return array_merge(['success' => true], $data);
    }

    private static function err(string $msg, int $code): array
    {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }
}
