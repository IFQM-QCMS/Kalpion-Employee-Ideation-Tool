/*
 * Report service - Node port of the `analytics` and `audit` actions in PHP api/users.php
 * (the JSON data feeding the in-app analytics dashboard and the audit log).
 */
import logger from '../utils/logger.js';

// analytics (JSON)
/*
 * Accuracy rules, so these figures agree with the lists people compare them against:
 *  - archived ideas are left out, as every list (All ideas, the review queue, the board) does;
 *  - a score of 0 means "not scored yet", so it is excluded from every average - it used to
 *    drag the average down while the score bands already ignored it.
 */
const LIVE = "status != 'Draft' AND archived_at IS NULL";

export async function analytics(db) {
  const [trend] = await db.query(
    `SELECT DATE_FORMAT(submitted_at,'%Y-%m') AS month,
            COUNT(*) AS total,
            SUM(CASE WHEN status='Implemented' THEN 1 ELSE 0 END) AS implemented,
            SUM(CASE WHEN status IN ('Approved','Implemented') THEN 1 ELSE 0 END) AS approved,
            ROUND(AVG(NULLIF(ai_score, 0)), 1) AS avg_score
     FROM ideas WHERE submitted_at IS NOT NULL AND ${LIVE}
     GROUP BY month ORDER BY month DESC LIMIT 12`
  );

  const [impactRaw] = await db.query(`SELECT impact_areas FROM ideas WHERE impact_areas IS NOT NULL AND ${LIVE}`);
  const counts = {};
  for (const row of impactRaw) {
    for (const area of String(row.impact_areas).split(',')) {
      const a = area.trim();
      if (a) counts[a] = (counts[a] || 0) + 1;
    }
  }
  const impactDistribution = Object.fromEntries(
    Object.entries(counts).sort((a, b) => b[1] - a[1])
  );

  const [statusSummary] = await db.query(`SELECT status, COUNT(*) AS cnt FROM ideas WHERE ${LIVE} GROUP BY status`);

  const [scoreRows] = await db.query(
    `SELECT
        SUM(CASE WHEN ai_score >= 75 THEN 1 ELSE 0 END) AS high_quality,
        SUM(CASE WHEN ai_score >= 50 AND ai_score < 75 THEN 1 ELSE 0 END) AS medium_quality,
        SUM(CASE WHEN ai_score > 0 AND ai_score < 50 THEN 1 ELSE 0 END) AS low_quality,
        ROUND(AVG(NULLIF(ai_score, 0)), 1) AS overall_avg
     FROM ideas WHERE ${LIVE}`
  );

  // MOM §22 defines Implementation Rate and Implementation Velocity in terms of ideas
  // FORWARDED TO QC, not ideas whose status happens to read Implemented.
  let qcms = { pushed: 0, pushed_30d: 0 };
  try {
    const [[row]] = await db.query(
      `SELECT
         SUM(qcms_push_status IN ('imported','duplicate')) AS pushed,
         SUM(qcms_push_status IN ('imported','duplicate')
             AND qcms_pushed_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS pushed_30d
       FROM ideas WHERE ${LIVE}`
    );
    qcms = { pushed: Number(row.pushed) || 0, pushed_30d: Number(row.pushed_30d) || 0 };
  } catch (e) {
    logger.warn('analytics: OctaQube counters unavailable', e.message);
  }

  // The approval flow: what is waiting, where, and for how long - and how fast decisions come.
  const safe = async (sql) => { try { const [r] = await db.query(sql); return r; } catch (e) { logger.warn('analytics', e.message); return []; } };
  const waiting = await safe(
    `SELECT COALESCE(i.current_stage, '') AS stage,
            COUNT(*) AS cnt,
            SUM(TIMESTAMPDIFF(DAY, COALESCE(lw.last_at, i.submitted_at), NOW()) > 7) AS over_7d,
            ROUND(AVG(TIMESTAMPDIFF(HOUR, COALESCE(lw.last_at, i.submitted_at), NOW())) / 24, 1) AS avg_days
       FROM ideas i
       LEFT JOIN (SELECT idea_id, MAX(created_at) AS last_at FROM idea_workflow
                   WHERE action IN ('Submitted','Approved','Resubmitted','Reopened') GROUP BY idea_id) lw
              ON lw.idea_id = i.id
      WHERE i.status IN ('Submitted','Under Review') AND i.archived_at IS NULL
      GROUP BY COALESCE(i.current_stage, '')
      ORDER BY cnt DESC`
  );
  const [speed] = await safe(
    `SELECT ROUND(AVG(TIMESTAMPDIFF(HOUR, i.submitted_at, d.decided_at)) / 24, 1) AS avg_days,
            COUNT(*) AS decided
       FROM ideas i
       JOIN (SELECT idea_id, MAX(created_at) AS decided_at FROM idea_workflow
              WHERE action IN ('Approved','Rejected') GROUP BY idea_id) d ON d.idea_id = i.id
      WHERE i.status IN ('Approved','Rejected','Implemented') AND i.archived_at IS NULL
        AND i.submitted_at IS NOT NULL
        -- submitted_at moves on a resubmission; a decision older than it belongs to an earlier
        -- round and would read as negative time.
        AND d.decided_at >= i.submitted_at
        AND d.decided_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)`
  );
  const departments = await safe(
    `SELECT COALESCE(NULLIF(TRIM(u.department), ''), '-') AS department,
            COUNT(*) AS total,
            SUM(i.status IN ('Approved','Implemented')) AS approved,
            SUM(i.status = 'Implemented') AS implemented
       FROM ideas i JOIN users u ON u.id = i.submitter_id
      WHERE i.${LIVE.replace(/ AND /, ' AND i.')}
      GROUP BY COALESCE(NULLIF(TRIM(u.department), ''), '-')
      ORDER BY total DESC LIMIT 10`
  );
  const contributors = await safe(
    `SELECT u.name, COALESCE(u.department, '') AS department,
            COUNT(*) AS total, SUM(i.status IN ('Approved','Implemented')) AS approved
       FROM ideas i JOIN users u ON u.id = i.submitter_id
      WHERE i.${LIVE.replace(/ AND /, ' AND i.')}
      GROUP BY u.id, u.name, u.department
      ORDER BY total DESC, approved DESC LIMIT 5`
  );

  return {
    success: true,
    trend,
    impact_distribution: impactDistribution,
    status_summary: statusSummary,
    score_stats: scoreRows[0] || {},
    qcms,
    waiting: waiting.map((w) => ({ stage: w.stage, cnt: Number(w.cnt) || 0, over_7d: Number(w.over_7d) || 0, avg_days: w.avg_days == null ? null : Number(w.avg_days) })),
    decision_speed: { avg_days: speed?.avg_days == null ? null : Number(speed.avg_days), decided_90d: Number(speed?.decided) || 0 },
    departments: departments.map((d) => ({ department: d.department, total: Number(d.total) || 0, approved: Number(d.approved) || 0, implemented: Number(d.implemented) || 0 })),
    contributors: contributors.map((c) => ({ name: c.name, department: c.department, total: Number(c.total) || 0, approved: Number(c.approved) || 0 })),
    generated_at: new Date().toISOString(),
  };
}

// audit (JSON)
/*
 * The audit trail, narrowed by what the reader is looking for:
 *   action  one of the workflow actions ('Approved', 'Rejected', 'Returned', ...)
 *   idea    an idea code or a fragment of a title
 *   actor   a fragment of the actor's name
 *   from/to a date range (YYYY-MM-DD), inclusive, in the reader's own zone
 * Two hundred rows at most, newest first, whatever the filter - the page is for reading,
 * and the export routes exist for the rest.
 */
const AUDIT_PAGE = 200;

export async function audit(db, filters = {}) {
  const page = Math.max(1, parseInt(filters.page, 10) || 1);
  const offset = (page - 1) * AUDIT_PAGE;
  const where = [];
  const params = [];

  const action = String(filters.action ?? '').trim();
  if (action) { where.push('w.action = ?'); params.push(action); }

  const idea = String(filters.idea ?? '').trim();
  if (idea) {
    where.push('(i.idea_code LIKE ? OR i.title LIKE ?)');
    params.push(`%${idea}%`, `%${idea}%`);
  }

  const actor = String(filters.actor ?? '').trim();
  if (actor) { where.push('u.name LIKE ?'); params.push(`%${actor}%`); }

  // Dates arrive as the reader's calendar days; the offset turns them into the UTC instants
  // the table stores. Minutes east of UTC, as the browser reports it (IST = 330).
  const offsetMin = Number.isFinite(Number(filters.tz_offset)) ? Number(filters.tz_offset) : 330;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = String(filters.from ?? '').trim();
  const to = String(filters.to ?? '').trim();
  if (day.test(from)) {
    where.push('w.created_at >= DATE_SUB(?, INTERVAL ? MINUTE)');
    params.push(`${from} 00:00:00`, offsetMin);
  }
  if (day.test(to)) {
    where.push('w.created_at < DATE_SUB(DATE_ADD(?, INTERVAL 1 DAY), INTERVAL ? MINUTE)');
    params.push(`${to} 00:00:00`, offsetMin);
  }

  const [rows] = await db.query(
    `SELECT w.*, u.name AS actor_name, u.role AS actor_role,
            i.idea_code, i.title AS idea_title,
            s.name AS submitter_name, s.department
     FROM idea_workflow w
     JOIN users u ON u.id = w.actor_id
     JOIN ideas i ON i.id = w.idea_id
     JOIN users s ON s.id = i.submitter_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY w.created_at DESC, w.id DESC LIMIT ${AUDIT_PAGE} OFFSET ${offset}`,
    params
  );
  // GTM: the trail stopped at 200 rows with no way past them - an auditor could not reach
  // anything older than a few busy weeks. Paged now, with the total for the pager.
  const [[countRow]] = await db.query(
    `SELECT COUNT(*) AS c
       FROM idea_workflow w
       JOIN users u ON u.id = w.actor_id
       JOIN ideas i ON i.id = w.idea_id
       JOIN users s ON s.id = i.submitter_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
    params
  );
  const total = Number(countRow?.c) || 0;

  // The actions that actually occur in this organisation's trail, for the filter's dropdown.
  const [actions] = await db.query(
    'SELECT DISTINCT action FROM idea_workflow ORDER BY action');
  return {
    success: true, audit: rows, actions: actions.map((r) => r.action),
    page, per_page: AUDIT_PAGE, total, pages: Math.max(1, Math.ceil(total / AUDIT_PAGE)),
  };
}

export default { analytics, audit };
