import { startNativeWidgetLifecycle } from './lib/native-widgets.js';
/**
 * 应用入口。
 *
 * **引入顺序有讲究**：tokens 必须在 reset 之前 ——
 * reset 里的每条规则都消费 var(--ht-*)，token 未定义时那一条会整体失效
 * （而失败方式是静默的：属性被丢弃，不报错）。
 */
import '@heyta/design-system/tokens.css';
import '@heyta/design-system/reset.css';
/* 语义文字档位（.ht-type-*）——从 TEXT_STYLES 生成，与共享层同一套档位。
   消费方式：JSX 里 `className="ht-xxx ht-type-<档位>"` 成对出现。 */
import '@heyta/design-system/typography.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { StorageError } from '@heyta/storage';

import { createTelemetryReporter, HEYTA_APP_VERSION, registerLocalEraser } from '@heyta/app-host';

import { App } from './App.js';
import { armBootSplashDismiss } from './boot-splash.js';
import { AdminConsolePage } from './features/admin/AdminConsolePage.js';
import { holdPendingLogin, releasePendingLogin, takePendingSessionFromFragment } from './features/auth/pending-login.js';
import { armFirstLaunchConsent } from './features/privacy/first-launch.js';
import { createStartupNetwork } from './features/privacy/startup-network.js';
import {
  consentFetch,
  installConsentGatedFetch,
  privacyConsent,
  subscribePrivacyConsent,
} from './features/privacy/consent-gate.js';
import { useSyncStore } from './features/sync/store.js';
// 🔴 G-27：启动那一步要问的"这个账号要不要补签"。装配在 gate.ts，判定在 app-host。
import { askLegalRecheck } from './features/legal-recheck/gate.js';
import { ErrorScreen } from './features/shell/ErrorScreen.js';
import { storageHintKey } from './features/shell/error-hint.js';
// 🔴 桌面壳标题栏融合：首帧前给 <html> 打平台标记（mac/windows/linux）。
//   仅在原生壳内生效（`isNativeShellHost` 把关），浏览器 / PWA / 移动端 DOM 零变化。
import { bootstrapDesktopChrome } from './features/shell/desktop-chrome.js';
import { startPublicFacts } from './features/calendar/public-facts.js';
import { startAppUpdate } from './features/app-update/detect.js';
import { armWebShareSession } from './features/share/share-session.js';
import { resolveStorageBackend } from './lib/oplog.js';
import { startExclusiveStorage } from './lib/storage-startup.js';
import { initOpLog } from './features/tasks/store.js';
import { LocaleHost } from './lib/locale-host.js';
import { ErrorBoundary } from './lib/error-boundary.js';
import { installFatalErrorHooks } from './lib/fatal-hooks.js';
import { installInteractionTelemetry } from './lib/interaction-telemetry.js';
import { installPressOrigin } from './lib/press-origin.js';
import { armPrintShortcut } from './lib/print-shortcut.js';
import { eraseWebLocalData } from './lib/local-data-destruction.js';
import { startupMode } from './lib/startup-mode.js';
import { applyAppearance, loadAppearance } from './lib/appearance.js';
import { applyAppIcon, loadAppIcon } from './lib/app-icon.js';
import { applyTheme, resolveInitialTheme } from './lib/theme.js';
import { startWidgetLifecycle } from './pwa/lifecycle.js';
import { registerWidgetServiceWorker } from './pwa/register.js';

/**
 * 本机数据销毁器（E2）。
 *
 * 🔴 必须是**入口的第一批语句**，而且要早于任何一次同步：`createSyncClient()`
 * 在共享接缝装的默认回调读的就是这个注册表，注册晚于第一次同步的话，
 * 那一次 `ACCOUNT_CLOSED` 会走到"没有销毁器"的分支。
 *
 * 为什么注册在这里而不是 `features/sync/store.ts`（同步客户端的构造点）：
 * 销毁是**设备级**的，不属于任何一个界面状态机；而入口是这个文件里
 * 唯一"必定先于所有宿主动作"的位置。判据：
 * `apps/web/tests/local-data-destruction.spec.ts`。
 */
registerLocalEraser(eraseWebLocalData);

/**
 * 🔴 **同意之前，一个字节都不许出这个进程**（计划 G-12）。
 *
 * 这一行必须是**函数体的第一条语句**，而且要早于下面任何一次网络动作。
 * 它把 `window.fetch` 换成带闸的那一份，于是"新加一个调用点忘了传 `fetchImpl`"
 * 不再等于"合规前提悄悄失效"。
 *
 * ⚠️ 它**拦不住** `import()` / `<script src>` / `WebSocket` / `serviceWorker.register()`
 * —— 那四类各有各的闸（分别见下面的注释与 `restartRealtime`）。
 * 之所以仍然要做这一层：`fetch` 是全仓**唯一**会承载用户数据的 HTTP 出口，
 * 而其余三类都是本站自己的东西。
 */
installConsentGatedFetch();

const webTelemetryReporter = createTelemetryReporter({
  baseUrl: () => useSyncStore.getState().baseUrl,
  getToken: () => useSyncStore.getState().token,
  fetchImpl: consentFetch,
  canSend: () => privacyConsent.networkAllowed(),
  platform: 'web',
  appVersion: HEYTA_APP_VERSION,
  getRoute: () => (typeof window !== 'undefined' ? window.location.pathname : undefined),
});

function reportWebErrorBoundary(error: unknown, info: { componentStack?: string | null }): void {
  webTelemetryReporter.reportAnomaly({
    kind: 'js_error',
    route: typeof window !== 'undefined' ? window.location.pathname : undefined,
    message: error instanceof Error ? error.message : String(error),
    ...(info.componentStack ? { meta: { hasComponentStack: true } } : {}),
    occurredAt: Date.now(),
  });
  void webTelemetryReporter.flush();
}

/**
 * W3-1：注册 service worker（Windows 的 PWA 组件靠它接事件）。
 *
 * 🔴 **收到同意之后才注册**（G-12 点名的正是这一条）：注册本身会向
 * `scope` 发一次请求，而那时用户还没有对"这台应用会不会跟服务端说话"作出过决定。
 *
 * 这三步（注册 SW / 采用待消费的登录 / 建实时连接）现在在
 * `features/privacy/startup-network.ts` 里 —— 抽出去的**唯一理由是判据**：
 * 入口有顶层副作用、要 `#root`、会拉起 op-log，写死在这里就等于
 * "把注册搬回同意之前，全仓没有任何东西会失败"。顺序与三步各自的闸见那个文件头。
 */
const startupNetwork = createStartupNetwork({
  networkAllowed: () => privacyConsent.networkAllowed(),
  registerServiceWorker: registerWidgetServiceWorker,
  // 🔴 排在 `startRealtime` 之前：这一次询问把闸门置成 `checking`，
  // 于是"还没问到答案"的窗口里不会先建起实时通道（顺序判据在 startup-network 的测试里）。
  askLegalRecheck,
  // 未配置/未登录时它自己就是不连（不抛），所以这里无条件调。
  startRealtime: () => useSyncStore.getState().startRealtime(),
  // 🔴 采用一枚登录会**发请求**，所以它只可能在闸门打开之后被调到（判据数得出次数）。
  adoptPendingLogin: (held) => {
    void releasePendingLogin(held);
  },
});

const container = document.getElementById('root');
if (container === null) {
  // 显式抛错而不是静默失败：根节点丢失时白屏最难排查
  throw new Error('找不到 #root 挂载点');
}

/**
 * 🔴 桌面壳标题栏融合的**首帧前**标记。
 *
 * 放在所有渲染分支之前：无论在原生壳里走哪一条入口（`?shell=` / `?slice=` / 主应用 /
 * 管理后台），标记都先就位。浏览器 / PWA 里 `isNativeShellHost` 为假 ⇒ 整段不进入，
 * 不往 `<html>` 加任何类 ⇒ 布局与移动端完全一致。
 */
bootstrapDesktopChrome();

/**
 * 按下扩散的原点（`lib/press-origin.ts`）。
 *
 * 与 `bootstrapDesktopChrome` 同一条位置理由：四条渲染出口**共用**这一个装配点，
 * 所以切片页（`?slice=1`）也会装上 —— 那正是它能被 Playwright 验到的原因。
 */
installPressOrigin();

/**
 * 打印当前视图的快捷键（覆盖图谱 #70）。
 *
 * 与 `installPressOrigin` 同一条位置理由：四条渲染出口共用这一个装配点。
 * 判断本身在 `lib/print-shortcut.ts`（纯函数、可测），这里只挂副作用 ——
 * 浏览器自带 ⌘P 在桌面壳（无菜单）里不保证命中，所以显式接一条。
 */
armPrintShortcut();

/**
 * 🔴 全局错误钩子必须**先于 createRoot** 装上（崩溃审计 U12 第 2 条 P0）。
 *
 * 在此之前全仓没有任何 `error` / `unhandledrejection` 监听，于是
 * `void somePromise()` 的失败、事件处理器抛错、定时器抛错**全部无声消失** ——
 * 既没有错误屏，也没有日志。React 的错误边界**接不住**这三类，
 * 所以这是与 ErrorBoundary 互补的第二道防线（见 lib/fatal-hooks.ts）。
 */
installFatalErrorHooks({
  onFatal: (record) => {
    webTelemetryReporter.reportAnomaly({
      kind: record.kind === 'unhandledrejection' ? 'unhandled_rejection' : 'js_error',
      route: typeof window !== 'undefined' ? window.location.pathname : undefined,
      message: record.message,
      occurredAt: record.at,
    });
    void webTelemetryReporter.flush();
  },
});

const root = createRoot(container);

/* 首帧即应用本机外观，不在启动时写回偏好。 */
applyAppearance(loadAppearance().current, resolveInitialTheme());

/* 应用图标（#56）：在 render 之前把 favicon 换成用户选的那一档（设备本地偏好、零 op）。 */
applyAppIcon(loadAppIcon());

/**
 * 渲染"启动失败"屏 —— 所有**渲染出口**的失败都必须走这里。
 *
 * 为什么单独抽出来：`main.tsx` 有四条渲染出口（`?shell=1` / `?slice=1` /
 * 管理后台 / 主应用），此前每条都自己决定失败时怎么办，而其中两条**根本没管**
 * —— 表现是首屏遮罩永久盖着（崩溃审计 U12 第 3/5 条）。
 *
 * ⚠️ 它自己也必须不可能抛：错误屏渲染失败时退回一段最小可读文本，
 * 否则"处理失败"会变成"白屏"，正是要消灭的那件事。
 */
function renderFatal(error: unknown, label: string): void {
  const message = error instanceof Error ? error.message : String(error);
  try {
    console.error(`[heyta] ${label}`, error);
  } catch {
    // console 被禁用
  }
  try {
    root.render(
      <StrictMode>
        <ErrorScreen titleKey="web.error.crash.title" message={message} hintKey="web.error.crash.hint" />
      </StrictMode>,
    );
  } catch {
    // 连 React 都渲染不了 —— 用最原始的方式让用户看到字，而不是纯白。
    try {
      if (container !== null) container.textContent = `heyta 启动失败：${message}`;
    } catch {
      // 到这一步已无可为。
    }
  }
}

/**
 * 🔴 首屏遮罩的退场接线 —— 必须在**任何** `root.render()` 之前挂上。
 *
 * `index.html` 里那段生成物是一层 `position: fixed; inset: 0` 的满屏品牌帧，
 * 本文件在它下面有**四条**渲染出口（`?shell=1` / `?slice=1` / 正常 `<App />` /
 * 存储不可用的 `ErrorScreen`）。观察者挂在容器上而不是某条分支里，
 * 是为了让"漏掉某条出口"这件事结构上不可能发生 ——
 * 漏掉的后果不是报错，是**装出来的桌面端永远停在品牌帧上**
 * （而截图判据还全是绿的：那块底板就是主蓝）。详见 `boot-splash.ts` 文件头。
 */
armBootSplashDismiss(container);

const mode = startupMode(window.location.search, window.location.pathname);

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  installInteractionTelemetry({
    reporter: webTelemetryReporter,
    rootElement: container,
    getRoute: () => window.location.pathname,
  });
  webTelemetryReporter.track({
    eventName: 'app_opened',
    category: 'lifecycle',
    route: window.location.pathname,
    props: { mode },
    clientOccurredAt: Date.now(),
  });
  webTelemetryReporter.start();
}

/**
 * 🔴 M1 垂直切片的验证入口（`?slice=1`）。
 *
 * 它**刻意的**不初始化 op-log、不挂 `LocaleHost`、不走 `<App />`：
 * 切片要回答的只是"同一份 RN 组件源码能不能在 Web 上渲染出来"，
 * 混进数据层与路由只会让失败原因变模糊（详见 `dev/universal-slice.tsx`）。
 *
 * ⚠️ 这**不是**一个功能开关，也不该被产品代码引用 ——
 * 它是给 `scripts/verify-universal-slice.sh` 用的确定性挂载点。
 */
/**
 * 这次启动走哪一条路径 —— 判定本身在 `lib/startup-mode.ts`（纯函数，可测）。
 * 顺序：`?shell=` > `?slice=` > `/admin` > 主应用。
 */

if (mode === 'shell') {
  /**
   * 🔴 M2-B 验证入口（`?shell=1`）：共享 UI 渲染**原生壳推过来的真数据**。
   *
   * 与 `?slice=1` 的分工：切片用**固定种子**回答"能不能渲染"（M2-A）；
   * 这个入口回答"壳能不能把它自己的数据交过来"（M2-B）。
   * 详见 `dev/shell-host.tsx`。
   */
  void import('./dev/shell-host.js')
    .then(({ ShellHost }) => {
      root.render(
        <StrictMode>
          <ErrorBoundary onError={reportWebErrorBoundary}>
            <ShellHost />
          </ErrorBoundary>
        </StrictMode>,
      );
    })
    .catch((error: unknown) => {
      // 🔴 chunk 404 / 离线 / 模块求值抛错都必须落到错误屏（崩溃审计 U12 第 3 条 P0）。
      // 修复前这条 promise 的拒绝无人接 ⇒ root.render 从未执行 ⇒
      // `#root` 永远为空 ⇒ boot-splash 的 MutationObserver 永不触发 ⇒
      // **品牌帧永久覆盖**（而 `?shell=1` 正是安装包加载的入口）。
      renderFatal(error, '?shell=1 入口加载失败');
    });
} else if (mode === 'slice') {
  void import('./dev/universal-slice.js')
    .then(({ UniversalSlice }) => {
      root.render(
        <StrictMode>
          <ErrorBoundary onError={reportWebErrorBoundary}>
            <UniversalSlice />
          </ErrorBoundary>
        </StrictMode>,
      );
    })
    .catch((error: unknown) => {
      // 同上：`?slice=1` 的加载失败也不能让首屏遮罩永远盖着。
      renderFatal(error, '?slice=1 入口加载失败');
    });
} else if (mode === 'console') {
  /**
   * 🔴 管理后台页（`/admin`）**不建本地库**（ADR-0078）。
   *
   * 它的数据全部走服务端 HTTP（`features/admin/store.ts` → `@heyta/app-host`
   * 的 `fetchAdmin*`），凭据在 `localStorage`；而 web 的本地库是 OPFS 上的
   * SQLite，`createSyncAccessHandle` 对文件是**排他锁** —— 主应用在另一张
   * 标签页里开着，这里就必然抢不到，落成「无法初始化本地存储」的崩溃屏。
   * 后台被一件自己不需要的资源挡住，而那条提示还会把产品缺陷说成用户操作问题。
   *
   * ⚠️ 所以**不要**为了"和主应用统一"把 `initOpLog()` 加回来。将来后台真要用
   * 本地数据，先改 ADR-0078，并回答"另一张标签页占着锁时怎么办"。
   *
   * 首启的隐私同意也必须在这里 arm：`useNetworkAllowed` 恒假时后台永远停在
   * 「正在加载…」，而那句话读起来像"服务器连不上" —— 是一句谎。
   *
   * 主题同理：`App()` 里有一条 effect 把主题写到 `<html data-theme>`，
   * 而 tokens.css 的暗色覆盖就挂在那里。这一页不经过 `App()`，必须自己写一次
   * —— 漏掉的表现是「后台页在暗色设置下仍是亮色」，判据是 e2e 的暗色用例。
   */
  applyTheme(resolveInitialTheme());
  /**
   * 飞书登录回程：回调把会话投进 `#sessionToken=…`（管理后台面同样如此）。
   * 主应用的这条投递由下面的 `holdPendingLogin()` 采用；**这一页不走那条路**
   * （console 分支不建 op-log、也不跑 startupNetwork），所以在这里就地采用：
   * 只写「服务端地址 + 令牌」到同步凭据存储，**不建本地库、不拉实时通道** ——
   * 后台的数据全部走服务端 HTTP（ADR-0078），本来就不需要本地引擎。
   * 采用之后 `AdminPanel` 的 `probe()` 现读令牌，就能正常进后台。
   */
  {
    const pendingConsoleSession = takePendingSessionFromFragment();
    if (pendingConsoleSession !== null) {
      useSyncStore
        .getState()
        .adoptConsoleSession(
          pendingConsoleSession.baseUrl,
          pendingConsoleSession.token,
          pendingConsoleSession.email,
        );
    }
  }
  armFirstLaunchConsent();
  root.render(
    <StrictMode>
      <ErrorBoundary onError={reportWebErrorBoundary}>
        <LocaleHost>
          <AdminConsolePage />
        </LocaleHost>
      </ErrorBoundary>
    </StrictMode>,
  );
} else {
  /**
   * 🔴 必须先完成 op-log 初始化（含**崩溃恢复**）再渲染。
   *
   * 顺序不能换：如果先渲染，用户可能在恢复完成前就发起写入，
   * 而那些待重放的 op 会与新的写入竞争同一个 seq 区间。
   * 且 recover() 必须早于任何同步，否则"已落盘未应用"的 op 永不生效。
   */
  const start = resolveStorageBackend() === 'sqlite'
    ? startExclusiveStorage(initOpLog, () => {
        root.render(
          <LocaleHost>
            <ErrorScreen
              titleKey="web.error.storage.waiting"
              hintKey="web.error.storage.resume"
              message=""
              onRetry={() => window.location.reload()}
            />
          </LocaleHost>,
        );
      }, navigator.locks)
    : initOpLog();
  start
    .then(() => {
      /**
       * A 包（R1/R7）的启动读数：本机库归属 + 上次同步 + 待上传。
       *
       * 🔴 必须在 `initOpLog()` 之后（这三个都要 `requireStore()`），
       * 且**不阻塞渲染**：它们是"这台机器上是什么情况"的读数，不是功能前提。
       * 归属不符时 `verifyLibraryOwner` 会自己撤凭据并立起那条冲突提示。
       */
      void useSyncStore.getState().verifyLibraryOwner();
      void useSyncStore.getState().hydrateLastSyncedAt();
      void useSyncStore.getState().refreshPendingUpload();
      /**
       * W3：小组件生命周期（收点击 + 推数据）。
       *
       * 🔴 **必须在 `initOpLog()` 之后**：它第一步就是 drain 组件点击、
       * 并把结果落成 op；op-log 没就绪时 dispatch 会失败，
       * 而那几条点击会被当成"执行失败"写回日志、每次启动重试一遍 —— 永远不会成功。
       * 这正是移动端 `main` 里同一个顺序的理由。
       *
       * 它自己吞掉所有失败（见 `pwa/lifecycle.ts`）：组件是增强，不是功能前提。
       */
      if (!startNativeWidgetLifecycle()) startWidgetLifecycle();

      /**
       * 公共事实（调休 / 补班）的下行（W4b，ADR-0052）。
       *
       * 🔴 排在这里的两个理由缺一不可：
       *  · 它要 `requireStore()` —— 引擎没就绪时那是**一条会抛的读**，而它没有重试；
       *  · 装缓存是**异步**的，所以首屏很可能先没有标记、装完再补上 —— 这不是缺陷，
       *    但补上那一步必须有人敲（`publicFactsEpoch`），否则界面会一直停在首屏那张图。
       *
       * ⚠️ 它自己判闸门（G-12）：没同意时一个请求都不发，缓存照装。
       *    所以这里无条件调，而不是把它挂到"已登录"那条分支上 ——
       *    这条通道是匿名的，未登录的用户同样该看到部署方录的调休。
       */
      startPublicFacts();

      /**
       * 应用更新检测（`GET /api/app-version`）。
       *
       * 排在这里：它要读同步配置里的 `baseUrl`（可能晚于首屏才从磁盘读回），
       * 且定时器不该阻塞首屏。它自己判同意闸门（没同意一个请求都不发），
       * 也自己在 `visibilitychange` 与新 SW 接管时补查 —— 所以无条件调一次即可。
       */
      startAppUpdate();


      /**
       * 共享清单的写路由与合并视图（M2，ADR-0067/0068）。
       *
       * 🔴 排在 `initOpLog()` **之后**是硬要求：这一份实例的键里带着本地 `clientId`
       * （share op 的署名），引擎没就绪时它还不存在。
       * 它自己判"这一刻有没有共享上下文"（没登录 / 没配服务端 ⇒ 什么都不装），
       * 所以这里无条件调 —— 让每个入口都记得踢一脚，就是"新加一个入口忘了踢"的开始。
       */
      armWebShareSession();

      /**
       * W1：消费**邮件登录链接**带回来的令牌。
       *
       * 🔴 它修的是一个静默失效：服务端确认页把会话交进来之后跳回应用，而**此前没有
       * 任何应用代码读它** —— 用户在邮件里"登录成功了"，回到应用仍是未登录，
       * 且界面不报任何错。
       *
       * 🔴 **现在确认页的投递走 URL `fragment`，不走 `sessionStorage`** ——
       * 后者跨不过 agent cluster（实测：确认页 `pagehide` 时还在、应用启动时已空）。
       * 原因与 2×2 证据见 `docs/adr/0039-…md` §4 第 5 轮。这里不用改：
       * 取用顺序仍是 **fragment → 壳交付的会话 → 链接令牌**。
       *
       * 🔴 **闸门关闭时只做"收下"，不做"采用"**（`holdPendingLogin` 的文件头写着
       * 为什么这两步必须能分开）：收下的那一步会把令牌从地址栏与存储里**立刻抹掉**，
       * 那是安全动作、与同意无关；采用那一步会**发请求**，必须等到同意之后。
       * 少了这个区分就只有两种坏法 —— 要么让一枚活令牌赖在历史里，
       * 要么用户点了同意之后登录状态悄悄丢了。
       *
       * ⚠️ 顺序：必须在 `initOpLog()` **之后** —— 登录成功会立刻触发同步，
       * 而同步要在 op-log 就绪后才能安全落盘（与 `startWidgetLifecycle` 同一个理由）。
       */
      const held = holdPendingLogin();
      startupNetwork.hold(held);
      if (held !== null && !privacyConsent.networkAllowed()) {
        // ⚠️ 不能静默：这条路径下用户"在邮件里已经登录成功了"，而应用里还是未登录。
        // 首屏会立刻弹隐私面板，所以他能自己走完；留痕是为了将来排查。
        console.warn('[privacy] 收到待消费的登录，但还没有同意 → 已收下并抹掉投递，同意之后才采用');
      }
      /**
       * 🔴 **无论有没有待消费的登录，都要走这一次**：它自己会判闸门，
       * 关闭时什么都不做。这样"已经同意过（冷启动）"与"刚刚点了同意"
       * 走的是同一条补跑路径，而不是两套行为。
       */
      startupNetwork.arm();

      /**
       * 用户在同一次会话里点了「同意」（首启面板）之后，上面那几步要**补跑一遍**。
       *
       * 🔴 订阅而不是让面板直接调：同意这个决定有三个来源（首启面板、设置页撤回、
       * 将来的深链），而"实时通道连着没有"只有一个所有者。让每个来源都记得踢一次
       * 同步，就是"新加一个入口忘了踢"的开始。
       * ⚠️ 这个订阅**不必**取消 —— 它就是本进程的生命周期。
       */
      subscribePrivacyConsent(() => {
        startupNetwork.arm();
        if (privacyConsent.networkAllowed()) {
          void webTelemetryReporter.flush();
        }
      });

      root.render(
        <StrictMode>
          <ErrorBoundary onError={reportWebErrorBoundary}>
            <LocaleHost>
              <App />
            </LocaleHost>
          </ErrorBoundary>
        </StrictMode>,
      );
    })
    .catch((error: unknown) => {
      // 存储不可用时**不能白屏** —— 必须明确告诉用户数据层没起来。
      // 用 ErrorScreen 而不是裸 inline 样式：错误屏同样要受设计系统管。
      //
      // 🔴 这条路径也包在 LocaleHost 里，所以它能拿到用户偏好的语言；
      // 同时它**不依赖**这个 Provider —— `ErrorScreen` 只用 `useI18n()`，
      // 而 i18n 的 context 默认值是 DEFAULT_LOCALE（它是崩溃屏，
      // 不能因为缺 Provider 而二次崩溃；见 ErrorScreen.tsx 的注释）。
      const message = error instanceof Error ? error.message : String(error);
      // 🔴 建议按**失败原因**给，而不是一句通用的"存储不可用"：
      // 「被其它标签页挡住」和「浏览器禁用了本地数据库」的用户动作完全不同。
      // 结构化原因在 `StorageError.failure.kind` 里（`packages/storage/src/errors.ts`）。
      //
      // ⚠️ `instanceof` 在"模块被加载了两份"时会静默为假，那时 `failure` 是 undefined
      // → 退回通用那句。这是刻意的：**错误屏自己不能再出错**。
      const failure = error instanceof StorageError ? error.failure : undefined;
      root.render(
        <StrictMode>
          <LocaleHost>
            <ErrorScreen
              titleKey="web.error.storage.title"
              message={message}
              hintKey={storageHintKey(failure, error)}
              onRetry={() => window.location.reload()}
            />
          </LocaleHost>
        </StrictMode>,
      );
    });
}
