import { useEffect, useState } from 'react';
import { platformApi } from '../services/api';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { PageHeader } from '../components/UI';
import { fmtDateTime } from '../utils/helpers';

/*
 * Announcements from IFQM: a banner at the top of every page inside the chosen organisations,
 * for everyone or only their admins, between two dates. Plain text, never HTML.
 */

const LEVEL_COLOR = { info: 'var(--info, #2f6fd6)', success: 'var(--success)', warning: 'var(--warning)', critical: 'var(--danger)' };
const STATE_COLOR = { live: 'var(--success)', scheduled: 'var(--info, #2f6fd6)', ended: 'var(--subtle)', archived: 'var(--subtle)' };

const EMPTY = {
  title: '', body: '', level: 'info', audience: 'all', tenant_ids: [], roles: 'everyone',
  link_url: '', link_label: '', starts_at: '', ends_at: '', dismissible: true, notify_admins: false,
};

// DATETIME (UTC) from the server -> value for <input type="datetime-local"> in India time.
const toLocalInput = (v) => {
  if (!v) return '';
  const d = new Date(`${String(v).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 16);
};
const utcText = (v) => (v ? fmtDateTime(`${String(v).replace(' ', 'T')}Z`) : '');

function Editor({ t, initial, orgs, onClose, onSaved }) {
  const { showToast } = useToast();
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const toggleOrg = (id) => setF({ ...f, tenant_ids: f.tenant_ids.includes(id) ? f.tenant_ids.filter((x) => x !== id) : [...f.tenant_ids, id] });

  async function save() {
    setBusy(true); setError('');
    try {
      const body = { ...f, starts_at: f.starts_at || null, ends_at: f.ends_at || null };
      const res = f.id ? await platformApi.updateAnnouncement(f.id, body) : await platformApi.createAnnouncement(body);
      if (res.data.success) {
        showToast(res.data.notified ? t('ann.saved_notified', { n: res.data.notified }) : res.data.message, 'success');
        onSaved();
      } else setError(res.data.error || t('msg.server_error'));
    } catch (e) {
      setError(e?.response?.data?.error || t('msg.network_error'));
    }
    setBusy(false);
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 640 }}>
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>{f.id ? t('ann.edit') : t('ann.new')}</h3>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          {error && <div className="alert alert-danger">{error}</div>}
          <div className="form-group">
            <label htmlFor="ann-title">{t('ann.f_title')}</label>
            <input id="ann-title" className="form-control" maxLength={160} value={f.title} onChange={set('title')} placeholder={t('ann.f_title_ph')} />
          </div>
          <div className="form-group">
            <label htmlFor="ann-body">{t('ann.f_body')}</label>
            <textarea id="ann-body" className="form-control" rows={3} maxLength={2000} value={f.body || ''} onChange={set('body')} />
          </div>
          <div className="form-group">
            <label>{t('ann.f_level')}</label>
            <div className="tabs-inline">
              {['info', 'success', 'warning', 'critical'].map((l) => (
                <button key={l} type="button" className={`tab-pill ${f.level === l ? 'active' : ''}`} onClick={() => set('level')(l)}>
                  <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: LEVEL_COLOR[l], marginRight: 6 }} />
                  {t(`ann.level_${l}`)}
                </button>
              ))}
            </div>
            {f.level === 'critical' && <div className="pb-explain">{t('ann.critical_hint')}</div>}
          </div>
          <div className="form-group">
            <label>{t('ann.f_audience')}</label>
            <div className="tabs-inline">
              <button type="button" className={`tab-pill ${f.audience === 'all' ? 'active' : ''}`} onClick={() => set('audience')('all')}>{t('ann.all_orgs')}</button>
              <button type="button" className={`tab-pill ${f.audience === 'selected' ? 'active' : ''}`} onClick={() => set('audience')('selected')}>{t('ann.some_orgs')}</button>
            </div>
            {f.audience === 'selected' && (
              <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 8, marginTop: 8 }}>
                {orgs.map((o) => (
                  <label key={o.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '3px 0' }}>
                    <input type="checkbox" checked={f.tenant_ids.includes(o.id)} onChange={() => toggleOrg(o.id)} />
                    {o.name} <span style={{ color: 'var(--subtle)', fontSize: 11 }}>{o.slug}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="form-group">
            <label>{t('ann.f_roles')}</label>
            <div className="tabs-inline">
              <button type="button" className={`tab-pill ${f.roles === 'everyone' ? 'active' : ''}`} onClick={() => set('roles')('everyone')}>{t('ann.everyone')}</button>
              <button type="button" className={`tab-pill ${f.roles === 'admins' ? 'active' : ''}`} onClick={() => set('roles')('admins')}>{t('ann.admins_only')}</button>
            </div>
          </div>
          <div className="form-row" style={{ gap: 12 }}>
            <div className="form-group">
              <label htmlFor="ann-start">{t('ann.f_start')}</label>
              <input id="ann-start" type="datetime-local" className="form-control" value={f.starts_at} onChange={set('starts_at')} />
            </div>
            <div className="form-group">
              <label htmlFor="ann-end">{t('ann.f_end')}</label>
              <input id="ann-end" type="datetime-local" className="form-control" value={f.ends_at} onChange={set('ends_at')} />
            </div>
          </div>
          <div className="pb-explain" style={{ marginTop: -6, marginBottom: 12 }}>{t('ann.dates_hint')}</div>
          <div className="form-row" style={{ gap: 12 }}>
            <div className="form-group">
              <label htmlFor="ann-link">{t('ann.f_link')}</label>
              <input id="ann-link" className="form-control" value={f.link_url || ''} onChange={set('link_url')} placeholder="https://… or /help" />
            </div>
            <div className="form-group">
              <label htmlFor="ann-link-label">{t('ann.f_link_label')}</label>
              <input id="ann-link-label" className="form-control" maxLength={60} value={f.link_label || ''} onChange={set('link_label')} placeholder={t('ann.open')} />
            </div>
          </div>
          {f.level !== 'critical' && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 6 }}>
              <input type="checkbox" checked={!!f.dismissible} onChange={set('dismissible')} /> {t('ann.f_dismissible')}
            </label>
          )}
          {!f.id && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={!!f.notify_admins} onChange={set('notify_admins')} /> {t('ann.f_notify')}
            </label>
          )}

          {/* What it will look like. */}
          {f.title.trim() && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 11, color: 'var(--subtle)', marginBottom: 4 }}>{t('ann.preview')}</div>
              <div style={{ border: `1px solid ${LEVEL_COLOR[f.level]}`, borderLeft: `4px solid ${LEVEL_COLOR[f.level]}`, borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: LEVEL_COLOR[f.level], textTransform: 'uppercase' }}>{t('ann.from_ifqm')}</div>
                <div style={{ fontWeight: 700 }}>{f.title}</div>
                {f.body && <div style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{f.body}</div>}
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>{t('btn.cancel')}</button>
          <button className="btn btn-primary" disabled={busy || f.title.trim().length < 3} onClick={save}>
            {f.id ? t('btn.save') : t('ann.publish')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PlatformAnnouncementsPage() {
  const { t } = useLang();
  const { showToast } = useToast();
  const [list, setList] = useState(null);
  const [orgs, setOrgs] = useState([]);
  const [editing, setEditing] = useState(null);

  async function load() {
    try {
      const [a, o] = await Promise.all([platformApi.announcements(), platformApi.billingOverview()]);
      setList(a.data.announcements || []);
      setOrgs((o.data.organisations || []).map((x) => ({ id: x.id, name: x.name, slug: x.slug })));
    } catch (e) {
      showToast(e?.response?.data?.error || t('msg.network_error'), 'danger');
      setList([]);
    }
  }
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  async function act(fn, ok) {
    try { const r = await fn(); showToast(r.data.message || ok, 'success'); load(); }
    catch (e) { showToast(e?.response?.data?.error || t('msg.network_error'), 'danger'); }
  }

  const orgName = (id) => orgs.find((o) => o.id === id)?.name || `#${id}`;

  return (
    <>
      <PageHeader title={t('ann.title')} subtitle={t('ann.subtitle')}
        actions={<button className="btn btn-primary" onClick={() => setEditing({ ...EMPTY })}>{t('ann.new')}</button>} />
      {list === null ? <div className="empty-state"><div className="spinner"></div></div> : !list.length ? (
        <div className="card"><div className="empty-state">{t('ann.none')}</div></div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {list.map((a) => (
            <div key={a.id} className="card" style={{ margin: 0, borderLeft: `4px solid ${LEVEL_COLOR[a.level]}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <b>{a.title}</b>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: STATE_COLOR[a.state] }}>● {t(`ann.state_${a.state}`)}</span>
                    <span style={{ fontSize: 11.5, color: 'var(--subtle)' }}>{t(`ann.level_${a.level}`)}</span>
                  </div>
                  {a.body && <div style={{ fontSize: 13, whiteSpace: 'pre-line', marginTop: 4 }}>{a.body}</div>}
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                    {a.audience === 'all' ? t('ann.all_orgs') : a.tenant_ids.map(orgName).join(', ')}
                    {' · '}{a.roles === 'admins' ? t('ann.admins_only') : t('ann.everyone')}
                    {' · '}{a.starts_at ? t('ann.from_date', { d: utcText(a.starts_at) }) : t('ann.from_now')}
                    {' · '}{a.ends_at ? t('ann.until_date', { d: utcText(a.ends_at) }) : t('ann.no_end')}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--subtle)', marginTop: 2 }}>
                    {t('ann.by', { who: a.created_by_name || 'IFQM', d: utcText(a.created_at) })}
                    {a.notified_at ? ` · ${t('ann.bell_sent')}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <button className="btn btn-outline btn-sm" onClick={() => setEditing({
                    ...EMPTY, ...a, body: a.body || '', link_url: a.link_url || '', link_label: a.link_label || '',
                    starts_at: toLocalInput(a.starts_at), ends_at: toLocalInput(a.ends_at),
                  })}>{t('btn.edit')}</button>
                  {a.status === 'active'
                    ? <button className="btn btn-outline btn-sm" onClick={() => act(() => platformApi.updateAnnouncement(a.id, { status: 'archived' }))}>{t('ann.take_down')}</button>
                    : <button className="btn btn-outline btn-sm" onClick={() => act(() => platformApi.updateAnnouncement(a.id, { status: 'active' }))}>{t('ann.restore')}</button>}
                  <button className="btn btn-outline btn-sm" style={{ color: 'var(--danger)' }}
                    onClick={() => { if (window.confirm(t('ann.delete_confirm'))) act(() => platformApi.deleteAnnouncement(a.id)); }}>{t('btn.delete')}</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <Editor t={t} initial={editing} orgs={orgs} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </>
  );
}
