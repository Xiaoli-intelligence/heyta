/**
 * 移动端一级 tab + 二级页面栈。
 *
 * tab 是根目的地；任何详情、设置或编辑器都应该 push 到当前 tab 的栈里。
 * 栈按 tab 分开保存，所以切换 tab 不会销毁另一 tab 的返回位置和滚动状态。
 */
import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import { BackHandler, Linking, Platform } from 'react-native';
import { widgetDestination } from '../widgets/widget-journey';
import type { TabKey } from './TabBar';
import { getTabBarWorkspacesSnapshot } from './tab-preferences';
import {
  workspaceBackTarget,
  popNavigationEntry,
  pushNavigationEntry,
  type NavigationEntry,
  type NavigationStacks,
} from './navigation-state';
export type { NavigationEntry, NavigationStacks } from './navigation-state';

interface NavigationValue {
  readonly tab: TabKey;
  readonly openSignIn: () => void;
  readonly setTab: (tab: TabKey) => void;
  readonly openFromProfile: (tab: TabKey) => void;
  readonly backToWorkspace: () => boolean;
  /** All tab stacks; a hidden tab remains mounted and keeps its route state. */
  readonly stacks: NavigationStacks;
  readonly stack: readonly NavigationEntry[];
  readonly push: (key: string) => void;
  readonly pop: () => boolean;
  /** A visible second-level surface can consume Back before the tab stack. */
  readonly setBackHandler: (handler: (() => boolean) | null) => void;
  readonly canGoBack: boolean;
}

const NavigationContext = createContext<NavigationValue | null>(null);

export function NavigationProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [tab, selectTab] = useState<TabKey>(() => {
    const pinned = getTabBarWorkspacesSnapshot();
    return pinned.includes('tasks') ? 'tasks' : pinned[0] ?? 'tasks';
  });
  const fromProfile = useRef(false);
  const setTab = (next: TabKey): void => {
    fromProfile.current = false;
    selectTab(next);
  };
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    let acceptInitial = true;
    const openWidget = (url: string | null): void => {
      const target = widgetDestination(url);
      if (target) setTab(target);
    };
    const subscription = Linking.addEventListener('url', ({ url }) => {
      // A later click wins even if the cold-start intent has not resolved yet.
      acceptInitial = false;
      openWidget(url);
    });
    void Linking.getInitialURL().then((url) => {
      if (acceptInitial) openWidget(url);
    }).catch(() => { /* Keep the current tab if there is no initial intent. */ });
    return () => {
      acceptInitial = false;
      subscription.remove();
    };
  }, []);
  const openFromProfile = (next: TabKey): void => {
    fromProfile.current = true;
    selectTab(next);
  };
  const backToWorkspace = (): boolean => {
    const target = workspaceBackTarget(tab, getTabBarWorkspacesSnapshot(), fromProfile.current);
    if (target === null) return false;
    setTab(target);
    return true;
  };
  const [stacks, setStacks] = useState<NavigationStacks>({
    tasks: [], calendar: [], focus: [], ai: [], habits: [], countdown: [], profile: [],
  });
  const backHandlerRef = useRef<(() => boolean) | null>(null);
  const stack = stacks[tab] ?? [];
  const push = (key: string): void => {
    setStacks((previous) => pushNavigationEntry(previous, tab, key));
  };
  const pop = (): boolean => {
    if (stack.length === 0) return false;
    setStacks((previous) => popNavigationEntry(previous, tab));
    return true;
  };

  React.useEffect(() => {
    const handler = (): boolean => {
      if (backHandlerRef.current?.() === true) return true;
      if (pop()) return true;
      return backToWorkspace();
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', handler);
    return () => subscription.remove();
  });

  const value = useMemo<NavigationValue>(
    () => ({
      tab,
      setTab,
      openSignIn: () => {
        setTab('profile');
        setStacks((previous) => pushNavigationEntry(previous, 'profile', 'profile:auth'));
      },
      openFromProfile,
      backToWorkspace,
      stacks,
      stack,
      push,
      pop,
      canGoBack: stack.length > 0,
      setBackHandler: (handler) => {
        backHandlerRef.current = handler;
      },
    }),
    [tab, stack, stacks],
  );
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useMobileNavigation(): NavigationValue {
  const value = useContext(NavigationContext);
  if (value === null) throw new Error('useMobileNavigation must be used inside NavigationProvider');
  return value;
}
