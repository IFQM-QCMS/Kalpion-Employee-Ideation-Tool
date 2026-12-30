/**
 * Platform insights for IFQM: which organisations are healthy and which are drifting away,
 * what the platform earns, and how organisations compare with each other.
 *
 * Everything is computed from data already on file - sign-ins, daily activity, ideas and the
 * review trail in each organisation's own database, and payments in the master database - so
 * it covers every organisation, existing and future, with nothing to set up per organisation.
 */
import { masterDb } from '../database/master.js';
import { getTenantPool } from '../database/tenant.js';
import { billingState, effectivePlan, graceDays } from './subscriptionService.js';
import { isLifetime, isPayg } from './planService.js';
import logger from '../utils/logger.js';

const DAY = 86400000;
const CYCLE_MONTHS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12, payg: 1 };

const asDate = (v) => {
  if (!v) return null;
  const s = String(v);
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const daysSince = (v) => {
  const d = asDate(v);
  return d ? Math.max(0, Math.floor((Date.now() - d.getTime()) / DAY)) : null;
};
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;
const median = (arr) => {
  const a = arr.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

// A minute's cache: the pages refresh, and several organisations' databases are read per call.
const cache = new Map();
async function cached(key, fn, ms = 60000) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await fn();
  cache.set(key, { value, until: Date.now() + ms });
  return value;
}
export function _clearCache() { cache.clear(); }

async function liveTenants() {
  const [rows] = await masterDb().query(
    `SELECT t.*, p.name AS plan_name, p.code AS plan_code, p.billing_cycle AS plan_cycle,
            p.amount_paise AS plan_amount_paise, p.gst_percent, p.gst_mode, p.max_users,
            p.tier, p.status AS plan_status, p.id AS plan_row_id
       FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
      WHERE t.status <> 'deleted'
      ORDER BY t.name`
  );
  return rows;
}

function planOf(t) {
  if (!t.plan_row_id) return null;
  return effectivePlan({
    id: t.plan_row_id, name: t.plan_name, code: t.plan_code, billing_cycle: t.plan_cycle,
    amount_paise: t.plan_amount_paise, gst_percent: t.gst_percent, gst_mode: t.gst_mode,
    max_users: t.max_users, tier: t.tier, status: t.plan_status,
  }, t);
}

/** People active per organisation in the last `days`: daily activity plus successful sign-ins. */
async function activePeople(days) {
  const since = ymd(Date.now() - (days - 1) * DAY);
  const [rows] = await masterDb().query(
    `SELECT tenant_id, COUNT(DISTINCT actor_id) AS n FROM (
        SELECT tenant_id, actor_id FROM platform_daily_active
         WHERE actor_type = 'tenant_user' AND day >= ?
        UNION
        SELECT tenant_id, actor_id FROM platform_login_activity
         WHERE actor_type = 'tenant_user' AND outcome = 'success' AND tenant_id IS NOT NULL
           AND created_at >= ?
      ) x GROUP BY tenant_id`, [since, `${since} 00:00:00`]
  );
  return new Map(rows.map((r) => [Number(r.tenant_id), Number(r.n)]));
}

async function lastSeen() {
  const [rows] = await masterDb().query(
    `SELECT tenant_id, MAX(t) AS last_at FROM (
        SELECT tenant_id, CAST(CONCAT(day, ' 12:00:00') AS DATETIME) AS t FROM platform_daily_active
         WHERE actor_type = 'tenant_user'
        UNION ALL
        SELECT tenant_id, created_at AS t FROM platform_login_activity
         WHERE actor_type = 'tenant_user' AND outcome = 'success' AND tenant_id IS NOT NULL
      ) x GROUP BY tenant_id`
  );
  return new Map(rows.map((r) => [Number(r.tenant_id), r.last_at]));
}

/** Ids of each organisation's users seen in the last `days`. */
async function activeIds(days) {
  const since = ymd(Date.now() - (days - 1) * DAY);
  const [rows] = await masterDb().query(
    `SELECT DISTINCT tenant_id, actor_id FROM platform_daily_active
      WHERE actor_type = 'tenant_user' AND day >= ?
     UNION
     SELECT DISTINCT tenant_id, actor_id FROM platform_login_activity
      WHERE actor_type = 'tenant_user' AND outcome = 'success' AND tenant_id IS NOT NULL
        AND created_at >= ?`, [since, `${since} 00:00:00`]
  );
  const map = new Map();
  for (const r of rows) {
    const k = Number(r.tenant_id);
    if (!map.has(k)) map.set(k, new Set());
    map.get(k).add(String(r.actor_id));
  }
  return map;
}

/** What one organisation's own database says, for health and comparison. */
async function tenantFacts(t, windowDays = 90) {
  const pool = getTenantPool(t);
  const out = { readable: true };
  try {
    const [[u]] = await pool.query(
      "SELECT COUNT(*) AS total, SUM(status = 'active') AS active FROM users"
    );
    const [admins] = await pool.query(
      "SELECT id FROM users WHERE role IN ('admin','super_admin') AND status = 'active'"
    );
    const [[i]] = await pool.query(
      `SELECT
         SUM(submitted_at >= UTC_TIMESTAMP() - INTERVAL 30 DAY) AS ideas_30,
         SUM(submitted_at <  UTC_TIMESTAMP() - INTERVAL 30 DAY
             AND submitted_at >= UTC_TIMESTAMP() - INTERVAL 60 DAY) AS ideas_prev_30,
         SUM(submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY) AS ideas_win,
         COUNT(DISTINCT CASE WHEN submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY THEN submitter_id END) AS submitters_win,
         SUM(submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY AND status IN ('Approved','Implemented')) AS approved_win,
         SUM(submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY AND status = 'Rejected') AS rejected_win,
         SUM(submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY AND status = 'Implemented') AS implemented_win,
         SUM(status IN ('Submitted','Under Review') AND submitted_at < UTC_TIMESTAMP() - INTERVAL 14 DAY) AS stuck,
         SUM(status IN ('Submitted','Under Review')) AS pending,
         SUM(CASE WHEN status = 'Implemented' THEN COALESCE(roi_value, 0) ELSE 0 END) AS savings_all,
         SUM(CASE WHEN status = 'Implemented' AND submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY
                  THEN COALESCE(roi_value, 0) ELSE 0 END) AS savings_win,
         COUNT(*) AS ideas_all,
         MAX(submitted_at) AS last_idea_at
       FROM ideas
      WHERE status <> 'Draft' AND archived_at IS NULL`,
      [windowDays, windowDays, windowDays, windowDays, windowDays, windowDays]
    );
    // Days from submission to the first decision (approve, reject or send back).
    const [dec] = await pool.query(
      // Measured from the FIRST submission: submitted_at moves when an idea is sent back and
      // resubmitted, which made the gap come out negative.
      `SELECT TIMESTAMPDIFF(MINUTE, s.first_at, MIN(w.created_at)) / 1440 AS d
         FROM (SELECT i.id, COALESCE(MIN(ws.created_at), i.submitted_at) AS first_at
                 FROM ideas i
                 LEFT JOIN idea_workflow ws ON ws.idea_id = i.id AND ws.action = 'Submitted'
                WHERE i.submitted_at >= UTC_TIMESTAMP() - INTERVAL ? DAY AND i.archived_at IS NULL
                  AND i.status <> 'Draft'
                GROUP BY i.id, i.submitted_at) s
         JOIN idea_workflow w ON w.idea_id = s.id
          AND w.action IN ('Approved','Rejected','Returned') AND w.created_at >= s.first_at
        GROUP BY s.id, s.first_at`, [windowDays]
    );
    Object.assign(out, {
      users: Number(u.total) || 0,
      active_users: Number(u.active) || 0,
      admin_ids: admins.map((a) => String(a.id)),
      ideas_30: Number(i.ideas_30) || 0,
      ideas_prev_30: Number(i.ideas_prev_30) || 0,
      ideas_win: Number(i.ideas_win) || 0,
      submitters_win: Number(i.submitters_win) || 0,
      approved_win: Number(i.approved_win) || 0,
      rejected_win: Number(i.rejected_win) || 0,
      implemented_win: Number(i.implemented_win) || 0,
      stuck: Number(i.stuck) || 0,
      pending: Number(i.pending) || 0,
      savings_all: Number(i.savings_all) || 0,
      savings_win: Number(i.savings_win) || 0,
      ideas_all: Number(i.ideas_all) || 0,
      last_idea_at: i.last_idea_at || null,
      decision_days: median(dec.map((r) => Math.max(0, Number(r.d)))),
    });
  } catch (e) {
    out.readable = false;
    logger.warn(`insights: ${t.slug} unreadable`, e.message);
  }
  return out;
}

// ── 1. Organisation health ───────────────────────────────────────────────────────────────

/*
 * A 0-100 score from five things anybody at IFQM would check by hand, each with a reason in
 * plain words when it costs points:
 *   people using it (30)   share of active accounts seen in the last 30 days
 *   recent use (20)        days since anyone in the organisation used Kalpion
 *   ideas coming in (20)   any ideas in 30 days, and whether that is up or down
 *   admin engaged (15)     an organisation admin seen in the last 14 days
 *   reviews moving (15)    ideas waiting more than 14 days for a decision
 * Billing trouble lowers it further. Organisations under 14 days old are scored on setup
 * instead (users added, first idea), because "no activity last month" means nothing yet.
 */
export function scoreHealth(f) {
  const reasons = [];
  const actions = [];
  let score = 0;

  if (f.new_org) {
    let s = 40;
    if (f.users > 1) s += 25; else { reasons.push('Only the first admin has an account'); actions.push('Help them import their people'); }
    if (f.ideas_all > 0) s += 20; else { reasons.push('No ideas submitted yet'); actions.push('Suggest a first challenge'); }
    if (f.last_seen_days != null && f.last_seen_days <= 3) s += 15; else reasons.push('Not used in the last few days');
    score = s;
  } else {
    const adoption = f.active_users ? f.active_30 / f.active_users : 0;
    score += Math.min(1, adoption / 0.5) * 30;
    if (adoption < 0.25) {
      reasons.push(`Only ${Math.round(adoption * 100)}% of accounts used Kalpion in 30 days`);
      actions.push('Ask the admin to re-launch it with their teams');
    }

    const d = f.last_seen_days;
    score += d == null ? 0 : d <= 2 ? 20 : d <= 7 ? 14 : d <= 14 ? 8 : d <= 30 ? 3 : 0;
    if (d == null) reasons.push('Nobody has signed in yet');
    else if (d > 7) reasons.push(`Nobody has used Kalpion for ${d} days`);

    if (f.ideas_30 > 0) {
      score += 10;
      const ratio = f.ideas_prev_30 > 0 ? f.ideas_30 / f.ideas_prev_30 : 1;
      score += Math.min(1, ratio) * 10;
      if (ratio < 0.6) reasons.push(`Ideas down ${Math.round((1 - ratio) * 100)}% on the month before`);
    } else {
      reasons.push('No ideas in the last 30 days');
      actions.push('Suggest a challenge to restart the flow');
    }

    if (f.admin_days != null && f.admin_days <= 14) score += 15;
    else if (f.admin_days != null && f.admin_days <= 30) { score += 7; reasons.push('Their admin has not signed in for over 2 weeks'); }
    else { reasons.push('No organisation admin seen in 30 days'); actions.push('Call the organisation admin'); }

    score += f.stuck === 0 ? 15 : f.stuck <= 3 ? 10 : f.stuck <= 10 ? 5 : 0;
    if (f.stuck > 0) {
      reasons.push(`${f.stuck} idea(s) waiting over 14 days for a decision`);
      if (f.stuck > 3) actions.push('Remind their reviewers');
    }
  }

  if (f.billing_state === 'expired') { score -= 20; reasons.unshift('Subscription has lapsed'); actions.unshift('Follow up on payment'); }
  else if (f.billing_state === 'past_due') { score -= 10; reasons.unshift('Payment overdue'); actions.unshift('Follow up on payment'); }
  else if (f.billing_state === 'trial' && f.billing_days_left != null && f.billing_days_left <= 7) {
    reasons.push(`Trial ends in ${f.billing_days_left} day(s)`); actions.push('Talk to them about a plan');
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const band = score >= 70 ? 'healthy' : score >= 40 ? 'watch' : 'at_risk';
  return { score, band, reasons, actions: [...new Set(actions)] };
}

export async function health() {
  return cached('health', async () => {
    const [tenants, active30, active7, activePrev7, seen, ids30, grace] = await Promise.all([
      liveTenants(), activePeople(30), activePeople(7), (async () => {
        // The seven days before the last seven.
        const since = ymd(Date.now() - 13 * DAY);
        const until = ymd(Date.now() - 6 * DAY);
        const [rows] = await masterDb().query(
          `SELECT tenant_id, COUNT(DISTINCT actor_id) AS n FROM platform_daily_active
            WHERE actor_type = 'tenant_user' AND day >= ? AND day < ? GROUP BY tenant_id`, [since, until]
        );
        return new Map(rows.map((r) => [Number(r.tenant_id), Number(r.n)]));
      })(), lastSeen(), activeIds(30), graceDays(),
    ]);
    const ids14 = await activeIds(14);

    const orgs = [];
    for (const t of tenants) {
      if (t.status !== 'active' && t.status !== 'suspended') continue;
      const facts = await tenantFacts(t, 90);
      const id = Number(t.id);
      const bill = billingState({ ...t, plan_cycle: t.plan_cycle }, { graceDays: grace });
      const adminsSeen14 = facts.admin_ids?.some((a) => ids14.get(id)?.has(a));
      const adminsSeen30 = facts.admin_ids?.some((a) => ids30.get(id)?.has(a));
      const ageDays = daysSince(t.created_at) ?? 999;
      const f = {
        ...facts,
        new_org: ageDays < 14,
        active_30: active30.get(id) || 0,
        last_seen_days: daysSince(seen.get(id)),
        admin_days: adminsSeen14 ? 0 : adminsSeen30 ? 15 : null,
        billing_state: bill.state,
        billing_days_left: bill.days_left,
      };
      const h = facts.readable
        ? scoreHealth(f)
        : { score: 0, band: 'at_risk', reasons: ['Organisation database could not be read'], actions: ['Check the server'] };
      orgs.push({
        id, name: t.name, slug: t.slug, status: t.status, created_at: t.created_at, age_days: ageDays,
        plan_name: t.plan_name || null, billing_state: bill.state, billing_label: bill.label,
        users: facts.active_users ?? null,
        active_30: f.active_30,
        active_7: active7.get(id) || 0,
        active_prev_7: activePrev7.get(id) || 0,
        ideas_30: facts.ideas_30 ?? 0,
        ideas_prev_30: facts.ideas_prev_30 ?? 0,
        pending: facts.pending ?? 0,
        stuck: facts.stuck ?? 0,
        last_seen_days: f.last_seen_days,
        last_idea_days: daysSince(facts.last_idea_at),
        admin_active: !!adminsSeen14,
        new_org: f.new_org,
        ...h,
      });
    }
    orgs.sort((a, b) => a.score - b.score);
    const count = (b) => orgs.filter((o) => o.band === b).length;
    return {
      success: true,
      organisations: orgs,
      summary: {
        total: orgs.length, healthy: count('healthy'), watch: count('watch'), at_risk: count('at_risk'),
        average: orgs.length ? Math.round(orgs.reduce((s, o) => s + o.score, 0) / orgs.length) : null,
      },
    };
  });
}

// ── 3. Revenue ───────────────────────────────────────────────────────────────────────────

/** Indian financial year start (1 April) for a date. */
function fyStart(d = new Date()) {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return new Date(Date.UTC(y, 3, 1));
}

export async function revenue() {
  return cached('revenue', async () => {
    const [tenants, grace] = await Promise.all([liveTenants(), graceDays()]);
    const now = Date.now();

    let mrr = 0; let trialPipeline = 0;
    const renewals = []; const overdue = []; const byPlan = new Map(); const byCycle = new Map();
    let payingCount = 0; let trialCount = 0; let lifetimeCount = 0; let paygCount = 0; let unpricedCount = 0;

    for (const t of tenants) {
      if (t.status === 'deleted') continue;
      const plan = planOf(t);
      const bill = billingState({ ...t, plan_cycle: t.plan_cycle }, { graceDays: grace });
      if (!plan) { unpricedCount += 1; continue; }
      if (isLifetime(t.plan_cycle)) { lifetimeCount += 1; continue; }
      const total = Number(plan.total_rupees) || 0;
      if (isPayg(t.plan_cycle)) { paygCount += 1; continue; }
      const monthly = total / (CYCLE_MONTHS[t.plan_cycle] || 12);
      const row = {
        id: Number(t.id), name: t.name, slug: t.slug, plan_name: plan.name, cycle: t.plan_cycle,
        cycle_label: plan.cycle_label, amount: total, monthly: round1(monthly), custom_price: !!plan.custom_price,
        state: bill.state, ends_at: bill.ends_at || null, days_left: bill.days_left,
      };
      if (total <= 0) continue;
      if (bill.state === 'trial') {
        trialCount += 1;
        trialPipeline += monthly;
        if (bill.days_left != null && bill.days_left <= 90) renewals.push({ ...row, kind: 'first_payment' });
        continue;
      }
      if (bill.state === 'active') {
        payingCount += 1;
        mrr += monthly;
        byPlan.set(plan.name, (byPlan.get(plan.name) || 0) + monthly);
        byCycle.set(plan.cycle_label, (byCycle.get(plan.cycle_label) || 0) + monthly);
        if (bill.days_left != null && bill.days_left <= 90) renewals.push({ ...row, kind: 'renewal' });
      } else if (bill.state === 'past_due' || bill.state === 'expired') {
        overdue.push({ ...row, overdue_days: bill.days_left != null ? Math.abs(bill.days_left) : null });
      }
    }
    renewals.sort((a, b) => (a.days_left ?? 999) - (b.days_left ?? 999));
    overdue.sort((a, b) => (b.overdue_days ?? 0) - (a.overdue_days ?? 0));
    const sumAmt = (list) => list.reduce((s, r) => s + r.amount, 0);
    const due30 = renewals.filter((r) => r.days_left <= 30);

    // Money actually received.
    const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11, 1));
    const [paid] = await masterDb().query(
      `SELECT DATE_FORMAT(paid_at, '%Y-%m') AS ym, SUM(amount_paise) AS amt, SUM(gst_paise) AS gst, COUNT(*) AS n
         FROM payment_attempts WHERE status = 'paid' AND paid_at >= ?
        GROUP BY ym ORDER BY ym`, [ymd(since)]
    );
    const byMonth = new Map(paid.map((p) => [p.ym, p]));
    const months = [];
    for (let k = 0; k < 12; k += 1) {
      const d = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + k, 1));
      const ym = d.toISOString().slice(0, 7);
      const p = byMonth.get(ym);
      months.push({ month: ym, amount: p ? Number(p.amt) / 100 : 0, gst: p ? Number(p.gst) / 100 : 0, payments: p ? Number(p.n) : 0 });
    }
    const thisMonth = months[months.length - 1];
    const lastMonth = months[months.length - 2];
    const [[fy]] = await masterDb().query(
      "SELECT COALESCE(SUM(amount_paise),0) AS amt, COALESCE(SUM(gst_paise),0) AS gst FROM payment_attempts WHERE status='paid' AND paid_at >= ?",
      [ymd(fyStart())]
    );
    const [[all]] = await masterDb().query(
      "SELECT COALESCE(SUM(amount_paise),0) AS amt FROM payment_attempts WHERE status='paid'"
    );
    const [recent] = await masterDb().query(
      `SELECT pa.id, pa.tenant_id, t.name AS org_name, pa.order_ref, pa.payment_ref, pa.amount_paise, pa.gst_paise,
              pa.periods, pa.actor_name, pa.note, pa.paid_at
         FROM payment_attempts pa LEFT JOIN tenants t ON t.id = pa.tenant_id
        WHERE pa.status = 'paid' ORDER BY pa.paid_at DESC LIMIT 25`
    );

    return {
      success: true,
      generated_at: new Date(now).toISOString(),
      mrr: round1(mrr),
      arr: round1(mrr * 12),
      trial_pipeline_mrr: round1(trialPipeline),
      counts: { paying: payingCount, trial: trialCount, lifetime: lifetimeCount, payg: paygCount, no_plan: unpricedCount, overdue: overdue.length },
      due_30: { count: due30.length, amount: sumAmt(due30) },
      due_90: { count: renewals.length, amount: sumAmt(renewals) },
      overdue_total: sumAmt(overdue),
      collected: {
        this_month: thisMonth.amount,
        last_month: lastMonth.amount,
        financial_year: Number(fy.amt) / 100,
        financial_year_gst: Number(fy.gst) / 100,
        financial_year_from: ymd(fyStart()),
        all_time: Number(all.amt) / 100,
      },
      months,
      mrr_by_plan: [...byPlan.entries()].map(([label, value]) => ({ label, value: round1(value) })).sort((a, b) => b.value - a.value),
      mrr_by_cycle: [...byCycle.entries()].map(([label, value]) => ({ label, value: round1(value) })).sort((a, b) => b.value - a.value),
      renewals,
      overdue,
      recent_payments: recent.map((p) => ({
        id: p.id, tenant_id: p.tenant_id, org_name: p.org_name, paid_at: p.paid_at,
        amount: Number(p.amount_paise) / 100, gst: Number(p.gst_paise) / 100, periods: p.periods,
        method: String(p.order_ref || '').startsWith('MANUAL-') ? 'recorded' : 'online',
        reference: p.payment_ref || p.order_ref, recorded_by: p.actor_name, note: p.note,
      })),
    };
  });
}

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  // A cell starting with = + - @ is run as a formula by spreadsheet programs.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Every payment received between two dates, with the GST split, as CSV for the accountant. */
export async function paymentsCsv({ from, to } = {}) {
  const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const start = ok(from) ? from : ymd(fyStart());
  const end = ok(to) ? to : ymd(Date.now());
  const [rows] = await masterDb().query(
    `SELECT pa.paid_at, t.name AS org_name, t.slug, r.gstin, pa.order_ref, pa.payment_ref,
            pa.periods, pa.amount_paise, pa.gst_paise, pa.actor_name, pa.note, p.name AS plan_name
       FROM payment_attempts pa
       LEFT JOIN tenants t ON t.id = pa.tenant_id
       LEFT JOIN plans p ON p.id = pa.plan_id
       LEFT JOIN tenant_registrations r ON r.tenant_id = pa.tenant_id AND r.status = 'approved'
      WHERE pa.status = 'paid' AND pa.paid_at >= ? AND pa.paid_at < (? + INTERVAL 1 DAY)
      ORDER BY pa.paid_at`, [`${start} 00:00:00`, end]
  );
  const head = ['Date', 'Organisation', 'Code', 'GSTIN', 'Plan', 'Periods', 'Amount (Rs)', 'Taxable value (Rs)',
    'GST (Rs)', 'Method', 'Reference', 'Recorded by', 'Note'];
  const lines = [head.join(',')];
  let total = 0; let gst = 0;
  for (const r of rows) {
    const amt = Number(r.amount_paise) / 100; const g = Number(r.gst_paise) / 100;
    total += amt; gst += g;
    lines.push([
      String(r.paid_at).slice(0, 10), r.org_name, r.slug, r.gstin, r.plan_name, r.periods,
      amt.toFixed(2), (amt - g).toFixed(2), g.toFixed(2),
      String(r.order_ref || '').startsWith('MANUAL-') ? 'Recorded by IFQM' : 'Online (Razorpay)',
      r.payment_ref || r.order_ref, r.actor_name, r.note,
    ].map(csvCell).join(','));
  }
  lines.push(['Total', '', '', '', '', '', total.toFixed(2), (total - gst).toFixed(2), gst.toFixed(2)].map(csvCell).join(','));
  return { filename: `kalpion-payments-${start}-to-${end}.csv`, csv: `\uFEFF${lines.join('\r\n')}\r\n`, count: rows.length };
}

// ── 6. Comparison across organisations ───────────────────────────────────────────────────

export const METRICS = [
  { key: 'participation', label: 'Participation', unit: '%', better: 'high',
    help: 'Share of active accounts that submitted at least one idea' },
  { key: 'ideas_per_100', label: 'Ideas per 100 people', unit: '', better: 'high',
    help: 'Ideas submitted for every 100 active accounts' },
  { key: 'active_pct', label: 'People using Kalpion', unit: '%', better: 'high',
    help: 'Share of active accounts seen in the last 30 days' },
  { key: 'approval_rate', label: 'Approval rate', unit: '%', better: 'high',
    help: 'Approved or implemented, out of all decided ideas' },
  { key: 'implementation_rate', label: 'Implementation rate', unit: '%', better: 'high',
    help: 'Implemented, out of approved ideas' },
  { key: 'decision_days', label: 'Days to a decision', unit: 'days', better: 'low',
    help: 'Typical (median) days from submission to the first decision' },
  { key: 'savings_per_100', label: 'Savings per 100 people', unit: 'Rs', better: 'high',
    help: 'Rupees saved by implemented ideas, per 100 active accounts' },
];

export async function benchmark({ days = 90 } = {}) {
  const span = [30, 90, 180, 365].includes(Number(days)) ? Number(days) : 90;
  return cached(`bench:${span}`, async () => {
    const [tenants, active30] = await Promise.all([liveTenants(), activePeople(30)]);
    const orgs = [];
    for (const t of tenants) {
      if (t.status !== 'active') continue;
      const f = await tenantFacts(t, span);
      if (!f.readable) continue;
      const people = f.active_users || 0;
      const decided = f.approved_win + f.rejected_win;
      const pct = (a, b) => (b > 0 ? round1((a / b) * 100) : null);
      orgs.push({
        id: Number(t.id), name: t.name, slug: t.slug, plan_name: t.plan_name || null,
        people,
        ideas: f.ideas_win,
        savings: f.savings_win,
        participation: pct(f.submitters_win, people),
        ideas_per_100: people > 0 ? round1((f.ideas_win / people) * 100) : null,
        active_pct: pct(active30.get(Number(t.id)) || 0, people),
        approval_rate: pct(f.approved_win, decided),
        implementation_rate: pct(f.implemented_win, f.approved_win),
        decision_days: f.decision_days != null ? round1(f.decision_days) : null,
        savings_per_100: people > 0 ? Math.round((f.savings_win / people) * 100) : null,
      });
    }
    // Small organisations swing wildly on one idea, so the platform figures use organisations
    // with at least 5 active accounts.
    const base = orgs.filter((o) => o.people >= 5);
    const medians = {}; const best = {};
    for (const m of METRICS) {
      const vals = base.map((o) => o[m.key]).filter((v) => v != null);
      medians[m.key] = median(vals);
      best[m.key] = vals.length ? (m.better === 'low' ? Math.min(...vals) : Math.max(...vals)) : null;
    }
    // Each organisation's standing on each measure: 0 = bottom, 100 = top.
    for (const o of orgs) {
      o.percentile = {};
      for (const m of METRICS) {
        const v = o[m.key];
        const vals = base.map((x) => x[m.key]).filter((x) => x != null);
        if (v == null || vals.length < 2) { o.percentile[m.key] = null; continue; }
        const worse = vals.filter((x) => (m.better === 'low' ? x > v : x < v)).length;
        const equal = vals.filter((x) => x === v).length;
        o.percentile[m.key] = Math.round(((worse + (equal - 1) / 2) / (vals.length - 1)) * 100);
      }
      const ps = Object.values(o.percentile).filter((x) => x != null);
      o.overall = ps.length ? Math.round(ps.reduce((s, x) => s + x, 0) / ps.length) : null;
    }
    orgs.sort((a, b) => (b.overall ?? -1) - (a.overall ?? -1));
    return {
      success: true, days: span, metrics: METRICS, medians, best,
      compared: base.length, organisations: orgs,
    };
  });
}

export default { health, scoreHealth, revenue, paymentsCsv, benchmark, METRICS, _clearCache };
