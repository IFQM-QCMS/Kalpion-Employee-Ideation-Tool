import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { settingsApi } from '../services/api';
import { fmtDate, fmtDateTime } from '../utils/helpers';
import { PageHeader } from '../components/UI';

/*
 * The organisation's own billing page, rebuilt around the three questions an admin actually
 * has: "are we OK?", "what do we pay and when?", and "how do I pay?". The answer to the first
 * is one coloured line at the top; the second is three plain facts; the third is one button with
 * the amount on it. Payment history and plan changes sit below in plain words.
 */

const money = (paise) => `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const RZP_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = RZP_SRC;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

const EVENT_LABEL = {
  plan_assigned: 'bill.ev_plan_assigned', plan_changed: 'bill.ev_plan_changed',
  trial_extended: 'bill.ev_trial_ext', trial_shortened: 'bill.ev_trial_short',
  marked_paid: 'bill.ev_payment', reinstated: 'bill.ev_unblocked',
  lapsed: 'bill.ev_lapsed', put_on_hold: 'bill.ev_blocked',
};

export default function BillingPage() {
  const { t } = useLang();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [periods, setPeriods] = useState(1);
  const [busy, setBusy] = useState(false);

  const canPay = ['admin', 'super_admin'].includes(user?.role);

  const load = useCallback(async () => {
    try {
      const r = await settingsApi.billing();
      setData(r.data);
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.fail_load'), 'danger');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function pay() {
    setBusy(true);
    try {
      const ok = await loadRazorpay();
      if (!ok) {
        showToast(t('bill.rzp_blocked'), 'danger');
        setBusy(false);
        return;
      }
      const order = (await settingsApi.payStart({ periods })).data;

      const rzp = new window.Razorpay({
        key: order.key_id,
        amount: order.amount,
        currency: order.currency,
        name: order.business_name,
        description: `${order.plan?.name || ''} × ${order.periods}`,
        order_id: order.order_id,
        prefill: { name: user?.name, email: user?.email },
        // Razorpay renders its own window and cannot read our CSS variables.
        theme: { color: '#1a5299' },
        // Verified server-side against the signature. Nothing is extended on the strength of the
        // browser saying it went through.
        handler: async (resp) => {
          try {
            const v = await settingsApi.payVerify(resp);
            showToast(v.data.message || t('bill.paid'), 'success');
            await load();
          } catch (err) {
            showToast(err?.response?.data?.error || t('bill.verify_failed'), 'danger');
          }
        },
        modal: { ondismiss: () => showToast(t('bill.cancelled'), 'info') },
      });
      rzp.on('payment.failed', (e) => {
        showToast(e?.error?.description || t('bill.failed'), 'danger');
      });
      rzp.open();
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  if (!data) return <div className="empty-state"><div className="spinner"></div></div>;

  const sub = data.subscription;
  const plan = data.plan;
  const gw = data.gateway || {};

  if (!sub) {
    return (<><PageHeader title={t('bill.title')} subtitle={t('bill.sub')} /><div className="card"><div className="empty-state">{t('bill.none')}</div></div></>);
  }

  // One line that answers "are we OK?", in the colour of the answer.
  const status = !plan && !sub.blocked && !sub.in_grace
    ? { tone: 'info', title: t('bill.s_no_plan'), body: '' }
    : sub.blocked
    ? { tone: 'danger', title: t('bill.b_held'), body: t('bill.b_held_body') }
    : sub.in_grace
      ? { tone: 'danger', title: t('bill.b_overdue', { n: sub.grace_days_left }), body: t('bill.b_overdue_body', { n: sub.grace_days_left }) }
      : sub.state === 'exempt'
        ? { tone: 'success', title: sub.label, body: t('bill.s_exempt_body') }
        : sub.days_left !== null && sub.days_left <= 7
          ? { tone: 'warning', title: t('bill.b_soon', { n: sub.days_left }), body: t('bill.b_soon_body') }
          : sub.state === 'trial'
            ? { tone: 'info', title: sub.days_left == null ? sub.label : t('bill.s_trial', { n: sub.days_left }), body: sub.ends_at ? t('bill.s_trial_body', { date: fmtDate(sub.ends_at) }) : '' }
            : { tone: 'success', title: t('bill.s_ok'), body: sub.ends_at ? t('bill.s_ok_body', { date: fmtDate(sub.ends_at), n: sub.days_left }) : '' };

  const isLifetime = plan?.is_lifetime || sub.state === 'exempt';
  const unit = plan ? Number(plan.total_rupees) * 100 : 0;
  const PERIOD_CHOICES = plan?.billing_cycle === 'monthly' ? [1, 3, 6, 12] : [1, 2, 3];

  return (
    <>
      <PageHeader title={t('bill.title')} subtitle={t('bill.sub')} />

      <div className={`bill-status bill-${status.tone}`}>
        <div className="bill-status-title">{status.title}</div>
        {status.body && <div className="bill-status-body">{status.body}</div>}
      </div>

      {!plan ? (
        <div className="card"><div style={{ fontSize: 13, color: 'var(--subtle)', lineHeight: 1.6 }}>{t('bill.no_plan')}</div></div>
      ) : (
        <>
          <div className="bill-facts">
            <div className="card bill-fact">
              <div className="bill-fact-label">{t('bill.plan_lbl')}</div>
              <div className="bill-fact-value">{plan.name}</div>
              <div className="bill-fact-sub">{plan.cycle_label}</div>
            </div>
            <div className="card bill-fact">
              <div className="bill-fact-label">{plan.is_payg ? t('bill.rate_lbl') : t('bill.amount_lbl')}</div>
              <div className="bill-fact-value">{money(unit)}</div>
              <div className="bill-fact-sub">
                {plan.is_payg ? plan.unit_label : ''}{' '}
                {Number(plan.gst_percent) > 0 ? t('bill.incl_gst', { gst: plan.gst_percent }) : t('bill.no_gst')}
              </div>
            </div>
            <div className="card bill-fact">
              <div className="bill-fact-label">{isLifetime ? t('bill.validity') : t('bill.due')}</div>
              <div className="bill-fact-value">{isLifetime ? t('bill.never_expires') : (sub.ends_at ? fmtDate(sub.ends_at) : '-')}</div>
              <div className="bill-fact-sub">{!isLifetime && sub.days_left != null ? t('bill.n_days_left', { n: sub.days_left }) : ''}</div>
            </div>
            <div className="card bill-fact">
              <div className="bill-fact-label">{t('bill.users_lbl')}</div>
              <div className="bill-fact-value">{plan.max_users_label === 'Unlimited' ? t('bill.unlimited') : plan.max_users_label}</div>
              <div className="bill-fact-sub">{t('bill.users_sub')}</div>
            </div>
          </div>

          {!isLifetime && !plan.is_payg && (
            <div className="card">
              <div className="card-title">{t('bill.pay_title')}</div>
              {!canPay ? (
                <div style={{ fontSize: 13, color: 'var(--subtle)' }}>{t('bill.admin_only')}</div>
              ) : !gw.enabled ? (
                <div style={{ fontSize: 13, color: 'var(--subtle)', lineHeight: 1.6 }}>{t('bill.no_gateway')}</div>
              ) : (
                <>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 10 }}>{t('bill.pay_how_long')}</div>
                  <div className="tabs-inline" style={{ marginBottom: 14 }}>
                    {PERIOD_CHOICES.map((n) => (
                      <button key={n} type="button" className={`tab-pill ${periods === n ? 'active' : ''}`} onClick={() => setPeriods(n)}>
                        {t('bill.n_cycles', { n, cycle: plan.cycle_label })}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button className="btn btn-primary" disabled={busy} onClick={pay}>
                      {busy ? t('bill.opening') : t('bill.pay', { amount: money(unit * periods) })}
                    </button>
                    {gw.mode === 'test' && <span className="badge badge-review">{t('bill.test_mode')}</span>}
                    <span style={{ fontSize: 12, color: 'var(--subtle)' }}>{t('bill.pay_note')}</span>
                  </div>
                </>
              )}
            </div>
          )}

          {plan.is_payg && sub.usage?.length > 0 && (
            <div className="card">
              <div className="card-title">{t('bill.usage_title')}</div>
              <table className="data-table">
                <thead><tr><th>{t('bill.h_month')}</th><th>{t('bill.h_active_users')}</th><th>{t('bill.h_amount')}</th></tr></thead>
                <tbody>
                  {sub.usage.slice(0, 6).map((u) => (
                    <tr key={u.period}>
                      <td>{u.period}{u.open ? ` (${t('bill.so_far')})` : ''}</td>
                      <td>{u.active_users ?? '-'}</td>
                      <td>{u.amount_paise != null ? money(u.amount_paise) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <div className="card">
        <div className="card-title">{t('bill.history')}</div>
        {!data.payments?.length ? (
          <div style={{ fontSize: 13, color: 'var(--subtle)' }}>{t('bill.no_payments')}</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ minWidth: 560 }}>
              <thead>
                <tr>
                  <th>{t('bill.h_when')}</th><th>{t('bill.h_amount')}</th>
                  <th>{t('bill.h_periods')}</th><th>{t('bill.h_status')}</th>
                  <th>{t('bill.h_ref')}</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{fmtDateTime(p.paid_at || p.created_at)}</td>
                    <td style={{ fontVariantNumeric: 'tabular-nums' }}>{money(p.amount_paise)}</td>
                    <td>{p.periods}</td>
                    <td>
                      <span className={`pill ${p.status === 'paid' ? 'pill-ok' : p.status === 'failed' ? 'pill-bad' : 'pill-info'}`}>
                        {p.status === 'paid' ? t('bill.st_paid') : p.status === 'failed' ? t('bill.st_failed') : t('bill.st_pending')}
                      </span>
                    </td>
                    <td style={{ fontSize: 11 }}><code>{p.payment_ref || p.order_ref || '-'}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {data.events?.length > 0 && (
        <div className="card">
          <div className="card-title">{t('bill.changes')}</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {data.events.slice(0, 10).map((e) => (
              <div key={e.id} style={{ display: 'flex', gap: 10, fontSize: 12.5, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--subtle)', whiteSpace: 'nowrap', minWidth: 130 }}>{fmtDateTime(e.created_at)}</span>
                <span style={{ fontWeight: 600 }}>
                  {EVENT_LABEL[e.event] ? t(EVENT_LABEL[e.event]) : String(e.event).replace(/_/g, ' ')}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>{e.to_plan_name || e.note || ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
