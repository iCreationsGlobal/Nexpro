import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from './api';

/**
 * Loads `method` with `args` and reloads when `key` changes. Only the latest answer is kept,
 * so switching tabs quickly never shows an older list. A null method loads nothing.
 */
export function useLoad(method, args, key = '') {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const latest = useRef(0);
  const argsRef = useRef(args);
  argsRef.current = args;

  const reload = useCallback(async () => {
    const request = latest.current + 1;
    latest.current = request;
    if (!method) {
      setState({ data: null, loading: false, error: null });
      return null;
    }
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await call(method, argsRef.current);
      if (latest.current === request) setState({ data, loading: false, error: null });
      return data;
    } catch (error) {
      if (latest.current === request) setState((s) => ({ ...s, loading: false, error }));
      return null;
    }
  }, [method]);

  useEffect(() => {
    reload();
  }, [reload, key]);

  return { ...state, reload };
}
