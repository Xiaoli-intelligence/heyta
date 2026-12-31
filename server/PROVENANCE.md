# 出处说明（Provenance）

本目录是 **vendored（内联复用）** 的第三方代码，heyta 在其上做改造。

## 来源

| 项 | 值 |
|---|---|
| 上游项目 | **Super Productivity** |
| 仓库 | https://github.com/super-productivity/super-productivity |
| 路径 | `packages/super-sync-server/` |
| **commit** | `aa9690ca28aa6751971dd0e47d9b39c5b72922cb` |
| **commit 日期** | 2026-09-24T20:59:28+02:00 |
| License | **MIT** |
| 版权 | Copyright (c) 2018 Johannes Millan |

原始 `LICENSE` 文件完整保留在本目录下。

## 我们做的改动（尽量最小）

| 改动 | 说明 |
|---|---|
| 中文字标 | 邮件与凭据页的「落定」沿用官网字族和常规字重。 |
| 个人库实时通知 | `websocket-connection.service.ts` 在事件循环内按账号合并提示，保留最高序号。多个写入方同轮提交时均接收提示。 |
| 运营统计 | 同批事件与异常一起写入，后台按近 30 天接收时间统计次数与最近接收时间。 |
| 订阅与通知 | 发放、延长、调档及收回与账号通知同事务提交。 |
| 托管助手 | `src/ai/managed-proxy.routes.ts` 和 `managed-completion.ts` 校验并传递用户内联图片和助手工具调用帧。 |
| 包名 | `@super-productivity/super-sync-server` → `@heyta/sync-server` |
| 依赖名 | `@sp/shared-schema` → `@heyta/shared-schema`（18 处）；`@sp/sync-core` → `@heyta/sync-core`（4 处） |
| 工作区依赖 | `"*"` → `"workspace:*"` |
| `package.json` description | 改为 heyta 描述 |

### 🔴 唯一一处**语义**改动：精确重复回幂等成功（ADR-0009）

`src/sync/services/operation-upload.service.ts` 的两处"磁盘上已有同 id op"分支
（可预测的 `existingOp` 分支、竞态失败后的 `duplicateOp` 分支），在
`isSameDuplicateOperation(...)` 判定为**同一条 op**时，从

```ts
return reject(... 'Duplicate operation ID' ... DUPLICATE_OPERATION)
```

改成

```ts
return { result: { opId: op.id, accepted: true, serverSeq: existingOp.serverSeq },
         storageBytes: 0, fallback: false };
```

理由、边界与验收证据见 [`docs/adr/0009-duplicate-op-idempotent-success.md`](../docs/adr/0009-duplicate-op-idempotent-success.md)。
这不是"顺手改"：旧行为会让一台设备**永久同步不了**（硬拒绝 → 不落"已上传" → 重传整批 → 又硬拒绝）。

🔴 **`INVALID_OP_ID` 那几条硬拒绝分支一个字都没动** —— 内容 / 向量时钟 / 持久化元数据不同、
跨用户 id 碰撞、竞态里的 id 碰撞，仍然全部拒绝。"幂等重试"与"id 冲突"的分界线就在这里。

🔴 这不是新发明：上游**自己的** snapshot 路径早就是这么做的 ——
`src/sync/sync.routes.snapshot-handler.ts:454-478`，注释原文
"Surface the original serverSeq as success instead of a confusing DUPLICATE_OPERATION rejection"。

**其余业务代码未作修改。** 服务端通过 `@heyta/shared-schema` 的实体清单与服务端校验间接适配 heyta ——
因为我们已经把那个包的 `ENTITY_TYPES` 换成了 heyta 的 13 项，服务端会自动接受 heyta 实体、
拒绝 SP 专属实体。这正是把实体清单放在共享包里的价值。

## ⚠️ 我们**没有**升级 Prisma

`package.json` 里锁的是 `@prisma/client` **5.22.0**，而当前稳定线是 7.x。
**这是刻意的**：P0 的目标是先跑通，不是升级。Prisma 大版本跨越涉及 schema 语法、
客户端 API、迁移行为的全面变化，应当**单独立项**评估，不要混在"把服务端跑起来"里做。

## 测试套件排查记录（P0 实测）

上游的测试套件在 heyta 环境下一开始有 **176 个失败**。逐个查清了原因，**没有一个是"把测试删掉就好了"**：

| 失败数 | 文件 | 真实原因 | 处理 |
|---|---|---|---|
| 93 | `health-alert-script.spec.ts` | 脚本测试要读写 journald / docker 宿主状态，macOS 没有该环境。文件与上游**逐字节相同**，零引用 `@heyta/*` | 排除（Linux 专用） |
| 59 | `migrate-deploy-script.spec.ts` | 同上 | 排除（Linux 专用） |
| 18 | `time-tracking-operations.spec.ts` | 测的是上游 `TIME_TRACKING` 实体，heyta 已用 `FOCUS_SESSION` 取代 —— **这是实体决策的真实后果** | 排除，P1 重写 |
| 3 | `validation.service.spec.ts` | 断言 SP 的 21 个实体 | ✅ 改写为 heyta 的 13 个 |
| 1 | `sync-operations.spec.ts` | 同上（`TIME_TRACKING` 上传用例） | ✅ 改写为 `FOCUS_SESSION` |
| 1 | `migration-sql.spec.ts` | 断言**上游仓库布局**（`packages/super-sync-server/**`、上游 CI 文件）。heyta 布局不同 | `it.skip` + 注明 |
| 1 | `monitoring-scripts.spec.ts` | Linux 脚本 | 排除（Linux 专用） |

另有 8 个 `tests/integration/*.integration.spec.ts` 需要**真实 PostgreSQL**，无法加载，因此不计入。

**改动后结果：`pnpm -r test` 全绿，1087 通过 / 1 跳过。**

### 关键结论：不要用"删测试"换绿

判定一个失败是否为 heyta 引入，用的是**与上游逐字节 diff**：
`tests/health-alert-script.spec.ts`、`scripts/health-alert.sh` 等文件与上游**完全相同**，
却在本机失败 —— 这就证明问题在我们之外。

其余有差异的测试文件里，5 个只有 2 行差异（纯包名替换），
只有 `validation.service.spec.ts` 是实质改写（实体清单）。

### 另外放宽了超时

`*.pglite.spec.ts` 用 WASM 版 Postgres，起实例 + 跑迁移经常超过上游的 10s hook 超时。
这是**环境耗时**而非逻辑慢，因此把 `hookTimeout` 放宽到 30s 并在配置里注明了原因。

---

## 尚未验证

本目录代码**从未真实运行过**。本机没有 Docker，且 `docker compose up` 需要：
- PostgreSQL
- `DATABASE_URL` 等环境变量（见 `env.example`）

**这是 P0 唯一未完成的验收项。**

## 部署速查（上游自带，未改动）

| 物料 | 文件 |
|---|---|
| 容器镜像 | `Dockerfile` |
| 一键编排 | `docker-compose.yml` |
| 反向代理 | `Caddyfile` |
| Kubernetes | `helm/` |
| 监控 | `docker-compose.monitoring.yml` + `DOCKER-MONITORING.md` |
| 环境变量样例 | `env.example` |
| 数据库迁移 | `prisma/migrations/` |
| 邮件模板 | `templates/` |
| 法律文本模板 | `legal/` |

⚠️ **建表必须走 `prisma migrate`，不要用 `prisma db push`。**
上游在 schema 注释里记录了一次真实事故：`db push` 会**丢失 partial index**，
而缺了那些索引会让多租户冲突检测退化成全表扫描。

## 更新上游代码的方法

```bash
git clone --depth 1 https://github.com/super-productivity/super-productivity /tmp/sp
git -C /tmp/sp log --oneline aa9690ca..HEAD -- packages/super-sync-server/
```

搬改动时注意：上游的 `packages/super-sync-server/` 用的是它自己的实体清单，
我们已经分叉了 `ENTITY_TYPES`，**合并时不要覆盖掉 heyta 的清单**。

## 中央认证基础（2026-10-19）

新增 central-auth/config.ts 与 oidc-runtime.ts，config.ts 解析严格运维模式，server.ts 在
任何服务初始化之前拒绝尚未接线的 OIDC 模式；local 自托管保持原行为。
标准 MIT openid-client 独立适配，无 AGPL 源码移植。此包不改变 JWT、数据库与同步协议。
设计与验收见[唯一计划](../docs/plans/archive/unified-central-auth.md)。

## 中央身份持久层（2026-10-19）

新增 central-auth/crypto.ts、repository.ts 与增量 Prisma 表/迁移，分别保存身份映射、
单次待授权、外部请求attempt所有权、独立grant及撤销队列。所有上游材料使用独立服务端
密钥封装，与用户E2EE无关。真实PG验证包含COMMIT成功回执丢失、后次刷新与旧attempt判定、
注销事务回滚和队列独立留存。OIDC启动门禁仍关闭，HTTP/实际OIDC验证/WS/销户调度仍待P5.2。
这是MIT独立实现；没有从内部AGPL中央客户端移植代码或测试。设计与判据见唯一计划。

P5.1 独立复审修复：授权派发等待本地证明行锁后重读数据库时钟；刷新应用在初检与
行锁等待后都检查attempt期限。已APPLIED归属保持幂等，不受后续期限影响。


## 中央OIDC标准传输（2026-10-19）

新增central-auth/oidc-client.ts，使用已准入MIT openid-client实现独立HTTPS协议适配。
每次派发独立Configuration；令牌材料先由既有repository持久，再标准ES256验签；
回执未知不重派、不盲撤。repository仅增加发起时间及grant subject返回投影。
新增独立HTTPS/真实PG测试与临时CA runner；外部中央联调只调用其导出启动接口，
没有将AGPL中央实现或测试复制进本仓。OIDC启动门禁、JWT/UI/WS均未变。
设计、复现入口和当前验收状态见[唯一计划](../docs/plans/archive/unified-central-auth.md)。


## 中央事务协调底座（2026-10-19）

新增central-auth/session-policy、session-issuer、coordinator、worker。auth.ts唯一
issueSession支持受信事务，access-sessions.ts使用同一tx；repository不再自行插会话，
强制注入可信签发工厂，APPLIED重入不签发。绝对365天策略共用，refresh不滑动延长，
live在中央网络前后复核持久绑定；退出、销户墓碑与outbox原子。全设备退出必须提供
提交后缓存/WS关闭回调，未放宽会话撤销门禁。标准传输单独标注明确inactive，网络未知
不销户。worker固定issuer/client，租约确认和未确认过期可观测。没有接HTTP/WS/runtime，
OIDC启动门禁保持。真实PG+TLS与原持久层测试使用实际唯一JWT铸造，旧sessionHash冲突
夹具改为真实签发后失败注入来验证同一事务回滚。均为MIT独立实现，无新增依赖或迁移，
验收与后续边界见[唯一计划](../docs/plans/archive/unified-central-auth.md)。

P5.2B1独立期限反例修复：授权/刷新应用要求显式传入已验证中央内省的有限AT期限，
用户锁后、唯一签发后及最终写入后按数据库时钟重核；过期整体回滚并保留RESULT所有权。
不使用未验证token响应expires_in补齐证据，纯持久层夹具使用显式有限合成期限。


## 中央认证服务端接线（P5.2B2，2026-10-19）

新增central-auth/runtime、http-security、routes、route-policy及共享纯HTTP契约；
auth/middleware/server与API/账号安全/admin/device/WS接入同一中央grant生命周期。
Cookie、CSRF、回调交付和旧身份入口封闭独立实现；官方模式的全部HTTP与已建立WS
都检查中央live，unknown不触发本地销毁。退出、设备封锁、销户及outbox原子收敛。
服务生命周期持有唯一runtime并等待WS/worker停止；local自托管保留。
新增真实TLS+PG+WS测试、扩大真实中央双PG脚本，并增加可信签发边界反例门禁。
没有新增第三方依赖、数据库迁移、E2EE/op-log或客户端UI改动；没有复制AGPL代码。
当前验收证据、未完成客户端/部署边界只维护在[唯一计划](../docs/plans/archive/unified-central-auth.md)。

## 2026-12-15 · 客户端版本策略

本地扩展 `src/app-version/config.ts` 和 `policy.ts`，支持平台独立版本、最低构建约束和匿名灰度。沿用原接口响应结构，无数据迁移或新增服务端依赖。配置及验证命令见[自动更新机制](../docs/plans/app-auto-update.md)。

## 2026-12-16 · 缩小上传事务的同步状态返回值

在 [同步服务](src/sync/sync.service.ts) 和 [操作写入](src/sync/services/operation-upload.service.ts) 中，分配序号只取 `lastSeq`，初始化、更新同步标记和退回重复序号只取 `userId`，避免随每次写入回传缓存快照和完整向量时钟。锁顺序、事务、序号与协议保持原有语义。回归覆盖[导入与发号](tests/sync.service.spec.ts)和[重复写入竞态](tests/duplicate-operation-precheck.spec.ts)。

## 2026-12-16 · 明文任务历史恢复

[回放器](src/sync/op-replay.ts) 先拒绝加密操作，再解析明文 JSON，兼容既有对象。任务批次、优先级和重复完成使用共享契约，普通批量操作合并首项和其余成员。单次回放在分页之间暂存软删除的任务，恢复时保留原字段，输出快照不含这些暂存记录。[快照读取](src/sync/services/snapshot-generation.service.ts) 检出旧缓存的字符下标、恢复空壳或缺失的恢复源时，在原事务内从可用全量操作或日志起点重建。日志缺失、加密或超限时明确失败。[日历订阅](src/calendar-feed/feed.ts) 从任务桶键取身份并排除已删除、已清理及缺标题任务。参见[回放](tests/op-replay.spec.ts)、[历史恢复](tests/snapshot.service.spec.ts)和[日历](tests/calendar-feed.spec.ts)测试。

## Agent 工具判断

本地扩展 `src/ai/agent-tools.routes.ts` 使用 `src/ai/product-kit/agent.ts`。该文件来自内部 product-kit 的 `src/agent.ts`，由公共库的副本检查维护。目录与执行共用授权判断，生产目录继续限定只读工具。

## 2026-12-31 · 运营后台与同步质量

本仓扩展管理员导出快照、账号站内通知、反馈、留存与活动目录。计价使用本仓的 [v1 自动折扣](src/billing/auto-discount.ts)，监控使用[同步回执聚合](src/admin/sync-quality.ts)。数据边界见 [ADR-0097](../docs/adr/0097-admin-delivery-and-sync-quality.md)。新增迁移只扩展可空快照字段。
