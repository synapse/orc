import { useSyncExternalStore } from 'react';
import { activeThemeName, normalizeTheme, serializeTheme, resolveTheme, type ThemePreference } from '../core/theme.ts';

const system = window.matchMedia('(prefers-color-scheme: dark)');
let preference: ThemePreference = normalizeTheme(null);
try { preference = normalizeTheme(localStorage.getItem('orc-theme')); } catch { /* appearance works without storage */ }

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const notify = () => { for (const listener of listeners) listener(); };

const apply = () => {
  const resolved = resolveTheme(preference, system.matches);
  document.documentElement.dataset.theme = activeThemeName(preference, system.matches);
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  notify();
};

export const getThemePreference = () => preference;
export const getResolvedTheme = () => resolveTheme(preference, system.matches);
export function setThemePreference(value: ThemePreference) {
  preference = normalizeTheme(value);
  try { localStorage.setItem('orc-theme', serializeTheme(preference)); } catch { /* retain the choice for this session */ }
  apply();
}
export function initializeTheme() {
  apply();
  system.addEventListener('change', apply);
}
/** Resolved light/dark value, kept in sync with the preference and the system. */
export const useResolvedTheme = () => useSyncExternalStore(subscribe, getResolvedTheme, getResolvedTheme);
