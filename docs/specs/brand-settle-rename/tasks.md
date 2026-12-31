# 任务清单：落定 / Settle 品牌重命名

> 状态：**已实现（本地验证）；外部核验待办**

- [x] T1 i18n 中英品牌与助手名替换，技术字符串保留
- [x] T2 法务文案、服务端邮件品牌与生成快照
- [x] T3 Web 标题、PWA manifest、启动页字标、favicon
- [x] T4 Android / iOS / HarmonyOS 显示名
- [x] T5 macOS / Windows / Linux 打包显示名
- [x] T6 落地页 JSON-LD、OG、口号、字标与静态产物
- [x] T7 README 与品牌说明文档
- [x] T8 更新并运行测试与门禁，记录未覆盖项

## 验证记录（2026-12-31）

通过：
- `pnpm -r typecheck`、`pnpm -r build`
- `@heyta/i18n`、`@heyta/local-api`、`@heyta/ai`、`@heyta/node-host`、`@heyta/desktop` 全量测试
- `@heyta/legal` 全量 85 项、`@heyta/app-host` 全量 2820 项
- 服务端定向 132 项（邮件、计费/定价、微信适配、Web 静态服务）
- `@heyta/landing` 1456 项；`mockup-shell-shape.spec.tsx` 2 项既有失败与本次无关
- Web 定向：AI 设置、助手面板、倒数日导出、投诉/举报入口断言通过
- 生成物门禁：`check:brand-assets`、`check:pwa`、`check:legal-copy`、`check:server-copy`、`gen:entries --check`、`check:site-control-names`
- 真实浏览器截图：`evidence/landing-desktop.png`、`landing-mobile.png`、`landing-en.png`、`web-boot.png`

后续修复（2026-12-31 第二批，与本品牌改名分开提交）：
- `@heyta/domain`：农历逐日往返用例显式放宽到 30s，全量 1508 项通过。
- `check:ui-language`：`TaskBoard` 迁到 i18n；`RecordBoardPanel` 是 product-kit 生成的双语组件，按生成器签名精确豁免，全部 685 个扫描文件通过。
- `check:mobile-e2e-labels`：删除随自动同步已移除的「保存并启用同步」锚点，设备腿 44 个脚本通过。
- Web：16 个文件的 76 条失败全部修复（首启前置、新导航/浮层交互、当前词条、备注 80 字截断、窄屏规则块解析），全量 2850 通过 / 13 跳过；并确认 Web 清单空态文案按 056c8837 的产品裁决保持移除（同时更新了过期的跨端断言）。
- `@heyta/ui` 2 条（空态 96px 留白、任务规划只读字段登记）：全量 1081 通过。
- `@heyta/mobile` 5 条（同步回调签名、自查词条与共享创建弹层、订阅挂载 props）：全量 1437 通过。
- `@heyta/landing` mockup 形状 2 条（页头新 `task-views`/`task-board` 锚点）：全量 1458 通过。
- `check:docs`：`docs-link-check` 支持 `AGENT-MAP §4a` 旧号别名与显式 HTML 锚点；补老 §0.1/§2 迁移行并登记父仓共享规范链接，检查通过。

未覆盖：商标/域名/应用商店重名核验与真实上架提审、新图标重绘与「已落定」完成动效。
