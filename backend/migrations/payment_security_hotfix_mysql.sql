-- Payment configuration security hotfix (separate from WOWGOA Tribe).
-- For review before go-live on MySQL / MariaDB. Also created automatically on first use
-- (backend/security_guards.php -> wgEnsurePaymentAuditTable). No existing table is changed.
--
-- Records every attempt (ALLOWED or DENIED) to change payment gateways, payment settings,
-- subscription plans, subscription approvals and subscription purchases.
-- changed_fields holds field NAMES only (e.g. ["config.upi_id","is_active"]); secret VALUES are never stored.

CREATE TABLE IF NOT EXISTS payment_config_audit_log (
    id VARCHAR(40) PRIMARY KEY,
    action VARCHAR(60) NOT NULL,          -- e.g. update_payment_gateway
    outcome VARCHAR(20) NOT NULL,         -- ALLOWED | DENIED
    target_type VARCHAR(30) DEFAULT NULL, -- payment_gateway | payment_settings | subscription_plan | subscription
    target_id VARCHAR(100) DEFAULT NULL,
    changed_fields TEXT,                  -- JSON list of field names
    actor_id VARCHAR(100) DEFAULT NULL,
    actor_role VARCHAR(30) DEFAULT NULL,
    ip VARCHAR(45) DEFAULT NULL,
    created_at VARCHAR(19) NOT NULL       -- UTC
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Read-only review query to run on live after deploying (does not change anything):
-- subscriptions that became active without a Super Admin review (possible under the old, unprotected code).
-- SELECT id, admin_id, plan_id, payment_method, payment_reference, status, created_at, reviewed_by
--   FROM admin_subscriptions WHERE status = 'active' AND (reviewed_by IS NULL OR reviewed_by = '');
