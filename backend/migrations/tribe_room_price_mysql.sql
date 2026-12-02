-- WOWGOA Tribe - "Stranger Trips" room pricing (user decision, 2 Dec 2026).
-- Run AFTER tribe_trip_content_mysql.sql. Also applied automatically on first use
-- (backend/tribe_stranger.php -> tribeStrangerEnsureSchema; the column is only added if missing).
--
-- Price = trip price per person + the room:
--   private room (default) = the full room price below; shared room (optional, pairs, any gender with consent) = half.
-- tribe_departures.private_upgrade_price and tribe_room_blocks.room_use / share_size are no longer used.

ALTER TABLE tribe_room_blocks ADD COLUMN IF NOT EXISTS room_price DECIMAL(12,2) DEFAULT NULL;  -- price of ONE room for the whole stay, incl. taxes
-- "ADD COLUMN IF NOT EXISTS" is MariaDB syntax; on MySQL 8 run once without IF NOT EXISTS.
