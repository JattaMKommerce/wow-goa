<?php
/**
 * WOW GOA Central CRM, part 2: quotations and lost-business analysis (V3.0 roadmap step 4).
 *
 * Quotations
 *   - Made from a lead: lines (description, quantity, price), discount, GST %, valid-until date,
 *     travel dates, people, inclusions and terms. Totals are always worked out here, never trusted
 *     from the screen.
 *   - draft -> sent -> accepted | rejected. Only a draft can be edited. A sent quote is changed by
 *     "Revise", which makes a new draft version (the old one stays, marked "revised").
 *     A sent quote past its valid-until date shows as expired and cannot be accepted; revise it.
 *   - Sending moves the lead to "Quote sent" (if it was earlier in the pipeline) and every step is
 *     written to the lead's history. Accepting does NOT mark the lead won: that still needs the real
 *     booking (Won / booked), so revenue is only ever counted from bookings.
 *   - Who: Sales Executive on their own leads, Sales Head on their department's leads, Admin on all.
 *
 * Lost-business analysis (sales_lost_analysis)
 *   - Sales leads (not service requests) closed in a period: won, lost, win rate; lost leads by
 *     reason, source, service and executive; how many were lost after a quote was sent and the value
 *     of those quotes; rejected quotes by reason.
 *   - Same scope: executive = own leads, head = department, Admin = all (or one department).
 *
 * Loaded by sales_actions.php; never opened by URL (.htaccess).
 */

const WG_QUOTE_OPEN_STAGES = ['new', 'assigned', 'contacted', 'interested'];
const WG_QUOTE_DEFAULT_TERMS = "Prices are in Indian rupees and include the GST shown.\nThe booking is confirmed only after payment is received and verified.\nCancellation and refund follow the policy of each hotel or service, shared at booking.\nRates and availability are confirmed only at the time of booking.";

function salesQuotesAction(PDO $pdo, string $action, array $actor, array $scope, array $payload): bool {
    $quoteActions = ['sales_quote_save', 'sales_quote_send', 'sales_quote_decide', 'sales_quote_revise', 'sales_quote_list', 'sales_quote_get'];
    if (in_array($action, $quoteActions, true) && !salesTableExists($pdo, 'sales_quotes')) {
        salesFail('Quotations are not set up on this server yet. Run backend/sales_migrate.php --apply from the command line.', 503);
    }
    switch ($action) {
        case 'sales_quote_save': salesActQuoteSave($pdo, $actor, $scope, $payload); return true;
        case 'sales_quote_send': salesActQuoteSend($pdo, $actor, $scope, $payload); return true;
        case 'sales_quote_decide': salesActQuoteDecide($pdo, $actor, $scope, $payload); return true;
        case 'sales_quote_revise': salesActQuoteRevise($pdo, $actor, $scope, $payload); return true;
        case 'sales_quote_list': salesActQuoteList($pdo, $actor, $scope, $payload); return true;
        case 'sales_quote_get': salesActQuoteGet($pdo, $actor, $scope, $payload); return true;
        case 'sales_lost_analysis': salesActLostAnalysis($pdo, $actor, $scope, $payload); return true;
    }
    return false;
}

// salesIstToday() comes from sales_pipeline.php (India date).

/** A quote's status as shown: a sent quote past its date is "expired". */
function salesQuoteShownStatus(array $q): string {
    if ($q['status'] === 'sent' && !empty($q['valid_until']) && $q['valid_until'] < salesIstToday()) return 'expired';
    return (string)$q['status'];
}

function salesQuotePublic(array $q, array $names = []): array {
    $items = json_decode((string)($q['items_json'] ?? '[]'), true);
    return [
        'id' => $q['id'], 'quote_no' => $q['quote_no'], 'lead_id' => $q['lead_id'], 'version' => (int)$q['version'], 'revision_of' => $q['revision_of'],
        'status' => salesQuoteShownStatus($q), 'title' => (string)$q['title'],
        'customer_name' => (string)$q['customer_name'], 'customer_phone' => (string)$q['customer_phone'], 'customer_email' => (string)$q['customer_email'],
        'travel_from' => $q['travel_from'], 'travel_to' => $q['travel_to'], 'adults' => (int)$q['adults'], 'children' => (int)$q['children'],
        'items' => is_array($items) ? $items : [], 'subtotal' => (float)$q['subtotal'], 'discount' => (float)$q['discount'],
        'tax_percent' => (float)$q['tax_percent'], 'tax_amount' => (float)$q['tax_amount'], 'total' => (float)$q['total'],
        'valid_until' => $q['valid_until'], 'notes' => (string)$q['notes'], 'terms' => (string)$q['terms'],
        'created_by' => $q['created_by'], 'created_by_name' => $names[(string)$q['created_by']] ?? '',
        'sent_at' => $q['sent_at'], 'decided_at' => $q['decided_at'], 'reject_reason' => (string)$q['reject_reason'],
        'created_at' => $q['created_at'], 'updated_at' => $q['updated_at'],
    ];
}

function salesQuoteNames(PDO $pdo, array $ids): array {
    $ids = array_values(array_unique(array_filter(array_map('strval', $ids))));
    if (!$ids) return [];
    $st = $pdo->prepare('SELECT id, name, username FROM users WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')');
    $st->execute($ids);
    $out = [];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) $out[(string)$u['id']] = (string)($u['name'] ?: $u['username']);
    return $out;
}

/** Load a quote and check the caller may work on its lead (same rule as the lead itself). */
function salesLoadQuoteFor(PDO $pdo, array $actor, array $scope, string $id): array {
    $st = $pdo->prepare('SELECT * FROM sales_quotes WHERE id = ? LIMIT 1');
    $st->execute([$id]);
    $q = $st->fetch(PDO::FETCH_ASSOC);
    if (!$q) salesFail('Quote not found.', 404);
    if (!$scope['all'] && $q['department_id'] !== $scope['department_id']) salesFail('Quote not found.', 404);
    $lead = salesLoadLeadFor($pdo, $actor, $scope, (string)$q['lead_id']); // refuses another executive's lead
    return [$q, $lead];
}

function salesQuoteMoney($v, string $label, float $max = 10000000): float {
    if ($v === null || $v === '') return 0.0;
    if (!is_numeric($v)) salesFail("$label must be a number.");
    $f = round((float)$v, 2);
    if ($f < 0 || $f > $max) salesFail("$label must be between 0 and " . number_format($max) . '.');
    return $f;
}

function salesQuoteDate($v, string $label): ?string {
    $v = trim((string)$v);
    if ($v === '') return null;
    $d = DateTimeImmutable::createFromFormat('!Y-m-d', $v);
    if (!$d || $d->format('Y-m-d') !== $v) salesFail("$label is not a valid date.");
    return $v;
}

/** Clean the lines and work out the totals. */
function salesQuoteCompute(array $p): array {
    $raw = $p['items'] ?? [];
    if (!is_array($raw)) salesFail('Quote lines are missing.');
    $items = [];
    foreach ($raw as $it) {
        if (!is_array($it)) continue;
        $desc = salesText($it['description'] ?? '', 200);
        $qty = $it['qty'] ?? 1;
        $price = $it['unit_price'] ?? 0;
        if ($desc === '' && (float)$price == 0.0) continue; // empty line
        if ($desc === '') salesFail('Every priced line needs a description.');
        if (!is_numeric($qty) || (float)$qty <= 0 || (float)$qty > 999) salesFail('Quantity must be between 1 and 999.');
        $qty = round((float)$qty, 2);
        $price = salesQuoteMoney($price, 'Price');
        $items[] = ['description' => $desc, 'qty' => $qty, 'unit_price' => $price, 'amount' => round($qty * $price, 2)];
    }
    if (!$items) salesFail('Add at least one line with a description and price.');
    if (count($items) > 30) salesFail('A quote can have at most 30 lines.');
    $subtotal = round(array_sum(array_column($items, 'amount')), 2);
    $discount = salesQuoteMoney($p['discount'] ?? 0, 'Discount');
    if ($discount > $subtotal) salesFail('Discount cannot be more than the subtotal.');
    $tax = salesQuoteMoney($p['tax_percent'] ?? 0, 'GST %', 28);
    $taxAmount = round(($subtotal - $discount) * $tax / 100, 2);
    return ['items' => $items, 'subtotal' => $subtotal, 'discount' => $discount, 'tax_percent' => $tax, 'tax_amount' => $taxAmount,
            'total' => round($subtotal - $discount + $taxAmount, 2)];
}

/** sales_quote_save: create a draft from a lead (lead_id) or edit a draft (id). */
function salesActQuoteSave(PDO $pdo, array $actor, array $scope, array $p): void {
    $id = trim((string)($p['id'] ?? ''));
    if ($id !== '') {
        [$q, $lead] = salesLoadQuoteFor($pdo, $actor, $scope, $id);
        if ($q['status'] !== 'draft') salesFail('Only a draft can be edited. Use Revise to change a sent quote.', 409);
    } else {
        $lead = salesLoadLeadFor($pdo, $actor, $scope, trim((string)($p['lead_id'] ?? '')));
        if (($lead['sales_lead_type'] ?? '') === 'service') salesFail('Quotes are for sales leads, not customer service requests.');
        if (in_array($lead['sales_stage'], ['won', 'lost'], true)) salesFail('This lead is closed. Reopen it before making a quote.', 409);
        $q = null;
    }
    $c = salesQuoteCompute($p);
    $today = salesIstToday();
    $valid = salesQuoteDate($p['valid_until'] ?? '', 'Valid until') ?? (new DateTimeImmutable($today))->modify('+7 days')->format('Y-m-d');
    if ($valid < $today) salesFail('Valid until cannot be in the past.');
    if ($valid > (new DateTimeImmutable($today))->modify('+180 days')->format('Y-m-d')) salesFail('Valid until can be at most 180 days ahead.');
    $from = salesQuoteDate($p['travel_from'] ?? '', 'Travel from');
    $to = salesQuoteDate($p['travel_to'] ?? '', 'Travel to');
    if ($from && $to && $to < $from) salesFail('Travel "to" date is before the "from" date.');
    $adults = (int)($p['adults'] ?? 0); $children = (int)($p['children'] ?? 0);
    if ($adults < 0 || $adults > 500 || $children < 0 || $children > 500) salesFail('Number of people must be between 0 and 500.');
    $email = salesText($p['customer_email'] ?? ($q['customer_email'] ?? $lead['email'] ?? ''), 150);
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) salesFail('Customer email is not valid.');
    $fields = [
        'title' => salesText($p['title'] ?? '', 150) ?: ('Goa trip for ' . ($lead['name'] ?: 'you')),
        'customer_name' => salesText($p['customer_name'] ?? ($q['customer_name'] ?? $lead['name'] ?? ''), 120),
        'customer_phone' => salesText($q['customer_phone'] ?? $lead['phone'] ?? '', 20),
        'customer_email' => $email,
        'travel_from' => $from, 'travel_to' => $to, 'adults' => $adults, 'children' => $children,
        'items_json' => json_encode($c['items'], JSON_UNESCAPED_UNICODE),
        'subtotal' => $c['subtotal'], 'discount' => $c['discount'], 'tax_percent' => $c['tax_percent'], 'tax_amount' => $c['tax_amount'], 'total' => $c['total'],
        'valid_until' => $valid,
        'notes' => salesQuoteLongText($p['notes'] ?? '', 2000),
        'terms' => trim((string)($p['terms'] ?? '')) !== '' ? salesQuoteLongText($p['terms'], 2000) : WG_QUOTE_DEFAULT_TERMS,
        'updated_at' => salesNow(),
    ];
    if ($q) {
        $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($fields)));
        $pdo->prepare("UPDATE sales_quotes SET $sets WHERE id = ? AND status = 'draft'")->execute(array_merge(array_values($fields), [$q['id']]));
        $qid = $q['id'];
    } else {
        $qid = salesNewId('quo');
        $fields += ['id' => $qid, 'quote_no' => 'WG-Q' . gmdate('ymd') . '-' . strtoupper(bin2hex(random_bytes(2))), 'lead_id' => $lead['id'],
            'department_id' => $lead['sales_department_id'], 'created_by' => (string)$actor['id'], 'version' => 1, 'status' => 'draft', 'created_at' => salesNow()];
        $cols = array_keys($fields);
        $pdo->prepare('INSERT INTO sales_quotes (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')')->execute(array_values($fields));
        salesLog($pdo, $lead['id'], $lead['sales_department_id'], (string)$actor['id'], 'quote', 'draft', 'Quote ' . $fields['quote_no'] . ' drafted: ' . salesMoneyText($c['total']));
    }
    salesQuoteRespond($pdo, $qid);
}

/** Multi-line text (inclusions, terms): keeps line breaks, drops control characters. */
function salesQuoteLongText($v, int $max): string {
    $s = str_replace(["\r\n", "\r"], "\n", (string)$v);
    $s = preg_replace('/[^\P{C}\n]/u', '', $s) ?? '';
    $s = trim(preg_replace("/\n{3,}/", "\n\n", $s));
    return function_exists('mb_substr') ? mb_substr($s, 0, $max) : substr($s, 0, $max);
}

function salesMoneyText(float $v): string {
    return 'Rs ' . number_format($v, 0);
}

function salesQuoteRespond(PDO $pdo, string $id): void {
    $st = $pdo->prepare('SELECT * FROM sales_quotes WHERE id = ?');
    $st->execute([$id]);
    $q = $st->fetch(PDO::FETCH_ASSOC);
    salesJson(['success' => true, 'quote' => salesQuotePublic($q, salesQuoteNames($pdo, [$q['created_by']]))]);
}

/** sales_quote_send: draft -> sent; the lead moves to "Quote sent" if it was earlier in the pipeline. */
function salesActQuoteSend(PDO $pdo, array $actor, array $scope, array $p): void {
    [$q, $lead] = salesLoadQuoteFor($pdo, $actor, $scope, trim((string)($p['id'] ?? '')));
    if ($q['status'] !== 'draft') salesFail('This quote was already sent.', 409);
    if (in_array($lead['sales_stage'], ['won', 'lost'], true)) salesFail('This lead is closed. Reopen it before sending a quote.', 409);
    if ($q['valid_until'] < salesIstToday()) salesFail('The valid-until date has passed. Edit the quote first.', 409);
    $pdo->beginTransaction();
    try {
        $pdo->prepare("UPDATE sales_quotes SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'")->execute([salesNow(), salesNow(), $q['id']]);
        $extra = [];
        if (in_array($lead['sales_stage'], WG_QUOTE_OPEN_STAGES, true)) $extra['sales_stage'] = 'quote_sent';
        if (empty($lead['sales_first_response_at'])) $extra['sales_first_response_at'] = salesNow();
        salesTouchLead($pdo, $lead['id'], $extra);
        salesLog($pdo, $lead['id'], $lead['sales_department_id'], (string)$actor['id'], 'quote', 'sent',
            'Quote ' . $q['quote_no'] . ($q['version'] > 1 ? ' v' . $q['version'] : '') . ' sent: ' . salesMoneyText((float)$q['total']) . ', valid until ' . $q['valid_until']);
        $pdo->commit();
    } catch (Throwable $e) { $pdo->rollBack(); throw $e; }
    salesQuoteRespond($pdo, $q['id']);
}

/** sales_quote_decide: the customer accepted or rejected a sent quote. */
function salesActQuoteDecide(PDO $pdo, array $actor, array $scope, array $p): void {
    [$q, $lead] = salesLoadQuoteFor($pdo, $actor, $scope, trim((string)($p['id'] ?? '')));
    $decision = (string)($p['decision'] ?? '');
    if (!in_array($decision, ['accepted', 'rejected'], true)) salesFail('Choose accepted or rejected.');
    if ($q['status'] !== 'sent') salesFail('Only a sent quote can be accepted or rejected.', 409);
    if ($decision === 'accepted' && salesQuoteShownStatus($q) === 'expired') salesFail('This quote has expired. Revise it with a new date first.', 409);
    $reason = salesText($p['reason'] ?? '', 255);
    if ($decision === 'rejected' && $reason === '') salesFail('Give the reason the customer said no.');
    $pdo->prepare('UPDATE sales_quotes SET status = ?, decided_at = ?, decided_by = ?, reject_reason = ?, updated_at = ? WHERE id = ? AND status = ?')
        ->execute([$decision, salesNow(), (string)$actor['id'], $decision === 'rejected' ? $reason : null, salesNow(), $q['id'], 'sent']);
    salesTouchLead($pdo, $lead['id']);
    salesLog($pdo, $lead['id'], $lead['sales_department_id'], (string)$actor['id'], 'quote', $decision,
        'Quote ' . $q['quote_no'] . ' ' . $decision . ($reason !== '' ? ': ' . $reason : '') . ($decision === 'accepted' ? '. Link the booking (Won / booked) when it is paid.' : ''));
    salesQuoteRespond($pdo, $q['id']);
}

/** sales_quote_revise: copy a sent / expired / rejected quote into a new draft version. */
function salesActQuoteRevise(PDO $pdo, array $actor, array $scope, array $p): void {
    [$q, $lead] = salesLoadQuoteFor($pdo, $actor, $scope, trim((string)($p['id'] ?? '')));
    if (!in_array($q['status'], ['sent', 'rejected'], true)) salesFail('Only a sent or rejected quote can be revised.', 409);
    if (in_array($lead['sales_stage'], ['won', 'lost'], true)) salesFail('This lead is closed. Reopen it before revising.', 409);
    $st = $pdo->prepare("SELECT COUNT(*) FROM sales_quotes WHERE revision_of = ? AND status = 'draft'");
    $st->execute([$q['id']]);
    if ((int)$st->fetchColumn() > 0) salesFail('A draft revision of this quote already exists.', 409);
    $today = salesIstToday();
    $copy = $q;
    $copy['id'] = salesNewId('quo');
    $copy['version'] = (int)$q['version'] + 1;
    $copy['revision_of'] = $q['id'];
    $copy['status'] = 'draft';
    $copy['created_by'] = (string)$actor['id'];
    $copy['valid_until'] = max((string)$q['valid_until'], (new DateTimeImmutable($today))->modify('+7 days')->format('Y-m-d'));
    foreach (['sent_at', 'decided_at', 'decided_by', 'reject_reason'] as $k) $copy[$k] = null;
    $copy['created_at'] = $copy['updated_at'] = salesNow();
    $cols = array_keys($copy);
    $pdo->beginTransaction();
    try {
        $pdo->prepare('INSERT INTO sales_quotes (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')')->execute(array_values($copy));
        if ($q['status'] === 'sent') $pdo->prepare("UPDATE sales_quotes SET status = 'revised', updated_at = ? WHERE id = ?")->execute([salesNow(), $q['id']]);
        salesLog($pdo, $lead['id'], $lead['sales_department_id'], (string)$actor['id'], 'quote', 'revised', 'Quote ' . $q['quote_no'] . ' revised: version ' . $copy['version'] . ' drafted');
        $pdo->commit();
    } catch (Throwable $e) { $pdo->rollBack(); throw $e; }
    salesQuoteRespond($pdo, $copy['id']);
}

/** sales_quote_get */
function salesActQuoteGet(PDO $pdo, array $actor, array $scope, array $p): void {
    [$q] = salesLoadQuoteFor($pdo, $actor, $scope, trim((string)($p['id'] ?? '')));
    salesQuoteRespond($pdo, $q['id']);
}

/** sales_quote_list: lead_id (one lead's quotes) or the caller's quotes, with an optional status filter. */
function salesActQuoteList(PDO $pdo, array $actor, array $scope, array $p): void {
    $where = []; $args = [];
    $leadId = trim((string)($p['lead_id'] ?? ''));
    if ($leadId !== '') {
        salesLoadLeadFor($pdo, $actor, $scope, $leadId);
        $where[] = 'q.lead_id = ?'; $args[] = $leadId;
    } else {
        if (!$scope['all']) { $where[] = 'q.department_id = ?'; $args[] = $scope['department_id']; }
        elseif (trim((string)($p['department_id'] ?? '')) !== '') { $where[] = 'q.department_id = ?'; $args[] = trim((string)$p['department_id']); }
        if ($scope['self_only']) { $where[] = '(l.sales_owner_id = ? OR q.created_by = ?)'; $args[] = (string)$actor['id']; $args[] = (string)$actor['id']; }
    }
    $status = (string)($p['status'] ?? '');
    $today = salesIstToday();
    if ($status === 'expired') { $where[] = "q.status = 'sent' AND q.valid_until < ?"; $args[] = $today; }
    elseif ($status === 'sent') { $where[] = "q.status = 'sent' AND (q.valid_until IS NULL OR q.valid_until >= ?)"; $args[] = $today; }
    elseif (in_array($status, ['draft', 'accepted', 'rejected', 'revised'], true)) { $where[] = 'q.status = ?'; $args[] = $status; }
    elseif ($status !== '' && $status !== 'all') salesFail('Unknown status filter.');
    $sql = 'SELECT q.*, l.name AS lead_name, l.sales_stage AS lead_stage, l.sales_owner_id AS lead_owner FROM sales_quotes q JOIN leads l ON l.id = q.lead_id'
         . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY q.created_at DESC LIMIT 300';
    $st = $pdo->prepare($sql);
    $st->execute($args);
    $rows = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesQuoteNames($pdo, array_merge(array_column($rows, 'created_by'), array_column($rows, 'lead_owner')));
    $out = [];
    $sum = ['count' => 0, 'open_value' => 0.0, 'accepted_value' => 0.0];
    foreach ($rows as $r) {
        $pub = salesQuotePublic($r, $names);
        $pub['lead_name'] = (string)$r['lead_name'];
        $pub['lead_stage'] = (string)$r['lead_stage'];
        $pub['lead_owner_name'] = $names[(string)$r['lead_owner']] ?? '';
        unset($pub['items'], $pub['terms'], $pub['notes']);
        $out[] = $pub;
        $sum['count']++;
        if ($pub['status'] === 'sent') $sum['open_value'] += $pub['total'];
        if ($pub['status'] === 'accepted') $sum['accepted_value'] += $pub['total'];
    }
    $sum['open_value'] = round($sum['open_value'], 2); $sum['accepted_value'] = round($sum['accepted_value'], 2);
    salesJson(['success' => true, 'quotes' => $out, 'summary' => $sum]);
}

/** sales_lost_analysis: why business is lost, for a period (same period choices as Business Metrics). */
function salesActLostAnalysis(PDO $pdo, array $actor, array $scope, array $p): void {
    require_once __DIR__ . '/metrics.php';
    try { $period = metricsPeriod($p); } catch (InvalidArgumentException $e) { salesFail($e->getMessage()); }
    $from = metricsClock($period['start'], 'utc'); $to = metricsClock($period['end'], 'utc'); // sales_closed_at is UTC
    $where = ["l.sales_department_id IS NOT NULL", "(l.sales_lead_type IS NULL OR l.sales_lead_type <> 'service')", "l.sales_stage IN ('won','lost')",
              'l.sales_closed_at >= ?', 'l.sales_closed_at < ?'];
    $args = [$from, $to];
    if (!$scope['all']) { $where[] = 'l.sales_department_id = ?'; $args[] = $scope['department_id']; }
    elseif (trim((string)($p['department_id'] ?? '')) !== '') { $where[] = 'l.sales_department_id = ?'; $args[] = trim((string)$p['department_id']); }
    if ($scope['self_only']) { $where[] = 'l.sales_owner_id = ?'; $args[] = (string)$actor['id']; }
    $st = $pdo->prepare('SELECT l.id, l.source, l.service, l.sales_owner_id, l.sales_stage, l.sales_lost_reason FROM leads l WHERE ' . implode(' AND ', $where));
    $st->execute($args);
    $leads = $st->fetchAll(PDO::FETCH_ASSOC);

    // Latest quote sent per lead (any status after sending)
    $quoted = [];
    if ($leads && salesTableExists($pdo, 'sales_quotes')) {
        foreach (array_chunk(array_column($leads, 'id'), 400) as $chunk) {
            $qs = $pdo->prepare("SELECT lead_id, total, sent_at FROM sales_quotes WHERE sent_at IS NOT NULL AND lead_id IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')');
            $qs->execute($chunk);
            foreach ($qs->fetchAll(PDO::FETCH_ASSOC) as $q) {
                if (!isset($quoted[$q['lead_id']]) || $q['sent_at'] > $quoted[$q['lead_id']]['sent_at']) $quoted[$q['lead_id']] = $q;
            }
        }
    }
    $names = salesQuoteNames($pdo, array_column($leads, 'sales_owner_id'));
    $won = 0; $lost = 0; $lostQuoted = 0; $lostQuotedValue = 0.0;
    $by = ['reason' => [], 'source' => [], 'service' => [], 'executive' => []];
    $bump = function (string $dim, string $key, bool $isWon) use (&$by) {
        $b = $by[$dim][$key] ?? ['name' => $key, 'won' => 0, 'lost' => 0];
        $isWon ? $b['won']++ : $b['lost']++;
        $by[$dim][$key] = $b;
    };
    foreach ($leads as $l) {
        $isWon = $l['sales_stage'] === 'won';
        $isWon ? $won++ : $lost++;
        $bump('source', trim((string)$l['source']) ?: 'Not recorded', $isWon);
        $bump('service', trim((string)$l['service']) ?: 'Not recorded', $isWon);
        $bump('executive', $names[(string)$l['sales_owner_id']] ?? 'Not assigned', $isWon);
        if (!$isWon) {
            $bump('reason', trim((string)$l['sales_lost_reason']) ?: 'No reason given', false);
            if (isset($quoted[$l['id']])) { $lostQuoted++; $lostQuotedValue += (float)$quoted[$l['id']]['total']; }
        }
    }
    $finish = function (array $rows, bool $withRate) use ($lost): array {
        $out = [];
        foreach ($rows as $r) {
            $closed = $r['won'] + $r['lost'];
            $row = ['name' => $r['name'], 'lost' => $r['lost'], 'lost_share_pct' => $lost > 0 ? round($r['lost'] * 100 / $lost, 1) : 0.0];
            if ($withRate) $row += ['won' => $r['won'], 'win_rate_pct' => $closed > 0 ? round($r['won'] * 100 / $closed, 1) : null];
            $out[] = $row;
        }
        usort($out, fn($a, $b) => [$b['lost'], $a['name']] <=> [$a['lost'], $b['name']]);
        return $out;
    };

    // Rejected quotes in the period, by reason
    $rejected = [];
    if (salesTableExists($pdo, 'sales_quotes')) {
        $rw = ["q.status = 'rejected'", 'q.decided_at >= ?', 'q.decided_at < ?']; $ra = [$from, $to];
        if (!$scope['all']) { $rw[] = 'q.department_id = ?'; $ra[] = $scope['department_id']; }
        if ($scope['self_only']) { $rw[] = 'l.sales_owner_id = ?'; $ra[] = (string)$actor['id']; }
        $rs = $pdo->prepare('SELECT q.reject_reason, COUNT(*) n, SUM(q.total) v FROM sales_quotes q JOIN leads l ON l.id = q.lead_id WHERE ' . implode(' AND ', $rw) . ' GROUP BY q.reject_reason ORDER BY n DESC');
        $rs->execute($ra);
        foreach ($rs->fetchAll(PDO::FETCH_ASSOC) as $r) $rejected[] = ['reason' => (string)$r['reject_reason'], 'count' => (int)$r['n'], 'value' => round((float)$r['v'], 2)];
    }

    $closed = $won + $lost;
    salesJson(['success' => true,
        'period' => ['preset' => $period['preset'], 'label' => $period['label'], 'from' => $period['from'], 'to' => $period['to']],
        'scope' => $scope['all'] ? 'all' : ($scope['self_only'] ? 'mine' : 'department'),
        'totals' => ['closed' => $closed, 'won' => $won, 'lost' => $lost, 'win_rate_pct' => $closed > 0 ? round($won * 100 / $closed, 1) : null,
                     'lost_after_quote' => $lostQuoted, 'lost_before_quote' => $lost - $lostQuoted, 'lost_quote_value' => round($lostQuotedValue, 2)],
        'by_reason' => $finish($by['reason'], false),
        'by_source' => $finish($by['source'], true),
        'by_service' => $finish($by['service'], true),
        'by_executive' => $scope['self_only'] ? [] : $finish($by['executive'], true),
        'rejected_quotes' => $rejected,
    ]);
}
