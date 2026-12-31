# 落定 / Settle 品牌重命名

> 状态：**已实现（本地验证）；商标、域名与应用商店核验待办**

## 背景与目标

产品对外名称从 `heyta` 改为中文 **落定**、英文 **Settle**。品牌口号为「**事在加载，心先落定。**」，
英文传播语为「**From Loading to Settled**」。AI 助手名称从「小黑 / Xiaohei」改为「**小定 / Xiaoding**」。
应用商店名称为「**落定 · 待办清单与日历**」。

`heyta` 保留为内部代号与稳定技术标识。

## 范围（ADDED / MODIFIED / REMOVED）

- MODIFIED：中英 i18n 词条中的产品名、账号/云端/同步等服务名，以及助手名。
- MODIFIED：法律文本（用户协议、隐私政策等）中的产品名与服务名。
- MODIFIED：服务端邮件文案与品牌字面量（由 i18n 生成快照）。
- MODIFIED：Web / PWA 标题、安装名、启动页品牌帧；Electron 渲染页标题。
- MODIFIED：Android / iOS / HarmonyOS / macOS / Windows / Linux 原生与安装包显示名。
- MODIFIED：落地页标题与 JSON-LD、页脚品牌口号。
- MODIFIED：README 等面向用户的入口文档中的产品称谓。
- REMOVED：用户可见文案中的 `heyta` / `Heyta` / `HEYTA` 与「小黑」。

## 非目标与必须稳定的技术标识

以下保持原值，避免破坏升级、同步、深链与自动化：

- npm 包名与 scope：`@heyta/*`、根 `package.json` 的 `name`。
- 应用与包标识：`com.heyta.*`、`cloud.finlaw.heyta.*`、Xcode/Windows 工程与 target 名。
- URL scheme：`heyta://`、`heyta-local:`。
- 域名与邮箱：`heyta.waytofuture.cn`、`heyta@waytofuture.cn`。
- 本地存储键、数据库名、CLI：`heyta.*`、`heyta_*`、`heyta-ai`、`~/.heyta/`。
- 生成物文件名、脚本路径、环境变量（`HEYTA_*`）。
- 已发布的历史文档、ADR、研究记录与归档不接受追改。
- 商标、域名、应用商店重名核验与真实上架提审（需外部核验与账号操作）。
- 新图标重绘与「已落定」完成动效另开规格。

## 验收

1. GIVEN 中文界面，WHEN 读取品牌词条，THEN `common.brand` 为「落定」；英文为 `Settle`。
2. GIVEN 中英任意界面文案（含法律、邮件、落地页），WHEN 搜索产品称谓，THEN 不再出现 `heyta`/`Heyta` 作为产品名；技术型字符串（命令、路径、域名、邮箱）保持原值。
3. GIVEN AI 助手入口与会话标题，WHEN 切换中英文，THEN 分别显示「小定」与 `Xiaoding`，不再出现「小黑」/`Xiaohei`。
4. GIVEN Web 安装或启动，WHEN 检查 HTML、manifest 与启动帧，THEN 标题/短名为落定，启动帧含 `Loading… → 落定` 品牌语。
5. GIVEN 任一原生端构建配置，WHEN 查看显示名，THEN 为落定（英文为 Settle），内部包名与 scheme 不变。
6. GIVEN 落地页，WHEN 构建并检查静态产物，THEN 页脚含新口号，JSON-LD `name` 与 `og:site_name` 为新品牌。
7. 仓库门禁：`pnpm typecheck`、相关包测试、`check:ui-language`、`check:server-copy`、`check:legal-copy`、`check:pwa`、`check:brand-assets` 通过；不满足的项如实记录。
