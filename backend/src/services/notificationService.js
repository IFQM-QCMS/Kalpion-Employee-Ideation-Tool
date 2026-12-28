/*
 * Notification service - Node port of the `notifications` and `mark_read` actions in PHP
 * api/users.php.
 */

const IDEA_CODE_RE = /IDA-\d{4}-\d{3}/;

// Twenty was too few to be "your notifications" - an active reviewer passes that in a
// week, and the panel silently stopped at the twentieth with no way to reach the rest.
const PAGE = 50;

export async function list(db, user, { limit } = {}) {
  const n = Math.max(1, Math.min(200, parseInt(limit, 10) || PAGE));
  const [notifs] = await db.execute(
    // Interpolated after clamping to an integer: MySQL 8 rejects a placeholder in LIMIT on a
    // prepared statement, which is what broke the user list.
    `SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT ${n}`,
    [user.id]
  );

  // Older notifications carry the idea only as a code in their text. Resolve them all in ONE
  // query (this used to be a lookup and an update per notification - up to 100 round trips
  // every time the bell opened, which is what made the panel slow to appear).
  const wanted = new Map();
  for (const item of notifs) {
    if (item.idea_id) continue;
    const m = String(item.message ?? '').match(IDEA_CODE_RE) || String(item.title ?? '').match(IDEA_CODE_RE);
    if (m) wanted.set(item.id, m[0]);
  }
  if (wanted.size) {
    const codes = [...new Set(wanted.values())];
    const [rows] = await db.execute(
      `SELECT id, idea_code FROM ideas WHERE idea_code IN (${codes.map(() => '?').join(',')})`, codes);
    const byCode = new Map(rows.map((r) => [r.idea_code, Number(r.id)]));
    for (const item of notifs) {
      const found = byCode.get(wanted.get(item.id));
      if (found) {
        item.idea_id = found;
        db.execute('UPDATE notifications SET idea_id=? WHERE id=?', [found, item.id]).catch(() => {});
      }
    }
  }

  // Counted in the database, not by filtering the page above - one statement for both.
  const [[{ unread, total }]] = await db.execute(
    'SELECT SUM(is_read = 0) AS unread, COUNT(*) AS total FROM notifications WHERE user_id=?',
    [user.id]
  );

  return {
    success: true,
    notifications: notifs,
    unread_count: Number(unread) || 0,
    total: Number(total) || 0,
    // So the panel can say "showing 50 of 137" rather than pretending 50 is all there is,
    // which is what it did before.
    has_more: Number(total) > notifs.length,
  };
}

/** Mark notifications read. */
export async function markRead(db, user, ids = null) {
  const list_ = Array.isArray(ids)
    ? [...new Set(ids.map((v) => Number(v)).filter(Number.isFinite))]
    : null;

  if (list_ && list_.length) {
    const holes = list_.map(() => '?').join(',');
    const [r] = await db.execute(
      `UPDATE notifications SET is_read=1 WHERE user_id=? AND id IN (${holes})`,
      [user.id, ...list_]
    );
    return { success: true, updated: r.affectedRows };
  }

  // No ids supplied - "mark all read".
  const [r] = await db.execute(
    'UPDATE notifications SET is_read=1 WHERE user_id=? AND is_read=0', [user.id]
  );
  return { success: true, updated: r.affectedRows };
}

export default { list, markRead };
