<?php
/**
 * birthday_core.php — WOW GOA birthday wishes (used by cron_birthday.php and api.php).
 *
 * - Email: really sent through the site's mail settings (MailerService.php / backend/.env SMTP_*), free.
 * - WhatsApp: staff press a button; WhatsApp opens with the message ready (wa.me link), staff press send.
 * - SMS: not connected (needs a paid provider), so it is never marked as sent.
 * Every attempt is written to birthday_message_logs with its real result: Sent, Failed, No email, WhatsApp opened.
 */
require_once __DIR__ . '/MailerService.php';

/** The plain-text wish for a loyalty tier (also used for WhatsApp). */
function wgBdayMessage(string $tier, string $name): string
{
    if ($tier === 'Platinum') return "🎉 Happy Birthday, $name! 🎂💎\n\nWishing you an incredible year ahead from WOW GOA! ❤️\n\nAs our Platinum Member, you have an exclusive VIP birthday offer waiting for you. 🌴✨\n\nEnjoy your special day!";
    if ($tier === 'Gold') return "🎉 Happy Birthday, $name! 🎂\n\nWOW GOA wishes you an amazing year ahead! ❤️\n\nAs our Gold Member, enjoy your special birthday offer on your next booking. 🌴✨\n\nThank you for being a valued WOW GOA customer!";
    if ($tier === 'Silver') return "🎉 Happy Birthday, $name! 🎂\n\nWarm wishes from WOW GOA! ❤️\n\nEnjoy a special birthday offer on your next booking.\n\nThank you for choosing WOW GOA! 🌴";
    return "🎉 Happy Birthday, $name!\n\nWishing you a wonderful birthday from WOW GOA! 🎂\n\nHave an amazing year ahead. 🌴";
}

/** The tier's offer set by the team (Customer Management > Birthday offers), or null. */
function wgBdayOffer(PDO $pdo, string $tier): ?array
{
    try {
        $st = $pdo->prepare('SELECT title, discount_amount, discount_percent FROM birthday_offers WHERE tier = ?');
        $st->execute([$tier]);
        $r = $st->fetch(PDO::FETCH_ASSOC);
        if ($r && ((int)$r['discount_amount'] > 0 || (int)$r['discount_percent'] > 0)) return $r;
    } catch (Throwable $e) {}
    return null;
}

/** WhatsApp link that opens a chat with the message typed in (10-digit numbers get +91). */
function wgBdayWhatsAppLink(string $phone, string $msg): string
{
    $d = preg_replace('/\D/', '', $phone);
    if (strlen($d) === 10) $d = '91' . $d;
    return 'https://wa.me/' . $d . '?text=' . rawurlencode($msg);
}

/** The birthday email (HTML), in WOW GOA colours. */
function wgBdayEmailHtml(string $tier, string $name, ?array $offer): string
{
    $h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
    $lines = [
        'Platinum' => 'As our <b>Platinum Member</b>, an exclusive VIP birthday offer is waiting for you.',
        'Gold' => 'As our <b>Gold Member</b>, enjoy a special birthday offer on your next booking.',
        'Silver' => 'Enjoy a special birthday offer on your next booking.',
    ];
    $tierLine = $lines[$tier] ?? 'Have an amazing year ahead, full of sunshine and good trips.';
    $offerBox = '';
    if ($offer && $tier !== 'Bronze') {
        $what = (int)$offer['discount_percent'] > 0 ? (int)$offer['discount_percent'] . '% off' : '₹' . number_format((int)$offer['discount_amount']) . ' off';
        $offerBox = '<tr><td style="padding:0 32px 8px"><div style="background:#FFF6E0;border:2px dashed #F5A300;border-radius:14px;padding:16px;text-align:center">'
            . '<div style="font-size:13px;color:#7a5600;letter-spacing:1px;text-transform:uppercase">Your birthday gift</div>'
            . '<div style="font-size:24px;font-weight:800;color:#033E47;margin-top:4px">' . $h($what) . '</div>'
            . '<div style="font-size:13px;color:#555;margin-top:4px">' . $h($offer['title']) . ' · on your next WOW GOA booking</div></div></td></tr>';
    }
    return '<!DOCTYPE html><html><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif">'
        . '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f1ea;padding:24px 0"><tr><td align="center">'
        . '<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:18px;overflow:hidden">'
        . '<tr><td style="background:#033E47;padding:20px;text-align:center"><img src="https://wowgoa.in/wowgoa-logo-dark.png" alt="WowGoa.in" width="170" style="display:inline-block;max-width:170px"></td></tr>'
        . '<tr><td style="padding:30px 32px 6px;text-align:center"><div style="font-size:46px;line-height:1">🎂</div>'
        . '<h1 style="margin:12px 0 6px;font-size:26px;color:#E8283A">Happy Birthday, ' . $h($name) . '!</h1>'
        . '<p style="margin:0;font-size:16px;color:#333;line-height:1.55">Wishing you a wonderful birthday from all of us at <b>WOW GOA</b>. ❤️</p>'
        . '<p style="margin:10px 0 18px;font-size:15px;color:#555;line-height:1.55">' . $tierLine . '</p></td></tr>'
        . $offerBox
        . '<tr><td style="padding:12px 32px 28px;text-align:center"><a href="https://wowgoa.in" style="display:inline-block;background:#E8283A;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:30px;font-size:15px">Plan your next Goa trip 🌴</a></td></tr>'
        . '<tr><td style="background:#faf7f0;padding:14px 32px;text-align:center;font-size:12px;color:#888">WOW GOA · Self-Drive Holidays · +91 76765 73476 · support@wowgoa.in</td></tr>'
        . '</table></td></tr></table></body></html>';
}

/** Write (or update) this year's log row for one customer and channel. */
function wgBdayLog(PDO $pdo, array $c, string $channel, string $status, string $msg): void
{
    $year = (int)date('Y');
    $now = date('Y-m-d H:i:s');
    try {
        $st = $pdo->prepare('SELECT id FROM birthday_message_logs WHERE customer_id = ? AND birthday_year = ? AND channel = ?');
        $st->execute([$c['customer_id'], $year, $channel]);
        $id = $st->fetchColumn();
        if ($id) {
            $pdo->prepare('UPDATE birthday_message_logs SET status = ?, message_text = ?, sent_at = ?, email = ?, highest_tier = ? WHERE id = ?')
                ->execute([$status, $msg, $now, $c['email'], $c['tier'], $id]);
        } else {
            $pdo->prepare('INSERT INTO birthday_message_logs (id, customer_id, customer_name, phone, email, birthday_year, birthday_date, highest_tier, message_text, channel, status, sent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute(['bday_' . bin2hex(random_bytes(6)), $c['customer_id'], $c['name'], $c['phone'], $c['email'], $year, date('Y-m-d'), $c['tier'], $msg, $channel, $status, $now, $now]);
        }
    } catch (Throwable $e) {
        error_log('birthday log: ' . $e->getMessage());
    }
}

/** Was this year's email already sent (or found impossible: no email) for this customer? */
function wgBdayEmailDone(PDO $pdo, string $customerId, string $phone): bool
{
    try {
        $st = $pdo->prepare("SELECT 1 FROM birthday_message_logs WHERE (customer_id = ? OR phone = ?) AND birthday_year = ? AND channel = 'EMAIL' AND status IN ('Sent', 'No email') LIMIT 1");
        $st->execute([$customerId, $phone, (int)date('Y')]);
        return (bool)$st->fetchColumn();
    } catch (Throwable $e) {
        return false;
    }
}

/**
 * Send the birthday email to one customer and log the real result.
 * $c = [customer_id, name, phone, email, tier]. Returns ['status' => 'Sent'|'Failed'|'No email', 'error' => ...].
 */
function wgBdaySendEmail(PDO $pdo, array $c): array
{
    $c['name'] = trim((string)($c['name'] ?? '')) ?: 'Valued Customer';
    $c['tier'] = in_array($c['tier'] ?? '', ['Bronze', 'Silver', 'Gold', 'Platinum'], true) ? $c['tier'] : 'Bronze';
    $c['email'] = strtolower(trim((string)($c['email'] ?? '')));
    $msg = wgBdayMessage($c['tier'], $c['name']);
    if (!filter_var($c['email'], FILTER_VALIDATE_EMAIL)) {
        wgBdayLog($pdo, $c, 'EMAIL', 'No email', $msg);
        return ['status' => 'No email', 'error' => 'No email address saved for this customer.'];
    }
    if (!smtpIsConfigured()) {
        wgBdayLog($pdo, $c, 'EMAIL', 'Failed', $msg);
        return ['status' => 'Failed', 'error' => 'Email is not set up on this server (SMTP settings in backend/.env).'];
    }
    $res = sendSmtpEmail($c['email'], '🎂 Happy Birthday, ' . $c['name'] . '! From WOW GOA',
        wgBdayEmailHtml($c['tier'], $c['name'], wgBdayOffer($pdo, $c['tier'])), $msg);
    $ok = !empty($res['success']);
    wgBdayLog($pdo, $c, 'EMAIL', $ok ? 'Sent' : 'Failed', $msg);
    return ['status' => $ok ? 'Sent' : 'Failed', 'error' => $ok ? null : (string)($res['error'] ?? 'Could not send the email.')];
}

/** Month-day ('MM-DD') of a date of birth written in any common way, or false. */
function wgBdayMonthDay($dob)
{
    $clean = trim((string)$dob);
    if ($clean === '') return false;
    if (preg_match('/^(\d{4})[-\/\.](\d{1,2})[-\/\.](\d{1,2})/', $clean, $m)) {
        [$mo, $d] = [(int)$m[2], (int)$m[3]];
        return ($mo >= 1 && $mo <= 12 && $d >= 1 && $d <= 31) ? sprintf('%02d-%02d', $mo, $d) : false;
    }
    if (preg_match('/^(\d{1,2})[-\/\.](\d{1,2})[-\/\.](\d{4})/', $clean, $m)) {
        [$a, $b] = [(int)$m[1], (int)$m[2]];
        if ($a <= 31 && $b <= 12) return sprintf('%02d-%02d', $b, $a);   // DD-MM-YYYY (Indian order first)
        if ($a <= 12 && $b <= 31) return sprintf('%02d-%02d', $a, $b);
        return false;
    }
    $t = strtotime($clean);
    return ($t !== false && $t > 0) ? date('m-d', $t) : false;
}

/** Today's birthday customers (accounts and bookings), one per phone number, with their loyalty tier. */
function wgBdayToday(PDO $pdo): array
{
    $rows = [];
    try { $rows = $pdo->query("SELECT id, name, phone, email, date_of_birth FROM users WHERE date_of_birth IS NOT NULL AND date_of_birth != ''")->fetchAll(PDO::FETCH_ASSOC); } catch (Throwable $e) {}
    try { $rows = array_merge($rows, $pdo->query("SELECT DISTINCT NULL AS id, name, phone, email, date_of_birth FROM bookings WHERE date_of_birth IS NOT NULL AND date_of_birth != ''")->fetchAll(PDO::FETCH_ASSOC)); } catch (Throwable $e) {}
    $today = date('m-d');
    $out = [];
    foreach ($rows as $u) {
        $phone = preg_replace('/\D/', '', (string)($u['phone'] ?? ''));
        if ($phone === '' || isset($out[$phone]) || wgBdayMonthDay($u['date_of_birth'] ?? '') !== $today) continue;
        $last10 = substr($phone, -10);
        $done = 0;
        try {
            $st = $pdo->prepare("SELECT COUNT(*) FROM bookings WHERE phone LIKE ? AND LOWER(status) = 'completed'");
            $st->execute(['%' . $last10]);
            $done = (int)$st->fetchColumn();
        } catch (Throwable $e) {}
        $tier = $done >= 10 ? 'Platinum' : ($done >= 7 ? 'Gold' : ($done >= 4 ? 'Silver' : 'Bronze'));
        $out[$phone] = ['customer_id' => !empty($u['id']) ? (string)$u['id'] : 'c_' . $phone, 'name' => trim((string)($u['name'] ?? '')) ?: 'Valued Customer',
            'phone' => $phone, 'email' => (string)($u['email'] ?? ''), 'tier' => $tier];
    }
    // a customer with an account and bookings: use the email found on any of their rows
    foreach ($rows as $u) {
        $phone = preg_replace('/\D/', '', (string)($u['phone'] ?? ''));
        if (isset($out[$phone]) && $out[$phone]['email'] === '' && !empty($u['email'])) $out[$phone]['email'] = (string)$u['email'];
    }
    return array_values($out);
}

/** The daily job: email everyone whose birthday is today (once a year each). */
function wgBdayRun(PDO $pdo): array
{
    $sent = 0; $failed = 0; $noEmail = 0; $skipped = 0; $logs = [];
    $list = wgBdayToday($pdo);
    foreach ($list as $c) {
        if (wgBdayEmailDone($pdo, $c['customer_id'], $c['phone'])) { $skipped++; continue; }
        $r = wgBdaySendEmail($pdo, $c);
        if ($r['status'] === 'Sent') $sent++; elseif ($r['status'] === 'No email') $noEmail++; else $failed++;
        $logs[] = ['customer_name' => $c['name'], 'phone' => $c['phone'], 'highest_tier' => $c['tier'], 'status' => $r['status'], 'error' => $r['error']];
    }
    if ($sent + $failed + $noEmail > 0) {
        try {
            $pdo->prepare('INSERT INTO notifications (id, recipient_id, recipient_role, title, message, type, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
                ->execute(['notif_bday_' . bin2hex(random_bytes(6)), 'admin', 'admin', '🎂 Birthday emails',
                    "Birthday emails today: $sent sent, $failed failed, $noEmail without an email address (use the WhatsApp button for them).", 'birthday', date('Y-m-d H:i:s')]);
        } catch (Throwable $e) {}
    }
    $msg = count($list) === 0 ? 'No customer birthdays today (' . date('d/m/Y') . ').'
        : "Birthday emails: $sent sent, $failed failed, $noEmail without an email address, $skipped already done today.";
    return ['success' => true, 'date' => date('Y-m-d'), 'eligible_count' => count($list), 'sent_count' => $sent, 'failed_count' => $failed,
        'no_email_count' => $noEmail, 'skipped_duplicate_count' => $skipped, 'message' => $msg, 'logs' => $logs];
}
