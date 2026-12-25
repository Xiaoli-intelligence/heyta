"""由 product-kit/tools/adoption.py 生成。仅验证本仓的可靠执行入口及源码包。"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

CONFIG = ('heyta',
 '.',
 ['python3', '-I', '-B', '.release/check-sync.py', 'test'],
 ['python3', '-I', '-B', '.release/check-sync.py', 'build'],
 ['.release/check-sync.py',
  'packages/app-host/src/auto-sync.ts',
  'packages/app-host/src/product-kit/recovery.ts',
  'packages/app-host/tests/auto-sync.spec.ts',
  'server/src/sync/product-kit/product-kit.json',
  'server/src/sync/product-kit/receipt.ts',
  'server/src/sync/receipt.ts',
  'server/src/sync/services/operation-upload.service.ts',
  'server/src/sync/sync.routes.snapshot-handler.ts',
  'server/src/sync/sync.service.ts',
  'server/tests/causal-full-state-sql.pglite.spec.ts',
  'server/tests/duplicate-operation-precheck.spec.ts',
  'server/tests/request-deduplication.service.spec.ts',
  'server/tests/sync.service.spec.ts'],
 ['passed'])


def main():
    request = json.load(sys.stdin)
    t = request['ticket']
    name, cwd, test, check, paths, markers = CONFIG
    if (request['capability'] not in ('request-idempotency', 'sync-jobs') or request['upgrade'] is not None
            or t['environment'] != 'local' or t['repo'] != name or t['action'] not in ('test', 'build')
            or not set(paths).issubset(request['paths']) or '.release/adapter.py' not in request['paths']):
        sys.exit('仅支持固定范围的本地测试和源码打包')
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD']).decode().strip()
    if (head != t['head'] or head != t['revision'] or Path.cwd() != Path(__file__).resolve().parents[1]
            or subprocess.check_output(['git', 'status', '--porcelain'])):
        sys.exit('需要对应提交的干净检出')
    build = t['action'] == 'build'
    proc = subprocess.run(check if build else test, cwd=cwd, timeout=900, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, env=dict(os.environ, GOPROXY='off', GOWORK='off',
                                                            TALENT_TEST_DSN='', NO_COLOR='1'))
    ok = proc.returncode == 0 and (build or all(s.encode() in proc.stdout for s in markers))
    receipt = dict(t, result='passed' if ok else 'failed', evidence=hashlib.sha256(proc.stdout).hexdigest())
    if ok and build:
        bundle = subprocess.check_output(['git', 'archive', '--format=tar', head, '--', *paths])
        if not any(bundle):
            sys.exit('源码包为空')
        receipt['artifact'] = hashlib.sha256(bundle).hexdigest()
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
