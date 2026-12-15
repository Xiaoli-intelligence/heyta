import { useEffect, useRef, useState } from 'react';
import { DangerConfirmDialog } from '../../lib/dialog/DangerConfirmDialog.js';
import { deviceRevocationUsesModalCommitment } from './deviceRevocationDanger.js';
import { FormField } from '../../lib/form/FormField.js';
import { SettingsInfoTip } from '../settings/SettingsInfoTip.js';
import { useI18n } from '@heyta/i18n';
import { createVaultPayloadCipher } from '@heyta/sync-client';
import {
  HostedDeviceManagementError,
  VaultSessionError,
  listHostedSyncDevices,
  runHostedDeviceRevocation,
  type HostedSyncAuthSnapshot,
  type PendingVaultCreation,
  type HostedSyncDevice,
  type VaultKeySession,
} from '@heyta/app-host';
import {
  cancelWebVaultRootRotation,
  confirmWebVaultRootRotation,
  getWebVaultRemote,
  getWebVaultSession,
  lockWebVaultSession,
  rememberCurrentWebVaultRoot,
} from '../../lib/vault-session.js';
import {
  createVaultKeyMigrationRemote,
  createVaultMigrationInventorySource,
  disableVaultPayloadEncryption,
  enableVaultPayloadEncryption,
  readRemotePayloadMode,
} from '@heyta/app-host';
import { EncryptionModeSection } from './EncryptionModeSection.js';
import {
  readVaultKeyPlacement,
  writeVaultKeyPlacement,
  type VaultKeyPlacement,
} from '../../lib/vault-root-preference.js';
import { useSyncStore } from './store.js';
import { SettingsNotice } from '../settings/SettingsNotice.js';
import { Button } from '../../components/hta/index.js';

type PendingAction = 'create' | 'change' | 'rotate';

const DEVICE_REVOCATION_GUIDANCE_PREFIX = 'heyta.device-revocation-guidance.v1:';

function deviceRevocationGuidanceKey(accountId: string, baseUrl: string): string | undefined {
  try {
    return `${DEVICE_REVOCATION_GUIDANCE_PREFIX}${new URL(baseUrl).origin}\u0000${accountId}`;
  } catch {
    return undefined;
  }
}

function hasDeviceRevocationGuidance(accountId: string, baseUrl: string): boolean {
  const key = deviceRevocationGuidanceKey(accountId, baseUrl);
  if (key === undefined || typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) === 'pending';
  } catch {
    return false;
  }
}

function saveDeviceRevocationGuidance(accountId: string, baseUrl: string): void {
  const key = deviceRevocationGuidanceKey(accountId, baseUrl);
  if (key === undefined || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, 'pending');
  } catch {
    // Guidance is still shown for this mounted panel; storage is only the
    // recovery path for a later re-authentication/remount.
  }
}

function clearDeviceRevocationGuidance(accountId: string, baseUrl: string): void {
  const key = deviceRevocationGuidanceKey(accountId, baseUrl);
  if (key === undefined || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // A storage failure must not make an already completed rotation fail.
  }
}

function errorKey(error: unknown): string {
  if (!(error instanceof VaultSessionError)) return 'web.sync.vault.error';
  switch (error.code) {
    case 'recovery-confirmation-mismatch':
      return 'web.sync.vault.errorMismatch';
    case 'remote-publish-conflict':
    case 'remote-downgrade':
    case 'remote-root-conflict':
      return 'web.sync.vault.errorConflict';
    case 'root-rotation-required':
      return 'web.sync.vault.errorRotation';
    default:
      return 'web.sync.vault.error';
  }
}

export function VaultSettingsPanel({ active = true }: { active?: boolean }): React.JSX.Element {
  const { t } = useI18n();
  const sync = useSyncStore();
  const [session, setSession] = useState<VaultKeySession>();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [passphrase, setPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [legacyPassphrase, setLegacyPassphrase] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [pendingCode, setPendingCode] = useState('');
  const [pending, setPending] = useState<PendingVaultCreation>();
  const [pendingAction, setPendingAction] = useState<PendingAction>();
  const [revision, setRevision] = useState(0);
  const [migrationProgress, setMigrationProgress] = useState<{ completed: number; total: number }>();
  const [devices, setDevices] = useState<readonly HostedSyncDevice[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [deviceError, setDeviceError] = useState<string>();
  const [deviceBusy, setDeviceBusy] = useState<string>();
  const [deviceNotice, setDeviceNotice] = useState<string>();
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    let cancelled = false;
    if (!active) {
      return () => {
        cancelled = true;
      };
    }
    setSession(undefined);
    setPending(undefined);
    setPendingAction(undefined);
    setError(undefined);
    setMigrationProgress(undefined);
    setLegacyPassphrase('');
    if (sync.accountId === undefined || sync.accountId === '' || sync.baseUrl === '' || sync.token === undefined) {
      return undefined;
    }
    setLoading(true);
    void getWebVaultSession(sync.accountId, sync.baseUrl, async () => sync.token)
      .then((next) => {
        if (!cancelled) {
          setSession(next);
          const restored = next.getPendingRootRotation();
          if (restored !== undefined) {
            setPending(restored);
            setPendingAction('rotate');
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError('web.sync.vault.error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, sync.accountId, sync.baseUrl, sync.token]);

  useEffect(() => {
    let cancelled = false;
    if (!active) {
      return () => {
        cancelled = true;
      };
    }
    setDevices([]);
    setDeviceError(undefined);
    if (sync.accountId === undefined || sync.accountId === '' || sync.baseUrl === '' || sync.token === undefined) {
      setDevicesLoading(false);
      return undefined;
    }
    setDeviceNotice(
      hasDeviceRevocationGuidance(sync.accountId, sync.baseUrl)
        ? 'web.sync.devices.revoked'
        : undefined,
    );
    setDevicesLoading(true);
    void listHostedSyncDevices({ baseUrl: sync.baseUrl, getToken: async () => sync.token })
      .then((next) => {
        if (!cancelled) setDevices(next);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setDeviceError(caught instanceof HostedDeviceManagementError && caught.code === 'unauthorized'
          ? 'web.sync.devices.unauthorized'
          : 'web.sync.devices.error');
      })
      .finally(() => {
        if (!cancelled) setDevicesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, sync.accountId, sync.baseUrl, sync.token]);

  /**
   * 待确认的那一发撤销。
   *
   * 🔴 连**凭证快照**一起存：原实现是"问之前先 capture，答完就用那份"，
   *    为的是用户在确认框开着的时候改了服务器/换了 token，那一发撤销不该拿新值去发
   *    （`readCurrentAuth` 就是用来发现这件事的）。改成页内确认框之后这条纪律一个字不许丢，
   *    所以快照进 state 而不是在点"确认"时重新取。
   */
  const [pendingRevoke, setPendingRevoke] = useState<
    { clientId: string; auth: HostedSyncAuthSnapshot } | undefined
  >(undefined);

  const revokeDevice = (clientId: string): void => {
    if (!activeRef.current || deviceBusy !== undefined) return;
    const currentBeforeConfirm = useSyncStore.getState();
    if (currentBeforeConfirm.accountId === undefined || currentBeforeConfirm.accountId.trim() === '' ||
        currentBeforeConfirm.baseUrl.trim() === '' || currentBeforeConfirm.token === undefined) {
      setDeviceError('web.sync.devices.error');
      return;
    }
    const capturedAuth: HostedSyncAuthSnapshot = {
      accountId: currentBeforeConfirm.accountId.trim(),
      baseUrl: currentBeforeConfirm.baseUrl,
      token: currentBeforeConfirm.token,
    };
    // 原生 `window.confirm` 是 Web 侧最后一枚（`check:overlay` 的 R1 账本靠它清）。
    // 它放不下后果说明、放不下具名动作、测不了焦点，而且在 Playwright 下被自动 dismiss
    // ⇒ 这一发撤销在验收里永远"点了没反应"。
    setPendingRevoke({ clientId, auth: capturedAuth });
  };

  const runRevoke = (): void => {
    if (pendingRevoke === undefined) return;
    const { clientId, auth: capturedAuth } = pendingRevoke;
    setPendingRevoke(undefined);
    setDeviceBusy(clientId);
    setDeviceError(undefined);
    void runHostedDeviceRevocation({
      auth: capturedAuth,
      readCurrentAuth: () => {
        const current = useSyncStore.getState();
        if (current.accountId === undefined || current.accountId.trim() === '' || current.baseUrl.trim() === '' || current.token === undefined) return undefined;
        return { accountId: current.accountId.trim(), baseUrl: current.baseUrl, token: current.token };
      },
      clientId,
      persistRotationGuidance: () => {
        saveDeviceRevocationGuidance(capturedAuth.accountId, capturedAuth.baseUrl);
      },
      clearCurrentSession: () => {
        useSyncStore.getState().clearCredentials();
      },
    })
      .then((outcome) => {
        if (!activeRef.current) return;
        setDeviceNotice(outcome.status === 'ambiguous'
          ? 'web.sync.devices.revocationUncertain'
          : 'web.sync.devices.revoked');
        if (!outcome.authStillCurrent) return;
        if (outcome.status === 'committed') {
          setDevices((devicesNow) => devicesNow.filter((device) => device.clientId !== outcome.revocation.clientId));
        }
      })
      .catch((caught: unknown) => {
        if (!activeRef.current) return;
        setDeviceError(caught instanceof HostedDeviceManagementError
          ? caught.code === 'unauthorized'
            ? 'web.sync.devices.unauthorized'
            : caught.code === 'session-changed'
              ? 'web.sync.devices.sessionChanged'
              : 'web.sync.devices.error'
          : 'web.sync.devices.error');
      })
      .finally(() => {
        if (activeRef.current) setDeviceBusy(undefined);
      });
  };

  const run = async (action: () => Promise<void>, fallbackError?: string): Promise<void> => {
    if (!activeRef.current) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
      if (activeRef.current) {
        setRevision((value) => value + 1);
        void sync.syncNow();
      }
    } catch (caught) {
      if (activeRef.current) {
        setError(caught instanceof VaultSessionError ? errorKey(caught) : (fallbackError ?? 'web.sync.vault.error'));
      }
    } finally {
      if (activeRef.current) setBusy(false);
    }
  };

  const [payloadMode, setPayloadMode] = useState<'e2ee' | 'plain'>('e2ee');
  /**
   * 🔴 模式是否**已经问过服务端**。在它变 true 之前不画任何按模式分叉的控件 ——
   * 否则明文账号会先闪一下"加密已开启"的界面（初值是 e2ee），用户/验收脚本都可能
   * 点到一个几百毫秒后就消失的按钮。
   */
  const [modeKnown, setModeKnown] = useState(false);
  const [encryptionBusy, setEncryptionBusy] = useState(false);
  const [keyPlacement, setKeyPlacement] = useState<VaultKeyPlacement>(() => readVaultKeyPlacement());
  /**
   * 🔴 本机是否已经**向服务端确认过**这个账号有没有密钥包。
   *
   * `session.keyPackage === undefined` 只说明"本机还没加载到"，不等于"服务端没有"。
   * 拿前者当后者用，就会在本机尚未加载时画出「创建加密数据钥匙」—— 对着已有的密文
   * 再发一把新钥匙。所以 e2ee 模式下必须先真的读一次，读不到才允许画创建入口。
   */
  const [packageChecked, setPackageChecked] = useState(false);
  const [encryptionProgress, setEncryptionProgress] = useState<{ completed: number; total: number }>();

  /*
   * 模式是**服务端事实**，不是本地偏好：读失败按 e2ee（写错方向的代价不对称）。
   *
   * 🔴 依赖里**故意没有 `revision`**（2026-11-02）。两个方向都自己调了
   * `setPayloadMode(...)`（`disableEncryption` 置 `plain`、`confirmReEncryption` 置 `e2ee`），
   * 所以"本地刚改完"不需要再去问一次服务端 —— 那只是把同一个答案重拉一遍。
   *
   * 代价是这条 effect 以前**跟着每一次动作重跑**：`run()` 每成功一次就 `setRevision(+1)`，
   * 于是建钥匙 / 确认 / 锁定 / 解锁 / 轮换口令这五步会各多打一次 `GET /api/sync/payload-mode`。
   * 真浏览器 e2e 把它抓了出来（`e2e/tests/vault-settings.spec.ts` 的 fixture 是**故意严格**的：
   * 每条没登记的请求都记一条 `unexpected`），一次流程里记到了 15 条。
   * 那不是"夹具太严"，是本该一次就够的读被拉成了随动作线性增长的序列。
   */
  useEffect(() => {
    let cancelled = false;
    if (sync.baseUrl.trim() === '' || sync.token === undefined) return undefined;
    let confirmed = true;
    void readRemotePayloadMode({
      baseUrl: sync.baseUrl, token: sync.token, onUnavailable: () => { confirmed = false; },
    })
      .then((mode) => {
        if (cancelled) return;
        setPayloadMode(mode);
        if (confirmed) useSyncStore.setState({ payloadMode: mode, payloadModeLoaded: true });
      })
      .catch(() => { /* fail-closed 已在读取层处理 */ })
      .finally(() => { if (!cancelled) setModeKnown(true); });
    return () => { cancelled = true; };
  }, [sync.baseUrl, sync.token]);

  useEffect(() => {
    let cancelled = false;
    if (payloadMode !== 'e2ee') { setPackageChecked(true); return undefined; }
    if (session === undefined) { setPackageChecked(false); return undefined; }
    if (session.keyPackage !== undefined) { setPackageChecked(true); return undefined; }
    const target = session === undefined || sync.baseUrl === '' || sync.token === undefined
      ? undefined
      : getWebVaultRemote(sync.baseUrl, async () => sync.token);
    if (target === undefined) { setPackageChecked(true); return undefined; }
    setPackageChecked(false);
    void session.refreshFromRemote(target)
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setPackageChecked(true); });
    return () => { cancelled = true; };
  }, [payloadMode, revision, session, sync.baseUrl, sync.token]);

  const disableEncryption = async (): Promise<void> => {
    if (sync.baseUrl.trim() === '' || sync.token === undefined) {
      setError('web.sync.vault.errorMismatch');
      return;
    }
    setEncryptionBusy(true);
    setEncryptionProgress(undefined);
    try {
      const current = await getWebVaultSession(sync.accountId ?? '', sync.baseUrl, async () => sync.token);
      const cipher = await current.getPayloadCipher();
      const keyPackage = current.keyPackage;
      if (cipher === undefined || keyPackage === undefined) {
        setError('web.sync.vault.errorMismatch');
        return;
      }
      const remoteOptions = { baseUrl: sync.baseUrl, getToken: async () => sync.token };
      await disableVaultPayloadEncryption({
        inventory: createVaultMigrationInventorySource(remoteOptions),
        remote: createVaultKeyMigrationRemote(remoteOptions),
        expectedKeyVersion: keyPackage.keyVersion,
        requestId: `turnoff_${String(Date.now())}_${Math.random().toString(36).slice(2, 10)}`,
        decrypt: async (ciphertext, operation) => cipher.decrypt(ciphertext, {
          id: operation.id,
          clientId: operation.clientId,
          actionType: operation.actionType,
          opType: operation.opType,
          entityType: operation.entityType,
          ...(operation.entityId === undefined ? {} : { entityId: operation.entityId }),
          ...(operation.entityIds === undefined ? {} : { entityIds: operation.entityIds }),
          timestamp: operation.timestamp,
          schemaVersion: operation.schemaVersion,
        }),
        onProgress: setEncryptionProgress,
      });
      // 服务端已经翻成明文：本地这把 key 从此没有对应的包，清掉并翻模式。
      lockWebVaultSession();
      setPayloadMode('plain');
      useSyncStore.setState({ payloadMode: 'plain', payloadModeLoaded: true });
      setRevision((value) => value + 1);
    } finally {
      setEncryptionBusy(false);
      setEncryptionProgress(undefined);
    }
  };

  // 开启方向第一段产出的 pending（含一次性恢复码）必须留到第二段用，但它不落盘。
  const pendingReEncryption = useRef<Awaited<ReturnType<Awaited<ReturnType<typeof getWebVaultSession>>['beginCreation']>> | undefined>(undefined);

  const beginReEncryption = async (passphrase: string): Promise<{ recoveryCode: string }> => {
    const current = await getWebVaultSession(sync.accountId ?? '', sync.baseUrl, async () => sync.token);
    const pending = await current.beginCreation(passphrase);
    pendingReEncryption.current = pending;
    return { recoveryCode: pending.recoveryCode };
  };

  const confirmReEncryption = async (enteredRecoveryCode: string): Promise<void> => {
    const pending = pendingReEncryption.current;
    if (pending === undefined) throw new Error('No pending re-encryption');
    if (sync.baseUrl.trim() === '' || sync.token === undefined) throw new Error('Sync credentials unavailable');
    const current = await getWebVaultSession(sync.accountId ?? '', sync.baseUrl, async () => sync.token);
    const remoteOptions = { baseUrl: sync.baseUrl, getToken: async () => sync.token as string };
    setEncryptionBusy(true);
    try {
      await current.confirmAndMigrateReEncryption(pending, enteredRecoveryCode, async (input) => {
        const cipher = createVaultPayloadCipher({ current: { keyVersion: 1, rootKey: input.targetRootKey } });
        await enableVaultPayloadEncryption({
          inventory: createVaultMigrationInventorySource(remoteOptions),
          remote: createVaultKeyMigrationRemote(remoteOptions),
          package: input.targetPackage,
          requestId: `turnon_${String(Date.now())}_${Math.random().toString(36).slice(2, 10)}`,
          encrypt: async (plaintext, operation) => cipher.encrypt(plaintext, {
            id: operation.id,
            clientId: operation.clientId,
            actionType: operation.actionType,
            opType: operation.opType,
            entityType: operation.entityType,
            ...(operation.entityId === undefined ? {} : { entityId: operation.entityId }),
            ...(operation.entityIds === undefined ? {} : { entityIds: operation.entityIds }),
            timestamp: operation.timestamp,
            schemaVersion: operation.schemaVersion,
          }),
          onProgress: setEncryptionProgress,
        });
        return { keyVersion: 1, payloadKeyVersion: 1 };
      });
      pendingReEncryption.current = undefined;
      setPayloadMode('e2ee');
      useSyncStore.setState({ payloadMode: 'e2ee', payloadModeLoaded: true });
      setRevision((value) => value + 1);
    } finally {
      setEncryptionBusy(false);
      setEncryptionProgress(undefined);
    }
  };

  const remote = session === undefined || sync.baseUrl === '' || sync.token === undefined
    ? undefined
    : getWebVaultRemote(sync.baseUrl, async () => sync.token);
  const hasPackage = session?.keyPackage !== undefined;
  const unlocked = session?.state === 'unlocked';
  // `revision` is intentionally read here: session state is a live getter.
  void revision;

  return (
    <section
      aria-labelledby="vault-settings-title"
      data-testid="vault-settings"
      className="ht-settings ht-settings__vault"
    >

      {!modeKnown ? (
        <p className="ht-settings__hint" role="status" data-testid="encryption-mode-loading">
          {t('web.sync.vault.packageLoading')}
        </p>
      ) : null}

      {modeKnown ? <EncryptionModeSection
        mode={payloadMode}
        busy={encryptionBusy}
        {...(encryptionProgress === undefined ? {} : { progress: encryptionProgress })}
        onDisable={disableEncryption}
        enable={{ begin: beginReEncryption, confirm: confirmReEncryption }}
        keyPlacement={{
          value: keyPlacement,
          onChange: (next) => {
            writeVaultKeyPlacement(next);
            setKeyPlacement(next);
            // 切到"每次都要输"立刻把已记住的那份清掉，不留到下次刷新才生效。
            if (next === 'ask') lockWebVaultSession();
          },
        }}
      /> : null}
      <h3 id="vault-settings-title" className="ht-settings__h3 ht-type-row-title">
        {t('web.sync.vault.title')}
        <SettingsInfoTip
          testId="tip-vault"
          label={t('web.sync.vault.title')}
          text={t('web.sync.vault.description')}
        />
      </h3>

      {loading ? <p data-testid="vault-loading">{t('web.sync.vault.busy')}</p> : null}
      {sync.accountId === undefined || sync.accountId === '' ? (
        <SettingsNotice
          title={t('web.sync.vault.accountRequired')}
          tone="info"
          testId="vault-account-required"
        />
      ) : null}
      {error !== undefined ? (
        <SettingsNotice
          title={t(error as never)}
          tone="danger"
          live
          testId="vault-error"
        />
      ) : null}
      {deviceNotice !== undefined ? (
        <SettingsNotice
          title={t(deviceNotice as never)}
          tone={deviceNotice === 'web.sync.devices.revocationUncertain' ? 'warning' : 'success'}
          live
          testId="vault-device-notice"
        />
      ) : null}

      {pendingRevoke !== undefined ? (
        <DangerConfirmDialog
          testId="vault-revoke-confirm"
          labelledBy="vault-revoke-confirm-title"
          modalCommitment={deviceRevocationUsesModalCommitment()}
          cancelLabel={t('web.sync.devices.revokeConfirm.cancel')}
          // 🔴 主按钮复述动词与对象（「撤销这台设备」），不是原生框那句"确定继续吗？"。
          confirmLabel={t('web.sync.devices.revokeConfirm.submit')}
          onCancel={() => setPendingRevoke(undefined)}
          onConfirm={runRevoke}
        >
          <h2 id="vault-revoke-confirm-title">{t('web.sync.devices.revokeConfirm.title')}</h2>
          {/* 危险确认的正文必须常显（撤销后所有设备都要重新登录）—— 这是披露，不是设置页的解释段。 */}
          <p className="ht-settings__hint" data-settings-disclosure>
            {t('web.sync.devices.revokeConfirm.body')}
          </p>
        </DangerConfirmDialog>
      ) : null}

      {sync.accountId !== undefined && sync.accountId !== '' && sync.baseUrl !== '' && sync.token !== undefined ? (
        <div data-testid="vault-devices" className="ht-settings__section">
          <strong>{t('web.sync.devices.title')}</strong>
          <SettingsInfoTip
        testId="tip-vault-devices"
        label={t('web.sync.devices.title')}
        text={t('web.sync.devices.description')}
      />
          {devicesLoading ? <p className="ht-settings__hint" role="status">{t('web.sync.devices.loading')}</p> : null}
          {/* 🔴 失败回执必须有名有姓地**留在屏幕上**（`live` ⇒ `role="alert"`、无计时器）：
              撤销失败意味着"这台设备可能还能同步"，回执一旦自己飘走，用户会以为已经撤了。
              `testId` 是验收钉这一格用的（`e2e/tests/vault-settings.spec.ts`）。 */}
          {deviceError !== undefined ? <SettingsNotice title={t(deviceError as never)} tone="danger" live testId="vault-device-error" /> : null}
          {!devicesLoading && deviceError === undefined && devices.length === 0 ? (
            <p className="ht-settings__hint" role="status">{t('web.sync.devices.empty')}</p>
          ) : null}
          {devices.length > 0 ? (
            <ul>
              {devices.map((device) => (
                <li key={device.clientId}>
                  <span>{device.clientId} · {t('web.sync.devices.lastSeen', { date: new Date(device.lastSeenAt).toLocaleString() })}</span>
                  <Button
                    tone="ghost"
                    data-testid={`vault-device-revoke-${device.clientId}`}
                    disabled={deviceBusy !== undefined}
                    onClick={() => revokeDevice(device.clientId)}
                  >
                    {deviceBusy === device.clientId ? t('web.sync.devices.revoking') : t('web.sync.devices.revoke')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/*
        🔴 ADR-0080：明文模式（readable）下**不许**走这条路。
        这里只 `beginCreation` + 发布包、**不迁移载荷**，而服务端在"历史非空 + 新建包"
        时会把世代留成 null —— 结果是"有包、但云上还是明文"，用户却以为加密开了。
        明文 → 加密必须走整库重加密那条入口（`encryption-mode-section` 的 enable）。
      */}
      {!loading && session !== undefined && !hasPackage && !packageChecked && pending === undefined && payloadMode === 'e2ee' ? (
        <p className="ht-settings__hint" role="status" data-testid="vault-package-loading">
          {t('web.sync.vault.packageLoading')}
        </p>
      ) : null}

      {!loading && session !== undefined && !hasPackage && packageChecked && pending === undefined && payloadMode === 'e2ee' ? (
        <div data-testid="vault-create-form" className="ht-settings__section">
          <strong>{t('web.sync.vault.createTitle')}</strong>
          <FormField id="vault-create-passphrase" label={t('web.sync.vault.passphrase')}>
            {(field) => (
              <input
                {...field}
                data-testid="vault-create-passphrase"
                type="password"
                autoComplete="new-password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
              />
            )}
          </FormField>
          <div className="ht-settings__actions">
            <Button
              tone="primary"
              data-testid="vault-create"
              disabled={busy || passphrase.length === 0}
              onClick={() => void run(async () => {
                const next = await session.beginCreation(passphrase);
                setPending(next);
                setPendingAction('create');
                setPendingCode('');
              })}
            >
              {t('web.sync.vault.create')}
            </Button>
          </div>
        </div>
      ) : null}

      {!loading && session !== undefined && hasPackage && !unlocked && pending === undefined ? (
        <div data-testid="vault-unlock-form" className="ht-settings__section">
          <strong>{t('web.sync.vault.unlockTitle')}</strong>
          <FormField id="vault-passphrase" label={t('web.sync.vault.passphrase')}>
            {(field) => (
              <input
                {...field}
                data-testid="vault-passphrase"
                type="password"
                autoComplete="current-password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
              />
            )}
          </FormField>
          <div className="ht-settings__actions">
            <Button tone="primary" data-testid="vault-unlock" disabled={busy || passphrase.length === 0} onClick={() => void run(async () => {
              await session.unlockWithPassphrase(passphrase);
              await rememberCurrentWebVaultRoot();
              const restored = session.getPendingRootRotation();
              if (restored !== undefined) {
                setPending(restored);
                setPendingAction('rotate');
              }
            })}>
              {t('web.sync.vault.unlock')}
            </Button>
          </div>
          <FormField id="vault-recovery-code" label={t('web.sync.vault.recoveryCode')}>
            {(field) => (
              <input {...field} data-testid="vault-recovery-code" type="text" autoComplete="off" value={recoveryCode} onChange={(event) => setRecoveryCode(event.target.value)} />
            )}
          </FormField>
          <Button tone="ghost" data-testid="vault-unlock-recovery" disabled={busy || recoveryCode.length === 0} onClick={() => void run(async () => {
            await session.unlockWithRecoveryCode(recoveryCode);
            await rememberCurrentWebVaultRoot();
            const restored = session.getPendingRootRotation();
            if (restored !== undefined) {
              setPending(restored);
              setPendingAction('rotate');
            }
          }, 'web.sync.vault.errorMismatch')}>
            {t('web.sync.vault.unlockRecovery')}
          </Button>
        </div>
      ) : null}

      {pending !== undefined ? (
        <div data-testid="vault-pending" className="ht-settings__section">
          <strong>{t('web.sync.vault.recoveryLabel')}</strong>
          {pending.recoveryCode !== '' ? (
            <code data-testid="vault-recovery-display" className="ht-settings__vault-code">{pending.recoveryCode}</code>
          ) : (
            <p data-testid="vault-recovery-resume" className="ht-settings__hint" role="status">{t('web.sync.vault.recoveryResume')}</p>
          )}
          <SettingsInfoTip
            testId="tip-vault-recovery"
            label={t('web.sync.vault.recoveryCode')}
            text={t('web.sync.vault.recoveryHint')}
          />
          <FormField id="vault-recovery-confirm" label={t('web.sync.vault.recoveryConfirm')}>
            {(field) => (
              <input {...field} data-testid="vault-recovery-confirm" type="text" autoComplete="off" value={pendingCode} onChange={(event) => setPendingCode(event.target.value)} />
            )}
          </FormField>
          <div className="ht-settings__actions">
            <Button
              tone="primary"
              data-testid="vault-publish"
              disabled={busy || pendingCode.length === 0 || remote === undefined}
              onClick={() => void run(async () => {
                if (pendingAction === 'rotate') {
                  await confirmWebVaultRootRotation(session!, pending, pendingCode, {
                    baseUrl: sync.baseUrl,
                    token: sync.token!,
                    authTransport: sync.authTransport,
                    ...(legacyPassphrase !== '' ? { password: legacyPassphrase } : {}),
                    onProgress: (progress) => setMigrationProgress({ completed: progress.completed, total: progress.total }),
                  });
                  if (sync.accountId !== undefined && sync.accountId !== '') {
                    clearDeviceRevocationGuidance(sync.accountId, sync.baseUrl);
                    setDeviceNotice(undefined);
                  }
                } else {
                  await session!.confirmAndPublish(pending, pendingCode, remote);
                }
                setPending(undefined);
                setPendingAction(undefined);
                setMigrationProgress(undefined);
                setPassphrase('');
                setNewPassphrase('');
                setLegacyPassphrase('');
                setPendingCode('');
              })}
            >
              {t('web.sync.vault.confirm')}
            </Button>
            <Button tone="ghost" data-testid="vault-cancel-pending" disabled={busy} onClick={() => void run(async () => {
              if (pendingAction === 'rotate' && session !== undefined && sync.token !== undefined) {
                await cancelWebVaultRootRotation(session, { baseUrl: sync.baseUrl, token: sync.token, authTransport: sync.authTransport });
              }
              setPending(undefined);
              setPendingAction(undefined);
              setMigrationProgress(undefined);
              setLegacyPassphrase('');
            })}>
              {t('web.sync.vault.cancel')}
            </Button>
          </div>
          {pendingAction === 'change' ? (
            <p className="ht-settings__hint" role="status">{t('web.sync.vault.changeTitle')}</p>
          ) : null}
          {pendingAction === 'rotate' ? (
            <>
              <p className="ht-settings__hint" role="status">{t('web.sync.vault.rootRotationHint')}</p>
              <FormField id="vault-legacy-passphrase" label={t('web.sync.vault.legacyPassphrase')}>
                {(field) => (
                  <input
                    {...field}
                    data-testid="vault-legacy-passphrase"
                    type="password"
                    autoComplete="off"
                    value={legacyPassphrase}
                    onChange={(event) => setLegacyPassphrase(event.target.value)}
                  />
                )}
              </FormField>
            </>
          ) : null}
          {migrationProgress !== undefined ? (
            <p className="ht-settings__hint" role="status" data-testid="vault-migration-progress">{t('web.sync.vault.rootRotationProgress', migrationProgress)}</p>
          ) : null}
        </div>
      ) : null}

      {!loading && session !== undefined && unlocked && pending === undefined ? (
        <div data-testid="vault-unlocked" className="ht-settings__section">
          <p className="ht-settings__hint" role="status" data-testid={session.requiresRecoveryRotation ? 'vault-recovery-rotation' : 'vault-ready'}>
            {session.requiresRecoveryRotation ? t('web.sync.vault.recoveryRotationRequired') : t('web.sync.vault.ready')}
          </p>
          <div className="ht-settings__actions">
            <Button tone="ghost" data-testid="vault-lock" onClick={() => { lockWebVaultSession(); setRevision((value) => value + 1); }}>
              {t('web.sync.vault.lock')}
            </Button>
          </div>
          <FormField id="vault-new-passphrase" label={t('web.sync.vault.newPassphrase')}>
            {(field) => (
              <input {...field} data-testid="vault-new-passphrase" type="password" autoComplete="new-password" value={newPassphrase} onChange={(event) => setNewPassphrase(event.target.value)} />
            )}
          </FormField>
          <Button tone="ghost" data-testid="vault-change-passphrase" disabled={busy || newPassphrase.length === 0} onClick={() => void run(async () => {
            const next = await session.beginPassphraseChange(newPassphrase);
            setPending(next);
            setPendingAction('change');
            setPendingCode('');
          })}>
            {t('web.sync.vault.change')}
          </Button>
          <Button tone="ghost" data-testid="vault-rotate-root" disabled={busy || newPassphrase.length === 0 || remote === undefined} onClick={() => void run(async () => {
            const next = await session.beginRootRotation(newPassphrase);
            setPending(next);
            setPendingAction('rotate');
            setPendingCode('');
          })}>
            {t('web.sync.vault.rotateRoot')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
