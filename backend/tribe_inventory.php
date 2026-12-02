<?php
/**
 * WOWGOA Tribe - hotel rooms held for Tribe departures.
 *
 * An admin can block (hold) rooms of a hotel room type for a fixed-date Tribe departure.
 * Blocked rooms are NOT stored as bookings: no booking row, no vendor notification,
 * no platform fee, no wallet movement and no payout can ever come from a block.
 *
 * checkInventoryAvailability() (api.php) calls tribeBlockedRoomsFor() and counts these
 * rooms as taken, so normal hotel bookings cannot use them. Kept in this small file so the
 * hotel check does not have to load the whole Tribe module.
 */

/** Block ids to leave out of the count (used while an admin resizes or moves a departure's own blocks). */
function tribeInventoryExclude(?array $blockIds = null): array {
    static $exclude = [];
    if ($blockIds !== null) $exclude = array_values(array_filter(array_map('strval', $blockIds)));
    return $exclude;
}

/**
 * Rooms of $roomTypeId at $hotelId held by Tribe departures whose stay overlaps [$pickup, $drop).
 * Same overlap rule as hotel bookings (start < drop AND end > pickup).
 * Returns 0 when the Tribe tables do not exist yet (Tribe never used on this database).
 */
function tribeBlockedRoomsFor(PDO $pdo, string $hotelId, string $roomTypeId, string $pickup, string $drop, string $lock = ''): int {
    if ($hotelId === '' || $roomTypeId === '' || $pickup === '' || $drop === '') return 0;
    $sql = "SELECT COALESCE(SUM(b.rooms_blocked), 0)
              FROM tribe_room_blocks b
              JOIN tribe_departures d ON d.id = b.departure_id
             WHERE b.hotel_id = ? AND b.room_type_id = ? AND b.status = 'ACTIVE'
               AND d.status <> 'CANCELLED'
               AND d.start_date < ? AND d.end_date > ?";
    $params = [$hotelId, $roomTypeId, substr($drop, 0, 10), substr($pickup, 0, 10)];
    $exclude = tribeInventoryExclude();
    if ($exclude) {
        $sql .= ' AND b.id NOT IN (' . implode(',', array_fill(0, count($exclude), '?')) . ')';
        $params = array_merge($params, $exclude);
    }
    try {
        $st = $pdo->prepare($sql . $lock);
        $st->execute($params);
        return max(0, (int)$st->fetchColumn());
    } catch (PDOException $e) {
        // Table missing (Tribe never set up on this database): nothing is blocked.
        // Any other database error is re-thrown so a failed check can never look like "free rooms".
        $msg = strtolower($e->getMessage());
        if ($e->getCode() === '42S02' || strpos($msg, 'no such table') !== false || strpos($msg, "doesn't exist") !== false) return 0;
        throw $e;
    }
}
