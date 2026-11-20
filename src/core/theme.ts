export type ThemePreference = 'light' | 'dark' | 'auto';
export const normalizeTheme = (value: unknown): ThemePreference => value === 'light' || value === 'dark' ? value : 'auto';
export const resolveTheme = (preference: ThemePreference, systemDark: boolean): 'light' | 'dark' => preference === 'auto' ? systemDark ? 'dark' : 'light' : preference;
