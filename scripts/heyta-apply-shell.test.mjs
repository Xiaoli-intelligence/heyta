import { strict as assert } from 'node:assert';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const deploy = join(root, 'scripts/deploy-ssh.mjs');
const imageIid = 'sha256:' + 'b'.repeat(64);
const currentIid = 'sha256:' + 'c'.repeat(64);
const imageRef = 'supersync:heyta-' + 'a'.repeat(64);
const rendered = spawnSync(process.execPath, [deploy], {
  cwd: root,
  env: { ...process.env, HEYTA_TEST_RENDER_APPLY: '1' },
  encoding: 'utf8',
});
assert.equal(rendered.status, 0, rendered.stderr);
assert.match(rendered.stdout, /COMPOSE_ARGS=\(\)/);
assert.ok(rendered.stdout.includes('printf "%.0f\\n"'));
const command = rendered.stdout
  .replace('LOCK=/var/lock/heyta-release.lock; mkdir -p /var/lock;', 'LOCK=$LOCK_PATH/heyta-release.lock; mkdir -p "$LOCK_PATH";')

function fixture({ swapRc = 0, rollbackHealth = '200', current = 'sha256:' + 'c'.repeat(64) } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'heyta-apply-shell-'));
  const bin = join(dir, 'bin');
  const log = join(dir, 'calls.log');
  const state = join(dir, 'state');
  const lockPath = join(dir, 'lock');
  const mkdir = spawnSync('mkdir', ['-p', bin], { encoding: 'utf8' });
  assert.equal(mkdir.status, 0);
  writeFileSync(state, current + '\n');
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
set -eu
echo "docker $*" >> "$FAKE_LOG"
if [ "$1" = inspect ] && [ "$2" = -f ]; then
  fmt="$3"; obj="$4"
  case "$fmt" in
    *Image*) cat "$FAKE_STATE" ;;
    *com.docker.compose.project.config_files*) printf '%s\\n' '/srv/a compose.yml,/srv/b.yml' ;;
    *com.docker.compose.project*) printf '%s\\n' 'heyta' ;;
    *Config.Env*) printf '%s\\n' 'DATABASE_URL=postgres://fixture' ;;
    *Labels*) printf '%s\\n' '9360' ;;
    *) printf '%s\\n' '${imageIid}' ;;
  esac
  exit 0
fi
if [ "$1" = image ] && [ "$2" = inspect ]; then printf '%s\\n' '${imageIid}'; exit 0; fi
if [ "$1" = tag ]; then exit 0; fi
if [ "$1" = run ]; then exit 0; fi
if [ "$1" = compose ]; then
  if [ "\${SUPERSYNC_IMAGE:-}" = '${imageRef}' ] && [ "$FAKE_SWAP_RC" -ne 0 ]; then exit "$FAKE_SWAP_RC"; fi
  if [ "\${SUPERSYNC_IMAGE:-}" != '${imageRef}' ]; then printf '%s\\n' '${currentIid}' > "$FAKE_STATE"; fi
  exit 0
fi
exit 0
`);
  writeFileSync(join(bin, 'df'), '#!/bin/sh\nprintf \'Filesystem 1024-blocks Used Available Capacity Mounted on\\nfixture 1 1 100000000 1% /\\n\'\n');
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
if [ "$FAKE_SWAP_RC" -ne 0 ] && [ "${rollbackHealth}" != 200 ]; then printf '%s' '${rollbackHealth}'; else printf '%s' '200'; fi
`);
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n');
  for (const name of ['docker', 'df', 'curl', 'flock']) chmodSync(join(bin, name), 0o755);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_LOG: log,
    FAKE_STATE: state,
    FAKE_SWAP_RC: String(swapRc),
    LOCK_PATH: lockPath,
  };
  return { dir, log, env };
}

function runCase(options, expectedStatus, expectedOutput, forbidden = '') {
  const f = fixture(options);
  try {
    const result = spawnSync('bash', ['-c', command], { cwd: root, env: f.env, encoding: 'utf8' });
    assert.equal(result.status, expectedStatus, `${result.stdout}\n${result.stderr}`);
    assert.match(`${result.stdout}\n${result.stderr}`, expectedOutput);
    if (forbidden) assert.doesNotMatch(readFileSync(f.log, 'utf8'), new RegExp(forbidden));
    return f;
  } finally {
    rmSync(f.dir, { recursive: true, force: true });
  }
}

runCase({}, 0, /RELEASE_APPLIED[\s\S]*health=200/);
runCase({ swapRc: 9 }, 9, /ROLLBACK_DONE/);
runCase({ swapRc: 9, rollbackHealth: '500' }, 47, /ROLLBACK_FAILED=health:500/);
runCase({ current: 'sha256:' + 'd'.repeat(64) }, 43, /CURRENT_CAS_MISMATCH/, 'tag|compose|run');

const compose = readFileSync(join(root, 'server/docker-compose.yml'), 'utf8');
assert.match(compose, /^\s*image:\s*\$\{SUPERSYNC_IMAGE:-supersync:local\}/m);
console.log('heyta-apply-shell: fake docker/compose/curl/df/flock success, swap rollback, rollback failure, CAS zero-mutation and image pin passed');
