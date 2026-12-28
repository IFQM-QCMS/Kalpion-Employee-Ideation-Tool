/*
 * The organisation's approval path, in the form an admin actually thinks about it: "an idea
 * goes to the Team Lead, then the Plant Head". Presets for the common shapes, a visual path
 * with the people who hold each step, and a plain-language preview of where each person's
 * idea will go - computed with the same rules the server routes by (ideaService ROUTING
 * RULES), so what this screen says is what will happen.
 */
import { useMemo, useState } from 'react';
import { formatRole } from '../utils/helpers';

export const STAGE_ROLE = {
  team_lead: 'team_lead',
  immediate_manager: 'manager',
  project_lead: 'project_lead',
  department_manager: 'department_manager',
  senior_manager: 'senior_manager',
  plant_head: 'plant_head',
  executive: 'executive',
};
export const STAGE_OPTIONS = Object.keys(STAGE_ROLE);

const PRESETS = [
  { key: 'two',   stages: ['team_lead', 'plant_head'] },
  { key: 'three', stages: ['team_lead', 'department_manager', 'plant_head'] },
  { key: 'four',  stages: ['team_lead', 'immediate_manager', 'department_manager', 'plant_head'] },
];

/* Mirror of the server's routing, for the preview. */
function routeFor(authorRole, approvers, holderCount) {
  let last = -1;
  approvers.forEach((s, i) => { if (STAGE_ROLE[s] === authorRole) last = i; });
  const start = last < 0 ? 0 : last + 1;
  const path = approvers.slice(start).filter((s) => holderCount(s) > 0);
  return path;
}

export default function ApprovalPathEditor({
  t, stages, setStages, labels, setLabels, users, saving, msg, onSave, onReset,
}) {
  const [adding, setAdding] = useState('');
  const [renaming, setRenaming] = useState(false);

  const approvers = stages.filter((s) => s !== 'originator');
  const name = (k) => labels[k]?.trim() || t(`stage.${k}`);

  const holdersByRole = useMemo(() => {
    const m = {};
    for (const u of users) {
      if (u.status === 'inactive') continue;
      (m[u.role] ||= []).push(u);
    }
    return m;
  }, [users]);
  const holders = (stage) => holdersByRole[STAGE_ROLE[stage]] || [];
  const holderCount = (stage) => holders(stage).length;

  const setApprovers = (list) => setStages(['originator', ...list]);
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= approvers.length) return;
    const next = [...approvers];
    [next[i], next[j]] = [next[j], next[i]];
    setApprovers(next);
  };
  const remove = (s) => {
    if (approvers.length <= 1) return;
    setApprovers(approvers.filter((x) => x !== s));
  };
  const add = () => {
    if (!adding || approvers.includes(adding)) return;
    setApprovers([...approvers, adding]);
    setAdding('');
  };

  const activePreset = PRESETS.find((p) => p.stages.join() === approvers.join())?.key;
  const vacant = approvers.filter((s) => holderCount(s) === 0);

  // Who to show in the preview: an ordinary employee, then everyone who holds a step.
  const previewRoles = ['employee', ...approvers.map((s) => STAGE_ROLE[s])];

  return (
    <div className="card" style={{ marginBottom: 20 }}>
      <div className="card-title">{t('ap.title')}</div>
      <div style={{ fontSize: 13, color: 'var(--subtle)', marginBottom: 16 }}>{t('ap.sub')}</div>

      {/* 1. Quick choices */}
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t('ap.quick')}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        {PRESETS.map((p) => (
          <button key={p.key} type="button"
            className={`btn btn-sm ${activePreset === p.key ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setApprovers(p.stages)}
            title={p.stages.map(name).join(' → ')}>
            {t(`ap.preset_${p.key}`)}
            <span style={{ fontWeight: 400, opacity: .8, marginLeft: 6 }}>
              ({p.stages.map(name).join(' → ')})
            </span>
          </button>
        ))}
      </div>

      {/* 2. The path */}
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t('ap.path')}</div>
      <div className="ap-flow">
        <div className="ap-node ap-start">
          <div className="ap-node-title">{t('ap.submitter')}</div>
          <div className="ap-node-sub">{t('ap.submitter_sub')}</div>
        </div>
        {approvers.map((s, i) => {
          const hs = holders(s);
          const final = i === approvers.length - 1;
          return (
            <div key={s} className="ap-step">
              <span className="ap-arrow" aria-hidden="true">→</span>
              <div className={`ap-node ${final ? 'ap-final' : ''} ${hs.length ? '' : 'ap-vacant'}`}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
                  <span className="ap-step-no">{t('ap.step', { n: i + 1 })}{final ? ` · ${t('ap.final')}` : ''}</span>
                  <span style={{ display: 'flex', gap: 2 }}>
                    <button type="button" className="ap-icon" disabled={i === 0} onClick={() => move(i, -1)}
                      aria-label={t('ap.move_earlier')} title={t('ap.move_earlier')}>←</button>
                    <button type="button" className="ap-icon" disabled={final} onClick={() => move(i, 1)}
                      aria-label={t('ap.move_later')} title={t('ap.move_later')}>→</button>
                    <button type="button" className="ap-icon ap-remove" disabled={approvers.length <= 1}
                      onClick={() => remove(s)} aria-label={t('btn.remove')} title={t('btn.remove')}>✕</button>
                  </span>
                </div>
                {renaming ? (
                  <input className="form-control" style={{ height: 30, fontSize: 13, marginTop: 4 }}
                    value={labels[s] ?? ''} placeholder={t(`stage.${s}`)} maxLength={60}
                    aria-label={t('hier.rename_stage')}
                    onChange={(e) => setLabels((prev) => ({ ...prev, [s]: e.target.value }))} />
                ) : (
                  <div className="ap-node-title">{name(s)}</div>
                )}
                <div className="ap-node-sub">
                  {hs.length
                    ? `${hs.slice(0, 3).map((u) => u.name).join(', ')}${hs.length > 3 ? ` ${t('ap.and_more', { n: hs.length - 3 })}` : ''}`
                    : t('ap.nobody', { role: formatRole(STAGE_ROLE[s], t) })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '12px 0 20px' }}>
        {STAGE_OPTIONS.some((s) => !approvers.includes(s)) && (
          <>
            <select className="form-control" style={{ width: 240 }} value={adding}
              onChange={(e) => setAdding(e.target.value)} aria-label={t('ap.add')}>
              <option value="">{t('ap.add')}…</option>
              {STAGE_OPTIONS.filter((s) => !approvers.includes(s)).map((s) => (
                <option key={s} value={s}>
                  {name(s)} — {holderCount(s) ? t('ap.n_people', { n: holderCount(s) }) : t('ap.nobody_short')}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-outline btn-sm" disabled={!adding} onClick={add}>
              + {t('ap.add_btn')}
            </button>
          </>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRenaming((v) => !v)}>
          {renaming ? t('hier.rename_done') : t('ap.rename')}
        </button>
      </div>

      {vacant.length > 0 && (
        <div className="alert alert-warning" style={{ fontSize: 13, marginBottom: 16 }}>
          {t('ap.vacant_warning', { stages: vacant.map(name).join(', ') })}
        </div>
      )}

      {/* 3. What will happen, in plain words */}
      <div className="ap-preview">
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t('ap.preview')}</div>
        {[...new Set(previewRoles)].map((role) => {
          const path = routeFor(role, approvers, holderCount);
          return (
            <div key={role} className="ap-preview-row">
              <span className="ap-preview-who">{t('ap.idea_by', { role: formatRole(role, t) })}</span>
              <span>
                {path.length
                  ? path.map(name).join(' → ') + ` (${t('ap.final_short')})`
                  : t('ap.to_manager')}
              </span>
            </div>
          );
        })}
        <div style={{ fontSize: 12, color: 'var(--subtle)', marginTop: 8 }}>{t('ap.rules_note')}</div>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 16 }}>
        <button className="btn btn-primary btn-sm" disabled={saving} onClick={onSave}>
          {saving ? t('btn.saving') : t('ap.save')}
        </button>
        <button className="btn btn-outline btn-sm" onClick={onReset}>{t('hier.reset_defaults')}</button>
        <span style={{ fontSize: 12, color: 'var(--subtle)' }}>{t('ap.applies_all')}</span>
        {msg && <span style={{ fontSize: 13, color: msg.ok ? 'var(--success)' : 'var(--danger)' }}>{msg.text}</span>}
      </div>
    </div>
  );
}
