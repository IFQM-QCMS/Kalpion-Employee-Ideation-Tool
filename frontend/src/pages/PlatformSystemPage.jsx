import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { platformApi } from '../services/api';
import { useLang } from '../context/LangContext';
import { PageHeader, StatTile } from '../components/UI';
import { ChartCard, ColumnChart, AreaChart, BarList, Gauge, Donut, Legend, fmtNum, colorAt } from '../components/Charts';

/*
 * System & usage, for the platform admin: is the server coping, who is on Kalpion right now,
 * when in the day people use it, and how much room each organisation takes.
 *
 * Server figures come from the server itself, not a hosting provider's API, so they are live
 * and need no extra account. The page refreshes itself every 30 seconds while it is open.
 */

const REFRESH_MS = 30000;
const TZ = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'; } catch { return 'Asia/Kolkata'; }
})();

export function fmtBytes(b) {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024; let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

function fmtDuration(sec) {
  const s = Number(sec) || 0;
  const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

const hourLabel = (h) => {
  const ampm = h < 12 ? 'am' : 'pm';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}${ampm}`;
};

const LEVEL_TONE = { low: 'success', moderate: 'info', high: 'warning', critical: 'danger', unknown: 'info' };
const LEVEL_COLOR = { low: 'var(--success)', moderate: 'var(--series-1)', high: 'var(--warning)', critical: 'var(--danger)', unknown: 'var(--subtle)' };
const LEVEL_WORD = { low: 'Low', moderate: 'Moderate', high: 'High', critical: 'Critical', unknown: 'Not available' };

function Meter({ title, pctValue, level, line1, line2 }) {
  return (
    <div className="card" style={{ display: 'flex', gap: 16, alignItems: 'center', padding: 16, margin: 0 }}>
      <Gauge value={pctValue == null ? 0 : Math.round(pctValue)} max={100} size={104} thickness={10}
        color={LEVEL_COLOR[level] || LEVEL_COLOR.unknown} label="%" />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>{title}</div>
        <div style={{ fontSize: 16, fontWeight: 800, color: LEVEL_COLOR[level] || 'var(--text)' }}>
          {LEVEL_WORD[level] || '-'}
        </div>
        {line1 && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{line1}</div>}
        {line2 && <div style={{ fontSize: 11.5, color: 'var(--subtle)' }}>{line2}</div>}
      </div>
    </div>
  );
}

export default function PlatformSystemPage() {
  const { t } = useLang();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState(null);
  const [sort, setSort] = useState('total_bytes');
  const timer = useRef(null);

  async function load() {
    try {
      const res = await platformApi.system(TZ);
      if (res.data?.success) { setData(res.data); setError(''); setUpdated(new Date()); }
      else setError(res.data?.error || t('msg.server_error'));
    } catch (e) {
      setError(e?.response?.data?.error || t('msg.network_error'));
    }
  }

  useEffect(() => {
    load();
    timer.current = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const orgs = useMemo(() => {
    const list = [...(data?.storage?.organisations || [])];
    list.sort((a, b) => (Number(b[sort]) || 0) - (Number(a[sort]) || 0));
    return list;
  }, [data, sort]);

  if (!data) {
    return (
      <>
        <PageHeader title={t('sys.title')} subtitle={t('sys.subtitle')} />
        {error ? <div className="alert alert-danger">{error}</div> : <div className="empty-state"><div className="spinner"></div></div>}
      </>
    );
  }

  const { server, online, activity: act, storage } = data;
  const tot = storage.totals;
  const noSamples = !act.typical_day.some((h) => h.samples > 0);

  const todaySeries = act.today.map((h) => ({ label: hourLabel(h.hour), value: h.peak, title: `${hourLabel(h.hour)}: up to ${h.peak ?? 0} online` }));
  const typicalSeries = act.typical_day.map((h) => ({ label: hourLabel(h.hour), value: h.avg, title: `${hourLabel(h.hour)}: ${h.avg} online on average, peak ${h.peak}` }));
  const signinSeries = act.signins_by_hour.map((h) => ({ label: hourLabel(h.hour), value: h.count, title: `${hourLabel(h.hour)}: ${h.count} sign-ins` }));
  const dauSeries = act.daily_active.map((d) => ({ label: d.day.slice(5), value: d.users, title: `${d.day}: ${d.users} people in ${d.orgs} organisation(s)` }));
  const busiestSignin = act.signins_by_hour.reduce((b, h) => (h.count > (b?.count ?? 0) ? h : b), null);

  const storageSplit = [
    { label: t('sys.st_org_db'), value: tot.db_bytes },
    { label: t('sys.st_files'), value: tot.files_bytes },
    { label: t('sys.st_platform_db'), value: tot.master_db_bytes },
    ...(tot.orphan_db_bytes > 0 ? [{ label: t('sys.st_orphan'), value: tot.orphan_db_bytes }] : []),
  ].map((d, i) => ({ ...d, color: colorAt(i) }));

  return (
    <>
      <PageHeader
        title={t('sys.title')}
        subtitle={t('sys.subtitle')}
        actions={(
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--subtle)' }}>
              {updated ? t('sys.updated', { time: updated.toLocaleTimeString() }) : ''}
            </span>
            <button className="btn btn-outline btn-sm" onClick={load}>{t('btn.refresh')}</button>
          </div>
        )}
      />
      {error && <div className="alert alert-warning">{error}</div>}

      {/* Right now */}
      <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 12 }}>
        <StatTile label={t('sys.live_now')} value={online.users} tone="success" icon="users"
          hint={t('sys.live_now_hint', { orgs: online.orgs })} />
        <StatTile label={t('sys.active_today')} value={act.active_users.today} tone="info" icon="users" />
        <StatTile label={t('sys.active_week')} value={act.active_users.week} tone="info" icon="users" />
        <StatTile label={t('sys.active_month')} value={act.active_users.month} tone="info" icon="users" />
        <StatTile label={t('sys.total_users')} value={tot.users} tone="primary" icon="users"
          hint={t('sys.total_users_hint', { active: fmtNum(tot.active_users), orgs: tot.organisations })} />
        <StatTile label={t('sys.peak_online')} value={act.peak_online} tone="accent" icon="star"
          hint={t('sys.peak_online_hint', { days: act.days })} />
      </div>

      {/* Server */}
      <h2 className="section-h2" style={{ fontSize: 15, margin: '22px 0 10px' }}>{t('sys.server')}</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))', gap: 12 }}>
        <Meter title={t('sys.cpu')} pctValue={server.cpu.pct} level={server.cpu.level}
          line1={server.cpu.pct == null ? t('sys.cpu_na') : t('sys.cpu_line', { l1: server.cpu.load_1m.toFixed(2), l5: server.cpu.load_5m.toFixed(2), l15: server.cpu.load_15m.toFixed(2) })}
          line2={t('sys.cores', { n: server.cpu.cores })} />
        <Meter title={t('sys.memory')} pctValue={server.memory.pct} level={server.memory.level}
          line1={`${fmtBytes(server.memory.used)} / ${fmtBytes(server.memory.total)}`}
          line2={t('sys.app_mem', { mem: fmtBytes(server.app_memory) })} />
        <Meter title={t('sys.disk')} pctValue={server.disk?.pct ?? null} level={server.disk?.level || 'unknown'}
          line1={server.disk ? `${fmtBytes(server.disk.used)} / ${fmtBytes(server.disk.total)}` : t('sys.disk_na')}
          line2={server.disk ? t('sys.disk_free', { free: fmtBytes(server.disk.free) }) : ''} />
        <div className="card" style={{ padding: 16, margin: 0, fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.8 }}>
          <div><b>{t('sys.server_up')}</b> {fmtDuration(server.uptime_seconds)}</div>
          <div><b>{t('sys.app_up')}</b> {fmtDuration(server.app_uptime_seconds)}</div>
          <div><b>{t('sys.admins_online')}</b> {online.platform_admins}</div>
          <div style={{ fontSize: 11, color: 'var(--subtle)' }}>{t('sys.server_note')}</div>
        </div>
      </div>

      {/* When people use Kalpion */}
      <h2 className="section-h2" style={{ fontSize: 15, margin: '22px 0 10px' }}>{t('sys.when')}</h2>
      {noSamples && <div className="alert alert-info" style={{ fontSize: 13 }}>{t('sys.collecting')}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(380px,1fr))', gap: 12 }}>
        <ChartCard title={t('sys.today_title')} subtitle={t('sys.today_sub', { tz: act.tz })}
          figure={online.users} figureLabel={t('sys.now')}
          table={{ columns: [t('sys.hour'), t('sys.peak')], rows: act.today.filter((h) => h.peak != null).map((h) => [hourLabel(h.hour), h.peak]) }}>
          <ColumnChart data={todaySeries} valueLabel={t('sys.online')} />
        </ChartCard>
        <ChartCard title={t('sys.typical_title')} subtitle={t('sys.typical_sub', { days: act.days })}
          figure={act.busiest_hour != null ? hourLabel(act.busiest_hour) : '-'} figureLabel={t('sys.busiest')}
          table={{ columns: [t('sys.hour'), t('sys.avg'), t('sys.peak')], rows: act.typical_day.map((h) => [hourLabel(h.hour), h.avg, h.peak]) }}>
          <AreaChart data={typicalSeries} valueLabel={t('sys.online')} average={false} />
        </ChartCard>
        <ChartCard title={t('sys.signins_title')} subtitle={t('sys.signins_sub', { days: act.days, n: fmtNum(act.signins_total) })}
          figure={busiestSignin && busiestSignin.count > 0 ? hourLabel(busiestSignin.hour) : '-'} figureLabel={t('sys.busiest')}
          table={{ columns: [t('sys.hour'), t('sys.signins')], rows: act.signins_by_hour.map((h) => [hourLabel(h.hour), h.count]) }}>
          <ColumnChart data={signinSeries} valueLabel={t('sys.signins')} color="var(--series-2)" />
        </ChartCard>
        <ChartCard title={t('sys.dau_title')} subtitle={t('sys.dau_sub', { days: act.days })}
          figure={act.active_users.today} figureLabel={t('sys.today')}
          table={{ columns: [t('sys.day'), t('sys.people'), t('sys.orgs')], rows: act.daily_active.map((d) => [d.day, d.users, d.orgs]) }}>
          {dauSeries.length ? <AreaChart data={dauSeries} valueLabel={t('sys.people')} color="var(--series-3)" />
            : <div className="empty-state">{t('sys.no_data_yet')}</div>}
        </ChartCard>
      </div>

      {/* Storage */}
      <h2 className="section-h2" style={{ fontSize: 15, margin: '22px 0 10px' }}>{t('sys.storage')}</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(380px,1fr))', gap: 12 }}>
        <ChartCard title={t('sys.storage_total')} subtitle={t('sys.storage_total_sub')}
          figure={fmtBytes(tot.all_bytes)} figureLabel={t('sys.in_all')}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
            <Donut data={storageSplit} centerValue={fmtBytes(tot.all_bytes)} centerLabel={t('sys.used')} ariaLabel={t('sys.storage_total')} />
            <div style={{ flex: 1, minWidth: 180 }}>
              <Legend items={storageSplit} showValue={false} />
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
                {storageSplit.map((d) => <div key={d.label}>{d.label}: <b>{fmtBytes(d.value)}</b></div>)}
                <div>{t('sys.files_count', { n: fmtNum(tot.files) })}</div>
              </div>
            </div>
          </div>
        </ChartCard>
        <ChartCard title={t('sys.storage_by_org')} subtitle={t('sys.storage_by_org_sub')}>
          <BarList data={orgs.slice(0, 10).map((o) => ({ label: o.name, value: o.total_bytes }))} format={fmtBytes} />
        </ChartCard>
      </div>

      {/* Per organisation */}
      <div className="card" style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <div className="card-title" style={{ margin: 0 }}>{t('sys.per_org')}</div>
          <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>
            {t('sys.sort_by')}
            <select className="form-control" style={{ width: 'auto', padding: '4px 8px' }} value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="total_bytes">{t('sys.col_storage')}</option>
              <option value="online_now">{t('sys.col_online')}</option>
              <option value="active_30d">{t('sys.col_active30')}</option>
              <option value="users">{t('sys.col_users')}</option>
              <option value="ideas">{t('sys.col_ideas')}</option>
            </select>
          </label>
        </div>
        <div className="table-wrap" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>{t('sys.col_org')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_online')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_active7')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_active30')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_users')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_expected')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_ideas')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_db')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_files')}</th>
                <th style={{ textAlign: 'right' }}>{t('sys.col_storage')}</th>
              </tr>
            </thead>
            <tbody>
              {orgs.map((o) => {
                const over = o.max_users && o.active_users > o.max_users;
                return (
                  <tr key={o.id}>
                    <td>
                      <Link to={`/platform/tenants/${o.id}`}><b>{o.name}</b></Link>
                      <div style={{ fontSize: 11, color: 'var(--subtle)' }}>
                        {o.slug}{o.plan_name ? ` · ${o.plan_name}` : ''}{o.status !== 'active' ? ` · ${o.status}` : ''}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {o.online_now > 0 ? <span style={{ color: 'var(--success)', fontWeight: 700 }}>● {o.online_now}</span> : 0}
                    </td>
                    <td style={{ textAlign: 'right' }}>{o.active_7d}</td>
                    <td style={{ textAlign: 'right' }}>{o.active_30d}</td>
                    <td style={{ textAlign: 'right', color: over ? 'var(--danger)' : undefined }}
                      title={o.max_users ? t('sys.plan_allows', { n: o.max_users }) : ''}>
                      {o.db_error ? '-' : `${o.active_users}${o.max_users ? ` / ${o.max_users}` : ''}`}
                    </td>
                    <td style={{ textAlign: 'right' }}>{o.expected_users ?? '-'}</td>
                    <td style={{ textAlign: 'right' }}>{o.db_error ? '-' : fmtNum(o.ideas)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtBytes(o.db_bytes)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtBytes(o.files_bytes)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtBytes(o.total_bytes)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
