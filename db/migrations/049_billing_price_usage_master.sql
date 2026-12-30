-- 049 Per-organisation price, expected users at registration, and usage analytics (master DB)

SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'ANSI_QUOTES', '');

-- What THIS organisation is charged per billing cycle, set by hand by the platform admin.
-- NULL means "the plan's own price".
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants'
                    AND COLUMN_NAME = 'price_paise');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE tenants ADD COLUMN price_paise INT NULL DEFAULT NULL AFTER plan_id',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- How many people the applicant expects to use Kalpion (as distinct from total employees).
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenant_registrations'
                    AND COLUMN_NAME = 'expected_users');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE tenant_registrations ADD COLUMN expected_users INT NULL DEFAULT NULL AFTER employee_count',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Same figure carried onto the organisation once approved, so it is visible after approval.
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tenants'
                    AND COLUMN_NAME = 'expected_users');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE tenants ADD COLUMN expected_users INT NULL DEFAULT NULL',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- How many people were online, sampled every five minutes.
CREATE TABLE IF NOT EXISTS platform_activity_samples (
  sampled_at    DATETIME NOT NULL,
  online_users  INT      NOT NULL DEFAULT 0,
  online_orgs   INT      NOT NULL DEFAULT 0,
  load_1m       DECIMAL(6,2) NULL,
  mem_used_pct  DECIMAL(5,1) NULL,
  PRIMARY KEY (sampled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per person per day they used Kalpion (daily / weekly / monthly active users).
CREATE TABLE IF NOT EXISTS platform_daily_active (
  day         DATE        NOT NULL,
  actor_type  VARCHAR(16) NOT NULL,
  tenant_id   INT         NOT NULL DEFAULT 0,
  actor_id    VARCHAR(40) NOT NULL,
  PRIMARY KEY (day, actor_type, tenant_id, actor_id),
  KEY idx_pda_tenant (tenant_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Two more billing history events: a hand-set price change, and the 7-day renewal reminder.
ALTER TABLE tenant_billing_events
  MODIFY COLUMN event ENUM('plan_assigned','plan_changed','trial_extended','trial_shortened',
                           'period_renewed','marked_paid','lapsed','put_on_hold','reinstated','note',
                           'price_changed','renewal_reminder') NOT NULL;

-- Organisations are warned in the last 7 days of a trial or paid period (was 5). Only moved
-- when still on the old default, so a deliberately chosen value is kept.
UPDATE platform_settings SET value = '7' WHERE key_name = 'billing_warn_days' AND value = '5';
