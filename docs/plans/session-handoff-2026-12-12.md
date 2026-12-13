# 交接：2026-12-12 设置页「功能模块／智能清单」一级重构 + 管理后台运营遥测收口（待提交与部署）

> 状态：**进行中**
> 交接日期：**2026-12-12**
> 适用范围：全新会话或宿主机终端接手本仓库工作树（分支 `main`，基线提交 `c0ea3d9c`）。

---

## 1. 目标与范围

1. **已完成范围（代码、构建、门禁与单测均已收口）**：
   - **设置页一级分组重构（#18）**：将「功能模块」（`settings-group-feature-modules`，双列 9 张可视化骨架图模块卡 + 即时开关 + 子设置直达）与「智能清单」（`settings-group-smart-lists`，3 张分组卡 × 10 项三态下拉菜单 `show` / `showIfNotEmpty` / `hidden`）提升为设置左栏一级分组（共 10 组），并与左侧任务导航栏、Windows 原生壳 `SettingsSurface.cs`、Playwright E2E `SETTINGS_SLUGS` 全链路对齐。
   - **管理后台运营与遥测闭环（Wave 1–4）**：管理后台侧栏 4–5 字纯汉字规范化、全量运营与异常监控接口及前端页面（`AdminAuditSection.tsx`、`AnomalySection.tsx`）、第一方遥测与异常采集（`docs/adr/0095-admin-ops-telemetry-and-anomalies.md`）、法务披露同步、设置页反馈与遥测开关。
   - **工作树碰撞清零**：修复此前两线并行在 `packages/domain/dist` 未重编时留下的 `EmptyState.tsx` 黄金回退偏差、`app-mount.spec.tsx` 收集箱断言回退、`notification-model.spec.ts` 只读筛选白名单、`r11-state-tiers-ledger.md` 空态档位账本，以及 `check-tiers.mjs` 中 `mobile-renew-shape` 变异脚本与静态门禁并发竞态。
2. **未完成范围（仅剩宿主机清理、Git 入库与授权部署）**：
   - 在宿主机终端删除仓库根目录残留的 15 个临时缓存目录/文件（WunoOS 远程非交互沙箱禁止执行 `rm`）；
   - 将工作树代码按线或统一提交至 `HEAD`（注意索引中 `0096-team-and-seat-billing-out-of-scope.md` 的暂存态需先与工作树同步）；
   - 由用户确认部署目标环境（仅 dry-run 验证 / Staging / 生产正式上线）后执行 `scripts/deploy-ssh.mjs` 与 `scripts/deploy-web.mjs`。

---

## 2. 已验证的现状（事实 vs 假设）

### 2.1 实测验证结果（2026-12-12 收口实跑）

| 验证项 | 实测结果 | 复现命令 |
|---|---|---|
| 全仓构建（除沙箱受限的 `prisma generate` 外全部包 + `server` `tsc`） | ✅ **全部构建通过（`EXIT_CODE=0`）** | `pnpm -r --filter '!@heyta/sync-server' build` 与 `cd server && ./node_modules/.bin/tsc` |
| Web 静态产物自洽门禁 | ✅ **通过（5 处本地引用、15 份 manifest 文件、345 个 `--ht-*` 变量全对齐）** | `pnpm check:web-artifact` |
| 全仓类型检查（21 个工作区包） | ✅ **21/21 通过（`EXIT_CODE=0`）** | `pnpm typecheck` |
| 轻量静态门禁全集（130 道） | ✅ **130/130 全部通过（`EXIT_CODE=0`，15.4s）** | `pnpm gate:quick` |
| 设置分节 ID 三向对账 + 7 臂变异自检 | ✅ **左栏 10 组 / 面板 10 个 / 223 份 E2E 源码全绿，7 臂自检全过** | `pnpm check:e2e-settings-ids` |
| 移动端续费入口 5 臂变异自检 | ✅ **5/5 变异臂均被具名用例捕获** | `pnpm check:mobile-renew-shape` |
| `@heyta/web` 全量单测（含新增 `settings-modules-and-smart-lists.spec.tsx`） | ✅ **257 files passed, 1 skipped（2801 tests passed, 12 skipped）** | `pnpm --filter @heyta/web test` |
| `@heyta/domain` 全量单测 | ✅ **73 files / 1493 tests passed** | `pnpm --filter @heyta/domain test` |
| `@heyta/ui` 全量单测 | ✅ **74 files / 1067 tests passed** | `pnpm --filter @heyta/ui test` |
| `@heyta/app-host` 全量单测 | ✅ **175 files / 2746 tests passed** | `pnpm --filter @heyta/app-host test` |
| `@heyta/mobile` 全量单测 | ✅ **117 files / 1421 tests passed** | `pnpm --filter @heyta/mobile test` |
| `@heyta/landing` 全量单测 | ✅ **24 files / 1453 tests passed** | `pnpm --filter @heyta/landing test` |
| `@heyta/desktop` 全量单测 | ✅ **10 files / 83 tests passed** | `pnpm --filter @heyta/desktop test` |
| 其余纯逻辑包（`i18n` / `local-api` / `design-system` / `ai` / `sync-core` / `legal` / `inbound-core` / `storage` / `sync-client` / `widget-core` / `op-log`） | ✅ **全部 100% 通过（共 135 files / 2872 tests passed）** | `pnpm -r test` |
| `server` 单测（沙箱内实跑） | ⚠️ **194 files / 3278 tests passed，1 skipped；仅备份脚本 2 条子用例因沙箱拦截 shell `rm` 未能在沙箱内测清理收尾**（宿主机此前实跑 196/196 全绿） | `cd server && pnpm test` |
| 沙箱外需宿主机补验的 2 处系统调用单测 + Playwright 浏览器套件 | ⏸ **受远程沙箱限制未跑**：`shared-schema` 中 3 条 `git init` 子用例、`node-host` 中 `security create-keychain` 用例、以及 Playwright E2E | `pnpm --filter @heyta/shared-schema test`、`pnpm --filter @heyta/node-host test`、`pnpm check:ai-e2e` |

### 2.2 事实与假设分界

- **事实（已实测）**：
  - 桌面端工作区设备连接正常在线（命令响应 30–200ms）；WunoOS 远程沙箱会拦截读取宿主机 `~/.gitconfig`、`~/.npm-global`、`~/.cache/node/corepack` 及任何 `rm` 删除命令。
  - 当前工作树上的两批未提交改动（设置一级重构线 + 管理后台运营遥测线）已在同一棵树上完成重编译、类型对齐与单测合流，无编译或单测冲突。
  - `docs/adr/0096-team-and-seat-billing-out-of-scope.md` 当前处于 `RM` 状态（索引暂存了旧重命名版本，工作树又有后续修改）。
- **假设（待用户确认）**：
  - 本轮两批工作树改动是作为上线前的同一批提交（或按两条相邻 commit 顺序提交）一并发布到线上，还是只发布其中一条线；且发布目标是先发 Staging 还是直接发 Production。

---

## 3. 当前阻塞与风险

1. **仓库根目录残留 15 处临时缓存文件/目录（需宿主机清理）**：
   - 前序会话在默认 `TMPDIR=$PWD` 下运行 Vite / Node / Playwright / 自检脚本，在仓库根目录留下了 15 个未跟踪项：
     `92VO6XHUFdO0zUbIHflOF/`、`Cepa-p037iYjh2XGSOSXU/`、`RNDIO8j0La5KMM8NTqO37/`、`SZzfZMsobv-x4ZuidvCHg/`、`_6Hkq_8o0Vw228xshhZ63/`、`ai-case-usability-selftest-S8fbXM/`、`coT1SJecNl4WDuvWgZjQy/`、`nSlIpHfDc1rEHBIfLcmMh/`、`node-compile-cache/`、`playwright-transform-cache-501/`、`uABjBRAftS-aX1tzF-w8u/`、`v8-compile-cache-501/`、`wTwU5OOJExM_u887pSR0o/`、`xSk7FnHmVylURbwZzSfWO/`、`xcrun_db`。
   - **风险**：若直接执行 `git add .` 或 `git add -A`，会把这 15 个缓存目录误提交进历史！入库前务必先在宿主机删除它们。
2. **跨线 import 依赖（切勿只提交半棵树）**：
   - `pnpm check:worktree-exceptions` 已检出 8 处已跟踪文件 import 了新增未跟踪文件（`AdminPanel.tsx` → `AdminAuditSection.tsx` / `AnomalySection.tsx`、`main.tsx` → `interaction-telemetry.ts`、`server.ts` / `admin.routes.ts` / `managed-completion.ts` / `api-error.ts` → `ops.routes.ts` / `telemetry/*`），以及新增测试 `apps/web/tests/settings-modules-and-smart-lists.spec.tsx`、`admin-ops-sections.spec.tsx`、`interaction-telemetry.spec.ts`、`packages/app-host/tests/admin-ops-client.spec.ts`、`server/tests/ops-telemetry.routes.spec.ts`、迁移 `server/prisma/migrations/20261212000000_add_ops_telemetry_and_anomalies/` 与 `docs/adr/0095-admin-ops-telemetry-and-anomalies.md`。提交时必须连同对应新增文件一起 `git add`。
3. **部署打包机制与生产授权门禁**：
   - `scripts/deploy-ssh.mjs` 使用 `git archive HEAD` 打包服务端源码，**未提交到 `HEAD` 的工作树改动不会进入部署包**。
   - 数据库迁移严禁直接执行 `prisma migrate deploy`（必须经 `scripts/deploy-ssh.mjs` 或 `server/scripts/migrate-deploy.sh`）。
   - 生产部署必须由用户明确授权后传入 `--apply --yes-production`。

---

## 4. 下一步操作顺序（按序执行）

1. **宿主机清理根目录临时缓存（1 条命令）**：
   ```bash
   rm -rf 92VO6XHUFdO0zUbIHflOF Cepa-p037iYjh2XGSOSXU RNDIO8j0La5KMM8NTqO37 SZzfZMsobv-x4ZuidvCHg _6Hkq_8o0Vw228xshhZ63 ai-case-usability-selftest-S8fbXM coT1SJecNl4WDuvWgZjQy nSlIpHfDc1rEHBIfLcmMh node-compile-cache playwright-transform-cache-501 uABjBRAftS-aX1tzF-w8u v8-compile-cache-501 wTwU5OOJExM_u887pSR0o xSk7FnHmVylURbwZzSfWO xcrun_db
   ```
2. **宿主机补跑沙箱受限的最后一公里校验**：
   ```bash
   pnpm build && pnpm -r test && pnpm check:worktree-exceptions
   ```
3. **同步暂存区并提交到 `HEAD`**：
   - 先同步 `docs/adr/0096-team-and-seat-billing-out-of-scope.md` 的最新工作树改动：`git add docs/adr/0096-team-and-seat-billing-out-of-scope.md`；
   - 确认 `git status --short` 中不再有任何临时缓存目录后，暂存全部业务与文档改动并提交（使 `git status` 干净，确保 `deploy-ssh.mjs` 的 `git archive HEAD` 打入完整代码）。
4. **按用户确认的发布档位执行上线**：
   - **档位 A（仅本地沙箱 / dry-run 预演）**：
     ```bash
     node scripts/deploy-ssh.mjs
     node scripts/deploy-web.mjs
     ```
   - **档位 B（发布至 Staging 预发环境）**：
     ```bash
     node scripts/deploy-ssh.mjs --env staging --apply
     node scripts/deploy-web.mjs --env staging --apply
     ```
   - **档位 C（发布至 Production 正式生产环境 —— 须用户明确拍板）**：
     ```bash
     node scripts/deploy-ssh.mjs --apply --yes-production
     node scripts/deploy-web.mjs --apply --yes-production --env production
     ```

---

## 5. 关键文件与反踩坑提示（防重复进死胡同）

- **本轮新增/核心改动文件**：
  - 设置一级重构：`packages/domain/src/{smart-list,task-filter}.ts`、`packages/i18n/src/locales/{zh-CN,en}.ts`、`apps/web/src/features/shell/{FeatureModulesPanel,SmartListSettingsPanel,EmptyState,view-tabs}.ts*`、`apps/web/src/App.tsx`、`apps/web/src/styles/app/settings-cards-shell.css`、`apps/desktop-windows/Heyta.Windows.Core/SettingsSurface.cs`、`e2e/tests/helpers.ts`、`apps/web/tests/settings-modules-and-smart-lists.spec.tsx`。
  - 门禁与账本同步：`scripts/check-state-tiers.mjs`、`docs/plans/r11-state-tiers-ledger.md`、`packages/ui/tests/notification-model.spec.ts`、`scripts/check-ai-case-usability.mjs`、`scripts/check-tiers.mjs`。
- **WunoOS 远程沙箱执行环境变量（若继续在远程 Brain 会话执行命令）**：
  - 必须带上：`GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 TMPDIR="$PWD/.local/tmp" NPM_CONFIG_USERCONFIG=/dev/null COREPACK_HOME="$PWD/.local/corepack" PATH="$PWD/.local/publishbin:/Users/rocalight/.nvm/versions/node/v22.22.3/bin:$PATH"`。
  - **切勿不设 `TMPDIR` 直接跑 Vite / Vitest / Playwright**：远程沙箱默认 `TMPDIR=$PWD`，会把随机转换缓存目录直接撒在仓库根目录。
  - **切勿把 `~/.gitconfig` 的 `Operation not permitted` 误判为桌面设备离线**：这是远程沙箱的宿主机主目录隔离策略，不是设备断连。
  - **改过 `packages/*` 后跑 Web/Mobile 测试前必须先 build 对应包**：否则消费方读到旧 `dist/` 会制造假红（如 `visibleSmartListKeys` 缺 `'all'`）。
