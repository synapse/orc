import type { NodeRun, RunRecord } from './contract';

type RunStatus = RunRecord['status'];
type NodeStatus = NodeRun['status'];

export const colors = {
  bg: '#0f1115',
  surface: '#171a21',
  surfaceRaised: '#1f2430',
  border: '#2b3240',
  text: '#e8ebf2',
  muted: '#98a2b3',
  faint: '#6b7686',
  accent: '#6ea8fe',
  accentText: '#0b1220',
  success: '#3fb950',
  danger: '#f85149',
  warning: '#d29922',
  info: '#58a6ff',
  purple: '#bc8cff',
  overlay: 'rgba(0, 0, 0, 0.55)',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
};

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  pill: 999,
};

export function runStatusColor(status: RunStatus): string {
  switch (status) {
    case 'running': return colors.info;
    case 'succeeded': return colors.success;
    case 'failed': return colors.danger;
    case 'cancelled': return colors.faint;
  }
}

export function nodeStatusColor(status: NodeStatus): string {
  switch (status) {
    case 'running': return colors.info;
    case 'succeeded': return colors.success;
    case 'failed': return colors.danger;
    case 'skipped': return colors.faint;
    case 'cancelled': return colors.faint;
    case 'pending': return colors.muted;
  }
}
