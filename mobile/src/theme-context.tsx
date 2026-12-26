import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';
import { makeTheme, type OrcTheme } from './theme';

/** Desktop font stacks: system sans for UI, ui-monospace/Menlo for logs and node types. */
export const fonts = {
  mono: Platform.select({
    ios: 'Menlo',
    android: 'monospace',
    default: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  }) as string,
};

const ThemeContext = createContext<OrcTheme | null>(null);

/**
 * Follows the system appearance like the desktop's Light/Dark/Auto preference.
 * Defaults to dark when the platform reports no preference.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme() ?? 'dark';
  const theme = useMemo(() => makeTheme(scheme === 'light' ? 'light' : 'dark'), [scheme]);
  return (
    <ThemeContext.Provider value={theme}>
      {children}
    </ThemeContext.Provider>
  );
}

/** The active Orc theme (scheme + desktop-mirrored color tokens). */
export function useTheme(): OrcTheme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme must be used inside ThemeProvider');
  return theme;
}
