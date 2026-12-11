import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import {
  parseDatabaseIdentity,
  resolveAppEnv,
  validateDatabaseEnvironment,
} from '../src/util/env-guard';
import { assertDestructiveDbAllowed } from '../scripts/lib/env-safety';

const pgUrl = (dbName: string): string =>
  `postgresql://app:super-secret@db.internal:5432/${dbName}`;

let logSpy: MockInstance;

afterEach(() => {
  logSpy?.mockRestore();
});

describe('resolveAppEnv', () => {
  it('prefers HEYTA_ENV over NODE_ENV and VITEST', () => {
    expect(
      resolveAppEnv({ HEYTA_ENV: 'staging', NODE_ENV: 'production', VITEST: '1' }),
    ).toBe('staging');
  });

  it('rejects an unknown HEYTA_ENV instead of falling back', () => {
    expect(() => resolveAppEnv({ HEYTA_ENV: 'prod' })).toThrow(
      /Invalid HEYTA_ENV="prod"/,
    );
  });

  it('falls back to test when VITEST or NODE_ENV=test is present', () => {
    expect(resolveAppEnv({ VITEST: '1' })).toBe('test');
    expect(resolveAppEnv({ NODE_ENV: 'test' })).toBe('test');
  });

  it('falls back to production for NODE_ENV=production', () => {
    expect(resolveAppEnv({ NODE_ENV: 'production' })).toBe('production');
  });

  it('falls back to development otherwise', () => {
    expect(resolveAppEnv({})).toBe('development');
    expect(resolveAppEnv({ HEYTA_ENV: '   ' })).toBe('development');
  });
});

describe('parseDatabaseIdentity', () => {
  it('returns an empty identity when DATABASE_URL is unset or blank', () => {
    expect(parseDatabaseIdentity(undefined)).toEqual({ host: '', port: 0, dbName: '' });
    expect(parseDatabaseIdentity('   ')).toEqual({ host: '', port: 0, dbName: '' });
  });

  it('extracts only host, port and decoded database name', () => {
    const identity = parseDatabaseIdentity(
      'postgresql://app:super-secret@db.internal:6543/heyta%20staging?sslmode=require',
    );

    expect(identity).toEqual({
      host: 'db.internal',
      port: 6543,
      dbName: 'heyta staging',
    });
    expect(Object.keys(identity).sort()).toEqual(['dbName', 'host', 'port']);
    expect(JSON.stringify(identity)).not.toContain('app');
    expect(JSON.stringify(identity)).not.toContain('super-secret');
  });

  it('accepts postgres:// and applies the PostgreSQL default port', () => {
    expect(parseDatabaseIdentity('postgres://app:pw@localhost/supersync')).toEqual({
      host: 'localhost',
      port: 5432,
      dbName: 'supersync',
    });
  });

  it('rejects malformed URLs, non-PostgreSQL protocols and missing database names', () => {
    expect(() => parseDatabaseIdentity('not a url')).toThrow(
      /not a valid PostgreSQL connection URL/,
    );
    expect(() => parseDatabaseIdentity('mysql://app:pw@localhost/supersync')).toThrow(
      /must use postgres:\/\/ or postgresql:\/\//,
    );
    expect(() => parseDatabaseIdentity('postgresql://app:pw@localhost:5432/')).toThrow(
      /must include a database name/,
    );
    expect(() => parseDatabaseIdentity('postgresql://app:pw@localhost/%ZZ')).toThrow(
      /invalid percent-encoded database name/,
    );
  });
});

describe('validateDatabaseEnvironment', () => {
  it('rejects a production process pointed at a staging database', () => {
    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'production',
        DATABASE_URL: pgUrl('heyta_staging'),
      }),
    ).toThrow(/looks like a staging\/test database/);
  });

  it('rejects a production process pointed at a test database', () => {
    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'production',
        DATABASE_URL: pgUrl('heyta_test'),
      }),
    ).toThrow(/looks like a staging\/test database/);
  });

  it('rejects TEST_MODE=true in production', () => {
    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'production',
        TEST_MODE: 'true',
        DATABASE_URL: pgUrl('supersync'),
      }),
    ).toThrow(/TEST_MODE=true is not allowed/);
  });

  it('requires an explicit database name in production', () => {
    expect(() =>
      validateDatabaseEnvironment({ HEYTA_ENV: 'production', DATABASE_URL: '' }),
    ).toThrow(/requires DATABASE_URL with an explicit database name/);
  });

  it('accepts the production database in production', () => {
    expect(
      validateDatabaseEnvironment({
        HEYTA_ENV: 'production',
        DATABASE_URL: pgUrl('supersync'),
      }),
    ).toEqual({
      env: 'production',
      identity: { host: 'db.internal', port: 5432, dbName: 'supersync' },
    });
  });

  it('rejects staging pointed at supersync or a production-looking database', () => {
    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'staging',
        DATABASE_URL: pgUrl('supersync'),
      }),
    ).toThrow(/requires a dedicated staging database name/);

    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'staging',
        DATABASE_URL: pgUrl('heyta_prod'),
      }),
    ).toThrow(/requires a dedicated staging database name/);
  });

  it('rejects a staging database name without staging in it', () => {
    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'staging',
        DATABASE_URL: pgUrl('heyta_test'),
      }),
    ).toThrow(/requires a dedicated staging database name/);
  });

  it('accepts a dedicated staging database', () => {
    expect(
      validateDatabaseEnvironment({
        HEYTA_ENV: 'staging',
        DATABASE_URL: pgUrl('heyta_staging'),
      }),
    ).toEqual({
      env: 'staging',
      identity: { host: 'db.internal', port: 5432, dbName: 'heyta_staging' },
    });
  });

  it('rejects a test process pointed at a production-looking database unless explicitly allowed', () => {
    expect(() =>
      validateDatabaseEnvironment({
        HEYTA_ENV: 'test',
        DATABASE_URL: pgUrl('supersync'),
      }),
    ).toThrow(/production-looking database/);

    expect(
      validateDatabaseEnvironment({
        HEYTA_ENV: 'test',
        ALLOW_LOCAL_TEST_DB: '1',
        DATABASE_URL: pgUrl('supersync'),
      }),
    ).toEqual({
      env: 'test',
      identity: { host: 'db.internal', port: 5432, dbName: 'supersync' },
    });
  });
});

describe('assertDestructiveDbAllowed', () => {
  const action = 'clear-data --all';
  const productionEnv = { HEYTA_ENV: 'production' };
  const stagingEnv = { HEYTA_ENV: 'staging' };

  // assertDestructiveDbAllowed intentionally prints a credential-free summary.
  const allowLogs = () => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  };

  it('rejects production without --yes-production', () => {
    allowLogs();
    expect(() =>
      assertDestructiveDbAllowed({
        env: productionEnv,
        dbName: 'supersync',
        args: [],
        action,
      }),
    ).toThrow(/production destructive actions require --yes-production/);
  });

  it('rejects production without a matching --confirm-db', () => {
    allowLogs();
    expect(() =>
      assertDestructiveDbAllowed({
        env: productionEnv,
        dbName: 'supersync',
        args: ['--yes-production'],
        action,
      }),
    ).toThrow(/require --confirm-db supersync/);

    expect(() =>
      assertDestructiveDbAllowed({
        env: productionEnv,
        dbName: 'supersync',
        args: ['--yes-production', '--confirm-db', 'heyta_staging'],
        action,
      }),
    ).toThrow(/got "heyta_staging"/);
  });

  it('accepts production only with both confirmations', () => {
    allowLogs();
    const target = assertDestructiveDbAllowed({
      env: productionEnv,
      dbName: 'supersync',
      args: ['--yes-production', '--confirm-db=supersync'],
      action,
    });

    expect(target).toMatchObject({ env: 'production', dbName: 'supersync' });
  });

  it('rejects staging without --confirm-db and accepts it with one', () => {
    allowLogs();

    expect(() =>
      assertDestructiveDbAllowed({
        env: stagingEnv,
        dbName: 'heyta_staging',
        args: [],
        action,
      }),
    ).toThrow(/staging destructive actions require --confirm-db heyta_staging/);

    expect(
      assertDestructiveDbAllowed({
        env: stagingEnv,
        dbName: 'heyta_staging',
        args: ['--confirm-db', 'heyta_staging'],
        action,
      }),
    ).toMatchObject({ env: 'staging', dbName: 'heyta_staging' });
  });

  it('rejects a target without a database name', () => {
    allowLogs();
    expect(() =>
      assertDestructiveDbAllowed({ env: {}, dbName: '', args: [], action }),
    ).toThrow(/does not name a database/);
  });
});
