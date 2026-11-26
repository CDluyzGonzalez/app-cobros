import { useCallback, useEffect, useState } from 'react';
import type { NavTab } from '../components/mobile/BottomNav';

const VALID_TABS: NavTab[] = [
  'dashboard',
  'collections',
  'clients',
  'accounts',
  'billing',
  'phones',
  'history',
  'settings',
];

function getTabFromPath(pathname: string, fallback: NavTab): NavTab {
  const segment = pathname.replace(/^\/+|\/+$/g, '').split('/')[0] as NavTab;
  return VALID_TABS.includes(segment) ? segment : fallback;
}

export function useTabNavigation(defaultTab: NavTab = 'dashboard') {
  const [currentTab, setCurrentTabState] = useState<NavTab>(() => {
    if (typeof window === 'undefined') return defaultTab;
    return getTabFromPath(window.location.pathname, defaultTab);
  });

  useEffect(() => {
    const onPopState = () => {
      setCurrentTabState(getTabFromPath(window.location.pathname, defaultTab));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [defaultTab]);

  const setCurrentTab = useCallback((tab: NavTab) => {
    setCurrentTabState(tab);
    if (typeof window !== 'undefined') {
      const targetPath = tab === 'dashboard' ? '/' : `/${tab}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ tab }, '', targetPath);
      }
    }
  }, []);

  return [currentTab, setCurrentTab] as const;
}
