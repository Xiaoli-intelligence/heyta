import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const deploy = join(root, 'scripts/deploy-ssh.mjs');
const source = readFileSync(deploy, 'utf8');
const profile = readFileSync(join(root, 'deploy/remote-build-server.json'), 'utf8');

const run = (...args) => spawnSync(process.execPath, [deploy, ...args], { cwd: root, encoding: 'utf8' });

const ordinaryApply = run('--apply', '--yes-production');
assert.notEqual(ordinaryApply.status, 0);
assert.match(`${ordinaryApply.stdout}\n${ordinaryApply.stderr}`, /固定制品/);
assert.doesNotMatch(`${ordinaryApply.stdout}\n${ordinaryApply.stderr}`, /ssh -o/);

const untrustedArtifact = run('--onlyapply', '--apply', '--yes-production', '--commit', 'a'.repeat(40), '--recipe-commit', 'b'.repeat(40), '--artifact-dir', '/tmp/not-managed', '--expected-current-image', `sha256:${'c'.repeat(64)}`);
assert.notEqual(untrustedArtifact.status, 0);
assert.match(`${untrustedArtifact.stdout}\n${untrustedArtifact.stderr}`, /制品目录不受管/);
assert.doesNotMatch(`${untrustedArtifact.stdout}\n${untrustedArtifact.stderr}`, /ssh -o/);

assert.match(source, /COMPOSE_ARGS=\(\)/);
assert.match(source, /ROLLBACK_FAILED=/);
assert.match(source, /df -Pk/);
assert.match(source, /docker info --format '\{\{\.DockerRootDir\}\}'/);
assert.match(source, /DOCKER_ROOT_FREE/);
assert.match(source, /INSTALLED_IMAGE_MISMATCH/);
assert.match(source, /const sshScript = .*bash.*-c/);
assert.match(source, /IMAGE_REUSED/);
assert.match(source, /\$\{artifact\.fingerprint\}-\$\{digest\}\.tar/);
assert.match(source, /HEYTA_DOCKER_ARCHIVE/);
assert.match(source, /MAX_MANIFEST_BYTES = 16 \* 1024 \* 1024/);
assert.match(source, /stream\.read\(MAX_MANIFEST_BYTES \+ 1\)/);
assert.match(source, /entries = \[member for member in tf\.getmembers\(\) if member\.name == 'manifest\.json'\]/);
assert.match(profile, /IMAGE_TAG=\\"supersync:heyta-\$\{XIAOLI_BUILD_FINGERPRINT\}\\"/);

console.log('deploy-ssh-prebuilt-contract: production gate, untrusted artifact zero-SSH, rollback argv and image pin contracts passed');
