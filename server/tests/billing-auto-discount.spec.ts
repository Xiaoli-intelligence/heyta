import { describe, expect, it } from 'vitest';

import {
  AUTO_DISCOUNT_CONDITIONS,
  decodeAutoDiscountRows,
  encodeAutoDiscountCondition,
  matchesAutoDiscountCondition,
  parseAutoDiscountOffPercent,
  parseStoredAutoDiscountFields,
} from '../src/billing/auto-discount';
import { DEFAULT_PRICE_BOOK, type PriceBookEntry } from '../src/billing/price-book';
import { normalizeCouponCode, type CouponDefinition } from '../src/billing/coupon';
import { quoteOrder, type OrderQuote, type QuoteRequest } from '../src/billing/quote';

const NOW = 1_800_000_000_000;

const rule = (
  id: number,
  condition: 'all' | 'monthly' | 'yearly' | 'first_purchase',
  offPercent: number,
) => ({ id, condition, offPercent });

const quote = (
  request: Partial<QuoteRequest> = {},
  deps: {
    readonly rules?: readonly ReturnType<typeof rule>[];
    readonly coupons?: readonly CouponDefinition[];
    readonly baseline?: readonly PriceBookEntry[];
  } = {},
): OrderQuote =>
  quoteOrder(
    {
      priceId: 'hosted-monthly',
      currency: 'CNY',
      region: 'CN',
      candidateCodes: [],
      ...request,
    },
    {
      baseline: deps.baseline ?? DEFAULT_PRICE_BOOK,
      overrides: [],
      couponsByCode: new Map(
        (deps.coupons ?? []).map((coupon) => [
          normalizeCouponCode(coupon.code ?? `@@${coupon.id}`),
          coupon,
        ]),
      ),
      autoDiscountRules: deps.rules ?? [],
      now: NOW,
    },
  );

const fixedCoupon = (amountOffMinor: number): CouponDefinition => ({
  id: 'launch',
  code: 'LAUNCH',
  name: '立减',
  benefit: { kind: 'fixed', amountOffMinor },
  currency: 'CNY',
  priceIds: null,
  validFrom: 0,
  validUntil: null,
  maxRedemptions: null,
  maxRedemptionsPerUser: null,
  minimumOrderMinor: null,
  firstPurchaseOnly: false,
  regions: null,
  enabled: true,
});

describe('自动折扣：严格校验与 v1 版本', () => {
  it('四类条件是封闭词表，新规则只写 v1: 前缀', () => {
    expect(AUTO_DISCOUNT_CONDITIONS).toEqual([
      'all',
      'monthly',
      'yearly',
      'first_purchase',
    ]);
    for (const condition of AUTO_DISCOUNT_CONDITIONS) {
      expect(encodeAutoDiscountCondition(condition)).toBe(`v1:${condition}`);
      expect(parseStoredAutoDiscountFields({ condition: `v1:${condition}`, off: '20%' })).toEqual({
        condition,
        offPercent: 20,
      });
    }
  });

  it.each(['all', 'yearly', 'VIP', 'v1:', 'v1:weekly', 'v1:all ', ' v1:all', 'v2:all'])(
    '旧自由文本或非 v1 条件 %j 不得被解析为规则',
    (condition) => {
      expect(parseStoredAutoDiscountFields({ condition, off: '20%' })).toBeNull();
    },
  );

  it.each([
    '0%',
    '00%',
    '01%',
    '1%',
    '99%',
    '100%',
    '101%',
    '-5%',
    '20',
    '20.5%',
    '20%%',
    ' 20%',
    '20% ',
    'abc',
    '',
    null,
    20,
  ])('折扣只接受 1%-99% 的规范整数百分比，拒绝 %j', (off) => {
    const parsed = parseAutoDiscountOffPercent(off);
    if (off === '1%' || off === '99%') {
      expect(parsed).toBe(Number(String(off).slice(0, -1)));
    } else {
      expect(parsed).toBeNull();
    }
  });

  it('旧自由文本即使 active=true 也不会进入生效规则列表', () => {
    const decoded = decodeAutoDiscountRows([
      { id: 1, condition: 'VIP', off: '30%', active: true },
      { id: 2, condition: 'v1:all', off: '100%', active: true },
      { id: 3, condition: 'v1:all', off: '10%', active: false },
      { id: 4, condition: 'v1:all', off: '10%', active: true },
    ]);
    expect(decoded.rules).toEqual([rule(4, 'all', 10)]);
    expect(decoded.invalid.map((item) => item.id)).toEqual([1, 2]);
  });
});

describe('自动折扣：条件匹配与报价', () => {
  it('monthly / yearly 按 priceId 周期匹配，all 匹配任意档', () => {
    expect(matchesAutoDiscountCondition('all', { priceId: 'hosted-monthly', userHasPaidOrder: true })).toBe(true);
    expect(matchesAutoDiscountCondition('monthly', { priceId: 'hosted-monthly', userHasPaidOrder: true })).toBe(true);
    expect(matchesAutoDiscountCondition('monthly', { priceId: 'hosted-yearly', userHasPaidOrder: true })).toBe(false);
    expect(matchesAutoDiscountCondition('yearly', { priceId: 'hosted-yearly', userHasPaidOrder: true })).toBe(true);
    expect(matchesAutoDiscountCondition('yearly', { priceId: 'hosted-monthly', userHasPaidOrder: true })).toBe(false);
  });

  it('first_purchase 只对历史无已支付订单的用户生效', () => {
    expect(matchesAutoDiscountCondition('first_purchase', { priceId: 'hosted-monthly', userHasPaidOrder: false })).toBe(true);
    expect(matchesAutoDiscountCondition('first_purchase', { priceId: 'hosted-monthly', userHasPaidOrder: true })).toBe(false);
  });

  it('monthly 规则只作用于月付订单，年付订单不误用', () => {
    const rules = [rule(1, 'monthly', 20)];
    expect(quote({}, { rules }).discountMinor).toBe(100);
    const yearlyBook: readonly PriceBookEntry[] = [
      {
        priceId: 'hosted-yearly',
        currency: 'CNY',
        amountMinor: 5000,
        effectiveFrom: 0,
        effectiveUntil: null,
      },
    ];
    const yearly = quote({ priceId: 'hosted-yearly' }, { rules, baseline: yearlyBook });
    expect(yearly.discountMinor).toBe(0);
    expect(yearly.appliedAutoDiscountRuleId).toBeNull();
    expect(quote({ priceId: 'hosted-yearly' }, { rules: [rule(2, 'yearly', 30)], baseline: yearlyBook }).discountMinor).toBe(1500);
  });

  it('first_purchase 用真实的用户历史事实，老用户不享受', () => {
    const rules = [rule(1, 'first_purchase', 30)];
    expect(quote({ userHasPaidOrder: false }, { rules }).discountMinor).toBe(150);
    expect(quote({ userHasPaidOrder: true }, { rules }).discountMinor).toBe(0);
  });

  it('多规则只取最大折扣，且返回命中的规则 id', () => {
    const q = quote(
      { userHasPaidOrder: false },
      {
        rules: [
          rule(10, 'all', 10),
          rule(20, 'monthly', 20),
          rule(30, 'first_purchase', 30),
          rule(40, 'yearly', 50),
        ],
      },
    );
    expect(q.originalAmountMinor).toBe(500);
    expect(q.discountMinor).toBe(150);
    expect(q.finalAmountMinor).toBe(350);
    expect(q.appliedAutoDiscountRuleId).toBe(30);
    expect(q.appliedCouponId).toBeNull();
  });

  it('同折扣时按较低规则 id 确定性选择', () => {
    const q = quote({}, { rules: [rule(8, 'all', 20), rule(3, 'monthly', 20)] });
    expect(q.appliedAutoDiscountRuleId).toBe(3);
  });

  it('手工券优先，自动折扣不叠加', () => {
    const q = quote(
      { candidateCodes: ['LAUNCH'] },
      { rules: [rule(1, 'all', 50)], coupons: [fixedCoupon(100)] },
    );
    expect(q.appliedCouponId).toBe('launch');
    expect(q.discountMinor).toBe(100);
    expect(q.finalAmountMinor).toBe(400);
    expect(q.appliedAutoDiscountRuleId).toBeNull();
  });

  it('手工券无效时回落到自动折扣，而不是叠加', () => {
    const q = quote(
      { candidateCodes: ['NOPE'] },
      { rules: [rule(1, 'all', 20)] },
    );
    expect(q.appliedCouponId).toBeNull();
    expect(q.appliedAutoDiscountRuleId).toBe(1);
    expect(q.discountMinor).toBe(100);
    expect(q.finalAmountMinor).toBe(400);
    expect(q.rejectedCoupons[0]).toMatchObject({ reason: 'unknown_coupon' });
  });

  it('折扣封顶后实付不低于最低可付金额；极端小额券不至于把单打成 0 元', () => {
    const oneCentBook: readonly PriceBookEntry[] = [
      {
        priceId: 'hosted-monthly',
        currency: 'CNY',
        amountMinor: 2,
        effectiveFrom: 0,
        effectiveUntil: null,
      },
    ];
    const q = quote({}, { rules: [rule(1, 'all', 99)], baseline: oneCentBook });
    // 2 分的 99% 向上取整是 2 分，但封顶后最多减 1 分，实付仍为 1 分。
    expect(q.discountMinor).toBe(1);
    expect(q.finalAmountMinor).toBe(1);
    expect(q.appliedAutoDiscountRuleId).toBe(1);
  });
});
