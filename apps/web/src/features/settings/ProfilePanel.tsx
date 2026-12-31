/**
 * 设置页的「个人资料」：昵称与头像的增删改查（R10）
 * =================================================
 *
 * 产品负责人 2026-10-02 的原话是"个人 Profile 页面的增删改查"。形态取自她认可的
 * 六家竞品：**头像 → 菜单 → 二级页**（菜单项「编辑个人信息」，落点就是本面板）。
 * 完整调研与裁决链在 `docs/plans/ui-review-fill-zh-timeline.md` §8。
 *
 * ## 为什么它在设置浮层里，而不是一个新的 `view`
 *
 * 应用只有**一个**次级表面机制（`App.tsx` 的 `settingsBaseView` + `.ht-sheet`），
 * 它的存在理由是"次级表面里做的事都需要回头看下面"。再造一个浮层态就是把同一件事
 * 写第二份 —— 而本仓库已经为这种事付过三次学费（AGENTS §3.5 的两处实测漂移、
 * §7 第 66 条）。加一个 `ViewKey` 还会连带撞 R9 那条页头标题判据与 `narrow-sweep`
 * 的视图遍历（它按 `VIEW_TABS` 数视图）。
 *
 * 资料行由 Product Kit 提供。展示值、可用动作和资料来源由当前登录会话决定。
 *
 * ## 🔴 分层：这个文件里不许有什么
 *
 * | 不许有 | 住在哪 |
 * |---|---|
 * | 端点路径、请求体、失败归类 | `@heyta/app-host` 的 `hosted-auth.ts` |
 * | 32 个码点 / 512 KB / 允许的格式 | `@heyta/shared-schema` 的 `account-profile-contract.ts` |
 * | 加密本身（Argon2id + AES-GCM / vault 信封） | `@heyta/sync-core` + `@heyta/sync-client` |
 * | 「这台设备有哪把钥匙」 | **已经没有这一层**：头像是明文基础资料（ADR-0079） |
 * | 任何措辞 | `@heyta/i18n`（`check:ui-language` 拦硬编码） |
 *
 * 这里只有三件事：**渲染**、**收集输入**、**把图片压成契约要的形状**。
 * 第三件是**平台能力**（canvas 是浏览器的），所以它属于壳而不属于 app-host ——
 * RN 那侧要换 `ImageEditor`，但两端的**数字**是同一个。
 *
 * ## 🔴 三条容易写错的地方
 *
 *   1. **头像与昵称是基础资料，读写都不需要任何钥匙**（ADR-0079）。
 *      服务端保存图片字节，界面只要登录就能换；**不要**再引入"先解锁才能换头像"
 *      这类形态 —— 它曾经把一次密码学操作塞进"换张照片"里。
 *
 *   2. **昵称的字数用码点，不用 `.length`。**
 *      `displayNameCodePoints` 与 `ACCOUNT_DISPLAY_NAME_MAX_CODE_POINTS` 都来自契约：
 *      界面自己数一遍就是第二套口径，而 emoji（代理对）会让两套口径差一倍 ——
 *      症状是"界面说没超，服务端拒了"，那是最让用户困惑的一种不一致。
 *
 *   3. **空昵称是合法值，语义是"清除"。**
 *      留空 ⇒ 界面回落到邮箱派生的显示名（`displayNameFromEmail`，一份只读派生值）。
 *      所以保存按钮不能因为"没填"而变成"没操作"：从有到空是一次**真实的**写。
 */

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@heyta/i18n';
import { HeytaUiProvider, SettingsSection } from '@heyta/ui';
import { ICON_SIZE } from '@heyta/design-system';
import { Camera, ChevronRight, Loader2 } from 'lucide-react';
import {
  deleteAccountAvatar,
  getAccountProfile,
  planDisplayNameWrite,
  resolveAccountAvatarImage,
  updateAccountDisplayName,
  uploadAccountAvatar,
  type AccountAvatarImage,
} from '@heyta/app-host';
import {
  ACCOUNT_AVATAR_CONTENT_TYPES,
  ACCOUNT_AVATAR_EDGE_PX,
  ACCOUNT_AVATAR_MAX_SOURCE_BYTES,
  ACCOUNT_DISPLAY_NAME_MAX_CODE_POINTS,
  avatarDataUri,
  avatarInitialFromEmail,
  displayNameCodePoints,
} from '@heyta/shared-schema';

import { useSyncStore } from '../sync/store.js';
import './profile-settings.css';
import { ProfileRow } from './profile-v1/ProfileRow.js';
import { FormField } from '../../lib/form/FormField.js';
import { EmailChangePanel } from './EmailChangePanel.js';
import { loadAvatarImage, type AvatarFileError } from './avatar-encode.js';
import { SettingsAccountGate } from './SettingsAccountGate.js';
import { notifyAccountIdentityChanged } from './useAccountIdentity.js';
import { Button } from '../../components/hta/index.js';

/** 一次写请求的结果，只用于决定底部那一行字。 */
type Notice =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; text: string }
  | { kind: 'error'; text: string };

type ProfileProps = { active?: boolean; editName?: boolean };

export function ProfilePanel(props: ProfileProps): React.JSX.Element {
  const baseUrl = useSyncStore((s) => s.baseUrl);
  const token = useSyncStore((s) => s.token);
  // 用会话代数重置编辑区，避免凭据出现在组件键中。
  const [session, setSession] = useState({ baseUrl, token, generation: 0 });
  if (session.baseUrl !== baseUrl || session.token !== token) {
    setSession({ baseUrl, token, generation: session.generation + 1 });
  }
  return <AccountProfile key={session.generation} {...props} />;
}

function AccountProfile({ active = true, editName = false }: ProfileProps): React.JSX.Element {
  const [editing, setEditing] = useState(editName);
  const [photoActions, setPhotoActions] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (editName) setEditing(true);
  }, [editName]);
  const { t } = useI18n();

  const baseUrl = useSyncStore((s) => s.baseUrl);
  const token = useSyncStore((s) => s.token);
  const email = useSyncStore((s) => s.email);

  /** 🔴 没有令牌就**一个请求都不发**（规则住在 app-host，这里只是不去调它）。 */
  const signedIn = baseUrl.trim() !== '' && !!token;

  const [draft, setDraft] = useState('');
  /** 服务端当前那个昵称。用来区分"没改过"与"改回原值"，也用来出占位符。 */
  const [savedName, setSavedName] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  /** 读侧的结论由共享裁决给出（`absent` / `ready` / `unreadable`）。 */
  const [avatarState, setAvatarState] = useState<AccountAvatarImage['state'] | undefined>(
    undefined,
  );
  const [nameNotice, setNameNotice] = useState<Notice>({ kind: 'idle' });
  const [avatarNotice, setAvatarNotice] = useState<Notice>({ kind: 'idle' });
  /**
   * 🔴 资料**读取**失败单独一行，不借用昵称或头像那两句。
   * 以前这里写的是 `nameNotice = t('common.profile.avatar.failed')` ——
   * 一次 GET 失败，界面却在昵称下面说"头像没有传上去"：一件从没发生过的事。
   */
  const [loadNotice, setLoadNotice] = useState<Notice>({ kind: 'idle' });
  const fileRef = useRef<HTMLInputElement | null>(null);
  /** 卸载后**不许**再 setState：这两条路都是 await 回来的。 */
  const aliveRef = useRef(true);
  /** 账号/钥匙切换后，前一个会话的响应即使晚到也不能写回当前面板。 */
  const sessionGenerationRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    // StrictMode 会执行 setup → cleanup → setup；每次 setup 都恢复存活状态。
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  /**
   * 读取当前资料。
   *
   * 🔴 头像**分两步**：先拿 `avatarHash`（服务端给的缓存键），有 hash 才去取图片。
   * 明文之后没有"有没有钥匙 / 解不解得开"这一档：登录着就能读（ADR-0079）。
   */
  useEffect(() => {
    const generation = ++sessionGenerationRef.current;
    let cancelled = false;
    const isCurrent = (): boolean =>
      aliveRef.current && !cancelled && sessionGenerationRef.current === generation;

    if (!active || !signedIn || token === undefined) {
      setEditing(false);
      setPhotoActions(false);
      setLoaded(false);
      setNameNotice({ kind: 'idle' });
      setAvatarNotice({ kind: 'idle' });
      setSavedName(null);
      setDraft('');
      setAvatarUrl(undefined);
      setAvatarState(undefined);
      return () => {
        cancelled = true;
      };
    }
    const options = { baseUrl };
    void (async () => {
      const profile = await getAccountProfile(options, token);
      if (!isCurrent()) return;
      if (!profile.ok) {
        setLoadNotice({ kind: 'error', text: t('common.profile.loadFailed') });
        return;
      }
      setLoadNotice({ kind: 'idle' });
      setLoaded(true);
      setSavedName(profile.displayName);
      setDraft(profile.displayName ?? '');
      // 🔴 "要不要取图"不在这里判 —— 见 `resolveAccountAvatarImage`。
      //   头像明文之后没有"有没有钥匙"这一档：登录着就能读（ADR-0079）。
      const reading = await resolveAccountAvatarImage(options, token, profile.avatarHash);
      if (!isCurrent()) return;
      setAvatarState(reading.state);
      if (reading.state === 'ready') setAvatarUrl(reading.dataUri);
      else if (reading.state === 'absent') setAvatarUrl(undefined);
      // `unreadable` **不动**已显示的图：一次取不到不该让已经看到的头像凭空消失，
      // 而 `avatarState` 那句话会说明它可能不是最新的。
    })();
    return () => {
      cancelled = true;
    };
  }, [active, baseUrl, signedIn, t, token, retry]);

  /** 换一张：编码在前、上限判断在后，任何一步不对都**不发请求**。 */
  const onPickFile = async (file: File): Promise<void> => {
    const generation = sessionGenerationRef.current;
    if (!activeRef.current || !signedIn || token === undefined) {
      setAvatarNotice({
        kind: 'error',
        text: t('common.profile.avatar.failed'),
      });
      return;
    }
    setAvatarNotice({ kind: 'busy' });
    const encoded = await loadAvatarImage(file);
    if (!activeRef.current || !aliveRef.current || sessionGenerationRef.current !== generation) return;
    if (!encoded.ok) {
      setAvatarNotice({ kind: 'error', text: fileErrorText(encoded.error) });
      return;
    }
    const outcome = await uploadAccountAvatar(
      { baseUrl },
      token,
      encoded.image,
    );
    if (!activeRef.current || !aliveRef.current || sessionGenerationRef.current !== generation) return;
    if (!outcome.ok) {
      setAvatarNotice({ kind: 'error', text: t('common.profile.avatar.failed') });
      return;
    }
    setPhotoActions(false);
    setAvatarUrl(avatarDataUri(encoded.image));
    // 🔴 说的是**头像**那句。这里曾经复用 `nickname.saved`（"昵称已保存"），
    //    于是用户换完照片看到的是一句关于别的东西的话。
    setAvatarNotice({ kind: 'done', text: t('common.profile.avatar.uploaded') });
    setAvatarState('ready');
    notifyAccountIdentityChanged();
  };

  const fileErrorText = (error: AvatarFileError): string =>
    error === 'bad-type'
      ? t('common.profile.avatar.badType', {
          types: ACCOUNT_AVATAR_CONTENT_TYPES.map((c) => c.replace('image/', '')).join(' / '),
        })
      : error === 'too-big'
        ? t('common.profile.avatar.tooBig', {
            max: `${Math.floor(ACCOUNT_AVATAR_MAX_SOURCE_BYTES / 1024)} KB`,
          })
        : t('common.profile.avatar.failed');

  const saveNickname = async (): Promise<void> => {
    const generation = sessionGenerationRef.current;
    if (!activeRef.current || nameNotice.kind === 'busy') return;
    // 🔴 「这一发到底发不发、发什么」不在这里判 —— 见 `planDisplayNameWrite`。
    //    移动端做的是同一件事，两边各写一遍就是从两个地方各判一遍（AGENTS §3.5）。
    //    `baseUrl === ''` 折算成"没有可用凭据"：本机的 `signedIn` 就是这么定义的。
    const plan = planDisplayNameWrite({
      token: baseUrl === '' ? undefined : token,
      draft,
      saved: savedName,
    });
    if (plan.action === 'skip') return;
    setNameNotice({ kind: 'busy' });
    const outcome = await updateAccountDisplayName({ baseUrl }, plan.token, plan.value);
    if (!activeRef.current || !aliveRef.current || sessionGenerationRef.current !== generation) return;
    if (!outcome.ok) {
      setNameNotice({ kind: 'error', text: t('common.profile.nickname.failed') });
      return;
    }
    setEditing(false);
    setSavedName(outcome.displayName);
    setNameNotice({
      kind: 'done',
      text:
        outcome.displayName === null
          ? t('common.profile.nickname.cleared')
          : t('common.profile.nickname.saved'),
    });
    notifyAccountIdentityChanged();
  };

  const removeAvatar = async (): Promise<void> => {
    const generation = sessionGenerationRef.current;
    if (!activeRef.current || !signedIn || token === undefined) return;
    setAvatarNotice({ kind: 'busy' });
    const outcome = await deleteAccountAvatar({ baseUrl }, token);
    if (!activeRef.current || !aliveRef.current || sessionGenerationRef.current !== generation) return;
    if (!outcome.ok) {
      setAvatarNotice({ kind: 'error', text: t('common.profile.avatar.failed') });
      return;
    }
    setAvatarUrl(undefined);
    setPhotoActions(false);
    setAvatarState('absent');
    setAvatarNotice({ kind: 'done', text: t('common.profile.avatar.removed') });
    notifyAccountIdentityChanged();
  };

  const codePoints = displayNameCodePoints(draft);
  /** 没有头像时圈里的字母 —— 判定在共享层，与移动端同一份（这里只是渲染它）。 */
  const avatarInitial = avatarInitialFromEmail(email);
  /** 读侧只有"有头像但此刻取不到"这一种需要说话；`absent` 不是一件事。 */
  const avatarReadMessage =
    avatarState === 'unreadable' ? t('common.profile.avatar.unreadable') : null;
  const tooLong = codePoints > ACCOUNT_DISPLAY_NAME_MAX_CODE_POINTS;

  if (!signedIn) return (
    <section className="ht-settings" data-testid="profile-panel" aria-label={t('common.profile.title')}>
      <SettingsAccountGate messageKey="common.profile.signInToEdit" testId="profile-signin-required" />
    </section>
  );

  const photoBusy = avatarNotice.kind === 'busy';
  const saving = nameNotice.kind === 'busy';
  const cancelEdit = () => {
    setEditing(false);
    setDraft(savedName ?? '');
    setNameNotice({ kind: 'idle' });
  };
  const pick = () => fileRef.current?.click();
  const avatar = (
    <span className="ht-settings__avatar" data-testid="profile-avatar">
      {avatarUrl ? <img src={avatarUrl} alt="" data-testid="profile-avatar-img" /> : avatarInitial}
    </span>
  );

  return (
    <section className="ht-settings ht-settings--rows ht-profile" data-testid="profile-panel"
      aria-label={t('common.profile.title')}>
      <NoticeLine notice={loadNotice} testId="profile-load-notice" />
      {loadNotice.kind === 'error' && <Button tone="ghost" onClick={() => {
        setLoadNotice({ kind: 'busy' });
        setRetry((n) => n + 1);
      }}>{t('web.profile.retry')}</Button>}
      <input ref={fileRef} type="file" accept={ACCOUNT_AVATAR_CONTENT_TYPES.join(',')}
        className="ht-settings__file" data-testid="profile-avatar-file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void onPickFile(file);
        }} />
      <HeytaUiProvider>
        <SettingsSection rows={[
          { kind: 'host', node: (
            <ProfileRow testId="profile-avatar-row" triggerId="profile-avatar-change"
              label={t('common.profile.avatar.label')} value={avatar}
              icon={photoBusy ? <Loader2 size={ICON_SIZE.sm} className="ht-settings__busy" /> : <Camera size={ICON_SIZE.sm} />}
              busy={photoBusy || avatarState === undefined} expanded={photoActions}
              onActivate={() => avatarUrl ? setPhotoActions(true) : pick()}
              onClose={() => setPhotoActions(false)}
              feedback={<>
                <NoticeLine notice={avatarNotice} testId="profile-avatar-notice" />
                {avatarReadMessage && <p className="ht-settings__hint" role="status"
                  data-testid="profile-avatar-read-notice">{avatarReadMessage}</p>}
              </>}>
              <div className="ht-profile-actions">
                <Button tone="ghost" onClick={pick} disabled={photoBusy}>{t('common.profile.avatar.change')}</Button>
                <Button tone="ghost" data-testid="profile-avatar-remove" disabled={photoBusy}
                  onClick={() => void removeAvatar()}>{t('common.profile.avatar.remove')}</Button>
              </div>
            </ProfileRow>
          ) },
          { kind: 'host', node: (
            <ProfileRow testId="profile-nickname-row" triggerId="profile-nickname-edit"
              label={t('common.profile.nickname.label')}
              value={loaded ? savedName ?? t('web.profile.noName') : null}
              icon={<ChevronRight size={ICON_SIZE.sm} />} busy={saving}
              expanded={editing} onClose={cancelEdit}
              onActivate={() => {
                setDraft(savedName ?? '');
                setNameNotice({ kind: 'idle' });
                setEditing(true);
              }}
              feedback={<NoticeLine notice={nameNotice} testId="profile-nickname-notice" />}>
              <form onSubmit={(event) => {
                event.preventDefault();
                if (loaded && !saving && !tooLong) void saveNickname();
              }}>
                <FormField id="profile-nickname" label={t('web.profile.newName')} layout="inline">
                  {(fieldProps) => (
                    <input {...fieldProps} type="text" className="ht-input" data-testid="profile-nickname-input"
                      readOnly={!loaded || saving} value={draft} aria-invalid={tooLong}
                      maxLength={ACCOUNT_DISPLAY_NAME_MAX_CODE_POINTS * 2}
                      placeholder={t('common.profile.nickname.placeholder')}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        setNameNotice({ kind: 'idle' });
                      }} />
                  )}
                </FormField>
                {tooLong && <p className="ht-settings__danger" role="alert" data-testid="profile-nickname-toolong">
                  {t('common.profile.nickname.toolong', {
                    max: String(ACCOUNT_DISPLAY_NAME_MAX_CODE_POINTS), count: String(codePoints),
                  })}
                </p>}
                <div className="ht-profile-actions">
                  <Button tone="ghost" data-testid="profile-nickname-cancel" disabled={saving}
                    onClick={cancelEdit}>{t('web.profile.cancel')}</Button>
                  <Button type="submit" tone="primary" loading={saving} data-testid="profile-nickname-save"
                    disabled={!loaded || tooLong || draft.trim() === (savedName ?? '')}>{t('web.profile.save')}</Button>
                </div>
              </form>
            </ProfileRow>
          ) },
          { kind: 'host', node: <EmailChangePanel active={active} /> },
        ]} />
      </HeytaUiProvider>
    </section>
  );
}

function NoticeLine({
  notice,
  testId,
}: {
  notice: Notice;
  testId: string;
}): React.JSX.Element | null {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (notice.kind === 'done') {
      setVisible(true);
      const timer = setTimeout(() => setVisible(false), 4000);
      return () => clearTimeout(timer);
    }
    if (notice.kind === 'error') setVisible(true);
    return undefined;
  }, [notice]);

  if (notice.kind === 'idle' || notice.kind === 'busy') return null;
  if (notice.kind === 'done' && !visible) return null;
  return (
    <p
      className={notice.kind === 'error' ? 'ht-settings__danger' : 'ht-settings__notice'}
      data-testid={testId}
      role={notice.kind === 'error' ? 'alert' : 'status'}
    >
      {notice.text}
    </p>
  );
}
