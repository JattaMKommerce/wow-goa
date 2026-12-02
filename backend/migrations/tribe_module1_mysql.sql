-- WOWGOA Tribe - Module 1: departures and hotel room blocks
-- For review before go-live on MySQL / MariaDB.
--
-- The same tables are also created automatically (CREATE TABLE IF NOT EXISTS) the first time an
-- Admin opens the Tribe screen (backend/tribe_actions.php -> tribeEnsureSchema). Running this script
-- first is optional and safe: every statement uses IF NOT EXISTS and nothing existing is changed.
--
-- New tables only. No existing table, column or row is altered.
-- No row is ever written to `bookings` by this module.

CREATE TABLE IF NOT EXISTS tribe_departures (
    id VARCHAR(40) PRIMARY KEY,
    code VARCHAR(20) NOT NULL UNIQUE,
    title VARCHAR(150) NOT NULL,
    description TEXT,
    image_url VARCHAR(500) DEFAULT NULL,
    package_id VARCHAR(100) DEFAULT NULL,             -- optional link to packages.id (display only)
    hotel_id VARCHAR(100) NOT NULL,                   -- hotels.id (WOW GOA own inventory)
    start_date VARCHAR(10) NOT NULL,                  -- YYYY-MM-DD, Goa (IST) calendar date, check-in
    end_date VARCHAR(10) NOT NULL,                    -- YYYY-MM-DD, check-out
    trip_price_per_person DECIMAL(12,2) DEFAULT NULL, -- incl. taxes; NULL until set; required to publish
    max_travellers INT DEFAULT NULL,                  -- optional cap
    booking_close_date VARCHAR(10) DEFAULT NULL,      -- NULL = day before start_date
    room_release_reminder_date VARCHAR(10) DEFAULT NULL, -- reminder only, nothing is released automatically
    internal_notes TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',      -- DRAFT | PUBLISHED | CLOSED | CANCELLED
    status_reason TEXT,
    published_at VARCHAR(19) DEFAULT NULL,            -- UTC
    created_by VARCHAR(100) DEFAULT NULL,
    updated_by VARCHAR(100) DEFAULT NULL,
    created_at VARCHAR(19) NOT NULL,                  -- UTC
    updated_at VARCHAR(19) NOT NULL,                  -- UTC
    KEY idx_tribe_dep_status (status),
    KEY idx_tribe_dep_dates (start_date, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tribe_room_blocks (
    id VARCHAR(40) PRIMARY KEY,
    departure_id VARCHAR(40) NOT NULL,                -- tribe_departures.id
    hotel_id VARCHAR(100) NOT NULL,                   -- hotels.id
    room_type_id VARCHAR(100) NOT NULL,               -- hotel_room_types.id
    rooms_blocked INT NOT NULL DEFAULT 0,             -- rooms currently held (counted as taken for hotel bookings)
    rooms_released INT NOT NULL DEFAULT 0,            -- rooms given back so far (history)
    hotel_cost_per_night DECIMAL(12,2) DEFAULT NULL,  -- agreed hotel price, FOR RECORDS ONLY (never charged or paid)
    notes TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',     -- ACTIVE | RELEASED
    created_by VARCHAR(100) DEFAULT NULL,
    updated_by VARCHAR(100) DEFAULT NULL,
    created_at VARCHAR(19) NOT NULL,
    updated_at VARCHAR(19) NOT NULL,
    UNIQUE KEY uq_tribe_block_dep_rt (departure_id, room_type_id),
    KEY idx_tribe_block_inv (hotel_id, room_type_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tribe_audit_log (
    id VARCHAR(40) PRIMARY KEY,
    departure_id VARCHAR(40) DEFAULT NULL,
    entity_type VARCHAR(30) NOT NULL,                 -- departure | room_block
    entity_id VARCHAR(40) NOT NULL,
    action VARCHAR(40) NOT NULL,                      -- CREATED, UPDATED, STATUS_*, ROOMS_HELD, RELEASED, DELETED
    details TEXT,                                     -- JSON
    actor_id VARCHAR(100) DEFAULT NULL,
    actor_role VARCHAR(30) DEFAULT NULL,
    created_at VARCHAR(19) NOT NULL,                  -- UTC
    KEY idx_tribe_audit_dep (departure_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
