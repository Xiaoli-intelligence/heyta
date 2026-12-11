import 'dotenv/config';
import { createServer } from './server';
import * as path from 'path';
import { Logger } from './logger';
import { PRODUCT_NAME } from './config';
import { assertPasswordBackend } from './password/hash';
import { resolveAutomationEntitlementMode } from './entitlement';
import {
  getRuntimeEnvironmentSummary,
  resolveAppEnv,
  validateDatabaseEnvironment,
} from './util/env-guard';

// 🔴 数据库身份在**创建服务实例之前**校验：生产环境指向 Staging 库（或反过来）
// 时，正确的失败形态是进程根本起不来，而不是先接流量再在第一次写入时把数据
// 写进另一个环境。Test 环境不跑这条启动门（单测用内存/PGlite，不需要真实 URL）。
try {
  const appEnv = resolveAppEnv();
  if (appEnv !== 'test') {
    validateDatabaseEnvironment();
    const summary = getRuntimeEnvironmentSummary();
    Logger.info(
      `🧭 HEYTA_ENV=${summary.env}  DB=${summary.dbHostMasked}  DB_NAME=${summary.dbNameMasked}`,
    );
  }
} catch (err) {
  Logger.error('❌ Database environment guard failed — refusing to start.');
  Logger.error(`   ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

// Create server instance with config overrides
// The server will load additional config from environment variables
const { start, stop } = createServer({
  dataDir: path.join(process.cwd(), 'data'),
});

// Graceful shutdown handling
let isShuttingDown = false;

const shutdown = async (signal: string): Promise<void> => {
  if (isShuttingDown) {
    Logger.info('Shutdown already in progress...');
    return;
  }
  isShuttingDown = true;
  Logger.info(`\n📴 Received ${signal}, shutting down gracefully...`);

  try {
    await stop();
    Logger.info('✅ Server stopped successfully');
    process.exit(0);
  } catch (err) {
    Logger.error('❌ Error during shutdown:', err);
    process.exit(1);
  }
};

// Register signal handlers for graceful shutdown
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGHUP', () => shutdown('SIGHUP'));

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  Logger.error('❌ Uncaught exception:', err);
  shutdown('uncaughtException').catch(() => process.exit(1));
});

process.on('unhandledRejection', (reason, promise) => {
  Logger.error('❌ Unhandled rejection at:', promise, 'reason:', reason);
});

// Start the server.
//
// The password hashing backend is verified **before** the port is bound. Both halves of
// that check are load-bearing for email+password sign-in: a missing `PASSWORD_PEPPER`
// means every registration would store a hash that can never be verified again (and
// rotating it later invalidates them all), and on `node:24-alpine` the Argon2id binary
// can install without being loadable — or load and compute different bytes. A container
// that refuses to start is a cheaper failure than a server that reports `healthy` and
// answers the first person who signs in with a 500.
const boot = async (): Promise<string> => {
  try {
    const report = await assertPasswordBackend();
    Logger.info(
      `🔒 Password hashing backend verified (Argon2id, ${report.msPerHash} ms per hash)`,
    );
  } catch (err) {
    Logger.error('❌ Password hashing backend self-check failed — refusing to start.');
    Logger.error(`   ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  // The automation entitlement mode is verified **before** the port is bound too, for the
  // same reason: a typo there used to surface as a 500 on every automation request, one
  // request at a time, forever. Refusing to start turns a deployment-time mistake into a
  // deployment-time failure. Leaving the variable unset stays legal — that is the loud
  // "402 / ENTITLEMENT_MODE_UNCONFIGURED" posture, not a crash.
  try {
    const mode = resolveAutomationEntitlementMode();
    Logger.info(
      mode === undefined
        ? '🧭 AUTOMATION_ENTITLEMENT_MODE unset — automation entitlement stays refused with a reason (402)'
        : `🧭 AUTOMATION_ENTITLEMENT_MODE=${mode}`,
    );
  } catch (err) {
    Logger.error('❌ AUTOMATION_ENTITLEMENT_MODE is invalid — refusing to start.');
    Logger.error(`   ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  return start();
};

boot()
  .then((address) => {
    Logger.info('');
    Logger.info(`🚀 ${PRODUCT_NAME} Server is running!`);
    Logger.info(`   URL: ${address}`);
    Logger.info('');
    Logger.info('Press Ctrl+C to stop the server');
    Logger.info('');
  })
  .catch((err: any) => {
    // Provide user-friendly error messages for common errors
    if (err.code === 'EADDRINUSE') {
      Logger.error(`❌ Port is already in use. Try a different port with PORT=xxxx`);
    } else if (err.code === 'EACCES') {
      Logger.error(
        `❌ Permission denied. Try a port > 1024 or run with elevated privileges`,
      );
    } else {
      Logger.error('❌ Failed to start server:', err);
    }
    process.exit(1);
  });
