/** What each organisation is on, until when, and what happens when it runs out. */
import { masterDb } from '../database/master.js';
import { badRequest, notFound } from '../utils/respond.js';
import { decoratePlan, priceBreakdown, CYCLE_DAYS, isLifetime, isPayg } from './planService.js';
import { usageHistory } from './usageBillingService.js';
import { getPlatformSetting } from './platformSettingsService.js';
import logger from '../utils/logger.js';
import config from '../config/index.js';
import { invalidateQuotaCache, usageFor } from '../middleware/tenantQuota.js';
import { heldForNonPayment } from '../database/tenant.js';

const DAY = 86400000;

/** Whole days from now until `when`. Negative once it has passed. */
export function daysUntil(when) {
  if (!when) return null;
  const t = new Date(when).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - Date.now()) / DAY);
}

const addDays = (from, days) => new Date(new Date(from).getTime() + days * DAY);

/** Format for a DATETIME column without dragging in a date library. */
const sqlDate = (d) => new Date(d).toISOString().slice(0, 19).replace('T', ' ');

async function record(tenantId, event, fields = {}, actor = null) {
  // An audit write must never be able to fail the operation it describes.
  try {
    await masterDb().execute(
      `INSERT INTO tenant_billing_events
         (tenant_id, event, from_plan_id, to_plan_id, from_value, to_value, note, actor_id, actor_name)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        tenantId, event,
        fields.fromPlanId ?? null, fields.toPlanId ?? null,
        fields.fromValue ?? null, fields.toValue ?? null,
        fields.note ? String(fields.note).slice(0, 500) : null,
        // A platform admin's id is "pa_<n>"; the column holds the number. Passing the string
        // failed the INSERT, so every change made from the console went unrecorded.
        (Number(String(actor?.id ?? '').replace(/^pa_/, '')) || null), actor?.name ? String(actor.name).slice(0, 120) : null,
      ]
    );
  } catch (e) {
    logger.warn('billing event not recorded', e.message);
  }
}

/*
 * What THIS organisation pays. A plan says how often an organisation pays and what it gets;
 * the platform admin sets the amount per organisation by hand (tenants.price_paise). NULL
 * there means "the plan's own price". Every screen, the Razorpay order and the reminder
 * emails read the price through here, so they can never disagree about what is owed.
 */
export function effectivePlan(planRow, tenant) {
  if (!planRow) return null;
  const custom = tenant && tenant.price_paise !== null && tenant.price_paise !== undefined;
  const listed = decoratePlan(planRow);
  if (!custom) return { ...listed, custom_price: false, list_amount_rupees: listed.amount_rupees };
  const priced = decoratePlan({ ...planRow, amount_paise: Number(tenant.price_paise) || 0 });
  return { ...priced, custom_price: true, list_amount_rupees: listed.amount_rupees };
}

/** Rupees as typed ("2,500", "2500.50") to paise; '' / null means "use the plan price". */
export function parsePrice(value) {
  if (value === undefined) return undefined;
  if (value === null || String(value).trim() === '') return null;
  // Rupee signs, commas and spaces are fine; anything else (letters, a minus sign) is not a price.
  const cleaned = String(value).replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  const n = /^\d+(\.\d{1,2})?$/.test(cleaned) ? Number(cleaned) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100000000) {
    throw badRequest('Enter the amount to charge in rupees, for example 2500.');
  }
  return Math.round(n * 100);
}

/** Where this organisation stands right now. */
export function billingState(tenant, { graceDays = 2 } = {}) {
  const status = tenant.billing_status || 'trial';
  if (status === 'exempt') {
    // Two different situations share this status, and the screens should not describe them the
    // same way.
    const lifetime = tenant.billing_cycle === 'lifetime' || tenant.plan_cycle === 'lifetime';
    return {
      state: 'exempt', days_left: null, blocked: false, in_grace: false,
      grace_days_left: null, is_lifetime: lifetime,
      label: lifetime ? 'Lifetime - never expires' : 'Not billed',
    };
  }

  const endsAt = status === 'trial' ? tenant.trial_ends_at : (tenant.period_end || tenant.trial_ends_at);
  const left = daysUntil(endsAt);

  if (left === null) {
    // No end date on file. Treated as not yet started rather than as expired: locking somebody
    // out because a field was never filled in is the wrong way round.
    return {
      state: status, days_left: null, blocked: false, in_grace: false,
      grace_days_left: null, ends_at: null, label: 'No end date set',
    };
  }
  if (left > 0) {
    /*
     * Paid up to a date in the future IS paying, whatever a stale billing_status says. It
     * used to return the stored status verbatim, so an organisation left at past_due or
     * expired after its period was extended showed "Paid - N day(s) left" in the table while
     * the Paying tile counted only state === 'active' and therefore read 0 - and that
     * organisation was counted in no tile at all, which is why the tiles never added up to
     * the number of organisations either.
     */
    const state = status === 'trial' ? 'trial' : 'active';
    return {
      state,
      days_left: left,
      ends_at: endsAt,
      blocked: false,
      in_grace: false,
      grace_days_left: null,
      label: state === 'trial' ? `Trial - ${left} day(s) left` : `Paid - ${left} day(s) left`,
    };
  }

  // Past the due date - but not yet cut off.
  const overdueDays = Math.abs(left);
  const graceLeft = graceDays - overdueDays;
  if (graceLeft > 0) {
    return {
      state: 'past_due',
      days_left: left,
      ends_at: endsAt,
      blocked: false,
      in_grace: true,
      grace_days_left: graceLeft,
      overdue_days: overdueDays,
      label: `Payment overdue - ${graceLeft} day(s) before access is held`,
    };
  }

  return {
    state: 'expired',
    days_left: left,
    ends_at: endsAt,
    blocked: true,
    in_grace: false,
    grace_days_left: 0,
    overdue_days: overdueDays,
    label: status === 'trial' ? 'Trial ended' : 'Subscription ended',
  };
}

/** Save the payment gateway's settings. */
export async function updateGateway(body = {}, actor = null) {
  const write = async (k, v) => masterDb().execute(
    `INSERT INTO platform_settings (key_name, value) VALUES (?,?)
       ON DUPLICATE KEY UPDATE value = VALUES(value)`, [k, String(v)]
  );

  const { razorpayConfig, razorpayMissing } = await import('./razorpayService.js');
  const current = await razorpayConfig();

  const keyId = body.key_id !== undefined ? String(body.key_id).trim() : current.key_id;
  const secret = String(body.key_secret ?? '').trim();
  const clearing = body.key_secret_clear === true;
  const wantsOn = body.enabled === true || body.enabled === '1';

  if (wantsOn) {
    const effective = {
      key_id: keyId,
      key_secret: clearing ? '' : (secret || current.key_secret),
    };
    const missing = razorpayMissing(effective);
    if (missing.length) {
      throw badRequest(`The payment gateway is incomplete: ${missing.join(', ')}.`);
    }
  }

  let touched = 0;
  if (body.key_id !== undefined) { await write('razorpay_key_id', keyId); touched++; }
  if (body.business_name !== undefined) {
    await write('razorpay_business_name', String(body.business_name).trim().slice(0, 120)); touched++;
  }
  if (body.enabled !== undefined) { await write('razorpay_enabled', wantsOn ? '1' : '0'); touched++; }
  if (clearing) { await write('razorpay_key_secret', ''); touched++; }
  else if (secret) { await write('razorpay_key_secret', secret); touched++; }

  if (!touched) throw badRequest('Nothing to update.');
  logger.info(`billing: payment gateway updated by ${actor?.email || 'unknown'}`);

  const cfg = await razorpayConfig();
  const { razorpayMode } = await import('./razorpayService.js');
  return {
    success: true,
    updated: touched,
    enabled: cfg.enabled,
    key_id: cfg.key_id,
    business_name: cfg.business_name,
    key_secret_set: !!cfg.key_secret,
    mode: razorpayMode(cfg.key_id),
    missing: razorpayMissing(cfg),
    last_test: cfg.last_test,
  };
}

/** The configured grace window, in days. */
export async function graceDays() {
  const n = parseInt(await getPlatformSetting('billing_grace_days'), 10);
  return Number.isFinite(n) && n >= 0 && n <= 30 ? n : 2;
}

/** Every organisation's billing state on one screen. */
export async function billingOverview({ warnDays } = {}) {
  const warn = Number.isFinite(Number(warnDays)) ? Number(warnDays)
    : (Number.isFinite(parseInt(await getPlatformSetting('billing_warn_days'), 10))
      ? parseInt(await getPlatformSetting('billing_warn_days'), 10) : 7);
  const enforce = String(await getPlatformSetting('billing_enforce')) === '1';
  // The same window the sweep uses. Read once here rather than per row.
  const grace = await graceDays();

  const [rows] = await masterDb().query(
    `SELECT t.id, t.name, t.slug, t.status, t.billing_status, t.plan_id, t.price_paise,
            t.expected_users,
            t.trial_days, t.trial_ends_at, t.period_start, t.period_end,
            t.billing_note, t.created_at, t.last_login_at,
            p.name AS plan_name, p.code AS plan_code, p.tier AS plan_tier,
            p.amount_paise, p.billing_cycle, p.gst_percent, p.gst_mode,
            p.max_users
       FROM tenants t
       LEFT JOIN plans p ON p.id = t.plan_id
      WHERE t.status <> 'deleted'
      ORDER BY t.name`
  );

  const summary = {
    organisations: rows.length,
    on_trial: 0, paying: 0, lapsed: 0, exempt: 0, in_grace: 0,
    // Overdue but still inside the grace window: neither paying nor cut off.
    other: 0,
    // The one that matters most operationally: nobody has decided what this customer pays, so
    // they are using the platform on nothing at all.
    no_plan: 0,
    expiring_soon: 0, on_hold: 0,
    recurring_paise: 0, trial_pipeline_paise: 0,
    warn_days: warn, grace_days: grace, enforce,
  };

  const organisations = rows.map((t) => {
    const state = billingState({ ...t, plan_cycle: t.billing_cycle }, { graceDays: grace });
    const plan = t.plan_id ? effectivePlan({
      id: t.plan_id, name: t.plan_name, code: t.plan_code, tier: t.plan_tier,
      amount_paise: t.amount_paise, billing_cycle: t.billing_cycle,
      gst_percent: t.gst_percent, gst_mode: t.gst_mode, max_users: t.max_users,
    }, t) : null;

    const total = plan ? priceBreakdown(plan).total_paise : 0;

    if (state.state === 'exempt') summary.exempt += 1;
    else if (state.state === 'trial') summary.on_trial += 1;
    else if (state.state === 'active') summary.paying += 1;
    else if (state.blocked) summary.lapsed += 1;
    // Every organisation lands in exactly one bucket, so the tiles can be read as a
    // breakdown of the total rather than as five numbers that happen to be nearby.
    else summary.other += 1;

    if (state.in_grace) summary.in_grace += 1;
    if (!t.plan_id) summary.no_plan += 1;
    if (t.status === 'suspended') summary.on_hold += 1;

    // Counted separately: money being paid now, versus money a trial would be worth if it
    // converts. Adding them together would overstate both.
    if (state.state === 'active') summary.recurring_paise += total;
    if (state.state === 'trial') summary.trial_pipeline_paise += total;

    const days = state.days_left;
    const expiring = days !== null && days !== undefined && days >= 0 && days <= warn;
    if (expiring) summary.expiring_soon += 1;

    return {
      id: t.id, name: t.name, slug: t.slug,
      status: t.status,
      created_at: t.created_at,
      last_login_at: t.last_login_at,
      expected_users: t.expected_users,
      plan: plan && {
        id: plan.id, name: plan.name, code: plan.code, tier: plan.tier,
        amount_rupees: plan.amount_rupees, total_rupees: plan.total_rupees,
        base_rupees: plan.base_rupees, gst_rupees: plan.gst_rupees,
        cycle_label: plan.cycle_label, billing_cycle: plan.billing_cycle,
        max_users: plan.max_users,
        custom_price: plan.custom_price, list_amount_rupees: plan.list_amount_rupees,
        is_lifetime: plan.is_lifetime, is_payg: plan.is_payg,
      },
      billing: {
        ...state,
        billing_status: t.billing_status,
        trial_days: t.trial_days,
        /*
         * A trial running far longer than the length configured for it. The value is set by
         * hand and the screen has no way to say whether 342 days was meant or was left over
         * from a demo, so it is marked rather than left to blend in with the ordinary rows.
         */
        trial_unusual: state.state === 'trial'
          && Number(state.days_left) > Math.max(Number(t.trial_days) || 0, 30),
        trial_ends_at: t.trial_ends_at,
        period_start: t.period_start,
        period_end: t.period_end,
        note: t.billing_note,
        expiring_soon: expiring,
      },
    };
  });

  return { success: true, summary, organisations };
}

/** The full picture for one organisation, plan included. */
export async function subscriptionFor(tenantId) {
  const [[tenant]] = await masterDb().execute(
    'SELECT * FROM tenants WHERE id = ? LIMIT 1', [Number(tenantId) || 0]
  );
  if (!tenant) throw notFound('Organisation not found.');

  let plan = null;
  if (tenant.plan_id) {
    const [[row]] = await masterDb().execute('SELECT * FROM plans WHERE id = ? LIMIT 1', [tenant.plan_id]);
    plan = effectivePlan(row, tenant);
  }
  let events = [];
  try {
    const [rows] = await masterDb().execute(
      `SELECT e.*, fp.name AS from_plan_name, tp.name AS to_plan_name
         FROM tenant_billing_events e
         LEFT JOIN plans fp ON fp.id = e.from_plan_id
         LEFT JOIN plans tp ON tp.id = e.to_plan_id
        WHERE e.tenant_id = ? ORDER BY e.created_at DESC LIMIT 50`,
      [tenant.id]
    );
    events = rows;
  } catch {
    events = [];
  }

  // How much of the plan's request allowance this organisation has used.
  const quota = await usageFor(tenant.id);
  const grace = await graceDays();

  const warnRaw = parseInt(await getPlatformSetting('billing_warn_days'), 10);
  return {
    success: true,
    quota,
    grace_days: grace,
    // How many days before the end the organisation is warned - the banner reads this.
    warn_days: Number.isFinite(warnRaw) && warnRaw >= 0 ? warnRaw : 7,
    subscription: {
      tenant_id: tenant.id,
      billing_status: tenant.billing_status,
      trial_days: tenant.trial_days,
      trial_ends_at: tenant.trial_ends_at,
      period_start: tenant.period_start,
      period_end: tenant.period_end,
      billing_note: tenant.billing_note,
      // The tenants row carries no billing cycle - it is on the plan - so it is handed in
      // explicitly.
      ...billingState({ ...tenant, plan_cycle: plan?.billing_cycle }, { graceDays: grace }),
      // Metered months, newest first, with the current one marked open.
      ...(isPayg(plan?.billing_cycle)
        ? { usage: (await usageHistory(tenant.id)).usage }
        : {}),
    },
    plan,
    history: events,
  };
}

/** The trial length a newly approved organisation gets by default. */
export async function defaultTrialDays() {
  const raw = await getPlatformSetting('default_trial_days');
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 && n <= 365 ? n : 14;
}

/** Put an organisation on a plan, with a trial. */
export async function assignPlan(tenantId, { planId, trialDays, note, price } = {}, actor = null) {
  const id = Number(tenantId) || 0;
  const [[tenant]] = await masterDb().execute('SELECT * FROM tenants WHERE id = ? LIMIT 1', [id]);
  if (!tenant) throw notFound('Organisation not found.');

  const wanted = Number(planId) || 0;
  if (!wanted) throw badRequest('Choose a plan.');
  const [[plan]] = await masterDb().execute('SELECT * FROM plans WHERE id = ? LIMIT 1', [wanted]);
  if (!plan) throw badRequest('That plan no longer exists.');

  const lifetimePlan = isLifetime(plan.billing_cycle);
  const paygPlan = isPayg(plan.billing_cycle);

  // A lifetime plan takes no trial, and that is not an error worth stopping for.
  // Pay as you go takes no trial either, for a different reason from lifetime.
  const days = (lifetimePlan || paygPlan) ? 0 : (
    trialDays === undefined || trialDays === null || trialDays === ''
      ? await defaultTrialDays()
      : Math.max(0, Math.min(365, parseInt(trialDays, 10) || 0)));

  /*
   * A free trial may come first on ANY plan: the organisation uses Kalpion free for `days`,
   * and the first paid period of this plan starts the day the trial ends (never before), so
   * nobody pays for days they were still evaluating. This used to be refused for paid plans,
   * which forced a two-step dance (Trial plan, then the real plan later) that was easy to
   * forget - and an organisation left on the Trial plan was never asked to pay.
   */
  const pricePaise = parsePrice(price);

  const now = new Date();
  const lifetime = lifetimePlan;
  const cycleDays = lifetime ? null : (CYCLE_DAYS[plan.billing_cycle] || 365);

  let billingStatus;
  let trialEnds = null;
  let periodStart = null;
  let periodEnd = null;

  if (lifetime) {
    // No end date, and 'exempt' rather than 'active'.
    billingStatus = 'exempt';
    periodStart = now;
    periodEnd = null;
  } else if (days > 0) {
    billingStatus = 'trial';
    trialEnds = addDays(now, days);
    // Nothing has been paid yet: the first paid period begins when the trial ends and runs for
    // one cycle from whenever it is paid for (see markPaid). Storing trial end + one cycle here
    // used to hand a free cycle to anybody who paid during the trial.
    periodStart = trialEnds;
    periodEnd = trialEnds;
  } else {
    billingStatus = 'active';
    periodStart = now;
    periodEnd = addDays(now, cycleDays);
  }

  // A price left out of the request keeps whatever this organisation was already charged.
  const newPrice = pricePaise === undefined ? (tenant.price_paise ?? null) : pricePaise;

  await masterDb().execute(
    `UPDATE tenants
        SET plan_id = ?, price_paise = ?, trial_days = ?, trial_ends_at = ?, billing_status = ?,
            period_start = ?, period_end = ?, billing_note = ?
      WHERE id = ?`,
    [
      plan.id, (lifetime ? null : newPrice), days, trialEnds ? sqlDate(trialEnds) : null, billingStatus,
      sqlDate(periodStart), periodEnd ? sqlDate(periodEnd) : null,
      note ? String(note).slice(0, 500) : tenant.billing_note,
      id,
    ]
  );

  // Moving onto a plan clears a hold that was only ever about non-payment: the new terms
  // have just been agreed.
  if (heldForNonPayment(tenant)) {
    await masterDb().execute("UPDATE tenants SET status = 'active', billing_note = ? WHERE id = ?",
      [note ? String(note).slice(0, 500) : null, id]);
    await record(id, 'reinstated', { note: 'New plan assigned' }, actor);
  }

  // The request allowance comes from the plan, and limits are cached for a minute.
  invalidateQuotaCache(id);

  await record(id, tenant.plan_id ? 'plan_changed' : 'plan_assigned', {
    fromPlanId: tenant.plan_id, toPlanId: plan.id,
    fromValue: tenant.plan_id ? `${tenant.trial_days} day trial` : null,
    toValue: [days ? `${days} day trial` : 'no trial',
      newPrice != null && !lifetime ? `Rs ${(newPrice / 100).toLocaleString('en-IN')} per cycle` : null]
      .filter(Boolean).join(', '),
    note,
  }, actor);

  const priceText = !lifetime && newPrice != null
    ? ` Charging Rs ${(newPrice / 100).toLocaleString('en-IN')} ${String(plan.billing_cycle).replace('_', '-')}.`
    : '';
  return {
    success: true,
    message: (paygPlan
      ? `${tenant.name} is on ${plan.name}. Each month is billed for the people who signed in.`
      : lifetime
      ? `${tenant.name} is on ${plan.name}. It never expires and will not be billed again.`
      : (days
        ? `${tenant.name} is on ${plan.name} with a ${days}-day free trial. The first payment is due when the trial ends.`
        : `${tenant.name} is on ${plan.name}, billing from today.`)) + priceText,
  };
}

/** Change what one organisation is charged, without touching its dates. */
export async function setPrice(tenantId, price, actor = null, note = '') {
  const id = Number(tenantId) || 0;
  const [[tenant]] = await masterDb().execute('SELECT * FROM tenants WHERE id = ? LIMIT 1', [id]);
  if (!tenant) throw notFound('Organisation not found.');
  if (!tenant.plan_id) throw badRequest('Put this organisation on a plan first.');
  const [[plan]] = await masterDb().execute('SELECT * FROM plans WHERE id = ? LIMIT 1', [tenant.plan_id]);
  if (isLifetime(plan?.billing_cycle)) {
    throw badRequest(`${tenant.name} is on a lifetime plan - there is nothing to charge.`);
  }
  const paise = parsePrice(price ?? '');
  const before = tenant.price_paise == null ? Number(plan.amount_paise) : Number(tenant.price_paise);
  await masterDb().execute('UPDATE tenants SET price_paise = ? WHERE id = ?', [paise, id]);
  const after = paise == null ? Number(plan.amount_paise) : paise;
  await record(id, 'price_changed', {
    toPlanId: tenant.plan_id,
    fromValue: `Rs ${(before / 100).toLocaleString('en-IN')}`,
    toValue: paise == null ? `plan price (Rs ${(after / 100).toLocaleString('en-IN')})` : `Rs ${(after / 100).toLocaleString('en-IN')}`,
    note,
  }, actor);
  return {
    success: true,
    message: paise == null
      ? `${tenant.name} now pays the plan price, Rs ${(after / 100).toLocaleString('en-IN')}.`
      : `${tenant.name} will be charged Rs ${(after / 100).toLocaleString('en-IN')} per ${plan.billing_cycle.replace('_', '-')} cycle.`,
  };
}

/** Lengthen or shorten the free evaluation. */
export async function setTrialDays(tenantId, days, actor = null, note = '') {
  const id = Number(tenantId) || 0;
  const [[tenant]] = await masterDb().execute('SELECT * FROM tenants WHERE id = ? LIMIT 1', [id]);
  if (!tenant) throw notFound('Organisation not found.');

  // Checked BEFORE clamping: Math.max(0, NaN) is NaN, so the old order let "abc" through as
  // a NaN trial length that MariaDB then refused with an unhelpful error.
  const parsed = parseInt(days, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 365) {
    throw badRequest('Enter a number of days between 0 and 365.');
  }
  const n = parsed;

  const before = daysUntil(tenant.trial_ends_at);
  const trialEnds = n > 0 ? addDays(new Date(), n) : null;

  // Push the paid period out to start when the new trial ends, so extending a trial does not
  // leave the organisation billed for days it did not use. With no plan yet there is no paid
  // period at all: it used to be given a made-up 365-day one, so an organisation whose trial
  // ended before anybody chose a plan read as "Paid - 300 days left" without paying anything.
  let cycleDays = null;
  if (tenant.plan_id) {
    const [[plan]] = await masterDb().execute(
      'SELECT billing_cycle FROM plans WHERE id = ? LIMIT 1', [tenant.plan_id]
    );
    // Same trap as markPaid: a trial window on a plan that never ends would give the
    // organisation its first expiry date.
    if (isLifetime(plan?.billing_cycle)) {
      throw badRequest(`${tenant.name} is on a lifetime plan, which never expires - a trial period would only give it an end date.`);
    }
    cycleDays = CYCLE_DAYS[plan?.billing_cycle] || 365;
  }

  let periodStart = tenant.period_start;
  let periodEnd = tenant.period_end;
  let status = tenant.billing_status;
  if (trialEnds) {
    status = 'trial';
    // As in assignPlan: no paid period exists until it is paid for.
    periodStart = cycleDays ? sqlDate(trialEnds) : null;
    periodEnd = cycleDays ? sqlDate(trialEnds) : null;
  } else if (tenant.billing_status === 'trial') {
    /*
     * Ending a trial early. The paid period was scheduled to begin when the trial ended, so
     * it is brought forward to begin today - leaving it in the future handed the organisation
     * the unused trial days on top of a full paid period. Without a plan there is nothing to
     * be billed for yet, so the organisation simply has no running period.
     */
    status = 'active';
    const now = new Date();
    periodStart = cycleDays ? sqlDate(now) : null;
    periodEnd = cycleDays ? sqlDate(addDays(now, cycleDays)) : null;
  }

  await masterDb().execute(
    `UPDATE tenants SET trial_days = ?, trial_ends_at = ?, billing_status = ?,
            period_start = ?, period_end = ?
      WHERE id = ?`,
    [n, trialEnds ? sqlDate(trialEnds) : null, status, periodStart, periodEnd, id]
  );

  // A fresh trial lifts a hold that was only about non-payment.
  if (trialEnds && heldForNonPayment(tenant)) {
    await masterDb().execute("UPDATE tenants SET status = 'active', billing_note = NULL WHERE id = ?", [id]);
    await record(id, 'reinstated', { note: 'Free trial granted' }, actor);
  }

  await record(id, (before ?? 0) <= n ? 'trial_extended' : 'trial_shortened', {
    fromValue: before === null ? 'no trial' : `${before} day(s) left`,
    toValue: n ? `${n} day(s) from today` : 'no trial',
    note,
  }, actor);

  return {
    success: true,
    message: n
      ? `Trial set to ${n} day(s) from today.`
      : 'Trial removed - billing starts now.',
  };
}

/** Record that an organisation has paid for the next period. */
export async function markPaid(tenantId, { periods = 1, note = '', amountRupees, recordPayment = true } = {}, actor = null) {
  const id = Number(tenantId) || 0;
  const [[tenant]] = await masterDb().execute('SELECT * FROM tenants WHERE id = ? LIMIT 1', [id]);
  if (!tenant) throw notFound('Organisation not found.');
  if (!tenant.plan_id) throw badRequest('Put this organisation on a plan first.');

  const [[plan]] = await masterDb().execute('SELECT * FROM plans WHERE id = ? LIMIT 1', [tenant.plan_id]);
  // A lifetime plan has nothing to extend, and quietly extending it is worse than refusing:
  // CYCLE_DAYS.lifetime is null, so the `|| 365` below would have turned a perpetual
  // organisation into a yearly one and handed it an expiry date a year out - visible to
  // nobody until the sweep suspended them.
  if (isLifetime(plan?.billing_cycle)) {
    throw badRequest(`${tenant.name} is on a lifetime plan. There is nothing to renew.`);
  }
  // Pay as you go is settled per month against a metered figure, so "extend by N periods" is
  // the wrong shape of action: it would move the period end without anybody having decided
  // what was owed.
  if (isPayg(plan?.billing_cycle)) {
    throw badRequest(
      `${tenant.name} is on pay as you go - a month is settled against its metered `
      + 'usage, not extended by a fixed period. Close the month from the usage view.'
    );
  }
  const cycleDays = CYCLE_DAYS[plan?.billing_cycle] || 365;
  const n = Math.max(1, Math.min(12, parseInt(periods, 10) || 1));

  // Extend from whichever is later: the current period end, or today. Extending from a
  // lapsed end date would sell them days that have already gone by.
  // Paid during a free trial, the period starts when the trial ends - the trial days are
  // still theirs, and they are not charged for them.
  const asDate = (v) => (v ? new Date(`${String(v).replace(' ', 'T')}${/Z|[+-]\d\d:?\d\d$/.test(String(v)) ? '' : 'Z'}`) : null);
  const now = new Date();
  const trialEnd = tenant.billing_status === 'trial' ? asDate(tenant.trial_ends_at) : null;
  const paidTo = tenant.billing_status === 'trial' ? null : asDate(tenant.period_end);
  const from = [trialEnd, paidTo].filter((d) => d && d > now).sort((a, b) => b - a)[0] || now;
  const until = addDays(from, cycleDays * n);

  await masterDb().execute(
    `UPDATE tenants
        SET billing_status = 'active', period_start = ?, period_end = ?, trial_ends_at = NULL
      WHERE id = ?`,
    [sqlDate(from), sqlDate(until), id]
  );

  // Paying reinstates an organisation that was held for non-payment - but not one an
  // operator suspended for some other reason, which is why the note is checked rather than
  // the status alone.
  if (heldForNonPayment(tenant)) {
    await masterDb().execute("UPDATE tenants SET status = 'active', billing_note = NULL WHERE id = ?", [id]);
    await record(id, 'reinstated', { note: 'Payment received' }, actor);
  }

  /*
   * A payment recorded by hand (cheque, bank transfer) is written to payment_attempts like an
   * online one, with the amount, so revenue and the organisation's own payment history count
   * it. Razorpay writes its own row first and calls this with recordPayment: false.
   */
  let paidPaise = null;
  if (recordPayment) {
    const eff = effectivePlan(plan, tenant);
    const listedPaise = Math.round((Number(eff?.total_rupees) || 0) * 100) * n;
    const given = parsePrice(amountRupees);
    paidPaise = given == null ? listedPaise : given;
    const rate = Number(plan?.gst_percent) || 0;
    // GST portion of what was received, in the same way the plan treats its price.
    const gstPaise = rate > 0 ? Math.round(paidPaise - paidPaise / (1 + rate / 100)) : 0;
    try {
      await masterDb().execute(
        `INSERT INTO payment_attempts
           (tenant_id, plan_id, order_ref, amount_paise, gst_paise, currency, periods, status,
            actor_email, actor_name, note, paid_at)
         VALUES (?,?,?,?,?, 'INR', ?, 'paid', ?, ?, ?, NOW())`,
        [id, tenant.plan_id, `MANUAL-${id}-${Date.now()}`, paidPaise, gstPaise, n,
          actor?.email || null, actor?.name ? String(actor.name).slice(0, 120) : null,
          `Recorded by IFQM${note ? `: ${String(note).slice(0, 450)}` : ''}`]
      );
    } catch (e) {
      logger.warn(`billing: manual payment row for tenant ${id} not written`, e.message);
    }
  }

  await record(id, 'marked_paid', {
    toPlanId: tenant.plan_id,
    toValue: `paid to ${sqlDate(until).slice(0, 10)}${paidPaise != null ? ` (Rs ${(paidPaise / 100).toLocaleString('en-IN')})` : ''}`,
    note,
  }, actor);

  return { success: true, message: `Paid up to ${until.toLocaleDateString('en-IN')}.` };
}

/** Find organisations whose time is up and put them on hold. */
export async function sweepLapsed({ dryRun = false } = {}) {
  const enforce = String(await getPlatformSetting('billing_enforce')) === '1';
  const grace = await graceDays();
  const reminderHours = parseInt(await getPlatformSetting('billing_reminder_hours'), 10) || 20;

  const [rows] = await masterDb().query(
    `SELECT id, name, slug, status, billing_status, trial_ends_at, period_end,
            billing_note, last_reminder_at
       FROM tenants
      WHERE billing_status IN ('trial','active','past_due')`
  );

  let lapsed = 0;
  let held = 0;
  let reminded = 0;
  for (const t of rows) {
    const state = billingState(t, { graceDays: grace });

    // Inside the grace window: still working, but chase it.
    if (state.in_grace) {
      const hoursSince = t.last_reminder_at
        ? (Date.now() - new Date(t.last_reminder_at).getTime()) / 3600000
        : Infinity;
      if (!dryRun && hoursSince >= reminderHours) {
        await sendOverdueReminder(t, state);
        await masterDb().execute(
          'UPDATE tenants SET last_reminder_at = NOW(), billing_status = ? WHERE id = ?',
          ['past_due', t.id]
        );
        reminded += 1;
      } else if (dryRun && hoursSince >= reminderHours) {
        reminded += 1;
      }
      continue;
    }

    if (!state.blocked) continue;
    lapsed += 1;
    if (dryRun) continue;

    await masterDb().execute(
      "UPDATE tenants SET billing_status = 'expired' WHERE id = ?", [t.id]
    );
    await record(t.id, 'lapsed', {
      fromValue: t.billing_status,
      toValue: 'expired',
      note: `Ended ${state.ends_at ? sqlDate(state.ends_at).slice(0, 10) : 'unknown'}`,
    });

    // Suspending is the part that locks people out, so it is the part that is gated.
    if (enforce && t.status === 'active') {
      await masterDb().execute(
        "UPDATE tenants SET status = 'suspended', billing_note = ? WHERE id = ?",
        ['On hold for non-payment. Reinstated automatically once payment is recorded.', t.id]
      );
      await record(t.id, 'put_on_hold', {
        note: `Automatic: ${grace} day grace period expired`,
      });
      await sendHeldNotice(t);
      held += 1;
    }
  }

  return {
    success: true, checked: rows.length, lapsed, held, reminded,
    grace_days: grace, enforced: enforce, dry_run: !!dryRun,
  };
}

/** Who to chase at an organisation - its administrators. */
async function orgAdmins(tenant) {
  try {
    const { getTenantPool } = await import('../database/tenant.js');
    /*
     * The callers hand in a narrow row (id, name, slug...) without db_name, and a pool opened
     * on an undefined database fails every query with "No database selected" - which the
     * catch below turned into "no administrators". So every overdue reminder, hold notice and
     * invoice silently reached nobody. The full row is fetched when it is missing.
     */
    let row = tenant;
    if (!row?.db_name) {
      const [[full]] = await masterDb().execute('SELECT * FROM tenants WHERE id = ? LIMIT 1', [Number(tenant?.id) || 0]);
      if (!full) return [];
      row = full;
    }
    const db = getTenantPool(row);
    const [rows] = await db.query(
      "SELECT name, email FROM users WHERE role IN ('admin','super_admin') AND status='active' AND email <> ''"
    );
    return rows;
  } catch {
    return [];
  }
}

/** "Your payment is overdue - please pay to keep using the platform.". */
async function sendOverdueReminder(tenant, state) {
  const admins = await orgAdmins(tenant);
  if (!admins.length) return;
  const { sendZeptoMail, mailConfig } = await import('./zeptoMailService.js');
  const cfg = await mailConfig();
  if (!cfg.zepto_enabled) {
    logger.warn(`billing: ${tenant.slug} is overdue but no platform mail provider is configured`);
    return;
  }
  const left = state.grace_days_left;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
  <p>Hello,</p>
  <p>The subscription for <b>${String(tenant.name).replace(/[<>&]/g, '')}</b> on the IFQM
  Kalpion is <b>overdue</b>.</p>
  <p>Please make the payment within <b>${left} day(s)</b>. After that the organisation will be
  placed on hold, and nobody in your team will be able to sign in until payment is received.</p>
  <p>You can pay from <b>Settings &rarr; Billing</b> inside the application.</p>
  <p style="color:#666;font-size:13px">If you have already paid, no action is needed -
  this notice stops once the payment is recorded.</p>
</div>`;
  for (const a of admins) {
    await sendZeptoMail({
      to: a.email, toName: a.name, cfg,
      subject: `Payment overdue - ${tenant.name} - ${left} day(s) remaining`,
      html,
    }).catch(() => {});
  }
  logger.info(`billing: overdue reminder sent to ${admins.length} admin(s) at ${tenant.slug}`);
}

/** The organisation has just been put on hold. Tell its administrators why. */
async function sendHeldNotice(tenant) {
  const admins = await orgAdmins(tenant);
  if (!admins.length) return;
  const { sendZeptoMail, mailConfig } = await import('./zeptoMailService.js');
  const cfg = await mailConfig();
  if (!cfg.zepto_enabled) return;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
  <p>Hello,</p>
  <p><b>${String(tenant.name).replace(/[<>&]/g, '')}</b> has been placed on hold because the
  subscription payment was not received within the grace period.</p>
  <p>Nobody in the organisation can sign in until the payment is made. Everything -
  ideas, history, points and files - is retained and returns the moment it is.</p>
  <p>To restore access, contact IFQM or complete the payment using the link in this message
  thread.</p>
</div>`;
  for (const a of admins) {
    await sendZeptoMail({
      to: a.email, toName: a.name, cfg,
      subject: `${tenant.name} is on hold - payment required`,
      html,
    }).catch(() => {});
  }
}

/** Where "Pay Monthly Invoice Now" should actually take somebody. */
function billingUrl() {
  const base = String(config.frontendBaseUrl || '').replace(/\/+$/, '');
  return base ? `${base}/billing` : '/billing';
}

/** Organisations that owe money for a recurring plan, with what each one is charged. */
async function payingOrganisations() {
  const [rows] = await masterDb().query(
    `SELECT t.*, p.name AS plan_name, p.code AS plan_code, p.tier AS plan_tier,
            p.amount_paise AS plan_amount_paise, p.billing_cycle, p.gst_percent, p.gst_mode,
            p.max_users
       FROM tenants t
       JOIN plans p ON p.id = t.plan_id
      WHERE t.status <> 'deleted'`
  );
  return rows.map((t) => {
    const plan = effectivePlan({
      id: t.plan_id, name: t.plan_name, code: t.plan_code, tier: t.plan_tier,
      amount_paise: t.plan_amount_paise, billing_cycle: t.billing_cycle,
      gst_percent: t.gst_percent, gst_mode: t.gst_mode, max_users: t.max_users,
    }, t);
    return { tenant: t, plan };
  });
}

/** Put a notice in the bell of every administrator of one organisation. */
async function notifyAdminsInApp(tenant, title, message) {
  try {
    const { getTenantPool } = await import('../database/tenant.js');
    const { addNotification } = await import('./coreHelpers.js');
    const db = getTenantPool(tenant);
    const [urows] = await db.query("SELECT id FROM users WHERE role IN ('admin','super_admin') AND status = 'active'");
    for (const u of urows) await addNotification(db, u.id, title, message);
    return urows.length;
  } catch (e) {
    logger.warn(`billing: in-app notice for ${tenant.slug} failed`, e.message);
    return 0;
  }
}

const esc = (v) => String(v ?? '').replace(/[<>&"]/g, '');
const rupeeText = (rupees) => `Rs ${Number(rupees || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/*
 * "Your payment is due" - to every organisation that pays a recurring plan and has money to
 * pay. It used to go to every organisation with a plan, lifetime founding members and
 * organisations still on a free trial included, always said "Monthly" whatever the cycle,
 * and showed Rs 0 because it read a column (plans.total_rupees) that does not exist.
 */
export async function sendMonthlyInvoices() {
  const { sendZeptoMail, mailConfig } = await import('./zeptoMailService.js');
  const cfg = await mailConfig();
  const grace = await graceDays();
  let count = 0;
  let skipped = 0;

  for (const { tenant: t, plan } of await payingOrganisations()) {
    const state = billingState({ ...t, plan_cycle: plan.billing_cycle }, { graceDays: grace });
    const owes = !plan.is_lifetime && !plan.is_payg && Number(plan.total_rupees) > 0
      && t.status !== 'deleted' && ['active', 'past_due', 'expired'].includes(state.state);
    if (!owes) { skipped += 1; continue; }

    const amount = rupeeText(plan.total_rupees);
    const due = state.ends_at ? new Date(state.ends_at).toLocaleDateString('en-IN') : 'now';
    const admins = await orgAdmins(t);

    const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
  <p>Hello,</p>
  <p>This is the subscription payment notice for <b>${esc(t.name)}</b> on Kalpion.</p>
  <p><b>Plan:</b> ${esc(plan.name)} (${esc(plan.cycle_label)})<br>
  <b>Amount:</b> ${amount}${Number(plan.gst_rupees) > 0 ? ` (includes GST ${rupeeText(plan.gst_rupees)})` : ''}<br>
  <b>Due:</b> ${esc(due)}</p>
  <p>You can pay from <b>Billing</b> inside Kalpion.</p>
  <p style="margin-top:16px"><a href="${billingUrl()}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Open Billing</a></p>
</div>`;

    if (cfg.zepto_enabled) {
      for (const a of admins) {
        await sendZeptoMail({
          to: a.email, toName: a.name, cfg,
          subject: `Kalpion subscription - ${amount} due ${due} - ${t.name}`,
          html,
        }).catch(() => {});
      }
    }
    await notifyAdminsInApp(t, 'Subscription payment due',
      `Your ${plan.cycle_label.toLowerCase()} subscription (${plan.name}, ${amount}) is due ${due}. Pay under Billing.`);
    count += 1;
  }

  return {
    success: true, count, skipped,
    message: `Payment notices sent to ${count} organisation(s). ${skipped} skipped (free trial, lifetime, pay-as-you-go or nothing to charge).`,
  };
}

/*
 * The 7-day warning, applied to every organisation - those that exist today and every one
 * created later, because it runs over the tenants table rather than anything set per
 * organisation. Each administrator gets one notice in the bell (and one email if platform
 * mail is configured) per trial or paid period, the first time that period enters its
 * last `warn_days` days. The banner on every page says the same thing until it is renewed.
 */
export async function sendRenewalReminders({ dryRun = false } = {}) {
  const warnRaw = parseInt(await getPlatformSetting('billing_warn_days'), 10);
  const warn = Number.isFinite(warnRaw) && warnRaw >= 0 ? warnRaw : 7;
  const grace = await graceDays();
  const [rows] = await masterDb().query(
    `SELECT t.*, p.billing_cycle AS plan_cycle, p.name AS plan_name
       FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
      WHERE t.status = 'active' AND t.billing_status IN ('trial','active')`
  );
  let sent = 0;
  for (const t of rows) {
    const state = billingState(t, { graceDays: grace });
    if (state.days_left == null || state.days_left < 0 || state.days_left > warn || !state.ends_at) continue;
    // One reminder per period: the period's end date is the key.
    const key = `ends ${sqlDate(state.ends_at).slice(0, 10)}`;
    const [[done]] = await masterDb().execute(
      "SELECT id FROM tenant_billing_events WHERE tenant_id = ? AND event = 'renewal_reminder' AND to_value = ? LIMIT 1",
      [t.id, key]
    );
    if (done) continue;
    sent += 1;
    if (dryRun) continue;

    const trial = state.state === 'trial';
    const when = new Date(state.ends_at).toLocaleDateString('en-IN');
    const what = trial ? 'free trial' : 'subscription';
    await notifyAdminsInApp(t,
      trial ? 'Free trial ending soon' : 'Subscription ending soon',
      `Your Kalpion ${what} ends in ${state.days_left} day(s), on ${when}. Open Billing to renew and keep access running.`);
    try {
      const { sendZeptoMail, mailConfig } = await import('./zeptoMailService.js');
      const cfg = await mailConfig();
      if (cfg.zepto_enabled) {
        for (const a of await orgAdmins(t)) {
          await sendZeptoMail({
            to: a.email, toName: a.name, cfg,
            subject: `Your Kalpion ${what} ends in ${state.days_left} day(s) - ${t.name}`,
            html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
  <p>Hello,</p>
  <p>The Kalpion ${what} for <b>${esc(t.name)}</b> ends on <b>${esc(when)}</b> (${state.days_left} day(s) from now).</p>
  <p>Please renew from <b>Billing</b> inside Kalpion so your team keeps access.</p>
  <p style="margin-top:16px"><a href="${billingUrl()}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Open Billing</a></p>
</div>`,
          }).catch(() => {});
        }
      }
    } catch (e) {
      logger.warn(`billing: renewal email for ${t.slug} failed`, e.message);
    }
    await record(t.id, 'renewal_reminder', { toValue: key, note: `${state.days_left} day(s) left` });
  }
  return { success: true, reminded: sent, warn_days: warn, dry_run: !!dryRun };
}

export default {
  billingState, subscriptionFor, assignPlan, setTrialDays, markPaid, setPrice, effectivePlan,
  sweepLapsed, billingOverview, graceDays, updateGateway, defaultTrialDays, daysUntil, sendMonthlyInvoices,
  sendRenewalReminders,
};
