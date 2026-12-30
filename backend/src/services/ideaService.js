/** Idea service - Node port of PHP api/ideas.php (idea lifecycle + workflow). */
import config from '../config/index.js';
import { computeAIScoreWithReason } from './aiService.js';
import { getApprovalConfig, configForIdea, advanceStage, rolePlaysStages } from './settingsService.js';
import { seniorityRanks, rankOf, STAGE_CATALOG, STAGE_KEYS } from './approvalStages.js';
import { getOrgSettings, queueEmail } from './mailerService.js';
import { generateIdeaCode, addNotification, addWorkflow, addPoints } from './coreHelpers.js';
import { badRequest, forbidden, notFound, ApiError } from '../utils/respond.js';
import logger from '../utils/logger.js';
import { IDEA_SECTIONS, employeeSections } from './ideaSections.js';

const POINTS = config.points;
const conflict = (msg) => new ApiError(409, msg);
// A TEXT column holds 65,535 bytes; at up to 4 bytes a character this always fits.
const MAX_TEXT = 10000;

const INDIVIDUAL_ROLES = ['trainee', 'employee'];
// department_manager sits with the other line roles: it sees its own reports' ideas.
// plant_head is org-wide, so it sits with the admin set and sees all of them - the same
// split executive already had.
const TEAM_ROLES = ['team_lead', 'project_lead', 'manager', 'department_manager', 'senior_manager'];
const ADMIN_ROLES = ['plant_head', 'executive', 'admin', 'super_admin'];

/*
 * Where a person opens this idea in the app. Every email about an idea carries it, because a
 * notice that says "please log in" makes the reader hunt for the thing it is about.
 */
export function ideaLink(ideaId, { forReviewer = false } = {}) {
  const base = String(config.frontendBaseUrl || '').replace(/\/+$/, '');
  return `${base}/${forReviewer ? 'review' : 'my-ideas'}?idea=${ideaId}`;
}

/*
 * Who, right now, could pick this idea up at `stage`: every active holder of the stage's
 * role other than the author. Used to decide whether forwarding to a stage is worth offering
 * and to refuse a forward that would only strand the idea.
 */
async function holdersOf(db, role, submitterId) {
  const [rows] = await db.execute(
    "SELECT id, name, email FROM users WHERE role = ? AND status = 'active' AND id <> ?",
    [role, submitterId]);
  return rows;
}

/*
 * The catalogue stages the final approver could still forward this idea to: not already in
 * its chain, and held by somebody who is not the author.
 */
async function forwardOptions(db, cfg, idea) {
  const have = new Set(cfg.stages);
  const out = [];
  for (const key of STAGE_KEYS) {
    const spec = STAGE_CATALOG[key];
    if (!spec.role || have.has(key)) continue;
    const people = await holdersOf(db, spec.role, idea.submitter_id);
    if (!people.length) continue;
    out.push({
      stage: key,
      label: cfg.labels[key] || spec.label,
      role: spec.role,
      holders: people.map((u) => ({ id: u.id, name: u.name })),
    });
  }
  return out;
}
const PRIVILEGED_ANON = ['manager', 'department_manager', 'senior_manager', 'plant_head', 'executive', 'admin', 'super_admin'];

/** Roles that may read an idea's full proposed solution. */
const PRIVILEGED_SOLUTION = PRIVILEGED_ANON;

/** MOM §14.5 - Time Required is a fixed three-band dropdown. */
export const TIME_REQUIRED_BANDS = ['lt_3m', '3_6m', '6_12m'];
export const SOLUTION_TAGS = ['process_improvement', 'quality', 'cost', 'delivery'];

/** MOM §13.10 - patentability, a separate axis from approval status. */
export const PATENTABILITY_VALUES = [
  'not_assessed', 'not_patentable', 'possible', 'recommended', 'filed',
];

/*
 * MOM §13.1 - solution visibility is now the organisation's choice, not a constant.
 * `everyone` restores the pre-MOM behaviour; `managers_only` is the strictest, hiding the
 * text from peers entirely.
 */
/** MOM §14.10 - who may read the AI's assessment of an idea. */
function predictionMode(settings) {
  const v = String(settings?.prediction_visibility ?? 'seniors');
  return ['seniors', 'everyone'].includes(v) ? v : 'seniors';
}

/** Hide the AI reasoning from people not entitled to it. */
export function safeUid(user) {
  if (!user || user.id === undefined || user.id === null) return 0;
  const cleaned = String(user.id).replace(/\D/g, '');
  const num = parseInt(cleaned, 10);
  return Number.isFinite(num) ? num : 0;
}

function redactPrediction(user, idea, mode) {
  if (mode === 'everyone') { idea.prediction_hidden = false; return idea; }
  const uid = safeUid(user);
  if (Number(idea.submitter_id) === uid || PRIVILEGED_SOLUTION.includes(user.role)) {
    idea.prediction_hidden = false;
    return idea;
  }
  idea.ai_reason = null;
  idea.prediction_hidden = true;
  return idea;
}

export function visibilityMode(settings) {
  const v = String(settings?.solution_visibility ?? 'authors_reviewers');
  return ['authors_reviewers', 'managers_only', 'everyone'].includes(v) ? v : 'authors_reviewers';
}

/** First sentence of a solution, or a hard-truncated opening - whichever is shorter. */
export function summariseSolution(text, limit = 140) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const sentenceEnd = clean.search(/[.!?](\s|$)/);
  if (sentenceEnd > 0 && sentenceEnd + 1 <= limit) return clean.slice(0, sentenceEnd + 1);
  if (clean.length <= limit) return clean;
  // Cut on a word boundary so the preview does not end mid-word.
  const cut = clean.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + '...';
}

/** Trim a problem statement down to an extract. */
export function previewText(text, limit = 180) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length <= limit) return clean;
  const window = clean.slice(0, limit);
  const lastStop = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '));
  if (lastStop > limit * 0.5) return clean.slice(0, lastStop + 1);
  const lastSpace = window.lastIndexOf(' ');
  return (lastSpace > limit * 0.6 ? window.slice(0, lastSpace) : window).trimEnd() + '...';
}

// Strip the sections this organisation does not let ordinary colleagues see.
function applySectionVisibility(idea, allowed) {
  const hidden = IDEA_SECTIONS.filter((x) => !allowed.includes(x));
  if (!hidden.length) { idea.hidden_sections = []; return idea; }

  for (const section of hidden) {
    switch (section) {
      case 'situation':
        idea.present_situation = null;
        idea.situation_summary = null;
        break;
      case 'solution':
        idea.proposed_solution = null;
        idea.solution_summary = null;
        break;
      case 'benefits':
        idea.tangible_benefit = null;
        idea.intangible_benefit = null;
        // These two are benefit text under different column names.
        idea.benefits_expected = null;
        idea.support_required = null;
        break;
      case 'business_case':
        idea.investment_required = null;
        idea.feasibility = null;
        idea.implementation_duration = null;
        idea.expected_implementation_date = null;
        idea.time_required = null;
        idea.roi_value = null;
        idea.roi_type = null;
        idea.roi_note = null;
        idea.implementation_status = null;
        idea.implementation_note = null;
        break;
      case 'attachments':
        idea.attachments = [];
        break;
      case 'co_suggesters':
        idea.co_suggesters = [];
        idea.co_suggesters_display = '';
        break;
      case 'timeline':
        idea.workflow = [];
        idea.reviewers = [];
        break;
      // 'comments' is served by its own endpoint; see commentService.
      default:
        break;
    }
  }
  idea.hidden_sections = hidden;
  return idea;
}

/*
 * Apply the organisation's reading rules to one idea, for one viewer.
 *
 * The author, a co-suggester and the reviewer judging it are INSIDE the idea and read it
 * whole - that is what the settings screen promises in as many words. Everybody else is a
 * colleague, and sees the sections the organisation has opened plus the fields that are
 * always public (title, code, status, department, impact, score), because those are what
 * make an idea findable and what the leaderboard counts.
 *
 * Every screen that lists or opens an idea goes through here, so a change on the settings
 * screen reaches all of them at once instead of each one deciding for itself.
 */
export function applyReadingRules(user, idea, settings, { detail = false } = {}) {
  const mode = visibilityMode(settings);
  const previewChars = parseInt(settings.situation_preview_chars, 10) || 180;

  idea.viewer_inside = isInsideIdea(user, idea, mode);
  redactSolution(user, idea, mode, previewChars);
  delete idea.decider_ids;
  redactPrediction(user, idea, predictionMode(settings));

  if (!idea.viewer_inside) {
    applySectionVisibility(idea, employeeSections(settings));
  } else {
    idea.hidden_sections = [];
  }

  // A browse list never carries full text, for anybody - they get it from the detail
  // endpoint, which is where entitlement is decided per idea.
  if (!detail) {
    idea.proposed_solution = null;
    idea.present_situation = null;
  }
  return idea;
}

/** Is this person inside this idea? */
/*
 * Who is INSIDE an idea - and so reads all of it, whatever the reading settings say:
 *   - the author and the co-suggesters (it is their writing);
 *   - whoever is deciding it now: the named reviewer, an assigned committee reviewer, or -
 *     while it is open to every holder of a step - each holder of that step;
 *   - anyone who has already decided it (approved, rejected, sent back, reviewed);
 *   - the organisation's admins, who moderate ideas (archive, patentability) but never
 *     approve them except under routing rule 7.
 * With "Who can read the full solution" set to managers-and-above, every manager-level role
 * is inside too - that is what the option means.
 *
 * Everybody else - including a manager in another department with nothing to do with the
 * idea - is a colleague and reads exactly what "What colleagues can read" allows. Managers
 * used to be treated as inside every idea, so those boxes silently did not apply to them.
 */
const ORG_ADMINS = ['admin', 'super_admin'];
const DECISION_ACTIONS = ['Approved', 'Rejected', 'Returned', 'Reviewed'];
export function isInsideIdea(user, idea, mode = null) {
  const uid = Number(user?.id);
  if (!uid) return false;
  if (ORG_ADMINS.includes(user.role)) return true;
  if (Number(idea.submitter_id) === uid) return true;
  if (Number(idea.current_reviewer_id) === uid) return true;
  /*
   * co_suggesters is the record of who raised the idea jointly. Every query that feeds this
   * function carries it, because the two columns that used to answer the question held only
   * the first two names and quietly lost everybody after them.
   */
  if ((idea.co_suggesters || []).some((c) => Number(c.id) === uid)) return true;
  if ((idea.reviewers || []).some((r) => Number(r.reviewer_id) === uid)) return true;
  if (['Submitted', 'Under Review'].includes(idea.status) && !idea.current_reviewer_id
      && idea.current_stage && STAGE_CATALOG[idea.current_stage]?.role === user.role) return true;
  if ((idea.workflow || []).some((w) => Number(w.actor_id) === uid && DECISION_ACTIONS.includes(w.action))) return true;
  if (String(idea.decider_ids || '').split(',').some((x) => Number(x) === uid)) return true;
  if (mode === 'managers_only' && PRIVILEGED_SOLUTION.includes(user.role)) return true;
  return false;
}

/** May this viewer read the full solution of this idea? */
export function canReadSolution(user, idea, mode = 'authors_reviewers') {
  // The author always sees their own proposal, in every mode. A setting that could hide
  // someone's own writing from them would be a bug, not a policy.
  if (Number(idea.submitter_id) === Number(user.id)) return true;
  if (mode === 'everyone') return true;
  return isInsideIdea(user, idea, mode);
}

/** Replace the full solution with a summary unless the viewer is entitled to it. */
function redactSolution(user, idea, mode = 'authors_reviewers', previewChars = 180) {
  idea.solution_summary = summariseSolution(idea.proposed_solution);
  if (!canReadSolution(user, idea, mode)) {
    idea.proposed_solution = null;
    idea.solution_redacted = true;
    // The situation goes the same way. Whoever may not read the fix may not read the whole
    // problem either - only enough to know what it is about.
    idea.situation_summary = previewText(idea.present_situation, previewChars);
    idea.present_situation = null;
    idea.situation_redacted = true;
  } else {
    idea.solution_redacted = false;
    idea.situation_summary = previewText(idea.present_situation, previewChars);
    idea.situation_redacted = false;
  }
  return idea;
}

/*
 * GTM-009. The name was hidden but submitter_id (and the co-suggester columns) still went to
 * the browser, so anybody could look the author up. Everything that identifies them goes.
 */
export function maskAnonymousRow(idea) {
  idea.submitter_name = 'Anonymous';
  idea.submitter_email = null;
  idea.avatar_initials = '?';
  idea.department = '-';
  idea.business_unit = '-';
  idea.manager_name = null;
  idea.submitter_id = null;
  idea.co_suggester_1_id = null;
  idea.co_suggester_2_id = null;
}

// LIST
export async function list(db, user, { status, search, impact, archived, tag, time_required: timeReq } = {}) {
  const where = [];
  const params = [];

  // Archived ideas are hidden unless explicitly asked for (MOM §13.2).
  if (String(archived) === '1' || archived === true) {
    where.push('i.archived_at IS NOT NULL');
  } else if (String(archived) !== 'all') {
    where.push('i.archived_at IS NULL');
  }

  // §14.6 - filter by solution tag. Matched on the CSV with delimiters on both sides so
  // `cost` cannot match `cost_saving`.
  if (tag && SOLUTION_TAGS.includes(tag)) {
    where.push("CONCAT(',', IFNULL(i.solution_tags,''), ',') LIKE ?");
    params.push(`%,${tag},%`);
  }

  if (timeReq && TIME_REQUIRED_BANDS.includes(timeReq)) {
    where.push('i.time_required = ?');
    params.push(timeReq);
  }

  /*
   * The two legacy co_suggester columns hold only the first two people named; the third
   * onward live in idea_co_suggesters alone. Scoping on the columns therefore hid an idea
   * from a co-suggester who happened to be added third.
   */
  /*
   * No role is scoped to a subset of the rows any more.
   *
   * This list used to show a trainee or an employee only their own and co-authored ideas, and
   * a team role only their team's - so "All Ideas" was never all ideas, the settings that
   * govern what a colleague may read on SOMEBODY ELSE'S idea had nothing on the page to act
   * on, and a manager who had just rejected an idea from outside their team was told "No
   * rejected ideas".
   *
   * Which rows appear is not where confidentiality is decided; WHAT each row says is, and
   * applyReadingRules below decides it per viewer per idea. The public Idea Board already
   * showed every employee every idea under exactly these rules, so this shows nothing that
   * was not already readable - it makes the two screens agree.
   *
   * Two exclusions remain, above and below this: an archived idea, and somebody else's
   * unsubmitted draft.
   */

  /*
   * A draft has not been submitted to anybody. It belongs to its author until it is, so it
   * does not appear in a list built for everybody else - which is also why this page's status
   * filter never offered "Draft".
   */
  where.push("(i.status <> 'Draft' OR i.submitter_id = ?)");
  params.push(user.id);

  if (status) { where.push('i.status = ?'); params.push(status); }
  if (search) {
    // Submitted By and Department are columns of this very table, so a search that cannot
    // match them reads as "this person has never submitted anything".
    // GTM-009: an anonymous idea must not be findable by its author's name or department -
    // for a viewer who may not see who wrote it, those two columns do not match it.
    const anonOk = PRIVILEGED_ANON.includes(user.role);
    where.push(anonOk
      ? '(i.title LIKE ? OR i.idea_code LIKE ? OR u.name LIKE ? OR u.department LIKE ?)'
      : '(i.title LIKE ? OR i.idea_code LIKE ? OR ((i.is_anonymous = 0 OR i.submitter_id = ?) AND (u.name LIKE ? OR u.department LIKE ?)))');
    const s = `%${search}%`;
    if (anonOk) params.push(s, s, s, s);
    else params.push(s, s, user.id, s, s);
  }
  if (impact) { where.push('i.impact_level = ?'); params.push(impact); }

  const uid = Number(user.id);
  const paramsList = [uid, ...params];
  const sql =
    `SELECT i.*, u.name AS submitter_name, u.department, u.avatar_initials,
            (SELECT GROUP_CONCAT(DISTINCT dw.actor_id) FROM idea_workflow dw WHERE dw.idea_id=i.id AND dw.action IN ('Approved','Rejected','Returned','Reviewed')) AS decider_ids,
            (SELECT COUNT(*) FROM idea_votes WHERE idea_id=i.id) AS vote_count,
            (SELECT ROUND(AVG(rating),1) FROM idea_votes WHERE idea_id=i.id) AS avg_rating,
            (SELECT vote_type FROM idea_community_votes WHERE idea_id=i.id AND user_id=?) AS user_community_vote
     FROM ideas i
     JOIN users u ON u.id = i.submitter_id
` +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY i.updated_at DESC LIMIT 100';

  const [ideas] = await db.execute(sql, paramsList);

  const canSeeAnon = PRIVILEGED_ANON.includes(user.role);
  const settings = await getOrgSettings(db);
  for (const idea of ideas) {
    const masked = !canSeeAnon && idea.is_anonymous && Number(idea.submitter_id) !== uid;
    // The reading rules need to know who wrote it; the viewer does not.
    applyReadingRules(user, idea, settings);
    if (masked) maskAnonymousRow(idea);
    // The column has to be empty rather than teasing, when the gist itself is not open.
    if (idea.solution_summary === null) idea.solution_hidden_by_policy = true;
  }
  return { success: true, ideas };
}

// MY
export async function my(db, user) {
  const uid = Number(user.id);
  const [ideas] = await db.execute(
    `SELECT i.*,
            (SELECT COUNT(*) FROM idea_votes WHERE idea_id=i.id) AS vote_count,
            (SELECT ROUND(AVG(rating),1) FROM idea_votes WHERE idea_id=i.id) AS avg_rating,
            (SELECT vote_type FROM idea_community_votes WHERE idea_id=i.id AND user_id=?) AS user_community_vote
     FROM ideas i
     WHERE i.submitter_id = ?
        OR EXISTS (SELECT 1 FROM idea_co_suggesters cs WHERE cs.idea_id = i.id AND cs.user_id = ?)
     ORDER BY i.updated_at DESC`,
    [uid, uid, uid]
  );
  return { success: true, ideas };
}

/**
 * GTM-039: the organisation's "escalation days" setting. An idea that has waited longer
 * than that on one reviewer is escalated: the reviewer and their own manager are told
 * (in-app and by email), and an "Escalated" note goes on the idea's timeline. Nothing is
 * decided on anybody's behalf. The timeline note doubles as the marker, so an idea is
 * escalated at most once per stage - a new stage (a decision, a return) starts the clock
 * again.
 */
export async function escalateOverdueIdeas(db, { now = null } = {}) {
  const settings = await getOrgSettings(db);
  const days = parseInt(settings.escalation_days, 10);
  if (!Number.isFinite(days) || days < 1) return { checked: 0, escalated: 0 };
  const ref = now ? '?' : 'NOW()';
  const refArgs = now ? [now] : [];

  const [rows] = await db.execute(
    `SELECT i.id, i.idea_code, i.title, i.current_reviewer_id,
            r.name AS reviewer_name, r.email AS reviewer_email, r.manager_id,
            m.name AS manager_name, m.email AS manager_email, m.status AS manager_status,
            COALESCE((SELECT MAX(w.created_at) FROM idea_workflow w
                       WHERE w.idea_id = i.id AND w.action <> 'Commented'), i.created_at) AS since
       FROM ideas i
       JOIN users r ON r.id = i.current_reviewer_id
  LEFT JOIN users m ON m.id = r.manager_id
      WHERE i.status IN ('Submitted','Under Review')
        AND i.archived_at IS NULL
        AND COALESCE(i.workflow_type, 'hierarchical') <> 'multi_reviewer'
        AND i.current_reviewer_id IS NOT NULL
     HAVING since <= DATE_SUB(${ref}, INTERVAL ${days} DAY)`,
    refArgs
  );

  let escalated = 0;
  for (const idea of rows) {
    const [done] = await db.execute(
      `SELECT id FROM idea_workflow
        WHERE idea_id = ? AND action = 'Commented' AND comment LIKE 'Escalated:%' AND created_at >= ?
        LIMIT 1`,
      [idea.id, idea.since]
    );
    if (done.length) continue;

    const mgrOk = idea.manager_id && idea.manager_status === 'active'
      && Number(idea.manager_id) !== Number(idea.current_reviewer_id);
    const note = `Escalated: waiting more than ${days} day(s) for ${idea.reviewer_name}`
      + (mgrOk ? `; ${idea.manager_name} has been informed.` : '.');
    await addWorkflow(db, idea.id, idea.current_reviewer_id, 'Commented', note);

    const subject = `Overdue review: ${idea.idea_code} ${idea.title}`.slice(0, 250);
    const body = `Idea ${idea.idea_code} "${idea.title}" has been waiting more than ${days} day(s) `
      + `for a decision from ${idea.reviewer_name}.\n\nPlease review it in Kalpion.`;
    await addNotification(db, idea.current_reviewer_id, 'Review overdue',
      `${idea.idea_code} has waited more than ${days} day(s) for your decision.`, idea.id);
    await queueEmail(db, idea.reviewer_email, idea.reviewer_name, subject, body);
    if (mgrOk) {
      await addNotification(db, idea.manager_id, 'Review escalated',
        `${idea.idea_code} has waited more than ${days} day(s) for ${idea.reviewer_name}.`, idea.id);
      await queueEmail(db, idea.manager_email, idea.manager_name, subject, body);
    }
    escalated++;
  }
  return { checked: rows.length, escalated };
}

/*
 * Put every in-flight idea where the ROUTING RULES say it should be. Runs in the background
 * (maintenance) and after the approval path changes. It:
 *   - re-routes an idea whose approver has left, or whose stage was removed,
 *   - moves an idea that is sitting at or below its own author's level (a team lead's idea
 *     that went to another team lead) up to the stage above the author,
 *   - closes, as approved, an idea that was approved and is waiting only for stages nobody
 *     holds (rule 5) - so no idea is ever left parked,
 *   - sends an idea with nobody in the chain above its author to the author's manager (rule 6).
 */
export async function repairStrandedIdeas(db) {
  const cfg = await getApprovalConfig(db);
  if (!cfg.approvers.length) return { checked: 0, moved: 0, stranded: 0, closed: 0 };

  const [rows] = await db.execute(
    `SELECT i.*, s.role AS author_role, s.name AS author_name,
            rv.status AS reviewer_status, rv.role AS reviewer_role,
            (SELECT COUNT(*) FROM idea_workflow w
              WHERE w.idea_id = i.id AND w.action = 'Approved') AS approvals,
            (SELECT w.actor_id FROM idea_workflow w
              WHERE w.idea_id = i.id AND w.action = 'Approved'
              ORDER BY w.created_at DESC, w.id DESC LIMIT 1) AS last_approver_id,
            (SELECT w.stage FROM idea_workflow w
              WHERE w.idea_id = i.id AND w.action = 'Approved'
              ORDER BY w.created_at DESC, w.id DESC LIMIT 1) AS last_approved_stage
       FROM ideas i
       JOIN users s ON s.id = i.submitter_id
       LEFT JOIN users rv ON rv.id = i.current_reviewer_id
      WHERE i.status IN ('Submitted','Under Review')
        AND i.archived_at IS NULL
        AND COALESCE(i.workflow_type,'hierarchical') = 'hierarchical'`
  );
  if (!rows.length) return { checked: 0, moved: 0, stranded: 0, closed: 0 };

  let moved = 0;
  let stranded = 0;
  let closed = 0;
  const idx = (k) => cfg.approvers.findIndex((a) => a.stage === k);

  for (const idea of rows) {
    const icfg = configForIdea(cfg, idea);
    const label = (k) => icfg.labels[k] || k;
    const stageSpec = icfg.approvers.find((a) => a.stage === idea.current_stage);
    const approvals = Number(idea.approvals) || 0;
    const assigneeAlive = idea.current_reviewer_id
      && idea.reviewer_status === 'active'
      && !ADMIN_ACCOUNTS.includes(idea.reviewer_role)
      && Number(idea.current_reviewer_id) !== Number(idea.submitter_id);

    // Is the idea below where its author's level says it must start? (Old routing bug.)
    const entry = entryStageFor(icfg, idea.author_role);
    const belowAuthor = approvals === 0 && stageSpec
      && (entry === null ? !assigneeAlive || stageSpec.role === idea.author_role
        : idx(idea.current_stage) < idx(entry));

    if (stageSpec && assigneeAlive && !belowAuthor) {
      // Healthy. One refinement: if the author's OWN line now has a holder for this stage and
      // the idea sits with someone else, hand it to them.
      if (stageSpec.role !== idea.reviewer_role) continue; // a manager standing in (rule 6)
      const own = await lineHolderFor(db, idea.submitter_id, stageSpec.role);
      if (!own || Number(own.id) === Number(idea.current_reviewer_id)) continue;
      await db.execute('UPDATE ideas SET current_reviewer_id = ?, updated_at = NOW() WHERE id = ?',
        [own.id, idea.id]);
      try {
        await addNotification(db, own.id, 'Idea Awaiting Your Approval',
          `Idea ${idea.idea_code} - "${idea.title}" - is now with you as ${label(idea.current_stage)}.`, idea.id);
      } catch { /* best effort */ }
      moved++;
      continue;
    }

    // Work out where it should be now.
    let target;
    if (approvals > 0 && !belowAuthor) {
      // Approved at least once: carry on from the stage after the last approval.
      const after = idea.last_approved_stage ? advanceStage(icfg, idea.last_approved_stage) : null;
      const from = stageSpec && !assigneeAlive ? idea.current_stage : after?.stage;
      target = from
        ? await resolveActionableStage(db, icfg, from, idea.submitter_id, { ideaId: idea.id })
        : { stranded: true, skipped: [] };
      if (target.stranded) {
        await closeAsApproved(db, icfg, idea, Number(idea.last_approver_id),
          idea.last_approved_stage,
          `[Final approval: nobody is available for ${(target.skipped || []).map(label).join(', ') || 'the remaining stages'}]`);
        closed++;
        continue;
      }
    } else {
      target = await routeNewIdea(db, icfg, { id: idea.submitter_id, role: idea.author_role },
        { ideaId: idea.id });
    }

    if (target.stranded || !target.stage) {
      if (idea.current_reviewer_id || idea.current_stage !== target.stage) {
        await db.execute(
          'UPDATE ideas SET current_stage = ?, current_reviewer_id = NULL, updated_at = NOW() WHERE id = ?',
          [target.stage, idea.id]);
      }
      stranded++;
      continue;
    }

    const nextAssignee = target.assignee ? target.assignee.id : null;
    if (target.stage === idea.current_stage
        && Number(nextAssignee || 0) === Number(idea.current_reviewer_id || 0)) continue;

    await db.execute(
      `UPDATE ideas SET current_stage = ?, current_reviewer_id = ?, escalation_level = ?, updated_at = NOW()
        WHERE id = ?`,
      [target.stage, nextAssignee, Math.max(1, idx(target.stage) + 1), idea.id]);

    const withWhom = target.assignee
      ? `${target.assignee.name}${target.viaLineManager ? ' (their manager)' : target.viaAdmin ? ' (organisation admin - nobody sits above the author)' : ` as ${label(target.stage)}`}`
      : `any ${label(target.stage)}`;
    try {
      await addWorkflow(db, idea.id, idea.current_reviewer_id || idea.submitter_id, 'Commented',
        `[Routing corrected -> now with ${withWhom}]`, idea.current_stage || 'originator');
    } catch { /* best effort */ }
    await notifyHolders(db, target.holders, 'Idea Awaiting Your Approval',
      `Idea ${idea.idea_code} - "${idea.title}" by ${idea.author_name} - is now waiting for your decision.`,
      idea.id, `Action Required: Idea ${idea.idea_code} awaiting your approval`,
      (h) => `Dear ${h.name},\n\nIdea "${idea.title}" (${idea.idea_code}) by ${idea.author_name} `
        + `is now waiting for your decision.\n\nOpen it here: ${ideaLink(idea.id, { forReviewer: true })}`);
    await clearGapAlerts(db, idea.id);
    logger.info(`idea ${idea.idea_code}: routing corrected -> ${withWhom}`);
    moved++;
  }

  if (moved || stranded || closed) {
    logger.info(`approval repair: ${moved} moved, ${closed} closed as approved, ${stranded} with nobody to act`);
  }
  return { checked: rows.length, moved, stranded, closed };
}

/*
 * Close an idea as approved WITHOUT a new human decision: the last approval it received
 * becomes final because nothing staffed remains above it (rule 5). Same effects as a final
 * approval - points, the author's notification and letter - and the reason on the record.
 */
/** An idea that is moving again no longer "needs attention": clear the admins' alert about it. */
async function clearGapAlerts(db, ideaId) {
  try {
    await db.execute(
      "UPDATE notifications SET is_read = 1 WHERE idea_id = ? AND title = 'Approval path needs attention' AND is_read = 0",
      [ideaId]);
  } catch { /* best effort */ }
}

async function closeAsApproved(db, cfg, idea, approverId, stageKey, note) {
  await clearGapAlerts(db, idea.id);
  const label = (k) => cfg.labels[k] || k;
  await db.execute(
    `UPDATE ideas SET status = 'Approved', current_stage = NULL, current_reviewer_id = NULL,
            updated_at = NOW() WHERE id = ? AND status IN ('Submitted','Under Review')`, [idea.id]);
  await addWorkflow(db, idea.id, approverId || idea.submitter_id, 'Approved', note, stageKey || null);
  const pts = POINTS.approved || 0;
  if (pts > 0) {
    await addPoints(db, idea.submitter_id, pts);
    await db.execute('UPDATE ideas SET points_awarded = points_awarded + ? WHERE id=?', [pts, idea.id]);
  }
  await addNotification(db, idea.submitter_id, 'Idea Approved',
    `Your idea ${idea.idea_code} was Approved.${pts > 0 ? ` +${pts} points awarded.` : ''}`, idea.id);
  const [subRows] = await db.execute('SELECT email, name FROM users WHERE id=?', [idea.submitter_id]);
  const sub = subRows[0];
  if (sub?.email) {
    await queueEmail(db, sub.email, sub.name,
      `Congratulations - your idea ${idea.idea_code} has been approved`,
      `Dear ${sub.name},\n\nYour idea "${idea.title}" (${idea.idea_code}) has been approved`
      + `${stageKey ? ` at the ${label(stageKey)} stage, the last stage in use in your organisation` : ''}.\n\n`
      + `Open it here: ${ideaLink(idea.id)}`);
  }
  logger.info(`idea ${idea.idea_code}: closed as approved - ${note}`);
}

// REVIEW QUEUE
/** The chain, in a shape the browser can render without knowing the rules. */
function chainSummary(cfg, role) {
  const steps = cfg.approvers.map((a, i) => ({
    stage: a.stage,
    label: cfg.labels[a.stage] || a.stage,
    role: a.role,
    position: i + 1,
    is_final: i === cfg.approvers.length - 1,
    is_mine: a.role === role,
  }));
  return { total: steps.length, steps };
}

/*
 * Nobody decides on an idea they have a stake in. The submitter was already excluded; a
 * co-suggester is just as much an author, and was not. Both the co_suggesters table and the
 * two legacy columns are checked, because an idea written before the table existed carries
 * its co-suggesters only in the columns.
 */
const NOT_A_STAKEHOLDER =
  `i.submitter_id <> ?
     AND NOT EXISTS (SELECT 1 FROM idea_co_suggesters cs WHERE cs.idea_id = i.id AND cs.user_id = ?)`;

/*
 * An archived idea has been set aside by the organisation, and the Archive confirmation says
 * so in as many words ("leaves the working lists"). A queue is a working list.
 */
const REVIEWABLE = `i.status IN ('Submitted','Under Review') AND i.archived_at IS NULL`;

const REVIEW_COLUMNS =
  `i.*, u.name AS submitter_name, u.department, u.avatar_initials,
   (SELECT COUNT(*) FROM idea_votes WHERE idea_id=i.id) AS vote_count,
   (SELECT ROUND(AVG(rating),1) FROM idea_votes WHERE idea_id=i.id) AS avg_rating,
   (SELECT COUNT(*) FROM idea_reviewers WHERE idea_id=i.id) AS reviewer_count,
   (SELECT COUNT(*) FROM idea_reviewers WHERE idea_id=i.id AND decision='approved') AS approved_count,
   (SELECT COUNT(*) FROM idea_reviewers WHERE idea_id=i.id AND decision='rejected') AS rejected_count`;

export async function review(db, user) {
  const uid = Number(user.id);
  const cfg = await getApprovalConfig(db);

  // A role's stages are the ones in the organisation's chain - plus, for ideas the final
  // approver FORWARDED, the catalogue stage for that role, because such an idea sits at a
  // stage the chain does not list and its new reviewer still has to see it. Only forwarded
  // ideas qualify: an idea left at a stage the organisation has since removed from its chain
  // is not thereby handed to everyone who holds that role.
  const chainStages = rolePlaysStages(cfg, user.role);
  const catalogStages = STAGE_KEYS.filter((k) => STAGE_CATALOG[k].role === user.role);

  /*
   * Three independent ways an idea can be waiting on this person, assembled in the order they
   * appear in the statement so the bound parameters line up with them.
   *
   * The committee branch is FIRST and deliberately unconditional. Routing to committee takes
   * an idea off the chain and hands it to named people, so whether their role happens to
   * appear in this organisation's chain has nothing to do with whether they were asked to
   * decide. Hanging it off the stage list is what once made a routed idea vanish: it left
   * the sender's queue, never reached the assignee's, and no one could approve or reject it
   * again.
   */
  // Second, also unconditional: an idea routed to this person BY NAME - their report's idea that
  // nobody in the chain sat above (ROUTING RULES, rule 6) - is theirs whatever their role.
  const branches = [
    "(i.workflow_type = 'multi_reviewer' AND ir.decision = 'pending')",
    "(COALESCE(i.workflow_type,'hierarchical') = 'hierarchical' AND i.current_reviewer_id = ?)",
  ];
  const args = [uid];

  if (chainStages.length || catalogStages.length) {
    const chainIn = chainStages.length
      ? `i.current_stage IN (${chainStages.map(() => '?').join(',')})` : '0';
    const fwdIn = catalogStages.length
      ? `(i.forward_stages IS NOT NULL AND FIND_IN_SET(i.current_stage, i.forward_stages) > 0
          AND i.current_stage IN (${catalogStages.map(() => '?').join(',')}))`
      : '0';
    branches.push(
      `(COALESCE(i.workflow_type,'hierarchical') = 'hierarchical'
        AND (${chainIn} OR ${fwdIn})
        AND (i.current_reviewer_id = ? OR i.current_reviewer_id IS NULL))`
    );
    args.push(...chainStages, ...catalogStages, uid);
  }

  const sql =
    `SELECT DISTINCT ${REVIEW_COLUMNS},
            (SELECT GROUP_CONCAT(DISTINCT dw.actor_id) FROM idea_workflow dw WHERE dw.idea_id=i.id AND dw.action IN ('Approved','Rejected','Returned','Reviewed')) AS decider_ids,
            ir.decision AS my_reviewer_decision,
            (SELECT vote_type FROM idea_community_votes WHERE idea_id=i.id AND user_id=?) AS user_community_vote
     FROM ideas i
     JOIN users u ON u.id = i.submitter_id
     LEFT JOIN idea_reviewers ir ON ir.idea_id = i.id AND ir.reviewer_id = ?
     WHERE ${REVIEWABLE}
       AND ${NOT_A_STAKEHOLDER}
       AND (${branches.join(' OR ')})
     ORDER BY i.review_due_date ASC, i.ai_score DESC, i.submitted_at ASC`;

  const [ideas] = await db.execute(sql, [uid, uid, uid, uid, ...args]);

  // Someone who plays no part in the chain still sees anything routed to them personally; the
  // org-wide view below is additional, for the people whose remit actually is org-wide.
  const orgWideRoles = [...new Set([...ADMIN_ROLES, ...cfg.final_roles])];
  if (chainStages.length || catalogStages.length || !orgWideRoles.includes(user.role)) {
    return { success: true, ideas, chain: chainSummary(cfg, user.role) };
  }

  const [all] = await db.execute(
    `SELECT DISTINCT ${REVIEW_COLUMNS},
            (SELECT vote_type FROM idea_community_votes WHERE idea_id=i.id AND user_id=?) AS user_community_vote
     FROM ideas i
     JOIN users u ON u.id = i.submitter_id
     WHERE ${REVIEWABLE}
     ORDER BY i.review_due_date ASC, i.ai_score DESC, i.submitted_at ASC`,
    [uid]
  );
  /*
   * This branch is the org-wide view, so it carries ideas this person is NOT the reviewer of.
   * A reviewer reads what they are judging in full - applyReadingRules grants that through
   * isInsideIdea - and everything else is read as a colleague reads it.
   */
  const orgSettings = await getOrgSettings(db);
  for (const idea of all) applyReadingRules(user, idea, orgSettings);
  return { success: true, ideas: all };
}

// GET single
export async function get(db, user, id) {
  id = Number(id) || 0;
  const uid = Number(user.id);

  const [rows] = await db.execute(
    `SELECT i.*, u.name AS submitter_name, u.department, u.business_unit,
            u.avatar_initials, u.email AS submitter_email,
            m.name AS manager_name,
            (SELECT name FROM users WHERE id = i.implementation_owner_id) AS implementation_owner_name,
            (SELECT COUNT(*) FROM idea_votes WHERE idea_id=i.id) AS vote_count,
            (SELECT ROUND(AVG(rating),1) FROM idea_votes WHERE idea_id=i.id) AS avg_rating,
            (SELECT vote_type FROM idea_community_votes WHERE idea_id=i.id AND user_id=?) AS user_community_vote
     FROM ideas i
     JOIN  users u  ON u.id  = i.submitter_id

     LEFT JOIN users m  ON m.id  = u.manager_id
     WHERE i.id = ?`,
    [uid, id]
  );
  const idea = rows[0];
  if (!idea) throw notFound('Idea not found');

  const [att] = await db.execute('SELECT * FROM idea_attachments WHERE idea_id = ?', [id]);
  idea.attachments = att;

  // Full co-suggester list (beyond the two legacy columns).
  const [cosug] = await db.execute(
    `SELECT cs.user_id AS id, u.name, u.employee_id
       FROM idea_co_suggesters cs JOIN users u ON u.id = cs.user_id
      WHERE cs.idea_id = ? ORDER BY cs.id`,
    [id]
  );
  idea.co_suggesters = cosug;
  idea.co_suggesters_display = cosug.map((c) => c.name).join(', ');

  /*
   * GTM-008. A draft has not been submitted to anybody; the lists already hid other people's,
   * but this endpoint (and the PDF built from it) read them out to anybody with the id. Its
   * authors may open it, and so may the approver who sent it back for changes.
   */
  if (idea.status === 'Draft'
      && Number(idea.submitter_id) !== uid
      && !cosug.some((c) => Number(c.id) === uid)
      && !(idea.returned_by && Number(idea.returned_by) === uid)) {
    throw notFound('Idea not found');
  }

  // The trail, with the stage each action was taken at.
  const [wf] = await db.execute(
    `SELECT w.*, u.name AS actor_name, u.role AS actor_role, u.employee_id AS actor_employee_id
     FROM idea_workflow w JOIN users u ON u.id = w.actor_id
     WHERE w.idea_id = ? ORDER BY w.created_at ASC, w.id ASC`,
    [id]
  );
  idea.workflow = wf;

  // This organisation's chain, travelling with the idea - extended by any stage the final
  // approver forwarded this particular idea to.
  try {
    const cfg = configForIdea(await getApprovalConfig(db), idea);
    const forwarded = new Set(cfg.forwarded || []);
    idea.approval_chain = {
      labels: cfg.labels,
      steps: cfg.approvers.map((a, i) => ({
        stage: a.stage,
        label: cfg.labels[a.stage] || a.stage,
        role: a.role,
        position: i + 1,
        forwarded: forwarded.has(a.stage),
      })),
      total: cfg.approvers.length,
    };
    // What the person deciding at the last stage could do instead of closing.
    idea.forward_options = ['Submitted', 'Under Review'].includes(idea.status)
      ? await forwardOptions(db, cfg, idea) : [];
    // Whether THIS viewer may undo a rejection - the same rule reopenRejected applies.
    idea.can_reopen = idea.status === 'Rejected'
      ? await mayReopen(db, cfg, idea, user) : false;
    // Who sent it back, and from where, in words the author recognises.
    if (idea.returned_at) {
      idea.returned_stage_label = cfg.labels[idea.returned_stage] || idea.returned_stage || null;
      const [rb] = await db.execute('SELECT name FROM users WHERE id = ?', [idea.returned_by]);
      idea.returned_by_name = rb[0]?.name || null;
    }
  } catch {
    // A settings read that fails must not take the idea down with it. The PDF falls back to
    // the actor's role, which is worse but is not nothing.
    idea.approval_chain = null;
  }

  try {
    const [rv] = await db.execute(
      `SELECT ir.*, u.name AS reviewer_name, u.role AS reviewer_role,
              u.avatar_initials, u.department
       FROM idea_reviewers ir
       JOIN users u ON u.id = ir.reviewer_id
       WHERE ir.idea_id = ? ORDER BY ir.assigned_at ASC`,
      [id]
    );
    idea.reviewers = rv;
  } catch {
    idea.reviewers = [];
  }

  // Hold back the full proposal from colleagues who are neither its authors nor its judges.
  const detailSettings = await getOrgSettings(db);
  const mode = visibilityMode(detailSettings);
  const detailPreview = parseInt(detailSettings.situation_preview_chars, 10) || 180;
  // One rule for everyone - see isInsideIdea. Inside: the whole idea. Outside: the solution
  // as the organisation's setting allows, and only the sections it has opened.
  idea.viewer_inside = isInsideIdea(user, idea, mode);
  redactSolution(user, idea, mode, detailPreview);
  if (!idea.viewer_inside) {
    applySectionVisibility(idea, employeeSections(detailSettings));
  } else {
    idea.hidden_sections = [];
  }
  redactPrediction(user, idea, predictionMode(detailSettings));

  // MOM §13.13 - "Under review by ___" as one readable line, rather than making the viewer
  // reconstruct it from the workflow timeline.
  idea.review_stage = (() => {
    if (['Approved', 'Rejected', 'Implemented'].includes(idea.status)) {
      return { state: 'closed', status: idea.status, names: [] };
    }
    if (idea.status === 'Draft') return { state: 'draft', names: [] };
    const pending = (idea.reviewers || []).filter((r) => !r.decision || r.decision === 'pending');
    if (pending.length) {
      return { state: 'pending', names: pending.map((r) => r.reviewer_name).filter(Boolean) };
    }
    const current = (idea.reviewers || []).find((r) => Number(r.reviewer_id) === Number(idea.current_reviewer_id));
    const name = current?.reviewer_name || idea.current_reviewer_name || null;
    return { state: name ? 'pending' : 'unassigned', names: name ? [name] : [] };
  })();

  // Mask anonymous submitter for non-privileged roles (own idea always visible)
  const canSeeAnon = PRIVILEGED_ANON.includes(user.role);
  if (!canSeeAnon && idea.is_anonymous && Number(idea.submitter_id) !== uid) {
    const authorId = Number(idea.submitter_id);
    // The header fields are not the only place the author's name appears.
    idea.workflow = (idea.workflow || []).map((w) => (
      Number(w.actor_id) === authorId
        ? { ...w, actor_id: null, actor_name: 'Anonymous', actor_role: null, actor_employee_id: null }
        : w
    ));
    idea.attachments = (idea.attachments || []).map((a) => (
      Number(a.uploaded_by) === authorId ? { ...a, uploaded_by: null } : a));
    idea.co_suggesters = [];
    idea.co_suggesters_display = '';
    maskAnonymousRow(idea);
  }

  return { success: true, idea };
}

// SUBMIT / SAVE DRAFT
export async function submitOrDraft(db, user, action, b) {
  const title = String(b.title ?? '').trim();
  const sit = String(b.present_situation ?? '').trim();
  const sol = String(b.proposed_solution ?? '').trim();
  const impacts = String(b.impact_areas ?? '').trim();
  // GTM-020: an unknown level used to reach the ENUM column and come back as a 500.
  const impLvl = ['Low', 'Medium', 'High'].includes(b.impact_level) ? b.impact_level : 'Medium';
  const tangible = String(b.tangible_benefit ?? '').trim();
  const intang = String(b.intangible_benefit ?? '').trim();
  // Co-suggesters: accept a full array (co_suggester_ids) OR the two legacy fields. Whether
  // this step appears in the wizard is a UI concern (SubmitPage reads business_case_enabled /
  // co_suggesters_enabled itself) - once submitted, a co-suggester or business case is stored
  // the same way any other idea data is, for every other write path (bulk import, an edit,
  // an org that later turns the step back on) to keep working.
  const rawCoIds = Array.isArray(b.co_suggester_ids)
    ? b.co_suggester_ids
    : [b.co_suggester_1_id, b.co_suggester_2_id];
  const coIds = [...new Set(rawCoIds.map((v) => Number(v)).filter((n) => n && n !== Number(user.id)))];
  const editId = b.id ? Number(b.id) : null;
  // An idea an approver sent back re-enters the chain where it was sent back from, not at the
  // beginning - the stages before that one already approved it.
  let previous = null;
  if (editId) {
    const [prevRows] = await db.execute(
      'SELECT status, returned_at, returned_stage, returned_by, forward_stages, challenge_id FROM ideas WHERE id=? AND submitter_id=?',
      [editId, user.id]);
    previous = prevRows[0] || null;
    /*
     * GTM-002 / GTM-003. An id that is not the caller's own idea used to fall through: the
     * UPDATE matched nothing, but the co-suggester sync, the "Submitted" trail entry and the
     * submit points all still ran against SOMEONE ELSE's idea. And an idea of one's own that
     * was already in (or through) the chain could be pulled back to Draft and resubmitted for
     * fresh points, wiping an Implemented status. Only one's own Draft can be edited.
     */
    if (!previous) throw notFound('Idea not found.');
    if (previous.status !== 'Draft') {
      throw conflict('Only a draft can be edited. This idea has already been submitted - '
        + 'ask your reviewer to send it back if it needs changes.');
    }
  }
  const isResubmission = action === 'submit' && !!previous?.returned_at && previous.status === 'Draft';
  const isAnon = b.is_anonymous ? 1 : 0;
  // GTM: the organisation's switches were only honoured by the screens. The server is the
  // place they mean anything.
  const orgFlags = await getOrgSettings(db);
  if (isAnon && !flagOn(orgFlags.anonymous_allowed)) {
    throw badRequest('Anonymous ideas are turned off in your organisation. Untick "submit anonymously" to continue.');
  }
  if (b.challenge_id && !flagOn(orgFlags.challenges_enabled, true)) {
    throw badRequest('Challenges are turned off in your organisation, so an idea cannot be linked to one.');
  }
  /*
   * An idea may name the challenge it answers. There is no foreign key behind the column, so
   * an id that belongs to no challenge used to be stored as written: the idea then claimed a
   * challenge it was not part of, and every count that joins the two silently dropped it.
   * Resolved against the real list, and refused if it names nothing.
   */
  let challengeId = b.challenge_id ? Number(b.challenge_id) : null;
  if (challengeId) {
    const [[ch] = []] = await db.execute(
      `SELECT id, (status = 'active' AND (deadline IS NULL OR deadline >= CURDATE())) AS open_now
         FROM challenges WHERE id = ? LIMIT 1`, [challengeId]);
    if (!ch) throw badRequest('That challenge no longer exists. Pick one from the list, or leave it blank.');
    // A closed challenge takes no new entries; a draft that already named it keeps it.
    if (!Number(ch.open_now) && action === 'submit' && Number(previous?.challenge_id) !== challengeId) {
      throw badRequest('That challenge has closed. Pick an open one, or leave it blank.');
    }
  } else {
    challengeId = null;
  }
  const templateType = String(b.template_type ?? '').trim() || null;

  // MOM §14.5 / §14.6. Both validated against a fixed list rather than stored as typed: an
  // unrecognised value becomes NULL instead of creating a fourth time band or a one-off tag
  // that every filter would then miss.
  const timeRequired = TIME_REQUIRED_BANDS.includes(String(b.time_required ?? ''))
    ? String(b.time_required) : null;
  // Anyone may raise the flag - the submitter who thinks their idea is novel, or a senior
  // reviewing it.
  const patentableFlag = (b.patentable_flag === true || b.patentable_flag === 1
    || b.patentable_flag === '1') ? 1 : 0;
  const solutionTags = [...new Set(
    (Array.isArray(b.solution_tags) ? b.solution_tags : String(b.solution_tags ?? '').split(','))
      .map((x) => String(x).trim())
      .filter((x) => SOLUTION_TAGS.includes(x))
  )].join(',') || null;

  // Business case. Every field is optional - a half-formed idea is still worth capturing,
  // and the reviewer can ask for the rest.
  const investment = String(b.investment_required ?? '').trim().slice(0, 255) || null;
  const feasibilityIn = String(b.feasibility ?? '').trim();
  const feasibility = ['Low', 'Medium', 'High'].includes(feasibilityIn) ? feasibilityIn : null;
  const implDuration = String(b.implementation_duration ?? '').trim().slice(0, 120) || null;
  // A malformed date would be written as 0000-00-00 (or rejected outright in strict mode);
  // anything that is not a plain YYYY-MM-DD is simply not a date.
  const expectedDateIn = String(b.expected_implementation_date ?? '').trim();
  const expectedDate = /^\d{4}-\d{2}-\d{2}$/.test(expectedDateIn) ? expectedDateIn : null;
  const benefitsExpected = String(b.benefits_expected ?? '').trim() || null;
  const supportRequired = String(b.support_required ?? '').trim() || null;

  // The title column is VARCHAR(255) and only its PRESENCE was checked, so a longer one
  // travelled all the way to MySQL and came back as "Data too long for column 'title'".
  if (title.length > 255) {
    throw badRequest(
      `The title is too long (${title.length} characters, limit 255). `
      + 'Keep it to one line - the detail belongs in the present situation and proposed solution.'
    );
  }
  if (!title || !sit || !sol) {
    throw badRequest('Title, present situation and proposed solution are required.');
  }
  // The wizard asks for 20 characters of situation; the server did not. And a body past what
  // a TEXT column holds came back as a bare 500.
  if (action === 'submit' && sit.length < 20) {
    throw badRequest('Describe the present situation in at least 20 characters.');
  }
  for (const [label, v] of [['present situation', sit], ['proposed solution', sol],
    ['tangible benefit', tangible], ['intangible benefit', intang], ['impact areas', impacts],
    ['expected benefits', String(b.benefits_expected ?? '')], ['support required', String(b.support_required ?? '')]]) {
    if (v.length > MAX_TEXT) {
      throw badRequest(`The ${label} is too long (${v.length} characters, limit ${MAX_TEXT}).`);
    }
  }

  let ai = { score: 50, reason: 'Evaluated by system.' };
  try {
    ai = await computeAIScoreWithReason({
      title, present_situation: sit, proposed_solution: sol,
      impact_areas: impacts, impact_level: impLvl,
      tangible_benefit: tangible, intangible_benefit: intang,
      benefits_expected: benefitsExpected, investment_required: investment,
      feasibility, time_required: timeRequired,
      co_suggester_count: coIds.length,
    });
  } catch {
    ai = { score: 50, reason: 'Evaluated by system.' };
  }
  const aiScore = ai.score;
  const aiReason = ai.reason;

  const status = action === 'submit' ? 'Submitted' : 'Draft';
  const submittedAt = action === 'submit' ? nowDateTime() : null;

  let reviewDueDate = null;
  let currentReviewerId = null;
  let currentStage = null;
  // Carried out of the block so the workflow note can be written after the row exists - a
  // skipped stage is only meaningful next to the idea it skipped.
  let submitStageNote = null;
  if (action === 'submit') {
    let slaDays = 7;
    try {
      const [srows] = await db.execute(
        "SELECT value FROM org_settings WHERE key_name='review_sla_days' LIMIT 1"
      );
      if (srows.length) slaDays = Math.max(1, parseInt(srows[0].value, 10) || 1);
    } catch { /* keep default */ }
    reviewDueDate = addDays(slaDays);

    // This used to set current_reviewer_id to the submitter's own manager and nothing else,
    // which is how the whole approval sequence came to be driven by the reporting tree: the
    // first reviewer was whoever the submitter reported to, whatever role they held and
    // wherever that sat in the configured chain.
    const cfg = await getApprovalConfig(db);

    // Enter the chain at the first stage somebody can actually act on - or, for an idea that
    // was sent back, at the stage that sent it back.
    const ideaCfg = previous ? configForIdea(cfg, previous) : cfg;
    // A new idea enters ABOVE its author (see ROUTING RULES); a sent-back idea goes back to the
    // stage that sent it back.
    const routeOpts = { ideaId: editId || null, coIds };
    if (isResubmission && previous.returned_stage
        && ideaCfg.approvers.some((a) => a.stage === previous.returned_stage)) {
      routeOpts.entry = previous.returned_stage;
    }
    if (ideaCfg.approvers.length) {
      const resolved = await routeNewIdea(db, ideaCfg, user, routeOpts);
      currentStage = resolved.stage;
      currentReviewerId = resolved.assignee ? resolved.assignee.id : null;
      submitStageNote = resolved;
    }
  }

  let wasAlreadySubmitted = false;
  if (editId && action === 'submit') {
    const prev = previous?.status;
    wasAlreadySubmitted = prev !== undefined && prev !== 'Draft';
  }

  let ideaId;
  if (editId) {
    await db.execute(
      `UPDATE ideas SET
        title=?,present_situation=?,proposed_solution=?,
        impact_areas=?,impact_level=?,tangible_benefit=?,intangible_benefit=?,
        investment_required=?,feasibility=?,implementation_duration=?,
        expected_implementation_date=?,benefits_expected=?,support_required=?,
        is_anonymous=?,challenge_id=?,template_type=?,
        time_required=?,solution_tags=?,
        patentable_flag=?,patentable_flagged_by=?,
        status=?,submitted_at=COALESCE(submitted_at,?),
        review_due_date=COALESCE(review_due_date,?),
        current_reviewer_id=COALESCE(current_reviewer_id,?),
        current_stage=COALESCE(current_stage,?),
        ai_score=?,ai_reason=?,
        returned_at=IF(?, NULL, returned_at), returned_by=IF(?, NULL, returned_by),
        returned_stage=IF(?, NULL, returned_stage), return_reason=IF(?, NULL, return_reason),
        updated_at=NOW()
       WHERE id=? AND submitter_id=?`,
      [title, sit, sol, impacts, impLvl, tangible, intang,
        investment, feasibility, implDuration, expectedDate, benefitsExpected, supportRequired,
        isAnon, challengeId, templateType,
        timeRequired, solutionTags,
        patentableFlag, patentableFlag ? user.id : null,
        status, submittedAt, reviewDueDate, currentReviewerId, currentStage,
        aiScore, aiReason,
        isResubmission ? 1 : 0, isResubmission ? 1 : 0, isResubmission ? 1 : 0, isResubmission ? 1 : 0,
        editId, user.id]
    );
    ideaId = editId;
  } else {
    let result;
    // One code-then-insert at a time per organisation (see withCodeLock); the retry below stays
    // for a second process, now with a jittered pause so racing processes stop colliding.
    await withCodeLock(db, async () => {
    for (let attempt = 1; ; attempt++) {
      const code = await generateIdeaCode(db);
      try {
        [result] = await db.execute(
          `INSERT INTO ideas (
              idea_code,title,present_situation,proposed_solution,
              impact_areas,impact_level,tangible_benefit,intangible_benefit,
              investment_required,feasibility,implementation_duration,
              expected_implementation_date,benefits_expected,support_required,
              is_anonymous,challenge_id,template_type,
              time_required,solution_tags,patentable_flag,patentable_flagged_by,
              status,submitter_id,submitted_at,review_due_date,current_reviewer_id,current_stage,
              ai_score,ai_reason)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [code, title, sit, sol, impacts, impLvl, tangible, intang,
            investment, feasibility, implDuration, expectedDate, benefitsExpected, supportRequired,
            isAnon, challengeId, templateType,
            timeRequired, solutionTags,
            patentableFlag, patentableFlag ? user.id : null,
            status, user.id, submittedAt, reviewDueDate, currentReviewerId, currentStage,
            aiScore, aiReason]
        );
        break;
      } catch (err) {
        const clash = err?.code === 'ER_DUP_ENTRY' && /idea_code/i.test(err.message || '');
        if (!clash || attempt >= 8) throw err;
        await new Promise((r) => setTimeout(r, 5 + Math.floor(Math.random() * 40 * attempt)));
      }
    }
    });
    ideaId = result.insertId;
  }

  // Sync the co-suggester junction with the full list (idempotent per save).
  try {
    await db.execute('DELETE FROM idea_co_suggesters WHERE idea_id=?', [ideaId]);
    for (const uid of coIds) {
      await db.execute('INSERT IGNORE INTO idea_co_suggesters (idea_id, user_id) VALUES (?,?)', [ideaId, uid]);
    }
  } catch {}

  if (isResubmission) {
    // Back to the person who asked for the changes - no fresh points, and a trail entry that
    // says this is the second time round.
    const [cr] = await db.execute('SELECT idea_code FROM ideas WHERE id=?', [ideaId]);
    const code = cr[0]?.idea_code || `#${ideaId}`;
    const cfgLabels = (await getApprovalConfig(db)).labels;
    const stageLabel = cfgLabels[currentStage] || currentStage || 'review';
    try {
      await addWorkflow(db, ideaId, user.id, 'Resubmitted',
        `[Resubmitted after being sent back -> now with ${stageLabel}]`, 'originator');
    } catch {}
    if (currentReviewerId) {
      try {
        await addNotification(db, currentReviewerId, 'Idea resubmitted',
          `${user.name} has revised idea ${code} - "${title}" - as you asked and sent it back to you.`, ideaId);
        const [mrows] = await db.execute('SELECT email, name FROM users WHERE id=?', [currentReviewerId]);
        const rv = mrows[0];
        if (rv?.email) {
          await queueEmail(db, rv.email, rv.name,
            `Idea ${code} has been revised and resubmitted`,
            `Dear ${rv.name},\n\n${user.name} has revised idea "${title}" (${code}) in response to `
            + `your request and sent it back for your decision.\n\n`
            + `Open it here: ${ideaLink(ideaId, { forReviewer: true })}`);
        }
      } catch {}
    }
  }

  if (action === 'submit' && !wasAlreadySubmitted && !isResubmission) {
    // If entering the chain meant passing stages nobody holds, that goes on the SUBMITTED
    // entry rather than a row of its own.
    let submitNote = null;
    const cfgLabels = (await getApprovalConfig(db)).labels;
    const [cr0] = await db.execute('SELECT idea_code FROM ideas WHERE id=?', [ideaId]);
    const codeNow = cr0[0]?.idea_code || `#${ideaId}`;
    const notes = [];
    if (submitStageNote && submitStageNote.skipped?.length) {
      const names = submitStageNote.skipped.map((k) => cfgLabels[k] || k).join(', ');
      const plural = submitStageNote.skipped.length > 1;
      notes.push(`[Skipped ${names} - nobody available for ${plural ? 'those stages' : 'that stage'}]`);
    }
    if (submitStageNote?.viaLineManager) {
      notes.push(`[Nobody in the approval path sits above ${user.name}; sent to their manager `
        + `${submitStageNote.assignee.name} for the final decision]`);
    } else if (submitStageNote?.viaAdmin) {
      notes.push(`[Nobody in the organisation sits above ${user.name}; sent to the organisation admin `
        + `${submitStageNote.assignee.name} for the final decision]`);
    } else if (submitStageNote?.stranded) {
      notes.push('[No approver is available for this idea yet]');
      await reportChainGap(db, { id: ideaId, idea_code: codeNow },
        `Idea ${codeNow} by ${user.name} has nobody to approve it: no one in the approval path `
        + `sits above them and they have no manager set. Set their Manager in the User List, or `
        + 'give someone an approval role.');
    }
    if (notes.length) submitNote = notes.join(' ');

    // Open to several people: every one of them is told, not none of them.
    if (submitStageNote?.offLine && submitStageNote.holders?.length) {
      const lbl = cfgLabels[submitStageNote.stage] || submitStageNote.stage;
      await notifyHolders(db, submitStageNote.holders, 'New Idea Submitted',
        `${user.name} submitted idea ${codeNow}. It is waiting for ${lbl} approval - any ${lbl} can act on it.`,
        ideaId, `Idea ${codeNow} needs ${lbl} approval`,
        (h) => `Dear ${h.name},\n\n${user.name} has submitted idea ${codeNow} and it needs ${lbl} approval. `
          + `Any ${lbl} can take it.\n\nOpen it here: ${ideaLink(ideaId, { forReviewer: true })}`);
    }

    // 'originator' is a real stage in the chain, and it is the submitter's.
    try { await addWorkflow(db, ideaId, user.id, 'Submitted', submitNote, 'originator'); } catch {}
    try { await addPoints(db, user.id, POINTS.submit); } catch {}

    // Tell the person the idea was actually ROUTED to.
    if (currentReviewerId) {
      try {
        await addNotification(
          db, currentReviewerId, 'New Idea Submitted',
          `${user.name} submitted a new idea. Please review it in your queue.`, ideaId
        );
      } catch {}
      try {
        const [mrows] = await db.execute(
          'SELECT email, name FROM users WHERE id=?', [currentReviewerId]);
        const rv = mrows[0];
        if (rv && rv.email) {
          await queueEmail(db, rv.email, rv.name,
            'New Idea Requires Your Review',
            `Dear ${rv.name},\n\n${user.name} has submitted a new idea for your review.\n\n`
            + `Open it here: ${ideaLink(ideaId, { forReviewer: true })}`);
        }
      } catch {}
    }
  }

  const [crows] = await db.execute('SELECT idea_code FROM ideas WHERE id=?', [ideaId]);

  // Tell the person who submitted it that it arrived.
  if (action === 'submit' && !wasAlreadySubmitted && !isResubmission && user.email) {
    try {
      const code = crows[0].idea_code;
      await queueEmail(
        db, user.email, user.name,
        `Idea ${code} received`,
        `Dear ${user.name},\n\n`
        + `Your idea has been submitted successfully and is now with your reviewer.\n\n`
        + `Reference: ${code}\n`
        + `Title: ${title}\n\n`
        + `You can follow its progress under "My Ideas" - the timeline there shows every `
        + `step it passes through, and you will be told when a decision is made.\n\n`
        + `Open it here: ${ideaLink(ideaId)}\n\n`
        + `Thank you for taking the time to write it up.`
      );
    } catch (e) {
      // A confirmation that could not be sent must never fail the submission it is confirming.
      // The idea is saved; the email is a courtesy.
      logger.warn(`idea ${ideaId}: submitter acknowledgement not queued - ${e.message}`);
    }
  }

  return {
    success: true,
    idea_id: ideaId,
    idea_code: crows[0].idea_code,
    ai_score: aiScore,
    points_added: (action === 'submit' && !wasAlreadySubmitted && !isResubmission) ? POINTS.submit : 0,
  };
}

// REVIEW ACTION (approve / reject / implement + escalation)
/** Serialise everything that decides one idea's fate. */
/*
 * Named on the idea as a co-suggester - by the table, or by either of the two legacy columns
 * an older idea used before the table existed.
 */
export async function isNamedCoSuggester(db, ideaId, userId) {
  const uid = Number(userId) || 0;
  if (!uid) return false;
  const [[row] = []] = await db.execute(
    'SELECT 1 AS hit FROM idea_co_suggesters WHERE idea_id = ? AND user_id = ? LIMIT 1',
    [Number(ideaId) || 0, uid]
  );
  return !!row;
}

/*
 * Idea codes are "highest this year + 1". Concurrent submissions all read the same highest
 * number, so under load most of them collided on the unique key; eight retries were not
 * enough with ~10 people submitting at once, and the rest failed with a 500 (load test:
 * 32 of 88 submissions lost at 300 active users). Serialising code generation + insert per
 * organisation in this process removes the race; the insert is a few milliseconds.
 */
const codeLocks = new WeakMap(); // pool -> tail promise
async function withCodeLock(db, fn) {
  const prev = codeLocks.get(db) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  codeLocks.set(db, prev.then(() => mine));
  await prev;
  try { return await fn(); } finally { release(); }
}

/*
 * The lock holds one pooled connection for the whole decision while fn() borrows others from
 * the same pool. With as many simultaneous decisions as the pool has connections, every
 * connection was a lock-holder waiting for a second connection that could never come free,
 * and the tenant hung until a restart (reproduced with 10 decisions on a pool of 10).
 * So at most half the pool may be held by decision locks at once; the rest queue here, in
 * memory, before taking a connection.
 */
const decisionSlots = new WeakMap(); // pool -> { active, waiters[] }
const DECISION_SLOT_LIMIT = Math.max(1, Math.floor((Number(config.dbPoolSize) || 10) / 2));
async function acquireDecisionSlot(db) {
  let s = decisionSlots.get(db);
  if (!s) { s = { active: 0, waiters: [] }; decisionSlots.set(db, s); }
  if (s.active >= DECISION_SLOT_LIMIT) await new Promise((resolve) => s.waiters.push(resolve));
  else s.active++;
  return () => {
    const next = s.waiters.shift();
    if (next) next(); // hand the slot straight over; `active` is unchanged
    else s.active--;
  };
}

async function withIdeaDecisionLock(db, ideaId, fn) {
  const releaseSlot = await acquireDecisionSlot(db);
  let conn;
  try {
    conn = await db.getConnection();
  } catch (e) {
    releaseSlot();
    throw e;
  }
  const lockName = `ifqm_idea_decision_${ideaId}`;
  let held = false;
  try {
    const [rows] = await conn.query('SELECT GET_LOCK(?, 10) AS got', [lockName]);
    held = Number(rows[0]?.got) === 1;
    if (!held) throw new ApiError(409, 'This idea is being updated by someone else. Please try again.');
    return await fn();
  } finally {
    if (held) await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
    conn.release();
    releaseSlot();
  }
}

export async function reviewAction(db, user, b) {
  const ideaId = Number(b.idea_id) || 0;
  const decision = b.decision ?? '';
  const comment = String(b.comment ?? '').trim();
  // "Approve and forward to <stage>" - offered at the last stage instead of closing.
  const forwardTo = String(b.forward_to ?? '').trim() || null;

  // 'Under Review' used to be accepted too: no screen sends it, and recording it took the idea
  // off its stage, leaving it waiting for nobody.
  if (!ideaId || !['Approved', 'Rejected', 'Implemented', 'Returned'].includes(decision)) {
    throw badRequest('Choose a decision: approve, send back, reject or mark implemented.');
  }
  // The author is told why. The screens already insisted on this; the API did not, so a bulk
  // reject with the reason box left empty closed ideas with no feedback at all.
  if (decision === 'Rejected' && !comment) {
    throw badRequest('Give a reason for rejecting - the author will see it.');
  }
  return withIdeaDecisionLock(db, ideaId,
    () => reviewActionLocked(db, user, ideaId, decision, comment, forwardTo));
}

/*
 * ROUTING RULES - one place, applied identically at submit, approve, reopen and repair:
 *
 *  1. An idea enters the chain ABOVE its author. A team lead's idea starts at the stage after
 *     Team Lead, a department manager's after Department Manager, and so on. (It used to start
 *     at the first stage whatever the author held, so a team lead's idea went looking for
 *     "another team lead" and, with several of them, sat open to all and assigned to none.)
 *  2. Nobody decides an idea written by someone they report to, nor one they co-wrote: the
 *     author, their co-suggesters and everyone below the author in the reporting tree are
 *     never approvers of it.
 *  3. At each stage the approver is the holder of that stage's role in the author's own
 *     reporting line; failing that, the only holder in the organisation; failing that, every
 *     holder (and all of them are told).
 *  4. A stage nobody can hold for this idea is stepped over - and recorded on the idea.
 *  5. If, after an approval, nothing staffed remains above, that approval is FINAL. An idea is
 *     never left parked waiting for a role nobody has.
 *  6. If nobody at all in the chain sits above the author, the idea goes to the author's own
 *     manager from the reporting lines, as its final approver.
 *  7. If even that finds nobody - the author is at the top of the organisation and everyone
 *     who could approve reports to them - the organisation's admin decides, as final
 *     approver. This is the ONLY way an admin acts on an idea: an admin may decide an idea
 *     assigned to them by this rule and nothing else.
 */
const ADMIN_ACCOUNTS = ['admin', 'super_admin'];
const COALESCE_HIER = (idea) => (idea.workflow_type || 'hierarchical') === 'hierarchical';

/** Rule 7: the organisation's admins (admin before super_admin), never the author. */
function adminsFor(people, blocked) {
  const all = [...people.values()].filter((p) => p.status === 'active'
    && ADMIN_ACCOUNTS.includes(p.role) && !blocked.has(Number(p.id)));
  all.sort((a, b) => (a.role === b.role ? Number(a.id) - Number(b.id) : a.role === 'admin' ? -1 : 1));
  return all.map(pick);
}

/** Everybody in the organisation, as one in-memory map - routing walks it several times. */
async function orgPeople(db) {
  const [rows] = await db.execute(
    'SELECT id, name, email, role, status, manager_id FROM users');
  return new Map(rows.map((r) => [Number(r.id), r]));
}

/** Everyone below `userId` in the reporting tree, at any depth. */
function descendantsOf(people, userId) {
  const kids = new Map();
  for (const p of people.values()) {
    const m = Number(p.manager_id) || 0;
    if (!m) continue;
    if (!kids.has(m)) kids.set(m, []);
    kids.get(m).push(Number(p.id));
  }
  const out = new Set();
  const stack = [...(kids.get(Number(userId)) || [])];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id) || id === Number(userId)) continue;
    out.add(id);
    stack.push(...(kids.get(id) || []));
  }
  return out;
}

/** The people who may never decide this author's idea (rule 2). */
async function blockedFor(db, people, submitterId, { ideaId = null, coIds = [] } = {}) {
  const blocked = new Set([Number(submitterId), ...descendantsOf(people, submitterId)]);
  for (const c of coIds) blocked.add(Number(c));
  if (ideaId) {
    try {
      const [cs] = await db.execute(
        'SELECT user_id FROM idea_co_suggesters WHERE idea_id = ?', [ideaId]);
      for (const r of cs) blocked.add(Number(r.user_id));
    } catch { /* legacy tenants without the table */ }
  }
  return blocked;
}

const fit = (p, blocked) => p && p.status === 'active'
  && !blocked.has(Number(p.id)) && !ADMIN_ACCOUNTS.includes(p.role);
const pick = (p) => ({ id: p.id, name: p.name, email: p.email });

/*
 * Walk the submitter's reporting line upward and return the first eligible person on it who
 * holds `role`. An inactive manager is stepped over, not treated as the end of the line.
 */
function lineHolderIn(people, submitterId, role, blocked) {
  const seen = new Set([Number(submitterId)]);
  let cur = people.get(Number(submitterId));
  for (let hop = 0; cur && hop < 50; hop++) {
    const boss = people.get(Number(cur.manager_id) || 0);
    if (!boss || seen.has(Number(boss.id))) return null; // top of the tree, or a cycle
    seen.add(Number(boss.id));
    if (boss.role === role && fit(boss, blocked)) return pick(boss);
    cur = boss;
  }
  return null;
}

/** Kept for callers outside the routing core (the repair pass). */
async function lineHolderFor(db, submitterId, role) {
  const people = await orgPeople(db);
  const blocked = await blockedFor(db, people, submitterId);
  return lineHolderIn(people, submitterId, role, blocked);
}

/** Rule 6: the author's own manager, the first eligible person up their reporting line. */
function lineManagerIn(people, submitterId, blocked) {
  const seen = new Set([Number(submitterId)]);
  let cur = people.get(Number(submitterId));
  for (let hop = 0; cur && hop < 50; hop++) {
    const boss = people.get(Number(cur.manager_id) || 0);
    if (!boss || seen.has(Number(boss.id))) return null;
    seen.add(Number(boss.id));
    if (fit(boss, blocked)) return pick(boss);
    cur = boss;
  }
  return null;
}

/*
 * Rule 1: where in the chain an author's idea starts. Null means the author already sits at
 * (or above) the last approver stage, so nobody in the chain is above them.
 */
export function entryStageFor(cfg, authorRole) {
  const a = cfg.approvers;
  if (!a.length) return null;
  let last = -1;
  a.forEach((s, i) => { if (s.role === authorRole) last = i; });
  return last < 0 ? a[0].stage : (a[last + 1]?.stage ?? null);
}

/*
 * The first stage from `startStage` onwards that somebody can actually act on, and who.
 * `holders` lists everybody it is open to when it cannot be pinned to one person.
 */
async function resolveActionableStage(db, cfg, startStage, submitterId, opts = {}) {
  const approvers = cfg.approvers;
  let i = approvers.findIndex((a) => a.stage === startStage);
  if (i < 0) i = 0;

  const people = opts.people || await orgPeople(db);
  const blocked = opts.blocked || await blockedFor(db, people, submitterId, opts);
  const skipped = [];

  /*
   * How high the author's own reporting line reaches in this chain. A stage BELOW that point
   * that nobody in the line holds is one the line passes over - an employee who reports
   * straight to a department manager has no team lead, and when their team lead co-wrote the
   * idea, that level is gone for this idea. Such a stage is stepped over (rule 4). It used to
   * fall through to "every holder in the organisation", so any team lead anywhere could decide
   * an idea from a department they had nothing to do with. The organisation-wide fallback is
   * kept for stages ABOVE the top of the author's line, where the reporting lines simply stop
   * short (hierarchy not fully set up) and somebody still has to decide.
   */
  const stageIdxOfRole = new Map();
  approvers.forEach((a, k) => { if (a.role && !stageIdxOfRole.has(a.role)) stageIdxOfRole.set(a.role, k); });
  let lineTop = -1;
  {
    const seen = new Set([Number(submitterId)]);
    let cur = people.get(Number(submitterId));
    for (let hop = 0; cur && hop < 50; hop++) {
      const boss = people.get(Number(cur.manager_id) || 0);
      if (!boss || seen.has(Number(boss.id))) break;
      seen.add(Number(boss.id));
      if (boss.status === 'active' && stageIdxOfRole.has(boss.role)) {
        lineTop = Math.max(lineTop, stageIdxOfRole.get(boss.role));
      }
      cur = boss;
    }
  }

  for (; i < approvers.length; i++) {
    const { stage, role } = approvers[i];

    const own = lineHolderIn(people, submitterId, role, blocked);
    if (own) return { stage, role, assignee: own, holders: [own], skipped, stranded: false, offLine: false };

    if (i < lineTop) { skipped.push(stage); continue; }

    const all = [...people.values()]
      .filter((p) => p.role === role && fit(p, blocked))
      .sort((x, y) => Number(x.id) - Number(y.id))
      .map(pick);
    if (all.length === 1) {
      return { stage, role, assignee: all[0], holders: all, skipped, stranded: false, offLine: false };
    }
    if (all.length > 1) {
      return { stage, role, assignee: null, holders: all, skipped, stranded: false, offLine: true };
    }
    skipped.push(stage);
  }

  // Nothing in the rest of the chain can act on this idea.
  return {
    stage: null, role: null, assignee: null, holders: [], skipped,
    stranded: true, offLine: false,
    lineManager: lineManagerIn(people, submitterId, blocked),
  };
}

/*
 * Where a NEW (or reopened-from-scratch) idea goes: rules 1-6 together. Returns
 * { stage, assignee, holders, skipped, viaLineManager, stranded }.
 */
async function routeNewIdea(db, cfg, author, opts = {}) {
  const people = await orgPeople(db);
  const blocked = await blockedFor(db, people, author.id, opts);
  const entry = opts.entry !== undefined ? opts.entry : entryStageFor(cfg, author.role);

  let resolved = entry
    ? await resolveActionableStage(db, cfg, entry, author.id, { people, blocked })
    : { stranded: true, skipped: [], holders: [], lineManager: lineManagerIn(people, author.id, blocked) };

  if (!resolved.stranded) return { ...resolved, viaLineManager: false };

  // Rule 6. The idea is recorded at the final stage, with the manager named as its approver.
  const mgr = resolved.lineManager;
  if (mgr && cfg.final_stage) {
    return {
      stage: cfg.final_stage.stage, role: cfg.final_stage.role, assignee: mgr, holders: [mgr],
      skipped: resolved.skipped || [], stranded: false, offLine: false, viaLineManager: true,
    };
  }
  // Rule 7: nobody above the author at all - the organisation's admin decides.
  const admins = adminsFor(people, blocked);
  if (admins.length && cfg.final_stage) {
    return {
      stage: cfg.final_stage.stage, role: cfg.final_stage.role, assignee: admins[0], holders: admins,
      skipped: resolved.skipped || [], stranded: false, offLine: false, viaLineManager: false, viaAdmin: true,
    };
  }
  return { ...resolved, stage: cfg.final_stage?.stage ?? null, viaLineManager: false };
}

/** Tell everyone an idea is open to, when it could not be pinned to one person. */
async function notifyHolders(db, holders, title, message, ideaId, emailSubject, emailBody) {
  for (const h of holders || []) {
    try { await addNotification(db, h.id, title, message, ideaId); } catch { /* best effort */ }
    if (h.email && emailSubject) {
      try { await queueEmail(db, h.email, h.name, emailSubject, emailBody(h)); } catch { /* best effort */ }
    }
  }
}

/** Say, once, that the chain has a hole in it - to the only people who can mend it. */
async function reportChainGap(db, idea, message) {
  try {
    const [admins] = await db.execute(
      "SELECT id FROM users WHERE role IN ('admin','super_admin') AND status='active'");
    for (const a of admins) {
      await addNotification(db, a.id, 'Approval path needs attention', message, idea.id ?? null);
    }
    logger.warn(`idea ${idea.idea_code ?? idea.id}: ${message}`);
  } catch (e) {
    logger.warn(`could not report approval-chain gap: ${e.message}`);
  }
}

/** Tell the submitter their idea advanced a stage. */
async function notifySubmitterProgress(db, idea, step) {
  const {
    approverName, fromLabel, toLabel, withName, position, total,
  } = step;
  try {
    // Named on both ends, not just titled.
    const by = approverName ? `${approverName} (${fromLabel})` : fromLabel;
    const withWhom = withName ? `${withName}, your ${toLabel}` : toLabel;

    await addNotification(db, idea.submitter_id, 'Your idea moved forward',
      `Idea ${idea.idea_code} - "${idea.title}" - was approved by ${by} `
      + `and is now being reviewed by ${withWhom} (step ${position} of ${total}).`,
      idea.id);

    // And by email, not only in the app.
    const [subRows] = await db.execute(
      'SELECT email, name FROM users WHERE id = ?', [idea.submitter_id]);
    const sub = subRows[0];
    if (sub?.email) {
      await queueEmail(db, sub.email, sub.name,
        `Your idea ${idea.idea_code} has moved forward`,
        `Dear ${sub.name},\n\n`
        + `Good news - your idea "${idea.title}" (${idea.idea_code}) has been approved by ${by}.\n\n`
        + `It is now being reviewed by ${withWhom}. That is step ${position} of ${total} `
        + `in your organisation's approval path.\n\n`
        + 'We will let you know as soon as it moves again.\n\n'
        + `Open it here: ${ideaLink(idea.id)}`);
    }
  } catch (e) {
    logger.warn(`idea ${idea.idea_code}: could not notify submitter of progress - ${e.message}`);
  }
}

async function reviewActionLocked(db, user, ideaId, decision, comment, forwardTo = null) {
  const [irows] = await db.execute('SELECT * FROM ideas WHERE id=?', [ideaId]);
  const idea = irows[0];
  // Both administrator roles are barred from deciding ideas - except one assigned to them by
  // ROUTING RULES rule 7 (an author with nobody above them), which they decide as final.
  if ((user.role === 'admin' || user.role === 'super_admin')
      && !(idea && Number(idea.current_reviewer_id) === Number(user.id)
           && COALESCE_HIER(idea) && Number(idea.submitter_id) !== Number(user.id))) {
    throw forbidden('Org Admins are strictly prohibited from approving or acting on submitted ideas.');
  }
  if (!idea) throw notFound('Idea not found.');

  if (Number(idea.submitter_id) === Number(user.id)) {
    throw forbidden('You cannot review or approve your own idea.');
  }

  // A co-suggester is an author of the idea, and the self-review rule above means nothing if
  // the person who helped write it can approve it at the next stage instead.
  if (await isNamedCoSuggester(db, ideaId, user.id)) {
    throw forbidden('You are named as a co-suggester on this idea, so you cannot review it.');
  }

  // Archiving is supposed to take an idea out of the working lists. If a decision can still
  // be recorded on it, the organisation can find an idea it had set aside approved anyway.
  if (idea.archived_at) {
    throw forbidden('This idea has been archived. Restore it before recording a decision.');
  }

  const wfAction = ({ Approved: 'Approved', Rejected: 'Rejected', Implemented: 'Implemented', Returned: 'Returned' })[decision] || 'Reviewed';
  // Set when an approval closes the idea because nothing staffed remains above (rule 5).
  let finalNote = '';

  // Idempotency guard - no duplicate identical workflow entry within 10s
  const [dup] = await db.execute(
    'SELECT COUNT(*) AS c FROM idea_workflow WHERE idea_id=? AND actor_id=? AND action=? AND created_at > NOW() - INTERVAL 10 SECOND',
    [ideaId, user.id, wfAction]
  );
  if (Number(dup[0].c) > 0) {
    throw new ApiError(429, 'Duplicate action detected. Please wait a moment before retrying.');
  }

  const orgCfg = await getApprovalConfig(db);
  let cfg = configForIdea(orgCfg, idea);

  // Where is this idea, and may this person act on it?
  const stageKey = idea.current_stage || cfg.first_stage?.stage || null;
  const stageSpec = cfg.approvers.find((a) => a.stage === stageKey);
  const stageRole = stageSpec ? stageSpec.role : null;
  const label = (k) => cfg.labels[k] || k;

  // Somebody the idea was explicitly routed to - its author's manager standing in when nobody in
  // the chain sits above the author (ROUTING RULES, rule 6) - may decide it whatever their role.
  const assignedToMe = idea.current_reviewer_id
    && Number(idea.current_reviewer_id) === Number(user.id)
    && (idea.workflow_type ?? 'hierarchical') !== 'multi_reviewer';

  const chainRoles = [...new Set(cfg.approvers.map((a) => a.role))];
  if (!assignedToMe && !chainRoles.includes(user.role)) {
    const names = cfg.approvers.map((a) => label(a.stage)).join(' → ') || 'nobody';
    throw forbidden(
      'Your role is not part of this organisation\'s approval chain, so you cannot '
      + `approve or reject ideas. The chain is: ${names}.`
    );
  }

  const isCommittee = (idea.workflow_type ?? 'hierarchical') === 'multi_reviewer';

  // "Implemented" is not a step in the approval chain.
  if (decision === 'Implemented' && idea.status !== 'Approved') {
    if (idea.status === 'Implemented') {
      throw new ApiError(409, 'This idea is already marked implemented.');
    }
    throw forbidden(
      'An idea has to be approved before it can be marked implemented. '
      + (['Submitted', 'Under Review'].includes(idea.status)
        ? `This one is still at the ${label(stageKey) || 'review'} stage.`
        : `This one is ${String(idea.status).toLowerCase()}.`)
    );
  }

  /*
   * GTM-005. Every decision except "implemented" is a decision ON THE CHAIN, so it needs the
   * idea to be waiting for one and the caller to be the one it is waiting for. Rejection (and
   * "under review") used to skip both checks: any reviewer role could reject an idea that was
   * already approved, or one waiting on somebody else - and a rejected idea can be reopened
   * and approved again for fresh points.
   */
  const onChain = decision !== 'Implemented';
  if (onChain && !['Submitted', 'Under Review'].includes(idea.status)) {
    throw new ApiError(409, `This idea is ${idea.status.toLowerCase()}; it is not waiting for a decision.`);
  }
  if (onChain && isCommittee && decision !== 'Returned') {
    throw forbidden('This idea is with a review committee; its reviewers decide it.');
  }

  // Only the role the idea is currently waiting on may decide it.
  if (onChain && !isCommittee) {
    if (!stageRole) {
      throw new ApiError(409,
        'This idea is not waiting at any approval stage. Its chain may have changed; '
        + 'ask an administrator to check the approval path.');
    }
    if (user.role !== stageRole && !assignedToMe) {
      throw forbidden(
        `This idea is waiting for ${label(stageKey)} approval. `
        + 'It will reach you when the stages before yours have approved it.'
      );
    }

    // Holding the right role is not enough - it has to be YOUR idea to decide.
    const assignedTo = idea.current_reviewer_id;
    if (assignedTo && Number(assignedTo) !== Number(user.id)) {
      const [owner] = await db.execute('SELECT name FROM users WHERE id = ?', [assignedTo]);
      throw forbidden(
        `This idea is with ${owner[0]?.name || 'another ' + label(stageKey)} for `
        + `${label(stageKey)} approval - they are the submitter's ${label(stageKey)}. `
        + 'Ideas go to the approver in the reporting line of whoever wrote them.'
      );
    }
  }

  // Send back: the idea goes to the author as a draft that carries the request, and comes
  // back to this stage when they resubmit. Not a rejection - nothing is closed.
  if (decision === 'Returned') {
    if (isCommittee) {
      throw forbidden('An idea with a review committee is decided by its reviewers; it cannot be sent back from here.');
    }
    if (!comment) throw badRequest('Say what needs to change - the author will see this.');
    await db.execute(
      `UPDATE ideas
          SET status = 'Draft', current_stage = NULL, current_reviewer_id = NULL,
              returned_at = NOW(), returned_by = ?, returned_stage = ?, return_reason = ?,
              updated_at = NOW()
        WHERE id = ?`,
      [user.id, stageKey, comment, ideaId]);
    await addWorkflow(db, ideaId, user.id, 'Returned', comment, stageKey);

    await addNotification(db, idea.submitter_id, 'Your idea needs changes',
      `${user.name} (${label(stageKey)}) sent idea ${idea.idea_code} - "${idea.title}" - back to you: ${comment}`,
      ideaId);
    const [subRows] = await db.execute('SELECT email, name FROM users WHERE id=?', [idea.submitter_id]);
    const sub = subRows[0];
    if (sub?.email) {
      await queueEmail(db, sub.email, sub.name,
        `Your idea ${idea.idea_code} needs some changes`,
        `Dear ${sub.name},\n\n`
        + `${user.name} (${label(stageKey)}) has looked at your idea "${idea.title}" (${idea.idea_code}) `
        + `and asked for some changes before it goes further:\n\n${comment}\n\n`
        + `It is back with you as a draft. Edit it and submit it again - it will go straight `
        + `back to ${user.name}, not to the start of the approval path.\n\n`
        + `Open it here: ${ideaLink(ideaId)}`);
    }
    return {
      success: true, decision: 'Returned', stage: stageKey, stage_label: label(stageKey),
      points_awarded: 0,
    };
  }

  // Approve: advance one stage, or close - or, at the last stage, forward to a further role
  // chosen now, for this idea only.
  if (decision === 'Approved' && !isCommittee) {
    if (forwardTo) {
      if (advanceStage(cfg, stageKey) !== null) {
        throw badRequest('Forwarding is offered at the last stage of the approval path; here the idea simply moves to the next stage.');
      }
      const spec = STAGE_CATALOG[forwardTo];
      if (!spec?.role) throw badRequest('Choose a stage from the list.');
      if (cfg.stages.includes(forwardTo)) {
        throw badRequest(`${label(forwardTo)} is already part of this idea's approval path.`);
      }
      const people = await holdersOf(db, spec.role, idea.submitter_id);
      if (!people.length) {
        throw badRequest(`Nobody in this organisation holds ${label(forwardTo)}, so the idea cannot be forwarded there.`);
      }
      const fw = [...(cfg.forwarded || []), forwardTo].join(',');
      await db.execute('UPDATE ideas SET forward_stages = ? WHERE id = ?', [fw, ideaId]);
      idea.forward_stages = fw;
      cfg = configForIdea(orgCfg, idea);
    }

    // A manager standing in for an empty chain (rule 6) gives the final decision.
    const next = assignedToMe && user.role !== stageRole ? null : advanceStage(cfg, stageKey);
    let resolvedNext = null;
    if (next) {
      resolvedNext = await resolveActionableStage(db, cfg, next.stage, idea.submitter_id,
        { ideaId });
      // Rule 5: nothing staffed above - this approval is the final one.
      if (resolvedNext.stranded) {
        finalNote = `[Final approval: nobody is available for ${resolvedNext.skipped.map(label).join(', ')}]`;
      }
    }

    if (next && !resolvedNext.stranded) {
      // Move to the next stage somebody can act on, skipping any that nobody holds, and route it
      // to the approver in the SUBMITTER's own line - not to whoever happens to hold the role.
      const resolved = resolvedNext;

      const nextStageKey = resolved.stage;
      const assignee = resolved.assignee;
      const position = cfg.approvers.findIndex((a) => a.stage === nextStageKey) + 1;

      // Appended to this approval's own entry - see the note at submit.
      let skipNote = '';
      if (resolved.skipped.length) {
        const names = resolved.skipped.map(label).join(', ');
        const plural = resolved.skipped.length > 1;
        skipNote = ` [Skipped ${names} - nobody holds ${plural ? 'those roles' : 'that role'}]`;
        await reportChainGap(db, idea,
          `Idea ${idea.idea_code} skipped ${names} because nobody holds ${plural ? 'those roles' : 'that role'}. `
          + `Assign ${plural ? 'them' : 'it'}, or remove the stage from the approval path.`);
      }

      await db.execute(
        `UPDATE ideas
            SET status = 'Under Review', current_stage = ?, current_reviewer_id = ?,
                escalation_level = ?, updated_at = NOW()
          WHERE id = ?`,
        [nextStageKey, assignee ? assignee.id : null, position, ideaId]
      );

      // The stage is recorded on the entry, not inferred later from the actor's role - see
      // addWorkflow.
      const withWhom = assignee ? `${assignee.name} as ${label(nextStageKey)}` : label(nextStageKey);
      await addWorkflow(db, ideaId, user.id, 'Approved',
        `${comment ? comment + ' ' : ''}[Approved at ${label(stageKey)} -> now with ${withWhom}]${skipNote}`.trim(),
        stageKey);

      if (assignee) {
        await addNotification(db, assignee.id, 'Idea Awaiting Your Approval',
          `Idea ${idea.idea_code} - "${idea.title}" - was approved at ${label(stageKey)} and is now with you as ${label(nextStageKey)}.`,
          ideaId);
        if (assignee.email) {
          await queueEmail(db, assignee.email, assignee.name,
            `Action Required: Idea ${idea.idea_code} awaiting your approval`,
            `Dear ${assignee.name},\n\nIdea "${idea.title}" (${idea.idea_code}) was approved at the ${label(stageKey)} stage and now needs your approval as ${label(nextStageKey)}.\n\nOpen it here: ${ideaLink(ideaId, { forReviewer: true })}`);
        }
      }

      // Open to several people: tell every one of them, not none.
      if (resolved.offLine) {
        await notifyHolders(db, resolved.holders, 'Idea Awaiting Your Approval',
          `Idea ${idea.idea_code} - "${idea.title}" - was approved at ${label(stageKey)} and needs `
          + `${label(nextStageKey)} approval. Any ${label(nextStageKey)} can act on it.`,
          ideaId, `Action Required: Idea ${idea.idea_code} awaiting ${label(nextStageKey)} approval`,
          (h) => `Dear ${h.name},\n\nIdea "${idea.title}" (${idea.idea_code}) was approved at the `
            + `${label(stageKey)} stage and needs ${label(nextStageKey)} approval. Any `
            + `${label(nextStageKey)} can take it.\n\nOpen it here: ${ideaLink(ideaId, { forReviewer: true })}`);
      }

      await notifySubmitterProgress(db, idea, {
        approverName: user.name,
        fromLabel: label(stageKey),
        toLabel: label(nextStageKey),
        withName: assignee ? assignee.name : null,
        position,
        total: cfg.approvers.length,
      });
      return {
        success: true,
        decision: 'Escalated',
        stage: nextStageKey,
        stage_label: label(nextStageKey),
        escalated_to: assignee ? assignee.name : null,
        skipped_stages: resolved.skipped,
        points_awarded: 0,
      };
    }

    // No next stage - this was the last one, so the idea is approved outright.
    await db.execute(
      "UPDATE ideas SET current_stage = NULL, current_reviewer_id = NULL WHERE id = ?", [ideaId]);
  }

  // Anything that closes the idea - a final approval, any rejection, an implementation -
  // takes it off the chain.
  if (decision !== 'Approved' || !isCommittee) {
    await db.execute(
      'UPDATE ideas SET current_stage = NULL, current_reviewer_id = NULL WHERE id = ?', [ideaId]);
  }

  await db.execute('UPDATE ideas SET status=?,updated_at=NOW() WHERE id=?', [decision, ideaId]);

  const [codeRows] = await db.execute('SELECT idea_code FROM ideas WHERE id=?', [ideaId]);
  const ideaCode = codeRows[0]?.idea_code || `#${ideaId}`;

  // stageKey is where this person was standing when they decided - the final stage for a
  // closing approval, or wherever in the chain a rejection came from.
  await addWorkflow(db, ideaId, user.id, wfAction,
    [comment, decision === 'Approved' ? finalNote : ''].filter(Boolean).join(' ') || null, stageKey);

  const pts = ({ Approved: POINTS.approved, Implemented: POINTS.implemented })[decision] || 0;
  if (pts > 0) {
    await addPoints(db, idea.submitter_id, pts);
    await db.execute('UPDATE ideas SET points_awarded = points_awarded + ? WHERE id=?', [pts, ideaId]);
  }

  const msg = {
    Approved: `Your idea ${ideaCode} was Approved.${pts > 0 ? ` +${pts} points awarded.` : ''}`,
    Rejected: `Your idea ${ideaCode} was Rejected.${comment ? ` Feedback: ${comment}` : ''}`,
    Implemented: `Your idea ${ideaCode} is now Implemented.${pts > 0 ? ` +${pts} points awarded.` : ''}`,
  }[decision] || `Your idea ${ideaCode} is Under Review.`;
  await addNotification(db, idea.submitter_id, `Idea ${decision}`, msg, ideaId);

  const [subRows] = await db.execute(
    'SELECT email, name, points FROM users WHERE id=?', [idea.submitter_id]);
  const sub = subRows[0];
  if (sub && sub.email) {
    // The end of the road gets its own letter.
    if (decision === 'Approved') {
      const finalLabel = label(stageKey) || 'the final approver';
      const total = Number(sub.points ?? 0);
      await queueEmail(db, sub.email, sub.name,
        `Congratulations - your idea ${ideaCode} has been approved`,
        `Dear ${sub.name},\n\n`
        + `Congratulations. Your idea "${idea.title}" (${ideaCode}) has been approved by `
        + `${user.name} (${finalLabel}) - the last step in your organisation's approval path.\n\n`
        + 'It is now ready to be sent to the quality system and taken forward for '
        + 'implementation.\n\n'
        + (pts > 0
          ? `You have earned ${pts} points for this approval, taking you to ${total} points `
            + 'in total for submitting it and seeing it through.\n\n'
          : '')
        + (comment ? `Comments from the approver: ${comment}\n\n` : '')
        + `Open it here: ${ideaLink(ideaId)}\n\n`
        + 'Thank you for taking the trouble to write it up.');
    } else {
      await queueEmail(db, sub.email, sub.name, `Your Idea ${ideaCode} - ${decision}`,
        `${msg}\n\nOpen it here: ${ideaLink(ideaId)}`);
    }
  }

  return { success: true, decision, points_awarded: pts };
}

/*
 * May this person undo the rejection of this idea? The person who rejected it can, and so
 * can anyone whose stage in the chain is at or after the one it was rejected from - they
 * outrank that decision. Organisation admins cannot, as with every other decision.
 */
async function mayReopen(db, cfg, idea, user) {
  if (idea.status !== 'Rejected') return false;
  if (user.role === 'admin' || user.role === 'super_admin') return false;
  if (Number(idea.submitter_id) === Number(user.id) || await isNamedCoSuggester(db, idea.id, user.id)) {
    return false;
  }
  const [rows] = await db.execute(
    `SELECT actor_id, stage FROM idea_workflow
      WHERE idea_id = ? AND action = 'Rejected' ORDER BY created_at DESC, id DESC LIMIT 1`,
    [idea.id]);
  const rej = rows[0];
  if (!rej) return false;
  if (Number(rej.actor_id) === Number(user.id)) return true;
  const mine = cfg.approvers.findIndex((a) => a.role === user.role);
  if (mine < 0) return false;
  const from = cfg.approvers.findIndex((a) => a.stage === rej.stage);
  if (!(from < 0 || mine >= from)) return false;
  /*
   * Holding a senior enough role is not enough on its own: it has to be the author's own
   * line. A team lead of another department could reopen (and so put back into review) an
   * idea they could never have decided. Someone above the author in their reporting line may;
   * so may anyone with the role when the author's line holds nobody with a chain role at all
   * (reporting lines not set up), which is the old behaviour.
   */
  const people = await orgPeople(db);
  const blocked = await blockedFor(db, people, idea.submitter_id, { ideaId: idea.id });
  if (blocked.has(Number(user.id))) return false;
  const chainRoles = new Set(cfg.approvers.map((x) => x.role));
  const line = [];
  const seen = new Set([Number(idea.submitter_id)]);
  let cur = people.get(Number(idea.submitter_id));
  for (let hop = 0; cur && hop < 50; hop++) {
    const boss = people.get(Number(cur.manager_id) || 0);
    if (!boss || seen.has(Number(boss.id))) break;
    seen.add(Number(boss.id));
    line.push(boss);
    cur = boss;
  }
  if (line.some((p) => Number(p.id) === Number(user.id))) return true;
  return !line.some((p) => chainRoles.has(p.role) && p.status === 'active');
}

/** Undo a rejection: the idea goes back into review at the stage it was rejected from. */
export async function reopenRejected(db, user, b) {
  const ideaId = Number(b.idea_id) || 0;
  const comment = String(b.comment ?? '').trim();
  if (!ideaId) throw badRequest('Invalid request.');

  return withIdeaDecisionLock(db, ideaId, async () => {
    const [irows] = await db.execute('SELECT * FROM ideas WHERE id=?', [ideaId]);
    const idea = irows[0];
    if (!idea) throw notFound('Idea not found.');
    if (idea.status !== 'Rejected') throw badRequest('Only a rejected idea can be reopened.');
    if (user.role === 'admin' || user.role === 'super_admin') {
      throw forbidden('Org Admins are strictly prohibited from approving or acting on submitted ideas.');
    }

    const cfg = configForIdea(await getApprovalConfig(db), idea);
    if (!(await mayReopen(db, cfg, idea, user))) {
      throw forbidden('Only the person who rejected this idea, or an approver above its author in their reporting line, can reopen it.');
    }
    const label = (k) => cfg.labels[k] || k;

    const [rows] = await db.execute(
      `SELECT stage FROM idea_workflow
        WHERE idea_id = ? AND action = 'Rejected' ORDER BY created_at DESC, id DESC LIMIT 1`,
      [ideaId]);
    const from = rows[0]?.stage && cfg.approvers.some((a) => a.stage === rows[0].stage)
      ? rows[0].stage : cfg.first_stage?.stage;
    if (!from) throw new ApiError(409, 'This organisation has no approval path to reopen the idea into.');

    let resolved = await resolveActionableStage(db, cfg, from, idea.submitter_id, { ideaId });
    if (resolved.stranded && resolved.lineManager && cfg.final_stage) {
      // Rule 6: nobody left in the chain for it - the author's manager takes it.
      resolved = { ...resolved, stranded: false, stage: cfg.final_stage.stage,
        assignee: resolved.lineManager };
    } else if (resolved.stranded && cfg.final_stage) {
      // Rule 7: nobody at all above the author - the organisation's admin decides.
      const people = await orgPeople(db);
      const admins = adminsFor(people, await blockedFor(db, people, idea.submitter_id, { ideaId }));
      if (admins.length) {
        resolved = { ...resolved, stranded: false, stage: cfg.final_stage.stage, assignee: admins[0] };
      }
    }
    const stage = resolved.stage || from;
    const assignee = resolved.stranded ? null : resolved.assignee;
    const position = cfg.approvers.findIndex((a) => a.stage === stage) + 1;

    await db.execute(
      `UPDATE ideas
          SET status = 'Under Review', current_stage = ?, current_reviewer_id = ?,
              escalation_level = ?, workflow_type = 'hierarchical', updated_at = NOW()
        WHERE id = ?`,
      [stage, assignee ? assignee.id : null, position, ideaId]);
    // A committee that rejected it has finished; a reopened idea is back on the chain, not
    // waiting on reviewers who have all already decided.
    await db.execute('DELETE FROM idea_reviewers WHERE idea_id = ?', [ideaId]);

    const withWhom = assignee ? `${assignee.name} as ${label(stage)}` : label(stage);
    await addWorkflow(db, ideaId, user.id, 'Reopened',
      `${comment ? comment + ' ' : ''}[Rejection reversed -> back in review with ${withWhom}]`.trim(),
      stage);

    await addNotification(db, idea.submitter_id, 'Your idea is back in review',
      `${user.name} reopened idea ${idea.idea_code} - "${idea.title}". It is now with ${withWhom}.`
      + (comment ? ` ${comment}` : ''), ideaId);
    const [subRows] = await db.execute('SELECT email, name FROM users WHERE id=?', [idea.submitter_id]);
    const sub = subRows[0];
    if (sub?.email) {
      await queueEmail(db, sub.email, sub.name,
        `Your idea ${idea.idea_code} is back in review`,
        `Dear ${sub.name},\n\n`
        + `The rejection of your idea "${idea.title}" (${idea.idea_code}) has been reversed by `
        + `${user.name}. It is back in review with ${withWhom}.\n\n`
        + (comment ? `${comment}\n\n` : '')
        + `Open it here: ${ideaLink(ideaId)}`);
    }
    if (assignee && Number(assignee.id) !== Number(user.id)) {
      await addNotification(db, assignee.id, 'Idea Awaiting Your Approval',
        `Idea ${idea.idea_code} - "${idea.title}" - was reopened by ${user.name} and is now with you as ${label(stage)}.`,
        ideaId);
      if (assignee.email) {
        await queueEmail(db, assignee.email, assignee.name,
          `Action Required: Idea ${idea.idea_code} awaiting your approval`,
          `Dear ${assignee.name},\n\nIdea "${idea.title}" (${idea.idea_code}) was reopened by ${user.name} and now needs your decision as ${label(stage)}.\n\nOpen it here: ${ideaLink(ideaId, { forReviewer: true })}`);
      }
    }
    if (resolved.stranded) {
      await reportChainGap(db, idea,
        `Idea ${idea.idea_code} was reopened and is waiting for ${label(stage)}, which nobody in this organisation holds.`);
    }
    return {
      success: true, decision: 'Reopened', stage, stage_label: label(stage),
      escalated_to: assignee ? assignee.name : null,
    };
  });
}

// DASHBOARD
export async function dashboard(db, user) {
  const uid = safeUid(user);
  const role = user?.role || 'employee';

  const counts = { Submitted: 0, 'Under Review': 0, Approved: 0, Implemented: 0, Rejected: 0 };
  let statusRows = [];
  try {
    if (INDIVIDUAL_ROLES.includes(role)) {
      [statusRows] = await db.execute('SELECT status, COUNT(*) AS c FROM ideas WHERE submitter_id=? GROUP BY status', [uid]);
    } else {
      [statusRows] = await db.query("SELECT status, COUNT(*) AS c FROM ideas WHERE status != 'Draft' GROUP BY status");
    }
  } catch (e) {
    statusRows = [];
  }
  let total = 0;
  for (const r of statusRows) {
    total += Number(r.c || 0);
    if (r.status in counts) counts[r.status] = Number(r.c || 0);
  }

  let pendingReviews = 0;
  let overdueReviews = 0;
  if ([...TEAM_ROLES, ...ADMIN_ROLES].includes(role)) {
    try {
      if (TEAM_ROLES.includes(role)) {
        // The same rule as the review queue, deliberately.
        const cfg = await getApprovalConfig(db);
        const myStages = rolePlaysStages(cfg, role);
        const stageIn = myStages.length ? myStages.map(() => '?').join(',') : null;

        const waitingOnMe = stageIn
          ? `i.status IN ('Submitted','Under Review')
               AND i.submitter_id <> ?
               AND COALESCE(i.workflow_type,'hierarchical') = 'hierarchical'
               AND i.current_stage IN (${stageIn})
               AND (i.current_reviewer_id = ? OR i.current_reviewer_id IS NULL)`
          : '1 = 0';
        const args = stageIn ? [uid, ...myStages, uid] : [];

        const [pr] = await db.execute(
          `SELECT COUNT(*) AS c FROM ideas i WHERE ${waitingOnMe}`, args);
        pendingReviews = Number(pr[0]?.c || 0);
        const [od] = await db.execute(
          `SELECT COUNT(*) AS c FROM ideas i
            WHERE ${waitingOnMe}
              AND i.review_due_date IS NOT NULL AND i.review_due_date < CURDATE()`,
          args);
        overdueReviews = Number(od[0]?.c || 0);
      } else {
        // Org-wide, and an archived idea is not waiting on anybody.
        const [pr] = await db.query(
          "SELECT COUNT(*) AS c FROM ideas WHERE status IN ('Submitted','Under Review') AND archived_at IS NULL");
        pendingReviews = Number(pr[0]?.c || 0);
        const [od] = await db.query(
          `SELECT COUNT(*) AS c FROM ideas
            WHERE status IN ('Submitted','Under Review') AND archived_at IS NULL
              AND review_due_date IS NOT NULL AND review_due_date < CURDATE()`
        );
        overdueReviews = Number(od[0]?.c || 0);
      }
    } catch {}
  }

  let recent = [];
  try {
    const [rRows] = await db.query(
      `SELECT w.*, COALESCE(u.name, 'System') AS actor_name, i.idea_code, i.title
       FROM idea_workflow w
       LEFT JOIN users u ON u.id = w.actor_id
       LEFT JOIN ideas i ON i.id = w.idea_id
       ORDER BY w.created_at DESC LIMIT 10`
    );
    recent = rRows || [];
  } catch {}

  let userPoints = Number(user?.points || 0);
  try {
    const [pts] = await db.execute('SELECT points FROM users WHERE id=?', [uid]);
    if (pts && pts[0]) userPoints = Number(pts[0].points ?? userPoints);
  } catch {}

  let monthly = [];
  try {
    const [m] = INDIVIDUAL_ROLES.includes(role)
      ? await db.execute(
        `SELECT DATE_FORMAT(submitted_at,'%Y-%m') AS month, COUNT(*) AS count
           FROM ideas WHERE submitted_at IS NOT NULL AND submitter_id = ?
           GROUP BY month ORDER BY month DESC LIMIT 12`, [uid])
      : await db.query(
        `SELECT DATE_FORMAT(submitted_at,'%Y-%m') AS month, COUNT(*) AS count
           FROM ideas WHERE submitted_at IS NOT NULL
           GROUP BY month ORDER BY month DESC LIMIT 12`);
    monthly = (m || []).map((r) => ({ month: r.month, count: Number(r.count || 0) })).reverse();
  } catch {}

  return {
    success: true,
    total,
    counts,
    pendingReviews,
    pending_reviews: pendingReviews,
    /*
     * Whether that number is this person's to act on. An administrator is barred from
     * approving or rejecting anything, so telling them N ideas "are waiting on your decision"
     * promises an action the product will then refuse them.
     */
    pending_is_mine: TEAM_ROLES.includes(role),
    overdueReviews,
    overdue_reviews: overdueReviews,
    userPoints,
    user_points: userPoints,
    recent,
    monthly,
  };
}

// ASSIGN REVIEWERS ( multi_reviewer workflow)
export async function assignReviewers(db, user, b) {
  // Both administrator roles. super_admin was not named here, so the one account that can
  // promote people to admin could also approve ideas.
  if (user.role === 'admin' || user.role === 'super_admin') {
    throw forbidden('Org Admins are strictly prohibited from routing ideas.');
  }
  const ideaId = Number(b.idea_id) || 0;
  let reviewerIds = (b.reviewer_ids ?? []).map((x) => parseInt(x, 10)).filter((x) => Number.isFinite(x));

  if (!ideaId || !reviewerIds.length) throw badRequest('idea_id and reviewer_ids required.');

  const [irows] = await db.execute('SELECT * FROM ideas WHERE id=?', [ideaId]);
  const idea = irows[0];
  if (!idea) throw notFound('Idea not found.');

  /*
   * GTM-004. Routing to a committee hands the final decision to the committee, so it needs the
   * same preconditions as a decision: the idea must be waiting for one, the router must not be
   * one of its authors, and nobody may appoint themselves - a team lead used to name only
   * themselves, approve at once and skip every stage above them.
   */
  if (Number(idea.submitter_id) === Number(user.id) || await isNamedCoSuggester(db, ideaId, user.id)) {
    throw forbidden('You cannot route an idea you are an author of.');
  }
  if (idea.archived_at) throw forbidden('This idea has been archived. Restore it before routing it.');
  if (!['Submitted', 'Under Review'].includes(idea.status)) {
    throw conflict(`This idea is ${String(idea.status).toLowerCase()}; it is not waiting for a decision.`);
  }
  if ((idea.workflow_type ?? 'hierarchical') === 'multi_reviewer') {
    throw conflict('This idea is already with a review committee.');
  }

  // Submitter cannot be a reviewer, and neither can the router; de-dupe
  const [coRows] = await db.execute('SELECT user_id FROM idea_co_suggesters WHERE idea_id=?', [ideaId]);
  const authors = new Set([Number(idea.submitter_id), ...coRows.map((r) => Number(r.user_id))]);
  if (reviewerIds.includes(Number(user.id))) {
    throw forbidden('You cannot name yourself on the committee - route the idea to other reviewers, or decide it yourself from the review queue.');
  }
  reviewerIds = [...new Set(reviewerIds.filter((rid) => !authors.has(rid)))];
  if (!reviewerIds.length) throw badRequest('No valid reviewers - the authors of an idea cannot review it.');

  // This endpoint took any user id at all, and routing to a committee takes the idea OFF the
  // sequential chain (workflow_type becomes multi_reviewer).
  const cfg = await getApprovalConfig(db);
  const ranks = seniorityRanks(cfg.stages);
  const myRank = rankOf(ranks, user.role);

  // Only somebody the idea has reached may take it off the chain: a router junior to the stage
  // it is waiting at would be deciding over the heads of the people it is waiting for.
  const ideaCfg = configForIdea(cfg, idea);
  const atStage = idea.current_stage || ideaCfg.first_stage?.stage || null;
  const atRole = atStage ? ideaCfg.approvers.find((a) => a.stage === atStage)?.role : null;
  if (atRole && myRank < rankOf(ranks, atRole)) {
    throw forbidden(`This idea is waiting for ${cfg.labels[atStage] || atStage} approval; it has not reached you yet.`);
  }

  const [candidates] = await db.query(
    'SELECT id, name, role, status FROM users WHERE id IN (?)', [reviewerIds]);

  const tooJunior = [];
  const notApprovers = [];
  for (const c of candidates) {
    if (c.status !== 'active') {
      throw badRequest(`${c.name} is not an active account and cannot be given a review.`);
    }
    const theirRank = rankOf(ranks, c.role);
    // -1 is "holds no role in any approval path" - an employee, a trainee, or an
    // administrator, who is barred from deciding anything anyway.
    if (theirRank < 0) notApprovers.push(c.name);
    else if (theirRank < myRank) tooJunior.push(c.name);
  }

  if (notApprovers.length) {
    throw badRequest(
      `${notApprovers.join(', ')} ${notApprovers.length > 1 ? 'hold' : 'holds'} no role in this `
      + 'organisation\'s approval path, so the idea cannot be routed to them. '
      + `The path is: ${cfg.approvers.map((a) => cfg.labels[a.stage] || a.stage).join(' → ')}.`);
  }
  if (tooJunior.length) {
    throw forbidden(
      `An idea can only be routed to people at or above your own level in the approval `
      + `path, and ${tooJunior.join(', ')} ${tooJunior.length > 1 ? 'are' : 'is'} below you. `
      + 'Routing downward would take the idea off the chain and let it be decided '
      + 'without the stages above you ever seeing it.');
  }

  await db.execute('DELETE FROM idea_reviewers WHERE idea_id=?', [ideaId]);
  await db.execute(
    "UPDATE ideas SET workflow_type='multi_reviewer', status='Under Review', updated_at=NOW() WHERE id=?",
    [ideaId]
  );

  for (const rid of reviewerIds) {
    await db.execute('INSERT INTO idea_reviewers (idea_id, reviewer_id) VALUES (?, ?)', [ideaId, rid]);
    await addNotification(db, rid, 'Review Assigned',
      `You have been assigned to review idea ${idea.idea_code}: ${idea.title}.`, ideaId);
  }

  await addWorkflow(db, ideaId, user.id, 'Reviewed',
    `Routed to committee (${reviewerIds.length} reviewers - all must approve)`);
  await addNotification(db, idea.submitter_id, 'Idea Under Committee Review',
    `Your idea ${idea.idea_code} has been routed to a review committee.`, ideaId);

  return { success: true, reviewer_count: reviewerIds.length };
}

// REVIEWER INDIVIDUAL DECISION
export async function reviewerDecision(db, user, b) {
  if (user.role === 'admin' || user.role === 'super_admin') {
    throw forbidden('Org Admins are strictly prohibited from approving or reviewing ideas.');
  }
  const ideaId = Number(b.idea_id) || 0;
  const decision = String(b.decision ?? '').toLowerCase();
  const comment = String(b.comment ?? '').trim();

  if (!ideaId || !['approved', 'rejected'].includes(decision)) {
    throw badRequest('Invalid idea_id or decision.');
  }

  // Serialised per idea: two last approvals landing together each saw "nobody pending" and
  // each awarded the approval points.
  return withIdeaDecisionLock(db, ideaId, () => reviewerDecisionLocked(db, user, ideaId, decision, comment));
}

async function reviewerDecisionLocked(db, user, ideaId, decision, comment) {
  const [revRows] = await db.execute('SELECT * FROM idea_reviewers WHERE idea_id=? AND reviewer_id=? LIMIT 1', [ideaId, user.id]);
  const rev = revRows[0];
  if (!rev) throw forbidden('You are not an assigned reviewer for this idea.');
  if (rev.decision !== 'pending') throw new ApiError(409, 'You have already submitted your decision.');
  const [[current] = []] = await db.execute(
    'SELECT status, workflow_type, archived_at, submitter_id FROM ideas WHERE id=?', [ideaId]);
  if (!current) throw notFound('Idea not found.');
  if (current.archived_at) throw forbidden('This idea has been archived. Restore it before recording a decision.');
  if (current.workflow_type !== 'multi_reviewer' || current.status !== 'Under Review') {
    throw conflict(`This idea is ${String(current.status).toLowerCase()}; the committee's decision is closed.`);
  }
  if (Number(current.submitter_id) === Number(user.id) || await isNamedCoSuggester(db, ideaId, user.id)) {
    throw forbidden('You are an author of this idea, so you cannot review it.');
  }

  await db.execute(
    'UPDATE idea_reviewers SET decision=?, comment=?, decided_at=NOW() WHERE idea_id=? AND reviewer_id=?',
    [decision, comment || null, ideaId, user.id]
  );
  await addWorkflow(db, ideaId, user.id, decision === 'approved' ? 'Approved' : 'Rejected', comment || null);

  const [irows] = await db.execute('SELECT * FROM ideas WHERE id=?', [ideaId]);
  const idea = irows[0];

  const [decRows] = await db.execute('SELECT decision FROM idea_reviewers WHERE idea_id=?', [ideaId]);
  const allDecisions = decRows.map((r) => r.decision);
  const total = allDecisions.length;
  const approved = allDecisions.filter((d) => d === 'approved').length;
  const rejected = allDecisions.filter((d) => d === 'rejected').length;
  const pending = allDecisions.filter((d) => d === 'pending').length;

  // A committee decides unanimously: one rejection ends it, and it is approved once everyone
  // has approved.
  let newStatus = null;
  let pts = 0;
  if (rejected > 0) {
    newStatus = 'Rejected';
  } else if (pending === 0 && total > 0) {
    newStatus = 'Approved';
    pts = POINTS.approved;
  }

  if (newStatus) {
    await db.execute(
      'UPDATE ideas SET status=?, current_stage=NULL, current_reviewer_id=NULL, updated_at=NOW() WHERE id=?',
      [newStatus, ideaId]);
    if (pts > 0) {
      await addPoints(db, idea.submitter_id, pts);
      await db.execute('UPDATE ideas SET points_awarded = points_awarded + ? WHERE id=?', [pts, ideaId]);
    }
    const ideaCode = idea.idea_code || `#${ideaId}`;
    const summary = `${approved}/${total} approved`;
    const msg = newStatus === 'Approved'
      ? `Your idea ${ideaCode} was Approved by committee (${summary}).${pts > 0 ? ` +${pts} points awarded.` : ''}`
      : `Your idea ${ideaCode} was Rejected by committee (${summary}).`;
    await addNotification(db, idea.submitter_id, `Idea ${newStatus}`, msg, ideaId);
  }

  return { success: true, new_status: newStatus, approved, rejected, pending, total };
}

// DUPLICATE DETECTION
export async function checkDuplicate(db, title) {
  title = String(title ?? '').trim();
  if (title.length < 5) return { success: true, duplicates: [] };

  const words = title.replace(/\s+/g, ' ').toLowerCase().split(' ').filter((w) => w.length > 3);
  if (!words.length) return { success: true, duplicates: [] };

  const like = `%${words.slice(0, 4).join('%')}%`;
  const [rows] = await db.execute(
    "SELECT id, idea_code, title, status FROM ideas WHERE title LIKE ? AND status != 'Draft' LIMIT 5",
    [like]
  );
  return { success: true, duplicates: rows };
}

// BULK REVIEW
export async function bulkReview(db, user, b) {
  // Both administrator roles. super_admin was not named here, so the one account that can
  // promote people to admin could also approve ideas.
  if (user.role === 'admin' || user.role === 'super_admin') {
    throw forbidden('Org Admins are strictly prohibited from approving or reviewing ideas.');
  }
  const ideaIds = (b.idea_ids ?? []).map((x) => parseInt(x, 10)).filter((x) => Number.isFinite(x));
  const decision = b.decision ?? '';
  const comment = String(b.comment ?? '').trim();

  if (!ideaIds.length || !['Approved', 'Rejected'].includes(decision)) {
    throw badRequest('idea_ids array and valid decision (Approved/Rejected) required.');
  }
  if (decision === 'Rejected' && !comment) {
    throw badRequest('Give a reason for rejecting - the authors will see it.');
  }

  // This used to write `status = decision` straight onto every row.
  let processed = 0;
  const skipped = [];
  for (const ideaId of ideaIds) {
    try {
      await reviewAction(db, user, { idea_id: ideaId, decision, comment });
      processed++;
    } catch (e) {
      skipped.push({ idea_id: ideaId, reason: e?.message || 'could not be actioned' });
    }
  }

  return { success: true, processed, skipped_count: skipped.length, skipped };
}

/** An org_settings switch: '1' / 'true' is on; absent falls back to `dflt`. */
export function flagOn(v, dflt = false) {
  if (v === undefined || v === null || v === '') return dflt;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

/** A real calendar date in YYYY-MM-DD form - not 2026-99-99, not 2026-02-30. */
export function isRealDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** ROI and implementation belong to approved (or implemented) ideas only. */
async function assertTrackable(db, ideaId, what, user = null) {
  const [[row] = []] = await db.execute('SELECT status, submitter_id FROM ideas WHERE id=?', [ideaId]);
  if (!row) throw notFound('Idea not found.');
  // The savings figure feeds dashboards, reports and the leaderboard: the people who wrote the
  // idea do not get to set it. An administrator still can (they never author-review).
  if (user && !['admin', 'super_admin'].includes(user.role)) {
    if (Number(row.submitter_id) === Number(user.id) || await isNamedCoSuggester(db, ideaId, user.id)) {
      throw forbidden(`You wrote this idea, so someone else records its ${what === 'ROI' ? 'savings' : 'implementation'}.`);
    }
  }
  if (!['Approved', 'Implemented'].includes(row.status)) {
    throw conflict(`${what} can only be recorded once an idea is approved. This one is ${String(row.status).toLowerCase()}.`);
  }
}

// UPDATE ROI
export async function updateRoi(db, user, b) {
  const ideaId = Number(b.idea_id) || 0;
  const roiValue = (b.roi_value !== undefined && b.roi_value !== '') ? Number(b.roi_value) : null;
  const roiType = b.roi_type ?? null;
  const roiDesc = String(b.roi_description ?? '').trim() || null;

  const validTypes = ['cost_saving', 'time_saving', 'quality_improvement', 'revenue_increase', 'other'];
  if (!ideaId) throw badRequest('idea_id required.');
  if (roiType && !validTypes.includes(roiType)) throw badRequest('Invalid roi_type.');
  // GTM-011. "abc" became NaN, was stored as 0 and showed as "ROI Updated: : NaN" on every
  // dashboard; and ROI could be recorded on an idea nobody had approved yet.
  if (roiValue !== null && (!Number.isFinite(roiValue) || Math.abs(roiValue) >= 1e13)) {
    throw badRequest('Enter the ROI as a number, for example 50000.');
  }
  await assertTrackable(db, ideaId, 'ROI', user);

  await db.execute(
    'UPDATE ideas SET roi_value=?, roi_type=?, roi_description=?, updated_at=NOW() WHERE id=?',
    [roiValue, roiType || null, roiDesc, ideaId]
  );

  const roiLabel = roiType ? ucwords(roiType.replace(/_/g, ' ')) : '';
  const roiAmount = roiValue !== null ? numberFormat(roiValue, 2) : '';
  await addWorkflow(db, ideaId, user.id, 'ROI Updated',
    [roiLabel, roiAmount].filter(Boolean).join(': ') || null);

  return { success: true };
}

// UPDATE IMPLEMENTATION TRACKING
export async function updateImplementation(db, user, b) {
  const ideaId = Number(b.idea_id) || 0;
  const ownerId = b.implementation_owner_id ? Number(b.implementation_owner_id) : null;
  const targetDate = b.implementation_target_date ? b.implementation_target_date : null;
  const implStatus = b.implementation_status ?? null;

  const validStatuses = ['not_started', 'in_progress', 'completed', 'on_hold'];
  if (!ideaId) throw badRequest('idea_id required.');
  if (implStatus && !validStatuses.includes(implStatus)) throw badRequest('Invalid implementation_status.');
  if (targetDate && !isRealDate(targetDate)) {
    throw badRequest('Enter the target date as a real date (YYYY-MM-DD).');
  }
  if (ownerId) {
    const [[owner] = []] = await db.execute("SELECT id FROM users WHERE id=? AND status='active'", [ownerId]);
    if (!owner) throw badRequest('Choose an active person in this organisation as the implementation owner.');
  }
  await assertTrackable(db, ideaId, 'Implementation tracking', user);

  await db.execute(
    'UPDATE ideas SET implementation_owner_id=?, implementation_target_date=?, implementation_status=?, updated_at=NOW() WHERE id=?',
    [ownerId, targetDate, implStatus || null, ideaId]
  );

  await addWorkflow(db, ideaId, user.id, 'Implementation Updated',
    implStatus ? 'Status: ' + ucwords(implStatus.replace(/_/g, ' ')) : null);

  return { success: true };
}

// small utils Local-time formatters (PHP date() uses server-local time; avoid the UTC
// off-by-one that toISOString() could cause on DATE values near midnight).
const p2 = (n) => String(n).padStart(2, '0');
function nowDateTime() {
  const d = new Date();
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
function addDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
function ucwords(s) {
  return String(s).replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}
function numberFormat(n, decimals = 2) {
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export default {
  list, my, review, get, submitOrDraft, reviewAction, reopenRejected, dashboard,
  assignReviewers, reviewerDecision, checkDuplicate, bulkReview, updateRoi, updateImplementation,
  repairStrandedIdeas,
};

// ARCHIVE / PATENTABILITY (MOM §13.2, §13.10)
/** Only the org's own admins may archive. */
const ORG_ADMIN_ROLES = ['admin', 'super_admin'];

function assertOrgAdmin(user, what) {
  if (!ORG_ADMIN_ROLES.includes(user.role)) {
    throw forbidden(`Only an organisation admin can ${what}.`);
  }
}

/** Archive or restore an idea. */
export async function setArchived(db, user, b) {
  assertOrgAdmin(user, 'archive ideas');
  const ideaId = Number(b.idea_id) || 0;
  if (!ideaId) throw badRequest('idea_id required.');
  const archive = !(b.archived === false || b.archived === 0 || b.archived === '0');

  const [[idea]] = await db.execute('SELECT id, idea_code, archived_at FROM ideas WHERE id=?', [ideaId]);
  if (!idea) throw notFound('Idea not found');

  if (archive) {
    if (idea.archived_at) return { success: true, archived: true, message: 'Already archived.' };
    await db.execute('UPDATE ideas SET archived_at=NOW(), archived_by=?, updated_at=NOW() WHERE id=?', [user.id, ideaId]);
  } else {
    if (!idea.archived_at) return { success: true, archived: false, message: 'Not archived.' };
    await db.execute('UPDATE ideas SET archived_at=NULL, archived_by=NULL, updated_at=NOW() WHERE id=?', [ideaId]);
  }

  await addWorkflow(db, ideaId, user.id, archive ? 'Archived' : 'Restored',
    String(b.note ?? '').trim() || null);

  return {
    success: true,
    archived: archive,
    message: archive ? 'Idea archived.' : 'Idea restored.',
  };
}

/** Record a patentability decision. */
export async function setPatentability(db, user, b) {
  assertOrgAdmin(user, 'record a patentability decision');
  const ideaId = Number(b.idea_id) || 0;
  const value = String(b.patentability ?? '');
  if (!ideaId) throw badRequest('idea_id required.');
  if (!PATENTABILITY_VALUES.includes(value)) throw badRequest('Invalid patentability value.');

  const note = String(b.patentability_note ?? '').trim().slice(0, 2000) || null;
  const [res] = await db.execute(
    'UPDATE ideas SET patentability=?, patentability_note=?, updated_at=NOW() WHERE id=?',
    [value, note, ideaId]
  );
  if (!res.affectedRows) throw notFound('Idea not found');

  await addWorkflow(db, ideaId, user.id, 'Patentability', `${value}${note ? ` - ${note}` : ''}`);
  return { success: true, patentability: value, message: 'Patentability recorded.' };
}

// The submitter's own "this may be patentable" tick, and the same tick from anybody senior
// enough to review.
export async function setPatentableFlag(db, user, b) {
  const ideaId = Number(b.idea_id) || 0;
  if (!ideaId) throw badRequest('idea_id required.');
  const flag = !(b.patentable === false || b.patentable === 0 || b.patentable === '0');

  const [[idea]] = await db.execute(
    'SELECT id, submitter_id, patentable_flag FROM ideas WHERE id=?', [ideaId]
  );
  if (!idea) throw notFound('Idea not found');

  // Either your own idea, or you are senior enough to be reviewing ideas at all.
  const isAuthor = Number(idea.submitter_id) === Number(user.id);
  if (!isAuthor && !PRIVILEGED_SOLUTION.includes(user.role)) {
    throw forbidden('You can only flag your own ideas as patentable.');
  }
  if (Number(idea.patentable_flag ? 1 : 0) === (flag ? 1 : 0)) {
    return { success: true, patentable: flag, message: 'No change.' };
  }

  await db.execute(
    'UPDATE ideas SET patentable_flag=?, patentable_flagged_by=?, updated_at=NOW() WHERE id=?',
    [flag ? 1 : 0, flag ? user.id : null, ideaId]
  );
  await addWorkflow(db, ideaId, user.id, 'Patentable',
    flag ? 'Marked as possibly patentable.' : 'Patentable mark removed.');

  return {
    success: true,
    patentable: flag,
    message: flag ? 'Marked as possibly patentable.' : 'Patentable mark removed.',
  };
}

// Bulk archive - MOM follow-up.
export async function bulkArchive(db, user, b) {
  assertOrgAdmin(user, 'archive ideas');
  const archive = !(b.archived === false || b.archived === 0 || b.archived === '0');
  const ids = Array.isArray(b.ids)
    ? [...new Set(b.ids.map((n) => Number(n)).filter((n) => n > 0))].slice(0, 2000)
    : [];
  const beforeDate = String(b.before_date ?? '').trim();

  if (!ids.length && !beforeDate) {
    throw badRequest('Choose the ideas to archive, or a date to archive before.');
  }
  if (beforeDate && !/^\d{4}-\d{2}-\d{2}$/.test(beforeDate)) {
    throw badRequest('before_date must be in YYYY-MM-DD form.');
  }

  const where = ["status <> 'Draft'"];
  const params = [];
  if (ids.length) {
    where.push(`id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  if (beforeDate) {
    where.push('submitted_at < ?');
    params.push(`${beforeDate} 00:00:00`);
  }
  // Archiving skips what is already archived, and restoring skips what is not, so re-running
  // the same request is harmless.
  where.push(archive ? 'archived_at IS NULL' : 'archived_at IS NOT NULL');

  const [rows] = await db.execute(
    `SELECT id FROM ideas WHERE ${where.join(' AND ')} LIMIT 2000`, params
  );
  if (!rows.length) {
    return { success: true, affected: 0, message: 'Nothing to change.' };
  }

  const targetIds = rows.map((r) => r.id);
  const holes = targetIds.map(() => '?').join(',');
  if (archive) {
    await db.execute(
      `UPDATE ideas SET archived_at=NOW(), archived_by=?, updated_at=NOW() WHERE id IN (${holes})`,
      [user.id, ...targetIds]
    );
  } else {
    await db.execute(
      `UPDATE ideas SET archived_at=NULL, archived_by=NULL, updated_at=NOW() WHERE id IN (${holes})`,
      targetIds
    );
  }

  // One timeline entry per idea, so the change is visible from the idea itself and not only
  // from the audit trail.
  for (const id of targetIds) {
    await addWorkflow(db, id, user.id, archive ? 'Archived' : 'Restored',
      archive ? 'Archived in bulk.' : 'Restored in bulk.');
  }

  return {
    success: true,
    affected: targetIds.length,
    archived: archive,
    message: `${targetIds.length} idea(s) ${archive ? 'archived' : 'restored'}.`,
  };
}
