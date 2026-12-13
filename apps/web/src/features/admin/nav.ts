import {
  AlertTriangle,
  Bot,
  CalendarDays,
  ChartColumn,
  CreditCard,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  TicketPercent,
  Users,
  type LucideIcon,
} from 'lucide-react';

import type { MessageKey } from '@heyta/i18n';

import type { AdminTab } from './store.js';

/**
 * 后台侧栏一级分组：
 * - `console`：置顶独立项（控制台），不画重复组标题，对齐创业OS `AdminLayout`
 * - `users` / `revenue` / `growth` / `system`：四个业务大类
 */
export type AdminNavGroupId = 'console' | 'users' | 'revenue' | 'growth' | 'system';

export interface AdminSubTab {
  readonly key: AdminTab;
  readonly labelKey: MessageKey;
}

export interface AdminSectionDef {
  /** 侧栏二级菜单键（也是点击该菜单时默认落入的三级 Tab）。 */
  readonly id: AdminTab;
  readonly labelKey: MessageKey;
  readonly icon: LucideIcon;
  readonly group: AdminNavGroupId;
  /** 菜单内三级 Tab 清单；长度 ≥ 2 时在内容区页头下方展示页内 Tab 条。 */
  readonly tabs: readonly AdminSubTab[];
}

export interface AdminNavEntry {
  readonly key: AdminTab;
  readonly labelKey: MessageKey;
  readonly icon: LucideIcon;
  readonly group: AdminNavGroupId;
}

export interface AdminNavGroup {
  readonly id: AdminNavGroupId;
  readonly labelKey: MessageKey;
  readonly icon: LucideIcon;
  /** 置顶控制台不显示组标题，避免「概览 / 概览」语义重复。 */
  readonly hideLabel?: boolean;
  readonly sections: readonly AdminSectionDef[];
}

/**
 * 后台三级导航唯一事实源（一级分组 → 二级侧栏菜单 → 三级页内 Tab）。
 *
 * 🔴 仅登记后端已有真实数据源与业务能力的页面，避免在侧栏堆砌零写入空壳。
 * 同一业务链上的子面收进页内 Tab（如「订阅与权益」下设订阅/到期预警/套餐/赠送与升级），
 * 使侧栏稳定收敛在 10 项以内，一屏可见。
 */
export const ADMIN_SECTIONS: readonly AdminSectionDef[] = [
  {
    id: 'overview',
    labelKey: 'web.admin.menu.dashboard',
    icon: LayoutDashboard,
    group: 'console',
    tabs: [
      { key: 'overview', labelKey: 'web.admin.tab.overview' },
      { key: 'analytics', labelKey: 'web.admin.tab.analytics' },
      { key: 'audit', labelKey: 'web.admin.tab.audit' },
      { key: 'export', labelKey: 'web.admin.tab.export' },
    ],
  },
  {
    id: 'users',
    labelKey: 'web.admin.menu.users',
    icon: Users,
    group: 'users',
    tabs: [
      { key: 'users', labelKey: 'web.admin.tab.users' },
      { key: 'blocklist', labelKey: 'web.admin.tab.blocklist' },
    ],
  },
  {
    id: 'feedback',
    labelKey: 'web.admin.menu.feedback',
    icon: MessageSquare,
    group: 'users',
    tabs: [
      { key: 'feedback', labelKey: 'web.admin.tab.feedback' },
      { key: 'moderation', labelKey: 'web.admin.tab.moderation' },
    ],
  },
  {
    id: 'subscriptions',
    labelKey: 'web.admin.menu.subscriptions',
    icon: CreditCard,
    group: 'revenue',
    tabs: [
      { key: 'subscriptions', labelKey: 'web.admin.tab.subscriptions' },
      { key: 'expiring', labelKey: 'web.admin.tab.expiring' },
      { key: 'plans', labelKey: 'web.admin.tab.plans' },
      { key: 'grants', labelKey: 'web.admin.tab.grants' },
    ],
  },
  {
    id: 'revenue',
    labelKey: 'web.admin.menu.billing',
    icon: ChartColumn,
    group: 'revenue',
    tabs: [
      { key: 'revenue', labelKey: 'web.admin.tab.revenue' },
      { key: 'orders', labelKey: 'web.admin.tab.orders' },
      { key: 'refunds', labelKey: 'web.admin.tab.refunds' },
      { key: 'channel', labelKey: 'web.admin.tab.channel' },
    ],
  },
  {
    id: 'coupons',
    labelKey: 'web.admin.menu.promotions',
    icon: TicketPercent,
    group: 'growth',
    tabs: [
      { key: 'coupons', labelKey: 'web.admin.tab.coupons' },
      { key: 'invites', labelKey: 'web.admin.tab.invites' },
      { key: 'marketing', labelKey: 'web.admin.tab.marketing' },
      { key: 'auto-discount', labelKey: 'web.admin.tab.autoDiscount' },
    ],
  },
  {
    id: 'announcements',
    labelKey: 'web.admin.menu.reach',
    icon: Megaphone,
    group: 'growth',
    tabs: [
      { key: 'announcements', labelKey: 'web.admin.tab.announcements' },
      { key: 'push', labelKey: 'web.admin.tab.push' },
      { key: 'experiment', labelKey: 'web.admin.tab.experiment' },
    ],
  },
  {
    id: 'anomalies',
    labelKey: 'web.admin.menu.anomalies',
    icon: AlertTriangle,
    group: 'system',
    tabs: [
      { key: 'anomalies', labelKey: 'web.admin.tab.anomalies' },
      { key: 'ratelimit', labelKey: 'web.admin.tab.ratelimit' },
      { key: 'admin-audit', labelKey: 'web.admin.tab.adminAudit' },
    ],
  },
  {
    id: 'ai-gateway',
    labelKey: 'web.admin.menu.aiGateway',
    icon: Bot,
    group: 'system',
    tabs: [{ key: 'ai-gateway', labelKey: 'web.admin.tab.aiGateway' }],
  },
  {
    id: 'holidays',
    labelKey: 'web.admin.menu.holidays',
    icon: CalendarDays,
    group: 'system',
    tabs: [
      { key: 'holidays', labelKey: 'web.admin.tab.holidays' },
    ],
  },
];

/** 侧栏分组视图（供 `/admin` 独立后台壳渲染）。 */
export const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    id: 'console',
    labelKey: 'web.admin.nav.console',
    icon: LayoutDashboard,
    hideLabel: true,
    sections: ADMIN_SECTIONS.filter((s) => s.group === 'console'),
  },
  {
    id: 'users',
    labelKey: 'web.admin.nav.users',
    icon: Users,
    sections: ADMIN_SECTIONS.filter((s) => s.group === 'users'),
  },
  {
    id: 'revenue',
    labelKey: 'web.admin.nav.revenue',
    icon: CreditCard,
    sections: ADMIN_SECTIONS.filter((s) => s.group === 'revenue'),
  },
  {
    id: 'growth',
    labelKey: 'web.admin.nav.growth',
    icon: Megaphone,
    sections: ADMIN_SECTIONS.filter((s) => s.group === 'growth'),
  },
  {
    id: 'system',
    labelKey: 'web.admin.nav.system',
    icon: CalendarDays,
    sections: ADMIN_SECTIONS.filter((s) => s.group === 'system'),
  },
];

/** 扁平化的所有可用三级 Tab（供设置页内嵌态与查找兜底使用）。 */
export const ADMIN_TABS: readonly AdminNavEntry[] = ADMIN_SECTIONS.flatMap((section) =>
  section.tabs.map((tab) => ({
    key: tab.key,
    labelKey: tab.labelKey,
    icon: section.icon,
    group: section.group,
  })),
);

/** 根据当前 `activeTab` 解析所属二级菜单（用于侧栏高亮与页内 Tab 渲染）。 */
export function resolveAdminSection(tab: AdminTab): AdminSectionDef {
  return (
    ADMIN_SECTIONS.find((section) => section.tabs.some((item) => item.key === tab)) ??
    ADMIN_SECTIONS[0]!
  );
}
