/** Website content has a single home; this panel only provides browser entry points. */
import { useEffect, useState, type FormEvent } from 'react';
import { ICON_SIZE } from '@heyta/design-system';
import { ArrowUpRight, BookOpen, ScrollText, Send, Tag } from 'lucide-react';
import { useI18n, type MessageKey } from '@heyta/i18n';
import {
  HEYTA_APP_VERSION,
  isOfficialHostedInstance,
  submitUserFeedback,
  type FeedbackKind,
} from '@heyta/app-host';
import { APP_VERSION_PATHS } from '@heyta/shared-schema';
import { OPERATOR, operatorFilingLine } from '@heyta/legal';
import { siteLink } from '../../lib/site-url.js';
import { FormField } from '../../lib/form/FormField.js';
import { Button } from '../../components/hta/index.js';
import { consentFetch } from '../privacy/consent-gate.js';
import { useSyncStore } from '../sync/store.js';
import { SettingsNotice } from './SettingsNotice.js';
import './help-settings.css';

const FEEDBACK_KINDS: readonly { readonly value: FeedbackKind; readonly label: MessageKey }[] = [
  { value: 'bug', label: 'web.help.feedback.kind.bug' },
  { value: 'feature', label: 'web.help.feedback.kind.feature' },
  { value: 'billing', label: 'web.help.feedback.kind.billing' },
  { value: 'other', label: 'web.help.feedback.kind.other' },
];

type FeedbackStatus = 'need-sign-in' | 'submitted' | 'failed';

const ENTRIES = [
  { path: '/docs', label: 'web.about.help.label', icon: BookOpen },
  { path: '/changelog', label: 'web.about.changelog.label', icon: ScrollText },
  { path: '/pricing', label: 'web.about.pricing.label', icon: Tag },
] satisfies readonly { path: string; label: MessageKey; icon: typeof BookOpen }[];

export function HelpPanel({ active = true }: { active?: boolean } = {}): React.JSX.Element {
  const { t } = useI18n();
  const serverUrl = useSyncStore((s) => s.baseUrl);
  const [latestVersion, setLatestVersion] = useState<string | undefined>(undefined);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [kind, setKind] = useState<FeedbackKind>('bug');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState<FeedbackStatus | null>(null);

  useEffect(() => {
    if (!active || serverUrl.trim() === '') return undefined;
    let alive = true;
    const base = serverUrl.replace(/\/+$/, '');
    const params = new URLSearchParams({
      platform: 'web',
      currentVersion: HEYTA_APP_VERSION,
    });
    void fetch(`${base}/api/${APP_VERSION_PATHS.public}?${params.toString()}`, {
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { updateAvailable?: boolean; latestVersion?: string } | null) => {
        if (!alive || !data) return;
        if (data.updateAvailable === true && typeof data.latestVersion === 'string') {
          setUpdateAvailable(true);
          setLatestVersion(data.latestVersion);
        } else {
          setUpdateAvailable(false);
          setLatestVersion(HEYTA_APP_VERSION);
        }
      })
      .catch(() => {
        // Offline or unconfigured host: stay quiet and show local version.
      });
    return () => {
      alive = false;
    };
  }, [active, serverUrl]);

  const links = [
    ...ENTRIES.map(({ path, label, icon }) => ({
      testId: `about-link-${path.slice(1)}`,
      href: siteLink(path),
      label,
      icon,
      site: true,
    })),
    {
      testId: 'about-link-feedback',
      href: `mailto:${OPERATOR.contactEmail}?subject=${encodeURIComponent(t('common.feedback.subject'))}`,
      label: 'common.feedback.label',
      icon: Send,
      site: false,
    },
  ] satisfies readonly {
    testId: string;
    href: string;
    label: MessageKey;
    icon: typeof BookOpen;
    site: boolean;
  }[];

  const handleFeedbackSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    const currentToken = useSyncStore.getState().token;
    if (typeof currentToken !== 'string' || currentToken.trim() === '') {
      setFeedbackStatus('need-sign-in');
      return;
    }

    setSubmitting(true);
    setFeedbackStatus(null);
    try {
      const result = await submitUserFeedback(
        {
          baseUrl: serverUrl,
          getToken: () => useSyncStore.getState().token,
          fetchImpl: consentFetch,
        },
        {
          title,
          ...(detail.trim() !== '' ? { detail } : {}),
          kind,
          platform: 'web',
          appVersion: HEYTA_APP_VERSION,
        },
      );
      if (result.ok) {
        setTitle('');
        setDetail('');
        setKind('bug');
        setFeedbackStatus('submitted');
      } else if (result.reason === 'unauthorized') {
        setFeedbackStatus('need-sign-in');
      } else {
        setFeedbackStatus('failed');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ht-settings__help" data-testid="about-panel">
      <div className="ht-settings__help-links" data-testid="about-links">
        {links.map(({ testId, href, label, icon: Icon, site }) => (
          <a
            key={testId}
            className="ht-settings__help-link"
            data-testid={testId}
            href={href}
            {...(site ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            <span className="ht-settings__help-icon"><Icon size={ICON_SIZE.md} aria-hidden="true" /></span>
            <span className="ht-settings__help-copy">
              <span className="ht-type-row-title">{t(label)}</span>
            </span>
            {site ? <ArrowUpRight size={ICON_SIZE.sm} aria-hidden="true" /> : null}
          </a>
        ))}
      </div>

      <section className="ht-settings ht-settings__rows" data-testid="about-version-card">
        <div className="ht-settings__preference-row">
          <h3 className="ht-settings__h3 ht-type-row-title">{t('web.about.version.label')}</h3>
          <span className="ht-settings__tag tabular-nums" data-testid="about-version-value" data-settings-readout="true">
            {`v${HEYTA_APP_VERSION}`}
            {updateAvailable && latestVersion !== undefined
              ? ` · ${t('web.about.version.available', { version: latestVersion })}`
              : latestVersion !== undefined
                ? ` · ${t('web.about.version.upToDate')}`
                : ''}
          </span>
        </div>
      </section>

      <form
        className="ht-settings"
        data-testid="about-feedback-form"
        noValidate
        onSubmit={(event) => {
          void handleFeedbackSubmit(event);
        }}
      >
        <h3 className="ht-settings__h3 ht-type-row-title">{t('web.help.feedback.title')}</h3>
        <FormField
          id="about-feedback-kind"
          label={t('web.help.feedback.kind')}
          layout="inline"
        >
          {(fieldProps) => (
            <select
              {...fieldProps}
              className="ht-input"
              data-testid="about-feedback-kind"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as FeedbackKind);
              }}
            >
              {FEEDBACK_KINDS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <FormField
          id="about-feedback-summary"
          label={t('web.help.feedback.summary')}
          layout="inline"
          required
        >
          {(fieldProps) => (
            <input
              {...fieldProps}
              type="text"
              className="ht-input"
              data-testid="about-feedback-summary"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
          )}
        </FormField>
        <FormField
          id="about-feedback-detail"
          label={t('web.help.feedback.detail')}
          layout="inline"
        >
          {(fieldProps) => (
            <textarea
              {...fieldProps}
              className="ht-input"
              data-testid="about-feedback-detail"
              rows={3}
              value={detail}
              onChange={(event) => {
                setDetail(event.target.value);
              }}
            />
          )}
        </FormField>
        <div className="ht-input-field__actions">
          <Button
            type="submit"
            tone="primary"
            loading={submitting}
            data-testid="about-feedback-submit"
          >
            {t('web.help.feedback.submit')}
          </Button>
        </div>
        {feedbackStatus === 'need-sign-in' ? (
          <SettingsNotice
            tone="warning"
            live
            testId="about-feedback-status"
            title={t('web.help.feedback.needSignIn')}
          />
        ) : feedbackStatus === 'submitted' ? (
          <SettingsNotice
            tone="success"
            live
            testId="about-feedback-status"
            title={t('web.help.feedback.submitted')}
          />
        ) : feedbackStatus === 'failed' ? (
          <SettingsNotice
            tone="danger"
            live
            testId="about-feedback-status"
            title={t('web.help.feedback.failed')}
          />
        ) : null}
      </form>

      {isOfficialHostedInstance(serverUrl) ? (
        <p
          className="ht-settings__help-line ht-type-row-meta"
          data-settings-disclosure="true"
          data-testid="about-operator"
        >
          {operatorFilingLine(OPERATOR)}
        </p>
      ) : null}
    </div>
  );
}
