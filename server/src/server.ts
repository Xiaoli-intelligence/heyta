import * as fs from 'fs';
import Fastify, { FastifyError, FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import * as path from 'path';
import {
  loadConfigFromEnv,
  ServerConfig,
  PrivacyConfig,
  isConsentRequired,
} from './config';
import { Logger } from './logger';
import { attachErrorEnvelope } from './api-error';

// 兼容再导出：既有测试从这里拿这两个日志辅助函数（实现已随错误信封搬进 api-error.ts）。
export { pickErrorLogLevel, sanitizeRequestUrlForLog } from './api-error';
import { registerWebApp, resolveWebAppMount } from './web-app';
import { prisma, disconnectDb } from './db';
import websocket from '@fastify/websocket';
import { apiRoutes } from './api';
import { pageRoutes } from './pages';
import { checkoutRoutes, createBillingAdaptersFromConfig, webhookRoutes } from './billing';
import {
  syncRoutes,
  startCleanupJobs,
  stopCleanupJobs,
  initSyncService,
  getSyncService,
} from './sync';
import { pushRoutes } from './push/push.routes';
import { createPrismaPushSubscriptionStore } from './push/subscriptions';
import { configureWidgetPush } from './push/notify';
import { wsRoutes } from './sync/websocket.routes';
import {
  getWsConnectionService,
  resetWsConnectionService,
} from './sync/services/websocket-connection.service';
import { testRoutes } from './test-routes';
import { activityRoutes } from './activity/activity.routes';
import { shareRoutes } from './shares/share.routes';
import { accountSecurityRoutes } from './account/account-security.routes';
import { accountProfileRoutes } from './account/account-profile.routes';
import { feishuRoutes } from './feishu/feishu.routes';
import { calendarFeedRoutes } from './calendar-feed/calendar-feed.routes';
import { attachmentRoutes } from './attachments/attachment.routes';
import { holidayAdjustmentRoutes } from './holidays/holiday-adjustment.routes';
import { announcementRoutes } from './announcements/announcement.routes';
import { appVersionRoutes } from './app-version/app-version.routes';
import { adminRoutes } from './admin/admin.routes';
import { opsAdminRoutes } from './admin/ops.routes';
import { aiGatewayRoutes } from './admin/ai-gateway.routes';
import { telemetryRoutes } from './telemetry/telemetry.routes';
import { gatewayEgressAllowance } from './ai/gateway-store';
import { SERVER_MANAGED_MODEL_HOSTS } from './ai/managed-upstream';
import { managedAiProxyRoutes } from './ai/managed-proxy.routes';
import { agentToolsRoutes } from './ai/agent-tools.routes';
import { buildAgentToolsOptions, type OpsReader } from './ai/agent-tools.service';
import { inboundAutomationRoutes } from './automation/inbound.routes';

// HTML escape to prevent XSS in generated HTML
export const escapeHtml = (unsafe: string): string => {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
};

/**
 * Which peers may set X-Forwarded-* so req.ip resolves to the real client IP
 * instead of the proxy's. Two proxy-addr ranges, one per place the reverse
 * proxy can sit: 'loopback' (127.0.0.1/8, ::1/128) for host networking or a
 * same-pod sidecar, and 'uniquelocal' (10/8, 172.16/12, 192.168/16, fc00::/7)
 * for the docker bridge or an ingress controller's pod network. Headers from
 * any other peer are ignored, so a client that reaches the origin directly
 * cannot spoof its IP.
 *
 * Must stay a value that validates the connecting address: fastify 5.12.1
 * disabled the hop-count form (`trustProxy: 1`) because it ignores the peer
 * address entirely, leaving the headers spoofable (GHSA-3m5p-2c4r-xxw2).
 *
 * req.ip is the @fastify/rate-limit key, so too narrow a value silently
 * collapses every client into one bucket instead of failing loudly. Neither
 * range covers 100.64.0.0/10 (CGNAT/Tailscale) or 169.254.0.0/16 — a
 * deployment needing those wants this configurable, not widened for everyone.
 */
export const SERVER_TRUST_PROXY = ['loopback', 'uniquelocal'];

export const SERVER_HELMET_CONFIG = {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"], // Inline styles for HTML pages
      imgSrc: ["'self'", 'data:'],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"], // Prevent clickjacking
      formAction: ["'self'"],
      baseUri: ["'self'"],
    },
  },
};

/**
 * Picks the log level for a Fastify-handled error. 5xx → error (with stack);
 * WS-upgrade 429s → debug (storm tail from pre-18.6.0 clients that reconnect
 * on any close; the cooldown WARN+summary in WebSocketConnectionService is
 * the actionable signal, the rate-limit 429s only add flood). Everything
 * else → warn. Exact-matches /api/sync/ws (strips ?query + trailing slashes)
 * so future siblings like /api/sync/ws-status do not silently inherit
 * debug-only behavior. statusCode gate short-circuits the path-normalize on
 * the ~99% of error responses that aren't 429.
 */
export const createListenOptions = (
  config: Pick<ServerConfig, 'port' | 'host'>,
): { port: number; host: string } => ({
  port: config.port,
  host: config.host,
});

/**
 * Locates a directory at the package root.
 *
 * `__dirname` is `dist/src` in the built image but `src` under ts-node/vitest, so a single
 * relative path is wrong for one of them — `../../public` silently resolved to a
 * nonexistent `packages/public` in dev, which meant the generated pages were never
 * written there at all. Probing both keeps dev, tests and the image on the same directory.
 */
const resolvePackageDir = (name: string): string => {
  const candidates = [
    path.join(__dirname, '../..', name), // dist/src/ -> <pkg>/<name>
    path.join(__dirname, '..', name), // src/      -> <pkg>/<name>
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
};

const resolvePublicDir = (): string => resolvePackageDir('public');

/** Values of PRIVACY_DATA_REGION that entitle an instance to show the EU-hosting badge. */
const EU_DATA_REGIONS = new Set(['EU', 'EEA']);

/** Generous for a legal document; small enough that a stray large file cannot fill the volume. */
const MAX_OPERATOR_TERMS_BYTES = 2 * 1024 * 1024;

/**
 * Templates deliberately live outside `public/`. `@fastify/static` serves that directory
 * wholesale, so a template kept there is fetchable at `/privacy.template.html` — meaning an
 * instance that correctly refuses to publish a policy would still serve the policy text.
 */
const resolveTemplateDir = (): string => resolvePackageDir('templates');

/**
 * Drops `<!-- OPTIONAL:NAME -->…<!-- /OPTIONAL:NAME -->` sections whose name is not in
 * `keep`, and unwraps the markers of the ones that are. Lets one shipped template serve
 * operators who have a hosting provider or a named supervisory authority and operators
 * who have neither, without emitting a claim that is false for the other.
 */
const applyOptionalBlocks = (html: string, keep: ReadonlySet<string>): string =>
  // Recursive rather than looping to a fixed point: String.replace does not re-scan its own
  // replacement, so a kept block's body must be processed explicitly or a nested marker
  // (the terms link inside the consent block) survives as a literal comment in the served
  // page. Recursion follows the nesting and terminates with it — no convergence argument.
  html.replace(
    /[^\S\n]*<!-- OPTIONAL:([A-Z_]+) -->\n?([\s\S]*?)[^\S\n]*<!-- \/OPTIONAL:\1 -->\n?/g,
    (_match, name: string, body: string) =>
      keep.has(name) ? applyOptionalBlocks(body, keep) : '',
  );

/**
 * Substitutes `{{ TOKEN }}` placeholders, HTML-escaping every value.
 *
 * One pass with a function replacer, deliberately. A per-token chain of
 * `.replace(re, string)` calls interprets `$&`, `` $` `` and `$'` in the *value* as
 * replacement patterns — and `escapeHtml` manufactures them, since it rewrites `'` into
 * `&#039;`. That spliced the document into its own `<address>` element. It also let an
 * earlier substitution's output be re-scanned by a later one.
 *
 * An unknown token throws instead of rendering `{{ FOO }}` into a published legal page —
 * the same class of defect as the `PRIVACY_ADDRESS_STREET` placeholder that was read from
 * the environment but had no token in the template.
 */
const substituteTokens = (html: string, values: Record<string, string>): string =>
  html.replace(/\{\{\s*([A-Z_]+)\s*\}\}/g, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new Error(`Unresolved template token {{ ${key} }}`);
    }
    return escapeHtml(value);
  });

/** Fails the boot rather than serving a legal page with a marker or placeholder in it. */
const assertFullyRendered = (html: string, source: string): void => {
  const residue = html.match(/OPTIONAL:[A-Z_]*|\{\{[^}]*\}\}/);
  if (residue) {
    throw new Error(`Unrendered template residue in ${source}: ${residue[0]}`);
  }
};

/**
 * Renders `privacy.html` from the shipped template.
 *
 * Returns whether a policy was written. When the operator has not identified themselves
 * as the controller we deliberately generate nothing: a policy naming "[Contact Name]" —
 * or worse, inherited boilerplate about someone else's hosting provider — is a false
 * legal statement published in the operator's name. A 404 is the honest failure.
 */
const generatePrivacyHtml = (privacy?: PrivacyConfig): boolean => {
  const publicDir = resolvePublicDir();
  const templatePath = path.join(resolveTemplateDir(), 'privacy.template.html');
  const outputPath = path.join(publicDir, 'privacy.html');

  // Stale output from an earlier, configured boot must not survive a reconfiguration.
  if (fs.existsSync(outputPath)) {
    fs.rmSync(outputPath);
  }

  if (!fs.existsSync(templatePath)) {
    // A configured operator with no template is a broken deployment, not a choice. Failing
    // loudly beats booting healthy-but-quiet with the policy silently unpublished.
    if (privacy) {
      throw new Error(
        `privacy.template.html not found at ${templatePath}, but PRIVACY_* is configured. ` +
          'Refusing to start rather than silently withhold the privacy policy.',
      );
    }
    Logger.warn('privacy.template.html not found, skipping generation');
    return false;
  }

  if (!privacy) {
    Logger.warn(
      'No PRIVACY_* configuration set: /privacy.html and the registration consent ' +
        'notice are disabled. Set PRIVACY_CONTACT_NAME, PRIVACY_ADDRESS_STREET, ' +
        'PRIVACY_ADDRESS_CITY, PRIVACY_ADDRESS_COUNTRY and PRIVACY_CONTACT_EMAIL to ' +
        'publish a privacy policy naming you as the controller.',
    );
    return false;
  }

  const keep = new Set<string>([
    privacy.hostingProvider ? 'HOSTING' : 'NO_HOSTING',
    ...(privacy.supervisoryAuthority ? ['AUTHORITY'] : []),
  ]);

  // Only tokens whose block survived are supplied; an unused one would be an unresolved
  // token, and substituteTokens turns that into a boot failure rather than a published
  // placeholder.
  const html = substituteTokens(
    applyOptionalBlocks(fs.readFileSync(templatePath, 'utf-8'), keep),
    {
      PRIVACY_CONTACT_NAME: privacy.contactName,
      PRIVACY_ADDRESS_STREET: privacy.addressStreet,
      PRIVACY_ADDRESS_CITY: privacy.addressCity,
      PRIVACY_ADDRESS_COUNTRY: privacy.addressCountry,
      PRIVACY_CONTACT_EMAIL: privacy.contactEmail,
      ...(privacy.hostingProvider
        ? { PRIVACY_HOSTING_PROVIDER: privacy.hostingProvider }
        : {}),
      ...(privacy.supervisoryAuthority
        ? { PRIVACY_SUPERVISORY_AUTHORITY: privacy.supervisoryAuthority }
        : {}),
    },
  );
  assertFullyRendered(html, 'privacy.html');

  fs.writeFileSync(outputPath, html);
  Logger.info('Generated privacy.html from template');
  return true;
};

/**
 * Renders `index.html` from its template, keeping the legal-consent block only when legal
 * pages actually exist to link to. The generic image ships no Terms of Service, so an
 * unconfigured instance must not ask its users to accept one.
 */
const generateIndexHtml = (options: {
  hasPrivacyPolicy: boolean;
  hasOperatorTerms: boolean;
  dataRegion?: string;
}): void => {
  const publicDir = resolvePublicDir();
  const templatePath = path.join(resolveTemplateDir(), 'index.template.html');
  const outputPath = path.join(publicDir, 'index.html');

  if (!fs.existsSync(templatePath)) {
    Logger.warn('index.template.html not found, skipping generation');
    return;
  }

  // The consent notice hangs off the privacy policy: without one there is nothing an
  // operator can lawfully ask consent to. The Terms link is separately optional so an
  // instance with a policy but no operator-supplied terms does not link to a 404.
  const keep = new Set<string>();
  if (options.hasPrivacyPolicy) {
    keep.add('LEGAL_CONSENT');
    if (options.hasOperatorTerms) keep.add('LEGAL_TERMS');
  }
  // The badge names the EU specifically, so only an EU/EEA operator may show it.
  if (EU_DATA_REGIONS.has(options.dataRegion?.trim().toUpperCase() ?? '')) {
    keep.add('EU_BADGE');
  }
  const html = applyOptionalBlocks(fs.readFileSync(templatePath, 'utf-8'), keep);
  assertFullyRendered(html, 'index.html');
  fs.writeFileSync(outputPath, html);
  Logger.info('Generated index.html from template');
};

/**
 * Copies operator-supplied legal pages from `<dataDir>/legal/` into the served directory.
 * This is how an operator publishes their own Terms of Service: the image deliberately
 * ships none, because ours name German law, a Leipzig venue and our own contact address.
 */
const installOperatorLegalPages = (dataDir: string): boolean => {
  const publicDir = resolvePublicDir();
  const sourcePath = path.join(dataDir, 'legal', 'terms.html');
  const outputPath = path.join(publicDir, 'terms.html');

  if (fs.existsSync(outputPath)) {
    fs.rmSync(outputPath);
  }

  // lstat, not existsSync: copyFileSync follows symlinks, and the destination is served
  // unauthenticated at /terms.html. A symlink pointing at the server's .env would publish it.
  const stat = fs.lstatSync(sourcePath, { throwIfNoEntry: false });
  if (!stat) {
    return false;
  }
  if (!stat.isFile()) {
    Logger.warn(
      `Ignoring ${sourcePath}: not a regular file. Symlinks are refused because the copy ` +
        'is served publicly at /terms.html.',
    );
    return false;
  }
  if (stat.size > MAX_OPERATOR_TERMS_BYTES) {
    Logger.warn(
      `Ignoring ${sourcePath}: ${stat.size} bytes exceeds the ${MAX_OPERATOR_TERMS_BYTES}-byte limit.`,
    );
    return false;
  }

  fs.copyFileSync(sourcePath, outputPath);
  Logger.info('Installed operator-supplied terms.html');
  return true;
};

export { ServerConfig, loadConfigFromEnv };

export const createServer = (
  config: Partial<ServerConfig> = {},
): {
  fastifyServer?: FastifyInstance;
  start: () => Promise<string>;
  stop: () => Promise<void>;
} => {
  const fullConfig = loadConfigFromEnv(config);

  // Ensure data directory exists
  if (!fs.existsSync(fullConfig.dataDir)) {
    fs.mkdirSync(fullConfig.dataDir, { recursive: true });
    Logger.info(`Created data directory: ${fullConfig.dataDir}`);
  }

  // Generate the legal pages, then tell the API whether consent can be required at all.
  // Order matters: index.html must reflect the pages that were actually written.
  const hasPrivacyPolicy = generatePrivacyHtml(fullConfig.privacy);
  const hasOperatorTerms = installOperatorLegalPages(fullConfig.dataDir);
  generateIndexHtml({
    hasPrivacyPolicy,
    hasOperatorTerms,
    dataRegion: fullConfig.dataRegion,
  });

  let fastifyServer: FastifyInstance | undefined;
  let starting = false;
  let cleaning: Promise<void> | undefined;
  const cleanup = (): Promise<void> => {
    if (cleaning) return cleaning;
    if (!fastifyServer) return Promise.resolve();
    cleaning = (async () => {
      const ws = getWsConnectionService();
      ws.stopHeartbeat(); ws.closeAll(); stopCleanupJobs();
      try { await fastifyServer.close(); }
      finally {
        try { await ws.drainAuthorization(); }
        finally {
          try { await disconnectDb(); }
          finally { resetWsConnectionService(); fastifyServer = undefined; }
        }
      }
    })();
    void cleaning.finally(() => { cleaning = undefined; }).catch(() => {});
    return cleaning;
  };

  return {
    get fastifyServer() {
      return fastifyServer;
    },
    start: async (): Promise<string> => {
      if (starting || fastifyServer || cleaning) throw new Error('Server already started');
      starting = true;
      try {
      initSyncService();
      fastifyServer = Fastify({
        logger: false, // We use our own logger
        bodyLimit: 20 * 1024 * 1024, // 20MB - needed for large imports
        // Add explicit timeouts for long-running operations
        connectionTimeout: 90000, // 90s - match client timeout
        requestTimeout: 80000, // 80s - must exceed DB timeout (60s) but be less than Caddy (85s)
        trustProxy: SERVER_TRUST_PROXY,
      });

      // 全局错误信封（error handler + not-found handler）—— 实现与注释在
      // `api-error.ts` 的 attachErrorEnvelope，那里也是它的测试锚点。
      attachErrorEnvelope(fastifyServer);

      // Security Headers
      await fastifyServer.register(helmet, SERVER_HELMET_CONFIG);

      // Rate Limiting (prevent brute force)
      if (!fullConfig.testMode?.enabled) {
        await fastifyServer.register(rateLimit, {
          max: 500,
          timeWindow: '15 minutes',
        });
      }

      // CORS Configuration
      // Supports both string origins and RegExp patterns
      if (fullConfig.cors.enabled) {
        const hasWildcard = fullConfig.cors.allowedOrigins?.some((o) => o === '*');
        await fastifyServer.register(cors, {
          origin: hasWildcard ? true : fullConfig.cors.allowedOrigins,
          methods: ['GET', 'HEAD', 'PUT', 'POST', 'DELETE', 'OPTIONS'],
          allowedHeaders: [
            'Authorization',
            'X-CSRF-Token',
            'Content-Type',
            'Content-Encoding',
            'Content-Transfer-Encoding', // Used by some HTTP clients for binary/base64 payloads
            'X-Expected-Rev',
            'X-Force-Overwrite',
            'X-Requested-With',
            'X-Heyta-Worker-Token',
            'X-Heyta-Database-Epoch',
          ],
          exposedHeaders: ['X-Rev', 'X-Updated-At'],
          credentials: true,
          maxAge: 86400,
          preflight: true,
        });
      }

      // Serve static files
      await fastifyServer.register(fastifyStatic, {
        root: resolvePublicDir(),
        prefix: '/',
      });

      // WebSocket support for real-time sync notifications
      // maxPayload: clients send app-level pongs (~20 bytes) and presence
      // messages (encrypted envelope + JSON wrapper, typically <1 KB). Must
      // stay >= MAX_PRESENCE_PAYLOAD_BYTES in websocket-connection.service.ts —
      // an undersized frame limit errors the WHOLE socket (sync included)
      // instead of just dropping the presence message.
      await fastifyServer.register(websocket, {
        options: { maxPayload: 8192 },
      });

      // Health Check - verifies database connectivity
      // Exempt from rate limiting (Kubernetes probes hit this every 5-15s)
      fastifyServer.get('/health', { config: { rateLimit: false } }, async (_, reply) => {
        try {
          // Simple query to verify DB is responsive
          await prisma.$queryRaw`SELECT 1`;
          const wsConnections = getWsConnectionService().getConnectionCount();
          return { status: 'ok', db: 'connected', wsConnections };
        } catch (err) {
          Logger.error('Health check failed: DB not responsive', err);
          return reply.status(503).send({
            status: 'error',
            db: 'disconnected',
            message: 'Database not responsive',
          });
        }
      });

      // Liveness - process health only, deliberately free of dependency checks.
      // Restarting the process cannot fix a database that is down, and the restart
      // lands a cold start exactly when the database comes back; on this chart it
      // also drops every client's live-sync websocket, since replicaCount > 1 is
      // rejected and there is no failover. Answering here still proves the event
      // loop is responsive. Exempt from rate limiting like /health, as probes are
      // frequent.
      fastifyServer.get('/live', { config: { rateLimit: false } }, async () => ({
        status: 'ok',
      }));

      // API Routes
      await fastifyServer.register(apiRoutes, {
        prefix: '/api',
        requireTermsConsent: isConsentRequired(fullConfig),
      });

      // Public inbound automation receiver. It is deliberately separate from the
      // authenticated API and receives only raw, signed bytes; the route seals them
      // to the account recipient key before writing the event ledger.
      await fastifyServer.register(inboundAutomationRoutes, {
        prefix: '/api',
        serverOrigin: fullConfig.publicUrl,
      });

      // Sync Routes (operation-based sync)
      await fastifyServer.register(syncRoutes, { prefix: '/api/sync' });

      // 支付商 webhook（provider 无关）。🔴 不套 authenticate ——
      // 调用方是支付商的机器，身份靠 adapter 验签。幂等靠 payment_events 唯一约束。
      // 🔴 adapter 列表来自**运营者配置**：没配支付商时只有 noop，自托管行为不变
      //    （`/api/billing/webhooks/wechat` 回 404，fail-closed）。
      await fastifyServer.register(webhookRoutes, {
        prefix: '/api/billing',
        adapters: createBillingAdaptersFromConfig(fullConfig),
      });

      // 收银台（用户侧）。🔴 **要 authenticate**：下单这件事必须绑定到一个
      // 已认证的用户，否则订单上写谁的 id 就是客户端说了算。
      // adapter 列表与 webhook 共用同一份配置；没配通道时它回 503
      // （而不是让 noop 接单 —— 那会把一笔真实支付变成一个必然抛错的调用）。
      await fastifyServer.register(checkoutRoutes, {
        prefix: '/api/billing',
        adapters: createBillingAdaptersFromConfig(fullConfig),
        publicUrl: fullConfig.publicUrl,
        // 🔴 「这一档这台实例交付得了吗」的判据来自**同一份**已加载的配置：
        //    `managedAi` 不存在 ⇒ 托管代理对每个请求回 503 ⇒ 收银台不许卖 ¥12 那一档。
        //    不在路由里再 `loadConfigFromEnv()` 一次 —— 第二个配置源就是分叉的第一现场。
        managedAiConfigured: fullConfig.managedAi !== undefined,
      });

      // Web Push 订阅（Windows PWA 小组件的刷新机制）。
      //
      // 🔴 与收银台同一姿态：**没配 VAPID 时路由照常注册，但全部回 503**。
      //    不注册的话浏览器会拿到 404，而 404 与"这个能力没开"是两件事 ——
      //    客户端分不清"这台服务器不支持"和"我路径写错了"。
      // 🔴 启动时**一次性**把 Web Push 的运行期配置定下来。
      //
      //    不做成"每次推送时再读一次 config"：`config.webPush` 是**可选**的，
      //    于是每个调用点都要判一次 null —— 而那种判断会被漏掉一处，
      //    症状是"某个入口静默不推送"。这里只判一次。
      //
      //    ⚠️ 没配时就传 `null`：`notifyWidgetSubscribers` 见到 null 会
      //    **立刻返回，连一次数据库查询都不做**（自托管是默认形态，
      //    而同步热路径上的每一次多余查询都会被乘以每个用户每次上传）。
      configureWidgetPush(
        fullConfig.webPush
          ? {
              vapidKeys: {
                privateKey: Buffer.from(fullConfig.webPush.privateKey, 'base64url'),
                publicKey: Buffer.from(fullConfig.webPush.publicKey, 'base64url'),
              },
              subject: fullConfig.webPush.subject,
            }
          : null,
        createPrismaPushSubscriptionStore(),
      );

      await fastifyServer.register(pushRoutes, {
        prefix: '/api/push',
        store: createPrismaPushSubscriptionStore(),
        vapidPublicKey: fullConfig.webPush?.publicKey ?? null,
      });

      // WebSocket routes for real-time sync notifications
      await fastifyServer.register(wsRoutes, { prefix: '/api/sync' });

      // 通知中心 + 活动（福利中心）。
      //
      // 🔴 与计费闸门**无关**，所以它既不带 entitlement guard，也不受
      //    `entitlements.enabled` 影响：到期用户照样要能看到
      //    "有人用我的邀请码激活了" —— 那是他的账号事实，不是付费能力。
      //    把通知也放到闸门后面，会让一个到期的人连"我为什么被降级"都看不到。
      await fastifyServer.register(activityRoutes, { prefix: '/api' });

      // 共享清单（多人协作，ADR-0062）。role 硬门在路由内部逐 op 裁决；
      // entitlement 闸门只挂创建/邀请两端（owner 付费、成员免费）。
      await fastifyServer.register(shareRoutes, { prefix: '/api' });

      // 账号资料（R10：昵称 + 明文头像，ADR-0079）。它**不在** `apiRoutes` 里，理由和
      // `activityRoutes` 一样：那一个文件已经 1868 行，而这几条路由与认证/同步
      // 没有任何共享状态。路径与客户端共用 `@heyta/shared-schema` 的常量。
      // ⚠️ 它同样不受计费闸门影响 —— 改自己的昵称不是付费能力。
      await fastifyServer.register(accountProfileRoutes, { prefix: '/api' });
      // 换绑登录邮箱 + 登录会话（工单 W1/W2/W3，ADR-0063）。同一枚 `/api` 前缀，
      // 路径常量在 `@heyta/shared-schema` 里，服务端与客户端拼的是同一个字面量。
      await fastifyServer.register(accountSecurityRoutes, { prefix: '/api' });
      // 飞书（Lark）网页应用登录（OAuth 2.0）。两条挂载点同一套实现，靠 `scope`
      // 区分普通面（app）与管理后台面（admin）。配置全来自环境（`FEISHU_LOGIN_*`）；
      // 没配时 `/status` 报 `enabled:false`、`/start` 回 503，宿主据此隐藏入口。
      // 🔴 会话经产物页 URL 的 fragment 投递（不进日志、不进 Referer），
      //    与本仓库邮件确认页 / 桌面壳回跳是同一条通道。
      await fastifyServer.register(feishuRoutes, {
        prefix: '/api',
        publicUrl: fullConfig.publicUrl,
        webAppPath: fullConfig.webAppPath,
      });
      // 日历导出订阅源：`GET /api/calendar/feed-token`（登录签发）+ `GET /calendar/<token>.ics`
      // （公开、无 cookie，供 Google/Outlook 订阅）。无 `CALENDAR_FEED_SECRET` 时整段 503 禁用。
      await fastifyServer.register(calendarFeedRoutes);
      // 任务附件的**字节**通道（工单 #9）。同样不在 `apiRoutes` 里：它与同步没有
      // 共享状态，而它的 20 MiB 级 `bodyLimit` 只能按路由设（全局是 20 MB，
      // 放全局会让任何一个接口都能吃满请求体额度）。
      // 🔴 上线顺序：`ATTACHMENT` 已在 `ENTITY_TYPES` 里，同步白名单派生自它，
      // 所以**这个服务端必须先于客户端部署**，否则上传既被 op 侧拒绝、也没人收字节。
      await fastifyServer.register(attachmentRoutes, { prefix: '/api' });

      // 调休/补班（公共事实）的**匿名只读**下行。W4b，定性见 ADR-0052。
      //
      // 🔴 这是这个服务端上**第一条**不需要凭据就能读的 JSON 下行
      //（`push.routes.ts:127` 那条 vapid 是认证**后**只读，未登录 401）。
      // 因此两件事必须在这一处显式决定，而不是沿用默认：
      //   · 速率：per-route `rateLimit`（见 `HOLIDAY_PUBLIC_RATE_LIMIT`），比全局那一条紧；
      //   · 缓存：ETag + `Cache-Control`，让"匿名 + 全量数据"不变成每次渲染都打一遍服务端。
      // ⚠️ 它**不受计费闸门影响**，与 `activityRoutes` 同一条理由：
      //    日历上"哪天上班"不是付费能力，把它放到闸门后面会让到期用户看到
      //    一个**少了标注**的日历，而那不是"降级"，那是**界面在悄悄说谎**。
      //    同理它也**不需要** `requireTermsConsent`：读公共事实不产生任何账号级写入。
      await fastifyServer.register(holidayAdjustmentRoutes, { prefix: '/api' });

      // 运营公告的读面（ADR-0075）。它与调休那条**同为"部署方下发的内容"**，
      // 但**要 token**：读者是登录进来的用户，不是搜索引擎（理由见那文件的注释）。
      // ⚠️ 同样**不受计费闸门影响**：一条"今晚要维护"的公告把付费用户挡在外面，
      //    比少一个标注严重得多 —— 那是这条通道存在的唯一理由。
      await fastifyServer.register(announcementRoutes, { prefix: '/api' });

      // 自动更新：版本策略接口（`GET /api/app-version`）。匿名、只读、`Cache-Control: no-store`。
      // 与调休同属「公共事实」：更新检查发生在登录之前，载荷零身份维度（`deviceId` 只做灰度分桶）。
      // 判定标志由服务端算、客户端只读，见 docs/plans/app-auto-update.md。
      await fastifyServer.register(appVersionRoutes, { prefix: '/api' });

      // First-party telemetry ingestion + user feedback endpoints.
      await fastifyServer.register(telemetryRoutes, { prefix: '/api' });


      // 运营管理后台（ADR-0038）。**默认没有人是管理员**（`users.is_admin` 默认
      // false），所以这个前缀对所有人都是 403，直到有人跑过
      // `pnpm --filter @heyta/server admin:grant <email>`。
      //
      // 🔴 闸门在插件内部（`admin.routes.ts` 的 `addHook('preHandler', requireAdmin)`），
      //    不是在这里 —— 这样"新增一条 admin 路由忘了加鉴权"是不可能的。
      await fastifyServer.register(adminRoutes, {
        prefix: '/api/admin',
        // 退款那三条要挑通道：按**订单当初的 provider** 挑，所以这里给的是
        // 与收银台/回调**同一份** adapter 列表（同一个构造函数、同一个配置源）。
        // 另起一份 `createWechatBillingAdapter(...)` 会造出"下单能通、退款说没配"
        // 这种分叉 —— 两处配置迟早漂移，而漂移的第一现场总是钱。
        adapters: createBillingAdaptersFromConfig(fullConfig),
      });

      // 托管 AI 的服务端代理（ADR-0054 §6 前置顺序里"把计量接到生产路径上"那一步）。
      //
      // 🔴 **这里不传任何选项**，是有意的：上游配置走环境（`MANAGED_AI_*`）、
      //    白名单表走 `ai/managed-upstream.ts` 那份常量、额度走 `metering.ts` 那个常量、
      //    SQL 面走 Prisma、传输层走 `globalThis.fetch`。测试注入的是**同一批入参的替身**，
      //    所以"测试里合格的上游在生产上仍然合格"这句话不是靠信任维持的。
      //
      // 🔴 这条路由**不受** `ENTITLEMENT_GATE_ENABLED` 影响，与上面 `syncRoutes` 的权益闸门**相反**。
      //    理由不是遗漏：`consumeManagedAiRequest` 的**周期锚点**取自"有效且授予 `ai` 的那一行
      //    订阅的最晚到期时刻"（`ai/metering.ts` 的 `managedAiPeriodAnchor`），
      //    没有这样一行时它返回 `MISSING_PERIOD_END` 并**拒绝** —— 也就是说这条路上
      //    "关掉权益判定"在数据结构上就不存在，额度计的是"哪一个周期"这件事本身来自订阅行。
      //    ⚠️ 代价要说破：一台自托管实例即使配了 `MANAGED_AI_ENABLED=true`，
      //    也要给账号**写入一行带 `ai` grants 的订阅**才能用这条路由
      //    （运营者动作，同 `admin:grant` 那一类）。"给自托管一个不需要订阅的形态"
      //    需要先改锚点的来源，那是**另一个决定**，不在本轮里顺手做。
      // 网关配置里显式加入的 http 上游（如自建 PP）——把它加进托管代理的 egress 允许面。
      const gwEgress = gatewayEgressAllowance();
      await fastifyServer.register(managedAiProxyRoutes, {
        prefix: '/api/ai',
        ...(gwEgress.hosts.length === 0 ? {} : { hosts: [...SERVER_MANAGED_MODEL_HOSTS, ...gwEgress.hosts] }),
        ...(gwEgress.plaintextHosts.length === 0 ? {} : { plaintextHosts: gwEgress.plaintextHosts }),
      });

      // 管理后台：AI 网关配置（上游增删改查/试连；插件内 requireAdmin 鉴权）。
      await fastifyServer.register(aiGatewayRoutes, { prefix: '/api/admin' });

      // 管理后台：遥测漏斗、异常监控、工单、活动、实验与导出运维路由（插件内 requireAdmin 鉴权）。
      await fastifyServer.register(opsAdminRoutes, { prefix: '/api/admin' });

      // 云端 Agent 工具 API（读工具经 op 归约状态执行；写未接、返回 501）。
      await fastifyServer.register(agentToolsRoutes, buildAgentToolsOptions(prisma as unknown as OpsReader));

      // Test Routes (only in test mode)
      if (fullConfig.testMode?.enabled) {
        await fastifyServer.register(testRoutes, { prefix: '/api/test' });
        Logger.warn('TEST MODE ENABLED - Test routes available at /api/test/*');
      }

      // Page Routes
      await fastifyServer.register(pageRoutes, { prefix: '/' });

      // 共享 UI（"打开浏览器就能用"的那一半）。挂在**最后**：它只吃 /app/ 前缀，
      // 但兜底处理在封装作用域内，晚注册可以保证前面任何一条真路由先被匹配。
      await registerWebApp(fastifyServer, resolveWebAppMount(fullConfig));

      const address = await fastifyServer.listen(createListenOptions(fullConfig));
      startCleanupJobs();
      getWsConnectionService().startHeartbeat((userId, clientId) => getSyncService().touchDevice(userId, clientId));
      Logger.info(`Server started on ${address}`);
      return address;
      } catch (err) {
        await cleanup();
        throw err;
      } finally { starting = false; }
    },
    stop: async (): Promise<void> => {
      if (starting) throw new Error('Cannot stop while server is starting');
      if (!fastifyServer) return;
      await cleanup();
    },
  };
};
