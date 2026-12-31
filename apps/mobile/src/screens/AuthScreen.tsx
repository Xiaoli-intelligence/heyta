/**
 * 注册 / 登录面板（移动端壳）
 * ==========================
 *
 * ## 🔴 2026-10-26：这张表单不再由本文件手写
 *
 * 产品负责人的原话：**「手机上的注册登录页面非常的混乱」「这个布局到手机上就废掉了」**。
 * 根因不是"样式没调好"，而是**同一张表单被写了两遍**：
 *
 *   · Web 用 `@heyta/ui` 的 `AuthForm`（四端共用的那一份），外面套
 *     `AuthPanel` + `AuthPlanScene` + `auth-dialog.css`：一栏字段、一个主按钮、
 *     次级路径折叠、有入场动效；
 *   · 移动端这一屏**自己又写了一张**（1088 行）：六个动作平铺、主按钮夹在正文中段、
 *     模式切换藏在按钮下面一行小字、`Animated` 在整个文件里出现 **0 次**。
 *
 * 于是 Web 的布局与动效**从来没有到过手机**。这一轮把移动端改成用**同一份**
 * `AuthForm`，本文件只剩「宿主的那一半」（Web 的 `AuthPanel` 也是这一半）：
 *
 *   - 端点、请求体、失败归类 → `@heyta/app-host` 的 `hosted-auth.ts`；
 *   - 字段、显隐、`autocomplete`、本地校验与错误落点、「其他登录方式」的折叠 →
 *     `@heyta/ui` 的 `AuthForm`（**共享层唯一一份**）；
 *   - 失败原因 → 句子（连同句子里要填的数字）→ `@heyta/ui` 的 `authFailureMessage`；
 *   - 本文件只做：**把状态机翻成 `status` / `busy`**、**把动作接到 app-host**、
 *     以及三件共享表单不管的事（见下）。
 *
 * ## 共享表单不管、只能留在壳里的三件事
 *
 *   1. 登录后绑定当前会话并同步。加密账号由同步层检查设备密钥，必要时在加密设置中解锁。
 *   2. **统一身份（中央 OIDC）的设备配对**：浏览器里完成登录、本机轮询领取令牌。
 *      Web 那一侧走的是同源 POST，壳内宿主的 origin 不同 ⇒ 只能走 device handoff。
 *   3. **条款正文的读取**：官方文本在应用内可读（`LegalDocumentSheet`），
 *      自托管文本只能由那台服务端自己发布，交系统浏览器打开。
 *
 * ## 🔴 四条不许违反的口径（与重排前一致，判据已迁到新文件）
 *
 *   1. **中性文案**（规范 §2-A2）：注册可能是"假成功"（邮箱已属已验证账号时，
 *      服务端**故意**回成功而不写凭据）。所以这里**不出现**"账号已创建"这类断言。
 *   2. **同意项由用户自己勾**（规范 §2-A4）：`AuthForm` 未勾时**不发注册请求**，
 *      并且明说为什么 —— 本壳在 `onRegister` 里再兜一次同样的闸（两道闸不嫌多：
 *      漏了的那一道不会报错，只会让一次枚举尝试出门）。
 *   3. **通行密钥不支持时要说出来**（规范 §3.2 ②a）：这台设备今天没有 WebAuthn
 *      实现（见 `src/auth/passkey-host.ts`），但按钮**不禁用** —— 禁用了却不说，
 *      用户只会以为界面坏了。
 *   4. 登录密码仅供认证，绝不写入同步配置。
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  beginPasskeyLogin,
  beginPasskeyRegistration,
  completePasskeyLogin,
  completePasskeyRegistration,
  loginWithEmailPassword,
  requestEmailPasswordRegistrationCode,
  verifyEmailPasswordRegistrationCode,
  resendEmailPasswordRegistrationCode,
  requestMagicLink,
  requestPasskeyRecovery,
  requestPasswordReset,
  OFFICIAL_SITE_ORIGIN,
  resolveLegalLinks,
  verifyEmailAddress,
  verifyMagicLink,
  type HostedAuthFailure,
  type HostedAuthFailureReason,
  type HostedAuthSession,
  type HostedPasskeyCredential,
} from '@heyta/app-host';
import { legalDocumentById, legalDocumentPresentation } from '@heyta/legal';
import { useI18n, type MessageKey, type MessageVars } from '@heyta/i18n';

import { Icon } from '../ui/icons';
import { useTheme, useTokens } from '../theme';
import { syncNow } from '../sync/store';
import {
  AuthForm,
  AUTH_TERMS_REQUIRED_KEY,
  SIGN_IN_PASSWORD_LABEL_KEY,
  authFailureMessage,
  LegalDocumentSheet,
  TopBar,
  type AuthFormLabels,
  type AuthFormStatus,
} from '@heyta/ui';
import { describePasskeyError, resolvePasskeyProvider } from '../auth/passkey-host';
import { redeemPastedAuthToken } from '../auth/paste';
import { saveAuthSession } from '../auth/session';
import { acceptNetworkConsent, requireNetworkConsent } from '../privacy/consent-ui';

/** 正在跑的那件事。只为了在按钮上画菊花 + 让"哪一步在忙"可读。 */
type AuthAction =
  | 'password-login'
  | 'password-register'
  | 'registration-code'
  | 'forgot-password'
  | 'magic-login'
  | 'recovery'
  | 'passkey-login'
  | 'passkey-register'
  | 'verify';
type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; action: AuthAction }
  /** 中性提示：注册/登录链接已发出、邮箱已验证。**不是成功断言**。 */
  | { kind: 'notice'; key: MessageKey }
  /**
   * 失败。`vars` 只为策略那几条存在（「至少要 {min} 个字符」不填数字
   * 就等于把 `{min}` 印在界面上）。
   */
  | { kind: 'failed'; key: MessageKey; vars?: MessageVars }
  | {
      kind: 'registration-code';
      challengeId: string;
      email: string;
      expiresAt: number;
      resendAvailableAt: number;
    };

/**
 * 每个动作各有一句"正在…"。
 *
 * 🔴 **不是一句通用的"正在处理"**：口令登录要跑 Argon2id（比其它动作慢一个量级），
 * 说成"正在登录"会让人以为卡死，于是去点第二次。
 * ⚠️ 用 `Record<AuthAction, …>` 而不是 `Partial`：**新增动作却忘了配句子**
 * 会在编译期红 —— 那正是"界面对着一个进行中的请求说不出话"的形状。
 */
const BUSY_MESSAGE_KEY: Record<AuthAction, MessageKey> = {
  'password-login': 'common.auth.busy.signIn',
  'password-register': 'common.auth.busy.register',
  'registration-code': 'common.auth.busy.verify',
  'forgot-password': 'common.auth.busy.forgot',
  'magic-login': 'common.auth.busy.link',
  recovery: 'common.auth.busy.recovery',
  'passkey-login': 'web.auth.passkey.waiting',
  'passkey-register': 'web.auth.passkey.waiting',
  verify: 'common.auth.busy.verify',
};

/**
 * 注册"成功之后说哪一句"的**唯一**判点。
 *
 * 🔴 服务端亲口说那封信没发出去（`emailDelivered: false`）时，"去查收邮件"
 * 是一句谎话，而这个屏幕上它唯一的出口 —— 用户会一直等一封永远不会来的信。
 * ⚠️ 缺省**不是** false：发信成功、连的是没有这个字段的老服务端、以及
 * `REQUIRE_EMAIL_VERIFICATION=false` 的自托管服务器（当场激活、压根不需要信）
 * 三种情况都说的是原来那句。
 */
type RegisterNoticeSource = { emailDelivered?: boolean };

/**
 * ⚠️ 判据是「明确为 false」而不是「有值就说没发」：`undefined`（老服务端 / 无需验证的
 * 自托管）必须说原来那句，`true` 更是。把 `undefined` 当 false 会让每个自托管用户
 * 都看到「邮件没发出去」。
 */
const registerNoticeKey = (result: RegisterNoticeSource): MessageKey =>
  result.emailDelivered === false ? 'mobile.auth.sent.mailNotSent' : 'mobile.auth.sent.register';

export interface SavedAuthSession {
  serverUrl: string;
  token: string;
  password: string;
  email: string;
  accountId: string;
}

export interface AuthScreenProps {
  onBack: () => void;
  /** 同步设置里的服务端地址 —— 认证与同步**必须**指向同一个服务端。 */
  initialServerUrl: string;
  /** 只有从设置 → 同步显式打开自托管路径时才允许编辑服务端地址与粘贴令牌。 */
  allowServerSelection?: boolean;
  /** 会话已经写进活配置、同步已经触发。宿主据此离开本屏。 */
  onSignedIn: (saved: SavedAuthSession) => void;
  /**
   * 把这一屏**就地展开**在宿主页面里（2026-10-26）。
   *
   * 🔴 产品负责人的原话：**「为什么我们现在的注册、登录竟然分为好几个页面？这太离谱了」**。
   *    原来点「注册 / 登录」是**整屏替换**成另一个页面 —— 一次登录被拆成
   *    「欢迎页 → 认证页 → 验证码」三屏。现在欢迎页把这一块**原地展开**：
   *    主视觉留在上面，表单在它下面长出来，退出去也只是收起来。
   *
   * ⚠️ 这一档不自己滚动、不吃安全区、不占满屏 —— 那三件事归宿主。
   *    它还保留一句：**它是同一个组件**。就地展开不等于"再抄一份欢迎页版本"。
   */
  embedded?: boolean;
}

export function AuthScreen({
  onBack,
  initialServerUrl,
  allowServerSelection = false,
  onSignedIn,
  embedded = false,
}: AuthScreenProps): React.JSX.Element {
  const { t, locale } = useI18n();
  const tokens = useTokens();
  const { reducedMotion, native } = useTheme();
  const insets = useSafeAreaInsets();

  /**
   * 复用的布局形状（不是"样式抽象"，是**同一件事的第二处**）。
   *
   * 「已登录」「统一身份」两张卡里的字段栈、条款行各出现一次：
   * 写成两段内联对象就是两份可以各自漂的间距。而 `check:l4` 把
   * `style={{` 的**行数**当棘轮（只减不增）—— 收进具名对象同时满足两边。
   */
  const layout = {
    root: { flex: 1, backgroundColor: tokens['color.background'], paddingTop: insets.top },
    fill: { flex: 1 },
    /** 顶栏返回的触控区（44）。用命名对象而非内联，`check:l4` 不增计数。 */
    backBtn: {
      minWidth: tokens['touch-target.min'],
      minHeight: tokens['touch-target.min'],
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
    },
    rowCenter: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: tokens['space.2'] },
    rowLegal: { flexDirection: 'row' as const, gap: tokens['space.4'] },
  };
  const [serverUrl, setServerUrl] = useState(initialServerUrl);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [openLegalDocument, setOpenLegalDocument] = useState<string | null>(null);
  const authGeneration = useRef(0);
  const scrollRef = useRef<ScrollView | null>(null);

  const busy = phase.kind === 'busy';
  const action = phase.kind === 'busy' ? phase.action : undefined;
  const termsLabel = t('mobile.auth.terms.label');

  /** 这台设备有没有通行密钥实现。没有时**如实说**，而不是把按钮藏起来。 */
  const passkeyProvider = resolvePasskeyProvider();

  /**
   * 勾选框旁边两条条款链接的地址。分流规则在 `@heyta/app-host` 的 `legal-links.ts`
   * ——「哪份文本适用于这台服务端」是协议知识，四个壳各写一遍必然漂移（AGENTS §3.5）。
   */
  const legalLinks = resolveLegalLinks(serverUrl, locale);
  const officialLegalLinks =
    legalLinks !== null && legalLinks.terms.startsWith(`${OFFICIAL_SITE_ORIGIN}/`);
  const options = { baseUrl: serverUrl, locale };

  /**
   * ── 入场与状态切换的动效 ────────────────────────────────────────────────
   *
   * 重排前这一屏**一点动效都没有**：状态从「填表」跳到「已登录」是整块瞬变。
   * 这里只做一件事：内容淡入 + 轻微上浮，**只发生一次**。
   * 没有循环、没有呼吸、没有注意力钩子（Web 那侧的 `ht-sheet-auth-in` 同一口径）。
   *
   * 🔴 `reducedMotion` 时**一帧都不动**（直接钉到进度 1），不是"动画跑快一点"：
   * 系统设置里关掉动效的人，看到的应该是最终状态。
   * ⚠️ 依赖列里是**数字**而不是整个 `tokens` 对象：主题一变 `tokens` 引用就换，
   * 那样用户切一次系统配色，整屏会重新淡入一遍。
   */
  const entryDuration = tokens['duration.normal'];
  const entry = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reducedMotion) {
      entry.setValue(1);
      return;
    }
    // 🔴 曲线走 token，和 `StateIllustration` 同一条取法（`native.easing(key)`），
    // 不再硬编码 `Easing.out(Easing.cubic)`。
    //
    // 选 `ease.enter`（`cubic-bezier(0, 0, 0.2, 1)`，token 里标着"ease-out：进入"）：
    // 这一格是**进入**语义 —— 内容从 `opacity 0` 淡入、同时从 `space.3` 上浮到 0，
    // 只发生一次、终点恒为进度 1（上面那段注释已钉住"没有循环、没有呼吸"）。
    // 形状上也最贴合原来的 `Easing.out(Easing.cubic)`：两者都是"起步快、收尾慢"的
    // ease-out 族，换成 `ease.exit`（`cubic-bezier(0.4, 0, 1, 1)`，ease-in）会变成
    // "起步慢、收尾急"，与"内容进场"的读感相反。
    const easing = native.easing('ease.enter');
    Animated.timing(entry, {
      toValue: 1,
      duration: entryDuration,
      // 回退到 `Easing.linear` 而不是再写一条内置曲线（与 `SwipeReveal` /
      // `StateIllustration` 同一条）：解析不出来说明 token 被改成了 RN 不认的形状，
      // 那是**配置缺陷**，此时最该做的是别掩盖它。这一格位移只有 `space.3`、
      // 时长 `duration.normal` 又短，线性并不突兀。
      easing: easing === null ? Easing.linear : Easing.bezier(...easing),
      useNativeDriver: true,
    }).start();
  }, [entry, entryDuration, native, reducedMotion]);

  const entryStyle = {
    opacity: entry,
    transform: [
      { translateY: entry.interpolate({ inputRange: [0, 1], outputRange: [tokens['space.3'], 0] }) },
    ],
  };

  /**
   * 失败时把正文滚回顶部。
   *
   * 🔴 这是结构问题不是美化：失败句渲染在表单顶部，而人在屏幕下方按按钮。
   * 不滚的话，用户看到的是"点了没反应"。
   * ⚠️ 只有失败才滚：中性提示（"邮件已发出"）不抢滚动位置。
   */
  const failedKey = phase.kind === 'failed' ? phase.key : undefined;
  useEffect(() => {
    if (failedKey === undefined) return;
    scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
  }, [failedKey, reducedMotion]);


  /** 切换服务端必须丢掉刚拿到的会话，避免把旧 token 绑定到新地址。 */
  const updateServerUrl = (next: string): void => {
    if (serverUrl.trim() !== next.trim()) {
      authGeneration.current += 1;
      setPhase({ kind: 'idle' });
      setTermsAccepted(false);
    }
    setServerUrl(next);
  };

  useEffect(() => () => {
    authGeneration.current += 1;
  }, []);

  const beginAuthAction = (): number => {
    authGeneration.current += 1;
    return authGeneration.current;
  };

  const isCurrentAuthAction = (generation: number): boolean => generation === authGeneration.current;

  const enterSession = (session: HostedAuthSession): void => {
    // 不沿用旧账号或自托管配置中的口令。已加密账号由宿主按账号和服务端查找设备密钥。
    const saved = saveAuthSession({
      serverUrl: serverUrl.trim(),
      token: session.token,
      password: '',
      email: session.user.email,
      accountId: String(session.user.id),
    });
    void syncNow();
    onSignedIn({ ...saved, email: session.user.email, accountId: String(session.user.id) });
  };

  const fail = (reason: HostedAuthFailureReason): void => {
    const message = authFailureMessage({ reason });
    failWithKey(message.key, message.vars);
  };

  /**
   * 直接在界面上说一句话，**不走** `HostedAuthFailureReason`。
   *
   * 🔴 只有"未勾同意项"用它，而且这是**刻意的**：那个原因集合是**协议**的
   * 失败集合（服务端会怎么回答），而"你没勾同意项"是**本地**的输入问题 ——
   * 它甚至没发出请求。
   */
  const failWithKey = (key: MessageKey, vars?: MessageVars): void => {
    setPhase(vars === undefined ? { kind: 'failed', key } : { kind: 'failed', key, vars });
  };

  const failFrom = (failure: HostedAuthFailure): void => {
    const message = authFailureMessage(failure);
    failWithKey(message.key, message.vars);
  };

  /** 打开一条外部链接。失败必须看得见 —— 静默什么都不发生会让人以为界面卡住。 */
  const openLegalLink = (href: string): void => {
    Linking.openURL(href).catch(() => {
      failWithKey('mobile.auth.link.unopenable');
    });
  };

  /** 官方文本在应用内可读；自托管文本只能由自托管运营者发布，交给浏览器打开。 */
  const openLegalDocumentOrLink = (kind: 'terms' | 'privacy'): void => {
    if (officialLegalLinks) {
      setOpenLegalDocument(kind);
      return;
    }
    const href = kind === 'terms' ? legalLinks?.terms : legalLinks?.privacy;
    if (href !== undefined) openLegalLink(href);
  };


  /**
   * 登录（邮箱 + 密码）—— 产出会话的三条路之一（另两条是邮件链接与通行密钥）。
   *
   * 🔴 口令**原样**交出去：不 trim / 不改大小写 / 不提前按长度拒绝。
   * 归一化只在服务端一处发生，客户端多算一次就是第二套规则（NIST 禁止组成规则）。
   */
  const login = async (email: string, password: string): Promise<void> => {
    const generation = beginAuthAction();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'password-login' });
    const result = await loginWithEmailPassword(options, { email, password });
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return failFrom(result);
    enterSession(result.session);
  };

  /**
   * 注册（邮箱 + 密码）。
   *
   * 🔴 `AuthForm` 已经保证"未勾同意项不会调到这里"，这里**再兜一次**：
   * 一次漏勾的注册请求会让服务端回 400，但那次**枚举尝试**已经出门了。
   * 勾选同意同时就是"允许本机联网"的明示（规范 §2-A4），所以先记下来再判闸门。
   */
  const register = async (email: string, password: string, accepted: boolean): Promise<void> => {
    if (!accepted) return failWithKey(AUTH_TERMS_REQUIRED_KEY);
    const generation = beginAuthAction();
    acceptNetworkConsent();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'password-register' });
    const result = await requestEmailPasswordRegistrationCode(options, {
      email,
      password,
      termsAccepted: true,
    });
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return failFrom(result);
    if (result.emailDelivered === false) {
      setPhase({ kind: 'notice', key: registerNoticeKey(result) });
      return;
    }
    setPhase({
      kind: 'registration-code',
      challengeId: result.challengeId,
      email,
      expiresAt: result.expiresAt,
      resendAvailableAt: result.resendAvailableAt,
    });
  };

  const verifyRegistrationCode = async (code: string): Promise<void> => {
    if (phase.kind !== 'registration-code') return;
    if (Date.now() >= phase.expiresAt) return;
    const generation = beginAuthAction();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'registration-code' });
    const result = await verifyEmailPasswordRegistrationCode(options, {
      challengeId: phase.challengeId,
      code,
    });
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return failFrom(result);
    enterSession(result.session);
  };

  const resendRegistrationCode = async (): Promise<void> => {
    if (phase.kind !== 'registration-code' || Date.now() < phase.resendAvailableAt) return;
    const challenge = phase;
    const generation = beginAuthAction();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'registration-code' });
    const result = await resendEmailPasswordRegistrationCode(options, challenge.challengeId);
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return failFrom(result);
    setPhase({ kind: 'registration-code', email: challenge.email, ...result });
  };

  const cancelRegistrationCode = (): void => {
    authGeneration.current += 1;
    setPhase({ kind: 'idle' });
  };

  const forgotPassword = async (email: string): Promise<void> => {
    const generation = beginAuthAction();
    if (email.trim() === '') return failWithKey('common.auth.form.emailRequired');
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'forgot-password' });
    const result = await requestPasswordReset(options, email);
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return failFrom(result);
    setPhase({ kind: 'notice', key: 'common.auth.sent.reset' });
  };

  /** 找回通行密钥（`labels.recovery`）。与"忘记密码"是两条不同的邮件，所以是两个入口。 */
  const recoverPasskey = async (email: string): Promise<void> => {
    const generation = beginAuthAction();
    if (email.trim() === '') return failWithKey('common.auth.form.emailRequired');
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'recovery' });
    const result = await requestPasskeyRecovery(options, email);
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return failFrom(result);
    setPhase({ kind: 'notice', key: 'web.auth.sent.recovery' });
  };

  /**
   * 🔴 这里的顺序是**口径**，不是风格：`false` 时**不 `setPhase(busy)`**、不发请求，
   * 面板由 `requireNetworkConsent()` 替用户打开。先进 busy 再判闸门的话，
   * 症状是"菊花转起来、什么都没发"。
   */
  const sendLoginLink = async (email: string): Promise<void> => {
    const generation = beginAuthAction();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'magic-login' });
    const result = await requestMagicLink(options, email);
    if (!isCurrentAuthAction(generation)) return;
    if (!result.ok) return fail(result.reason);
    setPhase({ kind: 'notice', key: 'mobile.auth.sent.login' });
  };

  const passkeyLogin = async (email: string): Promise<void> => {
    const generation = beginAuthAction();
    // 🔴 **先判能力，再发请求。** 反过来的话请求已经出去了，
    //    而 `passkey-unsupported` 的契约是"一个请求都没发"。
    if (passkeyProvider === undefined) return fail('passkey-unsupported');
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'passkey-login' });
    const begun = await beginPasskeyLogin(options, email);
    if (!isCurrentAuthAction(generation)) return;
    if (!begun.ok) return fail(begun.reason);
    let credential: HostedPasskeyCredential;
    try {
      credential = await passkeyProvider.get(begun.options);
      if (!isCurrentAuthAction(generation)) return;
    } catch (error) {
      return fail(describePasskeyError(error));
    }
    const done = await completePasskeyLogin(options, { email, credential });
    if (!isCurrentAuthAction(generation)) return;
    if (!done.ok) return fail(done.reason);
    enterSession(done.session);
  };

  const passkeyRegister = async (email: string, accepted: boolean): Promise<void> => {
    if (!accepted) return failWithKey(AUTH_TERMS_REQUIRED_KEY);
    const generation = beginAuthAction();
    if (passkeyProvider === undefined) return fail('passkey-unsupported');
    acceptNetworkConsent();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'passkey-register' });
    const begun = await beginPasskeyRegistration(options, { email, termsAccepted: true });
    if (!isCurrentAuthAction(generation)) return;
    if (!begun.ok) return fail(begun.reason);
    let credential: HostedPasskeyCredential;
    try {
      credential = await passkeyProvider.create(begun.options);
      if (!isCurrentAuthAction(generation)) return;
    } catch (error) {
      return fail(describePasskeyError(error));
    }
    const done = await completePasskeyRegistration(options, { email, credential });
    if (!isCurrentAuthAction(generation)) return;
    if (!done.ok) return fail(done.reason);
    // 注册**不产出令牌**（规范 §2-A1）—— 说"去登录"，不说"已建好账号"。
    setPhase({ kind: 'notice', key: registerNoticeKey(done) });
  };

  const redeemPasted = async (token: string): Promise<void> => {
    const generation = beginAuthAction();
    if (!requireNetworkConsent()) return;
    setPhase({ kind: 'busy', action: 'verify' });
    const outcome = await redeemPastedAuthToken(
      {
        verifyLoginToken: async (value) => {
          const result = await verifyMagicLink(options, value);
          return result.ok ? { ok: true, session: result.session } : { ok: false, reason: result.reason };
        },
        verifyEmailToken: async (value) => {
          const result = await verifyEmailAddress(options, value);
          return result.ok ? { ok: true } : { ok: false, reason: result.reason };
        },
      },
      token,
    );
    if (!isCurrentAuthAction(generation)) return;

    switch (outcome.kind) {
      case 'session':
        enterSession(outcome.session);
        return;
      case 'email-verified':
        // 验证成功但**没有令牌**（规范 §2-A1）—— 明确说"还要再登录一次"。
        setPhase({ kind: 'notice', key: 'mobile.auth.emailVerified' });
        return;
      case 'failed':
        return fail(outcome.reason);
    }
  };

  /**
   * 状态机 → 一句人话。
   *
   * 🔴 三条口径，缺一条界面就会说谎：
   *   · **`notice` 一律是 `info` 不是 `success`** —— 服务端用中性文案防邮箱枚举，
   *     "信已发出"不等于"你收到了"；
   *   · **只有真的拿到令牌才可能 `success`**（本屏把它换成独立那一档，不走 status）；
   *   · **服务端失败不指 `field`** —— 那类失败没有"哪个框错了"的答案
   *     （邮箱存在性故意不区分）。唯一例外是口令策略不合格：那一格确实错了。
   */
  const formStatus = (): AuthFormStatus | null => {
    if (phase.kind === 'failed') {
      const { key, vars } = phase;
      const isPolicy = key.startsWith('common.auth.policy.');
      return {
        tone: 'error',
        message: vars === undefined ? t(key) : t(key, vars),
        ...(isPolicy ? { field: 'password' as const } : {}),
      };
    }
    if (phase.kind === 'notice') return { tone: 'info', message: t(phase.key) };
    return null;
  };

  const labels: AuthFormLabels & {
    readonly otherWaysToggle: { readonly open: string; readonly close: string };
  } = {
    title: t('mobile.auth.title'),
    titleText: t('mobile.auth.title'),
    /*
      🔴 2026-10-26 产品负责人：「可以去掉绝大多数注册登录相关的说明文字……
      去掉所有说明文字，现在严禁有任何说明文字，除了必要的。」

      所以这里**没有 `subtitle`**：原来那段「用邮箱和密码注册或登录。登录成功后，
      服务器地址、访问令牌与端到端加密口令会自动接上同步。」说的是**这个产品怎么运作**，
      不是"你现在要做什么"—— 它属于文档中心，不属于登录框上方。

      留在这里的每一句都必须回答"现在该做什么 / 刚才发生了什么"：
      字段标签、错误句、验证码已发出、通行密钥不可用（点不动的原因）。
    */
    close: t('mobile.auth.back'),
    email: t('web.auth.email.label'),
    emailPlaceholder: t('web.auth.email.placeholder'),
    continue: t('common.auth.form.continue'),
    accountSummary: (email) => t('common.auth.form.accountSummary', { email }),
    changeEmail: t('common.auth.form.changeEmail'),
    // 🔴 「登录密码」，不是「密码」：另一个秘密是端到端加密口令，
    // 一句话同时指两样东西的界面，会让人以为忘了登录密码也就忘了数据。
    password: t(SIGN_IN_PASSWORD_LABEL_KEY),
    signIn: t('common.auth.form.signIn'),
    signUp: t('web.auth.register'),
    showPassword: t('common.auth.form.showPassword'),
    hidePassword: t('common.auth.form.hidePassword'),
    confirmPassword: t('common.auth.form.confirmPassword'),
    passwordMismatch: t('common.auth.form.passwordMismatch'),
    passwordConfirmationRequired: t('common.auth.form.passwordConfirmationRequired'),
    registrationCode: {
      title: t('web.auth.registrationCode.title'),
      sent: (email) => t('web.auth.registrationCode.sent', { email }),
      label: t('web.auth.registrationCode.label'),
      placeholder: t('web.auth.registrationCode.placeholder'),
      verify: t('web.auth.registrationCode.verify'),
      resend: t('web.auth.registrationCode.resend'),
      resendIn: (seconds) => t('web.auth.registrationCode.resendIn', { seconds }),
      changeEmail: t('web.auth.registrationCode.changeEmail'),
      expired: t('web.auth.registrationCode.expired'),
      codeLength: 6,
    },
    passwordStrength: {
      tooShort: (current, minimum) => t('common.auth.form.passwordStrength.tooShort', { current, min: minimum }),
      tooLong: (current, maximum) => t('common.auth.form.passwordStrength.tooLong', { current, max: maximum }),
      weak: t('common.auth.form.passwordStrength.weak'),
      fair: t('common.auth.form.passwordStrength.fair'),
      strong: t('common.auth.form.passwordStrength.strong'),
    },
    forgotPassword: t('common.auth.form.forgotPassword'),
    switchToRegister: t('common.auth.form.switchToRegister'),
    switchToSignIn: t('common.auth.form.switchToSignIn'),
    otherWays: t('common.auth.form.otherWays'),
    // 🔴 折叠是**信息架构**裁决（`ux-principles.md` §4「配置项默认收起」）：
    // 邮件链接、通行密钥、找回入口都是低频路，不该与主路平铺。
    otherWaysToggle: {
      open: t('common.auth.form.otherWaysOpen'),
      close: t('common.auth.form.otherWaysClose'),
    },
    terms: t('mobile.auth.terms.label'),
    magicLink: t('web.auth.sendLoginLink'),
    recovery: t('web.auth.recovery.request'),
    passkeyRegister: t('web.auth.passkey.register'),
    passkeyLogin: t('web.auth.passkey.login'),
    passkeyUnavailable: t('web.auth.passkey.unavailable'),
    passkeyWaiting: t('web.auth.passkey.waiting'),
    emptyTitle: '',
    emptyBody: '',
    localErrors: {
      baseUrl: t('common.auth.form.serverUrlRequired'),
      email: t('common.auth.form.emailRequired'),
      password: t('common.auth.form.passwordRequired'),
      // 「这一项必须由你自己做出」那半句不许丢：界面不许替他勾，也不许写成走过场。
      terms: (key) => t(key),
    },
    ...(busy && action !== undefined ? { busyText: t(BUSY_MESSAGE_KEY[action]) } : {}),
    // 地址只在这个壳**显式**允许时才出现，而且和粘贴令牌一起收在同一个展开入口里 ——
    // 与 Web 的 `advanced` 分组同一个裁决（两个来源 = 漂移）。
    ...(allowServerSelection
      ? {
          serverUrl: {
            label: t('web.auth.server.label'),
            placeholder: t('web.auth.server.placeholder'),
          },
          paste: {
            label: t('web.auth.paste.label'),
            placeholder: t('web.auth.paste.placeholder'),
            verify: t('web.auth.verify'),
          },
          advancedToggle: {
            open: t('web.auth.advanced.open'),
            close: t('web.auth.advanced.close'),
          },
        }
      : {}),
    ...(legalLinks === null
      ? {}
      : {
          legal: {
            terms: t('common.legal.termsDoc'),
            privacy: t('common.legal.privacyDoc'),
            ...(officialLegalLinks ? {} : { hrefs: legalLinks }),
          },
        }),
  };

  const waitingForPasskey = busy && (action === 'passkey-login' || action === 'passkey-register');

  /**
   * 🔴 键盘避让只在**整屏档**（`embedded === false`，例如从「设置 → 账号」进入）由本文件负责。
   *
   * 内嵌档（欢迎页那个从底部升起的抽屉）明确把滚动/安全区/占屏交给宿主 ——
   * 那一档的键盘避让由 `WelcomeScreen` 量键盘高度后抬升抽屉来做，不在这里重复叠加。
   */
  const panel = (
    <View style={[layout.root, embedded ? { backgroundColor: 'transparent' } : null]}>
      {/*
        内嵌档（欢迎页抽屉）**不自己铺底**：底色由宿主的「玻璃纸」渐变承托；
        否则这里再铺一层实心暖纸，会把宿主那层半透明渐变整个盖掉、玻璃效果消失。
        整屏档（从设置进入）仍是独立页面，铺自己的不透明底。
      */}
      {/*
        整屏档（`!embedded`）：按 Apple HIG *Toolbars/Modality* 给这一屏一条**顶栏**——
        返回在 leading、标题为当前任务名。返回只在这里出现（不再在正文底部重复一条"返回"）。
        内嵌档（欢迎页抽屉）由宿主负责顶栏与关闭，故不画。
      */}
      {!embedded && (
        <TopBar
          title={t('mobile.auth.title')}
          leading={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('mobile.auth.back')}
              onPress={onBack}
              testID="mobile-central-auth-back"
              style={layout.backBtn}
            >
              <Icon name="action.back" size="md" color={tokens['color.foreground']} />
            </Pressable>
          }
        />
      )}
      <ScrollView
        ref={scrollRef}
        // 🔴 内嵌档不自己滚：宿主那一层已经在滚，两层都能滚的话，
        //    手指在表单上滑会滑里层，滑到底也不继续 —— 用户以为页面卡住了。
        scrollEnabled={!embedded}
        style={embedded ? undefined : layout.fill}
        contentContainerStyle={{
          paddingHorizontal: embedded ? 0 : tokens['screen.gutter'],
          paddingTop: embedded ? 0 : tokens['space.4'],
          paddingBottom: embedded ? 0 : insets.bottom + tokens['space.6'],
        }}
        keyboardShouldPersistTaps="handled"
      >
        <Animated.View style={[{ gap: tokens['space.4'] }, entryStyle]}>
          <AuthForm
            labels={labels}
            onClose={onBack}
            platform="mobile"
            hideHeader={!embedded}
            status={formStatus()}
            busy={busy}
            passkeyAvailable={passkeyProvider !== undefined}
            waitingForPasskey={waitingForPasskey}
            onSignIn={({ email, password }) => { void login(email, password); }}
            onRegister={({ email, password, termsAccepted: accepted }) => {
              void register(email, password, accepted);
            }}
            {...(phase.kind === 'registration-code'
              ? {
                  registrationChallenge: {
                    email: phase.email,
                    expiresAt: phase.expiresAt,
                    resendAvailableAt: phase.resendAvailableAt,
                    onVerify: (code: string) => { void verifyRegistrationCode(code); },
                    onResend: () => { void resendRegistrationCode(); },
                    onChangeEmail: cancelRegistrationCode,
                  },
                }
              : {})}
            onMagicLink={(email) => { void sendLoginLink(email); }}
            onPasskey={({ kind, email, termsAccepted: accepted }) => {
              if (kind === 'register') {
                void passkeyRegister(email, accepted);
                return;
              }
              void passkeyLogin(email);
            }}
            onRecovery={(email) => { void recoverPasskey(email); }}
            onForgotPassword={(email) => { void forgotPassword(email); }}
            onVerifyToken={(token) => { void redeemPasted(token); }}
            onOpenLegal={(kind) => openLegalDocumentOrLink(kind)}
            {...(allowServerSelection
              ? { serverUrl: { value: serverUrl, onChange: updateServerUrl } }
              : {})}
            testID="mobile-auth-form"
          />
        </Animated.View>

        {/*
          🔴 2026-11-15：**页级出口不放在卡片里。**

          「返回」原来是各分支卡片里的最后一行，而且**三支各一份**（口令一步、统一身份、表单）。
          它要离开的是**这一屏**，不是卡里的某个动作。放在卡里有三个后果：
          · 它跟着卡片走，卡长了要滚到底才看得见；
          · 三支各写一遍，改一处漏两处（这次就是：`AuthForm` 那支的返回在它自己的
            组件里，另外两支各抄了一份）；
          · 主色预算被它占掉一格 —— 这一屏已经有「服务条款」「隐私政策」「使用统一身份登录」
            三处 `tone="primary"`，再加它就是四处，预算是 ≤2。

          所以只留这一个，挂在三支之外；颜色降到 `muted`（它是一次**退路**，
          不该和主按钮抢注意力）。
        */}
        {/*
          🔴 2026-11-26：内嵌档（欢迎页升起的抽屉）**不再摆「返回」文字**。
          用户：「移动端不需要 Back/返回，左滑就是返回」。抽屉的关闭交给
          系统返回手势（宿主 `WelcomeScreen` 里的 `BackHandler`）与面板顶部那个 ×；
          整屏档（从设置进入）仍用顶栏返回箭头，那一档是独立页面、需要显式退路。
        */}
      </ScrollView>

      {openLegalDocument !== null ? (() => {
        const document = legalDocumentPresentation(legalDocumentById(openLegalDocument));
        return (
          <LegalDocumentSheet
            document={document}
            locale={locale}
            labels={{
              close: t('web.auth.close'),
              meta: t('site.legal.meta', { version: document.version, date: document.updatedDate }),
              status: document.status === 'draft' ? t('site.legal.draft.banner') : undefined,
            }}
            visible
            onClose={() => setOpenLegalDocument(null)}
            onDocumentReference={setOpenLegalDocument}
            testID="mobile-auth-legal-sheet"
          />
        );
      })() : null}
    </View>
  );

  if (embedded) return panel;

  /*
   * 整屏档：面板贴底但不再绝对定位，`KeyboardAvoidingView` 在 iOS 上补 padding、
   * Android 上收 height，把整张表单顶到键盘上方 —— 这正是「输入法遮挡输入框」的修法。
   */
  return (
    <KeyboardAvoidingView
      style={layout.fill}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {panel}
    </KeyboardAvoidingView>
  );
}
