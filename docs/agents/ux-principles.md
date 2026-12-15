<!-- 2026-10-24 新增；同日按最佳实践重写第二版（v2）。
     它回答的是"界面该长什么样"，不是"值从哪来"（那是 design-system.md）
     也不是"浮层怎么关"（那是 overlay-feedback.md）。
     返回入口：[`AGENTS.md`](../../AGENTS.md) §4 规则地图。 -->

# 界面结构原则（UX / 解剖）

**一句话**：本仓对「值」极严、对「浮层行为」有账本、对「界面结构」此前**零规则** ——
所以「添加习惯」长出了 11 个控件平铺、标签在控件上方、动作按钮滚出视口，
而 `check:design` / `check:l4` / `check:overlay` **全部走绿**。本文件补的就是这一层，
并且每一条都**有出处、有判据、能被判红**。

---

## 0. 事故的形状（为什么要写这一份）

2026-10-24，产品负责人对着「添加习惯」说：「我们的 UX 明显不对」「为什么我们的框高度
那么不统一呢？这挤压太厉害了吧」「做整个 UX 应该有抽象的原则……那么我们到底 UX 有没有原则呢？」

当天的实测量（判据落地前）：

| 读数 | 当时 | 为什么没红 |
|---|---|---|
| 控件高度档位 | **2 档**（input 44 / 原生 `<select>` 20） | 两件都写了 `min-block-size: 44`，静态检查读起来完美统一 |
| 动作按钮下沿 | **689 > 632 视口** | `toBeVisible()` 只验"有非空 box"，不验"在不在视口里" |
| 图标 | **24 枚常驻** | 同一功能的详情面早就是折叠的；且一条 e2e 把"常驻"写成了不变量 |
| 字段纵向占用 | 76px（标签占一整行） | 没有任何判据读"标签在哪" |
| 表单解剖种类 | **6 种**（13 个文件、**35** 处手写**字段**标签；同日收口后降到 **26**） | 三层门禁没有一层有"解剖"这个词 |

---

## 1. 🔴 只有两种解剖，按**任务类型**选

这是本文件唯一需要"判断"的地方，所以给出处：

| `layout` | 用在哪 | 为什么 | 出处 |
|---|---|---|---|
| `stacked`（标签在上） | **表单页**：一次录入一组新数据（新建、注册、结算、问卷） | 标签在上时行高稳定、可换行；长标签与译文不会挤压控件；"一次只做一件事"的路径更短 | [GOV.UK — Question pages](https://design-system.service.gov.uk/patterns/question-pages/)、[GOV.UK — Text input](https://design-system.service.gov.uk/components/text-input/) |
| `inline`（标签在左） | **设置 / 属性面板**：改同一对象的几个属性（滴答的添加习惯、macOS 系统设置） | 用户的动作是**扫读已有值**；左列稳定给出"属性名 → 值"的映射，行距可压到 44+8 | [Apple HIG — Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)（grouped list：前导标签 + 尾部值） |

**判据**：`e2e/tests/habit-create-shape.spec.ts` 的 **S3** —— 同一张表单里所有标签的
`left` 去重后恰好 1 个、所有控件单元格的 `left` 恰好 1 个，且控件列在标签列右边。

🔴 **两档之外不许有第三档。** 想加档之前先回答："这一屏的用户是在**录入**，还是在**扫读已有值**？"
答不出来就不该加。**6 种解剖就是这么长出来的** —— 每一处都觉得自己是个特例。

**判断只有一份，渲染器有两个**（这就是"同一件事的第二份实现"的正确形态）：

| 层 | 位置 | 谁用 |
|---|---|---|
| **判断**（错误让位 / 必填 / id 怎么拼） | `packages/ui/src/form/anatomy.ts`（`resolveFieldChrome` / `fieldDescribedById`） | 两端 |
| web 渲染器（HTML + CSS） | `apps/web/src/lib/form/FormField.tsx` + `apps/web/src/styles/app/form.css` | 调用点数由 `grep -rln "lib/form/FormField" apps/web/src` 给，别抄这里 |
| 移动端渲染器（RN） | `apps/mobile/src/ui/kit.tsx#TextField`（**已消费同一份判断**） | 移动端全部 `TextField` 调用点 |

判据：`packages/ui/tests/form-anatomy.spec.ts` A1–C2（10 条，钉判断）+
`apps/web/tests/form-field.spec.tsx` F1–F8（钉 web 渲染的连线）。
注入验证：把"说明让位"改成 `showHint: hasHint` ⇒ **A3 精确红**。
判据：`pnpm check:form-anatomy` —— 手写 `<label>` 只减不增（**现量 63 处 / 27 文件**，逐文件账本；
现量由脚本自己打印，别抄这里），且 `.ht-input-field*` **只许在 `form.css` 里定义**。两条臂都做过注入验证（见 §8）。

**已迁移**（2026-10-24，共 8 处）：「添加习惯」、新建清单、自动收集规则面板
（那 9 个字段此前用的 `.ht-settings__input` **全仓没有定义**，因此渲成浏览器默认的 ≈22px）、
AI 端点的三行 `inline` 字段、保险库口令的六格 `stacked` 字段、
同步设置的口令/服务器/令牌（`stacked`）、AI 一句话捕获的三行（`stacked`，
其中日期 + 时间共用一行 —— 那是原语的第二个配比 `--wide-first`，不是第二种解剖）、
番茄钟的四个时长 + 关联任务（`inline` / `stacked`）、习惯目标编辑器（`stacked`）、
助理档位（`inline`）、习惯「每隔几天」（`stacked`）、子任务归属 / 任务清单归属（`stacked`）、
自定义重复规则（`stacked`）。

🔴 **指标在 2026-10-24 当天收窄过一次**：R1 原先数"所有 `<label>`"，
把复选框/单选框/开关也算成"字段债"（它们该是"选项"，解剖不同）。
收窄成"包着 `input`（非 checkbox/radio）/`select`/`textarea` 的 `<label>`"之后，
基线从 72 重设为 **35**，当天晚些时候降到 **0** —— web 壳里**一处手写字段标签都不剩**
（最后 10 处是后台 `admin/AdminPanel.tsx`）。重设基线用 `--reseed`，
它只许在**指标定义变了**时用。

### 1b. 🔴 同一屏里还有第二种"行"：对象行不许跟着字段走

上面那张表只解决了**字段**（改一个属性）。设置页里另一族行**不是字段**：
**一行 = 一个对象**（一台登录设备、一枚通行密钥），带几行事实，外加只对得起那个对象的动作。
这一族也只有**一份实现**：`packages/ui/src/settings/model.ts` 的 `SettingsRowModel`
（渲染器 `Settings.tsx`，两端共用）。

| 这一行是什么 | 走哪份 | 为什么不能混 |
|---|---|---|
| 改同一对象的一个属性（昵称、新邮箱、口令、改名输入框） | `FormField`（§1 那两档解剖之一） | 它需要 `htmlFor`/`id`/错误让位/必填记号 —— 对象行没有这些概念 |
| 一个对象 + 尾随动作（撤销这台设备 / 删除这枚凭据） | `SettingsRowModel` 的 **`trailing`** 档 | 不能用 `action` 档：那让**整行**可点，会把"选中这行"与"销毁这个对象"混成同一个手势，而两者代价完全不同 |
| 只读的一行"名字 → 值" | `value` 档 | 它不是输入框，套 `FormField` 会多出一层控件语义 |
| 开关 / 说明 / 小标题 | `toggle` / `note` / `heading` 档 | 同上，各档语义不同 |
| **两族按用户读到的顺序排在同一屏里**（如「头像行 → 昵称输入框 → 邮箱值行」夹在一起） | `SettingsRowModel` 的 **`host`** 档：顺序与分组归契约，内容自己的解剖归它那一族（`host` 里放的就是一格 `FormField`） | ⚠️ `host` **不是**"什么都能塞"的逃生口：它只回答"能不能交错"，"这一格属于哪族"仍按本表判。宿主没给内容时**整行不占位**（`shouldRenderSettingsRow` 判，有单测与变异臂） |

**说明文字（`?`）的载体也只有一个**，且**位置**有尺：字段的 `?` 走 `FormField.labelTip`、
分组标题的 `?` 走 `SettingsSection.titleTip`、行自己的 `?` 走行模型的 `hint`；
把它当独立一块排在段落之后 = 屏幕上出现一枚没有归属的问号。

判据（都做过注入验证，现量各由脚本自己打印）：

| 尺 | 钉住什么 |
|---|---|
| `pnpm check:form-anatomy` | 手写字段标签只减不增；`.ht-input-field*` 只在 `form.css` 定义 |
| `pnpm check:settings-row-anatomy` | web 设置面**不许长出新一套行容器**（账本制，逐文件） |
| `pnpm check:tip-adjacency` | 每一枚 `?` 紧跟它所解释的标签/小标题（账本制） |
| `pnpm check:settings-prose` | 说明文字不许内联（只许进 `?`），例外三族见 `docs/agents/design-system.md` |

🔴 **交错那一格已经补上（2026-11-04）**：`SettingsRowModel` 多了一档 **`host`** ——
"顺序与分组归契约，内容自己的解剖归它那一族"。`ProfilePanel` 的三格因此收完：
头像 = `trailing`、昵称 = `host` 里的一格 `FormField`、邮箱 = `value`。
现量（2026-11-04 复量，**别抄这一句，跑下面这条**）：`grep -c ht-settings__row apps/web/src/features/settings/*.tsx`
⇒ 设置面那几屏**一枚都不剩**（当天早些时候这里写的"降到 1 处"是旧读数，被注销账号那一格的收口顶掉了）；
仓里还剩的两处在 `App.tsx` 与 `features/shell/FeatureModulesPanel.tsx`，都不在设置面的行解剖账本射程里
（`node scripts/check-settings-row-anatomy.mjs` 自己打印逐文件账本）。
真浏览器 1440 那趟的几何读数：三格控件右缘对齐、行距与字段行同一档。
⚠️ `host` **不是**"什么都能塞"的逃生口：它只解决"一屏里两族按用户读到的顺序排在一起"，
判断"这一格属于哪族"的口径没变（还是 §1 那两档 + §1b 那两族）。
账本现量由 `node scripts/check-settings-row-anatomy.mjs` 自己打印。

---

## 2. 🔴 一个可交互控件只有一档高度

**陈述**：同一个容器里，可键入 / 可点的控件只允许**一档高度** = `--ht-size-field-height`。

**反面症状**：input 44、`<select>` 20、按钮 34 混排 —— 用户读到的不是"三种控件不同"，
而是"这个界面没做完"。

**为什么"写了 token"不等于"做到了"**：`min-block-size` 只是**下限**。
原生 `<select>` 的外观、`<input type=number>` 的 spinner、`font: inherit` 没写时的回落，
都会让内容高度越过下限。实测：input 与 select 都写了 `min-block-size: 44`，
渲染出来是 **44 与 20**。⇒ 必须 `block-size` 给死 + `appearance: none`。

**取值**：44pt 是 [Apple HIG Layout](https://developer.apple.com/design/human-interface-guidelines/layout)
的触控下限；Material 是 48dp。本仓取 44（`--ht-size-field-height`），**不再加第二档**。

**判据**：`habit-create-shape.spec.ts` 的 **S2** —— 量 `getBoundingClientRect().height`
的**去重集合大小**。⚠️ 不能写成"每个都 ≥44"：那会把"两档都合规"也算过。

---

## 3. 🔴 动作区是常驻层，不随正文滚走

模态里主次动作固定在底部，只有正文滚动。
出处：[Apple HIG — Modality](https://developer.apple.com/design/human-interface-guidelines/modality)
（模态必须自带明确退出口）、以及本仓 `overlay-feedback.md` §3 的关闭策略表。

**判据**：按钮 `rect.bottom ≤ innerHeight`，**并且**不滚动就能 `click()` 成功（**S1**）。
🔴 **不许用 `toBeVisible()` 当几何证据** —— 本仓为此栽过三次（H3 的 `I6`、动作按钮、
390 宽的标签列）。

---

## 4. 🔴 配置项默认收起；同屏一个主任务

**少数时候才改**的东西不占首屏。一次性配置（图标、颜色、提醒、分组）用"点主体 → 展开"。
出处：[Apple HIG — Design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles)
的 Simplicity（"show the common path first, advanced options one level deeper"）、
[Apple HIG — Disclosure controls](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls)、
以及 `ui-ux-pro-max` 的 `progressive-disclosure`（Forms & Feedback）。

**判据**：收起态里被折叠的控件**数量为 0**；点开那一枚触发器之后才出现（**S4**）。
⚠️ 旧版 `habit-create-options.spec.ts` 用 `toHaveCount(1)` 断言"立即存在"，
等于把毛病钉成不变量 —— **谁折叠谁红**。这类断言是本次事故的一半成因。

---

## 5. 🔴 焦点必须可见；静止态描边**不**必须

这一条是本次调研最有价值的反转：**"要不要描边"有规范答案，而且答案不是"要"。**

WCAG 1.4.11 的 Boundaries 一节原文：

> This success criterion does not require that controls have a visual boundary indicating
> the hit area. If a control has visible content (such as text or a sufficiently contrasting icon),
> which helps users identify the presence of the control, then a border or other indication of the
> overall boundary of the hit area is not required.
> — [W3C, Understanding SC 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

同页紧接着一句：

> Even when a control does not need to have a visual boundary indicating its hit area,
> it will still need to have a **sufficiently contrasting focus indication**.

⇒ 本仓的两条结论（与产品负责人 2026-10-07「无描边交互」**不冲突**）：

1. **静止态不描边**，字段的可识别性由**填充色**承担（`surface-sunken` 对 `surface-raised`）。
   ⚠️ 那个对比只有 **1.1:1** —— 按 1.4.11 合法（边界不是必需项），但
   [同页的 Note](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) 对认知障碍
   用户建议"把边界都画出来"，所以填充色**不许再变浅**。
2. **键盘焦点必须画环**，且 ≥3:1。实现只有一处：
   `apps/web/src/styles/app/borderless-controls.css` 的 `:focus-visible` 分支
   （主色 `#2563eb` 对白 **5.17:1**）。

🔴 **2026-10-24 修掉的真缺陷**：那条文件里的 `:focus { outline: 0 !important }` 把
**所有输入框的键盘焦点**一起抹掉了 —— 全仓零可见焦点。这不是审美取舍，是
[WCAG 2.4.7 Focus Visible](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html) 的失败，
而且它**没有任何判据**能发现（颜色测试只测 token，不测"焦点在不在"）。

**判据**：
- 环**存在**且对底色 ≥3:1 —— `e2e/tests/habit-create-shape.spec.ts` 的 **S6**
  （真浏览器读 `outline-style` / `outline-width` / `outline-color`，并在页面里现算对比度）。
  注入验证：把那 6 行删掉 ⇒ **S6 红**，报错正是「焦点环被抹掉了（outline-style = none）」。
- ring 颜色本身在白底 5.17:1 —— `packages/design-system/tests/tokens.spec.ts` 的对比度测试。

---

## 6. 分组：线数 = 组数 − 1

只在**语义真的分组**的地方画分隔线，且线跨整内容宽（不从标签列起）。
不画线的多组字段在视觉上是同一件事，而"这行是不是必须填"正是用户最需要一眼分辨的东西。
出处：`ui-ux-pro-max` 的 `field-grouping`（Forms & Feedback，引 Material）、
[Apple HIG — Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)（grouped 分节）。

---

### 6b. 🔴 同一面板里，「选 1 个」只许**一种**渲染件

**这不是审美问题，是"这一块没有排版"的读数问题。**

2026-11-14 真机实测（Android，1156×2510，density 480 ⇒ ÷3 得 dp；
读数取 `uiautomator dump` 的 bounds，不是目测）：

| 读数 | 滴答清单「收集箱 → 右上角 ⋯」 | 我们「视图选项」改前 |
|---|---|---|
| 行高 | **120px = 40dp**，9 行**逐行相同** | 132px = 44dp，但一组是 **48dp 宽**圆形 chip，另一组是 **353dp 通栏** |
| 行内间距 | **0**（同组是一整块） | 8dp |
| 组间间距 | **63px = 21dp** | 8dp（与组内**同一档**） |
| 图标 → 文字 | 66px 图标（22dp）+ **10dp** 缝 | 无（chip 无图标；通栏按钮有图标但整条可点） |
| 文字左缘 | **1 条轴**（相对面板 42dp） | **3 条轴**：chip 内居中 / 通栏内居中 / 小标题左对齐 16dp |
| 选中态 | 菜单不表达选中（右侧箭头只表示"还有下一层"） | 底色反转 **+** 选中那项变成一条蓝底通栏 |

结论不是"滴答更好看"。是它**每一屏只有一种行**；我们同一屏有三种，
而三层门禁（`check:design` 管值、`check:l4` 管内联、`check:overlay` 管关闭）
没有一层在读"**同一语义有几种形态**"。

**规则：**

1. 一个面板里，同一语义（N 选 1）**只许一种渲染件**。移动端默认答案是
   `ChoiceRows`（`apps/mobile/src/ui/kit.tsx`），形状契约在
   [`choice-row-shape.ts`](../../packages/design-system/src/choice-row-shape.ts)。
2. **选中态只许改「颜色 + 右侧记号」**，不许改行高、行宽、底色反转、控件类型。
   "选中就换成主色按钮"是最常见的破法：列表里那一条立刻变成一根蓝杠。
3. **三档间距必须分开**：组内 `0` < 标签→行 `4` < 组间 `24`。
   整屏只有一档间距时，眼睛读不出分组，用户只能靠字猜层级。

**判据：**

| 尺 | 钉住什么 | 能红吗 |
|---|---|---|
| `pnpm check:choice-surface` | 同一文件同时用 `<Chip selected=>` 与 `<Button tone={…'primary':'ghost'}>` ⇒ 红 | ✅ 有 `--self-test`；实测塞一枚混合夹具 ⇒ 精确红，移除即绿 |
| `packages/design-system/tests/choice-row-shape.spec.ts` | 三档间距**互不相等**且从小到大；行高取触控下限而不是任务行高 | ✅ 把 `labelGap` 改成 `space.0` ⇒ 红 |

### 6c. 🔴 顶栏 `⋯`：**一层看全，进去同一形态**

**事故（2026-11-14，同一天内犯了两次）。**

第一版把主屏的「搜索框 + 视图选项胶囊 + 选择任务胶囊」三样收进 `⋯`，只放了 3 项，
其中「视图选项」点开**又弹出另一个底部 sheet**（`TaskViewOptions`）。
产品负责人的原话：**「我们右上角点击那3个点出来的东西根本就不对，也不全。」**

三条都是硬伤：

| 症状 | 具体 |
|---|---|
| **不全** | 排序、日期显示藏在第二层。点开 `⋯` 只看到 3 项，用户以为这个菜单就这么点东西 |
| **不对（形态）** | 右上浮层 → 底部 sheet。同一屏"选一个东西"有两种容器，正是 §6b 禁的形状 |
| **不对（路径）** | 关掉第二层还回到第一层，用户要多按一次才走得掉 |

**规则：**

1. `⋯` 是**这一屏全部入口的一张清单**，不是"更多里再套更多"。凡是有 UI 的能力
   都要在**第一层**出现一行（哪怕它只是带箭头进子菜单）。
2. 多值项（视图 / 日期显示 / 排序）→ 右侧给**当前值 + 箭头**，点进去是
   **同一个浮层原地换成第二层**（顶部「‹ 视图」返回行），选项用**勾**表示当前值。
3. 一条分隔线分开"怎么看这个列表"（视图/日期显示/排序）与"动这个列表"
   （筛选/批量选择）。**不要三组以上** —— 组多到要数，就等于没分组。
4. 动作归动作：`⋯` 里放"打开某个选择器"，不放"立刻销毁/切换状态"的东西
   （那是行级动作，归长按菜单 `RowActionMenu`）。
5. 没有可见入口的能力（长按 = 操作菜单）由 `footer` 一行说明承载 —— 它是菜单
   唯一允许的说明文字，超过一行就不该在菜单里。

**读数参照（滴答 `收集箱 → ⋯`，`uiautomator` bounds）**：9 项、2 组、行高 40dp、
组内间距 0、组间 21dp、面板宽 228dp。我们改后：717px = 239dp 宽、5 项、
行高 44dp、一条分隔线在排序之后。

**判据**：这一条目前只有人工验（菜单项数量与分组是产品决定，静态判据会误伤）。
可量化的是**宽度不许塌**：`position: 'absolute'` + `right` 定位时容器没有确定可用宽度，
`flex: 1` 的文字会塌到最小内容宽 —— 实测第一版菜单只有 288px ≈ 96dp、三项全被截断。
所以 `minWidth` 是必需的，实测值 `62%`。

---

## 7. 错误与说明：同一行只说一句话

- 错误**就地**显示在字段下（不许只在顶部汇总）；
- 错误出现时**说明让位** —— 读屏同时念两句，用户要在里面找哪句是坏事；
- `aria-describedby` 指向**当前生效**的那一句，`aria-invalid` 显式给 `false` 而不是缺省。
- 出处：[WCAG 3.3.1 错误识别](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html)、
  [WCAG 3.3.2 标签或说明](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html)、
  `ui-ux-pro-max` 的 `error-placement` / `inline-validation` / `aria-live-errors`。

**判据**：`apps/web/tests/form-field.spec.tsx` 的 F1–F8（8 条，毫秒级）。

---

## 8. 判据总表与欠账

| 原则 | 判据 | 能红吗 |
|---|---|---|
| §1 两种解剖 | `check:form-anatomy`（R1 账本 / R2 单一来源）+ e2e **S3** | ✅ 两条臂注入验证过（新增一处 `<label>`、在 habits.css 加一条 `.ht-input-field--rogue`，各自精确红） |
| §1b 对象行只有一份 | `check:settings-row-anatomy`（行容器账本）+ `check:tip-adjacency`（`?` 的位置账本）+ `check:settings-prose`（说明只许进 `?`） | ✅ 三把尺**都有 `--self-test` 变异臂并接进链**：塞一枚新行容器 / 塞一枚独立一块的 `?` / 塞一句 ≥40 字的内联说明，各自精确红。"缩了不回来改账本"那一臂也在 2026-11-04 被真实改动各抓到一次 |
| §2 一档高度 | `e2e/tests/helpers.ts#assertFormRhythm`（**共享判据**），被 e2e **S2** 与自动收集规则面板调用 | ✅ 注入 `block-size: 32` ⇒ 报「表单里出现了 2 档控件高度：44 / 32」 |
| §3 动作常驻 | e2e **S1** | ✅ 改前实测 689 > 632 |
| §4 配置收起 | e2e **S4** | ✅ 反向断言（收起态必须为 0） |
| §5 焦点可见 | e2e **S6** + tokens 对比度测试 | ✅ 删掉那 6 行 ⇒ S6 精确红 |
| §6 分组 | 无（看图） | ⚠️ 见下 |
| §7 错误/说明 | `form-field.spec.tsx` F1–F8 | ✅ 8 条 |
| §6b 单选一种渲染件 | `check:choice-surface` + `choice-row-shape.spec.ts` | ✅ 塞一枚混合夹具 ⇒ 精确红；把 `labelGap` 压成 `space.0` ⇒ 红 |

🔴 **未闭合（本文件不掩盖）**：

1. **移动端已接线（2026-10-24）**：`anatomy.ts` 这份**判断**现在被
   `apps/mobile/src/ui/kit.tsx#TextField` 消费 —— 移动端每一处 `TextField` 都自动
   拿到"错误优先 / 说明让位 / `aria-invalid` / `accessibilityLiveRegion`"。
   🔴 **第一版我做错了**：在 `packages/ui/src/form/` 写了一个 RN 渲染器 `Field.tsx`，
   零消费者 —— 而移动端本来就有 `kit.TextField`。那不是"共享"，是**第三份实现**。
   已删除；现在的分工是：**判断归共享层，渲染器归各端 kit**。
   **覆盖范围（2026-10-24 收口）**：文本 / 数字 / 多行备注都走 `TextField`
   （`keyboard='number-pad'`、`multiline`、`onBlur` 都已收进去）；
   习惯目标、任务标题、任务备注、新建习惯都已迁移。
   **剩下的裸 `<TextInput>` 只有三处，且都登记了理由**（搜索框、聊天输入条、
   行内新建清单那一格的 Fabric focus 竞态）—— 判据 `mobile-text-field.spec.ts` 的 **M5**：
   账外出现即红，登记的条目**今天必须还能命中**。注入验证：把一处字段退回裸
   `<TextInput>` ⇒ M5 精确红。
2. **26 处手写字段标签仍是债务**：账本只保证"不再增加"，不保证"会减少"。
   剩下的大头是 `admin/AdminPanel.tsx`（12 处，运营者才看得见）与 AI 那几个浮层
   （`AiCapture` 3 处等）—— 前者优先级最低，后者在浮层里、要先确认它们的解剖归类。
4. **几何判据已抽成 `assertFormRhythm(scope)`**（2026-10-24），当前有 2 个调用方
   （添加习惯、自动收集规则面板）。剩下的 24 处填表界面**还没有**调用它 ——
   每接一处就多一份保障，那是持续动作，不是一次性收尾。

## 9. 🔴 "两端一致"指**字段**，不指**版面**

这条是被一次**说不清的验收**逼出来的：2026-10-24 的收口表里留着两条
"移动端与 web 不一致"（新建习惯的形状、图标选择器的入口位置），谁也判不了它算不算欠账。
判不了的原因是**"一致"这个词没定义**。现在把它切开：

| 层 | 必须一致吗 | 依据 |
|---|---|---|
| **判断**（什么时候出错误、错误与说明谁让位、必填星号怎么给读屏） | ✅ **必须** —— 同一件事只能有一份判断 | `packages/ui/src/form/anatomy.ts`，两端各自消费 |
| **字段解剖**（标签在上还是左、控件只有一档高度） | ✅ **必须** | 本条 §1/§2；两端各有判据 |
| **版面**（对话框 vs 全屏卡片、动作条常驻 vs 页尾按钮） | ❌ **不必** —— 该随容器与平台走 | Apple HIG《Adapting to different platforms》：同一任务在不同设备上用**适合该设备**的呈现；GOV.UK Design System 讲的是"问同一组问题"，不是"长得一样" |

🔴 所以"移动端新建习惯是单列卡片 + 主按钮、web 是 40rem 对话框 + 常驻动作条"
**不是欠账**：两个容器本来就不同。真正的欠账是**判断分叉** ——
例如一端把"错误"和"说明"同时画出来、而另一端让说明让位。那一类才是本条要拦的。

⚠️ 这条**不是**给"两端随便各画各的"开的口子：版面差异必须能说出**为什么这个容器要这样**。
说不出来，那就是随手画的，回到 §1。

---

## 10. 🔴 设计系统有三层：取值、控件语义、空间归属

**只统一 token 不等于有设计系统。** 2026-10-27 日历页头暴露的根因是：
第一层很完整，第二、三层却由各功能页自行决定，于是一排里长出多套按钮，
控制左侧栏的开关被放到最右边，选中开关又常驻一块主色浅底。`check:design`、类型检查、
“元素存在且能点击”的测试对这三种错都不会红。

| 层 | 必须回答的问题 | 唯一约束落点 |
|---|---|---|
| 取值 | 颜色、字号、间距、圆角是多少 | `tokens.css` / `typography.ts` / `check:design` |
| 控件语义 | 这是动作、导航、选择还是开关；各状态怎么画 | 共享控件变体与状态矩阵，不许功能页另画 |
| 空间归属 | 它控制谁、和谁一组、为什么放在这里 | 本节 + 真浏览器几何判据 |

### 10.1 同一工具栏只许有一套控件语言

页头动作统一使用 `.ht-btn` 的语义变体。功能类只许负责布局、显隐与宽度，
**不许重新声明按钮的背景、边框、圆角、字号或状态色**。主操作才用实底主按钮；
普通动作用幽灵按钮；选项用下拉或选项组；溢出动作进菜单。不得用文字 `+`、
自绘图标按钮和共享按钮混写同一种动作。

### 10.2 状态不是装饰：选中、悬停、焦点必须各司其职

- **幽灵开关的选中态**：背景保持透明，只把图标或文字变为 `color.primary`；
  语义仍由 `aria-pressed` 暴露。禁止常驻 `primary-subtle` 底块。
- **悬停**：只表示“现在可以按”，用中性 `color.hover`，不得伪装成选中。
- **键盘焦点**：只用可见焦点环，不能与选中态合并。全局实现只许住在 `apps/web/src/styles/app/borderless-controls.css`；复合控件可把环移到外层容器，但必须显式命中 `:has(input:focus-visible)`，并由 `pnpm check:focus-single-source` 拦局部重画、抹除和底色冒充。
- **环要"画得出来"，不是"样式里有"**：`outline` 会被 `overflow` 非 `visible` 的祖先裁掉，所以判据量的是**环带四边是否同时落在视口与每一个裁剪祖先之内**（环带 = 盒子外扩 `outline-offset + outline-width`）。控件铺满滚动容器的内容宽时，向外的环只剩底下一条线 —— 计算值绿、画面坏。修法是把那一层（不是那一枚控件）的 `--ht-focus-ring-offset` 指成负数，表集中在 `borderless-controls.css`；**不许**在那一层里再画一枚环。全键盘扫描 `e2e/tests/focus-visible-matrix.spec.ts` 逐视图逐档宽度量一遍，新出现的滚动容器会自己报出来。
- **主按钮实底**：只表达动作权重，不表达开关已打开。

这条是全局状态矩阵，不是日历特例；新增状态前先指出它属于矩阵哪一格。

### 10.3 控件必须靠近它控制的对象

跨模块跳转、范围与布局的归属先按[产品导航与交互原则](../plans/product-principles-2026-11.md#product-interaction)判断。

**先写“这个按钮控制谁”，再决定它放哪。** 左侧栏开关位于页标题左侧（与任务页同锚点）；
右侧详情开关位于页头右端；日期前后导航与日期标题同组；页内新增动作靠近内容。
禁止仅因“右边还有空位”把控件塞进 `trailing`。布局插槽是实现手段，不是信息架构依据。

### 10.4 验收必须覆盖结构与状态，不能只验存在

每个新页头或新开关必须同时有：

1. **归属几何**：真浏览器量按钮与被控区域的相对方位；例如左栏开关的 `left` 必须小于日期标题。
2. **状态读数**：逐枚读取 `getComputedStyle`，选中幽灵按钮背景透明、前景为主色；同排控件高度去重后只有一档。
3. **视觉证据**：宽/窄、亮/暗截图并实际查看，覆盖默认、悬停、选中、焦点。
4. **行为回读**：点击后被控对象真的显隐，且 `aria-pressed` / `aria-expanded` 与可见状态一致。

🔴 “设计系统完整”“共享组件很多”“测试全绿”都不能替代上述判据。
没有第二、三层的约束，token 越统一，只会让**同一种错误更一致地复制到全仓**。

---

## 11. 🔴 禁止不必要的辅助标签与说明；让布局本身解释

**一句话**：界面上不承载新信息的标签 / 副标题 / 说明 / 提示，一律不加——删掉它用户不会少知道任何会改变行为的事，加了就是噪音。

**判据（每条都要过）**：任何一个 caption / hint / helper / 字段说明 / 副标题，必须回答「**删掉它，用户会少知道哪一件会改变行为或预期的事？**」答不出 ⇒ 删。**布局（层级、分组、间距、位置、可见控件）本身就是最好的解释**。

**一律禁止**：
- 与标题同义的重述（标题已说"还没有安排"，就不再补一句同义副标题）；
- 每个字段下方的格式 / 用法说明（用可见控件、占位或约束本身表达）；
- 操作指示语（"点右上角 / 点击这里"）——改用可见控件，或空态里的那**一个**动作；
- 给显而易见控件贴标签（"关闭"挨着 ×、"保存"挨着保存图标）。

**允许保留**（因为它们改变行为或防止损失）：不可逆 / 删除后果、隐私与数据去向披露、歧义处的消歧、空态里**唯一**的下一步动作。

**出处**：产品负责人 2026-11-18 令，已入全局认知层（`~/.agents/personal/identity.md`）；Apple HIG *Simplicity*（去掉非必要元素）与 *Titles*（冗余可留空）。

---

## 12. 🔴 用「动作」解释功能，不用按钮和说明文字

**一句话**：一个功能**怎么用、能怎么用**，必须由**动作本身**（拖拽、手势、直接操作对象）让用户看见；凡是能靠动作表达的，**不许**用按钮、下拉框或说明文字代替。

**判据（新加一个「移动 / 排序 / 归类 / 切换」类控件前必须过）**：
- 先问「**能不能让用户直接对对象做这个动作？**」能 ⇒ 做成手势，**不许**加按钮；
- 再加控件之前，写出「为什么这个动作做不到、或做了会误触 / 不可逆」——答不出 ⇒ 驳回。

**一律禁止**：
- 给每一行/每一条挂「移动」「上移」「下移」「归类」按钮或下拉框（直接拖）；
- 用操作指示文字（"拖动这里排序 / 点右上角移动"）替代可拖的界面（可拖的界面自己会说话）；
- 把"能拖"这件事写进 helper / tooltip 去补按钮删掉后的空 —— 空就是空，手势本身给出答案。

**允许保留控件的情形**（且必须同时提供等价的手势路径）：
- 该动作**没有等价手势**（如纯键盘/读屏下的可达性等价入口）；
- 动作**不可逆或涉及损失**，需要显式确认；
- 动作对象**当前不可见/不在一屏内**，只能从菜单抵达。

> 落地实例：四象限删掉行尾的「移动」下拉与拖拽握把，**整行直接拖** —— 同格上下拖 = 排序，拖到别的格 = 换象限。验收判据见 `e2e/tests/quadrant-move-ux.spec.ts`（行上 `combobox` / 拖拽按钮的数量必须为 0，且真鼠标拖拽能改变归属）。

**出处**：产品负责人 2026-11-24 令（「不要做什么移动和拖拽按钮……直接通过拖拽的方式来移动……能通过动作让用户知道这个功能是干什么的、有什么方式，就不需要用任何按钮和文字」）。适用于本项目所有交互面。

### 12.1 🔴 2026-11-25 追加：连「空态引导 / 帮助 / 说明」一起禁；动作靠**悬停浮现**

产品负责人当天原话（严厉）：「我一而再、再而三地写进原则里……不要加各种解释文字」「不需要有任何说明文字，我们都已经用 UX 表达出来了」「当鼠标移到对应象限时，每个象限的右上角会自然而然浮现出对应的选项」。

因此本项目**硬性**：

- **空态只写事实，不写引导**：空格写「没有任务」（与滴答一致）；**禁止**「拖任务到这里」「点这里开始」这类操作说明。
- **禁止任何「帮助」折叠 / helper / 副标题 / hint**：能靠布局或交互看出来的，一个字都不加。
- **动作靠悬停浮现**：鼠标移到对象（象限、行、卡片）上，才在角落浮现该对象的选项（如滴答象限右上角的「编辑 / 排序 / ＋」）；常态下不显示按钮、不显示说明。
- **判据（必须能红）**：视图里 `getByText('拖任务到这里')` / `getByText('帮助')` 计数为 0；无 `details` 帮助块；无计数数字；标题是该视图名（如「四象限」），不被残留筛选名顶替。落地：`e2e/tests/quadrant-layout.spec.ts`、`apps/web/tests/quadrant-empty-state.spec.tsx`。

> 违反这条不按「小瑕疵」处理：它是产品负责人反复强调、并被违反多次的**硬性 UI 红线**。
