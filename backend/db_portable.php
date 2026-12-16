<?php
/**
 * db_portable.php — small helpers that build SQL which works on BOTH
 * SQLite (live today) and MySQL/MariaDB.
 *
 * Rules used across the backend:
 *   - Never write date('now') / datetime('now') / NOW() in SQL. Bind a PHP
 *     date instead: wgDbNow() / wgDbToday().
 *   - Never write CAST(x AS REAL). Use sqlNum('x') → CAST(x AS DECIMAL(18,2)),
 *     which both engines understand (SQLite treats it as NUMERIC).
 *   - Never write "ON CONFLICT ... DO UPDATE" or "ON DUPLICATE KEY UPDATE" by
 *     hand. Use sqlUpsert().
 *   - Never write "INTEGER PRIMARY KEY AUTOINCREMENT" in a CREATE TABLE that can
 *     run on MySQL. Use sqlAutoIdColumn().
 */

if (!function_exists('wgDbIsMysql')) {
    function wgDbIsMysql(PDO $pdo): bool {
        return strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME)) === 'mysql';
    }
}

if (!function_exists('wgDbNow')) {
    /** Current UTC time as 'Y-m-d H:i:s' — bind it as a parameter. */
    function wgDbNow(): string {
        return gmdate('Y-m-d H:i:s');
    }
}

if (!function_exists('wgDbToday')) {
    /** Current UTC date as 'Y-m-d' — bind it as a parameter. */
    function wgDbToday(): string {
        return gmdate('Y-m-d');
    }
}

if (!function_exists('sqlNum')) {
    /** Numeric cast that works on both engines. $expr must be trusted SQL (a column or '?'). */
    function sqlNum(string $expr): string {
        return "CAST($expr AS DECIMAL(18,2))";
    }
}

if (!function_exists('sqlAutoIdColumn')) {
    /** Column definition for an auto-number primary key named id. */
    function sqlAutoIdColumn(PDO $pdo): string {
        return wgDbIsMysql($pdo) ? 'id INT AUTO_INCREMENT PRIMARY KEY' : 'id INTEGER PRIMARY KEY AUTOINCREMENT';
    }
}

if (!function_exists('sqlUpsert')) {
    /**
     * INSERT ... or UPDATE when the unique key already exists.
     * Returns SQL with one ? per column of $cols (same order).
     * $conflictCols must be a UNIQUE key / PRIMARY KEY on both engines.
     * Column and table names must be trusted identifiers (never user input).
     */
    function sqlUpsert(PDO $pdo, string $table, array $cols, array $conflictCols, array $updateCols): string {
        $ident = static function (string $n): string {
            if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $n)) {
                throw new InvalidArgumentException('Bad SQL identifier');
            }
            return $n;
        };
        $table = $ident($table);
        $colList = implode(', ', array_map($ident, $cols));
        $marks = implode(', ', array_fill(0, count($cols), '?'));
        $sql = "INSERT INTO $table ($colList) VALUES ($marks)";
        if (wgDbIsMysql($pdo)) {
            $sets = array_map(static fn($c) => $ident($c) . ' = VALUES(' . $ident($c) . ')', $updateCols);
            return $sql . ' ON DUPLICATE KEY UPDATE ' . implode(', ', $sets);
        }
        $sets = array_map(static fn($c) => $ident($c) . ' = excluded.' . $ident($c), $updateCols);
        return $sql . ' ON CONFLICT(' . implode(', ', array_map($ident, $conflictCols)) . ') DO UPDATE SET ' . implode(', ', $sets);
    }
}

if (!function_exists('wgDbTableExists')) {
    /** True when the table exists (SQLite sqlite_master / MySQL information_schema). */
    function wgDbTableExists(PDO $pdo, string $table): bool {
        try {
            if (wgDbIsMysql($pdo)) {
                $st = $pdo->prepare("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?");
            } else {
                $st = $pdo->prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
            }
            $st->execute([$table]);
            return (bool)$st->fetchColumn();
        } catch (Throwable $e) {
            return false;
        }
    }
}

if (!function_exists('wgDbColumns')) {
    /** Column names of a table, lower-case. Empty array when the table is missing. */
    function wgDbColumns(PDO $pdo, string $table): array {
        if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $table)) return [];
        try {
            if (wgDbIsMysql($pdo)) {
                $st = $pdo->prepare("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION");
                $st->execute([$table]);
                return array_map('strtolower', $st->fetchAll(PDO::FETCH_COLUMN));
            }
            return array_map(static fn($c) => strtolower((string)$c['name']),
                $pdo->query("PRAGMA table_info($table)")->fetchAll(PDO::FETCH_ASSOC));
        } catch (Throwable $e) {
            return [];
        }
    }
}

if (!function_exists('wgDbAddMinutes')) {
    /** UTC time $minutes from now as 'Y-m-d H:i:s' (negative = in the past). Bind it as a parameter. */
    function wgDbAddMinutes(int $minutes): string {
        return gmdate('Y-m-d H:i:s', time() + $minutes * 60);
    }
}

if (!function_exists('wgDbEnsureColumns')) {
    /**
     * Adds the missing columns to a table (both engines). $cols: name => SQL type/default, e.g.
     * ['domain' => 'VARCHAR(255) DEFAULT NULL']. Names and types must be trusted code, never user input.
     * Safe to call often: it only alters when a column is really missing.
     */
    function wgDbEnsureColumns(PDO $pdo, string $table, array $cols): void {
        static $done = [];
        $key = $table . ':' . implode(',', array_keys($cols));
        if (isset($done[$key])) return;
        $have = wgDbColumns($pdo, $table);
        if (!$have) return; // table missing: nothing to add to
        foreach ($cols as $name => $def) {
            if (!preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', (string)$name) || in_array(strtolower((string)$name), $have, true)) continue;
            try { $pdo->exec("ALTER TABLE $table ADD COLUMN $name $def"); } catch (Throwable $e) { error_log("wgDbEnsureColumns $table.$name: " . $e->getMessage()); }
        }
        $done[$key] = true;
    }
}
