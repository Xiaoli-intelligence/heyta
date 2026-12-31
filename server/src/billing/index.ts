/**
 * billing 模块出口。
 *
 * 🔴 零运行时依赖：本模块只定义支付商无关的接口形状 + 一个空实现，
 * **不接任何真实支付商 SDK**（选型待用户确认实体状况，
 * 见 `docs/plans/subscription-provider-selection.md` §8）。
 */
export {
  SUBSCRIPTION_STATUSES,
  isSubscriptionStatus,
} from './types';
export type {
  BillingAdapter,
  CheckoutResult,
  CreateCheckoutInput,
  NormalizedPaymentEvent,
  RevokeEntitlementInput,
  SubscriptionStatus,
  WebhookHeaders,
  WebhookVerification,
} from './types';

export {
  BillingProviderNotConfiguredError,
  NOOP_PROVIDER,
  createNoopBillingAdapter,
} from './noop.adapter';

export {
  DEFAULT_BILLING_ADAPTERS,
  createBillingAdapterRegistry,
  createBillingAdaptersFromConfig,
} from './registry';
export type { BillingAdapterRegistry } from './registry';

// 微信支付（Native 扫码）。🔴 零依赖：全部用 `node:crypto` 手写。
export {
  WECHAT_API_BASE_URL,
  WECHAT_DEFAULT_PRICES,
  WECHAT_NATIVE_PATH,
  WECHAT_NOTIFY_PATH,
  WECHAT_ONE_TIME_PERIOD_DAYS,
  WECHAT_OUT_TRADE_NO_MAX_LENGTH,
  WECHAT_PROVIDER,
  WECHAT_SIGNATURE_MAX_AGE_MS,
  WECHAT_SUPPORTED_CURRENCIES,
  WechatApiError,
  WechatInvalidAmountError,
  WechatInvalidDescriptionError,
  WechatInvalidOutTradeNoError,
  WechatUnknownPriceError,
  WechatUnsupportedCurrencyError,
  assertUsableOutTradeNo,
  buildRequestSignatureMessage,
  buildWechatAuthorizationHeader,
  buildWebhookSignatureMessage,
  createWechatBillingAdapter,
  decryptWechatResource,
  isWechatTimestampFresh,
  normalizePemKey,
  parseUserIdFromAttach,
  parseWechatTime,
  signWechatRequest,
  verifyWechatSignature,
} from './wechat.adapter';

// 这两块不是微信的东西 —— 订单号与事件 id 都是本仓自己的格式。
export { buildOutTradeNo, parseUserIdFromOutTradeNo } from './out-trade-no';
export { PAYMENT_SUCCEEDED_EVENT_PREFIX, buildPaymentEventId } from './payment-event-id';
export type {
  WechatPayAdapterOptions,
  WechatPrice,
  WechatRequestSignatureInput,
  WechatResourceCiphertext,
} from './wechat.adapter';

// 一次性支付的周期叠加（服务端侧镜像 + 漂移守卫，见对应文件头）。
export {
  SUBSCRIPTION_PERIOD_DAYS,
  extendSubscriptionPeriod,
} from '@heyta/domain';
export type { ExtendSubscriptionPeriodInput } from '@heyta/domain';

// 可调价 + 优惠券（见 docs/adr/0018-adjustable-pricing-and-coupons.md）。
// 纯函数层：金额算术 / 版本化价目表 / 券判定 / 计价。
export {
  CURRENCIES,
  MIN_CHARGEABLE_AMOUNT_MINOR,
  MINOR_UNITS_PER_MAJOR,
  PERCENT_OFF_BP_MAX,
  PERCENT_SCALE,
  breakdownAmount,
  clampDiscountMinor,
  computeDiscountMinor,
  formatMinor,
  isCurrency,
  isMinorAmount,
  isPercentOffBp,
} from './money';
export type { AmountBreakdown, Currency, DiscountBenefit } from './money';

export {
  AUTO_DISCOUNT_CONDITIONS,
  AUTO_DISCOUNT_CONDITION_PREFIX,
  AUTO_DISCOUNT_OFF_PATTERN,
  decodeAutoDiscountRows,
  encodeAutoDiscountCondition,
  isAutoDiscountCondition,
  matchesAutoDiscountCondition,
  parseAutoDiscountOffPercent,
  parseStoredAutoDiscountFields,
  selectAutoDiscount,
} from './auto-discount';
export type {
  AutoDiscountCondition,
  AutoDiscountMatchContext,
  AutoDiscountRuleDefinition,
  AutoDiscountSelection,
  InvalidAutoDiscountRow,
  ParsedAutoDiscountFields,
  StoredAutoDiscountFields,
  StoredAutoDiscountRow,
} from './auto-discount';

export {
  DEFAULT_PRICE_BOOK,
  InvalidPriceBookError,
  PriceBookOverlapError,
  PriceNotEffectiveError,
  UnknownPriceError,
  assertValidPriceBook,
  isEntryEffectiveAt,
  projectPrices,
  resolveEffectivePrice,
  resolvePriceEntry,
  validatePriceBook,
} from './price-book';
export type { PriceBookEntry } from './price-book';

export {
  COUPON_REJECTION_EXPLANATION,
  COUPON_REJECTION_REASONS,
  EMPTY_COUPON_USAGE,
  InvalidCouponDefinitionError,
  REGIONS,
  evaluateCoupon,
  isRegion,
  normalizeCouponCode,
  validateCouponDefinition,
} from './coupon';
export type {
  CouponAccepted,
  CouponBenefit,
  CouponContext,
  CouponDefinition,
  CouponEvaluateRejection,
  CouponEvaluation,
  CouponRejected,
  CouponRejectionReason,
  CouponUsage,
  Region,
} from './coupon';

export {
  DEFAULT_PAYMENT_WINDOW_MS,
  MAX_COUPONS_PER_ORDER,
  QuotePricingError,
  isSellableCurrency,
  quoteOrder,
} from './quote';
export type { OrderQuote, QuoteRequest, RejectedCoupon } from './quote';

// 持久化层：SQL 走 `SqlExecutor` 端口，于是同一份 SQL 能在 PGlite（真的 PostgreSQL）
// 上被跑一遍。见 docs/reference/pricing-and-coupons.md §7。
export {
  AUDIT_ACTIONS,
  COUNTED_REDEMPTION_STATES,
  CouponDefinitionRejectedError,
  CouponQuotaExceededError,
  ORDER_STATUSES,
  PriceVersionConflictError,
  REDEMPTION_STATES,
  appendAudit,
  createOrderWithReservation,
  createPrismaSqlExecutor,
  // 🔴 事务**内**的结算入口 + 把 Prisma 事务 client 包成 `SqlRunner` 的工厂：
  // webhook 把"授予权益 + 结算订单"放进同一个事务，用的就是这两个。
  createPrismaSqlRunner,
  expireStaleOrders,
  failOrder,
  loadCouponUsage,
  loadCoupons,
  loadAutoDiscountRules,
  loadPriceOverrides,
  loadPricingAudit,
  loadUserHasPaidOrder,
  publishPriceVersion,
  reverseOrderOnRefund,
  serializeRejections,
  settleOrderPaid,
  settleOrderPaidInTransaction,
  toCouponDefinition,
  toMillis,
  upsertCoupon,
} from './pricing-store';
export type {
  AuditAction,
  CouponWrite,
  CreateOrderInput,
  InvalidCouponRow,
  OrderStatus,
  PrismaLikeClient,
  PrismaTransactionClient,
  PricingAuditEntry,
  PublishPriceInput,
  RedemptionState,
  SettleOrderOutcome,
  SettleOrderPaidInput,
  SqlExecutor,
  SqlRunner,
} from './pricing-store';

export { applyPaymentEvent } from './apply-event';
export type {
  ApplyPaymentEventDeps,
  ExistingSubscription,
  PaymentEventApplyOutcome,
  PaymentEventIgnoreReason,
  SubscriptionWrite,
} from './apply-event';

export {
  BILLING_AUDIT_EVENTS,
  buildSubscriptionApplyDeps,
  isDuplicatePaymentEventError,
  settleAndApplyEvent,
  webhookRoutes,
} from './webhook.routes';
export type {
  SettleAndApplyDeps,
  SettleAndApplyResult,
  SubscriptionTxClient,
  SubscriptionTxDelegate,
  WebhookRoutesOptions,
} from './webhook.routes';

// 存量订单对账（补结算）。见 `reconcile.ts` 的文件头：定义、重复性与边界都在那里。
export {
  DEFAULT_RECONCILE_LIMIT,
  buildReconcileEvent,
  findUnsettledPaidOrders,
  reconcileUnsettledPaidOrders,
} from './reconcile';
export type {
  FindUnsettledPaidOrdersInput,
  ReconcileApplier,
  ReconcileInput,
  ReconcileOrderOutcome,
  ReconcileReport,
  UnsettledPaidOrder,
} from './reconcile';
export { runBillingReconciliation } from './reconcile-job';

export { checkoutRoutes } from './checkout.routes';
export type { CheckoutRoutesOptions } from './checkout.routes';
