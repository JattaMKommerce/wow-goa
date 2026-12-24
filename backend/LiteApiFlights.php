<?php
/**
 * LiteApiFlights.php
 * Nuitee (LiteAPI) flights: airport search, flight search, price check (verify), and
 * booking = prebook (passengers) + book, and cancel. Same key as the hotels (LITEAPI_KEY).
 *
 * Booking follows LiteApiService::bookingAllowed(): TEST key only, unless LITEAPI_LIVE_BOOKING=on,
 * because a live Nuitee booking charges WOW GOA's card on file at once.
 * Passengers: adults (12+), children (2-11) and infants (under 2, on an adult's lap).
 * Extras: after the prebook, checked bags and seats can be attached (they are added to the price).
 */
require_once __DIR__ . '/LiteApiService.php';
require_once __DIR__ . '/ExchangeRateService.php';

final class LiteApiFlights
{
    const SEARCH_CACHE_SECONDS = 300;   // offers expire after ~30 minutes
    const AIRPORT_CACHE_SECONDS = 604800;
    const MAX_JOURNEYS = 80;
    const MAX_ADULTS = 6;
    const MAX_LEGS = 4;          // multi-city: up to 4 flights in one booking
    const MAX_CHILDREN = 6;
    const PAX_TYPES = ['ADT' => 0, 'CHD' => 1, 'INF' => 2];
    const CABINS = ['ECONOMY', 'PREMIUM_ECONOMY', 'BUSINESS', 'FIRST'];
    const GOA_AIRPORTS = ['GOI', 'GOX'];   // Dabolim, Mopa: every flight must start or end here

    // ── airports ───────────────────────────────────────────────────────────

    public static function airports(string $q): array
    {
        $q = trim(preg_replace('/[^\p{L}\p{N} .-]/u', '', $q));
        if (mb_strlen($q) < 2) return self::ok(['airports' => []]);
        $q = mb_substr($q, 0, 40);
        $file = self::cachePath('airports_' . md5(mb_strtolower($q)));
        $rows = self::cached($file, self::AIRPORT_CACHE_SECONDS);
        if ($rows === null) {
            $res = LiteApiService::apiCall('GET', '/data/flights/airports/?' . http_build_query(['q' => $q]), null, 20);
            if (empty($res['success'])) return $res;
            $rows = (array)($res['json']['data'][0]['airports'] ?? []);
            self::store($file, $rows);
        }
        $out = []; $seen = [];
        foreach ($rows as $a) {
            $iata = strtoupper(self::text($a['iata'] ?? ''));
            if (!preg_match('/^[A-Z]{3}$/', $iata)) continue;
            $name = self::text($a['name'] ?? '');
            $key = $iata . '|' . $name;
            if (isset($seen[$key])) continue;
            $seen[$key] = true;
            $out[] = ['iata' => $iata, 'name' => $name, 'city' => self::text($a['city'] ?? ''), 'country' => strtoupper(self::text($a['country'] ?? ''))];
            if (count($out) >= 10) break;
        }
        // Indian airports first for an Indian site.
        usort($out, function ($a, $b) { return ($b['country'] === 'IN') <=> ($a['country'] === 'IN'); });
        return self::ok(['airports' => $out]);
    }

    // ── search ─────────────────────────────────────────────────────────────

    public static function search(string $from, string $to, string $date, string $returnDate, int $adults, string $cabin,
        array $childAges = [], array $infantAges = [], array $multiLegs = []): array
    {
        // Multi-city: 2-4 legs in travel order ({from, to, date} each). Replaces from/to/date/returnDate.
        $legReq = [];
        if ($multiLegs) {
            if (count($multiLegs) < 2 || count($multiLegs) > self::MAX_LEGS) return self::err('Multi-city needs 2 to ' . self::MAX_LEGS . ' flights.', 400);
            $prev = '';
            foreach (array_values($multiLegs) as $i => $l) {
                $lf = strtoupper(trim((string)($l['from'] ?? ''))); $lt = strtoupper(trim((string)($l['to'] ?? ''))); $ld = trim((string)($l['date'] ?? ''));
                $n = $i + 1;
                if (!preg_match('/^[A-Z]{3}$/', $lf) || !preg_match('/^[A-Z]{3}$/', $lt)) return self::err("Flight $n: choose the From and To airports.", 400);
                if ($lf === $lt) return self::err("Flight $n: From and To must be different.", 400);
                if ($bad = self::validDate($ld, "Flight $n")) return $bad;
                if ($prev !== '' && $ld < $prev) return self::err("Flight $n must be on or after the date of flight $i.", 400);
                $prev = $ld;
                $legReq[] = ['from' => $lf, 'to' => $lt, 'date' => $ld];
            }
            $touchesGoa = false;
            foreach ($legReq as $l) if (in_array($l['from'], self::GOA_AIRPORTS, true) || in_array($l['to'], self::GOA_AIRPORTS, true)) $touchesGoa = true;
            if (!$touchesGoa) return self::err('We only offer flights to or from Goa: at least one flight must start or end in Goa (GOI Dabolim or GOX Mopa).', 400);
            $from = $legReq[0]['from']; $to = $legReq[count($legReq) - 1]['to'];
            $date = $legReq[0]['date']; $returnDate = '';
        }
        $from = strtoupper(trim($from)); $to = strtoupper(trim($to));
        if (!preg_match('/^[A-Z]{3}$/', $from) || !preg_match('/^[A-Z]{3}$/', $to)) return self::err('Choose the From and To airports.', 400);
        if (!$legReq && $from === $to) return self::err('From and To must be different.', 400);
        // WOW GOA sells Goa flights only: one end must be a Goa airport (Dabolim GOI or Mopa GOX).
        if (!$legReq && !in_array($from, self::GOA_AIRPORTS, true) && !in_array($to, self::GOA_AIRPORTS, true)) {
            return self::err('We only offer flights to or from Goa. Choose Goa (GOI Dabolim or GOX Mopa) as From or To.', 400);
        }
        if ($bad = self::validDate($date, 'Departure')) return $bad;
        if ($returnDate !== '') {
            if ($bad = self::validDate($returnDate, 'Return')) return $bad;
            if ($returnDate < $date) return self::err('Return date must be on or after the departure date.', 400);
        }
        $adults = max(1, min(self::MAX_ADULTS, $adults));
        $cabin = in_array(strtoupper($cabin), self::CABINS, true) ? strtoupper($cabin) : 'ECONOMY';
        $childAges = array_values(array_slice($childAges, 0, self::MAX_CHILDREN));
        foreach ($childAges as $a) if (!is_numeric($a) || (int)$a < 2 || (int)$a > 11) return self::err('Child age must be between 2 and 11.', 400);
        $childAges = array_map('intval', $childAges);
        $infantAges = array_values($infantAges);
        foreach ($infantAges as $a) if (!is_numeric($a) || (int)$a < 0 || (int)$a > 1) return self::err('Infant age must be 0 or 1.', 400);
        $infantAges = array_map('intval', $infantAges);
        if (count($infantAges) > $adults) return self::err('Each infant must travel on an adult\'s lap: no more infants than adults.', 400);

        if ($legReq) {
            // Nuitee: one entry per flight, in travel order.
            $legs = array_map(function ($l) { return ['origin' => $l['from'], 'destination' => $l['to'], 'date' => $l['date']]; }, $legReq);
        } else {
            $legs = [['origin' => $from, 'destination' => $to, 'date' => $date, 'direction' => 'OUTBOUND']];
            if ($returnDate !== '') $legs[] = ['origin' => $to, 'destination' => $from, 'date' => $returnDate, 'direction' => 'INBOUND'];
        }
        $body = ['legs' => $legs, 'adults' => $adults, 'currency' => 'INR', 'cabinClass' => $cabin,
            'sort' => ['sortBy' => 'price', 'sortOrder' => 'asc']];
        if ($childAges) { $body['children'] = count($childAges); $body['childrenAges'] = $childAges; }
        if ($infantAges) { $body['infants'] = count($infantAges); $body['infantAges'] = $infantAges; }

        $file = self::cachePath('fsearch_' . md5(json_encode($body)));
        $json = self::cached($file, self::SEARCH_CACHE_SECONDS);
        if ($json === null) {
            $res = LiteApiService::apiCall('POST', '/flights/rates', $body, 90);
            if (empty($res['success'])) {
                if (($res['api_status'] ?? 0) === 403) return self::err('Flights are not switched on for this Nuitee account.', 403);
                return $res;
            }
            $json = $res['json'];
            self::store($file, $json);
        }

        $journeys = [];
        foreach ((array)($json['data'][0]['journeys'] ?? []) as $jr) {
            $n = self::normJourney((array)$jr, array_column($legReq, 'to'));
            if ($n) $journeys[] = $n;
            if (count($journeys) >= self::MAX_JOURNEYS) break;
        }
        usort($journeys, function ($a, $b) { return $a['price'] <=> $b['price']; });
        $airlines = [];
        foreach ($journeys as $j) foreach ($j['airlines'] as $code => $name) $airlines[$code] = $name;
        asort($airlines);

        return self::ok([
            'from' => $from, 'to' => $to, 'date' => $date, 'return_date' => $returnDate,
            'trip' => $legReq ? 'multi' : ($returnDate !== '' ? 'round' : 'oneway'),
            'legs_req' => $legReq,
            'adults' => $adults, 'children' => count($childAges), 'infants' => count($infantAges),
            'child_ages' => $childAges, 'infant_ages' => $infantAges,
            'cabin' => $cabin, 'journeys' => $journeys, 'airlines' => $airlines,
        ]);
    }

    // ── verify / book / cancel ─────────────────────────────────────────────

    /** Re-checks one offer's price. The result is kept on the server for the booking step. */
    public static function verify(string $offerId, array $legDest = []): array
    {
        $legDest = array_slice(array_values(array_filter(array_map(function ($c) { return strtoupper(trim((string)$c)); }, $legDest),
            function ($c) { return (bool)preg_match('/^[A-Z]{3}$/', $c); })), 0, self::MAX_LEGS);
        if (!LiteApiService::bookingAllowed()) return self::err('Online booking for these flights is not switched on yet.', 403);
        if (!self::validOffer($offerId)) return self::err('This fare is no longer available. Please search again.', 400);
        $res = LiteApiService::apiCall('POST', '/flights/verify', ['offerId' => $offerId], 90);
        if (empty($res['success'])) return self::bookingError($res);
        $d = (array)($res['json']['data'][0] ?? []);
        $jr = (array)($d['journey'] ?? []);
        if (!$jr) return self::err('This fare is no longer available. Please search again.', 409);
        $summary = self::normOffer($jr);
        $summary['segments'] = self::assignLegs(self::normSegments((array)($jr['segments'] ?? [])), (array)($jr['legDurations'] ?? []), $legDest);
        $summary['route'] = self::route($summary['segments']);
        $req = (array)($jr['bookingRequirements'] ?? []);
        $ch = (array)($d['changes'] ?? []);
        $info = [
            'offer_id' => $offerId,
            'journey' => $summary,
            'document_required' => strtolower((string)($req['document'] ?? '')) === 'required',
            'nationality_required' => strtolower((string)($req['nationality'] ?? '')) === 'required',
            'price_changed' => !empty($ch['priceChanged']),
            'fare_changed' => !empty($ch['fareChanged']),
            'messages' => array_slice(array_map([self::class, 'text'], (array)($ch['messages'] ?? [])), 0, 4),
        ];
        self::store(self::cachePath('fverify_' . md5($offerId)), $info);
        return self::ok(['verify' => $info]);
    }

    public static function savedVerify(string $offerId): ?array
    {
        if (!self::validOffer($offerId)) return null;
        return self::cached(self::cachePath('fverify_' . md5($offerId)), 1800);
    }

    /**
     * Prebook: sends passengers + contact, holds the fare and returns the extras (bags, seats).
     * passengers: [{type ADT|CHD|INF, title, first_name, last_name, birthday, gender, nationality,
     *               document_number?, document_expiry?, document_country?}] (already validated).
     * The prebook is kept on the server (no card data) for the extras and booking steps.
     */
    public static function prebook(string $offerId, array $contact, array $passengers): array
    {
        if (!LiteApiService::bookingAllowed()) return self::err('Online booking for these flights is not switched on yet.', 403);
        $v = self::savedVerify($offerId);
        if (!$v) return self::err('This fare has expired. Please search again.', 409);
        $pax = [];
        foreach ($passengers as $p) {
            $x = [
                'passengerType' => self::PAX_TYPES[$p['type']] ?? 0,
                'title' => $p['title'],
                'firstName' => $p['first_name'],
                'lastName' => $p['last_name'],
                'birthday' => $p['birthday'],
                'gender' => $p['gender'],
                'nationality' => $p['nationality'],
            ];
            if (!empty($p['document_number'])) {
                $x['documentType'] = 'PASSPORT';
                $x['documentNumber'] = $p['document_number'];
                $x['documentExpiry'] = $p['document_expiry'];
                $x['documentIssueCountry'] = $p['document_country'] ?? $p['nationality'];
            }
            $pax[] = $x;
        }
        $body = [
            'offerId' => $offerId,
            // Nuitee requires true on our account ("false" needs payment bypass enabled by their support);
            // the payment method (ACC_CREDIT_CARD = WOW GOA's card on file) is then chosen at the book step.
            'usePaymentSdk' => true,
            'contact' => [
                'firstName' => $contact['first_name'], 'lastName' => $contact['last_name'], 'email' => $contact['email'],
                'phoneCountryCode' => '91', 'phoneNumber' => $contact['phone'],
            ],
            'passengers' => $pax,
        ];
        $res = LiteApiService::apiCall('POST', '/flights/prebooks', $body, 90);
        if (empty($res['success'])) return self::bookingError($res, true);
        $pd = (array)($res['json']['data'][0] ?? ($res['json']['data'] ?? []));
        $prebookId = (string)($pd['prebookId'] ?? '');
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $prebookId)) return self::err('Could not hold this fare. Please search again.', 502);
        $types = array_map('strtoupper', (array)($pd['paymentTypes'] ?? []));
        // Real bookings are charged to WOW GOA's card on file; demo / dummy bookings are never sent to Nuitee.
        if ($types && !in_array('ACC_CREDIT_CARD', $types, true) && !LiteApiService::isDummy()) {
            return self::err('This fare cannot be booked online right now. Please contact WOW GOA.', 409);
        }

        $segLabels = [];
        foreach ((array)$v['journey']['segments'] as $sg) {
            if (!empty($sg['key'])) $segLabels[$sg['key']] = $sg['from'] . '→' . $sg['to'] . ' · ' . $sg['flight_no'];
        }
        [$bags, $seats, $index] = self::normServices((array)($pd['servicesAttachable'] ?? []), $segLabels);
        $info = [
            'prebook_id' => $prebookId,
            'offer_id' => $offerId,
            'price' => round((float)($pd['price'] ?? 0), 2),
            'base_price' => round((float)($pd['price'] ?? 0), 2),
            'currency' => self::text($pd['currency'] ?? 'INR') ?: 'INR',
            'extras_until' => self::text($pd['servicesAttachable']['expiresAt'] ?? ''),
            'contact' => $contact,
            'passengers' => array_map(function ($p) {
                return ['type' => $p['type'], 'title' => $p['title'], 'first_name' => $p['first_name'], 'last_name' => $p['last_name']];
            }, $passengers),
            'services' => $index,
            'selection' => [],
            'journey' => $v['journey'],
            'created' => time(),
        ];
        if ($info['price'] <= 0) return self::err('Could not hold this fare. Please search again.', 502);
        self::store(self::cachePath('fprebook_' . $prebookId), $info);
        return self::ok([
            'prebook' => ['prebook_id' => $prebookId, 'price' => $info['price'], 'currency' => $info['currency'], 'extras_until' => $info['extras_until']],
            'passengers' => $info['passengers'],
            'bags' => $bags, 'seats' => $seats, 'segments' => $segLabels,
        ]);
    }

    public static function savedPrebook(string $prebookId): ?array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $prebookId)) return null;
        return self::cached(self::cachePath('fprebook_' . $prebookId), 1800);
    }

    public static function forgetPrebook(string $prebookId): void
    {
        if (preg_match('/^[A-Za-z0-9_-]{3,80}$/', $prebookId)) @unlink(self::cachePath('fprebook_' . $prebookId));
    }

    /**
     * Attaches extras. selections: [{passenger_index, service_id}] (replaces the earlier choice;
     * empty = none). Only services offered for this prebook; one bag and one seat per passenger per flight.
     */
    public static function attachServices(string $prebookId, array $selections): array
    {
        $pb = self::savedPrebook($prebookId);
        if (!$pb) return self::err('This fare hold has expired. Please search again.', 409);
        $pax = (array)$pb['passengers'];
        $sel = []; $used = []; $seatTaken = [];
        foreach (array_slice($selections, 0, 60) as $x) {
            $pi = (int)($x['passenger_index'] ?? -1);
            $sid = (string)($x['service_id'] ?? '');
            $svc = $pb['services'][md5($sid)] ?? null;
            if (!$svc || $svc['id'] !== $sid || $pi < 0 || $pi >= count($pax)) return self::err('One of the extras is not available any more. Please choose again.', 400);
            $ptype = $pax[$pi]['type'];
            if ($ptype === 'INF') return self::err('Infants travel on an adult\'s lap: no seat or bag can be added for them.', 400);
            if ($svc['pax_type'] !== 'ALL' && $svc['pax_type'] !== $ptype) return self::err('One of the extras does not fit that traveller. Please choose again.', 400);
            if ($svc['category'] === 'seat' && $ptype === 'CHD' && in_array('no_child', $svc['restrictions'], true)) {
                return self::err('Seat ' . $svc['label'] . ' is not allowed for children. Please choose another seat.', 400);
            }
            $k = $pi . '|' . $svc['category'] . '|' . $svc['segment'];
            if (isset($used[$k])) return self::err('Choose only one ' . ($svc['category'] === 'seat' ? 'seat' : 'extra bag') . ' per traveller per flight.', 400);
            $used[$k] = true;
            if ($svc['category'] === 'seat') {
                if (isset($seatTaken[$sid])) return self::err('Two travellers chose the same seat. Please choose again.', 400);
                $seatTaken[$sid] = true;
            }
            $sel[] = ['passengerIndex' => $pi, 'serviceId' => $sid, 'quantity' => 1];
        }
        $res = LiteApiService::apiCall('POST', '/flights/prebooks/' . rawurlencode($prebookId) . '/services', ['selectedServices' => $sel], 90);
        if (empty($res['success'])) {
            $code = (string)($res['api_code'] ?? '');
            if (in_array($code, ['54003', '44012'], true)) return self::err('A chosen seat was just taken. Please choose another seat.', 409);
            if (in_array($code, ['44016', '44019'], true)) return self::err('Only one extra bag per traveller per flight.', 400);
            return self::bookingError($res);
        }
        $d = (array)($res['json']['data'][0] ?? ($res['json']['data'] ?? []));
        $price = round((float)($d['price'] ?? 0), 2);
        if ($price <= 0) return self::err('Could not add the extras. Please try again.', 502);
        $pb['price'] = $price;
        $pb['selection'] = array_map(function ($x) use ($pb) {
            $svc = $pb['services'][md5($x['serviceId'])];
            return ['passenger_index' => $x['passengerIndex'], 'category' => $svc['category'], 'label' => $svc['label'],
                'segment' => $svc['segment_label'], 'price' => $svc['price']];
        }, $sel);
        self::store(self::cachePath('fprebook_' . $prebookId), $pb);
        return self::ok(['price' => $price, 'currency' => $pb['currency'], 'extras_total' => round($price - $pb['base_price'], 2), 'selection' => $pb['selection']]);
    }

    /** Books a held fare (with any extras) using the account card. */
    public static function book(string $prebookId, string $clientReference): array
    {
        if (!LiteApiService::bookingAllowed()) return self::err('Online booking for these flights is not switched on yet.', 403);
        if (LiteApiService::isDummy()) {
            // Dummy mode: no call to Nuitee, no ticket. A made-up booking from the held fare.
            $pb = self::savedPrebook($prebookId) ?: [];
            $price = (float)($pb['price'] ?? 0);
            $base = (float)($pb['base_price'] ?? $price);
            return self::ok(['booking' => [
                'reference' => LiteApiService::dummyReference(),
                'booking_ref' => 'TEST-' . strtoupper(bin2hex(random_bytes(3))),
                'status' => 'BOOKED',
                'payment_status' => 'DUMMY',
                'pnr' => 'TEST' . strtoupper(bin2hex(random_bytes(1))),
                'ticket_limit' => '',
                'price' => $price,
                'fare_amount' => $base,
                'extras_amount' => round($price - $base, 2),
                'currency' => (string)($pb['currency'] ?? 'INR'),
                'dummy' => true,
            ]]);
        }
        $res = LiteApiService::apiCall('POST', '/flights/bookings/', [
            'prebookId' => $prebookId,
            'payment' => ['method' => 'ACC_CREDIT_CARD'],
            'clientReference' => $clientReference,
        ], 120);
        if (empty($res['success'])) return self::bookingError($res);
        $data = $res['json']['data'] ?? [];
        $bk = (array)($data[0]['booking'] ?? ($data['booking'] ?? []));
        $id = (string)($bk['bookingId'] ?? '');
        if ($id === '') return self::err('Nuitee did not confirm the booking. Please contact WOW GOA before trying again.', 502);

        $pnrs = [];
        foreach ((array)($bk['airlineLocators'] ?? []) as $l) {
            $v = self::text($l['airlinePnr'] ?? ''); if ($v !== '') $pnrs[] = $v;
        }
        foreach ((array)($bk['order']['reference']['airlineBookings'] ?? []) as $l) {
            $v = self::text($l['airlinePnr'] ?? ($l['pnr'] ?? '')); if ($v !== '' && !in_array($v, $pnrs, true)) $pnrs[] = $v;
        }
        $pr = (array)($bk['pricing'] ?? []);
        return self::ok(['booking' => [
            'reference' => self::text($id),
            'booking_ref' => self::text($bk['bookingRef'] ?? ''),
            'status' => strtoupper(self::text($bk['status'] ?? '')),
            'payment_status' => self::text($bk['paymentStatus'] ?? ''),
            'pnr' => implode(', ', $pnrs),
            'ticket_limit' => self::text($bk['ticketLimitTime'] ?? ''),
            'price' => round((float)($pr['totalAmount'] ?? 0), 2),
            'fare_amount' => round((float)($pr['subtotal'] ?? 0), 2),
            'extras_amount' => round((float)($pr['servicesAmount'] ?? 0), 2),
            'currency' => self::text($pr['currency'] ?? 'INR') ?: 'INR',
        ]]);
    }

    /** [bags list, seats by segment, index by md5(serviceId)] */
    private static function normServices(array $sa, array $segLabels): array
    {
        $bags = []; $seats = []; $index = [];
        foreach ((array)($sa['groups'] ?? []) as $g) {
            foreach ((array)($g['services'] ?? []) as $sv) {
                $id = is_string($sv['serviceId'] ?? null) ? $sv['serviceId'] : '';
                if ($id === '' || strlen($id) > 2000) continue;
                $cat = strtolower((string)($sv['category'] ?? ($g['category'] ?? '')));
                $seg = self::text($sv['segmentKey'] ?? '');
                $price = round((float)($sv['pricing']['display']['amount'] ?? 0), 2);
                $ptype = strtoupper(self::text($sv['passengerType'] ?? 'ALL')) ?: 'ALL';
                $segLabel = $segLabels[$seg] ?? 'All flights';
                if ($cat === 'baggage') {
                    $m = (array)($sv['metadata']['baggage'] ?? []);
                    if (($m['bagType'] ?? 'checked') !== 'checked') continue;
                    $kg = (int)($m['weightKg'] ?? 0);
                    $label = $kg ? "+{$kg} kg check-in bag" : self::text($sv['name'] ?? 'Extra bag');
                    $row = ['id' => $id, 'label' => $label, 'kg' => $kg, 'price' => $price, 'segment' => $seg, 'segment_label' => $segLabel, 'pax_type' => $ptype];
                    $bags[] = $row;
                } elseif ($cat === 'seat') {
                    $m = (array)($sv['metadata']['seat'] ?? []);
                    if (empty($m['available'])) continue;
                    $label = self::text($m['seatNumber'] ?? ($sv['name'] ?? 'Seat'));
                    $row = ['id' => $id, 'label' => $label, 'row' => (int)($m['seatRow'] ?? 0), 'column' => self::text($m['seatColumn'] ?? ''),
                        'position' => self::text($m['position'] ?? ''), 'kind' => str_replace('_', ' ', self::text($m['seatType'] ?? '')),
                        'restrictions' => array_values(array_map([self::class, 'text'], (array)($m['restrictions'] ?? []))),
                        'price' => $price, 'segment' => $seg, 'segment_label' => $segLabel, 'pax_type' => $ptype];
                    $seats[] = $row;
                } else {
                    continue;
                }
                $index[md5($id)] = ['id' => $id, 'category' => $cat === 'seat' ? 'seat' : 'bag', 'label' => $row['label'], 'price' => $price,
                    'segment' => $seg, 'segment_label' => $segLabel, 'pax_type' => $ptype, 'restrictions' => $row['restrictions'] ?? []];
            }
        }
        usort($bags, function ($a, $b) { return [$a['segment'], $a['kg']] <=> [$b['segment'], $b['kg']]; });
        usort($seats, function ($a, $b) { return [$a['segment'], $a['row'], $a['column']] <=> [$b['segment'], $b['row'], $b['column']]; });
        return [$bags, array_slice($seats, 0, 400), $index];
    }

    public static function cancel(string $reference): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $reference)) return self::err('Booking not found.', 404);
        if (LiteApiService::isDummyReference($reference)) {
            return self::ok(['cancel' => ['status' => 'CANCELLED', 'final' => true, 'refund_amount' => null, 'cancellation_fee' => 0.0, 'currency' => 'INR', 'dummy' => true]]);
        }
        $res = LiteApiService::apiCall('POST', '/flights/bookings/' . rawurlencode($reference) . '/cancellations', null, 120);
        if (empty($res['success'])) {
            $code = (string)($res['api_code'] ?? '');
            if ($code === '46004') return self::ok(['cancel' => ['status' => 'CANCELLED', 'final' => true, 'refund_amount' => null, 'cancellation_fee' => null, 'currency' => '']]);
            if ($code === '46005') return self::err('This booking is being updated. Please try again in a minute.', 409);
            if ($code === '46006') return self::err('This booking can no longer be cancelled online. Please contact WOW GOA.', 409);
            return $res;
        }
        $d = (array)($res['json']['data'] ?? []);
        $st = strtoupper(self::text($d['status'] ?? ''));
        return self::ok(['cancel' => [
            'status' => $st,
            'final' => in_array($st, ['CANCELLED', 'CANCELLED_WITH_CHARGES'], true),
            'refund_amount' => isset($d['refund_amount']) ? (float)$d['refund_amount'] : null,
            'cancellation_fee' => isset($d['cancellation_fee']) ? (float)$d['cancellation_fee'] : null,
            'currency' => self::text($d['currency'] ?? ''),
        ]]);
    }

    /**
     * Current state of a booking: GET /flights/bookings/{bookingId}.
     * Nuitee statuses: CREATED, PENDING_CONFIRMATION, CONFIRMED (tickets issued), CANCELLED, CANCELLED_WITH_CHARGES.
     */
    public static function retrieve(string $reference): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $reference) || LiteApiService::isDummyReference($reference)) return self::err('Booking not found.', 404);
        $res = LiteApiService::apiCall('GET', '/flights/bookings/' . rawurlencode($reference), null, 60);
        if (empty($res['success'])) return $res;
        $data = $res['json']['data'] ?? [];
        $bk = (array)($data[0]['booking'] ?? ($data['booking'] ?? ($data[0] ?? [])));
        if (!$bk) return self::err('Booking not found.', 404);
        $pnrs = [];
        foreach ((array)($bk['airlineLocators'] ?? []) as $l) { $v = self::text($l['airlinePnr'] ?? ''); if ($v !== '') $pnrs[] = $v; }
        foreach ((array)($bk['order']['reference']['airlineBookings'] ?? []) as $l) {
            $v = self::text($l['airlinePnr'] ?? ($l['pnr'] ?? '')); if ($v !== '' && !in_array($v, $pnrs, true)) $pnrs[] = $v;
        }
        $cx = (array)($bk['cancellation'] ?? []);
        return self::ok(['booking' => [
            'status' => strtoupper(self::text($bk['status'] ?? '')),
            'payment_status' => self::text($bk['paymentStatus'] ?? ''),
            'pnr' => implode(', ', $pnrs),
            'ticket_limit' => self::text($bk['ticketLimitTime'] ?? ''),
            'ticketed_at' => self::text($bk['ticketData']['ticketedAt'] ?? ''),
            'cancellation' => $cx ? [
                'refund_amount' => isset($cx['refund_amount']) ? (float)$cx['refund_amount'] : null,
                'cancellation_fee' => isset($cx['cancellation_fee']) ? (float)$cx['cancellation_fee'] : null,
                'refund_type' => self::text($cx['refund_type'] ?? ''),
                'currency' => self::text($cx['currency'] ?? ''),
            ] : null,
        ]]);
    }

    /**
     * What a cancellation would cost, without cancelling: GET /flights/bookings/{bookingId}/cancellations.
     * Amounts are Nuitee's estimate ("confidence"); the final cancel reply is what counts.
     */
    public static function cancelQuote(string $reference, bool $refundable = false): array
    {
        if (LiteApiService::isDummyReference($reference)) {
            return self::ok(['quote' => ['confidence' => 'unknown', 'refundable' => $refundable, 'refund' => null, 'penalty' => null, 'currency' => 'INR', 'dummy' => true]]);
        }
        if (!preg_match('/^[A-Za-z0-9_-]{3,80}$/', $reference)) return self::err('Booking not found.', 404);
        $res = LiteApiService::apiCall('GET', '/flights/bookings/' . rawurlencode($reference) . '/cancellations', null, 60);
        if (empty($res['success'])) {
            if ((string)($res['api_code'] ?? '') === '49007') return self::err('A cancellation is already being processed for this booking.', 409);
            return $res;
        }
        $d = (array)($res['json']['data'] ?? []);
        if (isset($d[0]) && is_array($d[0])) $d = $d[0];
        return self::ok(['quote' => [
            'confidence' => self::text($d['confidence'] ?? 'unknown'),
            'refundable' => !empty($d['isRefundable']),
            'refund' => isset($d['refund']['display']['amount']) ? (float)$d['refund']['display']['amount'] : null,
            'penalty' => isset($d['penalty']['display']['amount']) ? (float)$d['penalty']['display']['amount'] : null,
            'currency' => self::text($d['refund']['display']['currency'] ?? ($d['penalty']['display']['currency'] ?? 'INR')),
        ]]);
    }

    // ── normalising ────────────────────────────────────────────────────────

    private static function normJourney(array $jr, array $legDest = []): ?array
    {
        $legDurations = (array)($jr['legDurations'] ?? []);
        $segs = self::assignLegs(self::normSegments((array)($jr['segments'] ?? [])), $legDurations, $legDest);
        if (!$segs) return null;
        $offers = [];
        foreach ((array)($jr['offers'] ?? []) as $o) {
            $n = self::normOffer((array)$o);
            if ($n['offer_id'] !== '' && $n['price'] > 0) $offers[] = $n;
            if (count($offers) >= 5) break;
        }
        if (!$offers) return null;
        usort($offers, function ($a, $b) { return $a['price'] <=> $b['price']; });
        // Aircraft of each flight (the airline sends an IATA code per segment, e.g. 321 = Airbus A321)
        $craft = [];
        foreach ((array)($jr['offers'] ?? []) as $o) {
            foreach ((array)($o['segmentAmenities'] ?? []) as $sa) {
                $sk = self::text($sa['segmentKey'] ?? ''); $code = strtoupper(self::text($sa['aircraftType'] ?? ''));
                if ($sk !== '' && $code !== '' && !isset($craft[$sk])) $craft[$sk] = $code;
            }
        }
        foreach ($segs as &$sg) {
            $sg['aircraft'] = self::aircraftName($craft[$sg['key']] ?? '');
            $sg['aircraft_size'] = self::aircraftSize($craft[$sg['key']] ?? '');
        }
        unset($sg);
        $airlines = [];
        foreach ($segs as $s) if ($s['airline_code'] !== '') $airlines[$s['airline_code']] = $s['airline'];
        $legs = [];
        $groups = self::legGroups($segs);
        $multi = self::isMultiCity($segs);
        foreach ($groups as $k => $ls) {
            $first = $ls[0]; $last = $ls[count($ls) - 1];
            $dir = $multi ? 'LEG' . ($k + 1) : ($k === 0 ? 'OUTBOUND' : 'INBOUND');
            $mins = 0;
            if ($multi) {
                $mins = (int)($legDurations[$k]['duration']['minutes'] ?? 0);   // one entry per flight, in order
            } else {
                foreach ($legDurations as $ld) {
                    if (strtoupper((string)($ld['direction'] ?? '')) === $dir) $mins = (int)($ld['duration']['minutes'] ?? 0);
                }
            }
            if (!$mins) $mins = (int)round((strtotime($last['arrive']) - strtotime($first['depart'])) / 60);
            $legs[] = [
                'direction' => $dir, 'leg' => $k, 'from' => $first['from'], 'to' => $last['to'],
                'depart' => $first['depart'], 'arrive' => $last['arrive'],
                'minutes' => max(0, $mins), 'stops' => count($ls) - 1 + array_sum(array_column($ls, 'tech_stops')),
                'via' => array_values(array_unique(array_map(function ($s) { return $s['to']; }, array_slice($ls, 0, -1)))),
                'airline' => $first['airline'], 'airline_code' => $first['airline_code'], 'logo' => $first['logo'],
                'flight_no' => $first['flight_no'],
            ];
        }
        if (!$legs) return null;
        return [
            'key' => self::text($jr['journeyKey'] ?? md5(json_encode($segs))),
            'price' => $offers[0]['price'], 'currency' => $offers[0]['currency'],
            'legs' => $legs, 'segments' => $segs, 'offers' => $offers, 'airlines' => $airlines,
        ];
    }

    /**
     * Aircraft size from its IATA code, for the "Aircraft Size" filter:
     * 'large' = wide-body, two aisles (A330/A340/A350/A380, Boeing 747/767/777/787),
     * 'small' = single aisle or regional (A319-A321, Boeing 737, ATR, Dash 8, Embraer, CRJ),
     * '' = no code or a code we do not know (never guessed).
     */
    private static function aircraftSize(string $code): string
    {
        $c = strtoupper(trim($code));
        if ($c === '') return '';
        if (preg_match('/^(3[3458]\w|74\w|76\w|77\w|78\w)$/', $c)) return 'large';
        if (preg_match('/^(31\w|32\w|22\w|73\w|7M\w|AT\w*|ATR|DH\w|E\d\w|E7\w|CR\w|Q4\w*)$/', $c)) return 'small';
        return '';
    }

    /** Aircraft name from its IATA code; '' when the code is not one we know (never guessed). */
    private static function aircraftName(string $code): string
    {
        $names = [
            '319' => 'Airbus A319', '320' => 'Airbus A320', '32N' => 'Airbus A320neo', '321' => 'Airbus A321', '32Q' => 'Airbus A321neo',
            '332' => 'Airbus A330-200', '333' => 'Airbus A330-300', '359' => 'Airbus A350-900', '351' => 'Airbus A350-1000', '388' => 'Airbus A380',
            '737' => 'Boeing 737', '738' => 'Boeing 737-800', '73H' => 'Boeing 737-800', '7M8' => 'Boeing 737 MAX 8', '7M9' => 'Boeing 737 MAX 9',
            '788' => 'Boeing 787-8', '789' => 'Boeing 787-9', '78X' => 'Boeing 787-10', '77W' => 'Boeing 777-300ER', '773' => 'Boeing 777-300', '772' => 'Boeing 777-200',
            'AT7' => 'ATR 72', 'AT76' => 'ATR 72-600', 'ATR' => 'ATR', 'DH8' => 'Dash 8', 'DH4' => 'Dash 8 Q400', 'E90' => 'Embraer 190', 'E95' => 'Embraer 195',
            'CR9' => 'Bombardier CRJ900',
        ];
        return $names[strtoupper(trim($code))] ?? '';
    }

    private static function normSegments(array $segs): array
    {
        $out = [];
        foreach ($segs as $s) {
            if (!is_array($s)) continue;
            $c = (array)($s['carrier'] ?? []);
            $code = strtoupper(self::text($c['marketingCode'] ?? ''));
            $logo = (string)($c['marketingLogo'] ?? '');
            $out[] = [
                'direction' => strtoupper(self::text($s['direction'] ?? 'OUTBOUND')) ?: 'OUTBOUND',
                'from' => strtoupper(self::text($s['originCode'] ?? '')),
                'from_name' => self::text($s['originName'] ?? ''),
                'to' => strtoupper(self::text($s['destinationCode'] ?? '')),
                'to_name' => self::text($s['destinationName'] ?? ''),
                'depart' => self::text($s['departureTime'] ?? ''),
                'arrive' => self::text($s['arrivalTime'] ?? ''),
                'minutes' => (int)($s['duration']['minutes'] ?? 0),
                'airline' => self::text($c['marketingName'] ?? $code),
                'airline_code' => $code,
                'operated_by' => (strtoupper((string)($c['operatingCode'] ?? $code)) !== $code) ? self::text($c['operatingName'] ?? '') : '',
                'logo' => preg_match('#^https://[A-Za-z0-9.-]+/[A-Za-z0-9._/-]+$#', $logo) ? $logo : '',
                'flight_no' => trim($code . ' ' . self::text($s['flight']['marketingNumber'] ?? '')),
                'tech_stops' => (int)($s['stopCount'] ?? 0),
                'key' => self::text($s['segmentKey'] ?? ''),
            ];
        }
        return $out;
    }

    private static function normOffer(array $o): array
    {
        $disp = (array)($o['pricing']['display'] ?? []);
        $bag = (array)($o['baggage'] ?? []);
        $checked = 0; $cabin = 0;
        foreach ((array)($bag['included'] ?? []) as $b) {
            if (strtoupper((string)($b['passengerType'] ?? 'ADT')) !== 'ADT') continue;
            $kg = (int)($b['weightKg'] ?? 0) * max(1, (int)($b['pieces'] ?? 1));
            if (($b['bagType'] ?? '') === 'checked') $checked += $kg;
            if (($b['bagType'] ?? '') === 'cabin') $cabin += $kg;
        }
        $terms = (array)($o['terms'] ?? []);
        return [
            'offer_id' => is_string($o['offerId'] ?? null) ? $o['offerId'] : '',
            'price' => round((float)($disp['total'] ?? 0), 2),
            'currency' => self::text($disp['currency'] ?? 'INR') ?: 'INR',
            'base' => round((float)($disp['base'] ?? 0), 2),
            'taxes' => round((float)($disp['taxes'] ?? 0) + (float)($disp['fees'] ?? 0), 2),
            'fare_family' => self::text($o['fare']['family'] ?? ''),
            'seats_left' => isset($o['fare']['seatsRemaining']) ? (int)$o['fare']['seatsRemaining'] : null,
            'checked_kg' => $checked, 'cabin_kg' => $cabin,
            'has_checked_bag' => !empty($bag['hasCheckedBag']),
            'refundable' => !empty($terms['refundable']),
            'changeable' => !empty($terms['changeable']),
            // Airline rules, with foreign fee amounts shown in approx. rupees ("Change fee: from ₹2,690 (approx.)")
            'terms' => array_slice(array_map(function ($t) { return $t['text']; }, self::termLines($terms)), 0, 5),
            'term_lines' => array_slice(self::termLines($terms), 0, 8),
            'amenities' => self::amenities($o),
            'expires' => self::text($o['expiration'] ?? ''),
        ];
    }

    /** Fare rules: [{level: success|warning|danger|info, text}], fees in other currencies turned into approx. ₹. */
    private static function termLines(array $terms): array
    {
        $out = []; $seen = [];
        foreach ((array)($terms['summary'] ?? []) as $t) {
            $text = self::text($t['message'] ?? '');
            if ($text === '' || isset($seen[$text])) continue;
            $seen[$text] = true;
            $text = preg_replace_callback('/(\d+(?:\.\d+)?)\s*([A-Z]{3})\b/', function ($m) {
                $cur = $m[2];
                if ($cur === 'INR') return '₹' . number_format(round((float)$m[1]));
                $rate = ExchangeRateService::getRate($cur);   // 1 INR = $rate $cur
                if ($rate <= 0 || $rate === 1.0) return $m[0];
                return '₹' . number_format(round(((float)$m[1] / $rate) / 10) * 10) . ' (approx.)';
            }, $text);
            $level = strtolower(self::text($t['level'] ?? 'info'));
            if (!in_array($level, ['success', 'warning', 'danger', 'info'], true)) $level = 'info';
            $out[] = ['level' => $level, 'text' => $text];
        }
        return $out;
    }

    /**
     * Seats, meals and more, from the airline's data on every flight of the offer:
     * [{name, category: seat|food|wifi|power|entertainment|other, status: free|paid|yes|no}].
     * A thing that is paid on any flight is shown as paid.
     */
    private static function amenities(array $o): array
    {
        $cats = ['seat_comfort' => 'seat', 'food' => 'food', 'wifi' => 'wifi', 'power' => 'power', 'entertainment' => 'entertainment'];
        $rank = ['no' => 0, 'yes' => 1, 'free' => 2, 'paid' => 3];
        $list = [];
        foreach ((array)($o['segmentAmenities'] ?? []) as $seg) {
            foreach ((array)($seg['amenities'] ?? []) as $a) {
                $name = self::text($a['name'] ?? '');
                if ($name === '' || strlen($name) > 60) continue;
                $avail = !array_key_exists('available', (array)$a) || !empty($a['available']);
                $paid = $a['chargeable'] ?? null;
                $status = !$avail ? 'no' : ($paid === true ? 'paid' : ($paid === false ? 'free' : 'yes'));
                $key = strtolower($name);
                if (!isset($list[$key]) || $rank[$status] > $rank[$list[$key]['status']]) {
                    $list[$key] = ['name' => $name, 'category' => $cats[(string)($a['category'] ?? '')] ?? 'other', 'status' => $status];
                }
            }
        }
        // Seat booking line from the offer, when the airline sent no seat item
        $sr = strtolower(self::text($o['seats']['seatReservation']['status'] ?? ''));
        $hasSeat = false;
        foreach ($list as $a) if ($a['category'] === 'seat' && stripos($a['name'], 'seat') !== false && stripos($a['name'], 'pitch') === false) $hasSeat = true;
        if (!$hasSeat && $sr !== '') {
            $st = $sr === 'chargeable' ? 'paid' : (in_array($sr, ['included', 'free', 'complimentary'], true) ? 'free' : ($sr === 'not_available' || $sr === 'unavailable' ? 'no' : ''));
            if ($st !== '') $list['seat selection'] = ['name' => 'Seat Selection', 'category' => 'seat', 'status' => $st];
        }
        $order = ['seat' => 0, 'food' => 1, 'wifi' => 2, 'power' => 3, 'entertainment' => 4, 'other' => 5];
        $list = array_values($list);
        usort($list, function ($a, $b) use ($order) { return $order[$a['category']] <=> $order[$b['category']]; });
        return array_slice($list, 0, 8);
    }

    public static function route(array $segs): string
    {
        $out = [];
        foreach (self::legGroups($segs) as $ls) $out[] = $ls[0]['from'] . '→' . $ls[count($ls) - 1]['to'];
        return implode(' / ', $out);
    }

    /**
     * Marks each flight segment with its leg (0, 1, 2…).
     * Round trip: Nuitee's OUTBOUND / INBOUND. Multi-city: Nuitee marks every segment OUTBOUND, so the legs are found
     * from where each requested leg ends ($legDest), else from the longest waits between flights.
     */
    public static function assignLegs(array $segs, array $legDurations = [], array $legDest = []): array
    {
        $count = count($segs);
        foreach ($segs as $s) {
            if (($s['direction'] ?? '') === 'INBOUND') {
                foreach ($segs as &$x) $x['leg'] = ($x['direction'] ?? '') === 'INBOUND' ? 1 : 0;
                unset($x);
                return $segs;
            }
        }
        $n = $legDest ? count($legDest) : count($legDurations);
        if ($n <= 1 || $count < $n) {
            foreach ($segs as &$x) $x['leg'] = 0;
            unset($x);
            return $segs;
        }
        if ($legDest) {
            $out = $segs; $i = 0;
            foreach ($out as &$x) {
                $x['leg'] = $i;
                if ($i < $n - 1 && $x['to'] === $legDest[$i]) $i++;
            }
            unset($x);
            if ($i === $n - 1 && $out[$count - 1]['to'] === $legDest[$n - 1]) return $out;
        }
        // Fallback: the n-1 longest waits between consecutive flights split the legs.
        $gaps = [];
        for ($k = 0; $k < $count - 1; $k++) {
            $gaps[$k] = (strtotime((string)$segs[$k + 1]['depart']) ?: 0) - (strtotime((string)$segs[$k]['arrive']) ?: 0);
        }
        arsort($gaps);
        $cuts = array_slice(array_keys($gaps), 0, $n - 1);
        $leg = 0;
        foreach ($segs as $k => &$x) {
            $x['leg'] = $leg;
            if (in_array($k, $cuts, true)) $leg++;
        }
        unset($x);
        return $segs;
    }

    /** Segments grouped by leg, in order (old bookings without 'leg': OUTBOUND = 0, INBOUND = 1). */
    public static function legGroups(array $segs): array
    {
        $groups = [];
        foreach ($segs as $s) {
            $k = isset($s['leg']) ? (int)$s['leg'] : (strtoupper((string)($s['direction'] ?? 'OUTBOUND')) === 'INBOUND' ? 1 : 0);
            $groups[$k][] = $s;
        }
        ksort($groups);
        return array_values($groups);
    }

    /** True when the legs are not a simple onward / return trip. */
    public static function isMultiCity(array $segs): bool
    {
        $hasInbound = false;
        foreach ($segs as $s) if (strtoupper((string)($s['direction'] ?? '')) === 'INBOUND') $hasInbound = true;
        return !$hasInbound && count(self::legGroups($segs)) > 1;
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private static function bookingError(array $res, bool $prebook = false): array
    {
        $st = (int)($res['api_status'] ?? 0);
        $code = (string)($res['api_code'] ?? '');
        if ($st === 404) return self::err('This fare has expired. Please search again.', 409);
        if (in_array($code, ['52020', '52021', '53021'], true)) return self::err('The fare changed since your search. Please search again.', 409);
        if ($prebook && $st === 400 && !empty($res['api_description'])) {
            return self::err('Please check the passenger details: ' . $res['api_description'], 400);
        }
        if ($st === 409) return self::err('This booking is still being processed. Please wait a minute and check My Bookings.', 409);
        return $res;
    }

    private static function validDate(string $d, string $label): ?array
    {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) || !strtotime($d)) return self::err("Choose the $label date.", 400);
        if ($d < date('Y-m-d')) return self::err("$label date cannot be in the past.", 400);
        if ($d > date('Y-m-d', strtotime('+330 days'))) return self::err("$label date must be within the next 11 months.", 400);
        return null;
    }

    private static function validOffer(string $id): bool
    {
        return (bool)preg_match('#^[A-Za-z0-9_\-+/=.:]{8,8000}$#', $id);
    }

    // ── Popular routes ─────────────────────────────────────────────────────────────────────────
    // Cities with regular flights to / from Goa, for the "Popular flights from Goa / to Goa" list.
    // Nuitee has no list of all routes, so this is our own list; prices come only from real searches.
    const POPULAR = ['BOM' => 'Mumbai', 'DEL' => 'Delhi', 'BLR' => 'Bengaluru', 'HYD' => 'Hyderabad', 'MAA' => 'Chennai',
        'CCU' => 'Kolkata', 'PNQ' => 'Pune', 'AMD' => 'Ahmedabad', 'JAI' => 'Jaipur', 'LKO' => 'Lucknow', 'COK' => 'Kochi',
        'IDR' => 'Indore', 'IXC' => 'Chandigarh', 'NAG' => 'Nagpur', 'GAU' => 'Guwahati',
        'DXB' => 'Dubai', 'AUH' => 'Abu Dhabi', 'DOH' => 'Doha', 'MCT' => 'Muscat', 'KWI' => 'Kuwait'];
    const POPULAR_INTL = ['DXB', 'AUH', 'DOH', 'MCT', 'KWI'];

    /** Each popular city both ways, with the lowest one-way customer price (1 adult, economy) seen in the last 3 hours, if any. */
    public static function popularRoutes(): array
    {
        $out = ['from_goa' => [], 'to_goa' => []];
        foreach (self::POPULAR as $code => $city) {
            foreach (['from_goa', 'to_goa'] as $dir) {
                $best = null;
                foreach (self::GOA_AIRPORTS as $g) {
                    [$a, $b] = $dir === 'from_goa' ? [$g, $code] : [$code, $g];
                    $cal = self::fareCalendar($a, $b, 'ECONOMY', 1, 0, 0);
                    foreach ((array)($cal['fares'] ?? []) as $d => $p) {
                        if ($p > 0 && (!$best || $p < $best['price'])) $best = ['price' => (float)$p, 'date' => (string)$d, 'from' => $a, 'to' => $b];
                    }
                }
                $out[$dir][] = ['code' => $code, 'city' => $city, 'intl' => in_array($code, self::POPULAR_INTL, true)] + ($best ?: []);
            }
        }
        return self::ok($out + ['max_age_hours' => self::FARE_SECONDS / 3600]);
    }

    // ── Fare calendar ──────────────────────────────────────────────────────────────────────────
    // The lowest customer price seen for a one-way search, per route, cabin, travellers and day.
    // Filled only from real searches (never invented); each day's price is kept for 3 hours.
    const FARE_SECONDS = 10800;

    private static function fareFile(string $from, string $to, string $cabin, int $adults, int $children, int $infants): ?string
    {
        $from = strtoupper($from); $to = strtoupper($to); $cabin = strtoupper($cabin);
        if (!preg_match('/^[A-Z]{3}$/', $from) || !preg_match('/^[A-Z]{3}$/', $to) || !in_array($cabin, self::CABINS, true)) return null;
        $adults = max(1, min(self::MAX_ADULTS, $adults));
        $children = max(0, min(self::MAX_CHILDREN, $children));
        $infants = max(0, min($adults, $infants));
        return self::cachePath("fares_{$from}_{$to}_{$cabin}_{$adults}a{$children}c{$infants}i");
    }

    /** Remember the lowest price of a one-way search (customer price in INR, for all travellers). */
    public static function rememberFare(string $from, string $to, string $date, string $cabin, int $adults, int $children, int $infants, float $price, int $seenAt = 0): void
    {
        if ($price <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return;
        $file = self::fareFile($from, $to, $cabin, $adults, $children, $infants);
        if (!$file) return;
        $now = time();
        $seenAt = ($seenAt > 0 && $seenAt <= $now) ? $seenAt : $now;   // when the price was really seen (not when it was saved)
        if ($now - $seenAt >= self::FARE_SECONDS) return;
        $today = date('Y-m-d');
        $all = self::cached($file, self::FARE_SECONDS) ?? [];
        $keep = [];
        foreach ($all as $d => $row) {
            if (is_string($d) && $d >= $today && is_array($row) && ($now - (int)($row['t'] ?? 0)) < self::FARE_SECONDS) $keep[$d] = $row;
        }
        // a newer price for a day wins over an older one
        if (!isset($keep[$date]) || (int)$keep[$date]['t'] <= $seenAt) $keep[$date] = ['p' => round($price), 't' => $seenAt];
        ksort($keep);
        self::store($file, array_slice($keep, 0, 400, true));
    }

    /** Lowest prices seen in the last 3 hours: [ 'YYYY-MM-DD' => price ]. */
    public static function fareCalendar(string $from, string $to, string $cabin, int $adults, int $children, int $infants): array
    {
        $file = self::fareFile($from, $to, $cabin, $adults, $children, $infants);
        if (!$file) return self::err('Choose valid airports.', 400);
        $now = time();
        $today = date('Y-m-d');
        $fares = [];
        foreach ((self::cached($file, self::FARE_SECONDS) ?? []) as $d => $row) {
            if (is_string($d) && $d >= $today && is_array($row) && ($now - (int)($row['t'] ?? 0)) < self::FARE_SECONDS) $fares[$d] = (float)$row['p'];
        }
        return self::ok(['fares' => (object)$fares, 'max_age_hours' => self::FARE_SECONDS / 3600]);
    }

    /**
     * Nuitee flexible-date matrix: the cheapest price of each day from 3 days before to 3 days after $date
     * (one call, one-way, economy only: the matrix has no cabin choice). Net prices in INR, for all travellers.
     * Returns ['success', 'cells' => [['date', 'price', 'currency']], 'seen_at'] — or 'disabled' when the account
     * has no matrix access (then it is not asked again for 12 hours).
     */
    public static function fareMatrix(string $from, string $to, string $date, int $adults, int $children, int $infants): array
    {
        $from = strtoupper(trim($from)); $to = strtoupper(trim($to));
        if (!preg_match('/^[A-Z]{3}$/', $from) || !preg_match('/^[A-Z]{3}$/', $to) || $from === $to) return self::err('Choose valid airports.', 400);
        if (!in_array($from, self::GOA_AIRPORTS, true) && !in_array($to, self::GOA_AIRPORTS, true)) return self::err('Goa flights only.', 400);
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date)) return self::err('Choose a date.', 400);
        // keep all 7 days in the future and inside Nuitee's 11 months
        $first = date('Y-m-d', strtotime('+3 days'));
        if ($date < $first) $date = $first;
        if ($date > date('Y-m-d', strtotime('+10 months'))) return self::ok(['cells' => [], 'seen_at' => time()]);
        $adults = max(1, min(self::MAX_ADULTS, $adults));
        $children = max(0, min(self::MAX_CHILDREN, $children));
        $infants = max(0, min($adults, $infants));

        $off = self::cachePath('fmatrix_off');
        if (self::cached($off, 43200) !== null) return self::ok(['cells' => [], 'disabled' => true, 'seen_at' => time()]);

        $body = ['legs' => [['origin' => $from, 'destination' => $to, 'date' => $date]], 'adults' => $adults, 'currency' => 'INR', 'flexDays' => 3];
        if ($children) $body['children'] = $children;
        if ($infants) $body['infants'] = $infants;
        $file = self::cachePath('fmatrix_' . md5(json_encode($body)));
        $json = self::cached($file, self::FARE_SECONDS);
        if ($json === null) {
            $res = LiteApiService::apiCall('POST', '/flights/rates/matrix', $body, 60);
            if (empty($res['success'])) {
                if (in_array((int)($res['api_status'] ?? 0), [403, 404], true)) {
                    self::store($off, ['off' => true]);
                    return self::ok(['cells' => [], 'disabled' => true, 'seen_at' => time()]);
                }
                return $res;
            }
            $json = $res['json'];
            self::store($file, $json);
        }
        $seenAt = is_file($file) ? (int)filemtime($file) : time();
        $cells = [];
        foreach ((array)($json['data'][0]['cells'] ?? []) as $c) {
            $d = self::text($c['outboundDate'] ?? '');
            $p = $c['price'] ?? null;
            if (empty($c['success']) || !is_numeric($p) || (float)$p <= 0 || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $d)) continue;
            $cells[] = ['date' => $d, 'price' => (float)$p, 'currency' => self::text($c['currency'] ?? 'INR') ?: 'INR'];
        }
        return self::ok(['cells' => $cells, 'seen_at' => $seenAt]);
    }

    private static function text($v): string
    {
        return is_scalar($v) ? trim(strip_tags((string)$v)) : '';
    }

    private static function cachePath(string $name): string
    {
        // Test (sand_) and live (prod_) results are cached apart, so switching keys never shows old data.
        return rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . 'wg_liteapi_' . LiteApiService::environment() . '_' . preg_replace('/[^a-z0-9_]/i', '', $name) . '.json';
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
        return array_merge(['success' => true, 'environment' => LiteApiService::environment()], $data);
    }

    private static function err(string $msg, int $code): array
    {
        return ['success' => false, 'error' => $msg, 'http_code' => $code];
    }
}
