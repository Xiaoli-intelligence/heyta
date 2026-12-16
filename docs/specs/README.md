# docs/specs —— 规格合同（SDD 阶段 1–3）

> 本目录是规格驱动开发的**开工前合同区**，不是产品文档成品。完成后的结论按 [`docs/README.md`](../README.md) 分层落到 `plans/` 与 `adr/`。

## 什么时候来

任何非平凡功能或改动，先在这里写 spec，人批准后再 plan、tasks、实现。规则见 [`docs/agents/spec-workflow.md`](../agents/spec-workflow.md)。小改动按轻量模式一段 spec 即可，或直接跳过。

## 目录与命名

`docs/specs/<feature>/spec.md`、`plan.md`、`tasks.md`。feature 用 kebab-case，一个 feature 一个目录。

## 状态行

每份 spec 开头写一行：

`> 状态：**草稿** | **已批准** | **实现中** | **已归档**`

## 模板

spec / plan / tasks 三份模板与轻量模式见 `spec-driven-development` skill 的 `references/templates.md`。

## 归档

完成后把当前行为并入 `docs/plans/`、决策并入 `docs/adr/`，目录移入 `docs/specs/archive/<feature>/` 或随提交删除（git 留历史）；不在工作区留第二真源。
