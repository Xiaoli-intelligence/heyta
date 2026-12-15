import { NOTIFICATION_REFRESH_MS } from '@heyta/domain';
import { useEffect } from 'react';

export function useForegroundRefresh(refresh: () => void, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) refresh();
    };
    const timer = window.setInterval(tick, NOTIFICATION_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [enabled, refresh]);
}
