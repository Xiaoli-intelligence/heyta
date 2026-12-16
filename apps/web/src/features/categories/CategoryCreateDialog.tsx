import { useRef, useState } from 'react';
import { Check, ChevronDown, CircleSlash, List, Tag } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { CATEGORY_SLOTS, type CategorySlot } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import { categorySlotColor } from '../../lib/category-colors.js';
import { FormField } from '../../lib/form/FormField.js';
import { CreationDialog } from '../../lib/dialog/CreationDialog.js';
import './category-create-dialog.css';

export type CategoryCreateKind = 'project' | 'tag';

interface CategoryCreateDialogProps {
  open: boolean;
  kind: CategoryCreateKind;
  existingNames: readonly string[];
  supportsColor?: boolean;
  /** 可选的上级「文件夹(=分类)」（仅 project 用）。空数组/不传时不显示选择器。 */
  parentOptions?: readonly { id: string; name: string }[];
  onClose: () => void;
  onCreate: (input: { name: string; color?: CategorySlot; parentId?: string }) => Promise<void>;
}

/**
 * 清单 / 标签共用的新建对话框。
 *
 * 它只拥有交互状态：实体创建仍由宿主传入的 action 完成。颜色只在宿主
 * 明确声明 domain/action 支持时显示，避免给 Tag 画出一个实际无法保存的控件。
 */
export function CategoryCreateDialog(props: CategoryCreateDialogProps): React.JSX.Element | null {
  const { open, ...formProps } = props;
  // 🔴 P6 现量抓出来的缺陷（不是测试竞态）：草稿 state 原本挂在**关掉后仍存活**的这一层，
  //   重开的那一瞬间 DOM 里还是上一份草稿（实测 `value="诊断清单"`、色槽 1 `aria-pressed=true`），
  //   清草稿的 effect 要等这次 commit 之后才跑。于是"刚点开就按 Esc / 点背景"会弹出
  //   「放弃这次的修改？」去问用户**从没输入过**的内容。
  //   根治不是"清得更早"，是**让草稿随开合重新挂载**：这一层只判开合，state 全在内层。
  if (!open) return null;
  return <CategoryDraftForm {...formProps} />;
}

interface CategoryDraftFormProps extends Omit<CategoryCreateDialogProps, 'open'> {}

function CategoryDraftForm({
  kind,
  existingNames,
  supportsColor = false,
  parentOptions,
  onClose,
  onCreate,
}: CategoryDraftFormProps): React.JSX.Element {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState<CategorySlot | undefined>(undefined);
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const Icon = kind === 'project' ? List : Tag;
  const inputLabel = kind === 'project' ? t('web.categories.create.project.name') : t('web.categories.create.tag.name');
  const title = kind === 'project' ? t('web.categories.create.project.title') : t('web.categories.create.tag.title');
  const createLabel = kind === 'project' ? t('web.categories.create.project.submit') : t('web.categories.create.tag.submit');

  const submit = async (): Promise<void> => {
    if (busyRef.current) return;
    const trimmed = name.trim();
    if (trimmed === '') {
      // 词条键名原先叫 `…create.empty` —— `check-empty-state` 按**段**判空态
      // （`(^|\.)empty(\.|$)`），于是这句"没填名字"的表单校验被登记成一处手写空态。
      // 改的是**名字**（它本来就不是空态），不是那条判据。
      setError(t('web.categories.create.nameRequired'));
      inputRef.current?.focus();
      return;
    }
    const duplicate = existingNames.some((item) => item.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase());
    if (duplicate) {
      setError(t('web.categories.create.duplicate', { name: trimmed }));
      inputRef.current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onCreate({
        name: trimmed,
        ...(supportsColor && color !== undefined ? { color } : {}),
        ...(parentId !== '' ? { parentId } : {}),
      });
      onClose();
    } catch {
      setError(t('web.categories.create.failed'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <CreationDialog
      id="category-create"
      overlayClass="ht-category-create-dialog"
      title={title}
      name={name}
      nameRef={inputRef}
      nameLabel={inputLabel}
      nameIcon={<Icon size={ICON_SIZE.sm} color={color ? categorySlotColor(color) : 'currentColor'} />}
      onNameChange={(value) => { setName(value); setError(''); }}
      busy={busy}
      dirty={name.trim() !== '' || color !== undefined || parentId !== ''}
      error={error}
      submitLabel={createLabel}
      onClose={onClose}
      onSubmit={submit}
    >
      {supportsColor ? (
        <fieldset className="ht-category-colors" disabled={busy}>
          <legend>{t('web.categories.create.color')}</legend>
          <div className="ht-category-colors__palette">
            <button type="button" aria-label={t('web.categories.create.colorNone')}
              aria-pressed={color === undefined} onClick={() => setColor(undefined)}>
              <CircleSlash size={ICON_SIZE.md} aria-hidden="true" />
            </button>
            {CATEGORY_SLOTS.map((slot) => (
              <button key={slot} type="button" aria-label={t('web.categories.create.colorSlot', { slot })}
                aria-pressed={color === slot}
                onClick={() => setColor((current) => current === slot ? undefined : slot)}>
                <span className="ht-category-create-dialog__swatch-color"
                  style={{ background: categorySlotColor(slot) }} aria-hidden="true">
                  {color === slot ? <Check size={ICON_SIZE.xs} /> : null}
                </span>
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}
      {parentOptions !== undefined && parentOptions.length > 0 ? (
        <FormField
          id="ht-category-create-parent"
          label={
            kind === 'project'
              ? t('web.categories.create.folder')
              : t('common.organizer.tag.parent.title')
          }
          layout="inline"
        >
          {(field) => (
            <div className="ht-category-parent">
              <select
                {...field}
                data-testid="category-create-parent"
                value={parentId}
                onChange={(event) => {
                  setParentId(event.target.value);
                }}
                disabled={busy}
              >
                <option value="">
                  {kind === 'project'
                    ? t('web.categories.create.noFolder')
                    : t('common.organizer.tag.parent.none')}
                </option>
                {parentOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={ICON_SIZE.xs} aria-hidden="true" />
            </div>
          )}
        </FormField>
      ) : null}
    </CreationDialog>
  );
}
