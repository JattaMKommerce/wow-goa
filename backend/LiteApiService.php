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
    const MAX_HOTELS = 60;
    const MAX_NIGHTS = 30;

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
        return self::ok(['configured' => self::isConfigured(), 'booking_enabled' => self::isConfigured() && self::bookingAllowed()]);
    }

    // ── public calls ───────────────────────────────────────────────────────

    /** Goa hotels with the cheapest price for the dates (hotels with rooms first, cheapest first). */
    public static function search(string $checkin, string $checkout, int $adults): array
    {
        if ($bad = self::validateStay($checkin, $checkout)) return $bad;
        $adults = max(1, min(6, $adults));

        $list = self::hotelList();
        if (empty($list['success'])) return $list;
        $hotels = $list['hotels'];

        $rates = self::rates(array_column($hotels, 'id'), $checkin, $checkout, $adults);
        if (empty($rates['success'])) return $rates;

        foreach ($hotels as &$h) {
            $r = $rates['by_hotel'][$h['id']] ?? null;
            $h['min_total'] = $r['min_total'] ?? null;
            $h['currency'] = $r['currency'] ?? 'INR';
            $h['room_count'] = $r ? count($r['rooms']) : 0;
            $h['refundable_available'] = $r ? (bool)array_filter($r['rooms'], function ($x) { return $x['refundable']; }) : false;
        }
        unset($h);
        usort($hotels, function ($a, $b) {
            if (($a['min_total'] === null) !== ($b['min_total'] === null)) return $a['min_total'] === null ? 1 : -1;
            return ($a['min_total'] ?? 0) <=> ($b['min_total'] ?? 0);
        });

        return self::ok([
            'checkin' => $checkin, 'checkout' => $checkout, 'adults' => $adults,
            'nights' => self::nights($checkin, $checkout),
            'hotels' => $hotels,
            'with_rooms' => count(array_filter($hotels, function ($h) { return $h['min_total'] !== null; })),
        ]);
    }

    /** One hotel: photos, description, facilities, times, and (with valid dates) its rooms and prices. */
    public static function hotel(string $hotelId, string $checkin = '', string $checkout = '', int $adults = 2): array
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
        foreach ((array)($data['hotelImages'] ?? []) as $img) {
            $u = (string)($img['urlHd'] ?? ($img['url'] ?? ''));
            if (self::safeUrl($u)) $images[] = ['url' => $u, 'caption' => self::text($img['caption'] ?? '')];
            if (count($images) >= 24) break;
        }
        $facilities = array_values(array_unique(array_filter(array_map([self::class, 'text'], (array)($data['hotelFacilities'] ?? [])))));
        $times = (array)($data['checkinCheckoutTimes'] ?? []);
        $sent = (array)($data['sentiment_analysis'] ?? []);

        $hotel = [
            'id' => (string)$data['id'],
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
            'facilities' => array_slice($facilities, 0, 40),
            'checkin_time' => self::text($times['checkin_start'] ?? ''),
            'checkout_time' => self::text($times['checkout'] ?? ''),
            'parking' => self::text($data['parking'] ?? ''),
            'pros' => array_slice(array_map([self::class, 'text'], (array)($sent['pros'] ?? [])), 0, 6),
            'cons' => array_slice(array_map([self::class, 'text'], (array)($sent['cons'] ?? [])), 0, 6),
        ];

        $out = ['hotel' => $hotel, 'rooms' => null];
        if ($checkin !== '' || $checkout !== '') {
            if ($bad = self::validateStay($checkin, $checkout)) return $bad;
            $adults = max(1, min(6, $adults));
            // Same prices as the list: reuse the list search's cached prices when this hotel is in them.
            $rooms = null;
            $list = self::hotelList();
            if (!empty($list['success'])) {
                $ids = array_column($list['hotels'], 'id');
                if (in_array($hotelId, $ids, true)) {
                    $all = self::rates($ids, $checkin, $checkout, $adults, true);
                    if (!empty($all['success']) && $all['hit']) $rooms = $all['by_hotel'][$hotelId]['rooms'] ?? [];
                }
            }
            if ($rooms === null) {
                $rates = self::rates([$hotelId], $checkin, $checkout, $adults);
                if (empty($rates['success'])) return $rates;
                $rooms = $rates['by_hotel'][$hotelId]['rooms'] ?? [];
            }
            $out['rooms'] = $rooms;
            $out['checkin'] = $checkin;
            $out['checkout'] = $checkout;
            $out['adults'] = $adults;
            $out['nights'] = self::nights($checkin, $checkout);
        }
        return self::ok($out);
    }

    /**
     * TEST key: bookings only on a developer's computer (PHP's built-in server / command line), never on
     * the live website, so real customers can never pay WOW GOA for a fake test booking
     * (override with LITEAPI_TEST_BOOKING=on, e.g. on a private staging server).
     * LIVE (prod_) key: a booking charges WOW GOA's card on file with Nuitee (real money), so it stays
     * off until LITEAPI_LIVE_BOOKING=on is set on purpose.
     */
    public static function bookingAllowed(): bool
    {
        if (self::environment() === 'test') {
            return in_array(PHP_SAPI, ['cli-server', 'cli'], true) || strtolower(self::env('LITEAPI_TEST_BOOKING')) === 'on';
        }
        return strtolower(self::env('LITEAPI_LIVE_BOOKING')) === 'on';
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
            'refundable' => strtoupper((string)($cp['refundableTag'] ?? '')) === 'RFN',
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
        $guest = ['occupancyNumber' => 1, 'firstName' => $h['firstName'], 'lastName' => $h['lastName'], 'email' => $h['email']];
        $remark = mb_substr(self::text($remark), 0, 200);
        if ($remark !== '') $guest['remarks'] = $remark;
        $body = [
            'prebookId' => $prebookId,
            'holder' => $h,
            'guests' => [$guest],
            'payment' => ['method' => 'ACC_CREDIT_CARD'],
            'clientReference' => $clientReference,
        ];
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

    private static function hotelList(): array
    {
        $cacheFile = self::cachePath('list_' . strtolower(self::COUNTRY . '_' . self::CITY) . '_' . self::MAX_HOTELS);
        $rows = self::cached($cacheFile, self::LIST_CACHE_SECONDS);
        if ($rows === null) {
            $q = http_build_query(['countryCode' => self::COUNTRY, 'cityName' => self::CITY, 'limit' => self::MAX_HOTELS]);
            $res = self::request('GET', '/data/hotels?' . $q, null);
            if (empty($res['success'])) return $res;
            $rows = is_array($res['json']['data'] ?? null) ? $res['json']['data'] : [];
            self::store($cacheFile, $rows);
        }
        $hotels = [];
        foreach ($rows as $h) {
            if (!is_array($h) || empty($h['id']) || !empty($h['deletedAt'])) continue;
            $photo = (string)($h['main_photo'] ?? '');
            $thumb = (string)($h['thumbnail'] ?? '');
            $hotels[] = [
                'id' => (string)$h['id'],
                'name' => self::text($h['name'] ?? ''),
                'stars' => (int)round((float)($h['stars'] ?? 0)),
                'rating' => isset($h['rating']) ? (float)$h['rating'] : null,
                'review_count' => (int)($h['reviewCount'] ?? 0),
                'address' => self::text($h['address'] ?? ''),
                'photo' => self::safeUrl($photo) ? $photo : (self::safeUrl($thumb) ? $thumb : ''),
            ];
        }
        return self::ok(['hotels' => $hotels]);
    }

    /** Live prices for up to MAX_HOTELS hotels. by_hotel[id] = { min_total, currency, rooms[] } */
    private static function rates(array $hotelIds, string $checkin, string $checkout, int $adults, bool $cacheOnly = false): array
    {
        $hotelIds = array_values(array_slice(array_unique(array_filter($hotelIds, function ($id) {
            return is_string($id) && preg_match('/^[A-Za-z0-9_-]{2,40}$/', $id);
        })), 0, self::MAX_HOTELS));
        if (!$hotelIds) return self::ok(['by_hotel' => [], 'hit' => false]);

        $body = [
            'hotelIds' => $hotelIds,
            'checkin' => $checkin,
            'checkout' => $checkout,
            'occupancies' => [['adults' => $adults]],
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

        $by = [];
        foreach ((array)($json['data'] ?? []) as $h) {
            $id = (string)($h['hotelId'] ?? '');
            if ($id === '') continue;
            $rooms = [];
            foreach ((array)($h['roomTypes'] ?? []) as $rt) {
                $rate = $rt['rates'][0] ?? null;
                if (!is_array($rate)) continue;
                $total = $rate['retailRate']['total'][0] ?? ($rt['offerRetailRate'] ?? null);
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
                    'offer_id' => is_string($rt['offerId'] ?? null) ? $rt['offerId'] : '',
                ];
            }
            if (!$rooms) continue;
            usort($rooms, function ($a, $b) { return $a['total'] <=> $b['total']; });
            $by[$id] = ['min_total' => $rooms[0]['total'], 'currency' => $rooms[0]['currency'], 'rooms' => array_slice($rooms, 0, 40)];
        }
        return self::ok(['by_hotel' => $by, 'hit' => true]);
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
        if ($status === 401 || $status === 403) return self::err('The Nuitee key in backend/.env is not valid.', 502);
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

    private static function cachePath(string $name): string
    {
        return rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_liteapi_' . preg_replace('/[^a-z0-9_]/i', '', $name) . '.json';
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
