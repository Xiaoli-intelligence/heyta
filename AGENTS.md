# heyta

版本与迁移规则遵循[跨项目版本规范](../_shared/docs/standards/versioning.md)。根 `package.json` 为产品版号真源，沿用 `check:app-version`、`check:app-version-server` 和 `check:version-declarations`。现有壳版本与产品版本的兼容过渡须单独验证，不为形式统一降低已分发版本。

先看用户价值。云端托管、默认公开与明文是产品默认形态，自托管可选。禁止要求每个消费者自备模型或 Key。产品默认值不授予处理真实数据或发布的权限。改界面以排版和交互表达，禁冗余说明。

## 1. 这个项目是什么

heyta 是一个**本地优先**的任务管理应用，目标是做一个功能上对标滴答清单、但可以自建/自托管的替代品。

- **本地优先**：数据先落本地，云端只是同步通道，**不是事实源**。
- **端到端加密是可选能力，不是默认值**：默认 `readable`（服务端可读，我们因此能帮用户找回），
  用户在设置里显式开启后服务端才只经手密文。🔴 **不要写"服务端从设计上就看不到明文"** ——
  那是 [ADR-0081](docs/adr/0081-encryption-is-opt-in-not-default.md) 已推翻的说法（见 §0.1）。
- **同步模型**：op-log（事件溯源），**不是 CRDT**。向量时钟判并发，LWW 加 `clientId` 确定性打破平局。

详细约定按模块查阅 [项目规则](docs/agents/)。

修改前按模块查阅[目录与规则编号](AGENT-MAP.md)和对应规则。跨端同步验证本地、回放与远端，界面验收须看当前构建截图。

## 3. 不可逆层与铁律

**这几条违反即打回。完整版在 [`docs/agents/hard-constraints.md`](docs/agents/hard-constraints.md)。**

| 铁律 | 一句话 | 细则 |
|---|---|---|
| **可维护性门槛** | 引入第三方组件前**必须确认它在 2021 年之后仍在更新**，否则排除，无论许可多宽松 | §3.1 |
| **许可证** | 禁 AGPL/GPL/LGPL/BUSL/FSL/Elastic/SSPL/CC-BY-NC；**无 LICENSE = 一行都不能用**；**白名单外默认失败** | §3.2 |
| **schema 与持久化字段** | **默认不 bump `CURRENT_SCHEMA_VERSION`**；新字段一律写成**可选**（`?`）+ 运行时默认值 —— **必填字段会在 hydration 时炸，而 TS 与构建都不会告诉你** | §3.3 |
| **op-log 纪律** | 一个用户意图 = 一个 op；**被回放/来自远端的 op 不得再触发副作用**；**op-log 是唯一写入口** | §3.4 |
| **宿主外壳边界** | `apps/*` 不许有任何一行决定「业务上该怎么做」 | §3.5 |
| **迁移纪律** | **不可逆层**。🔴 **不要用 `prisma migrate deploy` 直接部署** —— 必须 `cd server && sh scripts/migrate-deploy.sh`；**永不修改已应用的迁移**（`migrate deploy` 不会发现，它照样退出 0） | [`db-migrations.md`](docs/agents/db-migrations.md) |
| **设计系统** | 组件**禁止裸值**（裸 hex/px/ms/z-index）；用**语义名**不用外观名；要新变量**先加 token** | [`design-system.md`](docs/agents/design-system.md) |

### 🔴 不要擅自做的事

- 不引入新的第三方依赖，除非先过了可维护性 + 许可证两道门并完成登记
- 不 bump `CURRENT_SCHEMA_VERSION`
- 不改已接受的 ADR 的结论（要变更就新写一份）
- 不修改 `AGENTS.md` / `CONTRIBUTING.md` 的**规则**部分，除非用户在当前任务里明确要求
- 不在 `CURRENT_SCHEMA_VERSION` / 线协议 / 迁移上做"顺手改一下"
- 🔴 **严禁在 Android 真机执行 `adb uninstall`**（会把它变成"首次安装未知来源"，ColorOS 弹安全验证/要密码）。真机安装一律 `adb install -r` 原地更新同一固定签名。详见 [`environment-traps.md` #689](docs/reference/environment-traps.md) 与 [`multi-end-build.md`](docs/agents/multi-end-build.md)「Android release 签名固定」。

> **本仓不适用「申请单」规则。** 产品负责人 2026-11-14：
> 「申请单这个东西只是专项弄的……只需要在创业OS当中适用，不需要在这里适用。
> 对于非常非常完整的产品，才需要这个申请单。」
>
> 所以本仓加界面元素时**不必先写申请单等过目**，但仍要守两句：
> ① **能改就不要新增** —— 先问现有面板上有没有位置（`entry-layers.md` 的六条放置规则照用）；
> ② 新增了路由/菜单/tab 时，**在提交信息里写清为什么现有位置放不进去**。
> 判据：`pnpm check:surface-budget` 仍会量入口预算，超预算照样红。

---

## 6. 工作流（入口）

**26 条工作流纪律的全文在 [`docs/agents/workflow-rules.md`](docs/agents/workflow-rules.md)。**
最常被违反的四条先列在这里：

1. **改代码前先读相关的 ADR 与计划**：决策不可逆层（`packages/shared-schema`、线协议、迁移）时尤其。
2. **测试要能失败**：新增门禁/校验时，先确认它在违规输入下真的会红。**不能失败的检查没有价值。**
3. **不要为了让测试变绿而改测试**。如果是数据/模型的问题，改模型。
4. **过程经验写回原入口**：可复用约束融入 `docs/agents/` 对应规则；具体事故追加到
   [环境陷阱](docs/reference/environment-traps.md)；实现状态写回原计划与 ADR。

非平凡功能或改动开工前，按 [`spec-workflow.md`](docs/agents/spec-workflow.md) 先写可测规格：
spec → plan → tasks 三道审查门，落点 `docs/specs/<feature>/`，做完归档进 `plans/` 与 `adr/`。

---
