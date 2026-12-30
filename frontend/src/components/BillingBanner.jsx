import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { settingsApi } from '../services/api';
import { fmtDate } from '../utils/helpers';

// What the customer sees about their own account.

// The server says how early to warn (platform setting, 7 days by default).
const DEFAULT_WARN_DAYS = 7;

export default function BillingBanner() {
  const { user } = useAuth();
  const { t } = useLang();
  const [sub, setSub] = useState(null);
  const [plan, setPlan] = useState(null);
  const [warnDays, setWarnDays] = useState(DEFAULT_WARN_DAYS);
  // Dismissing hides it for the rest of the day only; tomorrow's count is new information.
  const dismissKey = `kal_bill_dismiss_${user?.id || ''}`;
  const today = new Date().toISOString().slice(0, 10);
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(dismissKey) === today; } catch { return false; }
  });

  useEffect(() => {
    if (!user || user.role === 'platform_admin') return undefined;
    let cancelled = false;
    settingsApi.subscription()
      .then((res) => {
        if (cancelled || !res.data?.success) return;
        setSub(res.data.subscription || null);
        setPlan(res.data.plan || null);
        const w = parseInt(res.data.warn_days, 10);
        if (Number.isFinite(w) && w > 0) setWarnDays(w);
      })
      .catch(() => { /* a billing read must never break the shell */ });
    return () => { cancelled = true; };
  }, [user?.id, user?.role]);

  if (!sub || sub.state === 'exempt') return null;

  const days = sub.days_left;
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';

  // Access paused
  if (sub.blocked) {
    return (
      <div style={{
        background: 'var(--danger-light)', border: '1px solid var(--danger)',
        borderRadius: 12, padding: '18px 20px', marginBottom: 18,
      }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--danger)', marginBottom: 6 }}>
          {sub.state === 'expired' && sub.billing_status === 'trial'
            ? 'Your free trial has ended'
            : 'Your subscription has ended'}
        </div>
        <div style={{ fontSize: 13.5, color: 'var(--text)', lineHeight: 1.6, maxWidth: 640 }}>
          {sub.ends_at && <>It ran out on <strong>{fmtDate(sub.ends_at)}</strong>. </>}
          Your ideas, your people and your history are all still here and nothing has been deleted.
          Access resumes as soon as payment is recorded.
          {isAdmin
            ? ' You can settle it on the billing page, or raise a support ticket - Support stays open.'
            : ' Please ask your organisation administrator to arrange payment with IFQM.'}
        </div>
        {/* Billing stays reachable while everything else is paused, so this is a live route rather than an invitation to send an email. */}
        {isAdmin && (
          <Link className="btn btn-primary btn-sm" to="/billing" style={{ marginTop: 12 }}>
            {t('bill.go_billing')}
          </Link>
        )}
        {plan && (
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 10 }}>
            Your plan: <strong>{plan.name}</strong> - ₹
            {Number(plan.total_rupees).toLocaleString('en-IN')} {plan.cycle_label.toLowerCase()}
          </div>
        )}
      </div>
    );
  }

  // Ending soon - shown to the organisation's administrators, who are the ones who can renew.
  if (!isAdmin || dismissed || days == null || days > warnDays) return null;

  const trial = sub.billing_status === 'trial';
  const overdue = days < 0;
  const when = overdue
    ? `ended ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`
    : days === 0 ? 'ends today' : `ends in ${days} day${days === 1 ? '' : 's'}`;
  const amount = plan && !plan.is_lifetime && Number(plan.total_rupees) > 0
    ? `₹${Number(plan.total_rupees).toLocaleString('en-IN')} ${String(plan.cycle_label || '').toLowerCase()}` : '';
  function dismiss() {
    setDismissed(true);
    try { sessionStorage.setItem(dismissKey, today); } catch { /* private mode */ }
  }
  return (
    <div style={{
      background: overdue ? 'var(--danger-light)' : 'var(--warning-light)',
      border: `1px solid ${overdue ? 'var(--danger)' : 'var(--warning)'}`,
      borderRadius: 10, padding: '10px 14px', marginBottom: 14,
      display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap',
    }} role="status" data-testid="billing-ending-banner">
      <div style={{ fontSize: 13, color: 'var(--text)', flex: 1, minWidth: 240 }}>
        <strong>
          {trial ? 'Your free trial' : 'Your current payment period'} {when}
        </strong>
        {sub.ends_at && !overdue && <> (on {fmtDate(sub.ends_at)})</>}.
        {overdue
          ? ' Pay now to keep your organisation\'s access - it will be paused soon.'
          : trial
            ? ` Choose or pay for your plan${amount ? ` (${amount})` : ''} to keep using Kalpion without a break.`
            : ` Renew${amount ? ` (${amount})` : ''} to keep access running.`}
      </div>
      <Link className="btn btn-sm btn-primary" to="/billing">{overdue ? 'Pay now' : 'Billing'}</Link>
      <button className="btn btn-sm btn-outline" onClick={dismiss}>{t('btn.dismiss')}</button>
    </div>
  );
}
