<?php
/**
 * WOW GOA Online Sales - departments, sales roles, Sales Head account, /sales portal data.
 * The lead pipeline is in sales_pipeline.php, team / tasks / visits / reports in sales_work.php,
 * database steps in sales_schema.php.
 *
 * What this module does
 *   - Keeps a `departments` table (Online Sales active first; Offline, B2B, Group / Corporate / MICE
 *     and Influencer exist but stay inactive until their phase) and three columns on `users`:
 *     department_id, manager_id, is_available.
 *   - Two new roles: sales_head (one per department) and sales_executive (works under a head).
 *   - Super Admin creates a department's Sales Head. The temporary password is shown once and
 *     stored only as a hash (same rule as Phase 0 "Reset password").
 *   - The /sales portal reads: who am I, my department, my team (head only).
 *
 * Access rule (one place: salesScope)
 *   - Super Admin / Admin: every department.
 *   - Sales Head: their own department only.
 *   - Sales Executive: only themselves.
 *   - Everyone else: refused.
 *   Sales roles are NOT staff roles: every existing admin / staff / vendor action keeps refusing them.
 *
 * What it never does
 *   - No change to payments. Leads and bookings get sales columns only (see sales_pipeline.php).
 *   - No database structure change from a web request: run sales_migrate.php from the command line.
 *   - Never returns a password or password hash.
 */

const WG_SALES_ROLES = ['sales_head', 'sales_executive'];
const WG_SALES_ADMIN_ROLES = ['superadmin', 'super_admin', 'admin'];
const WG_SALES_SUPER_ROLES = ['superadmin', 'super_admin'];

/** Departments created by the migration: code => [name, active, sort]. Only Online Sales is active in Phase 1. */
const WG_SALES_DEPARTMENTS = [
    'online_sales'    => ['Online Sales', 1, 10],
    'offline_sales'   => ['Offline Sales', 0, 20],
    'b2b'             => ['B2B', 0, 30],
    'group_corporate' => ['Group / Corporate / MICE', 0, 40],
    'influencer'      => ['Influencer', 0, 50],
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function salesJson(array $data, int $code = 200): void {
    if ($code !== 200) http_response_code($code);
    header('Cache-Control: no-store');
    echo json_encode($data);
    exit;
}

function salesFail(string $msg, int $code = 400, array $extra = []): void {
    salesJson(array_merge(['success' => false, 'error' => $msg], $extra), $code);
}

function salesIsSqlite(PDO $pdo): bool {
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
}

function salesNow(): string {
    return gmdate('Y-m-d H:i:s');
}

function salesNewId(string $prefix): string {
    return $prefix . '_' . bin2hex(random_bytes(8));
}

function salesTableExists(PDO $pdo, string $table): bool {
    if (salesIsSqlite($pdo)) {
        $st = $pdo->prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?");
        $st->execute([$table]);
        return (bool)$st->fetchColumn();
    }
    $st = $pdo->prepare("SHOW TABLES LIKE ?");
    $st->execute([$table]);
    return (bool)$st->fetchColumn();
}

function salesColumnExists(PDO $pdo, string $table, string $col): bool {
    if (salesIsSqlite($pdo)) {
        foreach ($pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC) as $c) {
            if ($c['name'] === $col) return true;
        }
        return false;
    }
    $st = $pdo->prepare("SHOW COLUMNS FROM `$table` LIKE ?");
    $st->execute([$col]);
    return (bool)$st->fetch();
}

function salesRole(?array $actor): string {
    return is_array($actor) ? strtolower(trim((string)($actor['role'] ?? ''))) : '';
}

function salesIsAdmin(?array $actor): bool {
    return in_array(salesRole($actor), WG_SALES_ADMIN_ROLES, true);
}

function salesIsSuper(?array $actor): bool {
    return in_array(salesRole($actor), WG_SALES_SUPER_ROLES, true);
}

/** Only these fields of a user ever leave this module. */
function salesPublicUser(?array $u): ?array {
    if (!$u) return null;
    $out = [];
    foreach (['id', 'username', 'name', 'email', 'phone', 'role', 'status', 'department_id', 'manager_id',
              'is_available', 'created_at', 'approved_at', 'last_active_at'] as $k) {
        if (array_key_exists($k, $u)) $out[$k] = $u[$k];
    }
    if (isset($out['is_available'])) $out['is_available'] = (int)$out['is_available'] === 1;
    return $out;
}

function salesText($v, int $max): string {
    $s = trim(preg_replace('/\s+/', ' ', (string)$v));
    return function_exists('mb_substr') ? mb_substr($s, 0, $max) : substr($s, 0, $max);
}

// ---------------------------------------------------------------------------
// Schema (created only by sales_migrate.php; the web code only checks it is there)
// ---------------------------------------------------------------------------

/** Returns the list of steps; with $apply = true it performs the missing ones. Safe to run again. */
function salesMigrate(PDO $pdo, bool $apply): array {
    $sqlite = salesIsSqlite($pdo);
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $steps = [];

    $todo = function (string $what, callable $fn) use (&$steps, $apply) {
        $steps[] = ($apply ? 'DONE  ' : 'NEEDED ') . $what;
        if ($apply) $fn();
    };

    if (!salesTableExists($pdo, 'departments')) {
        $todo('create table departments', function () use ($pdo, $sqlite, $tail) {
            $pdo->exec("CREATE TABLE IF NOT EXISTS departments (
                id VARCHAR(40) PRIMARY KEY,
                code VARCHAR(40) NOT NULL UNIQUE,
                name VARCHAR(100) NOT NULL,
                head_user_id VARCHAR(50) DEFAULT NULL,
                is_active INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at VARCHAR(19) NOT NULL,
                updated_at VARCHAR(19) NOT NULL
            )$tail");
        });
    } else {
        $steps[] = 'OK     table departments exists';
    }

    foreach ([
        'department_id' => "VARCHAR(40) DEFAULT NULL",
        'manager_id'    => "VARCHAR(50) DEFAULT NULL",
        'is_available'  => "INTEGER NOT NULL DEFAULT 1",
        'signup_source' => "VARCHAR(20) DEFAULT NULL", // Part 2B: 'self_register' for accounts made on the register page
    ] as $col => $def) {
        if (!salesColumnExists($pdo, 'users', $col)) {
            $todo("add column users.$col", function () use ($pdo, $col, $def) {
                $pdo->exec("ALTER TABLE users ADD COLUMN $col $def");
            });
        } else {
            $steps[] = "OK     column users.$col exists";
        }
    }

    // Indexes (names are checked so a re-run never fails)
    // department_id only: users.status is TEXT on MySQL and cannot be part of a plain index.
    $indexes = ['idx_users_department' => 'users (department_id)', 'idx_users_manager' => 'users (manager_id)'];
    foreach ($indexes as $name => $on) {
        $exists = false;
        if ($sqlite) {
            $st = $pdo->prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?");
            $st->execute([$name]);
            $exists = (bool)$st->fetchColumn();
        } elseif (salesTableExists($pdo, 'users')) {
            $st = $pdo->prepare("SHOW INDEX FROM users WHERE Key_name = ?");
            $st->execute([$name]);
            $exists = (bool)$st->fetch();
        }
        if (!$exists) {
            $todo("create index $name", function () use ($pdo, $name, $on) {
                $pdo->exec("CREATE INDEX $name ON $on");
            });
        } else {
            $steps[] = "OK     index $name exists";
        }
    }

    if (!salesTableExists($pdo, 'sales_audit_log')) {
        $todo('create table sales_audit_log', function () use ($pdo, $sqlite, $tail) {
            $pdo->exec("CREATE TABLE IF NOT EXISTS sales_audit_log (
                id VARCHAR(40) PRIMARY KEY,
                actor_id VARCHAR(50) DEFAULT NULL,
                actor_role VARCHAR(30) DEFAULT NULL,
                action VARCHAR(50) NOT NULL,
                target_type VARCHAR(30) DEFAULT NULL,
                target_id VARCHAR(50) DEFAULT NULL,
                department_id VARCHAR(40) DEFAULT NULL,
                details TEXT,
                created_at VARCHAR(19) NOT NULL" . ($sqlite ? '' : ",
                KEY idx_sales_audit_target (target_type, target_id, created_at)") . "
            )$tail");
        });
    } else {
        $steps[] = 'OK     table sales_audit_log exists';
    }

    // Seed departments (only when the table exists, i.e. after the step above in --apply mode)
    if (salesTableExists($pdo, 'departments')) {
        $now = salesNow();
        foreach (WG_SALES_DEPARTMENTS as $code => [$name, $active, $sort]) {
            $st = $pdo->prepare("SELECT id FROM departments WHERE code = ?");
            $st->execute([$code]);
            if ($st->fetchColumn()) {
                $steps[] = "OK     department $code exists";
                continue;
            }
            $todo("add department $code ($name" . ($active ? ', active' : ', inactive') . ")", function () use ($pdo, $code, $name, $active, $sort, $now) {
                $pdo->prepare("INSERT INTO departments (id, code, name, head_user_id, is_active, sort_order, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)")
                    ->execute(['dept_' . $code, $code, $name, $active, $sort, $now, $now]);
            });
        }
    } elseif (!$apply) {
        $steps[] = 'NEEDED add the 5 departments (Online Sales active, the others inactive)';
    }

    // Full pipeline: leads columns, booking credit, activities, tasks, visits, work reports, settings
    require_once __DIR__ . '/sales_schema.php';
    salesSchemaSteps($pdo, $apply, $todo, $steps);
    salesSchemaSeed($pdo, $apply, $todo, $steps);
    salesOnlineSeedAndBackfill($pdo, $apply, $todo, $steps);

    return $steps;
}

function salesSchemaReady(PDO $pdo): bool {
    static $ready = null;
    if ($ready !== null) return $ready;
    $ready = salesTableExists($pdo, 'departments') && salesTableExists($pdo, 'sales_audit_log')
        && salesColumnExists($pdo, 'users', 'department_id') && salesColumnExists($pdo, 'users', 'manager_id')
        && salesColumnExists($pdo, 'users', 'is_available');
    return $ready;
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

/**
 * Which department(s) and people may this caller see?
 *   all       => true for Admin / Super Admin
 *   department_id => the head's / executive's own department
 *   self_only => true for an executive (sees only their own records)
 *   can_manage_team => head of that department, or Admin / Super Admin
 * Returns null for anyone else: the caller must refuse.
 */
function salesScope(PDO $pdo, ?array $actor): ?array {
    $role = salesRole($actor);
    if (in_array($role, WG_SALES_ADMIN_ROLES, true)) {
        return ['all' => true, 'department_id' => null, 'self_only' => false, 'can_manage_team' => true, 'role' => $role];
    }
    if (!in_array($role, WG_SALES_ROLES, true)) return null;
    $dept = (string)($actor['department_id'] ?? '');
    if ($dept === '') return null; // a sales account without a department sees nothing
    if ($role === 'sales_head') {
        return ['all' => false, 'department_id' => $dept, 'self_only' => false, 'can_manage_team' => true, 'role' => $role];
    }
    return ['all' => false, 'department_id' => $dept, 'self_only' => true, 'can_manage_team' => false, 'role' => $role];
}

/** May this caller read department $deptId at team level? */
function salesCanSeeDepartment(?array $scope, string $deptId): bool {
    if (!$scope) return false;
    if ($scope['all']) return true;
    return !$scope['self_only'] && $scope['department_id'] === $deptId;
}

function salesAudit(PDO $pdo, array $actor, string $action, ?string $targetType, ?string $targetId, ?string $deptId, array $details = []): void {
    $pdo->prepare("INSERT INTO sales_audit_log (id, actor_id, actor_role, action, target_type, target_id, department_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        ->execute([salesNewId('sal'), (string)($actor['id'] ?? ''), salesRole($actor), $action, $targetType, $targetId, $deptId,
                   json_encode($details, JSON_UNESCAPED_UNICODE), salesNow()]);
}

function salesLoadDepartment(PDO $pdo, string $id): ?array {
    $st = $pdo->prepare("SELECT * FROM departments WHERE id = ? LIMIT 1");
    $st->execute([$id]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

function salesLoadUser(PDO $pdo, string $id): ?array {
    if ($id === '') return null;
    $st = $pdo->prepare("SELECT * FROM users WHERE id = ? LIMIT 1");
    $st->execute([$id]);
    return $st->fetch(PDO::FETCH_ASSOC) ?: null;
}

/** Counts of a department's people by role and status (no personal data). */
function salesTeamCounts(PDO $pdo, string $deptId): array {
    $st = $pdo->prepare("SELECT role, status, COUNT(*) AS n FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive') GROUP BY role, status");
    $st->execute([$deptId]);
    $c = ['executives_active' => 0, 'executives_pending' => 0, 'executives_inactive' => 0, 'heads' => 0];
    foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $n = (int)$r['n'];
        $status = strtolower((string)$r['status']);
        if ($r['role'] === 'sales_head') { if ($status === 'active') $c['heads'] += $n; continue; }
        if ($status === 'active') $c['executives_active'] += $n;
        elseif ($status === 'pending') $c['executives_pending'] += $n;
        else $c['executives_inactive'] += $n;
    }
    return $c;
}

/** Part 2: "Online executives enabled" for a department row (default OFF). */
function salesOnlineExecsOn(PDO $pdo, array $dept): bool {
    $s = json_decode((string)($dept['settings'] ?? ''), true);
    return is_array($s) && !empty($s['online_executives_enabled']);
}

/** The department's current head (the user named in head_user_id, if still a sales head there). */
function salesDepartmentHead(PDO $pdo, array $dept): ?array {
    $u = salesLoadUser($pdo, (string)($dept['head_user_id'] ?? ''));
    if (!$u || $u['role'] !== 'sales_head' || (string)$u['department_id'] !== (string)$dept['id']) return null;
    return $u;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function salesHandleAction(PDO $pdo, string $action, array $payload): void {
    if (!salesSchemaReady($pdo)) {
        salesFail('Online Sales is not set up on this server yet. Run backend/sales_migrate.php --apply from the command line.', 503);
    }
    // Part 2B: the register page works without a session
    if ($action === 'sales_register' || $action === 'sales_register_options') {
        require_once __DIR__ . '/sales_schema.php';
        require_once __DIR__ . '/sales_pipeline.php';
        require_once __DIR__ . '/sales_accounts.php';
        salesAccountsPublicAction($pdo, $action, $payload);
        return;
    }
    $actor = authenticateRequest($pdo, false);
    if (!$actor) salesFail('Unauthorized: please sign in.', 401);
    $scope = salesScope($pdo, $actor);
    if (!$scope) salesFail('Forbidden: your account has no access to Online Sales.', 403);

    switch ($action) {
        case 'sales_me':
            salesActionMe($pdo, $actor, $scope);
            break;
        case 'sales_team':
            salesActionTeam($pdo, $actor, $scope, $payload);
            break;
        case 'sales_admin_departments':
            salesActionAdminDepartments($pdo, $actor, $scope);
            break;
        case 'sales_admin_create_head':
            salesActionAdminCreateHead($pdo, $actor, $payload);
            break;
        default:
            // Full pipeline: leads, bookings credit, team, tasks, visits, reports, performance, settings
            require_once __DIR__ . '/sales_schema.php';
            if (!salesPipelineSchemaReady($pdo)) {
                salesFail('Online Sales is not fully set up on this server yet. Run backend/sales_migrate.php --apply from the command line.', 503);
            }
            require_once __DIR__ . '/sales_online.php';
            if (salesOnlineAction($pdo, $action, $actor, $scope, $payload)) return;
            if (strpos($action, 'sales_booking_') === 0) { // Part 3: booking full info, supplier costs, vendor send status
                require_once __DIR__ . '/sales_booking_info.php';
                if (salesBookingInfoAction($pdo, $action, $actor, $scope, $payload)) return;
            }
            require_once __DIR__ . '/sales_pipeline.php';
            require_once __DIR__ . '/sales_work.php';
            if (strpos($action, 'sales_omis_') === 0) { // Part 4: Online MIS, ad spend, targets
                require_once __DIR__ . '/sales_online_mis.php';
                if (salesOnlineMisAction($pdo, $action, $actor, $scope, $payload)) return;
            }
            if (strpos($action, 'sales_wt_') === 0) { // Part 5: work tracking (My Work / Team Work / Head Work)
                require_once __DIR__ . '/sales_work_tracking.php';
                if (salesWorkTrackingAction($pdo, $action, $actor, $scope, $payload)) return;
            }
            require_once __DIR__ . '/sales_accounts.php';
            if (salesAccountsAction($pdo, $action, $actor, $scope, $payload)) return; // Part 2B approvals + account status
            if (salesPipelineAction($pdo, $action, $actor, $scope, $payload)) return;
            if (salesWorkAction($pdo, $action, $actor, $scope, $payload)) return;
            require_once __DIR__ . '/sales_quotes.php';
            if (salesQuotesAction($pdo, $action, $actor, $scope, $payload)) return;
            salesFail('Unknown Online Sales action.', 404);
    }
}

/** sales_me: the signed-in sales user's own profile, department and (head only) team counts. */
function salesActionMe(PDO $pdo, array $actor, array $scope): void {
    if ($scope['all']) salesFail('This portal is for Online Sales staff. Admins use the Online Sales section of their dashboard.', 403);
    $dept = salesLoadDepartment($pdo, $scope['department_id']);
    if (!$dept) salesFail('Your department no longer exists. Please contact the administrator.', 403);
    $head = salesDepartmentHead($pdo, $dept);
    $manager = salesLoadUser($pdo, (string)($actor['manager_id'] ?? ''));
    salesJson([
        'success' => true,
        'user' => salesPublicUser($actor),
        'department' => ['id' => $dept['id'], 'code' => $dept['code'], 'name' => $dept['name'], 'is_active' => (int)$dept['is_active'] === 1],
        'head' => $head ? ['id' => $head['id'], 'name' => $head['name'] ?: $head['username']] : null,
        'manager' => $manager ? ['id' => $manager['id'], 'name' => $manager['name'] ?: $manager['username']] : null,
        'team' => $scope['can_manage_team'] ? salesTeamCounts($pdo, $dept['id']) : null,
        'online_executives_enabled' => salesOnlineExecsOn($pdo, $dept),
        'is_online_department' => (string)$dept['code'] === 'online_sales',
    ]);
}

/** sales_team { department_id? }: the people of a department. Head: own department. Admin: any. Executive: refused. */
function salesActionTeam(PDO $pdo, array $actor, array $scope, array $payload): void {
    if ($scope['self_only']) salesFail('Forbidden: only the Sales Head can see the team.', 403);
    $deptId = $scope['all'] ? trim((string)($payload['department_id'] ?? '')) : $scope['department_id'];
    if ($deptId === '') salesFail('Choose a department.', 400);
    if (!salesCanSeeDepartment($scope, $deptId)) salesFail('Forbidden: this is not your department.', 403);
    $dept = salesLoadDepartment($pdo, $deptId);
    if (!$dept) salesFail('Department not found.', 404);

    $st = $pdo->prepare("SELECT * FROM users WHERE department_id = ? AND role IN ('sales_head', 'sales_executive')
                         ORDER BY CASE WHEN role = 'sales_head' THEN 0 ELSE 1 END, name, username");
    $st->execute([$deptId]);
    $members = array_map('salesPublicUser', $st->fetchAll(PDO::FETCH_ASSOC));
    salesJson(['success' => true, 'department' => ['id' => $dept['id'], 'name' => $dept['name']], 'members' => $members,
               'counts' => salesTeamCounts($pdo, $deptId)]);
}

/** sales_admin_departments: every department with its head and team counts. Admin / Super Admin. */
function salesActionAdminDepartments(PDO $pdo, array $actor, array $scope): void {
    if (!$scope['all']) salesFail('Forbidden: Admin or Super Admin only.', 403);
    $rows = $pdo->query("SELECT * FROM departments ORDER BY sort_order, name")->fetchAll(PDO::FETCH_ASSOC);
    $out = [];
    foreach ($rows as $d) {
        $head = salesDepartmentHead($pdo, $d);
        $out[] = [
            'id' => $d['id'], 'code' => $d['code'], 'name' => $d['name'], 'is_active' => (int)$d['is_active'] === 1,
            'head' => $head ? salesPublicUser($head) : null,
            'counts' => salesTeamCounts($pdo, $d['id']),
            'online_executives_enabled' => salesOnlineExecsOn($pdo, $d),
        ];
    }
    salesJson(['success' => true, 'departments' => $out, 'can_create_head' => salesIsSuper($actor), 'can_change_head' => salesIsSuper($actor)]);
}

/** Checks the details of a NEW head account (name, username, email, 10-digit mobile, all unique). */
function salesValidateNewHead(PDO $pdo, array $payload): array {
    $name = salesText($payload['name'] ?? '', 100);
    $username = strtolower(trim((string)($payload['username'] ?? '')));
    $email = strtolower(trim((string)($payload['email'] ?? '')));
    $phone = preg_replace('/\D/', '', (string)($payload['phone'] ?? ''));
    if (strlen($phone) > 10) $phone = substr($phone, -10);
    if (strlen($name) < 2) salesFail('Enter the full name.', 400);
    if (!preg_match('/^[a-z0-9._-]{3,40}$/', $username)) salesFail('Username: 3 to 40 characters, letters, numbers, dot, dash or underscore.', 400);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) salesFail('Enter a valid email address.', 400);
    if (!preg_match('/^[6-9][0-9]{9}$/', $phone)) salesFail('Enter a valid 10-digit Indian mobile number.', 400);
    // Unique sign-in identifiers: login accepts username, email or phone.
    $st = $pdo->prepare("SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? OR (phone <> '' AND (phone = ? OR phone LIKE ?)) LIMIT 1");
    $st->execute([$username, $email, $phone, '%' . $phone]);
    $taken = $st->fetchColumn();
    $st->closeCursor();
    if ($taken) salesFail('An account with this username, email or mobile number already exists.', 409);
    return ['name' => $name, 'username' => $username, 'email' => $email, 'phone' => $phone];
}

/** Inserts an active Sales Head account (caller holds the transaction). Returns the new id. */
function salesInsertHeadUser(PDO $pdo, array $actor, string $deptId, array $v, string $temp): string {
    $id = salesNewId('sh');
    $now = salesNow();
    $pdo->prepare("INSERT INTO users (id, username, name, email, phone, password_hash, plain_password, role, status, kyc_status,
                     admin_id, created_at, approved_at, approved_by, department_id, manager_id, is_available)
                   VALUES (?, ?, ?, ?, ?, ?, NULL, 'sales_head', 'active', 'verified', 'admin', ?, ?, ?, ?, NULL, 1)")
        ->execute([$id, $v['username'], $v['name'], $v['email'], $v['phone'], password_hash($temp, PASSWORD_DEFAULT), $now, $now,
                   (string)($actor['id'] ?? ''), $deptId]);
    require_once __DIR__ . '/account_setup.php';
    wgMarkTemporaryPassword($pdo, $id); // Part 2B: must choose their own password at the first sign-in
    return $id;
}

/**
 * sales_admin_create_head { department_id, name, username, email, phone }  - Super Admin only.
 * Creates the department's Sales Head with a random temporary password, shown once.
 * Refused while the department already has an active or pending head.
 */
function salesActionAdminCreateHead(PDO $pdo, array $actor, array $payload): void {
    if (!salesIsSuper($actor)) {
        salesFail('Forbidden: only the Super Admin can create a Sales Head.', 403);
    }
    $deptId = trim((string)($payload['department_id'] ?? ''));
    $dept = $deptId !== '' ? salesLoadDepartment($pdo, $deptId) : null;
    if (!$dept) salesFail('Department not found.', 404);
    if ((int)$dept['is_active'] !== 1) salesFail('This department is not active yet.', 400);
    $v = salesValidateNewHead($pdo, $payload);
    $username = $v['username'];

    $current = salesDepartmentHead($pdo, $dept);
    if ($current && in_array(strtolower((string)$current['status']), ['active', 'pending'], true)) {
        salesFail('This department already has a Sales Head (' . ($current['name'] ?: $current['username']) . '). Use "Change Head" to replace them.', 409);
    }

    $temp = wgTemporaryPassword();
    $now = salesNow();
    $pdo->beginTransaction();
    try {
        $id = salesInsertHeadUser($pdo, $actor, (string)$dept['id'], $v, $temp);
        $pdo->prepare("UPDATE departments SET head_user_id = ?, updated_at = ? WHERE id = ?")->execute([$id, $now, $dept['id']]);
        salesAudit($pdo, $actor, 'create_head', 'user', $id, $dept['id'], ['username' => $username, 'replaced' => $current['id'] ?? null]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        error_log('WOWGOA sales: create head failed: ' . $e->getMessage());
        salesFail('Could not create the account. Nothing was saved.', 500);
    }
    if (function_exists('wgAccountAudit')) wgAccountAudit($pdo, 'create_sales_head', 'success', $actor, 'users', $id, 'sales_head');
    $mail = wgSendSetPasswordLink($pdo, salesLoadUser($pdo, $id), $actor, 'new_account'); // Part 2B: a link, never the password

    salesJson([
        'success' => true,
        'user' => salesPublicUser(salesLoadUser($pdo, $id)),
        'temporary_password' => $temp,
        'set_link_emailed' => $mail['sent'],
        'message' => 'Sales Head created. Give this temporary password to them now: it will not be shown again. ' . wgSetLinkNote($mail),
    ]);
}
