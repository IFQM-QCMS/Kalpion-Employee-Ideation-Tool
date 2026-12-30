import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { platformApi } from '../services/api';
import { fmtDate } from '../utils/helpers';
import InfoDot from '../components/InfoDot';
import Pager, { usePager } from '../components/Pager';
import { PageHeader } from '../components/UI';

/*
 * Platform Payments - every organisation's plan and payment state.
 *
 * Simplified: the summary used to be ten figures in two rows, two of which cut across the
 * others, plus three bare buttons ("Send invoices", "Preview sweep", "Run sweep") with no
 * explanation. Now: four figures that answer "how is the business doing", one "needs your
 * attention" list that says what to do about each organisation, a plain table, and the
 * maintenance tools tucked into a section that explains what each one does. Managing one
 * organisation is a window with three clearly separated jobs.
 */

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const FILTERS = [
  ['all', 'msgb.f_all'],
  ['attention', 'pb.f_attention'],
  ['paying', 'msgb.f_paying'],
  ['trial', 'msgb.f_trial'],
  ['lapsed', 'msgb.f_lapsed'],
  ['no_plan', 'msgb.f_no_plan'],
];

/** How a billing state should read at a glance, and in what colour. */
function stateBadge(o, t) {
  const b = o.billing;
  if (o.status === 'suspended') return { label: t('msgb.s_on_hold'), cls: 'pill-bad' };
  if (b.state === 'exempt') return { label: t('msgb.s_exempt'), cls: 'pill-info' };
  if (b.blocked) return { label: t('msgb.s_lapsed'), cls: 'pill-bad' };
  if (b.in_grace) return { label: t('pb.s_grace', { n: b.grace_days_left ?? '-' }), cls: 'pill-bad' };
  if (b.expiring_soon) return { label: t('msgb.s_expiring', { n: b.days_left }), cls: 'pill-warn' };
  const noDate = b.days_left === null || b.days_left === undefined;
  if (b.state === 'trial') {
    const label = noDate ? b.label : t('msgb.s_trial', { n: b.days_left });
    return { label: b.trial_unusual ? `${label} !` : label, cls: 'pill-info' };
  }
  if (b.state === 'active') return { label: noDate ? b.label : t('msgb.s_paying', { n: b.days_left }), cls: 'pill-ok' };
  return { label: b.label, cls: 'pill-info' };
}

/** What, if anything, the operator should do about this organisation - in words. */
function attentionFor(o, t) {
  const b = o.billing;
  if (!o.plan && b.state !== 'exempt') return { why: t('pb.a_no_plan'), act: 'plan' };
  if (o.status === 'suspended' || b.blocked) return { why: t('pb.a_lapsed'), act: 'paid' };
  if (b.in_grace) return { why: t('pb.a_grace', { n: b.grace_days_left ?? '-' }), act: 'paid' };
  if (b.expiring_soon) return { why: b.state === 'trial' ? t('pb.a_trial_ending', { n: b.days_left }) : t('pb.a_renewal', { n: b.days_left }), act: b.state === 'trial' ? 'trial' : 'paid' };
  return null;
}

function Tile({ label, value, hint, tone }) {
  return (
    <div className={`card bill-fact pb-tile ${tone ? 'pb-' + tone : ''}`}>
      <div className="bill-fact-label">{label}</div>
      <div className="bill-fact-value">{value}</div>
      {hint && <div className="bill-fact-sub">{hint}</div>}
    </div>
  );
}

export default function PlatformBillingPage() {
  const { t } = useLang();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [plans, setPlans] = useState([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);   // { org, tab }
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [ov, pl] = await Promise.allSettled([
      platformApi.billingOverview(),
      platformApi.plans({ include_inactive: 0 }),
    ]);
    // allSettled, not all: a failure loading the plan catalogue must not leave the whole page
    // blank.
    if (ov.status === 'fulfilled') setData(ov.value.data);
    else showToast(ov.reason?.response?.data?.error || t('msg.fail_load'), 'danger');
    if (pl.status === 'fulfilled') setPlans(pl.value.data.plans || []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const attention = useMemo(() => (data?.organisations || [])
    .map((o) => ({ o, a: attentionFor(o, t) })).filter((x) => x.a), [data, t]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.organisations.filter((o) => {
      if (q && !(`${o.name} ${o.slug}`.toLowerCase().includes(q))) return false;
      const b = o.billing;
      if (filter === 'attention') return !!attentionFor(o, t);
      if (filter === 'no_plan') return !o.plan;
      if (filter === 'lapsed') return b.blocked || o.status === 'suspended';
      if (filter === 'trial') return b.state === 'trial';
      if (filter === 'paying') return b.state === 'active';
      return true;
    });
  }, [data, filter, search, t]);

  const countFor = (key) => {
    if (!data) return 0;
    const s = data.summary;
    return { all: s.organisations, attention: attention.length, paying: s.paying, trial: s.on_trial, lapsed: s.lapsed, no_plan: s.no_plan }[key];
  };

  // Twenty organisations to a page.
  const pager = usePager(rows);
  useEffect(() => { pager.reset(); /* eslint-disable-next-line */ }, [filter, search]);

  async function sweep(dryRun) {
    setBusy(true);
    try {
      const r = await platformApi.sweepBilling(dryRun);
      const d = r.data;
      showToast(dryRun
        ? t('msgb.sweep_dry', { checked: d.checked, lapsed: d.lapsed, held: d.held })
        : t('msgb.sweep_done', { lapsed: d.lapsed, held: d.held }), 'success');
      if (!dryRun) await load();
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  async function sendReminders() {
    setBusy(true);
    try {
      const r = await platformApi.sendRenewalReminders(false);
      showToast(t('pb.reminders_sent', { n: r.data.reminded }), 'success');
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  async function triggerMonthlyInvoices() {
    if (!confirm(t('pb.invoices_confirm'))) return;
    setBusy(true);
    try {
      const r = await platformApi.sendMonthlyInvoices();
      showToast(r.data.message || t('pb.invoices_sent'), 'success');
      await load();
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  if (!data) return <div className="empty-state"><div className="spinner"></div></div>;
  const s = data.summary;

  return (
    <>
      <PageHeader title={t('msgb.title')} subtitle={t('pb.sub')} />

      <div className="bill-facts">
        <Tile label={t('pb.t_paying')} value={s.paying} hint={t('pb.t_of_orgs', { n: s.organisations })} tone="ok" />
        <Tile label={t('pb.t_trial')} value={s.on_trial} hint={t('pb.t_pipeline', { amount: money(s.trial_pipeline_paise / 100) })} />
        <Tile label={t('pb.t_attention')} value={attention.length} hint={attention.length ? t('pb.t_attention_hint') : t('pb.t_all_good')} tone={attention.length ? 'warn' : 'ok'} />
        <Tile label={t('pb.t_recurring')} value={money(s.recurring_paise / 100)} hint={t('msgb.st_recurring_hint')} />
      </div>

      {!s.enforce && <div className="alert alert-info" style={{ fontSize: 12.5 }}>{t('msgb.enforce_off')}</div>}

      {attention.length > 0 && (
        <div className="card">
          <div className="card-title">{t('pb.attention_title')}</div>
          <div className="pb-attention">
            {attention.slice(0, 8).map(({ o, a }) => (
              <div key={o.id} className="pb-attention-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{o.name}</b>
                  <span style={{ color: 'var(--text-muted)', fontSize: 12.5 }}> - {a.why}</span>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => setEditing({ org: o, tab: a.act })}>
                  {a.act === 'plan' ? t('pb.do_plan') : a.act === 'trial' ? t('pb.do_trial') : t('pb.do_paid')}
                </button>
              </div>
            ))}
            {attention.length > 8 && (
              <button className="btn btn-ghost btn-sm" onClick={() => setFilter('attention')}>{t('pb.see_all', { n: attention.length })}</button>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '4px 0 12px' }}>
        <div className="tabs-inline" role="tablist" style={{ flex: '1 1 auto' }}>
          {FILTERS.map(([key, label]) => (
            <button type="button" role="tab" aria-selected={filter === key} key={key}
              className={`tab-pill ${filter === key ? 'active' : ''}`} onClick={() => setFilter(key)}>
              {t(label)} ({countFor(key) ?? 0})
            </button>
          ))}
        </div>
        <input className="form-control" style={{ maxWidth: 220 }} value={search}
          placeholder={t('msgb.search')} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="card">
        {rows.length === 0 ? (
          <div className="empty-state">{t('msgb.none')}</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ minWidth: 820 }}>
              <thead>
                <tr>
                  <th>{t('msgb.c_org')}</th>
                  <th>{t('msgb.c_plan')}</th>
                  <th style={{ textAlign: 'right' }}>{t('msgb.c_amount')}</th>
                  <th>{t('msgb.c_state')}</th>
                  <th>{t('msgb.c_until')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pager.slice.map((o) => {
                  const badge = stateBadge(o, t);
                  const until = o.billing.ends_at || o.billing.trial_ends_at || o.billing.period_end;
                  return (
                    <tr key={o.id}>
                      <td>
                        <button className="btn-link" onClick={() => navigate(`/platform/tenants/${o.id}`)}
                          style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--primary)', fontWeight: 600, textAlign: 'left' }}>
                          {o.name}
                        </button>
                        <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{o.slug}</div>
                      </td>
                      <td>
                        {o.plan ? (<>{o.plan.name}<div style={{ fontSize: 11, color: 'var(--subtle)' }}>{o.plan.cycle_label}</div></>)
                          : <span style={{ color: 'var(--danger)', fontWeight: 600 }}>{t('msgb.no_plan')}</span>}
                      </td>
                      <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                        {o.plan ? (o.plan.is_lifetime ? '-' : money(o.plan.total_rupees)) : '-'}
                        {o.plan?.custom_price && (
                          <div style={{ fontSize: 11, color: 'var(--subtle)' }} title={t('pb.list_price', { amount: money(o.plan.list_amount_rupees) })}>
                            {t('pb.custom_price')}
                          </div>
                        )}
                      </td>
                      <td><span className={`pill ${badge.cls}`}>{badge.label}</span></td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{until ? fmtDate(until) : '-'}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="btn btn-outline btn-sm" onClick={() => setEditing({ org: o, tab: o.plan ? 'paid' : 'plan' })}>
                          {t('msgb.manage')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager {...pager} noun="organisations" />
          </div>
        )}
      </div>

      {/* Maintenance tools, explained. These run on their own schedule; the buttons are for doing it now. */}
      <details className="card pb-tools">
        <summary>{t('pb.tools_title')}</summary>
        <div className="pb-tool">
          <div><b>{t('pb.tool_invoices')}</b><div className="pb-tool-hint">{t('pb.tool_invoices_hint')}</div></div>
          <button className="btn btn-outline btn-sm" disabled={busy} onClick={triggerMonthlyInvoices}>{t('msgb.send_invoices')}</button>
        </div>
        <div className="pb-tool">
          <div><b>{t('pb.tool_reminders')}</b><div className="pb-tool-hint">{t('pb.tool_reminders_hint', { n: s.warn_days })}</div></div>
          <button className="btn btn-outline btn-sm" disabled={busy} onClick={sendReminders}>{t('pb.tool_reminders_btn')}</button>
        </div>
        <div className="pb-tool">
          <div><b>{t('pb.tool_sweep')}</b><div className="pb-tool-hint">{t('pb.tool_sweep_hint')}</div></div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => sweep(true)}>{t('msgb.sweep_preview')}</button>
            <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => sweep(false)}>{t('msgb.sweep_run')}</button>
          </div>
        </div>
      </details>

      {editing && (
        <TermsModal
          org={editing.org}
          initialTab={editing.tab}
          plans={plans}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await load(); }}
        />
      )}
    </>
  );
}

/** The Razorpay merchant account. */
export function GatewayPanel() {
  const { t } = useLang();
  const { showToast } = useToast();
  const [g, setG] = useState(null);
  const [open, setOpen] = useState(false);
  const [keyId, setKeyId] = useState('');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await platformApi.gateway();
      setG(r.data);
      setKeyId(r.data.key_id || '');
      setName(r.data.business_name || '');
      setSecret('');
      // An incomplete gateway is announced as a notice in the corner rather than as a red block
      // wedged into the card.
      if (Array.isArray(r.data?.missing) && r.data.missing.length) {
        showToast(`${t('msgb.incomplete')} ${r.data.missing.join(' · ')}`, 'warning');
      }
    } catch { /* the page still works without it */ }
    /* eslint-disable-next-line */
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!g) return null;

  const status = !g.enabled ? { label: t('msgb.g_off'), cls: 'badge-draft' }
    : g.missing.length ? { label: t('msgb.st_incomplete'), cls: 'badge-rejected' }
      : { label: t('msgb.g_live', { mode: g.mode }), cls: g.mode === 'live' ? 'badge-approved' : 'badge-review' };

  async function save(enabled) {
    setBusy(true);
    try {
      const body = { key_id: keyId.trim(), business_name: name.trim(), enabled };
      if (secret.trim()) body.key_secret = secret.trim();
      const r = await platformApi.updateGateway(body);
      setG(r.data); setSecret('');
      showToast(t('msgb.g_saved'), 'success');
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  async function test() {
    setBusy(true);
    try {
      const r = await platformApi.testGateway();
      showToast(r.data.detail, r.data.ok ? 'success' : 'danger');
      await load();
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--heading)' }}>{t('msgb.g_title')}</span>
        <span className={`badge ${status.cls}`}>{status.label}</span>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={() => setOpen((v) => !v)}>
          {open ? t('msgb.g_hide') : t('msgb.g_configure')}
        </button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--subtle)', marginTop: 6, lineHeight: 1.6 }}>
        {g.enabled && !g.missing.length ? t('msgb.g_on_hint') : t('msgb.g_off_hint')}
      </div>

      {open && (
        <div style={{ marginTop: 16, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
          <div className="form-row">
            <div className="form-group">
              <label>{t('msgb.g_key_id')}</label>
              <input className="form-control" value={keyId} placeholder="rzp_test_xxxxxxxxxxxx"
                onChange={(e) => setKeyId(e.target.value)} />
              <div style={{ fontSize: 11.5, color: 'var(--subtle)', marginTop: 5, lineHeight: 1.5 }}>
                {t('msgb.g_key_id_hint')}
              </div>
            </div>
            <div className="form-group">
              <label>{t('msgb.g_secret')}</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="form-control" type={showSecret ? 'text' : 'password'}
                  value={secret} autoComplete="new-password"
                  placeholder={g.key_secret_set ? '••••••••••••' : t('msgb.g_secret_ph')}
                  onChange={(e) => setSecret(e.target.value)} />
                <button type="button" className="btn" style={{ flex: '0 0 auto' }}
                  onClick={() => setShowSecret((v) => !v)}>{showSecret ? 'Hide' : 'Show'}</button>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--subtle)', marginTop: 5, lineHeight: 1.5 }}>
                {g.key_secret_set ? t('msgb.g_secret_stored') : t('msgb.g_secret_none')}
              </div>
            </div>
          </div>

          <div className="form-group">
            <label>{t('msgb.g_business')}</label>
            <input className="form-control" style={{ maxWidth: 320 }} value={name}
              onChange={(e) => setName(e.target.value)} />
            <div style={{ fontSize: 11.5, color: 'var(--subtle)', marginTop: 5 }}>
              {t('msgb.g_business_hint')}
            </div>
          </div>


          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" disabled={busy} onClick={() => save(g.enabled)}>
              {t('msgb.g_save')}
            </button>
            <button className="btn" disabled={busy} onClick={test}>{t('msgb.g_test')}</button>
            <button className="btn" disabled={busy} onClick={() => save(!g.enabled)}>
              {g.enabled ? t('msgb.g_disable') : t('msgb.g_enable')}
            </button>
          </div>

          {g.last_test?.at && (
            <div style={{ marginTop: 12, fontSize: 12, color: 'var(--subtle)' }}>
              {t('msgg.last_tested')}: {fmtDate(g.last_test.at)} - {g.last_test.ok ? t('msgg.passed') : t('msgg.failed')}
              {g.last_test.note ? ` (${g.last_test.note})` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  );
}


/*
 * Manage one organisation: three jobs, one at a time - change the plan, set the trial, or
 * record a payment received outside Razorpay. Each says in words what will happen.
 */
export function TermsModal({ org, plans, initialTab = 'plan', onClose, onSaved }) {
  const { t } = useLang();
  const { showToast } = useToast();
  const [tab, setTab] = useState(initialTab);
  const [planId, setPlanId] = useState(org.plan?.id ? String(org.plan.id) : '');
  const [trialDays, setTrialDays] = useState(String(org.billing.trial_days ?? ''));
  // The plan tab: what THIS organisation pays per cycle, and how long it is free first.
  const [price, setPrice] = useState(org.plan ? String(org.plan.amount_rupees ?? '') : '');
  const [firstTrial, setFirstTrial] = useState('0');
  const [periods, setPeriods] = useState(1);
  // What was actually received, when it differs from price x periods (a discount, part payment).
  const [received, setReceived] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(fn, okMsg) {
    setBusy(true);
    try {
      const r = await fn();
      if (r.data.success) { showToast(okMsg, 'success'); await onSaved(); }
      else showToast(r.data.error || t('msg.server_error'), 'danger');
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  const chosen = plans.find((p) => String(p.id) === planId);
  const TABS = [['plan', t('pb.m_tab_plan')], ['trial', t('pb.m_tab_trial')], ['paid', t('pb.m_tab_paid')]];

  const samePlan = !!org.plan && String(org.plan.id) === planId;
  const lifetime = !!chosen?.is_lifetime;
  const payg = !!chosen?.is_payg;
  const priceNum = price.trim() === '' ? null : Number(price.replace(/[^0-9.]/g, ''));
  const priceBad = priceNum !== null && (!Number.isFinite(priceNum) || priceNum < 0);
  const trialNum = Math.max(0, Math.min(365, parseInt(firstTrial, 10) || 0));
  // The amount actually charged, GST applied the way the plan says.
  const charged = (() => {
    if (!chosen || lifetime) return 0;
    const base = (priceNum ?? Number(chosen.amount_rupees)) || 0;
    const rate = Number(chosen.gst_percent) || 0;
    return chosen.gst_mode === 'excluded' ? base * (1 + rate / 100) : base;
  })();
  const firstDue = new Date(Date.now() + trialNum * 86400000);
  // Blank, or the plan's own list price, both mean "no special price for this organisation".
  const listPrice = chosen ? Number(chosen.amount_rupees) : null;
  const wantedOverride = priceNum === null || priceNum === listPrice ? null : priceNum;
  const currentOverride = org.plan?.custom_price ? Number(org.plan.amount_rupees) : null;
  const priceChanged = samePlan && wantedOverride !== currentOverride;

  // Picking a different plan starts from that plan's price; the box stays editable.
  function pickPlan(id) {
    setPlanId(id);
    const p = plans.find((x) => String(x.id) === id);
    if (org.plan && String(org.plan.id) === id) setPrice(String(org.plan.amount_rupees ?? ''));
    else setPrice(p ? String(p.amount_rupees ?? '') : '');
  }

  function savePlan() {
    const priceBody = wantedOverride === null ? '' : String(wantedOverride);
    if (samePlan && trialNum === 0) {
      return run(() => platformApi.setPrice(org.id, { price_rupees: priceBody, note }), t('pb.m_price_saved'));
    }
    return run(() => platformApi.assignPlan(org.id, {
      plan_id: Number(planId), trial_days: lifetime || payg ? 0 : trialNum, price_rupees: priceBody, note,
    }), t('msgb.m_plan_saved'));
  }

  return (
    <div className="modal-overlay open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 540 }}>
        <div className="modal-header">
          <span>{org.name}<span style={{ fontWeight: 400, fontSize: 12, color: 'var(--subtle)', marginLeft: 8 }}>{org.billing.label}</span></span>
          <button className="modal-close" onClick={onClose} aria-label={t('btn.close')}>✕</button>
        </div>
        <div className="modal-body">
          <div className="tabs-inline" role="tablist" style={{ marginBottom: 16 }}>
            {TABS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k}
                className={`tab-pill ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
            ))}
          </div>

          {tab === 'plan' && (
            <>
              <div className="form-group">
                <label>{t('msgb.m_plan')}<InfoDot term="billing_status" /></label>
                <select className="form-control" value={planId} onChange={(e) => pickPlan(e.target.value)}>
                  <option value="">{t('msgb.m_plan_none')}</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} - {p.cycle_label}{p.is_lifetime ? '' : ` (${t('pb.list_price', { amount: money(p.amount_rupees) })})`}</option>
                  ))}
                </select>
              </div>

              {chosen && !lifetime && (
                <div className="form-group">
                  <label htmlFor="pb-price">{payg ? t('pb.m_price_payg') : t('pb.m_price', { cycle: chosen.cycle_label.toLowerCase() })}</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: 260 }}>
                    <span style={{ fontWeight: 700 }}>₹</span>
                    <input id="pb-price" className="form-control" inputMode="decimal" value={price}
                      placeholder={String(chosen.amount_rupees ?? '')}
                      onChange={(e) => setPrice(e.target.value)} />
                  </div>
                  <div className="pb-explain">
                    {t('pb.m_price_hint', { amount: money(chosen.amount_rupees) })}{' '}
                    {Number(chosen.gst_percent) > 0
                      ? (chosen.gst_mode === 'excluded'
                        ? t('pb.m_price_gst_excl', { rate: Number(chosen.gst_percent) })
                        : t('pb.m_price_gst_incl', { rate: Number(chosen.gst_percent) }))
                      : ''}
                  </div>
                  {priceBad && <div className="pb-explain" style={{ color: 'var(--danger)' }}>{t('pb.m_price_bad')}</div>}
                </div>
              )}

              {chosen && !lifetime && !payg && (
                <div className="form-group">
                  <label htmlFor="pb-first-trial">{t('pb.m_trial_first')}</label>
                  <div className="tabs-inline" style={{ marginBottom: 8 }}>
                    {[0, 7, 14, 30].map((n) => (
                      <button key={n} type="button" className={`tab-pill ${String(n) === firstTrial ? 'active' : ''}`}
                        onClick={() => setFirstTrial(String(n))}>{n === 0 ? t('pb.no_trial') : t('pb.n_days', { n })}</button>
                    ))}
                  </div>
                  <input id="pb-first-trial" className="form-control" type="number" min="0" max="365" value={firstTrial}
                    style={{ maxWidth: 160 }} onChange={(e) => setFirstTrial(e.target.value)} />
                  <div className="pb-explain">{t('pb.m_trial_first_hint')}</div>
                </div>
              )}

              {chosen && (
                <div className="alert alert-info" style={{ fontSize: 13 }}>
                  {lifetime ? t('pb.m_summary_lifetime')
                    : payg ? t('pb.m_summary_payg', { amount: money(charged) })
                      : samePlan && trialNum === 0 ? t('pb.m_summary_same', { amount: money(charged), cycle: chosen.cycle_label.toLowerCase() })
                        : trialNum > 0
                          ? t('pb.m_summary_trial', { days: trialNum, amount: money(charged), cycle: chosen.cycle_label.toLowerCase(), date: fmtDate(firstDue) })
                          : t('pb.m_summary_now', { amount: money(charged), cycle: chosen.cycle_label.toLowerCase() })}
                </div>
              )}

              <NoteField t={t} note={note} setNote={setNote} />
              <button className="btn btn-primary"
                disabled={busy || !planId || priceBad || (samePlan && trialNum === 0 && !priceChanged)}
                onClick={savePlan}>
                {samePlan && trialNum === 0 ? t('pb.m_save_price') : t('msgb.m_plan_btn')}
              </button>
            </>
          )}

          {tab === 'trial' && (
            <>
              <div className="form-group">
                <label>{t('msgb.m_trial')}<InfoDot term="trial_days" /></label>
                <div className="tabs-inline" style={{ marginBottom: 8 }}>
                  {[7, 14, 30, 60].map((n) => (
                    <button key={n} type="button" className={`tab-pill ${String(n) === trialDays ? 'active' : ''}`}
                      onClick={() => setTrialDays(String(n))}>{t('pb.n_days', { n })}</button>
                  ))}
                </div>
                <input className="form-control" type="number" min="0" max="365" value={trialDays}
                  style={{ maxWidth: 160 }} onChange={(e) => setTrialDays(e.target.value)} />
                <div className="pb-explain">{t('pb.m_trial_explain')}</div>
              </div>
              <NoteField t={t} note={note} setNote={setNote} />
              <button className="btn btn-primary" disabled={busy || trialDays === ''}
                onClick={() => run(() => platformApi.setTrial(org.id, { trial_days: Number(trialDays), note }), t('msgb.m_trial_saved'))}>
                {t('msgb.m_trial_btn')}
              </button>
            </>
          )}

          {tab === 'paid' && (
            !org.plan ? (
              <div className="pb-explain">{t('msgb.m_paid_needs_plan')}
                <div><button className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={() => setTab('plan')}>{t('pb.do_plan')}</button></div>
              </div>
            ) : (
              <>
                <div className="form-group">
                  <label>{t('pb.m_paid_q', { plan: org.plan.name })}</label>
                  <div className="tabs-inline">
                    {[1, 2, 3, 6, 12].map((n) => (
                      <button key={n} type="button" className={`tab-pill ${periods === n ? 'active' : ''}`}
                        onClick={() => setPeriods(n)}>{t('bill.n_cycles', { n, cycle: org.plan.cycle_label })}</button>
                    ))}
                  </div>
                  <div className="pb-explain">
                    {t('pb.m_paid_explain', { amount: money(Number(org.plan.total_rupees) * periods) })}
                    {' '}{t('msgb.m_paid_hint')}
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="pb-received">{t('pb.m_received')}</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: 260 }}>
                    <span style={{ fontWeight: 700 }}>₹</span>
                    <input id="pb-received" className="form-control" inputMode="decimal" value={received}
                      placeholder={String(Number(org.plan.total_rupees) * periods)}
                      onChange={(e) => setReceived(e.target.value)} />
                  </div>
                  <div className="pb-explain">{t('pb.m_received_hint')}</div>
                </div>
                <NoteField t={t} note={note} setNote={setNote} />
                <button className="btn btn-primary" disabled={busy}
                  onClick={() => run(() => platformApi.markPaid(org.id, { periods: Number(periods), note, amount_rupees: received.trim() }), t('msgb.m_paid_saved'))}>
                  {t('msgb.m_paid_btn')}
                </button>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}

function NoteField({ t, note, setNote }) {
  return (
    <div className="form-group">
      <label>{t('msgb.m_note')}</label>
      <input className="form-control" value={note} placeholder={t('msgb.m_note_ph')} onChange={(e) => setNote(e.target.value)} />
    </div>
  );
}
