/**
 * 危险脚本的统一环境护栏。
 *
 * 与 `src/util/env-guard.ts` 共用同一套环境解析与库名判据；本文件只多了
 * “破坏性动作”的两条人工确认参数：
 *
 * - production：必须同时给 `--yes-production` 与 `--confirm-db <dbName>`；
 * - staging：必须给 `--confirm-db <dbName>`；
 * - development / test 指向 staging 形状的库时，同样要求 `--confirm-db`，
 *   防止在开发机上误清 Staging 数据；
 * - development / test 指向 production 形状的库时，按 production 规则处理。
 *
 * 打印的摘要只含 host:port/dbName，永远不含用户名与密码。
 */
import {
  parseDatabaseIdentity,
  resolveAppEnv,
  type AppEnv,
} from '../../src/util/env-guard';

type EnvLike = Record<string, string | undefined>;

export interface DestructiveDbGuardInput {
  /** 环境变量集；默认 `process.env`。 */
  env?: EnvLike;
  /** 显式数据库名；省略时从 `env.DATABASE_URL` 解析。 */
  dbName?: string;
  /** 原始 CLI 参数；用于读取 `--yes-production` 与 `--confirm-db`。 */
  args?: string[];
  /** 人类可读的动作名，用于报错与摘要（例如 `clear-data --all`）。 */
  action: string;
}

export interface DestructiveDbTarget {
  env: AppEnv;
  dbName: string;
  host: string;
  port: number;
}

const looksProductionDb = (dbName: string): boolean => {
  const lower = dbName.toLowerCase();
  return lower === 'supersync' || lower.includes('prod');
};

const looksStagingDb = (dbName: string): boolean => {
  return dbName.toLowerCase().includes('staging');
};

/** 从 argv 中读取 `--confirm-db <name>` 或 `--confirm-db=<name>`。 */
const readConfirmDb = (args: string[]): string | undefined => {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--confirm-db') return args[i + 1];
    if (arg.startsWith('--confirm-db=')) return arg.slice('--confirm-db='.length);
  }
  return undefined;
};

export const resolveDestructiveDbTarget = (
  input: Pick<DestructiveDbGuardInput, 'env' | 'dbName'>,
): DestructiveDbTarget => {
  const env = input.env ?? process.env;
  const identity = input.dbName
    ? { host: '', port: 0, dbName: input.dbName }
    : parseDatabaseIdentity(env.DATABASE_URL);
  return {
    env: resolveAppEnv(env),
    dbName: identity.dbName,
    host: identity.host,
    port: identity.port,
  };
};

/** 一条不含凭据的目标摘要，供 CLI 在动作开始前打印。 */
export const formatEnvSafetySummary = (
  input: Pick<DestructiveDbGuardInput, 'env' | 'dbName'> = {},
): string => {
  const target = resolveDestructiveDbTarget(input);
  const host = target.host === '' ? '(unset)' : target.host;
  const dbName = target.dbName === '' ? '(unset)' : target.dbName;
  return `HEYTA_ENV=${target.env} DB=${host}:${target.port}/${dbName}`;
};

export const printEnvSafetySummary = (
  input: Pick<DestructiveDbGuardInput, 'env' | 'dbName'> = {},
): void => {
  console.log(`🔐 ${formatEnvSafetySummary(input)}`);
};

/**
 * 破坏性动作放行判定。通过则返回解析后的目标，失败则抛出带原因的 Error。
 */
export const assertDestructiveDbAllowed = (
  input: DestructiveDbGuardInput,
): DestructiveDbTarget => {
  const args = input.args ?? [];
  const target = resolveDestructiveDbTarget(input);
  const { env, dbName } = target;

  if (input.env !== undefined || input.dbName !== undefined) {
    console.log(`🔐 ${formatEnvSafetySummary(input)}`);
  } else {
    printEnvSafetySummary();
  }

  if (dbName === '') {
    throw new Error(
      `Refusing ${input.action}: DATABASE_URL does not name a database. Set DATABASE_URL (or pass dbName) first.`,
    );
  }

  // 环境与库名交叉污染：以最严格的库名形状决定规则，而不只信 HEYTA_ENV。
  // 生产库落在 development/test 进程里是最危险的一格 —— 它必须同样要人工确认。
  const effective: AppEnv = looksProductionDb(dbName)
    ? 'production'
    : looksStagingDb(dbName)
      ? 'staging'
      : env;

  if (effective === 'production') {
    if (looksStagingDb(dbName) || dbName.toLowerCase().includes('test')) {
      throw new Error(
        `Refusing ${input.action}: database "${dbName}" looks like a staging/test database. ` +
          'A production destructive action must never target a non-production database.',
      );
    }
    if (!args.includes('--yes-production')) {
      throw new Error(
        `Refusing ${input.action}: production destructive actions require --yes-production.`,
      );
    }
    const confirmed = readConfirmDb(args);
    if (confirmed !== dbName) {
      throw new Error(
        `Refusing ${input.action}: production destructive actions require --confirm-db ${dbName}` +
          (confirmed === undefined ? ' (missing).' : ` (got "${confirmed}").`),
      );
    }
    return target;
  }

  if (effective === 'staging') {
    if (dbName === 'supersync' || looksProductionDb(dbName)) {
      throw new Error(
        `Refusing ${input.action}: database "${dbName}" is a production-looking database but the target environment is staging.`,
      );
    }
    const confirmed = readConfirmDb(args);
    if (confirmed !== dbName) {
      throw new Error(
        `Refusing ${input.action}: staging destructive actions require --confirm-db ${dbName}` +
          (confirmed === undefined ? ' (missing).' : ` (got "${confirmed}").`),
      );
    }
  }

  return target;
};
