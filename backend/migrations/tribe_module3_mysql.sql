-- WOWGOA Tribe - Module 3: Stranger Booking (private room) + Tribe business-rule settings.
-- Run AFTER tribe_module2_fix_mysql.sql. Also applied automatically on first use
-- (backend/tribe_stranger.php -> tribeStrangerEnsureSchema; the column is only added if missing).

CREATE TABLE IF NOT EXISTS tribe_settings (
    setting_key VARCHAR(60) PRIMARY KEY,     -- e.g. stranger_min_age
    setting_value TEXT,                      -- '' = not confirmed by management yet (feature stays off)
    updated_by VARCHAR(100) DEFAULT NULL,    -- Super Admin users.id
    updated_at VARCHAR(19) DEFAULT NULL      -- UTC
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- PRIVATE for solo bookings now, SHARED from Module 4; NULL for family bookings.
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS room_option VARCHAR(20) DEFAULT NULL;  -- MariaDB syntax; on MySQL 8 run once without IF NOT EXISTS

-- Solo (Stranger) bookings use the existing tribe_bookings / tribe_room_allocations tables:
--   booking_kind = 'STRANGER', adults = 1, travellers_json holds date_of_birth and age_on_start.
-- Stranger Booking stays OFF until a Super Admin sets stranger_min_age (management to confirm, e.g. 18).
