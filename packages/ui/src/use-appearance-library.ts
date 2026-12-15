import { useState } from 'react';
import {
  DEFAULT_APPEARANCE, removeAppearance, saveAppearance, type Appearance, type AppearanceLibrary,
} from '@heyta/design-system';

/** 两端共用同一套编辑行为。样式实时生效，只有显式保存才会改动命名快照。 */
export function useAppearanceLibrary(library: AppearanceLibrary, change: (next: AppearanceLibrary) => void) {
  const selected = library.selected ?? '';
  const [name, setName] = useState(selected);
  const [confirming, confirm] = useState(false);
  const [editing, edit] = useState(false);
  const finish = (next: AppearanceLibrary) => {
    change(next);
    setName(next.selected ?? '');
    confirm(false);
    edit(false);
  };
  const saved = library.saved.find(item => item.name === selected);
  const duplicate = library.saved.some(item => item.name === name.trim());
  const modified = saved && (
    saved.style.localFont !== library.current.localFont ||
    (Object.keys(DEFAULT_APPEARANCE) as (keyof Appearance)[]).some(key => saved.style[key] !== library.current[key])
  );
  return {
    current: library.current, selected, name, confirming, confirm, editing, edit, modified,
    duplicate, canSave: !!name.trim() && (!duplicate || name.trim() === selected),
    setName: (value: string) => { confirm(false); setName(value); },
    cancel: () => { setName(selected); confirm(false); edit(false); },
    switchTo: (key: string) => {
      const item = library.saved.find(entry => entry.name === key);
      finish({ ...library, selected: item?.name, current: item?.style ?? library.current });
    },
    save: (copy: boolean) => {
      const next = saveAppearance(library, name, copy ? undefined : selected);
      if (next) finish(next);
    },
    apply: (patch: Partial<Appearance>) => {
      confirm(false);
      change({ ...library, current: { ...library.current, ...patch } });
    },
    reset: () => finish({ saved: library.saved, current: DEFAULT_APPEARANCE }),
    remove: () => finish(removeAppearance(library, selected)),
  };
}
