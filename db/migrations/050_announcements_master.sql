-- 050 Announcements from IFQM to organisations (master DB)

SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'ANSI_QUOTES', '');

CREATE TABLE IF NOT EXISTS platform_announcements (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  title        VARCHAR(160)  NOT NULL,
  body         TEXT          NULL,
  level        ENUM('info','success','warning','critical') NOT NULL DEFAULT 'info',
  -- Every organisation, or only those listed in tenant_ids (comma-separated ids).
  audience     ENUM('all','selected') NOT NULL DEFAULT 'all',
  tenant_ids   TEXT          NULL,
  -- Who inside each organisation sees it.
  roles        ENUM('everyone','admins') NOT NULL DEFAULT 'everyone',
  link_url     VARCHAR(500)  NULL,
  link_label   VARCHAR(60)   NULL,
  starts_at    DATETIME      NULL,
  ends_at      DATETIME      NULL,
  dismissible  TINYINT(1)    NOT NULL DEFAULT 1,
  status       ENUM('active','archived') NOT NULL DEFAULT 'active',
  notified_at  DATETIME      NULL,
  created_by   INT           NULL,
  created_by_name VARCHAR(120) NULL,
  created_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME      NULL ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ann_live (status, starts_at, ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
