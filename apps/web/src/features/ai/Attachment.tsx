/**
 * 助手输入框里的「附件」—— 图片 + 文本文件，统一成一条 **chip 带**
 * ================================================================
 *
 * ## 它代替了谁
 *
 * 2026-11 之前这里叫 `ImageAttach`，只收图片。随之而来的两个洞：
 *   1. 只收 `image/*` ⇒ 粘贴/选择 `.md` `.txt` `.csv` `.pdf` 时**静默无反应**；
 *   2. 图片解码优先用 `createImageBitmap` 且**不退回 `<img>`** ⇒ 合法图也会被
 *      报「这张图打不开（可能是坏文件）」（根因与修法见 `image-encode.ts` 的 `decode`）。
 *
 * 图片显示缩略图，文本文件显示文件名，内容截断时才附加提示。
 *
 * ## 🔴 为什么粘贴要监听 `document`
 *
 * 真实动作是"在别的窗口截个图/复制个文件 → 切回来 → ⌘V"，而**焦点可能在输入框里**，
 * 那个输入框由共享 composer 渲染，本组件碰不到它的 `onPaste`。于是挂一个文档级监听，
 * 但必须准确判断"这次粘贴是冲我来的"：判据是 `activeElement` 落在 `pasteScope` 之内。
 * 没有这个判据的版本会在搜索框里粘贴时吃掉用户的图/文件。
 *
 * ## 剪贴板里同时有文字和文件
 *
 * 取到文件才 `preventDefault()`（否则会往输入框里粘一串无意义的内存地址）；
 * 只有文字时让它照常落进输入框。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { IMAGE_BUDGET } from '@heyta/ai';
import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n';
import { Plus, X } from 'lucide-react';

import {
  encodeImageForEgress,
  filesFromClipboard,
  isSupportedImageFile,
  type ImageFileError,
} from './image-encode.js';
import {
  attachmentDisplayName,
  isTextLikeFile,
  nextAttachmentId,
  parseTextFile,
  MAX_TEXT_ATTACHMENTS,
  type Attachment,
  type AttachmentFileError,
  type ImageAttachment,
} from './attachments.js';
import { originalImages } from './screen-reader.js';
import { FileKindIcon } from './FileKindIcon.js';
import { Button } from '../../components/hta/index.js';
import './image-attach.css';

export interface AttachmentProps {
  readonly attachments: readonly Attachment[];
  readonly onChange: (next: readonly Attachment[]) => void;
  /** AI 面板正在发送时冻住入口，避免"发到一半又换了一张/一个文件"。 */
  readonly disabled?: boolean;
  /** 粘贴归属判据的选择器（对话根 `[data-heyta-chat-root]` / 捕获根）。 */
  readonly pasteScope?: string;
  /** 测试前缀；捕获与对话用不同前缀，避免两处同时挂载时选择器撞车。 */
  readonly testIdPrefix?: string;
}

/** 界面上要显示的一句错误：文案键 + 变量。在 set 时就定好，渲染只翻译。 */
interface AttachError {
  readonly key: MessageKey;
  readonly params?: { readonly [name: string]: string | number };
}

/** 文件选择框接受的类型：光栅图 + 常见文本文件。二进制文档不收（见 attachments.ts 文件头）。 */
const ACCEPT_TYPES = [
  ...IMAGE_BUDGET.mediaTypes,
  'text/plain',
  'text/markdown',
  'text/csv',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.log',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
].join(',');

/** 一次失败原因 → 一句人话（每类各一句，不合并）。 */
function imageErrorText(error: ImageFileError): AttachError {
  switch (error) {
    case 'bad-type':
      return { key: 'web.ai.attach.badType' };
    case 'too-big':
      return { key: 'web.ai.attach.tooBig' };
    case 'undecodable':
      return { key: 'web.ai.attach.undecodable' };
  }
}

function textErrorText(error: AttachmentFileError): AttachError {
  switch (error) {
    case 'read-failed':
      return { key: 'web.ai.attach.readFailed' };
    case 'empty':
      return { key: 'web.ai.attach.empty' };
    case 'unsupported-type':
      return { key: 'web.ai.attach.unsupportedType' };
  }
}

/**
 * 附件能力的**一次性装配**：`picker` 进输入框内部左下角，`strip` 落在字段上方。
 *
 * 拆成两半是因为两半必须共享同一份 `busy` / `error` / 上限判断 ——
 * 写两个组件就会各自持有一份状态，而"超上限"恰恰发生在"一个都没收下"的时候。
 */
export function useAttachment({
  attachments,
  onChange,
  disabled = false,
  pasteScope = '[data-heyta-chat-root]',
  testIdPrefix = 'chat-attach',
}: AttachmentProps): {
  readonly picker: React.JSX.Element;
  readonly strip: React.JSX.Element | null;
} {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AttachError | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  /**
   * 当前附件的最新快照。
   *
   * 🔴 用它而不是闭包里的 `attachments`：`accept` 会连续处理一批文件（拖入多个、
   * 或连续几次粘贴），每次 `onChange` 是异步 state 更新；若每次都读**闭包**里的
   * `attachments`，同一拍内第二次就基于旧值覆盖第一次，前面的附件会被吃掉。
   * ref 每渲染一次同步到最新值，于是 `accept` 可以不再依赖 `attachments`、保持稳定。
   */
  const latestAttachments = useRef(attachments);
  latestAttachments.current = attachments;

  /**
   * 收下一批文件，按类型分流：图片→压到预算内；文本→读成文本；其他→如实拒绝。
   *
   * ⚠️ 上限在**这里**判（而不是只信出境层）：出境层抛错时请求已经构造到一半，
   * 而这里能在用户放手的瞬间就说"最多几张"。图片上限与出境层同一个 `IMAGE_BUDGET`。
   */
  const accept = useCallback(
    async (files: readonly File[]): Promise<void> => {
      if (files.length === 0) return;
      setError(undefined);

      const current = latestAttachments.current;
      let imageCount = current.filter((item) => item.kind === 'image').length;
      let textCount = current.filter((item) => item.kind === 'text').length;
      const accepted: Attachment[] = [];

      setBusy(true);
      try {
        for (const file of files) {
          if (isSupportedImageFile(file)) {
            if (imageCount >= IMAGE_BUDGET.maxImagesPerRequest) {
              setError({ key: 'web.ai.attach.tooMany', params: { max: IMAGE_BUDGET.maxImagesPerRequest } });
              break;
            }
            const result = await encodeImageForEgress(file);
            if (!result.ok) {
              setError(imageErrorText(result.error));
              break;
            }
            const attachment: ImageAttachment = {
              kind: 'image',
              id: nextAttachmentId(),
              name: attachmentDisplayName(file, t('web.ai.attach.imageName')),
              ...result.image,
            };
            originalImages.set(attachment, file);
            accepted.push(attachment);
            imageCount += 1;
            continue;
          }

          if (isTextLikeFile(file)) {
            if (textCount >= MAX_TEXT_ATTACHMENTS) {
              setError({ key: 'web.ai.attach.tooMany', params: { max: MAX_TEXT_ATTACHMENTS } });
              break;
            }
            const result = await parseTextFile(file);
            if (!result.ok) {
              setError(textErrorText(result.error));
              break;
            }
            accepted.push(result.attachment);
            textCount += 1;
            continue;
          }

          // 既不是可用的图片、也不是文本：如实说"这个类型还不支持"。
          setError({ key: 'web.ai.attach.unsupportedType' });
          break;
        }

        if (accepted.length > 0) {
          // 🔴 同步更新 ref 再回调：同一拍内连续的 accept（连发粘贴 / 一次拖入多个）
          // 会在这个 await 之间触发，若只靠 re-render 同步 ref，第二个仍会读到旧值。
          const next = [...latestAttachments.current, ...accepted];
          latestAttachments.current = next;
          onChange(next);
        }
      } finally {
        setBusy(false);
        // 允许再次选同一个文件（否则 input 的 value 不变，onChange 不再触发）
        if (inputRef.current !== null) inputRef.current.value = '';
      }
    },
    [onChange, t],
  );

  useEffect(() => {
    if (disabled) return;
    function onPaste(event: ClipboardEvent): void {
      const active = document.activeElement;
      const inScope = active !== null && active.closest(pasteScope) !== null;
      if (!inScope) return;
      const files = filesFromClipboard(event.clipboardData);
      if (files.length === 0) return;
      // 真的收到了文件才拦 —— 只有文字时让粘贴照常落进输入框。
      event.preventDefault();
      void accept(files);
    }
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [accept, disabled, pasteScope]);

  /** 体积文案：复用附件体积那几条键（KB / MB —— 单位符号不需要翻译）。 */
  const picker = (
    <span className="ht-attach__picker" data-testid={testIdPrefix}>
      {/*
        🔴 **一枚纯图标，没有自己的框**（2026-11-02 产品负责人原话记在 `image-attach.css`）：
        它住在输入框**内部**左下角，"输入框是唯一的框"。
      */}
      <button
        type="button"
        className="ht-attach__pick"
        data-testid={`${testIdPrefix}-pick`}
        aria-label={busy ? t('web.ai.attach.busy') : t('web.ai.attach.label')}
        title={t('web.ai.attach.label')}
        disabled={disabled || busy}
        onClick={() => inputRef.current?.click()}
      >
        <Plus size={ICON_SIZE.md} aria-hidden="true" />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_TYPES}
        multiple
        hidden
        data-testid={`${testIdPrefix}-input`}
        onChange={(event) => {
          void accept(Array.from(event.currentTarget.files ?? []));
        }}
      />
    </span>
  );

  const strip =
    attachments.length === 0 && error === undefined ? null : (
      <div className="ht-attach__below">
        {attachments.length > 0 && (
          <ul className="ht-attach__list" data-testid={`${testIdPrefix}-list`}>
            {attachments.map((attachment, index) => (
              <li
                key={attachment.id}
                className="ht-attach__chip"
                data-testid={`${testIdPrefix}-chip`}
                data-kind={attachment.kind}
              >
                {attachment.kind === 'image' ? (
                  <img
                    className="ht-attach__thumb"
                    alt={attachment.name}
                    title={attachment.name}
                    src={`data:${attachment.mediaType};base64,${attachment.base64}`}
                  />
                ) : (
                  <FileKindIcon name={attachment.name} />
                )}
                {attachment.kind === 'text' && (
                  <span className="ht-attach__body">
                    <span className="ht-attach__name" data-testid={`${testIdPrefix}-name`}>
                      {attachment.name}
                    </span>
                    {attachment.truncated && (
                      <span className="ht-attach__meta" data-testid={`${testIdPrefix}-meta`}>
                        {t('web.ai.attach.truncated')}
                      </span>
                    )}
                  </span>
                )}
                <Button
                  tone="ghost"
                  className="ht-attach__remove"
                  data-testid={`${testIdPrefix}-remove-${String(index)}`}
                  aria-label={t('web.ai.attach.remove', { index: index + 1 })}
                  onClick={() => onChange(attachments.filter((_, i) => i !== index))}
                >
                  <X size={ICON_SIZE.xs} aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        {error !== undefined && (
          <p className="ht-attach__error" role="alert" data-testid={`${testIdPrefix}-error`}>
            {t(error.key, error.params)}
          </p>
        )}
      </div>
    );

  return { picker, strip };
}
