/** 侧栏只列出已保存的筛选器。编辑期间使用独立草稿，保存后仍由用户决定何时应用。 */
import { useCallback, useMemo, useRef, useState } from 'react';

import { ICON_SIZE } from '@heyta/design-system';
import { useI18n, type MessageKey } from '@heyta/i18n';
import {
  filterTasks,
  Quadrant,
  type CompoundOperator,
  type FilterCondition,
  type FilterDateRange,
  type TaskFilter,
} from '@heyta/domain';
import { Filter as FilterIcon, Plus, X } from 'lucide-react';

import { Button, IconButton, Select } from '../../components/hta/index.js';
import { CreationDialog } from '../../lib/dialog/CreationDialog.js';
import { useProjectStore } from '../projects/store.js';
import { useTaskStore } from './store.js';
import { addSavedFilter, loadSavedFilters, removeSavedFilter, type SavedFilter } from './saved-filters.js';

interface FilterPanelProps {
  /** 用户选中一条已存视图。宿主负责落筛选（`goToFilter` = 切回任务视图 + setFilter）。 */
  onApplyFilter: (filter: TaskFilter) => void;
  /** 已存筛选条数变化时同步通知宿主（用于「有内容时显示」实时重算）。 */
  onCountChange?: (count: number) => void;
}

/** 两个 `TaskFilter` 是否同值（用于高亮当前生效的那条已存视图）。浅对象，序列化即值相等。 */
function sameFilter(a: TaskFilter, b: TaskFilter): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const QUADRANT_ORDER: readonly { readonly value: Quadrant; readonly labelKey: MessageKey }[] = [
  { value: Quadrant.UrgentImportant, labelKey: 'web.filter.quadrant.q1' },
  { value: Quadrant.ImportantNotUrgent, labelKey: 'web.filter.quadrant.q2' },
  { value: Quadrant.UrgentNotImportant, labelKey: 'web.filter.quadrant.q3' },
  { value: Quadrant.Neither, labelKey: 'web.filter.quadrant.q4' },
];

const DATE_RANGES: readonly FilterDateRange[] = ['today', 'tomorrow', 'next7Days', 'overdue', 'undated'];

const DATE_RANGE_LABEL: Readonly<Record<FilterDateRange, MessageKey>> = {
  today: 'web.filter.kind.today',
  tomorrow: 'web.filter.kind.tomorrow',
  next7Days: 'web.filter.kind.next7Days',
  overdue: 'web.filter.date.overdue',
  undated: 'web.filter.date.undated',
};

function MatchCount({ filter }: { filter: TaskFilter }): React.JSX.Element {
  const { t } = useI18n();
  const count = useTaskStore((state) => filterTasks(Object.values(state.entities.tasks), filter, {
    now: state.now,
    tags: state.entities.tags,
  }).length);
  return <span role="status">{t('web.filter.matches', { count })}</span>;
}

export function FilterPanel({ onApplyFilter, onCountChange }: FilterPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const currentFilter = useTaskStore((s) => s.filter);
  const projects = useProjectStore((s) => s.projects);
  const tags = useProjectStore((s) => s.tags);

  const [filters, setFilters] = useState<SavedFilter[]>(loadSavedFilters);
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState('');
  const [op, setOp] = useState<CompoundOperator>('and');
  const [conditions, setConditions] = useState<FilterCondition[]>([]);
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  const projectOptions = useMemo(
    () =>
      projects
        .filter((project) => project.archived !== true)
        .map((project) => ({ value: project.id, label: project.name })),
    [projects],
  );
  const tagOptions = useMemo(
    () => tags.map((tag) => ({ value: tag.id, label: tag.name })),
    [tags],
  );

  /** 某一维的默认条件（切换维度时用）。 */
  const conditionForDim = useCallback(
    (dim: FilterCondition['kind']): FilterCondition => {
      switch (dim) {
        case 'status':
          return { kind: 'status', status: 'open' };
        case 'date':
          return { kind: 'date', range: 'today' };
        case 'project':
          return { kind: 'project', projectId: projectOptions[0]?.value ?? '' };
        case 'tag':
          return { kind: 'tag', tagId: tagOptions[0]?.value ?? '' };
        case 'quadrant':
          return { kind: 'quadrant', quadrant: Quadrant.UrgentImportant };
      }
    },
    [projectOptions, tagOptions],
  );

  const openCreate = useCallback(() => {
    setCreating(true);
    setName('');
    setOp('and');
    setConditions([{ kind: 'status', status: 'open' }]);
    setError('');
  }, []);

  const closeCreate = useCallback(() => {
    setCreating(false);
    setError('');
  }, []);

  const dimOptions = useMemo(
    () => [
      { value: 'status', label: t('web.filter.dim.status') },
      { value: 'date', label: t('web.filter.dim.date') },
      { value: 'project', label: t('web.filter.kind.project'), disabled: projectOptions.length === 0 },
      { value: 'tag', label: t('web.filter.kind.tag'), disabled: tagOptions.length === 0 },
      { value: 'quadrant', label: t('web.filter.kind.quadrant') },
    ],
    [t, projectOptions, tagOptions],
  );

  const replaceCondition = useCallback((index: number, next: FilterCondition) => {
    setConditions((prev) => prev.map((condition, i) => (i === index ? next : condition)));
  }, []);

  const rulesRef = useRef<HTMLDivElement>(null);
  const addCondition = useCallback(() => {
    requestAnimationFrame(() => rulesRef.current?.lastElementChild?.scrollIntoView?.({ block: 'nearest' }));
    setConditions((prev) => [...prev, { kind: 'status', status: 'open' }]);
  }, []);

  const removeCondition = useCallback((index: number) => {
    setConditions((prev) => prev.filter((_, i) => i !== index));
  }, []);

  /** 条件是否已选全（项目/标签必须选一个 id）。 */
  const conditionComplete = (condition: FilterCondition): boolean => {
    switch (condition.kind) {
      case 'project':
        return projectOptions.some((item) => item.value === condition.projectId);
      case 'tag':
        return tagOptions.some((item) => item.value === condition.tagId);
      default:
        return true;
    }
  };

  const valid = conditions.length > 0 && conditions.every(conditionComplete);
  const draft: TaskFilter = { kind: 'compound', op, conditions };
  const dirty = name.trim() !== '' || conditions.length !== 1 ||
    conditions[0]?.kind !== 'status' || conditions[0].status !== 'open';

  const handleSave = () => {
    let next: SavedFilter[];
    try {
      next = addSavedFilter(name.trim(), draft);
    } catch {
      setError(t('web.filter.saveFailed'));
      nameRef.current?.focus();
      return;
    }
    setFilters(next);
    onCountChange?.(next.length);
    closeCreate();
  };

  const handleRemove = useCallback((id: string) => {
    const next = removeSavedFilter(id);
    setFilters(next);
    onCountChange?.(next.length);
  }, [onCountChange]);

  /** 渲染一个条件的"取值"下拉（随维度不同）。 */
  const renderValueSelect = (condition: FilterCondition, index: number): React.JSX.Element => {
    const testID = `filter-cond-${index}-value`;
    switch (condition.kind) {
      case 'status':
        return (
          <Select
            label={t('web.filter.statusLabel')}
            value={condition.status}
            onChange={(value) => replaceCondition(index, { kind: 'status', status: value === 'completed' ? 'completed' : 'open' })}
            options={[
              { value: 'open', label: t('web.filter.status.open') },
              { value: 'completed', label: t('web.filter.kind.completed') },
            ]}
            testID={testID}
          />
        );
      case 'date':
        return (
          <Select
            label={t('web.filter.dateLabel')}
            value={condition.range}
            onChange={(value) => replaceCondition(index, { kind: 'date', range: value as FilterDateRange })}
            options={DATE_RANGES.map((range) => ({ value: range, label: t(DATE_RANGE_LABEL[range]) }))}
            testID={testID}
          />
        );
      case 'project':
        return (
          <Select
            label={t('web.filter.projectLabel')}
            value={condition.projectId}
            onChange={(value) => replaceCondition(index, { kind: 'project', projectId: value })}
            options={projectOptions}
            placeholder={t('web.filter.projectLabel')}
            testID={testID}
          />
        );
      case 'tag':
        return (
          <Select
            label={t('web.filter.tagLabel')}
            value={condition.tagId}
            onChange={(value) => replaceCondition(index, { kind: 'tag', tagId: value })}
            options={tagOptions}
            placeholder={t('web.filter.tagLabel')}
            testID={testID}
          />
        );
      case 'quadrant':
        return (
          <Select
            label={t('web.filter.quadrantLabel')}
            value={String(condition.quadrant)}
            onChange={(value) => replaceCondition(index, { kind: 'quadrant', quadrant: Number(value) as Quadrant })}
            options={QUADRANT_ORDER.map((option) => ({ value: String(option.value), label: t(option.labelKey) }))}
            testID={testID}
          />
        );
    }
  };

  return (
    <section className="ht-sidebar__filters" aria-label={t('web.filter.sidebar')}>
      <div className="ht-sidebar__organizer-heading">
        <h2 className="ht-nav__section ht-type-group-label">{t('web.filter.sidebar')}</h2>
        <button
          type="button"
          className="ht-sidebar__organizer-add"
          aria-label={t('web.filter.new')}
          aria-haspopup="dialog"
          data-testid="filter-add"
          onClick={openCreate}
        >
          <Plus size={ICON_SIZE.sm} aria-hidden="true" />
        </button>
      </div>

      {filters.length === 0 ? null : (
        <div className="ht-nav ht-sidebar__filter-list">
          {filters.map((saved) => {
            const active = sameFilter(saved.filter, currentFilter);
            return (
              <div key={saved.id} className="ht-sidebar__filter-item">
                <button
                  type="button"
                  className="ht-nav__item ht-sidebar__filter-apply"
                  aria-current={active}
                  data-testid={`filter-apply-${saved.id}`}
                  onClick={() => onApplyFilter(saved.filter)}
                >
                  <FilterIcon size={ICON_SIZE.sm} aria-hidden="true" />
                  <span className="ht-sidebar__filter-apply__name">{saved.name}</span>
                </button>
                {/* 尾部删除：用与「+」同一个 44×44 居中盒（`.ht-sidebar__organizer-add`），
                    这样它的右缘落在与 + 同一条右脊线上、图标也与 + 同轴居中；
                    换成 Button 自带内距的宽度会让两个图标差 7px（实测）。 */}
                <button
                  type="button"
                  className="ht-sidebar__organizer-add"
                  aria-label={t('web.filter.remove')}
                  onClick={() => handleRemove(saved.id)}
                >
                  <X size={ICON_SIZE.sm} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {creating ? (
        <CreationDialog
          id="filter-create"
          expanded
          title={t('web.filter.new')}
          name={name}
          nameRef={nameRef}
          nameLabel={t('web.filter.nameLabel')}
          nameIcon={<FilterIcon size={ICON_SIZE.sm} />}
          onNameChange={(value) => { setName(value); setError(''); }}
          onClose={closeCreate}
          dirty={dirty}
          valid={valid}
          onSubmit={handleSave}
          error={error}
          submitLabel={t('web.filter.save')}
          submitTestId="filter-save"
          preview={valid ? <MatchCount filter={draft} /> : null}
        >
          <div className="ht-filter-rules" role="group" aria-labelledby="ht-filter-conditions">
            <div className="ht-filter-rules__heading">
              <span id="ht-filter-conditions">{t('web.filter.conditions')}</span>
              {conditions.length > 1 ? (
                <Select
                  label={t('web.filter.opLabel')}
                  value={op}
                  onChange={(value) => setOp(value === 'or' ? 'or' : 'and')}
                  options={[
                    { value: 'and', label: t('web.filter.op.and') },
                    { value: 'or', label: t('web.filter.op.or') },
                  ]}
                  testID="filter-op"
                />
              ) : null}
            </div>
            <div className="ht-filter-rules__rows" ref={rulesRef} data-testid="filter-conditions">
              {conditions.map((condition, index) => (
                <div className="ht-filter-rules__row" key={index} data-testid={`filter-cond-${index}`}>
                  <Select
                    label={t('web.filter.dimLabel')}
                    value={condition.kind}
                    onChange={(value) => replaceCondition(index, conditionForDim(value as FilterCondition['kind']))}
                    options={dimOptions}
                    testID={`filter-cond-${index}-dim`}
                  />
                  {renderValueSelect(condition, index)}
                  {conditions.length > 1 ? (
                    <IconButton
                      label={t('web.filter.removeCondition')}
                      icon={<X size={ICON_SIZE.xs} aria-hidden="true" />}
                      size="sm"
                      onClick={() => removeCondition(index)}
                    />
                  ) : null}
                </div>
              ))}
            </div>

            <Button
              tone="ghost"
              size="sm"
              leadingIcon={<Plus size={ICON_SIZE.sm} aria-hidden="true" />}
              data-testid="filter-add-condition"
              onClick={addCondition}
            >
              {t('web.filter.addCondition')}
            </Button>
          </div>
        </CreationDialog>
      ) : null}
    </section>
  );
}
