import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { notifApi } from '../services/api';
import { useAuth } from './AuthContext';
import { useLive } from './LiveContext';

const NotifContext = createContext(null);

/*
 * The bell. What went wrong before, and what this does instead:
 *  - it refreshed only every two minutes, so a new notification could take two minutes to
 *    appear and opening the panel showed whatever was fetched last. It now follows the live
 *    pulse (a new notification or a change in the unread count reloads it within seconds) and
 *    reloads whenever the panel is opened;
 *  - before the first load finished, the panel said "No notifications" - it now says loading;
 *  - a failed load was swallowed and the old list stayed up as if current - it now says so
 *    and offers a retry.
 */
export function NotifProvider({ children }) {
  const { user } = useAuth();
  const live = useLive();
  const [notifs, setNotifs] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const enabled = !!user && user.role !== 'platform_admin';

  const loadNotifications = useCallback(async () => {
    // A platform administrator belongs to no organisation, so this endpoint has no database to
    // answer from and correctly refuses.
    if (!enabled) return;
    const mine = ++seq.current;          // only the newest response is applied
    setLoading(true);
    try {
      const res = await notifApi.list();
      if (mine !== seq.current) return;
      if (res.data.success) {
        setNotifs(res.data.notifications || []);
        setUnreadCount(res.data.unread_count || 0);
        setTotal(res.data.total ?? (res.data.notifications || []).length);
        setFailed(false);
        setLoaded(true);
      } else {
        setFailed(true);
      }
    } catch {
      if (mine === seq.current) setFailed(true);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [enabled]);

  // Reset on sign-out / account switch, so one person never sees another's list.
  useEffect(() => {
    setNotifs([]); setUnreadCount(0); setTotal(0); setLoaded(false); setFailed(false);
    if (enabled) loadNotifications();
  }, [user?.id, enabled, loadNotifications]);

  // Follow the live pulse: a new notification, or the unread count changing elsewhere (another
  // tab, another device), reloads the list.
  useEffect(() => {
    if (!enabled || !live.stamp) return;
    if (live.notifMax !== (notifs[0]?.id ?? 0) || live.unread !== unreadCount) loadNotifications();
    // Only the pulse values trigger this; the list itself is compared, not depended on.
  }, [live.notifMax, live.unread]);

  /** Mark everything read. */
  const markAllRead = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    // Optimistic, so the panel responds to the click immediately.
    setNotifs((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    setUnreadCount(0);
    try {
      await notifApi.markRead();       // no ids = all, including older ones
    } catch { /* the reload below puts the true state back */ }
    await loadNotifications();
    setBusy(false);
  }, [busy, loadNotifications]);

  /** Mark one read - used when a notification is opened. */
  const markOneRead = useCallback(async (id) => {
    const n = notifs.find((x) => x.id === id);
    if (!n || n.is_read) return;
    setNotifs((prev) => prev.map((x) => (x.id === id ? { ...x, is_read: 1 } : x)));
    setUnreadCount((c) => Math.max(0, c - 1));
    try { await notifApi.markRead([id]); } catch { await loadNotifications(); }
  }, [notifs, loadNotifications]);

  return (
    <NotifContext.Provider value={{
      notifs, unreadCount, total, busy, loaded, loading, failed,
      loadNotifications, markAllRead, markOneRead,
    }}>
      {children}
    </NotifContext.Provider>
  );
}

export function useNotif() {
  return useContext(NotifContext);
}
