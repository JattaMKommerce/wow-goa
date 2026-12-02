-- WOWGOA Tribe - PDF Module A: "Stranger Trips" rename, package pricing, individual seat booking, adults 18+.
-- Source: WOWGOA_Tribe_Developer_Handover.pdf v1.0 (sections 3, 5, 6, 10, 16).
-- Run AFTER tribe_module3_mysql.sql. Also applied automatically on first use
-- (backend/tribe_stranger.php -> tribeStrangerEnsureSchema; each column is only added if missing).
-- "ADD COLUMN IF NOT EXISTS" is MariaDB syntax; on MySQL 8 run each ALTER once without IF NOT EXISTS.

-- Departures: web address (/stranger-trips/{slug}) and the private room upgrade price per person.
-- trip_price_per_person now means the PACKAGE price per person (shared room included, taxes included).
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS slug VARCHAR(160) DEFAULT NULL;
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS private_upgrade_price DECIMAL(12,2) DEFAULT NULL;
CREATE UNIQUE INDEX idx_tribe_dep_slug ON tribe_departures (slug);   -- skip if it already exists

-- Held rooms: sold as SHARED (twin = 2 / triple = 3 travellers per room) or PRIVATE (one traveller, paid upgrade).
ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS room_use VARCHAR(10) NOT NULL DEFAULT 'SHARED';
ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS share_size INT NOT NULL DEFAULT 2;

-- Allocations: ROOM = a whole room (family / private), BED = one place in a shared room.
ALTER TABLE tribe_room_allocations ADD COLUMN IF NOT EXISTS alloc_unit VARCHAR(10) NOT NULL DEFAULT 'ROOM';

-- Bookings: traveller profile fields required at booking (PDF section 6) and the accepted terms version.
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS gender VARCHAR(10) DEFAULT NULL;         -- FEMALE | MALE | OTHER
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS city VARCHAR(80) DEFAULT NULL;
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS share_pref VARCHAR(20) DEFAULT NULL;     -- SAME_GENDER | ANY_GENDER (explicit mixed-gender consent)
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS terms_version VARCHAR(60) DEFAULT NULL;

-- Settings (tribe_settings, created in Module 3):
--   stranger_min_age        default 18 (PDF: adults 18+ only for launch); Super Admin may raise it, never below 18.
--   family_booking_enabled  default 0 (Family Booking is not in the PDF; Super Admin can switch it on).
-- After this script, existing departures get their slug automatically the first time any Tribe page is used.
