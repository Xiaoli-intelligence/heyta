#!/usr/bin/env node
/**
 * `deploy:ssh` —— 把 heyta 服务端发布改成"SSH 送源码 + 远端建镜像 + 沙箱先验"
 * ============================================================================
 *
 * 与旧路（`docs/runbooks/deployment.md` §3.8）的差别**只有一处是本质的**：
 * 每一步都写清"这一趟不许碰代理"，并且带一条会红的判据。
 *
 *   | 环节 | 旧路 | 这条路 |
 *   |---|---|---|
 *   | 源码送达 | `git archive HEAD` + `scp`（本来就是 SSH） | 同一动作，但打包清单**从 `server/image-inputs.txt` 读**并与 Dockerfile 的 COPY 对账 |
 *   | 依赖 | `NPM_REGISTRY=npmmirror`（这台直连实测 9.4 MB/s） | 同上，且 proxy build-arg 显式置空 |
 *   | 基础镜像 | dockerd 配了 mihomo ⇒ **拉取即代理字节** | 🔴 只允许用**机器上已有**的 tag；不在就拒绝继续，不偷偷拉 |
 *   | 迁移 | 一次性容器里 `scripts/migrate-deploy.sh` | 同一脚本；**绝不** `prisma migrate deploy`（AGENTS §4：CONCURRENTLY 与事务块） |
 *   | 换容器 | `deploy.sh` 会拉起整个 compose 栈（含必然起不来的 caddy） | 只碰我建的那几枚容器，名字带 run id |
 *   | 验证 | 装完人看一眼 | 先打**沙箱**：一次性 Postgres + 一次性 app，迁移从空库跑通 + `/health` + **镜像里印的 revision == 我送出去的那个 commit** |
 *
 * 🔴 为什么"内容对账"是承重的（AGENTS §7 第 82 条）
 * ------------------------------------------------
 * `reinstall:all` 的 Windows 段曾经**判据全绿而装的是三天前的旧树**。
 * 那一族的共同点是"流程里缺了同步/对账这一步，而缺了它的表现与一切正常完全一样"。
 * 这里每条传输都带 sha256，且**对不上就拒绝继续**，不是警告。
 *
 * 🔴 生产路径默认**不执行**
 * -----------------------
 * 默认是 `--sandbox`：只在临时容器里验证，不碰线上任何服务。
 * 真要换线上容器需要 `--apply --yes-production` 两个旗标同时给 ——
 * 因为它会：load 覆盖在用的 tag、跑迁移（写生产库）、重启 `supersync-server`。
 * 这三件事的**影响与回退**必须是人拍的，不是脚本顺手做的。
 *
 * 用法：
 *   node scripts/deploy-ssh.mjs                          # 沙箱验 HEAD（默认，安全）
 *   node scripts/deploy-ssh.mjs --ref <sha>              # 沙箱验指定提交
 *   node scripts/deploy-ssh.mjs --dry-run                # 只打印计划，一个字节都不写
 *   node scripts/deploy-ssh.mjs --env staging --apply    # 发 Staging（独立目录/域名/端口，无需 --yes-production）
 *   node scripts/deploy-ssh.mjs --apply --yes-production # 真发生产（要人明确授权）
 *   `--rollback` 当前未实现；不要把它当作生产回滚命令使用。
 *
 * `--env staging|production`（默认 production）：
 *   · production：远程目录 `~/heyta`、域名 `heyta.waytofuture.cn`、宿主端口 1900、镜像 `supersync:local`；
 *     `--apply` 必须同时给 `--yes-production`。
 *   · staging：远程目录 `~/heyta-staging`、域名 `staging.heyta.waytofuture.cn`、宿主端口 1910、
 *     镜像 `supersync:staging`，并使用 `server/.env.staging` 作为 compose 环境文件。
 *
 * 环境变量：
 *   HEYTA_DEPLOY_HOST   默认 `ubuntu-jcli`（= finlaw）
 *   HEYTA_DEPLOY_DIR    生产目录，默认 `~/heyta`（脚本从不动它，除非 --apply）
 *   HEYTA_STAGING_DEPLOY_DIR  Staging 目录，默认 `~/heyta-staging`（与生产互不覆盖）
 *   HEYTA_DEPLOY_SANDBOX_DIR 沙箱根，默认 `~/heyta-deploy-sandbox`
 *   HEYTA_SANDBOX_KEEP_RUNS  沙箱轮次保留数（含本趟），默认 2；旧轮次每轮约 530 MB
 *   HEYTA_LOCAL_STAGING_KEEP_HOURS  只清超过这么多小时的本地暂存 tar，默认 1
 *   PRISMA_ENGINES_MIRROR  Prisma 引擎源，默认 `https://binaries.prisma.sh`
 *
 * 🔴 「先清旧的、可回收的，再创建新的」：
 *   · 本地 `/tmp/heyta-deploy-*.tar.gz` 每趟先清掉旧的（只留本趟与 1 小时内的），送达验完即删本趟；
 *   · 远端 `~/heyta-deploy-sandbox/runs/` 只保留最近 N 轮（默认 2，含本趟）；**两小时内**
 *     的轮次视为可能正在跑（多条会话共用部署机），不删也不计入保留数。
 *   这两处此前都没有清 —— 2026-10-31 实测本机攒了 8 份 tar（约 1.9 GB）、
 *   部署机攒了 15 轮沙箱（6.9 GB）。
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_PRODUCTION_FREE_BYTES, validateCapacity, validateReleaseIdentity } from './heyta-prebuilt-release.mjs';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const A = process.argv.slice(2);
const has = (f) => A.includes(f);
const val = (f, d) => (A.includes(f) ? A[A.indexOf(f) + 1] : d);
const DRY = has('--dry-run');
const APPLY = has('--apply');
const SANDBOX = !APPLY;
const PREPARE = has('--prepare') || has('--remote-build');
const ONLY_APPLY = has('--onlyapply');
const ARTIFACT_DIR_ARG = val('--artifact-dir', '');
const RELEASE_COMMIT = val('--commit', process.env.RELEASE_COMMIT || '');
const RELEASE_RECIPE_COMMIT = val('--recipe-commit', process.env.RELEASE_RECIPE_COMMIT || '');
const EXPECTED_CURRENT_IMAGE = val('--expected-current-image', process.env.HEYTA_EXPECTED_CURRENT_IMAGE || '');
const APK = process.env.APK_MIRROR || 'mirrors.aliyun.com';
const NPM = process.env.NPM_REGISTRY || 'https://registry.npmmirror.com/';
const PRISMA = process.env.PRISMA_ENGINES_MIRROR || 'https://binaries.prisma.sh';
const NODE_IMAGE = process.env.NODE_IMAGE || 'node:24-alpine';
const PG_IMAGE = process.env.POSTGRES_IMAGE || 'postgres:16-alpine';

const run = (bin, a, o = {}) => {
  if (DRY && !o.always) {
    console.log(`   [dry-run] ${bin} ${a.join(' ')}`.slice(0, 220));
    return { status: o.fakeStatus ?? 0, stdout: o.fakeStdout ?? '', stderr: '' };
  }
  const r = spawnSync(bin, a, { encoding: 'utf8', cwd: REPO, maxBuffer: 64 * 1024 * 1024, ...o });
  return { status: r.status ?? 127, stdout: r.stdout || '', stderr: r.stderr || '' };
};
// 🔴 沙箱环境（DSH workspace-write）里 ~/.ssh 不可写：OpenSSH 默认 ControlMaster 会在
// `~/.ssh/cm-*.sock` 建会话复用 socket，报 `unix_listener: cannot bind ... Operation not permitted`。
// 这里显式关掉复用（ControlMaster=no / ControlPath=none），行为与逐条直连逐字相同。
const SSH_OPTS = ['-o', 'ConnectTimeout=20', '-o', 'BatchMode=yes', '-o', 'ControlMaster=no', '-o', 'ControlPath=none'];
const ssh = (c, o = {}) => run('ssh', [...SSH_OPTS, HOST, c], o);
const die = (step, detail, extra = '') => {
  console.log(`\n🔴 ${step}\n   ${detail}`);
  if (extra) console.log(extra);
  console.log('\n   拒绝继续。');
  process.exit(1);
};
const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const SHARED_REMOTE_BUILD_SHA = '6ca8b3c8df62b0ccf84f9a60d506e9db586925f660f82a047a178c765792a478';

function findRemoteRunner() {
  const common = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { always: true }).stdout.trim();
  const commonRoot = common ? dirname(common) : resolve(REPO, '..');
  const candidates = [
    process.env.REMOTE_BUILD_RUNNER,
    resolve(commonRoot, '../_shared/scripts/remote_build.py'),
    resolve(REPO, '../_shared/scripts/remote_build.py'),
  ].filter(Boolean);
  const runner = candidates.find((candidate) => existsSync(candidate));
  if (!runner) die('找不到 remote_build.py', candidates.join('\n'));
  return runner;
}

function managedArtifactDir(value) {
  const candidate = resolve(value);
  const rel = relative(MANAGED_ARTIFACT_ROOT, candidate);
  return isAbsolute(rel) || rel.startsWith('..') || rel.split('/').length !== 1 || !/^[0-9a-f]{64}$/.test(rel)
    ? null : candidate;
}

function artifactManifestPath(directory) {
  return join(dirname(directory), `${directory.split('/').pop()}.manifest.json`);
}

function verifyPreparedArtifact(directory, commit, recipeCommit) {
  const managed = managedArtifactDir(directory);
  if (!managed) die('制品目录不受管', `只接受 ${MANAGED_ARTIFACT_ROOT}/<64hex> 下的 remote_build.py 制品。`);
  const runner = findRemoteRunner();
  if (sha256(runner) !== SHARED_REMOTE_BUILD_SHA) die('共享 remote_build.py 版本不受管', `expected=${SHARED_REMOTE_BUILD_SHA}`);
  const profile = resolve(REPO, 'deploy/remote-build-server.json');
  const manifest = artifactManifestPath(managed);
  const verified = run('python3', [runner, 'verify-artifact', '--root', REPO, '--commit', commit,
    '--profile', profile, '--profile-commit', recipeCommit, '--artifact-dir', managed, '--manifest', manifest]);
  if (verified.status !== 0) die('Linuxdev 制品本地复验失败', (verified.stderr || '').slice(-3000));
  const imageTar = resolve(managed, '.remote-release/supersync-image.tar');
  const imageIid = resolve(managed, '.remote-release/image.iid');
  if (!existsSync(imageTar)) die('Linuxdev 制品缺少服务端镜像归档', imageTar);
  if (!existsSync(imageIid)) die('Linuxdev 制品缺少镜像配置摘要', imageIid);
  let provenance = {};
  if (!DRY) {
    try { provenance = JSON.parse((verified.stdout || '').trim().split(/\n/).pop()); } catch (error) {
      die('Linuxdev 制品验证回执无效', error.message);
    }
  }
  if (!DRY && (!/^[0-9a-f]{40}$/.test(provenance.source_commit || '') || !/^[0-9a-f]{64}$/.test(provenance.fingerprint || ''))) {
    die('Linuxdev 制品缺少真实 source_commit', JSON.stringify(provenance));
  }
  const imageRef = `supersync:heyta-${provenance.fingerprint}`;
  try { validateReleaseIdentity({ sourceCommit: provenance.source_commit, fingerprint: provenance.fingerprint, imageRef }); }
  catch (error) { die('制品身份门禁', error.message); }
  return { directory: managed, imageTar, imageIid, manifest, sourceCommit: provenance.source_commit || '', fingerprint: provenance.fingerprint || '', imageRef };
}

function prepareRemoteArtifact(commit, recipeCommit) {
  const runner = findRemoteRunner();
  if (sha256(runner) !== SHARED_REMOTE_BUILD_SHA) die('共享 remote_build.py 版本不受管', `expected=${SHARED_REMOTE_BUILD_SHA}`);
  const profile = resolve(REPO, 'deploy/remote-build-server.json');
  if (DRY) {
    console.log(`   [dry-run] python3 ${runner} build --root ${REPO} --commit ${commit} --profile-commit ${recipeCommit} --profile ${profile} --host ${process.env.REMOTE_BUILD_HOST || 'linux-dev-oob'}`);
    return;
  }
  const result = run('python3', [runner, 'build', '--root', REPO, '--commit', commit,
    '--profile', profile, '--profile-commit', recipeCommit, '--host', process.env.REMOTE_BUILD_HOST || 'linux-dev-oob']);
  if (result.status !== 0) die('Linuxdev 服务端构建失败', (result.stderr || '').slice(-3000));
  let receipt;
  try { receipt = JSON.parse(result.stdout.trim().split(/\n/).pop()); } catch (error) {
    die('Linuxdev 回执无效', `${error.message}\n${result.stdout}`);
  }
  if (!receipt.artifact_dir || !/^[0-9a-f]{40}$/.test(receipt.source_commit || '')) die('Linuxdev 回执来源不一致', JSON.stringify(receipt));
  const verified = verifyPreparedArtifact(receipt.artifact_dir, commit, RELEASE_RECIPE_COMMIT);
  console.log(`✅ Linuxdev 固定提交 ${commit} 制品已准备：${verified.directory}（cache_hit=${receipt.cache_hit}）`);
  return verified;
}

const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
// 预构建阶段的多行脚本显式交给 bash -c，避免 SSH 登录 shell 对数组和 set -e 的解释漂移。
const sshScript = (script, options = {}) => run('ssh', [...SSH_OPTS, HOST, 'bash', '-c', shQuote(script)], options);

function remoteAbsoluteDeployDir() {
  if (DEPLOY_DIR.startsWith('/')) return DEPLOY_DIR;
  if (DEPLOY_DIR.startsWith('~/')) return `/home/ubuntu/${DEPLOY_DIR.slice(2)}`;
  die('远程部署目录必须是绝对路径', DEPLOY_DIR);
}

function uploadPreparedImage(artifact) {
  const shared = resolve(dirname(findRemoteRunner()), 'release_artifacts.py');
  const digest = sha256(artifact.imageTar);
  const expectedIid = readFileSync(artifact.imageIid, 'utf8').trim();
  if (!/^sha256:[0-9a-f]{64}$/.test(expectedIid)) die('镜像配置摘要无效', expectedIid);
  const destination = `${remoteAbsoluteDeployDir()}/.release/incoming/${artifact.fingerprint}-${digest}.tar`;
  const archiveBytes = statSync(artifact.imageTar).size;
  const archiveValidator = process.env.HEYTA_DOCKER_ARCHIVE || resolve(dirname(findRemoteRunner()), 'docker_archive.py');
  if (!existsSync(archiveValidator)) die('共享 docker_archive.py 缺失', archiveValidator);
  // 归档身份必须在任何 SSH/sync 前完成校验。docker_archive.py 校验 OCI 内容、layer
  // 和 provenance；这里额外核对 Docker save 的 RepoTags 是且仅是本次受管引用，防止
  // docker load 顺带覆盖 supersync:local 或其它 tag。
  const archiveTags = run('python3', ['-c', `
import json, sys, tarfile
MAX_MANIFEST_BYTES = 16 * 1024 * 1024
with tarfile.open(sys.argv[1], 'r:*') as tf:
    entries = [member for member in tf.getmembers() if member.name == 'manifest.json']
    if len(entries) != 1 or not entries[0].isreg() or entries[0].size < 0 or entries[0].size > MAX_MANIFEST_BYTES:
        raise SystemExit('Docker save manifest.json 缺失、重复、类型非法或过大')
    stream = tf.extractfile(entries[0])
    if stream is None:
        raise SystemExit('Docker save manifest.json 不可读取')
    raw = stream.read(MAX_MANIFEST_BYTES + 1)
    if len(raw) > MAX_MANIFEST_BYTES:
        raise SystemExit('Docker save manifest.json 超过 16MiB')
try:
    manifest = json.loads(raw.decode('utf-8'))
except (UnicodeDecodeError, json.JSONDecodeError) as exc:
    raise SystemExit('Docker save manifest.json 不是合法 JSON: %s' % exc)
if not isinstance(manifest, list) or len(manifest) != 1 or not isinstance(manifest[0], dict):
    raise SystemExit('Docker save 必须包含单一 manifest')
tags = manifest[0].get('RepoTags')
expected = sys.argv[2]
if tags != [expected]:
    raise SystemExit('RepoTags 不匹配: expected=%r actual=%r' % (expected, tags))
print('REPO_TAGS_OK=' + expected)
`, artifact.imageTar, artifact.imageRef]);
  if (archiveTags.status !== 0) die('Docker 归档 RepoTags 校验失败', (archiveTags.stderr || archiveTags.stdout || '').slice(-3000));
  const archiveCheck = run('python3', [archiveValidator, artifact.imageTar, '--label', `org.opencontainers.image.revision=${artifact.sourceCommit}`]);
  if (archiveCheck.status !== 0) die('Docker 镜像归档校验失败', (archiveCheck.stderr || archiveCheck.stdout || '').slice(-3000));
  const capacity = sshScript(`set -eu
DOCKER_ROOT=$(docker info --format '{{.DockerRootDir}}')
test -n "$DOCKER_ROOT"
for entry in "DOCKER_ROOT:$DOCKER_ROOT" "TMP:/tmp"; do
  label=\${entry%%:*}; path=\${entry#*:}
  free=$(df -Pk "$path" | awk 'NR==2 {printf "%.0f\\n", $4 * 1024}')
  printf '%s_FREE=%s\\n' "$label" "$free"
done`);
  const freeByFs = Object.fromEntries((capacity.stdout || '').trim().split(/\n+/)
    .map((line) => line.split('='))
    .filter(([key, value]) => key && /^\d+$/.test(value))
    .map(([key, value]) => [key, Number(value)]));
  const freeBytes = freeByFs.DOCKER_ROOT_FREE;
  const tmpFreeBytes = freeByFs.TMP_FREE;
  if (!Number.isSafeInteger(freeBytes) || !Number.isSafeInteger(tmpFreeBytes)) die('生产空间预检失败', capacity.stderr || capacity.stdout || 'DockerRootDir/tmp 的 df 无法读取可用空间');
  for (const [name, available] of [['DockerRootDir', freeBytes], ['/tmp', tmpFreeBytes]]) {
    try { validateCapacity({ freeBytes: available, archiveBytes }); } catch (error) { die(`生产空间预检失败（${name}）`, error.message); }
  }
  console.log(`   ✅ 空间预检 DockerRootDir=${freeBytes} bytes /tmp=${tmpFreeBytes} bytes，制品=${archiveBytes} bytes，保留 ${MIN_PRODUCTION_FREE_BYTES} bytes 门槛并预留峰值`);
  const existing = sshScript(`set -eu
IID=$(docker image inspect -f '{{.Id}}' ${shQuote(artifact.imageRef)} 2>/dev/null || true)
REV=$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' ${shQuote(artifact.imageRef)} 2>/dev/null || true)
if [ "$IID" = ${shQuote(expectedIid)} ] && [ "$REV" = ${shQuote(artifact.sourceCommit)} ]; then echo IMAGE_REUSED; fi`);
  if (existing.status === 0 && /IMAGE_REUSED/.test(existing.stdout || '')) {
    console.log(`   ✅ 远端已有同 fingerprint/IID/revision 镜像，复用并跳过传输：${artifact.imageRef}`);
    return { ...artifact, expectedIid, archiveBytes, reused: true };
  }
  const synced = run('python3', [shared, 'sync', '--host', HOST, '--source', artifact.imageTar,
    '--destination', destination, '--sha256', digest]);
  if (synced.status !== 0) die('服务端镜像传输失败', (synced.stderr || '').slice(-2000));
  const loaded = sshScript(`set -eu
docker load --input ${shQuote(destination)} >/tmp/heyta-load.$$
test "$(docker image inspect -f '{{.Id}}' ${shQuote(artifact.imageRef)})" = ${shQuote(expectedIid)}
test "$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' ${shQuote(artifact.imageRef)})" = ${shQuote(artifact.sourceCommit)}
rm -f -- /tmp/heyta-load.$$
echo IMAGE_LOADED`);
  if (loaded.status !== 0 || !/IMAGE_LOADED/.test(loaded.stdout || '')) die('服务端镜像加载或 OCI 身份校验失败', loaded.stderr || loaded.stdout);
  console.log(`   ✅ 已校验并加载 Linuxdev 镜像（sha256=${digest.slice(0, 16)}… ref=${artifact.imageRef}）`);
  return { ...artifact, expectedIid, archiveBytes };
}

function renderApplyCommand(artifact, expectedCurrentImage = EXPECTED_CURRENT_IMAGE) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const rollbackTag = `supersync:heyta-rollback-${stamp}-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  return `set -eu
LOCK=/var/lock/heyta-release.lock; mkdir -p /var/lock; exec 9>"$LOCK"
flock -n 9 || { echo RELEASE_BUSY; exit 42; }
CURRENT=$(docker inspect -f '{{.Image}}' ${shQuote(CONTAINER_NAME)} 2>/dev/null || true)
[ "$CURRENT" = ${shQuote(expectedCurrentImage)} ] || { echo "CURRENT_CAS_MISMATCH=$CURRENT"; exit 43; }
DOCKER_ROOT=$(docker info --format '{{.DockerRootDir}}')
test -n "$DOCKER_ROOT"
FREE=$(df -Pk "$DOCKER_ROOT" | awk 'NR==2 {printf "%.0f\\n", $4 * 1024}')
[ "$FREE" -ge ${MIN_PRODUCTION_FREE_BYTES + Math.ceil((artifact.archiveBytes || 0) * 2)} ] || { echo "CAPACITY_PEAK_FAIL=$FREE"; exit 44; }
test "$(docker image inspect -f '{{.Id}}' ${shQuote(artifact.imageRef)})" = ${shQuote(artifact.expectedIid)}
ROLLBACK_TAG=${shQuote(rollbackTag)}; docker tag "$CURRENT" "$ROLLBACK_TAG"
MIGRATE_ENV=$(mktemp); trap 'rm -f "$MIGRATE_ENV"' EXIT; chmod 600 "$MIGRATE_ENV"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' ${shQuote(CONTAINER_NAME)} >"$MIGRATE_ENV"
docker run --rm --network container:${shQuote(CONTAINER_NAME)} --env-file "$MIGRATE_ENV" --entrypoint sh ${shQuote(artifact.imageRef)} -ec 'sh scripts/migrate-deploy.sh'
PROJECT=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' ${shQuote(CONTAINER_NAME)})
FILES=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' ${shQuote(CONTAINER_NAME)})
[ -n "$PROJECT" ] && [ -n "$FILES" ] || { echo COMPOSE_IDENTITY_MISSING; exit 45; }
COMPOSE_ARGS=(); OLD_IFS="$IFS"; IFS=,; for file in $FILES; do COMPOSE_ARGS+=("-f" "$file"); done; IFS="$OLD_IFS"
ENV_FILE_OPT=''; [ -n ${shQuote(COMPOSE_ENV_FILE)} ] && ENV_FILE_OPT="--env-file ${COMPOSE_ENV_FILE}"
rollback() {
  echo ROLLBACK_START
  SUPERSYNC_IMAGE="$ROLLBACK_TAG" docker compose $ENV_FILE_OPT -p "$PROJECT" "${'$'}{COMPOSE_ARGS[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 120 supersync
  ROLLBACK_RC=$?
  [ "$ROLLBACK_RC" -eq 0 ] || { echo ROLLBACK_FAILED=compose; return 47; }
  ROLLBACK_IMAGE=$(docker inspect -f '{{.Image}}' ${shQuote(CONTAINER_NAME)} 2>/dev/null || true)
  [ "$ROLLBACK_IMAGE" = "$CURRENT" ] || { echo ROLLBACK_FAILED=image; return 47; }
  ROLLBACK_CODE=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 ${shQuote(HEALTH_URL)} || true)
  [ "$ROLLBACK_CODE" = 200 ] || { echo ROLLBACK_FAILED=health:$ROLLBACK_CODE; return 47; }
  echo ROLLBACK_DONE
}
set +e; SUPERSYNC_IMAGE=${shQuote(artifact.imageRef)} docker compose $ENV_FILE_OPT -p "$PROJECT" "${'$'}{COMPOSE_ARGS[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 120 supersync; SWAP_RC=$?
if [ "$SWAP_RC" -ne 0 ]; then rollback; ROLLBACK_RC=$?; [ "$ROLLBACK_RC" -eq 0 ] || exit "$ROLLBACK_RC"; exit "$SWAP_RC"; fi
INSTALLED_IMAGE=$(docker inspect -f '{{.Image}}' ${shQuote(CONTAINER_NAME)} 2>/dev/null || true)
if [ "$INSTALLED_IMAGE" != ${shQuote(artifact.expectedIid)} ]; then
  echo "INSTALLED_IMAGE_MISMATCH=$INSTALLED_IMAGE"; rollback; ROLLBACK_RC=$?; [ "$ROLLBACK_RC" -eq 0 ] || exit "$ROLLBACK_RC"; exit 48
fi
for i in $(seq 1 20); do CODE=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 ${shQuote(HEALTH_URL)}); [ "$CODE" = 200 ] && break; sleep 3; done
if [ "${'$'}{CODE:-}" != 200 ]; then rollback; ROLLBACK_RC=$?; [ "$ROLLBACK_RC" -eq 0 ] || exit "$ROLLBACK_RC"; exit 46; fi
set -e; docker tag ${shQuote(artifact.imageRef)} ${shQuote(IMAGE_NAME)}
echo RELEASE_APPLIED image=${artifact.imageRef} rollback=${'$'}ROLLBACK_TAG health=200`;
}

function applyPreparedImage(artifact) {
  if (!/^sha256:[0-9a-f]{64}$/.test(EXPECTED_CURRENT_IMAGE || '')) die('onlyapply 缺少现网 CAS', '--expected-current-image 必须传当前 supersync 容器的完整 image digest。');
  const command = renderApplyCommand(artifact);
  const result = sshScript(command);
  console.log((result.stdout || '').trim().split('\n').map((line) => `   ${line}`).join('\n'));
  if (result.status !== 0) die('onlyapply 发布失败', '已尝试按锁、CAS、迁移、健康检查顺序执行；若看到 ROLLBACK_DONE，旧容器已恢复。', result.stderr || result.stdout);
}

/* ── 目标环境：默认 production，但默认不 apply（--apply 才碰线上） ──────────
 * `--env staging` 使用完全独立的远程目录、域名与端口；生产必须 `--yes-production`。
 */
const TARGET_ENV = val('--env', process.env.HEYTA_DEPLOY_ENV || 'production');
if (TARGET_ENV !== 'staging' && TARGET_ENV !== 'production') {
  die(
    '参数 --env',
    `只接受 staging 或 production（读到：${JSON.stringify(TARGET_ENV)}）`,
    '   默认 production；--env staging 会用独立的远程目录、域名与端口。',
  );
}
const IS_STAGING = TARGET_ENV === 'staging';
const HOST = process.env.HEYTA_DEPLOY_HOST || 'ubuntu-jcli';
const SBX = process.env.HEYTA_DEPLOY_SANDBOX_DIR || '~/heyta-deploy-sandbox';
const DEPLOY_DIR = IS_STAGING
  ? process.env.HEYTA_STAGING_DEPLOY_DIR || '~/heyta-staging'
  : process.env.HEYTA_DEPLOY_DIR || '~/heyta';
const TARGET_DOMAIN = IS_STAGING ? 'staging.heyta.waytofuture.cn' : 'heyta.waytofuture.cn';
const TARGET_HOST_PORT = IS_STAGING ? 1910 : 1900;
// Staging 不发布 80/443，直接从宿主机回环 1910 取健康；生产走边缘 Caddy 的域名。
const HEALTH_URL = IS_STAGING
  ? `http://127.0.0.1:${TARGET_HOST_PORT}/health`
  : `https://${TARGET_DOMAIN}/health`;
const CONTAINER_NAME = IS_STAGING ? 'heyta-staging-server' : 'supersync-server';
const IMAGE_NAME = IS_STAGING ? 'supersync:staging' : 'supersync:local';
const ROLLBACK_REPO = IS_STAGING ? 'supersync-staging' : 'supersync';
const COMPOSE_ENV_FILE = IS_STAGING ? '.env.staging' : '';
const MANAGED_ARTIFACT_ROOT = resolve(REPO, '..', '.remote-build-artifacts', 'heyta-server-image');

if (process.env.HEYTA_TEST_RENDER_APPLY === '1') {
  console.log(renderApplyCommand({
    imageRef: 'supersync:heyta-' + 'a'.repeat(64),
    expectedIid: 'sha256:' + 'b'.repeat(64),
    archiveBytes: 1024,
  }, 'sha256:' + 'c'.repeat(64)));
  process.exit(0);
}

/**
 * 沙箱轮次保留数（含本趟）。旧轮次每轮约 530 MB，此前无人清理 ⇒ 2026-10-31 实测
 * 15 轮攒了 6.9 GB。默认保留 2 轮（本趟 + 上一次，够对比一次回归）；
 * `HEYTA_SANDBOX_KEEP_RUNS=1` 只留本趟。
 */
const KEEP_RUNS = (() => {
  const raw = process.env.HEYTA_SANDBOX_KEEP_RUNS || '2';
  if (!/^[0-9]+$/.test(raw) || Number(raw) < 1) {
    die(
      '参数',
      `HEYTA_SANDBOX_KEEP_RUNS 要是 ≥1 的整数（读到：${raw}）`,
      '   0 会让"本趟也要被下一趟删掉"——保留策略至少留 1。'
    );
  }
  return Number(raw);
})();

/**
 * 本地暂存归档的"够旧"门槛（小时）。多条会话可能共用一个检出：另一条会话
 * 正在跑的部署，它的 tar 就在 /tmp —— 按文件名删会直接毁掉在途那一份。
 * 一场部署是分钟级，1 小时足够把"在途"与"残留"分开。
 */
const STAGING_KEEP_HOURS = (() => {
  const raw = process.env.HEYTA_LOCAL_STAGING_KEEP_HOURS || '1';
  if (!/^[0-9]+$/.test(raw)) {
    die('参数', `HEYTA_LOCAL_STAGING_KEEP_HOURS 要是非负整数（读到：${raw}）`);
  }
  return Number(raw);
})();

/** 先清旧的本地暂存归档，再创建本趟那个（当前路径与"新鲜"的都不动）。 */
function pruneLocalStagingArchives(current) {
  let names;
  try {
    names = readdirSync('/tmp');
  } catch {
    return;
  }
  let n = 0;
  for (const name of names) {
    if (!/^heyta-deploy-.*\.tar\.gz$/.test(name)) continue;
    const p = `/tmp/${name}`;
    if (p === current) continue;
    try {
      if (Date.now() - statSync(p).mtimeMs < STAGING_KEEP_HOURS * 3600 * 1000) continue;
      unlinkSync(p);
      n += 1;
    } catch {}
  }
  if (n > 0) console.log(`   🗑 清掉 ${n} 份旧的本地暂存归档（保留本趟与 ${STAGING_KEEP_HOURS} 小时内的）`);
}

/**
 * 远端沙箱只保留最近 KEEP_RUNS 轮：本趟创建之后正好占满。
 * 🔴 2 小时内的轮次视为**可能正在跑**（多条会话共用一台部署机），不删也不计入保留数。
 */
function pruneSandboxRuns() {
  const list = ssh(
    `find ${SBX}/runs -mindepth 1 -maxdepth 1 -type d -mmin +120 -printf '%f\\n' 2>/dev/null || true`
  );
  const names = (list.stdout || '')
    .split('\n')
    .map((s) => s.trim())
    .filter((n) => /^[0-9]{8}T[0-9]{6}-[0-9a-f]{6,}(-dirty)?$/.test(n))
    .sort();
  const keepOld = Math.max(0, KEEP_RUNS - 1);
  const drop = names.slice(0, Math.max(0, names.length - keepOld));
  if (drop.length === 0) return;
  const r = ssh(`rm -rf -- ${drop.map((n) => `${SBX}/runs/${n}`).join(' ')}`);
  if (r.status !== 0) {
    console.log(`   ⚠️ 旧沙箱轮次没删干净：${(r.stderr || '').slice(0, 160)}`);
  } else {
    console.log(`   🗑 清掉 ${drop.length} 轮旧沙箱（保留最近 ${KEEP_RUNS} 轮，含本趟）`);
  }
}

if (APPLY && !IS_STAGING && !has('--yes-production')) {
  die(
    '授权闸门',
    `--env production --apply 会覆盖在用的镜像 tag、写生产库、重启 ${CONTAINER_NAME}。三个都不可逆或影响可用性。`,
    '   要真做，请 `--apply --yes-production --env production` 三个旗标同时给（由人拍，不由脚本顺手做）。',
  );
}
if (APPLY && !IS_STAGING && !ONLY_APPLY) {
  die('生产发布必须使用固定制品', '生产 --apply 禁止落入源码上传/远端 docker build 路径；请先 --prepare，再用 --onlyapply --artifact-dir --expected-current-image 应用。');
}

if (PREPARE && APPLY) die('参数冲突', '--prepare 只生成 Linuxdev 制品，不能同时切换环境。');
if (ONLY_APPLY && !APPLY) die('--onlyapply 需要 --apply', '它只允许复用已验证的 Linuxdev 制品执行切换。');
if (ONLY_APPLY && !ARTIFACT_DIR_ARG) die('--onlyapply 缺少 --artifact-dir', '请传入 prepare 回执中的隔离制品目录。');
if (ONLY_APPLY && !RELEASE_COMMIT) die('--onlyapply 缺少 --commit', '复用制品必须绑定完整 40 位提交。');
if (ONLY_APPLY && !/^[0-9a-f]{40}$/.test(RELEASE_COMMIT)) {
  die('--commit 格式错误', '只接受完整 40 位小写 Git SHA。');
}

if (APPLY && IS_STAGING) {
  console.log(
    `🔐 目标环境：staging（独立目录 ${DEPLOY_DIR}、域名 ${TARGET_DOMAIN}、端口 ${TARGET_HOST_PORT}）`,
  );
}

if (has('--rollback')) {
  die(
    '回滚参数',
    '--rollback 当前未实现，已拒绝继续；它不能安全地把生产切回旧镜像。',
    '   请由发布负责人按 runbook 的人工回滚步骤操作，不要把此参数当作已实现的生产路径。',
  );
}

// 预构建与生产应用在入口层分离：onlyapply 不会落入旧的源码上传/本机构建路径。
if (PREPARE || ONLY_APPLY) {
  const requestedCommit = RELEASE_COMMIT || run('git', ['rev-parse', 'HEAD'], { always: true }).stdout.trim();
  const recipeCommit = RELEASE_RECIPE_COMMIT || run('git', ['rev-parse', 'HEAD'], { always: true }).stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(requestedCommit) || !/^[0-9a-f]{40}$/.test(recipeCommit)) die('固定提交参数无效', 'source 与 recipe 都必须是完整 40 位小写 SHA。');
  if (PREPARE && (APPLY || ONLY_APPLY)) die('参数冲突', '--prepare 只生成 Linuxdev 制品，不能同时切换环境。');
  if (ONLY_APPLY && (!APPLY || !ARTIFACT_DIR_ARG)) die('onlyapply 参数不完整', '需要 --apply --artifact-dir <受管目录> --commit <40位SHA>。');
  if (ONLY_APPLY && !RELEASE_COMMIT) die('onlyapply 缺少 --commit', '不能把当前工作树 HEAD 当作制品来源。');
  if (PREPARE) {
    console.log(`步骤 0：Linuxdev 预构建 source=${requestedCommit} recipe=${recipeCommit}`);
    if (!DRY) prepareRemoteArtifact(requestedCommit, recipeCommit);
    else console.log('   [dry-run] 不连接 Linuxdev、不写制品目录');
    process.exit(0);
  }
  console.log(`步骤 0：复用已验证 Linuxdev 制品 source=${requestedCommit}`);
  const artifact = verifyPreparedArtifact(ARTIFACT_DIR_ARG, requestedCommit, recipeCommit);
  if (!DRY) applyPreparedImage(uploadPreparedImage(artifact));
  else console.log(`   [dry-run] onlyapply 将校验 manifest/SHA/CAS/容量后加载 ${artifact.imageRef}，不写远端`);
  process.exit(0);
}

/* ── 步骤 1：打包清单从 server/image-inputs.txt 读，并与 Dockerfile 的 COPY 对账 ── */
// 🔴 两份清单曾经差一次提交就是"跑旧镜像配新迁移"那类事故（image-inputs.txt 文件头原话）。
//    现在不在这里抄第三份 —— 读那两份、逐字比、不等就停。
const inputsRaw = readFileSync(join(REPO, 'server/image-inputs.txt'), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.trim().startsWith('#'));
// 清单里的路径**相对 server/**，且用 `../` 上跳。归一到仓库根相对：
const inputs = inputsRaw.map((p) => posix.normalize(posix.join('server', p.trim()))).filter((p) => p !== '.' && !p.startsWith('..'));
if (inputs.length === 0) die('步骤 1（清单）', 'server/image-inputs.txt 读空 —— 没有这份清单，revision 核对与脏树检查都是空的。');
const missing = inputs.filter((p) => !existsSync(join(REPO, p)));
if (missing.length) die('步骤 1（清单）', `清单里有 ${missing.length} 项在仓库里不存在：\n   - ${missing.join('\n   - ')}`, '   ⚠️ 不存在的 pathspec **不会报错，是被静默忽略**（那份清单自己的告诫）—— 所以这里必须响亮失败。');

// Dockerfile 真正 COPY 的源路径。先合并反斜线续行，再只解析行首的 COPY；
// 不能用跨行正则，否则 Dockerfile 里的长注释会被吞进源路径集合。
const dockerfile = readFileSync(join(REPO, 'server/Dockerfile'), 'utf8');
const dockerLogicalLines = [];
let logical = '';
for (const physical of dockerfile.split(/\r?\n/)) {
  const line = physical.trim();
  if (!logical && (!line || line.startsWith('#'))) continue;
  if (line.endsWith('\\')) {
    logical += `${line.slice(0, -1)} `;
  } else {
    dockerLogicalLines.push(`${logical}${line}`.trim());
    logical = '';
  }
}
if (logical) dockerLogicalLines.push(logical.trim());

const shellTokens = (source) => {
  const tokens = [];
  let token = '';
  let quote = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = '';
      else if (ch === '\\' && quote === '"' && i + 1 < source.length) token += source[++i];
      else token += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (token) {
        tokens.push(token);
        token = '';
      }
    } else if (ch === '\\' && i + 1 < source.length) {
      token += source[++i];
    } else {
      token += ch;
    }
  }
  if (quote) throw new Error('未闭合引号');
  if (token) tokens.push(token);
  return tokens;
};

const dockerCopy = [];
for (const line of dockerLogicalLines) {
  const match = line.match(/^COPY\s+(.+)$/i);
  if (!match) continue;
  const rest = match[1].trim();
  let tokens;
  if (rest.startsWith('[')) {
    try {
      tokens = JSON.parse(rest);
    } catch (error) {
      die('步骤 1（Dockerfile COPY）', `COPY 的 JSON 数组无法解析：${error.message}`);
    }
    if (!Array.isArray(tokens) || tokens.some((token) => typeof token !== 'string')) {
      die('步骤 1（Dockerfile COPY）', 'COPY 的 JSON 数组必须全是字符串。');
    }
  } else {
    try {
      tokens = shellTokens(rest);
    } catch (error) {
      die('步骤 1（Dockerfile COPY）', `COPY 的 shell 形式无法解析：${error.message}`);
    }
  }

  let optionEnd = 0;
  let fromStage = false;
  while (optionEnd < tokens.length && tokens[optionEnd].startsWith('--')) {
    if (tokens[optionEnd] === '--from' || tokens[optionEnd].startsWith('--from=')) fromStage = true;
    optionEnd += 1;
  }
  if (fromStage) continue;
  const sources = tokens.slice(optionEnd, -1);
  if (sources.length === 0) die('步骤 1（Dockerfile COPY）', `COPY 缺少源路径：${line}`);
  dockerCopy.push(...sources);
}

const copySet = new Set(
  dockerCopy
    .filter((token) => !token.startsWith('/') && !token.includes('$'))
    .map((token) => posix.normalize(token.replace(/\/$/, '')))
    .filter(Boolean),
);
// 只要求 Dockerfile 的真实输入被清单覆盖。清单还包含 workflow、.dockerignore 等
// revision 对账输入，它们不一定会被 COPY，不能反过来要求出现在 Dockerfile 中。
const inputsSet = new Set(inputs);
const onlyInDocker = [...copySet].filter((source) => {
  for (const input of inputsSet) {
    if (source === input || source.startsWith(`${input}/`)) return false;
  }
  return true;
});
if (onlyInDocker.length) {
  die(
    '步骤 1（两份清单对账）',
    `Dockerfile COPY 的源未被 image-inputs.txt 覆盖：\n   ${onlyInDocker.join('\n   ')}`,
    '   后果写在 image-inputs.txt 文件头：revision 标签会算出一个"看起来最新"的 commit，而镜像里其实是旧的前端。'
  );
}
console.log(`步骤 1：打包清单 = server/image-inputs.txt（${inputs.length} 项）；与 Dockerfile 的 COPY 集合对过 ✅`);

/* ── 步骤 2：归档 + .env 硬判据 ── */
const ref = RELEASE_COMMIT || val('--ref', '');
const headSha = run('git', ['rev-parse', ref || 'HEAD'], { always: true }).stdout.trim();
const recipeCommit = RELEASE_RECIPE_COMMIT || run('git', ['rev-parse', 'HEAD'], { always: true }).stdout.trim();
if (!headSha) die('步骤 2', '解析不到 ref');
if ((PREPARE || ONLY_APPLY) && !/^[0-9a-f]{40}$/.test(recipeCommit)) die('步骤 2', '固定制品路径需要完整 recipe commit');
if ((PREPARE || ONLY_APPLY) && !/^[0-9a-f]{40}$/.test(headSha)) die('步骤 2', '固定制品路径需要完整 40 位提交');
if (PREPARE) {
  console.log(`步骤 2：Linuxdev 预构建固定提交 ${headSha}`);
  prepareRemoteArtifact(headSha, recipeCommit);
  process.exit(0);
}
const short = headSha.slice(0, 12);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
const runId = `${stamp}-${short}`;
const tar = `/tmp/heyta-deploy-${runId}.tar.gz`;
const preparedArtifact = ONLY_APPLY ? verifyPreparedArtifact(ARTIFACT_DIR_ARG, headSha, recipeCommit) : null;
let localSha = '';
if (ONLY_APPLY) {
  localSha = sha256(preparedArtifact.imageTar);
  console.log(`步骤 2：复用已验证 Linuxdev 镜像归档 sha256=${localSha.slice(0, 16)}…`);
} else {
  // 先清旧的、可回收的暂存归档，再创建本趟那个（它们每份约 233 MiB，此前未回收）。
  if (!DRY) pruneLocalStagingArchives(tar);
  const pack = run('sh', ['-c', `git archive --format=tar.gz -o ${tar} ${ref || 'HEAD'} ${inputs.map((p) => JSON.stringify(p)).join(' ')}`]);
  if (!DRY && (pack.status !== 0 || !existsSync(tar))) die('步骤 2（git archive）', pack.stderr.slice(0, 400) || '没产出归档');
  if (!DRY) {
    const n = Number(run('sh', ['-c', `tar tzf ${tar} | grep -Ec '(^|/)\\.env$' || true`], { always: true }).stdout.trim() || '0');
    if (n > 0) die('步骤 2（.env 自检）', `归档里有 ${n} 枚 .env —— 会覆盖生产配置，停。`);
    console.log(`步骤 2：归档 size=${(statSync(tar).size / 1048576).toFixed(1)} MiB  .env 枚数=${n}（必须 0）✅`);
  }
  localSha = DRY ? '<dry-run>' : sha256(tar);
}

/* ── 步骤 3：SSH 送达 + 🔴 逐字对账 ── */
const DIR = SANDBOX ? `${SBX}/runs/${runId}` : `${DEPLOY_DIR}`;
console.log(`步骤 3：送达 ${HOST}:${DIR}（SSH 22 端口）`);
// 先清旧的沙箱轮次，再创建本趟 —— 保留策略至少留 1（含本趟）。
if (!DRY && SANDBOX) pruneSandboxRuns();
/*
 * 🔴 解包目标是**清空的**，不是复用的（2026-11 实测的一条真事故）。
 *
 * `tar xzf` 只**覆盖**同名文件，**不会删掉**上一轮存在、这一轮已经删掉的文件。
 * 于是 tar 的 sha256 对账完美通过（字节确实是这一趟送的），而 `~/heyta/src` 里
 * 躺着上一轮的 `apps/web/src/features/ai/AiCapture.tsx` 与
 * `features/sync/avatar-key.ts` —— Docker 读的是**这棵脏树**，
 * 构建报的错是"这两个文件引用了已经不存在的词条/导出"，
 * 读起来像"这批代码编译不过"，而真正的成因是**没人清过那个目录**。
 * ⇒ 先清后建；下面解包之后再补一条**树级**对账（字节对 ≠ 树对）。
 */
if (!ONLY_APPLY) ssh(`rm -rf ${DIR}/src && mkdir -p ${DIR}/src`);
if (!ONLY_APPLY) {
const sc = run('scp', ['-q', '-o', 'ConnectTimeout=20', '-o', 'ControlMaster=no', '-o', 'ControlPath=none', tar, `${HOST}:${DIR}/src.tar.gz`]);
if (!DRY && sc.status !== 0) die('步骤 3（scp）', `rc=${sc.status}`, sc.stderr.slice(0, 300));
const rr = ssh(`cd ${DIR} && sha256sum src.tar.gz | cut -d" " -f1`);
const remoteSha = (rr.stdout || '').trim();
if (!DRY && remoteSha !== localSha) {
  die('步骤 3（内容对账）', `本地 sha256 ≠ 远端：\n      local =${localSha.slice(0, 16)}…\n      remote=${remoteSha.slice(0, 16)}…`);
}
if (!DRY) {
  const un = ssh(`cd ${DIR} && tar xzf src.tar.gz -C src && echo UNPACK=OK`);
  if (!/UNPACK=OK/.test(un.stdout)) die('步骤 3（解包）', un.stderr.slice(0, 300));
  console.log(`   ✅ 对账成立 sha256=${localSha.slice(0, 16)}…（两端逐字相同）`);

  /*
   * 🔴 树级对账：解出来的文件集合必须**恰好等于** tar 里的清单。
   *
   * sha256 那一条只证明"我送出去的 tar 与远端那份逐字相同"，它**不覆盖**
   * "远端那棵树里还有没有别的东西"。上一版就是死在这一格：字节全对、树多两个
   * 已删除文件，构建失败三次而每次都指向不同的"代码问题"。
   * `comm -13` = 树里有、tar 里没有 ⇒ 任何一行都必须是陈尸。
   */
  const audit = ssh(
    `cd ${DIR} && tar tzf src.tar.gz | sed 's|^\\./||' | grep -v '/$' | sort > /tmp/ht-tar.list && ` +
      `(cd src && find . -type f | sed 's|^\\./||' | sort) > /tmp/ht-tree.list && ` +
      `comm -13 /tmp/ht-tar.list /tmp/ht-tree.list`,
  );
  const stale = (audit.stdout || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (stale.length > 0) {
    die(
      '步骤 3（树级对账）',
      `解出来的树里有 ${String(stale.length)} 个文件不在 tar 里（陈尸）：\n      ` +
        stale.slice(0, 10).join('\n      '),
      '   ⇒ 这棵树上一轮留下的删除没有被清掉；Docker 会照着脏树构建，\n' +
        '      而报出来的错长得像"这批代码编译不过"。',
    );
  }
  console.log('   ✅ 树级对账成立：解出来的文件集合 == tar 清单（无陈尸）');
  // 送达并验完就不再需要本地这份了（远端已有 src.tar.gz + 解包）。
  try { unlinkSync(tar); } catch {}
} else console.log('   [dry-run] 未传输 ⇒ 对账这一步**没有被验证**');
} else if (!DRY) {
  uploadPreparedImage(preparedArtifact);
}

/* ── 步骤 4：基础镜像必须在机器上（不在就停，不许悄悄 pull） ── */
console.log(`步骤 4：确认基础镜像已在机器上（${NODE_IMAGE}${SANDBOX ? ' / ' + PG_IMAGE : ''}）`);
const needPull = ONLY_APPLY ? [] : (SANDBOX ? [NODE_IMAGE, PG_IMAGE] : [NODE_IMAGE]);
const baseChk = needPull.map((i) => `docker image inspect ${i} >/dev/null 2>&1 && echo "HAVE ${i}" || echo "MISSING ${i}"`).join('; ');
const bc = needPull.length ? ssh(baseChk) : { stdout: '', stderr: '', status: 0 };
const absent = (bc.stdout || '').split('\n').filter((l) => /MISSING/.test(l));
if (absent.length) {
  die(
    '步骤 4（基础镜像）',
    `${absent.join(' / ')} 不在这台机器上。`,
    '   🔴 这台机器的 dockerd 配了走 mihomo 的 proxy ⇒ 在这里 pull 一次就是**代理字节**。\n' +
      '      要补的话请离线 load（`docker save | ssh | docker load`），别在这里 pull。'
  );
}

/* ── 步骤 5：建镜像（proxy build-arg 显式置空 + 国内直连源） ── */
const IMAGE = SANDBOX ? `supersync:canary-${short}` : IMAGE_NAME;
console.log(`步骤 5：构建镜像 → ${IMAGE}（VCS_REF=${short}，PRISMA_ENGINES_MIRROR=${PRISMA}）`);
const proxyArgs = ['http_proxy=', 'https_proxy=', 'HTTP_PROXY=', 'HTTPS_PROXY=', 'all_proxy=', 'ALL_PROXY=']
  .map((a) => `--build-arg ${a}`)
  .join(' ');
if (ONLY_APPLY) {
  console.log('   ✅ 只应用路径不构建，镜像来自已验证 Linuxdev 制品');
} else {
  const build = ssh(
    `cd ${DIR}/src && docker build --network=host ${proxyArgs} \\
       --build-arg NODE_IMAGE=${NODE_IMAGE} --build-arg APK_MIRROR=${APK} \\
       --build-arg NPM_REGISTRY=${NPM} --build-arg PRISMA_ENGINES_MIRROR=${PRISMA} \\
       --build-arg VCS_REF=${headSha} -f server/Dockerfile -t ${IMAGE} . 2>&1 | tail -12; \\
     docker image inspect ${IMAGE} >/dev/null 2>&1 && echo BUILD=OK || echo BUILD=FAIL`
  );
  console.log((build.stdout || '').trim().split('\n').slice(-6).map((l) => '   ' + l).join('\n'));
  if (!DRY && !/BUILD=OK/.test(build.stdout)) {
    die(
      '步骤 5（构建）',
      '镜像没建出来。读法：这一条**曾经两次**是"本地全绿但镜像建不出来"（AGENTS §7 第 75 条）。',
      `   可重试命令（国内 Prisma 镜像）：PRISMA_ENGINES_MIRROR=https://registry.npmmirror.com/-/binary/prisma node scripts/deploy-ssh.mjs${A.filter((arg) => arg !== '--dry-run').length ? ` ${A.filter((arg) => arg !== '--dry-run').join(' ')}` : ''}`,
    );
  }
}
if (!DRY && !ONLY_APPLY) {
  const lbl = ssh(`docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' ${IMAGE}`);
  if ((lbl.stdout || '').trim() !== headSha) {
    die('步骤 5（产物身份）', `镜像里印的 revision ≠ 我送出去的 commit：\n      image=${(lbl.stdout || '').trim()}\n      sent =${headSha}`);
  }
  console.log(`   ✅ 镜像里的 OCI revision 标签 == 送出去的 commit（${short}）`);
}

/* ── 步骤 6：沙箱跑通（一次性 Postgres + 一次性 app），或生产换容器 ── */
if (SANDBOX) {
  const net = `ht-deploy-${runId}`;
  const db = `ht-deploy-${runId}-db`;
  const app = `ht-deploy-${runId}-app`;
  console.log(`步骤 6：沙箱 —— 网络 ${net} / 库 ${db} / 应用 ${app}（都是本脚本创建的，只删这三枚）`);
  const setup = ssh(`
set -e
docker network create ${net} >/dev/null 2>&1 || true
docker run -d --name ${db} --network ${net} --network-alias db \\
  -e POSTGRES_USER=htsandbox -e POSTGRES_PASSWORD=htsandbox -e POSTGRES_DB=htsandbox \\
  --health-cmd='pg_isready -U htsandbox' --health-interval=2s ${PG_IMAGE} >/dev/null
for i in $(seq 1 40); do docker exec ${db} pg_isready -U htsandbox >/dev/null 2>&1 && { echo DB=READY; exit 0; }; sleep 2; done
echo DB=NOT_READY; exit 6`);
  console.log('   ' + (setup.stdout || setup.stderr).trim());
  if (!DRY && setup.status !== 0) die('步骤 6（沙箱库）', '一次性 Postgres 没起来 —— 记环境无效，不记产品失败。');

  // DATABASE_URL 里**没有**任何生产秘密；沙箱口令是固定的占位值，可以出现在日志里。
  const DBURL = 'postgresql://htsandbox:htsandbox@db/htsandbox';
  const mig = ssh(
    `docker run --rm --network ${net} -e DATABASE_URL=${DBURL} --entrypoint sh ${IMAGE} \\
       -c 'echo MIGRATE=started; sh scripts/migrate-deploy.sh >/tmp/migrate.log 2>&1; rc=${'$'}?; tail -12 /tmp/migrate.log; echo MIGRATE_RC=${'$'}rc; exit ${'$'}rc'`
  );
  console.log((mig.stdout || '').trim().split('\n').slice(-8).map((l) => '   ' + l).join('\n'));
  if (!DRY && (mig.status !== 0 || !/MIGRATE_RC=0/.test(mig.stdout))) {
    die('步骤 6（迁移）', 'migrate-deploy.sh 在**空库**上没跑通。这一条与生产无关，是镜像自身的迁移链坏了。');
  }

  const start = ssh(
    `docker run -d --name ${app} --network ${net} \\
       -e DATABASE_URL=${DBURL} -e JWT_SECRET=htsandbox-jwt-for-isolated-tests-only-2026 -e PASSWORD_PEPPER=htsandbox-pepper-for-isolated-tests-only-2026 \\
       -e PUBLIC_URL=http://127.0.0.1:15400 -e PORT=3000 \\
       -e http_proxy= -e https_proxy= -e HTTP_PROXY= -e HTTPS_PROXY= \\
       -p 127.0.0.1:15400:3000 ${IMAGE} >/dev/null && echo APP=STARTED`
  );
  console.log('   ' + (start.stdout || start.stderr).trim());
  const health = ssh(
    `for i in $(seq 1 30); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:15400/health); [ "$c" = "200" ] && { echo HEALTH=200; exit 0; }; sleep 2; done; echo "HEALTH=$c"; docker logs --tail=15 ${app} 2>&1; exit 7`
  );
  console.log('   ' + (health.stdout || '').trim().split('\n').slice(0, 6).map((l) => '   ' + l).join('\n'));
  const cleanup = ssh(`docker rm -f ${app} ${db} >/dev/null 2>&1; docker network rm ${net} >/dev/null 2>&1; echo CLEANUP=OK`);
  console.log('   ' + cleanup.stdout.trim());
  if (!DRY && !/HEALTH=200/.test(health.stdout)) {
    die('步骤 6（健康判据）', '/health 不是 200。命令退出码 0 **不算**这条判据 —— 只有这个读数是。');
  }
  console.log(`\n结论：沙箱 ✅ 镜像可建、迁移可在空库跑通、容器可健康、产物身份可对账。`);
  console.log(`     这一趟**没有**碰${TARGET_ENV === 'staging' ? ' Staging' : '生产'}：${DEPLOY_DIR} 未写、${IMAGE_NAME} 未覆盖、${CONTAINER_NAME} 未重启。`);
  console.log(`     要真发生产：--apply --yes-production（会先留回滚 tag）。`);
  process.exit(0);
}

/* ── 发布路径（production 或 staging）：先留回滚点 → 迁移 → 只换目标容器 → 线上判据 ── */
console.log(`步骤 6（${TARGET_ENV}）：留回滚 tag → 跑迁移 → 只换 ${CONTAINER_NAME} 容器`);
const prod = `
set -e
cd ${DEPLOY_DIR}/server
CUR=$(docker inspect -f '{{.Image}}' ${CONTAINER_NAME} 2>/dev/null || echo none)
echo "ROLLBACK_TARGET=${'$'}{CUR:0:19}"
ROLLBACK_TAG="${ROLLBACK_REPO}:rollback-${stamp}"
if docker image inspect "${'$'}CUR" >/dev/null 2>&1; then
  docker tag "${'$'}CUR" "${'$'}ROLLBACK_TAG"
  echo ROLLBACK_TAG=${'$'}ROLLBACK_TAG
else
  # Docker can retain a running container while pruning its image content store.
  # Export the live filesystem as the rollback source in that case.
  echo ROLLBACK_SOURCE=image-content-missing
  SNAPSHOT_TAR=$(mktemp /tmp/heyta-rollback.XXXXXX.tar)
  docker export ${CONTAINER_NAME} > "${'$'}SNAPSHOT_TAR"
  ROLLBACK_BASE="${'$'}ROLLBACK_TAG-base"
  docker import "${'$'}SNAPSHOT_TAR" "${'$'}ROLLBACK_BASE" >/dev/null
  rm -f "${'$'}SNAPSHOT_TAR"
  ROLLBACK_CONTAINER="heyta-rollback-${stamp}"
  docker create --name "${'$'}ROLLBACK_CONTAINER" \
    --entrypoint docker-entrypoint.sh --user supersync --workdir /app "${'$'}ROLLBACK_BASE" \
    sh -c 'if [ "${'$'}{RUN_MIGRATIONS_ON_STARTUP:-false}" = "true" ]; then sh scripts/migrate-deploy.sh || exit 1; fi; exec node dist/src/index.js' >/dev/null
  docker commit --pause=true "${'$'}ROLLBACK_CONTAINER" "${'$'}ROLLBACK_TAG" >/dev/null
  docker rm "${'$'}ROLLBACK_CONTAINER" >/dev/null
  docker image rm "${'$'}ROLLBACK_BASE" >/dev/null 2>&1 || true
  echo ROLLBACK_TAG=${'$'}ROLLBACK_TAG
fi
# 🔴 迁移在**旧容器还在服务**的时候跑，用的还是**新镜像自带**的那份 migrate-deploy.sh
MIGRATE_RC=0
MIGRATE_ENV=$(mktemp)
chmod 600 "${'$'}MIGRATE_ENV"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' ${CONTAINER_NAME} > "${'$'}MIGRATE_ENV"
docker run --rm --network container:${CONTAINER_NAME} --env-file "${'$'}MIGRATE_ENV" \\
  --entrypoint sh ${IMAGE_NAME} -ec 'sh scripts/migrate-deploy.sh' || MIGRATE_RC=$?
rm -f "${'$'}MIGRATE_ENV"
echo "MIGRATE_RC=$MIGRATE_RC"
[ "$MIGRATE_RC" = "0" ] || { echo "拒绝换容器（迁移未成功，旧容器继续服务）"; exit 8; }
PROJECT=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' ${CONTAINER_NAME})
FILES=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' ${CONTAINER_NAME})
[ -n "$PROJECT" ] && [ -n "$FILES" ] || { echo COMPOSE_IDENTITY_MISSING; exit 10; }
set --
OLD_IFS="$IFS"
IFS=,
for file in $FILES; do set -- "$@" -f "$file"; done
IFS="$OLD_IFS"
ENV_FILE_OPT=""
[ -n "${COMPOSE_ENV_FILE}" ] && ENV_FILE_OPT="--env-file ${COMPOSE_ENV_FILE}"
SUPERSYNC_IMAGE=${IMAGE_NAME} docker compose ${'$'}ENV_FILE_OPT -p "$PROJECT" "$@" up -d --no-deps --no-build --pull never --wait --wait-timeout 120 supersync && echo SWAPPED
EXPECTED_IMAGE=$(docker image inspect -f '{{.Id}}' ${IMAGE_NAME})
ACTUAL_IMAGE=$(docker inspect -f '{{.Image}}' ${CONTAINER_NAME})
[ "$EXPECTED_IMAGE" = "$ACTUAL_IMAGE" ] || { echo INSTALLED_IMAGE_MISMATCH; exit 11; }
echo INSTALLED_IMAGE=OK
for i in $(seq 1 20); do c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 ${HEALTH_URL}); [ "$c" = "200" ] && { echo HEALTH=$c; exit 0; }; sleep 3; done
echo HEALTH=$c; exit 9`;
const pr = ssh(prod);
console.log((pr.stdout || '').trim().split('\n').map((l) => '   ' + l).join('\n'));
if (pr.status !== 0 && pr.stderr) console.log(pr.stderr.trim().slice(-2000));
if (!DRY && pr.status !== 0) die('步骤 6（发布）', `rc=${pr.status} —— 回滚：在服务器上执行 docker tag ${ROLLBACK_REPO}:rollback-${stamp} ${IMAGE_NAME} 再 up -d`);
console.log(`\n线上判据请随后单独取（deployment.md §3.8.1 那五条）；本脚本只证 /health=200 与产物身份。`);
