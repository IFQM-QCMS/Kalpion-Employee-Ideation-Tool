/**
 * Who is using Kalpion right now.
 *
 * The login-activity feed only knows about sign-ins, and a session lasts hours, so somebody
 * working away in the app since this morning never showed up as "active". Every
 * authenticated request touches this map instead (an open tab polls every 20 seconds while
 * visible), so "online" means "used Kalpion in the last few minutes".
 *
 * Kept in memory on purpose: it is a live view, not a record (the sign-in feed is the
 * record), it costs nothing per request, and the API runs as a single process. A restart
 * empties it and it refills within one poll interval.
 */
const ONLINE_MS = 5 * 60 * 1000;
const FORGET_MS = 30 * 60 * 1000;
const seen = new Map();

const keyOf = (u) => `${u.type}:${u.tenantId || 0}:${u.id}`;

/** Record a request from a signed-in person. */
export function touch({ type, id, name = null, email = null, role = null, tenantId = null, tenantName = null, tenantSlug = null }) {
  if (id == null) return;
  const key = keyOf({ type, id, tenantId });
  const prev = seen.get(key);
  const now = Date.now();
  seen.set(key, {
    type, id: String(id), name, email, role,
    tenant_id: tenantId || null, tenant_name: tenantName, tenant_slug: tenantSlug,
    since: prev && now - prev.last < ONLINE_MS ? prev.since : now,
    last: now,
  });
  if (seen.size > 5000 || Math.random() < 0.01) prune(now);
  markActiveToday(type, id, tenantId);
}

/*
 * Daily active users: one row per person per (India) day, written the first time they are
 * seen that day. Remembered in memory so it is one INSERT per person per day, not per request.
 */
const activeToday = new Set();
let activeDayKey = '';
const indiaDay = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

function markActiveToday(type, id, tenantId) {
  const day = indiaDay();
  if (day !== activeDayKey) { activeToday.clear(); activeDayKey = day; }
  const key = `${type}:${tenantId || 0}:${id}`;
  if (activeToday.has(key)) return;
  activeToday.add(key);
  import('../database/master.js')
    .then(({ masterDb }) => masterDb().execute(
      'INSERT IGNORE INTO platform_daily_active (day, actor_type, tenant_id, actor_id) VALUES (?,?,?,?)',
      [day, type, Number(tenantId) || 0, String(id).slice(0, 40)]
    ))
    // Never breaks the request itself, and is not retried on every request if the table is
    // briefly unavailable - one missed row costs far less than hammering the database.
    .catch(() => {});
}

/** Signed out: off the list at once rather than five minutes later. */
export function drop({ type, id, tenantId = null }) {
  seen.delete(keyOf({ type, id, tenantId }));
}

function prune(now = Date.now()) {
  for (const [k, v] of seen) if (now - v.last > FORGET_MS) seen.delete(k);
}

/** People active in the last five minutes, most recent first. */
export function online({ actorType = 'all', tenantId = null } = {}) {
  const now = Date.now();
  const type = actorType === 'platform_admin' ? 'platform_admin' : actorType === 'tenant_user' ? 'tenant_user' : null;
  const people = [...seen.values()]
    .filter((p) => now - p.last <= ONLINE_MS)
    .filter((p) => !type || p.type === type)
    .filter((p) => !tenantId || Number(p.tenant_id) === Number(tenantId))
    .sort((a, b) => b.last - a.last);
  return {
    count: people.length,
    orgs: new Set(people.filter((p) => p.tenant_id).map((p) => p.tenant_id)).size,
    people: people.slice(0, 100).map((p) => ({
      actor_type: p.type, actor_id: p.id, name: p.name, email: p.email, role: p.role,
      tenant_id: p.tenant_id, tenant_name: p.tenant_name,
      last_seen: new Date(p.last).toISOString(), online_since: new Date(p.since).toISOString(),
    })),
  };
}

export function _reset() { seen.clear(); activeToday.clear(); }

export default { touch, drop, online };
