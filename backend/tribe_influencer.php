<?php
/**
 * WOWGOA Tribe - "Stranger Trips" influencers (Instagram promoters).
 *
 * Flow (decisions agreed with the user, 2 Dec 2026, and the earlier Influencer Portal decisions):
 *   1. An influencer fills the public application form (/stranger-trips/influencers). No minimum follower count.
 *   2. Admin / Super Admin approves or rejects it. A rejected applicant may apply again after 30 days.
 *      Pending applicants can already sign in and see their status.
 *   3. Approved influencers get a personal code; every published Stranger Trip gets a link with ?ref=CODE that they
 *      post on Instagram. Only Stranger Trips (seat and family bookings) - no other WOW GOA service.
 *   4. A booking made through the link carries the code. When WOW GOA confirms the booking (payment verified),
 *      the influencer earns a FIXED amount per booking (Super Admin sets the default and per-influencer amounts).
 *      Followers get NO discount. Nothing is ever paid automatically: Super Admin marks commission as paid.
 *
 * Influencers have their OWN sign-in here (email + password, signed token with role 'tribe_influencer').
 * They are not WOW GOA users: that token opens nothing outside these influencer actions. Influencers never see
 * travellers' names, phone numbers or emails - only counts, booking codes, dates and their commission.
 */

const TRIBE_INFLUENCER_REAPPLY_DAYS = 30;
const TRIBE_INFLUENCER_CONTENT = ['Travel', 'Lifestyle', 'Food', 'Adventure', 'Fashion', 'Fitness', 'Other'];
const TRIBE_INFLUENCER_STATUS_LABELS = ['PENDING' => 'Under review', 'APPROVED' => 'Approved', 'REJECTED' => 'Not approved', 'SUSPENDED' => 'Suspended'];

function tribeInfluencerEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $sqlite = tribeIsSqlite($pdo);
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_influencers (
        id VARCHAR(40) PRIMARY KEY,
        full_name VARCHAR(120) NOT NULL,
        email VARCHAR(190) NOT NULL UNIQUE,
        phone VARCHAR(30) NOT NULL,
        city VARCHAR(80) NOT NULL,
        instagram_handle VARCHAR(40) NOT NULL,
        instagram_url VARCHAR(300) DEFAULT NULL,
        followers INT NOT NULL DEFAULT 0,
        content_type VARCHAR(30) DEFAULT NULL,
        other_links VARCHAR(500) DEFAULT NULL,
        about TEXT,
        payout_json TEXT,
        password_hash VARCHAR(255) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        ref_code VARCHAR(20) DEFAULT NULL UNIQUE,
        commission_per_booking DECIMAL(12,2) DEFAULT NULL,
        review_note TEXT,
        reviewed_by VARCHAR(100) DEFAULT NULL,
        reviewed_at VARCHAR(19) DEFAULT NULL,
        reapply_after VARCHAR(19) DEFAULT NULL,
        terms_accepted_at VARCHAR(19) DEFAULT NULL,
        failed_logins INT NOT NULL DEFAULT 0,
        locked_until VARCHAR(19) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS tribe_influencer_clicks (
        influencer_id VARCHAR(40) NOT NULL,
        departure_id VARCHAR(40) NOT NULL,
        day VARCHAR(10) NOT NULL,
        clicks INT NOT NULL DEFAULT 0,
        PRIMARY KEY (influencer_id, departure_id, day)
    )$tail");
    foreach ([
        'ref_code' => 'VARCHAR(20) DEFAULT NULL',
        'influencer_id' => 'VARCHAR(40) DEFAULT NULL',
        'commission_amount' => 'DECIMAL(12,2) DEFAULT NULL',
        'commission_status' => 'VARCHAR(20) DEFAULT NULL',  // EARNED | PAID (set when the booking is confirmed)
        'commission_paid_at' => 'VARCHAR(19) DEFAULT NULL',
        'commission_paid_by' => 'VARCHAR(100) DEFAULT NULL',
        'commission_paid_ref' => 'VARCHAR(100) DEFAULT NULL',
    ] as $col => $def) {
        if (!tribeColumnExists($pdo, 'tribe_bookings', $col)) $pdo->exec("ALTER TABLE tribe_bookings ADD COLUMN $col $def");
    }
    if ($sqlite) $pdo->exec('CREATE INDEX IF NOT EXISTS idx_tribe_bk_infl ON tribe_bookings (influencer_id)');
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tribeLoadInfluencer(PDO $pdo, string $id): ?array {
    $st = $pdo->prepare('SELECT * FROM tribe_influencers WHERE id = ?');
    $st->execute([$id]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

/** Commission for one confirmed booking: the influencer's own amount, else the Super Admin default (0 if not set). */
function tribeInfluencerRate(PDO $pdo, array $inf): float {
    if ($inf['commission_per_booking'] !== null && $inf['commission_per_booking'] !== '') return round((float)$inf['commission_per_booking'], 2);
    $d = trim((string)(tribeSettings($pdo)['influencer_commission_default'] ?? ''));
    return $d === '' ? 0.0 : round((float)$d, 2);
}

function tribeMask(string $s, int $keep = 4): string {
    $s = trim($s);
    return strlen($s) <= $keep ? $s : str_repeat('•', max(0, strlen($s) - $keep)) . substr($s, -$keep);
}

/** The signed-in influencer (own token, role tribe_influencer). Suspended influencers are refused. */
function tribeRequireInfluencer(PDO $pdo, bool $allowSuspended = false): array {
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if (!$h && function_exists('getallheaders')) { $a = getallheaders(); $h = $a['Authorization'] ?? ($a['authorization'] ?? ''); }
    $tok = preg_match('/Bearer\s+(.*)$/i', (string)$h, $m) ? trim($m[1]) : '';
    $pl = $tok !== '' && function_exists('verifyAuthToken') ? verifyAuthToken($tok) : null;
    if (!$pl || ($pl['role'] ?? '') !== 'tribe_influencer') tribeFail('Please sign in to your influencer account.', 401);
    $inf = tribeLoadInfluencer($pdo, (string)$pl['id']);
    if (!$inf) tribeFail('Please sign in to your influencer account.', 401);
    if ($inf['status'] === 'SUSPENDED' && !$allowSuspended) tribeFail('Your influencer account is suspended. Please contact WOW GOA.', 403);
    return $inf;
}

function tribeNewRefCode(PDO $pdo, string $handle): string {
    $base = strtoupper(substr(preg_replace('/[^A-Za-z]/', '', $handle), 0, 8)) ?: 'WOWGOA';
    $chk = $pdo->prepare('SELECT COUNT(*) FROM tribe_influencers WHERE ref_code = ?');
    for ($i = 0; $i < 50; $i++) {
        $code = $base . random_int(10, 99);
        $chk->execute([$code]);
        if ((int)$chk->fetchColumn() === 0) return $code;
    }
    return $base . strtoupper(bin2hex(random_bytes(3)));
}

function tribeInfluencerEmail(string $to, string $subject, string $body): void {
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return;
    $h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
    $html = '<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:#f8fafc;padding:20px;color:#1e293b">'
        . '<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">'
        . '<div style="background:linear-gradient(135deg,#0D1B2E,#1e3a5f);color:#fff;padding:20px;text-align:center;font-size:20px;font-weight:800"><span style="color:#F26B21">wow</span>goa · Stranger Trips influencers</div>'
        . '<div style="padding:22px"><h2 style="margin:0 0 10px;font-size:18px">' . $h($subject) . '</h2><p style="line-height:1.55">' . nl2br($h($body)) . '</p>'
        . '<p style="text-align:center;margin:20px 0 6px"><a href="' . $h(tribeSiteUrl() . '/stranger-trips/influencers') . '" style="background:#FF6333;color:#fff;text-decoration:none;padding:10px 20px;border-radius:22px;font-weight:700">Open the influencer portal</a></p></div></div></body></html>';
    try {
        require_once __DIR__ . '/MailerService.php';
        if (function_exists('sendSmtpEmail')) @sendSmtpEmail($to, $subject . ' | WOW GOA Stranger Trips', $html, $body);
    } catch (Throwable $e) { error_log('tribe influencer email: ' . $e->getMessage()); }
}

/** What the influencer may see of their own account (payout details masked). */
function tribeInfluencerSelfOut(PDO $pdo, array $inf): array {
    $pay = json_decode((string)($inf['payout_json'] ?? ''), true) ?: [];
    return [
        'id' => $inf['id'], 'full_name' => $inf['full_name'], 'email' => $inf['email'], 'phone' => $inf['phone'], 'city' => $inf['city'],
        'instagram_handle' => $inf['instagram_handle'], 'instagram_url' => $inf['instagram_url'], 'followers' => (int)$inf['followers'],
        'status' => $inf['status'], 'status_label' => TRIBE_INFLUENCER_STATUS_LABELS[$inf['status']] ?? $inf['status'],
        'review_note' => $inf['status'] === 'APPROVED' ? '' : (string)($inf['review_note'] ?? ''),
        'reapply_after' => $inf['reapply_after'],
        'ref_code' => $inf['status'] === 'APPROVED' ? $inf['ref_code'] : null,
        'commission_per_booking' => tribeInfluencerRate($pdo, $inf),
        'payout' => ['upi_id' => !empty($pay['upi_id']) ? tribeMask($pay['upi_id'], 6) : '', 'bank' => !empty($pay['account_number']) ? (($pay['bank_name'] ?? 'Bank') . ' ' . tribeMask((string)$pay['account_number'])) : '', 'missing' => empty($pay)],
        'created_at' => $inf['created_at'],
    ];
}

/** Per-influencer totals: clicks, bookings, confirmed, commission earned (unpaid) and paid. */
function tribeInfluencerStats(PDO $pdo, string $infId): array {
    $st = $pdo->prepare('SELECT COALESCE(SUM(clicks), 0) FROM tribe_influencer_clicks WHERE influencer_id = ?');
    $st->execute([$infId]);
    $clicks = (int)$st->fetchColumn();
    $st = $pdo->prepare("SELECT status, commission_status, COUNT(*) AS n, COALESCE(SUM(commission_amount), 0) AS amt FROM tribe_bookings WHERE influencer_id = ? GROUP BY status, commission_status");
    $st->execute([$infId]);
    $o = ['clicks' => $clicks, 'bookings' => 0, 'confirmed' => 0, 'earned_unpaid' => 0.0, 'paid' => 0.0, 'captained_trips' => 0];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $o['bookings'] += (int)$r['n'];
        if ($r['status'] === 'CONFIRMED') $o['confirmed'] += (int)$r['n'];
        if ($r['commission_status'] === 'EARNED') $o['earned_unpaid'] += (float)$r['amt'];
        if ($r['commission_status'] === 'PAID') $o['paid'] += (float)$r['amt'];
    }
    try {
        $capSt = $pdo->prepare("SELECT COUNT(*) FROM tribe_departures WHERE captain_id = ? AND status IN ('PUBLISHED', 'CLOSED') AND end_date >= ?");
        $capSt->execute([$infId, tribeTodayIst()]);
        $o['captained_trips'] = (int)$capSt->fetchColumn();
    } catch (Throwable $e) {}
    return $o;
}

// ---------------------------------------------------------------------------
// Booking hooks (called from tribe_stranger.php / tribe_family.php)
// ---------------------------------------------------------------------------

/** Tags a new booking with the influencer whose link was used (approved influencers only; never self-referral). */
function tribeAttachReferral(PDO $pdo, string $bookingId, $refCode, string $bookingEmail): void {
    $code = strtoupper(trim((string)$refCode));
    if ($code === '' || !preg_match('/^[A-Z0-9]{3,20}$/', $code)) return;
    $st = $pdo->prepare("SELECT id, email FROM tribe_influencers WHERE ref_code = ? AND status = 'APPROVED'");
    $st->execute([$code]);
    $inf = $st->fetch(PDO::FETCH_ASSOC);
    if (!$inf || strtolower($inf['email']) === strtolower($bookingEmail)) return; // unknown / not approved / own booking
    $pdo->prepare('UPDATE tribe_bookings SET ref_code = ?, influencer_id = ? WHERE id = ?')->execute([$code, $inf['id'], $bookingId]);
}

/** When WOW GOA confirms a booking (payment verified), the influencer earns the fixed commission for it. */
function tribeInfluencerOnConfirm(PDO $pdo, array $booking): void {
    if (empty($booking['influencer_id']) || !empty($booking['commission_status'])) return;
    $inf = tribeLoadInfluencer($pdo, (string)$booking['influencer_id']);
    if (!$inf) return;
    $amt = tribeInfluencerRate($pdo, $inf);
    $pdo->prepare("UPDATE tribe_bookings SET commission_amount = ?, commission_status = 'EARNED' WHERE id = ? AND commission_status IS NULL")->execute([$amt, $booking['id']]);
}

/**
 * Payout details (optional): UPI ID and/or bank account. Returns JSON, or null when nothing was given.
 * Whatever is given must be valid.
 */
function tribeCleanPayout(array $p): ?string {
    $upi = trim((string)($p['upi_id'] ?? ''));
    $acctName = tribeText($p['account_name'] ?? '', 120);
    $acctNo = preg_replace('/\s+/', '', (string)($p['account_number'] ?? ''));
    $ifsc = strtoupper(trim((string)($p['ifsc'] ?? '')));
    $bank = tribeText($p['bank_name'] ?? '', 80);
    if ($upi !== '' && !preg_match('/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$/', $upi)) tribeFail('Enter a valid UPI ID (for example name@okbank).');
    $hasBank = $acctNo !== '' || $ifsc !== '' || $acctName !== '';
    if ($hasBank && (!preg_match('/^\d{6,18}$/', $acctNo) || !preg_match('/^[A-Z]{4}0[A-Z0-9]{6}$/', $ifsc) || mb_strlen($acctName) < 2)) tribeFail('Bank details need the account holder name, account number (6-18 digits) and a valid IFSC code.');
    $v = array_filter(['upi_id' => $upi, 'account_name' => $acctName, 'account_number' => $acctNo, 'ifsc' => $ifsc, 'bank_name' => $bank], fn($x) => $x !== '');
    return $v ? json_encode($v) : null;
}

/** The influencer adds or changes where their commission is paid (UPI / bank). */
function tribeActInfluencerSavePayout(PDO $pdo, array $p): void {
    $inf = tribeRequireInfluencer($pdo);
    $payout = tribeCleanPayout($p);
    if ($payout === null) tribeFail('Add a UPI ID or bank account.');
    $pdo->prepare('UPDATE tribe_influencers SET payout_json = ?, updated_at = ? WHERE id = ?')->execute([$payout, tribeNowUtc(), $inf['id']]);
    tribeAudit($pdo, null, 'influencer', $inf['id'], 'INFLUENCER_PAYOUT_CHANGED', ['by' => 'influencer'], ['id' => $inf['id'], 'role' => 'influencer']);
    tribeNotifyStaff($pdo, 'Influencer payout details changed', '@' . $inf['instagram_handle'] . ' updated where their commission is paid. Check before the next payout.', $inf['id']);
    tribeJson(['success' => true, 'influencer' => tribeInfluencerSelfOut($pdo, tribeLoadInfluencer($pdo, $inf['id'])), 'message' => 'Payout details saved.']);
}

// ---------------------------------------------------------------------------
// Public / influencer actions
// ---------------------------------------------------------------------------

function tribeActInfluencerApply(PDO $pdo, array $p): void {
    $name = tribeText($p['full_name'] ?? '', 120);
    if (mb_strlen($name) < 2) tribeFail('Enter your full name.');
    $email = strtolower(trim((string)($p['email'] ?? '')));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 190) tribeFail('Enter a valid email address.');
    $phone = tribeNormalizePhone($p['phone'] ?? '');
    if ($phone === null) tribeFail('Enter a valid mobile number.');
    $city = tribeText($p['city'] ?? '', 80);
    if (mb_strlen($city) < 2) tribeFail('Enter your city.');
    $handle = ltrim(trim((string)($p['instagram_handle'] ?? '')), '@');
    if (!preg_match('/^[A-Za-z0-9._]{1,30}$/', $handle)) tribeFail('Enter your Instagram username (letters, numbers, . and _ only).');
    $igUrl = trim((string)($p['instagram_url'] ?? ''));
    if ($igUrl !== '' && !preg_match('#^https://(www\.)?instagram\.com/[A-Za-z0-9._/?=&-]{1,200}$#i', $igUrl)) tribeFail('The Instagram link must start with https://instagram.com/');
    $followers = $p['followers'] ?? '';
    if (!is_numeric($followers) || (int)$followers < 0 || (int)$followers > 1000000000) tribeFail('Enter your follower count (a number).');
    $content = (string)($p['content_type'] ?? '');
    if (!in_array($content, TRIBE_INFLUENCER_CONTENT, true)) tribeFail('Choose your main type of content.');
    $about = tribeText($p['about'] ?? '', 1000);
    if (mb_strlen($about) < 10) tribeFail('Tell us in a sentence or two why you want to promote Stranger Trips.');
    $links = tribeText($p['other_links'] ?? '', 500);
    $payout = tribeCleanPayout($p); // optional: can be added later from the influencer dashboard
    $pw = (string)($p['password'] ?? '');
    if (strlen($pw) < 8 || !preg_match('/[A-Za-z]/', $pw) || !preg_match('/\d/', $pw)) tribeFail('Choose a password of at least 8 characters with letters and numbers.');
    if (empty($p['accept_terms'])) tribeFail('Please accept the influencer terms.');

    $now = tribeNowUtc();
    $fields = [$name, $phone, $city, $handle, $igUrl !== '' ? $igUrl : null, (int)$followers, $content, $links !== '' ? $links : null, $about, $payout, password_hash($pw, PASSWORD_DEFAULT)];

    tribeBegin($pdo);
    try {
        $st = $pdo->prepare('SELECT * FROM tribe_influencers WHERE email = ?');
        $st->execute([$email]);
        $ex = $st->fetch(PDO::FETCH_ASSOC);
        if ($ex) {
            if ($ex['status'] !== 'REJECTED') { tribeRollback($pdo); tribeFail('You have already applied with this email. Please sign in to see your status.', 409); }
            if ($ex['reapply_after'] && $ex['reapply_after'] > $now) { tribeRollback($pdo); tribeFail('You can apply again from ' . tribeIstStamp($ex['reapply_after']) . '.', 409); }
            $pdo->prepare("UPDATE tribe_influencers SET full_name = ?, phone = ?, city = ?, instagram_handle = ?, instagram_url = ?, followers = ?, content_type = ?, other_links = ?, about = ?, payout_json = ?, password_hash = ?, status = 'PENDING', review_note = NULL, reviewed_by = NULL, reviewed_at = NULL, reapply_after = NULL, terms_accepted_at = ?, updated_at = ? WHERE id = ?")
                ->execute(array_merge($fields, [$now, $now, $ex['id']]));
            $id = $ex['id'];
            $event = 'INFLUENCER_REAPPLIED';
        } else {
            $id = tribeId('tinf');
            $pdo->prepare('INSERT INTO tribe_influencers (id, full_name, phone, city, instagram_handle, instagram_url, followers, content_type, other_links, about, payout_json, password_hash, email, status, terms_accepted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute(array_merge([$id], $fields, [$email, 'PENDING', $now, $now, $now]));
            $event = 'INFLUENCER_APPLIED';
        }
        tribeAudit($pdo, null, 'influencer', $id, $event, ['handle' => '@' . $handle, 'followers' => (int)$followers], ['id' => 'public', 'role' => 'influencer']);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        if ($e instanceof PDOException && (stripos($e->getMessage(), 'unique') !== false || $e->getCode() === '23000')) tribeFail('You have already applied with this email. Please sign in.', 409);
        throw $e;
    }
    tribeNotifyStaff($pdo, 'New influencer application', "$name (@$handle, " . number_format((int)$followers) . ' followers) applied to promote Stranger Trips.', $id);
    tribeInfluencerEmail($email, 'We received your application', "Hi $name,\nThank you for applying to promote WOW GOA Stranger Trips. Our team will review your profile and email you. You can sign in any time to see your status.");
    $inf = tribeLoadInfluencer($pdo, $id);
    tribeJson(['success' => true, 'message' => 'Application received. We will review it and email you.', 'token' => generateAuthToken(['id' => $id, 'username' => $email, 'role' => 'tribe_influencer']), 'influencer' => tribeInfluencerSelfOut($pdo, $inf)]);
}

function tribeActInfluencerLogin(PDO $pdo, array $p): void {
    $email = strtolower(trim((string)($p['email'] ?? '')));
    $pw = (string)($p['password'] ?? '');
    $fail = 'Wrong email or password.';
    if ($email === '' || $pw === '') tribeFail($fail, 401);
    $st = $pdo->prepare('SELECT * FROM tribe_influencers WHERE email = ?');
    $st->execute([$email]);
    $inf = $st->fetch(PDO::FETCH_ASSOC);
    $now = tribeNowUtc();
    if ($inf && $inf['locked_until'] && $inf['locked_until'] > $now) tribeFail('Too many wrong attempts. Please try again after ' . tribeIstStamp($inf['locked_until']) . '.', 429);
    if (!$inf || !password_verify($pw, $inf['password_hash'])) {
        if ($inf) {
            $n = (int)$inf['failed_logins'] + 1;
            $pdo->prepare('UPDATE tribe_influencers SET failed_logins = ?, locked_until = ? WHERE id = ?')->execute([$n >= 5 ? 0 : $n, $n >= 5 ? gmdate('Y-m-d H:i:s', time() + 900) : null, $inf['id']]);
        }
        tribeFail($fail, 401);
    }
    $pdo->prepare('UPDATE tribe_influencers SET failed_logins = 0, locked_until = NULL WHERE id = ?')->execute([$inf['id']]);
    if ($inf['status'] === 'SUSPENDED') tribeFail('Your influencer account is suspended. Please contact WOW GOA.', 403);
    tribeJson(['success' => true, 'token' => generateAuthToken(['id' => $inf['id'], 'username' => $inf['email'], 'role' => 'tribe_influencer']), 'influencer' => tribeInfluencerSelfOut($pdo, $inf)]);
}

/** Total headcount & booking status breakdown for one Stranger Trip departure (across all channels). */
function tribeTripBookingCounts(PDO $pdo, string $departureId): array {
    $st = $pdo->prepare("SELECT status, room_option, COUNT(*) AS bookings, COALESCE(SUM(adults + children + infants), 0) AS people FROM tribe_bookings WHERE departure_id = ? GROUP BY status, room_option");
    $st->execute([$departureId]);
    $out = ['confirmed' => 0, 'held' => 0, 'total' => 0, 'confirmed_bookings' => 0, 'held_bookings' => 0, 'private_seats' => 0, 'shared_seats' => 0];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $p = (int)$r['people'];
        $n = (int)$r['bookings'];
        $active = false;
        if ($r['status'] === 'CONFIRMED') {
            $out['confirmed'] += $p;
            $out['confirmed_bookings'] += $n;
            $active = true;
        } elseif (in_array($r['status'], ['HELD', 'PAYMENT_SUBMITTED', 'PAYMENT_REJECTED'], true)) {
            $out['held'] += $p;
            $out['held_bookings'] += $n;
            $active = true;
        }
        if ($active) {
            if (($r['room_option'] ?? '') === 'PRIVATE') $out['private_seats'] += $p;
            elseif (($r['room_option'] ?? '') === 'SHARED') $out['shared_seats'] += $p;
        }
    }
    $out['total'] = $out['confirmed'] + $out['held'];
    return $out;
}

/** Guest roster for a departure's assigned Captain only (contacts visible only once CONFIRMED). */
function tribeCaptainRoster(PDO $pdo, string $departureId): array {
    $st = $pdo->prepare("SELECT id, code, booking_kind, lead_name, phone, adults, gender, city, room_option, status, created_at FROM tribe_bookings WHERE departure_id = ? AND status IN ('CONFIRMED', 'PAYMENT_SUBMITTED', 'HELD', 'PAYMENT_REJECTED') ORDER BY CASE status WHEN 'CONFIRMED' THEN 0 WHEN 'PAYMENT_SUBMITTED' THEN 1 ELSE 2 END, created_at ASC");
    $st->execute([$departureId]);
    $rmSt = $pdo->prepare('SELECT a.room_no, a.alloc_unit, a.status, r.name AS room_type_name FROM tribe_room_allocations a JOIN hotel_room_types r ON r.id = a.room_type_id WHERE a.booking_id = ?');
    $rows = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $b) {
        $rmSt->execute([$b['id']]);
        $allocs = $rmSt->fetchAll(PDO::FETCH_ASSOC);
        $roomParts = [];
        foreach ($allocs as $a) {
            $label = $a['room_type_name'];
            if ($b['status'] === 'CONFIRMED' && !empty($a['room_no'])) $label .= ' (Room ' . $a['room_no'] . ')';
            $roomParts[] = $label;
        }
        $rows[] = [
            'code' => $b['code'],
            'lead_name' => $b['lead_name'],
            'booking_kind' => $b['booking_kind'] ?? 'STRANGER',
            'adults' => (int)$b['adults'],
            'gender' => $b['gender'] ?? null,
            'city' => $b['city'] ?? null,
            'room_option' => $b['room_option'] ?? null,
            'room_summary' => $roomParts ? implode(', ', $roomParts) : 'Pending room allocation',
            'status' => $b['status'],
            'status_label' => TRIBE_BOOKING_STATUS_LABELS[$b['status']] ?? $b['status'],
            'phone' => $b['status'] === 'CONFIRMED' ? ($b['phone'] ?? null) : null,
        ];
    }
    return $rows;
}

/** The influencer / captain dashboard: status, personal links, total trip bookings, captained rosters, and commission. */
function tribeActInfluencerMe(PDO $pdo): void {
    $inf = tribeRequireInfluencer($pdo, true);
    $stats = tribeInfluencerStats($pdo, $inf['id']);
    $out = ['success' => true, 'influencer' => tribeInfluencerSelfOut($pdo, $inf), 'stats' => $stats, 'trips' => [], 'bookings' => []];
    if ($inf['status'] === 'APPROVED') {
        $today = tribeTodayIst();
        $st = $pdo->prepare("SELECT * FROM tribe_departures WHERE status IN ('PUBLISHED', 'CLOSED') AND (start_date > ? OR (captain_id = ? AND end_date >= ?)) ORDER BY start_date");
        $st->execute([$today, $inf['id'], $today]);
        $cl = $pdo->prepare('SELECT COALESCE(SUM(clicks), 0) FROM tribe_influencer_clicks WHERE influencer_id = ? AND departure_id = ?');
        $bk = $pdo->prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END) AS c FROM tribe_bookings WHERE influencer_id = ? AND departure_id = ?");
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $d) {
            $pub = tribePublicDepartureOut($pdo, $d);
            $cl->execute([$inf['id'], $d['id']]);
            $bk->execute([$inf['id'], $d['id']]);
            $b = $bk->fetch(PDO::FETCH_ASSOC);
            $isCaptain = ((string)($d['captain_id'] ?? '')) === (string)$inf['id'];
            $tripCounts = tribeTripBookingCounts($pdo, $d['id']);
            $tripOut = [
                'title' => $d['title'], 'code' => $d['code'], 'slug' => $d['slug'] ?? '', 'hotel_name' => $pub['hotel_name'] ?? '', 'hotel_city' => $pub['hotel_city'] ?? '',
                'start_date' => $d['start_date'], 'end_date' => $d['end_date'], 'duration_label' => $pub['duration_label'],
                'from_price' => $pub['from_price'], 'private_from_price' => $pub['private_from_price'],
                'group_size_max' => $pub['group_size_max'], 'seats_left' => $pub['seats_left'], 'status_label' => $pub['status_label'],
                'image_url' => $pub['content']['gallery'][0] ?? '',
                'link_path' => '/stranger-trips/' . $d['slug'] . '?ref=' . $inf['ref_code'],
                'clicks' => (int)$cl->fetchColumn(), 'bookings' => (int)$b['n'], 'confirmed' => (int)$b['c'],
                'is_captain' => $isCaptain,
                'trip_bookings' => $tripCounts,
            ];
            if ($isCaptain) $tripOut['captain_roster'] = tribeCaptainRoster($pdo, $d['id']);
            $out['trips'][] = $tripOut;
        }
    }
    // Bookings through their links: no traveller names or contact details
    $st = $pdo->prepare('SELECT b.code, b.status, b.created_at, b.commission_amount, b.commission_status, b.commission_paid_at, d.title FROM tribe_bookings b JOIN tribe_departures d ON d.id = b.departure_id WHERE b.influencer_id = ? ORDER BY b.created_at DESC LIMIT 200');
    $st->execute([$inf['id']]);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $out['bookings'][] = ['code' => $r['code'], 'trip' => $r['title'], 'booked_at' => $r['created_at'], 'status_label' => TRIBE_BOOKING_STATUS_LABELS[$r['status']] ?? $r['status'],
            'confirmed' => $r['status'] === 'CONFIRMED', 'commission' => $r['commission_amount'] !== null ? (float)$r['commission_amount'] : null, 'commission_status' => $r['commission_status'], 'paid_at' => $r['commission_paid_at']];
    }
    tribeJson($out);
}

/** Counts a visit through an influencer link (approved influencer + published trip). Always answers success. */
function tribeActRefClick(PDO $pdo, array $p): void {
    $code = strtoupper(trim((string)($p['ref_code'] ?? '')));
    $dep = trim((string)($p['departure_id'] ?? ''));
    if (preg_match('/^[A-Z0-9]{3,20}$/', $code) && $dep !== '') {
        $st = $pdo->prepare("SELECT i.id FROM tribe_influencers i, tribe_departures d WHERE i.ref_code = ? AND i.status = 'APPROVED' AND d.id = ? AND d.status IN ('PUBLISHED', 'CLOSED')");
        $st->execute([$code, $dep]);
        $infId = $st->fetchColumn();
        if ($infId) {
            $day = tribeTodayIst();
            try {
                $up = $pdo->prepare('UPDATE tribe_influencer_clicks SET clicks = clicks + 1 WHERE influencer_id = ? AND departure_id = ? AND day = ?');
                $up->execute([$infId, $dep, $day]);
                if ($up->rowCount() === 0) $pdo->prepare('INSERT INTO tribe_influencer_clicks (influencer_id, departure_id, day, clicks) VALUES (?, ?, ?, 1)')->execute([$infId, $dep, $day]);
            } catch (Throwable $e) { /* a lost click is fine */ }
        }
    }
    tribeJson(['success' => true]);
}

// ---------------------------------------------------------------------------
// Admin actions
// ---------------------------------------------------------------------------

function tribeIsSuper(array $actor): bool {
    return in_array(strtolower((string)($actor['role'] ?? '')), ['superadmin', 'super_admin'], true);
}

function tribeActAdminInfluencers(PDO $pdo, array $p, array $actor = []): void {
    $status = strtoupper(trim((string)($p['status'] ?? '')));
    $sql = 'SELECT * FROM tribe_influencers' . (isset(TRIBE_INFLUENCER_STATUS_LABELS[$status]) ? ' WHERE status = ?' : '') . " ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC";
    $st = $pdo->prepare($sql);
    $st->execute(isset(TRIBE_INFLUENCER_STATUS_LABELS[$status]) ? [$status] : []);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $i) {
        $o = tribeInfluencerSelfOut($pdo, $i);
        $o['review_note'] = (string)($i['review_note'] ?? '');
        $o['ref_code'] = $i['ref_code'];
        $o['content_type'] = $i['content_type'];
        $o['other_links'] = (string)($i['other_links'] ?? '');
        $o['about'] = (string)($i['about'] ?? '');
        $o['payout'] = json_decode((string)($i['payout_json'] ?? ''), true) ?: []; // staff see full payout details
        $o['own_commission'] = $i['commission_per_booking'] !== null ? (float)$i['commission_per_booking'] : null;
        $o['reviewed_at'] = $i['reviewed_at'];
        $o['stats'] = tribeInfluencerStats($pdo, $i['id']);
        $out[] = $o;
    }
    $counts = [];
    foreach ($pdo->query('SELECT status, COUNT(*) AS n FROM tribe_influencers GROUP BY status')->fetchAll(PDO::FETCH_ASSOC) as $r) $counts[$r['status']] = (int)$r['n'];
    $set = tribeSettings($pdo);
    tribeJson(['success' => true, 'influencers' => $out, 'counts' => $counts, 'default_commission' => $set['influencer_commission_default'] ?? '', 'can_manage_money' => tribeIsSuper($actor)]);
}

function tribeActAdminInfluencerDecision(PDO $pdo, array $p, array $actor): void {
    $decision = strtolower(trim((string)($p['decision'] ?? '')));
    $note = tribeText($p['note'] ?? '', 1000);
    if (!in_array($decision, ['approve', 'reject', 'suspend', 'reinstate'], true)) tribeFail('Unknown decision.');
    if (in_array($decision, ['reject', 'suspend'], true) && mb_strlen($note) < 3) tribeFail('Please give a reason (the influencer will see it).');
    tribeBegin($pdo);
    try {
        $inf = tribeLoadInfluencer($pdo, (string)($p['influencer_id'] ?? ''));
        if (!$inf) { tribeRollback($pdo); tribeFail('Influencer not found.', 404); }
        $allowed = ['approve' => ['PENDING'], 'reject' => ['PENDING'], 'suspend' => ['APPROVED'], 'reinstate' => ['SUSPENDED']][$decision];
        if (!in_array($inf['status'], $allowed, true)) { tribeRollback($pdo); tribeFail('This influencer is ' . strtolower(TRIBE_INFLUENCER_STATUS_LABELS[$inf['status']]) . '.'); }
        $now = tribeNowUtc();
        $to = ['approve' => 'APPROVED', 'reject' => 'REJECTED', 'suspend' => 'SUSPENDED', 'reinstate' => 'APPROVED'][$decision];
        $code = $inf['ref_code'] ?: ($to === 'APPROVED' ? tribeNewRefCode($pdo, $inf['instagram_handle']) : null);
        $reapply = $to === 'REJECTED' ? gmdate('Y-m-d H:i:s', time() + TRIBE_INFLUENCER_REAPPLY_DAYS * 86400) : null;
        $pdo->prepare('UPDATE tribe_influencers SET status = ?, ref_code = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, reapply_after = ?, updated_at = ? WHERE id = ?')
            ->execute([$to, $code, $note !== '' ? $note : null, $actor['id'], $now, $reapply, $now, $inf['id']]);
        tribeAudit($pdo, null, 'influencer', $inf['id'], 'INFLUENCER_' . strtoupper($decision), ['handle' => '@' . $inf['instagram_handle'], 'note' => $note, 'ref_code' => $code], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        throw $e;
    }
    $msg = [
        'approve' => ['You are approved!', "Hi {$inf['full_name']},\nYou are now a WOW GOA Stranger Trips influencer. Your code is $code. Sign in to get your personal link for every trip and post it on Instagram. You earn a fixed amount for every booking WOW GOA confirms through your link."],
        'reject' => ['About your application', "Hi {$inf['full_name']},\nThank you for applying. We could not approve your application this time: $note\nYou can apply again after " . TRIBE_INFLUENCER_REAPPLY_DAYS . ' days.'],
        'suspend' => ['Your influencer account is suspended', "Hi {$inf['full_name']},\nYour Stranger Trips influencer account is suspended: $note\nYour links do not earn commission while suspended. Please contact WOW GOA."],
        'reinstate' => ['Your influencer account is active again', "Hi {$inf['full_name']},\nYour Stranger Trips influencer account is active again. Your links work as before."],
    ][$decision];
    tribeInfluencerEmail($inf['email'], $msg[0], $msg[1]);
    tribeActAdminInfluencers($pdo, [], $actor);
}

/** Super Admin: fixed commission per confirmed booking for one influencer ('' = use the default). */
function tribeActAdminInfluencerCommission(PDO $pdo, array $p, array $actor): void {
    if (!tribeIsSuper($actor)) tribeFail('Only Super Admin can set commission.', 403);
    $inf = tribeLoadInfluencer($pdo, (string)($p['influencer_id'] ?? ''));
    if (!$inf) tribeFail('Influencer not found.', 404);
    $raw = $p['amount'] ?? '';
    $amt = ($raw === '' || $raw === null) ? null : tribeMoney($raw, 'Commission per booking');
    if ($amt !== null && $amt > 100000) tribeFail('Commission per booking can be at most 1,00,000.');
    $pdo->prepare('UPDATE tribe_influencers SET commission_per_booking = ?, updated_at = ? WHERE id = ?')->execute([$amt, tribeNowUtc(), $inf['id']]);
    tribeAudit($pdo, null, 'influencer', $inf['id'], 'INFLUENCER_COMMISSION', ['from' => $inf['commission_per_booking'], 'to' => $amt], $actor);
    tribeActAdminInfluencers($pdo, [], $actor);
}

/** Super Admin: marks all earned (unpaid) commission of an influencer as paid, with the payment reference. */
function tribeActAdminInfluencerMarkPaid(PDO $pdo, array $p, array $actor): void {
    if (!tribeIsSuper($actor)) tribeFail('Only Super Admin can record commission payments.', 403);
    $ref = tribeText($p['reference'] ?? '', 100);
    if (mb_strlen($ref) < 3) tribeFail('Enter the payment reference (UTR / transaction ID).');
    tribeBegin($pdo);
    try {
        $inf = tribeLoadInfluencer($pdo, (string)($p['influencer_id'] ?? ''));
        if (!$inf) { tribeRollback($pdo); tribeFail('Influencer not found.', 404); }
        $st = $pdo->prepare("SELECT COUNT(*) AS n, COALESCE(SUM(commission_amount), 0) AS amt FROM tribe_bookings WHERE influencer_id = ? AND commission_status = 'EARNED'");
        $st->execute([$inf['id']]);
        $due = $st->fetch(PDO::FETCH_ASSOC);
        if ((int)$due['n'] === 0) { tribeRollback($pdo); tribeFail('No unpaid commission for this influencer.'); }
        $now = tribeNowUtc();
        $pdo->prepare("UPDATE tribe_bookings SET commission_status = 'PAID', commission_paid_at = ?, commission_paid_by = ?, commission_paid_ref = ? WHERE influencer_id = ? AND commission_status = 'EARNED'")
            ->execute([$now, $actor['id'], $ref, $inf['id']]);
        tribeAudit($pdo, null, 'influencer', $inf['id'], 'INFLUENCER_PAID', ['bookings' => (int)$due['n'], 'amount' => (float)$due['amt'], 'reference' => $ref], $actor);
        tribeCommit($pdo);
    } catch (Throwable $e) {
        tribeRollback($pdo);
        if (tribeIsLockError($e)) throw new TribeBusyException('busy', 0, $e);
        throw $e;
    }
    tribeInfluencerEmail($inf['email'], 'Commission paid', "Hi {$inf['full_name']},\nWe paid your commission of " . tribeInr($due['amt']) . ' for ' . (int)$due['n'] . " confirmed booking(s). Payment reference: $ref.");
    tribeActAdminInfluencers($pdo, [], $actor);
}

function tribeInfluencerPublicAction(PDO $pdo, string $action, array $p): void {
    switch ($action) {
        case 'tribe_influencer_apply': tribeActInfluencerApply($pdo, $p); break;
        case 'tribe_influencer_login': tribeActInfluencerLogin($pdo, $p); break;
        case 'tribe_influencer_me': tribeActInfluencerMe($pdo); break;
        case 'tribe_influencer_save_payout': tribeActInfluencerSavePayout($pdo, $p); break;
        case 'tribe_ref_click': tribeActRefClick($pdo, $p); break;
    }
}

function tribeInfluencerAdminAction(PDO $pdo, string $action, array $p, array $actor): void {
    switch ($action) {
        case 'tribe_admin_influencers': tribeActAdminInfluencers($pdo, $p, $actor); break;
        case 'tribe_admin_influencer_decision': tribeActAdminInfluencerDecision($pdo, $p, $actor); break;
        case 'tribe_admin_influencer_commission': tribeActAdminInfluencerCommission($pdo, $p, $actor); break;
        case 'tribe_admin_influencer_mark_paid': tribeActAdminInfluencerMarkPaid($pdo, $p, $actor); break;
    }
}
