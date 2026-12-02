-- WOWGOA Tribe - "Stranger Trips" influencers (Instagram promoters), 2 Dec 2026.
-- Run AFTER tribe_room_price_mysql.sql. Also applied automatically on first use
-- (backend/tribe_influencer.php -> tribeInfluencerEnsureSchema; tables / columns only created if missing).

CREATE TABLE IF NOT EXISTS tribe_influencers (
    id VARCHAR(40) PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,          -- sign-in (own influencer login, not a WOW GOA user account)
    phone VARCHAR(30) NOT NULL,
    city VARCHAR(80) NOT NULL,
    instagram_handle VARCHAR(40) NOT NULL,
    instagram_url VARCHAR(300) DEFAULT NULL,
    followers INT NOT NULL DEFAULT 0,            -- no minimum required
    content_type VARCHAR(30) DEFAULT NULL,
    other_links VARCHAR(500) DEFAULT NULL,
    about TEXT,
    payout_json TEXT,                            -- UPI ID and/or bank account (staff only; masked for the influencer)
    password_hash VARCHAR(255) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED | SUSPENDED
    ref_code VARCHAR(20) DEFAULT NULL UNIQUE,    -- given on approval; links are /stranger-trips/<trip>?ref=<code>
    commission_per_booking DECIMAL(12,2) DEFAULT NULL, -- NULL = use the Super Admin default (tribe_settings.influencer_commission_default)
    review_note TEXT,
    reviewed_by VARCHAR(100) DEFAULT NULL,
    reviewed_at VARCHAR(19) DEFAULT NULL,
    reapply_after VARCHAR(19) DEFAULT NULL,      -- rejected: may apply again after 30 days
    terms_accepted_at VARCHAR(19) DEFAULT NULL,
    failed_logins INT NOT NULL DEFAULT 0,
    locked_until VARCHAR(19) DEFAULT NULL,       -- 15 minutes after 5 wrong passwords
    created_at VARCHAR(19) NOT NULL,
    updated_at VARCHAR(19) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tribe_influencer_clicks (
    influencer_id VARCHAR(40) NOT NULL,
    departure_id VARCHAR(40) NOT NULL,
    day VARCHAR(10) NOT NULL,                    -- IST date
    clicks INT NOT NULL DEFAULT 0,
    PRIMARY KEY (influencer_id, departure_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Bookings made through an influencer link, and the fixed commission earned when WOW GOA confirms them.
-- "ADD COLUMN IF NOT EXISTS" is MariaDB syntax; on MySQL 8 run each ALTER once without IF NOT EXISTS.
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS ref_code VARCHAR(20) DEFAULT NULL;
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS influencer_id VARCHAR(40) DEFAULT NULL;
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS commission_amount DECIMAL(12,2) DEFAULT NULL;
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS commission_status VARCHAR(20) DEFAULT NULL;   -- EARNED | PAID
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS commission_paid_at VARCHAR(19) DEFAULT NULL;
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS commission_paid_by VARCHAR(100) DEFAULT NULL;
ALTER TABLE tribe_bookings ADD COLUMN IF NOT EXISTS commission_paid_ref VARCHAR(100) DEFAULT NULL;
CREATE INDEX idx_tribe_bk_infl ON tribe_bookings (influencer_id);   -- skip if it already exists
