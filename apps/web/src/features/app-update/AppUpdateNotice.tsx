import { useEffect, useState } from 'react';
import { HeytaUiProvider, PaperScene, useHeytaTokens } from '@heyta/ui';
import { useI18n } from '@heyta/i18n';
import { canPresentUpdate } from './overlay.js';

import { applyAppUpdate, dismissAppUpdate } from './detect.js';
import { useAppUpdateStore } from './store.js';
import { Button } from '../../components/hta/index.js';
import { WebModalShell } from '../../lib/dialog/WebModalShell.js';
import './update-dialog.css';

function UpdateArtwork(): React.JSX.Element {
  const tokens = useHeytaTokens();
  return <PaperScene subject="update" width={tokens['space.16'] * 1.5} />;
}

/** 先等前一个对话框退出、输入焦点离开，再由共享弹窗壳接管焦点。 */
function UpdateDialog(): React.JSX.Element | null {
  const { t } = useI18n();
  const { prompt, latestVersion, downloadUrl } = useAppUpdateStore();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const attempt = () => {
      if (canPresentUpdate()) setReady(true);
    };
    const observer = new MutationObserver(attempt);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-modal', 'open'] });
    const afterBlur = () => queueMicrotask(attempt);
    document.addEventListener('focusout', afterBlur);
    document.addEventListener('visibilitychange', attempt);
    attempt();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusout', afterBlur);
      document.removeEventListener('visibilitychange', attempt);
    };
  }, [ready]);

  if (!ready) return null;
  const force = prompt === 'force';
  return (
    <WebModalShell
      policy={force ? 'modal-forced-read' : 'modal-readonly'}
      testId="app-update-dialog"
      labelledBy="app-update-title"
      overlayClass="ht-app__update-overlay"
      dialogClass="ht-app__update-dialog"
      onCancel={dismissAppUpdate}
      portalToBody
    >
      <div className="ht-app__update-art" aria-hidden="true">
        <HeytaUiProvider><UpdateArtwork /></HeytaUiProvider>
      </div>
      <h2 id="app-update-title" className="ht-type-panel-title">
        {t(force ? 'web.appUpdate.forceTitle' : 'web.appUpdate.optionalTitle')}
      </h2>
      <p>
        {downloadUrl ? t('web.appUpdate.installHint', { version: latestVersion })
          : latestVersion ? t('web.appUpdate.body', { version: latestVersion })
          : t('web.appUpdate.refreshHint')}
      </p>
      <div className="ht-app__update-actions">
        {!force && <Button type="button" tone="secondary" onClick={dismissAppUpdate}>
          {t('web.appUpdate.later')}
        </Button>}
        <Button type="button" tone="primary" onClick={applyAppUpdate}>
          {t(downloadUrl ? 'web.appUpdate.download' : 'web.appUpdate.refresh')}
        </Button>
      </div>
    </WebModalShell>
  );
}

export function AppUpdateNotice(): React.JSX.Element | null {
  const pending = useAppUpdateStore(s => s.prompt !== 'none');
  return pending ? <UpdateDialog /> : null;
}
