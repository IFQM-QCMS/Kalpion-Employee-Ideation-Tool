import { useState, useEffect, useRef } from 'react';
import { useLang } from '../context/LangContext';
import { platformApi, saveBlob } from '../services/api';
import { fmtDateTime, timeAgo } from '../utils/helpers';
import InfoDot from '../components/InfoDot';
import Pager, { usePager } from '../components/Pager';
import { PageHeader, StatTile } from '../components/UI';
const toneOf = (c = '') => (/success|10b981/.test(c) ? 'success' : /warning|f59e0b/.test(c) ? 'warning'
  : /danger/.test(c) ? 'danger' : /info|0891b2/.test(c) ? 'info' : 'primary');

// Sign-in activity for the IFQM platform console.

// Turn a user-agent string into something a person can read.
function describeDevice(ua) {
  const s = String(ua || '');
  if (!s) return '-';
  const browser =
      /Edg\//.test(s)                        ? 'Edge'
    : /OPR\/|Opera/.test(s)                  ? 'Opera'
    : /Chrome\//.test(s) && !/Chromium/.test(s) ? 'Chrome'
    : /Firefox\//.test(s)                    ? 'Firefox'
    : /Safari\//.test(s)                     ? 'Safari'
    : 'Browser';
  const version = s.match(/(?:Edg|OPR|Chrome|Firefox|Version)\/(\d+)/)?.[1];
  const os =
      /Windows NT 10/.test(s)  ? 'Windows'
    : /Windows/.test(s)        ? 'Windows'
    : /Android/.test(s)        ? 'Android'
    : /iPhone|iPad|iOS/.test(s)? 'iOS'
    : /Mac OS X/.test(s)       ? 'macOS'
    : /Linux/.test(s)          ? 'Linux'
    : '';
  return `${browser}${version ? ' ' + version : ''}${os ? ' on ' + os : ''}`;
}

// An address on a private range is almost always the hosting provider's own proxy rather
// than anything about the person, so the row says so instead of leaving an operator to
// wonder why every sign-in is from 10.x.
// What an address actually tells you.
const NETWORK_NOTE = {
  private: 'hosting provider’s address, not the visitor’s',
  local: 'this machine',
  public: '',
};

const OUTCOME_STYLE = {
  success: { bg: 'var(--success-light)', fg: 'var(--success)' },
  failure: { bg: 'var(--warning-light)', fg: 'var(--warning)' },
  lockout: { bg: 'var(--danger-light)',  fg: 'var(--danger)'  },
};

function OutcomeBadge({ outcome, t }) {
  const s = OUTCOME_STYLE[outcome] || OUTCOME_STYLE.failure;
  const label = { success: t('la.success'), failure: t('la.failure'), lockout: t('la.lockout') }[outcome] || outcome;
  return (
    <span style={{
      background: s.bg, color: s.fg, fontSize: 11, fontWeight: 700,
      padding: '3px 9px', borderRadius: 999, letterSpacing: .3, whiteSpace: 'nowrap',
    }}>{label}</span>
  );
}

export default function PlatformLoginsPage() {
  const { t } = useLang();

  const [rows,    setRows]    = useState([]);
  // Everyone by default - organisation users AND IFQM staff. This page used to be fixed to
  // platform-console sign-ins only, so no organisation's logins ever appeared on it.
  const [actorType, setActorType] = useState('all');
  const [tenantId, setTenantId] = useState('');
  const [tenants, setTenants] = useState([]);
  const [last24,  setLast24]  = useState({ successes: 0, failures: 0, lockouts: 0 });
  const [lastHour, setLastHour] = useState({ people: 0, orgs: 0 });
  const [updatedAt, setUpdatedAt] = useState(null);
  const [freshIds, setFreshIds] = useState(() => new Set());
  const seen = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');
  const [outcome, setOutcome] = useState('');
  const [limit,   setLimit]   = useState(100);
  const [search,  setSearch]  = useState('');

  useEffect(() => {
    platformApi.tenants().then((r) => setTenants(r.data?.tenants || [])).catch(() => {});
  }, []);

  useEffect(() => { seen.current = null; load(); /* eslint-disable-next-line */ }, [actorType, outcome, limit, tenantId]);

  // Live: every 15 seconds while the tab is visible, and at once when it comes back.
  useEffect(() => {
    const tick = () => { if (!document.hidden) load(true); };
    const id = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
    /* eslint-disable-next-line */
  }, [actorType, outcome, limit, tenantId]);

  async function load(quiet = false) {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await platformApi.activity({ actor_type: actorType, outcome, limit, tenant_id: tenantId || undefined });
      if (res.data.success) {
        const list = res.data.activity || [];
        // Highlight rows that arrived since the last look.
        if (seen.current) {
          const fresh = new Set(list.filter((r) => !seen.current.has(r.id)).map((r) => r.id));
          if (fresh.size) setFreshIds(fresh);
        }
        seen.current = new Set(list.map((r) => r.id));
        setRows(list);
        setLast24(res.data.last_24h || { successes: 0, failures: 0, lockouts: 0 });
        setLastHour(res.data.last_hour || { people: 0, orgs: 0 });
        setUpdatedAt(new Date());
        setError('');
      } else if (!quiet) setError(res.data.error || t('msg.fail_load'));
    } catch (err) {
      if (!quiet) setError(err?.response?.data?.error || t('msg.fail_load'));
    }
    setLoading(false);
  }

  const filtered = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [r.actor_name, r.actor_email, r.ip, r.location, r.tenant_slug, r.tenant_name]
      .some((v) => String(v || '').toLowerCase().includes(q));
  });

  // Twenty to a page. The export below still writes every filtered row, so paging changes
  // what is drawn and never what is taken away.
  const pager = usePager(filtered);
  useEffect(() => { pager.reset(); /* eslint-disable-next-line */ }, [search, outcome, limit]);

  function exportCsv() {
    const cols = ['created_at', 'actor_name', 'actor_email', 'tenant_slug', 'outcome',
      'location', 'ip', 'network', 'user_agent'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(','), ...filtered.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'ifqm-login-activity.csv');
  }

  const kpis = [
    [t('la.kpi_active_hour'), lastHour.people, 'var(--info)', 'var(--info-light)'],
    [t('la.kpi_success_24h'), last24.successes, 'var(--success)', 'var(--success-light)'],
    [t('la.kpi_failed_24h'),  last24.failures,  'var(--warning)', 'var(--warning-light)'],
    [t('la.kpi_lockouts_24h'), last24.lockouts, 'var(--danger)',  'var(--danger-light)'],
  ];

  return (
    <>
      <PageHeader title={t('la.title')} subtitle={t('la.subtitle_all')} actions={
        <span className="live-dot" title={updatedAt ? fmtDateTime(updatedAt.toISOString()) : ''}>
          <i /> {t('la.live')}{updatedAt ? ` · ${t('la.updated', { time: updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })}` : ''}
        </span>
      } />

      <div className="stat-grid">
        {kpis.map(([label, val, color], i) => (
          <StatTile key={label} label={label} value={val ?? 0} tone={toneOf(color)} icon={['users', 'check', 'alert', 'pause'][i]} />
        ))}
      </div>

      <div className="card" style={{ marginTop: 18, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          className="form-control" style={{ flex: '1 1 200px', minWidth: 180 }}
          placeholder={t('la.search_ph')} value={search}
          onChange={(e) => setSearch(e.target.value)} />
        <select className="form-control" style={{ width: 170 }} value={actorType}
          onChange={(e) => setActorType(e.target.value)}>
          <option value="all">{t('la.who_all')}</option>
          <option value="tenant_user">{t('la.who_orgs')}</option>
          <option value="platform_admin">{t('la.who_staff')}</option>
        </select>
        <select className="form-control" style={{ width: 190 }} value={tenantId}
          onChange={(e) => setTenantId(e.target.value)}>
          <option value="">{t('la.all_orgs')}</option>
          {tenants.map((tn) => <option key={tn.id} value={tn.id}>{tn.name}</option>)}
        </select>
        <select className="form-control" style={{ width: 150 }} value={outcome}
          onChange={(e) => setOutcome(e.target.value)}>
          <option value="">{t('la.all_outcomes')}</option>
          <option value="success">{t('la.success')}</option>
          <option value="failure">{t('la.failure')}</option>
          <option value="lockout">{t('la.lockout')}</option>
        </select>
        <select className="form-control" style={{ width: 130 }} value={limit}
          onChange={(e) => setLimit(parseInt(e.target.value, 10))}>
          {[50, 100, 200].map((n) => <option key={n} value={n}>{t('la.last_n').replace('{n}', n)}</option>)}
        </select>
        <button className="btn btn-outline" onClick={() => load()}>{t('btn.refresh')}</button>
        <button className="btn btn-outline" onClick={exportCsv} disabled={!filtered.length}>
          {t('pa.export_csv')}
        </button>
      </div>

      {error && <div className="alert alert-danger" style={{ marginTop: 14 }}>{error}</div>}

      <div className="card" style={{ marginTop: 18, overflowX: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th>{t('la.col_when')}</th>
              <th>{t('la.col_who')}</th>
              <th>{t('la.col_org')}</th>
              <th>{t('la.col_outcome')}</th>
              <th>{t('la.col_location')}<InfoDot term="approx_location" /></th>
              <th>{t('la.col_ip')}<InfoDot term="ip_address" /></th>
              <th>{t('la.col_device')}</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan="7" className="text-center"><div className="spinner"></div></td></tr>}
            {!loading && !filtered.length && (
              <tr><td colSpan="7" className="text-center">{t('la.none')}</td></tr>
            )}
            {!loading && pager.slice.map((r) => (
              <tr key={r.id} className={freshIds.has(r.id) ? 'row-fresh' : ''}>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {fmtDateTime(r.created_at)}
                  <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{timeAgo(r.created_at, t)}</div>
                </td>
                <td>
                  <div style={{ fontWeight: 600, color: 'var(--heading)' }}>
                    {r.actor_name || (r.actor_email ? r.actor_email.split('@')[0] : '-')}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--subtle)' }}>{r.actor_email || '-'}</div>
                </td>
                <td style={{ fontSize: 12.5 }}>
                  {r.actor_type === 'platform_admin'
                    ? <span className="pill pill-info">{t('la.ifqm_staff')}</span>
                    : (r.tenant_name || r.tenant_slug || '-')}
                </td>
                <td><OutcomeBadge outcome={r.outcome} t={t} /></td>
                <td style={{ fontSize: 12.5 }}>
                  {r.location || <span style={{ color: 'var(--subtle)' }}>-</span>}
                </td>
                <td style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                  {r.ip || '-'}
                  {NETWORK_NOTE[r.network] && (
                    <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{NETWORK_NOTE[r.network]}</div>
                  )}
                </td>
                <td style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  <div className="cell-clamp" style={{ maxWidth: 220 }} title={r.user_agent || ''}>
                    {describeDevice(r.user_agent)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager {...pager} noun="sign-ins" />
      </div>

      <div style={{ fontSize: 11.5, color: 'var(--subtle)', marginTop: 10 }}>{t('la.retention_note')}</div>
    </>
  );
}
