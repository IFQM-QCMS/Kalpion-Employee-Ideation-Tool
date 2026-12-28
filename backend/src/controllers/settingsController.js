/** Settings controller - HTTP layer over settingsService. */
import * as settingsService from '../services/settingsService.js';
import { repairStrandedIdeas } from '../services/ideaService.js';
import { respond } from '../utils/respond.js';
import asyncHandler from '../utils/asyncHandler.js';

export const get = asyncHandler(async (req, res) =>
  respond(res, await settingsService.getSettings(req.db, req.user))
);

export const update = asyncHandler(async (req, res) => {
  const out = await settingsService.updateSettings(req.db, req.body || {});
  // A changed approval path applies to ideas already in flight at once, not at the next
  // background pass: re-route them now.
  if (req.body && 'approval_stages' in req.body) {
    try { out.rerouted = await repairStrandedIdeas(req.db); } catch { /* the save itself stands */ }
  }
  respond(res, out);
});

export const testEmail = asyncHandler(async (req, res) =>
  respond(res, await settingsService.sendTestEmail(req.db, req.user))
);

export default { get, update, testEmail };
