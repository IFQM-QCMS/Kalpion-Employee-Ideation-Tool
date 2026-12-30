import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { ideasApi, usersApi, errorMessage } from '../services/api';
import { fmtDate } from '../utils/helpers';
import InfoDot from './InfoDot';

/*
 * After approval: who carries the idea out, by when, how far it has got, what it actually saved -
 * and "mark implemented" once it is in place. The server had all of this from the start; no
 * screen ever called it, so savings were never recorded and nothing could reach Implemented.
 *
 * Editing: managers and above (and the org admin), never the idea's own authors - the server
 * enforces the same. Marking implemented is a decision, so admins are left out of it as with
 * every other decision (unless the idea was routed to them).
 */
const IMPL_ROLES = ['manager', 'department_manager', 'senior_manager', 'plant_head', 'executive', 'admin', 'super_admin'];
const STATUSES = ['not_started', 'in_progress', 'on_hold', 'completed'];
const ROI_TYPES = ['cost_saving', 'time_saving', 'quality_improvement', 'revenue_increase', 'other'];

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function ImplementationPanel({ idea, isSelf, onChanged }) {
  const { user } = useAuth();
  const { t } = useLang();
  const { showToast } = useToast();
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const canEdit = IMPL_ROLES.includes(user?.role) && !isSelf;
  const canMark = canEdit && !isAdmin && idea.status === 'Approved';

  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({});
  const [q, setQ] = useState('');
  const [people, setPeople] = useState([]);

  useEffect(() => {
    setF({
      status: idea.implementation_status || '',
      target: idea.implementation_target_date ? String(idea.implementation_target_date).slice(0, 10) : '',
      ownerId: idea.implementation_owner_id || '',
      ownerName: idea.implementation_owner_name || '',
      roi: idea.roi_value ?? '',
      roiType: idea.roi_type || '',
      roiNote: idea.roi_description || '',
    });
  }, [idea]);

  useEffect(() => {
    if (!editing || q.trim().length < 2) { setPeople([]); return undefined; }
    const h = setTimeout(() => {
      usersApi.list({ q: q.trim() }).then((r) => setPeople(r.data.users || r.data.data || [])).catch(() => setPeople([]));
    }, 250);
    return () => clearTimeout(h);
  }, [q, editing]);

  if (!['Approved', 'Implemented'].includes(idea.status)) return null;

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const hasAny = idea.implementation_status || idea.roi_value != null || idea.implementation_owner_id || idea.implementation_target_date;
  if (!canEdit && !hasAny) return null;

  async function save() {
    if (f.roi !== '' && !(Number(f.roi) >= 0)) { showToast(t('impl.err_roi'), 'warning'); return; }
    setBusy(true);
    try {
      const implChanged = (f.status || '') !== (idea.implementation_status || '')
        || (f.target || '') !== (idea.implementation_target_date ? String(idea.implementation_target_date).slice(0, 10) : '')
        || String(f.ownerId || '') !== String(idea.implementation_owner_id || '');
      const roiChanged = String(f.roi ?? '') !== String(idea.roi_value ?? '')
        || (f.roiType || '') !== (idea.roi_type || '') || (f.roiNote || '') !== (idea.roi_description || '');
      // Each save writes a line on the idea's timeline, so only what actually changed is sent.
      if (implChanged) await ideasApi.updateImplementation({
        idea_id: idea.id,
        implementation_status: f.status || null,
        implementation_target_date: f.target || null,
        implementation_owner_id: f.ownerId || null,
      });
      if (roiChanged) await ideasApi.updateRoi({
        idea_id: idea.id,
        roi_value: f.roi === '' ? '' : Number(f.roi),
        roi_type: f.roiType || null,
        roi_description: f.roiNote,
      });
      showToast(t('impl.saved'), 'success');
      setEditing(false);
      onChanged?.();
    } catch (e) { showToast(errorMessage(e, t('msg.error')), 'danger'); }
    setBusy(false);
  }

  async function markImplemented() {
    if (!window.confirm(t('impl.mark_confirm'))) return;
    setBusy(true);
    try {
      const r = await ideasApi.reviewAction({ idea_id: idea.id, decision: 'Implemented', comment: f.roiNote || '' });
      if (r.data.success === false) throw new Error(r.data.error);
      showToast(t('impl.marked'), 'success');
      onChanged?.();
    } catch (e) { showToast(errorMessage(e, t('msg.error')), 'danger'); }
    setBusy(false);
  }

  const statusLabel = (s) => (s ? t(`impl.s_${s}`) : '-');

  return (
    <div id="impl-panel" style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, marginBottom: 14, background: 'var(--surface-2, transparent)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <strong>{t('impl.title')}</strong>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canEdit && !editing && (
            <button type="button" className="btn btn-outline btn-sm" id="impl-edit" onClick={() => setEditing(true)}>{t('impl.update')}</button>
          )}
          {canMark && !editing && (
            <button type="button" className="btn btn-success btn-sm" id="impl-mark" disabled={busy} onClick={markImplemented}>{t('impl.mark')}</button>
          )}
        </div>
      </div>

      {!editing ? (
        <div className="form-row" style={{ rowGap: 6 }}>
          <div><strong>{t('impl.status')}:</strong> {statusLabel(idea.implementation_status)}</div>
          <div><strong>{t('impl.owner')}:</strong> {idea.implementation_owner_name || '-'}</div>
          <div><strong>{t('impl.target')}:</strong> {idea.implementation_target_date ? fmtDate(idea.implementation_target_date) : '-'}</div>
          <div>
            <strong>{t('impl.roi')}<InfoDot term="roi" />:</strong>{' '}
            {idea.roi_value != null ? inr(idea.roi_value) : '-'}
            {idea.roi_type ? ` · ${t(`impl.r_${idea.roi_type}`)}` : ''}
          </div>
          {idea.roi_description && <div style={{ gridColumn: '1 / -1' }}>{idea.roi_description}</div>}
          {canEdit && idea.status === 'Approved' && !hasAny && (
            <div style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--subtle)' }}>{t('impl.empty_hint')}</div>
          )}
        </div>
      ) : (
        <>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="impl-status">{t('impl.status')}</label>
              <select id="impl-status" className="form-control" value={f.status} onChange={set('status')}>
                <option value="">-</option>
                {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="impl-target">{t('impl.target')}</label>
              <input id="impl-target" type="date" className="form-control" value={f.target} onChange={set('target')} />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="impl-owner">{t('impl.owner')}</label>
            {f.ownerId ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span>{f.ownerName}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF((p) => ({ ...p, ownerId: '', ownerName: '' }))}>{t('impl.change')}</button>
              </div>
            ) : (
              <>
                <input id="impl-owner" className="form-control" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('impl.owner_ph')} />
                {people.length > 0 && (
                  <div style={{ border: '1px solid var(--border)', borderRadius: 8, marginTop: 4, maxHeight: 160, overflowY: 'auto' }}>
                    {people.map((p) => (
                      <button type="button" key={p.id} className="btn btn-ghost btn-sm" style={{ display: 'block', width: '100%', textAlign: 'left' }}
                        onClick={() => { setF((x) => ({ ...x, ownerId: p.id, ownerName: p.name })); setQ(''); setPeople([]); }}>
                        {p.name}{p.department ? ` · ${p.department}` : ''}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="impl-roi">{t('impl.roi_input')}</label>
              <input id="impl-roi" type="number" min="0" step="1" inputMode="numeric" className="form-control" value={f.roi} onChange={set('roi')} />
            </div>
            <div className="form-group">
              <label htmlFor="impl-roi-type">{t('impl.roi_type')}</label>
              <select id="impl-roi-type" className="form-control" value={f.roiType} onChange={set('roiType')}>
                <option value="">-</option>
                {ROI_TYPES.map((r) => <option key={r} value={r}>{t(`impl.r_${r}`)}</option>)}
              </select>
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="impl-note">{t('impl.note')}</label>
            <textarea id="impl-note" rows="2" maxLength={1000} className="form-control" value={f.roiNote} onChange={set('roiNote')} placeholder={t('impl.note_ph')} />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => setEditing(false)}>{t('btn.cancel')}</button>
            <button type="button" className="btn btn-primary btn-sm" id="impl-save" disabled={busy} onClick={save}>{busy ? t('msg.loading') : t('btn.save')}</button>
          </div>
        </>
      )}
    </div>
  );
}
