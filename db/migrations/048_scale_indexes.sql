-- 048 Indexes for organisations with tens of thousands of ideas (load test, 2026-12-24)

SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'ANSI_QUOTES', '');

-- All Ideas / Rejected Ideas filter by status and show the most recently updated first. With
-- only a single-column status index the optimiser walked every user, joined their ideas and
-- sorted ~15k rows in a temporary table per request (334 ms p50 at 50k ideas). With this
-- index it reads the newest matching rows in order and stops at the LIMIT.
SET @has := (SELECT COUNT(*) FROM information_schema.STATISTICS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ideas'
                AND INDEX_NAME = 'idx_ideas_status_archived_updated');
SET @sql := IF(@has = 0,
  'ALTER TABLE ideas ADD INDEX idx_ideas_status_archived_updated (status, archived_at, updated_at)',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- The mail worker polls "status = 'pending' ORDER BY created_at" every minute. Sent rows are
-- kept, so without this the poll was a full scan + filesort of the whole history.
SET @has := (SELECT COUNT(*) FROM information_schema.STATISTICS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_queue'
                AND INDEX_NAME = 'idx_email_queue_status_created');
SET @sql := IF(@has = 0,
  'ALTER TABLE email_queue ADD INDEX idx_email_queue_status_created (status, created_at)',
  'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
