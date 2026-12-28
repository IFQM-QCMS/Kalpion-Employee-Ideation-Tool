/** Login activity - MOM 29 Jul 2026 §12.12. */
import { masterDb } from '../database/master.js';
import logger from '../utils/logger.js';
import { directoryKey } from './directoryService.js';
import * as presence from './presenceService.js';

/** Keep the table from growing without bound on a busy platform. */
const RETENTION_DAYS = 180;

/** What kind of network an address belongs to. */
function classifyNetwork(ip) {
  const a = String(ip || '').trim().replace(/^::ffff:/, '');
  if (!a) return null;
  if (a === '::1' || a.startsWith('127.')) return 'local';
  if (a.startsWith('10.') || a.startsWith('192.168.') || a.startsWith('169.254.')
      || /^172\.(1[6-9]|2\d|3[01])\./.test(a)
      || a.toLowerCase().startsWith('fc') || a.toLowerCase().startsWith('fd')) {
    return 'private';
  }
  return 'public';
}

/** A readable, approximate location. */
// The country a time zone belongs to, for the zones this platform actually sees.
const ZONE_COUNTRY = {
  'Asia/Kolkata': 'India', 'Asia/Calcutta': 'India',
  'Asia/Colombo': 'Sri Lanka', 'Asia/Kathmandu': 'Nepal', 'Asia/Dhaka': 'Bangladesh',
  'Asia/Karachi': 'Pakistan', 'Asia/Dubai': 'UAE', 'Asia/Singapore': 'Singapore',
  'Europe/London': 'United Kingdom', 'America/New_York': 'United States',
  'America/Los_Angeles': 'United States', 'America/Chicago': 'United States',
  'Australia/Sydney': 'Australia', 'Asia/Tokyo': 'Japan', 'Asia/Shanghai': 'China',
};

/** A readable place from the browser's time zone. */
function describeLocation(timeZone) {
  const tz = String(timeZone || '').trim().slice(0, 60);
  if (!tz || !/^[A-Za-z_+\-0-9/]+$/.test(tz)) return null;
  const canonical = tz === 'Asia/Calcutta' ? 'Asia/Kolkata' : tz;
  const city = canonical.split('/').pop().replace(/_/g, ' ');
  if (!city) return null;
  const country = ZONE_COUNTRY[tz] || ZONE_COUNTRY[canonical];
  return country ? `${city}, ${country}` : city;
}

/**
 * Which organisation (or IFQM staff account) a sign-in attempt belongs to, when the login path
 * could not say. Failed attempts and lockouts used to be stored with no organisation - the
 * login stops before it ever resolves one - so they vanished from the organisation filter,
 * and a locked-out IFQM staff account was filed as an organisation user. The login directory
 * answers both with one indexed lookup (never the slow scan of every tenant).
 */
async function attribute(row) {
  const db = masterDb();
  if (!row.tenantId && row.tenantSlug) {
    const [[t] = []] = await db.execute('SELECT id FROM tenants WHERE slug = ? LIMIT 1', [row.tenantSlug]);
    if (t) row.tenantId = t.id;
  }
  if (row.tenantId || !row.actorEmail) return row;
  const ident = String(row.actorEmail).trim().toLowerCase();
  if (row.actorType === 'tenant_user') {
    const [[pa] = []] = await db.execute('SELECT id, name, email FROM platform_admins WHERE email = ? LIMIT 1', [ident]);
    if (pa) {
      return { ...row, actorType: 'platform_admin', actorId: row.actorId ?? pa.id, actorName: row.actorName || pa.name };
    }
  }
  const key = directoryKey(ident)?.key;
  if (key) {
    const [[d] = []] = await db.execute(
      `SELECT t.id, t.slug FROM login_directory d JOIN tenants t ON t.slug = d.tenant_slug
        WHERE d.identifier = ? LIMIT 1`, [key]);
    if (d) { row.tenantId = d.id; row.tenantSlug = row.tenantSlug || d.slug; }
  }
  return row;
}

/** Record one sign-in attempt. */
export function recordLogin({
  actorType, actorId = null, actorName = null, actorEmail = null,
  tenantId = null, tenantSlug = null, outcome = 'success', ip = null, userAgent = null,
  timeZone = null,
} = {}) {
  // Fire-and-forget: the caller is on a login path and must not wait for this.
  const row = { actorType, actorId, actorName, actorEmail, tenantId, tenantSlug };
  attribute(row).catch(() => row)
    .then((r) => masterDb().execute(
      `INSERT INTO platform_login_activity
         (actor_type, actor_id, actor_name, actor_email, tenant_id, tenant_slug,
          outcome, ip, user_agent, location, network)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        r.actorType, r.actorId == null ? null : String(r.actorId).slice(0, 40),
        r.actorName ? String(r.actorName).slice(0, 120) : null,
        r.actorEmail ? String(r.actorEmail).slice(0, 255) : null,
        r.tenantId ?? null, r.tenantSlug ? String(r.tenantSlug).slice(0, 50) : null,
        outcome, ip ? String(ip).slice(0, 45) : null,
        userAgent ? String(userAgent).slice(0, 255) : null,
        describeLocation(timeZone), classifyNetwork(ip),
      ]
    ))
    .catch((e) => logger.warn('login activity write failed', e.message));
}

/**
 * Mend rows written before attribution existed: give failed attempts and lockouts their
 * organisation, and file IFQM staff as staff. Idempotent; runs once at start-up.
 */
export async function backfillAttribution() {
  try {
    const db = masterDb();
    const [a] = await db.execute(
      `UPDATE platform_login_activity a JOIN platform_admins p ON LOWER(p.email) = LOWER(a.actor_email)
          SET a.actor_type = 'platform_admin', a.actor_id = COALESCE(a.actor_id, p.id),
              a.actor_name = COALESCE(a.actor_name, p.name)
        WHERE a.actor_type = 'tenant_user' AND a.tenant_id IS NULL`);
    const [b] = await db.execute(
      `UPDATE platform_login_activity a JOIN tenants t ON t.slug = a.tenant_slug
          SET a.tenant_id = t.id
        WHERE a.tenant_id IS NULL AND a.tenant_slug IS NOT NULL AND a.actor_type = 'tenant_user'`);
    const [c] = await db.execute(
      `UPDATE platform_login_activity a
          JOIN login_directory d ON d.identifier = LOWER(a.actor_email)
          JOIN tenants t ON t.slug = d.tenant_slug
          SET a.tenant_id = t.id, a.tenant_slug = COALESCE(a.tenant_slug, t.slug)
        WHERE a.tenant_id IS NULL AND a.actor_type = 'tenant_user' AND a.actor_email IS NOT NULL`);
    const n = a.affectedRows + b.affectedRows + c.affectedRows;
    if (n) logger.info(`login activity: attributed ${n} older row(s)`);
    return n;
  } catch (e) {
    logger.warn('login activity backfill skipped', e.message);
    return 0;
  }
}

/** Recent sign-in activity for the platform console. */
export async function recentActivity({
  limit = 50, outcome = '', tenantId = null, actorType = 'platform_admin', q = '',
} = {}) {
  // One set of filters for the table AND the tiles above it, so the counts always describe
  // what is listed. (The tiles used to stay platform-wide whatever was chosen.)
  const base = [];
  const baseParams = [];
  if (actorType === 'platform_admin' || actorType === 'tenant_user') {
    base.push('a.actor_type = ?');
    baseParams.push(actorType);
  }
  if (tenantId) { base.push('a.tenant_id = ?'); baseParams.push(Number(tenantId)); }
  const where = [...base];
  const params = [...baseParams];
  if (['success', 'failure', 'lockout'].includes(outcome)) {
    where.push('a.outcome = ?');
    params.push(outcome);
  }
  // Searched in the database, so a search finds an older sign-in and not only the rows that
  // happen to be loaded.
  const needle = String(q || '').trim().slice(0, 80);
  if (needle) {
    const like = `%${needle.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    where.push('(a.actor_name LIKE ? OR a.actor_email LIKE ? OR a.ip LIKE ? OR a.tenant_slug LIKE ? OR t.name LIKE ? OR a.location LIKE ?)');
    params.push(like, like, like, like, like, like);
  }
  const W = (list) => (list.length ? 'WHERE ' + list.join(' AND ') : '');
  const AND = (list) => (list.length ? 'AND ' + list.join(' AND ') : '');

  const n = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  try {
    const [rows] = await masterDb().query(
      `SELECT a.*, t.name AS tenant_name FROM platform_login_activity a
         LEFT JOIN tenants t ON t.id = a.tenant_id
        ${W(where)}
        ORDER BY a.created_at DESC, a.id DESC LIMIT ${n}`,
      params
    );
    const [[counts]] = await masterDb().query(
      `SELECT SUM(a.outcome='success') AS successes,
              SUM(a.outcome='failure') AS failures,
              SUM(a.outcome='lockout') AS lockouts
         FROM platform_login_activity a
        WHERE a.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR) ${AND(base)}`,
      baseParams
    );
    const [[live]] = await masterDb().query(
      `SELECT COUNT(DISTINCT CONCAT(a.actor_type, ':', COALESCE(a.actor_id, a.actor_email))) AS people,
              COUNT(DISTINCT a.tenant_id) AS orgs
         FROM platform_login_activity a
        WHERE a.outcome = 'success' AND a.created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR) ${AND(base)}`,
      baseParams
    );
    return {
      success: true,
      server_time: new Date().toISOString(),
      online: presence.online({ actorType, tenantId }),
      last_hour: { people: Number(live?.people || 0), orgs: Number(live?.orgs || 0) },
      activity: rows,
      last_24h: {
        successes: Number(counts?.successes || 0),
        failures: Number(counts?.failures || 0),
        lockouts: Number(counts?.lockouts || 0),
      },
    };
  } catch (e) {
    // The table does not exist until migration 010 runs. A missing audit feed must not take
    // the console down with it.
    logger.warn('login activity unavailable', e.message);
    return { success: true, activity: [], online: presence.online({ actorType, tenantId }),
      last_hour: { people: 0, orgs: 0 }, last_24h: { successes: 0, failures: 0, lockouts: 0 } };
  }
}

/** Drop rows past the retention window. Safe to call on any schedule. */
export async function pruneActivity() {
  try {
    const [res] = await masterDb().execute(
      'DELETE FROM platform_login_activity WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)',
      [RETENTION_DAYS]
    );
    return res.affectedRows;
  } catch (e) {
    logger.warn('login activity prune failed', e.message);
    return 0;
  }
}

export default { recordLogin, recentActivity, pruneActivity, backfillAttribution };
