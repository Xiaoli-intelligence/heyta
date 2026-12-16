# Windows 原生系统小组件 Provider

当前 MSIX 未提供系统小组件。本目录保留 Windows Widgets Board 的 Provider 实现，缺少可执行项目和 COM 启动入口。[打包脚本](../scripts/package-msix.ps1) 只发布主应用，未声明 `windows.comServer` 和 `windows.appExtension`。安装后无法从系统面板添加这四张卡片。

[Provider](HeytaWidgetProvider.cs) 实现 Windows App SDK 的 `IWidgetProvider`，应用侧数据桥可独立工作。

- `today`、`quadrant`、`habits`、`focus` 四个定义共享同一份 Adaptive Card 数据契约。
- Provider 只读 `LocalState/heyta-widgets/snapshot.json`，通过 DPAPI 当前用户保护的设备密钥解开 AES-GCM-256 信封。
- 小组件点击只写 `{ v: 1, intents: [...] }` 意图队列；Provider 不打开 SQLite，也不构造 op。
- WebView 宿主通过 `WindowsWidgetBridge` 负责封装快照、领取/合并意图和清理状态。
- 应用当前语言经 `setWidgetLocale('zh-CN' | 'en')` 写到独立的 `locale.txt` 设备偏好。Provider 每次唤醒读取它，并在该文件变化时刷新已创建的卡片；没有有效偏好时才回落到系统中文或英文。清理加密快照不清除此非敏感偏好。
- 卡片文案来自 `packages/i18n` 的生成资源，禁止手改原生文案表。更改源词条后运行 `node scripts/gen-windows-widget-strings.mjs`；`--check` 检查逐字漂移，已纳入 `check:windows-shell`。定向语言验收：`dotnet run -c Release --project apps/desktop-windows/widget-smoke/WidgetSmoke.csproj`。

应用通过 `supportsSystemWidgets: false` 区分存储桥和系统小组件能力，保留本机数据清理。只有打包 Provider 并在 MSIX 声明 COM 激活和四个小组件定义后，才能在带有 Widgets Board 的 Windows 11 设备上验证搜索、添加、刷新和点击。PWA 需单独验证。
