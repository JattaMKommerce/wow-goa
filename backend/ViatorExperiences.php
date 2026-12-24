<?php
/**
 * ViatorExperiences.php — Goa tours & activities from the Viator Partner API (v2), "Basic Access" (affiliate).
 *
 * Our production key has FULL ACCESS (23 Dec 2026): written reviews and live price + time-slot checks work, so the
 * tour page has the full date -> people -> slot -> total flow. Booking + payment need "Full + Booking Access"
 * (asked from Viator); until then the checkout ends on Viator's page. VIATOR_BOOKING=on is for after approval.
 *
 * What Basic Access allows (checked 23 Dec 2026): product search, product details, schedules (days, times,
 * adult/child prices), free-text search, tags, destinations. NOT allowed: written reviews, live availability
 * for a date, booking. So customers see the full tour on WOW GOA and book + pay on Viator's own page
 * (productUrl carries our affiliate id); WOW GOA earns Viator's commission.
 *
 * Prices are Viator's own retail prices in INR, shown WITHOUT any WOW GOA markup: the customer pays exactly
 * that price on Viator, so a different price on our page would mislead.
 *
 * Same answers as LiteApiExperiences (tours / tour / reviews / status), so the same pages show them.
 * .env: VIATOR_API_KEY, VIATOR_ENV = production | sandbox (sandbox = Viator's test site, test data only).
 */
require_once __DIR__ . '/LiteApiService.php';
require_once __DIR__ . '/LiteApiExperiences.php';

final class ViatorExperiences
{
    const GOA = '4594';                  // Viator destination id of Goa (a state; North Goa District = 51584)
    const PAGE = 50;                     // most products per search page (Viator's limit)
    const MAX_TOURS = 1500;
    const LIST_CACHE_SECONDS = 21600;    // all Goa tours, 6 hours
    const TOUR_CACHE_SECONDS = 86400;    // one tour page, 1 day
    const SCHEDULE_CACHE_SECONDS = 10800; // days / times / prices, 3 hours
    const META_CACHE_SECONDS = 604800;   // tag names, Goa places, 1 week
    const ACCESS_CACHE_SECONDS = 3600;   // "does our key work", 1 hour (10 min when it does not)
    const OPEN_DAYS = 60;                // open dates shown on the tour page
    const OPTIONS_CACHE_SECONDS = 600;   // live prices for a date + group, 10 minutes
    const REVIEWS_CACHE_SECONDS = 86400; // written reviews, 1 day
    const MAX_PEOPLE = 15;
    const OPEN_AHEAD = 180;               // days ahead checked for the from - to date search
    const OPEN_ALL_SECONDS = 43200;       // all tours' open days, 12 hours
    const ATTR_CACHE_SECONDS = 604800;    // Goa attractions (Dudhsagar, Basilica...), 1 week
    const LOC_CACHE_SECONDS = 604800;     // meeting points / pick-up places of a tour, 1 week
    const FREETEXT_CACHE_SECONDS = 21600; // Viator's smart search answer for some words, 6 hours

    private static function env(string $k): string
    {
        $v = $_ENV[$k] ?? getenv($k);
        return is_string($v) ? trim($v) : '';
    }

    private static function key(): string
    {
        return self::env('VIATOR_API_KEY');
    }

    private static function sandbox(): bool
    {
        return strtolower(self::env('VIATOR_ENV')) === 'sandbox';
    }

    private static function base(): string
    {
        return self::sandbox() ? 'https://api.sandbox.viator.com/partner' : 'https://api.viator.com/partner';
    }

    /** A Viator key is set (36-character id). */
    public static function configured(): bool
    {
        return (bool)preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', self::key());
    }

    private static function cachePath(string $name): string
    {
        return LiteApiService::cachePath('viator_' . substr(md5(self::key() . (self::sandbox() ? 's' : 'p')), 0, 6) . '_' . $name);
    }

    // ── public calls (same answers as LiteApiExperiences) ──────────────────

    /** { enabled, provider, sandbox } */
    public static function status(): array
    {
        if (strtolower(self::env('EXPERIENCES')) === 'off') return self::ok(['enabled' => false, 'reason' => 'off']);
        if (!self::configured()) return self::ok(['enabled' => false, 'reason' => 'no_key']);
        $file = self::cachePath('access');
        $c = self::cached($file, self::ACCESS_CACHE_SECONDS);
        if ($c !== null && empty($c['enabled']) && time() - (int)@filemtime($file) > 600) $c = null;
        if ($c === null) {
            $res = self::call('POST', '/products/search', self::searchBody(1, 1), 25);
            if (!empty($res['success'])) $c = ['enabled' => true, 'reason' => ''];
            elseif (in_array((int)($res['api_status'] ?? 0), [401, 403], true)) $c = ['enabled' => false, 'reason' => 'key_rejected'];
            else return self::ok(['enabled' => false, 'reason' => 'error']);
            self::store($file, $c);
        }
        return self::ok($c + ['provider' => 'viator', 'sandbox' => self::sandbox()]);
    }

    /** Goa tours with filters, sorting and paging (on the cached Goa list). Prices in INR, as Viator sells them. */
    public static function tours(array $p): array
    {
        $all = self::goaTours();
        if (empty($all['success'])) return $all;
        $list = $all['tours'];
        $extra = [];
        // One Goa attraction (Dudhsagar Falls, Basilica of Bom Jesus...): only the tours that go there.
        $attrId = (int)($p['attraction'] ?? 0);
        if ($attrId > 0) {
            $a = self::attraction($attrId);
            if ($a) {
                $codes = array_flip($a['codes']);
                $list = array_values(array_filter($list, function ($t) use ($codes) { return isset($codes[$t['id']]); }));
                unset($a['codes']);
                $extra['attraction'] = $a;
            }
        }
        // Words typed: our own word match plus Viator's smart search (spelling mistakes, other names).
        $q = mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($p['q'] ?? ''))), 0, 80);
        if (mb_strlen($q) >= 3) {
            $smart = self::freetext($q);
            if ($smart !== null) {
                $hit = array_flip($smart);
                $words = array_values(array_filter(explode(' ', mb_strtolower($q)), function ($w) { return mb_strlen($w) >= 2; }));
                [$fixedWords, $changed] = self::spellFix($words, $all['tours'], self::attractionList());
                $fixedLow = $changed ? array_map('mb_strtolower', $fixedWords) : [];
                $list = array_values(array_filter($list, function ($t) use ($hit, $words, $fixedLow) { return isset($hit[$t['id']]) || self::wordsMatch($t, $words) || ($fixedLow && self::wordsMatch($t, $fixedLow)); }));
                if ($changed) $extra['fixed'] = implode(' ', $fixedWords);
                $p['q'] = '';
                $extra['smart'] = true;
            }
        }
        // From - to dates: only tours that run on at least one of those days (from Viator's schedules).
        $range = self::range((string)($p['date_from'] ?? ''), (string)($p['date_to'] ?? ''));
        if ($range) {
            $open = self::allOpenDates();
            $list = array_values(array_filter(array_map(function ($t) use ($open, $range) {
                if (!isset($open[$t['id']])) { $t['open_dates'] = null; return $t; } // schedule unknown: keep it, say "check dates"
                $hit = array_values(array_filter($open[$t['id']], function ($d) use ($range) { return $d >= $range[0] && $d <= $range[1]; }));
                if (!$hit) return null;
                $t['open_dates'] = $hit;
                return $t;
            }, $list)));
        }
        $res = LiteApiExperiences::listPage($list, $p);
        if ($range || $extra) $res['all_count'] = count($all['tours']);
        if ($range) $res['range'] = $range;
        return $res + $extra + ['provider' => 'viator', 'features' => ['pickup' => false, 'private' => true, 'online_booking' => false]];
    }

    /** Tour page: details, review summary, the days/times it runs and the link to book on Viator. */
    public static function tour(string $id): array
    {
        if (!preg_match('/^[0-9]{1,10}P[0-9]{1,6}$/', $id)) return self::err('Tour not found.', 404);
        $file = self::cachePath('tour2_' . $id);
        $t = self::cached($file, self::TOUR_CACHE_SECONDS);
        if ($t === null) {
            $res = self::call('GET', '/products/' . $id, null, 30);
            if (empty($res['success'])) return (int)($res['api_status'] ?? 0) === 404 ? self::err('Tour not found.', 404) : $res;
            $d = (array)$res['json'];
            if (($d['status'] ?? 'ACTIVE') !== 'ACTIVE') return self::err('This tour is not offered any more.', 404);
            $places = self::goaPlaces();
            if (!self::inGoa((array)($d['destinations'] ?? []), $places)) return self::err('This tour is not in Goa.', 404);
            $t = self::detail($d, $places);
            self::store($file, $t);
        }
        // Meeting point, end point, pick-up places and itinerary stops with names and map links.
        $pl = self::tourPlaces($id, (array)($t['loc_refs'] ?? []), (array)($t['itinerary'] ?? []));
        unset($t['loc_refs']);
        $t['places'] = $pl['places'];
        $t['itinerary'] = $pl['itinerary'];
        $s = self::schedule($id);
        $t['schedule'] = !empty($s['success']) ? $s['schedule'] : null;
        if ($t['schedule'] && $t['schedule']['from'] > 0) $t['price'] = $t['schedule']['from'];
        // The list knows the "from" price and rating with discounts; use them when the tour is in it.
        $row = self::listRow($id);
        if ($row) {
            if ($row['price'] > 0) $t['price'] = $row['price']; // Viator's INR price from the search
            if ($row['old_price'] > $t['price']) { $t['old_price'] = $row['old_price']; $t['deal_percent'] = $row['deal_percent']; }
            $t['free_cancel'] = $row['free_cancel'];
            $t['private'] = $row['private'];
            $t['badges'] = $row['badges'];
        }
        $t['availability'] = null;
        $t['booking'] = self::bookingOn();
        if (self::fullAccess() && $t['schedule'] && !empty($t['pax']['types'])) {
            $t['availability'] = [
                'dates' => array_map(function ($d) { return ['date' => $d['date'], 'deal' => false]; }, $t['schedule']['dates']),
                'types' => $t['pax']['types'],
                'min_people' => $t['pax']['min'],
                'max_people' => $t['pax']['max'],
                'live' => true,
            ];
            $rv = self::reviews($id, 0);
            if (!empty($rv['success'])) {
                $t['review_list']['items'] = $rv['reviews']['items'];
                $t['review_list']['total'] = $rv['reviews']['total'];
                if ($rv['reviews']['breakdown']) $t['review_list']['breakdown'] = $rv['reviews']['breakdown'];
            }
        }
        unset($t['pax']['options']);
        return self::ok(['tour' => $t]);
    }

    /** Written reviews (Viator + Tripadvisor), newest first, 10 at a time. Needs Full Access. */
    public static function reviews(string $id, int $offset = 0): array
    {
        if (!preg_match('/^[0-9]{1,10}P[0-9]{1,6}$/', $id)) return self::err('Tour not found.', 404);
        if (!self::fullAccess()) return self::ok(['reviews' => ['items' => [], 'breakdown' => [], 'total' => 0]]);
        $offset = max(0, min(500, $offset));
        $file = self::cachePath('rev_' . $id . '_' . $offset);
        $r = self::cached($file, self::REVIEWS_CACHE_SECONDS);
        if ($r === null) {
            $res = self::call('POST', '/reviews/product', [
                'productCode' => $id, 'provider' => 'ALL', 'count' => 10, 'start' => $offset + 1, 'showMachineTranslated' => true,
                'reviewsForNonPrimaryLocale' => true, 'ratings' => [1, 2, 3, 4, 5], 'sortBy' => 'MOST_RECENT',
            ], 25);
            if (empty($res['success'])) return $res;
            $j = (array)$res['json'];
            $items = [];
            foreach ((array)($j['reviews'] ?? []) as $x) {
                if (!is_array($x)) continue;
                $text = self::plain((string)($x['text'] ?? ''), 1500);
                if ($text === '' && self::text($x['title'] ?? '') === '') continue;
                $items[] = [
                    'id' => substr(md5((string)($x['reviewReference'] ?? json_encode($x))), 0, 12),
                    'date' => substr((string)($x['publishedDate'] ?? ''), 0, 10),
                    'title' => self::text($x['title'] ?? ''),
                    'text' => $text,
                    'name' => self::text($x['userName'] ?? '') ?: 'Traveller',
                    'rating' => (int)($x['rating'] ?? 0),
                    'source' => ($x['provider'] ?? '') === 'TRIPADVISOR' ? 'Tripadvisor' : 'Viator',
                ];
            }
            $sum = (array)($j['totalReviewsSummary'] ?? []);
            $total = (int)($sum['totalReviews'] ?? 0);
            $bd = [];
            foreach ((array)($sum['reviewCountTotals'] ?? []) as $b) {
                $n = (int)($b['count'] ?? 0);
                $bd[] = ['stars' => (int)($b['rating'] ?? 0), 'count' => $n, 'share' => $total ? $n / $total : 0];
            }
            usort($bd, function ($a, $b) { return $b['stars'] <=> $a['stars']; });
            $r = ['items' => $items, 'breakdown' => $bd, 'total' => $total];
            self::store($file, $r);
        }
        return self::ok(['reviews' => $r]);
    }

    /**
     * Live options for a date and group (Full Access): each option with its start times and the group total,
     * in Viator's INR retail price. $people = ['adult' => 2, 'child' => 1] (keys = the tour's age bands).
     */
    public static function options(string $id, string $date, array $people): array
    {
        if (!preg_match('/^[0-9]{1,10}P[0-9]{1,6}$/', $id)) return self::err('Tour not found.', 404);
        $today = (new DateTimeImmutable('today', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || $date < $today) return self::err('Choose a date from today onwards.', 400);
        if (!self::fullAccess()) return self::err('Live prices are not available. Please check dates on Viator.', 403);
        $tour = self::tour($id);
        if (empty($tour['success'])) return $tour;
        $pax = (array)(self::cached(self::cachePath('tour_' . $id), 30 * 86400)['pax'] ?? []);
        $types = array_column((array)($pax['types'] ?? []), null, 'key');
        $mix = [];
        foreach ($people as $k => $n) {
            $k = strtolower((string)$k); $n = (int)$n;
            if ($n < 1 || !isset($types[$k])) continue;
            $mix[$k] = min(self::MAX_PEOPLE, $n);
        }
        if (!$mix) return self::err('Choose how many people are going.', 400);
        if (array_sum($mix) > (int)($pax['max'] ?? self::MAX_PEOPLE)) return self::err('Up to ' . (int)($pax['max'] ?? self::MAX_PEOPLE) . ' people in one booking.', 400);
        if (!array_filter($mix, function ($k) use ($types) { return !empty($types[$k]['alone']); }, ARRAY_FILTER_USE_KEY)) return self::err('Add at least one adult.', 400);
        foreach ($mix as $k => $n) {
            $min = (int)($types[$k]['min'] ?? 0);
            if ($min > 1 && $n < $min) return self::err('This tour needs at least ' . $min . ' ' . strtolower($types[$k]['name']) . 's.', 400);
        }
        ksort($mix);

        $file = self::cachePath('opt_' . $id . '_' . md5($date . json_encode($mix)));
        $out = self::cached($file, self::OPTIONS_CACHE_SECONDS);
        if ($out === null) {
            $paxMix = [];
            foreach ($mix as $k => $n) $paxMix[] = ['ageBand' => strtoupper($k), 'numberOfTravelers' => $n];
            $res = self::call('POST', '/availability/check', ['productCode' => $id, 'travelDate' => $date, 'currency' => 'INR', 'paxMix' => $paxMix], 30);
            if (empty($res['success'])) {
                if (in_array((int)($res['api_status'] ?? 0), [400, 404, 422], true)) return self::err('This tour cannot be booked for that date and group. Try another date or group size.', 400);
                return $res;
            }
            $j = (array)$res['json'];
            $cur = strtoupper((string)($j['currency'] ?? 'INR'));
            $rate = $cur === 'INR' ? 1.0 : self::rateToInr($cur);
            if ($rate <= 0) return self::err('Prices could not be converted.', 502);
            $meta = (array)($pax['options'] ?? []);
            $byOpt = [];
            foreach ((array)($j['bookableItems'] ?? []) as $b) {
                if (!is_array($b)) continue;
                $code = (string)($b['productOptionCode'] ?? 'DEFAULT');
                $time = preg_match('/^\d{2}:\d{2}/', (string)($b['startTime'] ?? ''), $m) ? $m[0] : '';
                $total = round((float)($b['totalPrice']['price']['recommendedRetailPrice'] ?? 0) * $rate);
                $per = [];
                foreach ((array)($b['lineItems'] ?? []) as $li) {
                    $q = (int)($li['numberOfTravelers'] ?? 0);
                    $sub = (float)($li['subtotalPrice']['price']['recommendedRetailPrice'] ?? 0) * $rate;
                    if ($q > 0) $per[] = ['key' => strtolower((string)($li['ageBand'] ?? '')), 'qty' => $q, 'unit' => round($sub / $q)];
                }
                $reason = ['SOLD_OUT' => 'Sold out', 'UNAVAILABLE' => 'Not available', 'PAST_BOOKING_CUTOFF' => 'Too late to book',
                    'TRAVELER_MISMATCH' => 'Not for this group'][(string)($b['unavailableReason'] ?? '')] ?? 'Not available';
                $byOpt[$code][] = [
                    'time' => $time,
                    'date_time' => $date . ($time ? 'T' . $time : ''),
                    'available' => !empty($b['available']) && $total > 0,
                    'reason' => !empty($b['available']) ? '' : $reason,
                    'spots' => null,
                    'total' => $total,
                    'currency' => 'INR',
                    'per' => $per,
                ];
            }
            $opts = [];
            foreach ($byOpt as $code => $slots) {
                usort($slots, function ($a, $b) { return strcmp($a['time'], $b['time']); });
                $open = array_values(array_filter($slots, function ($x) { return $x['available']; }));
                $m = (array)($meta[$code] ?? []);
                $opts[] = [
                    'id' => (string)$code,
                    'title' => (string)($m['title'] ?? ''),
                    'description' => (string)($m['description'] ?? ''),
                    'meeting_point' => '',
                    'minutes' => 0,
                    'languages' => (array)($m['languages'] ?? []),
                    'from' => $open ? min(array_column($open, 'total')) : null,
                    'currency' => 'INR',
                    'slots' => $slots,
                ];
            }
            usort($opts, function ($a, $b) { return [$a['from'] === null, $a['from']] <=> [$b['from'] === null, $b['from']]; });
            $out = ['options' => $opts, 'date' => $date, 'people' => $mix];
            self::store($file, $out);
        }
        return self::ok($out);
    }

    /** Full Access on our key (written reviews + live availability)? Checked once a day. */
    private static function fullAccess(): bool
    {
        static $mem = null;
        if ($mem !== null) return $mem;
        $file = self::cachePath('full');
        $c = self::cached($file, 86400);
        if ($c === null) {
            $res = self::call('POST', '/reviews/product', ['productCode' => '117330P27', 'provider' => 'ALL', 'count' => 1, 'start' => 1,
                'showMachineTranslated' => true, 'reviewsForNonPrimaryLocale' => true, 'ratings' => [1, 2, 3, 4, 5], 'sortBy' => 'MOST_RECENT'], 20);
            $st = (int)($res['api_status'] ?? 0);
            if (empty($res['success']) && !in_array($st, [401, 403], true)) return $mem = false; // Viator hiccup: ask again next time
            $c = ['full' => !empty($res['success'])];
            self::store($file, $c);
        }
        return $mem = !empty($c['full']);
    }

    /** Booking + payment on our site: only after Viator approves "Full + Booking Access" and VIATOR_BOOKING=on. */
    private static function bookingOn(): bool
    {
        return strtolower(self::env('VIATOR_BOOKING')) === 'on';
    }

    /**
     * For the search box: popular Goa places (round photo + how many tours) and trending tours (most reviewed, 4.5+).
     * Built from the cached Goa list, so it costs no extra Viator call.
     */
    public static function ideas(): array
    {
        $all = self::goaTours();
        if (empty($all['success'])) return $all;
        $list = $all['tours'];
        $places = [
            ['label' => 'North Goa', 'q' => 'north goa'], ['label' => 'South Goa', 'q' => 'south goa'],
            ['label' => 'Old Goa', 'q' => 'old goa'], ['label' => 'Fontainhas', 'q' => 'fontainhas'],
            ['label' => 'Dudhsagar', 'q' => 'dudhsagar'], ['label' => 'Spice Farms', 'q' => 'spice'],
            ['label' => 'River Cruise', 'q' => 'cruise'], ['label' => 'Chorao Island', 'q' => 'chorao'],
            ['label' => 'Kayaking', 'q' => 'kayak'], ['label' => 'Food Trails', 'q' => 'food'],
        ];
        $used = [];
        $outPlaces = [];
        foreach ($places as $pl) {
            $words = explode(' ', $pl['q']);
            $hits = array_values(array_filter($list, function ($t) use ($words) {
                $hay = mb_strtolower($t['title'] . ' ' . $t['area'] . ' ' . implode(' ', array_column($t['categories'], 'name')) . ' ' . $t['summary']);
                foreach ($words as $w) if (mb_strpos($hay, $w) === false) return false;
                return true;
            }));
            if (!$hits) continue;
            usort($hits, function ($a, $b) { return $b['reviews'] <=> $a['reviews']; });
            $photo = '';
            foreach ($hits as $h) {
                foreach ($h['photos'] as $u) if (!isset($used[$u])) { $photo = $u; break 2; }
            }
            if ($photo === '') continue;
            $used[$photo] = true;
            $outPlaces[] = $pl + ['photo' => $photo, 'count' => count($hits)];
        }
        $top = array_values(array_filter($list, function ($t) { return $t['rating'] >= 4.5 && $t['reviews'] >= 30 && $t['photos']; }));
        usort($top, function ($a, $b) { return $b['reviews'] <=> $a['reviews']; });
        $trending = array_map(function ($t) {
            return ['id' => $t['id'], 'title' => $t['title'], 'photo' => $t['photos'][0], 'rating' => $t['rating'], 'reviews' => $t['reviews'], 'price' => $t['price']];
        }, array_slice($top, 0, 10));
        return self::ok(['places' => $outPlaces, 'trending' => $trending]);
    }

    // ── Goa list ───────────────────────────────────────────────────────────

    private static function searchBody(int $start, int $count): array
    {
        return [
            'filtering' => ['destination' => self::GOA],
            'sorting' => ['sort' => 'DEFAULT'],
            'pagination' => ['start' => $start, 'count' => $count],
            'currency' => 'INR',
        ];
    }

    /** All Goa tours (first page, then the rest at the same time), cached 6 hours. */
    private static function goaTours(): array
    {
        $file = self::cachePath('list');
        $c = self::cached($file, self::LIST_CACHE_SECONDS);
        if ($c !== null) return self::ok(['tours' => $c]);

        $first = self::call('POST', '/products/search', self::searchBody(1, self::PAGE), 40);
        if (empty($first['success'])) {
            $old = self::cached($file, 7 * 86400); // Viator is down: an older list is better than nothing
            return $old !== null ? self::ok(['tours' => $old]) : $first;
        }
        $total = min(self::MAX_TOURS, (int)($first['json']['totalCount'] ?? 0));
        $raw = (array)($first['json']['products'] ?? []);
        $bodies = [];
        for ($start = self::PAGE + 1; $start <= $total; $start += self::PAGE) $bodies[] = self::searchBody($start, self::PAGE);
        $missing = [];
        foreach (self::callMany('/products/search', $bodies, 60) as $k => $res) {
            if (!empty($res['success'])) $raw = array_merge($raw, (array)($res['json']['products'] ?? []));
            else $missing[] = $bodies[$k];
        }
        // A page that failed gets one more try; if it fails again, the list is kept only 20 minutes.
        $complete = true;
        foreach ($missing ? self::callMany('/products/search', $missing, 60) : [] as $res) {
            if (!empty($res['success'])) $raw = array_merge($raw, (array)($res['json']['products'] ?? []));
            else $complete = false;
        }

        $tags = self::tags();
        $places = self::goaPlaces();
        $tours = [];
        $seen = [];
        foreach ($raw as $i => $pr) {
            $row = is_array($pr) ? self::summary($pr, $i + 1, $tags, $places) : null;
            if (!$row || isset($seen[$row['id']])) continue;
            $seen[$row['id']] = true;
            $tours[] = $row;
        }
        if ($tours) {
            self::store($file, $tours);
            if (!$complete) @touch($file, time() - self::LIST_CACHE_SECONDS + 1200);
        }
        return self::ok(['tours' => $tours]);
    }

    private static function listRow(string $id): ?array
    {
        $c = self::cached(self::cachePath('list'), 7 * 86400);
        foreach ((array)$c as $t) if (($t['id'] ?? '') === $id) return $t;
        return null;
    }

    private static function summary(array $p, int $rank, array $tags, array $places): ?array
    {
        $id = (string)($p['productCode'] ?? '');
        $title = self::text($p['title'] ?? '');
        if (!preg_match('/^[0-9]{1,10}P[0-9]{1,6}$/', $id) || $title === '') return null;
        if (!self::inGoa((array)($p['destinations'] ?? []), $places)) return null; // Viator lists a few tours from elsewhere (e.g. Bali)
        $sum = (array)($p['pricing']['summary'] ?? []);
        $price = (float)($sum['fromPrice'] ?? 0);
        $old = (float)($sum['fromPriceBeforeDiscount'] ?? 0);
        $flags = array_map('strval', (array)($p['flags'] ?? []));
        [$minutes, $duration] = self::duration((array)($p['duration'] ?? []));
        return [
            'id' => $id,
            'rank' => $rank,
            'title' => $title,
            'summary' => mb_substr(self::plain((string)($p['description'] ?? ''), 400), 0, 220),
            'photos' => self::photos((array)($p['images'] ?? []), 5, 480),
            'rating' => round((float)($p['reviews']['combinedAverageRating'] ?? 0), 1),
            'reviews' => (int)($p['reviews']['totalReviews'] ?? 0),
            'price' => $price,
            'old_price' => $old > $price ? $old : 0,
            'deal_percent' => $old > $price && $old > 0 ? (int)round(100 - $price / $old * 100) : 0,
            'currency' => (string)($p['pricing']['currency'] ?? 'INR'),
            'price_note' => 'per person',
            'minutes' => $minutes,
            'duration' => $duration,
            'categories' => self::categories((array)($p['tags'] ?? []), $tags),
            'area' => self::area((array)($p['destinations'] ?? []), $places),
            'free_cancel' => in_array('FREE_CANCELLATION', $flags, true),
            'private' => in_array('PRIVATE_TOUR', $flags, true),
            'pickup' => false, // not in the search answer
            'badges' => self::badges($flags),
            'guide' => '',
            'languages' => [],
            'provider' => 'viator',
            'book_url' => self::bookUrl((string)($p['productUrl'] ?? '')),
        ];
    }

    // ── tour page ──────────────────────────────────────────────────────────

    private static function detail(array $d, array $places): array
    {
        $id = (string)($d['productCode'] ?? '');
        [$minutes, $duration] = self::duration((array)($d['itinerary']['duration'] ?? []));
        $guides = (array)($d['languageGuides'] ?? []);
        $langs = [];
        $guideTypes = [];
        foreach ($guides as $g) {
            if (!is_array($g)) continue;
            $l = self::langName((string)($g['language'] ?? ''));
            if ($l !== '' && !in_array($l, $langs, true)) $langs[] = $l;
            $guideTypes[(string)($g['type'] ?? '')] = true;
        }
        $guide = isset($guideTypes['GUIDE']) ? 'Live guide' : (isset($guideTypes['AUDIO']) ? 'Audio guide' : (isset($guideTypes['WRITTEN']) ? 'Written guide' : ''));
        $cancel = (array)($d['cancellationPolicy'] ?? []);
        $free = ($cancel['type'] ?? '') === 'STANDARD';
        foreach ((array)($cancel['refundEligibility'] ?? []) as $r) {
            if ((int)($r['dayRangeMin'] ?? 99) <= 1 && (int)($r['percentageRefundable'] ?? 0) === 100) $free = true;
        }
        $pickup = (array)($d['logistics']['travelerPickup'] ?? []);
        $pickType = (string)($pickup['pickupOptionType'] ?? '');
        $meet = [];
        foreach ((array)($d['logistics']['start'] ?? []) as $s) if (is_array($s) && self::text($s['description'] ?? '') !== '') $meet[] = 'Start: ' . self::plain((string)$s['description'], 600);
        foreach ((array)($d['logistics']['end'] ?? []) as $s) if (is_array($s) && self::text($s['description'] ?? '') !== '') $meet[] = 'End: ' . self::plain((string)$s['description'], 400);
        $pickText = ['PICKUP_EVERYONE' => 'Pick-up is offered for every traveller.', 'PICKUP_AND_MEET_AT_START_POINT' => 'You can be picked up, or meet at the start point.',
            'MEET_EVERYONE_AT_START_POINT' => 'Everyone meets at the start point (no pick-up).'][$pickType] ?? '';
        if ($pickText !== '') array_unshift($meet, $pickText);
        if (self::text($pickup['additionalInfo'] ?? '') !== '') $meet[] = self::plain((string)$pickup['additionalInfo'], 600);

        $breakdown = [];
        $totalReviews = 0;
        foreach ((array)($d['reviews']['reviewCountTotals'] ?? []) as $r) $totalReviews += (int)($r['count'] ?? 0);
        foreach ((array)($d['reviews']['reviewCountTotals'] ?? []) as $r) {
            $n = (int)($r['count'] ?? 0);
            $breakdown[] = ['stars' => (int)($r['rating'] ?? 0), 'count' => $n, 'share' => $totalReviews ? $n / $totalReviews : 0];
        }
        usort($breakdown, function ($a, $b) { return $b['stars'] <=> $a['stars']; });
        $sources = [];
        foreach ((array)($d['reviews']['sources'] ?? []) as $s) {
            $n = ['TRIPADVISOR' => 'Tripadvisor', 'VIATOR' => 'Viator'][(string)($s['provider'] ?? '')] ?? '';
            if ($n !== '' && (int)($s['totalCount'] ?? 0) > 0) $sources[] = $n;
        }

        return [
            'id' => $id,
            'rank' => 0,
            'title' => self::text($d['title'] ?? ''),
            'summary' => mb_substr(self::plain((string)($d['description'] ?? ''), 400), 0, 220),
            'photos' => self::photos((array)($d['images'] ?? []), 30, 720),
            'rating' => round((float)($d['reviews']['combinedAverageRating'] ?? 0), 1),
            'reviews' => (int)($d['reviews']['totalReviews'] ?? $totalReviews),
            'price' => 0,
            'old_price' => 0,
            'deal_percent' => 0,
            'currency' => 'INR',
            'price_note' => (($d['pricingInfo']['type'] ?? '') === 'UNIT') ? 'per group' : 'per person',
            'minutes' => $minutes,
            'duration' => $duration,
            'categories' => self::categories((array)($d['tags'] ?? []), self::tags()),
            'area' => self::area((array)($d['destinations'] ?? []), $places),
            'free_cancel' => $free,
            'private' => !empty($d['itinerary']['privateTour']),
            'pickup' => in_array($pickType, ['PICKUP_EVERYONE', 'PICKUP_AND_MEET_AT_START_POINT'], true),
            'badges' => [],
            'guide' => $guide,
            'languages' => array_slice($langs, 0, 6),
            'description' => self::plain((string)($d['description'] ?? ''), 5000),
            'highlights' => [],
            'included' => self::items((array)($d['inclusions'] ?? []), 20),
            'excluded' => self::items((array)($d['exclusions'] ?? []), 20),
            'bring' => [],
            'not_allowed' => [],
            'not_suitable' => [],
            'meeting' => implode("\n\n", $meet),
            'info' => implode("\n", self::items((array)($d['additionalInfo'] ?? []), 20)),
            'itinerary' => self::itinerary((array)($d['itinerary'] ?? [])),
            'opening' => [],
            'cancel' => [
                'cancellable' => $free || ($cancel['type'] ?? '') === 'CUSTOM',
                'refundable' => $free,
                'partly' => false,
                'text' => self::plain((string)($cancel['description'] ?? ''), 600),
            ],
            'mobile_voucher' => in_array('MOBILE_ONLY', (array)($d['ticketInfo']['ticketTypes'] ?? []), true),
            'instant' => ($d['bookingConfirmationSettings']['confirmationType'] ?? '') === 'INSTANT',
            'review_list' => ['items' => [], 'breakdown' => $totalReviews ? $breakdown : [], 'total' => 0, 'sources' => $sources],
            'provider' => 'viator',
            'book_url' => self::bookUrl((string)($d['productUrl'] ?? '')),
            'sandbox' => self::sandbox(),
            'pax' => self::pax($d),
            'questions' => array_values(array_filter(array_map('strval', (array)($d['bookingQuestions'] ?? [])))),
            'loc_refs' => [
                'start' => self::refList((array)($d['logistics']['start'] ?? [])),
                'end' => self::refList((array)($d['logistics']['end'] ?? [])),
                'pickup' => array_values(array_filter(array_map(function ($x) { return is_array($x) ? (string)($x['location']['ref'] ?? '') : ''; }, (array)($pickup['locations'] ?? [])))),
                'pickup_type' => $pickType,
                'pickup_custom' => !empty($pickup['allowCustomTravelerPickup']),
            ],
        ];
    }

    /** Who can book: age bands (adult, child...), group size, and option names. */
    private static function pax(array $d): array
    {
        $req = (array)($d['bookingRequirements'] ?? []);
        $needAdult = !empty($req['requiresAdultForBooking']);
        $names = ['ADULT' => 'Adult', 'SENIOR' => 'Senior', 'YOUTH' => 'Youth', 'CHILD' => 'Child', 'INFANT' => 'Infant', 'TRAVELER' => 'Traveller'];
        $order = ['TRAVELER' => 0, 'ADULT' => 1, 'SENIOR' => 2, 'YOUTH' => 3, 'CHILD' => 4, 'INFANT' => 5];
        $bands = array_filter((array)($d['pricingInfo']['ageBands'] ?? []), 'is_array');
        usort($bands, function ($a, $b) use ($order) { return ($order[$a['ageBand'] ?? ''] ?? 9) <=> ($order[$b['ageBand'] ?? ''] ?? 9); });
        $types = [];
        foreach ($bands as $b) {
            $band = (string)($b['ageBand'] ?? '');
            if (!isset($names[$band])) continue;
            $types[] = [
                'key' => strtolower($band),
                'name' => $names[$band],
                'min_age' => isset($b['startAge']) ? (int)$b['startAge'] : null,
                'max_age' => isset($b['endAge']) ? (int)$b['endAge'] : null,
                'alone' => in_array($band, ['ADULT', 'SENIOR', 'TRAVELER'], true) || (!$needAdult && $band !== 'INFANT' && $band !== 'CHILD'),
                'min' => (int)($b['minTravelersPerBooking'] ?? 0),
            ];
        }
        $opts = [];
        foreach ((array)($d['productOptions'] ?? []) as $o) {
            if (!is_array($o) || empty($o['productOptionCode'])) continue;
            $langs = [];
            foreach ((array)($o['languageGuides'] ?? []) as $g) { $l = self::langName((string)($g['language'] ?? '')); if ($l !== '' && !in_array($l, $langs, true)) $langs[] = $l; }
            $opts[(string)$o['productOptionCode']] = [
                'title' => self::text($o['title'] ?? ''),
                'description' => self::plain((string)($o['description'] ?? ''), 600),
                'languages' => $langs,
            ];
        }
        return [
            'types' => $types,
            'min' => max(1, (int)($req['minTravelersPerBooking'] ?? 1)),
            'max' => min(self::MAX_PEOPLE, max(1, (int)($req['maxTravelersPerBooking'] ?? self::MAX_PEOPLE))),
            'options' => $opts,
        ];
    }

    private static function itinerary(array $it): array
    {
        $type = (string)($it['itineraryType'] ?? '');
        $item = function (array $x, string $fallback) {
            $mins = (int)($x['duration']['fixedDurationInMinutes'] ?? 0);
            return [
                'type' => !empty($x['passByWithoutStopping']) ? 'Pass by' : '',
                'title' => $fallback,
                'text' => self::plain((string)($x['description'] ?? ''), 600),
                'time' => '',
                'duration' => $mins ? self::minutesText($mins) : '',
                'optional' => false,
                'extra_cost' => ($x['admissionIncluded'] ?? '') === 'NO',
                'entry' => ($x['admissionIncluded'] ?? '') === 'YES',
                'loc' => (string)($x['pointOfInterestLocation']['location']['ref'] ?? ''),
            ];
        };
        if ($type === 'MULTI_DAY_TOUR') {
            $days = [];
            foreach ((array)($it['days'] ?? []) as $day) {
                if (!is_array($day)) continue;
                $items = [];
                foreach ((array)($day['items'] ?? []) as $k => $x) if (is_array($x)) $items[] = $item($x, 'Stop ' . ($k + 1));
                $days[] = ['day' => (int)($day['dayNumber'] ?? count($days) + 1), 'title' => self::text($day['title'] ?? ''), 'items' => array_slice($items, 0, 25)];
                if (count($days) >= 10) break;
            }
            return $days;
        }
        if ($type === 'ACTIVITY') {
            $a = (array)($it['activityInfo'] ?? []);
            $text = self::plain((string)($a['description'] ?? ''), 1500);
            return $text !== '' ? [['day' => null, 'title' => '', 'items' => [['type' => '', 'title' => 'The activity', 'text' => $text, 'time' => '', 'duration' => '', 'optional' => false, 'extra_cost' => false, 'entry' => false]]]] : [];
        }
        if ($type === 'UNSTRUCTURED') {
            $text = self::plain((string)($it['unstructuredDescription'] ?? ''), 2500);
            return $text !== '' ? [['day' => null, 'title' => '', 'items' => [['type' => '', 'title' => '', 'text' => $text, 'time' => '', 'duration' => '', 'optional' => false, 'extra_cost' => false, 'entry' => false]]]] : [];
        }
        $items = [];
        foreach ((array)($it['itineraryItems'] ?? []) as $k => $x) if (is_array($x)) $items[] = $item($x, 'Stop ' . ($k + 1));
        return $items ? [['day' => null, 'title' => '', 'items' => array_slice($items, 0, 25)]] : [];
    }

    /**
     * Days and times the tour runs in the next OPEN_DAYS days, with adult / child prices (INR, Viator's price).
     * { from, currency, dates: [{date, times[]}], times[], days[], prices: [{band, price}], note }
     */
    private static function schedule(string $id): array
    {
        $file = self::cachePath('sched_' . $id);
        $raw = self::cached($file, self::SCHEDULE_CACHE_SECONDS);
        if ($raw === null) {
            $res = self::call('GET', '/availability/schedules/' . $id, null, 25);
            if (empty($res['success'])) return $res;
            $raw = (array)$res['json'];
            self::store($file, $raw);
        }
        $today = new DateTimeImmutable('today', new DateTimeZone('Asia/Kolkata'));
        $open = [];
        $allTimes = [];
        $bands = [];
        $weekdays = [];
        foreach ((array)($raw['bookableItems'] ?? []) as $bi) {
            foreach ((array)($bi['seasons'] ?? []) as $season) {
                $start = (string)($season['startDate'] ?? '');
                $end = (string)($season['endDate'] ?? '');
                foreach ((array)($season['pricingRecords'] ?? []) as $rec) {
                    $days = array_map('strtoupper', (array)($rec['daysOfWeek'] ?? []));
                    foreach ($days as $dw) $weekdays[$dw] = true;
                    foreach ((array)($rec['pricingDetails'] ?? []) as $pd) {
                        $band = (string)($pd['ageBand'] ?? '');
                        $pr = (float)($pd['price']['original']['recommendedRetailPrice'] ?? 0);
                        if ($band !== '' && $pr > 0 && (!isset($bands[$band]) || $pr < $bands[$band])) $bands[$band] = $pr;
                    }
                    $timed = (array)($rec['timedEntries'] ?? []);
                    $recOff = [];
                    foreach ((array)($rec['unavailableDates'] ?? []) as $u) $recOff[(string)($u['date'] ?? '')] = true;
                    for ($i = 0; $i < self::OPEN_DAYS; $i++) {
                        $day = $today->modify('+' . $i . ' day');
                        $ds = $day->format('Y-m-d');
                        if (($start !== '' && $ds < $start) || ($end !== '' && $ds > $end)) continue;
                        if (!in_array(strtoupper($day->format('l')), $days, true) || isset($recOff[$ds])) continue;
                        if ($timed) {
                            foreach ($timed as $te) {
                                $off = false;
                                foreach ((array)($te['unavailableDates'] ?? []) as $u) if (($u['date'] ?? '') === $ds) $off = true;
                                $tm = substr((string)($te['startTime'] ?? ''), 0, 5);
                                if ($off || !preg_match('/^\d\d:\d\d$/', $tm)) continue;
                                $open[$ds][$tm] = true;
                                $allTimes[$tm] = true;
                            }
                        } else {
                            $open[$ds] = $open[$ds] ?? [];
                        }
                    }
                }
            }
        }
        ksort($open);
        ksort($allTimes);
        $dates = [];
        foreach ($open as $ds => $times) { $t = array_keys($times); sort($t); $dates[] = ['date' => $ds, 'times' => $t]; }
        $cur = strtoupper((string)($raw['currency'] ?? 'INR'));
        $rate = $cur === 'INR' ? 1.0 : self::rateToInr($cur);
        if ($rate <= 0) return self::err('Prices could not be converted.', 502);
        foreach ($bands as $b => $pr) $bands[$b] = round($pr * $rate);
        $order = ['ADULT' => 1, 'SENIOR' => 2, 'YOUTH' => 3, 'CHILD' => 4, 'INFANT' => 5, 'TRAVELER' => 0];
        uksort($bands, function ($a, $b) use ($order) { return ($order[$a] ?? 9) <=> ($order[$b] ?? 9); });
        $prices = [];
        foreach ($bands as $b => $pr) $prices[] = ['band' => ucfirst(strtolower($b === 'TRAVELER' ? 'Per person' : $b)), 'price' => $pr];
        // Show the price table only when it agrees with Viator's 'from' price (some tours add fees we cannot see).
        $from = round((float)($raw['summary']['fromPrice'] ?? 0) * $rate);
        if ($prices && $from > 0 && abs($prices[0]['price'] - $from) > $from * 0.02) $prices = [];
        $weekOrder = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
        $wd = array_values(array_filter($weekOrder, function ($d) use ($weekdays) { return isset($weekdays[$d]); }));
        return self::ok(['schedule' => [
            'from' => round((float)($raw['summary']['fromPrice'] ?? 0) * $rate),
            'currency' => 'INR',
            'dates' => $dates,
            'times' => array_keys($allTimes),
            'days' => count($wd) === 7 ? ['Every day'] : array_map(function ($d) { return ucfirst(strtolower(substr($d, 0, 3))); }, $wd),
            'prices' => $prices,
        ]]);
    }

    /** [from, to] when both are real dates, from today on, up to 31 days apart; else null. */
    private static function range(string $a, string $b): ?array
    {
        $re = '/^\d{4}-\d{2}-\d{2}$/';
        if (!preg_match($re, $a)) return null;
        if (!preg_match($re, $b) || $b < $a) $b = $a;
        $today = (new DateTimeImmutable('today', new DateTimeZone('Asia/Kolkata')))->format('Y-m-d');
        if ($b < $today) return null;
        if ($a < $today) $a = $today;
        $span = (strtotime($b) - strtotime($a)) / 86400;
        if ($span > 31) $b = date('Y-m-d', strtotime($a . ' +31 days'));
        return [$a, $b];
    }

    /**
     * Every Goa tour's open days for the next OPEN_AHEAD days: [productCode => ['2027-02-22', ...]].
     * Viator schedules, fetched 20 at a time and kept 12 hours (one call per tour, about 250 in all).
     */
    private static function allOpenDates(): array
    {
        $file = self::cachePath('open_all');
        $c = self::cached($file, self::OPEN_ALL_SECONDS);
        if ($c !== null) return $c;
        $all = self::goaTours();
        $ids = !empty($all['success']) ? array_column($all['tours'], 'id') : [];
        $out = [];
        $need = [];
        foreach ($ids as $id) {
            $raw = self::cached(self::cachePath('sched_' . $id), self::OPEN_ALL_SECONDS);
            if ($raw !== null) $out[$id] = self::openDates($raw);
            else $need[] = $id;
        }
        $t0 = microtime(true);
        $done = true;
        foreach (array_chunk($need, 20) as $chunk) {
            if (microtime(true) - $t0 > 15) { $done = false; break; } // the rest on the next search, so nobody waits long
            $paths = array_map(function ($id) { return '/availability/schedules/' . $id; }, $chunk);
            foreach (self::callMany($paths, [], 30, 'GET') as $k => $res) {
                if (empty($res['success'])) continue; // unknown: the list keeps it with "check dates"
                $raw = (array)$res['json'];
                self::store(self::cachePath('sched_' . $chunk[$k]), $raw);
                $out[$chunk[$k]] = self::openDates($raw);
            }
        }
        if ($out) self::store($file, $out);
        if (!$done) @touch($file, time() - self::OPEN_ALL_SECONDS + 30);                     // not finished: carry on in 30 s
        elseif ($need && count($out) < count($ids) * 0.9) @touch($file, time() - self::OPEN_ALL_SECONDS + 1800); // many failed: again in 30 min
        return $out;
    }

    /** Open days in a schedule from today for OPEN_AHEAD days (the same rules as the tour page). */
    private static function openDates(array $raw): array
    {
        $today = new DateTimeImmutable('today', new DateTimeZone('Asia/Kolkata'));
        $open = [];
        foreach ((array)($raw['bookableItems'] ?? []) as $bi) {
            foreach ((array)($bi['seasons'] ?? []) as $season) {
                $start = (string)($season['startDate'] ?? '');
                $end = (string)($season['endDate'] ?? '');
                foreach ((array)($season['pricingRecords'] ?? []) as $rec) {
                    $days = array_map('strtoupper', (array)($rec['daysOfWeek'] ?? []));
                    $recOff = [];
                    foreach ((array)($rec['unavailableDates'] ?? []) as $u) $recOff[(string)($u['date'] ?? '')] = true;
                    $timed = (array)($rec['timedEntries'] ?? []);
                    for ($i = 0; $i < self::OPEN_AHEAD; $i++) {
                        $day = $today->modify('+' . $i . ' day');
                        $ds = $day->format('Y-m-d');
                        if (isset($open[$ds]) || ($start !== '' && $ds < $start) || ($end !== '' && $ds > $end)) continue;
                        if (!in_array(strtoupper($day->format('l')), $days, true) || isset($recOff[$ds])) continue;
                        if ($timed) {
                            $any = false;
                            foreach ($timed as $te) {
                                $off = false;
                                foreach ((array)($te['unavailableDates'] ?? []) as $u) if (($u['date'] ?? '') === $ds) $off = true;
                                if (!$off) { $any = true; break; }
                            }
                            if (!$any) continue;
                        }
                        $open[$ds] = true;
                    }
                }
            }
        }
        ksort($open);
        return array_keys($open);
    }

    /** Viator's own rate from a currency to INR (what Viator charges in INR), cached 12 hours. 0 = unknown. */
    private static function rateToInr(string $cur): float
    {
        if (!preg_match('/^[A-Z]{3}$/', $cur)) return 0.0;
        $file = self::cachePath('rate_' . $cur);
        $c = self::cached($file, 43200);
        if ($c === null) {
            $res = self::call('POST', '/exchange-rates', ['sourceCurrencies' => [$cur], 'targetCurrencies' => ['INR']], 20);
            $rate = 0.0;
            foreach ((array)($res['json']['rates'] ?? []) as $r) {
                if (($r['sourceCurrency'] ?? '') === $cur && ($r['targetCurrency'] ?? '') === 'INR') $rate = (float)($r['rate'] ?? 0);
            }
            if ($rate <= 0) return 0.0;
            $c = ['rate' => $rate];
            self::store($file, $c);
        }
        return (float)$c['rate'];
    }

    // ── shared data: tag names, Goa places ─────────────────────────────────

    /** Tag id -> [name, isCategory]. A tag is a real category when it has a parent or is the parent of one
     *  (Viator's internal tags like "Zombie" or "Top Product" are neither). Duration tags are left out. */
    private static function tags(): array
    {
        static $mem = null;
        if ($mem !== null) return $mem;
        $file = self::cachePath('tags');
        $c = self::cached($file, self::META_CACHE_SECONDS);
        if ($c === null) {
            $res = self::call('GET', '/products/tags', null, 40);
            if (empty($res['success'])) { $old = self::cached($file, 60 * 86400); return $mem = (array)$old; }
            $name = []; $parents = []; $isParent = [];
            foreach ((array)($res['json']['tags'] ?? []) as $t) {
                $id = (int)($t['tagId'] ?? 0);
                if (!$id) continue;
                $name[$id] = self::text($t['allNamesByLocale']['en'] ?? '');
                $parents[$id] = array_map('intval', (array)($t['parentTagIds'] ?? []));
                foreach ($parents[$id] as $pid) $isParent[$pid] = true;
            }
            $durationRoot = array_search('Tours by Duration', $name, true);
            $c = [];
            foreach ($name as $id => $n) {
                if ($n === '') continue;
                $cat = (!empty($parents[$id]) || isset($isParent[$id])) && !in_array($durationRoot, $parents[$id], true) && $id !== $durationRoot;
                $c[$id] = [$n, $cat];
            }
            self::store($file, $c);
        }
        return $mem = $c;
    }

    // ── attractions, smart search, places ─────────────────────────────────

    /** Goa attractions (Dudhsagar Falls, Basilica of Bom Jesus, Fort Aguada...) with photo, rating and how many of our tours go there. */
    public static function attractions(): array
    {
        $list = self::attractionList();
        if (!$list) return self::err('Could not load Goa attractions right now.', 502);
        return self::ok(['attractions' => array_map(function ($a) { unset($a['codes']); return $a; }, $list)]);
    }

    private static function attraction(int $id): ?array
    {
        foreach (self::attractionList() as $a) if ($a['id'] === $id) return $a;
        return null;
    }

    /** All Goa attractions from Viator (cached a week), each with the codes of the Goa tours that visit it. */
    private static function attractionList(): array
    {
        static $mem = null;
        if ($mem !== null) return $mem;
        $file = self::cachePath('attr');
        $c = self::cached($file, self::ATTR_CACHE_SECONDS);
        if ($c === null) {
            $res = self::call('POST', '/attractions/search', ['destinationId' => (int)self::GOA, 'sorting' => ['sort' => 'REVIEW_AVG_RATING'], 'pagination' => ['start' => 1, 'count' => 30]], 30);
            if (empty($res['success'])) { $old = self::cached($file, 60 * 86400); return $mem = (array)$old; }
            $c = [];
            foreach ((array)($res['json']['attractions'] ?? []) as $a) {
                if (!is_array($a)) continue;
                $id = (int)($a['attractionId'] ?? 0);
                $full = self::text($a['name'] ?? '');
                if (!$id || $full === '') continue;
                $photo = '';
                foreach ((array)($a['images'] ?? []) as $img) {
                    $u = (string)($img['url'] ?? '');
                    if (preg_match('#^https://[A-Za-z0-9.-]+/[^\s"\'<>]*$#', $u)) { $photo = preg_replace('/([?&])w=\d+/', '${1}w=1000', $u); break; }
                }
                $lat = isset($a['center']['latitude']) ? (float)$a['center']['latitude'] : null;
                $lng = isset($a['center']['longitude']) ? (float)$a['center']['longitude'] : null;
                $name = trim((string)preg_replace('/\s*\([^)]*\)\s*$/u', '', $full)) ?: $full; // "Old Goa (Goa Velha)" -> "Old Goa"
                $c[] = [
                    'id' => $id,
                    'name' => $name,
                    'full_name' => $full,
                    'photo' => $photo,
                    'rating' => round((float)($a['reviews']['combinedAverageRating'] ?? 0), 1),
                    'reviews' => (int)($a['reviews']['totalReviews'] ?? 0),
                    'free' => !empty($a['freeAttraction']),
                    'city' => self::text($a['address']['city'] ?? ''),
                    'lat' => $lat,
                    'lng' => $lng,
                    'map' => $lat !== null && $lng !== null ? 'https://www.google.com/maps/search/?api=1&query=' . rawurlencode($lat . ',' . $lng) : '',
                    'codes' => array_values(array_map('strval', (array)($a['productCodes'] ?? []))),
                ];
            }
            if ($c) self::store($file, $c);
        }
        // How many of our Goa tours go there (Viator lists a few that are not in the Goa list).
        $all = self::goaTours();
        $ids = [];
        foreach ((array)($all['tours'] ?? []) as $t) $ids[$t['id']] = $t;
        $out = [];
        foreach ($c as $a) {
            $a['codes'] = array_values(array_filter($a['codes'], function ($x) use ($ids) { return isset($ids[$x]); }));
            $a['count'] = count($a['codes']);
            if (!$a['count']) continue;
            if ($a['photo'] === '') foreach ($a['codes'] as $code) if (!empty($ids[$code]['photos'][0])) { $a['photo'] = $ids[$code]['photos'][0]; break; }
            $out[] = $a;
        }
        usort($out, function ($x, $y) { return [$y['count'], $y['reviews']] <=> [$x['count'], $x['reviews']]; });
        return $mem = $out;
    }

    /**
     * Live suggestions while a customer types in the Experience box: Viator's smart search plus our own
     * word match, the attractions that fit, and a spelling fix ("doodhsagar" -> "Dudhsagar").
     */
    public static function suggest(string $q): array
    {
        $q = mb_substr(trim((string)preg_replace('/\s+/u', ' ', $q)), 0, 80);
        $none = ['tours' => [], 'attractions' => [], 'total' => 0, 'fixed' => ''];
        if (mb_strlen($q) < 3) return self::ok($none);
        $all = self::goaTours();
        if (empty($all['success'])) return $all;
        $byId = [];
        foreach ($all['tours'] as $t) $byId[$t['id']] = $t;
        $low = mb_strtolower($q);
        $words = array_values(array_filter(explode(' ', $low), function ($w) { return mb_strlen($w) >= 2; }));

        $attrs = self::attractionList();
        [$fixedWords, $changed] = self::spellFix($words, $all['tours'], $attrs);
        $fixed = $changed ? implode(' ', $fixedWords) : '';
        $fixedLow = array_map('mb_strtolower', $fixedWords);

        // Tours: Viator's smart order first, then our own word match (also with the fixed spelling), most reviewed first.
        $ids = [];
        foreach ((array)self::freetext($q) as $c) if (isset($byId[$c])) $ids[$c] = true;
        $mine = array_values(array_filter($all['tours'], function ($t) use ($words, $fixedLow, $changed) {
            return self::wordsMatch($t, $words) || ($changed && self::wordsMatch($t, $fixedLow));
        }));
        usort($mine, function ($a, $b) { return $b['reviews'] <=> $a['reviews']; });
        foreach ($mine as $t) $ids[$t['id']] = true;
        $tours = [];
        foreach (array_slice(array_keys($ids), 0, 5) as $id) {
            $t = $byId[$id];
            $tours[] = ['id' => $t['id'], 'title' => $t['title'], 'photo' => $t['photos'][0] ?? '', 'price' => $t['price'], 'rating' => $t['rating'], 'reviews' => $t['reviews'], 'duration' => $t['duration']];
        }

        // Attractions whose name has the words (or the fixed spelling).
        $outA = [];
        foreach ($attrs as $a) {
            $name = mb_strtolower($a['full_name']);
            $hit = true;
            foreach ($words as $i => $w) if (mb_strpos($name, $w) === false && mb_strpos($name, $fixedLow[$i] ?? $w) === false) { $hit = false; break; }
            if ($hit) $outA[] = ['id' => $a['id'], 'name' => $a['name'], 'photo' => $a['photo'], 'count' => $a['count']];
            if (count($outA) >= 3) break;
        }
        return self::ok(['tours' => $tours, 'attractions' => $outA, 'total' => count($ids), 'fixed' => $fixed]);
    }

    /** Each typed word, or the closest word from our tour titles and attraction names when it looks misspelt. [words, changed] */
    private static function spellFix(array $words, array $tours, array $attrs): array
    {
        $vocab = [];
        $add = function (string $text) use (&$vocab) {
            foreach (preg_split('/[^\p{L}]+/u', $text) as $w) {
                if (mb_strlen($w) < 4) continue;
                $k = mb_strtolower($w);
                if (!isset($vocab[$k])) $vocab[$k] = ['word' => $w, 'n' => 0];
                $vocab[$k]['n']++;
            }
        };
        foreach ($tours as $t) $add($t['title']);
        foreach ($attrs as $a) $add($a['name']);
        $fixedWords = [];
        $changed = false;
        foreach ($words as $w) {
            if (mb_strlen($w) < 4 || isset($vocab[$w]) || !preg_match('/^[a-z]+$/', $w)) { $fixedWords[] = $w; continue; }
            $best = null;
            $limit = max(1, intdiv(strlen($w), 3));
            foreach ($vocab as $k => $v) {
                if (!preg_match('/^[a-z]+$/', $k) || abs(strlen($k) - strlen($w)) > $limit) continue;
                $d = levenshtein($w, $k);
                if ($d <= $limit && ($best === null || [$d, -$v['n']] < [$best[0], -$best[2]])) $best = [$d, $v['word'], $v['n']];
            }
            if ($best) { $fixedWords[] = $best[1]; $changed = true; } else $fixedWords[] = $w;
        }
        return [$fixedWords, $changed];
    }

    /** Viator's smart search in Goa: tour codes for the words (finds "dudsagar" too). null when Viator does not answer. */
    private static function freetext(string $q): ?array
    {
        $file = self::cachePath('ft_' . md5(mb_strtolower($q)));
        $c = self::cached($file, self::FREETEXT_CACHE_SECONDS);
        if ($c !== null) return $c;
        $res = self::call('POST', '/search/freetext', [
            'searchTerm' => $q,
            'productFiltering' => ['destination' => self::GOA],
            'searchTypes' => [['searchType' => 'PRODUCTS', 'pagination' => ['start' => 1, 'count' => 50]]],
            'currency' => 'INR',
        ], 15);
        if (empty($res['success'])) return null;
        $codes = [];
        foreach ((array)($res['json']['products']['results'] ?? []) as $r) {
            $code = is_array($r) ? (string)($r['productCode'] ?? '') : '';
            if ($code !== '') $codes[] = $code;
        }
        self::store($file, $codes);
        return $codes;
    }

    /** Every word is in the tour's title, area, categories or summary (same rule as the list's own search). */
    private static function wordsMatch(array $t, array $words): bool
    {
        if (!$words) return false;
        $hay = mb_strtolower($t['title'] . ' ' . $t['area'] . ' ' . implode(' ', array_column($t['categories'], 'name')) . ' ' . $t['summary']);
        foreach ($words as $w) if (mb_strpos($hay, $w) === false) return false;
        return true;
    }

    /** [[ref, description]] of a tour's start or end points. */
    private static function refList(array $points): array
    {
        $out = [];
        foreach ($points as $x) {
            if (!is_array($x)) continue;
            $out[] = [(string)($x['location']['ref'] ?? ''), self::plain((string)($x['description'] ?? ''), 300)];
        }
        return $out;
    }

    /**
     * Names, addresses and map links for a tour's start / end points, pick-up places and itinerary stops
     * (one POST /locations/bulk per tour, cached a week). Some places only have a Google place id: they get a
     * Google Maps link with the supplier's own words as the name.
     */
    private static function tourPlaces(string $id, array $refs, array $itin): array
    {
        $isLoc = function ($r) { return is_string($r) && strpos($r, 'LOC-') === 0; };
        $want = [];
        foreach (['start', 'end'] as $k) foreach ((array)($refs[$k] ?? []) as $r) if ($isLoc($r[0] ?? '')) $want[$r[0]] = true;
        foreach ($itin as $day) foreach ((array)($day['items'] ?? []) as $it) if ($isLoc($it['loc'] ?? '')) $want[$it['loc']] = true;
        foreach ((array)($refs['pickup'] ?? []) as $r) if ($isLoc($r)) $want[$r] = true;
        $want = array_slice(array_keys($want), 0, 500);

        $map = [];
        if ($want) {
            $file = self::cachePath('loc_' . $id);
            $map = self::cached($file, self::LOC_CACHE_SECONDS);
            if ($map === null) {
                $map = [];
                $res = self::call('POST', '/locations/bulk', ['locations' => $want], 20);
                if (!empty($res['success'])) {
                    foreach ((array)($res['json']['locations'] ?? []) as $l) {
                        $ref = is_array($l) ? (string)($l['reference'] ?? '') : '';
                        if ($ref === '') continue;
                        $a = (array)($l['address'] ?? []);
                        $parts = [];
                        foreach (['street', 'administrativeArea', 'state', 'postcode'] as $k) {
                            $v = self::text($a[$k] ?? '');
                            if ($v !== '' && !in_array($v, $parts, true)) $parts[] = trim($v, ', ');
                        }
                        $gid = (string)($l['providerReference'] ?? '');
                        $map[$ref] = [
                            'name' => mb_substr(self::text($l['name'] ?? ''), 0, 160),
                            'address' => mb_substr((string)preg_replace('/\s*,(\s*,)+/', ',', implode(', ', $parts)), 0, 220),
                            'lat' => isset($l['center']['latitude']) ? (float)$l['center']['latitude'] : null,
                            'lng' => isset($l['center']['longitude']) ? (float)$l['center']['longitude'] : null,
                            'gid' => ($l['provider'] ?? '') === 'GOOGLE' && preg_match('/^[A-Za-z0-9_-]{10,300}$/', $gid) ? $gid : '',
                        ];
                    }
                    self::store($file, $map);
                }
            }
        }

        $place = function (string $ref, string $words) use ($map) {
            $l = $map[$ref] ?? null;
            $name = $l && $l['name'] !== '' ? $l['name'] : $words;
            if ($name === '') return null;
            $lat = $l['lat'] ?? null;
            $lng = $l['lng'] ?? null;
            $url = '';
            if ($lat !== null && $lng !== null) $url = 'https://www.google.com/maps/search/?api=1&query=' . rawurlencode($lat . ',' . $lng);
            elseif ($l && $l['gid'] !== '') $url = 'https://www.google.com/maps/search/?api=1&query=' . rawurlencode(mb_substr($name, 0, 120)) . '&query_place_id=' . rawurlencode($l['gid']);
            return [
                'ref' => substr(md5($ref !== '' ? $ref : $name), 0, 10),
                'name' => mb_substr($name, 0, 160),
                'address' => (string)($l['address'] ?? ''),
                'note' => $l && $l['name'] !== '' && $words !== '' && strcasecmp($words, $l['name']) !== 0 ? $words : '',
                'lat' => $lat,
                'lng' => $lng,
                'map' => $url,
            ];
        };

        $start = array_values(array_filter(array_map(function ($r) use ($place) { return $place((string)$r[0], (string)$r[1]); }, (array)($refs['start'] ?? []))));
        $end = array_values(array_filter(array_map(function ($r) use ($place) { return $place((string)$r[0], (string)$r[1]); }, (array)($refs['end'] ?? []))));
        $sameEnd = $start && $end && count($end) === 1 && $end[0]['ref'] === $start[0]['ref'];

        $pick = [];
        foreach ((array)($refs['pickup'] ?? []) as $r) {
            if (!$isLoc($r) || empty($map[$r]['name'])) continue;
            $pick[$map[$r]['name']] = ['name' => $map[$r]['name'], 'area' => $map[$r]['address']];
        }
        ksort($pick, SORT_NATURAL | SORT_FLAG_CASE);
        $type = ['PICKUP_EVERYONE' => 'everyone', 'PICKUP_AND_MEET_AT_START_POINT' => 'choice', 'MEET_EVERYONE_AT_START_POINT' => 'none'][(string)($refs['pickup_type'] ?? '')] ?? '';

        $stops = [];
        foreach ($itin as $di => $day) {
            foreach ((array)($day['items'] ?? []) as $ii => $it) {
                $ref = (string)($it['loc'] ?? '');
                unset($itin[$di]['items'][$ii]['loc']);
                if (!$isLoc($ref) || !isset($map[$ref])) continue;
                $p = $place($ref, preg_match('/^Stop \d+$/', (string)$it['title']) ? '' : (string)$it['title']);
                if (!$p) continue;
                if (preg_match('/^Stop \d+$/', (string)$it['title'])) $itin[$di]['items'][$ii]['title'] = $p['name'];
                $itin[$di]['items'][$ii]['map'] = $p['map'];
                if ($p['lat'] !== null) $stops[] = ['name' => $p['name'], 'lat' => $p['lat'], 'lng' => $p['lng']];
            }
        }

        return [
            'places' => [
                'start' => $start,
                'end' => $sameEnd ? [] : $end,
                'same_end' => $sameEnd,
                'pickup' => ['type' => $type, 'custom' => !empty($refs['pickup_custom']), 'count' => count($pick), 'list' => array_slice(array_values($pick), 0, 500)],
                'stops' => $stops,
            ],
            'itinerary' => $itin,
        ];
    }

    /** Viator destination id -> short name, for Goa and the places inside it. */
    private static function goaPlaces(): array
    {
        static $mem = null;
        if ($mem !== null) return $mem;
        $file = self::cachePath('places');
        $c = self::cached($file, self::META_CACHE_SECONDS);
        if ($c === null) {
            $res = self::call('GET', '/destinations', null, 60);
            if (empty($res['success'])) { $old = self::cached($file, 60 * 86400); return $mem = $old ?: [self::GOA => 'Goa']; }
            $kids = [];
            $names = [];
            foreach ((array)($res['json']['destinations'] ?? []) as $d) {
                $id = (string)($d['destinationId'] ?? '');
                $names[$id] = self::text($d['name'] ?? '');
                $kids[(string)($d['parentDestinationId'] ?? '')][] = $id;
            }
            $c = [self::GOA => 'Goa'];
            $queue = [self::GOA];
            while ($queue) {
                $p = array_shift($queue);
                foreach ($kids[$p] ?? [] as $k) {
                    if (isset($c[$k])) continue;
                    $c[$k] = trim(preg_replace('/\s+District$/i', '', $names[$k] ?? ''));
                    $queue[] = $k;
                }
            }
            self::store($file, $c);
        }
        return $mem = $c;
    }

    private static function categories(array $ids, array $tags): array
    {
        $out = [];
        foreach ($ids as $id) {
            $id = (int)$id;
            if (!empty($tags[$id][1])) $out[] = ['id' => $id, 'name' => (string)$tags[$id][0]];
            if (count($out) >= 4) break;
        }
        return $out;
    }

    /** The tour's main destination is Goa or a place inside Goa. */
    private static function inGoa(array $dest, array $places): bool
    {
        $main = '';
        foreach ($dest as $d) if (!empty($d['primary'])) $main = (string)($d['ref'] ?? '');
        if ($main === '' && $dest) $main = (string)($dest[0]['ref'] ?? '');
        return $main !== '' && isset($places[$main]);
    }

    private static function area(array $dest, array $places): string
    {
        $best = '';
        foreach ($dest as $d) {
            $ref = (string)($d['ref'] ?? '');
            if (!isset($places[$ref])) continue;
            if (!empty($d['primary']) || $best === '') $best = $places[$ref];
        }
        return $best;
    }

    // ── small helpers ──────────────────────────────────────────────────────

    private static function badges(array $flags): array
    {
        $map = ['SPECIAL_OFFER' => 'Special offer', 'LIKELY_TO_SELL_OUT' => 'Likely to sell out', 'SKIP_THE_LINE' => 'Skip the line',
            'PRIVATE_TOUR' => 'Private tour', 'NEW_ON_VIATOR' => 'New'];
        $out = [];
        foreach ($map as $f => $label) if (in_array($f, $flags, true)) $out[] = $label;
        return array_slice($out, 0, 3);
    }

    /** Viator's own link (with our affiliate id), https on viator.com only. */
    private static function bookUrl(string $u): string
    {
        return preg_match('#^https://[a-z0-9.-]*viator\.com/[^\s"\'<>]*$#i', $u) ? $u : '';
    }

    /** Image urls: the cover first, the variant closest to $width. */
    private static function photos(array $images, int $max, int $width): array
    {
        usort($images, function ($a, $b) { return (int)!empty($b['isCover']) <=> (int)!empty($a['isCover']); });
        $out = [];
        foreach ($images as $img) {
            $best = null;
            foreach ((array)($img['variants'] ?? []) as $v) {
                $w = (int)($v['width'] ?? 0);
                if ($w < 300 && $width >= 300) continue;
                if ($best === null || abs($w - $width) < abs((int)$best['width'] - $width)) $best = $v;
            }
            $u = $best ? (string)($best['url'] ?? '') : '';
            if (preg_match('#^https://[A-Za-z0-9.-]+/[^\s"\'<>]*$#', $u) && !in_array($u, $out, true)) $out[] = $u;
            if (count($out) >= $max) break;
        }
        return $out;
    }

    /** [minutes, "2 hr 30 min" / "6 hr – 7 hr" / "3 days"] from Viator's duration. */
    private static function duration(array $d): array
    {
        if (!empty($d['fixedDurationInMinutes'])) { $m = (int)$d['fixedDurationInMinutes']; return [$m, self::minutesText($m)]; }
        $a = (int)($d['variableDurationFromMinutes'] ?? 0);
        $b = (int)($d['variableDurationToMinutes'] ?? 0);
        if ($a && $b && $b !== $a) return [$a, self::minutesText($a) . ' – ' . self::minutesText($b)];
        if ($a || $b) { $m = $a ?: $b; return [$m, self::minutesText($m)]; }
        if (!empty($d['unstructuredDuration'])) return [0, self::text($d['unstructuredDuration'])];
        return [0, ''];
    }

    private static function minutesText(int $x): string
    {
        if ($x >= 1440 && $x % 1440 === 0) return ($x / 1440) . ' day' . ($x > 1440 ? 's' : '');
        if ($x >= 60) { $h = intdiv($x, 60); $r = $x % 60; return $h . ' hr' . ($r ? ' ' . $r . ' min' : ''); }
        return $x . ' min';
    }

    private static function langName(string $code): string
    {
        $c = strtolower(substr($code, 0, 2));
        $names = ['en' => 'English', 'hi' => 'Hindi', 'ru' => 'Russian', 'de' => 'German', 'fr' => 'French', 'es' => 'Spanish', 'it' => 'Italian',
            'pt' => 'Portuguese', 'he' => 'Hebrew', 'ja' => 'Japanese', 'zh' => 'Chinese', 'ar' => 'Arabic', 'nl' => 'Dutch', 'ko' => 'Korean', 'mr' => 'Marathi', 'kn' => 'Kannada'];
        return $names[$c] ?? '';
    }

    /** Inclusions / exclusions / additional info -> plain lines. */
    private static function items(array $list, int $max): array
    {
        $out = [];
        foreach ($list as $x) {
            if (!is_array($x)) continue;
            $t = self::text($x['otherDescription'] ?? ($x['description'] ?? ''));
            if ($t === '') $t = self::text($x['typeDescription'] ?? '');
            if ($t === '' || strcasecmp($t, 'Other') === 0 || in_array($t, $out, true)) continue;
            $out[] = mb_substr($t, 0, 300);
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

    // ── HTTP ───────────────────────────────────────────────────────────────

    private static function handle(string $method, string $path, ?array $body, int $timeout)
    {
        $ch = curl_init(self::base() . $path);
        $opts = [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_ENCODING => '', CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => ['exp-api-key: ' . self::key(), 'Accept: application/json;version=2.0', 'Accept-Language: en-US', 'Content-Type: application/json'],
        ];
        if ($body !== null) $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE);
        if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
            $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        curl_setopt_array($ch, $opts);
        return $ch;
    }

    private static function result($ch, $raw, string $what): array
    {
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $errNo = curl_errno($ch);
        if ($raw === false || $raw === null || $errNo || $status === 0) {
            error_log('WOWGOA Viator: curl error ' . $errNo . ' on ' . $what);
            return self::err('Could not reach the tours service. Please try again.', 502);
        }
        $json = json_decode((string)$raw, true);
        if ($status === 429) return self::err('Too many requests right now. Please wait a minute.', 429) + ['api_status' => 429];
        if ($status >= 400 || !is_array($json)) {
            $code = is_array($json) ? (string)($json['code'] ?? '') : '';
            error_log('WOWGOA Viator: HTTP ' . $status . ' ' . $code . ' on ' . $what);
            return self::err('The tours service did not answer correctly. Please try again.', $status === 404 ? 404 : 502)
                + ['api_status' => $status, 'api_code' => $code];
        }
        return ['success' => true, 'json' => $json];
    }

    private static function call(string $method, string $path, ?array $body, int $timeout): array
    {
        if (!function_exists('curl_init')) return self::err('PHP curl extension is required.', 500);
        $ch = self::handle($method, $path, $body, $timeout);
        $raw = curl_exec($ch);
        $res = self::result($ch, $raw, $method . ' ' . preg_replace('#\d+P\d+#', 'CODE', $path));
        unset($ch);
        return $res;
    }

    /** Several POSTs to the same path at once (the Goa list pages). */
    /** Several calls at once: POST each body to $path, or (method GET) GET each path in $path (an array). */
    private static function callMany($path, array $bodies, int $timeout, string $method = 'POST'): array
    {
        $jobs = $method === 'GET' ? array_map(function ($p) { return [$p, null]; }, (array)$path) : array_map(function ($b) use ($path) { return [$path, $b]; }, $bodies);
        if (!$jobs) return [];
        $mh = curl_multi_init();
        $hs = [];
        foreach ($jobs as [$p, $b]) { $ch = self::handle($method, $p, $b, $timeout); curl_multi_add_handle($mh, $ch); $hs[] = $ch; }
        do {
            $st = curl_multi_exec($mh, $running);
            if ($running && curl_multi_select($mh, 1.0) === -1) usleep(20000);
        } while ($running && $st === CURLM_OK);
        $out = [];
        foreach ($hs as $ch) {
            $out[] = self::result($ch, curl_multi_getcontent($ch), $method . ' ' . ($method === 'GET' ? '/availability/schedules (many)' : $path . ' (page)'));
            curl_multi_remove_handle($mh, $ch);
        }
        curl_multi_close($mh);
        return $out;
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
