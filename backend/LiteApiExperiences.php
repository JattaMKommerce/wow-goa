<?php
/**
 * LiteApiExperiences.php
 * Nuitee (LiteAPI) Experiences = Goa tours & activities: list, tour page, reviews, open dates,
 * and priced options / time slots for a date and group. Same key as the hotels (LITEAPI_KEY),
 * or LITEAPI_EXPERIENCES_KEY when Nuitee gives a separate key for Experiences.
 *
 * Goa only: tours are fetched around Goa and kept only when their map point is inside Goa's box.
 * Prices are returned in the currency Nuitee sends; liteapi_actions.php turns them into INR + WOW GOA markup.
 * Online booking (Nuitee prebook/book + Stripe or credit line) is not built yet: customers send the
 * chosen option to WOW GOA on WhatsApp.
 */
require_once __DIR__ . '/LiteApiService.php';

final class LiteApiExperiences
{
    const BASE = 'https://api.liteapi.travel/v3.0';
    const LIST_CACHE_SECONDS = 21600;    // all Goa tours, 6 hours
    const TOUR_CACHE_SECONDS = 86400;    // tour page + reviews, 1 day
    const AVAIL_CACHE_SECONDS = 1800;    // open dates, 30 minutes
    const OPTIONS_CACHE_SECONDS = 600;   // prices for one date + group, 10 minutes
    const ACCESS_CACHE_SECONDS = 3600;   // "is Experiences switched on for our key", 1 hour
    const PAGE = 100;                    // tours per Nuitee search page
    const MAX_TOURS = 1500;              // most Goa tours kept
    const CENTER = [15.35, 74.0, 75];    // lat, lng, radius km: all of Goa (outside points are dropped below)
    const GOA_BOX = [14.85, 15.82, 73.65, 74.35];
    const MAX_PEOPLE = 15;

    private static function env(string $k): string
    {
        $v = $_ENV[$k] ?? getenv($k);
        return is_string($v) ? trim($v) : '';
    }

    private static function key(): string
    {
        $k = self::env('LITEAPI_EXPERIENCES_KEY');
        return $k !== '' ? $k : self::env('LITEAPI_KEY');
    }

    private static function cachePath(string $name): string
    {
        return LiteApiService::cachePath('exp_' . substr(md5(self::key()), 0, 6) . '_' . $name);
    }

    // ── public calls ───────────────────────────────────────────────────────

    /** { enabled }: Experiences is switched on for our key (checked at most once an hour). */
    public static function status(): array
    {
        if (strtolower(self::env('EXPERIENCES')) === 'off') return self::ok(['enabled' => false, 'reason' => 'off']);
        if (!preg_match('/^(sand|prod)_[A-Za-z0-9-]{10,}$/', self::key())) return self::ok(['enabled' => false, 'reason' => 'no_key']);
        $file = self::cachePath('access');
        $c = self::cached($file, self::ACCESS_CACHE_SECONDS);
        if ($c !== null && empty($c['enabled']) && time() - (int)@filemtime($file) > 600) $c = null; // "not yet": ask again after 10 min
        if ($c === null) {
            $res = self::call('GET', '/experiences/tours?' . self::query(['language' => 'en', 'currency' => 'INR', 'textSearch' => 'Goa', 'pagination[limit]' => 1]), null, 20);
            if (!empty($res['success'])) $c = ['enabled' => true, 'reason' => ''];
            elseif ((int)($res['api_status'] ?? 0) === 403 || ($res['api_code'] ?? '') === '40301') $c = ['enabled' => false, 'reason' => 'not_enabled'];
            else return self::ok(['enabled' => false, 'reason' => 'error']); // not cached: try again next time
            self::store($file, $c);
        }
        return self::ok($c);
    }

    /**
     * Goa tours with filters, sorting and paging (done here on the cached Goa list).
     * $p: q, category (id), price_min, price_max (in Nuitee's currency, the actions file converts),
     *     rating_min, duration (short|half|full|multi), free_cancel, pickup, sort (popular|price|price_desc|rating|duration),
     *     offset, limit
     * $sell(amount, currency) -> customer price in INR (exchange + WOW GOA markup); prices and filters are in INR.
     */
    public static function tours(array $p, callable $sell): array
    {
        $all = self::goaTours();
        if (empty($all['success'])) return $all;
        $list = array_map(function ($t) use ($sell) {
            $t['price'] = $t['price'] > 0 ? $sell($t['price'], $t['currency']) : 0;
            $t['old_price'] = $t['old_price'] > 0 ? $sell($t['old_price'], $t['currency']) : 0;
            if ($t['old_price'] <= $t['price']) { $t['old_price'] = 0; $t['deal_percent'] = 0; }
            $t['currency'] = 'INR';
            unset($t['lat'], $t['lng']);
            return $t;
        }, $all['tours']);
        return self::listPage($list, $p);
    }

    /**
     * Filters, sorts and pages a list of tour summaries (prices already in INR). Shared with ViatorExperiences.
     * $p: q, category, price_min, price_max, rating_min, duration, free_cancel, pickup, private, sort, offset, limit.
     */
    public static function listPage(array $list, array $p): array
    {
        $allList = $list;
        // Categories with counts (before filters), most used first.
        $cats = [];
        foreach ($list as $t) foreach ($t['categories'] as $c) {
            $cats[$c['id']] = ['id' => $c['id'], 'name' => $c['name'], 'count' => ($cats[$c['id']]['count'] ?? 0) + 1];
        }
        usort($cats, function ($a, $b) { return $b['count'] <=> $a['count']; });

        $q = mb_strtolower(trim(preg_replace('/\s+/u', ' ', (string)($p['q'] ?? ''))));
        $q = mb_substr($q, 0, 80);
        $cat = (int)($p['category'] ?? 0);
        $rMin = (float)($p['rating_min'] ?? 0);
        $dur = (string)($p['duration'] ?? '');
        $pMin = isset($p['price_min']) && is_numeric($p['price_min']) ? (float)$p['price_min'] : null;
        $pMax = isset($p['price_max']) && is_numeric($p['price_max']) && (float)$p['price_max'] > 0 ? (float)$p['price_max'] : null;
        $words = $q === '' ? [] : array_values(array_filter(explode(' ', $q), function ($w) { return mb_strlen($w) >= 2; }));

        $list = array_values(array_filter($list, function ($t) use ($words, $cat, $rMin, $dur, $pMin, $pMax, $p) {
            if ($cat && !in_array($cat, array_column($t['categories'], 'id'), true)) return false;
            if ($rMin > 0 && $t['rating'] < $rMin) return false;
            if (!empty($p['free_cancel']) && !$t['free_cancel']) return false;
            if (!empty($p['pickup']) && !$t['pickup']) return false;
            if (!empty($p['private']) && empty($t['private'])) return false;
            if ($pMin !== null && $t['price'] < $pMin) return false;
            if ($pMax !== null && $t['price'] > $pMax) return false;
            if ($dur !== '') {
                $m = $t['minutes'];
                $ok = ['short' => $m > 0 && $m <= 180, 'half' => $m > 180 && $m <= 360, 'full' => $m > 360 && $m <= 1440, 'multi' => $m > 1440][$dur] ?? true;
                if (!$ok) return false;
            }
            if ($words) {
                $hay = mb_strtolower($t['title'] . ' ' . $t['area'] . ' ' . implode(' ', array_column($t['categories'], 'name')) . ' ' . $t['summary']);
                foreach ($words as $w) if (mb_strpos($hay, $w) === false) return false;
            }
            return true;
        }));

        $sort = (string)($p['sort'] ?? 'popular');
        usort($list, function ($a, $b) use ($sort) {
            switch ($sort) {
                case 'price': return [$a['price'] <= 0, $a['price']] <=> [$b['price'] <= 0, $b['price']];
                case 'price_desc': return $b['price'] <=> $a['price'];
                case 'rating': return [$b['rating'], $b['reviews']] <=> [$a['rating'], $a['reviews']];
                case 'duration': return [$a['minutes'] <= 0, $a['minutes']] <=> [$b['minutes'] <= 0, $b['minutes']];
                default: return $a['rank'] <=> $b['rank'];
            }
        });

        $total = count($list);
        $offset = max(0, (int)($p['offset'] ?? 0));
        $limit = min(60, max(1, (int)($p['limit'] ?? 24)));
        $prices = array_values(array_filter(array_column($allList, 'price'), function ($x) { return $x > 0; }));
        return self::ok([
            'tours' => array_slice($list, $offset, $limit),
            'total' => $total,
            'all_count' => count($allList),
            'offset' => $offset,
            'categories' => array_slice($cats, 0, 14),
            'currency' => 'INR',
            'price_max' => $prices ? max($prices) : 0,
        ]);
    }

    /** Tour page: details, first reviews and open dates with ticket types (adult/child...). */
    public static function tour(string $id, callable $sell): array
    {
        if (!preg_match('/^\d{1,12}$/', $id)) return self::err('Tour not found.', 404);
        $file = self::cachePath('tour_' . $id);
        $t = self::cached($file, self::TOUR_CACHE_SECONDS);
        if ($t === null) {
            $res = self::call('GET', '/experiences/tours/' . $id . '?' . self::query(['language' => 'en', 'currency' => 'INR']), null, 30);
            if (empty($res['success'])) return (int)($res['api_status'] ?? 0) === 404 ? self::err('Tour not found.', 404) : $res;
            $d = (array)($res['json']['data'] ?? []);
            if (!$d) return self::err('Tour not found.', 404);
            $t = self::detail($d);
            if (!self::inGoa($t['lat'], $t['lng'])) return self::err('This tour is not in Goa.', 404);
            $rv = self::call('GET', '/experiences/tours/' . $id . '/reviews?' . self::query(['language' => 'en', 'currency' => 'INR', 'limit' => 10, 'sortBy' => 'date', 'sortDirection' => 'DESC']), null, 20);
            $t['review_list'] = !empty($rv['success']) ? self::reviewRows((array)($rv['json']['data'] ?? [])) : ['items' => [], 'breakdown' => [], 'total' => 0];
            self::store($file, $t);
        }
        $av = self::availability($id);
        $t['availability'] = !empty($av['success']) ? $av['availability'] : null;
        $t['price'] = $t['price'] > 0 ? $sell($t['price'], $t['currency']) : 0;
        $t['old_price'] = $t['old_price'] > 0 ? $sell($t['old_price'], $t['currency']) : 0;
        if ($t['old_price'] <= $t['price']) { $t['old_price'] = 0; $t['deal_percent'] = 0; }
        $t['currency'] = 'INR';
        return self::ok(['tour' => $t]);
    }

    /** More reviews for the tour page ("Show more"). */
    public static function reviews(string $id, int $offset): array
    {
        if (!preg_match('/^\d{1,12}$/', $id)) return self::err('Tour not found.', 404);
        $offset = max(0, min(500, $offset));
        $file = self::cachePath('rev_' . $id . '_' . $offset);
        $r = self::cached($file, self::TOUR_CACHE_SECONDS);
        if ($r === null) {
            $res = self::call('GET', '/experiences/tours/' . $id . '/reviews?' . self::query(['language' => 'en', 'currency' => 'INR', 'limit' => 10, 'offset' => $offset, 'sortBy' => 'date', 'sortDirection' => 'DESC']), null, 20);
            if (empty($res['success'])) return $res;
            $r = self::reviewRows((array)($res['json']['data'] ?? []));
            self::store($file, $r);
        }
        return self::ok(['reviews' => $r]);
    }

    /**
     * Priced options for a date and group: each option with its time slots and the total for the group.
     * $people = ['adult' => 2, 'child' => 1] (keys from the tour's ticket types).
     */
    public static function options(string $id, string $date, array $people, callable $sell): array
    {
        if (!preg_match('/^\d{1,12}$/', $id)) return self::err('Tour not found.', 404);
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || $date < date('Y-m-d')) return self::err('Choose a date from today onwards.', 400);
        $av = self::availability($id);
        $types = !empty($av['success']) ? array_column((array)$av['availability']['types'], null, 'key') : [];
        $mix = [];
        foreach ($people as $k => $n) {
            $k = strtolower((string)$k); $n = (int)$n;
            if ($n < 1 || !preg_match('/^[a-z0-9_-]{1,30}$/', $k)) continue;
            if ($types && !isset($types[$k])) continue;
            $mix[$k] = min(self::MAX_PEOPLE, $n);
        }
        if (!$mix) return self::err('Choose how many people are going.', 400);
        if (array_sum($mix) > self::MAX_PEOPLE) return self::err('Up to ' . self::MAX_PEOPLE . ' people in one booking.', 400);
        if ($types) {
            $alone = array_filter($mix, function ($k) use ($types) { return !empty($types[$k]['alone']); }, ARRAY_FILTER_USE_KEY);
            if (!$alone) return self::err('Add at least one adult.', 400);
        }
        ksort($mix);

        $file = self::cachePath('opt_' . $id . '_' . md5($date . json_encode($mix)));
        $out = self::cached($file, self::OPTIONS_CACHE_SECONDS);
        if ($out === null) {
            $res = self::call('POST', '/experiences/tours/' . $id . '/booking-options', [
                'language' => 'en', 'currency' => 'INR', 'date' => $date, 'participants' => $mix,
            ], 40);
            if (empty($res['success'])) {
                if ((int)($res['api_status'] ?? 0) === 404) return self::err('This tour is not available on that date.', 404);
                if (in_array((int)($res['api_status'] ?? 0), [400, 422], true)) return self::err('This tour cannot be booked for that date and group. Try another date or group size.', 400);
                return $res;
            }
            $d = (array)($res['json']['data'] ?? []);
            $cur = (string)($d['currency'] ?? 'INR');
            $opts = [];
            foreach ((array)($d['options'] ?? []) as $o) {
                if (!is_array($o)) continue;
                $slots = [];
                foreach ((array)($o['slots'] ?? []) as $s) {
                    $tot = $s['pricing']['totals'] ?? [];
                    $amt = (float)($tot['net'] ?? ($s['pricing']['priceSummary']['netPrice'] ?? 0));
                    $time = (string)($s['dateTime'] ?? '');
                    $slots[] = [
                        'time' => preg_match('/T(\d{2}:\d{2})/', $time, $m) ? $m[1] : '',
                        'date_time' => $time,
                        'available' => !empty($s['isAvailable']) && $amt > 0,
                        'reason' => self::slotReason((string)($s['unavailabilityReason'] ?? '')),
                        'spots' => isset($s['vacancies']) ? (int)$s['vacancies'] : null,
                        'total' => $amt,
                        'currency' => (string)($tot['currency'] ?? $cur),
                        'per' => array_values(array_map(function ($x) {
                            return ['key' => (string)($x['ticketCategory'] ?? ''), 'qty' => (int)($x['quantity'] ?? 0), 'unit' => (float)($x['unitNet'] ?? 0)];
                        }, array_filter((array)($s['pricing']['participants'] ?? []), 'is_array'))),
                    ];
                }
                usort($slots, function ($a, $b) { return strcmp($a['time'], $b['time']); });
                $open = array_values(array_filter($slots, function ($s) { return $s['available']; }));
                $opts[] = [
                    'id' => (int)($o['optionId'] ?? 0),
                    'title' => self::text($o['title'] ?? ''),
                    'description' => self::plain((string)($o['description'] ?? ''), 1200),
                    'meeting_point' => self::text($o['meetingPoint'] ?? ''),
                    'drop_off' => self::text($o['dropOff'] ?? ''),
                    'minutes' => self::minutes((float)($o['duration'] ?? 0), (string)($o['durationUnit'] ?? 'minutes')),
                    'languages' => array_values(array_slice(array_filter(array_map('strval', (array)($o['language']['tourLanguage'] ?? []))), 0, 8)),
                    'from' => $open ? min(array_column($open, 'total')) : null,
                    'currency' => $open ? $open[0]['currency'] : $cur,
                    'slots' => $slots,
                    'questions' => count((array)($o['bookingQuestionSchema'] ?? [])),
                ];
            }
            usort($opts, function ($a, $b) { return [$a['from'] === null, $a['from']] <=> [$b['from'] === null, $b['from']]; });
            $out = ['options' => $opts, 'date' => $date, 'people' => $mix];
            self::store($file, $out);
        }
        foreach ($out['options'] as &$o) {
            foreach ($o['slots'] as &$s) {
                if ($s['total'] > 0) $s['total'] = $sell($s['total'], $s['currency']);
                foreach ($s['per'] as &$x) if ($x['unit'] > 0) $x['unit'] = $sell($x['unit'], $s['currency']);
                unset($x);
                $s['currency'] = 'INR';
            }
            unset($s);
            $open = array_filter($o['slots'], function ($s) { return $s['available']; });
            $o['from'] = $open ? min(array_column($open, 'total')) : null;
            $o['currency'] = 'INR';
        }
        unset($o);
        return self::ok($out);
    }

    // ── internals ──────────────────────────────────────────────────────────

    /** All Goa tours (cached 6 h), in Nuitee's popularity order. */
    private static function goaTours(): array
    {
        $file = self::cachePath('goa_list_v1');
        $c = self::cached($file, self::LIST_CACHE_SECONDS);
        if ($c !== null) return self::ok($c);
        [$lat, $lng, $km] = self::CENTER;
        $tours = []; $seen = []; $cur = 'INR';
        for ($offset = 0; $offset < self::MAX_TOURS; $offset += self::PAGE) {
            $res = self::call('GET', '/experiences/tours?' . self::query([
                'language' => 'en', 'currency' => 'INR',
                'location[latitude]' => $lat, 'location[longitude]' => $lng, 'location[radiusKm]' => $km,
                'sort[field]' => 'popularity', 'pagination[limit]' => self::PAGE, 'pagination[offset]' => $offset,
            ]), null, 40);
            if (empty($res['success'])) {
                if ($offset === 0) return (int)($res['api_status'] ?? 0) === 403
                    ? self::err('Tours & activities are not switched on yet.', 503) : $res;
                break;
            }
            $page = (array)($res['json']['data']['tours'] ?? []);
            foreach ($page as $t) {
                if (!is_array($t)) continue;
                $row = self::summary($t, count($tours));
                if (!$row || isset($seen[$row['id']]) || !self::inGoa($row['lat'], $row['lng'])) continue;
                $seen[$row['id']] = true;
                $tours[] = $row;
                if ($row['currency'] !== '') $cur = $row['currency'];
            }
            $total = (int)($res['json']['data']['meta']['totalCount'] ?? 0);
            if (count($page) < self::PAGE || ($total && $offset + self::PAGE >= $total)) break;
        }
        $c = ['tours' => $tours, 'currency' => $cur];
        self::store($file, $c);
        return self::ok($c);
    }

    /** Open dates + ticket types (adult/child...) for a tour, cached 30 minutes. */
    private static function availability(string $id): array
    {
        $file = self::cachePath('av_' . $id);
        $a = self::cached($file, self::AVAIL_CACHE_SECONDS);
        if ($a === null) {
            $res = self::call('GET', '/experiences/tours/' . $id . '/availability?' . self::query(['language' => 'en']), null, 25);
            if (empty($res['success'])) return $res;
            $d = (array)($res['json']['data'] ?? []);
            $today = date('Y-m-d');
            $dates = [];
            foreach ((array)($d['availableDates'] ?? []) as $x) {
                $day = is_array($x) ? (string)($x['date'] ?? '') : (string)$x;
                if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) && $day >= $today) $dates[] = ['date' => $day, 'deal' => is_array($x) && !empty($x['hasDeal'])];
            }
            usort($dates, function ($x, $y) { return strcmp($x['date'], $y['date']); });
            $types = [];
            foreach ((array)($d['categories'] ?? []) as $c) {
                if (!is_array($c) || !preg_match('/^[a-z0-9_-]{1,30}$/', (string)($c['ticketCategory'] ?? ''))) continue;
                $types[] = [
                    'key' => (string)$c['ticketCategory'],
                    'name' => self::text($c['name'] ?? ucfirst((string)$c['ticketCategory'])),
                    'min_age' => isset($c['ageRange']['min']) ? (int)$c['ageRange']['min'] : null,
                    'max_age' => isset($c['ageRange']['max']) ? (int)$c['ageRange']['max'] : null,
                    'alone' => !empty($c['independentlyBookable']),
                ];
            }
            $a = [
                'dates' => array_slice($dates, 0, 400),
                'types' => $types,
                'min_people' => (int)($d['participantsRange']['min'] ?? 1),
                'max_people' => min(self::MAX_PEOPLE, (int)($d['participantsRange']['max'] ?? self::MAX_PEOPLE) ?: self::MAX_PEOPLE),
            ];
            self::store($file, $a);
        }
        return self::ok(['availability' => $a]);
    }

    /** Search result row -> what a card needs. */
    private static function summary(array $t, int $rank): ?array
    {
        $id = (int)($t['id'] ?? 0);
        $title = self::text($t['title'] ?? '');
        if (!$id || $title === '') return null;
        $lat = (float)($t['coordinates']['lat'] ?? 0); $lng = (float)($t['coordinates']['long'] ?? ($t['coordinates']['lng'] ?? 0));
        $cancel = (array)($t['cancellationPolicy'] ?? []);
        $deal = (array)($t['price']['dealSummary'] ?? []);
        return [
            'id' => (string)$id,
            'rank' => $rank,
            'title' => $title,
            'summary' => mb_substr(self::plain((string)($t['description'] ?? ''), 400), 0, 220),
            'photos' => self::photos((array)($t['pictures'] ?? []), 5),
            'rating' => round((float)($t['overallRating'] ?? 0), 1),
            'reviews' => (int)($t['numberOfRatings'] ?? 0),
            'price' => (float)($t['price']['amount'] ?? 0),
            'old_price' => (float)($deal['originalPrice'] ?? 0),
            'deal_percent' => (int)round((float)($deal['percentage'] ?? 0)),
            'currency' => (string)($t['price']['currency'] ?? 'INR'),
            'price_note' => self::text($t['priceDescription'] ?? ''),
            'minutes' => self::durationMinutes((array)($t['durations'] ?? [])),
            'duration' => self::durationText((array)($t['durations'] ?? [])),
            'categories' => self::cats((array)($t['categories'] ?? [])),
            'area' => self::area((array)($t['locations'] ?? [])),
            'lat' => $lat, 'lng' => $lng,
            'free_cancel' => !empty($cancel['cancellable']) && !empty($cancel['refundable']),
            'pickup' => !empty($t['hasPickUp']),
            'badges' => array_values(array_slice(array_map([self::class, 'text'], (array)($t['badges'] ?? [])), 0, 3)),
            'guide' => self::guide((string)($t['guideType'] ?? '')),
            'languages' => array_values(array_slice(array_map('strval', (array)($t['availableLanguages'] ?? [])), 0, 6)),
        ];
    }

    /** Tour page data. */
    private static function detail(array $t): array
    {
        $row = self::summary($t, 0) ?: ['id' => (string)($t['id'] ?? ''), 'title' => '', 'lat' => 0, 'lng' => 0];
        $cancel = (array)($t['cancellationPolicy'] ?? []);
        $itin = [];
        foreach ((array)($t['itineraries'] ?? []) as $day) {
            if (!is_array($day)) continue;
            $items = [];
            foreach ((array)($day['items'] ?? []) as $it) {
                if (!is_array($it)) continue;
                $items[] = [
                    'type' => self::text($it['type'] ?? ''),
                    'title' => self::text($it['title'] ?? ($it['location']['name'] ?? '')),
                    'text' => self::plain((string)($it['description'] ?? ''), 500),
                    'time' => self::text($it['startTime'] ?? ''),
                    'duration' => isset($it['duration']['value']) ? self::durationText([$it['duration']]) : '',
                    'optional' => !empty($it['optional']),
                    'extra_cost' => !empty($it['extraCost']),
                    'entry' => !empty($it['entryIncluded']),
                ];
                if (count($items) >= 25) break;
            }
            if ($items) $itin[] = ['day' => isset($day['dayNumber']) ? (int)$day['dayNumber'] : null, 'title' => self::text($day['title'] ?? ''), 'items' => $items];
            if (count($itin) >= 10) break;
        }
        $not = $t['notSuitableFor'] ?? [];
        return array_merge($row, [
            'photos' => self::photos((array)($t['pictures'] ?? []), 30),
            'description' => self::plain((string)($t['description'] ?? ''), 5000),
            'highlights' => self::lines($t['highlights'] ?? [], 12),
            'included' => self::lines($t['included'] ?? '', 20),
            'excluded' => self::lines($t['excluded'] ?? '', 20),
            'bring' => self::lines($t['itemsToBring'] ?? [], 12),
            'not_allowed' => self::lines($t['notAllowedItems'] ?? [], 12),
            'not_suitable' => self::lines(is_array($not) ? $not : [$not], 12),
            'meeting' => self::plain((string)($t['placeDetails'] ?? ''), 1000),
            'info' => self::plain((string)($t['additionalInfo'] ?? ''), 2500),
            'itinerary' => $itin,
            'opening' => array_values(array_filter(array_map(function ($h) {
                return is_array($h) && !empty($h['from']) ? self::text($h['from']) . ' – ' . self::text($h['to'] ?? '') : '';
            }, (array)($t['openingHours'] ?? [])))),
            'cancel' => [
                'cancellable' => !empty($cancel['cancellable']),
                'refundable' => !empty($cancel['refundable']),
                'partly' => !empty($cancel['partlyRefundable']),
                'text' => self::plain((string)($cancel['description'] ?? ''), 600),
            ],
            'mobile_voucher' => !empty($t['mobileVoucher']),
            'instant' => !empty($t['freeSale']),
        ]);
    }

    private static function reviewRows(array $d): array
    {
        $items = [];
        foreach ((array)($d['items'] ?? []) as $r) {
            if (!is_array($r)) continue;
            $items[] = [
                'id' => (string)($r['reviewId'] ?? ''),
                'date' => self::text($r['reviewDate'] ?? ''),
                'title' => self::text($r['subject'] ?? ''),
                'text' => self::plain((string)($r['comment'] ?? ''), 1500),
                'name' => self::text($r['reviewerDisplayName'] ?? 'Guest') ?: 'Guest',
                'rating' => round((float)($r['reviewRating'] ?? 0), 1),
            ];
        }
        $bd = [];
        foreach ((array)($d['summary']['ratingBreakdown'] ?? []) as $b) {
            if (is_array($b)) $bd[] = ['stars' => (int)($b['rating'] ?? 0), 'count' => (int)($b['numberOfReviews'] ?? 0), 'share' => (float)($b['share'] ?? 0)];
        }
        usort($bd, function ($a, $b) { return $b['stars'] <=> $a['stars']; });
        return ['items' => $items, 'breakdown' => $bd, 'total' => (int)($d['meta']['totalCount'] ?? count($items))];
    }

    private static function photos(array $pics, int $max): array
    {
        $out = [];
        foreach ($pics as $p) {
            $u = is_array($p) ? (string)($p['url'] ?? '') : '';
            if (preg_match('#^https://[A-Za-z0-9.-]+/[^\s"\'<>]*$#', $u) && !in_array($u, $out, true)) $out[] = $u;
            if (count($out) >= $max) break;
        }
        return $out;
    }

    private static function cats(array $c): array
    {
        $out = [];
        foreach ($c as $x) if (is_array($x) && !empty($x['id']) && self::text($x['name'] ?? '') !== '') $out[] = ['id' => (int)$x['id'], 'name' => self::text($x['name'])];
        return array_slice($out, 0, 4);
    }

    /** The first city/place tag that is a real Goa place name (not "Goa" / "India"). */
    private static function area(array $locs): string
    {
        foreach ($locs as $l) {
            if (!is_array($l)) continue;
            foreach ([$l['name'] ?? '', $l['city'] ?? ''] as $n) {
                $n = self::text($n);
                if ($n !== '' && !preg_match('/^(goa|india|north goa|south goa)$/i', $n) && mb_strlen($n) <= 40) return $n;
            }
        }
        return '';
    }

    private static function guide(string $g): string
    {
        return ['live_guide' => 'Live guide', 'audio_guide' => 'Audio guide', 'driver' => 'Driver', 'host_or_greeter' => 'Host', 'instructor' => 'Instructor'][$g] ?? '';
    }

    private static function minutes(float $v, string $unit): int
    {
        $u = strtolower($unit);
        if (strpos($u, 'day') === 0) return (int)round($v * 1440);
        if (strpos($u, 'hour') === 0 || $u === 'h') return (int)round($v * 60);
        return (int)round($v);
    }

    private static function durationMinutes(array $d): int
    {
        $m = [];
        foreach ($d as $x) if (is_array($x) && isset($x['value'])) $m[] = self::minutes((float)$x['value'], (string)($x['unit'] ?? 'minutes'));
        $m = array_filter($m);
        return $m ? (int)min($m) : 0;
    }

    private static function durationText(array $d): string
    {
        $m = [];
        foreach ($d as $x) if (is_array($x) && isset($x['value'])) $m[] = self::minutes((float)$x['value'], (string)($x['unit'] ?? 'minutes'));
        $m = array_values(array_unique(array_filter($m)));
        if (!$m) return '';
        sort($m);
        $f = function (int $x) {
            if ($x >= 1440 && $x % 1440 === 0) return ($x / 1440) . ' day' . ($x > 1440 ? 's' : '');
            if ($x >= 60) { $h = floor($x / 60); $r = $x % 60; return $h . ' hr' . ($r ? ' ' . $r . ' min' : ''); }
            return $x . ' min';
        };
        return count($m) > 1 ? $f($m[0]) . ' – ' . $f(end($m)) : $f($m[0]);
    }

    private static function slotReason(string $r): string
    {
        return ['no_availability' => 'Not available', 'not_enough_spots' => 'Not enough spots', 'sold_out' => 'Sold out'][$r] ?? ($r === '' ? '' : 'Not available');
    }

    private static function inGoa(float $lat, float $lng): bool
    {
        [$a, $b, $c, $d] = self::GOA_BOX;
        return $lat >= $a && $lat <= $b && $lng >= $c && $lng <= $d;
    }

    /** A string with line breaks / bullets or an array -> clean list of lines. */
    private static function lines($v, int $max): array
    {
        $arr = is_array($v) ? $v : preg_split('/\r?\n|<br\s*\/?>|<\/li>|•|;/i', (string)$v);
        $out = [];
        foreach ((array)$arr as $x) {
            $x = trim(preg_replace('/^[\s\-–*·]+/u', '', self::plain(is_scalar($x) ? (string)$x : '', 300)));
            if ($x !== '' && !in_array($x, $out, true)) $out[] = $x;
            if (count($out) >= $max) break;
        }
        return $out;
    }

    private static function text($v): string
    {
        return is_scalar($v) ? trim(html_entity_decode(strip_tags((string)$v), ENT_QUOTES | ENT_HTML5, 'UTF-8')) : '';
    }

    private static function plain(string $html, int $max): string
    {
        $t = preg_replace('#<\s*(br|/p|/li|/h\d)\s*/?>#i', "\n", $html);
        $t = html_entity_decode(strip_tags((string)$t), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $t = preg_replace("/[ \t]+/", ' ', $t);
        $t = preg_replace("/\n\s*\n+/", "\n\n", trim((string)$t));
        return mb_substr((string)$t, 0, $max);
    }

    /** Bracket params (location[latitude]) are sent as-is, values encoded. */
    private static function query(array $q): string
    {
        $parts = [];
        foreach ($q as $k => $v) $parts[] = $k . '=' . rawurlencode((string)$v);
        return implode('&', $parts);
    }

    private static function call(string $method, string $path, ?array $body, int $timeout): array
    {
        if (!function_exists('curl_init')) return self::err('PHP curl extension is required.', 500);
        $ch = curl_init(self::BASE . $path);
        $opts = [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_ENCODING => '', CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => ['X-API-Key: ' . self::key(), 'Accept: application/json', 'Content-Type: application/json'],
        ];
        if ($body !== null) $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE);
        if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
            $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        curl_setopt_array($ch, $opts);
        $raw = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errNo = curl_errno($ch);
        unset($ch);
        if ($raw === false || $errNo) {
            error_log('WOWGOA Experiences: curl error ' . $errNo . ' on ' . $method . ' ' . strtok($path, '?'));
            return self::err('Could not reach the tours service. Please try again.', 502);
        }
        $json = json_decode((string)$raw, true);
        if ($status === 429) return self::err('Too many requests right now. Please wait a minute.', 429);
        if ($status >= 400 || !is_array($json)) {
            $code = is_array($json) ? (string)($json['error']['code'] ?? '') : '';
            error_log('WOWGOA Experiences: HTTP ' . $status . ' code ' . $code . ' on ' . $method . ' ' . preg_replace('#\d{3,}#', 'N', (string)strtok($path, '?')));
            return self::err('The tours service did not answer correctly. Please try again.', $status === 404 ? 404 : 502)
                + ['api_status' => $status, 'api_code' => $code];
        }
        return ['success' => true, 'json' => $json];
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
        return array_merge(['success' => true], $data);
    }

    private static function err(string $msg, int $code): array
    {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }
}
