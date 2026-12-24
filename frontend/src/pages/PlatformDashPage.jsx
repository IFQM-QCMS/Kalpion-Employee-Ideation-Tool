import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { platformApi, saveBlob } from '../services/api';
import { ChartCard, Donut, Legend, BarList, STATUS_COLORS, fmtNum } from '../components/Charts';
import { PageHeader, StatTile } from '../components/UI';
import { fmtDate } from '../utils/helpers';
import InfoDot from '../components/InfoDot';

// Platform Organizations (tenant management).
const STATUS_STYLE = {
  active:    { background:'var(--success-light)', color:'var(--success)' },
  suspended: { background:'var(--danger-light)',  color:'var(--danger)' },
  pending:   { background:'var(--warning-light)', color:'var(--warning)' },
};


/*
 * How an organisation is behaving, as distinct from what an operator did to it. `inactive`
 * here means "no sign-in for N days" and carries no consequence - the badge exists so a
 * quiet account is noticed before renewal, not so the platform can act on it.
 */
function ActivityBadge({ ten, t }) {
  const TONE = {
    active:          { bg:'var(--success-light)', fg:'var(--success)' },
    inactive:        { bg:'var(--warning-light)', fg:'var(--warning)' },
    on_hold:         { bg:'var(--danger-light)',  fg:'var(--danger)'  },
    pending:         { bg:'var(--info-light)',    fg:'var(--info)'    },
    never_logged_in: { bg:'var(--chip-bg)',       fg:'var(--text-muted)' },
  };
  const state = ten.activity_state || 'active';
  const tone = TONE[state] || TONE.never_logged_in;
  const label = {
    active: t('pa.act_active'), inactive: t('pa.act_inactive'), on_hold: t('pa.act_on_hold'),
    pending: t('pa.act_pending'), never_logged_in: t('pa.act_never'),
  }[state] || state;

  const days = ten.days_since_login;
  const sub = days == null ? null : days === 0 ? t('pa.act_today') : t('pa.act_days_ago').replace('{days}', days);

  return (
    <div>
      <span
        title={state === 'inactive' ? t('pa.act_inactive_hint').replace('{days}', days ?? '?') : undefined}
        style={{ background:tone.bg,color:tone.fg,fontSize:10,padding:'3px 10px',borderRadius:20,
                 fontWeight:700,textTransform:'uppercase',whiteSpace:'nowrap' }}>
        {label}
      </span>
      {sub && <div style={{ fontSize:10.5,color:'var(--subtle)',marginTop:3 }}>{sub}</div>}
    </div>
  );
}

export default function PlatformDashPage() {
  const { user }      = useAuth();
  const { t }         = useLang();
  const { showToast } = useToast();
  const navigate      = useNavigate();

  const [tenants, setTenants] = useState([]);
  const [totals,  setTotals]  = useState({ orgs:0, ideas:0, implemented:0, qcms_pushed:0 });
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [search,  setSearch]  = useState('');
  const [status,  setStatus]  = useState('');
  const [activity, setActivity] = useState('');
  const [menuFor, setMenuFor] = useState(null);
  const [busy,    setBusy]    = useState(false);
  // Putting an organisation on hold signs every one of its users out at once, so it is
  // confirmed first rather than done on a single click from a menu.
  const [confirmHold, setConfirmHold] = useState(null);

  useEffect(() => { load(); }, []);

  // Close the row action menu on any outside click.
  useEffect(() => {
    if (menuFor === null) return undefined;
    const close = (e) => { if (!e.target.closest('[data-row-menu]')) setMenuFor(null); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuFor]);

  async function load() {
    setLoading(true); setError('');
    try {
      const res = await platformApi.tenants();
      if (res.data.success) {
        setTenants(res.data.tenants || []);
        setTotals(res.data.totals || { orgs:0, ideas:0, implemented:0, qcms_pushed:0 });
      }
      else setError(res.data.error || t('msg.fail_load'));
    } catch (err) { setError(err?.response?.data?.error || t('msg.fail_load')); }
    setLoading(false);
  }

  async function toggleStatus(ten, confirmed = false) {
    setMenuFor(null);
    if (ten.status === 'active' && !confirmed) { setConfirmHold(ten); return; }
    setConfirmHold(null);
    setBusy(true);
    const next = ten.status === 'active' ? 'suspended' : 'active';
    try {
      const res = await platformApi.updateTenant(ten.id, { status: next });
      if (res.data.success) {
        showToast(next === 'suspended' ? t('pa.suspended_ok') : t('pa.activated_ok'), 'success');
        await load();
      } else showToast(res.data.error || t('msg.server_error'), 'danger');
    } catch (err) {
      showToast(err?.response?.data?.error || t('msg.network_error'), 'danger');
    }
    setBusy(false);
  }

  const filtered = tenants.filter((ten) => {
    const q = search.trim().toLowerCase();
    const matchQ = !q || [ten.name, ten.slug, ten.admin_email, ten.admin_name]
      .some((v) => String(v || '').toLowerCase().includes(q));
    const matchAct = !activity || (ten.activity_state || 'active') === activity;
    return matchQ && (!status || ten.status === status) && matchAct;
  });

  const counts = {
    total:     tenants.length,
    active:    tenants.filter((x) => x.status === 'active').length,
    suspended: tenants.filter((x) => x.status === 'suspended').length,
    pending:   tenants.filter((x) => x.status === 'pending').length,
    // Gone quiet: signed in at some point, but not in the last few days.
    inactive:  tenants.filter((x) => x.activity_state === 'inactive').length,
    never:     tenants.filter((x) => x.activity_state === 'never_logged_in').length,
    users:     tenants.reduce((s, x) => s + (x.user_count || 0), 0),
    ideas:     tenants.reduce((s, x) => s + (x.idea_count || 0), 0),
  };

  // Chart data - a status donut and the busiest organisations by idea volume.
  const statusDonut = [
    { label: t('pa.status_active'),    value: counts.active,    color: STATUS_COLORS.active },
    { label: t('pa.status_suspended'), value: counts.suspended, color: STATUS_COLORS.suspended },
    { label: t('pa.status_pending'),   value: counts.pending,   color: STATUS_COLORS.pending },
  ].filter((d) => d.value > 0);
  const topByIdeas = [...tenants]
    .sort((a, b) => (b.idea_count || 0) - (a.idea_count || 0))
    .slice(0, 6)
    .filter((o) => (o.idea_count || 0) > 0);

  // Client-side CSV: this data is already in the browser, so exporting it needs no endpoint.
  function exportCsv() {
    const cols = ['name', 'slug', 'status', 'activity_state', 'days_since_login', 'admin_name', 'admin_email', 'user_count', 'idea_count', 'implemented_count', 'last_activity'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(','), ...filtered.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'ifqm-organisations.csv');
  }

  return (
    <div className="page-enter">
      <PageHeader title={t('pa.tenant_mgmt')} subtitle={t('pa.tenant_mgmt_sub')}
        actions={<button className="btn btn-primary" onClick={() => setShowCreate(true)}>{t('pa.new_org')}</button>} />

      <div className="stat-grid" id="pa-kpi-strip">
        <StatTile icon="building" tone="primary" label={t('pa.kpi_total_orgs')} value={fmtNum(counts.total)} />
        <StatTile icon="check" tone="success" label={t('pa.active_orgs')} value={fmtNum(counts.active)} />
        <StatTile icon="pause" tone="danger" label={t('pa.kpi_suspended')} value={fmtNum(counts.suspended)} />
        <StatTile icon="users" tone="info" label={t('pa.total_users')} value={fmtNum(counts.users)} />
        <StatTile icon="bulb" tone="warning" label={t('pa.ideas_submitted')} value={fmtNum(counts.ideas)} />
        <StatTile icon="star" tone="accent" label={t('pa.kpi_implemented')} value={fmtNum(totals.implemented)} />
        <StatTile icon="send" tone="info" label={t('pa.qcms_pushed')} value={fmtNum(totals.qcms_pushed)} />
        {/* Inactivity is reported, never acted upon - it is here so the platform team can pick up the phone. */}
        <StatTile icon="clock" tone="warning" label={t('pa.kpi_inactive')} value={fmtNum(counts.inactive)} />
        <StatTile icon="alert" tone="danger" label={t('pa.kpi_never_login')} value={fmtNum(counts.never)} />
      </div>

      {!loading && !error && tenants.length > 0 && (
        <div className="viz-grid">
          <ChartCard title={t('pa.chart_status')} subtitle={t('pa.chart_status_sub')}
            figure={fmtNum(counts.total)} figureLabel={t('nav.organisations')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={{ columns: [t('table.status'), t('nav.organisations')], rows: statusDonut.map((d) => [d.label, fmtNum(d.value)]) }}>
            <div className="viz-donut-row">
              <Donut size={160} data={statusDonut} centerValue={fmtNum(counts.total)} centerLabel={t('nav.organisations')} ariaLabel={t('pa.chart_status')} />
              <div style={{ flex: 1, minWidth: 150 }}><Legend items={statusDonut} /></div>
            </div>
          </ChartCard>
          <ChartCard title={t('pa.chart_ideas_by_org')} subtitle={t('pa.top_orgs_volume')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={{ columns: [t('pa.col_company'), t('pa.col_ideas'), t('pa.col_users')], rows: topByIdeas.map((o) => [o.name, fmtNum(o.idea_count || 0), fmtNum(o.user_count || 0)]) }}>
            {topByIdeas.length
              ? <BarList data={topByIdeas.map((o) => ({ label: o.name, value: o.idea_count || 0, sub: `${fmtNum(o.user_count || 0)} ${t('pa.col_users').toLowerCase()}`, id: o.id, name: o.name }))}
                  onSelect={(d) => navigate(`/platform/tenants/${d.id}?name=${encodeURIComponent(d.name)}`)} />
              : <div className="empty-state">{t('pa.no_activity')}</div>}
          </ChartCard>
        </div>
      )}

      {/* Toolbar */}
      <div className="card" style={{ marginTop:18,display:'flex',gap:10,alignItems:'center',flexWrap:'wrap' }}>
        <input
          className="form-control"
          style={{ flex:'1 1 240px',minWidth:200 }}
          placeholder={t('pa.search_ph')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-control" style={{ width:170 }} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('pa.all_status')}</option>
          <option value="active">{t('pa.status_active')}</option>
          <option value="suspended">{t('pa.status_suspended')}</option>
          <option value="pending">{t('pa.status_pending')}</option>
        </select>
        <select className="form-control" style={{ width:190 }} value={activity} onChange={(e) => setActivity(e.target.value)}>
          <option value="">{t('pa.all_activity')}</option>
          <option value="active">{t('pa.act_active')}</option>
          <option value="inactive">{t('pa.act_inactive')}</option>
          <option value="never_logged_in">{t('pa.act_never')}</option>
          <option value="on_hold">{t('pa.act_on_hold')}</option>
        </select>
        <button className="btn btn-outline" onClick={exportCsv} disabled={!filtered.length}>{t('pa.export_csv')}</button>
      </div>

      {loading && <div className="empty-state"><div className="spinner"></div></div>}
      {error   && <div className="alert alert-danger">{error}</div>}

      {!loading && !error && (
        <div className="card" id="pa-tenant-list" style={{ marginTop:18,overflowX:'auto' }}>
          <div style={{ display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12 }}>
            <div className="card-title" style={{ margin:0 }}>{t('pa.registered_orgs')}</div>
            <div style={{ fontSize:12,color:'var(--subtle)' }}>
              {t('pa.org_count', { n: filtered.length })}
            </div>
          </div>

          {!filtered.length ? (
            <div className="empty-state">{tenants.length ? t('pa.no_match') : t('pa.no_tenants')}</div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t('pa.col_company')}</th>
                  <th>{t('pa.col_admin')}</th>
                  <th>{t('pa.col_users')}</th>
                  <th>{t('pa.col_ideas')}</th>
                  <th>{t('pa.qcms_pushed')}<InfoDot term="qcms_pushed" /></th>
                  <th>{t('table.status')}<InfoDot term="on_hold" /></th>
                  <th>{t('pa.activity')}<InfoDot term="activity_state" /></th>
                  <th>{t('platform.last_activity')}</th>
                  <th style={{ textAlign:'right' }}>{t('pa.col_actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((ten, rowIdx) => (
                  <tr key={ten.id}>
                    <td>
                      <div style={{ fontWeight:700,color:'var(--heading)' }}>{ten.name}</div>
                      <div style={{ fontSize:11,color:'var(--subtle)',textTransform:'uppercase',letterSpacing:.5 }}>
                        {ten.slug}{ten.is_default ? ` · ${t('pa.default_org')}` : ''}
                      </div>
                    </td>
                    <td>
                      {ten.admin_name
                        ? <>
                            <div style={{ fontSize:13 }}>{ten.admin_name}</div>
                            <div style={{ fontSize:11,color:'var(--subtle)' }}>{ten.admin_email}</div>
                          </>
                        : <span style={{ color:'var(--subtle)' }}>-</span>}
                    </td>
                    <td style={{ fontWeight:700 }}>{ten.user_count ?? 0}</td>
                    <td style={{ fontWeight:700 }}>{ten.idea_count ?? 0}</td>
                    <td style={{ fontWeight:700,color:'var(--info)' }}>{ten.qcms_pushed_count ?? 0}</td>
                    <td>
                      {/* Operator-set state. "suspended" in the database reads as "On Hold" everywhere a human sees it. */}
                      <span style={{ ...(STATUS_STYLE[ten.status] || {}),fontSize:10,padding:'3px 10px',borderRadius:20,fontWeight:700,textTransform:'uppercase' }}>
                        {t(`pa.status_${ten.status}`) || ten.status}
                      </span>
                      {ten.db_error && (
                        <div style={{ fontSize:10,color:'var(--danger)',marginTop:3 }}>{t('platform.db_error')}</div>
                      )}
                    </td>
                    {/* Derived from sign-ins, separate from the status above. */}
                    <td><ActivityBadge ten={ten} t={t} /></td>
                    <td style={{ fontSize:12,color:'var(--subtext)' }}>
                      {ten.last_activity ? fmtDate(ten.last_activity) : t('pa.no_activity')}
                    </td>
                    <td style={{ textAlign:'right',position:'relative' }} data-row-menu>
                      <button
                        className="btn btn-outline btn-sm"
                        disabled={busy}
                        onClick={() => setMenuFor(menuFor === ten.id ? null : ten.id)}
                        aria-label={t('pa.col_actions')}
                      >⋮</button>
                      {menuFor === ten.id && (
                        <div style={{
                          position:'absolute',right:0,zIndex:20,minWidth:190,textAlign:'left',
                          // The list card scrolls horizontally, and a box with overflow-x:auto cannot keep
                          // overflow-y:visible - the browser promotes it to auto, so a menu hanging below the last
                          // row was clipped away entirely.
                          ...(rowIdx >= filtered.length - 2 && filtered.length > 2
                            ? { bottom:'100%', marginBottom:4 }
                            : { top:'100%', marginTop:4 }),
                          // Was var(--card), which this design system does not define - the menu rendered with a
                          // transparent background over the table, so it looked like the button did nothing at all.
                          background:'var(--surface)',border:'1px solid var(--border)',borderRadius:'var(--r)',
                          boxShadow:'var(--shadow-lg)',padding:6,
                        }}>
                          <MenuItem onClick={() => navigate(`/platform/tenants/${ten.id}?name=${encodeURIComponent(ten.name)}`)}>
                            {t('pa.action_view')}
                          </MenuItem>
                          <MenuItem onClick={() => toggleStatus(ten)} disabled={ten.is_default && ten.status === 'active'}>
                            {ten.status === 'active' ? t('pa.suspend') : t('pa.activate')}
                          </MenuItem>
                          {/* Reset and delete both need confirmation, so they live on the detail page rather than one click deep here. */}
                          <MenuItem onClick={() => navigate(`/platform/tenants/${ten.id}?name=${encodeURIComponent(ten.name)}`)}>
                            {t('pa.action_manage')}
                          </MenuItem>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div style={{ fontSize:11,color:'var(--subtle)',marginTop:14,lineHeight:1.6 }}>{t('pa.privacy_note')}</div>

      {showCreate && (
        <CreateOrgModal t={t} onClose={() => setShowCreate(false)}
          onCreated={(res) => {
            setShowCreate(false); load();
            showToast(`${t('pa.created')} · ${t('pa.org_slug')}: ${res.slug} · ${t('pa.admin_email')}: ${res.admin_email}`, 'success');
          }} />
      )}

      {confirmHold && (
        <div className="modal-overlay open" onClick={(e) => e.target === e.currentTarget && setConfirmHold(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="hold-title" style={{ maxWidth: 460 }}>
            <div className="modal-header"><span id="hold-title">{t('pa.hold_confirm_title', { name: confirmHold.name })}</span>
              <button className="modal-close" onClick={() => setConfirmHold(null)} aria-label={t('btn.cancel')}>✕</button></div>
            <div className="modal-body"><p style={{ margin: 0, lineHeight: 1.6 }}>{t('pa.hold_confirm_body')}</p></div>
            <div className="modal-footer">
              <button className="btn btn-outline" onClick={() => setConfirmHold(null)}>{t('btn.cancel')}</button>
              <button className="btn btn-danger" disabled={busy} onClick={() => toggleStatus(confirmHold, true)}>{t('pa.suspend')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MenuItem({ children, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        display:'block',width:'100%',textAlign:'left',padding:'8px 10px',fontSize:13,
        background:'none',border:'none',borderRadius:6,cursor:disabled ? 'not-allowed' : 'pointer',
        color:disabled ? 'var(--subtle)' : 'var(--text)',
      }}
      onMouseEnter={(e) => { if (!disabled) e.currentTarget.style.background = 'var(--bg)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
    >
      {children}
    </button>
  );
}

function CreateOrgModal({ onClose, onCreated, t }) {
  const [orgName,    setOrgName]    = useState('');
  const [slug,       setSlug]       = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [adminName,  setAdminName]  = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPass,  setAdminPass]  = useState('');
  const [error,      setError]      = useState('');
  const [saving,     setSaving]     = useState(false);

  function handleOrgNameChange(v) {
    setOrgName(v);
    if (!slugEdited) setSlug(v.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''));
  }

  async function handleSubmit() {
    const code = slug.replace(/^-+|-+$/g, '');
    const missing = [[orgName, t('pa.org_name')], [code, t('pa.org_slug')], [adminName, t('pa.admin_name')],
      [adminEmail, t('pa.admin_email')], [adminPass, t('pa.admin_password')]].filter(([v]) => !String(v).trim()).map(([, l]) => l);
    if (missing.length) { setError(`${t('pa.all_required')} (${missing.join(', ')})`); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) { setError(t('pa.bad_email')); return; }
    if (adminPass.length < 12) { setError(t('pa.short_password')); return; }
    setSaving(true); setError('');
    try {
      const res = await platformApi.createTenant({ org_name: orgName, slug: code, admin_name: adminName, admin_email: adminEmail, admin_password: adminPass });
      if (res.data.success) {
        onCreated(res.data);
      } else { setError(res.data.error || t('pa.create_failed')); }
    } catch (err) {
      // axios throws on every non-2xx, so this branch - not the one above - is what runs for a
      // rejected create.
      setError(err?.response?.data?.error || t('msg.server_error'));
    }
    setSaving(false);
  }

  return (
    <div className="modal-overlay open" onClick={e => e.target===e.currentTarget && onClose()}>
      <div className="modal" id="modal-create-org" style={{ maxWidth:480 }}>
        <div className="modal-header">
          <span>{t('pa.create_title')}</span>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          {error && <div className="alert alert-danger" id="create-org-error">{error}</div>}
          <div className="form-group"><label>{t('pa.org_name')} *</label>
            <input className="form-control" id="co-org-name" value={orgName} onChange={e => handleOrgNameChange(e.target.value)} /></div>
          <div className="form-group"><label>{t('pa.org_slug')} *<InfoDot term="org_code" /></label>
            <input className="form-control" id="co-slug" value={slug}
              onChange={e => { setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-')); setSlugEdited(true); }} />
            <div style={{ fontSize:11,color:'var(--subtle)',marginTop:3 }}>{t('pa.slug_hint')}{slug||'your-code'}</div>
          </div>
          <div style={{ fontSize:13,fontWeight:600,color:'var(--heading)',margin:'14px 0 10px' }}>{t('pa.admin_account')}</div>
          <div className="form-group"><label>{t('pa.admin_name')} *</label>
            <input className="form-control" id="co-admin-name" value={adminName} onChange={e => setAdminName(e.target.value)} /></div>
          <div className="form-group"><label>{t('pa.admin_email')} *</label>
            <input className="form-control" type="email" id="co-admin-email" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} /></div>
          <div className="form-group"><label>{t('pa.admin_password')} *</label>
            <input className="form-control" type="password" id="co-admin-pass" value={adminPass} onChange={e => setAdminPass(e.target.value)} /></div>
        </div>
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>{t('btn.cancel')}</button>
          <button className="btn btn-primary" id="co-submit-btn" disabled={saving} onClick={handleSubmit}>
            {saving ? t('pa.creating') : t('pa.create_btn')}
          </button>
        </div>
      </div>
    </div>
  );
}
