/**
 * 通知中心 / 活动（移动端第二层屏）
 * ===================================
 *
 * 🔴 **这个屏补的是移动端的一个真实空洞**（多端覆盖审计 P0-2）：
 * `app-host` 的 inbox 三函数一直都在，但 `apps/mobile` 从未 import 过任何一个
 * —— 邀请得会员是已上线的运营功能，移动端登录用户完全看不见。
 * 本屏与 web 的 `InboxBell` 消费**同一批函数、同一个封闭词表**
 * （`@heyta/domain` 的 `parseNotificationPayload`，见 `lib/inbox-display.ts`），
 * 形态按移动壳惯例：第二层屏（顶栏返回）+ 页内三 tab（chips）。
 *
 * 第三档「共享动态」的**数据源不是服务端**：它读的是本机那份内存动态
 * （`share/share-activity-notify.ts`，实时信号 + 本机偏好闸门投进来的）。
 * 🔴 这一格的存在理由是产品定义里那句"收得到实时信号并**按本机偏好打扰用户**"：
 * 投递面早就在写动态，而移动端的系统横幅今天做不到（原因登记在那个文件的文件头），
 * 所以**没有这一档 = 投了没人看**，那一半承诺不成立。它零请求、离线也照样说话。
 *
 * 三条与 web 同源的纪律（那边实测换来的，别"简化"掉）：
 *
 * 1. **通知与活动分开加载**：`GET /api/activity` 会**惰性创建邀请码**，
 *    徽标那次加载顺带拉活动 = 给每个用户每次启动都写一行邀请码。
 *    所以活动只在「活动」tab 第一次被打开时拉。
 * 2. **读不到时不清空已有数据**：`unavailable` 只改状态。清空的后果是
 *    用户看到"还没有通知"，而真相是"这次没读到" —— 前者是结论，后者是失败。
 * 3. **打开通知列表即自动已读**（goal 批二的裁决，微信/滴答式）：
 *    只回写能渲染的未读 ID，服务端返回剩余未读数。
 *
 * 出口闸：全局 `fetch` 已被 `consent-gate.ts` 换成带闸的版本（未同意一个字节
 * 都不出设备）；这里再用 `privacyConsent.networkAllowed()` 挡一次**发起**，
 * 让界面停在"还没拉过"而不是写出一条"读不到" —— 与 web 的 pollNotifications
 * 同一个理由：对着一发出去就会被拦的请求说"稍后重试"，重试永远不会有用。
 */

import React, { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, Share, StyleSheet, View } from 'react-native';
import { formatCompactDate, notificationCopy, NOTIFICATION_REFRESH_MS } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import { EmptyState } from '@heyta/ui';
import {
  fetchActiveAnnouncements,
  type ActiveAnnouncement,
  fetchAccountNotifications,
  fetchActivityFeed,
  markNotificationsRead,
  type AccountNotificationItem,
  type CampaignItem,
  type PromotionItem,
  type InboxUnavailableCause,
} from '@heyta/app-host';

import { Button, Card, Chip, HStack, Screen, Stack, Text } from '../ui/kit';
import { toRenderableNotifications } from '../lib/inbox-display';
import { privacyConsent } from '../privacy/consent-gate';
import { readSyncConfig } from '../sync/config';
import {
  markShareActivityRead,
  shareActivityFeed,
  subscribeShareActivityFeed,
  type ShareActivityFeedEntry,
} from '../share/share-activity-notify';
import { useTokens } from '../theme';

type LoadState = 'ready' | 'unconfigured' | 'unavailable' | null;

export function NotificationsScreen({
  onBack,
  onUnreadCountChange,
  onOpenSignIn,
}: {
  /** 返回「我的」。宿主在返回时会重读一次未读数刷新入口徽标。 */
  onBack: () => void;
  /** 每次读到可信的未读数都上报（含"自动已读后归零"）—— 入口徽标的唯一数据源。 */
  onUnreadCountChange: (count: number) => void;
  /**
   * 「未配置」空态的去处（登录/服务器设置）。
   *
   * 🔴 2026-11-15：原来这个状态只有一行灰字「配置服务器并登录后，这里会显示账号通知」——
   * **说了要登录，却没给登录的入口**。用户读完不知道下一步去哪。
   */
  onOpenSignIn: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const tokens = useTokens();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        unreadDot: {
          width: tokens['space.3'],
          height: tokens['space.3'],
          borderRadius: tokens['radius.full'],
          backgroundColor: tokens['color.primary'],
        },
        inviteBox: {
          backgroundColor: tokens['color.surface-sunken'],
          borderRadius: tokens['radius.md'],
          padding: tokens['space.3'],
        },
        inviteCode: { alignSelf: 'flex-start' },
        chips: { flexWrap: 'wrap' },
        flex1: { flex: 1 },
      }),
    [tokens],
  );

  // 凭据在挂载时读一次（本屏是一次性第二层表面，不是常驻状态）。
  const config = useMemo(() => readSyncConfig(), []);
  const baseUrl = config?.serverUrl ?? '';
  const getToken = useCallback(async () => config?.token, [config]);

  const [tab, setTab] = useState<'notifications' | 'activity' | 'share'>('notifications');

  const [announcements, setAnnouncements] = useState<readonly ActiveAnnouncement[]>([]);
  const [notifications, setNotifications] = useState<readonly AccountNotificationItem[]>([]);
  const [notificationsState, setNotificationsState] = useState<LoadState>(null);
  const [notificationsCause, setNotificationsCause] = useState<InboxUnavailableCause | undefined>(
    undefined,
  );
  const [loadingNotifications, setLoadingNotifications] = useState(false);

  // `null` = 还没拉过（惰性建码语义：没打开过活动 tab 就不该有请求）。
  const [promotions, setPromotions] = useState<readonly PromotionItem[]>([]);
  const [campaigns, setCampaigns] = useState<readonly CampaignItem[] | null>(null);
  const [activityState, setActivityState] = useState<LoadState>(null);
  const [loadingActivity, setLoadingActivity] = useState(false);

  const [shareFailed, setShareFailed] = useState(false);

  /**
   * 「共享动态」那一档的数据：本机内存里那份投递清单（**零请求**）。
   * 初始值用惰性初始化读当下那一份；之后的每一次投递都由订阅推进重画。
   */
  const [shareEntries, setShareEntries] = useState<readonly ShareActivityFeedEntry[]>(
    shareActivityFeed,
  );

  const request = useRef(0);
  const loadNotifications = useCallback(
    async (): Promise<void> => {
      if (baseUrl === '') {
        setNotificationsState('unconfigured');
        return;
      }
      if (!privacyConsent.networkAllowed()) return;
      const current = ++request.current;
      setLoadingNotifications(true);
      const reading = await fetchAccountNotifications({ baseUrl, getToken });
      if (current !== request.current || !privacyConsent.networkAllowed() || readSyncConfig()?.token !== config?.token) return;
      if (reading.kind === 'ready') {
        setNotifications(reading.notifications);
        setNotificationsState('ready');
        onUnreadCountChange(reading.unreadCount);
        // 只确认这次实际可展示的行，保留未知类型、下一页及同时新到的未读。
        const ids = toRenderableNotifications(reading.notifications)
          .filter(({ item }) => item.readAt === null).map(({ item }) => item.id);
        if (AppState.currentState === 'active' && ids.length > 0) {
          const mark = await markNotificationsRead({ baseUrl, getToken, ids });
          if (mark.kind === 'ok' && current === request.current) {
            setNotifications(reading.notifications.map(item =>
              ids.includes(item.id) ? { ...item, readAt: Date.now() } : item));
            onUnreadCountChange(mark.unreadCount);
          }
        }
      } else if (reading.kind === 'unconfigured') {
        setNotificationsState('unconfigured');
      } else {
        setNotificationsState('unavailable');
        setNotificationsCause(reading.cause);
      }
      setLoadingNotifications(false);
    },
    [baseUrl, getToken, onUnreadCountChange, config],
  );

  const activityRequest = useRef(0);
  const loadActivity = useCallback(async (): Promise<void> => {
    if (baseUrl === '') {
      setActivityState('unconfigured');
      return;
    }
    if (!privacyConsent.networkAllowed()) return;
    setLoadingActivity(true);
    const revision = ++activityRequest.current;
    const reading = await fetchActivityFeed({ baseUrl, getToken });
    if (revision !== activityRequest.current || !privacyConsent.networkAllowed() ||
        readSyncConfig()?.token !== config?.token || readSyncConfig()?.serverUrl !== baseUrl) return;
    if (reading.kind === 'ready') {
      setCampaigns(reading.campaigns);
      setPromotions(reading.promotions);
      setActivityState('ready');
    } else if (reading.kind === 'unconfigured') {
      setActivityState('unconfigured');
    } else {
      setActivityState('unavailable');
    }
    setLoadingActivity(false);
  }, [baseUrl, getToken, config]);

  useEffect(() => {
    if (tab !== 'notifications') return;
    let active = true;
    let pending = false;
    const refresh = () => {
      if (!privacyConsent.networkAllowed() || pending || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      pending = true;
      void Promise.all([
        loadNotifications(),
        fetchActiveAnnouncements({ baseUrl, getToken }).then(result => {
          if (active) setAnnouncements(result.ok ? result.announcements : []);
        }),
      ]).finally(() => { pending = false; });
    };
    refresh();
    const listener = AppState.addEventListener('change', refresh);
    const interval = setInterval(refresh, NOTIFICATION_REFRESH_MS);
    return () => {
      active = false;
      request.current++;
      listener.remove();
      clearInterval(interval);
    };
  }, [tab, baseUrl, getToken, loadNotifications]);

  useEffect(() => {
    if (tab === 'activity') void loadActivity();
    return () => { activityRequest.current++; };
  }, [tab, loadActivity]);

  // 动态是"投递那一刻写进本机内存"的，不是本屏拉来的：订阅它，投一条画一条。
  useEffect(
    () =>
      subscribeShareActivityFeed(() => {
        setShareEntries(shareActivityFeed());
      }),
    [],
  );

  /**
   * 打开「共享动态」那一档即已读 —— 与文件头纪律 3（通知列表"打开即已读"）同一形状。
   * 🔴 只在这一档**真被打开**时清：没看见就把入口徽标按下去，等于替用户认定他读过了。
   * `markShareActivityRead()` 在计数已经是 0 时自己返回，所以这里不会来回触发。
   */
  useEffect(() => {
    if (tab === 'share') markShareActivityRead();
  }, [tab]);

  const renderable = toRenderableNotifications(notifications);
  const invite = campaigns?.find((c) => c.kind === 'invite' && c.invite !== undefined)?.invite;

  const notice = (
    state: 'unconfigured' | 'unavailable' | null,
    loading: boolean,
    onRetry: () => void,
  ): React.JSX.Element | null => {
    if (state === 'unconfigured') {
      /*
       * 🔴 2026-11-15：从"一行灰字"改成 `EmptyState` + 出口。
       *
       * 这一屏其他三个空态（通知 / 活动 / 共享动态）都走 `EmptyState`，
       * 只有"未配置"是一行裸文字 —— 而且它**只说条件、不给动作**：
       * "配置服务器并登录后…" 读者会问"那我去哪配置"。
       */
      return (
        <Stack>
          <EmptyState title={t('mobile.inbox.unconfigured')} testID="inbox-unconfigured" />
          {/* `EmptyState` 的 slots 里没有按钮位，所以出口画在它下面。 */}
          <Button
            label={t('mobile.inbox.goSignIn')}
            tone="secondary"
            onPress={onOpenSignIn}
            testID="inbox-unconfigured-signin"
          />
        </Stack>
      );
    }
    if (state === 'unavailable') {
      return (
        <Stack>
          <Text variant="row-meta" tone="danger">
            {t('mobile.inbox.error')}
          </Text>
          <Button label={t('mobile.inbox.retry')} onPress={onRetry} />
        </Stack>
      );
    }
    if (loading) {
      return (
        <Text variant="row-meta" tone="subtle">
          {t('mobile.inbox.loading')}
        </Text>
      );
    }
    return null;
  };

  const notificationsBody = (): React.JSX.Element | null => {
    const placeholder = notice(
      notificationsState === 'ready' ? null : notificationsState,
      loadingNotifications && notificationsState !== 'ready',
      () => {
        void loadNotifications();
      },
    );
    if (placeholder !== null) return placeholder;
    if (notificationsState !== 'ready') return null;

    if (renderable.length === 0) {
      if (announcements.length) return null;
      return <EmptyState title={t('mobile.inbox.empty')} testID="inbox-notifications-empty" />;
    }
    return (
      <Stack testID="inbox-notifications-list">
        {renderable.map(({ item, payload }) => {
          const copy = notificationCopy(payload, 'mobile');
          return (
            <Card key={item.id}>
              <HStack align="center">
                {item.readAt === null ? (
                  <View style={styles.unreadDot} />
                ) : null}
                <Text variant="row-title" tone="default" style={styles.flex1}>
                  {t(copy.title)}
                </Text>
                <Text variant="caption" tone="subtle">
                  {formatCompactDate(item.createdAt, Date.now())}
                </Text>
              </HStack>
              <Text variant="row-meta" tone="muted">
                {t(copy.body, copy.vars)}
              </Text>
            </Card>
          );
        })}
      </Stack>
    );
  };

  const activityBody = (): React.JSX.Element | null => {
    if (activityState === 'unconfigured' || activityState === 'unavailable') {
      return (
        notice(activityState, loadingActivity, () => {
          void loadActivity();
        }) ?? null
      );
    }
    if (campaigns === null) {
      return (
        <Text variant="row-meta" tone="subtle">
          {loadingActivity ? t('mobile.inbox.loading') : ''}
        </Text>
      );
    }
    const offers = promotions.map(promotion => (
      <Card key={promotion.id}>
        <Text variant="row-title" tone="default">{promotion.name}</Text>
        {promotion.discount ? <Text variant="row-meta" tone="muted">{promotion.discount}</Text> : null}
      </Card>
    ));
    if (invite === undefined && offers.length) return <Stack>{offers}</Stack>;
    if (invite === undefined) {
      return <EmptyState title={t('mobile.inbox.activity.empty')} testID="inbox-activity-empty" />;
    }
    const remaining = Math.max(0, invite.windowCap - invite.windowInvited);
    return (
      <Stack>
      {offers}
      <Card>
        <Text variant="row-title" tone="default">
          {t('mobile.inbox.invite.title')}
        </Text>
        <Text variant="row-meta" tone="muted">
          {t('mobile.inbox.invite.body', { days: invite.rewardDays })}
        </Text>

        <View
          style={{
            backgroundColor: tokens['color.surface-sunken'],
            borderRadius: tokens['radius.md'],
            padding: tokens['space.3'],
            gap: tokens['space.1'],
          }}
        >
          <Text variant="caption" tone="subtle">
            {t('mobile.inbox.invite.codeLabel')}
          </Text>
          {/*
            🔴 码的无障碍名给**完整语义**（「邀请码 XXXX」），既让读屏念得懂，
            也让真机验收脚本能从 content-desc 里唯一定位并**抓出码值**
            （#45：text/content-desc 双面，desc 是脚本这边的一手）。
            ⚠️ **必须用 `Pressable`**：RN 安卓上普通 `View` 就算加了
            `accessible` + accessibilityLabel 也不会变成 content-desc
            （两轮实测：码画在屏幕上、脚本解析不到）；而 `Pressable` 会
            （DatePicker 的日子格就是铁证）。点码即分享 —— 也是真实交互。
          */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('mobile.inbox.invite.codeAria', { code: invite.inviteCode })}
            onPress={() => {
              void Share.share({
                message: t('mobile.inbox.invite.shareMessage', { code: invite.inviteCode }),
              })
                .then(() => {
                  setShareFailed(false);
                })
                .catch(() => {
                  setShareFailed(true);
                });
            }}
            style={styles.inviteCode}
          >
            <Text variant="row-title" tone="default">
              {invite.inviteCode}
            </Text>
          </Pressable>
        </View>

        <Button
          label={t('mobile.inbox.invite.share')}
          onPress={() => {
            void Share.share({
              message: t('mobile.inbox.invite.shareMessage', { code: invite.inviteCode }),
            })
              .then(() => {
                setShareFailed(false);
              })
              .catch(() => {
                // 用户取消分享在安卓上也可能走 reject；码就在界面上，失败要说出口。
                setShareFailed(true);
              });
          }}
          tone="primary"
        />
        {shareFailed ? (
          <Text variant="caption" tone="danger">
            {t('mobile.inbox.invite.shareFailed')}
          </Text>
        ) : null}

        <Text variant="row-meta" tone="muted">
          {t('mobile.inbox.invite.stats', {
            invited: invite.invited,
            activated: invite.activated,
            days: invite.daysEarned,
          })}
        </Text>
        <Text variant="caption" tone="subtle">
          {t('mobile.inbox.invite.remaining', { count: remaining })}
        </Text>

        {invite.referrals.length > 0 ? (
          <Stack>
            <Text variant="caption" tone="subtle">
              {t('mobile.inbox.invite.listTitle')}
            </Text>
            {invite.referrals.map((referral) => (
              <HStack key={referral.code} align="center">
                <Text variant="row-meta" tone="default" style={styles.flex1}>
                  {referral.displayName ?? t('mobile.inbox.invite.unknownName')}
                </Text>
                <Text variant="caption" tone={referral.activatedAt === null ? 'muted' : 'default'}>
                  {referral.activatedAt === null
                    ? t('mobile.inbox.invite.status.pending')
                    : t('mobile.inbox.invite.status.activated')}
                </Text>
              </HStack>
            ))}
          </Stack>
        ) : null}
      </Card>
      </Stack>
    );
  };

  /**
   * 「共享动态」那一档：本机那份投递清单，逐条画**投递那一刻组装好的那句**
   * （ADR-0071：清单名（可缺）+ 活动种类）。这里不拼句子、不查名字、不发请求 ——
   * 界面只做一件事：把已经过了闸门的读数如实画出来。
   */
  const shareBody = (): React.JSX.Element => {
    const note = (
      <Text variant="caption" tone="subtle" testID="inbox-share-note">
        {t('mobile.inbox.share.note')}
      </Text>
    );
    if (shareEntries.length === 0) {
      return (
        <Stack>
          <EmptyState title={t('mobile.inbox.share.empty')} testID="inbox-share-empty" />
          {note}
        </Stack>
      );
    }
    return (
      <Stack testID="inbox-share-list">
        {shareEntries.map((entry) => (
          <Card key={`${entry.at}:${entry.shareId}:${entry.kind}`}>
            <HStack align="center">
              <Text variant="row-meta" tone="default" style={styles.flex1}>
                {entry.body}
              </Text>
              <Text variant="caption" tone="subtle">
                {formatCompactDate(entry.at, Date.now())}
              </Text>
            </HStack>
          </Card>
        ))}
        {note}
      </Stack>
    );
  };

  return (
    // 返回是顶栏动作 —— 本屏是「我的」下面的第二层，没有第 6 个 tab。
    <Screen
      title={t('mobile.inbox.title')}
      actions={[{ icon: 'action.back', label: t('mobile.inbox.back'), onPress: onBack }]}
    >
      {/* 三枚 chip 在窄屏（英文 375pt）会放不下 —— 允许换行，不许挤成一枚看不见的。 */}
      <HStack style={styles.chips}>
        <Chip
          testID="inbox-tab-notifications"
          label={t('mobile.inbox.tab.notifications')}
          selected={tab === 'notifications'}
          onPress={() => {
            setTab('notifications');
          }}
        />
        <Chip
          testID="inbox-tab-activity"
          label={t('mobile.inbox.tab.activity')}
          selected={tab === 'activity'}
          onPress={() => {
            setTab('activity');
          }}
        />
        <Chip
          testID="inbox-tab-share"
          label={t('mobile.inbox.tab.share')}
          selected={tab === 'share'}
          onPress={() => {
            setTab('share');
          }}
        />
      </HStack>
      {tab === 'share'
        ? shareBody()
        : tab === 'notifications'
          ? <Stack>
              {notificationsBody()}
              {announcements.map(item => (
                <Card key={item.id}>
                  <Text variant="caption" tone="subtle">{t('common.notice.announcement')}</Text>
                  <Text variant="row-title">{item.title}</Text>
                  <Text variant="row-meta" tone="muted">{item.body}</Text>
                </Card>
              ))}
            </Stack>
          : activityBody()}
    </Screen>
  );
}
