// @xld/product-kit · AI access contract. Keep product credentials and routing outside this module.
export const AI_CONTRACT_VERSION = '1.0.0'
export const AI_VERSION_HEADER = 'x-ai-contract-version'

export function aiContractHeaders(base: string): Record<string, string> {
  if (/[?#%\s\\]/.test(base) || /\/\.{1,2}(?:\/|$)/.test(base)) return {}
  return /^https:\/\/(?:ai\.finlaw\.cloud|ppgw\.finlaw\.cloud|x-creative\.team\/api\/ai)(?:\/|$)/.test(base)
    ? { [AI_VERSION_HEADER]: AI_CONTRACT_VERSION } : {}
}

export function aiEndpoint(base: string, operation: 'chat/completions' | 'embeddings' | 'messages' | 'responses'): string {
  const root = base.trim().replace(/\/+$/, '')
  if (!root || /[?#\s\\]/.test(root)) throw new Error('AI_ENDPOINT_INVALID')
  const suffix = '/' + operation
  if (root.endsWith(suffix)) return root
  if (/\/(?:chat\/completions|embeddings|messages|responses)$/.test(root)) throw new Error('AI_OPERATION_MISMATCH')
  return root + suffix
}

export interface AIUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Provider counters are cumulative snapshots. Missing counters stay unknown. */
export function normalizeAIUsage(raw: unknown, previous?: AIUsage): AIUsage | undefined {
  const u = record(raw)
  const input = count(u.prompt_tokens) ?? count(u.input_tokens)
  const output = count(u.completion_tokens) ?? count(u.output_tokens)
  const read = count(u.prompt_cache_hit_tokens) ?? count(u.cache_read_input_tokens)
    ?? count(record(u.prompt_tokens_details).cached_tokens) ?? count(record(u.input_tokens_details).cached_tokens) ?? count(u.cached_tokens)
  const write = count(u.cache_creation_input_tokens) ?? count(record(u.prompt_tokens_details).cache_write_tokens)
    ?? count(record(u.input_tokens_details).cache_write_tokens)
  const result = { ...previous }
  if (input !== undefined) result.input_tokens = input
  if (output !== undefined) result.output_tokens = output
  if (read !== undefined) result.cache_read_input_tokens = read
  if (write !== undefined) result.cache_creation_input_tokens = write
  return Object.keys(result).length ? result : undefined
}

export function completeAIUsage(usage?: AIUsage) {
  if (usage?.input_tokens === undefined || usage.output_tokens === undefined) return undefined
  return { ...usage, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }
}

/** All prompt tokens, including cache reads and writes, exactly once. */
export function aiTokenTotals(raw: unknown, protocol: 'openai' | 'anthropic') {
  const usage = completeAIUsage(normalizeAIUsage(raw))
  if (!usage) return undefined
  const cached = usage.cache_read_input_tokens ?? 0
  const created = usage.cache_creation_input_tokens ?? 0
  const input = usage.input_tokens + (protocol === 'anthropic' ? cached + created : 0)
  const total = input + usage.output_tokens
  if (cached + created > input || !Number.isSafeInteger(total)) return undefined
  return { input, output: usage.output_tokens, cached, created, total: count(record(raw).total_tokens) ?? total }
}

type RelayEnv = Readonly<Record<string, string | undefined>>

export function isOwnedRelay(url: string): boolean {
  return /^https:\/\/(?:ai\.finlaw\.cloud|ppgw\.finlaw\.cloud)(?:\/|$)/i.test(url)
}

/** Called once per logical POST. No status, timeout, reset or parsing failure triggers a second send. */
export async function withAIRelay<T>(
  url: string, headers: Record<string, string>, env: RelayEnv,
  send: (url: string, headers: Record<string, string>) => Promise<T>,
  allowStandby: (origin: string) => boolean,
): Promise<T> {
  const mode = env.AI_RELAY_MODE || 'primary'
  const origin = env.AI_RELAY_PRIMARY_ORIGIN
  if (mode === 'primary' || !isOwnedRelay(url)) return send(url, headers)
  if (!origin || !/^https:\/\/(ai\.finlaw\.cloud|ppgw\.finlaw\.cloud)$/.test(origin)
    || !env.AI_RELAY_PRIMARY_KEY || !['auto', 'standby'].includes(mode)) throw new Error('AI_RELAY_CONFIG_INVALID')
  if (!url.startsWith(origin + '/')) return send(url, headers)
  const auth = Object.keys(headers).filter(k => /^(authorization|x-api-key)$/i.test(k))
  const name = auth[0]
  if (!name || auth.length !== 1) return send(url, headers)
  const prefix = name.toLowerCase() === 'authorization' ? 'Bearer ' : ''
  if (headers[name] !== prefix + env.AI_RELAY_PRIMARY_KEY) return send(url, headers)

  const path = url.slice(origin.length)
  const backup = env.AI_RELAY_STANDBY_ORIGIN
  const key = env.AI_RELAY_STANDBY_KEY
  if (!backup || !/^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(backup)
    || /\.(?:[0-9]+|0x[0-9a-f]+)$/.test(backup)
    || backup === origin || !key || /\s/.test(key) || key === env.AI_RELAY_PRIMARY_KEY
    || !/^\/(?:pp[12]\/)?(?:v1\/)?(?:chat\/completions|responses|messages|embeddings)$/.test(path)
    || !allowStandby(backup)) throw new Error('AI_RELAY_CONFIG_INVALID')
  const standby = () => send(backup + path, { [name]: prefix + key, [AI_VERSION_HEADER]: AI_CONTRACT_VERSION,
    ...Object.fromEntries(Object.entries(headers).filter(([k]) =>
      /^(content-type|accept|anthropic-version|anthropic-beta|x-stainless-retry-count)$/i.test(k))) })
  if (mode === 'standby') return standby()
  try {
    return await send(url, headers)
  } catch (error) {
    const cause = record(record(error).cause)
    if (cause.code !== 'ECONNREFUSED' || cause.syscall !== 'connect') throw error
    return standby()
  }
}
