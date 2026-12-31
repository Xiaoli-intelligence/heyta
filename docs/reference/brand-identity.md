# 落定 / Settle 品牌说明

产品对外品牌为中文 **落定**、英文 **Settle**。内部代号与稳定技术标识继续使用 `heyta`。

| 要素 | 现行取值 |
|---|---|
| 中文品牌 | 落定 |
| 英文主品牌 | Settle |
| 品牌口号 | 事在加载，心先落定。 |
| 英文传播语 | From Loading to Settled |
| 启动页字标 | Loading… → 落定 |
| 应用商店名称 | 落定 · 待办清单与日历 |
| AI 助手 | 小定 / Xiaoding |
| 品牌人格 | 冷静、克制、有陪伴感 |

## 文案口径

- 中文界面用「落定」，英文界面用 `Settle`；品牌名不翻译成功能词（不用「待办」「清单」代替）。
- 品牌口号用于对外传播与落地页；界面内的功能说明仍直接说任务、日历、习惯与专注。
- AI 助手自称「小定」（英文 `Xiaoding`）。

中文独立字标「落定」使用苹方常规体，字重 400，标准字距。无苹方的设备依次使用微软雅黑和系统无衬线字体。字族取 `font.wordmark`，字重取 `font-weight.regular`。英文 Settle 与正文沿用各自的排版。

## S 清单标志

图形使用蓝底、两行白色清单和一行黄色清单。三行横条依次缩短，保留弧形端点。字形和遮罩安全区由 `packages/design-system/src/brand-mark.ts` 定义，品牌底色与末行色分别取 `color.brand-plate` 和 `color.brand-highlight`。深浅主题下保持一致。

Web 启动时，三个加载点顺时针转为竖排，横条依次展开。减少动态效果时直接显示最终图形。系统启动图与安装图标使用静态清单。

## 稳定技术标识（不随品牌改名）

以下标识用于升级、同步、深链、存储与自动化，保持原值：

- npm 包名与 scope：`@heyta/*`、根 `package.json` 的 `name: "heyta"`。
- 应用与包标识：`com.heyta.*`、`cloud.finlaw.heyta.*`。
- URL scheme：`heyta://`、`heyta-local:`。
- 域名与邮箱：`heyta.waytofuture.cn`、`heyta@waytofuture.cn`。
- 本地存储、数据库、CLI 与配置路径：`heyta.*`、`heyta_*`、`heyta-ai`、`~/.heyta/`。
- 环境变量：`HEYTA_*`。
- 生成物文件名与脚本路径（如 `Heyta.app` 构建产物名、`heyta-*` 脚本）。

## 尚未完成的外部事项

- 「落定」「Settle」的商标（尤其第 9 类软件、第 42 类 SaaS）、域名与应用商店重名的实际核验。
- 应用商店（App Store / AppGallery / Microsoft Store 等）的正式名称与元数据提交。
- 任务完成时的「已落定」动效设计。
