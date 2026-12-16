<?php
/**
 * WOW GOA Online Sales - database steps for the full pipeline (leads, activities, bookings credit,
 * tasks, field visits, work reports, department settings). Run only by sales_migrate.php.
 * Every step checks first, so running it again changes nothing. No row is deleted or rewritten,
 * except that Online Sales gets its default settings and its "leads from" start time once.
 */

const WG_SALES_DEFAULT_SETTINGS = [
    'work_start' => '09:00',            // working hours, India time
    'work_end' => '21:00',
    'first_response_minutes' => 15,     // target for the first call / message
    'alert_minutes' => 30,              // Sales Head is alerted after this
    'auto_assign' => true,              // share new leads among available executives
    'exec_approval' => 'admin',         // 'admin' = Admin also approves each executive; 'head' = Sales Head is enough
    'field_visits_enabled' => false,    // selfie + GPS check-in (needs each person's consent)
    'photo_keep_days' => 180,           // Part 6: selfies older than this are deleted by sales_cleanup.php
    'report_cutoff' => '20:00',         // Part 6: daily report not sent by this time (India) -> alert to the Head / Super Admin
    'visit_poor_accuracy_m' => 100,     // Part 6: GPS worse than this marks a visit "suspicious"
    'visit_purposes' => ['Customer meeting', 'Vendor visit', 'Hotel check', 'Agent meeting', 'Other'],
    'online_executives_enabled' => false, // Part 2: OFF = the Online Head handles every booking; ON = Head assigns bookings to executives (Super Admin switches it)
];

function salesSchemaSteps(PDO $pdo, bool $apply, callable $todo, array &$steps): void {
    $sqlite = salesIsSqlite($pdo);
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';

    $addCol = function (string $table, string $col, string $def) use ($pdo, $todo, $apply, &$steps) {
        if (!salesTableExists($pdo, $table)) { $steps[] = ($apply ? "SKIP   table $table missing (column $col)" : "NEEDED add column $table.$col"); return; }
        if (salesColumnExists($pdo, $table, $col)) { $steps[] = "OK     column $table.$col exists"; return; }
        $todo("add column $table.$col", function () use ($pdo, $table, $col, $def) {
            $pdo->exec("ALTER TABLE $table ADD COLUMN $col $def");
        });
    };
    $addIndex = function (string $table, string $name, string $cols, bool $unique = false) use ($pdo, $sqlite, $todo, &$steps) {
        if (!salesTableExists($pdo, $table)) return;
        if ($sqlite) {
            $st = $pdo->prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?");
            $st->execute([$name]);
            $exists = (bool)$st->fetchColumn();
        } else {
            $st = $pdo->prepare("SHOW INDEX FROM $table WHERE Key_name = ?");
            $st->execute([$name]);
            $exists = (bool)$st->fetch();
        }
        if ($exists) { $steps[] = "OK     index $name exists"; return; }
        $todo("create " . ($unique ? 'unique ' : '') . "index $name", function () use ($pdo, $table, $name, $cols, $unique) {
            $pdo->exec("CREATE " . ($unique ? 'UNIQUE ' : '') . "INDEX $name ON $table ($cols)");
        });
    };
    $addTable = function (string $table, string $body) use ($pdo, $tail, $todo, &$steps) {
        if (salesTableExists($pdo, $table)) { $steps[] = "OK     table $table exists"; return; }
        $todo("create table $table", function () use ($pdo, $table, $body, $tail) {
            $pdo->exec("CREATE TABLE IF NOT EXISTS $table ($body)$tail");
        });
    };

    // Department settings and the moment from which new website leads go to the department
    $addCol('departments', 'settings', 'TEXT');
    $addCol('departments', 'leads_from', 'VARCHAR(19) DEFAULT NULL');

    // One lead record: the existing `leads` table gets the sales pipeline columns
    foreach ([
        'sales_department_id' => 'VARCHAR(40) DEFAULT NULL',
        'sales_owner_id' => 'VARCHAR(50) DEFAULT NULL',
        'sales_stage' => 'VARCHAR(20) DEFAULT NULL',
        'sales_lead_type' => "VARCHAR(20) DEFAULT NULL",
        'sales_routed_at' => 'VARCHAR(19) DEFAULT NULL',
        'sales_assigned_at' => 'VARCHAR(19) DEFAULT NULL',
        'sales_first_response_at' => 'VARCHAR(19) DEFAULT NULL',
        'sales_last_activity_at' => 'VARCHAR(19) DEFAULT NULL',
        'sales_next_followup_at' => 'VARCHAR(19) DEFAULT NULL',
        'sales_followup_note' => 'VARCHAR(255) DEFAULT NULL',
        'sales_lost_reason' => 'VARCHAR(255) DEFAULT NULL',
        'sales_won_booking_id' => 'VARCHAR(80) DEFAULT NULL',
        'sales_won_value' => 'DECIMAL(12,2) DEFAULT NULL',
        'sales_closed_at' => 'VARCHAR(19) DEFAULT NULL',
        'sales_duplicate_of' => 'VARCHAR(80) DEFAULT NULL',
        'sales_phone10' => 'VARCHAR(10) DEFAULT NULL',
    ] as $c => $d) $addCol('leads', $c, $d);
    $addIndex('leads', 'idx_leads_sales_dept', 'sales_department_id, sales_stage');
    $addIndex('leads', 'idx_leads_sales_owner', 'sales_owner_id');
    $addIndex('leads', 'idx_leads_sales_phone', 'sales_phone10');

    // Booking credit: which lead, who sold it, who helped
    $addCol('bookings', 'lead_id', 'VARCHAR(80) DEFAULT NULL');
    $addCol('bookings', 'sold_by_user_id', 'VARCHAR(50) DEFAULT NULL');
    $addCol('bookings', 'assist_user_id', 'VARCHAR(50) DEFAULT NULL');
    $addIndex('bookings', 'idx_bookings_sold_by', 'sold_by_user_id');

    $addTable('sales_activities', "
        id VARCHAR(40) PRIMARY KEY,
        lead_id VARCHAR(80) DEFAULT NULL,
        department_id VARCHAR(40) DEFAULT NULL,
        user_id VARCHAR(50) DEFAULT NULL,
        type VARCHAR(30) NOT NULL,
        outcome VARCHAR(40) DEFAULT NULL,
        notes TEXT,
        created_at VARCHAR(19) NOT NULL");
    $addIndex('sales_activities', 'idx_sales_act_lead', 'lead_id, created_at');
    $addIndex('sales_activities', 'idx_sales_act_user', 'user_id, created_at');

    $addTable('sales_tasks', "
        id VARCHAR(40) PRIMARY KEY,
        department_id VARCHAR(40) NOT NULL,
        assigned_to VARCHAR(50) NOT NULL,
        created_by VARCHAR(50) NOT NULL,
        lead_id VARCHAR(80) DEFAULT NULL,
        title VARCHAR(200) NOT NULL,
        description TEXT,
        priority VARCHAR(10) NOT NULL DEFAULT 'normal',
        due_at VARCHAR(19) DEFAULT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'open',
        completion_note TEXT,
        evidence_photo VARCHAR(120) DEFAULT NULL,
        completed_at VARCHAR(19) DEFAULT NULL,
        review_status VARCHAR(20) DEFAULT NULL,
        reviewed_by VARCHAR(50) DEFAULT NULL,
        reviewed_at VARCHAR(19) DEFAULT NULL,
        review_note VARCHAR(255) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL");
    $addIndex('sales_tasks', 'idx_sales_tasks_assignee', 'assigned_to, status');
    $addIndex('sales_tasks', 'idx_sales_tasks_dept', 'department_id, status');

    $addTable('sales_visits', "
        id VARCHAR(40) PRIMARY KEY,
        department_id VARCHAR(40) NOT NULL,
        user_id VARCHAR(50) NOT NULL,
        lead_id VARCHAR(80) DEFAULT NULL,
        purpose VARCHAR(200) DEFAULT NULL,
        check_in_at VARCHAR(19) NOT NULL,
        check_in_lat DECIMAL(10,7) DEFAULT NULL,
        check_in_lng DECIMAL(10,7) DEFAULT NULL,
        check_in_accuracy INTEGER DEFAULT NULL,
        check_in_photo VARCHAR(120) DEFAULT NULL,
        check_out_at VARCHAR(19) DEFAULT NULL,
        check_out_lat DECIMAL(10,7) DEFAULT NULL,
        check_out_lng DECIMAL(10,7) DEFAULT NULL,
        check_out_accuracy INTEGER DEFAULT NULL,
        check_out_photo VARCHAR(120) DEFAULT NULL,
        notes TEXT,
        created_at VARCHAR(19) NOT NULL");
    $addIndex('sales_visits', 'idx_sales_visits_user', 'user_id, check_in_at');

    $addTable('sales_consents', "
        user_id VARCHAR(50) PRIMARY KEY,
        visits_consent_at VARCHAR(19) DEFAULT NULL,
        consent_version VARCHAR(20) DEFAULT NULL");

    $addTable('sales_work_reports', "
        id VARCHAR(40) PRIMARY KEY,
        user_id VARCHAR(50) NOT NULL,
        department_id VARCHAR(40) NOT NULL,
        report_date VARCHAR(10) NOT NULL,
        summary_json TEXT,
        notes TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'submitted',
        submitted_at VARCHAR(19) DEFAULT NULL,
        reviewed_by VARCHAR(50) DEFAULT NULL,
        reviewed_at VARCHAR(19) DEFAULT NULL,
        review_note VARCHAR(255) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL");
    $addIndex('sales_work_reports', 'idx_sales_reports_user_date', 'user_id, report_date');
    $addIndex('sales_work_reports', 'idx_sales_reports_dept', 'department_id, report_date');

    // Quotations (CRM part 2): a priced offer made from a lead. Revising a sent quote makes a new version.
    $addTable('sales_quotes', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        quote_no VARCHAR(30) NOT NULL,
        lead_id VARCHAR(80) NOT NULL,
        department_id VARCHAR(40) NOT NULL,
        created_by VARCHAR(50) NOT NULL,
        version INT NOT NULL DEFAULT 1,
        revision_of VARCHAR(40) DEFAULT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'draft',
        title VARCHAR(150) DEFAULT NULL,
        customer_name VARCHAR(120) DEFAULT NULL,
        customer_phone VARCHAR(20) DEFAULT NULL,
        customer_email VARCHAR(150) DEFAULT NULL,
        travel_from VARCHAR(10) DEFAULT NULL,
        travel_to VARCHAR(10) DEFAULT NULL,
        adults INT NOT NULL DEFAULT 0,
        children INT NOT NULL DEFAULT 0,
        items_json TEXT,
        subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
        discount DECIMAL(12,2) NOT NULL DEFAULT 0,
        tax_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
        tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        total DECIMAL(12,2) NOT NULL DEFAULT 0,
        valid_until VARCHAR(10) DEFAULT NULL,
        notes TEXT,
        terms TEXT,
        sent_at VARCHAR(19) DEFAULT NULL,
        decided_at VARCHAR(19) DEFAULT NULL,
        decided_by VARCHAR(50) DEFAULT NULL,
        reject_reason VARCHAR(255) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) NOT NULL");
    $addIndex('sales_quotes', 'idx_sales_quotes_lead', 'lead_id');
    $addIndex('sales_quotes', 'idx_sales_quotes_dept', 'department_id, status');

    // ---- Online Sales = direct bookings (Part 1): where each booking came from and whose it is ----
    // lead_sources: Meta, Google, ... (Super Admin edits). On MySQL it copies the bookings table's
    // collation so the foreign key from bookings.source_id can be created.
    $srcTail = $tail;
    if (!$sqlite && salesTableExists($pdo, 'bookings')) {
        $st = $pdo->prepare("SELECT ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'");
        $st->execute();
        if ($bt = $st->fetch(PDO::FETCH_ASSOC)) {
            $coll = preg_replace('/[^a-z0-9_]/i', '', (string)$bt['TABLE_COLLATION']);
            $cs = strtok($coll, '_');
            if ($coll !== '' && $cs) $srcTail = " ENGINE=InnoDB DEFAULT CHARSET=$cs COLLATE=$coll";
        }
    }
    if (salesTableExists($pdo, 'lead_sources')) { $steps[] = 'OK     table lead_sources exists'; }
    else $todo('create table lead_sources', function () use ($pdo, $srcTail) {
        $pdo->exec("CREATE TABLE IF NOT EXISTS lead_sources (
            id VARCHAR(40) NOT NULL PRIMARY KEY,
            name VARCHAR(60) NOT NULL,
            channel VARCHAR(10) NOT NULL DEFAULT 'Online',
            match_keys VARCHAR(255) DEFAULT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at VARCHAR(19) NOT NULL,
            updated_at VARCHAR(19) NOT NULL)$srcTail");
    });
    $addIndex('lead_sources', 'uq_lead_sources_name', 'name', true);

    $bookingCols = [
        'channel' => "VARCHAR(10) NOT NULL DEFAULT 'Online'",
        'utm_source' => 'VARCHAR(100) DEFAULT NULL',
        'utm_medium' => 'VARCHAR(100) DEFAULT NULL',
        'utm_campaign' => 'VARCHAR(150) DEFAULT NULL',
        'source_id' => 'VARCHAR(40) DEFAULT NULL' . ($sqlite ? ' REFERENCES lead_sources(id)' : ''),
        'head_user_id' => 'VARCHAR(50) DEFAULT NULL',
        'handled_by_user_id' => 'VARCHAR(50) DEFAULT NULL',
        'assigned_by' => 'VARCHAR(50) DEFAULT NULL',
        'assigned_at' => 'VARCHAR(19) DEFAULT NULL',
    ];
    foreach ($bookingCols as $c => $d) $addCol('bookings', $c, $d);

    // Part 2: every change of a department head (who, when, old head, new head). Bookings keep the
    // head they were made under; this history lets the system tell a past head from an unknown one.
    $addTable('sales_head_history', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        department_id VARCHAR(40) NOT NULL,
        old_head_user_id VARCHAR(50) DEFAULT NULL,
        new_head_user_id VARCHAR(50) NOT NULL,
        old_head_action VARCHAR(20) DEFAULT NULL,
        changed_by VARCHAR(50) NOT NULL,
        changed_at VARCHAR(19) NOT NULL,
        note VARCHAR(255) DEFAULT NULL");
    $addIndex('sales_head_history', 'idx_sales_head_history_dept', 'department_id, changed_at');

    // Part 3: supplier cost lines of a booking (Admin / Super Admin enter them; every change -> sales_audit_log).
    // vendor_id = a vendors / vendor-login id, or NULL for a supplier typed by name; vendor_name keeps the name shown.
    $addTable('booking_supplier_costs', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        booking_id VARCHAR(50) NOT NULL,
        vendor_id VARCHAR(80) DEFAULT NULL,
        vendor_name VARCHAR(150) DEFAULT NULL,
        service_type VARCHAR(30) NOT NULL,
        amount DECIMAL(12,2) NOT NULL,
        note VARCHAR(255) DEFAULT NULL,
        created_by VARCHAR(50) NOT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) DEFAULT NULL");
    $addIndex('booking_supplier_costs', 'idx_booking_supplier_costs_booking', 'booking_id');

    // Part 3: every time a booking is sent to its vendor (automatically when booked / verified, or again by an
    // Admin), sent or failed. Before this table existed the only trace was the vendor's notification.
    $addTable('booking_vendor_sends', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        booking_id VARCHAR(50) NOT NULL,
        vendor_id VARCHAR(80) DEFAULT NULL,
        recipient_user_id VARCHAR(80) DEFAULT NULL,
        method VARCHAR(10) NOT NULL,
        channel VARCHAR(20) NOT NULL,
        status VARCHAR(10) NOT NULL,
        trigger_event VARCHAR(30) DEFAULT NULL,
        error VARCHAR(255) DEFAULT NULL,
        created_by VARCHAR(50) DEFAULT NULL,
        created_at VARCHAR(19) NOT NULL");
    $addIndex('booking_vendor_sends', 'idx_booking_vendor_sends_booking', 'booking_id, created_at');

    // Part 4: Online MIS. Ad spend per month and booking source (Super Admin only) and monthly targets per person.
    $addTable('sales_ad_spend', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        month VARCHAR(7) NOT NULL,
        source_id VARCHAR(40) NOT NULL,
        amount DECIMAL(12,2) NOT NULL,
        notes VARCHAR(255) DEFAULT NULL,
        created_by VARCHAR(50) NOT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) DEFAULT NULL");
    $addIndex('sales_ad_spend', 'uq_sales_ad_spend_month_source', 'month, source_id', true);
    $addTable('sales_targets', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        user_id VARCHAR(50) NOT NULL,
        month VARCHAR(7) NOT NULL,
        target_value DECIMAL(12,2) NOT NULL,
        created_by VARCHAR(50) NOT NULL,
        created_at VARCHAR(19) NOT NULL,
        updated_at VARCHAR(19) DEFAULT NULL");
    $addIndex('sales_targets', 'uq_sales_targets_user_month', 'user_id, month', true);

    // Part 5: work tracking. The existing activity log and tasks are extended (not duplicated): an activity or a
    // task can belong to an online booking; the person doing a task can leave a progress note.
    $addCol('sales_activities', 'booking_id', 'VARCHAR(50) DEFAULT NULL');
    $addIndex('sales_activities', 'idx_sales_act_booking', 'booking_id, created_at');
    $addCol('sales_tasks', 'booking_id', 'VARCHAR(50) DEFAULT NULL');
    $addCol('sales_tasks', 'progress_note', 'TEXT');
    $addIndex('sales_tasks', 'idx_sales_tasks_booking', 'booking_id');

    // Part 6: field visits (existing sales_visits table, extended) and daily reports (existing sales_work_reports).
    foreach ([
        ['booking_id', 'VARCHAR(50) DEFAULT NULL'], ['customer_name', 'VARCHAR(150) DEFAULT NULL'], ['vendor_id', 'VARCHAR(80) DEFAULT NULL'],
        ['check_in_address', 'VARCHAR(300) DEFAULT NULL'], ['check_out_address', 'VARCHAR(300) DEFAULT NULL'],
        ['outcome', 'VARCHAR(40) DEFAULT NULL'], ['next_step', 'VARCHAR(300) DEFAULT NULL'], ['duration_min', 'INTEGER DEFAULT NULL'],
        ['suspicious_flag', 'INTEGER NOT NULL DEFAULT 0'], ['suspicious_reason', 'VARCHAR(200) DEFAULT NULL'],
    ] as [$c, $d]) $addCol('sales_visits', $c, $d);
    $addIndex('sales_visits', 'idx_sales_visits_dept_day', 'department_id, check_in_at');
    $addCol('sales_work_reports', 'head_comment', 'VARCHAR(500) DEFAULT NULL');
    $addCol('sales_work_reports', 'alert_sent_at', 'VARCHAR(19) DEFAULT NULL');
    $addTable('sales_report_alerts', "
        id VARCHAR(40) NOT NULL PRIMARY KEY,
        user_id VARCHAR(50) NOT NULL,
        report_date VARCHAR(10) NOT NULL,
        alerted_user_id VARCHAR(50) NOT NULL,
        created_at VARCHAR(19) NOT NULL");
    $addIndex('sales_report_alerts', 'uq_sales_report_alerts', 'user_id, report_date, alerted_user_id', true);
    $addIndex('bookings', 'idx_bookings_channel_created', 'channel, created_at');
    $addIndex('bookings', 'idx_bookings_source', 'source_id');
    $addIndex('bookings', 'idx_bookings_head', 'head_user_id');
    $addIndex('bookings', 'idx_bookings_handled', 'handled_by_user_id');

    // MySQL: real foreign key bookings.source_id -> lead_sources.id (SQLite gets REFERENCES on the column).
    if (!$sqlite && salesTableExists($pdo, 'bookings') && salesTableExists($pdo, 'lead_sources') && salesColumnExists($pdo, 'bookings', 'source_id')) {
        $st = $pdo->prepare("SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings' AND CONSTRAINT_NAME = 'fk_bookings_source'");
        $st->execute();
        if ((int)$st->fetchColumn() > 0) { $steps[] = 'OK     foreign key fk_bookings_source exists'; }
        else {
            $eng = $pdo->query("SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'")->fetchColumn();
            if (strcasecmp((string)$eng, 'InnoDB') !== 0) $steps[] = "SKIP   foreign key fk_bookings_source (bookings table is $eng, not InnoDB; index only)";
            else $todo('add foreign key fk_bookings_source (bookings.source_id -> lead_sources.id)', function () use ($pdo) {
                $pdo->exec("ALTER TABLE bookings ADD CONSTRAINT fk_bookings_source FOREIGN KEY (source_id) REFERENCES lead_sources (id) ON UPDATE CASCADE ON DELETE RESTRICT");
            });
        }
    }
}

/** Default sources. match_keys = utm_source values (lower case, comma separated) that mean this source. */
const WG_ONLINE_DEFAULT_SOURCES = [
    'src_meta'      => ['Meta', 'meta,facebook,fb,fb_ads,facebook_ads,meta_ads', 10],
    'src_google'    => ['Google', 'google,google_ads,googleads,adwords,gads', 20],
    'src_instagram' => ['Instagram', 'instagram,ig,insta', 30],
    'src_website'   => ['Website', 'website,direct,organic,wowgoa', 40],
    'src_whatsapp'  => ['WhatsApp', 'whatsapp,wa', 50],
    'src_other'     => ['Other', '', 90],
];

/**
 * Seed the sources once, then backfill bookings that have no source yet (safe to run again: a row
 * is touched only while its source_id is empty, and B2B / vendor rows always get the same answer).
 *   - B2B bookings                      -> channel B2B (no Online Head)
 *   - bookings entered by a vendor (PMS) -> channel Vendor
 *   - package child rows                -> the parent's channel, never their own head / source
 *   - every other (website) booking     -> channel Online, source Website, head = current Online Head
 */
function salesOnlineSeedAndBackfill(PDO $pdo, bool $apply, callable $todo, array &$steps): void {
    $sqlite = salesIsSqlite($pdo);
    if (!salesTableExists($pdo, 'lead_sources') || !salesColumnExists($pdo, 'bookings', 'source_id')) {
        if (!$apply) $steps[] = 'NEEDED seed lead sources and backfill existing bookings (after the steps above)';
        return;
    }
    $now = salesNow();
    foreach (WG_ONLINE_DEFAULT_SOURCES as $id => [$name, $keys, $sort]) {
        $st = $pdo->prepare("SELECT COUNT(*) FROM lead_sources WHERE id = ? OR LOWER(name) = LOWER(?)");
        $st->execute([$id, $name]);
        if ((int)$st->fetchColumn() > 0) { $steps[] = "OK     source $name exists"; continue; }
        $todo("add source $name", function () use ($pdo, $id, $name, $keys, $sort, $now) {
            $pdo->prepare("INSERT INTO lead_sources (id, name, channel, match_keys, active, sort_order, created_at, updated_at) VALUES (?, ?, 'Online', ?, 1, ?, ?, ?)")
                ->execute([$id, $name, $keys !== '' ? $keys : null, $sort, $now, $now]);
        });
    }

    $master = "(parent_booking_id IS NULL OR parent_booking_id = '')";
    $todoRows = (int)$pdo->query("SELECT COUNT(*) FROM bookings WHERE source_id IS NULL AND $master AND channel NOT IN ('B2B', 'Vendor')")->fetchColumn();
    $b2b = (int)$pdo->query("SELECT COUNT(*) FROM bookings WHERE $master AND UPPER(COALESCE(booking_channel, '')) = 'B2B' AND channel <> 'B2B'")->fetchColumn();
    if ($todoRows === 0 && $b2b === 0) { $steps[] = 'OK     existing bookings already have channel / source / head'; return; }

    require_once __DIR__ . '/sales_actions.php';
    $dept = $pdo->query("SELECT * FROM departments WHERE code = 'online_sales' LIMIT 1")->fetch(PDO::FETCH_ASSOC) ?: null;
    $head = $dept ? salesDepartmentHead($pdo, $dept) : null;
    $headId = $head['id'] ?? null;
    $website = $pdo->query("SELECT id FROM lead_sources WHERE id = 'src_website' OR LOWER(name) = 'website' ORDER BY CASE WHEN id = 'src_website' THEN 0 ELSE 1 END LIMIT 1")->fetchColumn() ?: null;
    $todo("backfill existing bookings: B2B -> B2B, vendor-entered -> Vendor, the rest -> Online / Website / Online Head "
        . ($headId ?: '(none yet: head left empty)') . " ($todoRows rows to check)", function () use ($pdo, $master, $headId, $website, $sqlite) {
        // Vendor accounts (hotel PMS walk-ins are typed in by a vendor, never by a customer)
        $vendorIds = $pdo->query("SELECT id FROM users WHERE role IN ('vendor', 'hotel_vendor', 'activity_vendor', 'flight_vendor')")->fetchAll(PDO::FETCH_COLUMN);
        if (salesTableExists($pdo, 'vendors')) $vendorIds = array_merge($vendorIds, $pdo->query("SELECT id FROM vendors")->fetchAll(PDO::FETCH_COLUMN));
        $vendorIds = array_values(array_unique(array_filter(array_map('strval', $vendorIds), fn($x) => $x !== '' && $x !== 'admin')));
        $pdo->beginTransaction();
        try {
            $pdo->exec("UPDATE bookings SET channel = 'B2B', head_user_id = NULL WHERE $master AND UPPER(COALESCE(booking_channel, '')) = 'B2B'");
            // vendor-entered: the vendor's id as admin_id, or the hotel PMS default payment "Cash at Desk"
            $pdo->exec("UPDATE bookings SET channel = 'Vendor', head_user_id = NULL WHERE $master AND source_id IS NULL AND channel = 'Online' AND payment_method = 'Cash at Desk'");
            foreach (array_chunk($vendorIds, 200) as $chunk) {
                $pdo->prepare("UPDATE bookings SET channel = 'Vendor', head_user_id = NULL WHERE $master AND source_id IS NULL AND channel = 'Online' AND admin_id IN ("
                    . implode(',', array_fill(0, count($chunk), '?')) . ")")->execute($chunk);
            }
            $pdo->prepare("UPDATE bookings SET source_id = ?, head_user_id = COALESCE(head_user_id, ?) WHERE $master AND source_id IS NULL AND channel = 'Online'")
                ->execute([$website, $headId]);
            // child rows follow their parent's channel (MySQL cannot read the table it updates in a sub-query)
            $kids = $pdo->query("SELECT c.id, p.channel FROM bookings c JOIN bookings p ON p.id = c.parent_booking_id WHERE c.parent_booking_id IS NOT NULL AND c.parent_booking_id <> '' AND p.channel <> c.channel")->fetchAll(PDO::FETCH_NUM);
            $upd = $pdo->prepare("UPDATE bookings SET channel = ? WHERE id = ?");
            foreach ($kids as [$kid, $ch]) $upd->execute([$ch, $kid]);
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $e;
        }
    });
}

/** After the tables exist: give Online Sales its default settings and its lead start time (once). */
function salesSchemaSeed(PDO $pdo, bool $apply, callable $todo, array &$steps): void {
    if (!salesTableExists($pdo, 'departments') || !salesColumnExists($pdo, 'departments', 'settings')) return;
    $row = $pdo->query("SELECT id, settings, leads_from FROM departments WHERE code = 'online_sales'")->fetch(PDO::FETCH_ASSOC);
    if (!$row) return;
    if (trim((string)$row['settings']) === '') {
        $todo('Online Sales default settings (9:00-21:00, 15 min first reply, alert at 30 min, auto-assign, Admin approves executives, field visits off)', function () use ($pdo, $row) {
            $pdo->prepare("UPDATE departments SET settings = ? WHERE id = ?")->execute([json_encode(WG_SALES_DEFAULT_SETTINGS), $row['id']]);
        });
    } else {
        $steps[] = 'OK     Online Sales settings exist';
    }
    if (trim((string)$row['leads_from']) === '') {
        // Same clock as leads.created_at (written with PHP date()); only leads from now on are routed.
        $from = date('Y-m-d H:i:s');
        $todo("Online Sales takes new unassigned website leads from $from (older leads are not touched)", function () use ($pdo, $row, $from) {
            $pdo->prepare("UPDATE departments SET leads_from = ? WHERE id = ?")->execute([$from, $row['id']]);
        });
    } else {
        $steps[] = 'OK     Online Sales lead start time is ' . $row['leads_from'];
    }
}

function salesPipelineSchemaReady(PDO $pdo): bool {
    static $ready = null;
    if ($ready !== null) return $ready;
    $ready = salesColumnExists($pdo, 'departments', 'settings') && salesColumnExists($pdo, 'leads', 'sales_phone10')
        && salesColumnExists($pdo, 'bookings', 'sold_by_user_id') && salesTableExists($pdo, 'sales_activities')
        && salesTableExists($pdo, 'sales_tasks') && salesTableExists($pdo, 'sales_visits')
        && salesTableExists($pdo, 'sales_consents') && salesTableExists($pdo, 'sales_work_reports');
    return $ready;
}
