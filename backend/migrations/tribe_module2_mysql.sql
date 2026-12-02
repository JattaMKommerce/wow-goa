-- WOWGOA Tribe - Module 2: Family Booking + room price confirmation
-- For review before go-live on MySQL / MariaDB. Run AFTER tribe_module1_mysql.sql.
--
-- The same changes are also made automatically the first time a Tribe action runs
-- (backend/tribe_family.php -> tribeFamilyEnsureSchema; columns are only added if missing).
--
-- New tables + 4 new columns on the Module 1 table tribe_room_blocks.
-- No existing (non-Tribe) table, column or row is changed. Nothing is written to `bookings`.

-- Room price confirmation on room blocks.
-- MariaDB supports "ADD COLUMN IF NOT EXISTS". On MySQL 8, run each line once (it errors if the column already exists).
ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS price_confirmed_at VARCHAR(19) DEFAULT NULL;      -- UTC
ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS price_confirmed_by VARCHAR(100) DEFAULT NULL;     -- users.id
ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS confirmed_room_cost DECIMAL(12,2) DEFAULT NULL;   -- one room, whole stay, incl. markup + GST, excl. platform fee
ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS confirmed_price_json TEXT;                       -- breakdown from the hotel engine at confirmation time

CREATE TABLE IF NOT EXISTS tribe_bookings (
    id VARCHAR(40) PRIMARY KEY,
    code VARCHAR(20) NOT NULL UNIQUE,                  -- TBK-######
    departure_id VARCHAR(40) NOT NULL,                 -- tribe_departures.id
    booking_kind VARCHAR(20) NOT NULL DEFAULT 'FAMILY',
    customer_id VARCHAR(100) NOT NULL,                 -- signed-in customer (c_<phone>)
    lead_name VARCHAR(120) NOT NULL,
    phone VARCHAR(30) DEFAULT NULL,
    email VARCHAR(190) DEFAULT NULL,
    adults INT NOT NULL DEFAULT 1,
    children INT NOT NULL DEFAULT 0,                   -- always 0 until the child rate is approved
    infants INT NOT NULL DEFAULT 0,                    -- under 5, free
    travellers_json TEXT,
    preferences TEXT,
    trip_total DECIMAL(12,2) NOT NULL DEFAULT 0,
    room_total DECIMAL(12,2) NOT NULL DEFAULT 0,
    grand_total DECIMAL(12,2) NOT NULL DEFAULT 0,
    price_snapshot_json TEXT,                          -- full quote at booking time
    status VARCHAR(30) NOT NULL DEFAULT 'HELD',        -- HELD | PAYMENT_SUBMITTED | PAYMENT_REJECTED | CONFIRMED | EXPIRED | CANCELLED
    status_reason TEXT,
    hold_expires_at VARCHAR(19) DEFAULT NULL,          -- UTC
    payment_utr VARCHAR(60) DEFAULT NULL,
    payment_submitted_at VARCHAR(19) DEFAULT NULL,
    payment_verified_at VARCHAR(19) DEFAULT NULL,
    payment_verified_by VARCHAR(100) DEFAULT NULL,
    terms_accepted_at VARCHAR(19) DEFAULT NULL,
    idempotency_key VARCHAR(64) DEFAULT NULL,
    created_at VARCHAR(19) NOT NULL,
    updated_at VARCHAR(19) NOT NULL,
    UNIQUE KEY uq_tribe_bk_idem (customer_id, idempotency_key),
    KEY idx_tribe_bk_dep (departure_id, status),
    KEY idx_tribe_bk_cust (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tribe_room_allocations (
    id VARCHAR(40) PRIMARY KEY,
    booking_id VARCHAR(40) NOT NULL,                   -- tribe_bookings.id
    departure_id VARCHAR(40) NOT NULL,
    block_id VARCHAR(40) NOT NULL,                     -- tribe_room_blocks.id (rooms come only from the block)
    room_type_id VARCHAR(100) NOT NULL,
    adults INT NOT NULL DEFAULT 1,
    children INT NOT NULL DEFAULT 0,
    infants INT NOT NULL DEFAULT 0,
    room_no VARCHAR(20) DEFAULT NULL,                  -- optional, set by Admin; unique per departure among active rooms
    status VARCHAR(20) NOT NULL DEFAULT 'HELD',        -- HELD | CONFIRMED | RELEASED
    approved_by VARCHAR(100) DEFAULT NULL,             -- Admin / Super Admin who approved (with the payment)
    approved_at VARCHAR(19) DEFAULT NULL,
    created_at VARCHAR(19) NOT NULL,
    updated_at VARCHAR(19) NOT NULL,
    KEY idx_tribe_alloc_block (block_id, status),
    KEY idx_tribe_alloc_booking (booking_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
