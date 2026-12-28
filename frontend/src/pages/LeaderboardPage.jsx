import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useLang } from '../context/LangContext';
import { leaderboardApi, exportApi, errorMessage } from '../services/api';
import { scoreBadgeClass, engagementIndex, isPrivileged } from '../utils/helpers';
import InfoDot from '../components/InfoDot';
import { drawPersonalCard, drawPodiumCard, canvasToBlob, shareImage } from '../utils/shareCard';
import { PageHeader } from '../components/UI';
import { ChartCard, BarList, fmtNum } from '../components/Charts';
import { useLiveRefresh } from '../context/LiveContext';

const PERIODS = [
  { val:'all',       label:'lb.all' },
  { val:'weekly',    label:'lb.weekly' },
  { val:'monthly',   label:'lb.monthly' },
  { val:'quarterly', label:'lb.quarterly' },
  { val:'yearly',    label:'lb.yearly' },
];

function EngBadge({ aiScore, avgRating, voteCount, t }) {
  const ei = engagementIndex(aiScore, avgRating, voteCount);
  if (!aiScore && !voteCount) return null;
  const tier = ei >= 70 ? { bg:'#bbf7d0',color:'#065f46',lbl:t('eng.high') }
             : ei >= 40 ? { bg:'#fef3c7',color:'#92400e',lbl:t('eng.med')  }
             : { bg:'#fee2e2',color:'#991b1b',lbl:t('eng.low') };
  return (
    <span style={{ fontSize:10,fontWeight:700,padding:'2px 6px',borderRadius:20,background:tier.bg,color:tier.color,border:`1px solid ${tier.bg}`,display:'inline-block' }}>
      EI:{ei} {tier.lbl}
    </span>
  );
}

// Rank numerals for the top three.
const MEDAL = ['1st', '2nd', '3rd'];

/*
 * Podium for the top three, ordered 2 - 1 - 3 so the winner stands centre and tallest, the
 * way a real podium reads.
 */
function Podium({ rows, meId, t }) {
  if (!rows.length) return null;
  // Visual order (2nd, 1st, 3rd) with the true rank carried on each entry; stacked 1-2-3 on a phone.
  const order = [1, 0, 2].filter((i) => rows[i]);
  const LIFT = { 0: 0, 1: 26, 2: 40 };   // how far each card sits below the winner's
  const TINT = {
    0: { from: '#fbbf24', to: '#f59e0b', soft: 'rgba(245,158,11,.10)', ring: 'rgba(245,158,11,.45)' },
    1: { from: '#cbd5e1', to: '#94a3b8', soft: 'rgba(148,163,184,.12)', ring: 'rgba(148,163,184,.40)' },
    2: { from: '#e0b08a', to: '#b87333', soft: 'rgba(184,115,51,.10)', ring: 'rgba(184,115,51,.38)' },
  };

  return (
    <div className="lb-podium">
      <style>{`
        .lb-podium{display:flex;align-items:flex-start;justify-content:center;gap:16px;padding:18px 6px 4px}
        .lb-podium .pod{position:relative;display:flex;flex-direction:column;align-items:center;flex:1 1 0;
          max-width:240px;min-width:0;padding:22px 14px 16px;border-radius:16px;border:1px solid var(--border);
          background:linear-gradient(180deg,var(--pod-soft),var(--surface) 70%);text-align:center}
        .lb-podium .pod.first{border-color:var(--pod-ring);box-shadow:0 14px 34px -18px var(--pod-ring)}
        .lb-podium .pod-avatar-wrap{position:relative;margin-bottom:12px}
        .lb-podium .pod-avatar{width:64px;height:64px;border-radius:50%;display:flex;align-items:center;
          justify-content:center;font-weight:800;font-size:22px;color:#fff;border:3px solid var(--surface)}
        .lb-podium .pod.first .pod-avatar{width:76px;height:76px;font-size:26px}
        .lb-podium .pod-rank{position:absolute;right:-4px;bottom:-4px;min-width:26px;height:26px;padding:0 6px;
          border-radius:999px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;
          color:#fff;border:2px solid var(--surface)}
        .lb-podium .pod-name{font-size:14.5px;font-weight:750;color:var(--heading);max-width:100%;
          overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .lb-podium .pod-dept{font-size:11.5px;color:var(--text-muted);margin-top:2px;max-width:100%;
          overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-height:15px}
        .lb-podium .pod-pts{font-size:24px;font-weight:820;color:var(--heading);margin-top:10px;
          font-variant-numeric:tabular-nums;line-height:1}
        .lb-podium .pod-pts small{font-size:11px;font-weight:600;color:var(--text-muted);margin-left:4px}
        .lb-podium .pod-stats{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin-top:10px}
        .lb-podium .pod-stat{font-size:11px;color:var(--text-muted);background:var(--surface-2);border-radius:999px;padding:2px 8px}
        .lb-podium .you{font-size:10px;font-weight:700;color:#b45309;background:#fef3c7;
          border-radius:999px;padding:1px 7px;margin-top:6px}
        @media (max-width:640px){
          .lb-podium{flex-direction:column;align-items:stretch;gap:10px}
          .lb-podium .pod{order:var(--rank);flex-direction:row;gap:12px;max-width:none;text-align:left;
            padding:10px 12px;margin-top:0 !important}
          .lb-podium .pod-avatar-wrap{margin:0}
          .lb-podium .pod-avatar,.lb-podium .pod.first .pod-avatar{width:46px;height:46px;font-size:17px}
          .lb-podium .pod-body{flex:1;min-width:0}
          .lb-podium .pod-pts{margin:0;font-size:18px}
          .lb-podium .pod-stats{justify-content:flex-start;margin-top:4px}
        }
      `}</style>
      {order.map((idx) => {
        const u = rows[idx];
        const tint = TINT[idx];
        const grad = `linear-gradient(140deg,${tint.from},${tint.to})`;
        return (
          <div className={`pod${idx === 0 ? ' first' : ''}`} key={u.id}
            style={{ '--rank': idx + 1, '--pod-soft': tint.soft, '--pod-ring': tint.ring, marginTop: LIFT[idx] }}>
            <div className="pod-avatar-wrap">
              <div className="pod-avatar" style={{ background: grad, boxShadow: `0 8px 22px -6px ${tint.ring}` }}>
                {u.avatar_initials || u.name?.[0] || '?'}
              </div>
              <span className="pod-rank" style={{ background: grad }} aria-label={MEDAL[idx]}>{idx + 1}</span>
            </div>
            <div className="pod-body">
              <div className="pod-name" title={u.name}>{u.name}</div>
              <div className="pod-dept">{u.department && u.department !== '-' ? u.department : ''}</div>
              {String(u.id) === String(meId) && <div className="you">{t('lb.you')}</div>}
              <div className="pod-stats">
                <span className="pod-stat">{t(Number(u.idea_count) === 1 ? 'lb.pod_idea' : 'lb.pod_ideas', { n: Number(u.idea_count) || 0 })}</span>
                {Number(u.implemented_count) > 0 && <span className="pod-stat">{t('lb.pod_impl', { n: Number(u.implemented_count) })}</span>}
              </div>
            </div>
            <div className="pod-pts">{u.points}<small>{t('unit.pts')}</small></div>
          </div>
        );
      })}
    </div>
  );
}

export default function LeaderboardPage() {
  const { user }  = useAuth();
  const { t }     = useLang();
  const { showToast } = useToast();
  const [period,  setPeriod]  = useState('all');
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');

  useEffect(() => { load(); }, [period]);
  useLiveRefresh(() => load(true));

  async function load(quiet = false) {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await leaderboardApi.get({ period });
      setData(res.data);
    } catch (e) { setError(errorMessage(e, t('msg.fail_leaderboard'))); }
    setLoading(false);
  }

  // Animate bars after data
  useEffect(() => {
    if (!data) return;
    setTimeout(() => {
      document.querySelectorAll('.progress-fill[data-w]').forEach((bar, i) => {
        setTimeout(() => {
          bar.style.transition = 'width .8s cubic-bezier(.4,0,.2,1)';
          bar.style.width = bar.dataset.w + '%';
        }, i * 80);
      });
    }, 200);
  }, [data]);

  // Sharing produces a picture, not a line of text.
  const shareRef = useRef(null);

  // Forwarding to HR is a dialog rather than a one-click button.
  const [hrOpen, setHrOpen] = useState(false);
  const [hrTo, setHrTo] = useState('');
  const [hrNote, setHrNote] = useState('');
  const [hrSending, setHrSending] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const canForward = isPrivileged(user?.role);

  async function downloadPdf() {
    setPdfBusy(true);
    try {
      await exportApi.leaderboardPdf(period);
    } catch (e) { showToast(errorMessage(e, t('lb.pdf_failed')), 'danger'); }
    setPdfBusy(false);
  }

  async function sendToHr() {
    if (!hrTo.trim()) return;
    setHrSending(true);
    try {
      const res = await exportApi.sendLeaderboard({ to: hrTo.trim(), period, note: hrNote.trim() });
      if (res.data?.success) {
        showToast(t('lb.hr_sent', { email: res.data.sent_to }), 'success');
        setHrOpen(false);
        setHrTo('');
        setHrNote('');
      } else {
        showToast(res.data?.error || t('msg.error'), 'danger');
      }
    } catch (e) {
      showToast(e.response?.data?.error || t('msg.server_error'), 'danger');
    }
    setHrSending(false);
  }

  const periodLabel = () =>
    t(PERIODS.find((p) => p.val === period)?.label || 'lb.all');

  /*
   * Hand the standings to whatever mail client the machine uses - Outlook on every desktop
   * this is deployed to.
   */
  function emailLeaderboard() {
    const rows = data?.individuals || [];
    if (!rows.length) return;

    const orgName = user?.org_name || 'IFQM';
    const top = rows.slice(0, 10);
    const lines = top.map((r, i) =>
      `${String(i + 1).padStart(2, ' ')}. ${r.name} - ${r.points} ${t('unit.pts')}`
      + ` (${r.ideas_count ?? r.idea_count ?? 0} ${t('lb.ideas_word')})`);

    const body = [
      `${t('lb.share_title')} - ${orgName}`,
      periodLabel(),
      '',
      ...lines,
      rows.length > top.length ? `\n${t('lb.email_more', { n: rows.length - top.length })}` : '',
      '',
      t('lb.email_footer'),
    ].filter(Boolean).join('\n');

    const subject = `${t('lb.share_title')} - ${orgName} (${periodLabel()})`;
    window.location.href =
      `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  async function shareCard(kind) {
    const rows = data?.individuals || [];
    if (!rows.length) return;
    const canvas = shareRef.current;
    if (!canvas) return;

    const orgName = user?.org_name || 'IFQM';
    let filename;
    let text;

    if (kind === 'personal') {
      const idx = rows.findIndex((r) => Number(r.id) === Number(user?.id));
      const me = idx >= 0 ? rows[idx] : null;
      if (!me) { showToast(t('lb.share_no_rank'), 'info'); return; }
      drawPersonalCard(canvas, {
        orgName, name: me.name, rank: idx + 1,
        points: me.points, ideas: me.ideas_count ?? me.idea_count ?? 0,
        periodLabel: periodLabel(),
      });
      filename = 'my-idea-score.png';
      text = `${me.name} - #${idx + 1} on the ${orgName} idea leaderboard, ${me.points} ${t('unit.pts')}.`;
    } else {
      drawPodiumCard(canvas, { orgName, rows, periodLabel: periodLabel() });
      filename = 'idea-leaderboard.png';
      text = `${t('lb.share_title')} - ${orgName}`;
    }

    try {
      const blob = await canvasToBlob(canvas);
      if (!blob) { showToast(t('msg.error'), 'danger'); return; }
      const how = await shareImage(blob, filename, text);
      showToast(how === 'shared' ? t('lb.share_ok') : t('lb.share_saved'), 'success');
    } catch (e) {
      // AbortError is the user closing the share sheet - not a failure.
      if (e?.name !== 'AbortError') showToast(t('msg.error'), 'danger');
    }
  }

  // Text remains available for anyone who wants to paste it into a chat.
  async function shareLeaderboardText() {
    const rows = (data?.individuals || []).slice(0, 5);
    if (!rows.length) return;
    const medals = ['1.', '2.', '3.', '4.', '5.'];
    const text = [
      `${t('lb.share_title')} - ${user?.org_name || 'IFQM'}`,
      ...rows.map((u, i) => `${medals[i]} ${u.name} - ${u.points} ${t('unit.pts')}`),
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      showToast(t('lb.share_copied'), 'success');
    } catch (e) { showToast(errorMessage(e, t('msg.error')), 'danger'); }
  }

  const activeIndivs = (data?.individuals || []).filter(u => Number(u.points) > 0 || Number(u.idea_count || u.ideas_count || 0) > 0);
  const indivs = activeIndivs;
  const depts  = data?.departments || [];
  const top    = data?.top_ideas   || [];
  const maxPts = Math.max(...indivs.map(u => u.points), 1);
  const maxDpt = Math.max(...depts.map(d => d.dept_points||0), 1);

  return (
    <>
      <PageHeader title={t('nav.leaderboard')} subtitle={t('ph.leaderboard_sub')} />
      {hrOpen && (
        <div className="modal-overlay open" onClick={e => e.target === e.currentTarget && setHrOpen(false)}>
          <div className="modal" style={{ maxWidth:460 }}>
            <div className="modal-header">
              <span>{t('lb.send_hr')}</span>
              <button className="modal-close" onClick={() => setHrOpen(false)}>✕</button>
            </div>
            <div className="modal-body">
              <div style={{ fontSize:12.5,color:'var(--text-muted)',marginBottom:14 }}>
                {t('lb.send_hr_hint', { period: periodLabel() })}
              </div>
              <div className="form-group">
                <label>{t('lb.hr_email')} <span style={{ color:'var(--danger)' }}>*</span></label>
                <input className="form-control" type="email" value={hrTo} autoFocus
                  placeholder="hr@yourcompany.com"
                  onChange={e => setHrTo(e.target.value)} />
              </div>
              <div className="form-group">
                <label>{t('lb.hr_note')}</label>
                <textarea className="form-control" rows={3} value={hrNote}
                  placeholder={t('lb.hr_note_ph')}
                  onChange={e => setHrNote(e.target.value)} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-outline" onClick={() => setHrOpen(false)}>{t('btn.cancel')}</button>
              <button className="btn btn-primary" disabled={hrSending || !hrTo.trim()} onClick={sendToHr}>
                {hrSending ? t('btn.saving') : t('lb.send_hr')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Period chips + share. */}
      <div style={{ display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:20 }}>
      <div className="chip-filter" style={{ marginBottom:0 }}>
        {PERIODS.map(p => (
          <div
            key={p.val}
            className={`chip${period===p.val?' active':''}`}
            data-val={p.val}
            onClick={() => setPeriod(p.val)}
          >
            {t(p.label)}
          </div>
        ))}
      </div>
        <div style={{ display:'flex',gap:8,marginLeft:'auto',flexWrap:'wrap' }}>
          <button className="btn btn-primary btn-sm"
            onClick={() => shareCard('personal')} disabled={!indivs.length}>
            {t('lb.share_mine')}
          </button>
          <button className="btn btn-outline btn-sm"
            onClick={() => shareCard('podium')} disabled={!indivs.length}>
            {t('lb.share_top5')}
          </button>
          <button className="btn btn-outline btn-sm"
            onClick={shareLeaderboardText} disabled={!indivs.length}>
            {t('lb.share_text')}
          </button>
          {/* Opens the desktop mail client - Outlook, wherever this is deployed. */}
          <button className="btn btn-outline btn-sm"
            onClick={emailLeaderboard} disabled={!indivs.length}>
            {t('lb.share_email')}
          </button>

          {/* MOM 24/08 §8 - a document, not a spreadsheet and not a picture. */}
          <button className="btn btn-outline btn-sm"
            onClick={downloadPdf} disabled={!indivs.length || pdfBusy}>
            {pdfBusy ? t('btn.saving') : t('lb.download_pdf')}
          </button>

          {/* MOM 24/08 §1 - forward to HR for Rewards & Recognition. */}
          {canForward && (
            <button className="btn btn-primary btn-sm"
              onClick={() => setHrOpen(true)} disabled={!indivs.length}>
              {t('lb.send_hr')}
            </button>
          )}
        </div>
      </div>

      {/* Off-screen scratch surface the share cards are painted on. */}
      <canvas ref={shareRef} style={{ display:'none' }} aria-hidden="true" />

      {loading && <div className="empty-state"><div className="spinner"></div></div>}
      {error   && <div className="alert alert-danger">{error}</div>}

      {!loading && !error && (
        <div className="grid-2" style={{ gap:20 }}>
          {/* Individuals */}
          <div className="card" style={{ gridColumn:'1/-1' }}>
            <div style={{ fontWeight:700,fontSize:13,marginBottom:14,color:'var(--heading)' }}>{t('lb.top_employees')}<InfoDot term="engagement_index" /></div>

            {!indivs.length ? (
              <div className="empty-state">{t('msg.no_leaderboard')}</div>
            ) : (
              <>
                <Podium rows={indivs.slice(0, 3)} meId={user?.id} t={t} />

                <div id="lb-individuals">
                  {indivs.slice(3).map((u, iOffset) => {
                    const i = iOffset + 3;
                    const ei = engagementIndex(u.avg_score, u.avg_community_rating, u.total_votes_received);
                    return (
                      <div className="lb-row" key={u.id}>
                        <div className={`lb-rank ${i===0?'rank-1':i===1?'rank-2':i===2?'rank-3':'rank-n'}`}>{i+1}</div>
                        <div className="avatar">{u.avatar_initials||u.name?.[0]||'?'}</div>
                        <div style={{ flex:1 }}>
                          <div className="lb-name">
                            {u.name}
                            {u.id == user?.id && <span style={{ fontSize:11,color:'#f59e0b',marginLeft:4 }}>{t('lb.you')}</span>}
                          </div>
                          <div className="lb-dept">{u.department||'-'}</div>
                          <div className="progress-bar" style={{ marginTop:8 }}>
                            <div className="progress-fill" style={{ width:'0%' }} data-w={Math.round(u.points/maxPts*100)}></div>
                          </div>
                          {(u.avg_community_rating > 0 || u.total_votes_received > 0) && (
                            <div style={{ marginTop:4,fontSize:11,color:'var(--subtle)',display:'flex',gap:6 }}>
                              {u.avg_community_rating > 0 && <span>{parseFloat(u.avg_community_rating).toFixed(1)} avg rating</span>}
                              {u.total_votes_received > 0 && <span>{u.total_votes_received} votes</span>}
                            </div>
                          )}
                        </div>
                        <div style={{ textAlign:'right' }}>
                          <div className="lb-points">{u.points} {t('unit.pts')}</div>
                          <div className="lb-ideas">{u.idea_count||0} {t('unit.ideas')}</div>
                          {u.avg_score > 0 && (
                            <span className={`${scoreBadgeClass(u.avg_score)}`} style={{ marginTop:2,display:'inline-block' }}>
                              {t('lb.avg_score')}: {u.avg_score}
                            </span>
                          )}
                          <div style={{ marginTop:4 }}>
                            <EngBadge aiScore={u.avg_score} avgRating={u.avg_community_rating} voteCount={u.total_votes_received} t={t} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Department bar chart */}
          <ChartCard title={t('lb.by_dept')} subtitle={t('ph.lb_dept_sub')}
            figure={fmtNum(depts.reduce((a, d) => a + (Number(d.dept_points) || 0), 0))} figureLabel={t('ph.points_total')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={{ columns: [t('ph.department'), t('ph.points')], rows: depts.map((d) => [(d.department && d.department !== '-' ? d.department : t('lb.no_dept')), fmtNum(d.dept_points || 0)]) }}>
            <div id="lb-departments">
              {depts.length
                ? <BarList data={depts.map((d) => ({ label: (d.department && d.department !== '-' ? d.department : t('lb.no_dept')), value: Number(d.dept_points) || 0 }))} max={maxDpt} unit={` ${t('ph.pts')}`} />
                : <div className="empty-state">{t('viz.no_data')}</div>}
            </div>
          </ChartCard>

          {/* Top Scored Ideas */}
          <div className="card">
            <div style={{ fontWeight:700,fontSize:13,marginBottom:14,color:'var(--heading)' }}>{t('lb.top_ideas')}</div>
            <div id="lb-top-ideas">
              {!top.length
                ? <div className="empty-state">{t('msg.no_leaderboard')}</div>
                : top.map((idea, idx) => (
                  <div className="top-idea-row" key={idea.id||idx}>
                    <div className="top-idea-rank">#{idx+1}</div>
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:13,fontWeight:600,color:'var(--heading)' }}>{idea.title}</div>
                      <div style={{ fontSize:11,color:'var(--subtle)' }}>{idea.idea_code} · {idea.submitter_name} · {idea.department||'-'}</div>
                    </div>
                    <div style={{ textAlign:'right' }}>
                      <span className={scoreBadgeClass(idea.ai_score)}>{idea.ai_score}/100</span>
                    </div>
                  </div>
                ))
              }
            </div>
          </div>
        </div>
      )}
    </>
  );
}
