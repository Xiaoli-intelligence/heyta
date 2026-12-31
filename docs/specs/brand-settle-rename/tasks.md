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

既有失败（与本次改动无关，未修改）：
- `@heyta/domain` 全量套件中农历逐日往返用例在并发负载下超过 5s；单独复跑通过
- `check:ui-language`：`RecordBoardPanel.tsx` / `TaskBoard.tsx` 12 处既有硬编码文案
- `check:mobile-e2e-labels`：`verify-mobile-auth.sh` 引用的「保存并启用同步」在 HEAD 已不存在
- `@heyta/ui` 2 项源码形状测试；`@heyta/mobile` 5 项组件重构后过期断言；Web 全量中 16 个文件的既有界面/黄金 DOM 断言
- `docs-link-check`：289 处既有章节引用不匹配

未覆盖：商标/域名/应用商店重名核验与真实上架提审、新图标重绘与「已落定」完成动效。
