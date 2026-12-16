<?php
/**
 * Online Sales Part 3: booking FULL INFO + supplier costs + vendor send status.
 *
 *   sales_booking_info          { booking_id }   full info of one online booking (same visibility as the list)
 *   sales_booking_cost_save     { booking_id, id?, vendor_id?, vendor_name?, service_type, amount, note? }  Admin / Super Admin
 *   sales_booking_cost_delete   { booking_id, id }                                                          Admin / Super Admin
 *   sales_booking_vendor_resend { booking_id }   send the booking to its vendor again                    Admin / Super Admin
 *
 * Who sees what (enforced here, 403):
 *   Super Admin / Admin: everything, and may edit supplier costs and resend to the vendor.
 *   Online Head: every online booking, costs and profit read-only.
 *   Executive (only while Online executives are ON): own bookings only, no supplier cost / profit.
 *
 * Money rules (brief): GBV = booking value. Received = verified payments only (a staff member or the system confirmed
 * them, or WOW GOA wallet credit from the wallet ledger) - never a customer screenshot or a value the browser sent.
 * Pending = GBV - Received; a cancelled booking has nothing pending. Profit = GBV - supplier cost, only when cost is entered.
 *
 * Built to grow: the response is made of named blocks, and the timeline is a list of event providers.
 * The after-booking steps (vendor confirms, voucher, trip status, feedback, cancellation / refund) and the Part 5
 * activity log are added later as one more provider (+ one more block), without changing what is here.
 */

require_once __DIR__ . '/sales_online.php';
require_once __DIR__ . '/booking_vendor_sends.php';

const WG_COST_SERVICE_TYPES = ['vehicle' => 'Vehicle', 'hotel' => 'Hotel', 'activity' => 'Activity', 'taxi' => 'Taxi', 'flight' => 'Flight',
                               'package' => 'Package', 'driver' => 'Driver', 'other' => 'Other'];
const WG_COST_MAX = 10000000;                 // one cost line: at most ₹1 crore
const WG_VENDOR_ROLES = ['vendor', 'hotel_vendor', 'flight_vendor', 'activity_vendor', 'taxi_vendor'];
const WG_RESEND_GAP_SECONDS = 60;             // "send again" at most once a minute per booking

function salesBookingInfoAction(PDO $pdo, string $action, array $actor, array $scope, array $p): bool {
    switch ($action) {
        case 'sales_booking_info': wgActBookingInfo($pdo, $actor, $scope, $p); return true;
        case 'sales_booking_cost_save': wgActBookingCostSave($pdo, $actor, $scope, $p); return true;
        case 'sales_booking_cost_delete': wgActBookingCostDelete($pdo, $actor, $scope, $p); return true;
        case 'sales_booking_vendor_resend': wgActBookingVendorResend($pdo, $actor, $scope, $p); return true;
        case 'sales_booking_note': wgActBookingNote($pdo, $actor, $scope, $p); return true;
    }
    return false;
}

// ---------------------------------------------------------------- access

/** [access, booking, rights] or a 403 / 404. */
function wgBookingOpen(PDO $pdo, array $actor, array $scope, array $p): array {
    $acc = wgOnlineBookingAccess($pdo, $actor, $scope);
    $b = wgOnlineLoadBooking($pdo, trim((string)($p['booking_id'] ?? '')));
    if ($acc['mode'] === 'exec' && (string)($b['handled_by_user_id'] ?? '') !== (string)$actor['id']) {
        salesFail('Forbidden: this booking is not assigned to you.', 403);
    }
    $admin = salesIsAdmin($actor);
    $can = ['see_costs' => $acc['mode'] !== 'exec', 'edit_costs' => $admin, 'resend_vendor' => $admin, 'add_note' => true];
    return [$acc, $b, $can];
}

function wgCostsReady(PDO $pdo): bool { return salesTableExists($pdo, 'booking_supplier_costs'); }

// ---------------------------------------------------------------- money

function wgIsCancelled(array $b): bool {
    return strtolower((string)($b['status'] ?? '')) === 'cancelled' || strtolower((string)($b['cancellation_status'] ?? '')) === 'cancelled';
}

/** Payments list, refunds, received / pending. Read-only, from what the booking and the wallet ledger record. */
function wgBookingMoney(PDO $pdo, array $b): array {
    $gbv = round((float)($b['total_amount'] ?? 0), 2);
    $payments = [];
    $verif = (string)($b['payment_verification_status'] ?? '');
    $verifiedBy = trim((string)($b['payment_verified_by'] ?? ''));
    $isHold = (int)($b['is_hold_booking'] ?? 0) === 1;
    $paid = $isHold ? (float)($b['hold_amount'] ?? 0) : (float)($b['amount_paid'] ?? 0);
    if ($paid > 0) {
        $verified = $verifiedBy !== '' && in_array($verif, ['Approved', 'Verified'], true);
        if ($verified) $state = 'Verified';
        elseif (in_array($verif, ['Pending Verification', 'Payment Verification'], true)) $state = trim((string)($b['payment_screenshot'] ?? '')) !== '' ? 'Screenshot only: waiting for a bank check' : 'Waiting for verification';
        elseif ($verif === 'Rejected') $state = 'Rejected';
        else $state = 'Recorded at booking: no bank or gateway record';
        $payments[] = [
            'kind' => $isHold ? 'advance' : 'customer', 'label' => $isHold ? 'Advance (hold) payment' : 'Customer payment',
            'at' => $verified ? ($b['payment_verified_at'] ?: $b['created_at']) : $b['created_at'], 'amount' => round($paid, 2),
            'mode' => (string)($b['payment_method'] ?? ''), 'reference' => trim((string)($b['payment_reference'] ?: ($b['customer_payment_utr'] ?? ''))) ?: null,
            'verified' => $verified, 'state' => $state,
        ];
    }
    $wallet = (float)($b['wallet_amount_used'] ?? 0);
    if ($wallet > 0) {
        $ref = null;
        try {
            $st = $pdo->prepare("SELECT id FROM customer_wallet_transactions WHERE booking_id = ? AND transaction_type = 'CASHBACK_USED' ORDER BY created_at LIMIT 1");
            $st->execute([$b['id']]);
            $ref = $st->fetchColumn() ?: null;
            $st->closeCursor();
        } catch (Throwable $e) {}
        $payments[] = ['kind' => 'wallet', 'label' => 'WOW GOA wallet credit', 'at' => $b['created_at'], 'amount' => round($wallet, 2),
                       'mode' => 'Wallet', 'reference' => $ref, 'verified' => true, 'state' => 'Verified (wallet ledger)'];
    }
    $received = 0.0;
    foreach ($payments as $x) if ($x['verified']) $received += $x['amount'];
    $received = round($received, 2);

    $cancelled = wgIsCancelled($b);
    $refunds = [];
    $refundDue = 0.0;
    if ($cancelled) {
        $refundDue = round((float)($b['cancellation_refund_amount'] ?? 0), 2);
        $refunds[] = [
            'at' => $b['cancellation_requested_at'] ?: null, 'amount' => $refundDue, 'state' => $refundDue > 0 ? 'Refund due' : 'No refund',
            'percent' => $b['cancellation_refund_percentage'] !== null && $b['cancellation_refund_percentage'] !== '' ? (float)$b['cancellation_refund_percentage'] : null,
            'rule' => $b['cancellation_rule_applied'] ?: null, 'reason' => $b['cancellation_reason'] ?: null,
            'note' => $refundDue > 0 ? 'Worked out when the booking was cancelled. There is no record yet that the refund was paid.' : null,
        ];
    }
    return [
        'gbv' => $gbv, 'currency' => 'INR', 'payments' => $payments, 'refunds' => $refunds, 'cancelled' => $cancelled,
        'received' => $received, 'refund_due' => $refundDue, 'kept' => round(max(0, $received - $refundDue), 2),
        'pending' => $cancelled ? 0.0 : round(max(0, $gbv - $received), 2),
        'remaining_due_at_checkin' => $isHold ? round((float)($b['remaining_due_amount'] ?? 0), 2) : null,
        'payment_status' => $b['payment_status'] ?? null,
    ];
}

// ---------------------------------------------------------------- supplier costs

function wgBookingCosts(PDO $pdo, array $b, float $gbv): array {
    $lines = [];
    if (wgCostsReady($pdo)) {
        $st = $pdo->prepare("SELECT * FROM booking_supplier_costs WHERE booking_id = ? ORDER BY created_at, id");
        $st->execute([$b['id']]);
        $lines = $st->fetchAll(PDO::FETCH_ASSOC);
    }
    $names = wgOnlineUserNames($pdo, array_merge(array_column($lines, 'created_by')));
    $total = 0.0;
    $out = [];
    foreach ($lines as $l) {
        $total += (float)$l['amount'];
        $out[] = ['id' => $l['id'], 'vendor_id' => $l['vendor_id'], 'vendor_name' => $l['vendor_name'] ?: ($l['vendor_id'] ?: 'Supplier'),
                  'service_type' => $l['service_type'], 'service_label' => WG_COST_SERVICE_TYPES[$l['service_type']] ?? $l['service_type'],
                  'amount' => round((float)$l['amount'], 2), 'note' => $l['note'],
                  'created_by' => $names[$l['created_by']] ?? $l['created_by'], 'created_at' => $l['created_at'], 'updated_at' => $l['updated_at']];
    }
    $entered = count($out) > 0;
    $profit = $entered ? round($gbv - $total, 2) : null;
    return ['ready' => wgCostsReady($pdo), 'lines' => $out, 'total' => round($total, 2), 'entered' => $entered,
            'profit' => $profit, 'profit_label' => $entered ? null : 'Cost not entered',
            'margin_percent' => ($entered && $gbv > 0) ? round($profit / $gbv * 100, 1) : null];
}

/** id + name of a vendor (vendors table or a vendor login), or null. */
function wgVendorLookup(PDO $pdo, string $id): ?array {
    if ($id === '') return null;
    $st = $pdo->prepare("SELECT id, name FROM vendors WHERE id = ? LIMIT 1");
    $st->execute([$id]);
    $v = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    $st = $pdo->prepare("SELECT id, name, username, role FROM users WHERE id = ? LIMIT 1");
    $st->execute([$id]);
    $u = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    if (!$v && !$u) return null;
    return ['id' => $id, 'name' => $v['name'] ?? ($u['name'] ?: $u['username']), 'has_login' => (bool)$u,
            'is_vendor' => $v || in_array(strtolower((string)($u['role'] ?? '')), WG_VENDOR_ROLES, true)];
}

function wgVendorOptions(PDO $pdo): array {
    $out = [];
    foreach ($pdo->query("SELECT id, name FROM vendors ORDER BY name LIMIT 500")->fetchAll(PDO::FETCH_ASSOC) as $v) $out[$v['id']] = ['id' => $v['id'], 'name' => $v['name'] ?: $v['id']];
    $in = implode(',', array_fill(0, count(WG_VENDOR_ROLES), '?'));
    $st = $pdo->prepare("SELECT id, name, username FROM users WHERE LOWER(role) IN ($in) AND LOWER(COALESCE(status, 'active')) = 'active' ORDER BY name LIMIT 500");
    $st->execute(WG_VENDOR_ROLES);
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) if (!isset($out[$u['id']])) $out[$u['id']] = ['id' => $u['id'], 'name' => $u['name'] ?: $u['username']];
    $list = array_values($out);
    usort($list, fn($a, $b) => strcasecmp((string)$a['name'], (string)$b['name']));
    return $list;
}

// ---------------------------------------------------------------- vendor send status

function wgBookingVendor(PDO $pdo, array $b): array {
    $vid = trim((string)($b['vendor_id'] ?? ''));
    $vendor = wgVendorLookup($pdo, $vid);
    $sends = [];
    if (wgVendorSendsReady($pdo)) {
        $st = $pdo->prepare("SELECT * FROM booking_vendor_sends WHERE booking_id = ? ORDER BY created_at, id");
        $st->execute([$b['id']]);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        $names = wgOnlineUserNames($pdo, array_column($rows, 'created_by'));
        foreach ($rows as $r) {
            $sends[] = ['at' => $r['created_at'], 'method' => $r['method'], 'status' => $r['status'], 'trigger' => $r['trigger_event'],
                        'error' => $r['error'], 'by' => $r['created_by'] ? ($names[$r['created_by']] ?? $r['created_by']) : null,
                        'vendor_id' => $r['vendor_id'], 'source' => 'log'];
        }
    }
    if (!$sends) { // bookings made before Part 3: the vendor's notifications are the only trace (they were sent automatically)
        $in = implode(',', array_fill(0, count(WG_VENDOR_ROLES), '?'));
        $st = $pdo->prepare("SELECT user_id, created_at FROM notifications WHERE reference_type = 'booking' AND reference_id = ? AND role IN ($in) ORDER BY created_at");
        $st->execute(array_merge([(string)$b['id']], WG_VENDOR_ROLES));
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $n) {
            $sends[] = ['at' => $n['created_at'], 'method' => 'auto', 'status' => 'sent', 'trigger' => 'booking_created', 'error' => null,
                        'by' => null, 'vendor_id' => $n['user_id'], 'source' => 'notification_history'];
        }
    }
    $last = $sends ? $sends[count($sends) - 1] : null;
    if ($vid === '') $summary = 'No vendor is linked to this booking.';
    elseif (!$last) $summary = 'Not sent to the vendor yet.';
    elseif ($last['status'] === 'failed') $summary = 'The last send to the vendor failed.';
    else $summary = $last['method'] === 'manual' ? 'Sent to the vendor again by hand.' : 'Sent to the vendor automatically.';
    return ['vendor_id' => $vid !== '' ? $vid : null, 'vendor_name' => $vendor['name'] ?? ($vid !== '' ? $vid : null),
            'has_login' => $vendor ? $vendor['has_login'] : false,
            'login_note' => ($vid !== '' && !($vendor['has_login'] ?? false)) ? 'This vendor has no login of its own, so the in-app message may not be seen. Call or message the vendor as well.' : null,
            'status' => $last['status'] ?? ($vid === '' ? 'no_vendor' : 'not_sent'), 'summary' => $summary, 'sends' => $sends];
}

// ---------------------------------------------------------------- timeline

/**
 * Timeline event providers. Each returns events [at, kind, label, by?, detail?]. To add the after-booking steps
 * (vendor confirms, voucher, trip status, feedback, cancellation / refund) or the Part 5 activity log, add one provider.
 */
function wgBookingTimelineProviders(): array {
    return [
        'booked' => function (PDO $pdo, array $b, array $ctx): array {
            return [['at' => $b['created_at'], 'kind' => 'booked', 'label' => 'Booked on the website' . ($ctx['source'] ? ' (source: ' . $ctx['source'] . ')' : ''),
                     'by' => $b['name'] ?: null]];
        },
        'assignment' => function (PDO $pdo, array $b, array $ctx): array {
            if (!$ctx['executives_on']) return []; // switch OFF: the Head handles everything, no assignment shown (Part 2 rule)
            $st = $pdo->prepare("SELECT actor_id, action, details, created_at FROM sales_audit_log WHERE target_type = 'booking' AND target_id = ? AND action IN ('booking_assign', 'attach_head') ORDER BY created_at, id");
            $st->execute([$b['id']]);
            $rows = $st->fetchAll(PDO::FETCH_ASSOC);
            $ids = [];
            foreach ($rows as $r) { $d = json_decode((string)$r['details'], true) ?: []; array_push($ids, $r['actor_id'], (string)($d['from'] ?? ''), (string)($d['to'] ?? '')); }
            $n = wgOnlineUserNames($pdo, $ids);
            $out = [];
            foreach ($rows as $r) {
                $d = json_decode((string)$r['details'], true) ?: [];
                $from = ($d['from'] ?? '') !== '' ? ($n[$d['from']] ?? $d['from']) : 'Online Head';
                $to = ($d['to'] ?? '') !== '' ? ($n[$d['to']] ?? $d['to']) : 'Online Head';
                $out[] = ['at' => $r['created_at'], 'kind' => 'assigned', 'by' => $n[$r['actor_id']] ?? $r['actor_id'],
                          'label' => $r['action'] === 'attach_head' ? 'Given to the Online Head' : "Assigned: $from → $to"];
            }
            return $out;
        },
        'payment' => function (PDO $pdo, array $b, array $ctx): array {
            $out = [];
            foreach ($ctx['money']['payments'] as $x) {
                if ($x['kind'] === 'wallet' || !$x['verified']) continue;
                $by = trim((string)($b['payment_verified_by'] ?? ''));
                $out[] = ['at' => $x['at'], 'kind' => 'payment', 'label' => 'Payment verified: ₹' . number_format($x['amount'], 0) . ($x['mode'] ? ' (' . $x['mode'] . ')' : ''),
                          'by' => $by !== '' ? (wgOnlineUserNames($pdo, [$by])[$by] ?? $by) : null];
            }
            return $out;
        },
        'vendor' => function (PDO $pdo, array $b, array $ctx): array {
            $out = [];
            foreach ($ctx['vendor']['sends'] as $s) {
                $label = $s['status'] === 'failed' ? 'Sending to the vendor failed' . ($s['error'] ? ': ' . $s['error'] : '')
                    : ($s['method'] === 'manual' ? 'Sent to the vendor again' : ($s['trigger'] === 'payment_verified' ? 'Vendor told: payment verified' : 'Sent to the vendor automatically'));
                $out[] = ['at' => $s['at'], 'kind' => $s['status'] === 'failed' ? 'vendor_failed' : 'vendor', 'label' => $label, 'by' => $s['by']];
            }
            return $out;
        },
        'costs' => function (PDO $pdo, array $b, array $ctx): array {
            if (!$ctx['can']['see_costs']) return [];
            $st = $pdo->prepare("SELECT actor_id, action, details, created_at FROM sales_audit_log WHERE target_type = 'booking' AND target_id = ? AND action IN ('supplier_cost_add', 'supplier_cost_edit', 'supplier_cost_delete') ORDER BY created_at, id");
            $st->execute([$b['id']]);
            $rows = $st->fetchAll(PDO::FETCH_ASSOC);
            $n = wgOnlineUserNames($pdo, array_column($rows, 'actor_id'));
            $verb = ['supplier_cost_add' => 'Supplier cost added', 'supplier_cost_edit' => 'Supplier cost changed', 'supplier_cost_delete' => 'Supplier cost removed'];
            $out = [];
            foreach ($rows as $r) {
                $d = json_decode((string)$r['details'], true) ?: [];
                $after = $d['after'] ?? $d['before'] ?? [];
                $txt = $verb[$r['action']] . ': ' . ($after['vendor_name'] ?? 'supplier') . ' ₹' . number_format((float)($after['amount'] ?? 0), 0);
                if ($r['action'] === 'supplier_cost_edit' && isset($d['before']['amount'])) $txt .= ' (was ₹' . number_format((float)$d['before']['amount'], 0) . ')';
                $out[] = ['at' => $r['created_at'], 'kind' => 'cost', 'label' => $txt, 'by' => $n[$r['actor_id']] ?? $r['actor_id']];
            }
            return $out;
        },
        // Part 5: notes, calls and tasks from the activity log (assignment, payment, vendor and cost events come from the sources above)
        'activity' => function (PDO $pdo, array $b, array $ctx): array {
            if (!in_array('booking_id', wgDbColumns($pdo, 'sales_activities'), true)) return [];
            $st = $pdo->prepare("SELECT user_id, type, outcome, notes, created_at FROM sales_activities WHERE booking_id = ? AND type IN ('note', 'call', 'task_created', 'task_done', 'task_note') ORDER BY created_at, id");
            $st->execute([$b['id']]);
            $rows = $st->fetchAll(PDO::FETCH_ASSOC);
            $n = wgOnlineUserNames($pdo, array_column($rows, 'user_id'));
            $verb = ['note' => 'Note', 'call' => 'Call logged', 'task_created' => 'Task created', 'task_done' => 'Task done', 'task_note' => 'Task note'];
            return array_map(fn($r) => ['at' => $r['created_at'], 'kind' => $r['type'], 'label' => $verb[$r['type']] . ($r['type'] === 'call' && $r['outcome'] ? ' (' . str_replace('_', ' ', $r['outcome']) . ')' : '') . ': ' . $r['notes'],
                                        'by' => $n[$r['user_id']] ?? $r['user_id']], $rows);
        },
        'cancelled' => function (PDO $pdo, array $b, array $ctx): array {
            if (!$ctx['money']['cancelled']) return [];
            return [['at' => $b['cancellation_requested_at'] ?: null, 'kind' => 'cancelled',
                     'label' => 'Booking cancelled' . ($b['cancellation_reason'] ? ': ' . $b['cancellation_reason'] : ''), 'by' => null]];
        },
    ];
}

function wgBookingTimeline(PDO $pdo, array $b, array $ctx): array {
    $events = [];
    foreach (wgBookingTimelineProviders() as $name => $fn) {
        try { foreach ($fn($pdo, $b, $ctx) as $e) { $e['source'] = $name; $events[] = $e; } } catch (Throwable $e) { /* one source failing never hides the rest */ }
    }
    usort($events, fn($x, $y) => strcmp((string)($x['at'] ?? ''), (string)($y['at'] ?? '')));
    return $events;
}

// ---------------------------------------------------------------- actions

function wgBookingInfoPayload(PDO $pdo, array $actor, array $acc, array $b, array $can): array {
    $sourceNames = [];
    foreach (wgOnlineSources($pdo) as $s) $sourceNames[$s['id']] = $s['name'];
    $names = wgOnlineUserNames($pdo, [$b['head_user_id'] ?? '', $b['handled_by_user_id'] ?? '', $b['assigned_by'] ?? '']);
    $row = wgOnlineBookingRow($b, $names, $sourceNames, $acc['on']);
    $money = wgBookingMoney($pdo, $b);
    $vendor = wgBookingVendor($pdo, $b);
    $costs = $can['see_costs'] ? wgBookingCosts($pdo, $b, $money['gbv']) : null;
    $ctx = ['source' => $row['source'], 'executives_on' => $acc['on'], 'money' => $money, 'vendor' => $vendor, 'can' => $can];
    $dates = [];
    foreach (['pickup_date' => 'Pick-up', 'drop_date' => 'Drop', 'check_in_date' => 'Check-in', 'check_out_date' => 'Check-out',
              'departure_date' => 'Start', 'return_date' => 'Return'] as $k => $label) {
        if (!empty($b[$k])) $dates[] = ['label' => $label, 'value' => trim($b[$k] . ' ' . ($k === 'pickup_date' ? ($b['pickup_time'] ?? '') : ($k === 'drop_date' ? ($b['drop_time'] ?? '') : '')))];
    }
    $out = [
        'success' => true,
        'can' => $can,
        'booking' => [
            'id' => $b['id'], 'created_at' => $b['created_at'], 'status' => $b['status'], 'type' => $b['type'],
            'product' => $b['package_name'] ?: ($b['hotel_name'] ?: ($b['vehicle_name'] ?: $b['item_name'])), 'item_name' => $b['item_name'],
            'dates' => $dates, 'days' => $b['booking_days'] ?: ($b['duration'] ?: null),
            'pickup' => $b['pickup_loc'] ?: null, 'drop' => $b['drop_loc'] ?: null,
        ],
        'customer' => ['name' => $b['name'], 'phone' => $b['phone'], 'email' => $b['email'], 'country' => $b['customer_country'] ?? null],
        'sales' => [
            'channel' => $b['channel'], 'source' => $row['source'], 'utm_source' => $b['utm_source'], 'utm_medium' => $b['utm_medium'],
            'utm_campaign' => $b['utm_campaign'], 'head' => $row['head'], 'executives_enabled' => $acc['on'],
            'handled_by' => $row['handled_by'], 'assigned_by' => $row['assigned_by'], 'assigned_at' => $row['assigned_at'],
        ],
        'money' => $money,
        'costs' => $costs,
        'vendor' => $vendor,
        'timeline' => wgBookingTimeline($pdo, $b, $ctx),
    ];
    if ($can['edit_costs']) $out['options'] = ['service_types' => WG_COST_SERVICE_TYPES, 'vendors' => wgVendorOptions($pdo)];
    return $out;
}

function wgActBookingInfo(PDO $pdo, array $actor, array $scope, array $p): void {
    [$acc, $b, $can] = wgBookingOpen($pdo, $actor, $scope, $p);
    salesJson(wgBookingInfoPayload($pdo, $actor, $acc, $b, $can));
}

function wgActBookingCostSave(PDO $pdo, array $actor, array $scope, array $p): void {
    [$acc, $b, $can] = wgBookingOpen($pdo, $actor, $scope, $p);
    if (!$can['edit_costs']) salesFail('Forbidden: only an Admin or the Super Admin can enter supplier costs.', 403);
    if (!wgCostsReady($pdo)) salesFail('Supplier costs are not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $type = strtolower(trim((string)($p['service_type'] ?? '')));
    if (!isset(WG_COST_SERVICE_TYPES[$type])) salesFail('Choose the service type.', 400);
    $raw = $p['amount'] ?? null;
    if (!is_numeric($raw)) salesFail('Enter the cost amount in rupees.', 400);
    $amount = round((float)$raw, 2);
    if ($amount <= 0 || $amount > WG_COST_MAX) salesFail('The amount must be more than ₹0 and at most ₹1,00,00,000.', 400);
    $vid = trim((string)($p['vendor_id'] ?? ''));
    if ($vid !== '') {
        $v = wgVendorLookup($pdo, $vid);
        if (!$v || !$v['is_vendor']) salesFail('That vendor was not found.', 400);
        $vname = (string)$v['name'];
    } else {
        $vname = salesText($p['vendor_name'] ?? '', 150);
        if (mb_strlen($vname) < 2) salesFail('Choose the vendor, or type the supplier name.', 400);
    }
    $note = salesText($p['note'] ?? '', 255);
    $now = salesNow();
    $id = trim((string)($p['id'] ?? ''));
    $after = ['vendor_id' => $vid !== '' ? $vid : null, 'vendor_name' => $vname, 'service_type' => $type, 'amount' => $amount];
    if ($id !== '') {
        $st = $pdo->prepare("SELECT * FROM booking_supplier_costs WHERE id = ? AND booking_id = ?");
        $st->execute([$id, $b['id']]);
        $old = $st->fetch(PDO::FETCH_ASSOC);
        $st->closeCursor();
        if (!$old) salesFail('Cost line not found.', 404);
        $pdo->prepare("UPDATE booking_supplier_costs SET vendor_id = ?, vendor_name = ?, service_type = ?, amount = ?, note = ?, updated_at = ? WHERE id = ?")
            ->execute([$after['vendor_id'], $vname, $type, $amount, $note !== '' ? $note : null, $now, $id]);
        salesAudit($pdo, $actor, 'supplier_cost_edit', 'booking', (string)$b['id'], (string)$acc['dept']['id'], ['line' => $id,
            'before' => ['vendor_id' => $old['vendor_id'], 'vendor_name' => $old['vendor_name'], 'service_type' => $old['service_type'], 'amount' => (float)$old['amount']], 'after' => $after]);
    } else {
        $id = salesNewId('bsc');
        $pdo->prepare("INSERT INTO booking_supplier_costs (id, booking_id, vendor_id, vendor_name, service_type, amount, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            ->execute([$id, $b['id'], $after['vendor_id'], $vname, $type, $amount, $note !== '' ? $note : null, (string)$actor['id'], $now, $now]);
        salesAudit($pdo, $actor, 'supplier_cost_add', 'booking', (string)$b['id'], (string)$acc['dept']['id'], ['line' => $id, 'after' => $after]);
    }
    $info = wgBookingInfoPayload($pdo, $actor, $acc, $b, $can);
    $info['message'] = 'Supplier cost saved.';
    $info['line_id'] = $id;
    wgBookingActivity($pdo, (string)$actor['id'], (string)$b['id'], 'supplier_cost', (isset($p['id']) && $p['id'] !== '' ? 'Supplier cost changed' : 'Supplier cost added') . ': ₹' . number_format((float)$p['amount'], 0), isset($p['id']) && $p['id'] !== '' ? 'edited' : 'added');
    salesJson($info);
}

function wgActBookingCostDelete(PDO $pdo, array $actor, array $scope, array $p): void {
    [$acc, $b, $can] = wgBookingOpen($pdo, $actor, $scope, $p);
    if (!$can['edit_costs']) salesFail('Forbidden: only an Admin or the Super Admin can change supplier costs.', 403);
    if (!wgCostsReady($pdo)) salesFail('Supplier costs are not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $id = trim((string)($p['id'] ?? ''));
    $st = $pdo->prepare("SELECT * FROM booking_supplier_costs WHERE id = ? AND booking_id = ?");
    $st->execute([$id, $b['id']]);
    $old = $st->fetch(PDO::FETCH_ASSOC);
    $st->closeCursor();
    if (!$old) salesFail('Cost line not found.', 404);
    $pdo->prepare("DELETE FROM booking_supplier_costs WHERE id = ?")->execute([$id]);
    salesAudit($pdo, $actor, 'supplier_cost_delete', 'booking', (string)$b['id'], (string)$acc['dept']['id'], ['line' => $id,
        'before' => ['vendor_id' => $old['vendor_id'], 'vendor_name' => $old['vendor_name'], 'service_type' => $old['service_type'], 'amount' => (float)$old['amount']]]);
    $info = wgBookingInfoPayload($pdo, $actor, $acc, $b, $can);
    $info['message'] = 'Supplier cost removed.';
    wgBookingActivity($pdo, (string)$actor['id'], (string)$b['id'], 'supplier_cost', 'Supplier cost removed', 'deleted');
    salesJson($info);
}

function wgActBookingVendorResend(PDO $pdo, array $actor, array $scope, array $p): void {
    [$acc, $b, $can] = wgBookingOpen($pdo, $actor, $scope, $p);
    if (!$can['resend_vendor']) salesFail('Forbidden: only an Admin or the Super Admin can send a booking to the vendor again.', 403);
    if (!wgVendorSendsReady($pdo)) salesFail('Vendor send tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    $vid = trim((string)($b['vendor_id'] ?? ''));
    if ($vid === '') salesFail('No vendor is linked to this booking, so there is nobody to send it to.', 400);
    $st = $pdo->prepare("SELECT created_at FROM booking_vendor_sends WHERE booking_id = ? AND method = 'manual' ORDER BY created_at DESC LIMIT 1");
    $st->execute([$b['id']]);
    $lastManual = (string)$st->fetchColumn();
    $st->closeCursor();
    if ($lastManual !== '' && strtotime($lastManual . ' UTC') > time() - WG_RESEND_GAP_SECONDS) salesFail('It was sent again less than a minute ago. Please wait a moment.', 429);
    [$role, $type] = wgVendorRoleFor((string)($b['type'] ?? ''));
    $ok = wgVendorNotify($pdo, (string)$b['id'], $vid, $role, $type, 'Booking #' . $b['id'] . ' (sent again by WOW GOA)',
        'Please check booking #' . $b['id'] . ' for ' . ($b['item_name'] ?: 'your service') . '.', 'manual', 'resend', (string)$actor['id']);
    salesAudit($pdo, $actor, 'vendor_resend', 'booking', (string)$b['id'], (string)$acc['dept']['id'], ['vendor_id' => $vid, 'sent' => $ok]);
    $info = wgBookingInfoPayload($pdo, $actor, $acc, $b, $can);
    $info['sent'] = $ok;
    $info['message'] = $ok ? 'Sent to the vendor again.' : 'Sending to the vendor failed. It is recorded; try again or call the vendor.';
    salesJson($info, $ok ? 200 : 502);
}

/** Part 5: add a note or log a call on a booking. Anyone who may open the booking (executive: own only). */
function wgActBookingNote(PDO $pdo, array $actor, array $scope, array $p): void {
    [$acc, $b, $can] = wgBookingOpen($pdo, $actor, $scope, $p);
    $kind = (string)($p['kind'] ?? 'note');
    if (!in_array($kind, ['note', 'call'], true)) salesFail('Choose note or call.', 400);
    $text = salesText($p['text'] ?? '', 1000);
    if (strlen($text) < 2) salesFail($kind === 'call' ? 'Write what was said on the call.' : 'Write the note.', 400);
    $outcome = null;
    if ($kind === 'call') {
        $outcome = (string)($p['outcome'] ?? 'connected');
        if (!in_array($outcome, ['connected', 'no_answer', 'busy', 'switched_off', 'call_back'], true)) salesFail('Choose how the call went.', 400);
    }
    if (!in_array('booking_id', wgDbColumns($pdo, 'sales_activities'), true)) salesFail('Work tracking is not set up on this server yet. Run backend/sales_migrate.php --apply.', 503);
    wgBookingActivity($pdo, (string)$actor['id'], (string)$b['id'], $kind, $text, $outcome);
    $info = wgBookingInfoPayload($pdo, $actor, $acc, $b, $can);
    $info['message'] = $kind === 'call' ? 'Call logged.' : 'Note added.';
    salesJson($info);
}
