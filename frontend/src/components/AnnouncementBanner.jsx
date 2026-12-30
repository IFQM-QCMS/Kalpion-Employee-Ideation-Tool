import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { settingsApi } from '../services/api';

// Notices from IFQM to this organisation (maintenance, new features, policy). Plain text only.

const STYLE = {
  info:     { bg: 'var(--info-light, #e8f1fd)',    border: 'var(--info, #2f6fd6)',    fg: 'var(--info, #2f6fd6)' },
  success:  { bg: 'var(--success-light, #e7f6ee)', border: 'var(--success, #1b8a4b)', fg: 'var(--success, #1b8a4b)' },
  warning:  { bg: 'var(--warning-light, #fff4e0)', border: 'var(--warning, #c77700)', fg: 'var(--warning, #c77700)' },
  critical: { bg: 'var(--danger-light, #fdecec)',  border: 'var(--danger, #c62828)',  fg: 'var(--danger, #c62828)' },
};
const KEY = 'kal_ann_dismissed';
const REFRESH_MS = 10 * 60 * 1000;

function readDismissed() {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); }
}

export default function AnnouncementBanner() {
  const { user } = useAuth();
  const { t } = useLang();
  const [items, setItems] = useState([]);
  const [dismissed, setDismissed] = useState(readDismissed);

  useEffect(() => {
    if (!user || user.role === 'platform_admin') return undefined;
    let cancelled = false;
    const load = () => settingsApi.announcements()
      .then((res) => { if (!cancelled && res.data?.success) setItems(res.data.announcements || []); })
      .catch(() => { /* a notice must never break the page */ });
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user?.id, user?.role]);

  const visible = items.filter((a) => !a.dismissible || !dismissed.has(a.id));
  if (!visible.length) return null;

  function dismiss(id) {
    const next = new Set(dismissed); next.add(id);
    // Only the most recent ids need remembering.
    try { localStorage.setItem(KEY, JSON.stringify([...next].slice(-50))); } catch { /* private mode */ }
    setDismissed(next);
  }

  return (
    <div style={{ display: 'grid', gap: 8, marginBottom: 14 }}>
      {visible.map((a) => {
        const st = STYLE[a.level] || STYLE.info;
        const internal = a.link_url && a.link_url.startsWith('/');
        return (
          <div key={a.id} role={a.level === 'critical' ? 'alert' : 'status'} data-testid="announcement"
            style={{ background: st.bg, border: `1px solid ${st.border}`, borderLeft: `4px solid ${st.border}`,
              borderRadius: 10, padding: '10px 14px', display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: st.fg, textTransform: 'uppercase', letterSpacing: '.04em' }}>
                {t('ann.from_ifqm')}
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{a.title}</div>
              {a.body && <div style={{ fontSize: 13, color: 'var(--text)', whiteSpace: 'pre-line', marginTop: 2 }}>{a.body}</div>}
            </div>
            {a.link_url && (internal
              ? <Link className="btn btn-sm btn-primary" to={a.link_url}>{a.link_label || t('ann.open')}</Link>
              : <a className="btn btn-sm btn-primary" href={a.link_url} target="_blank" rel="noopener noreferrer">{a.link_label || t('ann.open')}</a>)}
            {a.dismissible && (
              <button className="btn btn-sm btn-outline" onClick={() => dismiss(a.id)}>{t('btn.dismiss')}</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
