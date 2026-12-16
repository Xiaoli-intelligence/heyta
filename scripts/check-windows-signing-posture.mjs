#!/usr/bin/env node
/**
 * 离线检查 package-msix.ps1 的本机自签流程。清单和证书共用自报本地构建的主体。
 * 只复用机器个人库中主体、友好名匹配，带私钥、未过期且指纹已受信任的证书。
 * 无匹配项时才创建。按主体删除会破坏已有安装的信任关系。
 * 此处只检查仓库脚本形状，机器信任状态与包签名仍以实际安装和验签为准。
 *
 * node scripts/check-windows-signing-posture.mjs
 * node scripts/check-windows-signing-posture.mjs --self-test
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPT = 'apps/desktop-windows/scripts/package-msix.ps1';
const SELF_DECLARING = /\b(?:local build|self-?signed|test|dev)\b|本地|测试/i;

// 只处理仓库脚本实际使用的注释和续行形式。关键语句变形时要求复核。
function statements(source) {
  return source.replace(/\r\n/g, '\n').replace(/<#[\s\S]*?#>/g, '')
    .replace(/^[ \t]*#.*$/gm, '').replace(/[ \t]+#.*$/gm, '')
    .replace(/`[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]+/g, ' ');
}

function checksExit(source, command, variable, result) {
  const invocation = command.exec(source);
  if (!invocation) return false;
  const tail = source.slice(invocation.index + invocation[0].length);
  const guard = new RegExp('^\\s*\\$' + variable + ' = \\$LASTEXITCODE\\s*\\n' +
    '(?: *(?:\\$facts \\+=|\\$sign \\|)[^\\n]*\\n)*' +
    ' *if *\\(\\$' + variable + ' -ne 0\\) *\\{((?:[^{}]|\\{[^{}]*\\})*)\\}', 'i').exec(tail);
  return guard !== null && guard[1].includes("$facts += 'RESULT=" + result + "'")
    && /(?:^|[;\n]) *exit 1\s*$/i.test(guard[1]);
}

export function signingPostureProblems(source) {
  const code = statements(source);
  const problems = [];
  const publisher = /^ *\$publisher = '([^']+)' *$/im.exec(code)?.[1];
  const manifestPublisher = /<Identity\b[^>]*\bPublisher="([^"]*)"/.exec(code)?.[1];
  if (!publisher || !SELF_DECLARING.test(publisher) || (code.match(/\$publisher *=/gi) ?? []).length !== 1)
    problems.push('自签主体必须唯一，且明确标为本地或测试构建。');
  if (manifestPublisher !== '$publisher')
    problems.push('清单 Publisher 必须直接引用同一个 $publisher。');

  // 证书管道可能跨行。保留构建目录和日志文件的常规清理。
  const pipelines = code.replace(/Where-Object *\{[^{}]*\}/gi, (block) => block.replace(/\n/g, ' '))
    .replace(/\s*\|\s*/g, ' | ').split(/[;\n]/);
  const deletes = pipelines.some((line) => /\b(?:Remove-Item|rm|del)\b/i.test(line)
    && /Cert:\\|\$cert\b|\$publisher\b|\$_\.Subject\b/i.test(line));
  if (deletes) problems.push('不得通过管道或证书路径删除本机证书。');

  const lookup = /^ *\$cert = Get-ChildItem Cert:\\LocalMachine\\My \| Where-Object *\{([^{}]*)\} *\| Sort-Object NotAfter -Descending \| Select-Object -First 1 *$/im.exec(code);
  const filters = lookup?.[1].trim().split(/\s+-and\s+/i) ?? [];
  const required = [
    /^\$_\.Subject -eq \$publisher$/i,
    /^\$_\.FriendlyName -eq 'heyta msix local'$/i,
    /^\$_\.HasPrivateKey$/i,
    /^\$_\.NotAfter -gt \(Get-Date\)$/i,
    /^\(Test-Path \("Cert:\\LocalMachine\\TrustedPeople\\" \+ \$_\.Thumbprint\)\)$/i,
  ];
  const reusesTrustedCertificate = filters.length === required.length &&
    required.every((condition) => filters.some((filter) => condition.test(filter)));
  if (!reusesTrustedCertificate)
    problems.push('复用筛选必须同时检查机器个人库、主体、友好名、私钥、有效期和机器受信任库中的同一指纹。');

  const afterLookup = lookup ? code.slice(lookup.index + lookup[0].length) : '';
  const create = /^\s*if *\(-not \$cert\) *\{\s*\$cert = New-SelfSignedCertificate ([^\n]+)\s*\}/i.exec(afterLookup)?.[1];
  if (!create || (code.match(/\bNew-SelfSignedCertificate\b/gi) ?? []).length !== 1 ||
      (code.match(/\$cert *=/gi) ?? []).length !== 2)
    problems.push('只允许在查询后 if (-not $cert) 分支中创建一次证书，禁止无条件重造或覆盖。');
  if (!create || !/-Subject \$publisher(?= )/i.test(create) || !/-FriendlyName 'heyta msix local'/i.test(create) ||
      !/-CertStoreLocation 'Cert:\\LocalMachine\\My'/i.test(create) || !/-KeyUsage DigitalSignature\b/i.test(create) ||
      !/-ErrorAction Stop *$/i.test(create))
    problems.push('新证书必须使用 $publisher 和同一友好名，写入机器个人库，启用数字签名并在失败时停止。');

  const machineStoreSigning = checksExit(code,
    /^ *\$sign = & \$signtool sign \/fd SHA256 \/sm \/sha1 \$cert\.Thumbprint \$msix 2>&1 *$/im,
    'signExit', 'SIGN_FAILED');
  if (!machineStoreSigning)
    problems.push('机器签名必须通过 /sm /sha1 使用选定的证书指纹，立即保存退出码并在失败时中止。');
  if (!/^ *Export-Certificate -Cert \$cert -FilePath \$cerPath -ErrorAction Stop\b/im.test(code) ||
      !/if *\(-not \(Test-Path \("Cert:\\LocalMachine\\TrustedPeople\\" \+ \$cert\.Thumbprint\)\)\) *\{\s*Import-Certificate -FilePath \$cerPath -CertStoreLocation 'Cert:\\LocalMachine\\TrustedPeople' -ErrorAction Stop\b/i.test(code) ||
      !/\$thumb = \(New-Object System\.Security\.Cryptography\.X509Certificates\.X509Certificate2 \$cerPath\)\.Thumbprint\s*\$found = Get-ChildItem 'Cert:\\LocalMachine\\TrustedPeople' \| Where-Object *\{ *\$_\.Thumbprint -eq \$thumb *\}\s*if *\(-not \$found\) *\{[^{}]*'RESULT=CERT_TRUST_FAILED'[^{}]*exit 1\s*\}/i.test(code))
    problems.push('信任检查必须按所导出证书的指纹补充并回读机器 TrustedPeople 库，失败时中止。');
  if (!checksExit(code, /^ *\$verify = & \$signtool verify \/pa \/v \$msix 2>&1 *$/im, 'verifyExit', 'SIGN_VERIFY_FAILED'))
    problems.push('签名验证必须检查同一包并在退出码非零时中止。');

  return { problems, reading: { publisher, manifestPublisher, reusesTrustedCertificate,
    regeneratesPerBuild: deletes && /\bNew-SelfSignedCertificate\b/i.test(code), machineStoreSigning } };
}

// 直接变异真实脚本，保证正例与实现同步。每条反例都要命中目标诊断。
function selfTest(source) {
  const cleanup = 'Get-ChildItem $build | Remove-Item -Force\n# Remove-Item Cert:\\LocalMachine\\My\n';
  if (signingPostureProblems(cleanup + source).problems.length) throw new Error('误报普通目录清理或注释');
  const arms = [
    ['假冒正式主体', 'CN=heyta local build', 'CN=Xiaoli Creativity Culture Industry Co., Ltd.', '自签主体'],
    ['主体缺失', /^\$publisher .*$/m, '', '自签主体'],
    ['清单另写字面量', 'Publisher="$publisher"', 'Publisher="CN=heyta local build"', '清单 Publisher'],
    ['清单用独立变量', 'Publisher="$publisher"', 'Publisher="$other"', '清单 Publisher'],
    ['按主体删除', '$cert = Get-ChildItem', 'Get-ChildItem Cert:\\LocalMachine\\My | Where-Object {\n $_.Subject -eq $publisher\n} | Remove-Item -Force\n$cert = Get-ChildItem', '删除'],
    ['无条件创建', 'if (-not $cert) {', '', '只允许'],
    ['反向创建条件', 'if (-not $cert) {', 'if ($cert) {', '只允许'],
    ['额外重造', '$sign = &', '$cert = New-SelfSignedCertificate -Subject $publisher\n$sign = &', '只允许'],
    ['错误查询库', 'Get-ChildItem Cert:\\LocalMachine\\My', 'Get-ChildItem Cert:\\CurrentUser\\My', '复用筛选'],
    ['不核对主体', '$_.Subject -eq $publisher -and', '', '复用筛选'],
    ['不核对友好名', "$_.FriendlyName -eq 'heyta msix local' -and", '', '复用筛选'],
    ['不要求私钥', '$_.HasPrivateKey -and', '', '复用筛选'],
    ['不排除过期证书', '$_.NotAfter -gt (Get-Date) -and', '', '复用筛选'],
    ['不核对信任指纹', '$_.Thumbprint))', '$other.Thumbprint))', '复用筛选'],
    ['直接删除证书', '$sign = &', 'Remove-Item "Cert:\\LocalMachine\\My\\$($cert.Thumbprint)"\n$sign = &', '删除'],
    ['注释掉私钥条件', '$_.HasPrivateKey -and', '# $_.HasPrivateKey -and', '复用筛选'],
    ['任一条件即可', '$_.HasPrivateKey -and', '$_.HasPrivateKey -or', '复用筛选'],
    ['新建主体漂移', '-Subject $publisher', '-Subject $other', '新证书'],
    ['新建到用户库', "-CertStoreLocation 'Cert:\\LocalMachine\\My'", "-CertStoreLocation 'Cert:\\CurrentUser\\My'", '新证书'],
    ['签名未指定机器库', '/sm /sha1', '/sha1', '机器签名'],
    ['签名指纹不符', '/sha1 $cert.Thumbprint', '/sha1 $other.Thumbprint', '机器签名'],
    ['签名退出码失真', '$signExit = $LASTEXITCODE', '$signExit = 0', '机器签名'],
    ['签名失败仍继续', /('RESULT=SIGN_FAILED'\s+[^}]*?)exit 1/, '$1exit 0', '机器签名'],
    ['导入用户信任库', "-CertStoreLocation 'Cert:\\LocalMachine\\TrustedPeople'", "-CertStoreLocation 'Cert:\\CurrentUser\\TrustedPeople'", '信任检查'],
    ['信任回读丢失', 'if (-not $found)', 'if ($false)', '信任检查'],
    ['验签退出码被忽略', 'if ($verifyExit -ne 0)', 'if ($false)', '签名验证'],
  ];
  let failures = 0;
  for (const [name, anchor, replacement, reason] of arms) {
    const mutated = source.replace(anchor, replacement);
    const hit = mutated !== source && signingPostureProblems(mutated).problems.some((p) => p.includes(reason));
    if (!hit) { console.error('未能识别反例 ' + name); failures++; }
  }
  console.log('Windows 自签反例 ' + arms.length + ' 项，失败 ' + failures + ' 项。');
  if (failures) process.exitCode = 1;
}

const source = readFileSync(join(ROOT, SCRIPT), 'utf8');
const { problems, reading } = signingPostureProblems(source);
if (problems.length) {
  for (const problem of problems) console.error('Windows 自签检查失败 ' + problem);
  process.exitCode = 1;
} else {
  console.log('Windows 自签检查通过，清单共用主体 ' + reading.publisher + '，优先复用本机受信任证书。');
  if (process.argv.includes('--self-test')) selfTest(source);
}
