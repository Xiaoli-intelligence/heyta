/**
 * 自动折扣规则（v1）。
 *
 * 规则只允许四类封闭条件与 1%-99% 的整数百分比减免，避免运营自由文本被当成
 * 可执行规则。新规则在 `condition` 上写 `v1:` 前缀；没有该前缀的历史自由文本
 * 即使 `active=true` 也不会进入计价，更不会在后台被静默启用。
 */

import {
  MIN_CHARGEABLE_AMOUNT_MINOR,
  computeDiscountMinor,
  isMinorAmount,
} from './money';

export const AUTO_DISCOUNT_CONDITIONS = [
  'all',
  'monthly',
  'yearly',
  'first_purchase',
] as const;
export type AutoDiscountCondition = (typeof AUTO_DISCOUNT_CONDITIONS)[number];

export const AUTO_DISCOUNT_CONDITION_PREFIX = 'v1:';
export const AUTO_DISCOUNT_OFF_PATTERN = /^(?:[1-9]|[1-9][0-9])%$/;

export const isAutoDiscountCondition = (value: unknown): value is AutoDiscountCondition =>
  typeof value === 'string' &&
  (AUTO_DISCOUNT_CONDITIONS as readonly string[]).includes(value);

export const encodeAutoDiscountCondition = (condition: AutoDiscountCondition): string =>
  `${AUTO_DISCOUNT_CONDITION_PREFIX}${condition}`;

/** 只接受规范形态 `1%` … `99%`（不补零、不带小数、不带空白）。 */
export const parseAutoDiscountOffPercent = (value: unknown): number | null => {
  if (typeof value !== 'string' || !AUTO_DISCOUNT_OFF_PATTERN.test(value)) return null;
  const percent = Number(value.slice(0, -1));
  return Number.isInteger(percent) && percent >= 1 && percent <= 99 ? percent : null;
};

export interface StoredAutoDiscountFields {
  readonly condition: unknown;
  readonly off: unknown;
}

export interface ParsedAutoDiscountFields {
  readonly condition: AutoDiscountCondition;
  readonly offPercent: number;
}

export const parseStoredAutoDiscountFields = (
  fields: StoredAutoDiscountFields,
): ParsedAutoDiscountFields | null => {
  if (typeof fields.condition !== 'string') return null;
  if (!fields.condition.startsWith(AUTO_DISCOUNT_CONDITION_PREFIX)) return null;
  const condition = fields.condition.slice(AUTO_DISCOUNT_CONDITION_PREFIX.length);
  if (!isAutoDiscountCondition(condition)) return null;
  const offPercent = parseAutoDiscountOffPercent(fields.off);
  if (offPercent === null) return null;
  return { condition, offPercent };
};

export interface AutoDiscountRuleDefinition extends ParsedAutoDiscountFields {
  readonly id: number;
}

export interface StoredAutoDiscountRow extends StoredAutoDiscountFields {
  readonly id: number;
  readonly active: unknown;
}

export interface InvalidAutoDiscountRow {
  readonly id: number;
  readonly problems: readonly string[];
}

/**
 * 从库里的行筛出**当前可执行的**规则。仅 `active === true` 且字段通过严格
 * v1 校验的行会留下；旧自由文本即使被标成 active 也只进 `invalid`，绝不生效。
 */
export const decodeAutoDiscountRows = (
  rows: readonly StoredAutoDiscountRow[],
): {
  readonly rules: readonly AutoDiscountRuleDefinition[];
  readonly invalid: readonly InvalidAutoDiscountRow[];
} => {
  const rules: AutoDiscountRuleDefinition[] = [];
  const invalid: InvalidAutoDiscountRow[] = [];
  for (const row of rows) {
    if (row.active !== true) continue;
    const parsed = parseStoredAutoDiscountFields(row);
    if (parsed === null) {
      invalid.push({
        id: row.id,
        problems: ['condition 必须是 v1:all / v1:monthly / v1:yearly / v1:first_purchase，且 off 必须是 1%-99%'],
      });
      continue;
    }
    rules.push({ id: row.id, ...parsed });
  }
  return { rules, invalid };
};

export interface AutoDiscountMatchContext {
  readonly priceId: string;
  readonly userHasPaidOrder: boolean;
}

// Only the billing-period suffix of a price ID is meaningful. A label in
// the middle of an unrelated ID cannot grant an automatic discount.
const hasPricePeriod = (priceId: string, period: 'monthly' | 'yearly'): boolean =>
  priceId.endsWith('-' + period);

export const matchesAutoDiscountCondition = (
  condition: AutoDiscountCondition,
  context: AutoDiscountMatchContext,
): boolean => {
  switch (condition) {
    case 'all':
      return true;
    case 'monthly':
      return hasPricePeriod(context.priceId, 'monthly');
    case 'yearly':
      return hasPricePeriod(context.priceId, 'yearly');
    case 'first_purchase':
      return !context.userHasPaidOrder;
    default: {
      const never: never = condition;
      throw new Error(`未知的自动折扣条件：${JSON.stringify(never)}`);
    }
  }
};

export interface AutoDiscountSelection {
  readonly ruleId: number | null;
  readonly discountMinor: number;
}

/**
 * 在所有命中规则里取折扣最大的一条；折扣封顶到仍可支付（实付 ≥ 1 分）。
 * 不叠加多条规则，也不手工券叠加。
 */
export const selectAutoDiscount = (
  rules: readonly AutoDiscountRuleDefinition[],
  context: AutoDiscountMatchContext & { readonly originalAmountMinor: number },
): AutoDiscountSelection => {
  if (!isMinorAmount(context.originalAmountMinor) || context.originalAmountMinor < 0) {
    throw new RangeError(
      `原价必须是 ≥ 0 的安全整数（最小单位），实际 ${context.originalAmountMinor}`,
    );
  }
  const maxDiscountMinor = Math.max(
    0,
    context.originalAmountMinor - MIN_CHARGEABLE_AMOUNT_MINOR,
  );
  let best: { readonly ruleId: number; readonly discountMinor: number } | null = null;

  for (const rule of rules) {
    if (!matchesAutoDiscountCondition(rule.condition, context)) continue;
    const raw = computeDiscountMinor(
      { kind: 'percent', percentOffBp: rule.offPercent * 100 },
      context.originalAmountMinor,
    );
    const discountMinor = Math.min(raw, maxDiscountMinor);
    if (discountMinor <= 0) continue;
    if (
      best === null ||
      discountMinor > best.discountMinor ||
      (discountMinor === best.discountMinor && rule.id < best.ruleId)
    ) {
      best = { ruleId: rule.id, discountMinor };
    }
  }

  return best ?? { ruleId: null, discountMinor: 0 };
};
