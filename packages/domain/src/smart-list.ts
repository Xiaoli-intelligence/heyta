/**
 * 智能清单的显示配置（纯函数，零文案）
 * =====================================
 *
 * 覆盖图谱 #18：三组智能清单 / 侧栏分区的三态可见性（显示 / 有内容时显示 / 隐藏）。
 *
 * ## 为什么判断住在这里
 *
 * 「有哪几条智能清单与侧栏区块、分哪三组、三态显隐如何裁决」是跨端产品语义；
 * 「这台设备上每条设为哪一态」是**本机界面偏好**（不进 op-log）。
 *
 * ## 归并规则（`normalizeSmartListConfig`）
 *
 * 读自本机 `localStorage` 的 `unknown` 统一走这一条归一：
 *   · 认不出的 key 丢掉；
 *   · 重复的 key 只留第一次；
 *   · 存量里缺的 key 按声明顺序补齐，并取该项的默认三态（`DEFAULT_SMART_LIST_VISIBILITY`）；
 *   · 同时兼容三态字段 `visibility`（`'show' | 'showIfNotEmpty' | 'hidden'`）
 *     与旧版布尔字段 `visible`（`true -> 'show'`，`false -> 'hidden'`）。
 * 结果永远是**全集、有顺序、无重复**。
 */

/** 三态可见性：常显 / 有内容时显示 / 隐藏。 */
export const SMART_LIST_VISIBILITIES = ['show', 'showIfNotEmpty', 'hidden'] as const;

export type SmartListVisibility = (typeof SMART_LIST_VISIBILITIES)[number];

/** 设置面板里的三张分组卡片。 */
export const SMART_LIST_GROUPS = ['primary', 'sections', 'archive'] as const;

export type SmartListGroup = (typeof SMART_LIST_GROUPS)[number];

/** 智能清单与侧栏分区的稳定 key。声明顺序即默认顺序。 */
export const SMART_LIST_KEYS = [
  'today',
  'tomorrow',
  'next7Days',
  'assignedToMe',
  'all',
  'tags',
  'filters',
  'completed',
  'abandoned',
  'trash',
] as const;

export type SmartListKey = (typeof SMART_LIST_KEYS)[number];

export interface SmartListMeta {
  readonly group: SmartListGroup;
  readonly defaultVisibility: SmartListVisibility;
}

export const SMART_LIST_META: Readonly<Record<SmartListKey, SmartListMeta>> = {
  today: { group: 'primary', defaultVisibility: 'show' },
  tomorrow: { group: 'primary', defaultVisibility: 'hidden' },
  next7Days: { group: 'primary', defaultVisibility: 'show' },
  assignedToMe: { group: 'primary', defaultVisibility: 'showIfNotEmpty' },
  all: { group: 'primary', defaultVisibility: 'show' },
  tags: { group: 'sections', defaultVisibility: 'show' },
  filters: { group: 'sections', defaultVisibility: 'show' },
  completed: { group: 'archive', defaultVisibility: 'show' },
  abandoned: { group: 'archive', defaultVisibility: 'showIfNotEmpty' },
  trash: { group: 'archive', defaultVisibility: 'show' },
};

export interface SmartListEntry {
  readonly key: SmartListKey;
  readonly visibility: SmartListVisibility;
  /** 派生布尔（`visibility !== 'hidden'`），供只读"是否未隐藏"的旧调用方使用。 */
  readonly visible: boolean;
}

export interface SmartListConfig {
  readonly entries: readonly SmartListEntry[];
}

function makeEntry(key: SmartListKey, visibility: SmartListVisibility): SmartListEntry {
  return {
    key,
    visibility,
    visible: visibility !== 'hidden',
  };
}

/** 默认配置：按声明顺序与各项默认三态初始化。 */
export const DEFAULT_SMART_LIST_CONFIG: SmartListConfig = {
  entries: SMART_LIST_KEYS.map((key) => makeEntry(key, SMART_LIST_META[key].defaultVisibility)),
};

function isSmartListKey(value: unknown): value is SmartListKey {
  return typeof value === 'string' && (SMART_LIST_KEYS as readonly string[]).includes(value);
}

export function isSmartListVisibility(value: unknown): value is SmartListVisibility {
  return (
    typeof value === 'string' && (SMART_LIST_VISIBILITIES as readonly string[]).includes(value)
  );
}

function resolveEntryVisibility(key: SmartListKey, rawItem: Record<string, unknown>): SmartListVisibility {
  if (isSmartListVisibility(rawItem.visibility)) {
    return rawItem.visibility;
  }
  if (typeof rawItem.visible === 'boolean') {
    return rawItem.visible ? 'show' : 'hidden';
  }
  return SMART_LIST_META[key].defaultVisibility;
}

/**
 * 把任意持久化值归一成**全集、有顺序、无重复**的配置。
 *
 * 两种入参形状都接受：`{ entries: [...] }` 与裸数组。
 */
export function normalizeSmartListConfig(value: unknown): SmartListConfig {
  let rawEntries: unknown;
  if (Array.isArray(value)) {
    rawEntries = value;
  } else if (value !== null && typeof value === 'object' && 'entries' in value) {
    rawEntries = (value as { entries?: unknown }).entries;
  }

  const seen = new Set<SmartListKey>();
  const entries: SmartListEntry[] = [];
  if (Array.isArray(rawEntries)) {
    for (const item of rawEntries) {
      if (item === null || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const key = record.key;
      if (!isSmartListKey(key) || seen.has(key)) continue;
      seen.add(key);
      entries.push(makeEntry(key, resolveEntryVisibility(key, record)));
    }
  }
  for (const key of SMART_LIST_KEYS) {
    if (!seen.has(key)) {
      entries.push(makeEntry(key, SMART_LIST_META[key].defaultVisibility));
    }
  }
  return { entries };
}

/** 单项在给定条数下是否应当显示。 */
export function isSmartListEntryShown(
  entry: Pick<SmartListEntry, 'visibility'>,
  count: number,
): boolean {
  switch (entry.visibility) {
    case 'show':
      return true;
    case 'hidden':
      return false;
    case 'showIfNotEmpty':
      return count > 0;
  }
}

/** 读取某一项当前的可见性档位。 */
export function getSmartListVisibility(
  config: SmartListConfig,
  key: SmartListKey,
): SmartListVisibility {
  return (
    config.entries.find((entry) => entry.key === key)?.visibility ??
    SMART_LIST_META[key].defaultVisibility
  );
}

/**
 * 当前要显示的 key，按配置顺序。
 *
 * - 传入 `counts` 时：`'showIfNotEmpty'` 仅当 `(counts[key] ?? 0) > 0` 时出现；
 * - 未传 `counts` 时：返回所有未显式设为 `'hidden'` 的项。
 */
export function visibleSmartListKeys(
  config: SmartListConfig,
  counts?: Partial<Readonly<Record<SmartListKey, number>>>,
): SmartListKey[] {
  return config.entries
    .filter((entry) =>
      counts === undefined
        ? entry.visibility !== 'hidden'
        : isSmartListEntryShown(entry, counts[entry.key] ?? 0),
    )
    .map((entry) => entry.key);
}

/** 按三张卡片分组返回条目（保持配置顺序）。 */
export function groupSmartListEntries(
  config: SmartListConfig,
): Readonly<Record<SmartListGroup, readonly SmartListEntry[]>> {
  const grouped: Record<SmartListGroup, SmartListEntry[]> = {
    primary: [],
    sections: [],
    archive: [],
  };
  for (const entry of config.entries) {
    grouped[SMART_LIST_META[entry.key].group].push(entry);
  }
  return grouped;
}

/** 设置某一条的三态显隐（不改入参）。未知 key 原样返回。 */
export function setSmartListVisibility(
  config: SmartListConfig,
  key: SmartListKey,
  visibility: SmartListVisibility,
): SmartListConfig {
  if (!config.entries.some((entry) => entry.key === key)) return config;
  return {
    entries: config.entries.map((entry) =>
      entry.key === key ? makeEntry(entry.key, visibility) : entry,
    ),
  };
}

/** 兼容布尔显隐接口（`true -> 'show'`，`false -> 'hidden'`）。 */
export function setSmartListVisible(
  config: SmartListConfig,
  key: SmartListKey,
  visible: boolean,
): SmartListConfig {
  return setSmartListVisibility(config, key, visible ? 'show' : 'hidden');
}

/**
 * 上移 / 下移一条（不改入参）。已在两端时不越界、不绕排。
 */
export function moveSmartList(
  config: SmartListConfig,
  key: SmartListKey,
  direction: 'up' | 'down',
): SmartListConfig {
  const index = config.entries.findIndex((entry) => entry.key === key);
  if (index < 0) return config;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= config.entries.length) return config;
  const entries = [...config.entries];
  const [moved] = entries.splice(index, 1);
  if (moved === undefined) return config;
  entries.splice(target, 0, moved);
  return { entries };
}
