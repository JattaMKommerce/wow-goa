<?php
/**
 * Activities & Sightseeing vendors (role: activity_vendor).
 *
 * Same business model as vehicle / hotel vendors:
 *   vendor lists an activity -> admin approves it -> customers book it (booking.vendor_id = vendor)
 *   -> vendor confirms the booking -> 10% WOW GOA platform fee is taken from the vendor wallet
 *      (BookingService::confirmBookingAndDeductPlatformFee: negative-booking limit, recharge popup, alerts).
 *
 * Items in add_ons with no vendor_id are WOW GOA's own (added by admin): no wallet, no fee.
 */

const ACTIVITY_STAFF_ROLES = ['admin', 'superadmin', 'super_admin', 'subadmin', 'sub_admin'];

/** Adds the vendor / approval columns to add_ons (SQLite locally, MySQL on live). Safe to call often. */
function activityEnsureSchema(PDO $pdo): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $cols = [];
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            foreach ($pdo->query("PRAGMA table_info(add_ons)")->fetchAll(PDO::FETCH_ASSOC) as $c) $cols[] = strtolower($c['name']);
        } else {
            foreach ($pdo->query("SHOW COLUMNS FROM add_ons")->fetchAll(PDO::FETCH_ASSOC) as $c) $cols[] = strtolower($c['Field']);
        }
    } catch (Throwable $e) {
        return;
    }
    if (!$cols) return;
    $add = [
        'vendor_id' => "VARCHAR(100) DEFAULT NULL",
        'approval_status' => "VARCHAR(20) DEFAULT 'Approved'",
        'rejection_reason' => "TEXT",
        'submitted_at' => "VARCHAR(30) DEFAULT NULL",
        'reviewed_at' => "VARCHAR(30) DEFAULT NULL",
        'reviewed_by' => "VARCHAR(100) DEFAULT NULL",
        'meeting_point' => "TEXT",
        'inclusions' => "TEXT",
        'images_json' => "TEXT",
    ];
    foreach ($add as $col => $def) {
        if (in_array($col, $cols, true)) continue;
        try { $pdo->exec("ALTER TABLE add_ons ADD COLUMN $col $def"); } catch (Throwable $e) {}
    }
}

function activityColumns(PDO $pdo): array {
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            return array_map(function ($c) { return strtolower($c['name']); }, $pdo->query("PRAGMA table_info(add_ons)")->fetchAll(PDO::FETCH_ASSOC));
        }
        return array_map(function ($c) { return strtolower($c['Field']); }, $pdo->query("SHOW COLUMNS FROM add_ons")->fetchAll(PDO::FETCH_ASSOC));
    } catch (Throwable $e) {
        return [];
    }
}

function activityIsStaff(?array $actor): bool {
    return $actor && in_array(strtolower((string)($actor['role'] ?? '')), ACTIVITY_STAFF_ROLES, true);
}

/** One add_ons row in the shape the frontend uses everywhere. */
function activityNormalize(array $r, array $vendorNames = []): array {
    $title = !empty($r['title']) ? $r['title'] : ($r['name'] ?? '');
    $type = !empty($r['type']) ? $r['type'] : ($r['category'] ?? 'Activity');
    $img = !empty($r['image_url']) ? $r['image_url'] : ($r['image'] ?? '');
    $vid = trim((string)($r['vendor_id'] ?? ''));
    return [
        'id' => $r['id'],
        'title' => $title,
        'name' => $title,
        'type' => $type,
        'item_type' => $type,
        'category' => !empty($r['category']) ? $r['category'] : $type,
        'location' => $r['location'] ?? 'Goa',
        'price' => intval($r['price'] ?? 0),
        'duration' => $r['duration'] ?? '2-3 Hours',
        'description' => $r['description'] ?? '',
        'image_url' => $img,
        'image' => $img,
        'images_json' => $r['images_json'] ?? null,
        'is_active' => isset($r['is_active']) ? intval($r['is_active']) : 1,
        'vendor_id' => $vid !== '' ? $vid : null,
        'vendor_name' => $vid !== '' ? ($vendorNames[$vid] ?? null) : 'WOW GOA',
        'approval_status' => $vid === '' ? 'Approved' : ($r['approval_status'] ?? 'Approved'),
        'rejection_reason' => $r['rejection_reason'] ?? null,
        'submitted_at' => $r['submitted_at'] ?? null,
        'meeting_point' => $r['meeting_point'] ?? '',
        'inclusions' => $r['inclusions'] ?? '',
    ];
}

function activityVendorNames(PDO $pdo, array $rows): array {
    $ids = array_values(array_unique(array_filter(array_map(function ($r) { return trim((string)($r['vendor_id'] ?? '')); }, $rows))));
    if (!$ids) return [];
    $out = [];
    try {
        $st = $pdo->prepare("SELECT id, COALESCE(NULLIF(company_name, ''), NULLIF(name, ''), username) AS n FROM users WHERE id IN (" . implode(',', array_fill(0, count($ids), '?')) . ")");
        $st->execute($ids);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) $out[$u['id']] = $u['n'];
    } catch (Throwable $e) {}
    return $out;
}

/** GET resource=activities: customers see approved + active items; staff see everything (with ?all=1). */
function activityListForRequest(PDO $pdo): array {
    activityEnsureSchema($pdo);
    $actor = function_exists('authenticateRequest') ? authenticateRequest($pdo, false) : null;
    $rows = $pdo->query("SELECT * FROM add_ons ORDER BY id DESC")->fetchAll(PDO::FETCH_ASSOC);
    $staffView = activityIsStaff($actor) && !empty($_GET['all']);
    if (!$staffView) {
        $rows = array_values(array_filter($rows, function ($r) {
            $vid = trim((string)($r['vendor_id'] ?? ''));
            $ok = $vid === '' || in_array(strtolower((string)($r['approval_status'] ?? 'approved')), ['approved', ''], true);
            return $ok;
        }));
    }
    $names = activityVendorNames($pdo, $rows);
    return array_map(function ($r) use ($names) { return activityNormalize($r, $names); }, $rows);
}

function activityJson(array $data, int $code = 200): void {
    if ($code !== 200) http_response_code($code);
    echo json_encode($data);
    exit;
}

function activityNotify(PDO $pdo, string $userId, string $role, string $type, string $title, string $msg, string $refId): void {
    if (!function_exists('createAuthoritativeNotification')) return;
    try { createAuthoritativeNotification($pdo, $userId, $role, $type, $title, $msg, 'activity', $refId); } catch (Throwable $e) {}
}

/** Cleans the editable fields sent by the vendor form. */
function activityCleanInput(array $p): array {
    $s = function ($k, $max = 255) use ($p) { return mb_substr(trim((string)($p[$k] ?? '')), 0, $max); };
    $type = strtolower($s('type', 30)) === 'sightseeing' ? 'Sightseeing' : 'Activity';
    $images = [];
    $rawImgs = $p['images'] ?? ($p['images_json'] ?? []);
    if (is_string($rawImgs)) $rawImgs = json_decode($rawImgs, true);
    foreach ((array)$rawImgs as $u) {
        $u = trim((string)$u);
        if ($u !== '' && preg_match('#^(https?://|/)#i', $u) && strlen($u) <= 1000) $images[] = $u;
    }
    $main = $s('image_url', 1000);
    if ($main !== '' && !preg_match('#^(https?://|/)#i', $main)) $main = '';
    if ($main === '' && $images) $main = $images[0];
    if ($main !== '' && !in_array($main, $images, true)) array_unshift($images, $main);
    return [
        'title' => $s('title', 150),
        'type' => $type,
        'category' => $s('category', 80) ?: ($type === 'Sightseeing' ? 'Sightseeing & Tours' : 'Adventure'),
        'location' => $s('location', 150) ?: 'Goa',
        'price' => (int)round((float)($p['price'] ?? 0)),
        'duration' => $s('duration', 60) ?: '2-3 Hours',
        'description' => $s('description', 4000),
        'image_url' => $main,
        'images_json' => json_encode(array_slice($images, 0, 10)),
        'meeting_point' => $s('meeting_point', 500),
        'inclusions' => $s('inclusions', 2000),
        'is_active' => isset($p['is_active']) ? (int)!empty($p['is_active']) : 1,
    ];
}

function activityHandleAction(PDO $pdo, string $action, array $p): void {
    activityEnsureSchema($pdo);
    $actor = authenticateRequest($pdo, true); // 401 + exit when not signed in
    $role = strtolower((string)($actor['role'] ?? ''));
    $uid = (string)($actor['id'] ?? '');
    $isStaff = activityIsStaff($actor);
    $isVendor = $role === 'activity_vendor';
    $cols = activityColumns($pdo);
    $now = date('Y-m-d H:i:s');

    $loadOwn = function (string $id) use ($pdo, $uid, $isStaff) {
        $st = $pdo->prepare("SELECT * FROM add_ons WHERE id = ?");
        $st->execute([$id]);
        $row = $st->fetch(PDO::FETCH_ASSOC);
        if (!$row) activityJson(['success' => false, 'error' => 'Activity not found.'], 404);
        if (!$isStaff && trim((string)($row['vendor_id'] ?? '')) !== $uid) {
            activityJson(['success' => false, 'error' => 'You can only manage your own activities.'], 403);
        }
        return $row;
    };

    if ($action === 'activity_vendor_list') {
        if (!$isVendor && !$isStaff) activityJson(['success' => false, 'error' => 'Activities vendor access only.'], 403);
        $vid = $isVendor ? $uid : trim((string)($p['vendor_id'] ?? ''));
        if ($vid === '') {
            $rows = $pdo->query("SELECT * FROM add_ons WHERE vendor_id IS NOT NULL AND vendor_id <> '' ORDER BY id DESC")->fetchAll(PDO::FETCH_ASSOC);
        } else {
            $st = $pdo->prepare("SELECT * FROM add_ons WHERE vendor_id = ? ORDER BY id DESC");
            $st->execute([$vid]);
            $rows = $st->fetchAll(PDO::FETCH_ASSOC);
        }
        $names = activityVendorNames($pdo, $rows);
        activityJson(['success' => true, 'activities' => array_map(function ($r) use ($names) { return activityNormalize($r, $names); }, $rows)]);
    }

    if ($action === 'activity_vendor_save') {
        if (!$isVendor) activityJson(['success' => false, 'error' => 'Only activities vendors can use this form.'], 403);
        $id = trim((string)($p['id'] ?? ''));
        $existing = $id !== '' ? $loadOwn($id) : null;

        // Only switching the listing on/off keeps its approval status
        if ($existing && !empty($p['only_toggle_active'])) {
            $pdo->prepare("UPDATE add_ons SET is_active = ? WHERE id = ?")->execute([(int)!empty($p['is_active']), $id]);
            activityJson(['success' => true, 'id' => $id, 'approval_status' => $existing['approval_status'] ?? 'Pending']);
        }

        $d = activityCleanInput($p);
        if ($d['title'] === '') activityJson(['success' => false, 'error' => 'Please enter the activity name.'], 400);
        if ($d['price'] < 1 || $d['price'] > 500000) activityJson(['success' => false, 'error' => 'Please enter a price per person between ₹1 and ₹5,00,000.'], 400);
        if ($d['description'] === '') activityJson(['success' => false, 'error' => 'Please add a short description.'], 400);

        $fields = $d + ['name' => $d['title'], 'image' => $d['image_url'], 'approval_status' => 'Pending', 'rejection_reason' => null, 'submitted_at' => $now];
        $fields = array_intersect_key($fields, array_flip($cols));
        if ($existing) {
            $set = implode(', ', array_map(function ($c) { return "$c = ?"; }, array_keys($fields)));
            $pdo->prepare("UPDATE add_ons SET $set WHERE id = ?")->execute(array_merge(array_values($fields), [$id]));
        } else {
            $id = 'act-v' . bin2hex(random_bytes(5));
            $fields = ['id' => $id, 'vendor_id' => $uid] + $fields;
            if (in_array('created_at', $cols, true)) $fields['created_at'] = $now;
            $pdo->prepare("INSERT INTO add_ons (" . implode(', ', array_keys($fields)) . ") VALUES (" . implode(', ', array_fill(0, count($fields), '?')) . ")")
                ->execute(array_values($fields));
        }
        activityNotify($pdo, 'admin', 'admin', 'activity_review', 'Activity waiting for approval',
            "'{$d['title']}' was " . ($existing ? 'updated' : 'submitted') . " by an activities vendor and needs review.", $id);
        activityJson(['success' => true, 'id' => $id, 'approval_status' => 'Pending',
            'message' => 'Saved. It goes live after WOW GOA approves it.']);
    }

    if ($action === 'activity_vendor_delete') {
        if (!$isVendor && !$isStaff) activityJson(['success' => false, 'error' => 'Not allowed.'], 403);
        $id = trim((string)($p['id'] ?? ''));
        $row = $loadOwn($id);
        $st = $pdo->prepare("SELECT COUNT(*) FROM bookings WHERE item_id = ?");
        $st->execute([$id]);
        if ((int)$st->fetchColumn() > 0) {
            // Keep the record for existing bookings / vouchers; just take it off sale
            $pdo->prepare("UPDATE add_ons SET is_active = 0 WHERE id = ?")->execute([$id]);
            activityJson(['success' => true, 'deactivated' => true, 'message' => 'This activity has bookings, so it was switched off instead of deleted.']);
        }
        $pdo->prepare("DELETE FROM add_ons WHERE id = ?")->execute([$id]);
        activityJson(['success' => true, 'deleted' => true]);
    }

    if ($action === 'activity_admin_review') {
        if (!$isStaff) activityJson(['success' => false, 'error' => 'Only WOW GOA staff can approve activities.'], 403);
        $id = trim((string)($p['id'] ?? ''));
        $decision = strtolower(trim((string)($p['decision'] ?? '')));
        if (!in_array($decision, ['approve', 'reject'], true)) activityJson(['success' => false, 'error' => 'Decision must be approve or reject.'], 400);
        $reason = mb_substr(trim((string)($p['reason'] ?? '')), 0, 500);
        if ($decision === 'reject' && $reason === '') activityJson(['success' => false, 'error' => 'Please give a reason so the vendor can fix it.'], 400);
        $row = $loadOwn($id);
        $status = $decision === 'approve' ? 'Approved' : 'Rejected';
        $pdo->prepare("UPDATE add_ons SET approval_status = ?, rejection_reason = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
            ->execute([$status, $decision === 'reject' ? $reason : null, $now, $uid, $id]);
        $vid = trim((string)($row['vendor_id'] ?? ''));
        if ($vid !== '') {
            $title = $row['title'] ?: ($row['name'] ?? 'Your activity');
            activityNotify($pdo, $vid, 'activity_vendor', 'activity_review',
                $decision === 'approve' ? 'Activity approved' : 'Activity needs changes',
                $decision === 'approve' ? "'$title' is now live for customers." : "'$title' was not approved: $reason", $id);
        }
        activityJson(['success' => true, 'id' => $id, 'approval_status' => $status]);
    }

    activityJson(['success' => false, 'error' => 'Unknown activity action.'], 400);
}
