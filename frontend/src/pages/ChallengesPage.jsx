/*
 * Challenges, made simple: "the organisation asks a question, people answer it with ideas".
 *
 * What was hard before: a challenge was created through three browser pop-up prompts (the
 * deadline typed as free text), the list was a dense table, and "Submit" opened a blank form
 * that did not know which challenge it was for. Now: one card per challenge saying what it
 * asks, how long is left and how many ideas it has; one button that opens the idea form with
 * the challenge already chosen; and a proper form to start one.
 */
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { useLiveRefresh } from '../context/LiveContext';
import { challengesApi, errorMessage } from '../services/api';
import { isPrivileged, fmtDate, parseServerDate, statusBadge, translateStatus } from '../utils/helpers';
import { PageHeader, EmptyState } from '../components/UI';

function daysLeft(deadline) {
  const due = parseServerDate(deadline);
  if (!due) return null;
  const end = new Date(due); end.setHours(23, 59, 59, 999);
  return Math.ceil((end.getTime() - Date.now()) / 86400000);
}

export default function ChallengesPage() {
  const { user }       = useAuth();
  const { t }          = useLang();
  const { showToast }  = useToast();
  const navigate       = useNavigate();
  const [list,    setList]    = useState([]);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');
  const [tab,     setTab]     = useState('open');
  const [showNew, setShowNew] = useState(false);
  const [openId,  setOpenId]  = useState(null);   // the challenge whose ideas are shown
  const [ideas,   setIdeas]   = useState({});     // id -> ideas[]
  const isPriv = isPrivileged(user?.role);

  useEffect(() => { load(); }, []);
  useLiveRefresh(() => load(true));

  async function load(quiet = false) {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await challengesApi.list();
      if (res.data.success) setList(res.data.challenges || []);
      else if (!quiet) setError(res.data.error || t('challenges.load_failed'));
    } catch (e) { if (!quiet) setError(errorMessage(e, t('challenges.load_failed'))); }
    setLoading(false);
  }

  async function setStatus(c, status) {
    if (status === 'closed' && !confirm(t('challenges.confirm_close'))) return;
    try {
      const res = await challengesApi.update({ id: c.id, status });
      if (res.data.success) {
        showToast(status === 'closed' ? t('challenges.closed') : t('ch.reopened'), 'success');
        load(true);
      } else showToast(res.data.error || t('msg.error'), 'danger');
    } catch (e) { showToast(errorMessage(e, t('msg.network_error')), 'danger'); }
  }

  async function toggleIdeas(c) {
    if (openId === c.id) { setOpenId(null); return; }
    setOpenId(c.id);
    try {
      const res = await challengesApi.get(c.id);
      setIdeas((m) => ({ ...m, [c.id]: res.data.challenge?.ideas || [] }));
    } catch { setIdeas((m) => ({ ...m, [c.id]: [] })); }
  }

  const isOpen = (c) => {
    const d = daysLeft(c.deadline);
    return c.status === 'active' && (d === null || d >= 0);
  };
  const open = list.filter(isOpen);
  const closed = list.filter((c) => !isOpen(c));
  const shown = tab === 'open' ? open : closed;

  return (
    <>
      <PageHeader title={t('nav.challenges')} subtitle={t('ch.sub')}
        actions={isPriv && (
          <button className="btn btn-primary" id="btn-new-challenge" onClick={() => setShowNew(true)}>
            {t('challenges.new')}
          </button>
        )} />

      {/* How it works, in one line - the page used to leave people guessing. */}
      <div className="ch-how">
        <span><b>1</b> {isPriv ? t('ch.how_1_admin') : t('ch.how_1')}</span>
        <span><b>2</b> {t('ch.how_2')}</span>
        <span><b>3</b> {t('ch.how_3')}</span>
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      <div className="tabs-inline" role="tablist" style={{ margin: '4px 0 14px' }}>
        <button role="tab" aria-selected={tab === 'open'} className={`tab-pill ${tab === 'open' ? 'active' : ''}`}
          onClick={() => setTab('open')}>{t('ch.tab_open')} ({open.length})</button>
        <button role="tab" aria-selected={tab === 'closed'} className={`tab-pill ${tab === 'closed' ? 'active' : ''}`}
          onClick={() => setTab('closed')}>{t('ch.tab_closed')} ({closed.length})</button>
      </div>

      {loading ? (
        <div className="empty-state"><div className="spinner"></div></div>
      ) : !shown.length ? (
        <div className="card">
          <EmptyState icon="inbox"
            title={tab === 'open' ? t('ch.none_open') : t('ch.none_closed')}
            hint={tab === 'open' ? (isPriv ? t('ch.none_open_hint_admin') : t('ch.none_open_hint')) : ''}
            action={tab === 'open' && isPriv && (
              <button className="btn btn-primary btn-sm" onClick={() => setShowNew(true)}>{t('challenges.new')}</button>
            )} />
        </div>
      ) : (
        <div className="ch-grid">
          {shown.map((c) => {
            const d = daysLeft(c.deadline);
            const live = isOpen(c);
            return (
              <div key={c.id} className={`card ch-card ${live ? '' : 'ch-closed'}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <div className="ch-title">{c.title}</div>
                  <span className={`pill ${live ? (d !== null && d <= 3 ? 'pill-warn' : 'pill-ok') : 'pill-bad'}`}>
                    {!live ? t('challenges.status_closed')
                      : d === null ? t('ch.no_end')
                      : d === 0 ? t('ch.last_day')
                      : t('ch.days_left', { n: d })}
                  </span>
                </div>
                {c.description && <div className="ch-desc">{c.description}</div>}
                <div className="ch-meta">
                  <span>{t('ch.ideas_n', { n: c.idea_count || 0 })}</span>
                  {c.deadline && <span>· {t('ch.ends', { date: fmtDate(c.deadline) })}</span>}
                  {c.creator_name && <span>· {t('ch.by', { name: c.creator_name })}</span>}
                </div>
                <div className="ch-actions">
                  {live && (
                    <button className="btn btn-primary btn-sm" onClick={() => navigate(`/submit?challenge=${c.id}`)}>
                      {t('ch.submit')}
                    </button>
                  )}
                  {Number(c.idea_count) > 0 && (
                    <button className="btn btn-outline btn-sm" onClick={() => toggleIdeas(c)}>
                      {openId === c.id ? t('ch.hide_ideas') : t('ch.see_ideas')}
                    </button>
                  )}
                  {isPriv && (c.status === 'active'
                    ? <button className="btn btn-ghost btn-sm" onClick={() => setStatus(c, 'closed')}>{t('challenges.close')}</button>
                    : <button className="btn btn-ghost btn-sm" onClick={() => setStatus(c, 'active')}>{t('ch.reopen')}</button>)}
                </div>
                {openId === c.id && (
                  <div className="ch-ideas">
                    {!ideas[c.id] ? <div className="spinner" />
                      : !ideas[c.id].length ? <div style={{ fontSize: 12, color: 'var(--subtle)' }}>{t('ch.no_ideas_yet')}</div>
                      : ideas[c.id].map((i) => (
                        <div key={i.id} className="ch-idea-row">
                          <span style={{ fontFamily: 'var(--mono, monospace)', fontSize: 12, color: 'var(--subtle)' }}>{i.idea_code}</span>
                          <span className="cell-clamp" style={{ flex: 1 }}>{i.title}</span>
                          <span className={`badge ${statusBadge(i.status)}`}>{translateStatus(i.status, t)}</span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showNew && <NewChallengeModal t={t} onClose={() => setShowNew(false)}
        onCreated={() => { setShowNew(false); setTab('open'); load(true); showToast(t('challenges.created'), 'success'); }} />}
    </>
  );
}

function NewChallengeModal({ t, onClose, onCreated }) {
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [deadline, setDeadline] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const today = new Date().toISOString().slice(0, 10);

  async function save(e) {
    e.preventDefault();
    if (!title.trim()) { setErr(t('ch.title_required')); return; }
    setBusy(true); setErr('');
    try {
      const res = await challengesApi.create({ title: title.trim(), description: desc.trim(), deadline: deadline || null });
      if (res.data.success) onCreated();
      else setErr(res.data.error || t('msg.error'));
    } catch (e2) { setErr(errorMessage(e2, t('msg.network_error'))); }
    setBusy(false);
  }

  return (
    <div className="modal-overlay open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" style={{ maxWidth: 520 }} onSubmit={save}>
        <div className="modal-header">
          <span>{t('challenges.new')}</span>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('btn.close')}>✕</button>
        </div>
        <div className="modal-body">
          <div className="form-group">
            <label htmlFor="ch-title">{t('ch.f_title')} *</label>
            <input id="ch-title" className="form-control" autoFocus maxLength={200} value={title}
              placeholder={t('ch.f_title_ph')} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="ch-desc">{t('ch.f_desc')}</label>
            <textarea id="ch-desc" className="form-control" rows={3} value={desc}
              placeholder={t('ch.f_desc_ph')} onChange={(e) => setDesc(e.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="ch-deadline">{t('ch.f_deadline')}</label>
            <input id="ch-deadline" type="date" className="form-control" style={{ maxWidth: 200 }}
              min={today} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            <div style={{ fontSize: 12, color: 'var(--subtle)', marginTop: 4 }}>{t('ch.f_deadline_hint')}</div>
          </div>
          {err && <div className="alert alert-danger" style={{ fontSize: 13 }}>{err}</div>}
        </div>
        <div className="modal-footer" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', padding: '12px 20px' }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>{t('btn.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('btn.saving') : t('ch.create')}</button>
        </div>
      </form>
    </div>
  );
}
