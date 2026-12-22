/*
 * Report service - Node port of the `analytics` and `audit` actions in PHP api/users.php
 * (the JSON data feeding the in-app analytics dashboard and the audit log).
 */
import logger from '../utils/logger.js';

// analytics (JSON)
export async function analytics(db) {
  const [trend] = await db.query(
    `SELECT DATE_FORMAT(submitted_at,'%Y-%m') AS month,
            COUNT(*) AS total,
            SUM(CASE WHEN status='Implemented' THEN 1 ELSE 0 END) AS implemented,
            ROUND(AVG(ai_score), 1) AS avg_score
     FROM ideas WHERE submitted_at IS NOT NULL AND status != 'Draft'
     GROUP BY month ORDER BY month DESC LIMIT 12`
  );

  const [impactRaw] = await db.query("SELECT impact_areas FROM ideas WHERE impact_areas IS NOT NULL AND status != 'Draft'");
  const counts = {};
  for (const row of impactRaw) {
    for (const area of String(row.impact_areas).split(',')) {
      const a = area.trim();
      if (a) counts[a] = (counts[a] || 0) + 1;
    }
  }
  // arsort - order by count descending.
  const impactDistribution = Object.fromEntries(
    Object.entries(counts).sort((a, b) => b[1] - a[1])
  );

  const [statusSummary] = await db.query("SELECT status, COUNT(*) AS cnt FROM ideas WHERE status != 'Draft' GROUP BY status");

  const [scoreRows] = await db.query(
    `SELECT
        SUM(CASE WHEN ai_score >= 75 THEN 1 ELSE 0 END) AS high_quality,
        SUM(CASE WHEN ai_score >= 50 AND ai_score < 75 THEN 1 ELSE 0 END) AS medium_quality,
        SUM(CASE WHEN ai_score > 0 AND ai_score < 50 THEN 1 ELSE 0 END) AS low_quality,
        ROUND(AVG(CASE WHEN status != 'Draft' THEN ai_score ELSE NULL END), 1) AS overall_avg
     FROM ideas WHERE status != 'Draft'`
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
       FROM ideas WHERE status != 'Draft'`
    );
    qcms = { pushed: Number(row.pushed) || 0, pushed_30d: Number(row.pushed_30d) || 0 };
  } catch (e) {
    // The columns predate migration 007 on an un-migrated tenant. A missing figure reads as
    // zero rather than blanking the whole dashboard.
    logger.warn('analytics: OctaQube counters unavailable', e.message);
  }

  return {
    success: true,
    trend,
    impact_distribution: impactDistribution,
    status_summary: statusSummary,
    score_stats: scoreRows[0] || {},
    qcms,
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
