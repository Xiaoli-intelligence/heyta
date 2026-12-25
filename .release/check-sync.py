"""离线核对客户端自动补传和服务端回执。禁止连接真实服务。"""
import subprocess
import sys

if sys.argv[1:] not in (['test'], ['build']):
    sys.exit('仅支持 test 或 build')
for folder, tests in (
    ('packages/app-host', ['tests/auto-sync.spec.ts']),
    ('server', ['tests/duplicate-operation-precheck.spec.ts', 'tests/causal-full-state-sql.pglite.spec.ts',
                'tests/sync.service.spec.ts', 'tests/request-deduplication.service.spec.ts']),
):
    if sys.argv[1] == 'test':
        command = ['node_modules/.bin/vitest', 'run', *tests]
    elif folder == 'server':
        command = ['node_modules/.bin/tsc', '--noEmit', '--incremental', 'false']
    else:
        command = ['node_modules/.bin/tsc', '-p', 'tsconfig.spec.json', '--noEmit']
    subprocess.run(command, cwd=folder, check=True)
