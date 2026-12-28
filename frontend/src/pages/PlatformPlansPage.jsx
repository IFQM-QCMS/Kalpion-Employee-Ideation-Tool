import { useState, useEffect } from 'react';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { platformApi, saveBlob } from '../services/api';
import { fmtDate } from '../utils/helpers';
import InfoDot from '../components/InfoDot';
import { PageHeader, StatTile } from '../components/UI';
const toneOf = (c = '') => (/success|10b981/.test(c) ? 'success' : /warning|f59e0b/.test(c) ? 'warning'
  : /danger/.test(c) ? 'danger' : /info|0891b2/.test(c) ? 'info' : 'primary');

// The plan catalogue - what IFQM sells.

const CYCLES = [
  ['monthly', 'Monthly'],
  ['quarterly', 'Quarterly'],
  ['half_yearly', 'Half-yearly'],
  ['yearly', 'Yearly (1 year)'],
  ['one_time', 'One-time'],
  // No end date at all, unlike one_time which is a long fixed term.
  ['lifetime', 'Lifetime (never expires)'],
];
const TIERS = [
  ['trial', 'Trial'],
  ['starter', 'Starter'],
  ['professional', 'Professional'],
  ['enterprise', 'Enterprise'],
  ['custom', 'Custom'],
];
const SUPPORT = [
  ['basic', 'Basic'],
  ['standard', 'Standard'],
  ['priority', 'Priority'],
  ['dedicated', 'Dedicated'],
];

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const BLANK = {
  code: '', name: '', description: '', long_description: '', tier: 'starter',
  amount_rupees: '', billing_cycle: 'yearly', gst_percent: '18', gst_mode: 'included',
  is_custom: false, max_users: '', max_departments: '', storage_gb: '',
  api_quota_monthly: '', support_level: 'standard', status: 'active',
};

// A sensible monthly request allowance for a plan with this many users.
function suggestQuota(maxUsers) {
  const n = parseInt(maxUsers, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(100000, n * 15000);
}

// A plan code is derived from the name unless someone types their own.
const codeFrom = (name) => String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

const Field = ({ label, children, hint, required }) => (
  <div className="form-group">
    <label>{label}{required && <span style={{ color: 'var(--danger)', marginLeft: 3 }}>*</span>}</label>
    {children}
    {hint && <div style={{ fontSize: 11, color: 'var(--subtle)', marginTop: 4 }}>{hint}</div>}
  </div>
);

/*
 * Create or edit a plan - ONE short form. It used to be a four-step wizard (Info, Pricing,
 * Limits, Review) with a confirmation checkbox, asking for ten things up front. The five that
 * matter - name, who it's for, price, how often, how many users - are on the form; everything
 * else has a sensible default and sits under "More options". A live summary says exactly what
 * an organisation on this plan will pay.
 */
function PlanConfigurator({ plan, onClose, onSaved }) {
  const { t } = useLang();
  const { showToast } = useToast();
  const editing = !!plan;

  const [form, setForm] = useState(BLANK);
  const [codeTouched, setCodeTouched] = useState(false);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!plan) { setForm(BLANK); setCodeTouched(false); return; }
    setCodeTouched(true);
    setForm({
      code: plan.code || '', name: plan.name || '', description: plan.description || '',
      long_description: plan.long_description || '', tier: plan.tier || 'starter',
      amount_rupees: String(plan.amount_rupees ?? ''), billing_cycle: plan.billing_cycle || 'yearly',
      gst_percent: String(plan.gst_percent ?? '18'), gst_mode: plan.gst_mode || 'included',
      is_custom: !!plan.is_custom,
      max_users: plan.max_users == null ? '' : String(plan.max_users),
      api_quota_monthly: plan.api_quota_monthly == null ? '' : String(plan.api_quota_monthly),
      max_departments: plan.max_departments == null ? '' : String(plan.max_departments),
      storage_gb: plan.storage_gb == null ? '' : String(plan.storage_gb),
      support_level: plan.support_level || 'standard', status: plan.status || 'active',
    });
  }, [plan?.id]);

  const set = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v, ...(k === 'name' && !codeTouched ? { code: codeFrom(v) } : {}) }));
    setError('');
  };
  const setNum = (k, { decimal = false } = {}) => (e) => {
    const raw = String(e.target.value);
    const cleaned = decimal ? raw.replace(/[^0-9.]/g, '').replace(/(\.[0-9]*)\./g, '$1') : raw.replace(/[^0-9]/g, '');
    setForm((f) => ({ ...f, [k]: cleaned }));
    setError('');
  };

  const preview = (() => {
    const amount = Number(String(form.amount_rupees).replace(/[^0-9.]/g, '')) || 0;
    const rate = Number(form.gst_percent) || 0;
    if (!amount || !rate) return { base: amount, gst: 0, total: amount };
    if (form.gst_mode === 'included') {
      const base = amount / (1 + rate / 100);
      return { base, gst: amount - base, total: amount };
    }
    return { base: amount, gst: amount * (rate / 100), total: amount + amount * (rate / 100) };
  })();
  const cycleWord = (CYCLES.find(([v]) => v === form.billing_cycle)?.[1] || '').replace(/\s*\(.*\)/, '').toLowerCase();
  const isPayg = form.billing_cycle === 'payg';

  async function save(e) {
    e?.preventDefault();
    if (!form.name.trim()) return setError(t('pl2.e_name'));
    const code = (form.code || codeFrom(form.name)).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(code)) { setMore(true); return setError(t('pl2.e_code')); }
    const amount = Number(String(form.amount_rupees).replace(/[^0-9.]/g, ''));
    if (form.amount_rupees === '' || !Number.isFinite(amount) || amount < 0) return setError(t('pl2.e_amount'));
    const gst = Number(form.gst_percent);
    if (!Number.isFinite(gst) || gst < 0 || gst > 100) return setError(t('pl2.e_gst'));
    setBusy(true); setError('');
    try {
      const payload = {
        ...form, code, is_custom: form.is_custom ? 1 : 0,
        // Sized from the user cap unless someone set their own.
        // New plans only: on an existing plan an empty box means unlimited and must stay so.
        api_quota_monthly: (form.api_quota_monthly !== '' || editing) ? form.api_quota_monthly : (suggestQuota(form.max_users) ?? ''),
      };
      const res = editing ? await platformApi.updatePlan(plan.id, payload) : await platformApi.createPlan(payload);
      if (res.data.success) { showToast(res.data.message || t('pl2.saved'), 'success'); onSaved(); }
      else setError(res.data.error || t('msg.server_error'));
    } catch (err) {
      setError(err?.response?.data?.error || t('msg.network_error'));
    }
    setBusy(false);
  }

  return (
    <div className="modal-overlay open" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" style={{ maxWidth: 640 }} onSubmit={save}>
        <div className="modal-header">
          <span>{editing ? t('pl2.edit', { name: plan.name }) : t('pl2.new')}</span>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('btn.close')}>✕</button>
        </div>

        <div className="modal-body">
          {error && <div className="alert alert-danger">{error}</div>}

          <div className="form-row">
            <Field label={t('pl2.name')} required>
              <input className="form-control" autoFocus value={form.name} onChange={set('name')} placeholder={t('pl2.name_ph')} />
            </Field>
            <Field label={t('pl2.users')} hint={t('pl2.users_hint')}>
              <input className="form-control" value={form.max_users} onChange={setNum('max_users')} placeholder={t('pl.unlimited')} inputMode="numeric" />
            </Field>
          </div>
          <Field label={t('pl2.for_whom')}>
            <input className="form-control" value={form.description} onChange={set('description')} placeholder={t('pl2.for_whom_ph')} />
          </Field>

          <div className="form-row">
            <Field label={isPayg ? t('pl2.rate') : t('pl2.price')} required>
              <input className="form-control" value={form.amount_rupees} onChange={setNum('amount_rupees', { decimal: true })} placeholder="0" inputMode="decimal" />
            </Field>
            <Field label={t('pl2.cycle')} required>
              <select className="form-control" value={form.billing_cycle} onChange={set('billing_cycle')}>
                {CYCLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          </div>

          <div className="form-group">
            <div className="tabs-inline">
              <button type="button" className={`tab-pill ${form.gst_mode === 'included' ? 'active' : ''}`}
                onClick={() => setForm((f) => ({ ...f, gst_mode: 'included' }))}>{t('pl2.gst_in', { n: form.gst_percent || 0 })}</button>
              <button type="button" className={`tab-pill ${form.gst_mode === 'excluded' ? 'active' : ''}`}
                onClick={() => setForm((f) => ({ ...f, gst_mode: 'excluded' }))}>{t('pl2.gst_on_top', { n: form.gst_percent || 0 })}</button>
            </div>
          </div>

          {/* The sentence the operator is really agreeing to. */}
          <div className="pl-summary">
            {isPayg
              ? t('pl2.summary_payg', { total: money(preview.total) })
              : t('pl2.summary', { total: money(preview.total), cycle: cycleWord })}
            {' '}{form.max_users ? t('pl2.summary_users', { n: form.max_users }) : t('pl2.summary_unlimited')}
            <div className="pl-summary-split">
              {t('pl2.split', { base: money(preview.base), gst: money(preview.gst), rate: form.gst_percent || 0 })}
            </div>
          </div>

          <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={() => setMore((v) => !v)}>
            {more ? '▾' : '▸'} {t('pl2.more')}
          </button>

          {more && (
            <div style={{ marginTop: 10 }}>
              <div className="form-row">
                <Field label={t('pl2.code')} hint={editing ? t('pl2.code_locked') : t('pl2.code_hint')}>
                  <input className="form-control" value={form.code} disabled={editing} style={{ textTransform: 'uppercase' }}
                    onChange={(e) => { setCodeTouched(true); set('code')(e); }} />
                </Field>
                <Field label={t('pl2.gst_rate')}>
                  <input className="form-control" value={form.gst_percent} onChange={setNum('gst_percent', { decimal: true })} inputMode="decimal" />
                </Field>
              </div>
              <div className="form-row">
                <Field label={t('pl2.tier')}>
                  <select className="form-control" value={form.tier} onChange={set('tier')}>
                    {TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label={t('pl2.support')}>
                  <select className="form-control" value={form.support_level} onChange={set('support_level')}>
                    {SUPPORT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
              </div>
              <div className="form-row">
                <Field label={t('pl2.storage')} hint={t('pl2.empty_unlimited')}>
                  <input className="form-control" value={form.storage_gb} onChange={setNum('storage_gb')} placeholder={t('pl.unlimited')} inputMode="numeric" />
                </Field>
                <Field label={t('pl2.depts')} hint={t('pl2.empty_unlimited')}>
                  <input className="form-control" value={form.max_departments} onChange={setNum('max_departments')} placeholder={t('pl.unlimited')} inputMode="numeric" />
                </Field>
              </div>
              <Field label={t('pl.monthly_allowance')} hint={t('pl2.allowance_hint', { n: (suggestQuota(form.max_users) || 0).toLocaleString('en-IN') })}>
                <input className="form-control" style={{ maxWidth: 220 }} inputMode="numeric" value={form.api_quota_monthly}
                  onChange={setNum('api_quota_monthly')} placeholder={suggestQuota(form.max_users) ? String(suggestQuota(form.max_users)) : t('pl.unlimited')} />
              </Field>
              <Field label={t('pl2.long')}>
                <textarea className="form-control" rows="2" value={form.long_description} onChange={set('long_description')} />
              </Field>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={form.is_custom} onChange={set('is_custom')} />
                {t('pl2.custom')}
              </label>
              {editing && (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', cursor: 'pointer', fontSize: 13, marginTop: 8 }}>
                  <input type="checkbox" checked={form.status === 'active'}
                    onChange={(e) => setForm((f) => ({ ...f, status: e.target.checked ? 'active' : 'inactive' }))} />
                  {t('pl2.available')}
                </label>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>{t('btn.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t('btn.saving') : editing ? t('pl2.save') : t('pl2.create')}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function PlatformPlansPage() {
  const { t } = useLang();
  const { showToast } = useToast();

  const [plans, setPlans] = useState([]);
  const [counts, setCounts] = useState({ total: 0, active: 0, inactive: 0, custom: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [cycle, setCycle] = useState('');
  const [editing, setEditing] = useState(undefined);   // undefined = closed, null = new

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  async function load() {
    setLoading(true); setError('');
    try {
      const res = await platformApi.plans();
      if (res.data.success) {
        setPlans(res.data.plans || []);
        setCounts(res.data.counts || {});
      } else setError(res.data.error || t('msg.fail_load'));
    } catch (err) {
      setError(err?.response?.data?.error || t('msg.fail_load'));
    }
    setLoading(false);
  }

  async function retire(plan) {
    if (!window.confirm(
      `Retire "${plan.name}"?\n\nIt disappears from the list an approver picks from. `
      + `Organisations already on it stay on it, and nothing about their billing changes - `
      + `their price does not move and nobody is cut off.`
    )) return;
    try {
      const res = await platformApi.retirePlan(plan.id);
      if (res.data.success) { showToast(res.data.message, 'success'); load(); }
      else showToast(res.data.error || t('msg.server_error'), 'danger');
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
  }

  function exportCsv() {
    const cols = ['code', 'name', 'tier', 'amount_rupees', 'gst_percent', 'gst_mode',
      'billing_cycle', 'max_users', 'storage_gb', 'support_level', 'subscriber_count', 'status'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(','), ...filtered.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'ifqm-plans.csv');
  }

  const filtered = plans.filter((p) => {
    const q = search.trim().toLowerCase();
    const matchQ = !q || [p.name, p.code, p.description].some((v) => String(v || '').toLowerCase().includes(q));
    return matchQ && (!status || p.status === status) && (!cycle || p.billing_cycle === cycle);
  });

  // Plans as cards, like a price list - the way an operator thinks about them. The ten-column
  // table (code, storage, request allowance...) put the four facts that matter among six that
  // rarely do; those now sit in one small line on each card.
  const shown = filtered.filter((p) => (status ? p.status === status : p.status === 'active'));

  return (
    <>
      <PageHeader title={t('pl.title')} subtitle={t('pl2.sub')} actions={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-outline" onClick={exportCsv} disabled={!filtered.length}>{t('pl.export')}</button>
          <button className="btn btn-primary" onClick={() => setEditing(null)}>+ {t('pl2.new')}</button>
        </div>
      } />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <div className="tabs-inline" role="tablist" style={{ flex: '1 1 auto' }}>
          <button type="button" role="tab" aria-selected={status !== 'inactive'} className={`tab-pill ${status !== 'inactive' ? 'active' : ''}`}
            onClick={() => setStatus('')}>{t('pl2.tab_active')} ({counts.active})</button>
          <button type="button" role="tab" aria-selected={status === 'inactive'} className={`tab-pill ${status === 'inactive' ? 'active' : ''}`}
            onClick={() => setStatus('inactive')}>{t('pl2.tab_retired')} ({counts.inactive})</button>
        </div>
        <input className="form-control" style={{ maxWidth: 240 }} placeholder={t('pl.search_ph')} value={search}
          onChange={(e) => setSearch(e.target.value)} />
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {loading ? (
        <div className="empty-state"><div className="spinner"></div></div>
      ) : !shown.length ? (
        <div className="card"><div className="empty-state">{plans.length ? t('pl2.none_match') : t('pl2.none')}</div></div>
      ) : (
        <div className="ch-grid">
          {shown.map((p) => (
            <div key={p.id} className={`card ch-card ${p.status === 'active' ? '' : 'ch-closed'}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                <div>
                  <div className="ch-title">{p.name}</div>
                  {p.description && <div className="ch-desc" style={{ WebkitLineClamp: 2 }}>{p.description}</div>}
                </div>
                <span className="pill pill-info" title={t('pl2.orgs_on_plan')}>{t('pl2.n_orgs', { n: p.subscriber_count || 0 })}</span>
              </div>
              <div className="pl-price">
                {money(p.total_rupees)}
                <span>{p.is_payg ? ` ${p.unit_label}` : p.is_lifetime ? ` ${t('pl2.once_forever')}` : ` / ${String(p.cycle_label || '').toLowerCase()}`}</span>
              </div>
              <div className="ch-meta">
                <span>{p.max_users_label === 'Unlimited' ? t('pl2.users_unlimited') : t('pl2.users_upto', { n: p.max_users_label })}</span>
                <span>· {Number(p.gst_percent) > 0 ? (p.gst_mode === 'included' ? t('pl2.gst_incl_short', { n: p.gst_percent }) : t('pl2.gst_extra_short', { n: p.gst_percent })) : t('bill.no_gst')}</span>
                {p.is_custom && <span>· {t('pl2.custom_short')}</span>}
              </div>
              <div style={{ fontSize: 11, color: 'var(--subtle)' }}>
                {p.code} · {t('pl2.storage_short', { v: p.storage_label })} · {t('pl2.support_short', { v: p.support_level || '-' })}
              </div>
              <div className="ch-actions">
                <button className="btn btn-outline btn-sm" onClick={() => setEditing(p)}>{t('btn.edit')}</button>
                {p.status === 'active' && !p.is_permanent && (
                  <button className="btn btn-ghost btn-sm" onClick={() => retire(p)}>{t('pl2.retire')}</button>
                )}
                {p.is_permanent && <span style={{ fontSize: 11, color: 'var(--subtle)', alignSelf: 'center' }} title={p.permanent_reason || ''}>{t('pl2.permanent')}</span>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ fontSize: 11.5, color: 'var(--subtle)', marginTop: 12 }}>{t('pl2.retire_note')}</div>

      {editing !== undefined && (
        <PlanConfigurator plan={editing} onClose={() => setEditing(undefined)}
          onSaved={() => { setEditing(undefined); load(); }} />
      )}
    </>
  );
}
