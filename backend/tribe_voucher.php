<?php
/**
 * WOWGOA Tribe - "Stranger Trips" booking voucher and booking emails.
 *
 * The voucher uses the SAME design as every other WOW GOA service:
 *   - on screen: frontend VoucherDocument (fed by tribe_voucher_data)
 *   - PDF: VoucherPdf::buildBookingVoucher() (tribe_voucher_pdf, and attached to the confirmation email)
 * Only the booking's own customer (verified email) or WOW GOA staff can see it.
 *
 * Emails (existing SMTP sender, sendSmtpEmail): seat held (with payment details), payment received, confirmed
 * (voucher PDF attached), payment not verified, cancelled, hold expired. Sending never blocks or undoes a booking.
 */

const TRIBE_HELPLINE = '+91 9916933476';

/** Customer-facing site address for links in emails (wowgoa.in on live, never localhost). */
function tribeSiteUrl(): string {
    $host = preg_replace('/[^a-zA-Z0-9.\-:]/', '', $_SERVER['HTTP_HOST'] ?? '');
    if ($host === '' || stripos($host, 'localhost') !== false || strpos($host, '127.0.0.1') !== false) $host = 'wowgoa.in';
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'https';
    return $scheme . '://' . $host;
}

function tribeInr($v): string {
    return 'INR ' . number_format((float)$v, (float)$v == floor((float)$v) ? 0 : 2);
}

function tribeIstStamp(?string $utc): string {
    if (!$utc) return '';
    try { return (new DateTime($utc, new DateTimeZone('UTC')))->setTimezone(new DateTimeZone('Asia/Kolkata'))->format('D, d M Y, h:i A') . ' IST'; } catch (Throwable $e) { return (string)$utc; }
}

function tribeNiceDay(string $ymd): string {
    $t = strtotime($ymd . ' 00:00:00 UTC');
    return $t ? gmdate('D, d M Y', $t) : $ymd;
}

/**
 * Voucher data for one Tribe booking, in the shape VoucherPdf::buildBookingVoucher() and the on-screen
 * VoucherDocument use (title, rows, price_rows, paid, cancellation, policies, ...). Never includes WOW GOA's
 * hotel cost or markup.
 */
function tribeVoucherData(PDO $pdo, array $b, bool $forPdf = false): array {
    $dep = tribeLoadDeparture($pdo, $b['departure_id']) ?: [];
    $hotel = $dep ? tribeLoadHotel($pdo, $dep['hotel_id']) : null;
    $content = $dep ? tribeContentOut($dep) : ['gallery' => [], 'itinerary' => [], 'pickup_info' => '', 'policies' => ''];
    $trav = json_decode((string)($b['travellers_json'] ?? ''), true) ?: [];
    $snap = json_decode((string)($b['price_snapshot_json'] ?? ''), true) ?: [];
    $allocs = tribeAllocationsFor($pdo, $b['id']);
    $total = (float)$b['grand_total'];
    $status = $b['status'];
    $nights = $dep ? tribeNights($dep['start_date'], $dep['end_date']) : 0;
    $seat = $b['booking_kind'] === 'STRANGER';
    $shared = $seat && ($b['room_option'] ?? '') === 'SHARED';
    $anyGenderLegacy = ($b['share_pref'] ?? '') === 'ANY_GENDER';

    $d = [
        'booking_id' => $b['code'],
        'booked_on' => ($t = strtotime((string)$b['created_at'] . ' UTC')) ? gmdate('d M Y', $t) : '',
        'status' => $status === 'CONFIRMED' ? 'confirmed' : (in_array($status, ['CANCELLED', 'EXPIRED'], true) ? 'cancelled' : 'pending'),
        'helpline' => TRIBE_HELPLINE,
        'portal_url' => tribeSiteUrl() . '/customer?tab=stranger-trips',
        'issued_at' => gmdate('d M Y, H:i') . ' (UTC)',
        'ref_label' => 'Trip code', 'ref_value' => $dep['code'] ?? '',
        'title' => $dep['title'] ?? 'Stranger Trip',
        'subtitle' => 'WOWGOA Tribe · Stranger Trips · ' . ($nights + 1) . 'D/' . $nights . 'N group trip',
        'address' => trim(($hotel['name'] ?? '') . (!empty($hotel['city']) ? ', ' . $hotel['city'] : ', Goa')),
        'stars' => 0,
        'total' => $total,
        'rows' => [], 'notes' => [], 'price_rows' => [], 'paid_rows' => [], 'cancellation' => [], 'policies' => [],
        'image_url' => $content['gallery'][0] ?? '',
    ];
    if ($status === 'PAYMENT_SUBMITTED') $d['status_note'] = 'Your payment is being verified. Your seat is confirmed as soon as it is approved.';
    elseif (in_array($status, ['HELD', 'PAYMENT_REJECTED'], true)) $d['status_note'] = 'Your seat is held until ' . tribeIstStamp($b['hold_expires_at']) . '. Pay and submit your UTR before then.';
    elseif ($status === 'EXPIRED') $d['status_note'] = 'This booking was released because payment was not completed in time.';

    // Page 1 rows
    if ($dep) {
        $d['rows'][] = ['label' => ($nights + 1) . ' Days / ' . $nights . ' Nights', 'cols' => [
            ['Starts', tribeNiceDay($dep['start_date']), 'Check-in from 2:00 PM'],
            ['Ends', tribeNiceDay($dep['end_date']), 'Check-out by 11:00 AM'],
        ]];
    }
    $contact = implode('  |  ', array_filter([(string)($b['phone'] ?? ''), (string)($b['email'] ?? '')]));
    if ($seat) {
        $who = array_filter([isset($trav['age_on_start']) ? 'Age ' . $trav['age_on_start'] . ' on the start date' : '', (string)($b['city'] ?? '')]);
        $d['rows'][] = ['label' => '1 Traveller', 'title' => $b['lead_name'], 'lines' => array_values(array_filter([$contact, implode(' · ', $who)]))];
    } else {
        $n = (int)$b['adults'] + (int)$b['infants'];
        $d['rows'][] = ['label' => $n . ' Traveller' . ($n === 1 ? '' : 's'), 'title' => $b['lead_name'] . ($n > 1 ? ' +' . ($n - 1) : ''), 'lines' => [$contact],
            'bullets' => !empty($trav['names']) ? $trav['names'] : []];
    }
    $roomLines = [];
    foreach ($allocs as $a) {
        if (!in_array($a['status'], ['HELD', 'CONFIRMED'], true) && $status !== 'CANCELLED' && $status !== 'EXPIRED') continue;
        if (($a['alloc_unit'] ?? 'ROOM') === 'BED') $roomLines[] = $anyGenderLegacy
            ? 'Shared ' . $a['room_type_name'] . ' with one other traveller (any gender, both agreed). Your roommate is arranged by WOW GOA.'
            : 'Shared ' . $a['room_type_name'] . ' with one other traveller of the same gender. Your roommate is arranged by WOW GOA.';
        else $roomLines[] = ($seat ? 'Private ' : '') . $a['room_type_name'] . ($seat ? '' : ' (' . (int)$a['adults'] . ' adult' . ((int)$a['adults'] === 1 ? '' : 's') . ((int)$a['infants'] ? ', ' . (int)$a['infants'] . ' infant' : '') . ')') . (!empty($a['room_no']) ? ' · Room no. ' . $a['room_no'] : '');
    }
    $d['rows'][] = ['label' => $seat ? ($shared ? 'Shared Room' : 'Private Room') : count($allocs) . ' Room' . (count($allocs) === 1 ? '' : 's'),
        'title' => $hotel['name'] ?? 'Hotel', 'lines' => $roomLines];
    if ($content['pickup_info'] !== '') $d['rows'][] = ['label' => 'Pickup', 'title' => '', 'lines' => [$content['pickup_info']]];
    if ($content['itinerary']) {
        $d['rows'][] = ['label' => 'Itinerary', 'title' => '', 'bullets' => array_map(fn($x) => 'Day ' . $x['day'] . ': ' . $x['title'], array_slice($content['itinerary'], 0, 12))];
    }
    $d['notes'] = [
        'Show this voucher (printed or on your phone) at check-in and to the WOW GOA trip team.',
        'Every traveller must carry an original Govt. photo ID (Passport, Aadhaar, Driving Licence or Voter ID).',
        'Reach the pickup point on time; the group leaves together.',
    ];

    // Price breakup (page 2) - what the customer pays; never WOW GOA's hotel cost or markup
    if (isset($snap['room_charge'])) {
        $d['price_rows'][] = ['Trip price', (float)$b['trip_total'], 'normal'];
        $d['price_rows'][] = [$shared ? 'Shared room (half of ' . tribeInr($snap['room_charge']['full_room_price'] ?? $b['room_total'] * 2) . ')' : 'Private room (' . $nights . ' night' . ($nights === 1 ? '' : 's') . ')', (float)$b['room_total'], 'normal'];
    } elseif (isset($snap['package'])) {
        $d['price_rows'][] = ['Trip package', (float)$b['trip_total'], 'normal'];
        if ((float)$b['room_total'] > 0) $d['price_rows'][] = ['Private room upgrade', (float)$b['room_total'], 'normal'];
    } else {
        $d['price_rows'][] = ['Trip (' . (int)$b['adults'] . ' adult' . ((int)$b['adults'] === 1 ? '' : 's') . ')', (float)$b['trip_total'], 'normal'];
        $d['price_rows'][] = ['Rooms incl. GST (' . $nights . ' night' . ($nights === 1 ? '' : 's') . ')', (float)$b['room_total'], 'normal'];
    }
    $utr = (string)($b['payment_utr'] ?? '');
    if ($status === 'CONFIRMED') {
        $d['paid'] = ['label' => 'Paid Amount', 'text' => tribeInr($total) . ' Paid', 'pill' => 'Payment received', 'tone' => 'green'];
        $d['paid_rows'][] = ['Paid via UPI / bank transfer' . ($utr !== '' ? ' (UTR ' . $utr . ')' : ''), $total];
    } elseif ($status === 'PAYMENT_SUBMITTED') {
        $d['paid'] = ['label' => 'Amount', 'text' => tribeInr($total), 'pill' => 'Payment under verification', 'tone' => 'amber'];
        $d['paid_rows'][] = ['Paid via UPI / bank transfer (UTR ' . $utr . ', under verification)', $total];
    } elseif (in_array($status, ['CANCELLED', 'EXPIRED'], true)) {
        $d['paid'] = ['label' => 'Booking Amount', 'text' => tribeInr($total), 'pill' => $status === 'EXPIRED' ? 'Hold expired' : 'Cancelled', 'tone' => 'red'];
    } else {
        $d['paid'] = ['label' => 'Amount', 'text' => tribeInr($total), 'pill' => $status === 'PAYMENT_REJECTED' ? 'Payment not verified' : 'Payment pending', 'tone' => $status === 'PAYMENT_REJECTED' ? 'red' : 'amber'];
        $d['due'] = ['Amount payable before ' . tribeIstStamp($b['hold_expires_at']), $total];
    }

    // Cancellation and terms
    foreach (preg_split('/\r\n|\r|\n/', $content['policies']) as $l) if (trim($l) !== '') $d['cancellation'][] = trim($l);
    if (!$d['cancellation']) $d['cancellation'][] = 'To change or cancel after paying, contact our helpline (' . TRIBE_HELPLINE . ').';
    $d['policies_title'] = 'Trip Terms';
    $d['policies'][] = ['Who can travel', ['Adults only: every traveller must be 18 or older on the start date of the trip.', 'Each traveller books their own seat and must match the name and date of birth given at booking.']];
    if ($shared) $d['policies'][] = ['Room sharing', [
        $anyGenderLegacy ? 'You share your room with one other traveller who also chose to share. Roommates are not matched by gender; both of you gave consent.' : 'You share your room strictly with one other traveller of the same gender who also chose to share.',
        'If no other traveller shares, you keep the whole room and our team will contact you to pay the other half or cancel with a refund. Nothing is charged automatically.',
    ]];
    $d['policies'][] = ['Conduct and safety', ['Respect fellow travellers, the trip team and local rules. WOW GOA may remove a traveller for unsafe or abusive behaviour.', 'Your phone number and email are never shown to other travellers. Report any concern to the trip team or our helpline at once.']];
    $d['policies'][] = ['Beware of fraudsters', ['WOW GOA will never ask for your password, OTP, CVV or card details. Contact us only on the official helpline (' . TRIBE_HELPLINE . ') or support@wowgoa.in.']];

    if ($forPdf) {
        require_once __DIR__ . '/VoucherData.php';
        $d['image_jpeg'] = $d['image_url'] !== '' && function_exists('voucherFetchJpeg') ? voucherFetchJpeg($d['image_url']) : null;
    }
    return $d;
}

function tribeVoucherPdfBytes(PDO $pdo, array $b): string {
    require_once __DIR__ . '/VoucherData.php'; // loads VoucherPdf
    return VoucherPdf::buildBookingVoucher(tribeVoucherData($pdo, $b, true));
}

/** The booking a request may see: the customer's own (verified email), or any booking for WOW GOA staff. */
function tribeVoucherBooking(PDO $pdo, array $p): array {
    $actor = authenticateRequest($pdo, false);
    if (!$actor || empty($actor['id'])) tribeFail('Please sign in to see your voucher.', 401);
    $id = (string)($p['booking_id'] ?? '');
    if (tribeIsStaff($actor)) {
        $b = tribeLoadBooking($pdo, $id);
        if (!$b) tribeFail('Booking not found.', 404);
        return $b;
    }
    if (strtolower((string)($actor['role'] ?? '')) !== 'customer') tribeFail('Booking not found.', 404);
    $actor['tribe_email'] = tribeCustomerEmail($actor);
    return tribeOwnBooking($pdo, $actor, $id);
}

function tribeVoucherAction(PDO $pdo, string $action, array $p): void {
    if ($action === 'tribe_voucher_data') {
        $b = tribeVoucherBooking($pdo, $p);
        tribeJson(['success' => true, 'voucher' => tribeVoucherData($pdo, $b)]);
    }
    if ($action === 'tribe_voucher_pdf') {
        $b = tribeVoucherBooking($pdo, $p);
        try { $pdf = tribeVoucherPdfBytes($pdo, $b); }
        catch (Throwable $e) { error_log('tribe voucher pdf ' . $b['code'] . ': ' . $e->getMessage()); tribeFail('Could not create the voucher PDF. Please try again.', 500); }
        header('Content-Type: application/pdf');
        header('Content-Disposition: attachment; filename="WOWGOA_StrangerTrips_' . preg_replace('/[^A-Za-z0-9-]/', '', $b['code']) . '.pdf"');
        header('Content-Length: ' . strlen($pdf));
        header('Cache-Control: private, no-store');
        echo $pdf;
        exit;
    }
}

// ---------------------------------------------------------------------------
// Booking emails
// ---------------------------------------------------------------------------

/** HTML email for a booking event, with the booking summary. The confirmation email carries the voucher PDF. */
function tribeSendBookingEmail(PDO $pdo, array $b, string $title, string $message): void {
    $to = (string)($b['email'] ?? '');
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return;
    $fresh = tribeLoadBooking($pdo, $b['id']) ?: $b;
    try { $v = tribeVoucherData($pdo, $fresh); } catch (Throwable $e) { $v = null; }
    $h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
    $status = $fresh['status'];
    $badge = ['CONFIRMED' => ['Confirmed', '#15803D', '#DCFCE7'], 'PAYMENT_SUBMITTED' => ['Payment being verified', '#1D4ED8', '#DBEAFE'], 'HELD' => ['Awaiting payment', '#B45309', '#FEF3C7'],
        'PAYMENT_REJECTED' => ['Payment not verified', '#B91C1C', '#FEE2E2'], 'CANCELLED' => ['Cancelled', '#475569', '#F1F5F9'], 'EXPIRED' => ['Hold expired', '#475569', '#F1F5F9']][$status] ?? [$status, '#475569', '#F1F5F9'];

    $rows = '';
    if ($v) {
        $add = function ($k, $val) use (&$rows, $h) { if (trim((string)$val) !== '') $rows .= '<tr><td style="padding:6px 0;color:#64748b;width:38%;vertical-align:top">' . $h($k) . '</td><td style="padding:6px 0;font-weight:600">' . $h($val) . '</td></tr>'; };
        $add('Booking', $fresh['code']);
        $add('Trip', $v['title']);
        if (isset($v['rows'][0]['cols'])) $add('Dates', $v['rows'][0]['cols'][0][1] . ' to ' . $v['rows'][0]['cols'][1][1]);
        $add('Stay', $v['address']);
        foreach ($v['rows'] as $r) if (in_array($r['label'], ['Shared Room', 'Private Room'], true) || preg_match('/^\d+ Rooms?$/', $r['label'])) $add('Room', implode(' ', $r['lines'] ?? []));
        $add('Traveller', $fresh['lead_name']);
        foreach ($v['price_rows'] as $pr) $add($pr[0], tribeInr($pr[1]));
        $add('Total (incl. taxes)', tribeInr($fresh['grand_total']));
    }
    $payHtml = '';
    if (in_array($status, ['HELD', 'PAYMENT_REJECTED'], true)) {
        foreach (tribePaymentMethods($pdo) as $m) {
            $payHtml .= '<div style="border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin:8px 0"><strong>' . $h($m['name']) . '</strong><br>';
            foreach ($m['fields'] as $k => $val) if ($k !== 'qr_url') $payHtml .= '<span style="color:#64748b">' . $h(ucwords(str_replace('_', ' ', $k))) . ':</span> <strong>' . $h($val) . '</strong><br>';
            $payHtml .= '</div>';
        }
        if ($payHtml !== '') $payHtml = '<p style="margin:16px 0 4px;font-weight:700">How to pay</p>' . $payHtml . '<p style="font-size:13px;color:#475569">After paying, open My Trips and submit your UTR / transaction reference.</p>';
    }
    $attach = [];
    $pdfNote = '';
    if ($status === 'CONFIRMED') {
        try {
            $attach[] = ['filename' => 'WOWGOA_StrangerTrips_' . preg_replace('/[^A-Za-z0-9-]/', '', $fresh['code']) . '.pdf', 'content' => tribeVoucherPdfBytes($pdo, $fresh), 'mime' => 'application/pdf'];
            $pdfNote = '<p style="font-size:13px;background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:10px 12px">📎 <strong>Your voucher (PDF) is attached.</strong> Show it on your phone or printed at check-in.</p>';
        } catch (Throwable $e) {
            error_log('tribe voucher email pdf ' . $fresh['code'] . ': ' . $e->getMessage());
        }
    }
    $link = tribeSiteUrl() . '/customer?tab=stranger-trips';
    $html = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:20px;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1e293b">'
        . '<div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">'
        . '<div style="background:linear-gradient(135deg,#0D1B2E,#1e3a5f);color:#fff;padding:24px;text-align:center">'
        . '<div style="font-size:22px;font-weight:800"><span style="color:#F26B21">wow</span>goa · Stranger Trips</div>'
        . '<div style="margin-top:6px;font-size:13px;opacity:.8">Arrive as Strangers. Leave as Friends.</div>'
        . '<span style="display:inline-block;margin-top:10px;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:700;background:' . $badge[2] . ';color:' . $badge[1] . '">' . $h($badge[0]) . '</span></div>'
        . '<div style="padding:24px"><h2 style="margin:0 0 8px;font-size:19px">' . $h($title) . '</h2>'
        . '<p style="margin:0 0 16px;line-height:1.5;color:#334155">Hi ' . $h($fresh['lead_name']) . ',<br>' . $h($message) . '</p>'
        . $pdfNote
        . ($rows !== '' ? '<table style="width:100%;border-collapse:collapse;font-size:14px;border-top:1px solid #e2e8f0;margin-top:8px">' . $rows . '</table>' : '')
        . $payHtml
        . '<p style="text-align:center;margin:22px 0 8px"><a href="' . $h($link) . '" style="background:#FF6333;color:#fff;text-decoration:none;padding:11px 22px;border-radius:24px;font-weight:700;display:inline-block">Open My Trips</a></p>'
        . '<p style="font-size:12px;color:#64748b;text-align:center">Helpline ' . $h(TRIBE_HELPLINE) . ' · support@wowgoa.in<br>WOW GOA will never ask for your OTP, password or card details.</p>'
        . '</div></div></body></html>';
    try {
        require_once __DIR__ . '/MailerService.php';
        if (function_exists('sendSmtpEmail')) @sendSmtpEmail($to, $title . ' · ' . $fresh['code'] . ' | WOW GOA Stranger Trips', $html, $title . "\n\n" . $message . "\n\nMy Trips: " . $link, $attach);
    } catch (Throwable $e) {
        error_log('tribe booking email ' . $fresh['code'] . ': ' . $e->getMessage());
    }
}
