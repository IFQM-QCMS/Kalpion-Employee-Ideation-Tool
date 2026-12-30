/** Platform insights (health, revenue, comparison) and announcements - /api/platform/* and /api/settings/announcements. */
import { respond } from '../utils/respond.js';
import asyncHandler from '../utils/asyncHandler.js';
import * as insights from '../services/insightsService.js';
import * as announcements from '../services/announcementService.js';

export const health = asyncHandler(async (req, res) => {
  if (req.query.fresh === '1') insights._clearCache();
  return respond(res, await insights.health());
});

export const revenue = asyncHandler(async (req, res) => {
  if (req.query.fresh === '1') insights._clearCache();
  return respond(res, await insights.revenue());
});

export const paymentsCsv = asyncHandler(async (req, res) => {
  const { filename, csv } = await insights.paymentsCsv({ from: req.query.from, to: req.query.to });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(csv);
});

export const benchmark = asyncHandler(async (req, res) => {
  if (req.query.fresh === '1') insights._clearCache();
  return respond(res, await insights.benchmark({ days: req.query.days }));
});

export const listAnnouncements = asyncHandler(async (req, res) => respond(res, await announcements.list()));
export const createAnnouncement = asyncHandler(async (req, res) => respond(res, await announcements.create(req.body, req.user)));
export const updateAnnouncement = asyncHandler(async (req, res) => respond(res, await announcements.update(req.params.id, req.body)));
export const deleteAnnouncement = asyncHandler(async (req, res) => respond(res, await announcements.remove(req.params.id)));

/** GET /api/settings/announcements - what this signed-in person should see now. */
export const myAnnouncements = asyncHandler(async (req, res) => respond(res, {
  success: true,
  announcements: await announcements.activeFor({ tenantId: req.tenant?.id, role: req.user?.role }),
}));
