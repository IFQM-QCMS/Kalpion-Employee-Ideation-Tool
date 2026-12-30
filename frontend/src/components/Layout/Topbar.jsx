import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useLang } from '../../context/LangContext';
import { useNotif } from '../../context/NotifContext';
import { useToast } from '../../context/ToastContext';
import { SUPPORTED_LANGS, LANG_LABELS, LANG_NAMES } from '../../i18n/translations';
import { formatRole, timeAgo } from '../../utils/helpers';
import { isDarkTheme, toggleTheme } from '../../utils/theme';
import IdeaDetailModal from '../IdeaDetailModal';
import PixelSwap from '../PixelSwap';

const SunIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="4"/>
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>
  </svg>
);
const MoonIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
  </svg>
);

const PAGE_TITLES = {
  '/dashboard':    'nav.dashboard',
  '/my-ideas':     'nav.my_ideas',
  '/submit':       'form.submit_idea',
  '/review':       'nav.review',
  '/all-ideas':    'nav.all_ideas',
  '/board':        'nav.board',
  '/challenges':   'nav.challenges',
  '/audit':        'nav.audit',
  '/leaderboard':  'nav.leaderboard',
  '/analytics':    'nav.analytics',
  '/admin':        'nav.admin',
  '/super-admin':  'nav.super_admin',
  '/profile':      'nav.profile',
  '/platform':     'nav.platform',
  '/rejected':     'nav.rejected',
  '/support':      'nav.support',
  '/help':         'nav.help',
  '/platform/registrations': 'nav.registrations',
  '/platform/tickets':       'nav.support_tickets',
  '/platform/settings':      'nav.platform_settings',
  '/platform/logins':        'nav.login_activity',
  '/platform/plans':         'nav.plans',
  '/platform/system':        'nav.system_usage',
  '/platform/insights':      'nav.insights',
  '/platform/announcements': 'nav.announcements',
  '/billing':                'nav.billing',
};

// Anything not in the map above still gets a properly capitalised heading rather than the
// raw path, which used to read "rejected".
function titleFromPath(path) {
  const last = path.split('/').filter(Boolean).pop() || '';
  const s = last.replace(/-/g, ' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

// `mobile`: the phone layout. Theme, language and sign-out move into the drawer; the bell
// and the account chip shrink to their icons. See AppShell.
export default function Topbar({ onToggleSidebar, mobile = false }) {
  const { user, logout }                     = useAuth();
  const { t, lang, setLang }                = useLang();
  const { notifs, unreadCount, total, busy, loaded, loading, failed, loadNotifications, markAllRead, markOneRead } = useNotif();
  const { showToast }                        = useToast();
  const navigate  = useNavigate();
  const location  = useLocation();

  const [isDark, setIsDark]         = useState(isDarkTheme);
  const [showNotif, setShowNotif]   = useState(false);
  const [showLang, setShowLang]     = useState(false);
  const [showUserCard, setShowUserCard] = useState(false);
  // The idea a notification points at, opened as an overlay from wherever the reader happens
  // to be.
  const [notifIdeaId, setNotifIdeaId] = useState(null);
  const langMenuRef                  = useRef(null);
  const notifPanelRef                = useRef(null);

  /** Open what a notification is about. */
  function openNotification(n) {
    markOneRead(n.id);
    setShowNotif(false);
    if (n.idea_id) {
      setNotifIdeaId(null);
      setTimeout(() => setNotifIdeaId(n.idea_id), 20);
    }
  }

  /* Opening the panel always fetches the latest - it used to show whatever was loaded up to
     two minutes earlier. */
  function toggleNotif() {
    // The fetch sits outside the state update: inside it, React may run the updater twice and
    // fire two requests.
    if (!showNotif) loadNotifications();
    setShowNotif((v) => !v);
  }

  const pageTitle = PAGE_TITLES[location.pathname]
    ? t(PAGE_TITLES[location.pathname])
    : titleFromPath(location.pathname);

  function toggleDark() {
    setIsDark(toggleTheme());
  }

  async function doLogout() {
    await logout();
    // Signing out returns you to the sign-in screen, not to the public pitch page that now
    // lives at "/".
    navigate('/login');
  }

  // Close dropdowns on outside click
  useEffect(() => {
    function handler(e) {
      if (showNotif && notifPanelRef.current && !notifPanelRef.current.contains(e.target)) {
        const bell = document.getElementById('notif-bell-btn');
        if (!bell?.contains(e.target)) setShowNotif(false);
      }
      if (showLang && langMenuRef.current && !langMenuRef.current.contains(e.target)) {
        const btn = document.getElementById('lang-btn');
        if (!btn?.contains(e.target)) setShowLang(false);
      }
    }
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [showNotif, showLang]);

  function handleLangToggle(e) {
    e.stopPropagation();
    setShowLang(v => !v);
  }

  return (
    <div id="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="topbar-menu-btn"
          aria-label={t('nav.menu')}
          onClick={onToggleSidebar}
        >&#9776;</button>
        <span className="page-title">{pageTitle}</span>
      </div>

      <div className="topbar-right">
        {/*
          * Dark mode toggle and language picker - in the drawer on a phone.
          *
          * Previous version of the toggle below (plain text label, no icon), in case this
          * needs to come straight back out - not pushed to production yet, so this comment is
          * the fallback, not git history three commits back:
          *   <div className="dm-toggle" onClick={toggleDark} title={t('topbar.toggle_dark')}>
          *     <div className={`dm-track${isDark ? ' on' : ''}`}><div className="dm-thumb"></div></div>
          *     <span>{isDark ? t('topbar.light') : t('topbar.dark')}</span>
          *   </div>
          * Below: the same control, with the text label's spot taken by a small pixel-dissolve
          * icon swap (react-bits' PixelSwap) between a sun and a moon. Driven as a controlled
          * element off the real `isDark` state (trigger="none"; this outer div's own onClick is
          * what actually flips the theme) - PixelSwap only ever animates this one small icon
          * box, never the page around it.
          */}
        {!mobile && (
        <div className="dm-toggle" onClick={toggleDark} title={t('topbar.toggle_dark')}>
          <div className={`dm-track${isDark ? ' on' : ''}`}><div className="dm-thumb"></div></div>
          <PixelSwap
            className="dm-icon-swap"
            style={{ width: 14, height: 14 }}
            aspectRatio="1 / 1"
            firstContent={<SunIcon />}
            secondContent={<MoonIcon />}
            active={isDark}
            trigger="none"
            pixelSize={5}
            gap={0}
            pixelRadius={0}
            pixelScale={0.4}
            duration={650}
            pixelDuration={220}
            pattern="random"
            fade
          />
          <span>{isDark ? t('topbar.light') : t('topbar.dark')}</span>
        </div>
        )}

        {!mobile && (
        <div className={`lang-wrap${showLang ? ' open' : ''}`}>
          <button className="lang-toggle" id="lang-btn" onClick={handleLangToggle}
            aria-haspopup="menu" aria-expanded={showLang} aria-label={`${t('topbar.language')}: ${LANG_NAMES[lang] || 'English'}`}
            onKeyDown={(e) => { if (e.key === 'Escape') setShowLang(false); }}>
            {LANG_LABELS[lang] || 'EN'}
          </button>
          {showLang && (
            <div className="lang-menu" ref={langMenuRef} role="menu" aria-label={t('topbar.language')}
              onKeyDown={(e) => {
                // Arrow keys move between languages; Escape closes and returns to the button.
                const items = [...e.currentTarget.querySelectorAll('.lang-opt')];
                const i = items.indexOf(document.activeElement);
                if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
                else if (e.key === 'Escape') { setShowLang(false); document.getElementById('lang-btn')?.focus(); }
              }}>
              {SUPPORTED_LANGS.map(l => (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={lang === l}
                  key={l}
                  className={`lang-opt${lang === l ? ' active' : ''}`}
                  data-lang={l}
                  lang={l}
                  onClick={() => { setLang(l); setShowLang(false); document.getElementById('lang-btn')?.focus(); }}
                >
                  <span className="lang-opt-code">{LANG_LABELS[l]}</span>
                  <span>{LANG_NAMES[l]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        )}

        {/* Notifications bell. The panel is a child of this wrapper so it opens beneath the bell rather than at the window's right edge - see.notif-wrap in the stylesheet for why that changed. */}
        <div className="notif-wrap">
          <div
            id="notif-bell-btn"
            className="notif-bell"
            onClick={toggleNotif}
            title={t('topbar.notifications')}
            role="button"
            tabIndex={0}
            aria-label={unreadCount > 0 ? `${t('topbar.notifications')} (${unreadCount})` : t('topbar.notifications')}
            aria-haspopup="true"
            aria-expanded={showNotif}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleNotif(); } }}
          >
            <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0"/>
            </svg>
            {unreadCount > 0 && (
              <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
            )}
          </div>

          {showNotif && (
            <div className="notification-panel" ref={notifPanelRef}>
              <div style={{
                padding:'10px 14px',borderBottom:'1px solid var(--border)',
                display:'flex',justifyContent:'space-between',alignItems:'center',
                gap:10,flex:'0 0 auto',
              }}>
                <strong style={{ fontSize:13 }}>
                  {t('notif.header')}
                  {loading && loaded && <span className="spinner" style={{ width:12,height:12,marginLeft:8,display:'inline-block',verticalAlign:'middle' }} />}
                </strong>
                <button className="btn btn-outline btn-sm"
                  disabled={busy || !unreadCount}
                  onClick={markAllRead}>
                  {t('topbar.mark_read')}
                </button>
              </div>

              <div id="notif-list">
                {failed && (
                  <div className="alert alert-warning" style={{ margin:10,fontSize:12,display:'flex',gap:8,alignItems:'center',justifyContent:'space-between' }}>
                    <span>{t('notif.load_failed')}</span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={loadNotifications}>{t('btn.retry')}</button>
                  </div>
                )}
                {!loaded && !failed
                  ? <div className="empty-state"><div className="spinner"></div></div>
                  : !notifs.length
                  ? (!failed && <div className="empty-state">{t('msg.no_notif')}</div>)
                  : notifs.map(n => {
                    // Every notification the server writes carries the idea it is about, so every one of them
                    // can be opened - not just "new idea submitted".
                    const canOpen = !!n.idea_id;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        className={`notif-item${!n.is_read ? ' unread' : ''}${canOpen ? '' : ' static'}`}
                        onClick={() => openNotification(n)}
                        aria-label={n.title || n.message}
                      >
                        <div className="notif-item-title">{n.title || n.message}</div>
                        {n.title && n.message && n.message !== n.title && (
                          <div style={{ fontSize:12,color:'var(--text-muted)',marginTop:2,lineHeight:1.45 }}>
                            {n.message}
                          </div>
                        )}
                        <div className="notif-item-meta">
                          {timeAgo(n.created_at, t)}
                          {canOpen && <> · {t('notif.open')}</>}
                        </div>
                      </button>
                    );
                  })
                }
              </div>

              {total > notifs.length && (
                <div style={{
                  padding:'8px 14px',borderTop:'1px solid var(--border)',
                  fontSize:11.5,color:'var(--subtle)',flex:'0 0 auto',
                }}>
                  {t('notif.showing', { shown: notifs.length, total })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* User chip. MOM §12.10 - a platform admin sees "Superadmin signed in as <name>" rather than a bare name plus a role pill. Hovering (or, for a keyboard user, focusing it) previews who is signed in without leaving the page to open the profile. */}
        <div className="user-chip-wrap"
          onMouseEnter={() => setShowUserCard(true)}
          onMouseLeave={() => setShowUserCard(false)}>
          <div className="user-chip" onClick={() => navigate('/profile')} title={user?.name}
            tabIndex={0} role="button" aria-haspopup="true" aria-expanded={showUserCard}
            onFocus={() => setShowUserCard(true)}
            onBlur={(e) => { if (!e.currentTarget.parentElement.contains(e.relatedTarget)) setShowUserCard(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate('/profile'); } }}>
            <div className="avatar">{user?.avatar_initials || user?.name?.[0] || '?'}</div>
            {mobile ? null : user?.role === 'platform_admin' ? (
              <span>{t('pa.signed_in_as').replace('{name}', user?.name || '')}</span>
            ) : (
              <>
                <span>{user?.name}</span>
                <span className="role-badge">{formatRole(user?.role, t)}</span>
              </>
            )}
          </div>

          {showUserCard && user && (
            <div className="user-hover-card" role="tooltip">
              <div className="uhc-head">
                <div className="avatar" style={{ width:38,height:38,fontSize:14 }}>
                  {user.avatar_initials || user.name?.[0] || '?'}
                </div>
                <div style={{ minWidth:0 }}>
                  <div className="uhc-name">{user.name}</div>
                  <span className="role-badge">{formatRole(user.role, t)}</span>
                </div>
              </div>
              {user.employee_id && (
                <div className="uhc-row"><span className="uhc-label">{t('table.emp_id')}</span><span className="uhc-value">{user.employee_id}</span></div>
              )}
              {user.department && (
                <div className="uhc-row"><span className="uhc-label">{t('profile.dept')}</span><span className="uhc-value">{user.department}</span></div>
              )}
              {user.business_unit && (
                <div className="uhc-row"><span className="uhc-label">{t('profile.bu')}</span><span className="uhc-value">{user.business_unit}</span></div>
              )}
              {user.location && (
                <div className="uhc-row"><span className="uhc-label">{t('profile.loc')}</span><span className="uhc-value">{user.location}</span></div>
              )}
              {user.manager_name && (
                <div className="uhc-row"><span className="uhc-label">{t('profile.reports_to')}</span><span className="uhc-value">{user.manager_name}</span></div>
              )}
              {user.email && (
                <div className="uhc-row"><span className="uhc-label">{t('profile.email_lbl')}</span><span className="uhc-value">{user.email}</span></div>
              )}
              {user.phone && (
                <div className="uhc-row"><span className="uhc-label">{t('profile.phone')}</span><span className="uhc-value">{user.phone}</span></div>
              )}
            </div>
          )}
        </div>

        {!mobile && <button className="btn btn-outline btn-sm" onClick={doLogout}>{t('topbar.logout')}</button>}
      </div>

      {/* Opened from a notification, so it works on every page. */}
      {notifIdeaId && (
        <IdeaDetailModal ideaId={notifIdeaId} onClose={() => setNotifIdeaId(null)} />
      )}
    </div>
  );
}
