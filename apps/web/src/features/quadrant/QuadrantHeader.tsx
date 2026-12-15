import { useState } from 'react';
import { ArrowUpDown, Check, MoreHorizontal, Pencil, Plus } from 'lucide-react';
import { ICON_SIZE } from '@heyta/design-system';
import { TASK_SORT_KEYS, type Quadrant, type TaskSortKey } from '@heyta/domain';
import { useI18n } from '@heyta/i18n';
import { QUADRANT_ORDER, quadrantSlot, type QuadrantCardModel, type QuadrantBoardLabels } from '@heyta/ui';
import { Button, IconButton, Popover } from '../../components/hta/index.js';
import { BoardEditor } from '../tasks/BoardEditor.js';
import './quadrant.css';

type Preferences = { names: Partial<Record<Quadrant, string>>; sorts: Partial<Record<Quadrant, TaskSortKey>> };
const key = 'heyta.quadrant.display';
export function readPreferences(): Preferences {
  const prefs: Preferences = { names: {}, sorts: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (const q of QUADRANT_ORDER) {
      const name = saved?.names?.[q];
      if (typeof name === 'string' && name.trim()) prefs.names[q] = name.trim().slice(0, 24);
      const sort = saved?.sorts?.[q];
      if (TASK_SORT_KEYS.includes(sort)) prefs.sorts[q] = sort;
    }
  } catch { /* Device preferences are optional. */ }
  return prefs;
}

export function QuadrantHeader({ card, labels, prefs, update }: {
  card: QuadrantCardModel; labels: QuadrantBoardLabels; prefs: Preferences; update: (prefs: Preferences) => void;
}) {
  const { t } = useI18n();
  const [panel, setPanel] = useState<'add' | 'menu' | 'sort' | 'rename'>();
  const q = card.quadrant;
  const name = labels.title(q);
  const sort = prefs.sorts[q] ?? 'manual';
  const save = (next: Preferences) => {
    update(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Still apply in this session. */ }
    setPanel(undefined);
  };
  const more = t('web.quadrant.options', { name });
  const add = t('web.quadrant.destination', { name });
  return (
    <div className="ht-row__quadrant-heading" data-slot={quadrantSlot(q)}>
      <strong className="ht-type-section-title" title={name}>{name}</strong>
      <span className="ht-type-caption">{labels.hint(q)}</span>
      <IconButton label={add} title={add} size="sm" data-testid={'quadrant-add-' + quadrantSlot(q)}
        icon={<Plus size={ICON_SIZE.sm} />} onClick={() => setPanel('add')} />
      <Popover align="end" open={panel === 'menu' || panel === 'sort'}
        onOpenChange={(open) => setPanel(open ? 'menu' : undefined)}
        trigger={<IconButton label={more} title={more} size="sm" data-testid={'quadrant-more-' + quadrantSlot(q)}
          icon={<MoreHorizontal size={ICON_SIZE.sm} />} />}>
        <div className="ht-row__quadrant-menu">
          {panel === 'sort' ? TASK_SORT_KEYS.map((value) => (
            <Button key={value} tone="ghost" aria-pressed={value === sort}
              onClick={() => save({ ...prefs, sorts: { ...prefs.sorts, [q]: value } })}>
              {t(`web.shell.sort.${value}`)}{value === sort && <Check size={ICON_SIZE.xs} />}
            </Button>
          )) : <>
            <Button tone="ghost" onClick={() => setPanel('rename')}><Pencil size={ICON_SIZE.xs} />{t('web.quadrant.edit')}</Button>
            <Button tone="ghost" onClick={() => setPanel('sort')}><ArrowUpDown size={ICON_SIZE.xs} />{t('web.shell.overflow.sortSection')}</Button>
          </>}
        </div>
      </Popover>
      {panel === 'add' && <BoardEditor draft={{ kind: 'quadrant', quadrant: q, name: labels.title }} close={() => setPanel(undefined)} />}
      {panel === 'rename' && <BoardEditor draft={{ kind: 'rename', name, save: (value) => save({ ...prefs, names: { ...prefs.names, [q]: value } }) }} close={() => setPanel(undefined)} />}
    </div>
  );
}
