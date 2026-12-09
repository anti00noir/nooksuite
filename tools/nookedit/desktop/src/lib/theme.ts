export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'nookedit.theme';

/**
 * localStorage mirrors the saved setting so the first paint already has the
 * right colors. The settings file stays the source of truth once Tauri loads.
 */
export function initialTheme(): Theme {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'light'
      ? 'light'
      : 'dark';
  } catch {
    return 'dark';
  }
}

export function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light';
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // A blocked storage area only costs us the flash-free first paint.
  }
}
