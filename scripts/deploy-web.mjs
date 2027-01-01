#!/usr/bin/env node
/**
 * `deploy-web.mjs` —— Web 产物发布（**唯一正道**）
 * ==================================================
 *
 * ## 它从根上解的那类事故
 *
 * 2026-11-29：有人用 `pnpm --filter @heyta/web build`（默认 base=`/`）打包，再
 * `rsync` 到 `/var/www/heyta-app/`（应用挂在 `/app/` 下）。产物引用 `/assets/…`
 * 与 `/manifest.webmanifest` —— 这些路径在根域名下属于**落地页**，于是浏览器取的
 * JS/CSS/manifest 全 404，页面白屏、"加载半天进不去"。构建全绿、测试全绿、
 * 本地 sha 对账也全绿，**没有任何一层看得见"这份产物要挂在哪儿"**。
 *
 * 这不是"忘了传 `--base=`"的个人失误，是**流程里缺了两道承重的闸**：
 *   ① 构建 base 必须等于部署挂载 —— 由本脚本**一个参数同时喂构建与校验**，不可能对不上；
 *   ② 上线后必须**按线上 index 的每一个资源引用逐个取一遍**，而不是抽查某一个 URL。
 *
 * ## 它做的每一步（任一失败即停，不静默）
 *
 *   1. 构建：`HEYTA_WEB_BASE=<mount> pnpm --filter @heyta/web build`
 *   2. 产物自洽：`node scripts/check-web-artifact.mjs --mount <mount> --dist <dist>`
 *      （从产物自身反推挂载路径，与 mount 逐字比；查 manifest / sw / widgets）
 *   3. 备份线上目录（远端 `tar czf /tmp/heyta-app-backup-<ts>.tgz`）
 *   4. `rsync -az --delete` 送达（SSH 禁 ControlMaster —— 沙箱不让在 ~/.ssh 建 socket）
 *   5. 🔴 上线验证：
 *        · 线上 index.html 的**字节**必须等于本地 dist/index.html（证明发的就是这份）；
 *        · 线上 index 里**每一个**同源 `src|href` 逐个 HEAD，必须 2xx；
 *        · 兜底再查 `<mount>manifest.webmanifest` 与 `<mount>sw.js`。
 *      任一不符 ⇒ **自动回滚到步骤 3 的备份**并红着退出。
 *
 * ## 用法
 *
 *   node scripts/deploy-web.mjs                       # 构建 + 自洽校验 + 打印发布计划（不动线上）
 *   node scripts/deploy-web.mjs --env staging --apply # 发 Staging（独立目录/域名，无需 --yes-production）
 *   node scripts/deploy-web.mjs --apply --yes-production # 真发生产（要人明确授权）
 *   node scripts/deploy-web.mjs --mount /app/ --apply # 显式指定挂载（默认已是 /app/）
 *   node scripts/deploy-web.mjs --no-build --apply     # 复用现有 dist（仍会做自洽 + 线上验证）
 *
 * `--env staging|production`（默认 production）：
 *   · production：远程目录 `/var/www/heyta-app`、origin `https://heyta.waytofuture.cn`；
 *     `--apply` 必须同时给 `--yes-production`。
 *   · staging：远程目录 `/var/www/heyta-staging-app`、origin `https://staging.heyta.waytofuture.cn`。
 *
 * 环境变量：HEYTA_WEB_HOST(默认 ubuntu-jcli)
 *          HEYTA_WEB_ENV(默认 production) / HEYTA_WEB_DIR / HEYTA_WEB_ORIGIN / HEYTA_WEB_MOUNT(默认 /app/)
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve, join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let DIST = resolve(ROOT, 'apps/web/dist');
const A = process.argv.slice(2);
const has = (f) => A.includes(f);
const val = (f, d) => (A.includes(f) ? A[A.indexOf(f) + 1] : d);

const APPLY = has('--apply');
const NO_BUILD = has('--no-build');
const PREPARE = has('--prepare');
const ONLY_APPLY = has('--onlyapply');
const REMOTE_BUILD = has('--remote-build') || PREPARE;
const ARTIFACT_DIR = val('--artifact-dir', '');
const RELEASE_COMMIT = val('--commit', process.env.RELEASE_COMMIT || '');

const die = (title, detail, extra = '') => {
  console.error(`\n🔴 ${title}\n   ${detail}`);
  if (extra) console.error(extra);
  console.error('\n   拒绝继续。');
  process.exit(1);
};

const TARGET_ENV = val('--env', process.env.HEYTA_WEB_ENV || 'production');
if (TARGET_ENV !== 'staging' && TARGET_ENV !== 'production') {
  die(
    '--env 取值不对',
    `只接受 staging 或 production（读到：${JSON.stringify(TARGET_ENV)}）`,
    '   默认 production；--env staging 会使用独立的远程目录与域名。',
  );
}
const IS_STAGING = TARGET_ENV === 'staging';
const HOST = val('--host', process.env.HEYTA_WEB_HOST || 'ubuntu-jcli');
const DEFAULT_DIR = IS_STAGING ? '/var/www/heyta-staging-app' : '/var/www/heyta-app';
const DEFAULT_ORIGIN = IS_STAGING
  ? 'https://staging.heyta.waytofuture.cn'
  : 'https://heyta.waytofuture.cn';
const DIR = val('--dir', process.env.HEYTA_WEB_DIR || DEFAULT_DIR);
const ORIGIN = val('--origin', process.env.HEYTA_WEB_ORIGIN || DEFAULT_ORIGIN);
const MOUNT_RAW = val('--mount', process.env.HEYTA_WEB_MOUNT || '/app/');

// mount 必须是首尾带斜杠的路径（根用 "/"）。
function normalizeMount(p) {
  if (!p || !/^\/(?:.*\/)?$/.test(p)) {
    die('--mount 形状不对', `收到 ${JSON.stringify(p)}，要首尾都带斜杠，例如 /app/ 或 /`);
  }
  return p;
}
const MOUNT = normalizeMount(MOUNT_RAW);
if (!/^\/var\/www\/heyta(?:-staging)?-app$/.test(DIR)) {
  die('远端目录不受管', `只允许 heyta app 目录，收到：${DIR}`);
}
const mountNoSlashes = MOUNT.replace(/^\/+|\/+$/g, '');

if (APPLY && !IS_STAGING && !has('--yes-production')) {
  die(
    '生产发布需要 --yes-production',
    '--env production --apply 会备份、覆盖线上目录并按线上资源逐条验证（失败自动回滚）。',
    '   要真发生产，请 `--apply --yes-production --env production` 同时给。',
  );
}
if (PREPARE && APPLY) die('--prepare 不能同时 --apply', '先生成并验证制品，再用 --onlyapply --artifact-dir 切换。');
if (ONLY_APPLY && !APPLY) die('--onlyapply 需要 --apply', '它只允许复用已验证制品执行切换。');
if (ONLY_APPLY && !ARTIFACT_DIR) die('--onlyapply 缺少 --artifact-dir', '请传入 remote_build.py 返回的隔离制品目录。');
if (APPLY && TARGET_ENV === 'production' && !REMOTE_BUILD && !ONLY_APPLY) {
  die('生产发布必须使用固定提交制品', '请先 --prepare，再用 --onlyapply --artifact-dir 切换。');
}
const MANAGED_ARTIFACT_ROOT = resolve(ROOT, '..', '.remote-build-artifacts', 'heyta-web');
function managedArtifactDir(value) {
  const candidate = resolve(value);
  const rel = relative(MANAGED_ARTIFACT_ROOT, candidate);
  return isAbsolute(rel) || rel.startsWith('..') || rel.split('/').length !== 1 || !/^[0-9a-f]{64}$/.test(rel)
    ? null
    : candidate;
}
if (ONLY_APPLY && !managedArtifactDir(ARTIFACT_DIR)) {
  die('制品目录不受管', `只接受 ${MANAGED_ARTIFACT_ROOT}/<64hex> 下的 remote_build.py 隔离制品。`);
}
if (ONLY_APPLY && !RELEASE_COMMIT) die('--onlyapply 缺少 --commit', '复用制品必须绑定固定提交。');

const originHost = (() => {
  try {
    return new URL(ORIGIN).hostname.toLowerCase();
  } catch {
    die('--origin 不是合法 URL', `收到 ${JSON.stringify(ORIGIN)}`);
  }
})();
if (IS_STAGING) {
  if (originHost === 'heyta.waytofuture.cn' || originHost === 'www.heyta.waytofuture.cn') {
    die(
      'Staging 发布不能指向生产域名',
      `--env staging 的 origin 是 ${ORIGIN}`,
      '   用默认的 https://staging.heyta.waytofuture.cn，或显式 --origin 指向 Staging。',
    );
  }
  if (DIR.replace(/\/+$/, '') === '/var/www/heyta-app') {
    die('Staging 发布不能用生产目录', `--env staging 的 dir 是 ${DIR}`);
  }
} else {
  if (originHost.includes('staging')) {
    die(
      '生产发布不能指向 Staging 域名',
      `--env production 的 origin 是 ${ORIGIN}`,
      '   生产 origin 应为 https://heyta.waytofuture.cn。',
    );
  }
  if (/heyta-staging/i.test(DIR)) {
    die('生产发布不能用 Staging 目录', `--env production 的 dir 是 ${DIR}`);
  }
}

const run = (bin, args, o = {}) => {
  if (o.dry) {
    console.log(`   [dry-run] ${bin} ${args.join(' ')}`.slice(0, 240));
    return { status: 0, stdout: '', stderr: '' };
  }
  const r = spawnSync(bin, args, { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024, ...o });
  return r;
};
const SSH_OPTS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ControlMaster=no', '-o', 'ControlPath=none'];
const ssh = (c, o = {}) => run('ssh', [...SSH_OPTS, HOST, c], o);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function findRemoteRunner() {
  const commonGitDir = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim();
  const commonRoot = commonGitDir ? dirname(commonGitDir) : resolve(ROOT, '..');
  const runnerCandidates = [
    process.env.REMOTE_BUILD_RUNNER,
    resolve(commonRoot, '_shared/scripts/remote_build.py'),
    resolve(commonRoot, '..', '_shared/scripts/remote_build.py'),
    resolve(ROOT, '../_shared/scripts/remote_build.py'),
    resolve(ROOT, '../../_shared/scripts/remote_build.py'),
  ].filter(Boolean);
  const runner = runnerCandidates.find((candidate) => existsSync(candidate));
  if (!runner) die('找不到 remote_build.py', runnerCandidates.join('\n'));
  return runner;
}

function verifyLocalArtifact(artifactDir) {
  if (!/^[0-9a-f]{40}$/.test(RELEASE_COMMIT)) {
    die('固定提交缺失或格式错误', 'remote build 制品必须显式绑定完整 40 位 --commit。');
  }
  const runner = findRemoteRunner();
  const profile = resolve(ROOT, 'deploy/remote-build-web.json');
  const manifest = resolve(dirname(artifactDir), `${artifactDir.split('/').pop()}.manifest.json`);
  const verified = run('python3', [runner, 'verify-artifact', '--root', ROOT, '--commit', RELEASE_COMMIT,
    '--profile', profile, '--artifact-dir', artifactDir, '--manifest', manifest]);
  if (verified.status !== 0) die('Linuxdev 制品本地复验失败', (verified.stderr || '').slice(-3000));
}

function prepareRemoteArtifact() {
  if (!/^[0-9a-f]{40}$/.test(RELEASE_COMMIT)) {
    die('固定提交缺失或格式错误', 'remote build 必须显式提供完整 40 位 --commit。');
  }
  const runner = findRemoteRunner();
  const profile = resolve(ROOT, 'deploy/remote-build-web.json');
  const result = run('python3', [runner, 'build', '--root', ROOT, '--commit', RELEASE_COMMIT,
    '--profile', profile, '--host', process.env.REMOTE_BUILD_HOST || 'linux-dev-oob']);
  if (result.status !== 0) die('Linuxdev 构建失败', (result.stderr || '').slice(-3000));
  let receipt;
  try { receipt = JSON.parse(result.stdout.trim().split(/\n/).pop()); } catch (error) {
    die('Linuxdev 回执无效', `${error.message}\n${result.stdout}`);
  }
  if (!receipt.artifact_dir) die('Linuxdev 回执缺少 artifact_dir', JSON.stringify(receipt));
  const artifactDir = resolve(receipt.artifact_dir);
  verifyLocalArtifact(artifactDir);
  const candidate = resolve(artifactDir, 'apps/web/dist');
  if (!existsSync(resolve(candidate, 'index.html'))) die('Linuxdev 制品缺少 index.html', candidate);
  DIST = candidate;
  console.log(`   ✅ 固定提交 ${RELEASE_COMMIT} 制品：${DIST}（${receipt.verified} files，cache_hit=${receipt.cache_hit}）`);
}

async function main() {
  console.log(`\n=== deploy-web ===\n  env=${TARGET_ENV}  mount=${MOUNT}  host=${HOST}  dir=${DIR}  origin=${ORIGIN}  apply=${APPLY}  build=${!NO_BUILD}\n`);

  // ── 步骤 1：构建（base 与 mount 同一个变量，物理上不可能对不上） ──
  if (ARTIFACT_DIR) {
    const managed = managedArtifactDir(ARTIFACT_DIR);
    if (!managed) die('制品目录不受管', `只接受 ${MANAGED_ARTIFACT_ROOT}/<64hex> 下的 remote_build.py 隔离制品。`);
    verifyLocalArtifact(managed);
    DIST = resolve(managed, 'apps/web/dist');
  }
  if (REMOTE_BUILD) {
    console.log(`步骤 1：Linuxdev 预构建（commit=${RELEASE_COMMIT || '<missing>'}）`);
    if (ARTIFACT_DIR) die('--artifact-dir 与 --remote-build/--prepare 不能同时使用', '二选一。');
    prepareRemoteArtifact();
  } else if (!NO_BUILD && !ONLY_APPLY) {
    console.log(`步骤 1：构建（HEYTA_WEB_BASE=${MOUNT}）`);
    // 用 `@heyta/web...`（含工作区依赖）一起构建：确保 @heyta/ui 等依赖的 dist 也是新产物，
    // 避免"web 产物新、ui dist 旧"这类静默错配。
    const b = run('pnpm', ['--filter', '@heyta/web...', 'build'], {
      env: { ...process.env, HEYTA_WEB_BASE: MOUNT },
    });
    if (b.status !== 0) die('步骤 1（构建）', `构建失败 rc=${b.status}`, (b.stderr || '').slice(-1500));
    console.log('   ✅ 构建完成');
  } else {
    console.log('步骤 1：跳过构建（--no-build）');
  }
  if (!existsSync(resolve(DIST, 'index.html'))) die('步骤 1（产物）', `dist/index.html 不存在：${DIST}`);

  // ── 步骤 2：产物自洽（从产物反推挂载路径，与 mount 比） ──
  console.log('步骤 2：产物自洽校验（check-web-artifact）');
  const chk = run('node', ['scripts/check-web-artifact.mjs', '--mount', MOUNT, '--dist', DIST]);
  if (chk.status !== 0) die('步骤 2（产物自洽）', `产物与挂载 ${MOUNT} 不自洽`, (chk.stdout || '') + (chk.stderr || ''));
  console.log('   ✅ 产物自洽');

  const localIndex = readFileSync(resolve(DIST, 'index.html'));
  const localIndexSha = sha256(localIndex);
  const localRefs = extractRefs(localIndex.toString('utf8'), MOUNT);
  console.log(`   本地 index 引用 ${localRefs.length} 条，index sha256=${localIndexSha.slice(0, 12)}…`);

  // ── 步骤 3：备份 ──
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', 'T');
  const backupPath = `/tmp/heyta-app-backup-${stamp}.tgz`;
  const parent = DIR.replace(/\/[^/]+\/?$/, '') || '/var/www';
  const leaf = DIR.replace(/\/+$/, '').split('/').pop();
  const incomingDir = `${DIR}.incoming-${stamp}-${localIndexSha.slice(0, 12)}`;
  const incomingUploadDir = `/tmp/heyta-app-incoming-${stamp}-${localIndexSha.slice(0, 12)}`;
  const previousDir = `${DIR}.previous-${stamp}`;

  if (!APPLY) {
    console.log('\n步骤 3～5（dry-run，不执行）：');
    run('ssh', [...SSH_OPTS, HOST, `tar czf ${backupPath} -C ${parent} ${leaf}`], { dry: true });
    run('rsync', ['-az', '--delete', '-e', `ssh ${SSH_OPTS.join(' ')}`, `${DIST}/`, `${HOST}:${incomingUploadDir}/`], { dry: true });
    console.log(`   [dry-run] 线上验证：GET ${ORIGIN}${MOUNT} → 校验 index 字节 + ${localRefs.length} 条资源 2xx`);
    console.log(`\n✅ dry-run 通过（未碰线上）。真发布：\`--env ${TARGET_ENV} --apply${IS_STAGING ? '' : ' --yes-production'}\`。`);
    return;
  }

  console.log(`步骤 3：备份 → ${backupPath}`);
  const bk = ssh(`tar czf ${backupPath} -C ${parent} ${leaf} && ls -la ${backupPath} && echo BACKUP_OK`);
  if (bk.status !== 0 || !/BACKUP_OK/.test(bk.stdout || '')) die('步骤 3（备份）', '备份失败，未发布', (bk.stderr || '').slice(-800));
  console.log('   ✅ 备份完成');

  const restore = () => {
    console.log(`\n↩️  回滚：恢复上一套目录 → ${DIR}`);
    const r = ssh(`set -eu; if sudo test -d ${previousDir}; then sudo mv ${DIR} ${DIR}.failed-${stamp}; sudo mv ${previousDir} ${DIR}; echo RESTORED_PREVIOUS; else tar xzf ${backupPath} -C ${parent}; echo RESTORED_BACKUP; fi`);
    console.log(r.status === 0 && /RESTORED_(PREVIOUS|BACKUP)/.test(r.stdout || '') ? '   ✅ 已回滚（保留失败目录与备份）' : `   ⚠️ 回滚命令失败，请手动：ssh ${HOST} 'tar xzf ${backupPath} -C ${parent}'`);
  };

  // ── 步骤 4：rsync 送达 ──
  console.log('步骤 4：rsync 送达');
  const rs = run('rsync', ['-az', '--delete', '-e', `ssh ${SSH_OPTS.join(' ')}`, `${DIST}/`, `${HOST}:${incomingUploadDir}/`]);
  if (rs.status !== 0) {
    console.error((rs.stderr || '').slice(-1200));
    die('步骤 4（rsync）', `rsync 失败 rc=${rs.status}`);
  }
  const switched = ssh(`set -eu; sudo mv ${incomingUploadDir} ${incomingDir}; sudo test -f ${incomingDir}/index.html; if sudo mv ${DIR} ${previousDir} && sudo mv ${incomingDir} ${DIR}; then echo SWITCHED; else sudo test -d ${previousDir} && sudo test ! -e ${DIR} && sudo mv ${previousDir} ${DIR}; exit 1; fi`);
  if (switched.status !== 0 || !/SWITCHED/.test(switched.stdout || '')) {
    die('步骤 4（原子切换）', 'incoming 制品已保留，现网目录未确认切换；请检查远端 incoming/previous 目录。', (switched.stderr || '').slice(-1200));
  }
  console.log('   ✅ 已完成 incoming 校验并原子切换（旧版本保留）');

  // ── 步骤 5：线上验证（字节一致 + 逐资源 2xx） ──
  console.log('步骤 5：线上验证');
  const base = `${ORIGIN.replace(/\/+$/, '')}${MOUNT}`;
  let idxResp;
  try {
    idxResp = await fetch(base, { redirect: 'follow' });
  } catch (e) {
    restore();
    die('步骤 5（取线上 index）', `请求 ${base} 失败：${e.message}`);
  }
  if (!idxResp.ok) { restore(); die('步骤 5（取线上 index）', `${base} 返回 HTTP ${idxResp.status}`); }
  const liveIndex = Buffer.from(await idxResp.arrayBuffer());
  const liveSha = sha256(liveIndex);
  if (liveSha !== localIndexSha) {
    restore();
    die('步骤 5（字节比对）', `线上 index 与本地产物不一致：\n     live=${liveSha.slice(0, 16)}…\n     want=${localIndexSha.slice(0, 16)}…`);
  }
  console.log('   ✅ 线上 index 字节 == 本地产物');

  const liveRefs = extractRefs(liveIndex.toString('utf8'), MOUNT);
  const originRoot = ORIGIN.replace(/\/+$/, '');
  const targets = new Set(liveRefs.map((r) => r.startsWith('http') ? r : `${originRoot}${r}`));
  // 兜底：即使 index 没显式引用，也要确认这两个在挂载下可取。
  targets.add(`${base}manifest.webmanifest`);
  targets.add(`${base}sw.js`);

  const failures = [];
  for (const url of targets) {
    try {
      const r = await fetch(url, { method: 'GET', redirect: 'follow' });
      const ct = r.headers.get('content-type') || '';
      // 引用被服务成 text/html，几乎一定是 404 兜底页 —— 与本次事故同形，单独点出来。
      if (!r.ok) failures.push(`HTTP ${r.status}  ${url}`);
      else if (/text\/html/i.test(ct) && !/\.html?($|\?)/i.test(url) && !url.endsWith('/')) failures.push(`被服务成 text/html（疑似 404 兜底页）  ${url}`);
      await r.body?.cancel?.();
    } catch (e) {
      failures.push(`请求失败 ${url} :: ${e.message}`);
    }
  }
  if (failures.length > 0) {
    console.error('   验证失败：');
    failures.slice(0, 20).forEach((f) => console.error('     • ' + f));
    restore();
    die('步骤 5（线上逐资源验证）', `${failures.length} 条资源不可用 —— 已自动回滚`);
  }
  console.log(`   ✅ ${targets.size} 条线上资源全部 2xx`);

  console.log(`\n🎉 发布成功：${base}\n   index sha256=${liveSha.slice(0, 12)}…  资源=${targets.size}  备份=${backupPath}`);
}

/** 从 index.html 抽出同源资源引用（src/href）。只保留以 mount 开头的本地路径。 */
function extractRefs(html, mount) {
  const out = [];
  const re = /(?:src|href)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const u = m[1];
    if (/^(?:data:|https?:|mailto:|#)/i.test(u)) continue;
    // 只认落在挂载前缀下的引用（绝对或相对都规整成绝对）。
    const abs = u.startsWith('/') ? u : `${mount}${u.replace(/^\.?\//, '')}`;
    if (abs.startsWith(mount)) out.push(abs);
  }
  return [...new Set(out)];
}

main().catch((e) => die('未预期异常', e?.stack || String(e)));
