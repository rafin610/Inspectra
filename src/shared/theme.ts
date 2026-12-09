import { THEME_STORAGE_KEY } from './constants';

export type ThemeMode = 'light' | 'dark';

function parseTheme(value: unknown): ThemeMode {
  return value === 'dark' ? 'dark' : 'light';
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function getInitialTheme(): ThemeMode {
  let theme: ThemeMode = 'light';
  try {
    theme = parseTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    theme = 'light';
  }
  applyThemeToDocument(theme);
  return theme;
}

export async function loadSavedTheme(): Promise<ThemeMode> {
  let fallback = getInitialTheme();
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const result = await chrome.storage.local.get(THEME_STORAGE_KEY);
      if (result && THEME_STORAGE_KEY in result) {
        const stored = parseTheme(result[THEME_STORAGE_KEY]);
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, stored);
        } catch {
          /* ignore storage quota or restricted context */
        }
        applyThemeToDocument(stored);
        return stored;
      }
    }
  } catch {
    /* ignore outside extension context */
  }
  return fallback;
}

export function persistTheme(theme: ThemeMode): void {
  applyThemeToDocument(theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* ignore */
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      void chrome.storage.local.set({ [THEME_STORAGE_KEY]: theme });
    }
  } catch {
    /* ignore */
  }
}

export function subscribeThemeChange(onChange: (theme: ThemeMode) => void): () => void {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
      return () => undefined;
    }
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local' || !(THEME_STORAGE_KEY in changes)) return;
      const next = parseTheme(changes[THEME_STORAGE_KEY]?.newValue);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        /* ignore */
      }
      applyThemeToDocument(next);
      onChange(next);
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  } catch {
    return () => undefined;
  }
}
