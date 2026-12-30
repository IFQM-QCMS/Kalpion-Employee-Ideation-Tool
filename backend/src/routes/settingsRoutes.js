/** Settings routes - /api/settings/* Ported from PHP api/settings.php. */
import { Router } from 'express';
import * as settings from '../controllers/settingsController.js';
import * as billing from '../controllers/billingController.js';
import * as insights from '../controllers/insightsController.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// Where this organisation's own account stands: the plan, the dates and how long is left.
router.get('/subscription', requireAuth, billing.mySubscription);

// Notices from IFQM shown as a banner to this organisation.
router.get('/announcements', requireAuth, insights.myAnnouncements);

// The organisation's own billing page: plan, dates, payment history, and - when IFQM has a
// gateway configured - the means to pay.
// GTM-015: plan, price and payment history are the organisation's commercial terms, not
// every employee's business. The banner every user sees reads /subscription instead.
router.get('/billing', requireRole('admin', 'super_admin'), billing.myBilling);
router.post('/billing/pay', requireRole('admin', 'super_admin'), billing.payStart);
router.post('/billing/verify', requireRole('admin', 'super_admin'), billing.payVerify);

router.get('/', requireAuth, settings.get);                                   // action=get
router.post('/', requireRole('admin', 'super_admin'), settings.update);       // action=update
router.get('/test-email', requireRole('admin', 'super_admin'), settings.testEmail); // action=send_test_email

export default router;
