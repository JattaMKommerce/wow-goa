<?php
/**
 * membership.php — WOW GOA Membership + Community actions (called from api.php for member_* and community_*).
 *
 * Membership (payment is verified on this server before a membership starts; the browser never sets a price):
 *   member_plans                 public: plans, the free Jenny limit, and my membership when signed in
 *   member_me                    signed in: my running membership and history
 *   member_pay_order             signed in: plan_id, name, [email] -> Razorpay order (or local test payment on php -S)
 *   member_pay_verify            order_id, razorpay_* -> signature + payment checked with Razorpay -> membership starts
 *   member_pay_failed            order_id, reason
 *   (razorpay_webhook in flight_booking.php finishes a paid order whose browser closed)
 *   Super Admin: member_admin_plan_save, member_admin_settings_save, member_admin_grant, member_admin_cancel
 *   Staff:       member_admin_list
 *
 * Community (read: everyone by default; post / reply: members by default; both set by Super Admin):
 *   community_list, community_get, community_me, community_set_name, community_post, community_reply,
 *   community_like, community_report, community_delete_own
 *   Staff: community_admin_reports, community_admin_set_status, community_admin_block, community_admin_pin,
 *          community_admin_report_close
 * Phone numbers, emails and links typed into posts are hidden, so members are never contacted outside the site.
 */

require_once __DIR__ . '/membership_core.php';

const WG_COMMUNITY_TOPICS = [
    'general' => 'General', 'beaches' => 'Beaches', 'nightlife' => 'Nightlife', 'bikes_cars' => 'Bikes & Cars',
    'hotels' => 'Hotels & Stays', 'stranger_trips' => 'Stranger Trips', 'food' => 'Food & Drinks', 'tips' => 'Tips & Plans',
];
const WG_SUPER_ROLES = ['superadmin', 'super_admin'];

function wgMemOut(array $res, int $code = 200): void
{
    if ($code !== 200) http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($res, JSON_UNESCAPED_UNICODE);
    exit;
}
function wgMemFail(string $msg, int $code = 400): void { wgMemOut(['success' => false, 'error' => $msg], $code); }

/** The signed-in visitor (customer or staff), or null. */
function wgMemActor(PDO $pdo): ?array
{
    $a = authenticateRequest($pdo, false);
    return is_array($a) && !empty($a['id']) ? $a : null;
}
function wgMemRequireCustomer(PDO $pdo): array
{
    $a = wgMemActor($pdo);
    if (!$a) wgMemFail('Please sign in first.', 401);
    if (!in_array(wgActorRole($a), ['customer', 'user'], true)) wgMemFail('Please sign in with your customer account (mobile number).', 403);
    return $a;
}
function wgMemRequireSuper(PDO $pdo): array
{
    $a = wgMemActor($pdo);
    if (!$a) wgMemFail('Please sign in.', 401);
    if (!in_array(wgActorRole($a), WG_SUPER_ROLES, true)) wgMemFail('Only the Super Admin can change this.', 403);
    return $a;
}
function wgMemRequireStaff(PDO $pdo): array
{
    $a = wgMemActor($pdo);
    if (!$a) wgMemFail('Please sign in.', 401);
    if (!wgIsStaff($a)) wgMemFail('Staff only.', 403);
    return $a;
}

function wgMemAudit(PDO $pdo, array $actor, string $action, array $detail): void
{
    try {
        $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
        $pdo->exec("CREATE TABLE IF NOT EXISTS member_audit (id VARCHAR(40) PRIMARY KEY, actor VARCHAR(100) NOT NULL, action VARCHAR(60) NOT NULL, detail TEXT, created_at VARCHAR(19) NOT NULL)$tail");
        $pdo->prepare('INSERT INTO member_audit (id, actor, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
            ->execute(['ma-' . bin2hex(random_bytes(8)), (string)$actor['id'], $action, json_encode($detail, JSON_UNESCAPED_UNICODE), wgMemNow()]);
    } catch (Throwable $e) { error_log('[membership] audit failed'); }
}

function wgMemPlan(PDO $pdo, string $id, bool $activeOnly = true): ?array
{
    $st = $pdo->prepare('SELECT * FROM member_plans WHERE id = ?' . ($activeOnly ? ' AND active = 1' : ''));
    $st->execute([$id]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function wgMemView(?array $m): ?array
{
    if (!$m) return null;
    return [
        'id' => $m['id'], 'plan_id' => $m['plan_id'], 'plan_name' => $m['plan_name'], 'vip' => (bool)$m['vip'],
        'hannah_daily' => (int)$m['hannah_daily'], 'currency' => $m['currency'], 'amount' => (float)$m['amount'],
        'gst_amount' => (float)$m['gst_amount'], 'starts_at' => $m['starts_at'], 'ends_at' => $m['ends_at'], 'status' => $m['status'],
        'payment_id' => $m['payment_id'], 'created_at' => $m['created_at'],
    ];
}

function wgMemAddMonths(string $from, int $months): string
{
    $d = new DateTime($from);
    $d->modify('+' . max(1, $months) . ' months');
    return $d->format('Y-m-d H:i:s');
}

// ── payment ───────────────────────────────────────────────────────────────

function wgMemLocalTestPay(PDO $pdo): bool
{
    return PHP_SAPI === 'cli-server' && wgRazorpayConfig($pdo) === null;
}

function wgMemLoadOrder(PDO $pdo, string $id): ?array
{
    $st = $pdo->prepare("SELECT * FROM payment_orders WHERE id = ? AND product = 'membership'");
    $st->execute([$id]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

/** What the browser is told about an order (no keys, no other people's data). */
function wgMemOrderResult(PDO $pdo, array $order): void
{
    $m = null;
    if (!empty($order['booking_id'])) {
        $st = $pdo->prepare('SELECT * FROM memberships WHERE id = ?');
        $st->execute([(string)$order['booking_id']]);
        $m = $st->fetch(PDO::FETCH_ASSOC) ?: null;
    }
    $state = $order['status'] === 'paid' && $m ? 'active' : (string)$order['status'];
    wgMemOut(['success' => $state !== 'refund_failed', 'state' => $state, 'membership' => wgMemView($m),
        'error' => $state === 'created' ? 'Payment is not finished yet.' : null]);
}

function wgMemPayOrder(PDO $pdo, array $p): void
{
    $actor = wgMemRequireCustomer($pdo);
    $plan = wgMemPlan($pdo, (string)($p['plan_id'] ?? ''));
    if (!$plan) wgMemFail('This plan is not available. Please refresh the page.', 404);
    $name = trim(preg_replace('/\s+/', ' ', (string)($p['name'] ?? '')));
    if (mb_strlen($name) < 2 || mb_strlen($name) > 80 || preg_match('/[<>{}]/', $name)) wgMemFail('Please enter your full name.');
    // the receipt goes to the email they signed in with (proven by the login code), else the one typed
    $uid = wgMemUid($actor);
    $email = strpos($uid, 'e:') === 0 ? substr($uid, 2) : strtolower(trim((string)($p['email'] ?? '')));
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) wgMemFail('Please enter a valid email, or leave it empty.');
    // the Member credit goes to the wallet of this phone number (the number used when booking)
    $phone = preg_replace('/\D/', '', (string)($p['phone'] ?? ''));
    if ($phone === '') $phone = preg_replace('/\D/', '', (string)($actor['phone'] ?? ''));
    if (strlen($phone) < 8 || strlen($phone) > 15) wgMemFail('Please enter your mobile number (the one you use for bookings). Your Member credit goes there.');

    $provider = wgRazorpayConfig($pdo) ? 'razorpay' : (wgMemLocalTestPay($pdo) ? 'local_test' : '');
    if ($provider === '') wgMemFail('Online payment is not set up yet. Please contact WOW GOA.', 503);

    $pr = wgMemPrice($plan);
    $currency = strtoupper((string)$plan['currency']);
    $orderId = 'po_' . bin2hex(random_bytes(10));
    $memId = 'MEM-' . strtoupper(bin2hex(random_bytes(5)));
    $rzpOrder = null;
    $cfg = wgRazorpayConfig($pdo);
    if ($provider === 'razorpay') {
        $res = wgRazorpayCall($cfg, 'POST', '/orders', [
            'amount' => (int)round($pr['total'] * 100), 'currency' => $currency, 'receipt' => $memId, 'payment_capture' => 1,
            'notes' => ['product' => 'membership', 'membership_id' => $memId, 'plan' => (string)$plan['id']],
        ]);
        if (!$res['ok'] || empty($res['json']['id'])) {
            wgFlightLogError($pdo, 'razorpay', 'membership_order', $res['code'], $res['error']);
            wgMemFail($currency === 'INR' ? 'Could not start the payment. Please try again.'
                : 'Could not start the payment in US dollars. Please try again, or contact WOW GOA.', 502);
        }
        $rzpOrder = (string)$res['json']['id'];
    }
    $contact = ['user_id' => wgMemUid($actor), 'name' => $name, 'email' => $email, 'phone' => $phone, 'plan_id' => (string)$plan['id'],
        'gst' => $pr['gst'], 'plan' => wgMemPlanView($plan)];
    $now = wgMemNow();
    $pdo->prepare("INSERT INTO payment_orders (id, provider, provider_order_id, product, prebook_id, booking_id, amount, currency, status, contact_json, created_at, updated_at)
        VALUES (?, ?, ?, 'membership', NULL, ?, ?, ?, 'created', ?, ?, ?)")
        ->execute([$orderId, $provider, $rzpOrder, $memId, $pr['total'], $currency, json_encode($contact, JSON_UNESCAPED_UNICODE), $now, $now]);

    $out = ['success' => true, 'order_id' => $orderId, 'provider' => $provider, 'amount' => $pr['total'], 'currency' => $currency];
    if ($provider === 'razorpay') {
        $out['razorpay'] = [
            'key' => $cfg['key_id'], 'order_id' => $rzpOrder, 'amount' => (int)round($pr['total'] * 100), 'currency' => $currency,
            'name' => 'WOW GOA', 'description' => 'Membership · ' . $plan['name'],
            'prefill' => ['name' => $name, 'email' => $email, 'contact' => $phone],
        ];
    }
    wgMemOut($out);
}

function wgMemPayVerify(PDO $pdo, array $p): void
{
    $order = wgMemLoadOrder($pdo, (string)($p['order_id'] ?? ''));
    if (!$order) wgMemFail('Payment not found.', 404);
    $actor = wgMemActor($pdo);
    $c = json_decode((string)$order['contact_json'], true) ?: [];
    if (!$actor || wgMemUid($actor) !== (string)($c['user_id'] ?? '')) wgMemFail('Please sign in with the account that paid.', 403);
    if ($order['status'] !== 'created') wgMemOrderResult($pdo, $order);

    if ($order['provider'] === 'local_test') {
        if (!wgMemLocalTestPay($pdo)) wgMemFail('Test payments are not allowed here.', 403);
        wgMemFinalize($pdo, $order, 'LOCALTEST-' . strtoupper(bin2hex(random_bytes(5))));
        wgMemOrderResult($pdo, wgMemLoadOrder($pdo, $order['id']));
    }
    $cfg = wgRazorpayConfig($pdo);
    if (!$cfg) wgMemFail('Online payment is not set up.', 503);
    $payId = (string)($p['razorpay_payment_id'] ?? '');
    $rzpOrder = (string)($p['razorpay_order_id'] ?? '');
    $sig = (string)($p['razorpay_signature'] ?? '');
    if (!preg_match('/^pay_[A-Za-z0-9]+$/', $payId) || $rzpOrder !== (string)$order['provider_order_id']) wgMemFail('Payment details do not match. If money was taken, our team will refund it.');
    if (!hash_equals(hash_hmac('sha256', $rzpOrder . '|' . $payId, $cfg['key_secret']), $sig)) {
        wgFlightLogError($pdo, 'razorpay', 'membership_bad_signature', 400, 'Signature mismatch for order ' . $order['id']);
        wgMemFail('Payment could not be verified. If money was taken, our team will refund it.');
    }
    if (!wgMemCheckPayment($pdo, $cfg, $order, $payId)) wgMemFail('Payment is not complete yet. Please wait a moment and check again.', 409);
    wgMemFinalize($pdo, $order, $payId);
    wgMemOrderResult($pdo, wgMemLoadOrder($pdo, $order['id']));
}

/** Asks Razorpay: the payment is for this order, in its currency and amount, and captured (captures it if only authorised). */
function wgMemCheckPayment(PDO $pdo, array $cfg, array $order, string $payId): bool
{
    $res = wgRazorpayCall($cfg, 'GET', '/payments/' . rawurlencode($payId));
    if (!$res['ok']) { wgFlightLogError($pdo, 'razorpay', 'membership_fetch_payment', $res['code'], $res['error']); return false; }
    $pay = $res['json'];
    $minor = (int)round((float)$order['amount'] * 100);
    $cur = strtoupper((string)$order['currency']);
    if ((string)($pay['order_id'] ?? '') !== (string)$order['provider_order_id'] || (int)($pay['amount'] ?? 0) !== $minor || strtoupper((string)($pay['currency'] ?? '')) !== $cur) {
        wgFlightLogError($pdo, 'razorpay', 'membership_payment_mismatch', 400, 'Payment ' . $payId . ' does not match order ' . $order['id']);
        return false;
    }
    $status = (string)($pay['status'] ?? '');
    if ($status === 'authorized') {
        $cap = wgRazorpayCall($cfg, 'POST', '/payments/' . rawurlencode($payId) . '/capture', ['amount' => $minor, 'currency' => $cur]);
        if (!$cap['ok']) { wgFlightLogError($pdo, 'razorpay', 'membership_capture', $cap['code'], $cap['error']); return false; }
        $status = (string)($cap['json']['status'] ?? '');
    }
    return $status === 'captured';
}

/** Verified payment -> the membership starts (after any time already paid for). Runs once per order. */
function wgMemFinalize(PDO $pdo, array $order, string $paymentId): void
{
    wgMemEnsureTables($pdo);
    $claim = $pdo->prepare("UPDATE payment_orders SET status = 'paid', payment_id = ?, updated_at = ? WHERE id = ? AND status = 'created'");
    $claim->execute([$paymentId, wgMemNow(), $order['id']]);
    if ($claim->rowCount() !== 1) return; // browser and webhook both arrived: done once
    $c = json_decode((string)$order['contact_json'], true) ?: [];
    $plan = (array)($c['plan'] ?? []);
    $userId = (string)($c['user_id'] ?? '');
    $start = wgMemPaidUntil($pdo, $userId) ?: wgMemNow();
    $end = wgMemAddMonths($start, (int)($plan['months'] ?? 1));
    $pdo->prepare("INSERT INTO memberships (id, user_id, name, phone, email, plan_id, plan_name, vip, hannah_daily, currency, amount, gst_amount, starts_at, ends_at, status, order_id, payment_id, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)")
        ->execute([(string)$order['booking_id'], $userId, (string)($c['name'] ?? ''), (string)($c['phone'] ?? ''), (string)($c['email'] ?? ''),
            (string)($plan['id'] ?? ''), (string)($plan['name'] ?? ''), !empty($plan['vip']) ? 1 : 0, (int)($plan['hannah_daily'] ?? 60),
            (string)$order['currency'], (float)$order['amount'], (float)($c['gst'] ?? 0), $start, $end, (string)$order['id'], $paymentId,
            $order['provider'] === 'local_test' ? 'Local test payment (no real money)' : null, wgMemNow()]);
    wgMemGiveCredit($pdo, (string)$order['booking_id'], $plan, (string)($c['phone'] ?? ''), $end);
    wgMemEmail($c, $plan, (string)$order['booking_id'], (string)$order['currency'], (float)$order['amount'], (float)($c['gst'] ?? 0), $start, $end, $paymentId);
}

/**
 * Member credit for a paid membership: credit_percent of the plan price into the customer's wallet (in ₹),
 * usable until the membership ends, at most credit_booking_percent of the plan price per booking.
 * Never blocks the membership: a problem is written on the membership for the team.
 */
function wgMemGiveCredit(PDO $pdo, string $memId, array $plan, string $phone, string $ends): void
{
    try {
        $last10 = substr(preg_replace('/\D/', '', $phone), -10);
        if ($last10 === '') throw new RuntimeException('no phone number');
        if (!function_exists('wgWalletEnsureMemberCols')) throw new RuntimeException('wallet not loaded');
        $cr = wgMemCreditFor($plan, wgMemSettings($pdo));
        if ($cr['credit'] <= 0) return;
        $cur = strtoupper((string)($plan['currency'] ?? 'INR'));
        $amount = wgMemToInr($cr['credit'], $cur);
        $cap = wgMemToInr($cr['per_booking'], $cur);
        wgWalletEnsureMemberCols($pdo);
        $chk = $pdo->prepare("SELECT id FROM customer_wallet_transactions WHERE booking_id = ? AND transaction_type = 'MEMBER_CREDIT' LIMIT 1");
        $chk->execute([$memId]);
        if ($chk->fetch()) return; // given already
        $now = wgMemNow();
        $pdo->prepare("INSERT INTO customer_wallet_transactions (id, customer_id, customer_phone, booking_id, transaction_type, amount, used_amount, remaining_amount, earned_at, expires_at, status, description, created_at, updated_at, per_use_cap)
            VALUES (?, ?, ?, ?, 'MEMBER_CREDIT', ?, 0.00, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?)")
            ->execute(['mcr_' . bin2hex(random_bytes(8)), 'c_' . $last10, $last10, $memId, $amount, $amount, $now, $ends,
                'Member credit: ' . (string)($plan['name'] ?? 'Membership') . ' (use up to ₹' . $cap . ' on each booking)', $now, $now, $cap]);
    } catch (Throwable $e) {
        try {
            $pdo->prepare("UPDATE memberships SET note = ? WHERE id = ?")
                ->execute([mb_substr('Member credit NOT added (' . $e->getMessage() . '). Please add it by hand.', 0, 500), $memId]);
        } catch (Throwable $e2) {}
    }
}

/** The customer's member credit now (₹): what is left, the most one booking may use, and until when. */
function wgMemCreditNow(PDO $pdo, ?array $m): ?array
{
    if (!$m || empty($m['phone']) || !function_exists('wgWalletSplit')) return null;
    $s = wgWalletSplit($pdo, (string)$m['phone'], '');
    return ['available' => $s['member'], 'per_booking_cap' => $s['member_cap'], 'expires_at' => $s['member_expires_at'], 'phone_last4' => substr((string)$m['phone'], -4)];
}

/** Confirmation email with the receipt (only when an email was given and the mailer is set up). */
function wgMemEmail(array $c, array $plan, string $memId, string $cur, float $amount, float $gst, string $start, string $end, string $payId): void
{
    $to = (string)($c['email'] ?? '');
    if ($to === '' || !is_file(__DIR__ . '/MailerService.php')) return;
    try {
        require_once __DIR__ . '/MailerService.php';
        if (!function_exists('sendSmtpEmail') || (function_exists('smtpIsConfigured') && !smtpIsConfigured())) return;
        $money = ($cur === 'INR' ? '₹' : '$') . number_format($amount, 2);
        $e = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
        $html = '<div style="font-family:Arial,sans-serif;color:#0B1F3A;max-width:560px">'
            . '<h2 style="margin:0 0 8px">Welcome to WOW GOA Membership</h2>'
            . '<p>Hi ' . $e($c['name'] ?? '') . ', thank you! Your membership is active.</p>'
            . '<table style="border-collapse:collapse;width:100%;font-size:14px">'
            . '<tr><td style="padding:6px 0;color:#6B7280">Membership</td><td><b>' . $e($memId) . '</b></td></tr>'
            . '<tr><td style="padding:6px 0;color:#6B7280">Plan</td><td>' . $e($plan['name'] ?? '') . '</td></tr>'
            . '<tr><td style="padding:6px 0;color:#6B7280">Valid</td><td>' . $e(date('j M Y', strtotime($start))) . ' to ' . $e(date('j M Y', strtotime($end))) . '</td></tr>'
            . '<tr><td style="padding:6px 0;color:#6B7280">Paid</td><td><b>' . $e($money) . '</b>' . ($gst > 0 ? ' (incl. GST ' . $e(($cur === 'INR' ? '₹' : '$') . number_format($gst, 2)) . ')' : '') . '</td></tr>'
            . '<tr><td style="padding:6px 0;color:#6B7280">Payment ID</td><td>' . $e($payId) . '</td></tr></table>'
            . '<p>You can now ask Jenny more questions every day and join the WOW GOA Community.</p></div>';
        sendSmtpEmail($to, 'Your WOW GOA Membership is active', $html);
    } catch (Throwable $e) {
        error_log('[membership] email failed');
    }
}

// ── community helpers ─────────────────────────────────────────────────────

function wgComEnsureTables(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS community_posts (
        id VARCHAR(40) PRIMARY KEY, user_id VARCHAR(100) NOT NULL, author_name VARCHAR(60) NOT NULL, vip INT NOT NULL DEFAULT 0,
        team INT NOT NULL DEFAULT 0, topic VARCHAR(30) NOT NULL, title VARCHAR(150) NOT NULL, body TEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'visible', pinned INT NOT NULL DEFAULT 0, likes INT NOT NULL DEFAULT 0,
        replies INT NOT NULL DEFAULT 0, created_at VARCHAR(19) NOT NULL, last_activity_at VARCHAR(19) NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS community_replies (
        id VARCHAR(40) PRIMARY KEY, post_id VARCHAR(40) NOT NULL, user_id VARCHAR(100) NOT NULL, author_name VARCHAR(60) NOT NULL,
        vip INT NOT NULL DEFAULT 0, team INT NOT NULL DEFAULT 0, body TEXT NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'visible',
        created_at VARCHAR(19) NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS community_likes (
        post_id VARCHAR(40) NOT NULL, user_id VARCHAR(100) NOT NULL, created_at VARCHAR(19) NOT NULL, PRIMARY KEY (post_id, user_id))$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS community_reports (
        id VARCHAR(40) PRIMARY KEY, kind VARCHAR(10) NOT NULL, target_id VARCHAR(40) NOT NULL, user_id VARCHAR(100) NOT NULL,
        reason VARCHAR(300) NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'open', handled_by VARCHAR(100) DEFAULT NULL, created_at VARCHAR(19) NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS community_profiles (
        user_id VARCHAR(100) PRIMARY KEY, display_name VARCHAR(40) NOT NULL, blocked INT NOT NULL DEFAULT 0,
        block_reason VARCHAR(300) DEFAULT NULL, created_at VARCHAR(19) NOT NULL, updated_at VARCHAR(19) NOT NULL)$tail");
    foreach (['CREATE INDEX idx_cr_post ON community_replies (post_id)', 'CREATE INDEX idx_cp_act ON community_posts (status, last_activity_at)'] as $sql) {
        try { $pdo->exec($sql); } catch (Throwable $e) { /* exists */ }
    }
}

/** Phone numbers, emails and links are hidden: members talk here, never get spammed outside. */
function wgComClean(string $s, int $max): string
{
    $s = str_replace("\r", '', $s);
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s) ?? '';
    $s = preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', '[hidden]', $s) ?? '';
    $s = preg_replace('#\b(?:https?://|www\.)\S+#i', '[link hidden]', $s) ?? '';
    $s = preg_replace('/\b[a-z0-9-]+\.(?:com|in|net|org|io|co|me|ly|link|xyz|app)\b(?:\/\S*)?/i', '[link hidden]', $s) ?? '';
    $s = preg_replace('/\+?\d(?:[\s\-().]*\d){7,}/', '[number hidden]', $s) ?? '';
    $s = preg_replace("/\n{3,}/", "\n\n", $s) ?? '';
    return mb_substr(trim($s), 0, $max);
}

function wgComProfile(PDO $pdo, string $userId): ?array
{
    $st = $pdo->prepare('SELECT * FROM community_profiles WHERE user_id = ?');
    $st->execute([$userId]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

/** What the visitor may do in the Community, and why not. */
function wgComMe(PDO $pdo, ?array $actor): array
{
    $set = wgMemSettings($pdo);
    $staff = $actor && wgIsStaff($actor);
    $member = $actor ? wgMemActive($pdo, wgMemUid($actor)) : null;
    $prof = $actor ? wgComProfile($pdo, wgMemUid($actor)) : null;
    $blocked = $prof && !empty($prof['blocked']);
    $canRead = $set['community_read'] === 'all' || $member || $staff;
    $canPost = false; $why = '';
    if (!$actor) $why = 'signin';
    elseif ($blocked) $why = 'blocked';
    elseif ($staff) $canPost = true;
    elseif (!in_array(wgActorRole($actor), ['customer', 'user'], true)) $why = 'customer_only';
    elseif ($set['community_post'] === 'members' && !$member) $why = 'members';
    else $canPost = true;
    // the name others see is always chosen by the person (their membership name is only a suggestion)
    $name = $prof ? (string)$prof['display_name'] : '';
    return ['signed_in' => (bool)$actor, 'staff' => $staff, 'member' => (bool)$member, 'vip' => $member ? (bool)$member['vip'] : false,
        'can_read' => (bool)$canRead, 'can_post' => $canPost, 'why' => $why, 'display_name' => $staff ? 'WOW GOA Team' : $name,
        'needs_name' => $canPost && !$staff && $name === '', 'suggest_name' => $member ? wgComFirstName((string)$member['name']) : '',
        'read_mode' => $set['community_read'], 'post_mode' => $set['community_post']];
}

function wgComFirstName(string $name): string
{
    $first = preg_split('/\s+/', trim($name))[0] ?? '';
    return mb_substr(preg_replace('/[^\p{L}\p{M} .\'-]/u', '', $first) ?? '', 0, 30);
}

function wgComPostView(array $r, bool $full = false, bool $liked = false): array
{
    $body = (string)$r['body'];
    return [
        'id' => $r['id'], 'author' => $r['author_name'], 'vip' => (bool)$r['vip'], 'team' => (bool)$r['team'],
        'topic' => $r['topic'], 'topic_name' => WG_COMMUNITY_TOPICS[$r['topic']] ?? 'General', 'title' => $r['title'],
        'body' => $full ? $body : mb_substr($body, 0, 220) . (mb_strlen($body) > 220 ? '…' : ''),
        'likes' => (int)$r['likes'], 'replies' => (int)$r['replies'], 'pinned' => (bool)$r['pinned'], 'liked' => $liked,
        'status' => $r['status'], 'created_at' => $r['created_at'], 'last_activity_at' => $r['last_activity_at'],
    ];
}

function wgComDailyCount(PDO $pdo, string $table, string $userId): int
{
    $st = $pdo->prepare("SELECT COUNT(*) FROM $table WHERE user_id = ? AND created_at >= ?");
    $st->execute([$userId, date('Y-m-d 00:00:00')]);
    return (int)$st->fetchColumn();
}

// ── actions ───────────────────────────────────────────────────────────────

function wgMemberHandle(PDO $pdo, string $action, array $p): void
{
    wgMemEnsureTables($pdo);
    if (strpos($action, 'member_pay_') === 0 || $action === 'member_plans' || $action === 'member_admin_list') {
        require_once __DIR__ . '/liteapi_actions.php';
        require_once __DIR__ . '/flight_booking.php';
        wgFlightEnsureTables($pdo); // payment_orders + provider_errors
    }

    if ($action === 'member_plans') {
        $set = wgMemSettings($pdo);
        $plans = array_map(fn($r) => wgMemPlanView($r) + wgMemCreditFor($r, $set), $pdo->query('SELECT * FROM member_plans WHERE active = 1 ORDER BY sort, id')->fetchAll(PDO::FETCH_ASSOC));
        $actor = wgMemActor($pdo);
        $me = null;
        if ($actor) {
            $act = wgMemActive($pdo, wgMemUid($actor));
            $me = ['membership' => wgMemView($act), 'paid_until' => wgMemPaidUntil($pdo, wgMemUid($actor)),
                'customer' => in_array(wgActorRole($actor), ['customer', 'user'], true), 'credit' => wgMemCreditNow($pdo, $act),
                'phone' => preg_replace('/\D/', '', (string)($actor['phone'] ?? ''))];
        }
        wgMemOut(['success' => true, 'plans' => $plans, 'free_hannah_daily' => (int)$set['free_hannah_daily'], 'me' => $me,
            'credit_percent' => (float)$set['credit_percent'], 'credit_booking_percent' => (float)$set['credit_booking_percent'],
            'payment' => wgRazorpayConfig($pdo) ? 'razorpay' : (wgMemLocalTestPay($pdo) ? 'local_test' : 'none')]);
    }
    if ($action === 'member_me') {
        $actor = wgMemActor($pdo);
        if (!$actor) wgMemOut(['success' => true, 'membership' => null, 'history' => []]);
        $st = $pdo->prepare('SELECT * FROM memberships WHERE user_id = ? ORDER BY created_at DESC LIMIT 20');
        $st->execute([wgMemUid($actor)]);
        $act = wgMemActive($pdo, wgMemUid($actor));
        wgMemOut(['success' => true, 'membership' => wgMemView($act), 'credit' => wgMemCreditNow($pdo, $act),
            'paid_until' => wgMemPaidUntil($pdo, wgMemUid($actor)), 'history' => array_map('wgMemView', $st->fetchAll(PDO::FETCH_ASSOC))]);
    }
    if ($action === 'member_pay_order') wgMemPayOrder($pdo, $p);
    if ($action === 'member_pay_verify') wgMemPayVerify($pdo, $p);
    if ($action === 'member_pay_failed') {
        $order = wgMemLoadOrder($pdo, (string)($p['order_id'] ?? ''));
        if ($order && $order['status'] === 'created') {
            $pdo->prepare('UPDATE payment_orders SET last_error = ?, updated_at = ? WHERE id = ?')
                ->execute([mb_substr(trim((string)($p['reason'] ?? 'Payment failed or cancelled')), 0, 300), wgMemNow(), $order['id']]);
        }
        wgMemOut(['success' => true]);
    }

    // ── Super Admin: plans, settings, free / cancelled memberships ──
    if ($action === 'member_admin_plan_save') {
        $actor = wgMemRequireSuper($pdo);
        $id = strtolower(trim((string)($p['id'] ?? '')));
        if (!preg_match('/^[a-z0-9_]{2,40}$/', $id)) wgMemFail('Plan code: 2-40 small letters, numbers or _.');
        $name = trim((string)($p['name'] ?? ''));
        $cur = strtoupper((string)($p['currency'] ?? 'INR'));
        $aud = strtoupper((string)($p['audience'] ?? 'IN'));
        $price = (float)($p['price'] ?? 0);
        $gst = (float)($p['gst_percent'] ?? 0);
        $months = (int)($p['months'] ?? 0);
        $daily = (int)($p['hannah_daily'] ?? 60);
        $perks = array_values(array_filter(array_map(fn($x) => mb_substr(trim((string)$x), 0, 120), (array)($p['perks'] ?? [])), 'strlen'));
        if (mb_strlen($name) < 2 || mb_strlen($name) > 80) wgMemFail('Please enter the plan name.');
        if (!in_array($cur, ['INR', 'USD'], true)) wgMemFail('Currency must be INR or USD.');
        if (!in_array($aud, ['IN', 'INTL'], true)) wgMemFail('Shown to must be India or International.');
        if ($price < 1 || $price > 1000000) wgMemFail('Please enter a price.');
        if ($gst < 0 || $gst > 28) wgMemFail('GST must be 0 to 28 percent.');
        if ($months < 1 || $months > 60) wgMemFail('Length must be 1 to 60 months.');
        if ($daily < 1 || $daily > 5000) wgMemFail('Jenny questions a day must be 1 to 5000.');
        $old = wgMemPlan($pdo, $id, false);
        $vals = [$name, $aud, $cur, $price, $gst, !empty($p['gst_included']) ? 1 : 0, $months, $daily, !empty($p['vip']) ? 1 : 0,
            json_encode(array_slice($perks, 0, 8), JSON_UNESCAPED_UNICODE), (int)($p['sort'] ?? 0), !empty($p['active']) ? 1 : 0, wgMemNow()];
        if ($old) {
            $pdo->prepare('UPDATE member_plans SET name = ?, audience = ?, currency = ?, price = ?, gst_percent = ?, gst_included = ?, months = ?, hannah_daily = ?, vip = ?, perks = ?, sort = ?, active = ?, updated_at = ? WHERE id = ?')
                ->execute(array_merge($vals, [$id]));
        } else {
            $pdo->prepare('INSERT INTO member_plans (name, audience, currency, price, gst_percent, gst_included, months, hannah_daily, vip, perks, sort, active, updated_at, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute(array_merge($vals, [$id]));
        }
        wgMemAudit($pdo, $actor, 'plan_save', ['id' => $id, 'before' => $old, 'price' => $price, 'currency' => $cur, 'active' => !empty($p['active'])]);
        wgMemOut(['success' => true, 'plan' => wgMemPlanView(wgMemPlan($pdo, $id, false))]);
    }
    if ($action === 'member_admin_settings_save') {
        $actor = wgMemRequireSuper($pdo);
        $set = wgMemSettings($pdo);
        $new = $set;
        foreach (['free_hannah_daily' => [0, 500], 'community_posts_daily' => [1, 100], 'community_replies_daily' => [1, 500],
                  'credit_percent' => [0, 100], 'credit_booking_percent' => [0, 100]] as $k => [$lo, $hi]) {
            if (isset($p[$k])) { $v = (int)$p[$k]; if ($v < $lo || $v > $hi) wgMemFail("$k must be $lo to $hi."); $new[$k] = (string)$v; }
        }
        if (isset($p['community_read'])) { if (!in_array($p['community_read'], ['all', 'members'], true)) wgMemFail('Bad read setting.'); $new['community_read'] = $p['community_read']; }
        if (isset($p['community_post'])) { if (!in_array($p['community_post'], ['members', 'signed_in'], true)) wgMemFail('Bad post setting.'); $new['community_post'] = $p['community_post']; }
        $up = $pdo->prepare('UPDATE member_settings SET v = ? WHERE k = ?');
        $ins = $pdo->prepare('INSERT INTO member_settings (k, v) VALUES (?, ?)');
        foreach ($new as $k => $v) {
            $up->execute([$v, $k]);
            if ($up->rowCount() === 0) { try { $ins->execute([$k, $v]); } catch (Throwable $e) { /* same value already there */ } }
        }
        wgMemAudit($pdo, $actor, 'settings_save', ['before' => $set, 'after' => $new]);
        wgMemOut(['success' => true, 'settings' => wgMemSettings($pdo)]);
    }
    if ($action === 'member_admin_list') {
        $actor = wgMemRequireStaff($pdo);
        $q = trim((string)($p['q'] ?? ''));
        $sql = 'SELECT * FROM memberships';
        $args = [];
        if ($q !== '') { $sql .= ' WHERE name LIKE ? OR phone LIKE ? OR email LIKE ? OR id LIKE ?'; $args = array_fill(0, 4, '%' . $q . '%'); }
        $st = $pdo->prepare($sql . ' ORDER BY created_at DESC LIMIT 300');
        $st->execute($args);
        $now = wgMemNow();
        $rows = array_map(function ($m) use ($now) {
            $v = wgMemView($m);
            $v += ['name' => $m['name'], 'phone' => $m['phone'], 'email' => $m['email'], 'user_id' => $m['user_id'], 'note' => $m['note'],
                'running' => $m['status'] === 'active' && $m['starts_at'] <= $now && $m['ends_at'] > $now];
            return $v;
        }, $st->fetchAll(PDO::FETCH_ASSOC));
        $plans = array_map('wgMemPlanView', $pdo->query('SELECT * FROM member_plans ORDER BY sort, id')->fetchAll(PDO::FETCH_ASSOC));
        $tot = $pdo->query("SELECT currency, COUNT(*) n, SUM(amount) s FROM memberships WHERE status = 'active' AND payment_id NOT LIKE 'LOCALTEST-%' AND payment_id NOT LIKE 'GRANT-%' GROUP BY currency")->fetchAll(PDO::FETCH_ASSOC);
        wgMemOut(['success' => true, 'members' => $rows, 'plans' => $plans, 'settings' => wgMemSettings($pdo), 'totals' => $tot,
            'super' => in_array(wgActorRole($actor), WG_SUPER_ROLES, true)]);
    }
    if ($action === 'member_admin_grant') {
        $actor = wgMemRequireSuper($pdo);
        $phone = substr(preg_replace('/\D/', '', (string)($p['phone'] ?? '')), -10);
        $email = strtolower(trim((string)($p['email'] ?? '')));
        $plan = wgMemPlan($pdo, (string)($p['plan_id'] ?? ''), false);
        $name = trim((string)($p['name'] ?? ''));
        $note = trim((string)($p['note'] ?? ''));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) wgMemFail('Please enter the email they sign in with (the login code goes there).');
        if (!$plan) wgMemFail('Please choose a plan.');
        if (mb_strlen($name) < 2) wgMemFail('Please enter their name.');
        if (mb_strlen($note) < 3) wgMemFail('Please write why this membership is free (for the records).');
        $userId = 'e:' . $email;
        $start = wgMemPaidUntil($pdo, $userId) ?: wgMemNow();
        $id = 'MEM-' . strtoupper(bin2hex(random_bytes(5)));
        $pdo->prepare("INSERT INTO memberships (id, user_id, name, phone, email, plan_id, plan_name, vip, hannah_daily, currency, amount, gst_amount, starts_at, ends_at, status, order_id, payment_id, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'active', NULL, ?, ?, ?)")
            ->execute([$id, $userId, mb_substr($name, 0, 100), $phone ?: null, $email, $plan['id'], $plan['name'], (int)$plan['vip'], (int)$plan['hannah_daily'], $plan['currency'],
                $start, wgMemAddMonths($start, (int)$plan['months']), 'GRANT-' . $id, mb_substr('Free, given by Super Admin: ' . $note, 0, 500), wgMemNow()]);
        wgMemAudit($pdo, $actor, 'grant', ['membership' => $id, 'email' => $email, 'plan' => $plan['id'], 'note' => $note]);
        wgMemOut(['success' => true, 'id' => $id]);
    }
    if ($action === 'member_admin_cancel') {
        $actor = wgMemRequireSuper($pdo);
        $id = (string)($p['id'] ?? '');
        $note = trim((string)($p['note'] ?? ''));
        if (mb_strlen($note) < 3) wgMemFail('Please write why it is cancelled. Any refund is done by hand in Razorpay.');
        $st = $pdo->prepare("UPDATE memberships SET status = 'cancelled', note = ? WHERE id = ? AND status = 'active'");
        $st->execute([mb_substr('Cancelled by Super Admin: ' . $note, 0, 500), $id]);
        if ($st->rowCount() !== 1) wgMemFail('Membership not found or already cancelled.', 404);
        $removed = 0.0;
        try { // the unused member credit of this membership is taken back
            $q = $pdo->prepare("SELECT COALESCE(SUM(remaining_amount), 0) FROM customer_wallet_transactions WHERE booking_id = ? AND transaction_type = 'MEMBER_CREDIT' AND status IN ('AVAILABLE', 'PARTIALLY_USED')");
            $q->execute([$id]);
            $removed = round((float)$q->fetchColumn(), 2);
            $pdo->prepare("UPDATE customer_wallet_transactions SET status = 'REVERSED', remaining_amount = 0, updated_at = ? WHERE booking_id = ? AND transaction_type = 'MEMBER_CREDIT' AND status IN ('AVAILABLE', 'PARTIALLY_USED')")
                ->execute([wgMemNow(), $id]);
        } catch (Throwable $e) { /* wallet table not there */ }
        wgMemAudit($pdo, $actor, 'cancel', ['membership' => $id, 'note' => $note, 'credit_removed_inr' => $removed]);
        wgMemOut(['success' => true, 'credit_removed_inr' => $removed]);
    }
    wgMemFail('Unknown action.', 404);
}

function wgCommunityHandle(PDO $pdo, string $action, array $p): void
{
    wgMemEnsureTables($pdo);
    wgComEnsureTables($pdo);
    $actor = wgMemActor($pdo);
    $me = wgComMe($pdo, $actor);
    $uid = $actor ? wgMemUid($actor) : '';
    $set = wgMemSettings($pdo);
    $topics = [];
    foreach (WG_COMMUNITY_TOPICS as $k => $v) $topics[] = ['id' => $k, 'name' => $v];

    if ($action === 'community_me') wgMemOut(['success' => true, 'me' => $me, 'topics' => $topics]);

    if ($action === 'community_list') {
        if (!$me['can_read']) wgMemOut(['success' => true, 'me' => $me, 'topics' => $topics, 'posts' => [], 'locked' => true]);
        $topic = (string)($p['topic'] ?? '');
        $q = trim(mb_substr((string)($p['q'] ?? ''), 0, 60));
        $page = max(1, (int)($p['page'] ?? 1));
        $where = ["status = 'visible'"]; $args = [];
        if (isset(WG_COMMUNITY_TOPICS[$topic])) { $where[] = 'topic = ?'; $args[] = $topic; }
        if ($q !== '') { $where[] = '(title LIKE ? OR body LIKE ?)'; $args[] = '%' . $q . '%'; $args[] = '%' . $q . '%'; }
        if (($p['mine'] ?? '') && $uid !== '') { $where = ['user_id = ?', "status <> 'deleted'"]; $args = [$uid]; }
        $st = $pdo->prepare('SELECT * FROM community_posts WHERE ' . implode(' AND ', $where) . ' ORDER BY pinned DESC, last_activity_at DESC LIMIT 21 OFFSET ' . (($page - 1) * 20));
        $st->execute($args);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        $liked = [];
        if ($uid !== '' && $rows) {
            $in = implode(',', array_fill(0, count($rows), '?'));
            $l = $pdo->prepare("SELECT post_id FROM community_likes WHERE user_id = ? AND post_id IN ($in)");
            $l->execute(array_merge([$uid], array_column($rows, 'id')));
            $liked = array_flip($l->fetchAll(PDO::FETCH_COLUMN));
        }
        $more = count($rows) > 20;
        $posts = array_map(fn($r) => wgComPostView($r, false, isset($liked[$r['id']])), array_slice($rows, 0, 20));
        wgMemOut(['success' => true, 'me' => $me, 'topics' => $topics, 'posts' => $posts, 'more' => $more, 'page' => $page]);
    }

    if ($action === 'community_get') {
        if (!$me['can_read']) wgMemFail('The Community is open to members. Become a member to read it.', 403);
        $st = $pdo->prepare('SELECT * FROM community_posts WHERE id = ?');
        $st->execute([(string)($p['id'] ?? '')]);
        $post = $st->fetch(PDO::FETCH_ASSOC);
        $mine = $post && $uid !== '' && $post['user_id'] === $uid;
        if (!$post || ($post['status'] !== 'visible' && !$me['staff'] && !($mine && $post['status'] === 'hidden'))) wgMemFail('This post is not available.', 404);
        $r = $pdo->prepare("SELECT * FROM community_replies WHERE post_id = ? AND status " . ($me['staff'] ? "<> 'deleted'" : "= 'visible'") . ' ORDER BY created_at LIMIT 500');
        $r->execute([$post['id']]);
        $liked = false;
        if ($uid !== '') { $l = $pdo->prepare('SELECT 1 FROM community_likes WHERE post_id = ? AND user_id = ?'); $l->execute([$post['id'], $uid]); $liked = (bool)$l->fetchColumn(); }
        $replies = array_map(fn($x) => ['id' => $x['id'], 'author' => $x['author_name'], 'vip' => (bool)$x['vip'], 'team' => (bool)$x['team'],
            'body' => $x['body'], 'status' => $x['status'], 'created_at' => $x['created_at'], 'mine' => $uid !== '' && $x['user_id'] === $uid], $r->fetchAll(PDO::FETCH_ASSOC));
        wgMemOut(['success' => true, 'me' => $me, 'post' => wgComPostView($post, true, $liked) + ['mine' => $mine], 'replies' => $replies]);
    }

    if ($action === 'community_set_name') {
        if (!$actor || $me['staff']) wgMemFail('Please sign in.', 401);
        if (!$me['can_post']) wgMemFail('Only members can join the conversation.', 403);
        $name = trim(preg_replace('/\s+/', ' ', (string)($p['display_name'] ?? '')));
        if (!preg_match('/^[\p{L}\p{M}][\p{L}\p{M} .\'-]{1,29}$/u', $name)) wgMemFail('Use 2 to 30 letters for your name (no numbers).');
        if (preg_match('/wow ?goa|admin|team|official|hannah|jenny/i', $name)) wgMemFail('Please choose another name.');
        $now = wgMemNow();
        $up = $pdo->prepare('UPDATE community_profiles SET display_name = ?, updated_at = ? WHERE user_id = ?');
        $up->execute([$name, $now, $uid]);
        if ($up->rowCount() === 0 && !wgComProfile($pdo, $uid)) {
            $pdo->prepare('INSERT INTO community_profiles (user_id, display_name, blocked, created_at, updated_at) VALUES (?, ?, 0, ?, ?)')->execute([$uid, $name, $now, $now]);
        }
        wgMemOut(['success' => true, 'me' => wgComMe($pdo, $actor)]);
    }

    if (in_array($action, ['community_post', 'community_reply'], true)) {
        if (!$me['can_post']) {
            $why = ['signin' => 'Please sign in first.', 'blocked' => 'Your account cannot post in the Community.', 'customer_only' => 'Please sign in with your customer account.',
                'members' => 'Only members can post. Become a member to join the conversation.'];
            wgMemFail($why[$me['why']] ?? 'You cannot post here.', $me['why'] === 'signin' ? 401 : 403);
        }
        if ($me['needs_name']) wgMemFail('Please choose the name others will see first.', 409);
        $member = wgMemActive($pdo, $uid);
        $author = $me['display_name'];
        $team = $me['staff'] ? 1 : 0;
        $vip = $member && !empty($member['vip']) ? 1 : 0;
        $now = wgMemNow();
        if ($action === 'community_post') {
            if (!$team && wgComDailyCount($pdo, 'community_posts', $uid) >= (int)$set['community_posts_daily']) wgMemFail('You have reached today\'s limit of new posts. Please try again tomorrow.', 429);
            $topic = (string)($p['topic'] ?? 'general');
            if (!isset(WG_COMMUNITY_TOPICS[$topic])) $topic = 'general';
            $title = wgComClean(preg_replace('/\s+/', ' ', (string)($p['title'] ?? '')), 150);
            $body = wgComClean((string)($p['body'] ?? ''), 4000);
            if (mb_strlen($title) < 5) wgMemFail('Please write a short title (at least 5 letters).');
            if (mb_strlen($body) < 10) wgMemFail('Please write a little more (at least 10 letters).');
            $id = 'cp-' . bin2hex(random_bytes(6));
            $pdo->prepare("INSERT INTO community_posts (id, user_id, author_name, vip, team, topic, title, body, status, pinned, likes, replies, created_at, last_activity_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'visible', 0, 0, 0, ?, ?)")->execute([$id, $uid, $author, $vip, $team, $topic, $title, $body, $now, $now]);
            wgMemOut(['success' => true, 'id' => $id]);
        }
        if (!$team && wgComDailyCount($pdo, 'community_replies', $uid) >= (int)$set['community_replies_daily']) wgMemFail('You have reached today\'s limit of replies. Please try again tomorrow.', 429);
        $st = $pdo->prepare("SELECT id FROM community_posts WHERE id = ? AND status = 'visible'");
        $st->execute([(string)($p['post_id'] ?? '')]);
        $postId = $st->fetchColumn();
        if (!$postId) wgMemFail('This post is not available any more.', 404);
        $body = wgComClean((string)($p['body'] ?? ''), 2000);
        if (mb_strlen($body) < 2) wgMemFail('Please write your reply.');
        $id = 'cr-' . bin2hex(random_bytes(6));
        $pdo->prepare("INSERT INTO community_replies (id, post_id, user_id, author_name, vip, team, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'visible', ?)")
            ->execute([$id, $postId, $uid, $author, $vip, $team, $body, $now]);
        $pdo->prepare("UPDATE community_posts SET replies = (SELECT COUNT(*) FROM community_replies WHERE post_id = ? AND status = 'visible'), last_activity_at = ? WHERE id = ?")
            ->execute([$postId, $now, $postId]);
        wgMemOut(['success' => true, 'id' => $id]);
    }

    if ($action === 'community_like') {
        if (!$actor) wgMemFail('Please sign in to like posts.', 401);
        if (!$me['can_read']) wgMemFail('Members only.', 403);
        $postId = (string)($p['post_id'] ?? '');
        $st = $pdo->prepare("SELECT id FROM community_posts WHERE id = ? AND status = 'visible'");
        $st->execute([$postId]);
        if (!$st->fetchColumn()) wgMemFail('This post is not available.', 404);
        $del = $pdo->prepare('DELETE FROM community_likes WHERE post_id = ? AND user_id = ?');
        $del->execute([$postId, $uid]);
        $liked = false;
        if ($del->rowCount() === 0) {
            try { $pdo->prepare('INSERT INTO community_likes (post_id, user_id, created_at) VALUES (?, ?, ?)')->execute([$postId, $uid, wgMemNow()]); $liked = true; }
            catch (Throwable $e) { $liked = true; } // double tap: already liked
        }
        $pdo->prepare('UPDATE community_posts SET likes = (SELECT COUNT(*) FROM community_likes WHERE post_id = ?) WHERE id = ?')->execute([$postId, $postId]);
        $n = $pdo->prepare('SELECT likes FROM community_posts WHERE id = ?'); $n->execute([$postId]);
        wgMemOut(['success' => true, 'liked' => $liked, 'likes' => (int)$n->fetchColumn()]);
    }

    if ($action === 'community_report') {
        if (!$actor) wgMemFail('Please sign in to report.', 401);
        $kind = (string)($p['kind'] ?? '') === 'reply' ? 'reply' : 'post';
        $target = (string)($p['id'] ?? '');
        $reason = wgComClean((string)($p['reason'] ?? ''), 300);
        if (mb_strlen($reason) < 3) wgMemFail('Please tell us what is wrong.');
        $chk = $pdo->prepare('SELECT 1 FROM ' . ($kind === 'post' ? 'community_posts' : 'community_replies') . ' WHERE id = ?');
        $chk->execute([$target]);
        if (!$chk->fetchColumn()) wgMemFail('Not found.', 404);
        $dup = $pdo->prepare("SELECT 1 FROM community_reports WHERE kind = ? AND target_id = ? AND user_id = ? AND status = 'open'");
        $dup->execute([$kind, $target, $uid]);
        if (!$dup->fetchColumn()) {
            $pdo->prepare("INSERT INTO community_reports (id, kind, target_id, user_id, reason, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)")
                ->execute(['rp-' . bin2hex(random_bytes(6)), $kind, $target, $uid, $reason, wgMemNow()]);
        }
        wgMemOut(['success' => true]);
    }

    if ($action === 'community_delete_own') {
        if (!$actor) wgMemFail('Please sign in.', 401);
        $kind = (string)($p['kind'] ?? '') === 'reply' ? 'reply' : 'post';
        $table = $kind === 'post' ? 'community_posts' : 'community_replies';
        $st = $pdo->prepare("UPDATE $table SET status = 'deleted' WHERE id = ? AND user_id = ? AND status <> 'deleted'");
        $st->execute([(string)($p['id'] ?? ''), $uid]);
        if ($st->rowCount() !== 1) wgMemFail('Not found.', 404);
        if ($kind === 'reply') wgComRecount($pdo, (string)($p['id'] ?? ''));
        wgMemOut(['success' => true]);
    }

    // ── staff moderation ──
    if (strpos($action, 'community_admin_') === 0) {
        $staff = wgMemRequireStaff($pdo);
        if ($action === 'community_admin_reports') {
            $status = (string)($p['status'] ?? 'open') === 'closed' ? 'closed' : 'open';
            $st = $pdo->prepare('SELECT * FROM community_reports WHERE status = ? ORDER BY created_at DESC LIMIT 200');
            $st->execute([$status]);
            $out = [];
            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
                $t = $pdo->prepare('SELECT * FROM ' . ($r['kind'] === 'post' ? 'community_posts' : 'community_replies') . ' WHERE id = ?');
                $t->execute([$r['target_id']]);
                $x = $t->fetch(PDO::FETCH_ASSOC) ?: [];
                $out[] = ['id' => $r['id'], 'kind' => $r['kind'], 'target_id' => $r['target_id'], 'reason' => $r['reason'], 'created_at' => $r['created_at'],
                    'author' => $x['author_name'] ?? '', 'author_id' => $x['user_id'] ?? '', 'post_id' => $r['kind'] === 'post' ? $r['target_id'] : ($x['post_id'] ?? ''),
                    'title' => $x['title'] ?? '', 'body' => mb_substr((string)($x['body'] ?? ''), 0, 400), 'target_status' => $x['status'] ?? 'missing'];
            }
            $recent = $pdo->query('SELECT * FROM community_posts ORDER BY created_at DESC LIMIT 50')->fetchAll(PDO::FETCH_ASSOC);
            $blocked = $pdo->query('SELECT user_id, display_name, block_reason, updated_at FROM community_profiles WHERE blocked = 1 ORDER BY updated_at DESC LIMIT 200')->fetchAll(PDO::FETCH_ASSOC);
            wgMemOut(['success' => true, 'reports' => $out, 'recent' => array_map(fn($r) => wgComPostView($r) + ['user_id' => $r['user_id']], $recent), 'blocked' => $blocked]);
        }
        if ($action === 'community_admin_set_status') {
            $kind = (string)($p['kind'] ?? '') === 'reply' ? 'reply' : 'post';
            $status = (string)($p['status'] ?? '');
            if (!in_array($status, ['visible', 'hidden'], true)) wgMemFail('Status must be visible or hidden.');
            $table = $kind === 'post' ? 'community_posts' : 'community_replies';
            $st = $pdo->prepare("UPDATE $table SET status = ? WHERE id = ? AND status <> 'deleted'");
            $st->execute([$status, (string)($p['id'] ?? '')]);
            if ($st->rowCount() !== 1) wgMemFail('Not found (or deleted by its author).', 404);
            if ($kind === 'reply') wgComRecount($pdo, (string)$p['id']);
            wgMemAudit($pdo, $staff, 'community_' . $status, ['kind' => $kind, 'id' => (string)$p['id']]);
            wgMemOut(['success' => true]);
        }
        if ($action === 'community_admin_report_close') {
            $pdo->prepare("UPDATE community_reports SET status = 'closed', handled_by = ? WHERE id = ?")->execute([(string)$staff['id'], (string)($p['id'] ?? '')]);
            wgMemOut(['success' => true]);
        }
        if ($action === 'community_admin_pin') {
            $pdo->prepare('UPDATE community_posts SET pinned = ? WHERE id = ?')->execute([!empty($p['pinned']) ? 1 : 0, (string)($p['id'] ?? '')]);
            wgMemOut(['success' => true]);
        }
        if ($action === 'community_admin_block') {
            $target = (string)($p['user_id'] ?? '');
            if ($target === '') wgMemFail('Who?');
            $block = !empty($p['blocked']);
            $reason = mb_substr(trim((string)($p['reason'] ?? '')), 0, 300);
            if ($block && mb_strlen($reason) < 3) wgMemFail('Please write why (for the records).');
            $now = wgMemNow();
            $up = $pdo->prepare('UPDATE community_profiles SET blocked = ?, block_reason = ?, updated_at = ? WHERE user_id = ?');
            $up->execute([$block ? 1 : 0, $block ? $reason : null, $now, $target]);
            if ($up->rowCount() === 0 && !wgComProfile($pdo, $target)) {
                $pdo->prepare('INSERT INTO community_profiles (user_id, display_name, blocked, block_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
                    ->execute([$target, 'Member', $block ? 1 : 0, $block ? $reason : null, $now, $now]);
            }
            if ($block && !empty($p['hide_all'])) {
                $pdo->prepare("UPDATE community_posts SET status = 'hidden' WHERE user_id = ? AND status = 'visible'")->execute([$target]);
                $pdo->prepare("UPDATE community_replies SET status = 'hidden' WHERE user_id = ? AND status = 'visible'")->execute([$target]);
                $pdo->exec("UPDATE community_posts SET replies = (SELECT COUNT(*) FROM community_replies r WHERE r.post_id = community_posts.id AND r.status = 'visible')");
            }
            wgMemAudit($pdo, $staff, $block ? 'community_block' : 'community_unblock', ['user' => $target, 'reason' => $reason]);
            wgMemOut(['success' => true]);
        }
    }
    wgMemFail('Unknown action.', 404);
}

function wgComRecount(PDO $pdo, string $replyId): void
{
    $st = $pdo->prepare('SELECT post_id FROM community_replies WHERE id = ?');
    $st->execute([$replyId]);
    $postId = $st->fetchColumn();
    if ($postId) $pdo->prepare("UPDATE community_posts SET replies = (SELECT COUNT(*) FROM community_replies WHERE post_id = ? AND status = 'visible') WHERE id = ?")->execute([$postId, $postId]);
}
