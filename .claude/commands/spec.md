---
description: 写一份可测试的规格再写代码（spec-driven-development 阶段 1）
---
# /spec — 先写规格再写代码

按 `spec-driven-development` skill 执行「阶段 1：Specify」。

1. 先读 `docs/specs/`、相关代码、`AGENTS.md`、`docs/README.md`，不要凭空补全。
2. 在 `docs/specs/<feature>/spec.md` 写规格，含：Goal（一句话）、Boundaries（in/out）、Interfaces（API/DB/UI）、验收标准（GIVEN/WHEN/THEN 或 EARS，可测）、Edge cases、Non-goals；增量变更标 ADDED / MODIFIED / REMOVED。
3. 一个 spec 一个目标；旁支需求另开 spec。
4. 写完**停下**，等批准后再进入 plan（可用 `writing-plans` 或 `/plan`）。
5. 小改动（typo / 改名 / 已明确的一段式重构）可跳过，并说明理由。
