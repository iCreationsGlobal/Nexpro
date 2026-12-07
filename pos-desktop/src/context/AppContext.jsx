import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { call, onSignedOut } from '@/lib/api';

const AppContext = createContext(null);
const RECHECK_MS = 5 * 60 * 1000;

/**
 * What the whole app needs: whether the shop is set up, who is signed in, the staff for the
 * lock screen, and the licence (rechecked every few minutes, as the date moves on).
 */
export function AppProvider({ children }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    const next = await call('app.status');
    setStatus(next);
    setError(null);
    return next;
  }, []);

  useEffect(() => {
    refresh().catch(setError);
  }, [refresh]);
  useEffect(() => onSignedOut(() => { refresh().catch(setError); }), [refresh]);
  useEffect(() => {
    const timer = setInterval(() => refresh().catch(() => {}), RECHECK_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const signOut = useCallback(async () => {
    await call('auth.signOut');
    await refresh();
  }, [refresh]);

  const value = useMemo(() => ({
    status,
    error,
    refresh,
    signOut,
    session: status?.session || null,
    isOwner: status?.session?.role === 'owner',
    licence: status?.licence || null,
    business: status?.business || null,
  }), [status, error, refresh, signOut]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export const useApp = () => useContext(AppContext);
