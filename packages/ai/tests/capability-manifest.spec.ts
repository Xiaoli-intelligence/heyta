/**
 * W9 · 产品级 AI 能力清单：必须**跟着上游走**，不能是一份抄件
 * ==========================================================
 *
 * 判据出处：[ADR-0045](../../../docs/adr/0045-conversational-assistant-split-authorization-from-catalog.md)
 * §2.6 纪律一（清单只能从工具目录与 `EntityModelMap` 生成，禁止手写）与
 * §2.7（分母口径**钉死**：10 个已物化实体里剔掉 2 个落库载体 ⇒ **8**；
 * 四象限 / 今天 / 日历 / 搜索**不是实体**，不进分母）。
 *
 * ## 为什么这里几乎不写"数字等于几"的断言
 *
 * 把上游抄一遍当期望值（"清单里应该有 6 个工具"）**证明不了生成在跟随上游** ——
 * 它只证明抄的时候抄对了。所以判据分三类：
 *
 *   1. **对账**：产物里每个工具的名字与读写，与上游目录**双向**互相（漏一条红、
 *      多一条红、读写标反红）；分母 = `MODELED_ENTITY_TYPES` − 登记过的剔除项。
 *   2. **结构**：分母的每个成员都必须真的在 `MODELED_ENTITY_TYPES` 里 ——
 *      这一条才是"顺手把视图加进分母"的挡箭牌。
 *   3. **fixture**：往输入里注入一个新工具，产物里必须出现它；判不出实体的工具、
 *      归到没模型实体的工具、进了分母的视图名 —— 三种都必须让生成**当场失败**。
 *
 * 只有"现状基线 N/8"那一条是**故意钉住今天的事实**：W10 扩目录时它会红，
 * 而那正是要求的动作 —— 重新判断一次，而不是让它悄悄跟着变。
 *
 * ## 关于"从测试里 import 一个 Node 脚本"
 *
 * 生成器是 `.mjs`（Node 门禁脚本），不是包内模块，`packages/ai` 也不依赖 `scripts/`。
 * 用 `import(new URL(...))`：变量说明符 TS 不去解析，vitest 按真实 ESM 加载，
 * 于是测试拿到的是**同一条被 `pnpm check` 执行的实现**，而不是测试里另写的一份逻辑。
 *
 * ## dist 依赖
 *
 * 生成器读构建产物（`packages/{local-api,domain,shared-schema}/dist`）。
 * 缺产物时 `--check` 那条判据**响亮失败**并说明怎么补，不 `skip` ——
 * 一条在没构建时永远绿的判据等于把这条纪律取消（AGENTS §8.3）。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { AI_CAPABILITY_MANIFEST, AI_CAPABILITY_TEXT } from '../src/capability-manifest.generated.js';

// ⚠️ 用 `resolve` 而不是 `join`：`HERE` 带尾斜杠，`join(HERE,'..','..')` 会先吃掉
// 那个空段，少爬一级目录。仓库根在 `packages/ai/tests` **往上三级**。
const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const SCRIPT = join(REPO, 'scripts/gen-ai-capability-manifest.mjs');
const ARTIFACT = join(REPO, 'packages/ai/src/capability-manifest.generated.ts');

/** 生成器脚本的形状（只用得到的这几项；见文件头为什么用动态导入）。 */
interface GeneratorModule {
  CapabilityManifestError: new (problems: unknown) => Error;
  DENOMINATOR_EXCLUSIONS: readonly { entityType: string; reason: string }[];
  NON_ENTITY_VIEWS: readonly string[];
  SYSTEM_ENTITY_TYPES: readonly string[];
  TOOL_ENTITY_OVERRIDES: Readonly<Record<string, string>>;
  attributeToolByName: (name: string) => { entityType: string | null; how: string | null };
  buildCapabilityManifest: (input: unknown) => FixtureManifest;
  renderModelText: (manifest: unknown) => string;
  readUpstream: () => Promise<Upstream>;
}

interface Upstream {
  protocolEntityTypes: readonly string[];
  modeledEntityTypes: readonly string[];
  tools: readonly {
    name: string;
    kind: string;
    schemaRecorded: boolean;
    args: readonly { name: string; type: string; required: boolean }[];
  }[];
}

interface FixtureManifest {
  coverage: { covered: number; denominator: number; ratio: string };
  userOperableEntityTypes: readonly string[];
  entityTypesWithoutTools: readonly string[];
  entities: readonly {
    entityType: string;
    materialized: boolean;
    countsTowardCoverage: boolean;
    coverage: 'read-write' | 'read-only' | 'write-only' | 'none';
    readToolNames: readonly string[];
    writeToolNames: readonly string[];
  }[];
  tools: readonly {
    name: string;
    kind: string;
    entityType: string;
    schemaRecorded: boolean;
    args: readonly { name: string; type: string; required: boolean }[];
  }[];
}

// 产物里的字面量联合类型对断言不友好（`toContain('TASK_REPEAT_CFG')` 会因为
// 它**不是**已物化类型而编译不过 —— 而那正是这条断言要问的事）。
// 所以按**数据**放宽一次，比较全部走 string。
const manifest = AI_CAPABILITY_MANIFEST as unknown as {
  manifestVersion: number;
  policy: { refusalMustSeparate: string; source: string };
  coverage: { covered: number; denominator: number; ratio: string };
  userOperableEntityTypes: readonly string[];
  modelledEntityTypes: readonly string[];
  excludedFromDenominator: readonly { entityType: string; reason: string }[];
  entityTypesWithoutTools: readonly string[];
  entities: readonly {
    entityType: string;
    materialized: boolean;
    countsTowardCoverage: boolean;
    coverage: string;
    readToolNames: readonly string[];
    writeToolNames: readonly string[];
  }[];
  tools: readonly {
    name: string;
    kind: string;
    entityType: string;
    description: string;
    schemaRecorded: boolean;
    args: readonly { name: string; type: string; required: boolean }[];
  }[];
  protocolTypesWithoutModel: readonly string[];
  systemEntityTypes: readonly string[];
  nonEntityViews: readonly string[];
};

function loadGenerator(): Promise<GeneratorModule> {
  return import(new URL('../../../scripts/gen-ai-capability-manifest.mjs', import.meta.url).href) as Promise<GeneratorModule>;
}

/** 上游目录的**现值**，从真源取，不从产物取（从产物取就是自我循环论证）。 */
async function upstreamDirectory(): Promise<Upstream> {
  return (await loadGenerator()).readUpstream();
}

/** fixture：一份够小的上游输入，用来证明"清单跟着输入走"。 */
function fixtureInput(
  overrides: Partial<{
    protocolEntityTypes: string[];
    modeledEntityTypes: string[];
    tools: unknown[];
  }> = {},
) {
  return {
    protocolEntityTypes:
      overrides.protocolEntityTypes ??
      [
        'TASK',
        'PROJECT',
        'REMINDER',
        'AI_FEEDBACK',
        'PREFERENCE_CORRECTION',
        'TASK_REPEAT_CFG',
        // 🔴 与下面 `modeledEntityTypes` 里的同一项**成对**出现：生成器会交叉核对
        // 两端实体清单，只补一边就是"`EntityModelMap` 与 `ENTITY_TYPES` 不一致"的红色形状。
        'ASSISTANT_TURN',
        'GLOBAL_CONFIG',
        'MIGRATION',
        'RECOVERY',
        'ALL',
      ],
    modeledEntityTypes:
      overrides.modeledEntityTypes ??
      [
        'TASK',
        'PROJECT',
        'REMINDER',
        'AI_FEEDBACK',
        'PREFERENCE_CORRECTION',
        // 🔴 剔除表里每一项都必须**真的在** `EntityModelMap` 里（生成器 :407 那条），
        // 所以这张小 fixture 跟着剔除表一起长。`ASSISTANT_TURN` 是 ADR-0045 D-4 (ii)
        // 的跨设备会话实体 —— 漏了它，四条注入用例全部撞在"剔除项已消失"上，
        // 症状和"口径被重新拍了"一模一样（那就是这条判据存在的意义）。
        'ASSISTANT_TURN',
      ],
    // 🔴 `TOOL_ENTITY_OVERRIDES` 里的每个 key 都必须是目录里真实存在的工具，否则
    // `buildCapabilityManifest` 会报"override 残留"。fixture 是精简工具集，
    // 天然不含 override 点名的工具，所以这里必须把它补进来 —— 否则每条注入用例
    // 都撞在"override 里还留着 toggle_checklist_item"上，症状和真实的目录漂移一模一样。
    // 这是**补齐 fixture 的输入**，不是删 override，也没放宽生成器的校验。
    tools: ensureOverrideTools(
      overrides.tools ?? [
        { name: 'list_tasks', kind: 'read', description: '列出任务。', schemaRecorded: true, args: [] },
        { name: 'create_task', kind: 'write', description: '新建任务。', schemaRecorded: true, args: [] },
      ],
    ),
  };
}

/**
 * 把 `TOOL_ENTITY_OVERRIDES` 里点名、但 fixture 工具集没带上的工具补进去。
 * 生成器要求 override 的每个 key 都真实存在于目录（否则报"override 残留"）；
 * fixture 是精简集，必须显式满足这条。只补缺失项，不覆盖调用方已经提供的工具。
 */
function ensureOverrideTools(tools: readonly unknown[]): unknown[] {
  const present = new Set(
    tools
      .map((tool) => (tool as { name?: unknown } | null)?.name)
      .filter((name): name is string => typeof name === 'string'),
  );
  // 与生成器的 `TOOL_ENTITY_OVERRIDES` 对齐：每个 key 都是名字启发式判不出、
  // 但目录里确实存在的工具。`toggle_checklist_item` / `set_checklist_item_reminder` 操作任务子项 → TASK。
  const overrideTools: Record<string, { kind: 'read' | 'write'; description: string }> = {
    toggle_checklist_item: { kind: 'write', description: '勾选/取消勾选一个任务子项。' },
    set_checklist_item_reminder: {
      kind: 'write',
      description: '给任务里某一条结构化子项（检查项）单独设 / 清一个提醒时刻。',
    },
  };
  const additions = Object.entries(overrideTools)
    .filter(([name]) => !present.has(name))
    .map(([name, meta]) => ({
      name,
      kind: meta.kind,
      description: meta.description,
      schemaRecorded: true,
      args: [],
    }));
  return [...tools, ...additions];
}

function readScriptStderr(): string {
  try {
    execFileSync(process.execPath, [SCRIPT, '--check'], {
      cwd: REPO,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return '';
  } catch (error) {
    return String((error as { stderr?: string }).stderr ?? '');
  }
}

// ─────────────────────────────────────────────────────────────────────────
// 1. 产物 == 上游（这条就是 `--check` 门禁本身）
// ─────────────────────────────────────────────────────────────────────────

describe('产物是生成物：与上游逐字节一致', () => {
  it('`--check` 退出码 0 且 stderr 为空 —— 改了工具目录/实体清单而没重新生成，这里就红', () => {
    // 变异实测：手改产物一个字节 ⇒ 本条红，stderr 打印首个差异行与两侧内容。
    const stdout = execFileSync(process.execPath, [SCRIPT, '--check'], {
      cwd: REPO,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(stdout).toContain('与上游一致');
    expect(readScriptStderr()).toBe('');
  });

  it('上游读出来是**空的**必须失败 —— 探针够不着 ≠ 一切正常', async () => {
    const gen = await loadGenerator();
    expect(() =>
      gen.buildCapabilityManifest({ protocolEntityTypes: [], modeledEntityTypes: [], tools: [] }),
    ).toThrowError(/读出来是空的/);
  });

  it('重复的工具名 / 不是 read|write 的 kind 都会让生成失败', async () => {
    const gen = await loadGenerator();
    expect(() =>
      gen.buildCapabilityManifest(
        fixtureInput({
          tools: [
            { name: 'list_tasks', kind: 'read', description: '', schemaRecorded: true, args: [] },
            { name: 'list_tasks', kind: 'write', description: '', schemaRecorded: true, args: [] },
          ],
        }),
      ),
    ).toThrowError(/工具名重复/);

    expect(() =>
      gen.buildCapabilityManifest(
        fixtureInput({
          tools: [
            { name: 'list_tasks', kind: 'maybe', description: '', schemaRecorded: true, args: [] },
            { name: 'create_task', kind: 'write', description: '', schemaRecorded: true, args: [] },
          ],
        }),
      ),
    ).toThrowError(/kind 是/);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// 2. 工具：逐条互相、读写一致、字段搬自模型真会收到的那份投影
// ─────────────────────────────────────────────────────────────────────────

describe('每一个工具都在清单里，且 kind 与目录一致', () => {
  it('产物里的工具集合与上游目录**双向**相等（少一条红、多一条红）', async () => {
    const upstream = await upstreamDirectory();
    const names = upstream.tools.map((t) => t.name);
    const inArtifact = manifest.tools.map((t) => t.name);
    expect([...inArtifact].sort()).toEqual([...names].sort());
  });

  it('每个工具的 kind 与目录逐字相同（读写标反 = 模型会说错"我能不能改"）', async () => {
    const upstream = await upstreamDirectory();
    const expected = new Map(upstream.tools.map((t) => [t.name, t.kind]));
    expect(manifest.tools.length).toBe(expected.size);
    for (const tool of manifest.tools) {
      expect(expected.has(tool.name), `清单里多了一个目录没有的工具 ${tool.name}`).toBe(true);
      expect(tool.kind, `${tool.name} 的读写属性与目录不一致`).toBe(expected.get(tool.name));
    }
  });

  it('每个工具都归到了一个**已物化**实体，且实体条目与工具条目互相对账', async () => {
    const upstream = await upstreamDirectory();
    const modeled = new Set(upstream.modeledEntityTypes);
    for (const tool of manifest.tools) {
      expect(modeled.has(tool.entityType), `${tool.name} 归到 ${tool.entityType}，但它没有领域模型`).toBe(true);
    }
    for (const entity of manifest.entities) {
      const own = manifest.tools.filter((t) => t.entityType === entity.entityType);
      expect([...entity.readToolNames].sort()).toEqual(
        own.filter((t) => t.kind === 'read').map((t) => t.name).sort(),
      );
      expect([...entity.writeToolNames].sort()).toEqual(
        own.filter((t) => t.kind === 'write').map((t) => t.name).sort(),
      );
      // coverage 必须由读/写两组推出来，不是第三份手写的口径
      const expectedCoverage =
        entity.readToolNames.length > 0 && entity.writeToolNames.length > 0
          ? 'read-write'
          : entity.readToolNames.length > 0
            ? 'read-only'
            : entity.writeToolNames.length > 0
              ? 'write-only'
              : 'none';
      expect(entity.coverage).toBe(expectedCoverage);
    }
  });

  it('参数字段搬的是**模型真会收到的那份投影**（含必填标记）', async () => {
    const upstream = await upstreamDirectory();
    for (const tool of manifest.tools) {
      const source = upstream.tools.find((t) => t.name === tool.name);
      expect(source, `${tool.name} 不在上游目录`).toBeTruthy();
      expect(tool.args.map((a) => a.name)).toEqual(source!.args.map((a) => a.name));
      expect(tool.args.filter((a) => a.required).map((a) => a.name)).toEqual(
        source!.args.filter((a) => a.required).map((a) => a.name),
      );
      expect(tool.schemaRecorded).toBe(source!.schemaRecorded);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// 3. 分母口径（ADR-0045 §2.7 钉的是**规则**：视图与两个落库载体不进分母。
//    具体数字随实体清单走：批次二 W2 物化 `EVENT` 之后分母从 8 变 9。
//    ⚠️ ADR-0045 正文里那句"分母是 8 / 现状基线 2/8"是**当时**的读数，
//    它不是结论（结论是那条规则），所以不去改已接受的 ADR，只在这里写明口径。）
// ─────────────────────────────────────────────────────────────────────────

describe('分母恰好 16（W2 EVENT、COMMENT、ATTACHMENT、ADR-0091 SECTION、ADR-0092 FILTER、ADR-0093 TASK_TEMPLATE 之后），且逐条点名', () => {
  it('分母成员逐条点名（多一个少一个都红 —— 这条挡住"顺手把视图加进分母"）', async () => {
    const [gen, upstream] = [await loadGenerator(), await upstreamDirectory()];
    const excludedNames = gen.DENOMINATOR_EXCLUSIONS.map((e) => e.entityType);
    const expected = upstream.modeledEntityTypes.filter(
      (t) => !excludedNames.includes(t) && !gen.NON_ENTITY_VIEWS.includes(t),
    );
    expect([...manifest.userOperableEntityTypes]).toEqual(expected);
    // 2026-10-17 由 9 改成 10：`COMMENT`（共享清单的任务评论，ADR-0062 于 2026-10-08 进
    // `EntityModelMap`）进了分母。**这是已登记的产品决定，不是漂移**：缺口走唯一豁免通道
    // `ENTITY_COVERAGE_DEBT` 登记为 `COMMENT = AI-COV-8`（`scripts/check-ai-coverage.mjs:932`，
    // 台账 `docs/plans/ai-event-tool-contract.md` §5.1），理由写在登记里 ——
    // 评论的可读性依赖 share 域上下文（成员身份 + 清单密钥解密后的任务视图），
    // 单做目录工具会造出一个 AI 碰不到的假功能。
    // ⚠️ 2026-11 第四次搬：分母 10 → 11。`ATTACHMENT` 随 ADR-0083（任务附件）进了
    // `EntityModelMap`，而它此刻**没有**读写工具 —— 缺口按 `AI-COV-9` 登记在
    // `scripts/check-ai-coverage.mjs` 的 `ENTITY_COVERAGE_DEBT` 里，理由写在登记处：
    // 附件的字节只能由用户手里的文件产生，而那条通道刻意拒绝"先建实体后补字节"
    // （会留下点不开的附件），所以写工具在这一刀里做不出正确的形状。
    // ⇒ 与 `COMMENT`（AI-COV-8）同形：**登记缺口**，不是放假工具。
    // ⚠️ 2026-11 第五次搬：分母 11 → 13（两件事一起发生）：
    // ① `CALENDAR_EVENT`（ADR-0089 外部日历只读镜像）进 `EntityModelMap`，无写动作，
    //    缺口按 `AI-COV-9` 登记在 `ENTITY_COVERAGE_DEBT`；
    // ② `SECTION`（ADR-0091 清单内分组）进 `EntityModelMap` 且**同批补齐读+写工具**
    //    （`list_sections` / `create_section` / `rename_section` / `reorder_section` /
    //    `set_task_section` / `delete_section`），是"实体与它的 AI 工具同批落地"的正面形状。
    // 于是分母 = 11 + 2 = 13；覆盖面 12/13，唯一缺口 `CALENDAR_EVENT`（AI-COV-9）。
    // ⚠️ 2026-11 第六次搬：分母 → 16。`TASK_TEMPLATE`（ADR-0093 任务模板）进
    //    `EntityModelMap`，本批只落"保存任务为模板 / 从模板建任务"两条手势与动作层，
    //    AI 读写工具随后续一刀补 ⇒ 缺口按 `AI-COV-10` 登记在 `ENTITY_COVERAGE_DEBT`。
    //    （`USER_MEMORY` 先前的 1 条读写工具也在本基线里 —— 见下方 `withTools` 名单。）
    expect(manifest.userOperableEntityTypes.length).toBe(16);
    expect(manifest.coverage.denominator).toBe(16);
    // 🔴 W10 **之前**这里是 `toContain('EVENT')` —— 清单的职责就是把"实体有了、
    // 工具还没接"这件事显形。W10 做完之后它必须**不再**出现（这条改向就是那件事
    // 做完了的机器化证据；反向漏做 ⇒ 这条与上面 3/9 那条一起红）。
    expect(manifest.entityTypesWithoutTools).not.toContain('EVENT');
    // 🔴 `SECTION` 同批补了读写工具 ⇒ **不许**出现在"有实体没工具"里。
    expect(manifest.entityTypesWithoutTools).not.toContain('SECTION');
    // 现在被点名的只能是登记过的那两格：`CALENDAR_EVENT`（AI-COV-9）与
    // `TASK_TEMPLATE`（AI-COV-10，均无写动作/工具未接）。
    expect([...manifest.entityTypesWithoutTools].sort()).toEqual([
      'CALENDAR_EVENT',
      'TASK_TEMPLATE',
    ]);
  });

  it('分母的每个成员都**必须**在 `MODELED_ENTITY_TYPES` 里 —— 视图不是实体', async () => {
    const upstream = await upstreamDirectory();
    const modeled = new Set(upstream.modeledEntityTypes);
    const strays = manifest.userOperableEntityTypes.filter((t) => !modeled.has(t));
    expect(strays, `这些名字进了分母但没有领域模型（视图不建实体）：${strays.join(', ')}`).toEqual([]);
  });

  it('剔除项只有登记过的两个落库载体，且它们**确实**是已物化实体、都写明了理由', async () => {
    const [gen, upstream] = [await loadGenerator(), await upstreamDirectory()];
    const excluded = upstream.modeledEntityTypes.filter(
      (t) => !manifest.userOperableEntityTypes.includes(t),
    );
    expect([...excluded].sort()).toEqual([...gen.DENOMINATOR_EXCLUSIONS.map((e) => e.entityType)].sort());
    for (const exclusion of manifest.excludedFromDenominator) {
      expect(upstream.modeledEntityTypes).toContain(exclusion.entityType);
      // 每条剔除都必须**写明理由** —— 空理由就是"随手排除"
      expect(exclusion.reason.length).toBeGreaterThan(6);
    }
  });

  it('`TASK_REPEAT_CFG` 算"动作"：不进分母、不进"有实体没工具"那句（§2.7 易混点之二）', () => {
    expect(manifest.userOperableEntityTypes).not.toContain('TASK_REPEAT_CFG');
    expect(manifest.entityTypesWithoutTools).not.toContain('TASK_REPEAT_CFG');
    expect(manifest.protocolTypesWithoutModel).toContain('TASK_REPEAT_CFG');
  });

  it('四象限 / 今天 / 日历 / 搜索只以"视图"身份出现，且都不是实体类型（§2.7 易混点之一）', async () => {
    const [gen, upstream] = [await loadGenerator(), await upstreamDirectory()];
    for (const view of gen.NON_ENTITY_VIEWS) {
      expect(
        upstream.protocolEntityTypes,
        `${view} 变成了实体类型 —— "视图不建实体"被破坏了，清单的分母会跟着漂`,
      ).not.toContain(view);
      expect(manifest.userOperableEntityTypes).not.toContain(view);
      expect(manifest.modelledEntityTypes).not.toContain(view);
      expect(manifest.nonEntityViews).toContain(view);
    }
  });

  it('现状基线 14/16：分母里除已登记缺口外每个实体读写都有工具（以后少一个就要在这里重新判断）', () => {
    // 2026-10-03 两次搬这条基线，都在这里重新判断过：
    // ① PROJECT 补 `create_project`、HABIT 补 `list_habits` + `create_habit`（3/8）；
    // ② 补齐 TAG / NOTE / HABIT_LOG / FOCUS_SESSION / REMINDER 的读写工具（8/8）。
    // 下一个动目录的人同样必须在这里重新判断一次 —— 改成从上游推导就是永真判据。
    //
    // ⚠️ 2026-10-17 第三次搬：分母 9 → 10（`COMMENT` 进 `EntityModelMap`），
    // 基线从 9/9 变成 **9/10 + 已登记缺口 1**（`ENTITY_COVERAGE_DEBT` 的 `COMMENT = AI-COV-8`，
    // 见 `scripts/check-ai-coverage.mjs:932`）。`withTools` 名单**一格没变** ——
    // 变的只是分母，这正是"登记缺口而不是放假工具"的形状。
    //
    // ⚠️ 现在这个数已经顶到分母，**它不再能靠"加实体"变红**：往后新实体进了分母却没工具时，
    // 报的是 `check-ai-coverage` 那条门禁，不是这个常数。
    const withTools = manifest.entities
      .filter((e) => e.countsTowardCoverage && e.coverage !== 'none')
      .map((e) => e.entityType);
    expect(withTools.sort()).toEqual([
      'ATTACHMENT',
      'COMMENT',
      'EVENT',
      'FILTER',
      'FOCUS_SESSION',
      'HABIT',
      'HABIT_LOG',
      'NOTE',
      'PROJECT',
      'REMINDER',
      'SECTION',
      'TAG',
      'TASK',
      'USER_MEMORY',
    ]);
    // 2026-10-03 合流：EVENT 的四条工具随 W10 移植进 pack 目录（读 2 / 写 2），
    // 基线从 8/8（W11 批次）与 3/9（批次二当时的中间态）收拢为 9/9；
    // 2026-10-17 起读作 9/10（COMMENT 进分母、无工具，缺口按 AI-COV-8 登记）。
    // 2026-11：COMMENT / ATTACHMENT 均补齐工具，CALENDAR_EVENT 进分母（缺口 AI-COV-9），
    // SECTION 同批补读写工具 ⇒ 12/13。再叠 ADR-0093 `TASK_TEMPLATE`（缺口 AI-COV-10）
    // 与 `USER_MEMORY` 的读写工具 ⇒ 14/16。
    expect(manifest.coverage.covered).toBe(14);
    expect(manifest.coverage.denominator).toBe(16);
    expect(manifest.coverage.ratio).toBe('14/16');
    // `covered` 是分母名单的**统计结果**，`userOperableEntityTypes.length` 是名单本身：
    // 两个数取自生成器里两条不同的路径。2026-10-17 之前这里要求它们相等（= 分母全有工具）；
    // 现在把等式改成"**每个没工具的实体都必须有一张登记的欠账**"，
    // 于是这条依然是**有牙**的：既挡住"少算一个分母成员"，也挡住"漏登记一格缺口"。
    const withoutTools = manifest.entityTypesWithoutTools.length;
    expect(
      withoutTools,
      '没工具的实体数必须与登记的缺口数一致（现量 2：AI-COV-9 CALENDAR_EVENT / AI-COV-10 TASK_TEMPLATE）',
    ).toBe(2);
    expect(manifest.coverage.covered + withoutTools).toBe(manifest.userOperableEntityTypes.length);
  });

  it('🔴 EVENT 的工具**读写都有**，且归因走的是名字（不是 override 名单）', async () => {
    const event = manifest.entities.find((e) => e.entityType === 'EVENT');
    expect(event).toBeDefined();
    expect([...event!.readToolNames].sort()).toEqual(['get_event', 'list_events']);
    expect([...event!.writeToolNames].sort()).toEqual([
      'create_event',
      'update_event',
      'delete_event',
      'restore_event',
      'archive_event',
    ].sort());
    // coverage 必须是 read-write —— 竞品那句"我们只能查看、不能新建"的产品谎言，
    // 在 heyta 的**这一格**上被否证（gap-analysis §2.1 的靶子）
    expect(event!.coverage).toBe('read-write');
    // 四条都登记了参数 schema（`schemaRecorded:false` 会静默出现在给模型的投影里）
    for (const name of ['list_events', 'get_event', 'create_event', 'update_event', 'delete_event', 'restore_event', 'archive_event']) {
      const tool = manifest.tools.find((t) => t.name === name);
      expect(tool, `${name} 不在清单里`).toBeDefined();
      expect(tool!.schemaRecorded, `${name} 没有登记 INPUT_SCHEMAS`).toBe(true);
      expect(tool!.entityType).toBe('EVENT');
    }
    // 逃生门没有被用掉：EVENT 是靠**名字**归因的，不是靠 override 名单。
    // `TOOL_ENTITY_OVERRIDES` 只留给启发式确实判不出的工具（目前就是
    // `toggle_checklist_item` / `set_checklist_item_reminder` → TASK）；EVENT 的任何一个工具都**不许**出现在它里面，
    // 否则清单就开始变成第二份手写名单。
    const gen = await loadGenerator();
    const eventToolNames = [
      'list_events',
      'get_event',
      'create_event',
      'update_event',
      'delete_event',
      'restore_event',
      'archive_event',
    ];
    for (const name of eventToolNames) {
      expect(
        Object.prototype.hasOwnProperty.call(gen.TOOL_ENTITY_OVERRIDES, name),
        `EVENT 的 ${name} 不该靠 override 归因`,
      ).toBe(false);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// 4. 🔴 生成在跟随上游（fixture 注入）
// ─────────────────────────────────────────────────────────────────────────

describe('注入一个工具，清单里必须出现它（证明"生成"而不是抄）', () => {
  const withReminderTool = (gen: GeneratorModule) =>
    gen.buildCapabilityManifest(
      fixtureInput({
        tools: [
          { name: 'list_tasks', kind: 'read', description: '列出任务。', schemaRecorded: true, args: [] },
          { name: 'create_task', kind: 'write', description: '新建任务。', schemaRecorded: true, args: [] },
          { name: 'create_reminder', kind: 'write', description: '给任务建一条提醒。', schemaRecorded: true, args: [] },
        ],
      }),
    );

  it('fixture 目录加 create_reminder ⇒ 清单出现它、归到 REMINDER、算 write', async () => {
    const gen = await loadGenerator();
    const before = gen.buildCapabilityManifest(fixtureInput());
    const built = withReminderTool(gen);
    const injected = built.tools.find((t) => t.name === 'create_reminder');
    expect(injected, '新加的工具没进清单 —— 生成器在抄旧清单').toBeTruthy();
    expect(injected!.entityType).toBe('REMINDER');
    expect(injected!.kind).toBe('write');
    // 🔴 注入**改变了结论**：REMINDER 不再是"没有工具的实体"。
    //    这一条才是"生成在跟随上游"的正面证据 —— 抄件做不到这件事。
    expect(built.entityTypesWithoutTools).toEqual(['PROJECT']);
    expect(built.coverage.denominator).toBe(3);
    expect(before.coverage.covered).toBe(1);
    // ⚠️ 但覆盖面**一格都没动**：只加了一个写工具，REMINDER 现在是 `write-only`。
    //    口径见 `countsAsCovered` —— "读得到也改得动"才算覆盖，
    //    所以这里必须钉住 `1/3` 而不是旧的那句 `2/3`（旧口径把只读/只写都算成已覆盖，
    //    那正是 `2/8` 那句虚报的来源）。
    expect(
      built.entities.find((e) => e.entityType === 'REMINDER')!.coverage,
    ).toBe('write-only');
    expect(built.coverage.covered).toBe(before.coverage.covered);
    expect(built.coverage.ratio).toBe('1/3');
  });

  it('🔴 补齐读 + 写两个工具，覆盖面才 +1 —— 「读得到也改得动」这条口径有牙齿', async () => {
    const gen = await loadGenerator();
    const built = gen.buildCapabilityManifest(
      fixtureInput({
        tools: [
          { name: 'list_tasks', kind: 'read', description: '列出任务。', schemaRecorded: true, args: [] },
          { name: 'create_task', kind: 'write', description: '新建任务。', schemaRecorded: true, args: [] },
          { name: 'list_reminders', kind: 'read', description: '列提醒。', schemaRecorded: true, args: [] },
          { name: 'create_reminder', kind: 'write', description: '给任务建一条提醒。', schemaRecorded: true, args: [] },
        ],
      }),
    );
    expect(
      built.entities.find((e) => e.entityType === 'REMINDER')!.coverage,
    ).toBe('read-write');
    expect(built.coverage.covered).toBe(2);
    expect(built.coverage.ratio).toBe('2/3');
  });

  it('文本投影里也必须出现它（投影与结构化清单是同一次生成的产物）', async () => {
    const gen = await loadGenerator();
    expect(gen.renderModelText(withReminderTool(gen))).toContain('create_reminder');
  });

  it('判不出实体的新工具 ⇒ 生成**当场失败**，不是静默少一条', async () => {
    const gen = await loadGenerator();
    expect(() =>
      gen.buildCapabilityManifest(
        fixtureInput({
          tools: [
            { name: 'list_tasks', kind: 'read', description: '', schemaRecorded: true, args: [] },
            { name: 'do_the_thing', kind: 'read', description: '', schemaRecorded: true, args: [] },
          ],
        }),
      ),
    ).toThrowError(/无法判定工具 `do_the_thing`/);
  });

  it('工具归到**没有领域模型**的实体（EVENT 未落地就先上工具）⇒ 失败并点名"同批"', async () => {
    const gen = await loadGenerator();
    expect(() =>
      gen.buildCapabilityManifest(
        fixtureInput({
          tools: [
            { name: 'list_tasks', kind: 'read', description: '', schemaRecorded: true, args: [] },
            { name: 'list_countdowns', kind: 'read', description: '', schemaRecorded: true, args: [] },
          ],
        }),
      ),
    ).toThrowError(/`EVENT`.*没有领域模型/s);
  });

  it('往输入里塞一个视图名（QUADRANT）⇒ 失败，报的是"视图不建实体"', async () => {
    const gen = await loadGenerator();
    const input = fixtureInput();
    (input.protocolEntityTypes as string[]).push('QUADRANT');
    (input.modeledEntityTypes as string[]).push('QUADRANT');
    expect(() => gen.buildCapabilityManifest(input)).toThrowError(/视图不建实体/);
  });

  it('登记过的剔除项一旦不在 `EntityModelMap` 里 ⇒ 失败（口径要重拍，不是删一行）', async () => {
    const gen = await loadGenerator();
    expect(() =>
      gen.buildCapabilityManifest(
        fixtureInput({ modeledEntityTypes: ['TASK', 'PROJECT', 'REMINDER', 'AI_FEEDBACK'] }),
      ),
    ).toThrowError(/PREFERENCE_CORRECTION.*已经不在/s);
  });

  it('工具名归因规则逐条对账（防止规则被改名后无人发现）', async () => {
    const gen = await loadGenerator();
    const cases: readonly [string, string][] = [
      ['list_tasks', 'TASK'],
      ['get_task', 'TASK'],
      ['create_task', 'TASK'],
      ['update_task', 'TASK'],
      ['complete_task', 'TASK'],
      ['list_projects', 'PROJECT'],
      ['list_tags', 'TAG'],
      ['create_note', 'NOTE'],
      ['upsert_habit_checkins', 'HABIT_LOG'],
      ['create_habit_log', 'HABIT_LOG'],
      ['create_habit', 'HABIT'],
      // 中心词在后这条规则的**反面对照**：限定语不该抢走归因
      ['list_tasks_by_project', 'TASK'],
      ['get_focuses_by_time', 'FOCUS_SESSION'],
      ['create_reminder', 'REMINDER'],
    ];
    for (const [name, entityType] of cases) {
      expect(gen.attributeToolByName(name).entityType, `${name} 的归因变了`).toBe(entityType);
    }
    // 含糊的名**不该**被认出来（认出来就是猜）
    expect(gen.attributeToolByName('send_ping').entityType).toBeNull();
  });

  it('没登记参数 schema 的工具：清单照出，但**明说**字段可能不完整（不谎报"无参数"）', async () => {
    const gen = await loadGenerator();
    const built = gen.buildCapabilityManifest(
      fixtureInput({
        tools: [
          { name: 'list_tasks', kind: 'read', description: '', schemaRecorded: false, args: [] },
          { name: 'create_task', kind: 'write', description: '', schemaRecorded: true, args: [] },
        ],
      }),
    );
    const flagged = built.tools.find((t) => t.name === 'list_tasks')!;
    expect(flagged.schemaRecorded).toBe(false);
    const lines = gen.renderModelText(built).split('\n');
    const at = lines.findIndex((line) => line.includes('list_tasks'));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines[at + 1] ?? '').toContain('参数 schema 没有登记');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// 5. 纪律二：拒绝话术必须区分"我没工具"与"产品做不到"
// ─────────────────────────────────────────────────────────────────────────

describe('文本投影表达的是三个状态，不是一句"不支持"', () => {
  const textLines = AI_CAPABILITY_TEXT.split('\n');

  it('每个"没有工具"的实体都在投影里点名，且同一行写清"产品里有它"', () => {
    for (const entityType of manifest.entityTypesWithoutTools) {
      const line = textLines.find((l) => l.startsWith(`- ${entityType}：`));
      expect(line, `投影里没有 ${entityType}`).toBeTruthy();
      expect(line).toContain('产品支持它');
      expect(line).toContain('我没有任何工具');
    }
  });

  it('投影里出现了"两件事必须分开说"这条纪律，并点名它的出处', () => {
    expect(AI_CAPABILITY_TEXT).toContain('拒绝时两件事必须分开说');
    expect(AI_CAPABILITY_TEXT).toContain('我没有这个工具');
    expect(manifest.policy.source).toBe('ADR-0045 §2.6 纪律二');
  });

  it('有工具的实体在投影里**逐个**列出读写与字段（模型要能引用字段名）', () => {
    for (const entity of manifest.entities) {
      if (entity.coverage === 'none' || !entity.countsTowardCoverage) continue;
      for (const name of [...entity.readToolNames, ...entity.writeToolNames]) {
        expect(AI_CAPABILITY_TEXT, `投影里少了工具 ${name}`).toContain(name);
      }
    }
    // 必填标记与上游一致（`get_task` 的 taskId 是必填）
    expect(AI_CAPABILITY_TEXT).toMatch(/get_task（taskId\*:string）/);
  });

  it('投影里的工具行数 == 清单里的工具数（一条不许多、一条不许少）', () => {
    const renderedToolLines = textLines.filter((line) => /^ {2}· \[(读|写)\] \w+/.test(line));
    expect(renderedToolLines.length).toBe(manifest.tools.length);
  });

  it('开头两句同时写出"由代码生成"与覆盖口径（滴答那句谎话的反面）', () => {
    expect(textLines[0]).toContain('不是手写的');
    expect(AI_CAPABILITY_TEXT).toContain('不可以说"产品不支持"');
    expect(AI_CAPABILITY_TEXT).toContain(`（${manifest.coverage.ratio}）`);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// 6. 生成物的告示必须在位（防止有人把产物当源码改）
// ─────────────────────────────────────────────────────────────────────────

describe('产物文件头把"改上游而不是改这里"写死', () => {
  const source = readFileSync(ARTIFACT, 'utf8');

  it('点名生成器、--check、以及"这是 prompt 数据不是界面文案"', () => {
    expect(source).toContain('自动生成，请勿手改');
    expect(source).toContain('scripts/gen-ai-capability-manifest.mjs');
    expect(source).toContain('--check');
    expect(source).toContain('不是用户界面文案');
    expect(source).toContain('ADR-0045 §2.6');
  });

  it('刻意**不含**时间戳 —— 有时间戳的生成物每次 --check 都会红，那条门禁就废了', () => {
    expect(source).not.toMatch(/generatedAt|new Date\(\)/);
  });

  it('结构化清单与文本投影都导出了（接线方不必再解析文件）', () => {
    expect(source).toContain('export const AI_CAPABILITY_MANIFEST');
    expect(source).toContain('export const AI_CAPABILITY_TEXT');
    expect(typeof AI_CAPABILITY_TEXT).toBe('string');
    expect(manifest.manifestVersion).toBe(1);
  });
});
