<?php
/**
 * WOW GOA Online Sales - Part 5: work tracking (Executive -> Head -> Super Admin).
 * Reuses sales_tasks and sales_activities (no new tables).
 *
 *   sales_wt_people { head_id?, from?, to?, priority? }
 *       Super Admin / Admin: no head_id -> one row per Sales Head ("Head Work"); head_id -> that Head + their team.
 *       Sales Head: themselves + their executives ("Team Work"); if Online executives are OFF, only themselves.
 *       Executive: 403 (use sales_wt_person for yourself).
 *   sales_wt_person { user_id?, from?, to?, status?, priority? }   4 boxes + the task lists + activity timeline.
 *       Executive: only themselves. Head: themselves and their own executives. Super Admin / Admin: anyone.
 *
 * Boxes: Done = finished within the dates; Doing = in progress; To do = not started; Overdue = past the due time and not done
 * (an overdue task is counted only under Overdue).
 */

function salesWorkTrackingAction(PDO $pdo, string $action, array $actor, array $scope, array $p): bool {
    switch ($action) {
        case 'sales_wt_people': wgWtPeople($pdo, $actor, $scope, $p); return true;
        case 'sales_wt_person': wgWtPerson($pdo, $actor, $scope, $p); return true;
    }
    return false;
}

/** Are executives in use for this department? (Online Sales follows its switch; other departments always yes.) */
function wgWtExecsOn(?array $dept): bool {
    if (!$dept) return false;
    if (($dept['code'] ?? '') !== 'online_sales') return true;
    $s = json_decode((string)($dept['settings'] ?? ''), true);
    return is_array($s) && !empty($s['online_executives_enabled']);
}

function wgWtRange(array $p): array {
    [$from, $to, $s, $e] = salesRange($p);
    return ['from' => $from, 'to' => $to, 's' => $s, 'e' => $e,
            'priority' => in_array($p['priority'] ?? '', ['low', 'normal', 'high'], true) ? $p['priority'] : ''];
}

/** Box counts for a set of users: user_id => [done, doing, todo, overdue]. */
function wgWtBoxes(PDO $pdo, array $userIds, array $r): array {
    $out = [];
    foreach ($userIds as $u) $out[(string)$u] = ['done' => 0, 'doing' => 0, 'todo' => 0, 'overdue' => 0];
    if (!$userIds) return $out;
    $in = implode(',', array_fill(0, count($userIds), '?'));
    $prio = $r['priority'] !== '' ? ' AND priority = ?' : '';
    $args = array_values(array_map('strval', $userIds));
    if ($prio) $args[] = $r['priority'];
    $st = $pdo->prepare("SELECT assigned_to, status, due_at, completed_at FROM sales_tasks WHERE assigned_to IN ($in)$prio AND status IN ('open', 'in_progress', 'done')");
    $st->execute($args);
    $now = salesNow();
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $t) {
        $k = (string)$t['assigned_to'];
        if ($t['status'] === 'done') { if ($t['completed_at'] >= $r['s'] && $t['completed_at'] < $r['e']) $out[$k]['done']++; continue; }
        if ($t['due_at'] && $t['due_at'] < $now) $out[$k]['overdue']++;
        elseif ($t['status'] === 'in_progress') $out[$k]['doing']++;
        else $out[$k]['todo']++;
    }
    return $out;
}

/** Activities in the dates per user (count). */
function wgWtActivityCounts(PDO $pdo, array $userIds, array $r): array {
    $out = [];
    if (!$userIds) return $out;
    $in = implode(',', array_fill(0, count($userIds), '?'));
    $st = $pdo->prepare("SELECT user_id, COUNT(*) AS n FROM sales_activities WHERE user_id IN ($in) AND created_at >= ? AND created_at < ? GROUP BY user_id");
    $st->execute(array_merge(array_values(array_map('strval', $userIds)), [$r['s'], $r['e']]));
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $x) $out[(string)$x['user_id']] = (int)$x['n'];
    return $out;
}

/** Team of a Head: [head row, executives] in the Head's department. */
function wgWtTeam(PDO $pdo, array $head): array {
    $dept = salesLoadDepartment($pdo, (string)$head['department_id']);
    $execs = [];
    if (wgWtExecsOn($dept)) {
        $st = $pdo->prepare("SELECT id, name, username, role, status FROM users WHERE department_id = ? AND role = 'sales_executive' AND LOWER(status) IN ('active', 'inactive') ORDER BY name, username");
        $st->execute([$head['department_id']]);
        $execs = $st->fetchAll(PDO::FETCH_ASSOC);
    }
    return [$dept, $execs];
}

function wgWtRows(PDO $pdo, array $users, array $r, ?string $headId): array {
    $ids = array_map(fn($u) => (string)$u['id'], $users);
    $boxes = wgWtBoxes($pdo, $ids, $r);
    $acts = wgWtActivityCounts($pdo, $ids, $r);
    return array_map(fn($u) => ['id' => (string)$u['id'], 'name' => ($u['name'] ?: $u['username']) . ((string)$u['id'] === $headId ? ' (Head, own work)' : ''),
        'role' => $u['role'], 'is_head' => (string)$u['id'] === $headId, 'status' => $u['status'] ?? null,
        'boxes' => $boxes[(string)$u['id']], 'activities' => $acts[(string)$u['id']] ?? 0], $users);
}

function wgWtPeople(PDO $pdo, array $actor, array $scope, array $p): void {
    if ($scope['self_only']) salesFail('Forbidden: executives see only their own work (My Work).', 403);
    $r = wgWtRange($p);
    $headId = trim((string)($p['head_id'] ?? ''));
    if (!$scope['all']) {
        if ($headId !== '' && $headId !== (string)$actor['id']) salesFail("Forbidden: you can see only your own team.", 403);
        $headId = (string)$actor['id'];
    }
    if ($headId === '') { // Super Admin: Head Work
        $heads = $pdo->query("SELECT u.id, u.name, u.username, u.role, u.status, u.department_id, d.name AS dept_name FROM users u LEFT JOIN departments d ON d.id = u.department_id
                              WHERE u.role = 'sales_head' AND LOWER(u.status) IN ('active', 'inactive') ORDER BY d.name, u.name")->fetchAll(PDO::FETCH_ASSOC);
        $rows = wgWtRows($pdo, $heads, $r, null);
        foreach ($rows as $i => &$row) { $row['department'] = $heads[$i]['dept_name']; $row['drill'] = true; $row['name'] = $heads[$i]['name'] ?: $heads[$i]['username']; } unset($row);
        salesJson(['success' => true, 'level' => 'heads', 'from' => $r['from'], 'to' => $r['to'], 'rows' => $rows,
                   'breadcrumb' => [['label' => 'Head Work']]]);
    }
    $head = salesLoadUser($pdo, $headId);
    if (!$head || $head['role'] !== 'sales_head') salesFail('Sales Head not found.', 404);
    [$dept, $execs] = wgWtTeam($pdo, $head);
    $rows = wgWtRows($pdo, array_merge([$head], $execs), $r, $headId);
    foreach ($rows as &$row) $row['drill'] = true; unset($row);
    $on = wgWtExecsOn($dept);
    salesJson(['success' => true, 'level' => 'team', 'from' => $r['from'], 'to' => $r['to'], 'head' => ['id' => $headId, 'name' => $head['name'] ?: $head['username']],
        'executives_enabled' => $on, 'note' => $on ? null : 'Online executives are switched off: only the Head\'s own work is shown.',
        'rows' => $rows, 'breadcrumb' => $scope['all'] ? [['label' => 'Head Work'], ['label' => $head['name'] ?: $head['username'], 'head_id' => $headId]] : [['label' => 'Team Work']]]);
}

/** May the caller see this person's work? Returns the user or 403 / 404. */
function wgWtPersonFor(PDO $pdo, array $actor, array $scope, string $uid): array {
    $u = salesLoadUser($pdo, $uid);
    if (!$u || !in_array($u['role'], ['sales_head', 'sales_executive'], true)) salesFail('Person not found.', 404);
    if ($scope['all']) return $u;
    if ((string)$u['id'] === (string)$actor['id']) return $u;
    if ($scope['self_only']) salesFail('Forbidden: you can see only your own work.', 403);
    // Sales Head: own executives only (same department), and only while executives are in use
    if ($u['role'] !== 'sales_executive' || (string)$u['department_id'] !== (string)$scope['department_id']) salesFail("Forbidden: that person is not in your team.", 403);
    if (!wgWtExecsOn(salesLoadDepartment($pdo, (string)$scope['department_id']))) salesFail('Online executives are switched off.', 403);
    return $u;
}

function wgWtPerson(PDO $pdo, array $actor, array $scope, array $p): void {
    $uid = trim((string)($p['user_id'] ?? '')) ?: (string)$actor['id'];
    $u = wgWtPersonFor($pdo, $actor, $scope, $uid);
    $r = wgWtRange($p);
    $box = wgWtBoxes($pdo, [$uid], $r)[$uid];
    $where = ['assigned_to = ?']; $args = [$uid];
    if ($r['priority'] !== '') { $where[] = 'priority = ?'; $args[] = $r['priority']; }
    $where[] = "(status IN ('open', 'in_progress') OR (status = 'done' AND completed_at >= ? AND completed_at < ?))";
    array_push($args, $r['s'], $r['e']);
    $st = $pdo->prepare("SELECT * FROM sales_tasks WHERE " . implode(' AND ', $where) . " ORDER BY COALESCE(due_at, '9999') ASC, created_at DESC LIMIT 400");
    $st->execute($args);
    $tasks = $st->fetchAll(PDO::FETCH_ASSOC);
    $names = salesMemberNames($pdo, array_merge(array_column($tasks, 'assigned_to'), array_column($tasks, 'created_by')));
    $now = salesNow();
    $lists = ['overdue' => [], 'doing' => [], 'todo' => [], 'done' => []];
    foreach ($tasks as $t) {
        $o = salesTaskOut($t, $names);
        if ($t['status'] === 'done') $lists['done'][] = $o;
        elseif ($t['due_at'] && $t['due_at'] < $now) $lists['overdue'][] = $o;
        elseif ($t['status'] === 'in_progress') $lists['doing'][] = $o;
        else $lists['todo'][] = $o;
    }
    $status = (string)($p['status'] ?? '');
    if (isset($lists[$status])) foreach ($lists as $k => $v) if ($k !== $status) $lists[$k] = [];
    $hasBk = salesColumnExists($pdo, 'sales_activities', 'booking_id');
    $a = $pdo->prepare("SELECT id, lead_id, " . ($hasBk ? 'booking_id' : 'NULL AS booking_id') . ", type, outcome, notes, created_at FROM sales_activities WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC LIMIT 300");
    $a->execute([$uid, $r['s'], $r['e']]);
    $timeline = array_map(fn($x) => ['at' => $x['created_at'], 'type' => $x['type'], 'outcome' => $x['outcome'], 'notes' => $x['notes'],
                                     'lead_id' => $x['lead_id'], 'booking_id' => $x['booking_id']], $a->fetchAll(PDO::FETCH_ASSOC));
    salesJson(['success' => true, 'from' => $r['from'], 'to' => $r['to'], 'person' => ['id' => $uid, 'name' => $u['name'] ?: $u['username'], 'role' => $u['role']],
               'boxes' => $box, 'lists' => $lists, 'timeline' => $timeline, 'is_me' => $uid === (string)$actor['id']]);
}
