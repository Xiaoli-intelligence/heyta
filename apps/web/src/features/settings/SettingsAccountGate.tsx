import { LogIn } from 'lucide-react';

import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n';

import { Button } from '../../components/hta/index.js';
import { useSyncStore } from '../sync/store.js';

/**
 * 账号设置的统一未登录状态。
 *
 * 设置里的账号能力不能只留下“请登录”的静态提示：用户需要在当前上下文
 * 直接进入同一条登录流程。这个组件只负责导航，不拥有认证状态或请求逻辑，
 * 因而不会为每个面板再长出一条登录实现。
 */
export function SettingsAccountGate(props: {
  messageKey: MessageKey;
  testId: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const openSignIn = useSyncStore((state) => state.openSignIn);

  return (
    <div className="ht-settings__account-gate" data-testid={`${props.testId}-gate`} role="status">
      <p className="ht-settings__hint" data-testid={props.testId}>{t(props.messageKey)}</p>
      <Button
        tone="ghost"
        data-testid={`${props.testId}-action`}
        onClick={() => openSignIn()}
        leadingIcon={<LogIn size={ICON_SIZE.xs} aria-hidden="true" />}
      >
        {t('common.auth.form.signIn')}
      </Button>
    </div>
  );
}
