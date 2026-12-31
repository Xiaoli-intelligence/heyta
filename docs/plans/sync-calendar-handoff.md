# 跨端同步、任务清理与多组织日历交接

2026-12-31 北京时间 · 文档 1.1.0 · heyta 0.4.0 · 代码基线 `a0d51ac4`

**先核对网页与手机的实际列表，别再发删除操作。** 三条历史测试任务的软删除已经由生产服务确认。日历已完成本地来源隔离改动。飞书写回仍关闭，生产状态未重新验证。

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

[Hub 镜像](../../packages/app-host/src/calendar-mirror.ts)使用 `expand=true&mirror=true`。配套「飞书日历聚合」0.2.0 从最近完成取数的日历返回 `coverage`，每项包含组织、日历和实际覆盖的半开窗口。最近轮次未结束时不提供删除依据。旧 Hub 仍可读入日程，缺少覆盖证明时保留本地记录，可能暂时看见已取消的会议。

[来源隔离测试](../../packages/app-host/tests/calendar-mirror.spec.ts)包含两次空响应、同源真实取消、失联后重连、重复实例改期和本地标签。确认取消需要同一连接前次实际见过该身份，本轮完整覆盖且两个窗口相交。见 [ADR-0089 草案](../adr/0089-calendar-events-are-a-mirror-entity.md)。跨组织邀请分别保存，不按标题判重。

[飞书 CalDAV](https://www.feishu.cn/hc/zh-CN/articles/665183342590-同步第三方日历与飞书日历)提供只读查看。需要写回时，按组织、用户授权和目标日历校验[飞书日程权限](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/patch)，按连接保存[增量游标](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event/list)。区分取消会议、退出参会和本地隐藏。跨公司默认只合并获准的忙闲信息。

[飞书任务](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/task-v2/task/overview)与会议分开建模。消息、文档提取任务可评估复用[入站自动化](inbound-automation-handoff.md)，保留来源、幂等标识、目标清单和用户确认。外部日历 AI 工具尚未接入。上述顺序是实施建议，未批准排期或任何真实外部写入。

复跑时在以下目录分别执行。

```sh
(cd packages/app-host && node_modules/.bin/vitest run tests/{calendar-mirror,calendar-event-actions,calendar-subscription,calendar-sync-scheduler,inbound-process,library-owner}.spec.ts)
(cd apps/web && node_modules/.bin/vitest run tests/{calendar-hub-panel,feishu-calendar-settings,sync-data-status}.spec.tsx tests/{hub-connection,calendar-subscriptions-auto-sync}.spec.ts)
(cd ../飞书日历聚合 && node_modules/.bin/vitest run)
```
