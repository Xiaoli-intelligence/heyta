# 产品指导原则（2026-11-08 产品负责人口头拍板，落字为准）

> **地位**：这一份是**产品决策的原则层**。它来自产品负责人对
> [逆向学习→PRD](reverse-learning-to-prd-2026-11.md) 的口头批复，已逐条确认。
> 后续任何需求、ADR、界面改动**与它冲突时，以它为准**；要变更它，需要产品负责人重新拍板。
>
> **为什么单独成文**：这些判断散落在对话里会漂（本仓多次发生过）。落成文档后，
> 它可以被 ADR、PRD、规则文件引用，也可以在门禁里变成判据。

---

## 0. 一句话总纲

> **80% 以上的用户是普通用户。界面保持简洁，重信息放文档中心；
> 产品决策优先参照滴答清单（被验证过的方式）；我们抄"他做了什么"，不抄"他长什么样"。**

---

## 1. 界面简洁三原则（写死，写 UI 之前先读）

| # | 原则 | 具体约束 | 判据（建议） |
|---|---|---|---|
| **J1** | **重的信息不进界面** | 长说明、原理性解释、协议细节、隐私机制说明 → **文档中心**。想知道的用户自己去查 | 新增说明文字时，先问"这是不是操作必需"；不是 → 进文档中心 |
| **J2** | **少用 tooltip / 问号图标** | 尽可能减少 `?`、tooltip、hover 说明的使用量。tooltip 是"界面写不下才用"的兜底，不是常规手段 | 现量基线见 §1.1（**2026-11-08 实测，口径逐条写明**）：真靶子是**重复与背景知识**，不是长度 |
| **J3** | **界面默认自解释** | 一个控件需要 tooltip 才能看懂，**优先改控件**（文案/位置/形态），而不是加说明 | 提 PR 加新 tooltip 时，必须同时说明"为什么不能改控件本身" |

> **定位**：这三条与 [`ux-principles.md`](../agents/ux-principles.md) 是**同一族**——
> 那份管"结构怎么摆"，这份管"信息放多少"。**放哪一层的问题归 [`entry-layers.md`](../agents/entry-layers.md)。**

### 1.1 J2 的现量（2026-11-08 实测，口径写在每一行里）

| 测什么 | 口径 | 读数 |
|---|---|---|
| `title=` 属性（原生 tooltip） | `grep -rn 'title="' apps/web/src --include=*.tsx`（排除 spec） | **0** —— 一条都没有 |
| `<Tooltip>` 组件 | 同范围搜组件名 | **0** —— 项目里没有这个东西 |
| 真正在用的说明气泡 | `SettingsInfoTip` 的调用点 | **76 处**，分布在 **21 个文件**（`AiSettings.tsx` 8 处最多） |
| 其中「可直接测量」的（`text` 是字面词条 key） | 36 条（另 40 条经中间变量传，本轮没join） | 长度分布：**>120 字符 0 条**；80–120 **1 条**；≤80 **35 条** |
| 最长那一条 | `web.ai.settings.supply.note`，zh-CN 字符数 | **102** |

**三条结论（它们改变了 J2 的做法）：**

1. **没有 `title=`、没有 Tooltip 组件** —— 说明"少用原生 tooltip"这条在 heyta 已经没有靶子。
   全部说明都走**自定义气泡**（`SettingsInfoTip`），那是 2026-10-24 产品负责人自己要求的形式
   （"不应该是个问号吗？就是应该是一个 tooltip"）。🔴 **所以 J2 与那次决定不冲突**：
   那次反对的是**三行长句常驻在面板上**，J2 反对的是**问号太多**，两件事。
2. **问题不是长度**：35/36 条 ≤80 字符，没有一条 >120。
   而**最长的那一条恰恰不能删** —— `web.ai.settings.supply.note` 讲的是"走托管时内容会在服务器上解开明文"，
   属 [`hard-constraints` §3.7.2](../agents/hard-constraints.md) **要求必须出现**的披露。
   ⇒ **"减少说明文字"不许以删披露为手段。**
3. ⇒ **真正的靶子是两件事**：① **重复**（同一条规则在多个面板各说一遍）；
   ② **背景知识**（请求者能自己查到、或第一次用过就再也不需要的解释）。
   每删一条都要过"这是不是『现在必须知道』"这一问，否则就是把可读性换成整洁。

### 1.2 已做的减法（2026-11-08，三条 + 三类靶子）

现量：说明气泡 JSX 调用点 **49 → 45**（口径 `grep -rho "<SettingsInfoTip"`）。

| 删掉 | 属于哪类 | 为什么它该走 |
|---|---|---|
| `HelpPanel` 的 `tip-about` | **重复** | 气泡的 `text` 与紧邻的**可见那一行是同一条词条** —— 同一句在同一位置渲染两遍 |
| `ProfileOverview` 的 `tip-profile-overview` | **复述界面** | 正文「查看你的身份、近期状态和成长进度。」= 把这一屏已经摆出来的再说一遍 |
| `DataSettingsPanel` 的 `tip-data-backup` | **复述分区功能** | 正文描述"备份/还原"，而同一屏紧接着就是导出/导入按钮，各自写着干什么 |

**三类靶子的判据（下一轮照这个过）**：

1. **重复** —— 同一句话在同一位置出现两遍（通常是 `label`/`text` 与可见文字撞车）。
2. **复述界面** —— 内容是把用户已经看到的控件再说一遍。
3. **复述分区功能** —— 说明的是"这块分区是干什么的"，而分区里的按钮已经自解释。

**第四类靶子（2026-11-08 新识别，与前三类处置不同）**：**在解释一个已经不存在的东西**。
例：`web.ai.assistant.hint` 写「只读档只查询不写入；执行档会自动完成低风险写入…」，
而 ADR-0082 的标题就是「内置助手**不设权限档**：删掉 `assistantTier`（只读 / 执行）」。
它不是"多余"，是**过期的事实陈述** —— 处置是**连同它描述的对象一起删**，
不是改写、也不是保留。判别方法：**这个控件现在还在不在**。

🔴 **不许删的一类**：`hard-constraints` §3.7.2 **要求必须出现**的披露
（例如"走托管时内容会在服务器上解开明文"）。这一条边界在 R15 那次撞过 ——
删它等于把真实取舍藏起来，比多一枚问号严重得多。

⚠️ **判据不在长短**：`迁移` 那枚气泡保留，因为写的是**步骤**（"先查看预览，再合并"），
用户要记住一个顺序。**要不要用户记住顺序**才是分界线，字数是噪音。

### 1.2.1 `AiSettings.tsx` 最后 3 枚逐条判（2026-11-09）

`AiSettings.tsx` 原有 8 枚，前 5 枚已判（其中 1 枚以第四类删掉）。
剩下 3 枚按 §1.2 过一遍，**结论是 2 保留 / 1 只删半句**：

| 气泡 | 正文 | 判定 | 依据（可复核） |
|---|---|---|---|
| `tip-ai-supply` | `web.ai.settings.supply.note`：地址来自「同步」/换服务器跟着换/不用在这里改 + **走托管时内容在我们服务器上解开明文** | **保留** | 后半截是 §3.7.2 **要求必须出现**的披露，不许删。前半截不是"复述界面"：托管端点由 `withManagedEndpoint()` 每次合成，而它在端点列表里**长得可以改**（`routing.endpoints` 含合成的那条，改完下次合成会被覆盖）⇒ "不用在这里改"是**防坑**，不是背景知识 |
| `tip-ai-key-notice` | `web.ai.settings.keyNotice`：浏览器无钥匙串/关掉刷新要重输 + ~~桌面端存系统钥匙串~~ | **第四类：删掉第三个分句** | 那句话是**假话**，且在它自己所处的界面上就假：桌面 GUI 载的就是 `apps/web/dist`（`apps/desktop/src/main.ts` 的 `resolveWebRoot()`，ADR-0037），`apps/web/src/App.tsx` 恒用 `createSessionSecretStore()`（内存 `Map`）；全仓唯一有钥匙串的壳只给 E2EE vault root 注入桥（`vault-root-keychain.ts`），AI 密钥没有桥。`ADR-0010 §3.6` 的平台表把钥匙串指向 `apps/node-host`（**CLI 宿主**）—— 这句当初是从 CLI 那一行抄过来的。前两句保留（关掉要重输 = 现在必须知道的后果，`ai-settings.spec.tsx:452` 也钉着） |
| `tip-local-api-token` | `web.ai.settings.localApi.token.hint`：token 防的是本机其他程序、不是网络攻击；没有它任何程序能读走全部任务 | **保留** | 四类里没有一类成立：不是重复（`validateLocalApiConfig` 的报错句只在"打开但没填"那一刻出现在另一处）、不是复述控件、不是在解释不存在的东西（token 闸还在，威胁模型仍真）。而它是这一格**唯一**说"这个令牌在防谁"的句子，用户正要往里贴一枚凭据 ⇒ 属"现在必须知道" |

⇒ 现量：说明气泡调用点仍 **45**（`grep -rho "<SettingsInfoTip" apps/web/src`）。
`AiSettings.tsx` 8 枚至此**全部判完**，不再有"待判"。

### 1.2.2 全仓 45 枚扫完一遍（2026-11-09 续）：删 1 枚 + 改 4 处

口径：`grep -rn "<SettingsInfoTip" apps/web/src --include=*.tsx` 逐条读正文（含经 prop 传的 4 处），
按 §1.2 四类靶子判。**复述分区功能这一类现量 0** —— 前几轮已清空；剩下的"复述"都在长句首句、
同句后半段带代价或顺序，故归保留。

| 处置 | 对象 | 属于哪类 | 依据 |
|---|---|---|---|
| **删**（整枚） | `MemoryPanel` 的 `tip-memory-forgotten-${id}` | 复述界面 | 正文只有「我不会再用这一条。」，而分组标题「你已忘记」+ 右侧「恢复」按钮已经说完；且它是**列表内每项一枚**：N 条偏好 = N 枚零信息问号 |
| 删半句 | `web.ai.settings.managed.offer/rest` → 合并为 `managed.lead` | 第四类（过期陈述） | 「还会来 / 这个版本界面还没挂上开关 / 这里点不动」已被同屏证据推翻：托管单选可点、pending 提示、合成端点都在；只留 §3.7.2 那句明文披露 |
| 去重 | `web.memory.off` 删掉开头的「记忆已关闭 —— 」 | 重复 | 与同一 `<p>` 里渲染的 `offShort` 逐字重复 |
| 去重 | `SubscriptionPanel` 的 `statusView()` 两支 | 重复 | `hint` 被设成 `localData`，渲染处又无条件拼同一词条 ⇒ 同一气泡里同一句印两遍 |
| 删半句 | `common.sessions.intro`、`web.passkeys.lead` | 复述界面 | 都以「这里列出…」开头 —— 复述的正是同一枚 `?` 紧跟的那行标题（「登录设备」/「通行密钥」）。留下的半句是**后果**（退出后要重登 / 删一条不影响其它设备）。英文那两版本来就没有这半句 |
| 改（非删） | `web.ai.settings.features.hint` 那句「列表顺序就是尝试顺序」 | 第四类（**假话**） | 实际是点选顺序（`toggleRoute` append）⇒ 选了改**行为**：新增 `normalizeRouteOrder()` 让数据服从那句承诺（改文案等于要求用户记住点击历史，违反 J3） |

现量：说明气泡调用点 **45 → 44**。三条判据能红的实证：
① 把 `hint: localData` 加回 ⇒ 新测试数到 2 次 ⇒ 红；
② 把「这里点不动」塞回 `managed.tail` ⇒ 托管那条测试红；
③ 把 `normalizeRouteOrder` 摘掉 ⇒ 顺序测试红。三条都还原后重跑全绿。

### 1.2.3 全仓账本：44 处各自的"为什么留着"（2026-11-09）

口径：`grep -rn "<SettingsInfoTip" apps/web/src --include=*.tsx`（现量 **44**）。
行号会漂，所以**按 `testId` 登记**（那是稳定的）；"还剩多少"由上面那条命令现量，别抄数字。

按"留着它是因为用户**现在必须知道**什么"分组 —— 一个人读这份表就能复核每一条：

| 留下的理由 | 成员（`testId`） |
|---|---|
| **披露**（§3.7.2「做了什么 + 代价是什么」：明文/密文、发给谁、留存、撤销后果） | `tip-ai-supply`、`tip-managed-ai`、`tip-ai-key-notice`、`tip-local-api-token`、`tip-inbound`、`tip-inbound-credential-${rule.id}`、`tip-inbound-draft-${eventId}`、`tip-sync`、`tip-sync-encryption`、`tip-sync-password`、`tip-sync-account`、`tip-vault`、`tip-vault-devices`、`tip-vault-recovery`、`tip-vault-legacy`、`tip-encryption-placement`、`tip-profile-local-only`、`tip-widget-push`、`tip-close-account`、`tip-subscription-status` |
| **顺序 / 步骤**（用户要按这个次序做） | `tip-data-migration`（先预览再合并）、`tip-email-change`（新旧邮箱各点一次）、`tip-inbound-test-send-once`（试发只在签发那一次可用） |
| **输入格式 / 取值范围**（不写就填错） | `tip-inbound-draft-${eventId}`（日期格式与时区）、`tip-sync-token`（令牌从哪来） |
| **不可逆 / 破坏性动作的代价** | `tip-password`、`tip-password-set-consequence`、`tip-password-consequence`、`tip-memory-off`（关掉之后 AI 拿不到什么） |
| **选择依据**（这个选择会决定什么，控件本身看不出来） | `tip-ai-features`（点选顺序 = 尝试顺序）、`tip-local-api`（默认关 + 逐工具授权）、`tip-export-json` / `tip-export-markdown`（含什么/不含什么）、`tip-subscription-plans` / `tip-plan-${id}`（一次性 30 天、叠加、不自动扣款）、`tip-subscription-pricing`（自托管永久免费）、`tip-widget-push`（只影响 Windows） |
| **语义澄清**（两个东西容易混，混了会做错事） | `profile-nickname-why`（昵称 ≠ 登录标识）、`tip-memory-gap`（标了优先级却没投入 ⇒ 落差怎么算的）、`tip-profile-achievements`（中断不清零）、`tip-detail-pane`（窄窗自动收起，去哪找回来） |
| **原语**（一处调用点承载多个消费者，逐个在各自调用处判过） | `tip-${id}`（AiSettings 的 `Toggle`）、`props.tip.testId`（PasswordPanel 的 `PasswordField`）、`${testId ?? 'notice'}`（`SettingsNotice`） |

⚠️ **判定不是"看着有用就留"**：每一条都先过 §1.2 的四类靶子——
`重复`/`复述界面`/`复述分区功能` ⇒ 删；`在解释一个不存在的东西` ⇒ 连对象一起删；
只有落到上表某一格（或 §3.7.2 的披露）才留。本轮据此删了 1 枚、改了 8 处（见 §1.2.2）。

### 1.3 剩余工作（下一轮直接照这张单子做）

| # | 事 | 起点 |
|---|---|---|
| 1 | 继续 J2：全仓 45 枚已扫过一遍（§1.2.2），现量 **44** 处。"保留"不是没判，是判过 | 下一批候选：`PasskeyPanel`（"这里列出…"首句）、`SessionsPanel`（同形）、`ProfileOverview` 的 `achievementsHint`；三处 `label` = `text` 见 #4，两处 `?` 锚点错位见 `check:tip-adjacency` 账本 |
| 2 | 字号 13px | §3.2：需 `TEXT_STYLES` 加语义档 + **删一个现有档**（候选 `xl`）+ 逐屏截图 |
| 3 | RN preset 轴 | §4.1：给 `resolveHeytaUiTheme()` 加 preset 轴，**不许抄 CSS** |
| 4 | `label` 与 `text` 同词条（3 处） | 可访问名等于正文，读屏会念两遍 —— 小毛病，已记录 |
| 5 | ~~站点文案里同一条过期说法~~ **已判：不做**，理由见下 | `site.docs.privacy.s3p3` / `s4p1` 仍写"只读档不能写、执行档…"（ADR-0082 已删权限档）。**这是对外隐私披露文案**，改它要过 `check:legal-*` 那套口径复核 —— **措辞不由 agent 自主决定**。⚠️ 注意这不是"因为合规所以不做功能"（§0.1 禁止的那种）：产品侧的风险闸门**早就实现了**，过期的只是**一句话**。区别在于：功能归产品，**已发布的对外承诺归法务口径** |
| 6 | `web.ai.assistant.hint` 已删、`web.ai.chat.hint` 已删（**死词条**：只在 dist 类型声明里，无活消费者） | — |
| 7 | 🔴 **待法务口径复核**：`packages/legal/src/documents/personal-info-list.ts` 里同一句「on desktop and CLI hosts the secret lives in the system keychain」 | 与 §1.2.1 第二行**同一个事实错误**（桌面 GUI 载的是 web 产物，密钥只在内存）。**不在本轮改动范围**：那是对外披露文案，走 `check:legal-*`。改动方向建议：限定成「CLI 宿主」，或等桌面 GUI 真的接上钥匙串再说 |

<a id="product-interaction"></a>

### 1.4 主工作区的导航与交互

**一个去处只有一个固定导航位置。** 2026-12-15 确认，主工作区统一从侧栏进入模块、选择范围和切换任务布局。优先复用已有行及其操作区。页头、正文和「更多」菜单不得再复制侧栏已有的去处，也不为同一批数据的另一种排布增加一级入口。窄屏折叠时，打开的是同一套范围选择。无常驻侧栏的宿主沿用已有主导航，保持相同的目的地和返回路径。

先问操作会改变什么，再决定放在哪里。

| 用户意图 | 所属位置 | 验收例子 |
|---|---|---|
| 去另一个模块 | 侧栏主导航，低频项由同一份目录折叠 | 从日历去时间线再回来，原来的月份还在。关闭时间线模块后，日历也没有绕行入口 |
| 换一批任务 | 侧栏范围行 | 选择清单后，高亮、标题和内容属于同一份清单 |
| 换一种方式看这批任务 | 当前范围行的「⋯」 | 列表和看板来回切换，不改任务归属、完成状态或筛选。需要扩大范围时，选项必须写明「全部任务 · 按清单分列」 |
| 操作当前内容 | 靠近受控对象 | 日历翻页和日周月年控制时间范围。排序、多选、打开侧栏和收起详情留在当前页。局部设置分组不承担跨模块跳转 |
| 快捷访问 | 搜索、键盘和系统菜单复用同一动作与可见性 | 快捷操作服从模块开关和权限，不建立独立的一套目的地 |

以下是从[入口分层](../agents/entry-layers.md)、[设计系统行为](../reference/design-system-behavior.md)和[本地优先约束](../agents/hard-constraints.md)归纳的跨页面判据。具体尺寸、颜色和控件实现归设计系统。

- **状态可辨认。** 区分当前选择、键盘焦点和任务完成。空数据给可执行的第一步，筛选无结果给调整范围的路径。加载中、权限不足和读取失败要有各自的反馈。
- **操作能完成也能退出。** 拖动要有点击、触摸和键盘可达的等价操作。关闭临时面板后恢复合理焦点。可撤销的移动提供撤销，失败时保留输入并允许重试。
- **结果有依据。** 本地保存、等待上传和远端确认分别表达。已配置同步的设备在线提交后主动发送，断网保留待发操作，恢复连接再发送。未登录、拒收、冲突不能显示为已同步。
- **跨端保持相同结果。** 适配宽度和输入方式时保留范围、可用动作及返回路径。验证正常、空、禁用与异常状态，分别检查键盘、触摸、窄屏和刷新恢复。

新增或调整入口，先用本节判断归属，再查[实施与验证范围](../reference/design-system-behavior.md#navigation-checks)。按日期记录的旧方案与本节冲突时，当前主工作区按本节执行。

<a id="task-information"></a>

### 1.5 任务信息如何取舍

| 原则 | 用户能观察到的行为 |
|---|---|
| 每栏只承担一个选择 | 左侧依次选择模块和任务范围，中间操作任务，右侧编辑选中对象。切换范围后不残留上一份清单的详情 |
| 相同概念只有一种含义 | 收集箱只含未归类待办，全部任务包含已归类和未归类的待办。两种范围共用一个侧栏位置，标题、数量、任务和看板按同一规则计算 |
| 上下文已经说明的信息只出现一次 | 在单清单内省略相同的清单名，在日期分组内省略当天日期。跨清单保留归属，跨日保留起止日 |
| 先展示影响行动的信息 | 标题、具体时间、时段和逾期优先。全天任务不虚构时刻，未排期任务不虚构日期 |
| 逐步展开 | 有备注时显示首行正文，选中后查看全文和编辑工具。宽屏选中前后列表宽度保持稳定，窄屏返回原范围 |
| 辅助工具由用户唤起 | 无选中时保留安静的详情区。助手从侧栏打开，展开和收起保留草稿，退出后回到原来的任务上下文 |

验收时让同一条任务分别出现在单清单、跨清单、日期分组和看板中。改变展示方式不能改变任务数据。范围变更必须让用户在操作前就能判断哪些任务会出现。

### 1.6 建议与确认

在用户已经打开的工作区给出一个可执行的下一步。显示影响决定的依据，如截止时间、前置任务或日程冲突。打开建议和调整预览不写入任务。用户确认时再校验可用性，保留原截止时间，并允许在当前详情撤销。建议沿用现有详情和侧栏，遵循[选择器与局部确认规范](../reference/design-system-behavior.md#select-controls)。具体规则见[任务排期](goal-timeline-rework.md#task-planning)。

### 就地处理，保留正在浏览的内容

操作一条任务时保留原清单、筛选和正在查看的详情。快捷操作和详情遵循[同一套交互规则](../reference/design-system-behavior.md#task-actions)。只有用户明确打开任务或进入关系编辑时才切换详情。导航统一留在侧栏。

- 复制沿用原清单、内容、标签、优先级、预计时长和检查项。副本不继承排期、提醒、重复、指派和父级。
- 开始专注前先检查已有计时，保护正在运行或暂停的任务。用户隐藏了番茄钟时，计时期间在原侧栏临时显示返回入口。结束并离开后遵循用户的显示设置。见[复制与专注回归](../../e2e/tests/task-action-focus.spec.ts)。

## 2. 产品决策参照滴答清单（参照，不是照抄）

| 规则 | 内容 |
|---|---|
| **R-A** | 产品方向的决策，**优先查滴答清单是怎么做的**。它被大量用户验证过，是活的参考实现 |
| **R-B** | **"不抄"指的是不抄它的表达**（文案、视觉、像素）；**"参考"指的是它实现的功能与用户旅程**。有前人实践 = 被验证的方式 |
| **R-C** | 它的功能，凡是**用户旅程有价值**的，我们都可以做 —— 但按 [逆向→PRD §3](reverse-learning-to-prd-2026-11.md) 的 A–F 六条判据过一遍，别把"它做了"当理由 |
| **R-D** | **"153 个窗口不必对齐"** —— 那是它的实现粒度，不是用户旅程。粒度裁决维持 [PRD §3](ticktick-parity-prd-2026-11.md)：「按用户能叫出名字的一次操作」 |

### 2.1 活体取证流程（固定，按本节执行）

取证优先级：**已有静态取证（`/tmp/rea-lab` 638 份 XAML、菜单 55 项）→ 活体截图**。
静态读不到、或需要确认"用户真实看到什么"时，按下面流程走：

1. **确认在装**：`ls -d /Applications/TickTick.app`（本机 8.2.03，含 Widget 扩展）
2. **确认在跑**：`pgrep -lf TickTick`；没跑就 `open -a TickTick` 等 3 秒
3. **找窗口**（关键一步，`screencapture -l <窗口id>`，**不要**用 `screencapture -x` 全屏 —— 全屏截到的是最前面那个窗口，本机最前往往是微信）：

   ```bash
   cat > /tmp/winlist.swift <<'EOF'
   import CoreGraphics
   import Foundation
   let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
   if let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] {
     for w in list {
       let owner = w["kCGWindowOwnerName"] as? String ?? "?"
       if owner.contains("滴答") || owner.contains("TickTick") {
         print("\(w["kCGWindowNumber"] as? Int ?? -1) | \(owner)")
       }
     }
   }
   EOF
   swift /tmp/winlist.swift
   ```

4. **截图**：`screencapture -l <窗口id> -x /tmp/tick.png`（窗口级，不抢前台）
5. **窗口不在列表里** = 它运行但窗口关着。先 `open -a TickTick`，再不行 `open "ticktick://"` 兜底（URL scheme 能把主窗拉起来，本轮验证有效）
6. **入库**：证据存 `docs/research/evidence/ticktick-live-<日期>/`，命名 `<what>-<view>.png`，**每张图要有 sha256**
7. **纪律**：截图是**读**，不是写——不许用它登录、改设置、点按钮；每次取证记"看了哪几屏、得出什么"

### 2.2 本轮活体取证的第一批结论（2026-11-08，滴答 8.2.03 macOS 版）

证据：[`evidence/ticktick-live-2026-11/main-today-view.png`](../research/evidence/ticktick-live-2026-11/main-today-view.png)（sha256 `f07b57d4…`）

| # | 结论 | 与已有取证的关系 |
|---|---|---|
| **L1** | 🔴 **侧栏没有「全部任务」**。顶层五项 = 今天 / 最近 7 天 / 收集箱 / 已完成 / 垃圾桶；下面三组 = 清单 / 过滤器 / 标签 | **推翻 [P2 界面地图 :152](../research/ticktick-surface-matrix.md) 那格"未核实"的两种可能**：它不是菜单项也没藏在侧栏 —— **它根本没有这个入口**（`List` 菜单的 `All` 在 macOS 主窗不可达） |
| **L2** | **行是三段式**：标题行 / 元数据行（`收集箱 11月5日`）/ 可选描述行 | [P10 §8 #1](../research/ticktick-ux-ia-and-entry-paths.md) "行模板长什么样"从未核实的两格，现在有活体证据 |
| **L3** | **逾期组头带「顺延」**，与 heyta 2026-09-30 做的分组头**同构** | 补强（不是新发现）：说明那次的决策方向对 |
| **L4** | **空态是插画 + 引导文案**（右栏大插画），且**侧栏的「清单」「过滤器」分组自带一句说明**（"用清单来分类收集、组织和管理你的任务…"） | 注意：**它自己就在侧栏放了说明文字** —— 与本文件 §1 J1/J2 有张力，**我们的裁决是 J1/J2 优先**（那条说明是它的新手引导，不是常驻信息） |

---

## 3. 表达力：字号档位采用滴答的五档

产品负责人原话：**"我们的三个字号太统一了，很难表达信息的轻重级别，需要学习它的档位划分。"**

### 3.1 现量（为什么这条成立）

> 🔴 **2026-11-08 更正**：本节此前写过「`--ht-font-size-md` 已登记但 app CSS 消费 **0** 次」。
> 那句话**口径错了、结论也错了**，现按实测重写。错误的原因是只搜了**手写 CSS**，
> 而 13px 走的是**生成的语义类**（`packages/design-system/generated/typography.css`，
> 由 `TEXT_STYLES` 生成）—— 只查前者必然读成"没人用"。

| | 滴答（两端独立收敛） | heyta 现状（口径见下） |
|---|---|---|
| 主力档 | **5 档 `11/12/13/14/16`**，占 88.8%（macOS）/ 88.0%（Windows） | `sm`(14) **104** 次 + `xs`(12) **88** 次 ⇒ 正文与密集文字挤在两档 |
| 13 档 | **第一大档**（macOS 40.9% / Win 28.3%），是它的**正文档** | `--ht-font-size-md` 在手写 CSS 里 **0** 次；**只在 `.ht-type-group-label`（分组标题）这一条语义类里出现，8 处消费** |
| 其余档 | — | `2xs`(11) 29 次 · `base`(16) **22** 次（偏少）· `lg`(18) 19 次 |
| 表达力 | 五档撑起"标题/正文/辅助/元数据/极小"五级 | **五档都在，但 13 只承担一个角色**（分组标题）；"次级正文/元数据行"这一级没有档位，只能借 12（偏小）或 14（偏大） |

**口径（三条，缺一条就会读错）**：
1. 「手写 CSS 次数」= `grep -rn "var(--ht-font-size-X)" --include=*.css apps packages` 排除 `dist/` 与 `generated/`；
2. 「语义类消费次数」= 搜 `.ht-type-*` 在 `*.tsx`/`*.ts` 里的出现次数（3 / 23 / 8 / 10 / 29 / 0 分别对应 screen-title / section-title / group-label / headline / row-title / body-caption）；
3. 两端读数**不可跨端比绝对值**：滴答 macOS 的 13 是 13pt、Windows 的 13 是 13 DIP = 9.75pt，同一数字物理差 25%。

**因此真正的缺口是**：不是"缺档位"（五档齐），也不是"没人用"（8 处在用），
而是 **13px 只有一个语义角色**，撑不起用户说的"信息轻重"。要补的是**角色**，不是新 token。

### 3.2 当时的决策：**暂不做**（2026-11-09 已做 —— 见本节末「换了一条不属于『加档』的路」）

我按"给 13px 补第二个角色（设置页说明句 14 → 13）"实施过一次，**被三道门禁逐条打回**，
已全部回退。这不是"遇到阻力"，是**仓库里早就写好的预算**在起作用 —— 记清楚，下一个人不用再试一遍：

| 撞上的规则 | 原文（门禁输出） | 说明 |
|---|---|---|
| `check:surface-budget` 单文件档位上限 | `/apps/web/src/styles/app/ai-panels.css 用了 6 档字号（单文件上限 5）` | 那个文件原本恰好 5 档（2xs/xs/sm/base/lg），加 md 就 6 |
| `check:surface-budget` 全局档位上限 | `apps/web 的样式表一共用了 7 档字号（上限 6）：2xs/base/lg/md/sm/xl/xs —— 加一档必须先删一档` | 全局 6 档已满 |
| `check:design` 禁止自拼排版 | `web 壳出现 1 处档位表外的成对自拼排版（字号+字重同写）：ai-panels.css:336 [md+medium] .ht-settings__subtitle` | 我用"合并相邻档"腾预算，结果生成了 11 个语义档之外的组合 |

**⇒ "加一个字号档"在这个仓库里不是一行 CSS，而是一次设计系统变更**，至少要同时做三件：
① 在 `TEXT_STYLES` 里新增语义档并让它**整条消费**（JSX 加 `.ht-type-*`），不能手拼字号+字重；
② 同时**删掉一个现有档**（规则原文："加一档必须先删一档"）—— 候选是 `xl`(20)，它全 web 只有 3 处，
且与 `lg`(18) 只差 2px，正是那条规则嫌的"相邻两档只差 1–2px"；
③ 逐屏看截图（`ui-acceptance` 的硬规定），因为这是视觉回归。

⚠️ **当时没做的原因就写在这**：②③ 都超出"顺手接线"的范围，而①是 D 包（视觉）的活。
**"五档值得采用"这个方向没有被否掉** —— 被否掉的是"用一行 CSS 实现它"这个做法。
（2026-11-09 的做法见本节末：不动 20/24/30/36，让 `base` 退出手写 CSS 腾出那一格。）

#### ✅ 2026-11-09 已做（换了一条不属于"加档"的路）

原决策"暂不做"成立的前提是：**要让 13px 进设置页说明句，就得在 `ai-panels.css` 里多一档，
而那个文件已在 5 档上限**。这一轮走的是另一条：

| 步 | 做了什么 | 读数 |
|---|---|---|
| 1 | `.ht-settings__cardTitle`（`base` 16/medium）**全仓零消费者**（`grep -rl … --include=*.tsx` = 0）⇒ 删掉这条死规则，`ai-panels.css` 腾出一档 | 5 档 → 5 档（换了内容） |
| 2 | `.ht-settings__hint` 字号 `sm`(14) → `md`(13) —— **13px 的第二个角色：设置页说明句/读数行** | 实测 `getComputedStyle` = **13px** / 行高 19.5 |
| 3 | 全局档位上限还差一格：`base` 从**手写 CSS** 里彻底退场 —— `.ht-empty__title`、`.ht-settings__account-gate-title`、`.ht-settings__admin-h4` 三处改吃语义档（`ht-type-row-title` / `ht-type-headline`），CSS 里只留颜色与间距 | 全局 6 档：`2xs/xs/sm/md/lg/xl`（**xl 未动**，符合"不动 20/24/30/36 display 档"） |
| 4 | `check-hardcoded.mjs` 的 `PAIRED_TYPOGRAPHY_ALLOW` 删掉两条已失效的组合（`base+medium` / `base+semibold`）——那张表只许变小 | 门禁 rc=0 |

**证据**：真跑真图（`pnpm --filter @heyta/web dev` + Playwright 1440×900@2x）——
设置「功能与 AI」改前/改后各一张、收件箱空态一张；`getComputedStyle` 实测
`.ht-settings__hint` = **13px/19.5**、`.ht-empty__title` = **16px/500/28**（与 `row-title` 一致）。
黄金 DOM `shell-empty-state-dom.spec.tsx` 的人工改动写明了理由（不是重新生成）。

门禁与测试：`check:surface-budget` rc=0（全局 6 档、单文件 ≤5）· `check:design` rc=0 ·
`check:font-size-discipline` / `tokens` / `docs` / `ui-language` / `ux-coverage` / `settings-prose` 全 rc=0 ·
web 测试 **2844 passed**（241 文件）。

🔴 **并且要记住 13px 现在的真实状态**（§3.1）：它**不是"没用过"**，
它承担 `group-label`（分组标题，8 处）。所以更准确的说法不是"给 13px 一个角色"，
而是"13px 只有一个角色，要不要再加一个" —— 那是一个**设计判断**，不是接线工作。

---

## 4. 皮肤：最后做，不是不做

> 产品负责人原话："他的 54 个皮肤，我们弄到最后去做，不是不做，是放到最后去做。"

- **排期**：挪到 R13b 全部落地（字号/密度/行着色/图标）**之后**。皮肤依赖"主题系统能生成"这个前提 —— 现在做皮肤等于在手工枚举的 token 上叠 54 层
- **判据已定**（[业界基线](../research/industry-ux-baseline-2026-11.md) Linear 那条）：将来任何新主题/皮肤**只改 ≤3 个变量**（base + accent + contrast）就要能产出一套 —— 这是皮肤能"批量化"的前提，也是"最后做"的技术理由
- **明确不做**它的"61 调色板 / 167 字面色"那个**实现方式**（88% 死重），只做"多皮肤"这个能力

### 4.1 现有三个表面预设（蓝白 / 暖纸 / 雾青）在移动端**不存在** —— 这不是空头承诺，但要说清

2026-11-08 实测（口径：搜 `preset` 在 `packages/ui/src/theme.tsx`、`apps/mobile/src`）：

| 事实 | 读数 |
|---|---|
| 预设的落地形式 | **只有 CSS**：`tokens.css` 的 `[data-theme-preset='warm'\|'mist']` 块，由 web 的 `applyThemePreset()` 写到 `<html>` |
| `@heyta/ui` 的主题轴 | `scheme`（明暗）/ `reducedMotion` / `reducedTransparency` / `packagedFonts` —— **没有 preset 这一轴** |
| 移动端 | `apps/mobile/src/theme.tsx` 只是转发 `@heyta/ui` ⇒ 移动端拿到的是**基准表面色**，看不到暖纸/雾青 |

**为什么它不是"承诺没兑现"**：[ADR-0085](../adr/0085-appearance-is-device-local-and-never-an-op.md) 定的是
**外观是本机偏好、产出零 op**。外观选项**本来就按端各自决定**，web 有而 mobile 没有
不构成跨端承诺 —— 移动端有自己的设置面，它不需要长得和 web 一样。

**但如果要做移动端预设**，工作不是"抄一段 CSS"，而是给 `resolveHeytaUiTheme()` 加一条
**preset 轴**（token 表要能按 preset 取不同表面色，且要进 `check:theme` 的单源判据）。
✅ **2026-11-09 已做**（没有抄 CSS，而是让生成器从同一份 `tokens.css` 多发射一张表）：

| 步 | 落在哪 | 说明 |
|---|---|---|
| 1 | `packages/design-system/src/css-tokens.ts` | 新增 `extractPresetOverridesVars()`：只取预设块**显式写出**的变量（与 `extractThemeVars` 同一分工）。用合并表去判"要不要进预设表"会把每个 token 都算成有覆盖 ⇒ 产出一张与基准等大的假预设表 |
| 2 | `packages/design-system/src/generate.ts` | `buildPresetTokens()` 从 CSS 生成**稀疏**覆盖；`toNativeTS()` 发射 `PresetName` / `PRESET_NAMES` / `presetTokens`（亮暗各一份，值**已按各自主题解析**） |
| 3 | `packages/design-system/src/native.ts` | `tokensForTheme(theme, preset?)` = 基准 → 预设合并；`resolveNativeTokens({preset})` 透传 |
| 4 | `packages/ui/src/theme.tsx` | `HeytaUiTheme.preset` + `resolveHeytaUiTheme({preset})`；`PRESET_NAMES` 从共享层导出（宿主别手抄列表） |

判据（`packages/design-system/tests/preset-native.spec.ts`，16 条）：
① **同源**：产物每个值逐字节等于 CSS 预设块解析值；
② **稀疏**：键集合 == CSS 里写出的 token，且 < 全量 registry 的 1/4；
③ **正交**：预设 × 明暗四组合各自生效（暗版不是"亮版套暗色"）、`primary/danger/success/warning` 不动、覆盖表里只有 `color.*`。
两次变异实证：把稀疏抽取换成合并抽取 ⇒ 生成器 rc=1 且点名
`tokens.css 的预设 warm/light 写了 --ht-blue-50，但它不在 token registry 里`；
手改生成物里一个 hex ⇒「warm/light：产物值 == CSS 解析值」当场红，重新生成后 16 passed。

---

## 5. 状态表与产品框架的关系（答复"PRD 状态"那段话）

产品负责人原话："PRD 自己绝对不能复述，但也不能受制于历史读数，必须开拓新产品功能，把目前的产品功能做下梳理，做下我们的思维导图，不能跳脱出我们整体的产品框架。"

落到三件事：

| 事项 | 处置 | 状态 |
|---|---|---|
| **PRD 不复述** | 维持 [逆向→PRD §1](reverse-learning-to-prd-2026-11.md) 的做法：24 处过期只登记在台账，**不改原文** | ✅ 已落 |
| **功能梳理成图** | 把 heyta 现有 12 个 `ViewKey` + 侧栏全项，画成一张**产品结构图**（不是思维导图装饰，是"哪些功能在哪个层"的可视账本） | ⏳ 待做（下一条工作项） |
| **不跳脱产品框架** | 新需求（R15–R19）先过 [逆向→PRD §3](reverse-learning-to-prd-2026-11.md) 六条判据，再进 PRD；判据的"框架"就是 `packages/domain/src/entity-types.ts` 的「视图不建实体」原则 + [ADR 地图](../agents/key-decisions.md) | ✅ R15–R19 已按此写 |

---

## 6. 本轮已拍板的需求（承接 §2/§3/§4）

| 需求 | 状态 | 说明 |
|---|---|---|
| **R15 加密状态页** | ✅ 拍板做 | 按 [逆向→PRD §4 R15](reverse-learning-to-prd-2026-11.md) 执行；**界面按 §1 J1 简洁**：状态一行 + 一个"了解更多"链接进文档中心，不放大段说明 |
| **R19 撤销跨会话 + ⌘Z** | ✅ 拍板做 | 按 [逆向→PRD §4 R19](reverse-learning-to-prd-2026-11.md) 执行 |
| **五档字号接线** | ✅ 拍板做 | §3，归 D 包 |
| **「全部任务」** | Web 已实现 | 与收集箱复用侧栏范围行，通过当前行的「⋯」切换，见[任务信息取舍](#task-information) |
| **保存筛选跨端（R18）** | ⏸ 待 ADR | 口径冲突未裁决（用户数据 vs 视图），不能开工 |
| **皮肤** | ⏸ 排到最后 | §4 |
| **R16 自托管一键 / R17 导出对账** | ✅ 拍板做 | 与上面并行，不冲突 |

---

## 7. 与既有规则文件的关系

| 文件 | 关系 |
|---|---|
| [`ux-principles.md`](../agents/ux-principles.md) | 互补：它管结构，本文件 §1 管信息密度。**建议 §1 三条并入它**（本轮不动它，等下次编辑自然并入） |
| [`entry-layers.md`](../agents/entry-layers.md) | 互补：它管动作放哪层，本文件 §2 管决策参照谁 |
| [`overlay-feedback.md`](../agents/overlay-feedback.md) | J2 的 tooltip 约束与它的"浮层账本"同族，建议下次编辑时把 tooltip 计数挂进它 |
| [`ticktick-parity-prd-2026-11.md`](ticktick-parity-prd-2026-11.md) | 上游。本文件 §6 是对它 R15–R19 的**优先级裁定** |
| [`reverse-learning-to-prd-2026-11.md`](reverse-learning-to-prd-2026-11.md) | 上游取证。本文件是其 §4/§5 的产品拍板层 |
