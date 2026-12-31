# 跨端同步、任务清理与多组织日历交接

2026-12-31 北京时间 · 文档 1.0.0 · heyta 0.4.0 · 代码基线 `a0d51ac4`

**先核对网页与手机的实际列表，别再发删除操作。** 三条历史测试任务的软删除已经由生产服务确认。日历部分只做了调查和隔离复现，用户还没有要求实施写回。

## 发布与设备状态

| 范围 | 已核实 | 待验证 |
|---|---|---|
| 生产 API 与 Web | API 镜像 `a28521e4`，迁移成功、健康检查 200。Web 最终制品 `8f34b624`，首页字节匹配、6 项资源可取，6 个线上浏览器用例通过，登录插图可解码 | 这些是发布当时的读数。接手先用 `git status -sb`、`git log -3 --oneline` 及[发布手册](../runbooks/deployment.md)核对是否有后续发布 |
| Mac 与 Android | 均用 `a28521e4` 构建并覆盖安装。Mac 已验证签名和数据库完整性，Android 同签名且设备 APK 摘要匹配。后续 `a0d51ac4` 修正了 Mac 重装脚本，只有自检进程使用临时存储 | Android 安装后见登录引导，未确认安装前的登录状态。用户已要求暂停手机操作。未做商店发布或 Mac 公证 |
| 看板与后台 | 看板上下白边为 0，选中态白底、蓝色内框。电脑、平板、手机宽度均已复查。后台功能、导航命名和同步质量统计见 [管理后台计划](admin-console.md)与 [ADR-0097](../adr/0097-admin-delivery-and-sync-quality.md) | 浏览器窄屏验证不能代替真机登录态。后台线上验收覆盖未登录入口，未据此判断所有管理动作都通过 |

[个人库同步](auto-sync-recovery.md)采用 WebSocket 提示、HTTP 游标补拉和前台空闲 60 秒补拉。尚未上线 WebSocket 直推操作内容。内部目标为两端在线且在前台时 p95 不超过 1 秒。[双端集成测试](../../server/tests/integration/realtime-latency.integration.spec.ts)使用隔离数据库和本机回环网络。普通模式与端到端加密各 40 次，从本地提交到接收端可读的 p50 / p95 分别为 126 / 325 毫秒和 167 / 315 毫秒。生产手机与 Mac 的时延尚待实测。

## 三条历史测试任务如何验收

早期 Mac 探针写入了三条 `B-mac-*` 测试任务。旧清理操作使用了与本地库不同的设备标识，软删除和彻底删除共六条操作被拒，生产只收到创建记录。[桌面存储交接](desktop-storage-host-handoff.md)记录了设备标识绑定。用户仅批准对核实过的三条任务执行一次软删除，现已完成。不要按前缀批量处理、重发历史拒绝项、清空回收站或直接改库。

1. **已核实**。Mac 之前待发的完成状态和截止日期均上传成功。随后三条新软删除全部获服务端确认，既有操作未改。独立客户端回放这六条创建和软删除记录，活跃数从 3 变 0，回收站有 3 条。重复投递和重启后结果不变，无反向上传。
2. **接手先只读复验**。手机重新可用且用户恢复操作后，核对三端服务器、账号、个人库、相同的「全部任务」范围、筛选和时区。等待前台同步完成，再对照任务身份、完成状态和截止日期。旧截图一端是「全部任务」，另一端是「收集箱」，不能直接比较角标。三端活跃列表均不应再有这三条。Mac 本地已有旧的彻底删除标记，回收站数量可以不同。
3. **若仍有差异**。分开查当前待发、历史拒绝、最近同步和游标。旧拒绝记录仍保留，可能继续显示警告。缺少手机或网页端应用回执时保留“未复验”。后续覆盖安装须保留登录和本地数据，Android 真机同签名 `adb install -r`，不卸载、不清数据、不代用户登录或合并账号。见[多端构建](../agents/multi-end-build.md)。

## 多组织日历与 AI 导入

**优先处理已复现的跨来源误删。** [Hub 刷新逻辑](../../packages/app-host/src/calendar-mirror.ts)判定消失事件时遍历全部日程，[ICS 连接器](../../packages/app-host/src/connectors/calendar-subscription.ts)已按订阅隔离。用模拟端口在窗口内放一个未删除、无重复规则的 `accountId = ics:sub` 事件，连续两次让 Hub 返回 HTTP 200 和空的 `events` 数组，窗口相交。实测两轮分别写入 0 和 1 条删除标记，预期均为 0。只在隔离数据上复现，未发现真实日程受损的证据。

若用户确认实施，按以下顺序推进。

1. 在 [Hub 测试](../../packages/app-host/tests/calendar-mirror.spec.ts)加入上述反例和同源真实取消的阳性对照。只对本轮成功完整覆盖的来源、日历和相交窗口判删。组织断连、权限撤销、缺页、快照不完整时保留原数据。验证不同组织同名会议、同一会议跨组织受邀和重复实例改期。可合并展示，保留各自写回身份。
2. 核对 [ADR-0089 草案](../adr/0089-calendar-events-are-a-mirror-entity.md)。heyta 已有 Hub 和 ICS 只读镜像，可写本地标签。相邻仓「飞书日历聚合」核查基线为 `bc70acd`，以 `src/api.ts`、`src/feishu-writer.ts`、`src/config.ts` 为准。已有组织级读写适配，写开关默认关闭，测试使用模拟服务。未确认线上开关、真实写回或普通用户多租户授权。不要替用户打开写权限。
3. [飞书 CalDAV](https://www.feishu.cn/hc/zh-CN/articles/665183342590-同步第三方日历与飞书日历)提供只读查看。需要写回时，按组织、用户授权和目标日历校验[飞书日程权限](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/patch)，按连接保存[增量游标](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/list)。区分取消会议、退出参会和本地隐藏。跨公司默认只合并获准的忙闲信息。
4. [飞书任务](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/task-v2/task/overview)与会议分开建模。消息、文档提取任务可评估复用[入站自动化](inbound-automation-handoff.md)，保留来源、幂等标识、目标清单和用户确认。外部日历 AI 工具尚未接入。上述顺序是实施建议，未批准排期或任何真实外部写入。

本次定向验证共 110 项通过。复跑时在以下目录分别执行，跨来源误删反例尚未纳入这些套件。

```sh
(cd packages/app-host && node_modules/.bin/vitest run tests/{calendar-mirror,calendar-event-actions,calendar-subscription,calendar-sync-scheduler,inbound-process,library-owner}.spec.ts)
(cd apps/web && node_modules/.bin/vitest run tests/{calendar-hub-panel,feishu-calendar-settings,sync-data-status}.spec.tsx tests/{hub-connection,calendar-subscriptions-auto-sync}.spec.ts)
(cd ../飞书日历聚合 && node_modules/.bin/vitest run tests/{write,feishu-writer,api}.spec.ts)
```
