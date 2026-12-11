#!/usr/bin/env node
/**
 * 生产 / Staging / Test 三套 docker compose 的数据库隔离尺。
 *
 * 为什么需要它
 * ------------
 * 三套栈共用一台宿主机。一旦 container_name、命名 volume、网络名、宿主映射端口
 * 或默认数据库名出现重叠，`docker compose up` 就可能把一套环境的数据卷挂到另一套
 * 容器上 —— 症状是“服务正常、数据串了”。单测和类型检查都读不到这件事。
 *
 * 判据
 * ----
 *   A 三份 compose 文件的 container_name 两两不相交；
 *   B 三份文件的命名 volume（Docker 实际卷名）两两不相交；
 *   C 三份文件的网络名两两不相交；
 *   D 三份文件的宿主机映射端口两两不相交；
 *   E 三份文件的默认数据库名（POSTGRES_DB 的默认值）两两不相交；
 *   F 危险脚本已接入 env-safety 护栏：
 *       · clear-data.ts / delete-user.ts 必须 import 并调用
 *         `./lib/env-safety` 的 `assertDestructiveDbAllowed`；
 *       · migrate-deploy.sh 必须 source `lib/env-safety.sh` 并调用
 *         `heyta_env_assert_safe_target`。
 *
 * 读不到 ≠ 通过：目标文件缺失、compose 解析不出任何服务、或某类标识为空，
 * 都判“探针坏了”并红退，绝不静默退 0。
 *
 * 用法
 * ```sh
 * node scripts/check-db-env-isolation.mjs
 * node scripts/check-db-env-isolation.mjs --self-test   # 变异臂：注入违规必须变红
 * ```
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SELF_TEST = process.argv.includes('--self-test');

const COMPOSE_FILES = [
  { env: 'production', path: 'server/docker-compose.yml' },
  { env: 'staging', path: 'server/docker-compose.staging.yml' },
  { env: 'test', path: 'server/docker-compose.test.yml' },
];

const GUARD_TARGETS = [
  {
    path: 'server/scripts/clear-data.ts',
    required: ['./lib/env-safety', 'assertDestructiveDbAllowed'],
  },
  {
    path: 'server/scripts/delete-user.ts',
    required: ['./lib/env-safety', 'assertDestructiveDbAllowed'],
  },
  {
    path: 'server/scripts/migrate-deploy.sh',
    required: ['lib/env-safety.sh', 'heyta_env_assert_safe_target'],
  },
];

const KINDS = [
  ['container_name', 'containerNames'],
  ['命名 volume', 'volumeNames'],
  ['网络名', 'networkNames'],
  ['宿主机映射端口', 'hostPorts'],
  ['默认数据库名', 'dbNames'],
];

const unquote = (value) => {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

/** 把 `${VAR:-default}` / `${VAR-default}` 展开成默认值；无默认值时原样保留。 */
const expandDefaults = (value) =>
  value.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*:?-([^}]*)\}/g, '$1');

const addHostPort = (target, raw) => {
  let value = unquote(raw).trim();
  if (value === '') return;

  value = expandDefaults(value);

  // 去掉协议后缀，只影响容器侧。
  const parts = value.split(':');
  if (parts.length < 2) return;

  const hostPart = parts[parts.length - 2].trim();
  if (hostPart === '') return;

  const range = hostPart.match(/^(\d+)-(\d+)$/);
  if (range) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (Number.isInteger(start) && Number.isInteger(end) && end >= start && end - start <= 100) {
      for (let port = start; port <= end; port += 1) target.add(String(port));
      return;
    }
  }

  target.add(hostPart);
};

/** 从 compose 文本中提取 POSTGRES_DB 的默认值（兼容 `:` 与 `=`、`:-` 默认值）。 */
const collectDbNames = (text) => {
  const names = new Set();

  for (const match of text.matchAll(/\$\{POSTGRES_DB:?-([^}]+)\}/g)) {
    const value = match[1].trim();
    if (value !== '') names.add(value);
  }

  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('#')) continue;
    const direct = line.match(/(?:^|[\s'"=-])POSTGRES_DB\s*[:=]\s*([^\s'"${}]+)/);
    if (direct) names.add(direct[1].trim());
  }

  return names;
};

const parseCompose = (env, path, text) => {
  const info = {
    env,
    path,
    projectName: basename(dirname(path)),
    containerNames: new Set(),
    volumeNames: new Set(),
    networkNames: new Set(),
    hostPorts: new Set(),
    dbNames: collectDbNames(text),
  };

  // 顶层卷 / 网络：先记录键名，读完文件后再拼出 Docker 实际名称。
  let section = null;
  let service = null;
  let serviceProp = null;
  let topItem = null;

  const flushTopItem = () => {
    if (topItem) {
      const target =
        topItem.section === 'volumes' ? info.volumeNames : info.networkNames;
      target.add(topItem.name ?? `${info.projectName}_${topItem.key}`);
      topItem = null;
    }
  };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\t/g, '  ');
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;

    if (indent === 0) {
      flushTopItem();
      service = null;
      serviceProp = null;

      const topLevel = trimmed.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
      if (topLevel) {
        const [, key, value] = topLevel;
        if (key === 'name' && value !== '') {
          info.projectName = unquote(value);
          section = null;
          continue;
        }
        if (key === 'services' || key === 'volumes' || key === 'networks') {
          section = key;
          continue;
        }
      }
      section = null;
      continue;
    }

    if (section === 'services') {
      if (indent === 2) {
        const match = trimmed.match(/^([A-Za-z0-9_.-]+):\s*$/);
        service = match ? match[1] : null;
        serviceProp = null;
        continue;
      }

      if (indent === 4 && service !== null) {
        const containerName = trimmed.match(/^container_name:\s*(.+)$/);
        if (containerName) {
          info.containerNames.add(unquote(containerName[1]));
          serviceProp = null;
          continue;
        }
        if (/^ports:\s*$/.test(trimmed)) {
          serviceProp = 'ports';
          continue;
        }
        if (/^environment:\s*$/.test(trimmed)) {
          serviceProp = 'environment';
          continue;
        }
        serviceProp = null;
        continue;
      }

      if (indent >= 6 && serviceProp === 'ports' && trimmed.startsWith('- ')) {
        addHostPort(info.hostPorts, trimmed.slice(2));
        continue;
      }

      if (
        indent >= 6 &&
        serviceProp === 'environment' &&
        trimmed.startsWith('- ')
      ) {
        // POSTGRES_DB 已由 collectDbNames 全量扫描，这里只负责跨过环境块。
        continue;
      }
      continue;
    }

    if (section === 'volumes' || section === 'networks') {
      if (indent === 2) {
        flushTopItem();
        const match = trimmed.match(/^([A-Za-z0-9_.-]+):\s*$/);
        topItem = match
          ? { section, key: match[1], name: undefined }
          : null;
        continue;
      }

      if (indent === 4 && topItem) {
        const explicitName = trimmed.match(/^name:\s*(.+)$/);
        if (explicitName) {
          topItem.name = unquote(explicitName[1]);
        }
      }
      continue;
    }
  }

  flushTopItem();
  return info;
};

const loadCompose = (file) => {
  const absolute = resolve(ROOT, file.path);
  const text = readFileSync(absolute, 'utf8');
  return parseCompose(file.env, absolute, text);
};

const cloneComposeInfos = (infos) =>
  infos.map((info) => ({
    ...info,
    containerNames: new Set(info.containerNames),
    volumeNames: new Set(info.volumeNames),
    networkNames: new Set(info.networkNames),
    hostPorts: new Set(info.hostPorts),
    dbNames: new Set(info.dbNames),
  }));

const checkComposeSet = (infos) => {
  const violations = [];

  for (const info of infos) {
    for (const [label, key] of KINDS) {
      if (info[key].size === 0) {
        violations.push({
          kind: key,
          message: `${info.env} (${info.path}): no ${label} parsed — probe is broken.`,
        });
      }
    }
  }

  for (const [label, key] of KINDS) {
    for (let i = 0; i < infos.length; i += 1) {
      for (let j = i + 1; j < infos.length; j += 1) {
        const left = infos[i];
        const right = infos[j];
        const overlap = [...left[key]].filter((value) => right[key].has(value));
        if (overlap.length > 0) {
          violations.push({
            kind: key,
            message:
              `${label} overlaps between ${left.env} and ${right.env}: ` +
              overlap.sort().join(', '),
          });
        }
      }
    }
  }

  return violations;
};

const loadGuardSources = () => {
  const sources = new Map();
  for (const target of GUARD_TARGETS) {
    const absolute = resolve(ROOT, target.path);
    sources.set(target.path, readFileSync(absolute, 'utf8'));
  }
  return sources;
};

const checkGuardWiring = (sources) => {
  const violations = [];
  for (const target of GUARD_TARGETS) {
    const source = sources.get(target.path);
    if (source === undefined || source === null) {
      violations.push({
        kind: 'guards',
        message: `${target.path}: missing — probe is broken.`,
      });
      continue;
    }
    for (const token of target.required) {
      if (!source.includes(token)) {
        violations.push({
          kind: 'guards',
          message: `${target.path}: missing required guard token "${token}".`,
        });
      }
    }
  }
  return violations;
};

const printViolations = (violations) => {
  for (const violation of violations) {
    console.error(`❌ ${violation.message}`);
  }
};

const runChecks = () => {
  const infos = COMPOSE_FILES.map(loadCompose);
  const guardSources = loadGuardSources();
  return {
    infos,
    violations: [...checkComposeSet(infos), ...checkGuardWiring(guardSources)],
  };
};

const printSummary = (infos) => {
  console.log('✅ DB isolation OK');
  for (const info of infos) {
    const counts = KINDS.map(([, key]) => info[key].size).join('/');
    console.log(
      `   ${info.env}: container/volume/network/host-port/db = ${counts}` +
        ` (${info.path.replace(`${ROOT}/`, '')})`,
    );
  }
};

const runSelfTest = () => {
  const { infos, violations } = runChecks();
  if (violations.length > 0) {
    printViolations(violations);
    throw new Error('self-test baseline is already red; fix the real files first.');
  }

  const guardSources = loadGuardSources();
  let injected = 0;

  for (const [label, key] of KINDS) {
    const mutated = cloneComposeInfos(infos);
    const donor = [...mutated[0][key]][0];
    mutated[1][key].add(donor);
    const detected = checkComposeSet(mutated).some((v) => v.kind === key);
    if (!detected) {
      throw new Error(`self-test failed: injected ${label} overlap was not detected.`);
    }
    injected += 1;
  }

  const mutatedGuards = new Map(guardSources);
  const guardTarget = GUARD_TARGETS[0];
  mutatedGuards.set(
    guardTarget.path,
    mutatedGuards.get(guardTarget.path).replaceAll('assertDestructiveDbAllowed', ''),
  );
  if (!checkGuardWiring(mutatedGuards).some((v) => v.kind === 'guards')) {
    throw new Error('self-test failed: removed guard call was not detected.');
  }
  injected += 1;

  console.log(`✅ self-test: ${injected} injected violations all turned red`);
};

const main = () => {
  try {
    if (SELF_TEST) {
      runSelfTest();
      return;
    }

    const { infos, violations } = runChecks();
    if (violations.length > 0) {
      printViolations(violations);
      process.exitCode = 1;
      return;
    }
    printSummary(infos);
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
};

main();
