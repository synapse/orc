import type { NodeRun, RunRecord } from './contract';

type RunStatus = RunRecord['status'];
type NodeStatus = NodeRun['status'];

/**
 * Color tokens mirrored from the desktop's neutral shadcn theme (`src/renderer/styles.css`).
 * `fill` is the desktop `--secondary`/`--muted` surface used for filled blocks, logs and
 * `pre`/`code` surfaces. Destructive buttons follow the desktop's `dark:bg-destructive/60`
 * blend so white labels stay readable on the dark palette.
 */
export interface ThemeColors {
  bg: string;
  surface: string;
  /** Filled blocks on top of cards: desktop `--secondary` / `--muted` surface. */
  fill: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  primary: string;
  onPrimary: string;
  secondary: string;
  onSecondary: string;
  destructive: string;
  destructiveSolid: string;
  onDestructive: string;
  success: string;
  warning: string;
  info: string;
  ring: string;
  overlay: string;
  /** Scan-frame outline over the camera feed; stays light so it reads in both themes. */
  scanFrame: string;
}

export const lightColors: ThemeColors = {
  bg: '#ffffff',
  surface: '#ffffff',
  fill: '#f5f5f5',
  border: '#e5e5e5',
  text: '#0a0a0a',
  muted: '#737373',
  faint: '#a3a3a3',
  primary: '#171717',
  onPrimary: '#fafafa',
  secondary: '#f5f5f5',
  onSecondary: '#171717',
  destructive: '#e7000b',
  destructiveSolid: '#e7000b',
  onDestructive: '#ffffff',
  success: '#16a34a',
  warning: '#ca8a04',
  info: '#2563eb',
  ring: '#a3a3a3',
  overlay: 'rgba(0, 0, 0, 0.4)',
  scanFrame: 'rgba(250, 250, 250, 0.9)',
};

export const darkColors: ThemeColors = {
  bg: '#0a0a0a',
  surface: '#111111',
  fill: '#262626',
  border: '#262626',
  text: '#fafafa',
  muted: '#a1a1a1',
  faint: '#737373',
  primary: '#fafafa',
  onPrimary: '#171717',
  secondary: '#262626',
  onSecondary: '#fafafa',
  destructive: '#ff6369',
  destructiveSolid: '#9d4043',
  onDestructive: '#ffffff',
  success: '#4ade80',
  warning: '#fbbf24',
  info: '#60a5fa',
  ring: '#525252',
  overlay: 'rgba(0, 0, 0, 0.6)',
  scanFrame: 'rgba(250, 250, 250, 0.9)',
};

/** Spacing scale in 4px steps, matching the desktop's rem-based 0.25rem grid. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
};

/** Radii from the desktop tokens: rounded-md controls, rounded-xl cards, sheet corners. */
export const radius = {
  sm: 6,
  md: 12,
  lg: 16,
  pill: 999,
};

export interface OrcTheme {
  scheme: 'light' | 'dark';
  colors: ThemeColors;
}

/** Maps a run status onto a semantic token so screens never hard-code status colors. */
export function runStatusColor(status: RunStatus, colors: ThemeColors): string {
  switch (status) {
    case 'running': return colors.info;
    case 'succeeded': return colors.success;
    case 'failed': return colors.destructive;
    case 'cancelled': return colors.faint;
  }
}

/** Maps a node status onto a semantic token, including the pending/skipped extras. */
export function nodeStatusColor(status: NodeStatus, colors: ThemeColors): string {
  switch (status) {
    case 'running': return colors.info;
    case 'succeeded': return colors.success;
    case 'failed': return colors.destructive;
    case 'skipped': return colors.faint;
    case 'cancelled': return colors.faint;
    case 'pending': return colors.muted;
  }
}

/** Alpha-blends a hex token for tints, mirroring the desktop's `/10`-`/50` alpha utilities. */
export function tint(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const full = value.length === 3
    ? value.split('').map((part) => part + part).join('')
    : value;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Builds the active theme for a color scheme; exported so tests can pin palette parity. */
export function makeTheme(scheme: 'light' | 'dark'): OrcTheme {
  return { scheme, colors: scheme === 'light' ? lightColors : darkColors };
}
