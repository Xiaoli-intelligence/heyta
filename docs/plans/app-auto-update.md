# 自动更新机制

## 1. 用户体验

更新检测通过匿名接口进行。Web 和移动端在同意联网后检查，首次延迟 15 秒，每 6 小时补查一次。切回前台、恢复网络（Web）或收起键盘（移动端）可以唤醒检查。同一时刻合并请求，自动唤醒间隔至少一分钟。版本请求最长等待 15 秒。离线、未同意或检测失败时可继续本地工作。

可选更新用独立弹窗。Web 遇到编辑、菜单或模态窗口会先等待。选择「稍后」、点遮罩或按 Esc 会关闭当前弹窗，记住本次发布。用户仍可以通过「设置 → 关于与帮助 → 检查更新」重新检查。服务端要求强制升级时不沿用跳过记录。Web 强制弹窗没有「稍后」，原生端跳转后是否安装由系统和用户决定。

## 2. 各端行为

| 客户端 | 版本来源与操作 |
|---|---|
| Web / PWA | 使用 `HEYTA_APP_VERSION`，只检查网页同源接口。全量且策略版本与本机相同时，比对构建产物 `update-entry.json` 里的模块文件名，或接收新 Service Worker 就绪事件。用户确认后刷新页面。 |
| Windows MSIX / Linux deb | 使用打包时写入的 `update-client.json`，检测到新版本后引导用户访问官方下载页。 |
| macOS | 通过 [Sparkle](../adr/0072-desktop-auto-update-via-sparkle.md) 进行签名校验及安装。构建开关、验收条件见[桌面说明](../runbooks/desktop.md)。 |
| Electron 过渡壳 | 仅配置 `HEYTA_UPDATE_BASE_URL` 时检查。使用原生对话框并由系统浏览器打开官方下载页。 |
| iOS / Android | 使用原生启动参数中的展示版本和构建号。检查结果由系统弹窗展示。iOS 只打开本应用 App Store 页，Android 支持本应用商店页、官网下载页或与版本匹配的 HTTPS CDN 安装包。 |
| 鸿蒙 | 共享 RN 检查逻辑，使用下载页。原生版本注入及商店跳转待验证。 |

Web 端的页面更新与客户端安装分开。浏览器不会按同步站点返回的地址加载脚本。原生客户端不会静默覆盖当前安装。

## 3. 统一「版本策略接口」

### 3.1 接口契约

```
GET /api/app-version?platform=&channel=&currentVersion=&currentBuild=&deviceId=
```

响应 JSON（`platform` / `channel` 回显；`forceUpdate` 与 `updateAvailable` 由**服务端**算好）：

```jsonc
{
  "platform": "web",
  "channel": "stable",
  "latestVersion": "0.2.0",
  "minSupportedVersion": "0.1.0",
  "updateAvailable": true,
  "forceUpdate": false,
  "downloadUrl": "https://heyta.waytofuture.cn/app/",
  "releaseNotes": "",
  "publishedAt": "",        // ISO，可空
  "rolloutPercent": 100
}
```

- 响应头**必须** `Cache-Control: no-store`（禁止任何中间层/CDN 缓存，否则用户长时间检测不到新版）。
- 匿名可读（未登录也要能问），但**载荷零身份维度**：`deviceId` 只用于灰度分桶，
  不进响应、不落库、不画像。

### 3.2 判定语义（服务端算，客户端只读标志）

- **版本用「数字段比较」**：`.` 拆成整数段逐段比，缺段补 0，`1.2.10 > 1.2.9`。
  **禁止字符串比较**（字符串里 `"1.2.10" < "1.2.9"`，会漏更新 —— 最容易踩的坑）。
- **build 用整数比较**。
- `cmp(currentVersion, minSupportedVersion) < 0` ⇒ `forceUpdate = true`（同时 `updateAvailable=true`）。
- 否则 `cmp(currentVersion, latestVersion) < 0` ⇒ `updateAvailable = true`（可选）。
- 灰度：`stableHash(deviceId) % 100 >= rolloutPercent` ⇒ 本机未进灰度，**可选更新**改回报
  `updateAvailable=false`；**强制更新不受灰度影响**。

### 3.3 服务端取值

- `latestVersion` 默认取**服务端当前部署的 app 版本**（= 根 `package.json` `version` 的生成常量），
  发版后自动变化；可被 `APP_LATEST_VERSION` 覆盖。
- `minSupportedVersion` 由 env `APP_MIN_SUPPORTED_VERSION` 控制（强制底线），默认 `0.0.0`。
- `downloadUrl` 按 `platform`（可再按 `channel`）映射，见 `APP_DOWNLOAD_URLS`（JSON）。
- `rolloutPercent` 按 env，默认 100。

每个平台可以通过 `APP_<PLATFORM>_LATEST_VERSION` 独立配置。启用后，最低版本、构建号、灰度、发布时间和说明只读同一前缀。比如 `APP_ANDROID_LATEST_VERSION` 配合 `APP_ANDROID_LATEST_BUILD`。同版本重发时更新 `APP_ANDROID_PUBLISHED_AT`，让已跳过旧构建的设备识别这次发布。灰度比例不足 100 时，无设备标识的请求不参加可选发布。

下载地址按 `APP_DOWNLOAD_URLS` 中的平台和渠道查找，优先 `android/stable` 等具体键。安卓 CDN 格式为 `https://dl.waytofuture.cn/app-releases/heyta/<版本>/heyta-<版本>-android.apk`。请先确认目标版本已能下载，再调整策略。Web 入口 HTML、更新清单和 appcast 需要及时重新验证，带内容哈希或独立版本路径的静态文件可长缓存。

## 4. 验收

- 服务端用 `cd server && pnpm exec vitest run tests/app-version.spec.ts` 检查版本、构建、灰度及各端配置。
- 共享检测用 `pnpm --filter @heyta/app-host exec vitest run tests/app-update.spec.ts` 检查超时、来源、请求合并和取消。
- Web 用 `pnpm --filter @heyta/web exec vitest run tests/app-update` 检查授权、弹窗、焦点和主动检查。生产构建还需在真实浏览器检查入口文件变动、同版跳过、刷新后本地任务保留。
- 原生端用 `pnpm --filter @heyta/mobile exec vitest run tests/app-update.spec.ts`、`pnpm --filter @heyta/desktop exec vitest run tests/app-update.spec.ts` 检查平台逻辑。发版前还需在已安装的旧版上验证更新、重启、版本变化及原有数据保留。

实现入口为 `packages/app-host/src/app-update.ts`、`server/src/app-version/`、`apps/web/src/features/app-update/`、`apps/mobile/src/lib/app-update.ts` 和 `apps/desktop-macos/Sources/HeytaMac/MacUpdates.swift`。
