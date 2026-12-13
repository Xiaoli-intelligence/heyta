#!/usr/bin/env node
/**
 * G-3 门禁：可见消息禁 2xs（11px）。
 * G-2 门禁：.ht-settings__danger 前景必须是 --ht-color-danger。
 *
 * 判据：apps/web/src/styles/app/ai-panels.css 里，
 *   `.ht-settings__danger` / `.ht-settings__notice` / `.ht-settings__hint`
 *   的 font-size 声明不许用 `--ht-font-size-2xs`。
 *   `.ht-settings__danger` 的 color 必须是 `var(--ht-color-danger)`。
 * 违反 ⇒ 用户最需要看清的字（成功/失败/时间/风险）字号是最小的一档，
 *        或错误反馈与正文无法区分。
 *
 * 用法：node scripts/check-font-size-discipline.mjs [--self-test]
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';

const exec = promisify(execFile);

/* 2026-11-23：`ai-panels.css` 拆成 5 个模块后，判据读全部模块（拼接）；
   `.ht-settings__notice` 迁至 `features/settings/settings-notice.css` 后一并纳入。 */
const TARGET_FILES = [
  'apps/web/src/styles/app/ai-settings-block.css',
  'apps/web/src/styles/app/ai-breakdown.css',
  'apps/web/src/styles/app/ai-chat-log.css',
  'apps/web/src/styles/app/ai-tool-call.css',
  'apps/web/src/styles/app/ai-chat-workspace.css',
  'apps/web/src/features/settings/settings-notice.css',
];
const GUARDED_CLASSES = ['ht-settings__danger', 'ht-settings__notice', 'ht-settings__hint'];
const BANNED_TOKEN = '--ht-font-size-2xs';

function findViolations(content) {
  const violations = [];
  const lines = content.split('\n');
  const guardedPattern = new RegExp(`^\\.(${GUARDED_CLASSES.join('|')})\\s*[{,]`);
  const blockEnd = /^}/;

  let inGuarded = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (guardedPattern.test(line)) { inGuarded = true; continue; }
    if (inGuarded && blockEnd.test(line)) { inGuarded = false; continue; }
    if (inGuarded && line.includes(BANNED_TOKEN) && line.includes('font-size')) {
      violations.push({ line: i + 1, text: line.trim() });
    }
  }
  return violations;
}

async function main() {
  const selfTest = process.argv.includes('--self-test');

  if (selfTest) {
    const { writeFileSync } = await import('node:fs');

    /**
     * 两臂各自注入、各自必须红 —— 一把尺有两个判据就要有两次失法，
     * 只测其中一臂等于另一臂从没被验过（AGENTS §6 第 2 条）。
     */
    const ARMS = [
      {
        name: 'G-3 字号（__notice 注入 2xs）',
        target: 'apps/web/src/features/settings/settings-notice.css',
        from: '  color: var(--ht-color-foreground);\n}',
        to: '  color: var(--ht-color-foreground);\n  font-size: var(--ht-font-size-2xs);\n}',
      },
      {
        // 这一臂注的正是 2026-11-04 修掉的那个真缺陷原状（审计报告 C-1）。
        name: 'G-2 danger 语义色（改回 foreground）',
        target: 'apps/web/src/styles/app/ai-breakdown.css',
        from: '  color: var(--ht-color-danger);\n  font-size: var(--ht-font-size-sm);',
        to: '  color: var(--ht-color-foreground);\n  font-size: var(--ht-font-size-sm);',
      },
    ];

    let failed = 0;
    for (const arm of ARMS) {
      const original = readFileSync(arm.target, 'utf-8');
      const mutated = original.replace(arm.from, arm.to);
      if (mutated === original) {
        console.error(`self-test: ❌ ${arm.name} 找不到注入锚点，夹具失效`);
        failed++;
        continue;
      }
      writeFileSync(arm.target, mutated);
      try {
        const { code } = await exec('node', ['scripts/check-font-size-discipline.mjs']).then(
          () => ({ code: 0 }),
          (e) => ({ code: e.code ?? 1 }),
        );
        if (code === 0) {
          console.error(`self-test: ❌ ${arm.name} 注入后门仍绿 ⇒ 这一臂不能失败`);
          failed++;
        } else {
          console.log(`self-test: ✅ ${arm.name} → 门禁正确拒绝`);
        }
      } finally {
        writeFileSync(arm.target, original);
      }
    }
    if (failed > 0) {
      console.error(`self-test: ${failed}/${ARMS.length} 臂无牙`);
      process.exit(1);
    }
    return;
  }

  const perFile = TARGET_FILES.map((f) => ({ f, content: readFileSync(f, 'utf-8') }));
  const violations = perFile.flatMap(({ f, content }) => findViolations(content).map((v) => ({ ...v, f })));

  if (violations.length > 0) {
    console.error(`G-3 字号纪律：${violations.length} 处消息类用了 2xs（11px）`);
    for (const v of violations) {
      console.error(`  ${v.f}:${v.line} → ${v.text}`);
    }
    process.exit(1);
  }
  const content = perFile.map((x) => x.content).join('\n');

  console.log(`G-3 字号纪律：✅ ${GUARDED_CLASSES.length} 个消息类均 ≥ xs（12px）`);

  // G-2: .ht-settings__danger 前景必须是 --ht-color-danger
  const dangerBlock = content.match(/\.ht-settings__danger\s*\{[^}]*\}/s);
  if (!dangerBlock || !dangerBlock[0].includes('color: var(--ht-color-danger)')) {
    console.error('G-2 danger 语义色：.ht-settings__danger 的 color 不是 --ht-color-danger');
    process.exit(1);
  }
  console.log('G-2 danger 语义色：✅ .ht-settings__danger → var(--ht-color-danger)');
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
