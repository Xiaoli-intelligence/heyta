import { ICON_SIZE } from '@heyta/design-system';
/** The installed shell's actual widget bridge determines native instructions.
 * Browser/PWA installation remains a separate path; capability never means
 * the user has already added a widget in the operating system gallery. */

import { useEffect, useId, useRef, useState } from 'react';

import { useI18n } from '@heyta/i18n';
import { ChevronDown, ChevronUp } from 'lucide-react';

import {
  resolveInstallPlatform,
  supportsNativeGallery,
  widgetGuideSteps,
  isNativeShellHost,
  isRunningStandalone,
  resolveWidgetJourneyHost,
  SHELL_MESSAGE_HANDLER_NAMES,
} from '../../pwa/widget-install.js';
import { nativeWidgetBridge } from '../../lib/native-widgets.js';

/** 取当前平台名。⚠️ `userAgentData` 在部分浏览器没有，回落到 `platform`。 */
function currentPlatformName(): string {
  const uaData = (navigator as { userAgentData?: { platform?: string } }).userAgentData;
  return uaData?.platform ?? navigator.platform ?? '';
}

/**
 * 读壳注入到页面里的身份信号。
 *
 * 不读 `resolveStorageBackend()`：那是存储层的分流结果，而存储宿主有一条
 * `HEYTA_SHELL_STORAGE=0` 逃生门 —— 门一关，原生窗口就会被当成浏览器。
 */
function shellHostSignals() {
  const w = window as Window & {
    chrome?: { webview?: unknown };
    webkit?: { messageHandlers?: Record<string, unknown> };
    __heytaHostStoragePort?: unknown;
  };
  return {
    storagePort: w.__heytaHostStoragePort !== undefined,
    webview2Host: w.chrome?.webview !== undefined,
    shellMessageHandlers: SHELL_MESSAGE_HANDLER_NAMES.filter(
      (name) => w.webkit?.messageHandlers?.[name] !== undefined,
    ),
  };
}

export function WidgetJourneyPanel(): React.JSX.Element {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const guideId = useId();
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // 设置列表底端展开时，让新增的操作步骤进入视口，保留按钮焦点。
    if (expanded) section.current?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded]);
  const platform = currentPlatformName();
  const state = resolveWidgetJourneyHost(
    platform,
    isRunningStandalone((query) => window.matchMedia(query).matches),
    isNativeShellHost(shellHostSignals()),
    supportsNativeGallery(resolveInstallPlatform(platform), nativeWidgetBridge()),
  );
  const steps = widgetGuideSteps(state);
  const statusKey = state.host === 'native-shell'
    ? 'web.widgetJourney.status.native'
    : state.standalone ? 'web.widgetJourney.status.standalone' : 'web.widgetJourney.status.browser';
  const noteKey = state.provider === 'native'
    ? 'web.widgetJourney.note.nativeAvailable'
    : state.host === 'native-shell'
      ? 'web.widgetJourney.note.nativeShell'
      : state.provider === 'none'
        ? 'web.widgetJourney.note.unsupportedPlatform'
        : 'web.widgetJourney.note.widgetSource';
  const Chevron = expanded ? ChevronUp : ChevronDown;

  return (
    <section ref={section} className="ht-settings" data-testid="widget-journey-panel">
      <div className="ht-settings__preference-row">
        <h2 className="ht-settings__title ht-type-section-title">
          {t('web.widgetJourney.sectionTitle')}
        </h2>
        <button
          type="button"
          className="ht-chip ht-chip--action ht-settings__widget-toggle"
          aria-controls={guideId}
          aria-expanded={expanded}
          data-testid="widget-journey-guide"
          onClick={() => setExpanded((open) => !open)}
        >
          {t(steps.length ? 'mobile.widgetJourney.howTo' : 'web.widgetJourney.support')}
          <Chevron size={ICON_SIZE.xs} aria-hidden="true" />
        </button>
      </div>
      <div id={guideId} hidden={!expanded} className="ht-settings__widget-guide">
        <span className="ht-type-caption" data-testid="widget-journey-status">{t(statusKey)}</span>
        <div data-testid="widget-journey-capability">{t(noteKey)}</div>
        {steps.length > 0 && (
          <ol>
            {steps.map((key) => <li key={key} data-testid={key}>{t(key)}</li>)}
          </ol>
        )}
      </div>
    </section>
  );
}
