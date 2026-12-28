import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { usersApi, errorMessage } from '../services/api';
import { canViewReports, translateStatus, translateArea } from '../utils/helpers';
import {
  ChartCard, Donut, Legend, AreaChart, ColumnChart, BarList, StackedBar, Gauge,
  STATUS_COLORS, STATUS_ORDER, fmtNum, pct,
} from '../components/Charts';
import { PageHeader, StatTile, EmptyState } from '../components/UI';
import { useLiveRefresh } from '../context/LiveContext';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The last 12 calendar months, oldest first, with a zero for any month that had no
 * submissions. The API only returns months that had activity, and plotting those side by
 * side made a gap of three quiet months look like one step.
 */
function last12Months(rows) {
  const byMonth = Object.fromEntries((rows || []).map((r) => [r.month, r]));
  const out = [];
  const now = new Date();
  for (let k = 11; k >= 0; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const r = byMonth[key] || {};
    out.push({
      key,
      label: MONTHS[d.getMonth()],
      title: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      total: Number(r.total) || 0,
      implemented: Number(r.implemented) || 0,
      avg_score: r.avg_score == null ? null : Number(r.avg_score),
    });
  }
  return out;
}

export default function AnalyticsPage() {
  const { user } = useAuth();
  const { t } = useLang();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  useLiveRefresh(() => load(true));

  async function load(quiet = false) {
    if (!canViewReports(user?.role)) {
      setError(t('msg.analytics_restricted'));
      setLoading(false);
      return;
    }
    if (!quiet) { setLoading(true); setError(''); }
    try {
      const res = await usersApi.analytics();
      if (res.data.success) setData(res.data);
      else setError(res.data.error || t('msg.fail_analytics'));
    } catch (e) { setError(errorMessage(e, t('msg.fail_analytics'))); }
    setLoading(false);
  }

  const header = (
    <PageHeader title={t('analytics.title')} subtitle={t('viz.analytics_sub')}
      actions={<button type="button" className="btn btn-outline btn-sm" onClick={load} disabled={loading}>{t('viz.refresh')}</button>} />
  );

  if (loading && !data) return <>{header}<div className="empty-state"><div className="spinner"></div></div></>;
  if (error) return <>{header}<div className="alert alert-warning">{error}</div></>;
  if (!data) return null;

  // ── figures ───────────────────────────────────────────────────────────────
  const counts = {};
  (data.status_summary || []).forEach((s) => { counts[s.status] = Number(s.cnt) || 0; });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const approvedOrBeyond = (counts.Approved || 0) + (counts.Implemented || 0);
  const decided = approvedOrBeyond + (counts.Rejected || 0);
  const inReview = (counts.Submitted || 0) + (counts['Under Review'] || 0);
  const ss = data.score_stats || {};
  const hq = Number(ss.high_quality) || 0;
  const mq = Number(ss.medium_quality) || 0;
  const lq = Number(ss.low_quality) || 0;
  const avgScore = Number(ss.overall_avg) || 0;
  const qcms = data.qcms || {};

  const pushed30 = Number(qcms.pushed_30d) || 0;

  const months = last12Months(data.trend);
  const thisMonth = months[months.length - 1]?.total || 0;
  const lastMonth = months[months.length - 2]?.total || 0;
  const momDelta = thisMonth - lastMonth;

  const statusData = STATUS_ORDER
    .map((s) => ({ key: s, label: translateStatus(s, t), value: counts[s] || 0, color: STATUS_COLORS[s] }))
    .filter((d) => d.value > 0);

  // How far ideas get: every submitted idea enters the pipeline; the later stages are
  // cumulative (an implemented idea was also approved).
  const funnel = [
    { label: t('viz.stage_submitted'), value: total },
    { label: t('viz.stage_decided'), value: decided },
    { label: t('viz.stage_approved'), value: approvedOrBeyond },
    { label: t('viz.stage_implemented'), value: counts.Implemented || 0 },
  ];

  const categories = Object.entries(data.impact_distribution || {})
    .map(([k, v]) => ({ label: translateArea(k, t), value: Number(v) || 0 }));
  const topCats = categories.slice(0, 8);
  const otherCats = categories.slice(8).reduce((s, c) => s + c.value, 0);
  if (otherCats) topCats.push({ label: t('viz.other'), value: otherCats });

  const scoreSplit = [
    { label: t('analytics.high'), value: hq, color: 'var(--status-good)' },
    { label: t('analytics.med'), value: mq, color: 'var(--status-warning)', ink: '#0b0b0b' },
    { label: t('analytics.low_score'), value: lq, color: 'var(--status-critical)' },
  ];
  const scored = hq + mq + lq;
  const scoreColor = avgScore >= 75 ? 'var(--status-good)' : avgScore >= 50 ? 'var(--status-warning)' : avgScore > 0 ? 'var(--status-critical)' : 'var(--viz-muted)';
  const scoreMonths = months.filter((m) => m.avg_score != null);

  const tbl = (cols, rows) => ({ columns: cols, rows });

  // The approval flow.
  const stageName = (k) => (k ? (t(`stage.${k}`) !== `stage.${k}` ? t(`stage.${k}`) : k.replace(/_/g, ' ')) : t('an2.no_stage'));
  const waiting = (data.waiting || []).map((w) => ({ ...w, label: stageName(w.stage) }));
  const waitingTotal = waiting.reduce((s, w) => s + w.cnt, 0);
  const stuck = waiting.reduce((s, w) => s + w.over_7d, 0);
  const speed = data.decision_speed || {};
  const depts = data.departments || [];
  const people = data.contributors || [];

  return (
    <div className="page-enter">
      {header}

      {/* Headline figures */}
      <div className="stat-grid">
        <StatTile icon="bulb" tone="primary" label={t('dash.total')} value={fmtNum(total)}
          hint={momDelta === 0 ? t('viz.mom_flat', { n: thisMonth }) : t(momDelta > 0 ? 'viz.mom_up' : 'viz.mom_down', { n: thisMonth, d: Math.abs(momDelta) })}
          spark={months.map((m) => m.total)} />
        <StatTile icon="check" tone="success" label={t('analytics.approval_rate')}
          value={total ? Math.round(approvedOrBeyond / total * 100) : 0} suffix="%"
          hint={t('viz.of_n', { a: fmtNum(approvedOrBeyond), n: fmtNum(total) })} />
        <StatTile icon="clock" tone="warning" label={t('viz.in_review')} value={fmtNum(inReview)}
          hint={t('viz.in_review_hint')} />
        <StatTile icon="rocket" tone="accent" label={t('analytics.impl_rate')}
          value={total ? Math.round((counts.Implemented || 0) / total * 100) : 0} suffix="%"
          hint={t('viz.pushed_30', { n: fmtNum(counts.Implemented || 0), p: fmtNum(pushed30) })} />
        <StatTile icon="gauge" tone="info" label={t('analytics.avg_score')} value={avgScore ? fmtNum(avgScore) : '-'}
          suffix={avgScore ? '/100' : ''} hint={t('analytics.avg_score_sub')} />
        <StatTile icon="clock" tone={stuck ? 'danger' : 'success'} label={t('an2.decision_time')}
          value={speed.avg_days != null ? fmtNum(speed.avg_days) : '-'} suffix={speed.avg_days != null ? ` ${t('an2.days')}` : ''}
          hint={stuck ? t('an2.stuck_hint', { n: stuck }) : t('an2.speed_hint', { n: fmtNum(speed.decided_90d || 0) })} />
      </div>

      {total === 0 ? (
        <div className="card"><EmptyState title={t('viz.no_data')} hint={t('viz.no_data_hint')} /></div>
      ) : (
        <div className="viz-grid">
          <ChartCard title={t('analytics.status_dist')} subtitle={t('viz.status_sub')}
            figure={fmtNum(total)} figureLabel={t('dash.total')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('table.status'), t('viz.ideas'), '%'], statusData.map((d) => [d.label, fmtNum(d.value), `${pct(d.value, total)}%`]))}>
            <div className="viz-donut-row">
              <Donut data={statusData} centerValue={fmtNum(total)} centerLabel={t('viz.ideas')} ariaLabel={t('analytics.status_dist')} />
              <div style={{ flex: 1, minWidth: 170 }}><Legend items={statusData} /></div>
            </div>
          </ChartCard>

          <ChartCard title={t('viz.funnel')} subtitle={t('viz.funnel_sub')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('viz.stage'), t('viz.ideas'), t('viz.of_submitted')], funnel.map((f) => [f.label, fmtNum(f.value), `${pct(f.value, total)}%`]))}>
            <BarList data={funnel} max={total} showShare={false}
              format={(v) => `${fmtNum(v)} · ${pct(v, total)}%`} />
            <p className="viz-note">{t('viz.funnel_note', { r: decided ? Math.round(approvedOrBeyond / decided * 100) : 0 })}</p>
          </ChartCard>

          <ChartCard className="viz-span-2" title={t('analytics.monthly_trend')} subtitle={t('viz.trend_sub')}
            figure={fmtNum(months.reduce((s, m) => s + m.total, 0))} figureLabel={t('viz.last_12')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('viz.month'), t('viz.submitted'), t('dash.implemented')], months.map((m) => [m.title, fmtNum(m.total), fmtNum(m.implemented)]))}>
            <ColumnChart data={months.map((m) => ({ label: m.label, title: m.title, value: m.total }))}
              valueLabel={t('viz.ideas_submitted')} average averageLabel={t('viz.average')} />
          </ChartCard>

          <ChartCard title={t('analytics.impact_dist')} subtitle={t('viz.cat_sub')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('viz.category'), t('viz.ideas')], topCats.map((c) => [c.label, fmtNum(c.value)]))}>
            {topCats.length ? <BarList data={topCats} color="var(--series-1)" /> : <EmptyState title={t('analytics.no_trend')} />}
          </ChartCard>

          <ChartCard title={t('analytics.score_dist')} subtitle={t('viz.score_sub')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('viz.band'), t('viz.ideas'), '%'], scoreSplit.map((s) => [s.label, fmtNum(s.value), `${pct(s.value, scored)}%`]))}>
            <div className="viz-score">
              <Gauge value={avgScore ? Math.round(avgScore) : 0} color={scoreColor} label="/ 100" />
              <div style={{ flex: 1, minWidth: 200 }}>
                {scored > 0 ? (
                  <>
                    <StackedBar data={scoreSplit} ariaLabel={t('analytics.score_dist')} />
                    <div style={{ marginTop: 14 }}><Legend items={scoreSplit} /></div>
                  </>
                ) : <p className="viz-note">{t('viz.no_scores')}</p>}
              </div>
            </div>
          </ChartCard>

          <ChartCard title={t('an2.waiting')} subtitle={t('an2.waiting_sub')}
            figure={fmtNum(waitingTotal)} figureLabel={t('viz.in_review')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('an2.stage'), t('viz.ideas'), t('an2.over_7d'), t('an2.avg_wait')], waiting.map((w) => [w.label, fmtNum(w.cnt), fmtNum(w.over_7d), w.avg_days != null ? `${w.avg_days} ${t('an2.days')}` : '-']))}>
            {waiting.length ? (
              <>
                <BarList data={waiting.map((w) => ({ label: w.label, value: w.cnt }))} max={Math.max(...waiting.map((w) => w.cnt))} color="var(--series-3)" />
                <p className="viz-note">{stuck ? t('an2.stuck_note', { n: stuck }) : t('an2.none_stuck')}</p>
              </>
            ) : <EmptyState title={t('an2.nothing_waiting')} />}
          </ChartCard>

          <ChartCard title={t('an2.by_dept')} subtitle={t('an2.by_dept_sub')}
            tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
            table={tbl([t('an2.dept'), t('viz.ideas'), t('viz.stage_approved'), t('viz.stage_implemented')], depts.map((d) => [d.department === '-' ? t('an2.no_dept') : d.department, fmtNum(d.total), fmtNum(d.approved), fmtNum(d.implemented)]))}>
            {depts.length ? (
              <BarList data={depts.map((d) => ({ label: d.department === '-' ? t('an2.no_dept') : d.department, value: d.total, sub: t('an2.n_approved', { n: fmtNum(d.approved) }) }))}
                color="var(--series-2)" />
            ) : <EmptyState title={t('viz.no_data')} />}
          </ChartCard>

          {people.length > 0 && (
            <ChartCard title={t('an2.top_people')} subtitle={t('an2.top_people_sub')}
              tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
              table={tbl([t('an2.person'), t('an2.dept'), t('viz.ideas'), t('viz.stage_approved')], people.map((p) => [p.name, p.department || '-', fmtNum(p.total), fmtNum(p.approved)]))}>
              <BarList data={people.map((p) => ({ label: p.department ? `${p.name} · ${p.department}` : p.name, value: p.total }))} color="var(--series-5)" />
            </ChartCard>
          )}

          {scoreMonths.length > 1 && (
            <ChartCard className="viz-span-2" title={t('viz.score_trend')} subtitle={t('viz.score_trend_sub')}
              tableLabel={t('viz.table')} chartLabel={t('viz.chart')}
              table={tbl([t('viz.month'), t('analytics.avg_score')], scoreMonths.map((m) => [m.title, fmtNum(m.avg_score)]))}>
              <AreaChart data={months.map((m) => ({ label: m.label, title: m.title, value: m.avg_score }))}
                color="var(--series-7)" valueLabel={t('analytics.avg_score')} averageLabel={t('viz.average')} />
            </ChartCard>
          )}
        </div>
      )}
    </div>
  );
}
