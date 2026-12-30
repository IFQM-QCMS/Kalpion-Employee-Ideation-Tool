import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { platformApi } from '../services/api';
import { useLang } from '../context/LangContext';
import { useToast } from '../context/ToastContext';
import { PageHeader, StatTile } from '../components/UI';
import { ChartCard, ColumnChart, BarList, Donut, Legend, colorAt } from '../components/Charts';
import { fmtDate } from '../utils/helpers';

/*
 * Insights for IFQM: which organisations are healthy and which are drifting (Health), what the
 * platform earns and what is due (Revenue), and how organisations compare (Compare).
 */

const inr = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const BAND = {
  healthy: { color: 'var(--success)', bg: 'var(--success-light)', key: 'ins.band_healthy' },
  watch:   { color: 'var(--warning)', bg: 'var(--warning-light)', key: 'ins.band_watch' },
  at_risk: { color: 'var(--danger)',  bg: 'var(--danger-light)',  key: 'ins.band_at_risk' },
};
const TABS = ['health', 'revenue', 'compare'];

function Pill({ band, t }) {
  const b = BAND[band] || BAND.watch;
  return (
    <span style={{ background: b.bg, color: b.color, fontWeight: 700, fontSize: 11.5, padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>
      {t(b.key)}
    </span>
  );
}

function ScoreRing({ score, band }) {
  const color = (BAND[band] || BAND.watch).color;
  return (
    <div style={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center',
      background: `conic-gradient(${color} ${score * 3.6}deg, var(--border) 0deg)` }}>
      <div style={{ width: 34, height: 34, borderRadius: '50%', background: 'var(--card-bg, #fff)', display: 'grid',
        placeItems: 'center', fontSize: 13, fontWeight: 800, color }}>{score}</div>
    </div>
  );
}

const trend = (now, before) => {
  if (!before && !now) return '';
  if (!before) return '↑';
  const d = Math.round(((now - before) / before) * 100);
  return d === 0 ? '→' : d > 0 ? `↑${d}%` : `↓${Math.abs(d)}%`;
};

// ── Health ─────────────────────────────────────────────────────────────────────────────────
function HealthTab({ t }) {
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const load = (fresh) => platformApi.insightsHealth(fresh)
    .then((r) => { setData(r.data); setError(''); })
    .catch((e) => setError(e?.response?.data?.error || t('msg.network_error')));
  useEffect(() => { load(false); /* eslint-disable-next-line */ }, []);

  if (!data) return error ? <div className="alert alert-danger">{error}</div> : <div className="empty-state"><div className="spinner"></div></div>;
  const s = data.summary;
  const list = data.organisations.filter((o) => filter === 'all' || o.band === filter);

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: 12 }}>
        <StatTile label={t('ins.avg_score')} value={s.average ?? '-'} tone="primary" icon="star" />
        <StatTile label={t('ins.band_healthy')} value={s.healthy} tone="success" icon="users" onClick={() => setFilter('healthy')} />
        <StatTile label={t('ins.band_watch')} value={s.watch} tone="warning" icon="users" onClick={() => setFilter('watch')} />
        <StatTile label={t('ins.band_at_risk')} value={s.at_risk} tone="danger" icon="users" onClick={() => setFilter('at_risk')} />
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <div className="tabs-inline">
            {['all', 'at_risk', 'watch', 'healthy'].map((f) => (
              <button key={f} type="button" className={`tab-pill ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>
                {f === 'all' ? t('ins.all') : t(BAND[f].key)}
              </button>
            ))}
          </div>
          <button className="btn btn-outline btn-sm" onClick={() => load(true)}>{t('btn.refresh')}</button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--subtle)', marginBottom: 10 }}>{t('ins.health_explain')}</div>
        {!list.length ? <div className="empty-state">{t('ins.none_here')}</div> : (
          <div style={{ display: 'grid', gap: 10 }}>
            {list.map((o) => (
              <div key={o.id} style={{ border: '1px solid var(--border)', borderLeft: `4px solid ${(BAND[o.band] || BAND.watch).color}`,
                borderRadius: 10, padding: 12, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 12 }}>
                <ScoreRing score={o.score} band={o.band} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Link to={`/platform/tenants/${o.id}`} style={{ fontWeight: 700 }}>{o.name}</Link>
                    <Pill band={o.band} t={t} />
                    {o.new_org && <span style={{ fontSize: 11, color: 'var(--subtle)' }}>{t('ins.new_org', { n: o.age_days })}</span>}
                    <span style={{ fontSize: 11.5, color: 'var(--subtle)' }}>{o.plan_name || t('ins.no_plan')} · {o.billing_label}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--text-muted)', marginTop: 6 }}>
                    <span>{t('ins.h_active', { a: o.active_30, u: o.users ?? '-' })}</span>
                    <span>{t('ins.h_week', { n: o.active_7 })} {trend(o.active_7, o.active_prev_7)}</span>
                    <span>{t('ins.h_ideas', { n: o.ideas_30 })} {trend(o.ideas_30, o.ideas_prev_30)}</span>
                    <span>{t('ins.h_pending', { n: o.pending, s: o.stuck })}</span>
                    <span>{o.last_seen_days == null ? t('ins.h_never') : t('ins.h_last_seen', { n: o.last_seen_days })}</span>
                    <span>{o.admin_active ? t('ins.h_admin_yes') : t('ins.h_admin_no')}</span>
                  </div>
                  {o.reasons.length > 0 && (
                    <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                      {o.reasons.map((r) => <li key={r}>{r}</li>)}
                    </ul>
                  )}
                  {o.actions.length > 0 && (
                    <div style={{ marginTop: 6, fontSize: 12.5 }}>
                      <b>{t('ins.suggested')}</b> {o.actions.join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

// ── Revenue ────────────────────────────────────────────────────────────────────────────────
function RevenueTab({ t }) {
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const load = (fresh) => platformApi.insightsRevenue(fresh)
    .then((r) => { setData(r.data); setError(''); if (!from) setFrom(r.data.collected.financial_year_from); })
    .catch((e) => setError(e?.response?.data?.error || t('msg.network_error')));
  useEffect(() => { load(false); /* eslint-disable-next-line */ }, []);

  async function download() {
    try {
      const res = await platformApi.paymentsCsv(from, to);
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url; a.download = `kalpion-payments-${from}-to-${to}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      showToast(t('msg.network_error'), 'danger');
    }
  }

  if (!data) return error ? <div className="alert alert-danger">{error}</div> : <div className="empty-state"><div className="spinner"></div></div>;
  const c = data.collected;
  const monthSeries = data.months.map((m) => ({
    label: new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short' }),
    value: m.amount, title: `${m.month}: ${inr(m.amount)} from ${m.payments} payment(s)`,
  }));
  const planSplit = data.mrr_by_plan.map((d, i) => ({ ...d, color: colorAt(i) }));

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 12 }}>
        <StatTile label={t('ins.mrr')} value={inr(data.mrr)} tone="success" icon="star" hint={t('ins.mrr_hint', { n: data.counts.paying })} />
        <StatTile label={t('ins.arr')} value={inr(data.arr)} tone="primary" icon="star" hint={t('ins.arr_hint')} />
        <StatTile label={t('ins.due_30')} value={inr(data.due_30.amount)} tone="info" icon="building" hint={t('ins.n_orgs', { n: data.due_30.count })} />
        <StatTile label={t('ins.overdue')} value={inr(data.overdue_total)} tone="danger" icon="building" hint={t('ins.n_orgs', { n: data.counts.overdue })} />
        <StatTile label={t('ins.this_month')} value={inr(c.this_month)} tone="success" icon="star" hint={t('ins.last_month', { amount: inr(c.last_month) })} />
        <StatTile label={t('ins.fy')} value={inr(c.financial_year)} tone="accent" icon="star" hint={t('ins.fy_hint', { from: fmtDate(c.financial_year_from), gst: inr(c.financial_year_gst) })} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--subtle)', margin: '8px 0 14px' }}>
        {t('ins.rev_counts', { trial: data.counts.trial, pipeline: inr(data.trial_pipeline_mrr), lifetime: data.counts.lifetime, payg: data.counts.payg, none: data.counts.no_plan })}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(380px,1fr))', gap: 12 }}>
        <ChartCard title={t('ins.collected_title')} subtitle={t('ins.collected_sub')} figure={inr(c.all_time)} figureLabel={t('ins.all_time')}
          table={{ columns: [t('ins.month'), t('ins.amount'), 'GST', t('ins.payments')], rows: data.months.map((m) => [m.month, inr(m.amount), inr(m.gst), m.payments]) }}>
          <ColumnChart data={monthSeries} valueLabel={t('ins.amount')} format={inr} />
        </ChartCard>
        <ChartCard title={t('ins.mrr_split')} subtitle={t('ins.mrr_split_sub')}>
          {planSplit.length ? (
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <Donut data={planSplit} centerValue={inr(data.mrr)} centerLabel={t('ins.per_month')} ariaLabel={t('ins.mrr_split')} />
              <div style={{ flex: 1, minWidth: 160 }}>
                <Legend items={planSplit} showValue={false} />
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
                  {data.mrr_by_cycle.map((d) => <div key={d.label}>{d.label}: <b>{inr(d.value)}</b> {t('ins.per_month')}</div>)}
                </div>
              </div>
            </div>
          ) : <div className="empty-state">{t('ins.no_paying')}</div>}
        </ChartCard>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(380px,1fr))', gap: 12, marginTop: 12 }}>
        <div className="card" style={{ margin: 0 }}>
          <div className="card-title">{t('ins.renewals')}</div>
          {!data.renewals.length ? <div className="empty-state">{t('ins.none_due')}</div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{t('ins.org')}</th><th>{t('ins.due')}</th><th style={{ textAlign: 'right' }}>{t('ins.amount')}</th></tr></thead>
              <tbody>{data.renewals.map((r) => (
                <tr key={`${r.id}-${r.kind}`}>
                  <td><Link to={`/platform/tenants/${r.id}`}>{r.name}</Link>
                    <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{r.plan_name} · {r.cycle_label}{r.kind === 'first_payment' ? ` · ${t('ins.first_payment')}` : ''}</div></td>
                  <td>{r.ends_at ? fmtDate(r.ends_at) : '-'}<div style={{ fontSize: 11, color: r.days_left <= 7 ? 'var(--danger)' : 'var(--subtle)' }}>{t('ins.in_days', { n: r.days_left })}</div></td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(r.amount)}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </div>
        <div className="card" style={{ margin: 0 }}>
          <div className="card-title">{t('ins.overdue_list')}</div>
          {!data.overdue.length ? <div className="empty-state">{t('ins.none_overdue')}</div> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{t('ins.org')}</th><th>{t('ins.late')}</th><th style={{ textAlign: 'right' }}>{t('ins.amount')}</th></tr></thead>
              <tbody>{data.overdue.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/platform/billing`}>{r.name}</Link><div style={{ fontSize: 11, color: 'var(--subtle)' }}>{r.plan_name}</div></td>
                  <td style={{ color: 'var(--danger)' }}>{t('ins.days_late', { n: r.overdue_days ?? 0 })}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(r.amount)}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <div className="card-title" style={{ margin: 0 }}>{t('ins.recent_payments')}</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 12 }}>{t('ins.from')}<input type="date" className="form-control" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label style={{ fontSize: 12 }}>{t('ins.to')}<input type="date" className="form-control" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <button className="btn btn-primary btn-sm" onClick={download}>{t('ins.download_csv')}</button>
          </div>
        </div>
        <div style={{ fontSize: 12, color: 'var(--subtle)', marginBottom: 8 }}>{t('ins.csv_hint')}</div>
        {!data.recent_payments.length ? <div className="empty-state">{t('ins.no_payments')}</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{t('ins.date')}</th><th>{t('ins.org')}</th><th>{t('ins.method')}</th><th style={{ textAlign: 'right' }}>{t('ins.amount')}</th><th style={{ textAlign: 'right' }}>GST</th></tr></thead>
            <tbody>{data.recent_payments.map((p) => (
              <tr key={p.id}>
                <td>{fmtDate(p.paid_at)}</td>
                <td>{p.org_name || '-'}</td>
                <td>{p.method === 'online' ? t('ins.online') : t('ins.recorded', { who: p.recorded_by || 'IFQM' })}
                  <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{p.reference}</div></td>
                <td style={{ textAlign: 'right', fontWeight: 700 }}>{inr(p.amount)}</td>
                <td style={{ textAlign: 'right' }}>{inr(p.gst)}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

// ── Compare ────────────────────────────────────────────────────────────────────────────────
function fmtMetric(m, v) {
  if (v == null) return '-';
  if (m.unit === '%') return `${v}%`;
  if (m.unit === 'Rs') return inr(v);
  if (m.unit === 'days') return `${v} d`;
  return String(v);
}

function CompareTab({ t }) {
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState('participation');
  const [report, setReport] = useState(null);
  useEffect(() => {
    setData(null);
    platformApi.insightsBenchmark(days)
      .then((r) => { setData(r.data); setError(''); })
      .catch((e) => setError(e?.response?.data?.error || t('msg.network_error')));
    // eslint-disable-next-line
  }, [days]);

  const m = useMemo(() => data?.metrics.find((x) => x.key === metric), [data, metric]);
  if (!data) return error ? <div className="alert alert-danger">{error}</div> : <div className="empty-state"><div className="spinner"></div></div>;

  const ranked = [...data.organisations].filter((o) => o[metric] != null)
    .sort((a, b) => (m.better === 'low' ? a[metric] - b[metric] : b[metric] - a[metric]));
  const cell = (o, mm) => {
    const v = o[mm.key]; const med = data.medians[mm.key];
    if (v == null || med == null) return {};
    const good = mm.better === 'low' ? v < med : v > med;
    const same = v === med;
    return { color: same ? undefined : good ? 'var(--success)' : 'var(--danger)', fontWeight: same ? 400 : 700 };
  };

  return (
    <>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <span style={{ fontSize: 13 }}>{t('ins.period')}</span>
        <div className="tabs-inline">
          {[30, 90, 180, 365].map((d) => (
            <button key={d} type="button" className={`tab-pill ${days === d ? 'active' : ''}`} onClick={() => setDays(d)}>{t('ins.last_n_days', { n: d })}</button>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 12, color: 'var(--subtle)', marginBottom: 12 }}>{t('ins.compare_explain', { n: data.compared })}</div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(380px,1fr))', gap: 12 }}>
        <ChartCard title={t('ins.ranking')} subtitle={m?.help}
          action={(
            <select className="form-control" style={{ width: 'auto', padding: '4px 8px' }} value={metric} onChange={(e) => setMetric(e.target.value)}>
              {data.metrics.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          )}>
          {ranked.length ? <BarList data={ranked.slice(0, 12).map((o) => ({ label: o.name, value: o[metric] }))} format={(v) => fmtMetric(m, v)} showShare={false} />
            : <div className="empty-state">{t('ins.no_data')}</div>}
          {data.medians[metric] != null && (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
              {t('ins.platform_median', { v: fmtMetric(m, data.medians[metric]) })} · {t('ins.best', { v: fmtMetric(m, data.best[metric]) })}
            </div>
          )}
        </ChartCard>
        <div className="card" style={{ margin: 0 }}>
          <div className="card-title">{t('ins.platform_typical')}</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {data.metrics.map((x) => (
              <div key={x.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, borderBottom: '1px dashed var(--border)', paddingBottom: 6 }}>
                <span title={x.help}>{x.label}</span>
                <span><b>{fmtMetric(x, data.medians[x.key])}</b> <span style={{ color: 'var(--subtle)', fontSize: 11.5 }}>({t('ins.best', { v: fmtMetric(x, data.best[x.key]) })})</span></span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-title">{t('ins.every_org')}</div>
        <div style={{ fontSize: 12, color: 'var(--subtle)', marginBottom: 8 }}>{t('ins.colour_key')}</div>
        <div className="table-wrap" style={{ overflowX: 'auto' }}><table className="table">
          <thead><tr>
            <th>{t('ins.org')}</th><th style={{ textAlign: 'right' }}>{t('ins.standing')}</th>
            <th style={{ textAlign: 'right' }}>{t('ins.people')}</th><th style={{ textAlign: 'right' }}>{t('ins.ideas')}</th>
            {data.metrics.map((x) => <th key={x.key} style={{ textAlign: 'right' }} title={x.help}>{x.label}</th>)}
            <th></th>
          </tr></thead>
          <tbody>{data.organisations.map((o) => (
            <tr key={o.id}>
              <td><Link to={`/platform/tenants/${o.id}`}>{o.name}</Link>{o.people < 5 && <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{t('ins.too_small')}</div>}</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{o.overall == null ? '-' : t('ins.top_pct', { n: 100 - o.overall })}</td>
              <td style={{ textAlign: 'right' }}>{o.people}</td>
              <td style={{ textAlign: 'right' }}>{o.ideas}</td>
              {data.metrics.map((x) => <td key={x.key} style={{ textAlign: 'right', ...cell(o, x) }}>{fmtMetric(x, o[x.key])}</td>)}
              <td><button className="btn btn-outline btn-sm" onClick={() => setReport(o)}>{t('ins.report')}</button></td>
            </tr>))}</tbody>
        </table></div>
      </div>

      {report && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setReport(null)}>
          <div className="modal" style={{ maxWidth: 640 }}>
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>{t('ins.report_title', { name: report.name })}</h3>
              <button className="btn btn-sm" onClick={() => setReport(null)} aria-label="Close">×</button>
            </div>
            <div className="modal-body" id="bench-report">
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0 }}>
                {t('ins.report_intro', { days: data.days, n: data.compared })}
              </p>
              <table className="table">
                <thead><tr><th>{t('ins.measure')}</th><th style={{ textAlign: 'right' }}>{report.name}</th>
                  <th style={{ textAlign: 'right' }}>{t('ins.typical')}</th><th style={{ textAlign: 'right' }}>{t('ins.best_col')}</th><th style={{ textAlign: 'right' }}>{t('ins.standing')}</th></tr></thead>
                <tbody>{data.metrics.map((x) => (
                  <tr key={x.key}>
                    <td>{x.label}<div style={{ fontSize: 11, color: 'var(--subtle)' }}>{x.help}</div></td>
                    <td style={{ textAlign: 'right', ...cell(report, x) }}>{fmtMetric(x, report[x.key])}</td>
                    <td style={{ textAlign: 'right' }}>{fmtMetric(x, data.medians[x.key])}</td>
                    <td style={{ textAlign: 'right' }}>{fmtMetric(x, data.best[x.key])}</td>
                    <td style={{ textAlign: 'right' }}>{report.percentile[x.key] == null ? '-' : t('ins.top_pct', { n: 100 - report.percentile[x.key] })}</td>
                  </tr>))}</tbody>
              </table>
              <p style={{ fontSize: 11.5, color: 'var(--subtle)' }}>{t('ins.report_privacy')}</p>
            </div>
            <div className="modal-footer">
              <button className="btn btn-outline" onClick={() => setReport(null)}>{t('btn.close')}</button>
              <button className="btn btn-primary" onClick={() => window.print()}>{t('ins.print')}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function PlatformInsightsPage() {
  const { t } = useLang();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'health';
  return (
    <>
      <PageHeader title={t('ins.title')} subtitle={t('ins.subtitle')} />
      <div className="tabs-inline" style={{ marginBottom: 16 }} role="tablist">
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab-pill ${tab === k ? 'active' : ''}`}
            onClick={() => setParams({ tab: k })}>{t(`ins.tab_${k}`)}</button>
        ))}
      </div>
      {tab === 'health' && <HealthTab t={t} />}
      {tab === 'revenue' && <RevenueTab t={t} />}
      {tab === 'compare' && <CompareTab t={t} />}
    </>
  );
}
