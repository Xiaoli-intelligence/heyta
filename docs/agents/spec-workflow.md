# 规格驱动开发（SDD）

> 适用：开发任何非平凡功能或改动之前。本文件是 [`AGENTS.md`](../../AGENTS.md) §4 规则地图的一员。

## 一句话

先把「做什么、为什么、怎样算完成」写成**可测、可版本控制**的 spec，再 plan、tasks、实现、归档；spec 是唯一真源，用来规划、拆任务、验收，也让新会话或另一个 agent 靠它恢复上下文。

## 何时用 / 何时跳过

| 规模 | 做法 |
|---|---|
| 单行 typo、改变量名、纯问答、已明确的一段式重构 | 跳过 |
| 单文件、需求清晰、约半天内 | 轻量模式：一段 spec（改什么 / 验收 / 不做） |
| 跨文件 / 跨会话 / 多 agent / 高风险 / 需求模糊 | 完整五阶段 |

## 五阶段与产物落点

| 阶段 | 产物 | 位置 | 出门条件 |
|---|---|---|---|
| 1 Specify（规格） | `spec.md` | `docs/specs/<feature>/spec.md` | 人批准 spec |
| 2 Plan（方案） | `plan.md` | `docs/specs/<feature>/plan.md`；需要长期留存的决策另写 `docs/adr/NNNN-*.md` | 人批准 plan |
| 3 Tasks（任务） | `tasks.md` | `docs/specs/<feature>/tasks.md` | 人批准 tasks |
| 4 Implement（实现） | 代码 + 测试 | 仓库对应包 | 每片薄切片先验证再下一片 |
| 5 Sync/Archive（归档） | 归档 | 当前行为并入 `docs/plans/`，决策并入 `docs/adr/`，目录移入 `docs/specs/archive/<feature>/` 或随提交删除（git 留历史） | 真源与代码一致 |

## 硬规则

1. spec 只写 what / why + 可测验收；技术栈、架构、选库放 plan，别混。
2. 验收必须可测：用 GIVEN/WHEN/THEN 或 EARS（「当 <条件>，系统应 <行为>」）；禁止「运行正常」「体验好」这类空话。
3. 一个 spec 一个目标；「顺便也…」另开 spec。
4. 增量变更标 ADDED / MODIFIED / REMOVED，写清现在有什么、之后有什么。
5. 写任何代码之前必须过 spec → plan → tasks 三道人工审查门。
6. 做完归档：当前行为并入 `docs/plans/`、决策并入 `docs/adr/`，spec 目录不留在工作区当第二真源。

## 与既有资产的关系

- 阶段 2/3 的细化用 `writing-plans` skill；阶段 4 的分批执行与审查点用 `executing-plans` skill。
- 文档分层仍按 [`docs/README.md`](../README.md)：`docs/specs/` 是开工前的合同，不是产品文档成品；完成后的结论落到 `plans/` 与 `adr/`。
- 碰不可逆层（`packages/shared-schema/`、HTTP 线协议、数据库迁移）时，仍先读 / 写相关 ADR（见 [`AGENTS.md`](../../AGENTS.md) §3 与 [`workflow-rules.md`](workflow-rules.md) 第 1 条）。
- spec / plan / tasks 三份模板见 `spec-driven-development` skill 的 `references/templates.md`；本仓落点见 [`docs/specs/README.md`](../specs/README.md)。

## 反模式（命中即返工）

- 需求模糊就开工；多目标塞进一个 spec；把实现细节写进 spec；验收不可测；跳过审查门；写完就扔不回写。
