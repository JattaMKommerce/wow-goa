-- WOWGOA Tribe - Module 2 fix: booking ownership by the customer's VERIFIED email.
-- Run AFTER tribe_module2_mysql.sql. Also applied automatically on first use
-- (backend/tribe_family.php -> tribeFamilyEnsureOwnerColumn; only added if missing).
--
-- Why: the customer login id is not stable (after any normal booking it becomes that booking's id),
-- so "My Tribe bookings" now matches the verified email. customer_id is kept for older rows.

ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS customer_email VARCHAR(190) DEFAULT NULL;  -- MariaDB syntax; on MySQL 8 run once without IF NOT EXISTS
CREATE INDEX idx_tribe_bk_email ON tribe_bookings (customer_email);                          -- skip if it already exists

-- tribe_bookings.phone now holds the REQUIRED contact phone entered on the booking form (+91XXXXXXXXXX or +<country code>...).
