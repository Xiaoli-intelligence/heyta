# heyta 文档中心

本文件是 `docs/` 的**唯一权威入口**。新增文档前先读「文档规则」，否则大概率会放错层。

---

## 一、文档分层规则

按**文档的生命周期**分层，而不是按主题。判断标准只有一个：**这份文档会不会变？谁依赖它？**

| 目录 | 放什么 | 生命周期 | 能不能改 |
|---|---|---|---|
| [`adr/`](adr/) | **架构决策记录**：一次决策一份，写清背景/选项/结论/后果 | 永久 | 🔒 **不可改**（只能新增"取代"关系） |
| [`plans/`](plans/) | **阶段计划**：roadmap + 每个阶段的详细计划。🔴 **入口是 [`plans/README.md`](plans/README.md)** —— 该目录曾有 30 份 / 25,117 行，**同一个问题在不同文件里各有一个版本的答案**，所以现在有唯一索引，找"当前状态"先看它 | 随阶段推进 | ✅ 持续更新，做完的划掉 |
| [`specs/`](specs/) | **规格合同**：开工前写的可测规格（SDD 阶段 1–3：spec / plan / tasks）。完成后结论并入 `plans/` 与 `adr/`，目录归档 | 随功能推进 | ✅ 写新功能时更新；归档后冻结 |
| [`reference/`](reference/) | **稳定工程参考**：架构、协议、数据模型、[环境陷阱全集](reference/environment-traps.md)（AGENTS §7 的正文） | 长期 | ✅ 随代码演进；陷阱**编号只增不改** |
| [`runbooks/`](runbooks/) | **操作手册**：怎么跑起来、怎么验证、出事怎么办 | 长期 | ✅ 随运维实践更新 |
| [`research/`](research/) | **调研记录**：一次调研的完整过程与证据 | 归档 | ⚠️ 原则上冻结；结论有变时**新增**勘误，不改原文 |

**放错层的典型症状**：

- 把"我们决定用 X 而不是 Y"写在 `research/` 里 → 应该进 `adr/`。调研负责**给证据**，ADR 负责**下结论**。
- 把"当前进度"写在 `adr/` 里 → ADR 是不可变的历史记录，进度属于 `plans/`。
- 把一次性排查过程写在 `reference/` 里 → 那是 `research/`。

### 与 `research/`（仓库根）的区别

两个 `research` 目录容易混，分工是明确的：

- **`docs/research/`** —— 调研**结论**，是给人读的成品。
- **`research/`**（仓库根）—— 调研**原料**：上游源码克隆、抓取的原始报告、一次性脚本（`tools/`）、许可证清单。**不属于产品文档**，也不参与死链检查之外的任何门禁。

---

## 二、命名规范

```
adr/NNNN-<kebab-case>.md          例：0001-license-decision.md
plans/<kebab-case>.md             例：phase-1-single-client-loop.md
reference/<kebab-case>.md         例：architecture.md
runbooks/<kebab-case>.md          例：local-server-verification.md
docs/research/<kebab-case>.md     例：reuse-plan.md
```

- 全小写，中划线分词，**不加日期前缀**（日期写在文档正文的元信息里，不写在文件名里）。
- ADR 编号**只增不改**，从 `0001` 连续递增。

> 历史遗留：`docs/` 原先是 `00-feature-matrix.md` … `09-local-server-verification.md` 的平铺编号。
> 已按上面的规则迁入分层目录，**原编号不再保留**。旧路径在 git 历史里仍可查到。

---

## 三、状态标记约定

每份 `plans/` 与 `adr/` 文档**开头必须有状态行**：

```markdown
> 状态：**待确认** | **已接受** | **已取代** | **已废弃**（ADR）
> 状态：**规划中** | **进行中** | **已完成**（计划）
```

`已取代` 必须写明被谁取代：`> 状态：**已取代** → [ADR-0002](0002-xxx.md)`。

🔴 **两层词表不许混：ADR 那一列只写「待确认／已接受／已取代／已废弃」，「实施中」是计划层的词。**
把它们混用的代价在 2026-10-20 现量查出来了：本节下面那张索引表里 **0050、0051 两行状态写着「🔄 实施中」，而两份本体第 3 行都是「已接受」** ——
读者从索引读到的意思是"这条决策还没拍"，而它早就拍了；决策的**实施进度**属于 `plans/`，索引那一格只能给指针。
同批还查出 **0008（本体已被 0046 取代，索引仍写"已接受"）** 与 **0024（本体 2026-09-27 就改成"已接受"，索引停在"待确认"）**。

**为什么只有索引会漂**：ADR 本体冻结（不许改），所以本体那一行是**稳定事实**；索引那一格是它的**抄件**，
而抄件没有任何门禁比对 —— `check:docs` 只验链接可达，`check:doc-citations` 默认只扫 1 份文档（见 `docs/plans/collaboration-shared-lists.md` §9.5 末条）。
⇒ **改 ADR 状态时只改本体那一行，索引那格改写成"进度见…"这种指针，别再抄一次状态词。**

---

## 四、写作规则

1. **链接用文件相对路径**，不要写仓库根相对路径。
   - ✅ `` [架构](reference/architecture.md) ``
   - ❌ `` [架构](reference/architecture.md) ``（从 `docs/` 里这样写会解析到 `docs/docs/`）
   - 在**反引号 code span** 里提及路径时，用仓库根相对路径（不会被解析，只是给人看）。
2. **提交前跑死链检查**：
   ```bash
   node research/tools/docs-link-check.mjs
   ```
   它扫描全部 `.md`，解析每个相对链接，死链则**退出码 1**。跳过 `research/upstream/` 等第三方克隆。
3. **不确定的事标"未核实"**，不要写成结论。调研类文档尤其重要。
4. **数字要给证据**：引用代码行数、版本号、日期时，写明是怎么得到的。

---

## 五、索引

### ADR — 架构决策记录

| 编号 | 决策 | 状态 |
|---|---|---|
| [0083](adr/0083-task-abandonment-fifth-state-and-share-boundary.md) | 🗑️ **任务加第五态「放弃」**：新可选字段 `Task.abandonedAt`，与完成/回收站/彻底删除互不推导，且 🔴 **隐藏归动作层的 list 分裂**（照 `Project.archived` 的 W9 形状）而不是各宿主自己 filter —— 那是 [ADR-0048](adr/0048-deletion-four-states-and-the-no-physical-erase-boundary.md) I5 点名的失效形状。同批钉三条边界：置顶只有一个字段 `pinnedAt`（不设 `isPinned`/`sortOrder`）、单条任务分享走**成员制**不做公开只读链、附件跟随 [ADR-0081](adr/0081-encryption-is-opt-in-not-default.md) 的整库档位不单独加密。取代 0048 §2 的"四个状态"中的**"四个"**，其余结论一条不动 | ✅ **已接受**（产品负责人 2026-11-02 授权按对标补齐单任务面并委托排序；三处边界由本轮拍定）|
| [0082](adr/0082-assistant-has-no-permission-tier.md) | 🤖 **内置助手不设权限档**：删掉 `assistantTier`（只读 / 执行）——助手看得见整份工具目录，写入靠风险闸门（低风险自动、高风险逐条确认）+ 一次性并集披露，不由一个用户要先拨对的开关决定。取代 [ADR-0045](adr/0045-conversational-assistant-split-authorization-from-catalog.md) §5 D-5 的"两档起步落地"，其余结论一条不动 | ✅ **已接受**（产品负责人 2026-11-01：「都不需要有权限的设计，没必要区分只读和执行」）|
| [0081](adr/0081-encryption-is-opt-in-not-default.md) | 🔐 **默认不加密**：新账号载荷模式默认 `readable`（服务端可读），端到端加密改成设置里**显式开启**；开启/关闭仍各是一次整库迁移，两个方向都拒「半密半明」。取代 [ADR-0080](adr/0080-e2ee-is-optional-with-device-held-key.md) §一第 1 条的「默认+卖点」，其余结论不动 | ✅ **已接受**（产品负责人 2026-11-01：「默认是明文；加密变成用户显式开启」）|
| [0080](adr/0080-e2ee-is-optional-with-device-held-key.md) | 🔐 端到端加密是**默认**而不是**强制**：用户可以显式关掉（关闭 = **整库解密重传**，两个方向都走既有 staging，不留"半密半明"）；口令从"每次都要"降级为"加设备 / 恢复 / 轮换"才出现，root 默认由设备持有；服务端入口闸门改成**按账号模式互斥拒收**（`readable` 收明文拒密文）。改的只是"能不能选"，默认值与卖点不变 | ✅ **已接受**（产品负责人 2026-11-01 拍板；开发阶段无存量 ⇒ 可逆性两向都开，推广前须重审"不可撤回窗口"） |
| [0078](adr/0078-admin-console-boots-without-local-store.md) | 管理后台页**独立启动**：`/admin` 不初始化本地 op-log（它只用服务端 HTTP），另一张标签页占着 OPFS 排他锁时也能进；未登录就地给 `AuthPanel`；非管理员不画分区导航 | ✅ **已接受**（D4 产品负责人 2026-10-30 拍板；D1–D3 工程裁决）；实施见 [后台计划](plans/admin-console.md) §10 |
| [0077](adr/0077-inbound-hosted-extraction-at-ingest.md) | 托管档的「接收即抽取」：服务端只在**接收那一次请求的内存里**读明文（HPKE 封好之后谁也打不开），抽完把源正文从行上抹掉、结果重新封给同一枚收件人公钥；任务写回仍是设备的，服务端不持根密钥、不写 op、不建许可 | ✅ **已接受**（工程裁决 2026-10-27）；**未上线、未对外披露**，迁移未 apply，披露清单归负责人 |
| [0076](adr/0076-admin-subscription-grants.md) | 后台的三种订阅发放（赠送 / 免费升级 / 收回）：只写 `provider='admin-grant'` 那一行、能力一律从 SKU 派生、发放不进营收，并兑现 ADR-0038 §4.2 那张审计表 | ✅ **已接受**（工程裁决 2026-10-25）；部分解除 [ADR-0038](adr/0038-admin-console-scope.md) §2 三的"不做改订阅"，实施见 [后台计划](plans/admin-console.md) §9 |
| [0075](adr/0075-announcements-are-a-content-channel.md) | 运营公告是**一条内容通道**，不是一种通知：明文下发、服务端独占"有效"的裁决权、忽略只记在本机（不做账号级阅读史）、下架即删除 | ✅ **已接受**（工程裁决 2026-10-24）；实施见 [后台计划](plans/admin-console.md) §8.3 |
| [0066](adr/0066-official-central-identity-and-self-hosted-auth.md) | 官方中央身份、自托管认证与 E2EE 边界 | 已接受；[实施状态](plans/archive/unified-central-auth.md) |
| [0067](adr/0067-shared-list-write-routing-and-merge.md) | 共享清单的写路径路由与多写者合并语义（承接 0062；线协议一次定，M2 做路由+因果时钟+并发可见，M4 做签名） | 已接受（工程裁决 2026-10-22）；实施见 [协作计划](plans/collaboration-shared-lists.md) §9.3 的 M2/M4 |
| [0068](adr/0068-share-member-identity-and-content-publication.md) | 共享清单的成员侧身份（收窄 0067 裁决一的 PROJECT 那一支）、读侧按 shareId 归并、存量内容发布快照 | 已接受（工程裁决 2026-10-22）；M2 的读侧合并与发布那两片的判据来源 |
| [0001](adr/0001-license-decision.md) | heyta 自身的许可证选择 = **MIT** | ✅ **已接受** |
| [0002](adr/0002-migration-tooling.md) | 数据库迁移方案：继续用 Prisma，不引入 Flyway | ✅ **已接受** |
| [0003](adr/0003-multi-platform-strategy.md) | 多端策略：业务逻辑全在 `packages/`，`apps/*` 只做壳 | ✅ **已接受** |
| [0004](adr/0004-ui-stack.md) | UI 技术栈 = **React Native**（跨平台） | ✅ **已接受** |
| [0005](adr/0005-ai-data-path.md) | AI 能力的数据路径 = **客户端内 + 用户自有推理端点**为默认；🔴 云端 AI 是**显式例外**（由 ADR-0013 补充，不再是「不做」） | ✅ **已接受** |
| [0006](adr/0006-supply-modes.md) | 同步与 AI 的**供给模式**：自备与托管并存；🔴 托管 AI 与 E2EE 互斥，必须显式例外 | ✅ **已接受** |
| [0007](adr/0007-transport-security.md) | 传输安全：**允许明文 HTTP，但不静默**（E2EE 保护内容、不保护令牌）；🔴 iOS 的 ATS 覆盖范围未实测 | ✅ **已接受**（iOS 待实测） |
| [0008](adr/0008-vector-clock-limit.md) | 向量时钟上限 **20 → 100**：把墙挪远、**不假装拆掉**（真正的修法是因果安全压缩，未做） | ⚪ **已被 [0046](adr/0046-lossless-vector-clock-frontiers.md) 取代**（本格以前写"已接受"，是把 0046 落地那一刻的旧抄件当真值读了；ADR 本体一个字没改） |
| [0046](adr/0046-lossless-vector-clock-frontiers.md) | 取代 0008：向量时钟无损保存/比较/下载；超大时钟显式拒绝；签名因果前沿作为后续压缩边界 | ✅ **已接受** |
| [0047](adr/0047-checkpointed-incremental-hydration.md) | 可校验 checkpoint 驱动增量水合；损坏时完整回退；归档必须被 checkpoint 覆盖 | ✅ **已接受** |
| [0050](adr/0050-e2ee-key-lifecycle-and-recovery.md) | E2EE 密钥生命周期与恢复；[威胁模型](research/e2ee-key-lifecycle-threat-model.md)。Web 恢复、迁移、撤销后重新认证及 root rotation、AI 字段出境已有真实 HTTP/PostgreSQL 证据；Android/iOS 当前 Release 与 Node/SQLite 的 Vault 双向互读已有独立证据，iOS Release 的认证→创建/确认 Vault→解锁→加密上传也已有独立证据；iOS legacy migration、移动本地撤销收尾与实体设备语义仍待完成。逐项状态、失败恢复与证据以 ADR 当前边界表为准 | ✅ **已接受**（2026-10-03）——决策状态 ／ 实施进度是两件事：本格此前只写「🔄 实施中」，那是**计划层**的词，读起来像这条决策还没拍，而本体第 3 行写的是「已接受」 |
| [0051](adr/0051-mobile-reminder-delivery.md) | 原生提醒调度与回执语义；状态与平台证据回填 [多端覆盖计划](plans/goal-multi-end-coverage.md) §4 | ✅ **已接受**（2026-10-03；同一类混用 —— 实施进度在计划 §4，本格不再复述，它一漂就把"决策未拍"的假象读给读者） |
| [A/E/D 证据](research/aed-implementation-evidence.md) | 原 A/E/D 范围的实现与验收记录；不能代替后续 B/C 验收 | 已记录 |
| 🔴 [0048](adr/0048-deletion-four-states-and-the-no-physical-erase-boundary.md) | **删除的四态语义**（2026-10-03，回收站/归档计划的 W0 交付物）：四态定义与 I1–I5 五条不变量；🔴 **I5「隐藏由层负责，不由调用点负责」**（由本轮实测的 D9 搜索漏墓碑 / D11 归档对 AI 全可见共同逼出）；`purgedAt ⇒ deletedAt` 且**不是物理擦除**；**不设自动保留期**的三条论证 + 重新讨论的终点条件；回收站**不收提醒与专注记录**是语义差异而非排期；物理擦除两条候选与四条**明确否决**；壳级窄门面不提供误删恢复是边界不是缺陷；§8 政策那句按实话改写并标**法务口径待最后确认**；§9 逐条列「有没有常驻机器判据」（含两条还没有的） | ✅ **已接受**（§8 措辞待产品负责人逐字确认） |
| 🔴 [0049](adr/0049-account-closure-erasure-semantics.md) | **注销账号的销毁语义**（2026-10-03，批次 E 交付物，承接 ADR-0048 §11 的待拍）：🔴 **不加冷静期** —— 这里记录的是我**推翻自己上一轮的提案**，四条理由（与"一定要彻底销毁"反向、Art.17 要的是覆盖面不是缓冲、真实担忧改由确认界面的信息量解决、政策一致性）；GDPR 口径**加进现有九份、不另立第二份事实源**；P-12 被**拆成两件事**：备份 crypto-erase 只解决 Art.32（安全），**解决不了 Art.17**（逐人删除），整库快照上做逐人擦除的三条路都排在本批之后；`user_consents` 随注销删除**不是** GDPR 缺陷（那条担心被写下来防重提） | ✅ **已接受**（E2/E3/E5 仍是待办，见[计划](plans/trash-and-archive.md) §10） |
| [0009](adr/0009-duplicate-op-idempotent-success.md) | 精确重复的 op 回**幂等成功**（附原 serverSeq），不再回 `DUPLICATE_OPERATION`；id 冲突仍硬拒绝 | ✅ **已接受** |
| [0010](adr/0010-ai-config-routing.md) | AI **配置路由**：三道闸（总开关 / 允许远程 / 逐功能出境授权）；🔴 **回退不得跨越隐私边界**；能力显式声明不推断；URL 校验双点执行 | ✅ **已接受** |
| [0011](adr/0011-local-api-mcp.md) | 本机 API / MCP：默认关、只监听回环、显式 token、逐工具授权；🔴 **加密条目可列举不可读**；写入只能经 `dispatch()` 形状的端口 | ✅ **已接受** |
| [0013](adr/0013-cloud-ai-and-maas.md) | 🔴 云端 AI 与 MaaS：**方向已定**（会提供统一云端 AI 并按此收费，后续 MaaS），但**开放条件未满足**；托管模式**不是端到端加密**（承接 ADR-0006） | ✅ **已接受**（🔴 2026-10-05：**"开放条件未满足"这一半已被 [0054](adr/0054-managed-ai-retention-and-selling-preconditions.md) 取代** —— 保留策略定案、计量已实现；**"不是端到端加密"那条没被取代**） |
| [0012](adr/0012-self-host-transport-policy.md) | 自托管传输策略：生产环境**只**拒绝**公网**明文 `PUBLIC_URL`（私网/回环放行）—— 与 iOS ATS 的"私网放行、公网明文拦截"对齐 | ✅ **已接受** |
| [0014](adr/0014-memory-switch-and-corrections.md) | 🔴 记忆偏好层的两个闸门：**主开关默认关闭且 fail-closed**（必填参数，不是可选）；用户**纠正进 op-log** 跨设备同步，且因 `applyOperation` 静默忽略未建模实体类型 —— **不需 bump schema** | ✅ **已接受** |
| [0015](adr/0015-four-quadrant-as-derived-view.md) | 四象限是**派生视图**，不是第四套存储｜`important` 与 `urgent` 从既有字段推导，不加持久化字段 | ✅ **已接受** |
| [0016](adr/0016-undecryptable-ops-do-not-block-sync.md) | 🔴 读侧解不开的 op **跳过 + 推进游标 + 结构化上报**（否则一条坏 op 让**别的**设备永久卡死）；但**整页都解不开时抛错且不推进游标**（口令打错≠历史混口令）。是 [ADR-0009](adr/0009-duplicate-op-idempotent-success.md) 的读侧对偶 | ✅ **已接受** |
| [0017](adr/0017-single-paid-tier-and-payment-channel.md) | 💰 **唯一付费档的价格与支付通道**：大陆 **¥99/年**、海外 **$49/年**、自建**永久免费**（承接 [subscription-boundary.md](plans/subscription-boundary.md) §0，并**关闭**它 §3 一直留着的「价格未定」）；改价必须三处同时改，由 `scripts/check-pricing-consistency.mjs` 拦 —— ⚠️ **价格与周期结论（¥99/年、$49/年、年付）已被 [ADR-0020](adr/0020-ai-subscription-two-tiers.md) 取代**；「自建永久免费」与「不自动续费」两条**保留** | ⚠️ **已取代**（仅价格与周期结论） |
| [0018](adr/0018-adjustable-pricing-and-coupons.md) | 💰 **价格可运行期调整 + 自建优惠券域模型**：代码基线 + 数据库版本（带生效区间，**有缝绝不回落**）；券一单一券、13 个拒绝原因、名额口径 `reserved/applied/reversed` 计数而 `expired` 不计数；顺带**修掉** ADR-0017 §4「回调只校验金额是价目表里的某一个」那个洞（改成跟订单冻结金额比）—— ⚠️ **它 §1.2 的「只有一个付费档 / 不做月付」与「¥99/年、$49/年」两个前提已被 [ADR-0020](adr/0020-ai-subscription-two-tiers.md) 取代**；价目表 / 券模型 / 基点 / 取整方向 / 券不跨币种这些**结论不受影响** | ⚠️ **已接受**（两个价格前提已被取代） |
| [0019](adr/0019-upload-rejection-does-not-block-download.md) | 🔴 **上传被拒不得阻断下载**：被服务端**永久拒绝**的 op **移出重传队列**并结构化上报（新 `UploadStatus` 取值 `rejected`、新上报原因 `upload-rejected`）—— 否则一条坏 op 让一台设备**永远失去下载能力**，队列也永不收敛；但**只对永久拒绝**这么做：可恢复失败（网络抖动 / 限流）照旧退避重传，否则会静默丢数据。被拒的 op **不删除**，仍留在 op-log 里 | ✅ **已接受** |
| [0020](adr/0020-ai-subscription-two-tiers.md) | 💰 **托管与 AI 都按月卖**：收费的是**我们替你运维服务器**与**我们的云端 AI**（不是功能、不是同步）；非 AI 能力永久免费；**两档 —— ¥5/$5（全部功能 + 官方托管同步）与 ¥12/$12（再加我们的云端 AI 300 次/月）**，两档功能完全相同，差的只是含不含我们的 AI；自带端点的 AI **永久免费且不计量**；计量只记**动作次数**（不记 token —— token 数暴露内容长度） | ✅ **已接受** |
| [0021](adr/0021-managed-ai-model-deepseek-flash.md) | 🤖 **托管 AI 用 DeepSeek V4.1 Flash**：关闭 [0020](adr/0020-ai-subscription-two-tiers.md) §5 第 1 条。选它的理由是**单位经济**而不是「它够用」—— 300 次/月 的 token 成本 ≈¥2.01（占 ¥7 增量 **29%**），换 pro 级 ≈¥7.71 **超过 ¥7 增量本身**；所以「换模型 = 换价」，两者不能分开定 | ✅ **已接受** |
| [0022](adr/0022-resilience-state-stays-derived.md) | 习惯韧性的**冻结余额保持纯派生且不上界面**（界面只显示"它替你保住了什么"）；🔴 **冻结参数只能放宽、不能收紧**，收紧必须走代码常量切分点 —— **仍然不加字段** | ✅ **已接受** |
| [0023](adr/0023-managed-ai-quota-not-implemented.md) | 🔴 **托管 AI 的「300 次/月」本轮不实现**：不改变 [0020](adr/0020-ai-subscription-two-tiers.md)/[0021](adr/0021-managed-ai-model-deepseek-flash.md) 的额度与模型，判定的是**落地顺序** —— 端点 / 计量 / `deepseek` 调用 / 收银台**一个都不存在**，而承诺已在文案与法务里，所以定成「**计量存在之前 `hosted-ai-monthly` 不得被售卖**」；`pnpm check:ai-quota` 把**唯一数字源**（参考文档 `ai-quota-ssot` 块）与五处承诺、以及状态↔实现绑定起来 | ✅ **已接受**（🔴 2026-10-05：**结论已被 [0054](adr/0054-managed-ai-retention-and-selling-preconditions.md) 取代** —— 计量已实现、禁售按 0023 自己写的顺序解除；正文一字未改，留作历史。⚠️ 那五处承诺里"这一档现在能不能用"仍以 0054 §8 为准：**客户端仍打不开**） |
| 🔴 [0024](adr/0024-desktop-shell-and-ui-convergence.md) | **UI 收敛方向 = React Native + react-native-web；桌面壳 = Electron**：UI 只写一份 RN 组件；桌面选 Electron 而非 Tauri，**因为 `SqliteDriver` 是同步接口而 Tauri 只有异步 IPC**，Electron 有同步 IPC（`sendSync`）且自带 Node 24（现成 `NodeSqliteDriver` 零改动）；否决 react-native-windows（**Linux 无官方目标** + macOS 落后 v0.81.9 vs RN 0.84.1）。🔴 含**显式例外**：系统小组件**不纳入** UI 收敛（是 3 份原生 UI + 1 个 JSON 模板，禁用 headless-JS 组件库） | ✅ **已接受**（产品负责人 2026-09-27 在「确认 Electron / 改用 Tauri / 先不定」里点了 Electron；本格此前写"待确认"，抄的是 ADR **改状态之前**那一版 —— 本体第 3 行早已是「已接受」。⚠️ 它的"UI 形态"那一半此后被 [0031](adr/0031-native-apps-everywhere-not-pwa.md) 收窄、被 [0036](adr/0036-main-battlefield-and-rn-single-source-ui.md) 定为 RN 单源、又被 [0037](adr/0037-desktop-ui-falls-back-to-webview.md) 退回 M2，逐段以那三份为准；**壳 = Electron 这条没被推翻**） |
| 🔐 [0025](adr/0025-widget-snapshot-confidentiality.md) | **小组件快照的机密性 = 设备密钥加密**：共享容器放密文快照，密钥由应用预派生好放进共享 Keychain/Keystore，**组件内只做一次 AES-GCM-256、永不跑 KDF**（四个做内容组件的 E2EE 实现无一在组件里跑 KDF）；锁屏取一组"不暴露"默认值 —— **首版不做锁屏组件** + Android `not_keyguard` + iOS 默认脱敏（🔴 **加密快照解决不了锁屏可见性，两者正交**）；🔴 **`NSFileProtectionComplete` 与 Continuity 互斥**，首版不设以保留后者，但**做锁屏组件时必须在两者间二选一**；清单颜色传已解析的 `{ light, dark }`，理由是"槽位→颜色只该解析一次"而**不是**"原生做不到"（⚠️ 那条原始证据因大小写敏感 grep 而错误，已在 ADR §2.4 与本仓库两处更正） | ✅ **已接受** |
| [0026](adr/0026-refund-side-entitlement-revocation-not-implemented.md) | 💰 **退款/拒付侧的权益回收本轮不做**：三个洞不是同一个洞 —— 退款通知被 adapter 有意 fail-closed 拒绝、`reverseOrderOnRefund` 零生产调用方、`onRevoke` 未注入；🔴 真阻塞是**权益模型里没有"哪一笔支付买了哪一段"**（`Subscription` 只有一行 + 单个 `currentPeriodEnd`，能力是**替换**而支付是**叠加**），所以"退第 2 笔、保留第 1 笔"**无法表达**，按笔回收的最小单位是整行 = **过度回收**；退款政策本身也未定（业主决定）。否决"只接订单侧"的半截路径，含**最小实现清单**（清空之日即本 ADR 被取代之日） | ✅ **已接受** |
| 🔑 [0029](adr/0029-refuse-to-delete-last-passkey.md) | 🔐 **账号上最后一条通行密钥不允许被自助删除**（409 `last_passkey_required`），判断写在 `deleteMany` 的**谓词里**而不是先查后删 —— 那是**唯一的 TOCTOU 防护**（两个标签页各删一条会让账号一条都不剩）；否决"允许删到零"与"允许但二次确认写清楚"，因为两者都把账号可进入性寄托在**用户读到一条文案**上，而这个操作恰恰发生在用户"整理旧设备"、最不细读文案的时刻。🔴 **依赖一条已认证的"添加凭据"通路** —— 邮箱注册路径对已验证账号是**静默空操作**（`verifyRegistration` 防枚举），照做的用户会以为加上了、删掉旧的、然后进不去。⚠️ 不做改名（`Passkey` 无 `name` 列，需迁移） | ✅ **已接受**（判据已被 [0041](adr/0041-last-passkey-guard-keys-on-any-usable-entry.md) 修订） |
| 🕵️ [0030](adr/0030-passkey-not-found-existence-oracle.md) | **未认证的通行密钥验证端点明确接受一个存在性预言机**：用两个 `code`（`passkey_not_found` / `passkey_verification_failed`）区分"服务端已不认得这条凭据"与"验签没过"，而 `message` 刻意保持同样笼统，判别**只靠 `code`** —— 因为这两种成因需要**完全相反**的动作（重新注册 vs 再试一次）。接受的代价是：调用方能以**已知 credential ID** 为键问出"它是否还注册着"。理由：该 id 本非秘密（每次登录明文出现在断言响应里）、32 字节随机不可枚举，且收益落在**已经进不来的用户**身上。🔴 **不外推**：不为"账号/邮箱是否存在"、"某个 id 属于谁"背书（删除路径上"不是你的"与"不存在"仍**逐字节同形**）；`SAFE_ERROR_MESSAGES` **未**放宽。⚠️ 隐含前提：一旦 credential ID 变成可枚举，本结论**立即失效** | ✅ **已接受** |
| 📱 [0031](adr/0031-native-apps-everywhere-not-pwa.md) | **每一端都交付原生应用，PWA 不是任何端的交付形态**。🔴 **Capacitor 被否决**：它**根本没有 Windows 平台**（官方平台导航只有 iOS / Android / Web(PWA)，`npx cap add` 无 `windows`），且它是"WebView + 插件"、**渲染不了系统小组件** —— 理由是**能力**，不是代码量（代码量口径已被 0032 作废）。**"代码只写一份"靠 `packages/ui` 共享实现，不靠换壳**。⚠️ **收窄** [ADR-0024](adr/0024-desktop-shell-and-ui-convergence.md) §2.5：那里说的"PWA 价值上升"指 **Windows 小组件注册所需的 package identity 这条技术路**，不是"Windows 可以交 PWA 了事"。⚠️ Windows 那一行先由 [0032](adr/0032-windows-native-via-rnw.md) 改为 RNW、**又由 [0034](adr/0034-windows-native-winui3-not-rnw.md) 改为 WinUI 3 原生**、**最终由 [0036](adr/0036-main-battlefield-and-rn-single-source-ui.md) 回到 RNW（0.84.0 与移动端逐字对齐）** | ✅ **已接受**（2026-09-29 确认，依据见其 §6） |
| ⚪ [0032](adr/0032-windows-native-via-rnw.md) | ~~Windows 桌面端迁到 react-native-windows 原生~~。**🔴 已被 [ADR-0034](adr/0034-windows-native-winui3-not-rnw.md) 全部取代**：本文 §3.1 的前置"先升 RN 再上 RNW"**自我否定** —— RNW 最新**稳定版就是 0.84.0**、**无 0.85+**，抬了 RN 就没有 RNW 可用。仍然有效的部分：Capacitor 没有 Windows 平台、"哪怕是代码量偏大"抽掉了 ADR-0024 §2.2 的论证前提、以及它记录的三笔成本清单（C1/C2/C3 —— 0034 §1.3/§1.4/§1.5 在三条上做了复核并改判） | ⚪ **已取代** |
| 🪟 [0034](adr/0034-windows-native-winui3-not-rnw.md) | **Windows 走 WinUI 3 / Windows App SDK 原生（C#），不走 RNW**。🔴 决定性事实：RNW npm `dist-tags` 的 `latest = 0.84.0`，**稳定版 0.85/0.86/0.87 全部不存在**，而 RN 上游已 **0.87.1** ⇒ 选 RNW = 把整个 monorepo（含旗舰 `apps/mobile`）**冻在一个已出上游支持窗口的 RN 上** —— 那是**产品**代价，而"哪怕是代码量偏大"只授权**代码量**。**同时改判三条**：C1 消失（`Microsoft.Data.Sqlite` 是 **ADO.NET**，API 全同步）、C3 消失（微软有**官方 C# widget provider 教程**，"无先例"只是选 RNW 造成的）、C2 真实规模是 **heyta 自己的 4 个原生库 / 3 个缺口**（不是生态的 2.8%）。⚠️ 唯一没解决的：**`packages/domain`（6603 行纯 TS）的单源问题**，由 spike 拍板（D1 C# 移植 + golden fixture ↔ D2 内嵌 JS 引擎） | ⚪ **已被取代**（2026-09-29 由 [0036](adr/0036-main-battlefield-and-rn-single-source-ui.md) 取代；见其 §7 勘误。⚠️ §1.3/§1.4/§1.5/§6 的**跨语言通道结论继续有效**） |
| 🌐 [0033](adr/0033-multi-page-site-and-bidirectional-reachability.md) | **站点多页架构 = 单一页面注册表驱动的静态入口，且站点与应用互为可达**。产品要求「完整的产品及路由实现，**禁止孤立路由、禁止产品孤岛**，完美融入现有界面」。选**多 HTML 入口**（内容站、SEO 最好、**不推翻**"不引入路由库"），但入口/导航/页脚/sitemap/门禁**全部由一份 `site/pages.ts` 注册表生成** ⇒ **没有一条路径能新增页面而不出现在导航里**（N2 从主张变成结构）。🔴 另一半是**实测为零**的反向链路：`apps/web/src` 里 `href=` **0 处**、`mobile` 里 `Linking.openURL` **0 处** ⇒ 应用对外**一个链接都没有** —— 这正是"产品孤岛"。新增构建期 `VITE_SITE_URL`（与 `VITE_APP_URL` 完全对称，未配置时**不渲染**），应用里三个落点：设置页「帮助与关于」→ `/help`、`/changelog`；订阅/到期提示 → `/pricing`；同步出错提示 → `/help`。配套 **A8 `check:site-reachability`** 门禁 | ✅ **已接受** |
| 💾 [0027](adr/0027-unified-client-storage-sqlite-everywhere.md) | **客户端存储统一 = SQLite everywhere**：三端共用同一套 SQLite 存储契约；web 从 IndexedDB 迁到 `@sqlite.org/sqlite-wasm`（Apache-2.0）+ OPFS 的 **SyncAccessHandle Pool VFS**，**`SqliteDriver` 的同步接口一行不改**（依据是 SAH Pool 产出的 DB 对象方法本身同步，§3.2 一手核实）。🔴 **在鸿蒙上实测之前，不得把 FTS5 / sqlite-vec 当作鸿蒙端已具备的能力** —— 检索能力必须是**运行时能力协商** | ✅ **已接受** |
| 🧵 [0028](adr/0028-web-sqlite-must-run-in-worker.md) | **web 的 SQLite 必须跑在 DedicatedWorker 里**：`FileSystemSyncAccessHandle` 的暴露范围是 `[Exposed=DedicatedWorker]`，**页面主线程上 `createSyncAccessHandle` 根本不存在** ⇒ 主线程调 `installOpfsSAHPoolVfs()` 必然失败。跨到主线程那一层**必然异步**（postMessage 的性质）。⚠️ 它**收窄**了 [0027](adr/0027-unified-client-storage-sqlite-everywhere.md) 的一处判断 | ✅ **已接受** |
| 🔧 [0035](adr/0035-ai-tool-calling-reuses-local-api.md) | **AI 工具调用复用本地 API 的同一套契约**：`packages/local-api` 的工具目录 / 授权判定 / 执行器与内置 AI **共用**（`isToolGranted` / `runReadTool` / `toWriteIntent`），**不另建一份** —— 否则"内置 AI 能用、MCP 不能用"这类漂移只会靠运气被发现 | ✅ **已接受** |
| 🔴 🧭 [0036](adr/0036-main-battlefield-and-rn-single-source-ui.md) | **当前的多端路线权威**：**主战场 = 移动端 + macOS + Windows**（Web 降为次要、不再是功能首发地；Linux 同架构但不做专项功能）；**UI 单源 = 用 React Native 作唯一 UI 实现，各端 RN 平台实现渲成该平台的原生控件**（Windows → `react-native-windows`、macOS → `react-native-macos`、Web → `react-native-web`、系统小组件沿用 [0024](adr/0024-desktop-shell-and-ui-convergence.md) 的例外）；**采用方式 = content islands**（微软 Office 的公开做法，40+ 体验嵌进既有原生应用，不做大爆炸重写）。🔴 它**取代了 [0034](adr/0034-windows-native-winui3-not-rnw.md)**：0034 否决 RNW 的唯一决定性理由（"会把移动端冻在支持窗口外"）**前提被证伪** —— `react-native-windows@0.84.0` 的 peer 就是 `react-native 0.84.1`（与 heyta 逐字相同），且 RN 官方矩阵里 **0.84 本来就是 Unsupported**（heyta 已在窗口外，不是 RNW 推进去的）。依据 [最佳实践调研](research/multi-platform-best-practice.md) | ✅ **已接受** |
| 🖥️ [0037](adr/0037-desktop-ui-falls-back-to-webview.md) | **桌面 UI 退回 M2：原生壳 + 内嵌共享 Web UI**。🔴 **实测把 RNW 路线否掉了**：`packages/ui` **能**零改动进 RNW 的 Metro bundle（1,895,932 B，`task-item-` 只出现 1 次），但 RNW 0.84 要求 **MSVC v145（VS 2026）**；本机只有 v143 ⇒ 能编能链、**启动即崩**（`0xC0000409` FAST_FAIL_GS_COOKIE_INIT）。**我把 VS 2026 装上补齐 v145 做了对照**（`MSBUILD_EXIT=0`、exe 3,483,136 B）—— **崩法逐字相同** ⇒ **工具集不是变量**。按方案预写的判据退 M2，并**接受残差**：桌面端 UI 不是原生控件，换取「UI 组件真的只有一份」。M2 三样前提**今天全部已就位**（能出窗口的原生壳 / WebView2 已在许可证清单 / `packages/ui` 已被 web 消费）。**复活条件写死**：RNW 出现能在本机开出窗口的版本 + `react-native-svg` 的 Windows 工程在 New Arch 下能产出 `OutputPath` | ✅ **已接受** |
| 🛠️ [0038](adr/0038-admin-console-scope.md) | **管理后台复用 SSOS 的「模式」，不抄它的页面** —— 它那 42 个页面服务的是租户/税务/合规/Mailu，heyta **一个对应模型都没有**；范围＝用户/订阅/订单/优惠码/邀请 + 三个不碰钱的支持动作；权限＝单级 `users.is_admin`（默认 false，**只能由 CLI 授权**） | ✅ **已接受** |
| ✉️ [0039](adr/0039-email-first-auth-and-desktop-reverse-authorization.md) | **鉴权走邮箱链接全链路**（一条链接走完注册+登录）· 桌面壳走**系统浏览器反向授权** · 手机号通道**预留**。🔴 主线修复：`/verify-email` 原来**GET 就消费令牌**（邮件客户端的链接预取会替用户把它烧掉），现与 `/magic-login` 对齐成确认页；三类令牌（登录 / 邮箱注册 / 通行密钥注册）由 `verifyEmailLink` **一份实现**分流。🔴 第二个主线修复：确认页与**分属两个 agent cluster**（服务端 helmet 的 COOP/OAC vs 静态产物没有）⇒ `sessionStorage` 跨不过那一跳，会话改走 **URL fragment**。绿/红一对（含 3 份注入与 2×2）见 `apps/web/evidence/email-chain/` | ✅ **已接受** |
| 🔑 [0040](adr/0040-email-password-auth-decoupled-from-e2ee.md) | **登录口令只用于认证，与 E2EE 口令解耦**；Argon2id（OWASP 最低参数 `m=19456,t=2,p=1`）+ pepper 作**原生 `secret` 参数**，存 **PHC 自描述串进已有的可空列** ⇒ 🔴 **不加列、不 bump `CURRENT_SCHEMA_VERSION`**；口令进**系统钥匙串**（Web 例外，仍只在内存）。取代 [0039](adr/0039-email-first-auth-and-desktop-reverse-authorization.md) §1.4「密码这条路**不存在**」里那句"若将来要加是新决定"。🔴 **对 NIST SP 800-63B Rev 4「单因子 SHALL ≥15 字符」是有意的偏离**（下限 **8 个码点**，唯一真源在 `packages/shared-schema/src/auth-http-contract.ts`），而偏离成立的前提是**三道补偿控制同时存在**（本地常见口令表**精确匹配**、不引入 core 的分数门槛 / HIBP **只在设口令那一刻查、登录路径一律不查**、fail-open **必须留一条 warn** / 账号级失败锁定 5 次 15 分钟）—— 缺一即打回 ⇒ **产品文案不许称"符合 NIST 800-63B"**。同一刀把四类令牌改成 **SHA-256 hex 存、按哈希查**（原缺陷：明文入库，一次数据库读 = 全站账号接管）。爆破锁的是**口令认证器不是账号**（防 Denial-of-Account：喷别人邮箱就能把真主人关在门外）；反枚举的三条同码同文案靠**对 dummy PHC 串真跑一次校验**对齐耗时。界面**一份**共享组件（`packages/ui/src/auth/AuthForm.tsx`，🔴 **不许写四份表单**）+ **两个秘密两条词条**（「登录密码」可邮件重置 / 「加密口令」不可恢复）。 | ✅ **已接受**（触发 [0041](adr/0041-last-passkey-guard-keys-on-any-usable-entry.md) 修订 [0029](adr/0029-refuse-to-delete-last-passkey.md) 的判据） |
| 🗑️ [0041](adr/0041-last-passkey-guard-keys-on-any-usable-entry.md) | **最后一条通行密钥的守卫改判有没有别的能用的入口**，不再判是不是最后一条（修订 [0029](adr/0029-refuse-to-delete-last-passkey.md) 的判据、保留其取舍）。可用口令 = `passwordHash IS NOT NULL AND is_verified = 1`：🔴 `is_verified` 是承重的（`loginWithEmailPassword` 在校验通过后还会因未验证抛 `email_not_verified`，只看 hash 会放出一个谁也进不去的账号）。🟡 口令被限流**算**能用 —— 判据要建立在稳定事实上，不是瞬时状态。两条判据仍必须在**同一条 deleteMany 谓词**里求值（那是唯一的 TOCTOU 防护），且服务端与界面那句提示同时改。 | ✅ **已接受** |
| 🫧 [0042](adr/0042-glass-material-boundary.md) | **玻璃材质边界：只给悬浮功能层与导航，内容面永远实色**。把「全部玻璃拟态」的产品诉求翻译成 Apple 式材质纪律：判据沿用 MASTER.md §2「内容会从它下面滚过去吗」；🔴 **材质跟着浮层本体走，不跟着入口走**（搜索浮层=玻璃，入口在侧栏不影响）；模态维持 scrim+实卡（玻璃漏注意力）；设置 sheet 维持 95%（88% 事故前科）；Linux 放弃玻璃（GTK4 无 backdrop blur）、移动端不引 blur 库（伪材质，真 blur 另立决策过两道门）；端能力协商只许住在 MaterialSurface 抽象里；玻璃对比度按「tint × 最坏背景」实算 ≥4.5:1；**没有动效的玻璃不交付**。依据 [UI 审计](research/ui-aesthetic-and-design-system-coverage-audit.md) §3.4 逐面裁决表 | ✅ **已接受** |
| 🧭 [0043](adr/0043-timeline-p2-task-start-date-duration.md) | **时间线 P2 的数据模型**：给 `Task` 增加可选 `startDate`（epoch ms）与 `durationMinutes`（正整数）—— 不 bump schema、运行时默认、note 里 AI 估时行降为读时回退源；三态推导 `range/point/unscheduled` 的生产者规则与滴答式拖拽的 op 纪律（每手势一个 op 走 `dispatch`）。授权依据：产品负责人 2026-10-01 批准三阶段方案（= `ai-capability-branches.md` §5.1 预警所等的确认）。🔴 **P2 的代码到 2026-10-04 逐档现量：第 1/2/4/5 档已落，第 3 档（拖拽手势）只有 web 半** —— `packages/ui/src/timeline/TimelineBoard.tsx` 那组 responder 全在 `onScheduleTask` 的开关后面，web 传（`apps/web/src/App.tsx:2274`）而 mobile 不传（`apps/mobile/src/screens/TimelineScreen.tsx:59`）⇒ RN 端一行都不接（ADR 原文本来就写了"移动端手势在 P3"，是我上一版把它读成了两端都落）。进度与读数的**主人**是 [`plans/goal-timeline-rework.md`](plans/goal-timeline-rework.md)，本行只给结论与指针；逐档取证记在 [`plans/detail-pane-alignment.md`](plans/detail-pane-alignment.md) §8.25 第一档，而"这一行原先写「代码未开工」是过期半句"那场两个来源对撞的取证在 [`research/detail-pane-alignment-and-spaced-review.md`](research/detail-pane-alignment-and-spaced-review.md) A0.8。⚠️ 这一行此前挂的状态是过期的，而 `main` 上另一条线**也独立把它修了一次**（那一版没带 web/mobile 这半边，也没点出 ADR §7 标题同样过期）⇒ 两边各改过同一行，**合流时取带限定那一版** | ✅ **已接受**（2026-10-02） |
| 📅 [0044](adr/0044-countdown-anniversary-entity-calendar-data-and-image-tiers.md) | **倒数纪念日（`EVENT` 实体）的四条裁决**：① 新增 `EVENT` 而不是复用 `TASK`（倒数日没有"完成"语义，复用会让"已完成"与"已经 385 天"两套状态共用一个字段）；② 🔴 **部署顺序是硬的**：服务端 `new Set(ENTITY_TYPES)` 认了新实体，客户端才能写 —— 老服务端遇到未知实体会**硬拒**，所以批次一没碰 shared-schema 与服务端；③ 农历/节假日数据按 **A 历法 / B 节日 / C 调休** 三档分发，🔴 **都不进 op-log**（公共事实不是用户数据，进 op-log 等于让每台设备各自养一份会漂移的日历）；④ 素材图片**双档**，默认档必须**客户端加密后才出设备** —— 依据是自家法务表 E 的结构性理由，而"成品图 ≠ 素材图"让卡片第一版就能做。§5 + §5b 两次勘误记的是**农历数据源**这件事：体积闸门实测否掉了"运行时用库"，双实现比对又否掉了"用我们自己的 Meeus 结果随包"（1988/2030 各错一天），最终形状是**构建期生成 + 运行时查表 + 三道独立反证**。⚠️ 反证边界由 vendor 里实际存在的公告年份**推导**（2007–2026），界面上不得暗示 1900–2100 全被证明过 | ✅ **已接受**（2026-10-03；批次一 W1/W3/W4 已落地，见 [计划](plans/countdown-anniversary.md) §3.5） |
| 💬 [0045](adr/0045-conversational-assistant-split-authorization-from-catalog.md) | **内置 AI 助手改为对话式多步，并把授权模型与入站 MCP 解耦**：🔴 **取代** [0005](adr/0005-ai-data-path.md) §3.1 的"不做聊天助手"禁令（它维持的反需求本来就挂着"除非明确有差异化价值"，该条件今天成立）与 [0035](adr/0035-ai-tool-calling-reuses-local-api.md) §2 第 2 条"AI 与 MCP 共用一份授权"；✅ **完整保留**一份工具目录、`AI 类型上产不出 op`、`host.submit 恰好一处`、逐字段出境披露、回退不跨隐私边界、入站侧逐工具默认关。核心约束：**循环放开的是读，写仍然一次一个提案**（至多一个写提案收尾）；多步的出境沿用 0035 已给的"**开始前按可达工具集一次性并集披露**，越集合则停"+ 三个硬上界。§4 记一条实测推翻了自己原计划的缺陷：本机端点的 403 **不带 `ACAO`** ⇒ JS 看不到状态码、只归成 `'network'`，而 `ai-failure-copy.ts` 把 `'network'` 写成"暂时性、设置里改什么都修不好" —— **那句注释就是 bug**，故处置是**上下文推导**而非新失败原因 | ✅ **已接受**（2026-10-03） |
| 📢 [0052](adr/0052-public-facts-are-deployer-supplied.md) | **公共事实由部署方下发** —— heyta 第一条**服务端 → 客户端**的内容通道（节假日/调休这类公共数据**不进 op-log**，理由见 [ADR-0044](adr/0044-countdown-anniversary-entity-calendar-data-and-image-tiers.md)）。判据见 `check:public-facts` | ✅ **已接受**（2026-10-03） |
| 💰 [0053](adr/0053-refunds-only-for-countable-segments.md) | **退款只做「能精确数出那一段」的域**：🔴 **收窄** [0026](adr/0026-refund-side-entitlement-revocation-not-implemented.md) 的适用范围而不是推翻它 —— 它查证的建模缺口（`subscriptions` 记不下"哪一笔买了哪一段"）仍在，做法是把可退的域限到"这一单授予的那一段"，表达不了的形状照旧拒发；临时政策口径（7×24h 全额、例外走后台且必须带理由）**只在代码与本 ADR 里，对外条款一字未改**（属业主拍板） | ✅ **已接受**（2026-10-05；同日后台 tab 已把那四条接口变成运营点得动的一格，读数见 [收款交接](plans/pricing-coupons-handoff.md) §12.6） |
| 🔴 [0054](adr/0054-managed-ai-retention-and-selling-preconditions.md) | **托管 AI 的数据保留策略，与"可售卖"的前置顺序**：🔴 **取代** [0023](adr/0023-managed-ai-quota-not-implemented.md) 的结论，但**没有推翻它** —— 它做的是按 0023 自己的顺序把"计量存在"补出来，**然后**才解除禁售（顺序不可反）；服务端对托管路径**只留计数、装不下内容**（那张表**没有**正文列，判据是"列集合**等于**登记的四个"，多一列即红，不是靠人记得写黑名单）；⚠️ **§4.1 是同日的落地更正**：元数据其实是**两个载体**，而且上限**性质不同**（计数表按时间删、运维日志按容量滚），把它们混成一份字段清单会**同时**写出两种相反方向的假话；措辞上撤回过"不记任何由内容派生的量"那句 —— 字节数就是内容长度，准确说法是"不记能还原内容或其含义的东西"；托管**只能接境内供应商**（白名单是表不是形容词 + 两点校验 + 门禁，见 [0056](adr/0056-endpoint-address-class-and-domestic-managed-allowlist.md)）；🔴 **§8 逐条列了还没做到的**：这一档在任何客户端**都打不开**（没有那个开关、托管路由零调用点），过期清理只在代码里、要等镜像重建才在线上生效 ⇒ 对外文案统一按"仍打不开"写，**"可以下单"与"下单后真能用"是两件事** | ✅ **已接受**（2026-10-05；产品负责人授权"连保留策略与售卖一起开"） |
| 🗑 [0055](adr/0055-account-tombstones-and-restore-gate.md) | **账号注销写墓碑、恢复时以墓碑拒绝复活**（P-12 的代码那一半）：`account_tombstones` 🔴 **故意不带指向 users 的外键**（带级联就等于让删账号把自己的判据删掉），身份残留只有 `email_hash` 且由迁移里的 CHECK 钉成 SHA-256 小写 hex；新增 `server/scripts/restore.sh` —— 表不在就**在导入之前**拒绝、导入失败则闸根本不跑、判据是"逐个墓碑现在 0 行"而不是"删了几行"；accounts 那份产物补上 `--table=account_tombstones`，否则"只恢复账号面"那条路径带着一个读不到判据的库 | ✅ **已接受**（2026-10-05；🔴 **§5 三块板仍要产品负责人拍**：`RETENTION_DAYS` 定多少、备份是否默认加密与密钥托管、是否接受"整库不定点删＋账号面靠墓碑"作为对外口径 —— 代码侧不依赖它们，**对外文案一句都没改**。§3 记了一条现量否证：调研文档建议的"accounts 产物行级过滤"没有兑现对象，因为硬删发生在活库、新备份本来就不含已注销账号） |
| 🌐 [0056](adr/0056-endpoint-address-class-and-domestic-managed-allowlist.md) | **出境目的地的判定补上"地址类别"这一维 + 托管档只接境内供应商**：① 目的地判定过去只有 `mode` 与端点字符串两样输入，"链路本地 / 私网 / 公网 / 需要解析才知道"在**类型里不存在**，所以 `BLOCKED.md` B34 那句"蜂窝算不算远程"当时**连主语都没有** —— 现在有了（`loopback` / `link-local` / `private` / `public` / `unknown` + 可判别的 `known` 分支），而 🔴 **免授权的一格一格都没扩大**（只有字面量回环免），这条由一张**冻住旧算法逐字副本**的样本表钉住，不靠注释；② 🔴 不做 DNS 解析（三条理由：不可复现 · 会把"未知"变成"可信" · 授权必须在发请求之前）；③ 修掉 `mode:'managed'` **无条件返回 `heyta-cloud`、一眼不看端点**那个洞：那个值本身是一句陈述，只能由**封闭主机名白名单**作证（逐字相等，不是后缀匹配），保存与发送两点各执行一次、并由 `check:ai-coverage` 第 8d/8e/8f 段对**构建产物**核一遍；④ 顺序是判据：境内那条排在保留策略那条**之前**（今天就能确定的拒绝不该被"还没定案"盖住），而 `managed` 整体**仍然不可启用** —— 本 ADR 不放开 [0013](adr/0013-cloud-ai-and-maas.md) / [0023](adr/0023-managed-ai-quota-not-implemented.md) 那扇门 | ✅ **已接受**（2026-10-05；§5 第 1 条记了一条会在托管档真接进 `invokeRouted` 时失配的边界。⚠️ 同日 [0054](adr/0054-managed-ai-retention-and-selling-preconditions.md) 撤除了那扇门后面的挡条 —— ④ 那句"`managed` 整体仍然不可启用"从此要读成**当时的状态**，放开它的是 0054、不是 0056） |
| 🧩 [0057](adr/0057-native-system-library-linking.md) | **系统运行时库的动态链接不算"进入产品代码"（Linux 原生壳的许可立场）**：起因不是要不要引入 LGPL，而是实测到 **GTK4 / JavaScriptCoreGTK 早就随 `.deb` 发出去了而一张登记表都没有**（`license-inventory.mjs` 只扫 npm/NuGet 树，系统库既不在 package.json 也不在 lockfile）⇒ §3.2 那两句"每个依赖必须逐项登记"与"LGPL 禁止进产品代码"在这三枚上**前一句从未满足、后一句从未真判**。决策＝四条判定线必须**同时**成立（不进产物 / 不静态链 / 不改上游 / 随发行版走）+ 逐枚登记实测出处 + 双向对账（发出去的每枚都要登记，登记的每行都要仍在发 ⇒ **表只能跟着现实变小**）；锚点取不到响亮失败，不按下"没有依赖"放行。🔴 这不是新开口子：Windows 侧的 WebView2 / Windows App SDK 早已用 `REVIEWED_LICENSE_FILE_PACKAGES` 逐条登记，本 ADR 只是把那套做法推广到 Linux。🔴 **GPL-only 的库不属于本类**（第 2.7 条），要另写。后果：ADR-0037 的 M2 在 Linux 上必然要的 WebKitGTK 从此有位置，但顺序是刻意的——**接线与登记那一行必须同批进来**，早登记或漏登记都当场红。AGENTS §3.2 那句措辞与本 ADR 范围不一致，同步它属规则本体改动（要产品负责人明确要求），两份文件的关系先在这里写清 | ✅ **已接受**（2026-10-06；判据 `research/tools/check-native-lib-registry.mjs` 由 `pnpm check:linux-shell` 在**所有平台分支之前**调用——它读的是提交物文本，没有任何理由只在某台机上跑。第一版自检里有两臂是假的（正则多一个前导空格 ⇒ 变异根本没生效），是"变异体必须≠原体"那条前置把它抓出来的，记在 §6） |
| [0059](adr/0059-inbound-worker-authenticated-identity.md) | 更正现有 clientId 的身份假设；新增 worker 凭据和入站 op 提交门禁 | ✅ 技术方案已接受，待实现 |
| 📥 [0058](adr/0058-download-page-and-manifest-single-source.md) | **下载面与状态面分家，直链只由发布清单决定** —— `/download`（**有没有包**）与 `/platforms`（**做到哪一步**）不混；`latest.json` **按端合并、版本号只从各自文件名取**；🔴 没证的那一格由 `caveat` 如实标注，**而不是删掉提醒**。落地手册见 [app-distribution.md](runbooks/app-distribution.md) | ✅ **已接受**（2026-10-07） |
| 🤖 [0060](adr/0060-automation-entitlement-and-retention.md) | **自动收集的套餐归属、计量与保留边界** —— 归到哪个权益、怎么计量、数据留多久 | ✅ **已接受**（2026-10-07 负责人裁决；🔴 **功能尚未开放**） |
| 🧾 [0061](adr/0061-owner-held-inbound-commit-receipt.md) | **规则删除后凭原设备持有的回执完成迟到同步** —— 补全 [ADR-0064](adr/0064-inbound-automation-commit-and-task-batch.md) 的"许可后不转派"语义 | ✅ **已接受**（技术裁定，2026-10-08） |
| [0062](adr/0062-shared-list-key-distribution.md) | 🔴 **共享清单走密钥分发型协作**：把「聚合型协作不可做」（排行榜/组队需要可信跨用户聚合，**红线不动**）与「分发型协作可做」（per-list key + 成员公钥信封 + 移除即 rekey，服务端仍只见密文）正式拆开，收窄 4 处在册「E2EE 下协作结构上不可能」断言的适用范围；share op-log 独立分区（个人 op-log 不动）、逐 op Ed25519 签名（「谁改的」可信）、服务端 role 硬门、通知盲推+本地过滤（偏好存本地）；清单级共享、29 成员、owner hosting 有效即可共享。落地计划见 [collaboration-shared-lists.md](plans/collaboration-shared-lists.md)，证据见 [调研](research/collaboration-shared-lists.md) | ✅ **已接受（2026-10-08）**；🔴 **实施进行中，且"决策清单里三条根本没落"**（2026-10-20 按代码现量，逐条见计划那一节）：**下行取回**（`downloadOps` 零生产消费者 ⇒ 成员互相看不到内容）、**移除即 rekey**（原语与 verify 脚本在，生产路径不调，`autoSeal` 用同一把 listKey 复封）、**逐 op 签名**（线协议无 `signature` 字段、服务端不验）。本表这格原先写「实施未开始」，与代码相反 —— 服务端 shares 表/端点/role 硬门与 Web 全流程都已入库 |
| 🔴 [0063](adr/0063-email-rebinding-and-per-session-revocation.md) | **邮箱换绑走双侧确认；会话带上 `jti`，让「退出登录」真的撤销这一枚**：换绑不是改字段 —— 旧邮箱与新邮箱各发一封、两边都点才算，生效那刻旧邮箱不能再登录；`jti` 补上「退出登录」此前只清本机、服务端那枚令牌仍有效 365 天的那一格，「登出所有设备」= 删该账号全部会话行；新增认证器必须发告知信（兑现 [email-password-auth.md](plans/email-password-auth.md) 缺口 13）。逐趟设备读数在 [account-standard-suite.md](plans/account-standard-suite.md) §6（末节号现量：`grep -oE '^### 6\.[0-9]+' docs/plans/account-standard-suite.md \| tail -1`） | ✅ **已接受**（2026-10-08；Web 面板挂载那一格见该计划的状态表） |
| [0064](adr/0064-inbound-automation-commit-and-task-batch.md) | 自动收集：许可前可转派、许可后绑定唯一设备；版本化异构任务批一次 op | ✅ 技术方案已接受，实施中 |
| 🔎 [0065](adr/0065-prerender-for-non-js-crawlers.md) | **为不执行 JS 的爬虫预渲染站点正文**：把 ADR-0033 §7.1 亲口留白的"预渲染或 SSR 是另一份决策"补上。实测非 JS 取 `/features/` **只有 title、正文 0 字节** ⇒ 百度/搜狗/360 看到的是空页（Google/Bing 会执行 JS，影响有限）。推荐**构建后 Playwright 快照**（零新增依赖：`@playwright/test@1.63.0` 已在仓库且已过两道门；复用 `publish-public-sites.mjs` 那条既有接缝）。🔴 明确**否决按 UA 分流**；§3 列了五条硬约束，其中承重的是"**`check:entries` 的覆盖范围必须一起改**，否则门禁会绿着一份过期快照" | ⏳ **待确认**（草案；要不要做见 [SEO 计划](plans/seo-program.md) §6.1） |

### 计划

| 文档 | 内容 |
|---|---|
| 📋 **[ticktick-parity-prd-2026-11.md](plans/ticktick-parity-prd-2026-11.md)** | **产品需求对齐清单（滴答对标，2026-11-06）**：把十六条取证线的结论收成**可排期的需求**，并按「不做会不会丢信任 / 会不会放大差异化 / 会不会变成更差的滴答」三条判据分档。**P0 三条全是漏气**（多账号本地库隔离 · 撤销历史栈 · 重复任务「跳过这一次」）；**P1 四条**里有一条是护城河（**同步状态可见** —— 滴答 143 939 条文案里 `conflict` 零命中，它从不把冲突告诉用户，而我们是本地优先）；**P2 五条**打磨；**明确不做四条**（聚合型协作 / `assigneeUserId` 孤儿字段先删 / 白噪音 / 应用锁）。每条带**能红的验收判据**，并给出**四个长任务分包**（A 数据可信 → B 任务闭环 → C 入口可达 → D 视觉与状态）与"为什么并在一起" |
| [roadmap.md](plans/roadmap.md) | ⭐ **总路线图**：阶段划分、P0 完成情况、组件决策、风险 |
| 🔴 ⭐ **[multi-end-unified-strategy.md](plans/multi-end-unified-strategy.md)** | **当前唯一的权威主计划**（2026-09-28）：主战场重定义（**移动端 + macOS + Windows**，Web 降为次要）· **UI 单源**（RN 全端 + 内容岛）· 滴答清单对标 · 旧资产清理清单 · 落地判据与门禁。**找"当前状态"先看它**；计划层的完整索引见 [plans/README.md](plans/README.md) |
| [multi-platform-adaptation.md](plans/multi-platform-adaptation.md) | 🔴 **M0 共享层补完 → M1 垂直切片验证（成败点）→ M3 逐特性迁移 UI** 的判据与门禁 G1–G5 仍有效（净行数必须持续为负）；**M2 的桌面路线已由主计划 §3.3 修订**。依据 [融合调研](research/multi-platform-ui-fusion.md) |
| 🔴 [desktop-native-migration.md](plans/desktop-native-migration.md) | **多端原生构建计划**：W0/W1 的**实测结论仍有效**（跨语言通道、Jint/JSC 陷阱、编组开销、错误过边界两种形态）。⚠️ **"RNW 出局"已被推翻** —— [最佳实践调研](research/multi-platform-best-practice.md) §3 用 npm registry 直查证明 `react-native-windows@0.84.0` 的 peer 就是 `react-native 0.84.1`（与 heyta 逐字相同），且 heyta 的移动端**本来就在** RN 不受支持区。**UI 形态以主计划 §4.3 为准** |
| [phase-1-single-client-loop.md](plans/archive/phase-1-single-client-loop.md) | ⭐ **P1 详细计划**：单端（Web）闭环 |
| [phase-2-multi-platform.md](plans/archive/phase-2-multi-platform.md) | **P2 详细计划**：多端补齐（存储契约 / SQLite / RN / 鸿蒙） |
| 📅 [countdown-anniversary.md](plans/countdown-anniversary.md) | **倒数纪念日实施计划**：W0–W10 + L 系列工单分解、每条判据的变异验证形状、已知边界与后置。🔴 决策以 [ADR-0044](adr/0044-countdown-anniversary-entity-calendar-data-and-image-tiers.md) 为准；§3.5 是**批次一落地记录**（W1 历法 / W3 每年 / W4 节假日 + bundle 闸门，变异验证**逐例登记在 §3.5 那张表里**，此处不复制总数 —— 抄件一定会漂），以及合入时要做的事一件一条列在 §3.5）。它同时**推翻**了 [goal-layout-audit.md](plans/goal-layout-audit.md) §4 那条"节日标注无数据源 ⇒ 不做"的理由 |
| [ai-memory-necessity.md](research/ai-memory-necessity.md) | ⭐ **要不要向量数据库**：用重复检测做可证伪实验得出的结论（难档召回 0%） |
| 🔴 [ai-memory-system.md](plans/ai-memory-system.md) | **AI 记忆系统实施计划**：该记住什么偏好、怎么验证、分几阶段做 |
| [ai-strategy.md](plans/ai-strategy.md) | ⭐⭐ **AI 入口文档**：读这一份就够（定位 / 三档结构 / 护城河 / 现状 / 下一步） |
| 🔴 [subscription-boundary.md](plans/subscription-boundary.md) | **会员订阅的免费/付费边界**：收费的是「服务器」不是「功能」；为什么按设备数卡而不按存储量；「到期不许变成数据 hostage」这条硬约束 |
| 🔴 [subscription-integration.md](plans/subscription-integration.md) | **会员订阅的服务端接入点**：Fastify/JWT/配额守卫/迁移纪律的落点，以及 🔴「代码里没有官方实例标志，付费闸门必须默认关」 |
| [subscription-provider-selection.md](plans/subscription-provider-selection.md) | **支付商选型**：阶段一 = **只做国内市场**（跨境方案 Paddle / Stripe / Paddle 等一律不适用） |
| [subscription-handoff.md](plans/subscription-handoff.md) | **会员订阅交接**：只记「当前停在哪」，不重复决策 |
| [multi-end-coverage-handoff.md](plans/multi-end-coverage-handoff.md) | **交接：多端补齐（重点移动端）** —— 只记当前停在哪：条件 1 已 3 ✅/3 🟡、条件 2 未闭合（⚠️ **2026-10-16 更正**：原文抄的「`pnpm check` 57/62」是**旧载体读数**，而且**段数总数是活数** —— 别抄，现量 `node -e 'console.log(require("./package.json").scripts.check.split(" && ").length)'`；**四端重装那一半已经不再是缺口** —— 它已在隔离副本 `.worktrees/inb-t9` 整条跑到固定收尾（`REINSTALL_RC=0`，2026-10-16 17:5x），当前欠的是**人工打开那五枚截图**，见 [PROGRESS.md](../PROGRESS.md) 那一节），下一步顺序与死胡同警告在文内 |
| [inbound-automation-handoff.md](plans/inbound-automation-handoff.md) | **交接：付费自动收集（inbound automation）交付收尾** —— 只记当前停在哪：这一档**敢说 / 不敢说**哪几句话（逐句带可复跑命令）、已完成、在途那趟 116 道链的落点与读回办法、四枚链红逐枚归属（全在他线）、腿 3 卡在打包机与设备面的现量、六格待拍板、下一步顺序与死胡同（手抄分母造假空、`grep -c` 数行数不是枚数、独立绿≠链内绿、裸工具名会漂） |
| [subscription-wechat-handoff.md](plans/subscription-wechat-handoff.md) | **交接：微信支付 adapter + 真实支付 E2E 门禁**（给全新会话的完整任务书） |
| [pricing-coupons-handoff.md](plans/pricing-coupons-handoff.md) | **交接：可调价 + 优惠券** —— 从「领域层已落地」到「收银台真的能用」 |
| [ai-tier-pricing-rollout.md](plans/ai-tier-pricing-rollout.md) | **推进计划：把定价故事换成「自建永久免费 + 月付 ¥5 / ¥12」** —— 执行清单，决策看 ADR-0020 |
| [ai-capability-branches.md](plans/ai-capability-branches.md) | **AI 能力分支与开发分支策略**（含对 5 条功能设想的逐条裁决）—— 大而全，深挖用 |
| [ai-open-decisions.md](plans/archive/ai-open-decisions.md) | **AI 功能需要拍板的决策清单**（不是需求表单，是「代码解决不了的事」） |
| 🔴 [ai-gap-audit-and-remediation.md](plans/archive/ai-gap-audit-and-remediation.md) | **AI 功能实现度审计与整改方案**：审计基线 `c667fb4`，**只读**审计，把缺口拆成三个互不重叠的模块交给三个 AI 执行 |
| [ai-remediation-parallel-runbook.md](plans/archive/ai-remediation-parallel-runbook.md) | **三个 AI 模块并行开工的 runbook**：分叉点 tag、可执行的租约门禁（`scripts/check-module-boundaries.mjs`）、合并程序 —— ✅ 已执行完毕，留作可复现记录 |
| [ai-remediation-module-1-engine.md](plans/archive/ai-remediation-module-1-engine.md) | 模块 1 任务书：**AI 引擎层正确性与孤立分支治理** —— ✅ 交付物是**对抗性验证**（零源码改动：修复早于分叉点就已落地） |
| [ai-remediation-module-2-journey.md](plans/archive/ai-remediation-module-2-journey.md) | 模块 2 任务书：**AI 用户旅程闭环与「界面说真话」**（失败态英文界面契约 + 熔断冷却后的「重试」）—— ✅ 已并入 `main` |
| [ai-remediation-module-3-memory-moat.md](plans/archive/ai-remediation-module-3-memory-moat.md) | 模块 3 任务书：**把「记忆护城河」接到用户眼前**（用真 IndexedDB 钉死 `readRecentOps` 的窗口方向）—— ✅ 已并入 `main` |
| [ai-handoff.md](plans/ai-handoff.md) | **AI 方向交接**：什么已经做完（别重做）、哪些「未做」其实已经过期（别照旧清单干）、现在真正该做的第一件事 |
| [desktop-packaging-handoff.md](plans/desktop-packaging-handoff.md) | **交接：桌面三端安装包** —— macOS（Developer ID 签名 + 公证 + 装订）与 Linux（.deb）已完整交付并实测装完能起来；Windows MSIX 那格本表原先写「`Add-AppxPackage` 被拒，卡在安装」，**正文已改口为已解决**（非提权会话装成功并带截图，见该文 §3.1 之后的闭合记录）——本表只给指针，不在这里复述状态 |
| [desktop-storage-host-handoff.md](plans/desktop-storage-host-handoff.md) | **交接：桌面端「真应用的存储 → 壳的 SQLite」** —— A（macOS 定案 = **M2** + 可判定的重开条件）已完成；**B 的 Windows 端已验到绿**（页侧 `STORAGE=shell` + 从壳外扫到载荷与 `ops` 表 + **重启之后还在**）。含四件事的顺序、已排除的死路、OPFS→壳导入的判据链与注入验证。**两个桌面端都已验通并翻成默认**；⚠️ **四件事 A/B/C/D 全部交付**（各自有能因注入转红的判据）。唯一待定的是**产品选择**（壳里主鉴权机制）。另记录了顺带修掉的两起产物/门禁缺陷。**接手先读 §6** |
| [i18n-multilingual.md](plans/i18n-multilingual.md) | 🌐 **中英双语实施计划**：为什么自研零依赖词条表、落地页用 URL 而应用用偏好、`check:ui-language` 契约的**变更与两处按 key 的例外**、分阶段迁移进度、以及**还没解决的域层文案** |
| [landing-motion-audit/](plans/archive/landing-motion-audit/) | 🎬 **落地页动效审计与整改**（`improve-animations` skill 产出，基线 `18b34ce`）：5 条发现全部 DONE，判据与取值都注明来源，含真实 Chrome 行为断言。原先游离在仓库根 `plans/`，已移入此处 |
| 🔴 [multi-platform-widgets.md](plans/multi-platform-widgets.md) | **多端小组件改造计划**：小组件是**多端适配的输出形态**，不是额外项目。含**必须现在做对的 5 件事**（App Group 定名 / 预留容器 / 不把 SQLite 搬进共享容器）、`packages/widget-core` + golden fixture + 门禁扩展、**Windows 走 PWA provider、macOS 走 Continuity —— 这两端反而不需要壳**、W0–W5 排序与"什么能自动验/什么不能"。支撑 [roadmap](plans/roadmap.md) P3 |
| ⭐ [multi-platform-widgets-progress.md](plans/multi-platform-widgets-progress.md) | 🔴 **小组件实施进度账本（唯一真源）**：W0–W5 逐任务记录**已完成 / 未完成 / 阻塞**并附可验证证据。含 D1–D6 六个已拍板决策（**D1 = 设备密钥加密快照**）、阻塞登记（鸿蒙镜像/签名、Windows 真机、iOS 账号）、7 条未核实项、以及「下一步」唯一入口。状态只有四种，**不允许"基本完成"** |
| [motivation-and-progression.md](plans/archive/motivation-and-progression.md) | ⭐ **激励与成长体系设计**：三层架构（即时反馈/连续性/叙事）× 四个循环，含「不改 schema」的落地映射、反需求 2.0、E2EE 下的指标方案 |
| ⭐ [account-information-architecture.md](reference/account-information-architecture.md) | **账号 IA 规范**：资料编辑、个人中心、设置与成长的职责、返回路径与竞品依据 |
| [profile-center-decision-record.md](research/profile-center-decision-record.md) | **个人中心产品决策**：头像菜单、个人中心、设置与成长的边界；成就展示和跨端投影规则 |
| 🔄 [profile-center-optimization.md](plans/profile-center-optimization.md) | **个人中心优化计划**：入口、首屏 IA、移动端对齐与验收矩阵 |
| [activity-categories-and-colors.md](plans/archive/activity-categories-and-colors.md) | **活动分类与分类着色**（✅ 已实现并并入 `main`）：颜色由**用户自赋义**、App 不判健康度；真正的工程量在时间归因（零新增字段跑通了第一版）；分类泳道图 + 周堆叠条。落地状态与实测数字见其 §8 |
| 🔴 [site-and-parity-alignment.md](plans/site-and-parity-alignment.md) | ⭐ **站点补齐与能力对标：任务计划**（2026-09-28 立项）：**A 轨站点**（A0 多页架构 → `/features` `/platforms` `/pricing` `/help` `/signin` `/changelog` `/integrations`）、**B 轨能力**（B0 六个低成本高杠杆 → B1 提醒/Web 日历/子任务/搜索 → B2 二十条 P1）、**C 轨文档与门禁**（含 🔴 **新增 `check:reachability`**：查"实体已建模但零 action / 零调用点"）。含 6 条先决决策（D1 多页架构**需要新 ADR**）、6 个波次、7 条风险与不可逆点、11 条明确不做 |
| 🔴 [trash-and-archive.md](plans/trash-and-archive.md) | 🗑️ **回收站与归档落地计划**（2026-10-03 立项；P-1…P-9 已同日拍板见 §7.1，P-10…P-12 见 §10.5，**批次 A/B/E 的执行账在 §9–§11**）：四态模型（完成/归档/回收站/彻底删除）与五条不变量（I5 新增："隐藏"由层负责，不由调用点负责）、W0–W9 工单（便签进回收站、已删任务的提醒不再弹、Web 搜索不再搜出墓碑、**W9 归档清单对 AI/MCP/CLI 仍然全可见**、归档要有出口、政策那句 45 天要改真的）、🔴 **§2.0 逐宿主可达性表**（含"两道门禁结构上看不见方法级/非 TS 宿主"的实测）、§3.5 开工前置（两道棘轮余量为 0 的现量读数）、门禁总账、**明确不做自动保留期**的三条论证、§8「调研如何反哺计划」（含两处**被否证的原句留在原地**）。✅ 它要求的 **ADR-0048「删除的四态语义」已写成**（2026-10-03，W0 交付物；编号按当日工作树现量取，0046/0047 由并行会话占着）——删除语义各处引用从此以 [ADR-0048](adr/0048-deletion-four-states-and-the-no-physical-erase-boundary.md) 为准。✅ 批次 E 那条"注销=彻底销毁"另立 [ADR-0049](adr/0049-account-closure-erasure-semantics.md)（不加冷静期、备份加密只解决 Art.32 不解决 Art.17） |
| 🔴 [goal-p0-ux-remediation.md](plans/goal-p0-ux-remediation.md) | **P0 体验整改执行账**（2026-10-06 立项，依据[审计合并稿](research/product-level-ia-ux-audit.md) §8"一周内"批 W1-W9）：工单台账 + 撞车登记（App.tsx / i18n locale 实时占用 ⇒ W1/W2/W3/W6/W8b 换序）+ 逐条证据回填。判据以审计稿 §8 为准，本文只记状态 |
| 🔴 [linux-adaptation.md](plans/linux-adaptation.md) | 🐧 **Linux 端适配（本单权威计划，2026-10-06 立项）**：两批口径 —— **批一工程侧**（Linux 成一等开发机：门禁链在这台 Ubuntu 上跑到哪、`check:linux-shell` 怎么从"永远不执行"变成能红、载体 provisioning 与 runbook）/ **批二产品侧**（Linux 桌面用户装上的是同一个 heyta：走既定 M2 让原生壳载共享 `web-dist`、`.deb` 新鲜度对账、窗口判据升级为主蓝命中、原生 LGPL 系统库变成逐项登记）。§0 列了被本次实测**推翻的在册决策**，§2 记 GNU `stat -f` 那个"退 0 却返回文件系统统计"的静默错值机制，§3 是 E0–E8 / P1–P6 工单台账（每条带实测读数与状态），§3.1 写 P2 的三条硬约束（WebKitGTK 的传递依赖闭包、能装包的载体只剩一枚、登记必须与接线同批），§4.1 逐条列出**归属别人、只登记不代改**的四格 |
| 🔴 [trash-and-archive-execution-brief.md](plans/trash-and-archive-execution-brief.md) | 🤝 **回收站与归档：执行交接书**（2026-10-03，P-1…P-9 已拍 ⇒ 可交给另一个 agent 跑）：批次 A（现在就能交，落点实测无人占用）/ B（等并行那批落地，每条带**可跑的开工判据**）/ C（要额外裁决）/ D（额外授权的"顺便做"，其中一条是**该删的多余门面**、一条是缺陷修复不是功能）、三道现场门（`git status` 归属门 + 两道余量为 0 的棘轮读数 + 不许放宽判据）、🔴 **八条防作弊验收**（不许只报"测试通过"、不许写"四端已修"、登记≠跑绿、`pnpm check` 会抢别人的 dev server）与"只有产品负责人能拍的值"清单。⚠️ 行号是 2026-10-03 工作树读数，每条开工前 `grep -n` 复跑 |
| 🔴 [account-standard-suite.md](plans/account-standard-suite.md) | **注册登录标准套件（本单权威台账）**：换绑邮箱 / 忘记密码 / 改密 / 会话管理与逐个登出 / 注销对齐，逐趟验收读数在 §6（末节号现量 `grep -oE '^### 6\.[0-9]+' docs/plans/account-standard-suite.md \| tail -1`）。裁决层是 [ADR-0063](adr/0063-email-rebinding-and-per-session-revocation.md) |
| [account-standard-suite-handoff.md](plans/account-standard-suite-handoff.md) | **交接：注册登录标准套件** —— 只记「现在停在哪、下一步按什么顺序做」：设备腿是收口条件、载体与跑法、已排除的死胡同 |
| [product-ux-optimization-handoff.md](plans/product-ux-optimization-handoff.md) | **交接：产品体验线（本轮 UX Goal）** —— 五步各自交到哪一格、四端重装跑在哪棵树上、还欠的四格各在谁手里（每格一条复现命令）、本轮实测过的六条死胡同 |
| [dida-alignment-handoff.md](plans/dida-alignment-handoff.md) | **交接：滴答对齐（排印 / 行操作 / 详情面 / 侧栏）** —— 阶段 2–4 已入库、九条验收与设备腿的现量位置；**三层分母各自还欠什么**（阶段 1 排印没入库、阶段 5 的 C1/D1 没做、对滴答今天仍成立的五格缺口、Android 腿与四端重装没跑）、七条死过的手（含 #208 那条我这次没先查就撞回去的）、每步动手前的前置 |
| [dida-alignment-reflection.md](plans/dida-alignment-reflection.md) | **复盘：滴答对齐线** —— 八条被证据推翻的判断（错误归因含"仓里 #208 早写明却仍自行试一遍""清理步骤按子串撞上「取消置顶」写出真 op""把 AX 框当命中区""红在别人件里默认是半写、其实是产物陈旧""汇报完成时没自带分母"），每条带证据与下次开头指令 |
| [account-standard-suite-reflection.md](plans/account-standard-suite-reflection.md) | **复盘：注册登录标准套件** —— 纠正表（修改内容/错误归因/证据/下次开头指令建议）＋可长期记忆候选 |
| 🔎 [seo-program.md](plans/seo-program.md) | **落地站点的 SEO 台账**（2026-10-19 立项）：§1 实测基线（76 条 sitemap 全 200、头部契约、**正文 0 字节**、站长平台**一个都没接**）· §2 已落地项（整站**软 404 → 诚实 404** 的线上读数表、`og:locale:alternate`、三个页面的 meta 标题、三类"仓库里已在说谎的话"）· §3 **明确不做**的八件事逐条附理由（结构化数据四条否决 / `lastmod` / 价格不进 head / IndexNow）· 🔴 §4 **证据强度声明**（`web_search` 401 + 我自己复现了 Bing CN 分词退化 ⇒ 关键词部分**不能当结论**）· §5 关键词方向与三个**缺页** · §6 要人拍的五件事 · §7 未闭合读数 |

### 工程参考

| 文档 | 内容 |
|---|---|
| [architecture.md](reference/architecture.md) | 技术选型与架构（⚠️ 顶部有推翻声明，同步引擎部分仍有效） |
| [build-matrix.md](reference/build-matrix.md) | ⭐ **多端构建矩阵**：各平台构建环境 / 工具链版本 / 产物路径 / 状态，含 **Windows 打包机身份固化** |
| 🔴 [native-library-licenses.md](reference/native-library-licenses.md) | **原生壳随包动态链接的系统运行时库登记册**（[ADR-0057](adr/0057-native-system-library-linking.md) 的登记表）：逐枚写发行版里的实际包名、许可与**在这台机上现量读到的出处**；由 `research/tools/check-native-lib-registry.mjs` 与 `.deb` 的 `Depends` 做**双向对账**（发的没登记 ⇒ 红；登记的已不在发 ⇒ 也红，表只能跟着现实变小）。⚠️ 它只登记**系统库**，npm/NuGet 那两棵树仍在 `license-inventory.mjs` 里 |
| ⭐ [pricing-and-entitlements.md](reference/pricing-and-entitlements.md) | 💰 **价格与权益的工程参考**（不是营销文案）：一张表说清唯一付费档、权益对照、到期行为、价格的**三个事实源**在哪、以及**现在还买不到**的诚实状态。含被 `scripts/check-pricing-consistency.mjs` 读取的机器可读价格块 |
| ⭐ [pricing-and-coupons.md](reference/pricing-and-coupons.md) | 💰 **价格可调与优惠券的工程参考**：价格的事实源住哪（代码基线 ↔ 数据库版本 ↔ 覆盖的裁决规则）、模块地图、**全部具名常量与数值**、13 个拒绝原因与其顺序为什么是规格、五张表与 CHECK、订单状态机、名额口径表、并发核销的锁形状、🔴 **sweep 必须真的在跑**、以及 §7 的未验证项清单 |
| [ai-architecture.md](reference/ai-architecture.md) | ⭐ **AI 架构参考**：出站（`packages/ai` 四层收窄）/ 入站（`packages/local-api`）的模块地图、封闭词表、全部具名常量与数值、**20 条不变量清单**、数据流。⚠️ 它描述"代码现在长什么样"，与 ADR 冲突时以 ADR 为准 |
| [design-system-behavior.md](reference/design-system-behavior.md) | **设计系统行为规范**：list / board / pane / sheet 的选择、状态矩阵、密度与中文排版、详情面分组、响应式导航降级、动效与材质边界 |
| [product-ux-performance-baseline.md](reference/product-ux-performance-baseline.md) | **产品体验性能基线**：500 / 1000 / 5000 条任务的排序、筛选与 op-log 恢复读数，以及可重复的重测命令 |
| [overlay-feedback-adaptation.md](reference/overlay-feedback-adaptation.md) | 🫧 **浮层与反馈：本仓适配层**（2026-10-23 基线读数 + 复现命令）：18 类逐类落点、危险动作现状表、T1–T8 分档。**是现状不是规范**；判据正文在仓库外的全局 Skill `overlay-feedback-patterns` |
| [overlay-feedback.md](agents/overlay-feedback.md) | 🫧 **浮层与反馈：agent 规则（必读）**：提浮层需求的四要素、危险档位怎么判、关闭策略查哪张表、`check:overlay` 债务账本。**规则层在这里**，代码契约在 `packages/ui/src/overlay/` 与 `packages/domain/src/danger-tier.ts` |

### 操作手册

| 文档 | 内容 |
|---|---|
| [self-host.md](runbooks/self-host.md) | ⭐ **自建一套 heyta 服务端**（面向陌生人：落地页那个按钮指向的就是这份）——必填的三项凭据、一条受支持的部署入口、界面挂在 `/app/`、第一次开机的一次性迁移、大陆可达性怎么自己配、以及 §8 那张"还没做到的"表 |
| [local-server-verification.md](runbooks/local-server-verification.md) | ⭐ 不依赖 Docker 跑通服务端 + Docker 部署 + 实测发现。🔴 **写给的是我们自己的 P0 验收**：开头是一张内部机器表（SSH 别名 / 公网 IP），所以它**不是**对外自建指南，也别从公页直链过去（判据见 `apps/landing/tests/public-copy-register.spec.tsx` 的「公页指向的仓库文档」） |
| [deployment.md](runbooks/deployment.md) | ⭐ **运维与部署现状**：哪台服务器跑什么、heyta 公网部署拓扑、反向代理与证书、代理链路、DNS、本机开发环境、🔴 待清理风险（含"实测 / 引用 / 未核实"标记） |
| [multi-platform-build.md](runbooks/multi-platform-build.md) | ⭐ **多端构建操作手册**：Android / iOS / Windows / 鸿蒙怎么打包、怎么验产物、高频坑；**§6 是桌面原生壳安装包**（macOS `.dmg` / Linux `.deb` / Windows MSIX） |
| 🔴 [android-build-on-windows.md](runbooks/android-build-on-windows.md) | **Android 构建统一到 windows-pc**（2026-10-04 拍板）：规则本体是「之后 Android 任务一律 `ssh windows-pc`，不要再在 Mac 起新的 Gradle 构建或模拟器」。分流落在唯一收口点 `scripts/run-gradle.mjs`（Windows 那一支逐字不变，否则远端会递归回远程模式），命令形状一个字都不用改；写清七步远程构建的四条新鲜度判据、`--dry-run`、逃生门 `HEYTA_ANDROID_LOCAL_GRADLE=1` 为什么**不是兜底**、门禁 `check:android-gradle-remote` 的现量读数与它的七臂自检；宿主主机名由 `HEYTA_ANDROID_HOST` 指（默认 `windows-pc`），另有第二道 `check:android-build-host`——它**不在 `pnpm check` 链上**，消费方只有这份 runbook。✅ **远程真构建已跑通过一次**（本行原先写「尚未跑过一次 / 验收判据 0/3」，与**该文自己的 §7 那张表**对撞：`BUILD SUCCESSFUL in 41s`、回传 sha256 与远端逐字相同、`apksigner verify` rc=0；逐条判据以 §7 为准，本行不复述）。⚠️ 那条闭合必须连着它的边界读：签名证书是 `CN=Android Debug`，所以它证的是"远程能打出合法签名的 APK"，**不是**"可以上架的发布签名"。且 **Windows 侧没有 Android 模拟器** ⇒ 装机与设备侧验收仍在 Mac 兜底 |
| [desktop.md](runbooks/desktop.md) | ⭐ **桌面端（Electron）操作手册**：骨架由什么组成、Spike S1 结论（主进程持库）、库文件在哪、**Electron 二进制为何没被下载**（要跑 GUI 需放行 `allowBuilds`）、**不装 Electron 也能验证的 11 个用例**、以及"复用而非复制"的机器判据 |
| 🔴 [linux-dev-box.md](runbooks/linux-dev-box.md) | ⭐ **Linux 开发载体（那台 Ubuntu 24.04）操作手册**：provisioning 一条命令与它的 `--step verify` 只读体检（装的是什么、**故意不装什么**及为什么）；三条实测坑（非登录 shell 丢 PATH、`ping` 丢包而 SSH 通、挂起要关）；npm/pnpm/apt 三个镜像的对照读数；**送源码配方必须带 `.git` 并 `git checkout -f --detach <SHA>`**（用 `git archive` 的 tar 会少 `.git`，让链尾那条要读 `origin/main` 的判据当场假红）；逐轮门禁链读数与红段归因；这台机能承担哪几腿、不能承担哪几腿 |
| ✅ [ci-and-runner.md](runbooks/ci-and-runner.md) | ⭐ **CI 载体操作手册**。**当前答案是 §12：`node scripts/gate-ssh.mjs`**（源码经 SSH 送到 finlaw、容器里干净装依赖、逐段跑根 `package.json` 的 `check`、出口探针对 mihomo 做配对测量证明零代理字节）；GitHub Actions 那两枚 workflow 已**手工停用未删除**，恢复一条命令写在顶部那张表里。§3–§11 保留的是旧自托管 runner 的运维与七八条坑（**与走哪条路无关**），§4.3 记着那条"直连 github.com 超时"的前提**已被 2026-10-06 复测推翻**。🔴 转公开必须改回托管 runner 那条硬约束仍然有效 |
| [finlaw-cleanup-candidates.md](runbooks/finlaw-cleanup-candidates.md) | **ubuntu-jcli（finlaw）回收候选清单**：只读盘点「该回收什么」——🟢 可安全回收 / 🟡 需确认 / 🔴 绝不能动，每档带判据与总可回收量估算 |
| [ai-acceptance.md](runbooks/ai-acceptance.md) | ⭐ **AI 验收门禁**：什么叫「AI 功能做完了」——静态可达性门禁查什么（含"引用了 ≠ 用户能用"那条）、真实浏览器 E2E 为什么不接真模型、红了怎么归因、加新功能要补哪几步、以及这道门禁**没覆盖**什么 |
| [app-distribution.md](runbooks/app-distribution.md) | ⭐ **分发操作手册**：安装包怎么发出去 —— COS 专用桶（公开读/生命周期）、`scripts/upload-dist.sh` 每轮发布动作、渠道定位（GitHub 镜像 / 飞书只做内测）、成本与省流量、防盗链何时再加 |

### 调研

| 文档 | 内容 |
|---|---|
| 🗺️ **[ticktick-teardown-index.md](research/ticktick-teardown-index.md)** | ⭐ **滴答清单逆向取证 · 总目录（九份产物的地图）**（2026-11-06）：**先读这一份**。按「设计系统 / 界面地图 / 数据模型 / 同步 / 键盘 / 文案 / 四态」七条主题给出「结论 → 证据在哪节」的指针，外加三张必须先看的台账：**§3 已被推翻的 11 条读数**（AI 267 是子串假象→119 · 62=7+55 · 38 条 API→98 · 同步在原生层不在 Kotlin · `FETCHFLAG` 是闭区间水位 · 颜色 215 不是 216 · 实体在 `.exe` 不在 `TickTickModels.dll` · 空态不是固定 450 而是与容器同框 · 回收站是模式不是 view…）、**§5 待拍板 3 条**（屏的粒度 / 每视图手排 / 多账号隔离）、**§6 引用纪律**（每个数带口径 · 「没有」必须配阳性对照 · 跨端先统一 pt 与 DIP）。🔴 本表**不复制读数**，只给指针 —— 抄一遍就会漂 |
| 🔍 [ticktick-desktop-teardown-2026-11.md](research/ticktick-desktop-teardown-2026-11.md) | **滴答清单桌面端二进制级取证（macOS + Windows 均已实测）**（2026-11-06）：**两端都不是 Electron，都是原生** —— macOS 是 Swift（36 框架 / 436 nib / 58 张表 / 38 条 `/api` 路径 + Kit 另 60 条），**Windows 是 .NET Framework 4.x + WPF**（`TickTick.exe` 36.3 MB 托管 / **639 个 BAML** / `sqlite-net` / 内嵌 WebView2），两端共享同一份 `KotlinMultiplatformAll`（`.framework` ↔ `.dll`）**但同步引擎在原生层**。**可用的结论 = §4 七条「决定」+ §3.6 七条 UX 形状 + §9.6 四条新项**；§9.4 是 Windows 侧最硬的发现：**颜色层 215 键里 167 个是字面色板（无语义 token），字号是「三档 + delta 表」**，与 macOS 的系统语义色**策略相反**。§5 划死不可碰的边界（文案 · 图标 · 品牌字体 · 截图 · 逐像素 · `TT`/`ZTT` 命名 · 商标）；§9.1 记了取数路径（**SSH 别名 `windows-pc` 本来就在 `~/.ssh/config` 里**）；§8 留了**两次自己的判错**（误判 benchmark 文件缺失、把「XAML 读不到」写成「BAML 读不到」）。🔴 同趟教训另立 **§7 #662 / #663 / #664**（先读 SSH config · 口径与单位决定结论 · 并行支线同写一个路径） |
| [inbound-automation-plan-audit.md](research/inbound-automation-plan-audit.md) | 自动收集计划独立审计：交接前补齐跨设备幂等、批创建、权益计量、签名、密钥及时间字段契约；含 AC-1～8 交接表与故障切断点。只审计划，不代表功能上线 |
| [feature-matrix.md](research/feature-matrix.md) | 滴答清单功能对照矩阵 —— 需求基准线（P0/P1/P2 分级） |
| 🔴 [dida365-feature-benchmark.md](research/dida365-feature-benchmark.md) | ⭐ **滴答清单功能对标：heyta 的真实缺口**（2026-09-28 代码级审计）：逐类给 `文件:行号` 证据 + 缺口分级（P0/P1/P2）。含 **13 项「看起来有、其实没有」**（提醒 / 通知 / 子任务 / Web 日历 / 已完成入口 / 手动排序 / 番茄自定义 / 习惯计数型 / 实时同步 / 桌面端 / 笔记 / 鸿蒙 / 全量导出）、**13 处文档与代码的矛盾**、以及**我们独有的 9 条能力**。🔴 核心判据：**"做完了" = 有 action + 有调用点 + 有从用户动作出发的验收** |
| [timeline-view-deep-dive.md](research/timeline-view-deep-dive.md) | ⭐ **时间线视图深度调研**（2026-10-01）：现状数据流（入参无任何时间字段 ⇒ 每任务一把尺 / 假日历时间 / 编 60 分钟三病灶）、业界证据（滴答 12 条交互模型 / Notion 并置表格 / Todoist 反证 / 三态降级）、能力差距表、**三阶段方案**（P1 诚实 UI = R4 → P2 ADR + 拖拽排期 → P3 打磨）。执行 goal 见 [`plans/goal-timeline-rework.md`](plans/goal-timeline-rework.md) |
| [multi-end-entry-coverage-audit.md](research/multi-end-entry-coverage-audit.md) | ⭐ **多端入口覆盖审计**（2026-10-02）：桌面三壳吃 web 载荷 ⇒ 真裂缝只在 web ↔ 移动。**3 条 P0**（移动端提醒永不响 / 通知中心+邀请活动移动端零入口 / web 侧 due 事后无编辑入口——经桌面壳命中主战场两端）、**3 条 P1**（账号安全包 / 自家备份还原 / AI 入口未上移动端）、**7 条两端都缺的产品洞**（便签编辑、改名、习惯删除、回收站范围、日历只读等）+ 8 条明示的刻意取舍。判据沿用 [滴答对标](research/dida365-feature-benchmark.md)，并实测其 13 项的此后变化 |
| 🔴 **[performance-hotpaths-audit.md](research/performance-hotpaths-audit.md)** | ⭐ **性能热路径审计**（2026-10-03 立项时是只读、零源码改动；🔴 **10-04 批次已按 §8 顺序在源码里落了 8 条工单 + §8 第 16/17 步落成仓库检查** —— 逐条「已落/未落 + 现量读数 + 判据能否失败」见该文档 **§8.1**，数字只落在那一节，这里不抄）：**11 条 P0 / 18 条 P1 / 4 条 P2**，每条附「**这条判据怎么才会红**」一栏（AGENTS.md §8 第 3 条），§1 还把每条按「实测 / 读码复核 / 未复核」分层并给出**可复现的取证命令**。渲染侧三条全仓计数实测为 0 —— `apps/web`/`apps/mobile`/`packages/ui` 的 `React.memo` **0 处**、`apps/mobile/src` 的 `FlatList/SectionList/FlashList` **0 处**、共享层只有 `TaskList.tsx` 一个 FlatList 且被宿主 `ScrollView` 吃掉 ⇒ **一次写入 = 全部行重建、一次同步 = 重建 3 遍**；`useMemo`／`useCallback` 却有 100/112 处（20:08 现量，**会随并行会话漂**，命令在文档 §1）（**记忆化用在数据上，从没用在组件边界上**）。数据侧最贵三条（20:08 收齐后重排）：**① `state.ts:545` 物化每条 op 都整桶展开** ⇒ 单次写入 O(T)、冷启动重放 O(N·T)，且**不受 `checkpointEvery=250` 节流**；**② Web 首屏单文件 1,936,369 B**（gzip 573,480，实测），其中 **781,062 B 是两份语言表**而任何时刻只显示一种；**③ 上传把 per-op `encrypt()` 放进 `Promise.all`** ⇒ 会话首批并发 N 次 Argon2id × 64 MiB，而**同一个包的解密侧已把这件事写成禁令并改成串行**。🔴 另实测 `archiveUpTo` 与 `limitVectorClockSize` **通道全部建好（接口声明 / 实现 / worker 转发 / server import+re-export）而调用点为 0** ⇒ 日志与时钟维度**只增不减**（`MAX_VECTOR_CLOCK_SIZE=100` 与 ADR-0008 §3 承诺的那条 `console.warn` 都在死代码里；今天真正生效的是服务端 `MAX_ACCEPTED_VECTOR_CLOCK_ENTRIES=4096` 那道**拒绝型**闸门），本文所有 O(N)/O(N²) 系数单调上升，"数据量还小"不构成论据。数据侧：[ADR-0047](adr/0047-checkpointed-incremental-hydration.md) 的 `9.5672s→30.9ms` 只覆盖**读路径**，checkpoint **写路径**是 O(N²/250)、实测下限 100k op ⇒ **≥6.0s 前景卡顿**。取数侧两条：习惯连续按**活了多少天**逐日走（每步 4 次日期解析、上限 7300 步）而 web 成长视图五个选择器**一个 useMemo 都没包**、`App.tsx:723` 每 60 秒换 `now` ⇒ **开着不动也每分钟付一整轮**（移动端同一视图已全包对，是现成参照）；提醒读侧 **O(任务数×提醒数)** 挂在 `onEngineChange` 上 = **每条 op 付一次**。服务端：上传批次每 op 约 5–6 发串行查询 + 每 op 自增同一行。顺带掉出 **1 条正确性 bug**（`admin.routes.ts:190` 数 `state:'settled'` 而词表没这个值 ⇒ **恒 0 且索引存在，又快又错**）。🔴 **§5 留了一条整份作废的子 Agent 报告原句**（引用不存在的 `shared-schema/src/line.ts` 与 `tryParseOpEnvelope`，"180ms/op、100k≈5 小时"已撤回 —— 客户端 `.parse` 命中 0）+ **一条我自己判错、被微基准否证的 P0 候选**（`engine.ts:635` 的 `.includes` 被 `seq > coveredSeq` 短路）。§6 逐条写清落在哪条既有 ADR/门禁的**覆盖范围之外**（含一条：ADR-0008 承诺的那条 `console.warn` 挂在**永不执行**的裁剪函数上 ⇒ 它永远不会响）；§7 台账 **16 条、1..16 无缺号**（闭合进度**不手抄**：跑本文 §4 的"§7 台账自检"现算，10-04 01:0x 读数 3 条已闭合 / 13 条未闭合 —— 这句上一版写的"3 条 / 13 条"在两小时内就被现量否证，正因为它是抄的；这条自检自己做过四臂变异，其中一臂就是"锚点改名后静默报 0 条"，变异装置已从 /tmp 落进 `research/tools/audit-self-check-mutation.mjs` 且期望改成从基线推导），其中第 14 条是**三条扫描线 46 项的逐条处置账**（折入/吸收 22 · 当场否证 2 · 未折 22，未折的 19 条逐个给"仓库里可重新 grep 的落点符号"）；§8 排了 17 步落地顺序，**其中 8 步已在 10-04 那一批落到代码里**（逐行状态见 §8.1）；剩下的 9 步本文仍**不下决策** |
| [dida365-help-center-ia.md](research/dida365-help-center-ia.md) | ⭐ **滴答清单帮助中心与官网 IA 实测**（2026-09-28）：解析 Next.js `__NEXT_DATA__` 得到 **97 篇**完整目录（任务 21 / 日历 9 / 四象限 3 / 番茄 6 / 习惯 4 / 倒数日 4 / 导入与关联 15 / AI 7 / 账号与安全 6…）、**FAQ 67 问分 8 组**、**定价逐项对比表**（￥139/年 · ￥16/月 · 连续包月 ￥13.9；国际版 $49.99/年）、下载页 7 平台分发方式、登录 6 种方式、更新动态 5 条 + 3 个年度归档。含 6 条未核实项 |
| [site-ia-and-landing-audit.md](research/site-ia-and-landing-audit.md) | ⭐ **heyta 落地页审计与双向对齐**（2026-09-28）：现状清单（10 段区块 / 导航 / 页脚 / i18n / SEO / 主题 / 应用入口 / 构建部署 / 测试门禁）+ **22 行对齐矩阵**（A 对标补齐 / B 能力回填 / C 明确不对齐）+ **不能照抄的 8 件事**。滴答侧数据不在此重复，见上一条 |
| [oss-landscape.md](research/oss-landscape.md) | 开源项目盘点（16 个项目的许可证、成熟度、可复用性） |
| [licensing-and-compliance.md](research/licensing-and-compliance.md) | 许可证与合规边界（AGPL §13、商标、上架成本、定价数据） |
| [codebase-assessment.md](research/codebase-assessment.md) | 上游代码体检：依赖许可证扫描 + 代码量实测 |
| 🔴 [ci-proxy-traffic-attribution.md](research/ci-proxy-traffic-attribution.md) | ⭐ **CI/CD 的代理流量归因**（2026-10-06 实测）：**"CI/CD 吃掉代理额度"这句话能有几分归因到 heyta？** 结论三条 —— ① 今天还在花钱的是 runner **空转**（实测 120 s 记到 57,916 B 下行 ⇒ ≈1.2 GiB/月，且占那 2 分钟全机出口的 33%）；② 2026-09-29 之后 **73 次 CI 全在 GitHub 托管 runner 上，零代理字节**（自托管窗口只有 09-26→09-28 的 129 个作业）；③ CD 那枚 workflow **一次都没跑过**（`total_count=0`）。含一张"**归因不到**"的清单（105 GB 那个共享计数器不能说成 heyta 的）、三条不写在环境变量里的代理通道，以及把"实测"当决策前提时它的**保质期**问题 |
| [reuse-plan.md](research/reuse-plan.md) | ⭐ **复用方案核心**：精确分层账本 + 复用矩阵 + 待决策点 |
| [ssos-ai-routing-design-analysis.md](research/ssos-ai-routing-design-analysis.md) | SSOS「AI 配置路由」源码分析：可移植的语义与**不可移植的**设计 |
| [reusable-components.md](research/reusable-components.md) | 外部组件决策表：每个模块"用现成的还是自研" |
| [migration-tooling.md](research/migration-tooling.md) | 迁移工具调研：Flyway vs Prisma 的官方证据与未核实清单（支撑 [ADR-0002](adr/0002-migration-tooling.md)） |
| [ai-competitive-and-architecture.md](research/ai-competitive-and-architecture.md) | ⭐ **AI 调研结论层**：滴答清单的 AI 做法 + AI 排程成败账 + E2EE 下可用的推理架构（支撑 [ADR-0005](adr/0005-ai-data-path.md)） |
| [ai-feature-landscape.md](research/ai-feature-landscape.md) | ⭐ **AI 格局层**：13 个竞品逐产品详述 + 374 条内联来源 + 25 处「未找到公开信息」。⚠️ 与上一条的分工见下方注 |
| [e2ee-apps-ai.md](research/e2ee-apps-ai.md) | ⭐ **E2EE 产品怎么做 AI**（192 处 ✅ 官方全文）：Bear / Joplin / Anytype / Standard Notes / Obsidian / Proton Lumo。🔴 核心结论：**"厂商托管 AI + 维持 E2EE" 在所有样本中一个都不存在**。支撑 [ADR-0006](adr/0006-supply-modes.md) |
| [ai-competitive-teardown.html](research/ai-competitive-teardown.html) | 上两条的**可视化渲染**（战情室风格功能矩阵，单文件、离线可看）。⚠️ **`.md` 是唯一事实源**，本文件只是呈现 |
| [motivation-psychology.md](research/motivation-psychology.md) | ⭐ **习惯养成与激励的心理学证据**：B=MAP / Hook / 实施意图 / 损失厌恶 / 断签放弃效应 / 目标梯度 / 禀赋进度 / 新鲜开始 / SDT / 过度理由效应 / 小胜原则 / 排行榜证据。每条带来源与证据强度标记 |
| [competitor-incentive-teardown.md](research/competitor-incentive-teardown.md) | ⭐ **竞品激励机制拆解**：Forest / Duolingo / Habitica / Streaks / 番茄Todo / 滴答清单 / 小日常 / Apple 健身记录，逐机制规则与数值 + 心理原理 + 对 heyta 的可迁移性 |
| [native-widgets.md](research/native-widgets.md) | ⭐ **原生小组件可行性**：滴答清单各端组件清单（厂商自述）+ 平台事实与前置条件 + 上游已跑通的（单向快照 + 点击队列）契约 + 🔴 E2EE 明文快照与门禁盲区。**顶部有勘误**：macOS / Windows 的"做不了"已被推翻。支撑 [roadmap](plans/roadmap.md) P3 |
| 🔴 ⭐ **[multi-platform-best-practice.md](research/multi-platform-best-practice.md)** | **补上仓库此前系统性缺失的联网检索**（原调研自述 `web_search` 全程 HTTP 432、无社区一手证据）。**业界最佳实践 = 用 React Native 作唯一 UI 实现，各端 RN 平台实现渲成原生控件**；一手证据：微软 Office **40+ 体验用 RN 内容岛嵌进原生应用**、RNW **底层就是 WinUI**、Teams 2.0 换 WebView2、CMP/Tauri 为何不适配本仓。含**对本仓三条既有结论的推翻**与 8 条未核实项。**它直接改了主计划 §3.2/§3.3/§4.3** |
| ⭐ [multi-platform-ui-fusion.md](research/multi-platform-ui-fusion.md) | 🔴 **多端「一套代码」融合调研**：外部最佳实践 × 本仓库实测。**UI 是唯一重复**（12,277 vs 3,661 行）、移动端缺 67% 特性（8,227 行）、Tauri 无同步 IPC / Electron 有、`node:sqlite` 已是 RC、RN 无 Linux 目标。含**方法偏差声明**（本次 `web_search` 全程 HTTP 432，故候选清单不完整）与 10 条未核实项。⚠️ **该偏差已由上面那份调研补齐；其"桌面也上 RN 不可行"的结论已被推翻** |
| [multi-platform-selection-evidence.md](research/multi-platform-selection-evidence.md) | ⭐ **多端选型的组件视角证据**：组件 UI **不可移植**（本仓库上游一手工程记录 + 根因：组件进程跑不了共享运行时）、**真正要写的是 3 份 + 1 个模板不是 5 份**、每平台一次性成本 vs 变体边际成本、拒绝 headless-JS 组件库、**Windows PWA / macOS Continuity 两条路都不免费**、✅ **Developer ID + 公证能带 WidgetKit 扩展（已解决）**、🔴 **Electron 两端都是组件最差项**、鸿蒙卡片**官方封死跨平台**（为卡片建壳收益为 0）。**含 §10 与 [ADR-0024](adr/0024-desktop-shell-and-ui-convergence.md) 的对账**。**这是多端选型计划的输入** |
| [desktop-shell-selection.md](research/desktop-shell-selection.md) | ⭐ **桌面壳（RN 系 / Tauri / PWA）× 系统组件**：`react-native-macos` **0.81.9 vs RN 0.84.1 硬冲突**（出局）、`react-native-windows` 0.84.0 精确对齐但 New Arch 无 C#、**UI 复用度硬数字**（RN Directory 2716 库中 Win 73 / macOS 54 / 两者仅 28）、macOS 组件**能用**（3 个真实 Developer ID 应用）、Windows 组件**必须 packaged + 独立 COM server** + `sparse package` 新线索。⚠️ **必读 §8「2026-09-28 复核」**：RNW **无 ≥0.85 稳定版**（"精确对齐"是负债）、C# widget provider **有官方教程**（"无先例"只是选 RNW 造成的）、heyta 真实缺口是 **4 个原生库 / 3 个缺口**（不是生态的 2.8%）—— 这三条改掉了 §1 结论 2 与 §7.2 的推荐。含 12 条未核实项 |
| [e2ee-widget-key-handling.md](research/e2ee-widget-key-handling.md) | ⭐ **E2EE 产品的组件密钥处理**（源码级判定，不采信搜索）：四模式分类（入口型 / 明文快照 / 组件内解密 / 无组件）+ 逐产品表。🔴 **Bitwarden 根本没有内容组件**（推翻前提）、**只有 Notesnook 走明文**、Proton iOS + Tuta 走**组件内 AES**、**Argon2id 从未进过组件**。🔴 **加密快照 ≠ 锁屏保护（两者正交）**，且 iOS `NSFileProtectionComplete` 与 **macOS Continuity 互斥**。含 CVE-2026-44965（组件配置 Activity 自动登录） |
| 🔴 ⭐ [trash-and-archive-best-practice.md](research/trash-and-archive-best-practice.md) | 🗑️ **回收站与归档：现状勘察 + 市面实践**（2026-10-03，第四轮读代码已折入）：四态逐一取证（谁写、谁读、看得见吗）、逐实体能力表、**9 条"事实上生效但从无 ADR"的删除纪律**、**14 条缺陷**（🔴 D1 已软删任务的提醒仍会弹（**仅 Web**）、🔴 **D8 政策承诺的"服务端 45 天清理"对本仓数据永远命中 0 条**（五环取证）、🔴 **D9 Web 搜索能搜出已彻底删除的任务而移动端不会**、🔴 **D11 归档清单对 AI/MCP/CLI 全可见（唯一过滤点在共享 UI 层）**、🔴 **D12 一条登记为"已覆盖"却结构上不可能跑绿的验收**、D13 壳级门面能删不能找回、🔴 **D14 同一条到点提醒刷新后/换设备会再弹一次（`markReminderFired` 生产零调用点）**）、§3.2 外部一手（Microsoft 30+93 天两级窗口 / **Todoist 对项目根本没有回收站，官方补救是导备份** / Kafka `delete.retention.ms` 的墓碑不等式）、§3.3 **取不到一手的项与下一轮取法**、🔴 **§7.2 三道门禁各自实际扫什么**（`check:reachability` 家族粒度 / `check:layering` 只看 `.ts` / `check:journey-coverage` 只做 `existsSync`）＋方法级零消费者存量 **HEAD 9 / 活树 8**（68 个动作方法里；且这 9 条**分四类**：别人正在接的 / 本轮的活 / 缺陷根因 / 该删的多余门面——见 §7.2 表）、"同一件事的三种口径"矛盾、§八 未核实项（**第 1 条已结案并留原句**） |
| 🔴 ⭐ [ui-aesthetic-and-design-system-coverage-audit.md](research/ui-aesthetic-and-design-system-coverage-audit.md) | **多端 UI 审美方向与设计系统覆盖度审计（玻璃拟态专项，2026-10-01）**：五端+落地页逐端审美评价（9 张截图视觉证据）· 玻璃拟态裁决（**"全部玻璃"否决，材质系统成立**；玻璃只给悬浮层与导航，内容面永远实色；核心发现：**当前玻璃配方"隐形"——玻璃是关系不是属性**）· 逐平台可行性矩阵（Web✅ / 壳窗口🟢spike / 移动🟡最难 / Linux🔴出局）· 14 个浮层逐面裁决表 · 覆盖度四缺口（G1 原生壳在门禁语言外、G2 web 壳文字"有 token 无语义档"、G3 门禁四个正则盲区、G4 漂移实例含 `blur(0.25rem)` 与 66 处 icon 裸数字）· P0–P3 落地顺序 |
| 🔴 ⭐ [product-level-ia-ux-audit.md](research/product-level-ia-ux-audit.md) | **产品级 IA / 设计系统 / 交互审计 —— 双 AI 报告合并裁决稿（2026-10-06）**：定位未收敛（"TickTick 广度 + Things 三栏 + Streaks + AI + 隐私同步"拼盘）· IA 骨架执行 8 分 vs 决策收敛 5.5 分（基线曾有“更多”未实现、视图与筛选重叠、窄屏竖排、设置与详情列同屏）· §9 事实修正记录 + **产品负责人裁决：交互与跨端两维以乙为准**；执行后状态与证据见 §11 |
| ⭐ [product-ux-ia-aesthetic-audit.md](research/product-ux-ia-aesthetic-audit.md) | **产品 UI / UX / IA / 审美基线**（2026-10-06）：产品定位、导航层级、空态、详情面、AI 层级、材质边界和行为系统缺口；§7 记录本轮执行后的主路径复核 |
| 🔴 ⭐ [detail-pane-alignment-and-spaced-review.md](research/detail-pane-alignment-and-spaced-review.md) | 📐 **滴答详情面对标 + 背诵差异化（合并调研，2026-10-03）**。**Part A 对标**：四家一手规范（Apple HIG split views / Microsoft list-details 的 **320–640 stacked、641+ side-by-side** + `NoSelectionContentTemplate` / Android 尺寸类含「**宽度 Medium 且高度 Compact 时两栏不可行**」/ PatternFly 无选中给引导空态）→ 合起来四条规则；**与既有裁决逐条对账**：`:622` 那条「不抄 36% 空态插画」**被第二批截图印证、不重开**，唯一真冲突是 `dida-view-unification:445/:494`「不许把番茄钟塞进列表模型」；**任务详情面首次取证**（两态）。🔴 **web 从来没有任务详情面**（选中态在代码里为零）、番茄右栏**缺整条写路径**（无 `mode`/无 `note`、`FocusActions` 只有 `log`/`listSessions`）、习惯六卡**只有一格对得上**（`HabitLog.value` 界面不可达是那一米）。✅ **成本重估**：`TaskActions` 16 个写动作已齐，缺的是 web 那一栏 + 选中态，不是字段/动作/schema。🔴 顺带**确证** [docs/README.md](README.md) 对 ADR-0043 那句「代码未开工」过期（与 plans 索引对撞）。**Part B 差异化**：全仓对间隔重复此前**零命中**；Murre & Dros 2015 PLOS ONE 10(7):e0120644 证曲线**被复现但 24h 处有上跳** ⇒ 界面上不许出现「符合艾宾浩斯遗忘曲线」这种形状层面的背书；`ts-fsrs` MIT（2026-09-02）/ `fsrs-rs` BSD-3（2026-09-30）**两道门都过**，但 Anki 本体 AGPL 是雷区；R1/R2/R3 三条路线逐条对账 §3.4 回放无副作用与 ADR-0014/0022/0044。**需求侧一手证据为零**。含 §A6 两条勘误（⚡/🔥 旧推断**被截图否证**、本文自己的一次过度外推留原句）、§C3 唯一事实源分工表。工单在 [detail-pane-alignment.md](plans/detail-pane-alignment.md) |
| 🔴 [product-audit-2026-11-13.md](research/product-audit-2026-11-13.md) | 🧭 **产品审查（PM + UI/UX 双视角，2026-11-13）**：能力已过线，短板在**三处接缝**——第一次成功（桌面/web 无 onboarding，主战场冷启动落在空收集箱）、第一次付钱（无首次购买入口）、第一次被信任（`screenshots/` 跨三代 shell 而无一标注）。含 10 段旅程逐段闭环判定、横向旅程三条断/两条半、界面缺陷分「可量化事实」与「设计判断」两类、五件事优先级。⚠️ 它是**一次性审查**，不是账本；现量以 `plans/` 与代码为准 |

> ⚠️ **两份 AI 调研文档的分工（不要当成重复，也不要让它们漂移）**：
> - `ai-competitive-and-architecture.md` = **结论层**。只放**影响 ADR-0005 / AI 计划决策**的结论，
>   每条都指向决策。**改决策时改这一份。**
> - `ai-feature-landscape.md` = **格局层**。逐产品事实与来源，**事实的原始出处以它为准**。
> - 🔴 **唯一事实源规则**：**同一事实只在一处定义**。格局层给事实，结论层给判断与指向；
>   若两处冲突，**先核对格局层的来源，再修结论层** —— 已发生过一次（§5.2 的 Time Left 更正）。

### 仓库根的其他文档

| 文档 | 内容 |
|---|---|
| [`../README.md`](../README.md) | 项目门面：heyta 是什么、现状、怎么开始 |
| [`../AGENTS.md`](../AGENTS.md) | 🤖 **AI/agent 协作规则**（硬性约束、禁令、工作流） |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | 贡献流程：分支、提交、测试、评审门禁 |
| [`../THIRD_PARTY_LICENSES.md`](../THIRD_PARTY_LICENSES.md) | 第三方代码归属声明与许可证政策 |
