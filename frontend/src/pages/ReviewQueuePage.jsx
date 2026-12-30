import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { ideasApi, errorMessage } from '../services/api';
import { statusBadge, impactBadge, scoreBadgeClass, translateStatus, translateImpact, fmtDate, fmtDateTime, parseServerDate, engagementIndex } from '../utils/helpers';
import IdeaDetailModal from '../components/IdeaDetailModal';
import ReviewActionModal from '../components/ReviewActionModal';
import AssignReviewersModal from '../components/AssignReviewersModal';
import ReviewerDecisionModal from '../components/ReviewerDecisionModal';
import ScreenGuard from '../components/ScreenGuard';
import Pager, { usePager } from '../components/Pager';
import QcBadge from '../components/QcBadge';
import { PageHeader } from '../components/UI';
import { useLiveRefresh } from '../context/LiveContext';

function EngBadge({ aiScore, avgRating, voteCount, t }) {
  const ei = engagementIndex(aiScore, avgRating, voteCount);
  if (!aiScore && !voteCount) return null;
  const tier = ei >= 70 ? { bg:'#bbf7d0',color:'#065f46',lbl:t('eng.high') }
             : ei >= 40 ? { bg:'#fef3c7',color:'#92400e',lbl:t('eng.med')  }
             : { bg:'#fee2e2',color:'#991b1b',lbl:t('eng.low') };
  return <span style={{ fontSize:10,fontWeight:700,padding:'2px 6px',borderRadius:20,background:tier.bg,color:tier.color,border:`1px solid ${tier.bg}` }}>EI:{ei} {tier.lbl}</span>;
}

export default function ReviewQueuePage() {
  const { user }      = useAuth();
  const { t }         = useLang();
  const { showToast } = useToast();
  const [ideas,     setIdeas]     = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState('');
  const [selected,  setSelected]  = useState(new Set());
  const [selectAll, setSelectAll] = useState(false);
  // The chain, as this organisation has it configured right now.
  const [chain, setChain] = useState(null);
  const [openDetailId, setOpenDetailId] = useState(null);
  // /review?idea=<id> - the link a reviewer's email carries.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const id = Number(params.get('idea')) || 0;
    if (id) setOpenDetailId(id);
  }, [params]);
  const [openReviewId,   setOpenReviewId]   = useState(null);
  const [openReviewCode, setOpenReviewCode] = useState('');
  const [openAssignId,   setOpenAssignId]   = useState(null);
  const [openAssignCode, setOpenAssignCode] = useState('');
  const [openRvDecId,    setOpenRvDecId]    = useState(null);
  const [openRvDecCode,  setOpenRvDecCode]  = useState('');

  useEffect(() => { load(); }, []);
  // Live: new ideas and decisions by others appear within seconds (see LiveContext).
  useLiveRefresh(() => load(true));

  async function load(quiet = false) {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await ideasApi.reviewQueue();
      if (res.data.success) {
        const list = res.data.ideas || [];
        setIdeas(list); setChain(res.data.chain || null);
        // A quiet refresh keeps what you had ticked, minus anything that has left the queue.
        setSelected(quiet ? (prev) => new Set([...prev].filter((id) => list.some((i) => i.id === id))) : new Set());
      }
      else setError(res.data.error || t('msg.fail_queue'));
    } catch (e) { setError(errorMessage(e, t('msg.fail_queue'))); }
    setLoading(false);
  }

  function toggleSelect(id) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function handleSelectAll(checked) {
    if (user?.role === 'admin') return;
    setSelectAll(checked);
    if (checked) {
      const eligible = ideas.filter(i => {
        const isSelf    = parseInt(i.submitter_id) === parseInt(user?.id);
        const isMultiRv = i.workflow_type === 'multi_reviewer';
        return !isSelf && !isMultiRv;
      }).map(i => i.id);
      setSelected(new Set(eligible));
    } else setSelected(new Set());
  }

  async function submitBulk(decision) {
    if (user?.role === 'admin') return;
    if (!selected.size) return;
    const ids     = [...selected];
    const comment = decision === 'Rejected' ? (prompt(t('bulk.reject_reason')) || '') : '';
    // Cancelled or left empty: nothing is rejected without a reason the authors can read.
    if (decision === 'Rejected' && !comment.trim()) { showToast(t('review.reject_needs_reason'), 'warning'); return; }
    const action  = decision === 'Rejected' ? t('review.reject') : t('review.approve');
    if (!confirm(t('bulk.confirm', { action, n: ids.length }))) return;
    try {
      const res = await ideasApi.bulkReview({ idea_ids: ids, decision, comment });
      if (res.data.success) {
        showToast(t('bulk.done', { n: res.data.processed }), 'success');
        setSelected(new Set()); setSelectAll(false);
        load();
      } else showToast(res.data.error || t('msg.error'), 'danger');
    } catch (e) { showToast(errorMessage(e, t('msg.network_error')), 'danger'); }
  }

  // Twenty to a page: the list endpoints already bound what they return, but rendering every
  // row was the browser's cost, not the server's.
  // An admin decides only ideas assigned to them (nobody sits above the author - routing
  // rule 7). Those come first, so they are never buried in the read-only list.
  const mineFirst = (user?.role === 'admin' || user?.role === 'super_admin')
    ? [...ideas].sort((a, b) => (Number(b.current_reviewer_id) === Number(user?.id)) - (Number(a.current_reviewer_id) === Number(user?.id)))
    : ideas;
  const assignedToAdmin = mineFirst.filter((i) => Number(i.current_reviewer_id) === Number(user?.id)).length;
  const pager = usePager(mineFirst);

  // Org admins may not act on ideas, so they get no selection column at all - and the column
  // count has to follow it, or every empty-state row runs short.
  // Administrators may READ this queue and may not act on it.
  const canDecide = user?.role !== 'admin' && user?.role !== 'super_admin';
  const canSelect = canDecide;
  const colCount  = canSelect ? 12 : 11;   // +1 for the Stage column

  return (
    <ScreenGuard>
      <PageHeader title={t('nav.review')} subtitle={t('ph.review_sub')} />
      {!canDecide && assignedToAdmin > 0 && (
        <div className="alert alert-warning" style={{ marginBottom: 12 }}>
          {t('review.admin_assigned', { n: assignedToAdmin })}
        </div>
      )}
      {!canDecide && (
        <div className="alert alert-info" style={{ marginBottom: 16 }}>
          {t('review.admin_readonly')}
        </div>
      )}
      {/* Bulk action bar */}
      {selected.size > 0 && user?.role !== 'admin' && (
        <div id="bulk-action-bar" style={{
          position:'fixed',bottom:24,left:'50%',transform:'translateX(-50%)',
          display:'flex',alignItems:'center',justifyContent:'center',gap:12,flexWrap:'wrap',
          maxWidth:'calc(100vw - 24px)',
          background:'var(--sidebar-bg)',color:'#fff',
          padding:'12px 20px',borderRadius:12,boxShadow:'0 4px 24px rgba(0,0,0,.3)',zIndex:999
        }}>
          <span id="bulk-count-label">{t('review.selected_count', { n: selected.size })}</span>
          <button className="btn btn-sm" style={{ background:'#10b981',color:'#fff',border:'none' }}
            onClick={() => submitBulk('Approved')}>{t('bulk.approve_all')}</button>
          <button className="btn btn-sm" style={{ background:'#ef4444',color:'#fff',border:'none' }}
            onClick={() => submitBulk('Rejected')}>{t('bulk.reject_all')}</button>
          {/* Explicitly transparent. This carried.btn-outline, whose background is a light surface colour from the theme, while the inline style forced white text - so the button rendered as a blank white pill with an invisible label on a dark bar. */}
          <button className="btn btn-sm"
            style={{ background:'transparent',color:'#fff',border:'1px solid #ffffff66' }}
            onClick={() => { setSelected(new Set()); setSelectAll(false); }}>{t('bulk.clear')}</button>
        </div>
      )}

      {loading && <div className="empty-state"><div className="spinner"></div> {t('msg.loading')}</div>}
      {error   && <div className="alert alert-danger">{error}</div>}

      {canSelect && !loading && !!ideas.length && (
        <label style={{ display:'flex',alignItems:'center',gap:8,fontSize:12.5,color:'var(--text-muted)',cursor:'pointer',margin:'0 0 10px' }}>
          <input type="checkbox" id="bulk-select-all" checked={selectAll}
            style={{ accentColor:'var(--primary)' }}
            onChange={e => handleSelectAll(e.target.checked)} />
          {t('review.select_all')}
        </label>
      )}

      {!loading && !error && !ideas.length && <div className="card text-center">{t('msg.no_review')}</div>}

      {/* One card per idea, not a many-column table. */}
      {!loading && !error && !!ideas.length && (
        <div className="idea-list">
          {pager.slice.map(i => {
            const isSelf       = parseInt(i.submitter_id) === parseInt(user?.id);
            const isMultiRv    = i.workflow_type === 'multi_reviewer';
            const isMyPending  = i.my_reviewer_decision === 'pending';
            const pending      = Math.max(0, (parseInt(i.reviewer_count)||0)-(parseInt(i.approved_count)||0)-(parseInt(i.rejected_count)||0));
            const dueDate      = parseServerDate(i.review_due_date);
            const isOverdue    = dueDate && dueDate < new Date();
            const showCheckbox = !isSelf && !isMultiRv && canSelect;
            const step         = chain?.steps?.find(x => x.stage === i.current_stage);
            const isForwarded  = !step && i.current_stage && i.forward_stages;

            return (
              <div key={i.id} className="idea-card" data-status={i.status} data-id={i.id}
                style={{ display:'flex', gap:12, alignItems:'flex-start' }}>
                {canSelect && (
                  <div className="idea-card-check">
                    {showCheckbox && (
                      <input type="checkbox" className="bulk-chk" data-id={i.id}
                        checked={selected.has(i.id)}
                        style={{ accentColor:'var(--primary)' }}
                        onChange={() => toggleSelect(i.id)} />
                    )}
                  </div>
                )}
                <div style={{ flex:1, minWidth:0 }}>
                  <div className="idea-card-top">
                    <div className="idea-card-id">
                      <div className="idea-card-code">{i.idea_code}</div>
                      <div className="idea-card-title">{i.title}</div>
                      {/* Committee tallies and this reviewer's own outstanding vote ride under the title: they qualify one idea rather than being facts anyone would scan a whole column of. */}
                      {isMultiRv && (
                        <div style={{ marginTop:5,display:'flex',alignItems:'center',gap:6,flexWrap:'wrap' }}>
                          <span className="chip chip-info">{t('review.committee_badge')}</span>
                          <span style={{ fontSize:11,color:'var(--subtle)' }}>
                            {i.approved_count||0} {t('committee.approved_count')} · {i.rejected_count||0} {t('committee.rejected_count')} · {pending} {t('committee.pending_count')}
                          </span>
                          {isMyPending && <span className="chip chip-warning">{t('review.vote_needed')}</span>}
                        </div>
                      )}
                    </div>
                    <div className="idea-card-badges">
                      <span className={`badge ${statusBadge(i.status)}`}>{translateStatus(i.status,t)}</span>
                      <QcBadge status={i.qcms_push_status} />
                      {parseInt(i.escalation_level) > 0 && (
                        <span className="chip chip-primary">↑ L{i.escalation_level}</span>
                      )}
                    </div>
                  </div>

                  <div className="idea-card-meta">
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('table.submitter')}</span>
                      <span className="idea-card-meta-value">
                        {i.submitter_name}
                        {isSelf && <div style={{ fontSize:11,color:'var(--warning)',fontWeight:500 }}>{t('review.own_idea')}</div>}
                      </span>
                    </div>
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('table.dept')}</span>
                      <span className="idea-card-meta-value">{i.department||'-'}</span>
                    </div>
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('table.impact')}</span>
                      <span className="idea-card-meta-value">
                        <span className={`badge ${impactBadge(i.impact_level)}`}>{translateImpact(i.impact_level,t)||'-'}</span>
                      </span>
                    </div>
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('table.score')}</span>
                      <span className="idea-card-meta-value" style={{ display:'flex',alignItems:'center',gap:6,flexWrap:'wrap' }}>
                        {i.ai_score > 0
                          ? <span className={scoreBadgeClass(i.ai_score)}>{i.ai_score}/100</span>
                          : <span className="score-none score-badge">-</span>}
                        <EngBadge aiScore={i.ai_score} avgRating={i.avg_rating} voteCount={i.vote_count} t={t} />
                      </span>
                    </div>
                    {/* Which approval this idea is waiting for, and how far along it is. */}
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('table.stage')}</span>
                      <span className="idea-card-meta-value">
                        {isForwarded ? (
                          <span title={t('idea.forwarded_stage')}>
                            <span className="chip chip-primary" style={{ borderStyle:'dashed' }}>{t(`stage.${i.current_stage}`)}</span>
                          </span>
                        ) : !step ? '-' : (
                          <span title={t('review.at_stage', { stage: step.label, n: step.position, total: chain.total })}>
                            <span className="chip chip-primary">{step.label}</span>
                            <span style={{ fontSize:11,color:'var(--subtle)',marginLeft:5 }}>
                              {step.position}/{chain.total}
                            </span>
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('review.due')}</span>
                      <span className="idea-card-meta-value">
                        {dueDate
                          ? <span className={`chip ${isOverdue ? 'chip-danger' : ''}`}>
                              {isOverdue ? `⚠ ${t('review.overdue')} ` : ''}{fmtDate(i.review_due_date)}
                            </span>
                          : '-'}
                      </span>
                    </div>
                    <div className="idea-card-meta-item">
                      <span className="idea-card-meta-label">{t('audit.when')}</span>
                      <span className="idea-card-meta-value">{i.submitted_at ? fmtDateTime(i.submitted_at) : '-'}</span>
                    </div>
                  </div>

                  <div className="idea-card-actions align-end">
                    {isSelf && (
                      <button className="btn btn-outline btn-sm" onClick={() => setOpenDetailId(i.id)}>{t('btn.view')}</button>
                    )}
                    {!isSelf && isMultiRv && isMyPending && (
                      <>
                        <button className="btn btn-outline btn-sm" onClick={() => setOpenDetailId(i.id)}>{t('btn.view')}</button>
                        {canDecide && (
                          <button className="btn btn-primary btn-sm" onClick={() => { setOpenRvDecId(i.id); setOpenRvDecCode(i.idea_code); }}>{t('review.my_review')}</button>
                        )}
                      </>
                    )}
                    {!isSelf && isMultiRv && !isMyPending && (
                      <button className="btn btn-outline btn-sm" onClick={() => setOpenDetailId(i.id)}>{t('btn.view')}</button>
                    )}
                    {!isSelf && !isMultiRv && !canDecide && (
                      <button className="btn btn-outline btn-sm" onClick={() => setOpenDetailId(i.id)}>
                        {t('btn.view')}
                      </button>
                    )}
                    {/* An admin decides only an idea assigned to them because nobody in the
                        organisation sits above its author (routing rule 7). */}
                    {!isSelf && !isMultiRv && !canDecide && Number(i.current_reviewer_id) === Number(user?.id) && (
                      <button className="btn btn-success btn-sm"
                        onClick={() => { setOpenReviewId(i.id); setOpenReviewCode(i.idea_code); }}>
                        {t('review.approve_final')}
                      </button>
                    )}
                    {!isSelf && !isMultiRv && canDecide && (
                      <>
                        <button className="btn btn-outline btn-sm" onClick={() => { setOpenAssignId(i.id); setOpenAssignCode(i.idea_code); }}>
                          {t('review.route_committee')}
                        </button>
                        <button className="btn btn-outline btn-sm" onClick={() => setOpenDetailId(i.id)}>{t('btn.view')}</button>
                        {/* Named for the outcome, not for the screen it opens: at the last stage this approves the idea, everywhere else it passes it on. */}
                        <button className="btn btn-success btn-sm"
                          onClick={() => { setOpenReviewId(i.id); setOpenReviewCode(i.idea_code); }}>
                          {step?.is_final ? t('review.approve_final') : t('review.review_btn')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <Pager {...pager} noun="ideas" />
        </div>
      )}

      {openDetailId && <IdeaDetailModal ideaId={openDetailId} onClose={() => {
        setOpenDetailId(null);
        if (params.get('idea')) setParams({}, { replace: true });
        load();
      }} />}
      {openReviewId && (
        <ReviewActionModal
          ideaId={openReviewId}
          ideaCode={openReviewCode}
          stage={ideas.find(i => i.id === openReviewId)?.current_stage}
          chain={chain}
          onClose={() => { setOpenReviewId(null); load(); }}
        />
      )}
      {openAssignId && <AssignReviewersModal ideaId={openAssignId} ideaCode={openAssignCode} onClose={() => { setOpenAssignId(null); load(); }} />}
      {openRvDecId  && <ReviewerDecisionModal ideaId={openRvDecId} ideaCode={openRvDecCode} onClose={() => { setOpenRvDecId(null); load(); }} />}
    </ScreenGuard>
  );
}
