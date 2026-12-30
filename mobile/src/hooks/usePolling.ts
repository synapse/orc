import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * Run `callback` immediately and every `intervalMs` while `active` and the app is foregrounded.
 * The callback identity may change between renders without resetting the timer; use the ref.
 */
export function usePolling(callback: () => void | Promise<void>, intervalMs: number, active = true): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let inFlight = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const tick = () => {
      if (cancelled || inFlight || AppState.currentState !== 'active') return;
      let result: void | Promise<void>;
      try {
        result = callbackRef.current();
      } catch {
        return;
      }
      if (result && typeof result.then === 'function') {
        inFlight = true;
        void result.then(
          () => { inFlight = false; },
          () => { inFlight = false; },
        );
      }
    };

    const start = () => {
      if (timer) return;
      tick();
      timer = setInterval(tick, intervalMs);
    };
    const stop = () => {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    };

    if (AppState.currentState === 'active') start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') start();
      else stop();
    });

    return () => {
      cancelled = true;
      stop();
      subscription.remove();
    };
  }, [active, intervalMs]);
}
