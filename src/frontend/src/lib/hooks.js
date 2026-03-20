import { useEffect, useRef } from 'react';

export function useScheduledPolling(callback, intervalMs = 300000, dependencies = []) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    let cancelled = false;
    let pollTimeout;

    const executeAndSchedule = async () => {
      const now = new Date();
      const msUntilNextInterval = intervalMs - (now.getTime() % intervalMs);
      const delay = msUntilNextInterval + 15000; // 15 second buffer

      pollTimeout = setTimeout(async () => {
        if (!cancelled) {
          if (savedCallback.current) await savedCallback.current();
          if (!cancelled) executeAndSchedule();
        }
      }, delay);
    };

    executeAndSchedule();

    return () => {
      cancelled = true;
      clearTimeout(pollTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dependencies);
}
