# ADR-0095：运营遥测、端/服务端异常监控、反馈分诊与持久化审计日志

> 状态：**提议（Proposed）**
> 日期：2026-12-12
> 相关：[ADR-0038](0038-admin-console-scope.md)（管理后台范围与单级 `isAdmin` 边界）、
> [ADR-0076](0076-admin-subscription-grants.md)（后台订阅发放与 `subscription_grants`）、
> [ADR-0081](0081-encryption-is-opt-in-not-default.md)（默认载荷模式与明文元数据边界）、
> [ADR-0094](0094-platform-native-capabilities-boundary.md)（平台能力边界）

---

## 1. 背景

在 [ADR-0038](0038-admin-console-scope.md) §4.2 第 4 条中，管理后台的常规写动作（解锁账号、调整存储配额、强制登出、公告与反馈处理等）仅通过 `Logger` 打日志，尚未建立通用的持久化审计表 `admin_audit_logs`。随着运营能力扩展（[ADR-0076](0076-admin-subscription-grants.md) 先行落地了专用的 `subscription_grants`），后台仍然缺少统一的“谁在何时以何理由修改了哪项资源”的可检索记录。

同时，运营面在问题定位与用户反馈闭环上存在三处观测盲区：

1. **产品与运营遥测缺失**：缺少一方事件流来统计关键路径使用情况与平台/版本分布；
2. **端侧与服务端异常缺少聚合**：前端死点击（dead click）、愤怒点击（rage click）、白屏（white screen）、JS 运行时异常，以及服务端 5xx / 关键写路径错误分散在零散日志中，无法按路由、选择器或版本聚合；
3. **反馈分诊上下文不足**：既有 `feedbacks` 表只有 `title` / `kind` / `status`，缺少详情正文、端平台、应用版本、运营回复备注与更新时间。

---

## 2. 决策

### 2.1 `AdminAuditLog`（`admin_audit_logs`）

新增持久化管理审计日志表，补齐 [ADR-0038](0038-admin-console-scope.md) §4.2 第 4 条留出的通用审计能力：

- 记录字段：`actorUserId`、`targetUserId`（可空，面向非单用户资源）、`action`、`resource`、`resourceId`、`reason`、`diffJson`、`createdAt`。
- 索引：`[action, createdAt]`、`[actorUserId, createdAt]`、`[createdAt]`。
- 写入纪律：所有管理端写操作（包含用户状态变更、配额调整、反馈分诊回复、系统配置变更等）均经由服务端受 `requireAdmin` 保护的路由写入 `admin_audit_logs`，只记录操作语义、目标 ID 与变更摘要，不写入凭据、密钥或用户正文内容。

### 2.2 一方遥测 `TelemetryEvent`（`telemetry_events`）

采用一方自建遥测表，不接入第三方商业埋点 SDK：

- 记录字段：`userId`（可空，支持登录前与登录后路径）、`sessionId`、`eventName`、`category`（默认 `"product"`）、`platform`（默认 `"web"`）、`appVersion`、`route`、`propsJson`、`clientOccurredAt`、`receivedAt`。
- 索引：`[eventName, receivedAt]`、`[userId, receivedAt]`、`[receivedAt]`。
- 写入边界：入口对事件名、属性大小与字段结构做服务端校验与截断；仅采集交互事件与非敏感上下文属性，不采集任务/笔记加密正文、口令或令牌。

### 2.3 客户端异常 `ClientAnomalyEvent`（`client_anomaly_events`）

统一承接 Web / 桌面 / 移动端上报的客户端可观测异常：

- 覆盖类型（`kind`）：`dead_click`（死点击）、`rage_click`（愤怒点击）、`js_error`（运行时 JS 异常 / 未捕获 Promise 拒绝）、`white_screen`（白屏 / 首屏渲染失败）等。
- 关键定位字段：`route`、`selector`、`blockingSelector`（用于定位死点击/愤怒点击时实际拦截指针事件的上层遮罩或元素选择器）、`message`、`errorCode`、`metaJson`、`platform`、`appVersion`、`occurredAt`、`receivedAt`。
- 索引：`[kind, receivedAt]`、`[route, kind]`、`[receivedAt]`。

### 2.4 服务端异常 `ServerAnomalyEvent`（`server_anomaly_events`）

聚合记录服务端内部故障与异常响应：

- 记录字段：`kind`、`route`、`statusCode`（默认 `500`）、`errorCode`、`message`、`userId`（可空）、`occurredAt`。
- 索引：`[kind, occurredAt]`、`[occurredAt]`。
- 写入策略：服务端异常记录走旁路 fail-safe 写入（写库失败只降级记日志，不得覆盖或阻断主请求错误码与 `{ code, message }` 错误响应）。

### 2.5 `Feedback`（`feedbacks`）分诊扩展

在既有 `feedbacks` 表上以可空或带默认值方式增量扩展（兼容存量行）：

- `detail String?`：反馈详情正文；
- `appVersion String? @map("app_version")`：提交时的客户端版本号；
- `platform String?`：提交端平台标识；
- `replyNote String? @map("reply_note")`：运营分诊与回复备注；
- `updatedAt BigInt @default(0) @map("updated_at")`：最近一次分诊或状态变更时间戳。

### 2.6 运营写路径与数据边界

1. **权限单源**：所有遥测查询、异常看板、反馈分诊与审计日志查询接口统一挂在 `requireAdmin` 门禁之后（延续 [ADR-0038](0038-admin-console-scope.md) §2 与 §4.3）。
2. **最小化载荷与明确边界**：一方遥测与客户端异常上报入口支持用户在设置中关闭非必要遥测（可选遥测默认仅在声明范围内采集交互与异常元数据），并在服务端入口对 `propsJson` / `metaJson` / `message` 做字段白名单与长度上限约束；不采集笔记/任务内容、E2EE 密钥、恢复码、会话 token 等高敏字段，该取舍已在服务端契约与管理端说明中显式标注。
3. **写路径容错与可清理**：所有新表均以时间列（`received_at` / `occurred_at` / `created_at`）建立前缀或单列索引，支撑运营端按时间窗口聚合查询及后续按保留期做分批清理。

---

### 2026-12-15 实现说明

- 事件定义见 [product-events.ts](../../packages/app-host/src/product-events.ts)。主应用启动时记一次打开。通过共享操作入口创建任务、完成或重开任务、创建或推迟提醒，在本机操作成功后记录。回放与远端应用不会再计数。已读接口实际更新记录时，每批计一次。事件不附任务、提醒或通知正文。
- 管理后台「数据分析」按分类查看事件、触发条件、近 30 天次数和最近接收时间。统计按服务端接收时间排序计入窗口，返回次数前 20 的事件。词表内未返回读数的项目显示「—」。统计用于趋势分析，网络丢失成功响应后重试仍可能重复。
- 「异常与监控」可查看版本和错误码。Web 与移动端上报 JS 错误类型、可提取的脚本行列号、同步失败原因，以及指定 API 模块的网络失败和 5xx。Web 还处理未捕获的 Promise 拒绝。新诊断不传原始异常文本、完整调用栈、接口参数或响应正文。原生进程崩溃、系统强杀无法由 JS 保证捕获。
- 联网获准后，使用统计和异常诊断默认开启，可在设备隐私设置中独立关闭。点击无响应与连续点击须两个开关同时开启。关闭时丢弃对应待发记录，撤回联网同意时清空本机待发队列。按服务地址与账号标识隔离，最多 200 条，最长 7 天。运行时每 30 秒尝试发送，异常边界触发时立即尝试。混合批次在服务端事务内写入。
- 回归入口为 [事件与隐私测试](../../packages/app-host/tests/product-events.spec.ts)、[业务操作测试](../../packages/app-host/tests/actions.spec.ts) 和 [服务端遥测测试](../../server/tests/ops-telemetry.routes.spec.ts)。

## 3. 后果

### 3.1 正面影响

- **运维可观测性闭环**：运营端可以直接定位某版本/某路由下的死点击、愤怒点击、白屏和服务端 5xx 热点，而不再依赖用户截图或翻查单机日志。
- **审计合规补齐**：所有后台管理动作从“仅终端日志”升级为数据库持久化 `admin_audit_logs`，可按操作者、动作类型和时间窗口追溯。
- **零外部数据外流**：遥测与异常数据完全落在一方 PostgreSQL，避免引入第三方分析脚本带来的额外传输面与合规复杂度。

### 3.2 代价与约束

- 四张新表均为高频追加表，随着用户量增长需要配合时间窗口查询与定期归档/清理策略，避免无界膨胀。
- 遥测与异常上报接口属于低鉴权或半公开写面，必须在路由层配合速率限制与载荷大小上限，防止恶意刷写放大存储压力。
