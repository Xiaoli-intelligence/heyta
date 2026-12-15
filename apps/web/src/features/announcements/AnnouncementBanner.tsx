import { ICON_SIZE } from '@heyta/design-system';
/**
 * 应用顶部那一横条公告（ADR-0075）。
 * ==================================
 *
 * 一次只画**优先级最高的一条**未忽略的。理由不是省地方：同时挂三条的话，
 * 用户读到的是"这个应用出事了"，而那不是公告的用途。
 * 关掉一条之后下一条会顶上来（`dismissed` 是本机的，见 `store.ts`）。
 *
 * 🔴 没有"待办/已读"计数、没有红点。公告不是任务 ——
 * 给它加一个未读计数会把它变成一件"用户没做完的事"，而它只是一段告知。
 */
import { selectAnnouncementBanner } from '@heyta/domain';
import { useEffect } from 'react';

import { useI18n } from '@heyta/i18n/provider';
import { Megaphone, X } from 'lucide-react';

import { useForegroundRefresh } from '../inbox/use-foreground-refresh.js';
import { useNetworkAllowed } from '../privacy/use-network-allowed.js';
import { useSyncStore } from '../sync/store.js';
import { useAnnouncementStore } from './store.js';

export function AnnouncementBanner({ showInfo = true }: { showInfo?: boolean | undefined } = {}): React.JSX.Element | null {
  const { t } = useI18n();
  const store = useAnnouncementStore();
  const load = useAnnouncementStore((state) => state.load);
  const networkAllowed = useNetworkAllowed();
  const baseUrl = useSyncStore((state) => state.baseUrl);
  const token = useSyncStore((state) => state.token);

  const enabled = networkAllowed && baseUrl.trim() !== '' && !!token;
  useEffect(() => {
    useAnnouncementStore.setState({ items: null });
    if (enabled) void load();
  }, [enabled, baseUrl, token, load]);
  useForegroundRefresh(load, enabled);

  if (!enabled || store.items === null) return null;
  const latest = selectAnnouncementBanner(store.items, store.dismissed, showInfo);
  if (!latest) return null;

  return (
    <div
      className={`ht-main__announcement${
        latest.level === 'warning' ? ' ht-main__announcement--warning' : ''
      }`}
      role="status"
      data-testid="announcement-banner"
    >
      <Megaphone size={ICON_SIZE.xs} aria-hidden="true" />
      <div className="ht-main__announcementBody">
        <strong className="ht-main__announcementTitle ht-type-row-title">{latest.title}</strong>
        <p className="ht-main__announcementText">{latest.body}</p>
      </div>
      <button
        type="button"
        className="ht-main__announcementDismiss"
        aria-label={t('web.announcements.dismiss')}
        onClick={() => store.dismiss(latest.id)}
      >
        <X size={ICON_SIZE.xs} aria-hidden="true" />
      </button>
    </div>
  );
}
