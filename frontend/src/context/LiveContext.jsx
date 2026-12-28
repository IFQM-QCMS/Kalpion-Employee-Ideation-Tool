/*
 * Live updates without a socket. One cheap request - GET /api/live/pulse - every 20 seconds
 * while the tab is visible (and at once when it becomes visible again). It returns a "stamp"
 * that changes whenever any idea, decision, vote or comment changes in the organisation, plus
 * this person's unread-notification count. Screens reload their real data only when the stamp
 * moves - so lists stay current within seconds without every screen polling in full.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { liveApi } from '../services/api';
import { useAuth } from './AuthContext';

const LiveContext = createContext({ stamp: '', unread: 0, notifMax: 0, refreshNow: () => {} });
const EVERY_MS = 20000;

export function LiveProvider({ children }) {
  const { user } = useAuth();
  const [pulse, setPulse] = useState({ stamp: '', unread: 0, notifMax: 0 });
  const inFlight = useRef(false);

  const check = useCallback(async () => {
    if (!user || user.role === 'platform_admin' || inFlight.current) return;
    if (document.visibilityState === 'hidden') return;
    inFlight.current = true;
    try {
      const { data } = await liveApi.pulse();
      if (data?.success) {
        setPulse((p) => (p.stamp === data.stamp && p.unread === data.unread && p.notifMax === data.notif_max
          ? p : { stamp: data.stamp, unread: data.unread, notifMax: data.notif_max }));
      }
    } catch { /* offline for a moment - the next tick tries again */ }
    inFlight.current = false;
  }, [user]);

  useEffect(() => {
    if (!user || user.role === 'platform_admin') return undefined;
    check();
    const id = setInterval(check, EVERY_MS);
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [user, check]);

  // After the person does something (approves, submits, votes), check straight away rather
  // than waiting for the next tick.
  const refreshNow = useCallback(() => { setTimeout(check, 400); }, [check]);

  return (
    <LiveContext.Provider value={{ ...pulse, refreshNow }}>
      {children}
    </LiveContext.Provider>
  );
}

export function useLive() {
  return useContext(LiveContext);
}

/*
 * Re-run `load` whenever anything in the organisation changes (not on first render - the
 * screen does its own first load). `load` should refresh quietly, without a spinner.
 */
export function useLiveRefresh(load) {
  const { stamp } = useLive();
  const first = useRef(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!stamp) return;
    if (first.current) { first.current = false; return; }
    loadRef.current?.();
  }, [stamp]);
}
