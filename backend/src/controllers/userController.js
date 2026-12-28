/** User controller - HTTP layer over userService. */
import * as userService from '../services/userService.js';
import * as hierarchyTemplate from '../services/hierarchyTemplateService.js';
import * as authService from '../services/authService.js';
import { respond, badRequest } from '../utils/respond.js';
import asyncHandler from '../utils/asyncHandler.js';
import { repairStrandedIdeas } from '../services/ideaService.js';

/*
 * Who holds which role, and who reports to whom, decide where ideas go. After any change to
 * either, ideas already in flight are re-routed straight away (in the background, so the
 * admin's save is not held up) instead of waiting for the next scheduled pass.
 */
function rerouteSoon(db) {
  setImmediate(() => { repairStrandedIdeas(db).catch(() => {}); });
}
const withReroute = (fn) => async (req, res) => {
  const out = await fn(req);
  rerouteSoon(req.db);
  respond(res, out);
};

export const list = asyncHandler(async (req, res) =>
  respond(res, await userService.list(req.db, req.user, req.query.q))
);

export const adminUsers = asyncHandler(async (req, res) =>
  respond(res, await userService.adminUsers(req.db, {
    q: req.query.q,
    page: req.query.page,
    limit: req.query.limit,
    // MOM §13.9 - filtering happens in SQL, so the console never has to pull the whole user
    // table to narrow it.
    role: req.query.role,
    department: req.query.department,
    status: req.query.status,
    manager_id: req.query.manager_id,
  }))
);

// MOM §13.14 - the reporting-structure template.
export const hierarchyTemplate_download = asyncHandler(async (req, res) => {
  const wb = await hierarchyTemplate.buildTemplate(req.db, req.tenant?.name);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="ifqm-reporting-structure.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

export const hierarchyTemplate_preview = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('No file uploaded.');
  respond(res, await hierarchyTemplate.previewUpload(req.db, req.file.buffer));
});

export const hierarchyTemplate_apply = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('No file uploaded.');
  respond(res, await hierarchyTemplate.applyUpload(req.db, req.file.buffer));
  rerouteSoon(req.db);
});

/** GET /api/users/:id/chain - MOM §13.8, one person's full reporting line. */
export const reportingChain = asyncHandler(async (req, res) =>
  respond(res, await userService.reportingChain(req.db, req.params.id))
);

export const createUser = asyncHandler(withReroute((req) =>
  userService.createUser(req.db, req.user, req.body || {}, req.tenant)));

export const updateUser = asyncHandler(withReroute((req) =>
  userService.updateUser(req.db, req.user, req.params.id ?? req.body?.id, req.body || {}, req.tenant)));

export const updateManager = asyncHandler(withReroute((req) =>
  userService.updateManager(req.db, req.user, req.params.id, req.body || {})));

export const deleteUser = asyncHandler(withReroute((req) =>
  userService.deleteUser(req.db, req.user, req.params.id ?? req.body?.id, req.tenant)));

export const roles = asyncHandler(async (req, res) =>
  respond(res, await userService.roles(req.db, req.user))
);

export const managers = asyncHandler(async (req, res) =>
  respond(res, await userService.managers(req.db))
);

export const hierarchy = asyncHandler(async (req, res) =>
  respond(res, await userService.hierarchy(req.db))
);

// Changing your own mobile number, in two steps: a code to the NEW number, then the code
// back.
export const requestPhoneChangeCode = asyncHandler(async (req, res) =>
  respond(res, await userService.requestPhoneChangeCode(req.db, req.user, req.body || {}, req.tenant))
);

export const confirmPhoneChange = asyncHandler(async (req, res) =>
  respond(res, await userService.confirmPhoneChange(req.db, req.user, req.body || {}, req.tenant))
);

export const updateProfile = asyncHandler(async (req, res) =>
  respond(res, await userService.updateProfile(req.db, req.user, req.body || {}))
);

// Manual escape hatch for a no-email employee whose SMS OTP cannot reach them - see
// authService.issueActivationLink.
export const issueActivationLink = asyncHandler(async (req, res) =>
  respond(res, await authService.issueActivationLink({
    db: req.db, tenant: req.tenant, actor: req.user, userId: req.params.id,
  }))
);

export default { list, adminUsers, reportingChain,
  hierarchyTemplate_download, hierarchyTemplate_preview, hierarchyTemplate_apply, createUser, updateUser, updateManager, deleteUser, roles, managers, hierarchy, updateProfile,
  requestPhoneChangeCode, confirmPhoneChange, issueActivationLink };
