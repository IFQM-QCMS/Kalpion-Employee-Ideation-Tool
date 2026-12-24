/** Leaderboard service - Node port of the `leaderboard` action in PHP api/users.php. */
import config from '../config/index.js';

const SUBMIT_PTS = Number(config.points?.submit) || 0;

const PERIOD_FILTERS = {
  weekly: 'AND YEARWEEK(i.submitted_at, 1) = YEARWEEK(NOW(), 1)',
  monthly: 'AND MONTH(i.submitted_at)=MONTH(NOW()) AND YEAR(i.submitted_at)=YEAR(NOW())',
  quarterly: 'AND QUARTER(i.submitted_at)=QUARTER(NOW()) AND YEAR(i.submitted_at)=YEAR(NOW())',
  yearly: 'AND YEAR(i.submitted_at)=YEAR(NOW())',
};

/*
 * Every member of an organisation sees the same board, and it was recomputed from scratch on
 * every view - about 1 s per request at 5,000 users / 50,000 ideas, and the slowest call in
 * the load test by an order of magnitude. Results are shared for LEADERBOARD_TTL_MS per
 * organisation and period, and concurrent requests for the same board wait on one query
 * rather than each starting their own. Points therefore show up here within a minute,
 * not instantly (the user's own balance elsewhere is still live).
 */
const LEADERBOARD_TTL_MS = Math.max(0, Number(process.env.LEADERBOARD_TTL_MS ?? 60000));
const boardCache = new WeakMap(); // db pool -> Map(period -> { at, promise })

export async function leaderboard(db, period = 'all') {
  const key = PERIOD_FILTERS[period] ? period : 'all';
  if (!LEADERBOARD_TTL_MS) return computeLeaderboard(db, key);
  let perDb = boardCache.get(db);
  if (!perDb) { perDb = new Map(); boardCache.set(db, perDb); }
  const hit = perDb.get(key);
  if (hit && Date.now() - hit.at < LEADERBOARD_TTL_MS) return hit.promise;
  const promise = computeLeaderboard(db, key);
  perDb.set(key, { at: Date.now(), promise });
  promise.catch(() => perDb.delete(key)); // never cache a failure
  return promise;
}

/** Drop cached boards for this organisation (e.g. after points are awarded in bulk). */
export function invalidateLeaderboard(db) { boardCache.delete(db); }

async function computeLeaderboard(db, period) {
  const dateFilter = PERIOD_FILTERS[period] || '';
  /*
   * GTM-012. Every period ranked by u.points - the lifetime total - so this week, this month
   * and all time showed the same numbers. A period now scores what was earned from ideas
   * submitted in it: the submission points plus whatever each idea went on to earn, the same
   * rule the Rewards report uses. All time keeps the lifetime balance.
   */
  const scored = dateFilter
    ? `(COUNT(DISTINCT i.id) * ${SUBMIT_PTS} + COALESCE(SUM(i.points_awarded), 0))`
    : 'u.points';

  const [individuals] = await db.query(
    `SELECT u.id, u.name, u.department, u.business_unit, ${scored} AS points,
            u.points AS points_lifetime, u.avatar_initials,
            COUNT(DISTINCT i.id) AS idea_count,
            SUM(CASE WHEN i.status='Implemented' THEN 1 ELSE 0 END) AS implemented_count,
            ROUND(AVG(CASE WHEN i.status != 'Draft' THEN i.ai_score ELSE NULL END), 1) AS avg_score
     FROM users u
     LEFT JOIN ideas i ON i.submitter_id = u.id AND i.status != 'Draft' ${dateFilter}
     WHERE u.role NOT IN ('admin','super_admin') AND u.status = 'active'
     GROUP BY u.id
     ${dateFilter ? 'HAVING COUNT(DISTINCT i.id) > 0' : ''}
     ORDER BY points DESC, idea_count DESC, u.name ASC
     LIMIT 20`
  );

  // Vote statistics only for the twenty people shown. As correlated subqueries in the query
  // above they ran for every member of the organisation before the LIMIT applied.
  if (individuals.length) {
    const ids = individuals.map((r) => Number(r.id));
    const [votes] = await db.query(
      `SELECT i2.submitter_id AS id, COUNT(*) AS total_votes_received, ROUND(AVG(iv.rating),1) AS avg_community_rating
         FROM idea_votes iv JOIN ideas i2 ON i2.id = iv.idea_id
        WHERE i2.submitter_id IN (?)
        GROUP BY i2.submitter_id`,
      [ids]
    );
    const byId = new Map(votes.map((v) => [Number(v.id), v]));
    for (const r of individuals) {
      const v = byId.get(Number(r.id));
      r.total_votes_received = v ? Number(v.total_votes_received) : 0;
      r.avg_community_rating = v ? v.avg_community_rating : null;
    }
  }

  const [departments] = await db.query(
    `SELECT u.department,
            ${dateFilter
    ? `COUNT(DISTINCT i.id) * ${SUBMIT_PTS} + COALESCE(SUM(i.points_awarded), 0)`
    // The join repeats each person once per idea, so SUM(u.points) counted a prolific
    // member's balance several times over. Summed per person instead.
    : `(SELECT COALESCE(SUM(u2.points), 0) FROM users u2
         WHERE u2.department <=> u.department AND u2.role NOT IN ('admin','super_admin')
           AND u2.status = 'active')`} AS dept_points,
            COUNT(DISTINCT u.id)   AS member_count,
            COUNT(DISTINCT i.id)   AS idea_count,
            ROUND(AVG(CASE WHEN i.status != 'Draft' THEN i.ai_score ELSE NULL END), 1) AS avg_score
     FROM users u
     LEFT JOIN ideas i ON i.submitter_id = u.id AND i.status != 'Draft' ${dateFilter}
     WHERE u.role NOT IN ('admin','super_admin') AND u.status = 'active'
     GROUP BY u.department
     ORDER BY dept_points DESC`
  );

  const [topIdeas] = await db.query(
    `SELECT i.id, i.idea_code, i.title, i.ai_score, i.status,
            i.impact_level, i.impact_areas,
            u.name AS submitter_name, u.department
     FROM ideas i
     JOIN users u ON u.id = i.submitter_id
     -- Archiving an idea takes it out of the working lists, and a rejected idea is not
     -- something to showcase company-wide; neither belongs in a ranking every employee sees.
     WHERE i.status NOT IN ('Draft','Rejected') AND i.archived_at IS NULL
       AND i.ai_score > 0 ${dateFilter}
     ORDER BY i.ai_score DESC
     LIMIT 5`
  );

  return { success: true, individuals, departments, top_ideas: topIdeas };
}

export default { leaderboard };
