<?php
/**
 * WOW GOA Audit Log viewer (V3.0). Library file (blocked from the web by backend/.htaccess), used by api.php.
 * Read only: merges the audit tables the modules already write into one list for the Super Admin.
 *
 *   audit_log_list  Super Admin only. Filters: source (all|security|sales|b2b|tribe|guide|hotel),
 *                   period (as metrics: this_month, last_30, custom from/to ... India dates),
 *                   q (text in who / action / record), page (50 per page).
 *
 * Details are cut to 400 characters and keys that look like secrets (password, token, otp ...) are removed.
 */

const WG_AUDIT_ROLES = ['superadmin', 'super_admin'];
const WG_AUDIT_PAGE = 50;
const WG_AUDIT_MAX_SCAN = 2000; // newest rows read per source for one page

function auditSend($code, array $body) {
    http_response_code($code);
    echo json_encode($body);
    exit();
}

/** Source => [table, column map]. Each map gives SQL expressions for the shared fields. */
function auditSources() {
    return [
        'security' => ['label' => 'Accounts & sign-in', 'table' => 'account_security_audit_log', 'actor' => 'actor_id', 'role' => 'actor_role', 'action' => 'action',
            'target' => "COALESCE(target_id, '')", 'outcome' => 'outcome', 'details' => "COALESCE(target_role, '')", 'ip' => 'ip'],
        'sales' => ['label' => 'Online Sales', 'table' => 'sales_audit_log', 'actor' => 'actor_id', 'role' => 'actor_role', 'action' => 'action',
            'target' => "COALESCE(target_id, '')", 'outcome' => null, 'details' => 'details', 'ip' => null, 'target_type' => 'target_type'],
        'b2b' => ['label' => 'B2B', 'table' => 'b2b_audit_logs', 'actor' => 'actor_id', 'role' => null, 'action' => 'action',
            'target' => "COALESCE(booking_id, partner_id)", 'outcome' => null, 'details' => 'reason', 'ip' => null],
        'tribe' => ['label' => 'Tribe', 'table' => 'tribe_audit_log', 'actor' => 'actor_id', 'role' => 'actor_role', 'action' => 'action',
            'target' => 'entity_id', 'outcome' => null, 'details' => 'details', 'ip' => null, 'target_type' => 'entity_type'],
        'guide' => ['label' => 'Tour guides', 'table' => 'guide_audit_logs', 'actor' => 'actor_id', 'role' => 'actor_role', 'action' => 'action',
            'target' => "COALESCE(entity_id, '')", 'outcome' => null, 'details' => 'details', 'ip' => null, 'target_type' => 'entity_type'],
        'hotel' => ['label' => 'Hotel nearby places', 'table' => 'hotel_destination_audit_logs', 'actor' => 'performed_by', 'role' => null, 'action' => 'action',
            'target' => 'destination_id', 'outcome' => null, 'details' => 'remarks', 'ip' => null],
    ];
}

function auditTableExists($pdo, $t) {
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite') {
            $st = $pdo->prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
        } else {
            $st = $pdo->prepare("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?");
        }
        $st->execute([$t]);
        return (bool)$st->fetchColumn();
    } catch (Throwable $e) {
        return false;
    }
}

/** Remove secret-looking keys from JSON details and cut long text. */
function auditCleanDetails($text) {
    $text = (string)$text;
    if ($text === '') return '';
    $j = json_decode($text, true);
    if (is_array($j)) {
        $strip = function ($a) use (&$strip) {
            $out = [];
            foreach ($a as $k => $v) {
                if (is_string($k) && preg_match('/pass|token|secret|otp|hash|cvv|card_number/i', $k)) continue;
                $out[$k] = is_array($v) ? $strip($v) : $v;
            }
            return $out;
        };
        $text = json_encode($strip($j), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    return mb_strlen($text) > 400 ? mb_substr($text, 0, 400) . '…' : $text;
}

function auditList($pdo, array $payload) {
    require_once __DIR__ . '/metrics.php';
    $period = metricsPeriod($payload); // throws InvalidArgumentException with a readable message
    $utc = new DateTimeZone('UTC');
    $from = $period['start']->setTimezone($utc)->format('Y-m-d H:i:s');
    $to = $period['end']->setTimezone($utc)->format('Y-m-d H:i:s');
    unset($period['start'], $period['end']);
    $source = strtolower(trim((string)($payload['source'] ?? 'all')));
    $sources = auditSources();
    if ($source !== 'all' && !isset($sources[$source])) throw new InvalidArgumentException('Unknown source.');
    $q = trim((string)($payload['q'] ?? ''));
    if (mb_strlen($q) > 80) $q = mb_substr($q, 0, 80);
    $page = max(1, min(200, (int)($payload['page'] ?? 1)));
    $want = $page * WG_AUDIT_PAGE;

    $rows = [];
    $counts = [];
    foreach ($sources as $key => $s) {
        if ($source !== 'all' && $source !== $key) continue;
        if (!auditTableExists($pdo, $s['table'])) { $counts[$key] = 0; continue; }
        $where = ["created_at >= ?", "created_at < ?"];
        $args = [$from, $to];
        if ($q !== '') {
            // '!' as the LIKE escape: the same on SQLite and MySQL (a backslash is not)
            $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $q) . '%';
            $where[] = "(COALESCE({$s['actor']}, '') LIKE ? ESCAPE '!' OR {$s['action']} LIKE ? ESCAPE '!' OR {$s['target']} LIKE ? ESCAPE '!')";
            array_push($args, $like, $like, $like);
        }
        $w = implode(' AND ', $where);
        $st = $pdo->prepare("SELECT COUNT(*) FROM {$s['table']} WHERE $w");
        $st->execute($args);
        $counts[$key] = (int)$st->fetchColumn();
        if ($counts[$key] === 0) continue;
        $cols = "id, created_at, {$s['actor']} AS actor_id, " . ($s['role'] ? "{$s['role']}" : "NULL") . " AS actor_role, {$s['action']} AS action, "
            . "{$s['target']} AS target, " . (!empty($s['target_type']) ? $s['target_type'] : "NULL") . " AS target_type, "
            . ($s['outcome'] ? $s['outcome'] : "NULL") . " AS outcome, " . ($s['details'] ? $s['details'] : "NULL") . " AS details, "
            . ($s['ip'] ? $s['ip'] : "NULL") . " AS ip";
        $lim = min($want, WG_AUDIT_MAX_SCAN);
        $st = $pdo->prepare("SELECT $cols FROM {$s['table']} WHERE $w ORDER BY created_at DESC LIMIT $lim");
        $st->execute($args);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $r['source'] = $key;
            $rows[] = $r;
        }
    }
    usort($rows, fn($a, $b) => strcmp((string)$b['created_at'], (string)$a['created_at']) ?: strcmp((string)$b['id'], (string)$a['id']));
    $total = array_sum($counts);
    $slice = array_slice($rows, ($page - 1) * WG_AUDIT_PAGE, WG_AUDIT_PAGE);

    // names for the people on this page
    $ids = array_values(array_unique(array_filter(array_map(fn($r) => (string)$r['actor_id'], $slice))));
    $names = [];
    if ($ids) {
        $st = $pdo->prepare("SELECT id, name, username, role FROM users WHERE id IN (" . implode(',', array_fill(0, count($ids), '?')) . ")");
        $st->execute($ids);
        foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $u) $names[$u['id']] = ['name' => $u['name'] ?: $u['username'], 'role' => $u['role']];
    }
    $out = array_map(function ($r) use ($names, $sources) {
        $aid = (string)$r['actor_id'];
        return [
            'source' => $r['source'],
            'source_label' => $sources[$r['source']]['label'],
            'id' => $r['id'],
            'at' => $r['created_at'],
            'actor_id' => $aid,
            'actor_name' => $names[$aid]['name'] ?? ($aid === 'system' ? 'System' : ''),
            'actor_role' => $r['actor_role'] ?: ($names[$aid]['role'] ?? ''),
            'action' => $r['action'],
            'target' => (string)$r['target'],
            'target_type' => (string)($r['target_type'] ?? ''),
            'outcome' => (string)($r['outcome'] ?? ''),
            'details' => auditCleanDetails($r['details'] ?? ''),
            'ip' => (string)($r['ip'] ?? ''),
        ];
    }, $slice);

    $labels = [];
    foreach ($sources as $k => $s) $labels[$k] = $s['label'];
    return [
        'period' => $period,
        'source' => $source,
        'q' => $q,
        'page' => $page,
        'page_size' => WG_AUDIT_PAGE,
        'total' => $total,
        'pages' => (int)max(1, ceil(min($total, WG_AUDIT_MAX_SCAN) / WG_AUDIT_PAGE)),
        'counts' => $counts,
        'sources' => $labels,
        'rows' => $out,
        'note' => 'Times are UTC as stored; the screen shows India time.',
    ];
}

function auditHandleAction($pdo, $action, array $payload) {
    $actor = authenticateRequest($pdo, false);
    if (!$actor) auditSend(401, ['success' => false, 'error' => 'Please sign in.']);
    if (!in_array(strtolower((string)($actor['role'] ?? '')), WG_AUDIT_ROLES, true)) auditSend(403, ['success' => false, 'error' => 'Only a Super Admin can open the audit log.']);
    if ($action !== 'audit_log_list') auditSend(404, ['success' => false, 'error' => 'Unknown action.']);
    try {
        auditSend(200, ['success' => true] + auditList($pdo, $payload));
    } catch (InvalidArgumentException $e) {
        auditSend(400, ['success' => false, 'error' => $e->getMessage()]);
    }
}
