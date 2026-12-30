/**
 * The platform's own vital signs, for the Super Admin dashboard: how loaded the server is,
 * who is using Kalpion now and through the day, and how much storage each organisation
 * takes.
 *
 * Server figures are read from inside the server itself (the operating system's load
 * average, memory and disk), so they need no outside account or API key and are live to the
 * second. In a container, load average and memory are the host's own figures - which is the
 * number that matters, because the database and the web server share the same machine.
 */
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { masterDb } from '../database/master.js';
import { getTenantPool } from '../database/tenant.js';
import * as presence from './presenceService.js';
import logger from '../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_BASE = path.join(__dirname, '..', '..', 'uploads');
const KEEP_SAMPLE_DAYS = 120;
const DAY = 86400000;

/** Memory from /proc/meminfo where it exists (MemAvailable is the honest "free"). */
async function memory() {
  try {
    const raw = await fs.readFile('/proc/meminfo', 'utf8');
    const kb = (k) => {
      const m = raw.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'));
      return m ? Number(m[1]) * 1024 : null;
    };
    const total = kb('MemTotal');
    const avail = kb('MemAvailable') ?? kb('MemFree');
    if (total && avail != null) return { total, used: total - avail, source: 'proc' };
  } catch { /* not Linux */ }
  const total = os.totalmem();
  return { total, used: total - os.freemem(), source: 'os' };
}

async function disk(target = '/') {
  try {
    if (typeof fs.statfs !== 'function') return null;
    const s = await fs.statfs(target);
    const total = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    return { total, used: total - free, free };
  } catch {
    return null;
  }
}

const pct = (used, total) => (total ? Math.round((used / total) * 1000) / 10 : null);

/** Live server load. */
export async function serverStats() {
  const cpus = os.cpus()?.length || 1;
  const [l1, l5, l15] = os.loadavg();
  const mem = await memory();
  const dsk = await disk(process.platform === 'win32' ? path.parse(process.cwd()).root : '/');
  // Load average per core, as a percentage. On Windows loadavg is always 0, so it is null.
  const cpuPct = process.platform === 'win32' ? null : Math.min(100, Math.round((l1 / cpus) * 1000) / 10);
  const level = (p) => (p == null ? 'unknown' : p >= 90 ? 'critical' : p >= 70 ? 'high' : p >= 40 ? 'moderate' : 'low');
  return {
    cpu: { cores: cpus, load_1m: l1, load_5m: l5, load_15m: l15, pct: cpuPct, level: level(cpuPct) },
    memory: { total: mem.total, used: mem.used, pct: pct(mem.used, mem.total), level: level(pct(mem.used, mem.total)) },
    disk: dsk ? { ...dsk, pct: pct(dsk.used, dsk.total), level: level(pct(dsk.used, dsk.total)) } : null,
    uptime_seconds: Math.round(os.uptime()),
    app_uptime_seconds: Math.round(process.uptime()),
    app_memory: process.memoryUsage().rss,
    node: process.version,
    hostname: os.hostname(),
    sampled_at: new Date().toISOString(),
  };
}

/** Every five minutes: how many people are online. Feeds the "busiest time of day" chart. */
export async function recordSample() {
  const now = presence.online();
  const s = await serverStats();
  // Rounded to the five-minute slot so a restart cannot write two rows for the same slot.
  const slot = new Date(Math.floor(Date.now() / 300000) * 300000);
  await masterDb().execute(
    `INSERT INTO platform_activity_samples (sampled_at, online_users, online_orgs, load_1m, mem_used_pct)
     VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE online_users = GREATEST(online_users, VALUES(online_users)),
                             online_orgs = GREATEST(online_orgs, VALUES(online_orgs)),
                             load_1m = VALUES(load_1m), mem_used_pct = VALUES(mem_used_pct)`,
    [slot.toISOString().slice(0, 19).replace('T', ' '), now.count, now.orgs,
      s.cpu.load_1m ?? null, s.memory.pct ?? null]
  );
  if (Math.random() < 0.02) {
    await masterDb().execute(
      'DELETE FROM platform_activity_samples WHERE sampled_at < (UTC_TIMESTAMP() - INTERVAL ? DAY)',
      [KEEP_SAMPLE_DAYS]
    ).catch(() => {});
    await masterDb().execute(
      'DELETE FROM platform_daily_active WHERE day < ?', [activeDay(400)]
    ).catch(() => {});
  }
  return now.count;
}

/** The hour (0-23) and date of a UTC timestamp in the viewer's time zone. */
function localParts(date, tz) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}

/** The India calendar date `back` days ago, as YYYY-MM-DD. */
export function activeDay(back = 0) {
  return localParts(new Date(Date.now() - back * DAY), 'Asia/Kolkata').day;
}

function safeTz(tz) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    return 'Asia/Kolkata';
  }
}

/** When people use Kalpion: today hour by hour, the typical day, and daily active users. */
export async function activity({ tz = 'Asia/Kolkata', days = 30 } = {}) {
  const zone = safeTz(tz);
  const span = Math.max(7, Math.min(90, parseInt(days, 10) || 30));
  const db = masterDb();

  const [samples] = await db.query(
    `SELECT sampled_at, online_users, online_orgs, load_1m, mem_used_pct
       FROM platform_activity_samples
      WHERE sampled_at >= (UTC_TIMESTAMP() - INTERVAL ? DAY)
      ORDER BY sampled_at`, [span]
  );

  // mysql2 is set to dateStrings: true, so these are 'YYYY-MM-DD HH:MM:SS' in UTC.
  const asDate = (v) => new Date(`${String(v).replace(' ', 'T')}Z`);
  const today = localParts(new Date(), zone).day;

  const todayHours = Array.from({ length: 24 }, () => ({ peak: 0, sum: 0, n: 0 }));
  const typical = Array.from({ length: 24 }, () => ({ peak: 0, sum: 0, n: 0 }));
  for (const s of samples) {
    const { day, hour } = localParts(asDate(s.sampled_at), zone);
    const v = Number(s.online_users) || 0;
    const t = typical[hour];
    t.peak = Math.max(t.peak, v); t.sum += v; t.n += 1;
    if (day === today) {
      const h = todayHours[hour];
      h.peak = Math.max(h.peak, v); h.sum += v; h.n += 1;
    }
  }
  const nowHour = localParts(new Date(), zone).hour;
  const shape = (arr, cut = 24) => arr.map((h, hour) => ({
    hour,
    peak: hour < cut ? h.peak : null,
    avg: h.n ? Math.round((h.sum / h.n) * 10) / 10 : (hour < cut ? 0 : null),
    samples: h.n,
  }));
  const typicalOut = shape(typical);
  const busiest = typicalOut.reduce((best, h) => (h.avg > (best?.avg ?? -1) ? h : best), null);

  // Sign-ins by hour come from the sign-in feed, so this has history from day one.
  const [signins] = await db.query(
    `SELECT created_at FROM platform_login_activity
      WHERE outcome = 'success' AND actor_type = 'tenant_user'
        AND created_at >= (UTC_TIMESTAMP() - INTERVAL ? DAY)`, [span]
  );
  const signinHours = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  for (const r of signins) signinHours[localParts(asDate(r.created_at), zone).hour].count += 1;

  // Daily active people (organisation users only), per day. Days are India dates - the
  // same calendar presenceService writes them in.
  const d0 = activeDay(0);
  const [dau] = await db.query(
    `SELECT day, COUNT(*) AS users, COUNT(DISTINCT tenant_id) AS orgs
       FROM platform_daily_active
      WHERE actor_type = 'tenant_user' AND day >= ?
      GROUP BY day ORDER BY day`, [activeDay(span - 1)]
  );
  const [[active]] = await db.query(
    `SELECT
       COUNT(DISTINCT CASE WHEN day = ? THEN CONCAT(tenant_id,':',actor_id) END) AS today,
       COUNT(DISTINCT CASE WHEN day >= ? THEN CONCAT(tenant_id,':',actor_id) END) AS week,
       COUNT(DISTINCT CASE WHEN day >= ? THEN CONCAT(tenant_id,':',actor_id) END) AS month
     FROM platform_daily_active WHERE actor_type = 'tenant_user' AND day >= ?`,
    [d0, activeDay(6), activeDay(29), activeDay(29)]
  );

  const peakEver = samples.reduce((m, s) => Math.max(m, Number(s.online_users) || 0), 0);
  return {
    tz: zone,
    days: span,
    tracking_since: samples[0] ? asDate(samples[0].sampled_at).toISOString() : null,
    today: shape(todayHours, nowHour + 1),
    typical_day: typicalOut,
    busiest_hour: busiest && busiest.avg > 0 ? busiest.hour : null,
    peak_online: peakEver,
    signins_by_hour: signinHours,
    signins_total: signins.length,
    daily_active: dau.map((d) => ({ day: String(d.day).slice(0, 10), users: Number(d.users), orgs: Number(d.orgs) })),
    active_users: {
      today: Number(active?.today) || 0,
      week: Number(active?.week) || 0,
      month: Number(active?.month) || 0,
    },
  };
}

async function dirSize(dir) {
  let bytes = 0;
  let files = 0;
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return { bytes, files }; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = await dirSize(full);
      bytes += sub.bytes; files += sub.files;
    } else {
      try { bytes += (await fs.stat(full)).size; files += 1; } catch { /* gone */ }
    }
  }
  return { bytes, files };
}

/** Database and file storage per organisation, plus users and activity, and the totals. */
export async function storage() {
  const db = masterDb();
  const [tenants] = await db.query(
    `SELECT t.id, t.name, t.slug, t.status, t.db_name, t.db_host, t.expected_users, t.created_at,
            p.name AS plan_name, p.max_users
       FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
      WHERE t.status <> 'deleted' ORDER BY t.name`
  );
  const [schemas] = await db.query(
    `SELECT TABLE_SCHEMA AS db, SUM(DATA_LENGTH + INDEX_LENGTH) AS bytes, SUM(TABLE_ROWS) AS approx_rows
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA LIKE 'ifqm%'
      GROUP BY TABLE_SCHEMA`
  );
  const bySchema = new Map(schemas.map((s) => [s.db, Number(s.bytes) || 0]));
  const [[masterRow] = []] = await db.query('SELECT DATABASE() AS name');
  const masterName = masterRow?.name || 'ifqm_master';

  const [act] = await db.query(
    `SELECT tenant_id,
            COUNT(DISTINCT CASE WHEN day >= ? THEN actor_id END) AS week,
            COUNT(DISTINCT actor_id) AS month
       FROM platform_daily_active
      WHERE actor_type = 'tenant_user' AND day >= ?
      GROUP BY tenant_id`, [activeDay(6), activeDay(29)]
  );
  const actBy = new Map(act.map((a) => [Number(a.tenant_id), a]));
  const live = presence.online({ actorType: 'tenant_user' }).people;
  const liveBy = new Map();
  for (const p of live) liveBy.set(Number(p.tenant_id), (liveBy.get(Number(p.tenant_id)) || 0) + 1);

  const orgs = [];
  for (const t of tenants) {
    const row = {
      id: t.id, name: t.name, slug: t.slug, status: t.status, plan_name: t.plan_name,
      max_users: t.max_users, expected_users: t.expected_users,
      db_bytes: bySchema.get(t.db_name) || 0,
      files_bytes: 0, files: 0, users: null, active_users: null, ideas: null,
      online_now: liveBy.get(Number(t.id)) || 0,
      active_7d: Number(actBy.get(Number(t.id))?.week) || 0,
      active_30d: Number(actBy.get(Number(t.id))?.month) || 0,
    };
    try {
      const pool = getTenantPool(t);
      const [[u]] = await pool.query(
        "SELECT COUNT(*) AS total, SUM(status = 'active') AS active FROM users"
      );
      const [[i]] = await pool.query('SELECT COUNT(*) AS c FROM ideas');
      row.users = Number(u.total) || 0;
      row.active_users = Number(u.active) || 0;
      row.ideas = Number(i.c) || 0;
    } catch (e) {
      row.db_error = true;
      logger.warn(`storage: ${t.slug} unreadable`, e.message);
    }
    const f = await dirSize(path.join(UPLOADS_BASE, t.slug));
    row.files_bytes = f.bytes; row.files = f.files;
    row.total_bytes = row.db_bytes + row.files_bytes;
    orgs.push(row);
  }
  orgs.sort((a, b) => b.total_bytes - a.total_bytes);

  const sum = (k) => orgs.reduce((s, o) => s + (Number(o[k]) || 0), 0);
  const masterBytes = bySchema.get(masterName) || 0;
  const tenantDbs = new Set(tenants.map((t) => t.db_name));
  // Kalpion databases that belong to no current organisation (left behind by a deletion).
  const orphanBytes = [...bySchema.entries()]
    .filter(([name]) => name !== masterName && !tenantDbs.has(name) && !/test/.test(name))
    .reduce((s, [, b]) => s + b, 0);
  return {
    organisations: orgs,
    totals: {
      organisations: orgs.length,
      users: sum('users'),
      active_users: sum('active_users'),
      ideas: sum('ideas'),
      db_bytes: sum('db_bytes'),
      files_bytes: sum('files_bytes'),
      files: sum('files'),
      master_db_bytes: masterBytes,
      orphan_db_bytes: orphanBytes,
      all_bytes: sum('db_bytes') + sum('files_bytes') + masterBytes + orphanBytes,
    },
  };
}

/** Everything the System & Usage page shows, in one response. */
export async function overview({ tz } = {}) {
  const [server, act, store] = await Promise.all([serverStats(), activity({ tz }), storage()]);
  const nowOnline = presence.online({ actorType: 'tenant_user' });
  return {
    success: true,
    server,
    online: {
      users: nowOnline.count,
      orgs: nowOnline.orgs,
      people: nowOnline.people.slice(0, 50),
      platform_admins: presence.online({ actorType: 'platform_admin' }).count,
    },
    activity: act,
    storage: store,
  };
}

export default { serverStats, recordSample, activity, storage, overview };
