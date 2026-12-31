# 实施计划：落定 / Settle 品牌重命名

> 状态：**已实现（本地验证）；外部核验待办**

## 原则

只改用户可见的品牌层；包名、协议、存储与构建标识不动。文案真源优先，生成物用生成器重跑。

## 步骤

1. **文案真源**
   - `packages/i18n/src/locales/{zh-CN,en}.ts`：仅替换字符串字面量里的产品称谓，保留 `~/.heyta/`、`heyta-ai` 等技术值；助手名替换为小定/Xiaoding；更新落地页页脚口号。
   - `packages/legal/src/documents/*.ts` 与 `src/index.ts`：法律文本产品名替换，保留邮箱、域名、包名。
   - `server/src/design-html.ts`：品牌字面量改为读取 `server.email.common.brand` 词条；重跑 `gen:server-copy`。
   - 重跑 `packages/legal/scripts/gen-site-copy.mjs` 生成 i18n 法律投影。
2. **Web 与 Web 壳**
   - `apps/web/index.html` 标题；`public/manifest.webmanifest` 名称（由 `apps/web/scripts/gen-pwa.mjs` 管理时改生成器）。
   - `scripts/gen-boot-splash.mjs` 增加 `Loading… → 落定` 品牌字标并重生成 `apps/web/index.html`。
   - `scripts/gen-app-icons.mjs` 的 favicon aria-label 改为落定并重生成。
   - `apps/desktop/renderer/index.html` 标题。
3. **原生显示名**
   - Android `values/strings.xml`、`values-en/strings.xml`；iOS `Info.plist`；Harmony `app.json5` 与 `app_name` 资源。
   - macOS 打包脚本 Info.plist 与 Widget Extension Info.plist；Windows MSIX 脚本显示名；Linux `.desktop`、notify APP_NAME 与包描述。
4. **落地页与文档**
   - `apps/landing/scripts/gen-entries.mjs` JSON-LD 与 `entry-template.html` og:site_name 改为按语言取品牌；重跑 `gen:entries`。
   - README 与面向用户的入口文档更新；新增品牌说明文档。
5. **测试与验收**
   - 更新断言旧品牌/旧助手名的测试。
   - 运行构建、类型检查、i18n/legal/web 测试与相关门禁；按仓库要求看 Web 当前构建截图（若环境允许）。

## 风险与边界

- 名称占用与商标未核验：不据此改域名、包 ID、应用商店账号或对外发布。
- 原生安装包仅在本地可构建范围内验证配置；不执行真机/真商店提审。
- 启动页字标只加在 Web 启动帧；Android/iOS 原生启动屏维持平台规范与现有生成逻辑。
