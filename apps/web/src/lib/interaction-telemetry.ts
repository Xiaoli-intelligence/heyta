/**
 * Web interaction & boot anomaly probes (Rage Click, Dead Click, White-Screen).
 * ============================================================================
 *
 * Pure DOM instrumentation delegating all scrubbing, persistence, and transport
 * to `@heyta/app-host`'s `TelemetryReporter`. Never captures user text content.
 */

import type { TelemetryReporter } from '@heyta/app-host';

export const DEFAULT_DEAD_CLICK_DELAY_MS = 800;
export const DEFAULT_RAGE_CLICK_WINDOW_MS = 1000;
export const DEFAULT_RAGE_CLICK_RADIUS_PX = 30;
export const DEFAULT_RAGE_CLICK_THRESHOLD = 3;
export const DEFAULT_WHITESCREEN_DELAY_MS = 3500;
export const DEFAULT_DEAD_CLICK_THROTTLE_MS = 30_000;
const RAGE_CLICK_COOLDOWN_MS = 5000;
const MAX_SELECTOR_LENGTH = 160;

export interface InteractionTelemetryOptions {
  readonly reporter: Pick<TelemetryReporter, 'reportAnomaly'>;
  readonly rootElement?: HTMLElement | null;
  readonly getRoute?: () => string | undefined;
  readonly deadClickDelayMs?: number;
  readonly rageClickWindowMs?: number;
  readonly rageClickRadiusPx?: number;
  readonly rageClickThreshold?: number;
  readonly whitescreenDelayMs?: number;
  readonly deadClickThrottleMs?: number;
}

export interface InteractionTelemetryHandle {
  uninstall: () => void;
}

function sanitizeIdentifier(value: string): string | undefined {
  const trimmed = value.trim();
  if (/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(trimmed)) return trimmed;
  return undefined;
}

function sanitizeAttributeToken(value: string): string | undefined {
  const trimmed = value.trim();
  if (/^[A-Za-z0-9_.:-]{1,64}$/.test(trimmed)) return trimmed;
  return undefined;
}

/**
 * Builds a sanitized CSS selector (`tag#id`, `[data-testid=...]`, or class chain).
 * Never reads element textContent, labels, values, or user-authored attributes.
 */
export function buildSanitizedSelector(element: Element | null): string | undefined {
  if (element === null) return undefined;

  const segments: string[] = [];
  let current: Element | null = element;
  let depth = 0;

  while (
    current !== null &&
    depth < 3 &&
    current.tagName !== 'HTML' &&
    current.tagName !== 'BODY'
  ) {
    const tag = current.tagName.toLowerCase();
    const safeId = current.id ? sanitizeIdentifier(current.id) : undefined;
    if (safeId !== undefined) {
      segments.push(`${tag}#${safeId}`);
      break;
    }

    const rawTestId = current.getAttribute('data-testid');
    const safeTestId = rawTestId ? sanitizeAttributeToken(rawTestId) : undefined;
    if (safeTestId !== undefined) {
      segments.push(`${tag}[data-testid="${safeTestId}"]`);
      break;
    }

    const classes: string[] = [];
    if (current.classList) {
      for (let i = 0; i < current.classList.length && classes.length < 3; i++) {
        const cls = sanitizeIdentifier(current.classList[i] ?? '');
        if (cls !== undefined) classes.push(cls);
      }
    }

    segments.push(classes.length > 0 ? `${tag}.${classes.join('.')}` : tag);
    current = current.parentElement;
    depth += 1;
  }

  if (segments.length === 0) return undefined;
  const full = segments.reverse().join(' > ');
  return full.length <= MAX_SELECTOR_LENGTH ? full : full.slice(0, MAX_SELECTOR_LENGTH);
}

function isElementDisabled(element: Element): boolean {
  if (element.hasAttribute('disabled')) return true;
  if (element.getAttribute('aria-disabled') === 'true') return true;
  try {
    return element.matches(':disabled');
  } catch {
    return false;
  }
}

function hasPointerCursor(element: Element): boolean {
  try {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      return window.getComputedStyle(element).cursor === 'pointer';
    }
  } catch {
    // Ignore computed style errors on detached elements.
  }
  return false;
}

function resolveInteractiveTarget(target: Element): Element | undefined {
  if (target.closest('[data-no-dead-click]') !== null) return undefined;

  const interactive = target.closest('button, a, [role="button"], [data-testid]');
  const candidate = interactive ?? (hasPointerCursor(target) ? target : null);
  if (candidate === null) return undefined;
  if (isElementDisabled(candidate) || isElementDisabled(target)) return undefined;
  return candidate;
}

function detectBlockingSelector(target: Element, clientX: number, clientY: number): string | undefined {
  try {
    if (typeof document.elementFromPoint !== 'function') return undefined;
    const topEl = document.elementFromPoint(clientX, clientY);
    if (
      topEl === null ||
      topEl === document.documentElement ||
      topEl === document.body ||
      topEl === target ||
      target.contains(topEl) ||
      topEl.contains(target)
    ) {
      return undefined;
    }
    return buildSanitizedSelector(topEl);
  } catch {
    return undefined;
  }
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Installs Rage Click, Dead Click, and Boot White-Screen probes on the current DOM.
 */
export function installInteractionTelemetry(
  options: InteractionTelemetryOptions,
): InteractionTelemetryHandle {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { uninstall: () => undefined };
  }

  const deadClickDelayMs = options.deadClickDelayMs ?? DEFAULT_DEAD_CLICK_DELAY_MS;
  const rageClickWindowMs = options.rageClickWindowMs ?? DEFAULT_RAGE_CLICK_WINDOW_MS;
  const rageClickRadiusPx = options.rageClickRadiusPx ?? DEFAULT_RAGE_CLICK_RADIUS_PX;
  const rageClickThreshold = options.rageClickThreshold ?? DEFAULT_RAGE_CLICK_THRESHOLD;
  const whitescreenDelayMs = options.whitescreenDelayMs ?? DEFAULT_WHITESCREEN_DELAY_MS;
  const deadClickThrottleMs = options.deadClickThrottleMs ?? DEFAULT_DEAD_CLICK_THROTTLE_MS;

  let uninstalled = false;
  let livenessCounter = 0;
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  const lastDeadClickBySelector = new Map<string, number>();
  const lastRageClickBySelector = new Map<string, number>();

  let rageCluster:
    | {
        anchorX: number;
        anchorY: number;
        lastX: number;
        lastY: number;
        lastAt: number;
        count: number;
      }
    | undefined;

  const bumpLiveness = (): void => {
    livenessCounter += 1;
  };

  let observer: MutationObserver | undefined;
  if (typeof MutationObserver === 'function' && document.body !== null) {
    observer = new MutationObserver(() => {
      bumpLiveness();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  }

  window.addEventListener('popstate', bumpLiveness);
  window.addEventListener('hashchange', bumpLiveness);

  const originalFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined;
  let wrappedFetch: typeof fetch | undefined;
  if (originalFetch !== undefined) {
    wrappedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      try {
        const url = extractFetchUrl(input);
        if (!url.includes('/api/telemetry/batch')) {
          bumpLiveness();
        }
      } catch {
        bumpLiveness();
      }
      return originalFetch.call(globalThis, input instanceof URL ? input.toString() : input, init);
    };
    try {
      globalThis.fetch = wrappedFetch;
    } catch {
      wrappedFetch = undefined;
    }
  }

  const recordRageClick = (event: MouseEvent, rawTarget: Element | null, now: number): void => {
    const x = typeof event.clientX === 'number' ? event.clientX : 0;
    const y = typeof event.clientY === 'number' ? event.clientY : 0;

    if (
      rageCluster !== undefined &&
      now - rageCluster.lastAt <= rageClickWindowMs &&
      Math.hypot(x - rageCluster.anchorX, y - rageCluster.anchorY) <= rageClickRadiusPx &&
      Math.hypot(x - rageCluster.lastX, y - rageCluster.lastY) <= rageClickRadiusPx
    ) {
      rageCluster.count += 1;
      rageCluster.lastAt = now;
      rageCluster.lastX = x;
      rageCluster.lastY = y;
    } else {
      rageCluster = {
        anchorX: x,
        anchorY: y,
        lastX: x,
        lastY: y,
        lastAt: now,
        count: 1,
      };
    }

    if (rageCluster.count >= rageClickThreshold) {
      const selector = buildSanitizedSelector(rawTarget) ?? 'unknown';
      const lastReported = lastRageClickBySelector.get(selector);
      if (lastReported === undefined || now - lastReported >= RAGE_CLICK_COOLDOWN_MS) {
        lastRageClickBySelector.set(selector, now);
        options.reporter.reportAnomaly({
          kind: 'rage_click',
          route: options.getRoute?.(),
          selector,
          message: 'Rage click detected',
          meta: { clickCount: rageCluster.count },
          occurredAt: now,
        });
      }
      rageCluster.count = 0;
    }
  };

  const scheduleDeadClickProbe = (
    event: MouseEvent,
    rawTarget: Element,
    interactiveTarget: Element,
  ): void => {
    const selector = buildSanitizedSelector(interactiveTarget) ?? buildSanitizedSelector(rawTarget);
    if (selector === undefined) return;

    const blockingSelector = detectBlockingSelector(
      rawTarget,
      typeof event.clientX === 'number' ? event.clientX : 0,
      typeof event.clientY === 'number' ? event.clientY : 0,
    );
    const snapshotLiveness = livenessCounter;
    const startHref = window.location.href;

    const timer = setTimeout(() => {
      pendingTimers.delete(timer);
      if (uninstalled) return;

      if (livenessCounter !== snapshotLiveness || window.location.href !== startHref) {
        return;
      }

      const now = Date.now();
      const lastReported = lastDeadClickBySelector.get(selector);
      if (lastReported !== undefined && now - lastReported < deadClickThrottleMs) {
        return;
      }
      lastDeadClickBySelector.set(selector, now);

      options.reporter.reportAnomaly({
        kind: 'dead_click',
        route: options.getRoute?.(),
        selector,
        ...(blockingSelector !== undefined ? { blockingSelector } : {}),
        message:
          blockingSelector !== undefined
            ? 'Dead click intercepted by overlay'
            : 'Dead click: no UI or network response',
        occurredAt: now,
      });
    }, deadClickDelayMs);

    pendingTimers.add(timer);
  };

  const onClick = (event: MouseEvent): void => {
    if (uninstalled) return;
    const now = Date.now();
    const rawTarget = event.target instanceof Element ? event.target : null;

    recordRageClick(event, rawTarget, now);

    if (rawTarget === null) return;
    const interactiveTarget = resolveInteractiveTarget(rawTarget);
    if (interactiveTarget === undefined) return;

    scheduleDeadClickProbe(event, rawTarget, interactiveTarget);
  };

  document.addEventListener('click', onClick, { capture: true });

  const rootElement = options.rootElement;
  if (rootElement !== undefined && rootElement !== null) {
    const whitescreenTimer = setTimeout(() => {
      pendingTimers.delete(whitescreenTimer);
      if (uninstalled) return;
      const isEmpty =
        rootElement.children.length === 0 && (rootElement.textContent?.trim() ?? '') === '';
      if (isEmpty) {
        options.reporter.reportAnomaly({
          kind: 'boot_whitescreen',
          route: options.getRoute?.(),
          selector: buildSanitizedSelector(rootElement),
          message: 'Boot white-screen detected: root container remained empty',
          occurredAt: Date.now(),
        });
      }
    }, whitescreenDelayMs);
    pendingTimers.add(whitescreenTimer);
  }

  return {
    uninstall: (): void => {
      if (uninstalled) return;
      uninstalled = true;
      document.removeEventListener('click', onClick, { capture: true });
      window.removeEventListener('popstate', bumpLiveness);
      window.removeEventListener('hashchange', bumpLiveness);
      observer?.disconnect();
      if (wrappedFetch !== undefined && globalThis.fetch === wrappedFetch && originalFetch !== undefined) {
        try {
          globalThis.fetch = originalFetch;
        } catch {
          // Ignore restore errors.
        }
      }
      for (const timer of pendingTimers) {
        clearTimeout(timer);
      }
      pendingTimers.clear();
    },
  };
}
