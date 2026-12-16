<?php
/**
 * Part 3: record every time a booking is sent to its vendor, sent or failed.
 *
 * The existing "send to vendor" is an in-app notification (createAuthoritativeNotification in api.php):
 *   - automatically when a booking is made (BookingService), and when an Admin verifies the payment;
 *   - again by an Admin / Super Admin from the booking's full-info screen ("Send to vendor again").
 * Before Part 3 a failed send was swallowed silently. Now each attempt is written to booking_vendor_sends.
 *
 * Never throws: recording must not break a booking. If the table is not there yet (migration not run),
 * nothing is recorded and the booking goes on exactly as before.
 */

require_once __DIR__ . '/db_portable.php';

const WG_VENDOR_SEND_METHODS = ['auto', 'manual'];

function wgVendorSendsReady(PDO $pdo): bool {
    static $ready = null;
    if ($ready === null) {
        try { $ready = wgDbTableExists($pdo, 'booking_vendor_sends'); } catch (Throwable $e) { $ready = false; }
    }
    return $ready;
}

/** Writes one attempt. $status 'sent' | 'failed'. Returns the row id, or null when it could not be written. */
function wgRecordVendorSend(PDO $pdo, string $bookingId, ?string $vendorId, ?string $recipient, string $method, string $status,
                            string $trigger, ?string $error = null, ?string $byUserId = null): ?string {
    if ($bookingId === '' || !wgVendorSendsReady($pdo)) return null;
    $method = in_array($method, WG_VENDOR_SEND_METHODS, true) ? $method : 'auto';
    $status = $status === 'sent' ? 'sent' : 'failed';
    // ids sort in time order, so sends within the same second still list oldest -> newest
    $id = 'vs_' . str_pad((string)(int)round(microtime(true) * 1000000), 17, '0', STR_PAD_LEFT) . bin2hex(random_bytes(4));
    try {
        $pdo->prepare("INSERT INTO booking_vendor_sends (id, booking_id, vendor_id, recipient_user_id, method, channel, status, trigger_event, error, created_by, created_at)
                       VALUES (?, ?, ?, ?, ?, 'in_app', ?, ?, ?, ?, ?)")
            ->execute([$id, $bookingId, $vendorId !== '' ? $vendorId : null, $recipient !== '' ? $recipient : null, $method, $status,
                       substr($trigger, 0, 30), $error !== null ? mb_substr($error, 0, 250) : null, $byUserId, gmdate('Y-m-d H:i:s')]);
        wgBookingActivity($pdo, $byUserId, $bookingId, 'vendor_send', ($method === 'manual' ? 'Sent to vendor again by hand' : 'Sent to vendor automatically')
            . ($status === 'failed' ? ' - FAILED' . ($error ? ': ' . $error : '') : ''), $method . '_' . $status);
        return $id;
    } catch (Throwable $e) {
        error_log('booking_vendor_sends: could not record a vendor send for ' . $bookingId);
        return null;
    }
}

/**
 * Part 5: activity log for an ONLINE booking (assigned, payment verified, supplier cost, vendor send, note, call, task).
 * Written to the existing sales_activities table (booking_id column). Never throws; other channels are skipped.
 */
function wgBookingActivity(PDO $pdo, ?string $userId, string $bookingId, string $type, string $details = '', ?string $outcome = null): void {
    static $ready = null, $dept = null;
    if ($bookingId === '') return;
    try {
        if ($ready === null) {
            $ready = in_array('booking_id', wgDbColumns($pdo, 'sales_activities'), true);
            if ($ready) { $d = $pdo->query("SELECT id FROM departments WHERE code = 'online_sales' LIMIT 1"); $dept = $d ? ($d->fetchColumn() ?: null) : null; }
        }
        if (!$ready) return;
        $st = $pdo->prepare("SELECT channel FROM bookings WHERE id = ? LIMIT 1");
        $st->execute([$bookingId]);
        $ch = $st->fetchColumn();
        $st->closeCursor();
        if ($ch !== 'Online') return;
        $id = 'act_' . str_pad((string)(int)round(microtime(true) * 1000000), 17, '0', STR_PAD_LEFT) . bin2hex(random_bytes(3));
        $pdo->prepare("INSERT INTO sales_activities (id, lead_id, booking_id, department_id, user_id, type, outcome, notes, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)")
            ->execute([$id, $bookingId, $dept, ($userId !== null && $userId !== '') ? $userId : null, substr($type, 0, 30),
                       $outcome !== null ? substr($outcome, 0, 40) : null, mb_substr($details, 0, 1000), gmdate('Y-m-d H:i:s')]);
    } catch (Throwable $e) {
        error_log('WOWGOA booking activity: could not log ' . $type . ' for ' . $bookingId);
    }
}

/** The notification role the vendor console reads for this kind of service. */
function wgVendorRoleFor(string $serviceType): array {
    $t = strtolower($serviceType);
    if ($t === 'hotel') return ['hotel_vendor', 'hotel_booking'];
    if ($t === 'flight') return ['flight_vendor', 'flight_booking'];
    if ($t === 'activity' || $t === 'sightseeing') return ['activity_vendor', 'activity_booking'];
    if ($t === 'taxi' || $t === 'cab') return ['taxi_vendor', 'taxi_booking'];
    return ['vendor', 'vehicle_booking'];
}

/**
 * Sends the in-app "new booking" notification to the vendor and records the result.
 * Returns true when the notification was saved.
 */
function wgVendorNotify(PDO $pdo, string $bookingId, string $vendorId, string $role, string $type, string $title, string $message,
                        string $method, string $trigger, ?string $byUserId = null): bool {
    if ($vendorId === '') {
        wgRecordVendorSend($pdo, $bookingId, null, null, $method, 'failed', $trigger, 'No vendor is linked to this booking.', $byUserId);
        return false;
    }
    if (!function_exists('createAuthoritativeNotification')) {
        wgRecordVendorSend($pdo, $bookingId, $vendorId, $vendorId, $method, 'failed', $trigger, 'The notification service is not loaded.', $byUserId);
        return false;
    }
    try {
        $nid = createAuthoritativeNotification($pdo, $vendorId, $role, $type, $title, $message, 'booking', $bookingId);
    } catch (Throwable $e) {
        $nid = null;
    }
    if ($nid === null || $nid === false || $nid === '') {
        wgRecordVendorSend($pdo, $bookingId, $vendorId, $vendorId, $method, 'failed', $trigger, 'The vendor notification could not be saved.', $byUserId);
        return false;
    }
    wgRecordVendorSend($pdo, $bookingId, $vendorId, $vendorId, $method, 'sent', $trigger, null, $byUserId);
    return true;
}
