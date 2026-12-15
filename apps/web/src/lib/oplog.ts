/**
 * 共享的 op-log 引擎单例
 * =========================
 *
 * 所有 feature store 共用一个引擎实例。
 *
 * ⚠️ **必须共用**：引擎持有本地向量时钟与 `appliedOpIds`。
 * 每个 store 各建一个引擎的话，时钟会各自为政 ——
 * A store 写的 op 对 B store 的引擎是"没见过的因果"，冲突判定随即失真。
 *
 * 这里只负责**初始化与读取**。写入路径统一走 `dispatchIntent()`，
 * 它是 D4 在本仓库的落点：任何绕过它的实体写入都不会进 op-log。
 */

import { OpLogEngine, type MaterializedState, type OpIntent, type CheckedDispatchBuilder } from '@heyta/op-log';
import type { HistoryEntry, HistoryState, UndoOutcome } from '@heyta/op-log';
import {
  createOpLogWirePort,
  createWorkerOpLogSession,
  type DbDestroyReport,
  IndexedDbAdapter,
  IndexedDbOpLogStore,
  type OpLogStore,
  type OpLogWirePort,
} from '@heyta/storage';
import type { Operation } from '@heyta/sync-core';
// 🔴 **clientId 的生成只有一份实现**，在 `@heyta/app-host`。
// 这里原本自己写了一份：回退用 `Math.random()`、格式也不同，
// 而 `ids.ts` 的文件头那张"漂移对照表"里**已经列过它**。
// 两份实现的差距不是风格问题 —— clientId 是 LWW 冲突的决胜依据。
import {
  createShareRoutingCheckedDispatcher,
  createShareRoutingDispatcher,
  parseExportDocument,
  resolveClientId,
  restoreIntoEmptyTarget,
  type RestoreExportResult,
  type ShareWriteChannelProvider,
} from '@heyta/app-host';

let engine: OpLogEngine | undefined;
let db: IndexedDbAdapter | undefined;
/**
 * 当前活着的那个存储 worker（`sqlite` 后端那一条）。
 *
 * 🔴 留着它的**唯一**理由是"能在销毁之前关掉它" —— OPFS 的同步访问句柄在 worker 那一侧，
 * 句柄不关，池目录就删不掉（见 `releaseStorageWorker()` 那段实测）。不是拿来复用、
 * 也不是拿来重开：重开走 `openStorage()`。
 */
let storageWorker: Worker | undefined;
/**
 * op-log 存储实例。
 *
 * ⚠️ 类型是 `OpLogStore`（接口），**不是** 某个具体实现 ——
 * 因为现在有两个实现：IndexedDB（旧）与 Worker 里的 SQLite（M4）。
 * 两者同型是刻意的：`apps/web` 换存储是"换实现"，不是"改架构"。
 *
 * 保留引用是因为「构造同步客户端」需要它来读写**同步游标** ——
 * `getLastServerSeq`/`setLastServerSeq` 是 `OpLogStore` 接口的正式成员。
 * 此前同步 store 绕过它、自己再开一个 adapter 去读 `meta`，
 * 等于把游标键名知识复制了第二份。
 */
let opLogStore: OpLogStore<Operation<string>> | undefined;
let initPromise: Promise<void> | undefined;

/**
 * 选哪条存储路径。
 *
 * 默认 `sqlite` —— 那是 M4 的方向。`indexeddb` 是**回退开关**，
 * 保留到迁移被验证通过之后（见 `docs/plans/multi-platform-adaptation.md` M4-3）。
 * 用环境变量而不是运行时探测：**探测会让"这次到底用了哪条路"变得不可知**，
 * 而排查存储问题时，第一个要回答的就是这个问题。
 *
 * ## `'shell'`：桌面壳里的真应用把存储接到**壳自己的 SQLite**
 *
 * 主战场是移动端 + macOS + Windows（[ADR-0036](../..//../../docs/adr/0036-main-battlefield-and-rn-single-source-ui.md) P5），
 * 而桌面壳（M2：原生壳 + 壳内共享 UI）此前是"壳里包着一个把数据存在
 * **WebView 自己的 OPFS** 里的 web 应用" —— 壳的 `heyta.sqlite` 与它是两份。
 *
 * 🔴 **这一格为什么可以破例用"运行时探测"**（那条纪律的理由必须逐条满足，不是绕过）：
 *
 * | 纪律的理由 | 这里为什么仍成立 |
 * |---|---|
 * | "探测会让用了哪条路变得不可知" | 后端**已经**被上报：`initOpLog()` 会把 `resolveStorageBackend()` 的结果写进 `globalThis.__heytaStorage.backend`（**既有的那一处**，不新增第二套），壳读它并记进证据 |
 * | "探测会被环境噪声骗过" | 标记不是嗅探来的，是**宿主主动注入的一个端口对象**（`__heytaHostStoragePort`）—— 只有真的能提供 SQLite 的壳才有它 |
 *
 * 也就是说：**判定仍然显式**（宿主声明"我能当存储宿主"），而且**结果可查**。
 * 两者缺一，就不该用探测。
 */
export type StorageBackend = 'shell' | 'sqlite' | 'indexeddb';

/**
 * 宿主（桌面壳）注入的端口对象。
 *
 * 形状与 `oplog-worker-bridge.ts` 期望的端口一致 —— **桌面端换的只是"消息怎么过边界"**，
 * 桥本身一行不改（见 `packages/storage/src/sqlite/oplog-wire-codec.ts` 的说明）。
 */
type HostStoragePort = OpLogWirePort;

type HostWindow = Window & {
  /** 由宿主在**应用加载之前**注入。存在即表示"这个宿主能提供 SQLite"。 */
  __heytaHostStoragePort?: HostStoragePort;
};

function hostWindow(): HostWindow | undefined {
  return typeof window === 'undefined' ? undefined : (window as HostWindow);
}

export function resolveStorageBackend(): StorageBackend {
  // 宿主能当存储宿主 ⇒ 优先用它。理由见上面那张表。
  if (hostWindow()?.__heytaHostStoragePort !== undefined) return 'shell';

  const raw = import.meta.env?.VITE_HEYTA_STORAGE;
  return raw === 'indexeddb' ? 'indexeddb' : 'sqlite';
}

/** 事件监听器：状态变化后通知各 store 刷新。 */
type Listener = () => void;
const listeners = new Set<Listener>();

/** 订阅引擎状态变化。返回取消订阅函数。 */
export function onEngineChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const l of listeners) l();
}

/**
 * 打开存储，返回 `{ store, clientId }`。
 *
 * 三条路径在这里分流，**其余代码完全不知道差别**。
 */
async function openStorage(
  dbName: string,
): Promise<{ store: OpLogStore<Operation<string>>; clientId: string }> {
  if (resolveStorageBackend() === 'indexeddb') {
    db = new IndexedDbAdapter(dbName);
    await db.init();
    const store = new IndexedDbOpLogStore<Operation<string>>(db);
    return { store, clientId: await resolveClientId(db) };
  }

  /**
   * ── 桌面壳：存储**住在壳自己的 SQLite 里** ────────────────────────────
   *
   * 与 Worker 那条路**只差传输**：桥不动、`OpLogStore` 契约不动、
   * `DbOpLogStore` + `SqliteAdapter` 也还是同一份 TS（跑在壳的 Jint 里）。
   * 页侧只做两件事：把宿主注入的端口包上**线码**，然后当成端口用。
   *
   * 🔴 为什么必须包线码：宿主边界（WebView2 `PostWebMessageAsJson` /
   * WKWebView `evaluateJavaScript`）**只过 JSON**，而 `markUploaded` 传的是
   * `ReadonlyMap` —— `JSON.stringify(new Map())` 得到 `{}`。
   * 实测没包的表现：13 条存储契约同时红（`serverSeqsByOpId is not iterable`）。
   *
   * ⚠️ **顺序与 Worker 那条一致且同样要紧**：先建 session（同步挂监听），
   * 再 `await` ready。反过来会让首批消息丢在空气里，表现为永远卡在 ready。
   */
  if (resolveStorageBackend() === 'shell') {
    const rawPort = hostWindow()?.__heytaHostStoragePort;
    if (rawPort === undefined) {
      throw new Error(
        '__heytaHostStoragePort 消失了 —— 后端选择与端口探测之间出现了竞态（不该发生）。',
      );
    }
    const port = createOpLogWirePort(rawPort);
    const session = createWorkerOpLogSession<Operation<string>>(port);

    /**
     * 🔴 **主动催 `ready`**，不能干等。
     *
     * `ready` 是壳**推**给页侧的（`clientId` 只能由库给出），而**推的时机壳控制不了**：
     * 页侧可能在壳推之后才走到这里，那条 ready 就丢在空气里 ——
     * 症状是**永久卡在启动**，而不是一个错误。
     *
     * 所以：立刻发一次 `oplog-hello`，之后每 200ms 再催一次，直到 ready 到达。
     * 壳每收到一次就回一条 ready（见 `native-bridge.ts` 的 `handleHostMessage`），
     * 所以"早推丢掉"这件事最多让我们多等一拍。
     *
     * ⚠️ 壳那边**幂等**：任何一条消息到达都保证 store 已打开，
     *    所以"先 hello 还是先请求"不再是需要约定的顺序。
     */
    const hello = { type: 'oplog-hello' };
    const nudge = (): void => {
      try {
        port.postMessage(hello);
      } catch {
        // 端口还没接上（壳侧刚注入）—— 下一拍再催。
      }
    };
    nudge();
    const helloTimer = setInterval(nudge, 200);

    try {
      const { clientId } = await session.ready;

      /**
       * 🔴 **把旧 OPFS 库里的 op 一次性搬进壳的 SQLite。**
       *
       * 没有这一步，**已经装过 heyta 的人会看到一个空应用** ——
       * 他此前的数据在 WebView 自己的 OPFS 里（`sqlite` 后端那条路建的），
       * 而我们从这一轮起把存储交给了壳。**"数据看起来没了"是比崩溃更难挽回的一类故障。**
       *
       * ⚠️ 它必须与"把存储宿主接上"**同批上线**：只接线不迁移 = 静默数据消失。
       * ⚠️ 守卫（只在目标为空时导入 / 不删来源 / 失败不阻断启动）与 IndexedDB 那条
       *    路径**共用同一份实现**（见 `importIntoEmptyTarget`）—— 守卫写两遍就会漂。
       */
      await migrateLegacyOpfsSqlite(session.store);

      return { store: session.store, clientId };
    } finally {
      clearInterval(helloTimer);
    }
  }

  /**
   * 🔴 **Worker 的 URL 必须写成 `new URL(..., import.meta.url)` 这个字面量形式。**
   * Vite 靠**静态识别这个模式**来决定"要单独打一个 worker chunk"。
   * 换成变量、或拼字符串，它会静默地不打这个 chunk ——
   * 表现为运行时 404，而不是构建报错。
   */
  const worker = new Worker(new URL('../worker/storage.worker.ts', import.meta.url), {
    type: 'module',
  });
  /**
   * 🔴 留一份引用**不是为了复用这个 worker**，是为了能**关掉它**。
   *
   * OPFS 的同步访问句柄住在 worker 那一侧（SAH Pool 装在那里），而只要那些句柄
   * 还开着，主线程的 `removeEntry(..., {recursive:true})` 就必然被拒
   * （真浏览器实测：`NoModificationAllowedError`；对照三臂 —— 空白页能删、
   * 应用活着但换别的目录名也能删、只有池自己那个目录删不掉）。
   * 注销要的是"本机明文真的没了"，所以销毁路径必须能把这个 worker 关掉。
   */
  storageWorker = worker;

  /**
   * ⚠️ **顺序不能反**：`createWorkerOpLogSession` 会**同步**挂上监听，
   * 所以必须在 `await` 任何东西之前调用。先 await 再挂，Worker 的
   * `ready` 可能在监听装上之前就发出，那条消息会**直接丢失** ——
   * 表现为永远卡在 `ready`，而不是一个错误。
   */
  const session = createWorkerOpLogSession<Operation<string>>(worker);

  /**
   * 等交握：`clientId` 由**库**给出，不能拿一个还没定的值去建向量时钟。
   * 🔴 用 `awaitWorkerReady` 而不是裸 `await session.ready` —— 后者没有上界，
   * worker 起不来时整个启动链永久挂死（见该函数的注释）。
   */
  let clientId: string;
  try {
    ({ clientId } = await awaitWorkerReady(session, worker, '初始化本地存储'));
  } catch (error) {
    // worker 已经不可用：terminate 掉，别留一个半死的线程。
    worker.terminate();
    storageWorker = undefined;
    throw error;
  }

  await migrateLegacyIndexedDb(session.store, dbName);

  return { store: session.store, clientId };
}

/**
 * 关掉存储 worker，让 OPFS 那些同步访问句柄随 worker 全局一起消失。
 *
 * 🔴 为什么销毁路径**必须**先叫它：真浏览器实测（计划 §10.59）三臂对照 ——
 * 不跑应用的空白页能删 `.heyta-web`、应用活着但换别的目录名也能删、
 * **只有池自己那个目录删不掉**（`NoModificationAllowedError`），
 * 而且重新加载后文件里种的明文串还在。句柄在 worker 那一侧，主线程拿它没办法。
 *
 * ⚠️ `terminate()` 之后句柄不是同步消失的，所以这里等一个宏任务；
 *   真正的"删得掉与否"由调用方那侧的**有界重试**负责（不重试到永远）。
 *
 * 没开过 worker（`indexeddb` 回退档、或纯测试环境）就是空操作 —— 它不抛。
 */
export async function releaseStorageWorker(): Promise<void> {
  const worker = storageWorker;
  if (worker === undefined) return;
  storageWorker = undefined;
  worker.terminate();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * 注销：销毁**这个页面会话真正在用的那个适配器实例**，而不是另开一个实例去删库。
 *
 * 🔴 为什么这一格不能省：`DbAdapter.destroy()` 的契约（`@heyta/storage` 的 errors.ts）说的是
 * "销毁后的那个**实例**拒绝读写，而不是把刚删掉的容器重新建成空壳"。另开一个实例去 `destroy()`
 * 删掉的是盘上的库，而页面里那个还带着活连接的实例**没有被标记成已销毁** —— 于是它的下一次读写
 * 会把同名库**空着建回来**，界面看起来"注销成功了"，盘上却多了一个属于这个人的空壳容器，
 * 而任何还攥着旧 store 的接线（同步客户端在构造时就把 store captures 住了）会安静地写进它。
 * 政策承诺的是这台设备回到全新空状态，不是"回到一个刚被自己重建的壳"。
 *
 * 顺序要紧：先摘掉模块单例（让**后来者**走 `initOpLog()` 建一个全新实例 —— 重新登录是同一条页面
 * 会话里发生的，不能被这里销毁的实例挡住），再销毁那个实例（让**旧句柄**的下一发读写以
 * `AdapterDestroyedError` 失败）。两个方向各有各的判据，都钉在
 * `apps/web/tests/local-data-destruction.spec.ts`。
 *
 * @returns 没开过存储（纯测试环境、或注销前一个 op 都没写过）就是 `undefined` ——
 *          调用方据此回落到"新建一个实例去删"，那一发仍然要把盘上的库删掉。
 */
export async function destroyLiveStorage(): Promise<DbDestroyReport | undefined> {
  const adapter = db;
  if (adapter === undefined) return undefined;
  db = undefined;
  engine = undefined;
  opLogStore = undefined;
  initPromise = undefined;
  return adapter.destroy();
}

/**
 * 把**旧 IndexedDB 里的 op** 一次性搬进 SQLite。
 *
 * 🔴 没有这一步，切到 SQLite 的用户会看到**一个空应用** ——
 * 而且不报任何错。"数据看起来没了"是比崩溃更难挽回的一类故障。
 *
 * 两条守卫，缺一不可：
 *  1. **只在目标是空库时导入。** 否则每次启动都会把旧库再灌一遍，
 *     变成一个自我复制的数据源。判据用 `getLastLocalSeq() === 0`
 *     而不是"表里有几条" —— 前者是存储层自己的账，不会因过滤条件而失真。
 *  2. 旧库不存在 / 没有 op 时**安静返回**。首次安装的用户就属于这一类，
 *     不该在控制台留下任何"迁移失败"的噪音。
 *
 * ⚠️ 用 `appendImported` 而不是 `appendLocal`：这些 op **不是本地新写的**，
 * 它们带着自己原来的因果与 clientId。用 `appendLocal` 会把它们伪装成"本机刚产生"，
 * 同步层随后对它们的处理就会错。
 *
 * ⚠️ **不删旧库。** 迁移期间两个来源都可能被读到，删掉就无法回退
 * （`docs/plans/multi-platform-adaptation.md` M4-3「两者可并存一个版本周期」）。
 */
async function migrateLegacyIndexedDb(
  target: OpLogStore<Operation<string>>,
  dbName: string,
): Promise<void> {
  await importIntoEmptyTarget(target, '旧 IndexedDB', async () => {
    const legacy = new IndexedDbAdapter(dbName);
    await legacy.init();
    return {
      store: new IndexedDbOpLogStore<Operation<string>>(legacy),
      close: () => legacy.close(),
    };
  });
}

/**
 * 把**旧 OPFS SQLite**（`sqlite` 后端那条路建出来的库）里的 op 一次性搬进目标库。
 *
 * 🔴 它存在的**唯一**理由：桌面壳从这一轮起把存储交给壳自己的 `heyta.sqlite`，
 * 而已经装过 heyta 的人，数据在 **WebView 自己的 OPFS** 里。少了这一步，
 * 那些人会看到**一个空应用** —— 那是比崩溃更难挽回的一类故障。
 *
 * ⚠️ 来源用**另一个 Worker**（与壳那条传输无关）：那条路本来就是
 * "Worker 里的 SQLite + 主线程代理"，这里只是把目标换成壳的 store。
 * ⚠️ 只在**目标为空**时才真的去开这个 Worker（守卫在 `importIntoEmptyTarget` 里，
 * 而它会先问目标库一句）—— 否则每次启动都要白起一次 wasm + OPFS。
 */
async function migrateLegacyOpfsSqlite(target: OpLogStore<Operation<string>>): Promise<void> {
  await importIntoEmptyTarget(target, '旧 OPFS SQLite', async () => {
    const worker = new Worker(new URL('../worker/storage.worker.ts', import.meta.url), {
      type: 'module',
    });
    /**
     * 🔴 **worker 起不来时 `session.ready` 永不落定** —— Worker 的 `error` 事件不会让它 reject，
     * 于是这条"顺手迁移旧数据"的路径会把**启动整个挂死**，而上面第五条守卫写的是
     * "失败不阻断启动，但必须留痕"。这句在实测之前只是文档意图。
     *
     * 实测形状（Linux 原生壳，2026-10-07 03:3x）：WebKitGTK 6.0 下自定义 scheme 的
     * `type: 'module'` worker **构造即失败**（`worker-error` 有事件、message 为空，
     * 而壳的 scheme 处理程序**根本没收到那一发请求**），页侧读数停在
     * `port=1 posts=… mounted=0 backend=` 且**零条错误** —— 也就是"应用永远不开"。
     *
     * 所以这里把 error 变成一个**会被 `importIntoEmptyTarget` catch 的失败**，
     * 让第五条守卫真的兑现：从空库开始，并在控制台留下痕迹。
     * ⚠️ 对 Linux 壳这**不丢数据**：同一个 worker 正是当年写那份 OPFS 的唯一入口，
     *    它在这一档 scheme 下从来没起来过 ⇒ 那里不可能有属于本机的旧库。
     */
    const session = createWorkerOpLogSession<Operation<string>>(worker);
    try {
      await Promise.race([
        session.ready,
        new Promise<never>((_, reject) => {
          worker.addEventListener(
            'error',
            (event) =>
              reject(
                new Error(
                  `旧 OPFS SQLite 的探测 worker 起不来：${event.message || '（无 message）'}`,
                ),
              ),
            { once: true },
          );
        }),
      ]);
    } catch (error) {
      /**
       * 🔴 `importIntoEmptyTarget` 的 `close` 只在 `openSource()` **成功返回之后**才被赋值，
       * 所以这条失败路径上没人会关掉这个 worker。新加的 `error` 分支让这条路第一次真的可达 ——
       * 判据当场把它抓出来了（`失败的 worker 也要被关掉`）。
       */
      worker.terminate();
      throw error;
    }
    return { store: session.store, close: () => worker.terminate() };
  });
}

/**
 * 把**一个来源**的 op 一次性导入空的目标库 —— **守卫只有这一份**。
 *
 * 五条守卫，每条都对应一类已经见过的故障：
 *
 *  1. 🔴 **只在目标是空库时导入**。否则每次启动都会把旧库再灌一遍，
 *     变成一个**自我复制的数据源**。判据用 `getLastLocalSeq() === 0`
 *     而不是"表里有几条" —— 前者是存储层自己的账，不会因过滤条件而失真。
 *  2. **来源为空就安静返回**。首次安装的用户属于这一类，不该在控制台留噪音。
 *  3. 🔴 用 `appendImported` 而**不是** `appendLocal`：这些 op **不是本机新写的**，
 *     它们带着自己原来的因果与 clientId。用 `appendLocal` 会把它们伪装成
 *     "本机刚产生"，同步层随后对它们的处理就会错。
 *  4. **不删来源。** 迁移期两个来源都可能被读到，删掉就无法回退。
 *  5. 🔴 **失败不阻断启动**，但必须留痕。来源读不出来（版本不符 / 被占用 /
 *     浏览器策略）时，正确行为是"从空库开始"而不是"应用打不开" ——
 *     后者会让用户连导出/反馈的入口都没有；而失败**意味着数据可能要看一眼**。
 */
async function importIntoEmptyTarget(
  target: OpLogStore<Operation<string>>,
  label: string,
  openSource: () => Promise<{ store: OpLogStore<Operation<string>>; close: () => void }>,
): Promise<void> {
  if ((await target.getLastLocalSeq()) > 0) return;

  let close: () => void = () => undefined;
  try {
    const source = await openSource();
    close = source.close;

    const ops = (await source.store.getAllOps()).map((row) => row.op);
    if (ops.length === 0) return;

    const result = await target.appendImported(ops);
    // eslint-disable-next-line no-console -- 迁移必须留下可见痕迹：它是不可逆的数据事件。
    console.info(
      `[heyta] 已把${label}的 ${ops.length} 条 op 导入（新增 ${result.appended.length}、已存在 ${result.skipped.length}）`,
    );
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`[heyta] ${label} 迁移失败，将从空库开始`, error);
  } finally {
    close();
  }
}

/**
 * 初始化引擎。幂等，可并发调用。
 *
 * 🔴 **崩溃恢复在接受任何新写入之前完成。** 顺序不可换：
 * 否则那些"已落盘未应用"的 op 会占着 seq 却永不生效 —— 静默丢数据。
 */
/**
 * 等 worker 交握，但**有上界**（崩溃审计 2026-11-08 · U12 第 4 条 P0）。
 *
 * `createWorkerOpLogSession(...).ready` 只在 worker 正常回一条 ready 消息时 resolve。
 * 而 worker **起不来**是完全现实的一档：本文件 357-367 行记录了 Linux WebKitGTK 6.0
 * 下 `type:'module'` worker 构造即失败的实测；构造失败时 `error` 事件不会让
 * `ready` reject ⇒ 那条 promise **永不 settle** ⇒ `initOpLog` 永不返回 ⇒
 * `main.tsx` 的 `.then`/`.catch` 都不执行 ⇒ root 永不渲染 ⇒
 * 首屏遮罩永久盖着，应用永远打不开。
 *
 * 同一份代码在迁移子路径（`migrateLegacyOpfsSqlite`）里**已经**补了这道
 * `Promise.race + worker 'error'` —— 主路径没有。这里把它提出来给两处共用，
 * 顺带补上 worker 静默死亡（既不 error 也不 ready）的**超时**档。
 *
 * 失败时调用方必须 `worker.terminate()`（本函数不持有生命周期）。
 */
async function awaitWorkerReady(
  session: { ready: Promise<{ clientId: string }> },
  worker: Worker,
  label: string,
): Promise<{ clientId: string }> {
  let onError: ((event: ErrorEvent) => void) | undefined;
  const failed = new Promise<never>((_, reject) => {
    onError = (event: ErrorEvent): void => {
      reject(new Error(`${label}：存储 worker 起不来（${event.message || '无 message'}）`));
    };
    worker.addEventListener('error', onError, { once: true });
  });
  const timedOut = new Promise<never>((_, reject) => {
    setTimeout(() => {
      reject(new Error(`${label}：存储 worker 在 ${String(WORKER_READY_TIMEOUT_MS)}ms 内没有完成交握`));
    }, WORKER_READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([session.ready, failed, timedOut]);
  } finally {
    if (onError !== undefined) worker.removeEventListener('error', onError);
  }
}

/** worker 交握的绝对上界（毫秒）。首次建库实测在秒级，15s 只可能是卡死。 */
const WORKER_READY_TIMEOUT_MS = 15_000;

export function initOpLog(dbName = 'heyta'): Promise<void> {
  if (initPromise !== undefined) return initPromise;

  /**
   * 🔴 失败即失效（崩溃审计 2026-11-08 · U12 第 7 条 P1）。
   *
   * 此前这个缓存**连拒绝态一起缓存**：第一次初始化失败后，此后任何一次调用
   * 都拿到同一个已拒绝的 promise。于是用户即使把问题解掉
   * （关掉占着 OPFS 锁的另一个标签页、腾出配额），也只能**整页刷新** ——
   * 而错误屏此前连"重试"按钮都没有。两处一起修才闭环。
   */
  initPromise = (async () => {
    const backend = resolveStorageBackend();
    const opened = await openStorage(dbName);
    opLogStore = opened.store;

    /**
     * 🔴 **把"这次到底用了哪条存储路径"暴露到 `window` 上。**
     *
     * 不是为了调试方便 —— 是因为**这个切换本身无法从行为上区分**：
     * 两条路径都能让 e2e 全绿，所以"测试通过"证明不了真的切过去了。
     * 静默回退到 IndexedDB 时，一切看起来都正常，只有这一处会说真话。
     *
     * 与 `verify-universal-slice` 里"探针必须自己报出它验的是什么"同一条道理：
     * **可观测的断言 > 间接的行为推论。**
     */
    (globalThis as { __heytaStorage?: unknown }).__heytaStorage = {
      backend,
      clientId: opened.clientId,
    };

    engine = new OpLogEngine({ store: opLogStore, clientId: opened.clientId });
    await engine.recover();
    notify();
  })();

  /**
   * 🔴 失败即让缓存失效（`initPromise = undefined`），下一次调用是一次**真重试**。
   *
   * 只在失败时清：成功之后必须保持缓存（否则每次调用都重新建库）。
   * 注意这里是**再挂一个** catch 而不是把 IIFE 包起来 —— 因为 `initPromise`
   * 必须是那个原始 promise（调用方要 await 它），而清理是副作用。
   *
   * 清理之后必须**重新抛**，否则失败会被这个 catch 吞掉、`initOpLog` 变成
   * "静默成功"，错误屏就不会出现 —— 那是比不重试更糟的形态。
   */
  initPromise = initPromise.catch((error: unknown) => {
    initPromise = undefined;
    // 半初始化的 store/engine 不能留着：下一次重试要从干净的起点开始。
    opLogStore = undefined;
    engine = undefined;
    throw error;
  });

  return initPromise;
}

/**
 * 引擎是否**已经就绪**。
 *
 * 🔴 存在的理由：`requireEngine()` 在未初始化时**抛错**，而"还没初始化"
 * 是一个**完全正常的状态**（冷启动早期、以及任何在 `initOpLog()` 之前
 * 调 `applyAuthToken()` 的路径 —— 测试里就有）。
 *
 * 调用方拿 `try/catch` 兜住它时，那条 catch **分不清**"正常的还没就绪"
 * 与"真的接线坏了"，于是两者打同一句警告 —— 而**噪声里的警告等于没有警告**。
 * 所以这里给一个能先问一句的入口：**先问，再决定要不要把它当异常**。
 */
export function hasEngine(): boolean {
  return engine !== undefined;
}

export function requireEngine(): OpLogEngine {
  if (engine === undefined) {
    throw new Error(
      'op-log 引擎尚未初始化。请先 await initOpLog()（应用入口应已完成）。',
    );
  }
  return engine;
}

/** op-log 存储。同步接线用它读写游标 —— 不要绕过它直接碰 adapter。 */
export function requireStore(): OpLogStore<Operation<string>> {
  if (opLogStore === undefined) {
    throw new Error(
      'op-log 存储尚未初始化。请先 await initOpLog()（应用入口应已完成）。',
    );
  }
  return opLogStore;
}

export function currentState(): MaterializedState {
  const personal = requireEngine().getState();
  // 共享写路由没装上（没登录 / 密钥没解锁 / 这台设备没有共享清单）⇒ 个人状态就是全部状态。
  return shareWiring === undefined ? personal : shareWiring.mergeView(personal);
}

/**
 * 让各 store **重读一次状态**（与 `dispatchIntent` 末尾那一下同一件事）。
 *
 * 🔴 为什么要有这一枚公开的：共享内容能在**个人 op-log 一动没动**的前提下变化 ——
 * 别人写的任务由 M5 那条信号拉回本地日志、或本机的共享写落进 share log。
 * 那些都不走引擎，于是没有任何东西会替界面敲这一下；症状是"数据在盘上、界面不动"。
 * 只在真的拉到/发出内容之后调用（见 `features/share/share-session.ts`）。
 */
export function emitEngineChange(): void {
  notify();
}

/**
 * **共享写路由的接线**（ADR-0067 裁决一 + ADR-0068 裁决二在这一端的落点）。
 *
 * 两件事必须由同一处装配，否则"互相看不见"会以另一种形状回来：
 * 1. **写**：一条意图进个人 log 还是进 share log ⇒ 判据在 app-host（`decideShareWrite`），
 *    这里只负责"把引擎的写入口和 share 通道递过去"。
 * 2. **读**：`currentState()` 交出的是**合并视图**。写侧判据读的也是它 ——
 *    别人建的那条任务只在合并视图里存在；拿个人状态去判会判成"个人"，
 *    于是改动悄悄只落本机，正好是 M2 要关掉的那一格。
 *
 * ⚠️ 这里是**装配**，不是判断：壳里不写"什么算共享的"，一个字都不写（AGENTS §3.5）。
 */
export interface ShareWiring {
  /** share 写通道的晚绑定提供者（密钥是异步解出来的，所以允许返回 Promise）。 */
  readonly channel: ShareWriteChannelProvider;
  /** 个人状态 → 合并视图（实现在 app-host 的 `mergeShareView`）。 */
  readonly mergeView: (personal: MaterializedState) => MaterializedState;
}

let shareWiring: ShareWiring | undefined;
let routedDispatch: ((intent: OpIntent) => Promise<void>) | undefined;
let routedChecked: (<T>(build: CheckedDispatchBuilder<T>) => Promise<T>) | undefined;

export function attachShareWiring(wiring: ShareWiring | undefined): void {
  /*
    🔴 只有**装配真的变了**才 notify —— 这条 return 就是"登录框打字一顿一顿"的修复点。

    同一份 wiring 被重复 attach（尤其"未登录 / 没配服务端"时反复 attach(undefined)）
    不该通知：`notify()` 会叫醒所有 `onEngineChange` 听众，其中 `refreshPendingUpload`
    会写一次 store；而 store 的订阅者 `armWebShareSession` 又会走一遍
    `detach() → attachShareWiring(undefined) → notify()`。三者接起来是**一个自成一圈的环**，
    把 SyncBar（以及挂在它下面的登录 / 注册弹窗）卷进每秒数百次重渲染 ——
    应用里普通输入框不在这棵子树下所以没感觉，登录框每敲一个字符都在跟这个环抢主线程，
    于是"键盘每输入一个字符要过一会儿才跳出来"。

    装配没变 ⇒ 由它派生的 `routedDispatch` / `routedChecked` 也没变，跳过重建与通知都正确。
  */
  if (shareWiring === wiring) return;
  shareWiring = wiring;
  if (wiring === undefined) {
    routedDispatch = undefined;
    routedChecked = undefined;
  } else {
    const ports = {
      personalDispatch: async (intent: OpIntent): Promise<unknown> => requireEngine().dispatch(intent),
      channel: wiring.channel,
      getState: currentState,
    };
    routedDispatch = createShareRoutingDispatcher(ports);
    routedChecked = createShareRoutingCheckedDispatcher({
      ...ports,
      engineDispatchChecked: <T>(build: CheckedDispatchBuilder<T>): Promise<T> =>
        requireEngine().dispatchChecked(build),
    });
  }
  // 装上/摘掉都改变了 `currentState()` 的答案 ⇒ 界面要重读一次。
  notify();
}

/**
 * 记忆层重放事件流时最多回看多少条 op（按本地 seq 的**最近**窗口）。
 *
 * 🔴 **这是一个产品判断，不是性能调参，所以它有名字、有注释、可以被讨论。**
 *
 * 为什么需要上限：`getOpsSince()` 是线性读，全库拉一遍在一个用了两年的
 * 本地库上会变成每次渲染都做一次全表扫描。而 `computeFocusGaps` 只需要
 * **最近**的推迟历史。
 *
 * ⚠️ **截断的含义（必须写清，不许默默截断）**：窗口只覆盖最近
 * `MEMORY_OP_WINDOW` 条 op。若某条任务的"最后一次推迟"发生在窗口之前，
 * 界面会显示 `0` 次 —— 那是**低估**，不是精确值。取 1000 是因为
 * 它远大于"一个人近期改过的截止日期条数"，同时不至于让一次读变成全表扫描。
 * 真正要做精确计数，得先给推迟次数做持久化聚合（本条不授权新增持久化字段）。
 */
export const MEMORY_OP_WINDOW = 1000;

/**
 * 读取**最近**一段 op 窗口，供记忆层推算推迟次数。
 *
 * 三件事值得写下来：
 *   1. `getOpsSince` 返回的是 `StoredOperation`（`{seq, op, ...}`），
 *      领域层的 `MemoryOp` 要的是**裸 `op`** —— 这里替调用方剥掉外壳。
 *   2. 窗口是**按 seq 从后往前**取的：先拿 `getLastLocalSeq()`，再从
 *      `lastSeq - maxOps` 读。⚠️ 直接 `getOpsSince(0, maxOps)` 拿到的是
 *      **最旧**的 N 条（它按 seq 升序切前 N 条），拿它当"最近"是错的。
 *   3. 存储层保证 seq「单调、无空洞」，所以窗口大小是可预期的；
 *      若将来出现空洞，窗口会**少**几条 —— 宁可少算也不假装精确。
 */
export async function readRecentOps(
  maxOps: number = MEMORY_OP_WINDOW,
): Promise<Operation<string>[]> {
  const store = requireStore();
  const lastSeq = await store.getLastLocalSeq();
  const since = Math.max(0, lastSeq - maxOps);
  const rows = await store.getOpsSince(since, maxOps);
  return rows.map((row) => row.op);
}

/**
 * **唯一的写入入口（D4）。**
 *
 * 任何实体变更都必须经过这里。绕过它 = 改动不进 op-log =
 * 永不同步、无向量时钟记录、崩溃恢复无法重放，而界面看起来完全正常。
 *
 * M2 之后它同时是**路由点**：装了共享通道时，判据决定这一条进个人 log 还是进 share log
 * （见 `attachShareWiring`）。没装时逐字等于引擎的 `dispatch`。
 */
export async function dispatchIntent(intent: OpIntent): Promise<void> {
  const routed = routedDispatch;
  try {
    if (routed === undefined) await requireEngine().dispatch(intent);
    else await routed(intent);
  } finally {
    // ⚠️ 失败也通知：共享写是"先发几条、再撞墙"的形状（补一那条标签发布成功、
    // 主 op 失败），而 share 侧的内容变化同样只有靠重读才看得见。
    // 只成功才 notify 的话，界面会停在"发出去了但没有"。
    notify();
  }
}

/** Serialize a state-dependent action decision with the shared engine queue. */
export async function dispatchChecked<T>(build: CheckedDispatchBuilder<T>): Promise<T> {
  const routed = routedChecked;
  try {
    if (routed === undefined) return await requireEngine().dispatchChecked(build);
    return await routed(build);
  } finally {
    notify();
  }
}

/** 应用一批远程 op（3.3 同步客户端会调用）。 */
export async function applyRemoteOps(ops: Operation<string>[]): Promise<void> {
  await requireEngine().applyRemote(ops);
  notify();
}

/* ───────────────────── R19 撤销：⌘Z 必须活过刷新 ───────────────────── */

/**
 * 撤销栈的会话快照（`sessionStorage`）。
 *
 * ## 为什么是 `sessionStorage` 而不是 `localStorage`
 *
 * 撤销是**这一次会话的便利**，不是审计日志（`HISTORY_LIMIT` 的注释也这么写）。
 * 放进 `localStorage` 会让"昨天那次编辑"在明天还能撤 —— 那不是用户按 ⌘Z 的意思，
 * 而反向 op 打的是**今天**的库。`sessionStorage` 天然按标签页隔离、关窗即清，
 * 形状与"会话内"这个语义对得上。
 *
 * ## 为什么存得下
 *
 * 每条只有 `{opId, intent, inverse, timestamp}`，全是普通对象；上限 100 条，
 * 一条任务改动的 JSON 约几百字节 ⇒ 单次快照远低于 5 MB 配额。
 * 配额溢出/隐私模式时**静默降级为"刷新后不可撤"**（try/catch）——
 * 丢掉撤销历史比让整个应用崩掉好。
 */
const HISTORY_SESSION_KEY = 'heyta.undo-history.v1';

/** 引擎不持有 dbName，快照必须自己绑库：换库后旧栈一律作废。 */
type HistorySnapshot = {
  readonly dbName: string;
  readonly undo: HistoryEntry[];
  readonly redo: HistoryEntry[];
};

function readSnapshot(): HistorySnapshot | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(HISTORY_SESSION_KEY);
    if (raw === null || raw === undefined) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const snap = parsed as Partial<HistorySnapshot>;
    if (typeof snap.dbName !== 'string' || !Array.isArray(snap.undo) || !Array.isArray(snap.redo)) {
      return undefined;
    }
    return { dbName: snap.dbName, undo: snap.undo, redo: snap.redo };
  } catch {
    // 旧版本写的形状 / 配额错 / 隐私模式没有 sessionStorage ⇒ 当作"没有历史"。
    return undefined;
  }
}

/** 把当前栈写回会话。**每次撤销/重做之后都要调** —— 否则刷新后栈停在旧位置。 */
export function persistHistory(dbName = 'heyta'): void {
  if (engine === undefined) return;
  try {
    const { undo, redo } = engine.exportHistory();
    const snap: HistorySnapshot = { dbName, undo, redo };
    globalThis.sessionStorage?.setItem(HISTORY_SESSION_KEY, JSON.stringify(snap));
  } catch {
    /* 见上：降级为"刷新后不可撤"，不影响本次会话。 */
  }
}

/**
 * 初始化之后把会话里的栈装回引擎。
 *
 * 🔴 **`dbName` 不匹配就不装** —— 换库（切账号、销毁重建）之后旧栈里的反向 op
 * 指向的是另一个库的实体，装回去只会得到一串 `stale`，而用户会以为"撤销坏了"。
 */
export function restoreHistoryFromSession(dbName = 'heyta'): void {
  const snap = readSnapshot();
  if (snap === undefined) return;
  if (snap.dbName !== dbName) {
    clearPersistedHistory();
    return;
  }
  requireEngine().restoreHistory(snap);
}

export function clearPersistedHistory(): void {
  try {
    globalThis.sessionStorage?.removeItem(HISTORY_SESSION_KEY);
  } catch {
    /* 没有 sessionStorage 就没有要清的东西。 */
  }
}

/** 撤销最近一次写入，并把结果栈写回会话。 */
export async function undoLast(): Promise<UndoOutcome> {
  const outcome = await requireEngine().undo();
  persistHistory();
  notify();
  return outcome;
}

/** 重做最近一次被撤销的写入。 */
export async function redoLast(): Promise<UndoOutcome> {
  const outcome = await requireEngine().redo();
  persistHistory();
  notify();
  return outcome;
}

/** ⌘Z 是否可用（按钮与快捷键共用同一个读数）。 */
export function currentHistoryState(): HistoryState {
  return requireEngine().historyState();
}

/**
 * 从一段导出文本**还原到空库**。
 *
 * 🔴 产品语义（能不能导、导到哪里、结果对不对）全在 `@heyta/app-host` 的
 * `parseExportDocument` / `restoreIntoEmptyTarget`。这里只做两件宿主该做的事：
 *
 *   1. **把本地 op-log 递给它** —— 还原要能读"日志里有什么"来决定是否拒绝；
 *   2. **成功后通知各 store 刷新** —— 不通知的话数据在库里、界面不动，
 *      用户会以为还原没生效（同 `dispatchIntent` 的理由）。
 *
 * ⚠️ 它**绝不**先清库：目标非空时 `restoreIntoEmptyTarget` 在写之前就拒绝，
 * 本函数只是如实把结果转发给界面。
 */
export async function restoreFromExport(text: string): Promise<RestoreExportResult> {
  const parsed = parseExportDocument(text);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason, detail: parsed.detail };
  }

  const result = await restoreIntoEmptyTarget(
    // 🔴 只交引擎，不再交 `readOpLog`。空库守卫要的是条数，
    // 而 `(await requireStore().getAllOps()).map(...)` 会在用户点"还原"的那一刻
    // 把本机整库连密文正文搬进内存数一遍。`engine.countStoredOps()` 走计数。
    { engine: requireEngine() },
    parsed.document,
  );
  if (result.ok) notify();
  return result;
}

/** 仅供测试：重置模块级单例。 */
export function __resetOpLogForTests(): void {
  engine = undefined;
  db = undefined;
  opLogStore = undefined;
  initPromise = undefined;
  // 只丢引用，不在这里 terminate（重置是给下一段测试用的，不是销毁路径）。
  storageWorker = undefined;
  // 共享路由同理：留着它，下一段测试的 `dispatchIntent` 会去问一枚已经不存在的通道。
  // 这里**不**走 `attachShareWiring(undefined)` —— 那会 notify()，而重置的下一刻引擎是空的。
  shareWiring = undefined;
  routedDispatch = undefined;
  routedChecked = undefined;
  // ⚠️ **不要清空 listeners。**
  // 订阅是模块级注册的（各 store 在模块加载时订阅一次），
  // 清空之后重新 initOpLog() 也不会再注册 —— 于是重置一次之后
  // 所有 store 永久失去同步，界面看起来正常但数据不再更新。
  // 这是我实际踩到并修掉的一个 bug。
}
