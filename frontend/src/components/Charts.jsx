/**
 * Dependency-free chart primitives for every dashboard in the product.
 *
 * Rules these follow (the dataviz method):
 *  - Categorical hues in a fixed, CVD-validated order; status hues reserved for status.
 *    The colours are CSS variables (see index.css, "CHART TOKENS"), so dark mode gets its own
 *    validated steps rather than an automatic flip.
 *  - Thin marks: bars <= 24px with a 4px rounded data end, 2px lines, >= 8px markers with a
 *    2px surface ring, hairline gridlines.
 *  - Text never wears the series colour - identity comes from the swatch beside it.
 *  - Every chart has a hover/focus tooltip, and every chart card can show its numbers as a
 *    table, so nothing is reachable only by hovering or only by colour.
 */
import { useEffect, useId, useRef, useState } from 'react';

// Categorical slots, in the validated order. Never cycled past 8 - fold the rest into "Other".
export const CHART_COLORS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--series-${n})`);

// Idea statuses (fixed order = the order an idea moves through) and organisation states.
export const STATUS_COLORS = {
  Submitted: 'var(--st-submitted)', 'Under Review': 'var(--st-review)', Approved: 'var(--st-approved)',
  Implemented: 'var(--st-implemented)', Rejected: 'var(--st-rejected)', Draft: 'var(--st-draft)',
  active: 'var(--status-good)', suspended: 'var(--status-critical)', pending: 'var(--status-warning)',
};
export const STATUS_ORDER = ['Submitted', 'Under Review', 'Approved', 'Implemented', 'Rejected'];

export const colorAt = (i) => CHART_COLORS[Math.min(i, CHART_COLORS.length - 1)];

const nf = new Intl.NumberFormat('en-IN');
/** 1,284 · 12.9K · 4.2L - compact where the space is small, full elsewhere. */
export function fmtNum(v, compact = false) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  if (!compact || Math.abs(n) < 10000) return nf.format(Math.round(n * 10) / 10);
  if (Math.abs(n) >= 1e7) return (n / 1e7).toFixed(1).replace(/\.0$/, '') + ' Cr';
  if (Math.abs(n) >= 1e5) return (n / 1e5).toFixed(1).replace(/\.0$/, '') + ' L';
  return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
}
export const pct = (v, total) => (total > 0 ? Math.round((Number(v) / total) * 1000) / 10 : 0);

/**
 * The rendered width of the chart's box, so the SVG is drawn at 1:1 and its text stays at
 * the size it was set in instead of scaling with the card (11px ticks became 20px on a wide
 * screen when a fixed 600-unit viewBox was stretched to fill it).
 */
function useWidth(ref, fallback = 600) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => {
      const cw = Math.round(e.contentRect.width);
      if (cw > 0) setW(cw);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/* ── Tooltip ─────────────────────────────────────────────────────────────── */
function useTip() {
  const ref = useRef(null);
  const [tip, setTip] = useState(null);
  const show = (evt, content) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    let x; let y;
    if (evt?.clientX != null && evt.type !== 'focus') { x = evt.clientX - box.left; y = evt.clientY - box.top; }
    else {
      const r = evt.currentTarget.getBoundingClientRect();
      x = r.left + r.width / 2 - box.left; y = r.top - box.top;
    }
    setTip({ x, y, w: box.width, content });
  };
  const hide = () => setTip(null);
  return { ref, tip, show, hide };
}

/** Value first, label second - the reader already knows the series and wants the number. */
function Tip({ tip }) {
  if (!tip) return null;
  const left = Math.max(8, Math.min(tip.x + 12, tip.w - 190));
  return (
    <div className="viz-tip" role="status" style={{ left, top: Math.max(0, tip.y - 12) }}>
      {tip.content.title && <div className="viz-tip-title">{tip.content.title}</div>}
      {(tip.content.rows || []).map((r, i) => (
        <div className="viz-tip-row" key={i}>
          {r.color && <span className="viz-tip-key" style={{ background: r.color }} />}
          <strong>{r.value}</strong>
          {r.label && <span>{r.label}</span>}
        </div>
      ))}
    </div>
  );
}

/* ── Card + table view ───────────────────────────────────────────────────── */
/**
 * A chart in a card: title, a one-line subtitle that says what is plotted, an optional
 * headline figure, and a "Table" toggle that shows the same numbers as rows.
 * `table` = { columns: [..], rows: [[..], ..] }.
 */
export function ChartCard({ title, subtitle, figure, figureLabel, action, table, children, className = '', tableLabel = 'Table', chartLabel = 'Chart' }) {
  const [asTable, setAsTable] = useState(false);
  const id = useId();
  return (
    <section className={`card viz-card ${className}`} aria-labelledby={id}>
      <header className="viz-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="viz-title" id={id}>{title}</h2>
          {subtitle && <p className="viz-sub">{subtitle}</p>}
        </div>
        <div className="viz-head-right">
          {figure != null && (
            <div className="viz-figure">
              <span className="viz-figure-val">{figure}</span>
              {figureLabel && <span className="viz-figure-lbl">{figureLabel}</span>}
            </div>
          )}
          {action}
          {table && table.rows?.length > 0 && (
            <button type="button" className="viz-toggle" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
              {asTable ? chartLabel : tableLabel}
            </button>
          )}
        </div>
      </header>
      {asTable && table ? <DataTable {...table} /> : children}
    </section>
  );
}

export function DataTable({ columns = [], rows = [] }) {
  return (
    <div className="viz-table-wrap">
      <table className="viz-table">
        <thead><tr>{columns.map((c, i) => <th key={i} style={i ? { textAlign: 'right' } : undefined}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((v, j) => <td key={j} style={j ? { textAlign: 'right' } : undefined}>{v}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Donut ───────────────────────────────────────────────────────────────── */
/** A ring of parts of one whole. `data` = [{ label, value, color }]. Hover or focus a part. */
export function Donut({ data = [], size = 176, thickness = 22, centerValue, centerLabel, ariaLabel = 'Breakdown' }) {
  const { ref, tip, show, hide } = useTip();
  const [hot, setHot] = useState(null);
  const clean = data.filter((d) => Number(d.value) > 0);
  const total = clean.reduce((s, d) => s + Number(d.value), 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const GAP = clean.length > 1 ? 2.5 : 0; // the surface gap between parts
  let offset = 0;
  const hotItem = hot != null ? clean[hot] : null;

  return (
    <div ref={ref} className="viz-rel" style={{ width: size, flex: 'none' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
        aria-label={`${ariaLabel}: ${clean.map((d) => `${d.label} ${d.value}`).join(', ')}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--viz-grid)" strokeWidth={thickness} />
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {total > 0 && clean.map((d, i) => {
            const frac = Number(d.value) / total;
            const len = Math.max(frac * c - GAP, 0.8);
            const seg = (
              <circle key={d.label} cx={size / 2} cy={size / 2} r={r} fill="none"
                stroke={d.color} strokeWidth={hot === i ? thickness + 5 : thickness}
                strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset}
                className="viz-seg" tabIndex={0}
                aria-label={`${d.label}: ${fmtNum(d.value)} (${pct(d.value, total)}%)`}
                onMouseMove={(e) => { setHot(i); show(e, { rows: [{ color: d.color, value: `${fmtNum(d.value)} · ${pct(d.value, total)}%`, label: d.label }] }); }}
                onFocus={(e) => { setHot(i); show(e, { rows: [{ color: d.color, value: `${fmtNum(d.value)} · ${pct(d.value, total)}%`, label: d.label }] }); }}
                onMouseLeave={() => { setHot(null); hide(); }} onBlur={() => { setHot(null); hide(); }} />
            );
            offset += frac * c;
            return seg;
          })}
        </g>
        <text x="50%" y="47%" textAnchor="middle" dominantBaseline="central" className="viz-donut-val"
          fontSize={size * 0.19}>
          {hotItem ? `${pct(hotItem.value, total)}%` : (centerValue ?? fmtNum(total))}
        </text>
        <text x="50%" y="63%" textAnchor="middle" className="viz-donut-lbl" fontSize={Math.max(10, size * 0.068)}>
          {hotItem ? truncate(hotItem.label, 14) : (centerLabel || '')}
        </text>
      </svg>
      <Tip tip={tip} />
    </div>
  );
}

/** Legend rows: swatch, name, value and share. Mirrors the mark (a square for fills). */
export function Legend({ items = [], showValue = true, showPct = true }) {
  const total = items.reduce((s, it) => s + (Number(it.value) || 0), 0);
  return (
    <ul className="viz-legend">
      {items.map((it) => (
        <li key={it.label}>
          <span className="viz-swatch" style={{ background: it.color }} />
          <span className="viz-legend-label">{it.label}</span>
          {showValue && <strong className="viz-legend-val">{fmtNum(it.value)}</strong>}
          {showPct && total > 0 && <span className="viz-legend-pct">{pct(it.value, total)}%</span>}
        </li>
      ))}
    </ul>
  );
}

/* ── Horizontal bars (ranked list) ───────────────────────────────────────── */
/**
 * Ranked horizontal bars: label on the left, value at the tip. `data` = [{ label, value,
 * color?, sub? }]. One colour by default (one series); pass colours only when each bar is
 * a distinct entity that appears elsewhere in the same colour.
 */
export function BarList({ data = [], color = 'var(--series-1)', format = fmtNum, unit = '', max: maxIn, showShare = true, onSelect }) {
  const { ref, tip, show, hide } = useTip();
  const max = maxIn || Math.max(...data.map((d) => Number(d.value) || 0), 1);
  const total = data.reduce((s, d) => s + (Number(d.value) || 0), 0);
  return (
    <div ref={ref} className="viz-rel viz-barlist">
      {data.map((d) => {
        const w = Math.max((Number(d.value) || 0) / max * 100, Number(d.value) > 0 ? 1.5 : 0);
        const tipContent = { title: d.label, rows: [{ color: d.color || color, value: `${format(d.value)}${unit}`, label: showShare && total ? `${pct(d.value, total)}% of total` : '' }, ...(d.sub ? [{ value: d.sub }] : [])] };
        const Tag = onSelect ? 'button' : 'div';
        return (
          <Tag key={d.label} type={onSelect ? 'button' : undefined} className="viz-bar-row" tabIndex={0}
            onClick={onSelect ? () => onSelect(d) : undefined}
            onMouseMove={(e) => show(e, tipContent)} onFocus={(e) => show(e, tipContent)}
            onMouseLeave={hide} onBlur={hide}
            aria-label={`${d.label}: ${format(d.value)}${unit}`}>
            <span className="viz-bar-label" title={d.label}>{d.label}</span>
            <span className="viz-bar-track"><span className="viz-bar-fill" style={{ width: `${w}%`, background: d.color || color }} /></span>
            <span className="viz-bar-val">{format(d.value)}{unit}</span>
          </Tag>
        );
      })}
      <Tip tip={tip} />
    </div>
  );
}

/* ── Columns (counts over categories or time) ────────────────────────────── */
function niceTicks(max, count = 4) {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const top = Math.ceil(max / step) * step;
  const out = [];
  for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/** Vertical columns with a y-axis, gridlines, value on each cap and a per-column tooltip. */
export function ColumnChart({ data = [], color = 'var(--series-1)', height = 220, valueLabel = '', format = fmtNum, average = false, averageLabel = 'Average' }) {
  const { ref, tip, show, hide } = useTip();
  const [hot, setHot] = useState(null);
  const W = useWidth(ref); const H = height; const padL = 36; const padR = 10; const padT = 18; const padB = 28;
  const max = Math.max(...data.map((d) => Number(d.value) || 0), 1);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const plotW = W - padL - padR; const plotH = H - padT - padB;
  const band = plotW / Math.max(data.length, 1);
  const bw = Math.min(24, band * 0.62);
  const yAt = (v) => padT + plotH - (Number(v) || 0) / top * plotH;
  const avg = data.length ? data.reduce((s, d) => s + (Number(d.value) || 0), 0) / data.length : 0;
  // Thin the month labels when the chart is narrow, so they never overlap.
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(plotW / 44))));

  return (
    <div ref={ref} className="viz-rel">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block', maxWidth: '100%' }} role="img"
        aria-label={`${valueLabel}: ${data.map((d) => `${d.label} ${d.value}`).join(', ')}`}>
        {ticks.map((tk) => (
          <g key={tk}>
            <line x1={padL} x2={W - padR} y1={yAt(tk)} y2={yAt(tk)} className={tk === 0 ? 'viz-axis' : 'viz-gridline'} />
            <text x={padL - 8} y={yAt(tk)} textAnchor="end" dominantBaseline="central" className="viz-tick">{fmtNum(tk, true)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + band * i + (band - bw) / 2;
          const y = yAt(d.value); const h = Math.max(padT + plotH - y, 0);
          const r = Math.min(4, h);
          const path = h > 0
            ? `M${x},${padT + plotH} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${padT + plotH} Z`
            : '';
          const tipContent = { title: d.title || d.label, rows: [{ color, value: format(d.value), label: valueLabel }] };
          return (
            <g key={d.label + i} className="viz-col" tabIndex={0} aria-label={`${d.title || d.label}: ${format(d.value)}`}
              onMouseMove={(e) => { setHot(i); show(e, tipContent); }} onFocus={(e) => { setHot(i); show(e, tipContent); }}
              onMouseLeave={() => { setHot(null); hide(); }} onBlur={() => { setHot(null); hide(); }}>
              <rect x={padL + band * i} y={padT} width={band} height={plotH} fill="transparent" />
              {path && <path d={path} fill={color} opacity={hot == null || hot === i ? 1 : 0.55} />}
              {Number(d.value) > 0 && ((band >= 30 && data.length <= 12) || hot === i) && (
                <text x={x + bw / 2} y={y - 6} textAnchor="middle" className="viz-cap">{fmtNum(d.value, true)}</text>
              )}
              {(i % labelEvery === 0) && (
                <text x={x + bw / 2} y={H - 9} textAnchor="middle" className="viz-tick">{d.label}</text>
              )}
            </g>
          );
        })}
        {average && avg > 0 && (
          <g>
            <line x1={padL} x2={W - padR} y1={yAt(avg)} y2={yAt(avg)} className="viz-ref" />
            <text x={padL + 4} y={yAt(avg) - 5} className="viz-ref-label">{averageLabel} {fmtNum(avg)}</text>
          </g>
        )}
      </svg>
      <Tip tip={tip} />
    </div>
  );
}

/* ── Area / line over time ───────────────────────────────────────────────── */
/**
 * A single series over time with gridlines, y ticks, a crosshair that snaps to the nearest
 * point, an end label and (optionally) a dashed average line. `data` = [{ label, value, title? }].
 * A null value is a period with no data: it keeps its place on the time axis and the line
 * breaks there, so a quiet month is never drawn as if it had been skipped.
 */
export function AreaChart({ data = [], color = 'var(--series-1)', height = 220, valueLabel = '', format = fmtNum, average = true, averageLabel = 'Average' }) {
  const { ref, tip, show, hide } = useTip();
  const [hot, setHot] = useState(null);
  const gid = `ag${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const W = useWidth(ref); const H = height; const padL = 36; const padR = 16; const padT = 20; const padB = 28;
  const n = data.length;
  const has = (d) => d.value != null && Number.isFinite(Number(d.value));
  const max = Math.max(...data.filter(has).map((d) => Number(d.value)), 1);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const plotW = W - padL - padR; const plotH = H - padT - padB;
  const xAt = (i) => (n <= 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const yAt = (v) => padT + plotH - (Number(v) || 0) / top * plotH;
  const pts = data.map((d, i) => (has(d) ? { x: xAt(i), y: yAt(d.value), i } : null));
  const real = pts.filter(Boolean);
  const base = padT + plotH;
  // Contiguous runs of real points; each run is drawn (and filled) on its own.
  const runs = [];
  pts.forEach((p) => { if (!p) { runs.push([]); return; } if (!runs.length) runs.push([]); runs[runs.length - 1].push(p); });
  const segs = runs.filter((r) => r.length);
  const last = real[real.length - 1];
  const avg = real.length ? real.reduce((s, p) => s + Number(data[p.i].value), 0) / real.length : 0;
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 48))));

  const onMove = (e) => {
    const svg = e.currentTarget.ownerSVGElement || e.currentTarget;
    const box = svg.getBoundingClientRect();
    const sx = ((e.clientX - box.left) / box.width) * W;
    if (!real.length) return;
    let best = real[0].i;
    real.forEach((p) => { if (Math.abs(p.x - sx) < Math.abs(pts[best].x - sx)) best = p.i; });
    setHot(best);
    show(e, { title: data[best].title || data[best].label, rows: [{ color, value: format(data[best].value), label: valueLabel }] });
  };
  const onKey = (e) => {
    if (!real.length) return;
    const at = real.findIndex((p) => p.i === hot);
    let k = at < 0 ? real.length - 1 : at;
    if (e.key === 'ArrowLeft') k = Math.max(0, k - 1);
    else if (e.key === 'ArrowRight') k = Math.min(real.length - 1, k + 1);
    else return;
    const i = real[k].i;
    e.preventDefault(); setHot(i);
    const svgBox = e.currentTarget.getBoundingClientRect();
    show({ clientX: svgBox.left + (pts[i].x / W) * svgBox.width, clientY: svgBox.top + (pts[i].y / H) * svgBox.height, type: 'key', currentTarget: e.currentTarget },
      { title: data[i].title || data[i].label, rows: [{ color, value: format(data[i].value), label: valueLabel }] });
  };

  return (
    <div ref={ref} className="viz-rel">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block', maxWidth: '100%' }} role="img" tabIndex={0}
        aria-label={`${valueLabel}: ${data.filter(has).map((d) => `${d.label} ${format(d.value)}`).join(', ')}`}
        onKeyDown={onKey} onBlur={() => { setHot(null); hide(); }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((tk) => (
          <g key={tk}>
            <line x1={padL} x2={W - padR} y1={yAt(tk)} y2={yAt(tk)} className={tk === 0 ? 'viz-axis' : 'viz-gridline'} />
            <text x={padL - 8} y={yAt(tk)} textAnchor="end" dominantBaseline="central" className="viz-tick">{fmtNum(tk, true)}</text>
          </g>
        ))}
        {segs.map((s, k) => (s.length > 1
          ? <path key={`a${k}`} d={`${smoothPath(s)} L${s[s.length - 1].x},${base} L${s[0].x},${base} Z`} fill={`url(#${gid})`} />
          : null))}
        {average && real.length > 1 && avg > 0 && (
          <g>
            <line x1={padL} x2={W - padR} y1={yAt(avg)} y2={yAt(avg)} className="viz-ref" />
            <text x={padL + 4} y={yAt(avg) - 5} className="viz-ref-label">{averageLabel} {fmtNum(avg)}</text>
          </g>
        )}
        {segs.map((s, k) => (s.length > 1
          ? <path key={`l${k}`} d={smoothPath(s)} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          : <circle key={`l${k}`} cx={s[0].x} cy={s[0].y} r="4" fill={color} stroke="var(--surface)" strokeWidth="2" />))}
        {hot != null && pts[hot] && <line x1={pts[hot].x} x2={pts[hot].x} y1={padT} y2={base} className="viz-crosshair" />}
        {real.map((p) => (
          (p === last || p.i === hot) && (
            <circle key={p.i} cx={p.x} cy={p.y} r="4.5" fill={color} stroke="var(--surface)" strokeWidth="2" />
          )
        ))}
        {last && hot == null && (
          <text x={Math.min(last.x, W - padR)} y={last.y - 10} textAnchor="end" className="viz-cap">{format(data[last.i].value)}</text>
        )}
        {data.map((d, i) => (i % labelEvery === 0 || i === n - 1) && (
          <text key={i} x={xAt(i)} y={H - 9} textAnchor="middle" className="viz-tick">{d.label}</text>
        ))}
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="transparent"
          onMouseMove={onMove} onMouseLeave={() => { setHot(null); hide(); }} />
      </svg>
      <Tip tip={tip} />
    </div>
  );
}

/* ── Segmented bar (one whole, split into parts) ─────────────────────────── */
/** A tall 28px segmented bar with each part's share printed inside when it fits. */
export function StackedBar({ data = [], ariaLabel = 'Split' }) {
  const { ref, tip, show, hide } = useTip();
  const clean = data.filter((d) => Number(d.value) > 0);
  const total = clean.reduce((s, d) => s + Number(d.value), 0);
  if (!total) return null;
  return (
    <div ref={ref} className="viz-rel">
      <div className="viz-stack" role="img" aria-label={`${ariaLabel}: ${clean.map((d) => `${d.label} ${pct(d.value, total)}%`).join(', ')}`}>
        {clean.map((d) => {
          const p = pct(d.value, total);
          const content = { rows: [{ color: d.color, value: `${fmtNum(d.value)} · ${p}%`, label: d.label }] };
          return (
            <span key={d.label} className="viz-stack-part" tabIndex={0} style={{ flexGrow: Number(d.value), background: d.color, color: d.ink || '#fff' }}
              onMouseMove={(e) => show(e, content)} onFocus={(e) => show(e, content)} onMouseLeave={hide} onBlur={hide}
              aria-label={`${d.label}: ${fmtNum(d.value)} (${p}%)`}>
              {p >= 9 ? `${Math.round(p)}%` : ''}
            </span>
          );
        })}
      </div>
      <Tip tip={tip} />
    </div>
  );
}

/* ── Gauge ───────────────────────────────────────────────────────────────── */
/** A circular meter (0..max). The track is a light step of the fill's own hue. */
export function Gauge({ value = 0, max = 100, size = 140, thickness = 12, color = 'var(--series-1)', label }) {
  const r = (size - thickness) / 2; const c = 2 * Math.PI * r;
  const v = Number(value) || 0;
  const frac = Math.max(0, Math.min(1, v / max));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${fmtNum(v)} of ${max}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeOpacity="0.16" strokeWidth={thickness} />
      <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={thickness}
          strokeLinecap="round" strokeDasharray={`${frac * c} ${c}`} />
      </g>
      <text x="50%" y="47%" textAnchor="middle" dominantBaseline="central" className="viz-donut-val" fontSize={size * 0.22}>{fmtNum(v)}</text>
      {label && <text x="50%" y="66%" textAnchor="middle" className="viz-donut-lbl" fontSize={size * 0.085}>{label}</text>}
    </svg>
  );
}

/** A 12-point trend line for stat tiles - the de-emphasis hue, current point in the accent. */
export function Sparkline({ values = [], width = 96, height = 28, color = 'var(--series-1)' }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1); const min = Math.min(...values, 0);
  const xAt = (i) => 2 + (i / (values.length - 1)) * (width - 4);
  const yAt = (v) => height - 3 - ((v - min) / (max - min || 1)) * (height - 6);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={d} fill="none" stroke="var(--viz-muted)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={xAt(last)} cy={yAt(values[last])} r="3" fill={color} stroke="var(--surface)" strokeWidth="1.5" />
    </svg>
  );
}

/* ── helpers ─────────────────────────────────────────────────────────────── */
function truncate(s, n) { const t = String(s || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; }

// Catmull-Rom smoothing, clamped so the curve never overshoots below zero between points.
function smoothPath(pts) {
  if (!pts.length) return '';
  if (pts.length < 2) return `M${pts[0].x},${pts[0].y}`;
  const maxY = Math.max(...pts.map((p) => p.y));
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6; const c1y = Math.min(p1.y + (p2.y - p0.y) / 6, maxY);
    const c2x = p2.x - (p3.x - p1.x) / 6; const c2y = Math.min(p2.y - (p3.y - p1.y) / 6, maxY);
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x},${p2.y}`;
  }
  return d;
}

export default { CHART_COLORS, STATUS_COLORS, STATUS_ORDER, colorAt, Donut, Legend, AreaChart, ColumnChart, BarList, StackedBar, Gauge, Sparkline, ChartCard, DataTable, fmtNum, pct };
