<?php
/**
 * membership_core.php — WOW GOA Membership: tables, plans, settings and "is this visitor a member?".
 * Used by membership.php (api.php actions); the daily question limit is meant for Jenny. No output, no exit.
 *
 * Plans (Super Admin can change every number, add or switch off plans):
 *   in_1m   India · 1 month   ₹499  (GST included)
 *   in_3m   India · 3 months  ₹799  (GST included)
 *   in_1y   India · VIP 1 year  ₹999  + 18% GST
 *   intl_1y International · 1 year  $20
 *   vip_1y  International · VIP 1 year  $50
 * Members get more Jenny questions a day and can post in the Community. Non-members keep full booking
 * on the website, a few Jenny questions a day, and (by default) can read the Community.
 * Member credit (MD, 30 Dec): 50% of the plan price goes into the WOW GOA wallet (USD changed to ₹ on the day),
 * valid until the membership ends; one booking may use up to 20% of the plan price of it.
 */

const WG_MEM_DEFAULT_SETTINGS = [
    'free_hannah_daily' => '5',        // Jenny questions a day for visitors who are not members
    'community_read' => 'all',         // all | members
    'community_post' => 'members',     // members | signed_in
    'community_posts_daily' => '10',   // new posts a day per person
    'community_replies_daily' => '60', // replies a day per person
    'credit_percent' => '50',          // member credit: % of the plan price put in the wallet when paid
    'credit_booking_percent' => '20',  // most member credit one booking may use, as % of the plan price
];

function wgMemNow(): string { return date('Y-m-d H:i:s'); }

function wgMemEnsureTables(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $done = true;
    $tail = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $pdo->exec("CREATE TABLE IF NOT EXISTS member_plans (
        id VARCHAR(40) PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        audience VARCHAR(10) NOT NULL,
        currency VARCHAR(3) NOT NULL,
        price DECIMAL(10,2) NOT NULL,
        gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
        gst_included INT NOT NULL DEFAULT 1,
        months INT NOT NULL,
        hannah_daily INT NOT NULL DEFAULT 60,
        vip INT NOT NULL DEFAULT 0,
        perks TEXT,
        sort INT NOT NULL DEFAULT 0,
        active INT NOT NULL DEFAULT 1,
        updated_at VARCHAR(19) NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS member_settings (
        k VARCHAR(40) PRIMARY KEY,
        v VARCHAR(255) NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS memberships (
        id VARCHAR(40) PRIMARY KEY,
        user_id VARCHAR(100) NOT NULL,
        name VARCHAR(100) NOT NULL,
        phone VARCHAR(20) DEFAULT NULL,
        email VARCHAR(190) DEFAULT NULL,
        plan_id VARCHAR(40) NOT NULL,
        plan_name VARCHAR(80) NOT NULL,
        vip INT NOT NULL DEFAULT 0,
        hannah_daily INT NOT NULL DEFAULT 60,
        currency VARCHAR(3) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        gst_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
        starts_at VARCHAR(19) NOT NULL,
        ends_at VARCHAR(19) NOT NULL,
        status VARCHAR(20) NOT NULL,
        order_id VARCHAR(40) DEFAULT NULL,
        payment_id VARCHAR(64) DEFAULT NULL,
        note TEXT,
        created_at VARCHAR(19) NOT NULL
    )$tail");
    try { $pdo->exec('CREATE INDEX idx_memberships_user ON memberships (user_id)'); } catch (Throwable $e) { /* exists */ }

    // first run: the plans agreed with management (Super Admin edits them later)
    $have = (int)$pdo->query('SELECT COUNT(*) FROM member_plans')->fetchColumn();
    if ($have === 0) {
        $now = wgMemNow();
        $ins = $pdo->prepare('INSERT INTO member_plans (id, name, audience, currency, price, gst_percent, gst_included, months, hannah_daily, vip, perks, sort, active, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)');
        $base = ['More questions to Jenny every day', 'Post and reply in the WOW GOA Community', 'Member badge'];
        $vip = ['Jenny with the highest daily limit', 'Priority call-back from our team', 'Post and reply in the WOW GOA Community', 'VIP badge'];
        foreach ([
            ['in_1m', '1 Month', 'IN', 'INR', 499, 18, 1, 1, 60, 0, $base, 1],
            ['in_3m', '3 Months', 'IN', 'INR', 799, 18, 1, 3, 60, 0, $base, 2],
            ['in_1y', 'VIP · 1 Year', 'IN', 'INR', 999, 18, 0, 12, 200, 1, $vip, 3],
            ['intl_1y', '1 Year', 'INTL', 'USD', 20, 0, 1, 12, 60, 0, $base, 4],
            ['vip_1y', 'VIP · 1 Year', 'INTL', 'USD', 50, 0, 1, 12, 200, 1, $vip, 5],
        ] as $p) {
            $ins->execute([$p[0], $p[1], $p[2], $p[3], $p[4], $p[5], $p[6], $p[7], $p[8], $p[9], json_encode($p[10]), $p[11], $now]);
        }
    } else {
        // plans made before 30 Dec: India 1 year is now VIP (left alone if Super Admin already changed it)
        $st = $pdo->prepare("UPDATE member_plans SET name = 'VIP · 1 Year', vip = 1, hannah_daily = 200, perks = ?, updated_at = ? WHERE id = 'in_1y' AND name = '1 Year' AND vip = 0");
        $st->execute([json_encode(['Jenny with the highest daily limit', 'Priority call-back from our team', 'Post and reply in the WOW GOA Community', 'VIP badge']), wgMemNow()]);
    }
}

/** Member credit a plan gives (in the plan's currency): the total, and the most one booking may use. */
function wgMemCreditFor(array $plan, array $set): array
{
    $price = (float)$plan['price'];
    return ['credit' => round($price * max(0, min(100, (float)$set['credit_percent'])) / 100, 2),
        'per_booking' => round($price * max(0, min(100, (float)$set['credit_booking_percent'])) / 100, 2)];
}

/** Amount in INR (member credit lives in the ₹ wallet; USD is changed at today's rate). */
function wgMemToInr(float $amount, string $currency): float
{
    $currency = strtoupper($currency);
    if ($currency === 'INR') return round($amount, 2);
    if (!class_exists('ExchangeRateService') && is_file(__DIR__ . '/ExchangeRateService.php')) require_once __DIR__ . '/ExchangeRateService.php';
    $rate = class_exists('ExchangeRateService') ? (float)ExchangeRateService::getRate($currency) : 0.0; // 1 INR = $rate of it
    if ($rate <= 0 || $rate >= 1) throw new RuntimeException('No exchange rate for ' . $currency);
    return round($amount / $rate, 2);
}

function wgMemSettings(PDO $pdo): array
{
    $out = WG_MEM_DEFAULT_SETTINGS;
    try {
        foreach ($pdo->query('SELECT k, v FROM member_settings')->fetchAll(PDO::FETCH_ASSOC) as $r) {
            if (array_key_exists($r['k'], $out)) $out[$r['k']] = (string)$r['v'];
        }
    } catch (Throwable $e) { /* not created yet: defaults */ }
    return $out;
}

/** Price the customer pays, with the GST part (GST included in the price, or added on top). */
function wgMemPrice(array $plan): array
{
    $price = round((float)$plan['price'], 2);
    $pct = max(0.0, (float)$plan['gst_percent']);
    if ($pct <= 0) return ['total' => $price, 'gst' => 0.0, 'base' => $price];
    if (!empty($plan['gst_included'])) {
        $base = round($price * 100 / (100 + $pct), 2);
        return ['total' => $price, 'gst' => round($price - $base, 2), 'base' => $base];
    }
    $gst = round($price * $pct / 100, 2);
    return ['total' => round($price + $gst, 2), 'gst' => $gst, 'base' => $price];
}

function wgMemPlanView(array $p): array
{
    $pr = wgMemPrice($p);
    return [
        'id' => (string)$p['id'], 'name' => (string)$p['name'], 'audience' => (string)$p['audience'],
        'currency' => (string)$p['currency'], 'price' => (float)$p['price'], 'gst_percent' => (float)$p['gst_percent'],
        'gst_included' => (bool)$p['gst_included'], 'total' => $pr['total'], 'gst' => $pr['gst'],
        'months' => (int)$p['months'], 'hannah_daily' => (int)$p['hannah_daily'], 'vip' => (bool)$p['vip'],
        'perks' => json_decode((string)$p['perks'], true) ?: [], 'sort' => (int)$p['sort'], 'active' => (bool)$p['active'],
    ];
}

/**
 * Who a membership belongs to: the email proven by the customer's OTP login (stable even after they book),
 * else their account id. Used for memberships, Jenny's daily count and Community posts.
 */
function wgMemUid(array $a): string
{
    foreach (['username', 'email'] as $k) {
        $e = strtolower(trim((string)($a[$k] ?? '')));
        if ($e !== '' && filter_var($e, FILTER_VALIDATE_EMAIL)) return 'e:' . $e;
    }
    return (string)($a['id'] ?? '');
}

/** The person's membership that is running now (the latest end date), or null. */
function wgMemActive(PDO $pdo, string $userId): ?array
{
    if ($userId === '') return null;
    try {
        $st = $pdo->prepare("SELECT * FROM memberships WHERE user_id = ? AND status = 'active' AND starts_at <= ? AND ends_at > ? ORDER BY vip DESC, ends_at DESC LIMIT 1");
        $now = wgMemNow();
        $st->execute([$userId, $now, $now]);
        $r = $st->fetch(PDO::FETCH_ASSOC);
        return $r ?: null;
    } catch (Throwable $e) {
        return null; // tables not created yet
    }
}

/** When the person's paid time runs out (renewals start after it), or null. */
function wgMemPaidUntil(PDO $pdo, string $userId): ?string
{
    try {
        $st = $pdo->prepare("SELECT MAX(ends_at) FROM memberships WHERE user_id = ? AND status = 'active' AND ends_at > ?");
        $st->execute([$userId, wgMemNow()]);
        $v = $st->fetchColumn();
        return $v ? (string)$v : null;
    } catch (Throwable $e) {
        return null;
    }
}

/**
 * The signed-in visitor from a WOW GOA login token (same signature as api.php verifyAuthToken), or null.
 * Usable without api.php.
 */
function wgMemTokenUser(string $token): ?array
{
    if (!defined('AUTH_SECRET') && is_file(__DIR__ . '/config.php')) { try { require_once __DIR__ . '/config.php'; } catch (Throwable $e) { return null; } }
    $secret = (defined('AUTH_SECRET') && is_string(AUTH_SECRET) && strlen(AUTH_SECRET) >= 32) ? AUTH_SECRET : null;
    if ($secret === null || $token === '' || strlen($token) > 4096) return null;
    $parts = explode('.', $token);
    if (count($parts) !== 2) return null;
    [$b64, $sig] = $parts;
    if (!preg_match('/^[A-Za-z0-9_-]+$/', $b64) || !preg_match('/^[0-9a-f]{64}$/', $sig)) return null;
    if (!hash_equals(hash_hmac('sha256', $b64, $secret), $sig)) return null;
    $pad = strlen($b64) % 4;
    $json = base64_decode(strtr($b64 . ($pad ? str_repeat('=', 4 - $pad) : ''), '-_', '+/'));
    $p = json_decode((string)$json, true);
    if (!is_array($p) || empty($p['id']) || empty($p['role']) || !isset($p['exp'])) return null;
    $exp = (int)$p['exp'];
    if ($exp < time() || $exp > time() + 86400 * 8) return null;
    return $p;
}
