-- WOWGOA Tribe - "Stranger Trips" trip page content (PDF handover sections 5 and 9).
-- Run AFTER tribe_moduleA_mysql.sql. Also applied automatically on first use
-- (backend/tribe_content.php -> tribeContentEnsureSchema; each column is only added if missing).
-- "ADD COLUMN IF NOT EXISTS" is MariaDB syntax; on MySQL 8 run each ALTER once without IF NOT EXISTS.

ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS gallery_json TEXT;    -- JSON list of photo addresses, first = cover (also copied to image_url)
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS highlights TEXT;      -- one per line
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS itinerary_json TEXT;  -- [{"day":1,"title":"...","details":"..."}]
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS inclusions TEXT;      -- one per line
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS exclusions TEXT;      -- one per line
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS pickup_info TEXT;
ALTER TABLE tribe_departures ADD COLUMN IF NOT EXISTS policies TEXT;        -- cancellation and trip policies shown before booking
