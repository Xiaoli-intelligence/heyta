/**
 * 设置面（**独立的第二层表面**）
 * ================================
 *
 * 🔴 **为什么是 Modal，而不是成长 / 回收站那种"整屏替换"（early return）：**
 *
 * 对标滴答 §11.5 的规律（`docs/research/dida-capture/INTERFACE-NOTES.md`）：
 * 次级表面独立成面，但**下层的上下文不断掉**。整屏替换会让「我的」整棵
 * 子树卸载 —— 打开设置的那段时间里，"账号卡片还在吗"这个 goal 判据（M2）
 * 就答不上来。RN `Modal` 是本仓已有的浮层先例（`ConflictSheet` /
 * `TaskDetailSheet`）：「我的」照常挂着，设置盖在上面，关掉回去什么都不重置。
 *
 * 🔴 **表单状态不在这里。** `Modal` 在 `visible={false}` 时 children **整体卸载**
 * —— 凭据表单的状态若放在这里，关一次设置面就丢一次打到一半的输入
 * （只改了服务器地址、还没填令牌时，写盘守卫不会落盘，重开就是空的）。
 * 状态在常驻的 `ProfileScreen`（`useSyncCredentialForm`，理由见它的文件头）；
 * 本组件只负责**把值画出来、把点击接回去**。
 *
 * 🔴 小组件旅程与语言胶囊的**界面状态**放在这里反而是对的：
 *   · 锁屏隐私开关在挂载时从原生重读 —— 每次打开设置都拿到**最新值**；
 *   · 语言读的是 `LocalePreferenceProvider`（常驻在 App 根上，不受本组件卸载影响）。
 *
 * ⚠️ 顶部内边距用 `useSafeAreaInsets()` 而不是 kit 的 `Screen`：
 * `Screen`/`AppBar` 是给**页面**的（它带 `screen.bottom-inset` 预留标签栏，
 * 而 Modal 里没有标签栏）；头部骨架照 `TaskDetailSheet` 的手写先例。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HeytaNativeTokens } from '@heyta/design-system';
import { LOCALES, useI18n } from '@heyta/i18n';
import { checkMobileUpdateNow, InstallationContext } from '../lib/app-update';
import { HEYTA_APP_VERSION, isOfficialHostedInstance } from '@heyta/app-host';
import { OPERATOR, operatorFilingLine } from '@heyta/legal';
import {
  SettingsInfoTip,
  SettingsSection,
  resolveSettingAvailability,
  shouldRenderSettingsRow,
  type SettingsRowModel,
} from '@heyta/ui';
import { telemetryStorage } from '../lib/telemetry-storage';
import { isTelemetryEnabled, setTelemetryEnabled, isDiagnosticsEnabled, setDiagnosticsEnabled, formatPrivacyDecisionTime, type PrivacyConsentRecord } from '@heyta/app-host';

import {
  Button,
  Card,
  Chip,
  ChoiceRows,
  IconButton,
  SectionHeader,
  Stack,
  Text,
  TextField,
} from '../ui/kit';
import { Icon } from '../ui/icons';
import { AppearanceSettings } from './AppearanceSettings';
import { useThemePreference } from '../prefs/theme-preference';
import { useLocalePreference } from '../i18n/locale-preference';
import { useTokens } from '../theme';
import { useMobileNavigation } from '../nav/navigation';
import type { SyncCredentialForm } from '../sync/credential-form';
import { DEFAULT_SERVER_URL, readSyncConfig } from '../sync/config';
import { VaultSettingsSection } from './VaultSettingsSection';
import { SubscriptionSection } from './SubscriptionSection';
// 提醒送达那一节：拒绝授权之后**唯一**的再授权入口（用户得先知道它被拒了，
// 而入口必须和那句话在同一屏上 —— 挂在详情面板里等于要用户再找第二条路）。
import { ReminderDeliverySection } from './ReminderDeliverySection';
import { AiSettingsSection } from '../ai/AiSettingsSection';
import {
  privacyConsent,
  privacyConsentActions,
  readPrivacyConsentPersistence,
  subscribePrivacyConsent,
} from '../privacy/consent-gate';
import { openPrivacySheet } from '../privacy/consent-ui';
import {
  isWidgetBridgeAvailable,
  readWidgetPrivacy,
  setWidgetPrivacy,
} from '../widgets/widget-bridge';
import {
  WIDGET_CARD_KEYS,
  resolveWidgetPlatform,
  shouldShowWidgetJourney,
  widgetAddSteps,
} from '../widgets/widget-journey';

/**
 * 这台设备该显示哪套"如何添加"步骤。
 *
 * ⚠️ **在模块级算一次**，不在渲染里算：`Platform.OS` 在一次进程生命周期内不会变。
 */
const WIDGET_ADD_STEPS = widgetAddSteps(resolveWidgetPlatform(Platform.OS));

/**
 * 面板样式：模块级工厂 + `useMemo`（与 `PrivacyConsentSheet` /
 * `AccountClosureScreen` / `packages/ui/src/settings/Settings.tsx` 同一惯用法）。
 *
 * 🔴 L4 视图（`apps/mobile/src/screens`）内联样式**只减不增**
 * （`scripts/check-l4-no-style.mjs` 断言 C）。下面这些原本是 `style={{…}}`：
 * 对象每次渲染都新建，而且不被 `StyleSheet` 的 ID 引用路径优化 —— 搬进这里
 * 顺手把"只减不增"的账还上。取值一律经 tokens 表，**不写裸数字/裸色**
 * （`check:design` 与 `check:l4` 的断言 A/B 双盯）。
 *
 * ⚠️ 带运行时输入（`insets.top` 之类）的那几处**不搬**：它们在调用点用
 * `style={[styles.x, {…}]}` 合并 —— 数组形态不会被断言 C 的
 * `style={{…}}` 字面形态计数，那也是本门禁刻意收窄的口径。
 */
function makeStyles(tokens: HeytaNativeTokens) {
  return StyleSheet.create({
    /** 弹层根：铺满 + 分组灰底（与 ProfileScreen 同一张画布，白卡清晰分层）。 */
    sheetRoot: {
      flex: 1,
      backgroundColor: tokens['color.grouped-background'],
    },
    /** 弹层自己的页头：跟随分组底色，消除顶栏纯白硬条。 */
    appBar: {
      height: tokens['nav.app-bar-height'],
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: tokens['screen.gutter'],
      gap: tokens['space.2'],
      backgroundColor: tokens['color.grouped-background'],
    },
    flex1: { flex: 1 },
    gap4: { gap: tokens['space.4'] },
    alignStart: { alignSelf: 'flex-start' },
    /** 语言胶囊一行：换行铺满。 */
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: tokens['space.3'],
    },
  });
}

/** 一级目录的稳定语义 key。父屏可以用它把“从哪一组进入”传回设置面。 */
/**
 * 设置目录的分节。
 *
 * 🔴 `subscription` 是 2026-10-24 新加的一节（产品负责人："需要有单独的订阅界面"）。
 * 它与 Web 的设置 IA 对齐（Web 有「订阅」一节）；移动端此前把状态与收银台塞在
 * 「我的」的滚动流里，用户要滚过"清单/标签/便签"才看得到。
 */
export type SettingsSectionKey =
  | 'account'
  | 'subscription'
  | 'data'
  | 'notifications'
  | 'appearance'
  | 'features'
  | 'about';

/**
 * 旧 key（**深链与宿主还会传**）→ 新分组。
 *
 * 🔴 为什么不直接改旧 key：`profile` / `sync` / `ai` / `security` / `general` / `data` 这几个
 * 字符串被「我的」页的入口、别人的深链、以及 e2e 引用着。改 key 等于同时改 4 个包，
 * 而用户看到的是**分组名与内容**，不是 key。所以旧名一律按这张表落到新分组，
 * 新代码只写新名。
 */
const LEGACY_SECTION: Record<string, SettingsSectionKey> = {
  profile: 'account',
  security: 'account',
  subscription: 'subscription',
  sync: 'data',
  data: 'data',
  general: 'notifications',
  ai: 'features',
};

export function SettingsScreen({
  visible,
  onClose: closeParent,
  form,
  onClearCredentials,
  vaultCleanupPending,
  onRetryVaultCleanup,
  onVaultCleanupPending,
  widgetCleanupPending,
  widgetCleanupRetrying,
  onRetryWidgetCleanup,
  libraryErasePending,
  libraryEraseRetrying,
  onRetryLibraryErase,
  profileEditor,
  dataActions,
  securityActions,
  syncStatus,
  onOpenAuth,
  accountHasCredential,
  onUseOfficialSync,
  initialSection,
}: {
  /** 「我的」持有这个状态；关闭只是把它拨回 `false`，不卸载「我的」。 */
  visible: boolean;
  onClose: () => void;
  /** 状态活在「我的」（见文件头），这里只消费。 */
  form: SyncCredentialForm;
  /** 清凭据（磁盘 + 小组件 + 账号 + 表单状态）由「我的」按序组合，这里只触发。 */
  onClearCredentials: () => void;
  /** A failed native secure-store delete stays visible until it succeeds. */
  vaultCleanupPending?: boolean;
  onRetryVaultCleanup?: () => void;
  onVaultCleanupPending?: (scope: import('../lib/vault-secure-storage').VaultSecureStorageScope) => void;
  /** 小组件清理与加密数据钥匙是两条独立的设备清理状态。 */
  widgetCleanupPending?: boolean;
  widgetCleanupRetrying?: boolean;
  onRetryWidgetCleanup?: () => void;
  /** 本机库销毁没做干净（ADR-0084）—— 与小组件清理是两件事，分开呈现。 */
  libraryErasePending?: boolean;
  libraryEraseRetrying?: boolean;
  onRetryLibraryErase?: () => void;
  /** 资料编辑器由 ProfileScreen 持有；设置面只提供唯一入口，不复制表单。 */
  profileEditor?: React.ReactNode;
  /** 数据管理入口由父屏提供，避免在设置面复制整屏路由状态。 */
  dataActions?: readonly SettingsRowModel[];
  /** 账号安全入口由父屏提供，避免在设置面复制整屏路由状态。 */
  securityActions?: readonly SettingsRowModel[];
  /** 同步状态与重试动作由父屏提供，表单仍由父屏持有。 */
  syncStatus?: React.ReactNode;
  /** 从同步设置进入登录；参数为 true 时明确打开自托管认证路径。 */
  onOpenAuth?: (allowServerSelection?: boolean) => void;
  /** 是否已有登录凭据。凭据只放内存，不能用同步表单是否配置来判“已登录”。 */
  accountHasCredential?: boolean;
  /** 切回官方同步时清理自托管凭据，避免把令牌带到另一个服务端。 */
  onUseOfficialSync?: () => void;
  /** 从个人资料直达“个人资料”二级分组，普通打开时留在目录。 */
  initialSection?: SettingsSectionKey;
}): React.JSX.Element {
  const { t } = useI18n();
  const tokens = useTokens();
  const styles = useMemo(() => makeStyles(tokens), [tokens]);
  const insets = useSafeAreaInsets();
  const { locale, setLocale } = useLocalePreference();
  const { scheme, setScheme } = useThemePreference();
  const navigation = useMobileNavigation();

  /**
   * W5-2 · 锁屏组件的"隐藏任务标题"开关。
   *
   * 🔴 `null` 有三重含义，**必须区分**：
   *   - `null` = **这个平台没有这一项**（安卓/鸿蒙）或还没读到 → **整段不渲染**；
   *   - `false` = 用户关着；
   *   - `true` = 用户开着。
   * 把 `null` 当成 `false` 会让安卓上出现一个**按了没反应的开关**。
   */
  const [hideTitles, setHideTitles] = useState<boolean | null>(null);
  const [widgetBridgeAvailable] = useState(() => isWidgetBridgeAvailable());
  const [privacyFailed, setPrivacyFailed] = useState(false);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [section, setSection] = useState<SettingsSectionKey | undefined>(initialSection);
  const [advancedSync, setAdvancedSync] = useState(
    () => form.token.trim() !== '' && form.serverUrl.trim() !== '' && form.serverUrl !== DEFAULT_SERVER_URL,
  );
  const sectionRef = useRef<SettingsSectionKey | undefined>(initialSection);
  /**
   * 这一层是**从目录点进来的**（true），还是「我的」把一个分节**直接**推进来的（false）。
   *
   * 用途只有一个：返回键要分两种。
   *   · 从目录进来 → 返回回到「更多设置」目录（同 iOS 设置的第二层）；
   *   · 从「我的」直接进来（外观与语言 / 订阅 / 数据与同步…）→ 返回直接关掉、
   *     回到「我的」，不该先弹出一个用户没见过的目录。
   */
  const enteredThroughDirectory = useRef(false);
  const openSection = useCallback((next: SettingsSectionKey | undefined): void => {
    enteredThroughDirectory.current = next !== undefined;
    sectionRef.current = next;
    setSection(next);
  }, []);

  const sheetScrollRef = useRef<ScrollView | null>(null);
  const sheetOffsetRef = useRef(0);
  const syncFormRef = useRef<View | null>(null);
  const { height: windowHeight } = useWindowDimensions();

  // 浮层换一档时那台 ScrollView 整棵重挂（key={section}），滚动位置回到顶部；
  // 记账的偏移要跟着归零，否则下一次展开表单会按上一档的旧偏移多滚一截。
  useEffect(() => {
    sheetOffsetRef.current = 0;
  }, [section]);

  /*
    ── 展开自托管表单后，把它滚进视野 ────────────────────────────
    点「使用自托管服务器」是在**已经很长**的一屏中间往下插三格输入框。
    现量（emulator-5554 1080×2400，2026-10-14 00:5x，只含当前 HEAD 内容的包）：
    展开后第一格 `EditText` 落在 `[84,2125][996,2243]`（贴住屏幕最底边），
    第二、三格只在折叠线以上露出标签（树里 bounds 的 top > bottom）。
    也就是说：用户点了"展开"，看到的还是上面那段说明文字，要**自己往下滚**
    才够得着刚被叫出来的表单 —— 设备腿那句"找不到输入框"量的就是这件事。

    只补**溢出的那一段**，不把用户刚点的那一行推出屏幕：目标位置留一格余量。
  */
  useEffect(() => {
    if (!advancedSync) return;
    const node = syncFormRef.current;
    if (node === null) return;
    node.measureInWindow((_x, y, _width, height) => {
      const visibleBottom = windowHeight - insets.bottom - tokens['space.4'];
      const overflow = y + height - visibleBottom;
      if (overflow <= 0) return;
      sheetScrollRef.current?.scrollTo({ y: sheetOffsetRef.current + overflow, animated: true });
    });
  }, [advancedSync, insets.bottom, windowHeight]);

  /*
    ── 对外投诉/举报入口 ──────────────────────────────────────────
    🔴 **打不开邮件应用必须说出口**：这一格是备案材料与隐私政策对用户承诺的
    投诉举报途径。`Linking.openURL` 失败时什么都不画，用户以为自己已经把情况
    反映出去了 —— 那比没有入口更坏（同 `consentNotPersisted` 的理由）。
    失败文案里给出地址本身，用户还能手动发；只说"打开失败"没有出口。

    ⚠️ `feedbackRequest` 是**请求代数**而不是布尔量（与 `PrivacyConsentSheet`
    的 `linkRequest` 同一形状）：连点两次时，第一次的失败回调不能覆盖第二次的
    成功——那会把一条已经发出去的举报显示成失败。
  */
  const { nativeVersion } = React.useContext(InstallationContext);
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'current' | 'failed'>('idle');
  const checkVersion = async () => {
    setUpdateState('checking');
    const result = await checkMobileUpdateNow();
    setUpdateState(result === 'available' ? 'idle' : result);
  };
  const [feedbackFailed, setFeedbackFailed] = useState(false);
  const feedbackRequest = useRef(0);
  const openFeedbackMail = useCallback((): void => {
    const request = ++feedbackRequest.current;
    setFeedbackFailed(false);
    void Linking.openURL(
      `mailto:${OPERATOR.contactEmail}?subject=${encodeURIComponent(t('common.feedback.subject'))}`,
    ).catch(() => {
      if (request === feedbackRequest.current) setFeedbackFailed(true);
    });
  }, [t]);

  useEffect(() => {
    if (!visible) return;
    enteredThroughDirectory.current = false;
    sectionRef.current = initialSection;
    setSection(initialSection);
  }, [initialSection, visible]);

  /*
    ── 隐私同意（PIPL 第 15 条那个"便捷的撤回方式"）───────────────
    🔴 **这里不存第二份"同意了吗"**：状态只有闸门那一份（`privacy/consent-gate.ts`）。
    本组件**订阅**它，不是挂载时读一次 —— 读一次的症状是"点了撤回、按钮还在那儿、
    字没改口"，而闸门其实已经关了。界面与事实不一致，正是这一类缺陷最难查的形状。

    ⚠️ `revokeNotPersisted` 是**界面态**（这一次点击有没有落盘），不是同意状态，
    所以它可以住在这里；落盘失败必须当场说出口，否则用户以为撤回是永久的。
  */
  const [usage, setUsage] = useState(() => isTelemetryEnabled(telemetryStorage));
  const [diagnostics, setDiagnostics] = useState(() => isDiagnosticsEnabled(telemetryStorage));
  const [consentRecord, setConsentRecord] = useState<PrivacyConsentRecord | null>(() =>
    privacyConsent.current(),
  );
  const [consentNotPersisted, setConsentNotPersisted] = useState(() => !readPrivacyConsentPersistence());

  useEffect(
    () =>
      subscribePrivacyConsent(({ persisted }) => {
        setConsentRecord(privacyConsent.current());
        // 只有新的决定确实写入设备后，才清掉上一条失败提示；再次失败时保留提示。
        setConsentNotPersisted(!persisted);
      }),
    [],
  );

  useEffect(() => {
    let alive = true;
    void readWidgetPrivacy().then((value) => {
      if (alive) setHideTitles(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  const toggleHideTitles = useCallback((): void => {
    if (hideTitles === null || privacyBusy) return;
    const next = !hideTitles;
    // 乐观：先动开关（让点击有即时反馈），失败了再改回来 + 提示。
    setHideTitles(next);
    setPrivacyFailed(false);
    setPrivacyBusy(true);
    void setWidgetPrivacy(next)
      .then((ok) => {
        if (!ok) {
          // 🔴 回滚。写不成的后果是"用户以为设了、其实没设"。
          setHideTitles(!next);
          setPrivacyFailed(true);
        }
      })
      .finally(() => {
        setPrivacyBusy(false);
      });
  }, [hideTitles, privacyBusy]);

  /**
   * 撤回同意。**只用 `secondary`，不用 `danger`。**
   *
   * 🔴 把撤回画成危险动作（红底），等于在视觉上劝用户别撤 —— PIPL 第 15 条要的
   * 是"便捷的撤回方式"，一个红色按钮正好相反。这不是审美选择。
   *
   * ⚠️ `persisted` 为 `false` 时**必须说出口**（与同意面板那条同一纪律）：本次会话
   * 里闸门确实关了，但下次冷启动磁盘上还是旧决定 —— 不说这一句，用户以为撤回是永久的。
   */
  const revokeConsent = useCallback((): void => {
    privacyConsentActions.revoke();
  }, []);

  /**
   * 「重新作出选择」：**先收设置面，再开同意面板**，不叠两层。
   *
   * 🔴 RN 的 `Modal` 每个开一个**原生窗口**，两个同时挂着时谁能收到触摸由平台决定；
   * 上面那个关掉后下面那个还在，用户会以为设置面"自己又弹回来了"。
   * web 那边是同屏叠一层 DOM，所以这一处是**真的平台差异**，不是偷懒。
   *
   * ⚠️ 开的是**同一张**面板（`privacy/consent-ui` 那一份），不是第二套"同意界面"
   * （§3.5）—— 两张面板就是两个裁决者，而它们对"同意长什么样"的理解会漂移。
   */
  const chooseAgain = useCallback((): void => {
    closeParent();
    openPrivacySheet('settings');
  }, [closeParent]);

  /**
   * 当前状态那一行的措辞。**三分支而不是一个布尔**：
   * "明确选了只用本机"与"还没问过"在界面上必须读出不同的话 ——
   * 前者不该再弹面板（他已经答过了），后者必须弹（G-11）。
   */
  const consentStateKey =
    consentRecord === null
      ? 'common.privacy.settings.undecided'
      : consentRecord.decision === 'accepted'
        ? 'common.privacy.settings.accepted'
        : 'common.privacy.settings.localOnly';

  /**
   * 桌面小组件那一组。
   *
   * ## 🔴 2026-11-14：从「一条长教程」瘦身成「一个开关 + 一个问号」
   *
   * 改前这一组有 7 行：两条介绍、一个「如何添加」标题、三步操作、「系统不允许…」、
   * 最后才是那个**唯一真正的设置**（隐藏标题的开关）。也就是说：用户来这一屏
   * 多半是来改那个开关的，但他要先划过 6 行说明才看得见它。
   *
   * 两条公开规范在这一格上指的是同一个方向：
   *   · Apple HIG「Offering help」：*"If a feature requires more than three actions,
   *     it's probably too complicated for a tip"* —— 多步任务走**独立教学**，不塞设置页。
   *   · Material「Settings」：*"Settings should not contain information about the app"*，
   *     且 *"Settings that require longer explanations may add a description on a
   *     second screen"* —— 设置行只显示**当前状态**，不写描述。
   *
   * 所以：设置页留开关 + 一枚挂在组标题上的「?」；教程进「?」。
   * ⚠️ 没有把它搬去「关于与帮助」那个屏 —— 那会是一次真实的路由跳转，
   * 而这一屏的教程是"就地要用的"（用户正在桌面上找小组件），跳走再跳回来
   * 比点开一个气泡更贵。
   */
  const widgetRows: readonly SettingsRowModel[] = [
    {
      kind: 'toggle',
      testID: 'widget-privacy-toggle',
      label: t('mobile.widgetJourney.privacyTitle'),
      hint: t('mobile.widgetJourney.privacyHint'),
      checked: hideTitles === true,
      onToggle: toggleHideTitles,
      disabled: privacyBusy,
      availability: resolveSettingAvailability(hideTitles),
    },
    ...(privacyFailed
      ? ([
          {
            kind: 'note',
            text: t('mobile.widgetJourney.privacyFailed'),
            tone: 'danger',
            role: 'alert',
          },
        ] as const)
      : []),
  ];

  /**
   * 分组标题 = **用户意图**，不是技术模块。
   *
   * 🔴 改前是 7 个桶：个人资料 / 订阅 / 常规 / 同步与隐私 / AI 与集成 / 数据管理 / 账号安全 ——
   * 用户每次进设置都要先猜"这个词是按什么分的"。改后每一组回答的是
   * "我要做的那件事属于哪一类"，而「常规」那个"别的都不是"的垃圾桶被拆成了
   * 提醒与通知 / 外观与语言 / 关于与帮助 三组。
   */
  const sectionLabels: Record<SettingsSectionKey, string> = {
    account: t('mobile.settings.section.account'),
    subscription: t('mobile.settings.section.subscription'),
    data: t('mobile.settings.section.data'),
    notifications: t('mobile.settings.section.notifications'),
    appearance: t('mobile.settings.section.appearance'),
    /*
     * 🔴 2026-11-15：这一页的内容是 **AI 配置**（总开关 / 端点 / 工具权限），
     * 叫「功能与 AI」既不准确、又与「我的 → 全部功能」撞名。
     * 复用 `web.ai.settings.title`（"AI 设置"）—— 那一页自己的组标题就是这句，
     * 顶栏与组标题本来就该一致。
     */
    features: t('web.ai.settings.title'),
    about: t('mobile.settings.section.about'),
  };

  /**
   * 图标：**七个两两不同**。
   *
   * 🔴 改前 `subscription` 与 `ai` 都是 `action.more`、`general` 是齿轮 ——
   * 三个组共用两枚图标，读起来是"这几组差不多"。图标在这里是**唯一的分组线索**
   * （标题只有 2–4 个字），撞图标等于丢线索。
   */
  const sectionIcons: Record<SettingsSectionKey, React.ComponentProps<typeof Icon>['name']> = {
    account: 'tab.profile',
    /*
     * 🔴 2026-11-14 看图改的：`subscription` 原来借 `action.share`（分享图标）、
     * `about` 借 `action.more`（省略号）、`appearance` 借齿轮 ——
     * 三个都**没有语义**：
     *   · 分享 ≠ 订阅（一个是把东西给别人，一个是买权益）
     *   · 省略号 ≠ 关于（"⋯" 在 UI 里唯一的意思是"还有更多"）
     *   · 齿轮 ≠ 外观（齿轮是"设置"本身，而这一页就是设置）
     * 图标和标题是这一屏**唯一的分组线索**（标题只有 2–4 个字），
     * 借一个不相关的字形，用户就少了半条线索。
     */
    subscription: 'action.subscription',
    data: 'action.sync',
    notifications: 'task.reminder',
    appearance: 'action.display',
    features: 'tab.focus',
    about: 'action.info',
  };

  const sectionRow = (key: SettingsSectionKey): SettingsRowModel => ({
    kind: 'action',
    discloses: true,
    testID: `settings-section-${key}`,
    label: sectionLabels[key],
    leading: <Icon name={sectionIcons[key]} size="sm" color={tokens['color.foreground-muted']} />,
    onPress: () => openSection(key),
  });

  const handleRequestClose = useCallback((): boolean => {
    const current = sectionRef.current;
    if (current !== undefined) {
      if (enteredThroughDirectory.current) {
        enteredThroughDirectory.current = false;
        sectionRef.current = undefined;
        setSection(undefined);
        return true;
      }
    }
    closeParent();
    return true;
  }, [closeParent]);
  // Keep the existing SettingsScreen close contract as the Modal callback. The
  // wrapper adds the directory -> section back step without changing the
  // outer ProfileScreen ownership of the sheet.
  const onClose = handleRequestClose;

  useEffect(() => {
    if (!visible) return undefined;
    navigation.setBackHandler(handleRequestClose);
    return () => navigation.setBackHandler(null);
  }, [handleRequestClose, navigation, visible]);

  const renderPrivacy = (): React.JSX.Element => (
    <Stack gap="tight" testID="privacy-consent-section">
      <SectionHeader title={t('common.privacy.settings.title')} />
      <Card>
        <Stack>
          <Text variant="row-title">
            {t(consentStateKey)}
          </Text>
          {consentRecord === null ? null : (
            <Text variant="caption" tone="subtle">
              {t('common.privacy.settings.decidedAt', {
                time: formatPrivacyDecisionTime(consentRecord.decidedAt),
              })}
            </Text>
          )}
          {consentRecord?.decision !== 'accepted' ? (
            <Button
              label={t('common.privacy.settings.chooseAgain')}
              onPress={chooseAgain}
              tone="primary"
              style={styles.alignStart}
            />
          ) : (
            <Button
              label={t('common.privacy.settings.revoke')}
              onPress={revokeConsent}
              tone="secondary"
              style={styles.alignStart}
            />
          )}
        </Stack>
      </Card>
      <SettingsSection variant="card" testID="privacy-telemetry" rows={[
        {
          kind: 'toggle', testID: 'privacy-telemetry-toggle', label: t('common.privacy.usage'),
          checked: usage, onToggle: () => {
            setTelemetryEnabled(!usage, telemetryStorage);
            setUsage(isTelemetryEnabled(telemetryStorage));
          },
        },
        {
          kind: 'toggle', testID: 'privacy-diagnostics-toggle', label: t('common.privacy.diagnostics'),
          checked: diagnostics, onToggle: () => {
            setDiagnosticsEnabled(!diagnostics, telemetryStorage);
            setDiagnostics(isDiagnosticsEnabled(telemetryStorage));
          },
        },
      ]} />
      {consentNotPersisted ? (
        <Text variant="caption" tone="warning">
          {t('common.privacy.consent.notPersisted')}
        </Text>
      ) : null}
    </Stack>
  );

  const renderSyncConfiguration = (): React.JSX.Element => (
    <>
      <SectionHeader title={t('mobile.profile.section.sync')} />
      <Card>
        {advancedSync ? (
          <View ref={syncFormRef} style={styles.gap4}>
            <Stack>
              <Text variant="row-title">{t('mobile.profile.sync.advancedTitle')}</Text>
              <Text variant="caption" tone="subtle">
                {t('mobile.profile.sync.advancedHint')}
              </Text>
            </Stack>
            <TextField
              label={t('mobile.profile.serverUrl.label')}
              value={form.serverUrl}
              onChangeText={form.setServerUrl}
              placeholder={DEFAULT_SERVER_URL}
              keyboard="url"
              hint={t('mobile.profile.serverUrl.hint')}
            />
            {/*
              🔴 这两句**故意看得见**，不躲进「?」：它们不是"设置项的说明"，而是
              **当前配置的危险后果**（令牌会明文过网、可能被截获）。这类是"反馈/告警"，
              门禁的例外通道就是它（`role` 声明成 alert，读屏器也会念）。
              ⚠️ 谁想把它改回普通正文行之前先想清楚：这一点是**安全**信息，
              藏起来的代价是用户不知道自己在明文上。
            */}
            {form.transport === 'plaintext' ? (
              <Text variant="caption" tone="warning">{t('mobile.profile.transport.plaintext')}</Text> // settings-prose-ok: 明文传输的安全告警，藏起来比看得见危险
            ) : null}
            {form.transport === 'plaintext-local' ? (
              <Text variant="caption" tone="warning">{t('mobile.profile.transport.plaintextLocal')}</Text> // settings-prose-ok: 同上，明文的安全告警
            ) : null}
            <TextField
              label={t('mobile.profile.token.label')}
              value={form.token}
              onChangeText={form.setToken}
              placeholder={t('mobile.profile.token.placeholder')}
            />
            <TextField
              label={t('mobile.profile.password.label')}
              value={form.password}
              onChangeText={form.setPassword}
              secure
              hint={t('mobile.profile.password.hint')}
            />
            {onOpenAuth !== undefined && accountHasCredential !== true ? (
              <Button
                label={t('mobile.profile.account.signIn')}
                tone="primary"
                onPress={() => onOpenAuth(true)}
                style={{ alignSelf: 'flex-start' }}
              />
            ) : null}
            <Button
              label={t('mobile.profile.sync.advancedClose')}
              tone="ghost"
              onPress={() => {
                onUseOfficialSync?.();
                form.setServerUrl(DEFAULT_SERVER_URL);
                setAdvancedSync(false);
              }}
              style={{ alignSelf: 'flex-start' }}
            />
          </View>
        ) : (
          <Stack>
            <Text variant="row-title">{t('mobile.profile.sync.officialTitle')}</Text>
            <Text variant="caption" tone="subtle">
              {t('mobile.profile.sync.officialHint')}
            </Text>
            {onOpenAuth !== undefined && accountHasCredential !== true ? (
              <Button
                label={t('mobile.profile.account.signIn')}
                tone="primary"
                onPress={() => onOpenAuth()}
                style={{ alignSelf: 'flex-start' }}
              />
            ) : null}
            <Button
              label={t('mobile.profile.sync.advancedOpen')}
              tone="ghost"
              onPress={() => setAdvancedSync(true)}
              style={{ alignSelf: 'flex-start' }}
            />
          </Stack>
        )}
      </Card>
    </>
  );

  const syncStatusVisible = form.configured || advancedSync;
  const renderSync = (): React.JSX.Element => (
    <>
      {syncStatusVisible ? syncStatus : renderSyncConfiguration()}
      {syncStatusVisible ? renderPrivacy() : null}
      {syncStatusVisible ? renderSyncConfiguration() : renderPrivacy()}
    </>
  );

  /**
   * G4 提醒与通知。
   *
   * 🔴 从原来的「常规」里拆出来：那一组是 5 种东西（系统授权 / 小组件 / 语言 / 反馈 / 备案号）
   * 4 种频率混在一个桶里。现在这一组只回答一个问题：**"我的提醒会不会响、小组件怎么加"**。
   *
   * ⚠️ `ReminderDeliverySection` 放在**最上面**：这一屏其他内容都与"提醒为什么不响"
   * 无关，而被拒之后能做的只有这一件事。
   */
  const renderNotifications = (): React.JSX.Element => (
    <>
      <ReminderDeliverySection />
      {/*
        🔴 2026-11-14：`&& widgetRows.some(shouldRenderSettingsRow)`。
        
        这一组瘦身之后只剩**一个开关**（其余都进了组标题的「?」）。那个开关在
        `hideTitles === null`（还没从原生读到）时会被 `shouldRenderSettingsRow`
        过滤掉 —— 截图里因此出现了一张**空白卡片**：有组标题、有问号、里面什么都没有。
        
        ⚠️ 不能改 `shouldRenderSettingsRow` 让它渲染灰开关 ——
        `settings-model.spec.ts` 钉着「灰着的开关比没有更坏」，那条是对的
        （灰开关会让人以为"功能存在但暂时坏了"，而真相是"这台设备没有"）。
        
        正确的修在**调用点**：过滤后一行都不剩，就不画这张卡（连组标题）。
      */}
      {shouldShowWidgetJourney(widgetBridgeAvailable) && widgetRows.some(shouldRenderSettingsRow) ? (
        <>
          {/*
            🔴 2026-11-14：与上面那一组一致，组标题移到卡片**外**。
            同一屏两组必须同一个位置 —— 上一组（提醒送达）这一轮刚挪出来，
            这一组如果留在卡片内，那一屏就有两种组标题位置。
          */}
          <SectionHeader
            title={t('mobile.widgetJourney.sectionTitle')}
            tip={
              <SettingsInfoTip
                text={[
                  t('mobile.widgetJourney.intro'),
                  WIDGET_CARD_KEYS.map((key) => t(key)).join(' · '),
                  `${t('mobile.widgetJourney.howTo')}：${WIDGET_ADD_STEPS.map(
                    (key, index) => `${String(index + 1)}. ${t(key)}`,
                  ).join(' ')}`,
                  t('mobile.widgetJourney.cannotAutoAdd'),
                  t('mobile.widgetJourney.openOnce'),
                ].join('\n')}
                label={t('mobile.widgetJourney.sectionTitle')}
              />
            }
          />
          <SettingsSection
            variant="card"
            testID="widget-journey"
            rows={widgetRows}
          />
        </>
      ) : null}
    </>
  );

  /** G5 外观与语言：统一卡片外 SectionHeader + 无废话 ChoiceRows。 */
  const renderAppearance = (): React.JSX.Element => (
    <>
      <SectionHeader title={t('mobile.profile.section.appearance')} />
      <SettingsSection variant="card" testID="settings-theme">
        <ChoiceRows
          value={scheme}
          onChange={setScheme}
          options={[
            { key: 'system', label: t('mobile.profile.theme.system') },
            { key: 'light', label: t('mobile.profile.theme.light') },
            { key: 'dark', label: t('mobile.profile.theme.dark') },
          ]}
          testID="settings-theme-choice"
        />
      </SettingsSection>
      <AppearanceSettings />
      <SectionHeader title={t('mobile.profile.section.language')} />
      <SettingsSection variant="card" testID="profile-language">
        <ChoiceRows
          value={locale}
          onChange={setLocale}
          options={LOCALES.map((code) => ({
            key: code,
            label: code === 'zh-CN' ? t('common.lang.zh') : t('common.lang.en'),
          }))}
          testID="profile-language-choice"
        />
      </SettingsSection>
    </>
  );

  /** G7 关于与帮助：反馈、运营者与备案号。 */
  const renderAbout = (): React.JSX.Element => (
    <>
      <SettingsSection
        variant="card"
        testID="settings-version"
        rows={[{
          kind: 'action',
          testID: 'settings-check-update',
          label: t(updateState === 'checking' ? 'common.update.checking' : 'common.update.check'),
          hint: updateState === 'failed' ? t('common.update.failed')
            : `heyta ${nativeVersion || HEYTA_APP_VERSION}${updateState === 'current' ? ' · ' + t('common.update.current') : ''}`,
          onPress: () => { if (updateState !== 'checking') void checkVersion(); },
        }]}
      />
      <SectionHeader title={t('mobile.settings.feedback.section')} />
      <SettingsSection
        variant="card"
        testID="settings-feedback"
        rows={
          [
            {
              kind: 'action',
              discloses: true,
              testID: 'settings-entry-feedback',
              label: t('common.feedback.label'),
              hint: t('common.feedback.hint'),
              leading: <Icon name="action.send" size="sm" color={tokens['color.foreground-muted']} />,
              onPress: openFeedbackMail,
            },
            ...(feedbackFailed
              ? [
                  {
                    kind: 'note' as const,
                    testID: 'settings-feedback-failed',
                    text: t('mobile.settings.feedback.failed', { email: OPERATOR.contactEmail }),
                    tone: 'warning' as const,
                    role: 'alert' as const,
                  },
                ]
              : []),
            ...(isOfficialHostedInstance(readSyncConfig()?.serverUrl ?? '')
              ? [
                  {
                    kind: 'note' as const,
                    testID: 'settings-operator',
                    text: operatorFilingLine(OPERATOR),
                  },
                ]
              : []),
          ] as readonly SettingsRowModel[]
        }
      />
    </>
  );

  const renderSecurity = (): React.JSX.Element => (
    <>
      {accountHasCredential && securityActions !== undefined && securityActions.length > 0 ? (
        <>
          <SectionHeader title={t('mobile.security.trigger')} />
          <SettingsSection
            variant="card"
            testID="settings-security-actions"
            rows={securityActions}
          />
        </>
      ) : null}
      <VaultSettingsSection onVaultCleanupPending={onVaultCleanupPending} />
      {vaultCleanupPending && onRetryVaultCleanup !== undefined ? (
        <Card>
          <Stack>
            <Text variant="caption" tone="danger">
              {t('mobile.vault.logoutCleanupFailed')}
            </Text>
            <Button label={t('mobile.vault.retryCleanup')} onPress={onRetryVaultCleanup} tone="ghost" />
          </Stack>
        </Card>
      ) : null}
      {libraryErasePending && onRetryLibraryErase !== undefined ? (
        <View testID="library-erase-pending">
          <Card>
            <Stack>
              <Text variant="caption" tone="danger">
                {t('mobile.libraryErase.failed')}
              </Text>
              <Button
                label={libraryEraseRetrying ? t('mobile.libraryErase.retrying') : t('mobile.libraryErase.retry')}
                onPress={onRetryLibraryErase}
                tone="ghost"
                disabled={libraryEraseRetrying}
                loading={libraryEraseRetrying}
              />
            </Stack>
          </Card>
        </View>
      ) : null}
      {widgetCleanupPending && onRetryWidgetCleanup !== undefined ? (
        <View testID="widget-cleanup-pending">
          <Card>
            <Stack>
              <Text variant="caption" tone="danger">
                {t('mobile.widgetCleanup.failed')}
              </Text>
              <Button
                label={widgetCleanupRetrying ? t('mobile.widgetCleanup.retrying') : t('mobile.widgetCleanup.retry')}
                onPress={onRetryWidgetCleanup}
                tone="ghost"
                disabled={widgetCleanupRetrying}
                loading={widgetCleanupRetrying}
              />
            </Stack>
          </Card>
        </View>
      ) : null}
      <Card>
        <Button
          label={t('mobile.profile.clearCredentials')}
          onPress={onClearCredentials}
          tone="ghost"
          style={styles.alignStart}
        />
      </Card>
    </>
  );

  const renderSection = (): React.JSX.Element => {
    switch (section) {
      case 'account':
        return (
          <>
            {profileEditor}
            {onOpenAuth !== undefined ? (
              <SettingsSection
                variant="card"
                rows={[
                  {
                    kind: 'action',
                    discloses: true,
                    testID: 'settings-account-switch',
                    label: accountHasCredential ? t('mobile.profile.account.switchAccount') : t('mobile.profile.account.signIn'),
                    leading: <Icon name="tab.profile" size="sm" color={tokens['color.foreground-muted']} />,
                    onPress: () => onOpenAuth(),
                  },
                ]}
              />
            ) : null}
            {renderSecurity()}
          </>
        );
      case 'subscription':
        return <SubscriptionSection />;
      /* G3 数据与同步：同步状态/凭据/保险库/导入导出/回收站，同一个意图。 */
      case 'data':
        return (
          <>
            {renderSync()}
            {/*
              🔴 2026-11-14 补组标题。这一页三组、上面两组都有 `SectionHeader`
              （「同步」「隐私同意」），唯独第三组没有 —— 一屏三组两组带名，
              读起来像漏了一个。而且这三行（回收站 / 已放弃 / 备份与迁移）
              与上面的"同步""隐私同意"确实是不同类别，需要名字。
            */}
            <SectionHeader title={t('mobile.settings.dataActions.title')} />
            <SettingsSection
              variant="card"
              testID="settings-data-actions"
              rows={dataActions ?? []}
            />
          </>
        );
      /* G4 提醒与通知：系统授权、提醒默认、小组件（含"怎么加"的旅程）。 */
      case 'notifications':
        return renderNotifications();
      /* G5 外观与语言。 */
      case 'appearance':
        return renderAppearance();
      /* G6 功能与 AI。 */
      case 'features':
        return <AiSettingsSection />;
      /* G7 关于与帮助：反馈、备案号、法务、版本。 */
      case 'about':
        return renderAbout();
      case undefined:
        return (
          <>
            <SettingsSection
              variant="card"
              testID="settings-directory"
              rows={[sectionRow('account'), sectionRow('subscription')]}
            />
            <SettingsSection
              variant="card"
              testID="settings-directory-app"
              rows={[sectionRow('appearance'), sectionRow('notifications')]}
            />
            <SettingsSection
              variant="card"
              testID="settings-directory-services"
              rows={[sectionRow('data'), sectionRow('features')]}
            />
            <SettingsSection variant="card" testID="settings-directory-help" rows={[sectionRow('about')]} />
          </>
        );
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      accessibilityViewIsModal
      testID="settings-sheet"
    >
      <View
        style={[styles.sheetRoot, { paddingTop: insets.top }]}
      >
        <View
          style={styles.appBar}
        >
          <IconButton
            icon={section === undefined ? 'action.close' : 'action.back'}
            label={section === undefined ? t('mobile.settings.close') : t('mobile.growth.back')}
            color={tokens['color.foreground-muted']}
            onPress={handleRequestClose}
          />
          <View style={styles.flex1}>
            <Text variant="headline" numberOfLines={1}>
              {section === undefined ? t('mobile.profile.entry.settings') : sectionLabels[section]}
            </Text>
          </View>
          {section === undefined ? null : (
            <IconButton icon="action.close" label={t('mobile.settings.close')} onPress={closeParent} />
          )}
        </View>

        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex1}>
          <ScrollView
            ref={sheetScrollRef}
            key={section ?? 'directory'}
            style={styles.flex1}
            keyboardShouldPersistTaps="handled"
            onScroll={(event) => {
              sheetOffsetRef.current = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
            contentContainerStyle={{
              padding: tokens['screen.gutter'],
              gap: tokens['space.4'],
              paddingBottom: tokens['screen.gutter'] + insets.bottom,
            }}
          >
            {renderSection()}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
