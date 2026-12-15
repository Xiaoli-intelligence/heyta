# R13b · 主题与排版

按 [ADR-0085](../adr/0085-appearance-is-device-local-and-never-an-op.md) 在当前设备保存外观。修改外观不会产生同步操作。

## 1. 设置与管理

Web 在「设置 → 个性化」中调整，移动端在「外观」中调整。选择表面配色、强调色、字体、字号、行距、任务行密度和控件圆角后，界面立即更新。Web 选择「本机字体」后可输入已安装的字体名称，未命中时沿用默认字体。移动端的细项收在「自定义外观」下。明暗模式独立设置，切换方案时保留当前设备的跟随系统偏好。

选择「保存为主题」并命名。选中已保存的主题后，可撤销调整、更新原主题，或输入新名称另存一份。更新时修改名称即可重命名。删除需要二次确认，当前样式继续生效。恢复默认外观保留已保存的主题。

## 2. 维护与验证

- 表面色取自 [tokens.css](../../packages/design-system/src/tokens.css)。扩充预设时同时添加亮暗选择器、[生成清单](../../packages/design-system/src/generate.ts) 和中英文词条，运行 `pnpm --filter @heyta/design-system generate`。Web 与原生端共用生成的预设列表。
- [外观模型](../../packages/design-system/src/appearance.ts) 解析保存的快照并校验输入。自选强调色接受六位十六进制色值，按当前表面调整明度。危险、成功等状态色保留语义。组件形状不改变头像、触控目标和图标。任务行密度只影响普通列表，看板与日历沿用各自规格。
- [排版规则](../../design-system/heyta/MASTER.md#4-排版) 适用于 CSS 与共享组件。设备字体的可用字形取决于本机，应用不下载额外字体。
- Web 使用[外观键](../reference/client-persistence-keys.md)，移动端在设备偏好库使用 `theme.appearance` 和 `theme.scheme`。存储失败时界面提示仅本次生效。
- 运行 `pnpm --filter @heyta/design-system test` 和 `pnpm --filter @heyta/web exec vitest run tests/appearance.spec.ts tests/accent.spec.ts tests/theme-prefs.spec.tsx tests/theme-boot-no-persist.spec.tsx`。

## 3. 初版判据与当时读数

| # | 判据 | 怎么才会红 | 现量 |
|---|---|---|---|
| 1 | **零 op**：切明暗 / 换预设 ⇒ op-log 与实体条数不变 | 把外观写入改成 `dispatch(op)` ⇒ `theme-prefs.spec.tsx` 红 | ✅ 5 passed |
| 2 | **逐预设 × 逐明暗的真实对比度** | 把 `mist` 的 `background` 写成 `slate-200` ⇒ 三级文字降到 **3.86:1** ⇒ `tokens.spec.ts` 红 | ✅ 135 passed（实测踩过一次，见 §4） |
| 3 | 预设**不动语义色** | 在预设块里写 `--ht-color-primary` ⇒ `tokens.spec.ts` 的"primary 同值"红 | ✅ |
| 4 | 每个预设**都有暗版**，且亮暗表面不同值 | 删掉暗版块 ⇒ "亮暗同值"那条红 | ✅ |
| 5 | `default` = **删属性**，基准一个像素不变 | 把 `applyThemePreset('default')` 改成写 `"default"` ⇒ `theme-prefs.spec.tsx` 红 | ✅ |
| 6 | 「跟随系统」= **删键** | 改成存 `'system'` ⇒ `theme-prefs.spec.tsx` 的"删键"那条红 | ✅ |
| 7 | 新键按 **A 档**登记 | 不登记 `heyta.themePreset` ⇒ `check:persistence-keys` 断言 A 红 | ✅（源码 22 / 表 22） |

---

## 4. 落地时踩到的两件事（都记在这里，免得下一个人重踩）

1. **`mist` 第一版把三级文字压到 3.86:1。** 我把 `background` 设成 `slate-200`、`surface` 设成 `slate-100`，
   "看起来只深了一点点"，而浅灰字 `foreground-subtle` 恰好从 4.87 掉到 4.34 / 3.86 —— 跨过 4.5 的就是那一档。
   **修法不是调字色，是收表面**：现在 surface 用白、background 与它同值，青只留在**边框**上
   （边框不承担文字对比度）。这条也说明"表面色系"这种设计必须先算再选，不能凭眼睛。
2. **`extractVars(css, theme)` 不认预设块。** 预设块与 `[data-theme='dark']` 同特异性、靠文件顺序取胜，
   所以要验证"暖纸的暗版仍可读"，必须把三层（基准 → 明暗 → 预设）按真实层叠顺序合起来算。
   新增 `extractPresetVars(css, preset, theme)` 做这件事 —— 不要用两个 Map 分别看，那样看不到顺序问题。

---
