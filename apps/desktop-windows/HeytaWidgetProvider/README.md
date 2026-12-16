# Windows 原生系统小组件 Provider

[打包脚本](../scripts/package-msix.ps1) 将[独立程序](HeytaWidgetProvider.csproj)输出到 MSIX 的 `WidgetProvider` 子目录。清单的 `windows.comServer` 和 `com.microsoft.windows.widgets` 共用 [Program.cs](Program.cs) 注册的类 ID。今日任务、习惯和专注提供小号与中号，四象限提供中号与大号。[选择器预览](Previews/)使用合成数据，包含亮暗两套 300 × 304 PNG。选择器名称及预览默认使用中文，卡片内容按应用语言切换。

[Provider](HeytaWidgetProvider.cs) 实现 Windows App SDK 的 `IWidgetProvider`，应用侧数据桥可独立工作。

- `today`、`quadrant`、`habits`、`focus` 四个定义共享同一份 Adaptive Card 数据契约。
- Provider 从 `LocalState/heyta-widgets/snapshot.json` 读取快照，通过 DPAPI 当前用户保护的设备密钥解开 AES-GCM-256 信封。
- 小组件点击只写 `{ v: 1, intents: [...] }` 意图队列；Provider 不打开 SQLite，也不构造 op。
- WebView 宿主通过 `WindowsWidgetBridge` 负责封装快照、领取/合并意图和清理状态。
- 应用当前语言经 `setWidgetLocale('zh-CN' | 'en')` 写到独立的 `locale.txt` 设备偏好。Provider 每次唤醒读取它，并在该文件变化时刷新已创建的卡片；没有有效偏好时才回落到系统中文或英文。清理加密快照不清除此非敏感偏好。
- 卡片文案来自 `packages/i18n` 的生成资源，禁止手改原生文案表。更改源词条后运行 `node scripts/gen-windows-widget-strings.mjs`；`--check` 检查逐字漂移，已纳入 `check:windows-shell`。定向语言验收：`dotnet run -c Release --project apps/desktop-windows/widget-smoke/WidgetSmoke.csproj`。

Windows 11 上，应用检查当前用户的 Web Experience Pack、本包的提供程序文件和清单声明，再决定是否显示添加步骤。这个检测无法判断用户是否已经固定卡片，也不能绕过系统策略。没有系统面板时仍保留快照清理能力。

应用运行时监听意图队列的原子替换，通知页面读取非空队列。窗口关闭时未确认的点击在下次启动或回到前台时处理。应用在本地写入时一起保存点击回执，避免重复任务在确认中断后被多推进一天。

## 验证

1. 在 Windows 开发机设置独立的 `HEYTA_WIDGET_STATE_ROOT`，运行上面的 WidgetSmoke。Windows 专有测试使用当前用户的 DPAPI、合成快照和临时队列。
2. 打包后以 ZIP 方式只读打开 MSIX。核对 `AppxManifest.xml` 的四个定义、尺寸、亮暗截图路径与 COM 类 ID，并验证包内提供程序可执行文件和依赖都存在。
3. 在有 Widgets Board 的测试设备上安装已签名包，打开应用一次，按 Win+W 搜索 heyta。实际固定卡片，检查尺寸、刷新、点击、重启和重复回写。验包只覆盖前两步，系统运行结果见[逐端验证](../../../docs/plans/multi-platform-widgets-progress.md)。
