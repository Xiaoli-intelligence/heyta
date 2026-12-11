/**
 * 运行环境解析与数据库身份护栏。
 *
 * 本模块只读环境变量、只做纯计算，不连接数据库 —— 于是它可以在启动入口、
 * 危险脚本、CLI 与单元测试里共用同一套判据。
 *
 * 三类判据：
 *   1. `resolveAppEnv()`：HEYTA_ENV 优先；非法值直接抛错，绝不静默回落。
 *   2. `parseDatabaseIdentity()`：只提取 host / port / dbName，**永不返回密码**。
 *   3. `validateDatabaseEnvironment()`：生产、Staging、Test 三档各自的库名边界，
 *      交叉命中时在绑定端口之前拒绝启动。
 */

export type AppEnv = 'development' | 'test' | 'staging' | 'production';

const VALID_APP_ENVS: ReadonlySet<AppEnv> = new Set<AppEnv>([
  'development',
  'test',
  'staging',
  'production',
]);

export interface DatabaseIdentity {
  /** 数据库主机名。未配置 DATABASE_URL 时为空串。 */
  readonly host: string;
  /** 数据库端口。未配置时为 0；配置了 URL 但未写端口时按 PostgreSQL 默认 5432。 */
  readonly port: number;
  /** 数据库名。未配置时为空串。 */
  readonly dbName: string;
}

export interface RuntimeEnvironmentSummary {
  readonly env: AppEnv;
  readonly dbNameMasked: string;
  readonly dbHostMasked: string;
}

/** 值可以来自 `process.env`，也可以来自测试里显式构造的普通对象。 */
type EnvLike = Record<string, string | undefined>;

/** HEYTA_ENV 未设置时的安全回落：测试优先于 NODE_ENV=production。 */
export const resolveAppEnv = (env: EnvLike = process.env): AppEnv => {
  const raw = env.HEYTA_ENV?.trim();
  if (raw !== undefined && raw !== '') {
    if (!VALID_APP_ENVS.has(raw as AppEnv)) {
      throw new Error(
        `Invalid HEYTA_ENV="${raw}". Expected one of: development, test, staging, production.`,
      );
    }
    return raw as AppEnv;
  }

  if (env.VITEST || env.NODE_ENV === 'test') return 'test';
  if (env.NODE_ENV === 'production') return 'production';
  return 'development';
};

/**
 * 安全解析 PostgreSQL 连接串。
 *
 * 只返回 host / port / dbName：调用方拿不到用户名或密码，误把整个解析结果打进
 * 日志也不会泄露凭据。空值返回空身份；非空但不是合法 PostgreSQL URL 时抛错。
 */
export const parseDatabaseIdentity = (
  databaseUrl: string | undefined,
): DatabaseIdentity => {
  const trimmed = databaseUrl?.trim() ?? '';
  if (trimmed === '') {
    return { host: '', port: 0, dbName: '' };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(
      `DATABASE_URL must use postgres:// or postgresql:// (got "${url.protocol}").`,
    );
  }

  let dbName = '';
  try {
    dbName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  } catch {
    throw new Error('DATABASE_URL contains an invalid percent-encoded database name.');
  }
  if (dbName === '') {
    throw new Error('DATABASE_URL must include a database name.');
  }

  const portRaw = url.port;
  const port = portRaw === '' ? 5432 : Number(portRaw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`DATABASE_URL contains an invalid port "${portRaw}".`);
  }

  return { host: url.hostname, port, dbName };
};

const isProductionLookingDbName = (dbName: string): boolean => {
  const lower = dbName.toLowerCase();
  return lower === 'supersync' || lower.includes('prod');
};

const isStagingOrTestLookingDbName = (dbName: string): boolean => {
  const lower = dbName.toLowerCase();
  return lower.includes('staging') || lower.includes('test');
};

/**
 * 校验数据库身份与运行环境是否匹配。返回解析结果，便于调用方继续使用。
 *
 * - production：TEST_MODE 必须关闭；库名不许带 staging/test，也不许是 Staging 库。
 * - staging：库名必须带 staging，且不许是 supersync / prod 库。
 * - test：默认不许指向 prod/supersync；本地明确的 `ALLOW_LOCAL_TEST_DB=1` 才放行。
 */
export const validateDatabaseEnvironment = (
  env: EnvLike = process.env,
): { env: AppEnv; identity: DatabaseIdentity } => {
  const appEnv = resolveAppEnv(env);
  const identity = parseDatabaseIdentity(env.DATABASE_URL);
  const dbName = identity.dbName;

  if (appEnv === 'production') {
    if (env.TEST_MODE === 'true') {
      throw new Error(
        'Refusing to start: TEST_MODE=true is not allowed with HEYTA_ENV=production.',
      );
    }
    if (dbName === '') {
      throw new Error(
        'Refusing to start: production requires DATABASE_URL with an explicit database name.',
      );
    }
    if (isStagingOrTestLookingDbName(dbName)) {
      throw new Error(
        `Refusing to start: production database name "${dbName}" looks like a staging/test database. ` +
          'Point DATABASE_URL at the production database or change HEYTA_ENV.',
      );
    }
  }

  if (appEnv === 'staging') {
    const lower = dbName.toLowerCase();
    if (
      dbName === '' ||
      lower === 'supersync' ||
      lower.includes('prod') ||
      !lower.includes('staging')
    ) {
      throw new Error(
        `Refusing to start: staging requires a dedicated staging database name (got "${dbName || '<unset>'}"). ` +
          'Expected a name containing "staging" and not "prod"; it must never be the production database.',
      );
    }
  }

  if (appEnv === 'test') {
    const allowLocal = env.ALLOW_LOCAL_TEST_DB === '1';
    if (!allowLocal && (isProductionLookingDbName(dbName) || dbName === 'supersync')) {
      throw new Error(
        `Refusing to start: test environment is pointed at a production-looking database "${dbName}". ` +
          'Use a dedicated test database, or set ALLOW_LOCAL_TEST_DB=1 for an explicit local override.',
      );
    }
  }

  return { env: appEnv, identity };
};

/** 对标识做展示级脱敏：保留首尾各两个字符，中间永远不以原文出现。 */
const maskIdentifier = (value: string): string => {
  if (value === '') return '(unset)';
  if (value.length <= 4) return '*'.repeat(value.length);
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
};

/** 启动日志/CLI 用的环境摘要；绝不包含用户名、密码或完整连接串。 */
export const getRuntimeEnvironmentSummary = (
  env: EnvLike = process.env,
): RuntimeEnvironmentSummary => {
  const appEnv = resolveAppEnv(env);
  const identity = parseDatabaseIdentity(env.DATABASE_URL);
  return {
    env: appEnv,
    dbNameMasked: maskIdentifier(identity.dbName),
    dbHostMasked: maskIdentifier(identity.host),
  };
};
