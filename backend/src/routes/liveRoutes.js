/*
 * GET /api/live/pulse - "has anything changed?" in one cheap round trip.
 *
 * Every list screen (review queue, all ideas, rejected, the board, the audit trail,
 * analytics) and the notification bell ask this every ~20 seconds while their tab is visible,
 * and reload their real data only when the answer changes. Polling every list in full would
 * cost a few heavy queries per person per refresh; this costs a handful of index lookups.
 */
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import asyncHandler from '../utils/asyncHandler.js';
import { respond } from '../utils/respond.js';

const router = Router();
router.use(requireAuth);

router.get('/pulse', asyncHandler(async (req, res) => {
  // A platform administrator has no organisation database behind them.
  if (!req.db || req.user?.role === 'platform_admin') {
    return respond(res, { success: true, stamp: '0', unread: 0, notif_max: 0 });
  }
  const db = req.db;
  const one = async (sql, args = []) => {
    try { const [rows] = await db.execute(sql, args); return rows[0] || {}; } catch { return {}; }
  };
  const [ideas, wf, votes, comments, notif] = await Promise.all([
    one('SELECT MAX(id) AS m, MAX(updated_at) AS u, COUNT(*) AS c FROM ideas'),
    one('SELECT MAX(id) AS m FROM idea_workflow'),
    one('SELECT COUNT(*) AS c FROM idea_votes'),
    one('SELECT MAX(id) AS m FROM idea_comments'),
    one('SELECT MAX(id) AS m, SUM(is_read = 0) AS unread FROM notifications WHERE user_id = ?', [req.user.id]),
  ]);
  const stamp = [ideas.m, ideas.u, ideas.c, wf.m, votes.c, comments.m].map((v) => v ?? 0).join('|');
  respond(res, {
    success: true,
    stamp,
    unread: Number(notif.unread) || 0,
    notif_max: Number(notif.m) || 0,
  });
}));

export default router;
