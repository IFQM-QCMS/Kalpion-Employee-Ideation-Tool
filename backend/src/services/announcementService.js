/**
 * Announcements from IFQM to the organisations on Kalpion: a banner at the top of every page
 * ("Maintenance tonight 10-11 PM", "New: voice ideas"), to every organisation or chosen ones,
 * to everyone inside them or only their admins, between two dates.
 *
 * Text only - never HTML - so an announcement cannot carry script into thousands of browsers.
 */
import { masterDb } from '../database/master.js';
import { getTenantPool } from '../database/tenant.js';
import { badRequest, notFound } from '../utils/respond.js';
import logger from '../utils/logger.js';

const LEVELS = ['info', 'success', 'warning', 'critical'];

const toSql = (v) => {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') return null;
  const s = String(v).trim();
  // A datetime-local value from the browser is the admin's own clock (India); stored in UTC.
  const d = /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? new Date(s) : new Date(`${s.length === 16 ? `${s}:00` : s}+05:30`);
  if (Number.isNaN(d.getTime())) throw badRequest('That date and time could not be read.');
  return d.toISOString().slice(0, 19).replace('T', ' ');
};

function parseIds(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(',');
  return [...new Set(list.map((x) => parseInt(x, 10)).filter((n) => n > 0))];
}

function shape(row) {
  return {
    ...row,
    tenant_ids: parseIds(row.tenant_ids),
    dismissible: !!row.dismissible,
  };
}

function validate(body, existing = {}) {
  const pick = (k) => (body[k] !== undefined ? body[k] : existing[k]);
  const title = String(pick('title') ?? '').trim();
  if (title.length < 3 || title.length > 160) throw badRequest('Give the announcement a title of 3 to 160 characters.');
  const text = String(pick('body') ?? '').trim();
  if (text.length > 2000) throw badRequest('Keep the message under 2,000 characters.');
  const level = LEVELS.includes(pick('level')) ? pick('level') : 'info';
  const audience = pick('audience') === 'selected' ? 'selected' : 'all';
  const ids = parseIds(pick('tenant_ids'));
  if (audience === 'selected' && !ids.length) throw badRequest('Choose at least one organisation, or send it to all.');
  const roles = pick('roles') === 'admins' ? 'admins' : 'everyone';
  let link = String(pick('link_url') ?? '').trim();
  if (link && !/^https:\/\/[^\s<>"]+$/i.test(link) && !/^\/[^\s<>"]*$/.test(link)) {
    throw badRequest('A link must start with https:// or with / for a page inside Kalpion.');
  }
  if (link.length > 500) link = link.slice(0, 500);
  const linkLabel = String(pick('link_label') ?? '').trim().slice(0, 60) || null;
  // Dates arriving from the browser are India time; those already on file are UTC and kept.
  const starts = body.starts_at !== undefined ? toSql(body.starts_at) : (existing.starts_at ?? null);
  const ends = body.ends_at !== undefined ? toSql(body.ends_at) : (existing.ends_at ?? null);
  if (starts && ends && ends <= starts) throw badRequest('The end must be after the start.');
  // A critical notice cannot be waved away - that is what makes it critical.
  const dismissible = level === 'critical' ? 0 : (pick('dismissible') === false || pick('dismissible') === 0 || pick('dismissible') === '0' ? 0 : 1);
  return {
    title, body: text || null, level, audience,
    tenant_ids: audience === 'selected' ? ids.join(',') : null,
    roles, link_url: link || null, link_label: link ? linkLabel : null,
    starts_at: starts ?? null, ends_at: ends ?? null, dismissible,
  };
}

export async function list() {
  const [rows] = await masterDb().query(
    `SELECT *,
            CASE
              WHEN status = 'archived' THEN 'archived'
              WHEN ends_at IS NOT NULL AND ends_at <= UTC_TIMESTAMP() THEN 'ended'
              WHEN starts_at IS NOT NULL AND starts_at > UTC_TIMESTAMP() THEN 'scheduled'
              ELSE 'live'
            END AS state
       FROM platform_announcements ORDER BY id DESC LIMIT 200`
  );
  return { success: true, announcements: rows.map(shape) };
}

export async function create(body, actor) {
  const v = validate(body || {});
  const [r] = await masterDb().execute(
    `INSERT INTO platform_announcements
       (title, body, level, audience, tenant_ids, roles, link_url, link_label, starts_at, ends_at,
        dismissible, created_by, created_by_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [v.title, v.body, v.level, v.audience, v.tenant_ids, v.roles, v.link_url, v.link_label,
      v.starts_at, v.ends_at, v.dismissible,
      Number(String(actor?.id ?? '').replace(/^pa_/, '')) || null,
      actor?.name ? String(actor.name).slice(0, 120) : null]
  );
  let notified = 0;
  if (body?.notify_admins) notified = await notifyAdmins(r.insertId);
  return { success: true, id: r.insertId, notified, message: 'Announcement published.' };
}

export async function update(id, body) {
  const [[row]] = await masterDb().execute('SELECT * FROM platform_announcements WHERE id = ? LIMIT 1', [Number(id) || 0]);
  if (!row) throw notFound('Announcement not found.');
  const v = validate(body || {}, { ...row, tenant_ids: row.tenant_ids });
  const status = body?.status === 'archived' ? 'archived' : body?.status === 'active' ? 'active' : row.status;
  await masterDb().execute(
    `UPDATE platform_announcements
        SET title=?, body=?, level=?, audience=?, tenant_ids=?, roles=?, link_url=?, link_label=?,
            starts_at=?, ends_at=?, dismissible=?, status=?
      WHERE id=?`,
    [v.title, v.body, v.level, v.audience, v.tenant_ids, v.roles, v.link_url, v.link_label,
      v.starts_at, v.ends_at, v.dismissible, status, row.id]
  );
  return { success: true, message: status === 'archived' ? 'Announcement taken down.' : 'Announcement updated.' };
}

export async function remove(id) {
  const [r] = await masterDb().execute('DELETE FROM platform_announcements WHERE id = ?', [Number(id) || 0]);
  if (!r.affectedRows) throw notFound('Announcement not found.');
  return { success: true, message: 'Announcement deleted.' };
}

/** What one person in one organisation should see right now. */
export async function activeFor({ tenantId, role }) {
  if (!tenantId) return [];
  const isAdmin = ['admin', 'super_admin'].includes(role);
  const [rows] = await masterDb().query(
    `SELECT id, title, body, level, audience, tenant_ids, roles, link_url, link_label, dismissible,
            starts_at, ends_at, created_at
       FROM platform_announcements
      WHERE status = 'active'
        AND (starts_at IS NULL OR starts_at <= UTC_TIMESTAMP())
        AND (ends_at IS NULL OR ends_at > UTC_TIMESTAMP())
      ORDER BY FIELD(level,'critical','warning','info','success'), id DESC
      LIMIT 10`
  );
  const tid = Number(tenantId);
  return rows
    .filter((a) => a.audience === 'all' || parseIds(a.tenant_ids).includes(tid))
    .filter((a) => a.roles === 'everyone' || isAdmin)
    .map(({ tenant_ids, audience, ...a }) => ({ ...a, dismissible: !!a.dismissible }));
}

/** Also drop it in the bell of each target organisation's admins (once). */
async function notifyAdmins(id) {
  const [[a]] = await masterDb().execute('SELECT * FROM platform_announcements WHERE id = ?', [id]);
  if (!a || a.notified_at) return 0;
  const ids = parseIds(a.tenant_ids);
  const [tenants] = await masterDb().query(
    "SELECT * FROM tenants WHERE status = 'active'"
  );
  let n = 0;
  for (const t of tenants) {
    if (a.audience === 'selected' && !ids.includes(Number(t.id))) continue;
    try {
      const pool = getTenantPool(t);
      const [admins] = await pool.query(
        "SELECT id FROM users WHERE role IN ('admin','super_admin') AND status = 'active'"
      );
      for (const u of admins) {
        await pool.execute('INSERT INTO notifications (user_id, title, message) VALUES (?,?,?)',
          [u.id, `IFQM: ${a.title}`.slice(0, 255), a.body || '']);
        n += 1;
      }
    } catch (e) {
      logger.warn(`announcement ${id}: ${t.slug} not notified`, e.message);
    }
  }
  await masterDb().execute('UPDATE platform_announcements SET notified_at = UTC_TIMESTAMP() WHERE id = ?', [id]);
  return n;
}

export default { list, create, update, remove, activeFor };
