/*
 * Score routes - /api/score/* Ported from PHP api/score.php. `score` requires auth;
 * `batch_rescore` is admin-only (PHP requireRole('admin') - not super_admin).
 */
import { Router } from 'express';
import * as score from '../controllers/scoreController.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { heavyLimiter } from '../middleware/rateLimiter.js';

const router = Router();

// GTM-016: this RECOMPUTES and overwrites an idea's score (and calls the AI provider when one
// is configured), and it returned the scoring reason even where predictions are hidden from
// employees. No screen calls it; it is an administrator's tool.
router.get('/', requireRole('admin'), heavyLimiter, score.score); // action=score&id=
// Batch rescore walks every idea through the AI scorer - one click, unbounded cost (and
// real money if a provider key is configured). Cap it.
router.post('/batch-rescore', requireRole('admin'), heavyLimiter, score.batchRescore);

export default router;
