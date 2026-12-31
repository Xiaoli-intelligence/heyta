/**
 * 设置页的「注销账号」（批次 E3）
 * ================================
 *
 * 服务端早就有 `DELETE /api/account`（级联硬删），E2 也把"收到注销信号就清本机"
 * 那条反应装好了 —— 但在补上这个面板之前，**整个仓库没有任何调用点**：
 * "自助注销"在界面上是一句空话，用户唯一的出口是求运营者删号，
 * 而那既不是 GDPR 意义上"可行使的删除权"，也满足不了苹果 5.1.1(v)。
 *
 * ## 分层（AGENTS.md §3.5）
 *
 * 这里没有一行协议知识：
 *   - 端点 / 令牌怎么带 / 失败归类 → `@heyta/app-host` 的 `hosted-auth.ts`；
 *   - "服务端没删成就不许清本机"这条**顺序** → `@heyta/app-host` 的 `account-closure.ts`；
 *   - 清哪些东西 → `apps/web/src/lib/local-data-destruction.ts`（宿主自己的那几类存储）。
 * 本文件只做两件事：渲染，和收集那一个必须打的勾。
 *
 * ## 🔴 三处形状是判据，不是审美
 *
 *   1. **未登录不画。** 没有令牌就没有"哪个账号"可注销；画一个必然失败的按钮
 *      比不画更糟（与 `WidgetPushPanel` 同一立场：能力不在就不出现）。
 *   2. **两段式，中间那个勾是必需项。** 注销不可逆，而且它现在会连带清掉
 *      **这台设备上还没同步出去的数据** —— 那部分从没进过服务端，删了就真没了，
 *      云端备份救不回来。所以句子必须明说，勾必须打。
 *      没做"输入邮箱确认"那一档：它拦不住真心想删的人，却会把"我没读懂"
 *      变成一次打字错误，而这里需要的恰恰是读懂。
 *   3. **四种结局各有各的句子。** "账号没了没有"与"本机干净了没有"是两件事，
 *      压成一句"已完成"会在 `closed-erase-partial` 那次同时朝两个方向说谎。
 *
 * ⚠️ 成功后不把界面上的凭据"就地抹掉"：令牌留在内存里直到刷新，而它下一次同步
 * 会拿回 401/410 `ACCOUNT_CLOSED` —— 那条路正是 E2 已经验过的被动销毁通道。
 * 这里给用户的是明确的一句结果，不靠那个回声。
 */

import { useEffect, useState } from 'react';
import { ProfileRow } from './profile-v1/ProfileRow.js';

import { closeAccountAndEraseLocal } from '@heyta/app-host';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n';
import { accountClosureMessageKey } from '@heyta/ui';
import { AlertTriangle, ChevronRight } from 'lucide-react';

import { hasEngine, requireEngine } from '../../lib/oplog.js';
import { useAuthStore } from '../auth/store.js';
import { useSyncStore } from '../sync/store.js';
import { SettingsAccountGate } from './SettingsAccountGate.js';
import { Button } from '../../components/hta/index.js';

/**
 * 结局 → 词条这件事**不在本文件里**。
 *
 * 🔴 路由表住在 `@heyta/ui` 的 `accountClosureMessageKey`（与 `authFailureMessageKey`
 * 同一立场：封闭集合在 app-host，句子在 i18n，中间那张表只能有一份）。
 * 这里原先自己写过一张 `Partial<Record<HostedAuthFailureReason, MessageKey>>` ——
 * 那张表的每一条在移动壳里都要再答一遍"这句该说什么"，而漂掉的一侧通常话说得更满。
 * 覆盖关系现在钉在 `packages/ui/tests/account-closure-model.spec.ts`。
 */
export function CloseAccountPanel(): React.JSX.Element | null {
  const { t } = useI18n();
  const baseUrl = useSyncStore((s) => s.baseUrl);
  const token = useSyncStore((s) => s.token);

  const [expanded, setExpanded] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 两段式：第一段只到"我确定要删"，第二段才发请求。 */
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<{ sentence: MessageKey; disposition: string } | null>(null);

  const signedIn = typeof token === 'string' && token !== '';

  /**
   * 🔴 那句「还有 N 条没同步出去」里的 **N 是现量**，不是修辞。
   *
   * 走的是 app-host 已有的计数端口（`pendingUploadCount()` 底下那枚
   * `engine.countPendingUpload()`，与移动端 `AccountClosureScreen` 同一条通道），
   * **不是** `getPendingUpload().length` —— 后者为了显示一个数字会把整条队列
   * 连密文正文一起物化进内存（`packages/app-host/src/host.ts` 的注释钉着这件事）。
   *
   * 三种"读不到"（引擎没就绪 / 取数抛错 / 还没回来）一律写成 `undefined` = **整句不进树**：
   * 显示 0 会让人敢按下（那句的相反承诺），显示"未知"会被读成"那就是没有"。
   */
  const [pending, setPending] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    const read = async (): Promise<void> => {
      try {
        if (!hasEngine()) {
          if (alive) setPending(undefined);
          return;
        }
        const count = await requireEngine().countPendingUpload();
        if (alive) setPending(count);
      } catch (error: unknown) {
        console.warn('[account-closure] 读未上传条数失败', error);
        if (alive) setPending(undefined);
      }
    };
    void read();
    return () => {
      alive = false;
    };
  }, [signedIn]);

  const submit = async (): Promise<void> => {
    // in-flight guard（不只靠 disabled）：忙的时候重复点击直接忽略。
    if (busy || !acknowledged || typeof token !== 'string') return;
    setBusy(true);
    setDone(null);
    try {
      const result = await closeAccountAndEraseLocal({ baseUrl }, token);
      setDone({ sentence: accountClosureMessageKey(result), disposition: result.disposition });
      if (result.disposition !== 'not-closed') useAuthStore.getState().reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ht-settings" data-testid="close-account-panel">
      {!signedIn ? (
        <SettingsAccountGate
          messageKey="common.accountClosure.needLogin"
          testId="close-account-needs-sign-in"
        />
      ) : (
        <ProfileRow label={t('common.accountClosure.title')} triggerId="account-closure-edit"
          icon={<ChevronRight size={ICON_SIZE.sm} />} expanded={expanded} busy={busy}
          onActivate={() => setExpanded(true)} onClose={() => {
            setAcknowledged(false);
            setConfirming(false);
            setExpanded(false);
          }}>
          <div className="ht-settings__danger-card">
          <p className="ht-profile-condition" data-settings-disclosure>
            {t('common.accountClosure.lead')} {t('common.accountClosure.exportHint')}
          </p>
          {pending !== undefined && pending > 0 ? (
            <p className="ht-settings__danger" role="alert" data-testid="close-account-pending">
              <AlertTriangle size={ICON_SIZE.xs} aria-hidden="true" />
              {t('common.accountClosure.pending', { count: pending })}
            </p>
          ) : null}

          {/*
            🔴 这一格**不是**"标签在左 / 控件在右"的那一行（`__row` 那一档是两列网格，
            第一列 `minmax(5rem, 8rem)`）。2026-11-04 暗色看图腿量到：把确认用的复选框套进那一档，
            复选框被画在**标签列**里、盒子被撑到那一列的宽度，
            而它要确认的那句话落在第二列 —— 控件与它的标签隔了一整列宽。
            确认框与正文是**同一个控件**，走浏览器默认的 inline 流即可（与「自动收集」那一屏的
            多选框同一写法）。行的上下留白由这张 danger 卡自己给。
            这一条现在由 `e2e/tests/account-email-change-and-sessions.spec.ts` 的暗色看图腿钉住
            （复选框右缘与正文左缘的距离 ≤16px；改回两列网格会立刻红）。
          */}
          <label className="ht-settings__item-label" htmlFor="close-account-ack">
            <input
              id="close-account-ack"
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => {
                setAcknowledged(e.target.checked);
                setConfirming(false);
                setDone(null);
              }}
            />
            {t('common.accountClosure.confirmLocal')}
          </label>

          {acknowledged && !confirming ? (
            <div className="ht-settings__actions">
              <Button
                tone="secondary"
                data-testid="close-account-open"
                onClick={() => {
                  setConfirming(true);
                }}
              >
                {t('common.accountClosure.action')}
              </Button>
            </div>
          ) : null}

          {confirming ? (
            <div className="ht-settings__actions">
              <Button
                tone="danger"
                data-testid="close-account-confirm"
                disabled={busy}
                onClick={() => void submit()}
              >
                {busy ? t('common.accountClosure.busy') : t('common.accountClosure.action')}
              </Button>
            </div>
          ) : null}

          <div aria-live="polite" data-testid="close-account-live">
            {done ? (
              <p
                className="ht-settings__danger"
                role={done.disposition === 'not-closed' ? 'alert' : 'status'}
                data-testid="close-account-result"
                data-disposition={done.disposition}
              >
                <AlertTriangle size={ICON_SIZE.sm} aria-hidden="true" /> {t(done.sentence)}
              </p>
            ) : null}
          </div>
          </div>
        </ProfileRow>
      )}
    </div>
  );
}
