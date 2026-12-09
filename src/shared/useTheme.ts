import { useCallback, useEffect, useState } from 'react';
import {
  getInitialTheme,
  loadSavedTheme,
  persistTheme,
  subscribeThemeChange,
  type ThemeMode,
} from './theme';

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());

  useEffect(() => {
    let active = true;
    void loadSavedTheme().then((saved) => {
      if (active) setTheme(saved);
    });
    const unsubscribe = subscribeThemeChange((next) => {
      if (active) setTheme(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: ThemeMode = current === 'light' ? 'dark' : 'light';
      persistTheme(next);
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}
