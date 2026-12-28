import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { ideasApi, errorMessage } from '../services/api';
import { actionLabel, timeAgo, isPrivileged, translateStatus, cleanComment } from '../utils/helpers';
import { ChartCard, Donut, Legend, STATUS_COLORS, STATUS_ORDER, fmtNum, pct } from '../components/Charts';
import { PageHeader, StatTile, EmptyState } from '../components/UI';
import { useLiveRefresh } from '../context/LiveContext';

// Timeline dot tone per workflow action.
const ACTION_TONE = {
  Submitted: 'blue', Approved: 'green', Implemented: 'purple', Rejected: 'red',
  Returned: 'orange', 'Under Review': 'orange', Comment: 'blue',
};

export default function DashboardPage() {
  const { user } = useAuth();
  const { t } = useLang();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  useLiveRefresh(() => load(true));

  async function load(quiet = false) {
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await ideasApi.dashboard();
      setData(res.data);
    } catch (e) { setError(errorMessage(e, t('msg.fail_dashboard'))); }
    setLoading(false);
  }

  const isReviewer = isPrivileged(user?.role);
  const hour = new Date().getHours();
  const greetKey = hour < 12 ? 'dash.greet_morning' : hour < 17 ? 'dash.greet_afternoon' : 'dash.greet_evening';
  const firstName = String(user?.name || '').trim().split(/\s+/)[0];

  if (loading) return <div className="empty-state"><div className="spinner"></div></div>;
  if (error) return <div className="alert alert-danger">{error}</div>;
  if (!data) return null;

  const counts = data.counts || {};
  // Submitted ideas only. The server's own `total` also counts the reader's drafts, which
  // is why the tile said 5 while the chart beside it said 6 - the difference is shown as
  // drafts instead of being folded silently into one of the two numbers.
  const total = STATUS_ORDER.reduce((s, k) => s + (Number(counts[k]) || 0), 0);
  const drafts = Math.max(0, (Number(data.total) || 0) - total);
  const awaiting = (Number(counts.Submitted) || 0) + (Number(counts['Under Review']) || 0);
  const statusData = STATUS_ORDER
    .map((s) => ({ label: translateStatus(s, t), value: Number(counts[s]) || 0, color: STATUS_COLORS[s] }))
    .filter((d) => d.value > 0);

  const subtitle = isReviewer && data.pending_reviews > 0
    ? t(data.pending_is_mine === false ? 'dash.sub_admin_pending' : 'dash.sub_reviewer', { n: data.pending_reviews })
    : t('dash.sub_employee');

  return (
    <div className="page-enter">
      <PageHeader
        eyebrow={new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
        title={t(greetKey, { name: firstName })}
        subtitle={subtitle}
        actions={(
          <>
            {isReviewer && data.pending_reviews > 0 && (
              <button className="btn btn-outline" onClick={() => navigate('/review')}>
                {t('dash.go_review', { n: data.pending_reviews })}
              </button>
            )}
            <button className="btn btn-primary" onClick={() => navigate('/submit')}>
              + {t('dash.go_submit')}
            </button>
          </>
        )}
      />

      <div className="stat-grid" id="dash-kpis">
        <StatTile icon="bulb" tone="primary" label={t('dash.total')} value={fmtNum(total)}
          hint={drafts ? t('dash.drafts_note', { n: drafts }) : t('dash.total_hint')}
          onClick={() => navigate(isReviewer ? '/all-ideas' : '/my-ideas')} />
        <StatTile icon="clock" tone="warning" label={t('dash.awaiting')} value={fmtNum(awaiting)}
          hint={t('dash.awaiting_hint')} />
        <StatTile icon="check" tone="success" label={t('dash.approved')} value={fmtNum(counts.Approved || 0)}
          hint={total ? t('dash.share_hint', { p: pct(counts.Approved || 0, total) }) : undefined} />
        <StatTile icon="star" tone="accent" label={t('dash.implemented')} value={fmtNum(counts.Implemented || 0)}
          hint={total ? t('dash.share_hint', { p: pct(counts.Implemented || 0, total) }) : undefined} />
        {isReviewer && data.pending_reviews > 0 && (
          <StatTile icon="inbox" tone="info" label={t('dash.pending_review')} value={fmtNum(data.pending_reviews)}
            onClick={() => navigate('/review')} />
        )}
        {isReviewer && data.overdue_reviews > 0 && (
          <StatTile icon="alert" tone="danger" label={t('dash.overdue_reviews')} value={fmtNum(data.overdue_reviews)}
            onClick={() => navigate('/review')} />
        )}
      </div>

      <div className="viz-grid">
        <ChartCard title={t('dash.status_dist')} subtitle={t('dash.status_sub')}
          figure={fmtNum(total)} figureLabel={t('dash.total')}
          tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
          table={{ columns: [t('table.status'), t('viz.ideas'), '%'], rows: statusData.map((d) => [d.label, fmtNum(d.value), `${pct(d.value, total)}%`]) }}>
          {total === 0 ? (
            <EmptyState title={t('msg.no_ideas')} hint={t('dash.empty_hint')}
              action={<button className="btn btn-primary btn-sm" onClick={() => navigate('/submit')}>{t('dash.go_submit')}</button>} />
          ) : (
            <div className="viz-donut-row">
              <Donut data={statusData} centerValue={fmtNum(total)} centerLabel={t('viz.ideas')} ariaLabel={t('dash.status_dist')} />
              <div style={{ flex: 1, minWidth: 170 }}>
                <Legend items={statusData} />
                {drafts > 0 && (
                  <p className="viz-note">
                    <button type="button" className="link" onClick={() => navigate('/my-ideas')}>{t('dash.drafts_note', { n: drafts })}</button>
                  </p>
                )}
              </div>
            </div>
          )}
        </ChartCard>

        <section className="card viz-card" aria-labelledby="dash-activity-title">
          <header className="viz-head">
            <div>
              <h2 className="viz-title" id="dash-activity-title">{t('dash.recent_activity')}</h2>
              <p className="viz-sub">{t('dash.recent_tag')}</p>
            </div>
          </header>
          <div id="dash-activity" className="dash-activity">
            {!data.recent?.length
              ? <EmptyState title={t('msg.no_ideas')} />
              : data.recent.map((r, i) => (
                <div className="tl-item" key={i}>
                  <div className={`tl-dot tl-dot-${ACTION_TONE[r.action] || 'blue'}`}>{actionLabel(r.action)}</div>
                  <div style={{ minWidth: 0 }}>
                    <div className="tl-title">{r.idea_code} · {translateStatus(r.action, t)}</div>
                    <div className="tl-meta">{r.actor_name} · {timeAgo(r.created_at, t)}</div>
                    {cleanComment(r.comment) && <div className="tl-comment">{cleanComment(r.comment)}</div>}
                  </div>
                </div>
              ))
            }
          </div>
        </section>
      </div>
    </div>
  );
}
