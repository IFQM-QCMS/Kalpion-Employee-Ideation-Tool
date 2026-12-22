/*
 * Small shared building blocks for page structure, so every screen opens the same way:
 * a real <h1>, one line saying what the page is for, and its actions on the right.
 */
import { Sparkline } from './Charts';

export function PageHeader({ title, subtitle, actions, eyebrow, children }) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
        <h1 className="page-h1">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </header>
  );
}

/** Icons used by stat tiles - stroke icons in the current text colour. */
export const TILE_ICONS = {
  bulb: <path d="M9 21h6M12 3a6 6 0 016 6c0 2.2-1.1 3.8-2.5 5L15 16H9l-.5-2C7 12.8 6 11.2 6 9a6 6 0 016-6z" />,
  check: <polyline points="20 6 9 17 4 12" />,
  clock: <><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15.5 14" /></>,
  star: <path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 20.9l1.6-7L2 9.2l7.1-.6z" />,
  rocket: <><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 00-2.91-.09z" /><path d="M12 15l-3-3a22 22 0 012-3.95A12.88 12.88 0 0122 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 01-4 2z" /></>,
  gauge: <><path d="M12 14l4-4" /><path d="M3.3 17a9 9 0 1117.4 0" /></>,
  inbox: <><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z" /></>,
  alert: <><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>,
  users: <><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" /></>,
  building: <><path d="M3 21h18M5 21V7l7-4 7 4v14" /><path d="M9 9h1M14 9h1M9 13h1M14 13h1M9 17h1M14 17h1" /></>,
  pause: <><circle cx="12" cy="12" r="9" /><line x1="10" y1="9" x2="10" y2="15" /><line x1="14" y1="9" x2="14" y2="15" /></>,
  trophy: <><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0z" /><path d="M17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3" /></>,
  send: <><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></>,
};

/**
 * A stat tile: label, value, an optional one-line hint, an optional sparkline.
 * `tone` picks the icon chip and the accent rail: primary | success | warning | danger | info | accent.
 */
export function StatTile({ label, value, suffix = '', hint, icon, tone = 'primary', spark, onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={`stat-tile tone-${tone}${onClick ? ' is-clickable' : ''}`} onClick={onClick}>
      <div className="stat-tile-top">
        {icon && (
          <span className="stat-tile-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">{TILE_ICONS[icon] || icon}</svg>
          </span>
        )}
        {spark && spark.length > 1 && <Sparkline values={spark} />}
      </div>
      <div className="stat-tile-value">{value}{suffix && <span className="stat-tile-suffix">{suffix}</span>}</div>
      <div className="stat-tile-label">{label}</div>
      {hint && <div className="stat-tile-hint">{hint}</div>}
    </Tag>
  );
}

export function EmptyState({ title, hint, action, icon = 'inbox' }) {
  return (
    <div className="empty-block">
      <span className="empty-block-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{TILE_ICONS[icon] || icon}</svg></span>
      <div className="empty-block-title">{title}</div>
      {hint && <div className="empty-block-hint">{hint}</div>}
      {action}
    </div>
  );
}
