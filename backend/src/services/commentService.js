/** Comment service - Node port of PHP api/comments.php (threaded comments). */
import { badRequest, forbidden, notFound } from '../utils/respond.js';
import { getOrgSettings } from './mailerService.js';
import { employeeSections } from './ideaSections.js';
import { STAGE_CATALOG } from './approvalStages.js';

const ADMIN_ROLES = ['admin', 'executive', 'super_admin'];
// The same set ideaService treats as entitled to read a full proposal. Somebody in one of
// these roles is judging ideas, so the discussion is theirs to read.
const PRIVILEGED = ['manager', 'department_manager', 'senior_manager', 'plant_head',
  'executive', 'admin', 'super_admin'];

async function isDraftParticipant(db, idea, ideaId, uid) {
  if (Number(idea.submitter_id) === uid || Number(idea.returned_by) === uid) return true;
  const [[cos] = []] = await db.execute(
    'SELECT 1 AS yes FROM idea_co_suggesters WHERE idea_id = ? AND user_id = ? LIMIT 1', [ideaId, uid]);
  return !!cos;
}

/** Is this discussion open to this person? */
async function canReadThread(db, user, ideaId) {
  if (!user) return false;
  const uid = Number(user.id);
  const [[idea] = []] = await db.execute(
    'SELECT submitter_id, current_reviewer_id, current_stage, status, returned_by FROM ideas WHERE id = ?',
    [ideaId]
  );
  if (!idea) return true;   // a missing idea is the caller's problem, not ours
  // A draft is its authors' alone (and the approver who sent it back) - nobody, however
  // senior, can read it through the idea, so they must not through its comments.
  if (idea.status === 'Draft') return isDraftParticipant(db, idea, ideaId, uid);
  // The same "inside the idea" rule as the idea itself (ideaService.isInsideIdea): admins,
  // the author, whoever is deciding it or has decided it - and every manager-level role only
  // when the organisation lets managers read every idea. Everyone else follows the
  // "What colleagues can read" boxes. Managers used to read every discussion regardless.
  const settings = await getOrgSettings(db);
  if (['admin', 'super_admin'].includes(user.role)) return true;
  if (String(settings.solution_visibility) === 'managers_only' && PRIVILEGED.includes(user.role)) return true;
  if ([idea.submitter_id, idea.current_reviewer_id].some((x) => Number(x) === uid)) return true;
  if (['Submitted', 'Under Review'].includes(idea.status) && !idea.current_reviewer_id
      && idea.current_stage && STAGE_CATALOG[idea.current_stage]?.role === user.role) return true;
  const [[dec] = []] = await db.execute(
    `SELECT 1 AS yes FROM idea_workflow WHERE idea_id = ? AND actor_id = ?
        AND action IN ('Approved','Rejected','Returned','Reviewed') LIMIT 1`, [ideaId, uid]);
  if (dec) return true;
  const [[cos] = []] = await db.execute(
    'SELECT 1 AS yes FROM idea_co_suggesters WHERE idea_id = ? AND user_id = ? LIMIT 1', [ideaId, uid]
  );
  if (cos) return true;
  const [[rv] = []] = await db.execute(
    'SELECT 1 AS yes FROM idea_reviewers WHERE idea_id = ? AND reviewer_id = ? LIMIT 1', [ideaId, uid]
  );
  if (rv) return true;

  return employeeSections(settings).includes('comments');
}

// LIST
export async function list(db, ideaId, user = null) {
  ideaId = Number(ideaId) || 0;
  if (!ideaId) throw badRequest('idea_id is required.');

  // `user` is optional so existing callers keep working; when it is supplied the
  // organisation's section rules are applied.
  if (user && !(await canReadThread(db, user, ideaId))) {
    return { success: true, comments: [], comments_hidden: true };
  }

  const [rows] = await db.execute(
    `SELECT c.id, c.idea_id, c.parent_id, c.content, c.is_deleted, c.created_at,
            u.id AS user_id, u.name AS user_name, u.avatar_initials, u.role AS user_role
     FROM idea_comments c
     LEFT JOIN users u ON u.id = c.user_id
     WHERE c.idea_id = ?
     ORDER BY c.created_at ASC`,
    [ideaId]
  );

  // Which comment ids are referenced as a parent (i.e. have replies).
  const childParentIds = new Set();
  for (const r of rows) {
    if (r.parent_id) childParentIds.add(Number(r.parent_id));
  }

  // Build the idcomment map, applying soft-delete placeholder rules.
  const commentMap = new Map();
  for (const r of rows) {
    r.replies = [];
    if (Number(r.is_deleted) === 1) {
      if (!childParentIds.has(Number(r.id))) continue; // no replies omit
      r.content = '[deleted]';
      r.user_name = null;
      r.avatar_initials = null;
      r.user_role = null;
    }
    commentMap.set(Number(r.id), r);
  }

  // Nest replies under parents (insertion order = created_at ASC, so parents are always
  // present before their children).
  const topLevel = [];
  for (const comment of commentMap.values()) {
    const pid = Number(comment.parent_id ?? 0);
    if (pid && commentMap.has(pid)) {
      commentMap.get(pid).replies.push(comment);
    } else {
      topLevel.push(comment);
    }
  }

  return { success: true, comments: topLevel };
}

// ADD
export async function add(db, user, b) {
  const ideaId = Number(b.idea_id) || 0;
  const content = String(b.content ?? '').trim();
  const parentId = b.parent_id ? Number(b.parent_id) : null;

  if (!ideaId) throw badRequest('idea_id is required.');
  if (content === '') throw badRequest('Comment content cannot be empty.');
  if ([...content].length > 1000) throw badRequest('Comment cannot exceed 1000 characters.');

  const [ideaRows] = await db.execute(
    'SELECT id, status, submitter_id, returned_by FROM ideas WHERE id = ? LIMIT 1', [ideaId]);
  if (!ideaRows.length) throw notFound('Idea not found.');
  // Somebody who may not read the discussion may not write into it either - and a draft
  // belongs to its authors until it is submitted.
  if (ideaRows[0].status === 'Draft'
      && !(await isDraftParticipant(db, ideaRows[0], ideaId, Number(user.id)))) {
    throw notFound('Idea not found.');
  }
  if (!(await canReadThread(db, user, ideaId))) {
    throw forbidden('Comments on this idea are not open to you.');
  }

  if (parentId !== null) {
    const [pRows] = await db.execute(
      'SELECT id FROM idea_comments WHERE id = ? AND idea_id = ? LIMIT 1',
      [parentId, ideaId]
    );
    if (!pRows.length) throw notFound('Parent comment not found.');
  }

  const [result] = await db.execute(
    `INSERT INTO idea_comments (idea_id, user_id, content, parent_id, is_deleted, created_at)
     VALUES (?, ?, ?, ?, 0, NOW())`,
    [ideaId, user.id, content, parentId]
  );
  return { success: true, comment_id: result.insertId };
}

// DELETE
export async function remove(db, user, id) {
  id = Number(id) || 0;
  if (!id) throw badRequest('Comment id is required.');

  const [rows] = await db.execute('SELECT * FROM idea_comments WHERE id = ? LIMIT 1', [id]);
  const comment = rows[0];
  if (!comment) throw notFound('Comment not found.');

  const isOwner = Number(comment.user_id) === Number(user.id);
  const isPriv = ADMIN_ROLES.includes(user.role);
  if (!isOwner && !isPriv) {
    throw forbidden('You do not have permission to delete this comment.');
  }

  const [rc] = await db.execute('SELECT COUNT(*) AS c FROM idea_comments WHERE parent_id = ?', [id]);
  const hasReplies = Number(rc[0].c) > 0;

  if (hasReplies) {
    await db.execute("UPDATE idea_comments SET is_deleted = 1, content = '' WHERE id = ?", [id]);
  } else {
    await db.execute('DELETE FROM idea_comments WHERE id = ?', [id]);
  }

  return { success: true };
}

export default { list, add, remove };
