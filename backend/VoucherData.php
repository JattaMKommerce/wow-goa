<?php
/**
 * VoucherData.php
 * Turns a `bookings` row into the data VoucherPdf::buildBookingVoucher() draws
 * (hotel / vehicle / other). Best effort: missing data is skipped, never fatal.
 */
require_once __DIR__ . '/VoucherPdf.php';

function voucherBuildPdfData(PDO $pdo, array $b, array $ctx = []): array {
    $c = json_decode((string)($b['customizations'] ?? ''), true);
    if (!is_array($c)) $c = [];
    $str = function ($v) { return is_scalar($v) ? trim((string)$v) : ''; };
    $first = function (...$vals) use ($str) {
        foreach ($vals as $v) { $v = $str($v); if ($v !== '') return $v; }
        return '';
    };
    $num = function ($v) { return is_numeric($v) ? (float)$v : 0.0; };
    $day = function ($v) use ($str) {          // 2026-04-16 -> Thu, 16 Apr 2026
        $v = $str($v);
        $t = $v !== '' ? strtotime(substr($v, 0, 10)) : false;
        return $t ? date('D, d M Y', $t) : $v;
    };
    $clock = function ($v) use ($str) {        // 14:00 / 2:00 PM -> 02:00 PM
        $v = $str($v);
        $t = $v !== '' ? strtotime('2000-01-01 ' . $v) : false;
        return $t ? date('h:i A', $t) : $v;
    };

    $itemId = $str($b['item_id'] ?? '');
    $type = strtolower($first($b['type'] ?? '', $b['service_type'] ?? ''));
    $isHB = strpos($itemId, 'hb-') === 0 || ($c['supplier'] ?? '') === 'hotelbeds';
    // Nuitee (LiteAPI) hotel / flight booked through the website
    $isNu = ($c['supplier'] ?? '') === 'nuitee';
    $isNuFlight = $isNu && (($c['product'] ?? '') === 'flight' || $type === 'flight');
    $isHotel = !$isNuFlight && ($isHB || $type === 'hotel' || strpos($type, 'hotel') !== false || $str($b['hotel_name'] ?? '') !== '');
    $isChauffeurTaxi = in_array($type, ['taxi', 'cab'], true) || (!empty($c['taxi']) && empty($c['vehicle']));
    $isVehicle = !$isHotel && !$isNuFlight && (in_array($type, ['vehicle', 'car', 'bike', 'scooter', 'self-drive', 'self_drive', 'rental', 'taxi', 'cab'], true)
        || $str($b['vehicle_name'] ?? '') !== '' || $str($b['assigned_vehicle_plate'] ?? '') !== '');

    $total = $num($b['total_amount'] ?? ($b['total_paid'] ?? 0));
    $paidAmt = $num($b['amount_paid'] ?? 0) ?: $num($b['total_paid'] ?? 0);
    $due = max($num($b['remaining_due_amount'] ?? 0), $num($b['remaining_amount'] ?? 0));
    $wallet = $num($b['wallet_amount_used'] ?? 0);
    $method = $first($b['payment_method'] ?? '', $b['payment_mode'] ?? '', 'Online');
    $name = $first($b['name'] ?? '', $b['customer_name'] ?? '', 'Guest');

    // Payment / booking state
    $pv = strtolower($str($b['payment_verification_status'] ?? ''));
    $ps = strtolower($str($b['payment_status'] ?? ''));
    $bs = strtolower($str($b['status'] ?? ''));
    $isPaid = in_array($pv, ['verified', 'approved'], true) || in_array($ps, ['paid', 'completed', 'success', 'captured'], true);
    $underVerification = !$isPaid && (strpos($pv, 'pending') !== false || strpos($ps, 'verification') !== false);
    $payLater = !$isPaid && !$underVerification && (bool)preg_match('/hotel|arrival|cash on|at property|pay later|handover/i', $method);
    $cancelled = strpos($bs, 'cancel') !== false;
    $confirmedStates = ['confirmed', 'completed', 'checked in', 'checked out', 'checked_in', 'checked_out', 'active', 'ongoing', 'in progress', 'delivered', 'returned'];
    $nuConfirmed = $isNu && in_array(strtoupper((string)($c['nu_status'] ?? '')), ['CONFIRMED', 'BOOKED', 'TICKETED', 'ISSUED'], true);
    $status = $cancelled ? 'cancelled' : ((in_array($bs, $confirmedStates, true) || ($isHB && strtoupper((string)($c['hb_status'] ?? '')) === 'CONFIRMED') || $nuConfirmed) ? 'confirmed' : 'pending');

    $d = [
        'booking_id' => $str($b['id'] ?? ''),
        'booked_on' => ($t = strtotime($str($b['created_at'] ?? ''))) ? date('d M Y', $t) : '',
        'status' => $status,
        'helpline' => $str($ctx['helpline'] ?? ''),
        'portal_url' => $str($ctx['portal_url'] ?? ''),
        'issued_at' => $str($ctx['issued_at'] ?? ''),
        'total' => $total,
        'rows' => [], 'notes' => [], 'price_rows' => [], 'paid_rows' => [], 'cancellation' => [], 'policies' => [],
    ];
    if ($status === 'pending' && $underVerification) $d['status_note'] = 'Your payment is being verified. You will get an update as soon as it is approved.';
    elseif ($status === 'pending') $d['status_note'] = 'We will confirm your booking shortly.';

    $imageUrl = '';
    $guestsN = (int)($c['num_guests'] ?? 0) ?: ((int)($c['adults'] ?? 0) + (int)($c['children'] ?? 0));
    $guestRow = function (string $label) use ($name, $guestsN, $b, $str) {
        $extra = $guestsN > 1 ? ' +' . ($guestsN - 1) : '';
        return ['label' => $label, 'title' => $name . $extra,
            'lines' => [implode('  |  ', array_filter([voucherPhone($str($b['phone'] ?? '')), $str($b['email'] ?? '')]))]];
    };
    $fraud = ['Beware of fraudsters', ['WOW GOA will never ask for your password, OTP, CVV or card details. Contact us only on the official helpline'
        . ($d['helpline'] !== '' ? ' (' . $d['helpline'] . ')' : '') . ' or support@wowgoa.in.']];

    if ($isHotel) {
        // ── Hotel ──
        $hotelName = $first($b['hotel_name'] ?? '', $c['hotel_name'] ?? '');
        if ($hotelName === '') $hotelName = trim(preg_split('/\s+[—-]\s+/u', $str($b['item_name'] ?? 'Hotel stay'))[0]);
        $roomName = $first($c['room_name'] ?? '', $c['room_type_name'] ?? '', $c['selected_room_name'] ?? '', $b['room_type'] ?? '');
        $nights = (int)($c['nights'] ?? 0) ?: (int)($b['booking_days'] ?? 0);
        $in = $first($b['check_in_date'] ?? '', $c['check_in_date'] ?? '', $b['pickup_date'] ?? '');
        $out = $first($b['check_out_date'] ?? '', $c['check_out_date'] ?? '', $b['drop_date'] ?? '');
        if ($nights < 1 && $in !== '' && $out !== '') $nights = max(1, (int)round((strtotime($out) - strtotime($in)) / 86400));
        $rooms = (int)($c['num_rooms'] ?? ($c['rooms'] ?? 1)) ?: 1;
        $inTime = '02:00 PM'; $outTime = '11:00 AM';
        $hotel = null;

        if ($isHB) {
            $code = (int)($c['hb_hotel_code'] ?? 0) ?: (int)substr($itemId, 3);
            $hinfo = voucherHotelInfo($pdo, '', $code, true);
            $d['address'] = $first($hinfo['address'] ?? '', $b['pickup_loc'] ?? '');
            $imageUrl = $str($hinfo['image'] ?? '');
            $d['stars'] = preg_match('/(\d)/', (string)($c['category'] ?? ''), $m) ? (int)$m[1] : 0;
            if ($str($c['hb_reference'] ?? '') !== '') { $d['ref_label'] = 'Hotel Confirmation No'; $d['ref_value'] = $str($c['hb_reference']); }
            $supplier = $first($c['hb_supplier_name'] ?? '', 'Hotelbeds');
            $d['info_title'] = 'SUPPLIER INFORMATION';
            $d['info_lines'] = ['Payable through ' . $supplier . ', acting as agent for the service operating company, details of which can be provided upon request.'
                . ($str($c['hb_supplier_vat'] ?? '') !== '' ? ' VAT: ' . $str($c['hb_supplier_vat']) . '.' : '')
                . ($str($c['hb_reference'] ?? '') !== '' ? ' Reference: ' . $str($c['hb_reference']) . '.' : '')];
            if (($c['environment'] ?? '') === 'test') $d['info_lines'][] = 'TEST booking made in the Hotelbeds test environment. No real room is reserved.';
            $meal = $first($c['board'] ?? '', $b['meal_plan'] ?? '');
            $guestsN = $guestsN ?: (int)($c['adults'] ?? 0);
        } elseif ($isNu) {
            // Nuitee hotel: address, stars, photo and check-in times from Nuitee's hotel details (cached).
            $info = [];
            try {
                require_once __DIR__ . '/LiteApiService.php';
                $r = LiteApiService::hotel($str($c['nu_hotel_id'] ?? ''));
                if (!empty($r['success']) && is_array($r['hotel'] ?? null)) $info = $r['hotel'];
            } catch (Throwable $e) { $info = []; }
            $d['address'] = $first($c['hotel_address'] ?? '', $info['address'] ?? '', $b['pickup_loc'] ?? '');
            if (!empty($info['city']) && stripos($d['address'], (string)$info['city']) === false) $d['address'] .= ', ' . $info['city'];
            $d['stars'] = (int)($info['stars'] ?? 0);
            $imageUrl = $str($info['images'][0]['url'] ?? '');
            if ($str($info['checkin_time'] ?? '') !== '') $inTime = $clock($info['checkin_time']);
            if ($str($info['checkout_time'] ?? '') !== '') $outTime = $clock($info['checkout_time']);
            $conf = $str($c['nu_hotel_confirmation'] ?? '');
            $d['ref_label'] = $conf !== '' ? 'Hotel Confirmation No' : 'Booking Reference';
            $d['ref_value'] = $conf !== '' ? $conf : $str($c['nu_reference'] ?? '');
            $d['info_title'] = 'BOOKING INFORMATION';
            $d['info_lines'] = ['Booked by WOW GOA through our hotel partner. Partner reference: ' . $first($c['nu_reference'] ?? '', '—')
                . ($conf !== '' ? '. Hotel confirmation: ' . $conf : '') . '. Quote these if the hotel asks.'];
            if (($c['environment'] ?? '') === 'test') $d['info_lines'][] = 'TEST booking made in the Nuitee test environment. No real room is reserved.';
            if (($c['environment'] ?? '') === 'dummy') $d['info_lines'][] = 'DEMO / TEST BOOKING - NOT VALID FOR STAY: made to test the WOW GOA booking flow. Not sent to the hotel, no room is reserved and no payment is taken.';
            $meal = $first($c['board'] ?? '', $b['meal_plan'] ?? '');
            $guestsN = $guestsN ?: (int)($c['adults'] ?? 0);
        } else {
            $hid = $first($c['hotel_id'] ?? '', $itemId);
            $hinfo = voucherHotelInfo($pdo, $hid, 0, true);
            $hotel = $hinfo ?: null;
            if ($hinfo) {
                $d['address'] = $hinfo['address'];
                $d['stars'] = $hinfo['stars'];
                $d['contact_phone'] = $hinfo['phone'];
                $d['contact_email'] = $hinfo['email'];
                $imageUrl = $hinfo['image'];
                if ($hinfo['checkin_time'] !== '') $inTime = $hinfo['checkin_time'];
                if ($hinfo['checkout_time'] !== '') $outTime = $hinfo['checkout_time'];
            }
            if ($str($c['check_in_time'] ?? '') !== '') $inTime = $clock($c['check_in_time']);
            if ($str($c['check_out_time'] ?? '') !== '') $outTime = $clock($c['check_out_time']);
            if (($d['address'] ?? '') === '') $d['address'] = $first($c['hotel_location'] ?? '', $b['pickup_loc'] ?? '');
            $meal = $first($c['meal_plan'] ?? '', $b['meal_plan'] ?? '');
            if (!empty($b['assigned_room_no'])) { $d['ref_label'] = 'Room No'; $d['ref_value'] = $str($b['assigned_room_no']); }
        }
        if ($imageUrl === '') $imageUrl = $first($b['image'] ?? '');
        $d['title'] = $hotelName;

        $mealMap = ['EP' => 'Room Only', 'CP' => 'Breakfast included', 'MAP' => 'Breakfast and one main meal included', 'AP' => 'All meals included'];
        $mealText = $mealMap[strtoupper($meal)] ?? $meal;
        $roomBullets = [];
        if (!empty($c['selected_rooms']) && is_array($c['selected_rooms'])) {
            foreach ($c['selected_rooms'] as $r) {
                if (!is_array($r)) continue;
                $roomBullets[] = max(1, (int)($r['quantity'] ?? 1)) . ' x ' . $first($r['room_type_name'] ?? '', $r['rate_plan_name'] ?? '', 'Room')
                    . (isset($r['adults']) ? ' (' . (int)$r['adults'] . ' adult' . ((int)$r['adults'] === 1 ? '' : 's')
                        . (!empty($r['children']) ? ', ' . (int)$r['children'] . ' child' . ((int)$r['children'] === 1 ? '' : 'ren') : '') . ')' : '');
            }
            if (count($roomBullets) < 2) $roomBullets = [];
        }
        if (stripos($mealText, 'breakfast') !== false) $roomBullets[] = 'Breakfast included.';
        $guestsN = $guestsN ?: 1;

        $d['rows'][] = ['label' => $nights . ' Night' . ($nights === 1 ? '' : 's') . ' Stay', 'cols' => [
            ['Check-in', $day($in), 'after ' . $inTime],
            ['Check-out', $day($out), 'before ' . $outTime],
        ]];
        $d['rows'][] = $guestRow($guestsN . ' Guest' . ($guestsN === 1 ? '' : 's'));
        $d['rows'][] = ['label' => $rooms . ' Room' . ($rooms === 1 ? '' : 's'), 'title' => $roomName !== '' ? $roomName : 'Room',
            'lines' => [$mealText], 'bullets' => $roomBullets];

        $d['notes'] = [
            'For early check-in, extra bed or airport pickup, contact the property or our helpline in advance.',
            'Passport, Aadhaar, Driving Licence and Govt. ID are accepted as ID proof. Local IDs are accepted as per property policy.',
            'Show this voucher (printed or on your phone) at the front desk on arrival.',
        ];

        // Price breakup
        $pb = (isset($c['authoritative_price_breakdown']) && is_array($c['authoritative_price_breakdown'])) ? $c['authoritative_price_breakdown'] : [];
        if ($pb) {
            $roomCharge = $num($pb['room_total_with_markup'] ?? 0) ?: $num($pb['room_nights_subtotal'] ?? 0);
            $rowsP = [
                ['Room charges (' . $nights . ' night' . ($nights === 1 ? '' : 's') . ')', $roomCharge],
                ['Extra adult charges', $num($pb['extra_adult_charge'] ?? 0)],
                ['Extra child charges', $num($pb['extra_child_charge'] ?? 0)],
                ['Taxes (GST)', $num($pb['gst'] ?? 0)],
                ['Convenience fee', $num($pb['platform_fee'] ?? 0)],
                ['Driver / transfer charges', $num($pb['driver_charge'] ?? 0)],
            ];
            foreach ($rowsP as $r) if ($r[1] > 0) $d['price_rows'][] = [$r[0], $r[1], 'normal'];
            $sum = array_sum(array_column($d['price_rows'], 1));
            if ($sum - $total > 0.5) $d['price_rows'][] = ['Discount', $sum - $total, 'discount'];
        } else {
            $d['price_rows'][] = ['Room charges incl. taxes (' . $nights . ' night' . ($nights === 1 ? '' : 's') . ')', $total, 'normal'];
        }

        // Cancellation
        if ($isHB && !empty($c['cancellation']) && is_array($c['cancellation'])) {
            $net = $num($c['hb_total_net'] ?? 0);
            $first1 = true;
            foreach ($c['cancellation'] as $p) {
                if (!is_array($p)) continue;
                $fromDt = date_create((string)($p['from'] ?? ''));
                $from = $fromDt ? $fromDt->format('d M Y, h:i A') : '';
                $fee = $num($p['amount'] ?? 0);
                $feeInr = $net > 0 ? round($total * $fee / $net) : 0;
                $bookedTs = strtotime($str($b['created_at'] ?? '')) ?: time();
                if ($from !== '' && $first1) {
                    $d['cancellation'][] = $fromDt->getTimestamp() > $bookedTs
                        ? 'Free cancellation until ' . $from . ' (hotel local time).'
                        : 'Non-refundable: this rate cannot be cancelled free of charge.';
                }
                $first1 = false;
                $pct = $net > 0 ? (int)round($fee / $net * 100) : 0;
                $d['cancellation'][] = ($from !== '' ? 'From ' . $from . ': ' : '') . 'cancellation fee '
                    . ($feeInr > 0 ? VoucherPdf::inr($feeInr) : $fee . ' ' . $str($c['hb_currency'] ?? ''))
                    . ($pct > 0 ? ' (' . $pct . '% of booking amount)' : '') . '.';
            }
            $d['cancellation'][] = 'No-show or early departure: no refund.';
        }
        // Nuitee hotel: the rate's own cancellation rules, saved at booking.
        if ($isNu && !$d['cancellation']) {
            $rules = is_array($c['cancellation'] ?? null) ? $c['cancellation'] : [];
            if (empty($c['refundable']) || !$rules) {
                $d['cancellation'][] = empty($c['refundable'])
                    ? 'Non-refundable: this rate cannot be cancelled free of charge.'
                    : 'Free cancellation as per the hotel rate. Contact our helpline to cancel.';
            } else {
                $bookedTs = strtotime($str($b['created_at'] ?? '')) ?: time();
                foreach ($rules as $i => $p) {
                    if (!is_array($p)) continue;
                    $fromDt = date_create((string)($p['from'] ?? ''));
                    $from = $fromDt ? $fromDt->format('d M Y, h:i A') : '';
                    if ($i === 0 && $from !== '') {
                        $d['cancellation'][] = $fromDt->getTimestamp() > $bookedTs
                            ? 'Free cancellation until ' . $from . ' (hotel local time).'
                            : 'Non-refundable: this rate cannot be cancelled free of charge.';
                    }
                    $fee = $num($p['amount'] ?? 0);
                    $cur = strtoupper($str($p['currency'] ?? ''));
                    if ($fee > 0) $d['cancellation'][] = ($from !== '' ? 'From ' . $from . ': ' : '') . 'cancellation fee '
                        . (($cur === '' || $cur === 'INR') ? VoucherPdf::inr($fee) : $fee . ' ' . $cur) . '.';
                }
            }
            $d['cancellation'][] = 'No-show or early departure: no refund.';
        }
    } elseif ($isNuFlight) {
        // ── Flight (Nuitee) ──
        $hm = function ($v) use ($str) { $t = strtotime($str($v)); return $t ? date('h:i A', $t) : ''; };
        $segs = array_values(array_filter(is_array($c['segments'] ?? null) ? $c['segments'] : [], 'is_array'));
        $airlines = array_values(array_unique(array_filter(array_map(function ($s) use ($str) { return $str($s['airline'] ?? ''); }, $segs))));
        $d['title'] = $first($c['route'] ?? '', $b['item_name'] ?? '', 'Flight');
        $d['subtitle'] = trim(implode(' / ', $airlines) . ($str($c['fare_family'] ?? '') !== '' ? ' · ' . $str($c['fare_family']) . ' fare' : ''));
        // Same hero as the hotel voucher: location line with pin + photo on the right.
        // Legs: onward / return, or Flight 1, 2, 3… for multi-city (old bookings: by OUTBOUND / INBOUND).
        $legGroups = [];
        foreach ($segs as $sg) {
            $k = isset($sg['leg']) ? (int)$sg['leg'] : (strtoupper((string)($sg['direction'] ?? 'OUTBOUND')) === 'INBOUND' ? 1 : 0);
            $legGroups[$k][] = $sg;
        }
        ksort($legGroups);
        $legGroups = array_values($legGroups);
        $hasInbound = false;
        foreach ($segs as $sg) if (strtoupper((string)($sg['direction'] ?? '')) === 'INBOUND') $hasInbound = true;
        $isMultiCity = !$hasInbound && count($legGroups) > 1;
        $apt = function ($code, $nm) use ($str) { $code = $str($code); $nm = $str($nm); return $nm !== '' ? $nm . ($code !== '' ? ' (' . $code . ')' : '') : $code; };
        if ($isMultiCity) {
            $stops = [$apt($legGroups[0][0]['from'] ?? '', $legGroups[0][0]['from_name'] ?? '')];
            foreach ($legGroups as $g) { $l = $g[count($g) - 1]; $stops[] = $apt($l['to'] ?? '', $l['to_name'] ?? ''); }
            $d['address'] = implode(' → ', $stops) . ' · Multi-city';
        } elseif ($legGroups) {
            $o1 = $legGroups[0][0]; $oN = $legGroups[0][count($legGroups[0]) - 1];
            $d['address'] = $apt($o1['from'] ?? '', $o1['from_name'] ?? '') . ' → ' . $apt($oN['to'] ?? '', $oN['to_name'] ?? '')
                . (count($legGroups) > 1 ? ' · Round trip' : '');
        }
        $imageUrl = 'images/vouchers/flight.jpg';
        $pnr = $str($c['pnr'] ?? '');
        $d['ref_label'] = $pnr !== '' ? 'Airline PNR' : 'Booking Reference';
        $d['ref_value'] = $pnr !== '' ? $pnr : $first($c['nu_booking_ref'] ?? '', $c['nu_reference'] ?? '');
        $d['info_title'] = 'BOOKING INFORMATION';
        $d['info_lines'] = ['Booked by WOW GOA through our flight partner. Partner reference: ' . $first($c['nu_booking_ref'] ?? '', $c['nu_reference'] ?? '', '—')
            . ($pnr !== '' ? '. Airline PNR: ' . $pnr . ' (use it for web check-in on the airline website)' : '. The airline PNR is shared once the ticket is issued') . '.'];
        if (($c['environment'] ?? '') === 'test') $d['info_lines'][] = 'TEST booking made in the Nuitee test environment. No real ticket is issued.';
        if (($c['environment'] ?? '') === 'dummy') $d['info_lines'][] = 'DEMO / TEST BOOKING - NOT VALID FOR TRAVEL: made to test the WOW GOA booking flow. Not sent to the airline, no ticket is issued and no payment is taken.';

        foreach ($legGroups as $gi => $ls) {
            $label = $isMultiCity ? 'Flight ' . ($gi + 1) : ($gi === 0 ? 'Onward Flight' : 'Return Flight');
            $f = $ls[0]; $l = $ls[count($ls) - 1];
            $stops = count($ls) - 1;
            $d['rows'][] = ['label' => $label . ' · ' . ($stops ? $stops . ' stop' . ($stops > 1 ? 's' : '') : 'Non-stop'), 'cols' => [
                ['Departs', $day($f['depart'] ?? ''), $hm($f['depart'] ?? '') . ' · ' . $str($f['from'] ?? '') . ($str($f['from_name'] ?? '') !== '' ? ' ' . $str($f['from_name']) : '')],
                ['Arrives', $day($l['arrive'] ?? ''), $hm($l['arrive'] ?? '') . ' · ' . $str($l['to'] ?? '') . ($str($l['to_name'] ?? '') !== '' ? ' ' . $str($l['to_name']) : '')],
            ]];
            $lines = [];
            foreach ($ls as $s) {
                $lines[] = $str($s['flight_no'] ?? '') . '  ' . $str($s['from'] ?? '') . ' ' . $hm($s['depart'] ?? '') . ' → ' . $str($s['to'] ?? '') . ' ' . $hm($s['arrive'] ?? '')
                    . ($str($s['airline'] ?? '') !== '' ? '  (' . $str($s['airline']) . ($str($s['operated_by'] ?? '') !== '' ? ', operated by ' . $str($s['operated_by']) : '') . ')' : '');
            }
            $d['rows'][] = ['label' => count($ls) . ' Flight' . (count($ls) > 1 ? 's' : ''), 'title' => implode(', ', array_map(function ($s) use ($str) { return $str($s['flight_no'] ?? ''); }, $ls)), 'lines' => $lines];
        }
        $pax = array_values(array_filter(is_array($c['passengers'] ?? null) ? $c['passengers'] : [], 'is_array'));
        $typeName = ['ADT' => 'Adult', 'CHD' => 'Child', 'INF' => 'Infant'];
        $paxLines = array_map(function ($p) use ($str, $typeName) {
            return trim($str($p['title'] ?? '') . ' ' . $str($p['first_name'] ?? '') . ' ' . $str($p['last_name'] ?? '')) . ' (' . ($typeName[$str($p['type'] ?? 'ADT')] ?? 'Adult') . ')';
        }, $pax);
        $d['rows'][] = ['label' => max(1, count($pax)) . ' Traveller' . (count($pax) === 1 ? '' : 's'), 'title' => $paxLines[0] ?? $name,
            'lines' => array_merge(array_slice($paxLines, 1), [implode('  |  ', array_filter([voucherPhone($str($b['phone'] ?? '')), $str($b['email'] ?? '')]))])];
        $bag = [];
        $bag[] = (int)($c['checked_kg'] ?? 0) > 0 ? 'Check-in baggage: ' . (int)$c['checked_kg'] . ' kg per adult' : 'Check-in baggage: not included';
        if ((int)($c['cabin_kg'] ?? 0) > 0) $bag[] = 'Cabin baggage: ' . (int)$c['cabin_kg'] . ' kg per adult';
        foreach ((is_array($c['extras'] ?? null) ? $c['extras'] : []) as $x) {
            if (is_array($x) && $str($x['label'] ?? '') !== '') $bag[] = 'Added: ' . $str($x['label']) . ($str($x['segment'] ?? '') !== '' ? ' (' . $str($x['segment']) . ')' : '');
        }
        $d['rows'][] = ['label' => 'Baggage & Extras', 'title' => !empty($c['refundable']) ? 'Refundable fare' : 'Non-refundable fare', 'lines' => $bag];
        // Airport notes go in Travel Terms (page 2), so the photo hero still fits page 1 like the hotel voucher.
        $d['notes'] = [];
        $extrasInr = $num($c['extras_inr'] ?? 0);
        $d['price_rows'][] = ['Airfare incl. taxes and fees', max(0, $total - $extrasInr), 'normal'];
        if ($extrasInr > 0) $d['price_rows'][] = ['Bags and seats', $extrasInr, 'normal'];
        $d['cancellation'][] = !empty($c['refundable'])
            ? 'Refundable fare: the airline cancellation fee applies. Contact our helpline to cancel or change.'
            : 'Non-refundable fare: no refund on cancellation (some airport taxes may be refundable).';
        $d['cancellation'][] = 'No-show: the fare is not refunded.';
        $d['policies_title'] = 'Travel Terms';
        $d['policies'] = [
            ['At the airport', [
                'Reach the airport at least 2 hours before departure. Check-in counters close 45 to 60 minutes before departure.',
                'Do web check-in on the airline website using the Airline PNR on page 1.',
            ]],
            ['ID proof', [
                'Every traveller needs a valid photo ID matching the name on the ticket (Aadhaar, Passport, Driving Licence or Voter ID).',
                'Infants and children need age proof.',
            ]],
            ['Changes and cancellation', ['Name changes are not allowed. Date or flight changes follow the airline rules and fare difference.']],
            $fraud,
        ];
    } elseif ($isVehicle) {
        // ── Vehicle ──
        $days = (int)($b['booking_days'] ?? 0) ?: max(1, (int)round((strtotime($str($b['drop_date'] ?? '')) - strtotime($str($b['pickup_date'] ?? ''))) / 86400));
        $d['title'] = $first($b['vehicle_name'] ?? '', $b['assigned_vehicle_model'] ?? '', $b['item_name'] ?? '', $isChauffeurTaxi ? 'Chauffeur taxi' : 'Vehicle rental');
        $withDriver = $isChauffeurTaxi || (!empty($b['driver_required']) && $b['driver_required'] !== '0');
        $d['subtitle'] = $isChauffeurTaxi ? 'Chauffeur-driven taxi' : ($withDriver ? 'With driver' : 'Self-drive rental');
        $plate = $str($b['assigned_vehicle_plate'] ?? '');
        if ($plate !== '') { $d['ref_label'] = 'Vehicle No'; $d['ref_value'] = $plate; }
        $imageUrl = $first($b['vehicle_image'] ?? '', $b['image'] ?? '');
        $pick = $first($b['pickup_loc'] ?? '', $b['pickup_location'] ?? '', 'Goa');
        $drop = $first($b['drop_loc'] ?? '', $b['drop_location'] ?? '', $pick);
        $d['rows'][] = ['label' => $days . ' Day' . ($days === 1 ? '' : 's') . ($isChauffeurTaxi ? ' Taxi' : ' Rental'), 'cols' => [
            ['Pickup', $day($b['pickup_date'] ?? ''), 'at ' . $clock($first($b['pickup_time'] ?? '', '10:00 AM'))],
            ['Drop', $day($first($b['drop_date'] ?? '', $b['return_date'] ?? '')), 'by ' . $clock($first($b['drop_time'] ?? '', '10:00 AM'))],
        ]];
        $d['rows'][] = ['label' => 'Locations', 'cols' => [['Pickup location', $pick, ''], ['Drop location', $drop, '']]];
        $d['rows'][] = $guestRow('Customer');
        $vehLines = [$plate !== '' ? 'Registration: ' . $plate : ($isChauffeurTaxi ? 'Cab and chauffeur details are shared prior to pickup.' : 'Registration number is shared at handover.')];
        if ($withDriver) {
            $drv = $str($b['assigned_driver_name'] ?? '');
            $vehLines[] = $drv !== '' ? 'Driver: ' . $drv . ($str($b['assigned_driver_phone'] ?? '') !== '' ? ' (' . $str($b['assigned_driver_phone'] ?? '') . ')' : '') : 'Driver details are shared before pickup.';
        }
        $d['rows'][] = ['label' => '1 Vehicle', 'title' => $d['title'], 'lines' => $vehLines];
        $twoWheeler = !$isChauffeurTaxi && (in_array($type, ['bike', 'scooter'], true)
            || preg_match('/\b(bike|scooter|scooty|activa|dio|jupiter|ntorq|access|fascino|pulsar|enfield|bullet|classic 350|himalayan|duke|vespa|aerox|burgman)\b/i', $d['title']));
        $d['notes'] = $isChauffeurTaxi
            ? [
                'No Driving Licence or security deposit is required for chauffeur-driven taxi bookings.',
                'Keep a Govt. photo ID handy and be ready at your pickup point 10 minutes before scheduled time.',
                'Our verified Goa chauffeur will coordinate with you ahead of pickup.',
            ]
            : array_values(array_filter([
                'Carry your original physical Driving Licence and a Govt. photo ID for handover.',
                $twoWheeler ? 'Helmets are mandatory for rider and pillion on all two-wheelers in Goa.' : '',
                'Return the vehicle with the same fuel level as at handover.',
                'For airport delivery, our executive meets you outside arrivals.',
            ]));
        $driverCharge = $num($b['driver_charge'] ?? 0);
        $disc = $num($b['tier_discount_applied'] ?? 0);
        $base = $total - $driverCharge + $disc;
        $d['price_rows'][] = ['Rental charges (' . $days . ' day' . ($days === 1 ? '' : 's') . ')', $base, 'normal'];
        if ($driverCharge > 0) $d['price_rows'][] = ['Driver charges', $driverCharge, 'normal'];
        if ($disc > 0) $d['price_rows'][] = ['Member discount', $disc, 'discount'];
        $dep = $num($b['deposit_amount'] ?? 0);
        $d['policies_title'] = 'Rental Terms';
        $d['policies'] = [
            ['Documents', ['Original Driving Licence valid for the vehicle class, plus a Govt. photo ID (Aadhaar / Passport / Voter ID).', 'The person who booked must be present at handover.']],
            ['Safety', [$twoWheeler ? 'Helmets for rider and pillion at all times.' : 'Seat belts for all passengers at all times.', 'No driving under the influence of alcohol.']],
            ['Fuel, damage and deposit', ['Return with the same fuel level as at handover. Fuel used is chargeable.', ($dep > 0 ? 'Refundable security deposit of ' . VoucherPdf::inr($dep) . ' is collected at handover. ' : '') . 'Damage, fines and challans during the rental are the renter\'s responsibility.']],
            $fraud,
        ];
    } else {
        // ── Activity / package / other ──
        $d['title'] = $first($b['package_name'] ?? '', $b['item_name'] ?? '', 'Your booking');
        $imageUrl = $first($b['image'] ?? '');
        $start = $first($b['departure_date'] ?? '', $b['pickup_date'] ?? '', $b['check_in_date'] ?? '');
        $end = $first($b['return_date'] ?? '', $b['drop_date'] ?? '', $b['check_out_date'] ?? '');
        $d['address'] = $first($b['pickup_loc'] ?? '');
        $cols = [['Starts', $day($start), $str($b['pickup_time'] ?? '') !== '' ? 'at ' . $clock($b['pickup_time']) : '']];
        if ($end !== '' && $end !== $start) $cols[] = ['Ends', $day($end), ''];
        $d['rows'][] = ['label' => $first($b['duration'] ?? '', 'Schedule'), 'cols' => $cols];
        $d['rows'][] = $guestRow(($guestsN ?: 1) . ' Guest' . (($guestsN ?: 1) === 1 ? '' : 's'));
        $d['notes'] = [
            'Carry a Govt. photo ID and show this voucher (printed or on your phone).',
            'Please reach the meeting point 15 minutes before the start time.',
        ];
        $d['price_rows'][] = ['Booking charges (incl. taxes)', $total, 'normal'];
    }

    // Paid amount row (page 1)
    if ($cancelled) {
        $d['paid'] = ['label' => 'Booking Amount', 'text' => VoucherPdf::inr($total), 'pill' => 'Cancelled', 'tone' => 'red'];
    } elseif ($isPaid && $due > 0.5) {
        $d['paid'] = ['text' => VoucherPdf::inr($paidAmt ?: ($total - $due)) . ' Paid', 'pill' => VoucherPdf::inr($due) . ' due', 'tone' => 'amber'];
    } elseif ($isPaid) {
        $d['paid'] = ['text' => VoucherPdf::inr($total) . ' Paid', 'pill' => 'Payment received', 'tone' => 'green'];
    } elseif ($underVerification) {
        $d['paid'] = ['label' => 'Amount', 'text' => VoucherPdf::inr($total), 'pill' => 'Payment under verification', 'tone' => 'amber'];
    } elseif ($payLater) {
        $d['paid'] = ['label' => 'Amount', 'text' => VoucherPdf::inr($total), 'pill' => 'Pay at ' . ($isHotel ? 'hotel' : 'handover'), 'tone' => 'amber'];
    } else {
        $d['paid'] = ['label' => 'Amount', 'text' => VoucherPdf::inr($total), 'pill' => 'Payment pending', 'tone' => 'amber'];
    }

    // Paid / due lines under the total (page 2)
    if ($wallet > 0) $d['paid_rows'][] = ['Paid from WOW GOA wallet', $wallet];
    if ($isPaid) {
        $viaAmt = ($paidAmt > 0 ? $paidAmt : $total - $due) - $wallet;
        if ($viaAmt > 0.5) $d['paid_rows'][] = ['Paid via ' . $method, $viaAmt];
    } elseif ($underVerification) {
        $d['paid_rows'][] = ['Paid via ' . $method . ' (under verification)', max(0, $total - $wallet)];
    }
    if ($isPaid && $due > 0.5) $d['due'] = ['Balance due' . ($isHotel ? ' at check-in' : ' at handover'), $due];
    elseif (!$isPaid && !$underVerification && !$cancelled) $d['due'] = [$payLater ? 'Payable ' . ($isHotel ? 'at check-in' : 'at handover') : 'Amount payable', max(0, $total - $wallet)];

    // Cancellation from the vendor policy snapshot, else a plain text policy
    if (!$d['cancellation']) {
        // The vendor's policy saved on the booking (their Cancellation Policy screen at booking time).
        // Older bookings without a saved copy use the vendor's current active policy.
        $snap = json_decode((string)($b['cancellation_policy_snapshot'] ?? ''), true);
        if ((!is_array($snap) || empty($snap['rules'])) && !$isHB && $str($b['vendor_id'] ?? '') !== '' && is_file(__DIR__ . '/BookingService.php')) {
            try {
                require_once __DIR__ . '/BookingService.php';
                if (class_exists('BookingService') && method_exists('BookingService', 'getVendorCancellationPolicy')) {
                    $snap = BookingService::getVendorCancellationPolicy($pdo, $str($b['vendor_id']), $isHotel ? 'hotel' : ($isVehicle ? 'vehicle' : (in_array($type, ['activity', 'sightseeing'], true) ? 'activity' : 'all')));
                }
            } catch (Throwable $e) { $snap = null; }
        }
        if (is_array($snap) && !empty($snap['rules']) && is_array($snap['rules'])) {
            $word = $isHotel ? 'check-in' : ($isVehicle ? 'pickup' : 'the start');
            foreach ($snap['rules'] as $r) {
                if (!is_array($r) || $str($r['rule_description'] ?? '') === '') continue;
                $txt = str_ireplace(['before service', 'after service starts'], ['before ' . $word, 'after ' . $word], $str($r['rule_description']));
                $d['cancellation'][] = ucfirst($txt) . '.';
            }
            $hasAfter = (bool)preg_grep('/\bafter\b/i', $d['cancellation']);
            if (!$hasAfter && isset($snap['allow_after_service_starts']) && !$snap['allow_after_service_starts']) {
                $d['cancellation'][] = 'Cancellations are not allowed after ' . ($isHotel ? 'check-in' : 'the service starts') . '.';
            }
        }
    }
    if (!$d['cancellation'] && $first($c['cancellation_policy'] ?? '') !== '') $d['cancellation'][] = $first($c['cancellation_policy']);
    // The hotel's own cancellation note from their portal (Add / Edit Hotel -> Policies)
    $hotelCancelNote = ($isHotel && is_array($hotel)) ? $str($hotel['cancel_note'] ?? '') : '';
    if ($hotelCancelNote !== '' && !in_array($hotelCancelNote, $d['cancellation'], true)) {
        $d['cancellation'][] = $d['cancellation'] ? 'Hotel note: ' . $hotelCancelNote : $hotelCancelNote;
    }
    if (!$d['cancellation']) $d['cancellation'][] = 'As per the ' . ($isHotel ? 'property' : 'provider') . ' cancellation policy. Contact our helpline for help with changes or cancellation.';
    $d['cancellation'] = array_map(function ($t) { return preg_replace('/\.\.$/', '.', $t); }, $d['cancellation']);

    // Hotel policies
    if ($isHotel) {
        $d['policies_title'] = 'Hotel Policies';
        // Standard sections + what the hotel vendor set in their portal (Add / Edit Hotel -> Policies step)
        $vendorSections = (is_array($hotel) && !empty($hotel['policies'])) ? $hotel['policies'] : [];
        $d['policies'] = array_merge([
            ['Guest profile and ID proof', ['Primary guest should be at least 18 years of age.', 'Every adult guest needs a valid photo ID: Passport, Aadhaar, Driving Licence or Govt. ID. Local IDs as per property policy.']],
            ['Check-in and check-out', ['Check-in after ' . ($inTime ?? '02:00 PM') . ', check-out before ' . ($outTime ?? '11:00 AM') . '.', 'Early check-in and late check-out depend on availability and may be chargeable.']],
        ], $vendorSections, [
            ['At the property', ['Extra beds, food and other services not in this booking are paid directly at the property.', 'The property may refuse entry without valid ID or if house rules are not followed.']],
        ]);
        $d['policies'][] = $fraud;
    } elseif (!$isVehicle && !$isNuFlight) {
        $d['policies_title'] = 'Terms';
        $d['policies'] = [
            ['ID proof', ['Carry a valid Govt. photo ID for every guest.']],
            ['Timings', ['Late arrival may shorten the experience. No-shows are not refunded.']],
            $fraud,
        ];
    }

    $d['image_jpeg'] = $imageUrl !== '' ? voucherFetchJpeg($imageUrl) : null;
    return $d;
}

/** 9916933476 / 919916933476 -> +91 9916933476 (other formats unchanged). */
function voucherPhone(string $p): string {
    $d = preg_replace('/\D/', '', $p);
    if (strlen($d) === 10) return '+91 ' . $d;
    if (strlen($d) === 12 && strpos($d, '91') === 0) return '+91 ' . substr($d, 2);
    return $p;
}

/**
 * May this signed-in user see / download this booking's voucher?
 * Staff: any booking. Vendor: own bookings (fleet aliases included). B2B: own partner bookings.
 * Driver: assigned trips. Customer: booking phone (last 10 digits) or email matches their account.
 */
function voucherUserCanSeeBooking(array $u, array $b): bool {
    $role = strtolower(trim((string)($u['role'] ?? '')));
    $uid = trim((string)($u['id'] ?? ''));
    if (in_array($role, ['admin', 'superadmin', 'super_admin', 'subadmin', 'sub_admin'], true)) return true;
    if (strpos($role, 'vendor') !== false) {
        $aliases = ['vendor-1' => 'u-4', 'vendor-2' => 'u-4', 'vendor-3' => 'u-5', 'hotel_vendor' => 'u-5', 'vendor-4' => 'u-6'];
        $vid = trim((string)($b['vendor_id'] ?? ''));
        return $vid !== '' && $uid !== '' && ($aliases[$vid] ?? $vid) === ($aliases[$uid] ?? $uid);
    }
    if (in_array($role, ['b2b', 'agent'], true)) return $uid !== '' && trim((string)($b['b2b_partner_id'] ?? '')) === $uid;
    if ($role === 'driver') return $uid !== '' && trim((string)($b['assigned_driver_id'] ?? '')) === $uid;
    $up = substr(preg_replace('/\D/', '', (string)($u['phone'] ?? '')), -10);
    if (strlen($up) !== 10 && preg_match('/^c_(\d{10})$/', $uid, $m)) $up = $m[1];
    $bp = substr(preg_replace('/\D/', '', (string)($b['phone'] ?? '')), -10);
    if (strlen($up) === 10 && $up === $bp) return true;
    $ue = strtolower(trim((string)($u['email'] ?? '')));
    return $ue !== '' && $ue === strtolower(trim((string)($b['email'] ?? '')));
}

/** Helpline, portal link and issue time printed on the voucher. */
function voucherContext(PDO $pdo, array $b): array {
    $helpline = '+91 9916933476';
    $vid = trim((string)($b['vendor_id'] ?? ''));
    if ($vid !== '') {
        try {
            $q = $pdo->prepare('SELECT phone FROM vendor_websites WHERE vendor_id = ? LIMIT 1');
            $q->execute([$vid]);
            $p = trim((string)$q->fetchColumn());
            if ($p !== '') $helpline = $p;
        } catch (Throwable $e) {}
    }
    $host = preg_replace('/[^a-zA-Z0-9.\-:]/', '', $_SERVER['HTTP_HOST'] ?? '');
    if ($host === '' || stripos($host, 'localhost') !== false || strpos($host, '127.0.0.1') !== false) $host = 'wowgoa.in';
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    if ($host === 'wowgoa.in') $scheme = 'https';
    return ['helpline' => $helpline, 'portal_url' => $scheme . '://' . $host . '/customer', 'issued_at' => date('d M Y, h:i A') . ' (UTC)'];
}

/**
 * Public details of a hotel for vouchers: address, stars, contact, photo, check-in/out times, policies.
 * $hbCode > 0 = Hotelbeds hotel (content cache; remote lookup only when $allowRemote). [] if unknown.
 */
function voucherHotelInfo(PDO $pdo, string $hotelId, int $hbCode = 0, bool $allowRemote = false): array {
    $str = function ($v) { return is_scalar($v) ? trim((string)$v) : ''; };
    $clock = function ($v) use ($str) {
        $v = $str($v);
        $t = $v !== '' ? strtotime('2000-01-01 ' . $v) : false;
        return $t ? date('h:i A', $t) : $v;
    };
    $out = ['source' => '', 'name' => '', 'address' => '', 'stars' => 0, 'phone' => '', 'email' => '', 'image' => '',
        'checkin_time' => '', 'checkout_time' => '', 'policies' => []];
    if ($hbCode > 0) {
        if (!is_file(__DIR__ . '/HotelbedsService.php')) return [];
        try {
            require_once __DIR__ . '/HotelbedsService.php';
            $info = $allowRemote ? (HotelbedsService::content([$hbCode])[$hbCode] ?? []) : HotelbedsService::cachedContent($hbCode);
        } catch (Throwable $e) { $info = []; }
        if (!$info) return [];
        $out['source'] = 'hotelbeds';
        $out['address'] = implode(', ', array_filter([$str($info['address'] ?? ''), $str($info['city'] ?? '')]));
        $out['image'] = $str(($info['images'] ?? [])[0] ?? '');
        return $out;
    }
    if ($hotelId === '' || strlen($hotelId) > 120) return [];
    try {
        $q = $pdo->prepare('SELECT * FROM hotels WHERE id = ? LIMIT 1');
        $q->execute([$hotelId]);
        $h = $q->fetch(PDO::FETCH_ASSOC);
    } catch (Throwable $e) { $h = false; }
    if (!$h) return [];
    $parts = [];
    foreach (['address', 'location', 'city', 'state'] as $k) {
        $v = $str($h[$k] ?? '');
        if ($v !== '' && stripos(implode(', ', $parts), $v) === false) $parts[] = $v;
    }
    if ($str($h['pincode'] ?? '') !== '') $parts[] = $str($h['pincode']);
    $imgs = json_decode((string)($h['images_json'] ?? ''), true);
    [$policies, $cancelNote] = voucherVendorHotelPolicies((string)($h['policies_json'] ?? ''));
    // The hotel vendor's current cancellation rules (used when a booking has no saved copy)
    $vendorRules = [];
    $vendorAllowAfter = null;
    if ($str($h['vendor_id'] ?? '') !== '' && is_file(__DIR__ . '/BookingService.php')) {
        try {
            require_once __DIR__ . '/BookingService.php';
            $pol = BookingService::getVendorCancellationPolicy($pdo, $str($h['vendor_id']), 'hotel');
            if (is_array($pol)) {
                foreach ((array)($pol['rules'] ?? []) as $r) {
                    if (is_array($r) && $str($r['rule_description'] ?? '') !== '') $vendorRules[] = ['rule_description' => $str($r['rule_description'])];
                }
                $vendorAllowAfter = isset($pol['allow_after_service_starts']) ? (int)$pol['allow_after_service_starts'] : null;
            }
        } catch (Throwable $e) {}
    }
    return array_merge($out, [
        'source' => 'hotel',
        'name' => $str($h['name'] ?? ''),
        'address' => implode(', ', $parts),
        'stars' => max(0, min(5, (int)($h['stars'] ?? 0))),
        'phone' => $str($h['phone'] ?? ''),
        'email' => $str($h['email'] ?? ''),
        'image' => $str($h['image'] ?? '') ?: (is_array($imgs) ? $str($imgs[0] ?? '') : ''),
        'checkin_time' => $str($h['checkin_time'] ?? '') !== '' ? $clock($h['checkin_time']) : '',
        'checkout_time' => $str($h['checkout_time'] ?? '') !== '' ? $clock($h['checkout_time']) : '',
        'policies' => $policies,
        'cancel_note' => $cancelNote,
        'cancellation_policy' => $vendorRules ? ['rules' => $vendorRules, 'allow_after_service_starts' => $vendorAllowAfter] : null,
    ]);
}

/**
 * Policies the hotel vendor set in their portal (hotels.policies_json, saved by the Add / Edit Hotel wizard)
 * as voucher sections [[heading, [lines]], ...], plus their own cancellation note.
 */
function voucherVendorHotelPolicies(string $json): array {
    $pj = json_decode($json, true);
    if (!is_array($pj)) return [[], ''];
    $lines = function ($v) {
        $items = is_array($v) ? $v : preg_split('/\r\n|\r|\n/', (string)$v);
        $items = array_map(function ($x) {
            return is_scalar($x) ? trim(preg_replace('/^[-*\x{2022}]\s*/u', '', trim((string)$x))) : '';
        }, $items);
        return array_values(array_filter($items, function ($x) { return $x !== ''; }));
    };
    $couples = ['allowed' => 'Unmarried couples are allowed.', 'not allowed' => 'Unmarried couples are not allowed.',
        'with id proof' => 'Unmarried couples are allowed with valid ID proof.'];
    $known = ['child_policy' => 'Children and extra beds', 'smoking_policy' => 'Smoking', 'pet_policy' => 'Pets',
        'unmarried_couple_policy' => 'Couples', 'property_rules' => 'House rules'];
    $out = [];
    foreach ($known as $k => $heading) {
        if (!isset($pj[$k])) continue;
        $items = $lines($pj[$k]);
        if ($k === 'unmarried_couple_policy' && $items) $items = [$couples[strtolower($items[0])] ?? $items[0]];
        if ($items) $out[] = [$heading, $items];
    }
    foreach ($pj as $k => $v) {   // anything else the vendor saved
        if (is_int($k) || isset($known[$k]) || $k === 'cancellation_policy') continue;
        $items = $lines($v);
        if ($items) $out[] = [ucfirst(str_replace('_', ' ', (string)$k)), $items];
    }
    $cancel = isset($pj['cancellation_policy']) ? implode(' ', $lines($pj['cancellation_policy'])) : '';
    return [$out, $cancel];
}

/**
 * JPEG bytes for a voucher photo (http(s) URL or a file inside the project), or null.
 * Remote fetch: https/http only, public IPs only, small timeout, max 4 MB.
 */
function voucherFetchJpeg(string $src): ?string {
    $src = trim($src);
    if ($src === '') return null;
    $bytes = null;
    if (preg_match('#^https?://#i', $src)) {
        if (!function_exists('curl_init')) return null;
        $u = parse_url($src);
        $host = strtolower($u['host'] ?? '');
        if ($host === '' || $host === 'localhost') return null;
        if (stripos($host, 'images.unsplash.com') !== false) {   // ask for a small JPEG
            parse_str($u['query'] ?? '', $qs);
            unset($qs['auto']);
            $qs['fm'] = 'jpg'; $qs['w'] = '640'; $qs['q'] = '75';
            $src = 'https://' . $host . ($u['path'] ?? '') . '?' . http_build_query($qs);
        }
        $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : (@gethostbynamel($host) ?: []);
        if (!$ips) return null;
        foreach ($ips as $ip) {
            if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return null;
        }
        $port = strtolower($u['scheme'] ?? 'https') === 'http' ? 80 : 443;
        $opts = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => 8,
            CURLOPT_HTTPHEADER => ['Accept: image/jpeg,image/*;q=0.5'],
            CURLOPT_USERAGENT => 'WOWGOA-Voucher/1.0',
            CURLOPT_RESOLVE => [$host . ':' . $port . ':' . $ips[0]],
        ];
        if (defined('CURLOPT_PROTOCOLS')) $opts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTPS | CURLPROTO_HTTP;
        if (PHP_OS_FAMILY === 'Windows' && !ini_get('curl.cainfo') && !ini_get('openssl.cafile') && defined('CURLSSLOPT_NATIVE_CA')) {
            $opts[CURLOPT_SSL_OPTIONS] = CURLSSLOPT_NATIVE_CA;
        }
        $ch = curl_init($src);
        curl_setopt_array($ch, $opts);
        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        if ($raw === false || $code !== 200 || strlen($raw) > 4 * 1024 * 1024) return null;
        $bytes = $raw;
    } else {
        $root = realpath(dirname(__DIR__));
        $rel = ltrim(str_replace('\\', '/', parse_url($src, PHP_URL_PATH) ?: ''), '/');
        foreach ([__DIR__ . '/' . $rel, dirname(__DIR__) . '/' . $rel, dirname(__DIR__) . '/frontend/public/' . $rel] as $cand) {
            $real = realpath($cand);
            if ($real && $root && strpos($real, $root) === 0 && is_file($real) && filesize($real) <= 4 * 1024 * 1024) {
                $bytes = (string)file_get_contents($real);
                break;
            }
        }
    }
    if (!$bytes) return null;
    $info = @getimagesizefromstring($bytes);
    return ($info && ($info[2] ?? 0) === IMAGETYPE_JPEG) ? $bytes : null;
}
