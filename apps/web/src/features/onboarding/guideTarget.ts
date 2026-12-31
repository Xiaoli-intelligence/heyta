// 引导目标：在响应式副本或隐藏节点中选出当前真正可见的目标，并持续给出视口坐标。

export type GuideBox = { left: number; top: number; width: number; height: number }
export type GuideViewport = { width: number; height: number }
export type GuideTargetStatus = 'waiting' | 'target' | 'missing'

export type GuideTargetState = {
  status: GuideTargetStatus
  element: Element | null
  /** 目标元素当前的视口坐标；未找到时为 null。 */
  rect: GuideBox | null
  /** 高亮开孔：含间距，且不越过视口边缘；未找到时为 null。 */
  hole: GuideBox | null
}

type CandidateFacts = {
  rendered: boolean
  area: number
  visibleArea: number
}

const EPSILON = 0.5

function isFiniteBox(box: GuideBox): boolean {
  return [box.left, box.top, box.width, box.height].every(Number.isFinite) && box.width >= 0 && box.height >= 0
}

function viewportSize(): GuideViewport {
  if (typeof window === 'undefined') return { width: 0, height: 0 }
  const width = window.innerWidth || document.documentElement?.clientWidth || 0
  const height = window.innerHeight || document.documentElement?.clientHeight || 0
  return { width, height }
}

/** 视口内可见面积。参数使用视口坐标，单位 px。 */
export function guideVisibleArea(rect: GuideBox, viewport: GuideViewport): number {
  if (!isFiniteBox(rect) || !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)) return 0
  const width = Math.max(0, Math.min(rect.left + rect.width, viewport.width) - Math.max(rect.left, 0))
  const height = Math.max(0, Math.min(rect.top + rect.height, viewport.height) - Math.max(rect.top, 0))
  return width * height
}

/**
 * 选出应高亮的目标序号；没有可渲染候选时返回 -1。
 * 完整可见优先，其次视口内可见比例高者；同级按文档顺序。偏离视口但已渲染的候选排在不可渲染候选之前，
 * 留给宿主滚入视口，不能让 display:none / visibility:hidden 的同名副本抢先。
 */
export function guideTargetRank(candidates: readonly CandidateFacts[]): number {
  let best = -1
  let bestTier = -1
  let bestRatio = -1
  for (let index = 0; index < candidates.length; index += 1) {
    const row = candidates[index]!
    if (!row.rendered || !(row.area > 0) || !Number.isFinite(row.area)) continue
    const visible = Number.isFinite(row.visibleArea) ? Math.max(0, Math.min(row.area, row.visibleArea)) : 0
    const ratio = visible / row.area
    const tier = ratio >= 0.999 ? 3 : visible > 0 ? 2 : 1
    if (tier > bestTier || (tier === bestTier && tier === 2 && ratio > bestRatio + 1e-9)) {
      best = index
      bestTier = tier
      bestRatio = ratio
    }
  }
  return best
}

function elementBox(element: Element): GuideBox | null {
  const box = element.getBoundingClientRect()
  if (!(box.width > 0 && box.height > 0)) return null
  return { left: box.left, top: box.top, width: box.width, height: box.height }
}

/** 元素已挂载、未被样式隐藏且占有布局尺寸。 */
export function guideElementRendered(element: Element): boolean {
  if (!element.isConnected) return false
  if (element.closest('[inert]')) return false
  const check = (element as Element & { checkVisibility?: (options?: Record<string, boolean>) => boolean }).checkVisibility
  if (typeof check === 'function') {
    try {
      if (!check.call(element, {
        checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true,
        opacityProperty: true, visibilityProperty: true,
      })) return false
    } catch {
      if (!check.call(element)) return false
    }
  } else if (typeof getComputedStyle === 'function') {
    const style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
    if (Number.parseFloat(style.opacity) === 0) return false
  }
  return elementBox(element) !== null
}

function candidatesIn(root: ParentNode, selector: string): Element[] {
  try {
    return Array.from(root.querySelectorAll(selector))
  } catch {
    return []
  }
}

/** 在范围内按可见性挑出当前步骤应指向的唯一目标；同名隐藏/离屏副本不会抢先。 */
export function guideTarget(
  root: ParentNode | undefined,
  selector: string,
  viewport?: GuideViewport,
): Element | null {
  if (typeof selector !== 'string' || selector.trim() === '') return null
  const scope = root ?? (typeof document !== 'undefined' ? document : undefined)
  if (!scope) return null
  const view = viewport ?? viewportSize()
  const elements = candidatesIn(scope, selector)
  const facts: CandidateFacts[] = []
  for (const element of elements) {
    const rendered = guideElementRendered(element)
    const box = rendered ? elementBox(element) : null
    facts.push({
      rendered: box !== null,
      area: box ? box.width * box.height : 0,
      visibleArea: box ? guideVisibleArea(box, view) : 0,
    })
  }
  const picked = guideTargetRank(facts)
  return picked >= 0 ? elements[picked]! : null
}

function boxFrom(rect: GuideBox): GuideBox {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

function siblingBox(sibling: Element | null): GuideBox | null {
  if (!sibling) return null
  if (!guideElementRendered(sibling)) return null
  return elementBox(sibling)
}

/**
 * 计算高亮开孔：在目标四周留 pad；上下相邻可见兄弟较近时收敛到间距一半，避免压住相邻行，
 * 最后裁到视口内。没有尺寸时返回零尺寸矩形。
 */
export function guideHole(element: Element, rect: GuideBox, viewport: GuideViewport, pad = 8): GuideBox {
  const edge = Number.isFinite(pad) ? Math.max(0, pad) : 0
  let top = edge
  let bottom = edge
  const previous = siblingBox(element.previousElementSibling)
  if (previous && previous.top + previous.height <= rect.top) {
    top = Math.min(edge, Math.max(0, Math.floor((rect.top - (previous.top + previous.height)) / 2)))
  }
  const next = siblingBox(element.nextElementSibling)
  if (next && next.top >= rect.top + rect.height) {
    bottom = Math.min(edge, Math.max(0, Math.floor((next.top - (rect.top + rect.height)) / 2)))
  }
  const left = Math.max(0, rect.left - edge)
  const topEdge = Math.max(0, rect.top - top)
  const right = Math.min(Math.max(0, viewport.width), rect.left + rect.width + edge)
  const bottomEdge = Math.min(Math.max(0, viewport.height), rect.top + rect.height + bottom)
  return {
    left,
    top: topEdge,
    width: Math.max(0, right - left),
    height: Math.max(0, bottomEdge - topEdge),
  }
}

function sameBox(a: GuideBox | null, b: GuideBox | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return Math.abs(a.left - b.left) <= EPSILON && Math.abs(a.top - b.top) <= EPSILON &&
    Math.abs(a.width - b.width) <= EPSILON && Math.abs(a.height - b.height) <= EPSILON
}

export type GuideTargetTrackerOptions = {
  selector: string
  /** 查询范围；默认 document。 */
  root?: ParentNode
  viewport?: () => GuideViewport
  /** 目标暂不可见时最多等多久再报告 missing；默认 1500ms。 */
  waitMs?: number
  /** 高亮开孔四周留白；默认 8px。 */
  pad?: number
  /** 目标首次解析后是否滚入视口；默认 true，只滚一次，不跟用户滚动抢位置。 */
  reveal?: boolean
  onChange: (state: GuideTargetState) => void
}

/**
 * 在步骤存续期间持续解析、测量并回调目标状态。逐帧读取保证目标位移、动画、滚动和响应式替换后的坐标
 * 与真实位置一致；看不到目标时先报告 waiting，超过 waitMs 才报告 missing，目标之后出现仍会恢复。
 * 返回停止函数。
 */
export function trackGuideTarget(options: GuideTargetTrackerOptions): () => void {
  const scope = options.root ?? (typeof document !== 'undefined' ? document : undefined)
  const selector = typeof options.selector === 'string' ? options.selector : ''
  const waitMs = options.waitMs !== undefined && Number.isFinite(options.waitMs) ? Math.max(0, options.waitMs) : 1500
  const pad = options.pad !== undefined && Number.isFinite(options.pad) ? Math.max(0, options.pad) : 8
  const reveal = options.reveal !== false
  const view = options.viewport ?? viewportSize
  let disposed = false
  let frame: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: Element | null = null
  let missingSince: number | null = null
  let lastStatus: GuideTargetStatus | null = null
  let lastElement: Element | null = null
  let lastRect: GuideBox | null = null
  let lastHole: GuideBox | null = null

  const emit = (status: GuideTargetStatus, element: Element | null, rect: GuideBox | null, hole: GuideBox | null) => {
    if (status === lastStatus && element === lastElement && sameBox(rect, lastRect) && sameBox(hole, lastHole)) return
    lastStatus = status
    lastElement = element
    lastRect = rect ? boxFrom(rect) : null
    lastHole = hole ? boxFrom(hole) : null
    options.onChange({ status, element, rect: lastRect, hole: lastHole })
  }

  if (!scope || selector.trim() === '') {
    options.onChange({ status: 'missing', element: null, rect: null, hole: null })
    return () => undefined
  }
  try {
    scope.querySelector(selector)
  } catch {
    options.onChange({ status: 'missing', element: null, rect: null, hole: null })
    return () => undefined
  }

  const schedule = () => {
    if (disposed) return
    if (typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(tick)
    } else {
      timer = setTimeout(tick, 50)
    }
  }

  const tick = () => {
    if (disposed) return
    const viewport = view()
    if (current && (!current.isConnected || !guideElementRendered(current))) current = null
    let fresh = false
    if (!current) {
      const next = guideTarget(scope, selector, viewport)
      if (next) {
        current = next
        fresh = true
      }
    }
    if (current) {
      missingSince = null
      if (fresh && reveal) {
        const before = elementBox(current)
        const fullyVisible = before !== null && before.left >= 0 && before.top >= 0 &&
          before.left + before.width <= viewport.width && before.top + before.height <= viewport.height
        if (!fullyVisible && typeof current.scrollIntoView === 'function') {
          current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }
      const rect = elementBox(current)
      if (rect) {
        emit('target', current, rect, guideHole(current, rect, viewport, pad))
      } else {
        current = null
      }
    }
    if (!current) {
      const now = Date.now()
      if (missingSince === null) missingSince = now
      if (now - missingSince >= waitMs) emit('missing', null, null, null)
      else emit('waiting', null, null, null)
    }
    schedule()
  }

  tick()
  return () => {
    disposed = true
    if (frame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    if (timer !== undefined) clearTimeout(timer)
  }
}
